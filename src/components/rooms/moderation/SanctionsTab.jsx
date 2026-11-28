import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../../supabaseClient';
import { EmptyState, Spinner, useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc, fetchProfileMap, fetchRoomNames, personLabel } from '../../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import { MODERATION_RPC, SANCTION_LEVELS, buildRevokeSanctionParams, isSanctionActive, levelInfo } from '../../../lib/roomsModeration';
import RoomsLoadError from '../RoomsLoadError';
import SanctionForm from './SanctionForm';

const PAGE = 50;
const FILTERS = [
  { key: 'all', label: 'الكل' },
  { key: 'active', label: 'السارية' },
  { key: 'inactive', label: 'المنتهية والملغية' },
];

// سجل القرارات: كل العقوبات بالطالب والغرفة والمسؤول والتاريخ. منها بتلغي عقوبة أو تطبّق جديدة.
export default function SanctionsTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [filter, setFilter] = useState('all');
  const [level, setLevel] = useState('all');
  const [state, setState] = useState({ loading: true, rows: [], names: {}, rooms: {}, hasMore: false, error: null });
  const [creating, setCreating] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const fetchPage = useCallback(async (from) => {
    let query = supabase.from('room_sanctions').select('*').order('created_at', { ascending: false }).range(from, from + PAGE - 1);
    if (level !== 'all') query = query.eq('level', level);
    const { data, error } = await query;
    if (error) return { error };
    const rows = data || [];
    const [people, rooms] = await Promise.all([
      fetchProfileMap(rows.flatMap((r) => [r.user_id, r.decided_by])),
      fetchRoomNames(rows.map((r) => r.room_id)),
    ]);
    return { rows, names: people.map, rooms: rooms.map, hasMore: rows.length === PAGE };
  }, [level]);

  const load = useCallback(async () => {
    const res = await fetchPage(0);
    if (res.error) { setState({ loading: false, rows: [], names: {}, rooms: {}, hasMore: false, error: res.error }); return; }
    setState({ loading: false, rows: res.rows, names: res.names, rooms: res.rooms, hasMore: res.hasMore, error: null });
  }, [fetchPage]);

  useEffect(() => { setState((s) => ({ ...s, loading: true })); load(); }, [load]);

  const more = async () => {
    setLoadingMore(true);
    const res = await fetchPage(state.rows.length);
    setLoadingMore(false);
    if (res.error) { toast('تعذّر تحميل المزيد', 'error', res.error); return; }
    setState((s) => ({ ...s, rows: [...s.rows, ...res.rows], names: { ...s.names, ...res.names }, rooms: { ...s.rooms, ...res.rooms }, hasMore: res.hasMore }));
  };

  const revoke = async (s) => {
    const name = personLabel(state.names, s.user_id);
    const ok = await confirm(`إلغاء ${levelInfo(s.level).label} على ${name}؟`, { danger: true, confirmLabel: 'إلغاء العقوبة' });
    if (!ok) return;
    const { error } = await callRoomRpc(MODERATION_RPC.revokeSanction, buildRevokeSanctionParams(s.id));
    if (error) { toast(roomErrorText(error, 'تعذّر إلغاء العقوبة'), 'error', error); return; }
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_sanction_revoke', targetType: 'user', targetId: s.user_id, details: `إلغاء ${levelInfo(s.level).label} على ${name}` });
    toast('اتلغت العقوبة');
    load();
  };

  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل العقوبات" />;

  const visible = state.rows.filter((r) => (filter === 'all' ? true : filter === 'active' ? isSanctionActive(r) : !isSanctionActive(r)));

  return (
    <div>
      <div className="flex gap-2 mb-4 flex-wrap items-center">
        <div className="flex gap-2 flex-wrap" role="group" aria-label="فلتر العقوبات">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${filter === f.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
              {f.label}
            </button>
          ))}
        </div>
        <select value={level} onChange={(e) => setLevel(e.target.value)} className="input-field !w-auto text-sm" aria-label="المستوى">
          <option value="all">كل المستويات</option>
          {SANCTION_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
        </select>
        {!creating && <button type="button" onClick={() => setCreating(true)} className="btn-primary !px-4 !py-1.5 text-sm mr-auto">عقوبة جديدة</button>}
      </div>

      {creating && <SanctionForm onDone={() => { setCreating(false); load(); }} onCancel={() => setCreating(false)} />}

      {state.loading ? <Spinner /> : visible.length === 0 ? (
        <EmptyState icon="⚖" title="مفيش عقوبات" hint="كل قرار إشراف بيتسجّل هنا." />
      ) : (
        <div className="card overflow-x-auto mt-4">
          <table className="w-full text-sm min-w-[820px]">
            <thead>
              <tr className="text-right text-xs text-muted border-b border-surface-line">
                {['الطالب', 'المستوى', 'الغرفة', 'السبب', 'المسؤول', 'التاريخ', 'الحالة', ''].map((h) => <th key={h} className="py-2.5 px-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-line">
              {visible.map((s) => {
                const active = isSanctionActive(s);
                return (
                  <tr key={s.id} className="align-top">
                    <td className="py-2.5 px-3 font-semibold"><bdi>{personLabel(state.names, s.user_id)}</bdi></td>
                    <td className="py-2.5 px-3">{levelInfo(s.level).label}</td>
                    <td className="py-2.5 px-3"><bdi>{s.room_id ? state.rooms[s.room_id] || '—' : 'كل الغرف'}</bdi></td>
                    <td className="py-2.5 px-3 max-w-[260px]"><bdi>{s.reason}</bdi></td>
                    <td className="py-2.5 px-3"><bdi>{personLabel(state.names, s.decided_by)}</bdi></td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap">{formatCairoDateTime(s.created_at)}</td>
                    <td className="py-2.5 px-3 text-xs whitespace-nowrap">
                      {s.revoked_at ? 'اتلغت' : s.level === 'notice' || s.level === 'warning' ? 'تسجيل بس' : active ? (s.expires_at ? `سارية لحد ${formatCairoDateTime(s.expires_at)}` : 'سارية') : 'انتهت'}
                    </td>
                    <td className="py-2.5 px-3 text-left">
                      {active && <button type="button" onClick={() => revoke(s)} className="btn-ghost !px-3 !py-1 text-xs">إلغاء</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {state.hasMore && (
        <div className="text-center mt-4">
          <button type="button" onClick={more} disabled={loadingMore} className="btn-ghost text-sm">{loadingMore ? 'جارِ التحميل...' : 'تحميل المزيد'}</button>
        </div>
      )}
    </div>
  );
}
