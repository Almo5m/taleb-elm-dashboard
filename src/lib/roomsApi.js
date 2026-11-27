// طبقة الاتصال بغرف المذاكرة: استدعاء دوال RPC الإدارية وجلب الأسماء. المنطق النقي في rooms.js.
import { supabase } from '../supabaseClient';
import { inChunks } from './fetchAll';
import { ROOMS_RPC, normalizeOverviewRow, normalizePayment } from './rooms';
import { CONTENT_RPC, activeMembers, completionPercent, normalizeTasks } from './roomsContent';

/** استدعاء دالة إدارية. بيرجّع { data, error } زي Supabase */
export const callRoomRpc = (name, params) => supabase.rpc(name, params);

/** سعر المقعد مش في admin_rooms_overview فبيتجاب من جدول rooms بالـid. العمود ده من supabase_rooms_v1b_catalog.sql. */
async function loadSeatPrices() {
  const { data, error } = await supabase.from('rooms').select('id, seat_price');
  if (error) return { map: {}, error };
  return { map: Object.fromEntries((data || []).map((r) => [r.id, r.seat_price])), error: null };
}

/** كل الغرف من admin_rooms_overview بأسماء ثابتة + سعر المقعد */
export async function loadRoomsOverview() {
  const { data, error } = await supabase.rpc(ROOMS_RPC.overview);
  if (error) return { rooms: [], error };
  const rooms = (data || []).map(normalizeOverviewRow).filter((r) => r.id);
  const prices = await loadSeatPrices();
  // 42703 = العمود seat_price لسه مش موجود (v1b ماتشغّلش): السعر بيظهر "—" والباقي شغّال. أي خطأ تاني بيتعرض.
  if (prices.error && prices.error.code !== '42703') return { rooms: [], error: prices.error };
  return { rooms: rooms.map((r) => ({ ...r, seatPrice: prices.map[r.id] ?? null })), error: null };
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
 * onBatch بيتنادى بعد كل دفعة بـ { roomId: percent|null } فالجدول بيتملي تدريجيًا. أي فشل لغرفة = null.
 */
export async function loadCompletions(roomIds, onBatch, isCancelled = () => false) {
  for (let i = 0; i < roomIds.length; i += COMPLETION_BATCH) {
    if (isCancelled()) return;
    const part = roomIds.slice(i, i + COMPLETION_BATCH);
    const results = await Promise.all(
      part.map(async (id) => {
        const { data, error } = await supabase.rpc(CONTENT_RPC.roomOverview, { p_room_id: id });
        return [id, error ? null : completionPercent(data)];
      })
    );
    if (isCancelled()) return;
    onBatch(Object.fromEntries(results));
  }
}
