// طبقة الاتصال لتحديث ٤: طلبات السعة، التقييمات، التحديات، التركيز، الشارات. المنطق النقي في roomsEngagement.js.
import { supabase } from '../supabaseClient';
import { ENGAGEMENT_RPC, challengePercent, normalizeChallenges, normalizeRatingRow } from './roomsEngagement';

export async function loadChallenges(roomId) {
  const { data, error } = await supabase.rpc(ENGAGEMENT_RPC.challengesOverview, { p_room_id: roomId });
  return error ? { challenges: [], error } : { challenges: normalizeChallenges(data), error: null };
}

export async function loadRatingsSummary() {
  const { data, error } = await supabase.rpc(ENGAGEMENT_RPC.ratingsSummary);
  return error ? { rows: [], error } : { rows: (data || []).map(normalizeRatingRow), error: null };
}

/** طلبات تغيير السعة (الأحدث أولًا). statuses = null للكل. */
export async function loadCapacityRequests(statuses) {
  let query = supabase.from('room_change_requests').select('*').order('created_at', { ascending: false }).limit(100);
  if (statuses) query = query.in('status', statuses);
  const { data, error } = await query;
  return error ? { rows: [], error } : { rows: data || [], error: null };
}

/** سعة وسعر المقعد الحاليين للغرف اللي عليها طلبات */
export async function loadRoomPricing(roomIds) {
  const ids = [...new Set(roomIds.filter(Boolean))];
  const map = {};
  if (ids.length === 0) return { map, error: null };
  const { data, error } = await supabase.from('rooms').select('id, capacity, seat_price, price_total').in('id', ids);
  if (error) return { map, error };
  (data || []).forEach((r) => { map[r.id] = r; });
  return { map, error: null };
}

/** جلسات التركيز والمشاركين آخر ٧ أيام (قراءة بس) */
export async function loadFocusActivity(roomId) {
  const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
  const { data: sessions, error } = await supabase.from('room_focus_sessions').select('id, room_id, starts_at').eq('room_id', roomId).gt('starts_at', since);
  if (error) return { sessions: [], participants: [], error };
  const ids = (sessions || []).map((s) => s.id);
  if (ids.length === 0) return { sessions: [], participants: [], error: null };
  const { data: participants, error: pError } = await supabase.from('room_focus_participants').select('session_id, user_id, completed_at').in('session_id', ids);
  return pError ? { sessions: [], participants: [], error: pError } : { sessions: sessions || [], participants: participants || [], error: null };
}

/** آخر الشارات المكتسبة في الغرفة + كتالوج العناوين */
export async function loadBadges(roomId) {
  const [awards, catalog] = await Promise.all([
    supabase.from('room_member_badges').select('user_id, badge_code, awarded_at').eq('room_id', roomId).order('awarded_at', { ascending: false }).limit(10),
    supabase.from('room_badges').select('code, title, description, sort_order').order('sort_order', { ascending: true }),
  ]);
  const error = awards.error || catalog.error;
  return error ? { awards: [], catalog: [], error } : { awards: awards.data || [], catalog: catalog.data || [], error: null };
}

export { challengePercent };
