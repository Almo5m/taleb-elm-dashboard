import { useCallback, useEffect, useState } from 'react';
import { EmptyState, Spinner, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { formatEgp } from '../../../lib/aiPlans';
import { callRoomRpc, fetchProfileMap, fetchRoomNames, notifyModerationChanged, personLabel } from '../../../lib/roomsApi';
import { loadCapacityRequests, loadRoomPricing } from '../../../lib/roomsEngagementApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import {
  ENGAGEMENT_RPC, buildDecideCapacityParams, capacityStatusLabel, suggestedTotalPrice, validateCapacityDecision,
} from '../../../lib/roomsEngagement';
import RoomsLoadError from '../RoomsLoadError';

const FILTERS = [
  { key: 'pending', label: 'معلّقة', statuses: ['pending'] },
  { key: 'approved', label: 'اتوافق عليها', statuses: ['approved'] },
  { key: 'rejected', label: 'اترفضت', statuses: ['rejected'] },
  { key: 'all', label: 'الكل', statuses: null },
];

// نموذج قرار طلب زيادة سعة: السعر الجديد مقترح (سعر المقعد الحالي × السعة الجديدة) وقابل للتعديل
function DecisionForm({ request, pricing, onDone }) {
  const toast = useToast();
  const me = useAppUser();
  const suggested = suggestedTotalPrice(pricing?.seat_price, request.new_capacity);
  const [price, setPrice] = useState(suggested === null ? '' : String(suggested));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const decide = async (approve) => {
    const { error: problem, values } = validateCapacityDecision({ approve, price, note });
    if (problem) { setError(problem); return; }
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(ENGAGEMENT_RPC.decideCapacity, buildDecideCapacityParams(request.id, values));
    setBusy(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر حفظ القرار'), 'error', rpcError); return; }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_capacity_decide', targetType: 'room', targetId: request.room_id,
      details: `${approve ? `موافقة على زيادة السعة لـ ${request.new_capacity}${values.new_price_total !== null ? ` (إجمالي ${values.new_price_total} ج)` : ''}` : 'رفض زيادة السعة'}${values.note ? `: ${values.note}` : ''}`,
    });
    toast(approve ? 'اتزودت السعة والمقاعد الجديدة غير مدفوعة' : 'اترفض الطلب');
    onDone();
  };

  return (
    <div className="bg-surface rounded-xl p-4 mt-3">
      <label className="text-xs text-muted font-semibold" htmlFor={`cap-price-${request.id}`}>
        السعر الإجمالي الجديد (ج) {suggested !== null ? `· المقترح ${formatEgp(suggested)}` : '· فاضي = السيرفر يحسبه'}
      </label>
      <input id={`cap-price-${request.id}`} type="number" min="0" step="0.01" value={price} onChange={(e) => { setPrice(e.target.value); setError(''); }} className="input-field mt-1 sm:max-w-xs" dir="ltr" />
      <p className="text-[11px] text-muted mt-1">الموافقة بتزوّد السعة والمقاعد الجديدة غير مدفوعة، وبتتدفع من «تأكيد الدفع». الرفض بيسيب كل حاجة زي ما هي. الطالب بيجيله إشعار في الحالتين.</p>
      <textarea rows={2} value={note} maxLength={500} onChange={(e) => { setNote(e.target.value); setError(''); }} placeholder="ملاحظة القرار (اختياري)" aria-label="ملاحظة القرار" className="input-field mt-3" dir="auto" />
      {error && <p className="text-sm text-coral-dark font-semibold mt-2" role="alert">{error}</p>}
      <div className="flex gap-2 mt-3">
        <button type="button" disabled={busy} onClick={() => decide(true)} className="btn-primary !px-4 !py-1.5 text-sm">موافقة</button>
        <button type="button" disabled={busy} onClick={() => decide(false)} className="btn-danger !px-4 !py-1.5 text-sm">رفض</button>
      </div>
    </div>
  );
}

// طلبات أصحاب الغرف الخاصة لزيادة السعة (زيادة بس)
export default function CapacityTab() {
  const [filter, setFilter] = useState('pending');
  const [state, setState] = useState({ loading: true, rows: [], names: {}, rooms: {}, pricing: {}, error: null });

  const load = useCallback(async () => {
    const { rows, error } = await loadCapacityRequests(FILTERS.find((f) => f.key === filter).statuses);
    if (error) { setState({ loading: false, rows: [], names: {}, rooms: {}, pricing: {}, error }); return; }
    const [people, rooms, pricing] = await Promise.all([
      fetchProfileMap(rows.map((r) => r.requested_by)),
      fetchRoomNames(rows.map((r) => r.room_id)),
      loadRoomPricing(rows.map((r) => r.room_id)),
    ]);
    setState({ loading: false, rows, names: people.map, rooms: rooms.map, pricing: pricing.map, error: null });
  }, [filter]);

  useEffect(() => { setState((s) => ({ ...s, loading: true })); load(); }, [load]);

  const done = () => { load(); notifyModerationChanged(); };

  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل طلبات تغيير السعة" />;

  return (
    <div>
      <div className="flex gap-2 mb-4 flex-wrap" role="group" aria-label="فلتر طلبات السعة">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
            className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${filter === f.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {f.label}
          </button>
        ))}
      </div>
      {state.loading ? <Spinner /> : state.rows.length === 0 ? (
        <EmptyState icon="⇪" title="مفيش طلبات تغيير سعة" />
      ) : (
        <ul className="space-y-3">
          {state.rows.map((r) => {
            const pricing = state.pricing[r.room_id];
            return (
              <li key={r.id} className="card p-4">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <p className="text-xs text-muted">
                    غرفة <bdi>{state.rooms[r.room_id] || '—'}</bdi> · طلب <bdi>{personLabel(state.names, r.requested_by)}</bdi> · {formatCairoDateTime(r.created_at)}
                  </p>
                  <span className="text-xs font-semibold">{capacityStatusLabel(r.status)}</span>
                </div>
                <p className="mt-2 text-sm">السعة الحالية <b>{pricing?.capacity ?? '—'}</b> ← المطلوبة <b>{r.new_capacity}</b></p>
                {r.reason && <p className="mt-1 text-sm" dir="auto"><span className="text-xs text-muted">السبب: </span>{r.reason}</p>}
                {r.decision_note && <p className="text-xs text-muted mt-1" dir="auto">ملاحظة القرار: {r.decision_note}</p>}
                {r.status === 'pending' && <DecisionForm request={r} pricing={pricing} onDone={done} />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

