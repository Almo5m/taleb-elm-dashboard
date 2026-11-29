// طبقة الاتصال لتحديث ٥: التجارب المجانية، المكافآت، الدعوات، الاستخدام المجاني. المنطق النقي في roomsGrowth.js.
import { supabase } from '../supabaseClient';
import { inChunks } from './fetchAll';
import { GROWTH_RPC, buildTopStudentsParams, freeUsageCount, normalizeTopStudent } from './roomsGrowth';

const LIMIT_ROWS = 2000;

export async function loadTopStudents(query) {
  const { data, error } = await supabase.rpc(GROWTH_RPC.topConsistent, buildTopStudentsParams(query));
  return error ? { rows: [], error } : { rows: (data || []).map(normalizeTopStudent), error: null };
}

const readAll = async (table, orderCol) => {
  const { data, error } = await supabase.from(table).select('*').order(orderCol, { ascending: false }).limit(LIMIT_ROWS);
  return error ? { rows: [], error } : { rows: data || [], error: null, truncated: (data || []).length === LIMIT_ROWS };
};

export const loadAccessRows = () => readAll('room_access', 'granted_at');
export const loadInviteRows = () => readAll('room_app_invites', 'created_at');
export const loadTrials = () => readAll('room_trials', 'started_at');
export const loadPasses = () => readAll('room_reward_passes', 'issued_at');

/** عدد الطلاب في غرف مجانية دلوقتي (مقعد used من غير دفعة، في غرف forming/active/grace) */
export async function loadFreeUsage() {
  const seats = await supabase.from('room_seats').select('room_id').eq('status', 'used').is('payment_id', null).limit(LIMIT_ROWS * 5);
  if (seats.error) return { count: null, error: seats.error };
  const roomIds = [...new Set((seats.data || []).map((s) => s.room_id))];
  const statusMap = {};
  const { error } = await inChunks(roomIds, async (part) => {
    const res = await supabase.from('rooms').select('id, status').in('id', part);
    (res.data || []).forEach((r) => { statusMap[r.id] = r.status; });
    return res;
  });
  if (error) return { count: null, error };
  return { count: freeUsageCount(seats.data || [], statusMap), error: null };
}
