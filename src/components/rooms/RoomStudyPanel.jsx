import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { EmptyState, Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc } from '../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../lib/rooms';
import {
  DAILY_COUNT_MAX, DAILY_COUNT_MIN, SESSION_MAX_MAX, SESSION_MAX_MIN, STUDY_RPC, buildEndSessionParams, buildRoomSessionsParams,
  buildSessionMembersParams, buildSetDailyCountParams, buildSetStudyMaxParams, formatSeconds, isSessionOpen, minutesToHours, normalizeSession,
  normalizeSessionMember, validateDailyCount, validateSessionMaxHours,
} from '../../lib/roomsStudy';
import RoomsLoadError from './RoomsLoadError';
import RoomHallToggle from './RoomHallToggle';

// جلسات المذاكرة في الغرفة: أقصى مدة للجلسة، عدد المهام اليومية، وآخر ٢٠ جلسة (بالهوية الحقيقية للأعضاء، للإدارة بس) مع إنهاء جلسة.
// عناوين مهام الطلاب مش بتتعرض هنا (خاصة بأصحابها عن قصد)، وأرقام التراكمات للطلاب جوه الغرفة بس.
export default function RoomStudyPanel({ room, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [maxHours, setMaxHours] = useState(minutesToHours(room.sessionMaxMinutes));
  const [dailyCount, setDailyCount] = useState(room.dailyTasksCount === null ? '' : String(room.dailyTasksCount));
  const [errors, setErrors] = useState({ max: '', daily: '' });
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState({ loading: true, sessions: [], error: null });
  const [members, setMembers] = useState({}); // sessionId -> { loading, rows, error }

  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'room', targetId: room.id, details });

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc(STUDY_RPC.roomSessions, buildRoomSessionsParams(room.id));
    setState({ loading: false, sessions: error ? [] : (Array.isArray(data) ? data : []).map(normalizeSession), error });
  }, [room.id]);

  useEffect(() => { load(); }, [load]);

  const saveMax = async () => {
    const { error, minutes } = validateSessionMaxHours(maxHours);
    if (error) { setErrors((e) => ({ ...e, max: error })); return; }
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(STUDY_RPC.setStudyMax, buildSetStudyMaxParams(room.id, minutes));
    setBusy(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر حفظ أقصى مدة للجلسة'), 'error', rpcError); return; }
    audit('room_study_max_set', { room: room.name, changes: { 'أقصى مدة للجلسة': { from: minutesToHours(room.sessionMaxMinutes) || '—', to: minutesToHours(minutes) } } });
    toast('اتحفظت أقصى مدة للجلسة');
    onChanged?.();
  };

  const saveDaily = async () => {
    const { error, count } = validateDailyCount(dailyCount);
    if (error) { setErrors((e) => ({ ...e, daily: error })); return; }
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(STUDY_RPC.setDailyCount, buildSetDailyCountParams(room.id, count));
    setBusy(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر حفظ عدد المهام اليومية'), 'error', rpcError); return; }
    audit('room_daily_count_set', { room: room.name, changes: { 'عدد المهام اليومية': { from: room.dailyTasksCount ?? '—', to: count } } });
    toast('اتحفظ عدد المهام اليومية');
    onChanged?.();
  };

  const toggleMembers = async (session) => {
    if (members[session.id] && !members[session.id].error) { setMembers((m) => { const { [session.id]: _drop, ...rest } = m; return rest; }); return; }
    setMembers((m) => ({ ...m, [session.id]: { loading: true, rows: [], error: null } }));
    const { data, error } = await supabase.rpc(STUDY_RPC.sessionMembers, buildSessionMembersParams(session.id));
    setMembers((m) => ({ ...m, [session.id]: { loading: false, rows: error ? [] : (Array.isArray(data) ? data : []).map(normalizeSessionMember), error } }));
  };

  const endSession = async (session) => {
    const ok = await confirm('إنهاء الجلسة دي دلوقتي؟ الأعضاء اللي فيها بيتقفل عليهم الحساب.', { danger: true, confirmLabel: 'إنهاء الجلسة' });
    if (!ok) return;
    const { error } = await callRoomRpc(STUDY_RPC.endSession, buildEndSessionParams(session.id));
    if (error) { toast(roomErrorText(error, 'تعذّر إنهاء الجلسة'), 'error', error); return; }
    audit('room_study_end', `إنهاء جلسة مذاكرة في غرفة "${room.name}"`);
    toast('اتنهت الجلسة');
    load();
  };

  return (
    <div className="space-y-6">
      <RoomHallToggle room={room} onChanged={onChanged} audit={audit} />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-surface rounded-xl p-4">
          <label className="text-xs text-muted font-semibold" htmlFor="study-max">أقصى مدة لجلسة (بالساعات، من {SESSION_MAX_MIN / 60} لـ {SESSION_MAX_MAX / 60})</label>
          <div className="flex gap-2 mt-1">
            <input id="study-max" type="text" inputMode="decimal" value={maxHours} onChange={(e) => { setMaxHours(e.target.value); setErrors((x) => ({ ...x, max: '' })); }} className="input-field !w-28" dir="ltr" />
            <button type="button" onClick={saveMax} disabled={busy} className="btn-ghost text-sm">حفظ</button>
          </div>
          {errors.max && <p className="text-xs text-coral-dark font-semibold mt-1" role="alert">{errors.max}</p>}
        </div>
        <div className="bg-surface rounded-xl p-4">
          <label className="text-xs text-muted font-semibold" htmlFor="daily-count">عدد المهام اليومية لكل عضو (من {DAILY_COUNT_MIN} لـ {DAILY_COUNT_MAX})</label>
          <div className="flex gap-2 mt-1">
            <input id="daily-count" type="number" min={DAILY_COUNT_MIN} max={DAILY_COUNT_MAX} value={dailyCount} onChange={(e) => { setDailyCount(e.target.value); setErrors((x) => ({ ...x, daily: '' })); }} className="input-field !w-28" dir="ltr" />
            <button type="button" onClick={saveDaily} disabled={busy} className="btn-ghost text-sm">حفظ</button>
          </div>
          {errors.daily && <p className="text-xs text-coral-dark font-semibold mt-1" role="alert">{errors.daily}</p>}
          <p className="text-[11px] text-muted mt-1">عناوين مهام الطلاب خاصة بأصحابها ومبتتعرضش هنا.</p>
        </div>
      </div>

      <div>
        <p className="font-semibold text-sm mb-3">آخر ٢٠ جلسة</p>
        {state.loading ? <Spinner /> : state.error ? <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل الجلسات" /> : state.sessions.length === 0 ? (
          <EmptyState icon="◇" title="مفيش جلسات في الغرفة دي" />
        ) : (
          <ul className="space-y-2">
            {state.sessions.map((s) => {
              const open = isSessionOpen(s);
              const m = members[s.id];
              return (
                <li key={s.id} className="border border-surface-line rounded-xl p-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold">{formatCairoDateTime(s.startsAt)} {open ? <span className="text-xs font-semibold text-forest-dark mr-2">شغّالة</span> : <span className="text-xs text-muted mr-2">خلصت {formatCairoDateTime(s.endedAt)}</span>}</p>
                      <p className="text-xs text-muted mt-0.5">{s.participants} مشارك · مجموع الوقت {formatSeconds(s.totalSeconds)}{s.maxMinutes ? ` · الحد ${minutesToHours(s.maxMinutes)} ساعة` : ''}</p>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <button type="button" onClick={() => toggleMembers(s)} className="btn-ghost !px-3 !py-1 text-xs">{m && !m.error ? 'إخفاء الأعضاء' : 'الأعضاء'}</button>
                      {open && <button type="button" onClick={() => endSession(s)} className="btn-danger !px-3 !py-1 text-xs">إنهاء</button>}
                    </div>
                  </div>
                  {m?.loading && <Spinner />}
                  {m?.error && <p className="text-xs text-coral-dark mt-2" role="alert" dir="auto">{roomErrorText(m.error, m.error.message)}</p>}
                  {m && !m.loading && !m.error && (
                    <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1 text-sm">
                      {m.rows.length === 0 && <li className="text-xs text-muted">مفيش أعضاء مسجّلين.</li>}
                      {m.rows.map((r) => (
                        <li key={r.userId} className="bg-surface rounded-lg px-3 py-1.5">
                          <p className="flex justify-between gap-2"><b><bdi>{r.realName || 'حساب غير معروف'}</bdi></b><span className="text-xs text-muted">{formatSeconds(r.seconds)}{r.inSession ? ' · جوه الجلسة' : ''}</span></p>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-[11px] text-muted mt-2">الأسماء هنا هي الأسماء الحقيقية للأعضاء.</p>
      </div>
    </div>
  );
}
