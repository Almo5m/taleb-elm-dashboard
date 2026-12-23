// طبقة الاتصال بغرف المذاكرة: استدعاء دوال RPC الإدارية وجلب الأسماء. المنطق النقي في rooms.js.
import { supabase } from '../supabaseClient';
import { inChunks } from './fetchAll';
import { ROOMS_RPC, normalizeOverviewRow, normalizePayment } from './rooms';
import { CONTENT_RPC, activeMembers, normalizeTasks, parseRoomOverview } from './roomsContent';

/** استدعاء دالة إدارية. بيرجّع { data, error } زي Supabase */
export const callRoomRpc = (name, params) => supabase.rpc(name, params);

/**
 * أعمدة rooms اللي مش في admin_rooms_overview: سعر المقعد (v1b) ومقاعد المكافآت (v6) وأقصى جلسة وعدد المهام اليومية (v8/v9). بتتجاب بالـid.
 * لو عمود لسه مش موجود (42703) بنرجع للأقل منه بدل ما الجدول كله يفشل.
 */
async function loadSeatPrices() {
  const base = 'id, seat_price, reward_seat_quota, reward_seats_used, session_max_minutes, daily_tasks_count';
  // hall_enabled (supabase_rooms_hall.sql) و cover_url (supabase_rooms_cover.sql): كل واحد ممكن يكون لسه مش متشغّل
  for (const columns of [
    `${base}, hall_enabled, cover_url`,
    `${base}, cover_url`,
    `${base}, hall_enabled`,
    base,
    'id, seat_price, reward_seat_quota, reward_seats_used',
    'id, seat_price',
  ]) {
    const { data, error } = await supabase.from('rooms').select(columns);
    if (!error) return { map: Object.fromEntries((data || []).map((r) => [r.id, r])), error: null };
    if (error.code !== '42703') return { map: {}, error };
  }
  return { map: {}, error: null };
}

/** كل الغرف من admin_rooms_overview بأسماء ثابتة + سعر المقعد */
export async function loadRoomsOverview() {
  const { data, error } = await supabase.rpc(ROOMS_RPC.overview);
  if (error) return { rooms: [], error };
  const rooms = (data || []).map(normalizeOverviewRow).filter((r) => r.id);
  const prices = await loadSeatPrices();
  if (prices.error) return { rooms: [], error: prices.error };
  return {
    rooms: rooms.map((r) => {
      const extra = prices.map[r.id] || {};
      return { ...r, seatPrice: extra.seat_price ?? null, rewardQuota: extra.reward_seat_quota ?? null, rewardUsed: extra.reward_seats_used ?? null, sessionMaxMinutes: extra.session_max_minutes ?? null, dailyTasksCount: extra.daily_tasks_count ?? null,
        hallEnabled: typeof extra.hall_enabled === 'boolean' ? extra.hall_enabled : null, coverUrl: extra.cover_url ?? null };
    }),
    error: null,
  };
}

/** أسماء وإيميلات من profiles لقايمة IDs (على دفعات). بنجيبها لوحدها بدل join عشان ماننتظرش علاقة معرّفة بين الجداول. */
export async function fetchProfileMap(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = {};
  if (unique.length === 0) return { map, error: null };
  const { error } = await inChunks(unique, async (part) => {
    const res = await supabase.from('profiles').select('id, name, email').in('id', part);
    (res.data || []).forEach((p) => { map[p.id] = p; });
    return res;
  });
  return { map, error };
}

export const personLabel = (map, id) => map[id]?.name || map[id]?.email || (id ? 'حساب غير معروف' : '—');

const PAGE = 50;

/** مدفوعات (كل الغرف أو غرفة واحدة) مع أسماء الدافعين والمؤكّدين. بتتحمّل صفحة صفحة. */
export async function loadPayments({ roomId = null, from = 0, size = PAGE } = {}) {
  let query = supabase.from('room_payments').select('*').eq('status', 'confirmed').order('confirmed_at', { ascending: false }).range(from, from + size - 1);
  if (roomId) query = query.eq('room_id', roomId);
  const { data, error } = await query;
  if (error) return { rows: [], people: {}, hasMore: false, error };
  const rows = (data || []).map(normalizePayment);
  const { map } = await fetchProfileMap(rows.flatMap((r) => [r.payerId, r.confirmedBy]));
  return { rows, people: map, hasMore: rows.length === size, error: null };
}

/** مهام الغرفة بمسؤوليها وتقدمهم (room_tasks_overview) */
export async function loadRoomTasks(roomId) {
  const { data, error } = await supabase.rpc(CONTENT_RPC.tasksOverview, { p_room_id: roomId });
  return error ? { tasks: [], error } : { tasks: normalizeTasks(data), error: null };
}

/** الأعضاء النشطين لاختيار مسؤولي المهمة (room_members_list) */
export async function loadActiveMembers(roomId) {
  const { data, error } = await supabase.rpc(CONTENT_RPC.membersList, { p_room_id: roomId });
  return error ? { members: [], error } : { members: activeMembers(data), error: null };
}

const COMPLETION_BATCH = 6;

