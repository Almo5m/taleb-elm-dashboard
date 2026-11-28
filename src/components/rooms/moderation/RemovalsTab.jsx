import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../../supabaseClient';
import { EmptyState, Spinner, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc, fetchMessagesByIds, fetchProfileMap, fetchRoomNames, notifyModerationChanged, personLabel } from '../../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import { MODERATION_RPC, buildDecideRemovalParams, removalStatusLabel } from '../../../lib/roomsModeration';
import RoomsLoadError from '../RoomsLoadError';
import DecisionBox from './DecisionBox';
import MessageQuote from './MessageQuote';

const FILTERS = [
  { key: 'pending', label: 'معلّقة' },
  { key: 'approved', label: 'اتوافق عليها' },
  { key: 'rejected', label: 'اترفضت' },
  { key: 'all', label: 'الكل' },
];

const DECISIONS = [
  { key: 'approve', label: 'موافقة (حذف نهائي من العرض)', tone: 'danger' },
  { key: 'reject', label: 'رفض (الرسالة ترجع تظهر)', tone: 'primary' },
];

// طلبات أصحاب الغرف لحذف رسايل. الرسالة المطلوب حذفها مخفية فعلًا عن الأعضاء لحد القرار.
export default function RemovalsTab() {
  const toast = useToast();
  const me = useAppUser();
  const [filter, setFilter] = useState('pending');
  const [state, setState] = useState({ loading: true, rows: [], names: {}, rooms: {}, messages: {}, error: null });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    let query = supabase.from('room_message_removal_requests').select('*').order('created_at', { ascending: false }).limit(100);
    if (filter !== 'all') query = query.eq('status', filter);
    const { data, error } = await query;
    if (error) { setState({ loading: false, rows: [], names: {}, rooms: {}, messages: {}, error }); return; }
    const rows = data || [];
    const [people, rooms, messages] = await Promise.all([
      fetchProfileMap(rows.map((r) => r.requested_by)),
      fetchRoomNames(rows.map((r) => r.room_id)),
      fetchMessagesByIds(rows.map((r) => r.message_id)),
    ]);
    const authors = await fetchProfileMap(Object.values(messages.map).map((m) => m.author_id));
    setState({ loading: false, rows, names: { ...people.map, ...authors.map }, rooms: rooms.map, messages: messages.map, error: null });
  }, [filter]);

  useEffect(() => { setState((s) => ({ ...s, loading: true })); load(); }, [load]);

  const decide = (request) => async (key, note) => {
    const approve = key === 'approve';
    setBusy(true);
    const { error } = await callRoomRpc(MODERATION_RPC.decideRemoval, buildDecideRemovalParams(request.id, approve, note));
    setBusy(false);
    if (error) { toast(roomErrorText(error, 'تعذّر حفظ القرار'), 'error', error); return; }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_removal_decide', targetType: 'room', targetId: request.room_id,
      details: `${approve ? 'موافقة على' : 'رفض'} طلب حذف رسالة في غرفة "${state.rooms[request.room_id] || ''}"${note ? `: ${note}` : ''}`,
    });
    toast(approve ? 'اتحذفت الرسالة' : 'الرسالة رجعت تظهر');
    load();
    notifyModerationChanged();
  };

  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل طلبات الحذف" />;

  return (
    <div>
      <div className="flex gap-2 mb-4 flex-wrap" role="group" aria-label="فلتر طلبات الحذف">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
            className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${filter === f.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {f.label}
          </button>
        ))}
      </div>
      {state.loading ? <Spinner /> : state.rows.length === 0 ? (
        <EmptyState icon="⌫" title="مفيش طلبات حذف" />
      ) : (
        <ul className="space-y-3">
          {state.rows.map((r) => {
            const message = state.messages[r.message_id];
            return (
              <li key={r.id} className="card p-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <p className="text-xs text-muted">
                    غرفة <bdi>{state.rooms[r.room_id] || '—'}</bdi> · طلب <bdi>{personLabel(state.names, r.requested_by)}</bdi> · {formatCairoDateTime(r.created_at)}
                  </p>
                  <span className="text-xs font-semibold">{removalStatusLabel(r.status)}</span>
                </div>
                <div className="mt-3 space-y-2">
                  <MessageQuote message={message} authorName={message ? personLabel(state.names, message.author_id) : null} />
                  <p className="text-sm" dir="auto"><span className="text-xs text-muted">سبب صاحب الغرفة: </span>{r.reason}</p>
                  {r.decision_note && <p className="text-xs text-muted" dir="auto">ملاحظة القرار: {r.decision_note}</p>}
                </div>
                {r.status === 'pending' && <DecisionBox actions={DECISIONS} busy={busy} onDecide={decide(r)} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
