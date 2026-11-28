import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../../supabaseClient';
import { EmptyState, Spinner, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc, fetchProfileMap, fetchRoomNames, personLabel } from '../../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import { MODERATION_RPC, buildDecideReviewParams, reviewStatusLabel } from '../../../lib/roomsModeration';
import RoomsLoadError from '../RoomsLoadError';
import DecisionBox from './DecisionBox';
import SanctionForm from './SanctionForm';

const FILTERS = [
  { key: 'open', label: 'مفتوحة' },
  { key: 'resolved', label: 'اتحلت' },
  { key: 'dismissed', label: 'مرفوضة' },
  { key: 'all', label: 'الكل' },
];

const DECISIONS = [
  { key: 'resolved', label: 'تم الحل', tone: 'primary' },
  { key: 'dismissed', label: 'رفض الطلب' },
];

// طلبات أصحاب الغرف لمراجعة عضو. بعد القرار ممكن تطبّق عقوبة من نفس الكارت.
export default function ReviewsTab() {
  const toast = useToast();
  const me = useAppUser();
  const [filter, setFilter] = useState('open');
  const [state, setState] = useState({ loading: true, rows: [], names: {}, rooms: {}, error: null });
  const [sanctioning, setSanctioning] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    let query = supabase.from('room_member_review_requests').select('*').order('created_at', { ascending: false }).limit(100);
    if (filter !== 'all') query = query.eq('status', filter);
    const { data, error } = await query;
    if (error) { setState({ loading: false, rows: [], names: {}, rooms: {}, error }); return; }
    const rows = data || [];
    const [people, rooms] = await Promise.all([
      fetchProfileMap(rows.flatMap((r) => [r.requested_by, r.target_user_id])),
      fetchRoomNames(rows.map((r) => r.room_id)),
    ]);
    setState({ loading: false, rows, names: people.map, rooms: rooms.map, error: null });
  }, [filter]);

  useEffect(() => { setState((s) => ({ ...s, loading: true })); load(); }, [load]);

  const decide = (request) => async (status, note) => {
    setBusy(true);
    const { error } = await callRoomRpc(MODERATION_RPC.decideReview, buildDecideReviewParams(request.id, status, note));
    setBusy(false);
    if (error) { toast(roomErrorText(error, 'تعذّر حفظ القرار'), 'error', error); return; }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_review_decide', targetType: 'room', targetId: request.room_id,
      details: `طلب مراجعة عضو في غرفة "${state.rooms[request.room_id] || ''}" ← ${reviewStatusLabel(status)}${note ? `: ${note}` : ''}`,
    });
    toast('اتحفظ القرار');
    load();
  };

  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل طلبات المراجعة" />;

  return (
    <div>
      <div className="flex gap-2 mb-4 flex-wrap" role="group" aria-label="فلتر طلبات المراجعة">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
            className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${filter === f.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {f.label}
          </button>
        ))}
      </div>
      {state.loading ? <Spinner /> : state.rows.length === 0 ? (
        <EmptyState icon="◇" title="مفيش طلبات مراجعة" />
      ) : (
        <ul className="space-y-3">
          {state.rows.map((r) => (
            <li key={r.id} className="card p-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <p className="text-xs text-muted">
                  غرفة <bdi>{state.rooms[r.room_id] || '—'}</bdi> · طلب <bdi>{personLabel(state.names, r.requested_by)}</bdi> · {formatCairoDateTime(r.created_at)}
                </p>
                <span className="text-xs font-semibold">{reviewStatusLabel(r.status)}</span>
              </div>
              <p className="mt-2 text-sm">العضو المطلوب مراجعته: <b><bdi>{personLabel(state.names, r.target_user_id)}</bdi></b></p>
              <p className="mt-1 text-sm" dir="auto"><span className="text-xs text-muted">السبب: </span>{r.reason}</p>
              {r.decision_note && <p className="text-xs text-muted mt-1" dir="auto">ملاحظة القرار: {r.decision_note}</p>}

              {sanctioning === r.id ? (
                <SanctionForm
                  prefill={{ student: { id: r.target_user_id, name: personLabel(state.names, r.target_user_id) }, room_id: r.room_id }}
                  onDone={() => setSanctioning(null)}
                  onCancel={() => setSanctioning(null)}
                />
              ) : (
                <>
                  {r.status === 'open' && <DecisionBox actions={DECISIONS} busy={busy} onDecide={decide(r)} />}
                  {r.target_user_id && (
                    <button type="button" onClick={() => setSanctioning(r.id)} className="btn-ghost !px-4 !py-1.5 text-sm mt-2">تطبيق عقوبة على العضو</button>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