/**
 * نسبة إنجاز كل غرفة (get_room_overview بياخد غرفة واحدة)، على دفعات صغيرة عشان مانضغطش السيرفر.
 * onBatch بيتنادى بعد كل دفعة بـ { roomId: { completion, activeChallenge, focusLive } } فالجدول بيتملي تدريجيًا. أي فشل لغرفة = قيم فاضية.
 */
export async function loadCompletions(roomIds, onBatch, isCancelled = () => false) {
  for (let i = 0; i < roomIds.length; i += COMPLETION_BATCH) {
    if (isCancelled()) return;
    const part = roomIds.slice(i, i + COMPLETION_BATCH);
    const results = await Promise.all(
      part.map(async (id) => {
        const { data, error } = await supabase.rpc(CONTENT_RPC.roomOverview, { p_room_id: id });
        return [id, parseRoomOverview(error ? null : data)];
      })
    );
    if (isCancelled()) return;
    onBatch(Object.fromEntries(results));
  }
}

/** أسماء الغرف من جدول rooms (على دفعات) */
export async function fetchRoomNames(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  const map = {};
  if (unique.length === 0) return { map, error: null };
  const { error } = await inChunks(unique, async (part) => {
    const res = await supabase.from('rooms').select('id, name').in('id', part);
    (res.data || []).forEach((r) => { map[r.id] = r.name; });
    return res;
  });
  return { map, error };
}

const MESSAGE_COLUMNS = 'id, room_id, author_id, body, kind, is_pinned, hidden_at, hidden_reason, deleted_at, created_at';
// edited_at من supabase_rooms_chat_edit.sql: لو لسه مش موجود (42703) بنرجع للأعمدة القديمة بدل ما الشاشة تفشل
const MESSAGE_COLUMNS_EDITED = `${MESSAGE_COLUMNS}, edited_at`;
const withEditedFallback = async (run) => {
  const res = await run(MESSAGE_COLUMNS_EDITED);
  return res.error?.code === '42703' ? run(MESSAGE_COLUMNS) : res;
};

/** رسايل بالـid (الأدمن بيشوف المخفي والمحذوف كمان) */
export async function fetchMessagesByIds(ids) {
  const unique = [...new Set(ids.filter((id) => id !== null && id !== undefined))];
  const map = {};
  if (unique.length === 0) return { map, error: null };
  const { error } = await inChunks(unique, async (part) => {
    const res = await withEditedFallback((cols) => supabase.from('room_messages').select(cols).in('id', part));
    (res.data || []).forEach((m) => { map[m.id] = m; });
    return res;
  });
  return { map, error };
}

/** رسايل الغرفة الأحدث الأول (من الجدول مباشرة: فيها المخفي والمحذوف للأدمن). beforeId للصفحة الأقدم. */
export async function loadRoomMessages(roomId, { beforeId = null, size = 50 } = {}) {
  const { data, error } = await withEditedFallback((cols) => {
    let query = supabase.from('room_messages').select(cols).eq('room_id', roomId).order('id', { ascending: false }).limit(size);
    if (beforeId !== null) query = query.lt('id', beforeId);
    return query;
  });
  return error ? { rows: [], error } : { rows: data || [], hasMore: (data || []).length === size, error: null };
}

/** آخر رسايل قبل رسالة معينة (سياق البلاغ) */
export const loadMessageContext = (roomId, beforeId, size = 10) => loadRoomMessages(roomId, { beforeId, size });

/** عدد رسايل الغرفة آخر ٧ أيام */
export async function countRecentMessages(roomId) {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const { count, error } = await supabase.from('room_messages').select('id', { count: 'exact', head: true }).eq('room_id', roomId).gt('created_at', since);
  return error ? { count: null, error } : { count: count || 0, error: null };
}

/** تاريخ عقوبات طالب (الأحدث الأول) */
export async function loadSanctionHistory(userId) {
  const { data, error } = await supabase.from('room_sanctions').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(30);
  return error ? { rows: [], error } : { rows: data || [], error: null };
}

/** إشعار الشريط الجانبي إن أرقام الإشراف اتغيّرت */
export const notifyModerationChanged = () => window.dispatchEvent(new Event('rooms-moderation-changed'));

/** عدد الحالات اللي مستنية قرار: بلاغات مفتوحة + طلبات حذف معلّقة + طلبات تغيير سعة معلّقة */
export async function countModerationBacklog() {
  const [reports, removals, capacity] = await Promise.all([
    supabase.from('room_reports').select('id', { count: 'exact', head: true }).eq('status', 'open'),
    supabase.from('room_message_removal_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('room_change_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);
  if (reports.error || removals.error) return null;
  // طلبات السعة من v5: لو الجدول لسه مش موجود نتجاهلها بدل ما الشارة كلها تختفي
  return (reports.count || 0) + (removals.count || 0) + (capacity.error ? 0 : capacity.count || 0);
}

/** النص الأصلي قبل أول تعديل (للأدمن بس: جدول room_message_edits). بيرجّع { original, at, error } و original=null لو مفيش. */
export async function fetchMessageOriginal(messageId) {
  const { data, error } = await supabase.from('room_message_edits').select('body_original, first_edited_at').eq('message_id', messageId).maybeSingle();
  if (error) return { original: null, at: null, error };
  return { original: data?.body_original ?? null, at: data?.first_edited_at ?? null, error: null };
}
