import { useEffect, useMemo, useState } from 'react';
import { Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { formatEgp } from '../../lib/aiPlans';
import { callRoomRpc, loadRoomsOverview } from '../../lib/roomsApi';
import {
  PAYABLE_STATUSES, PAYMENT_LIMITS, ROOMS_RPC, buildConfirmPaymentParams, emptyPaymentForm, parseConfirmResult,
  roomErrorText, statusInfo, validatePaymentForm,
} from '../../lib/rooms';
import StudentPicker from '../ai/StudentPicker';
import PaymentOutcome from './PaymentOutcome';
import PaymentsLog from './PaymentsLog';
import RoomsLoadError from './RoomsLoadError';

// تأكيد دفع يدوي (الطالب بيدفع بره التطبيق) وإصدار أكواد الدعوة، وتحتها سجل كل المدفوعات.
export default function ConfirmPaymentTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [rooms, setRooms] = useState([]);
  const [form, setForm] = useState(emptyPaymentForm());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const [logKey, setLogKey] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      const res = await loadRoomsOverview();
      if (!active) return;
      if (res.error) setLoadError(res.error); else { setLoadError(null); setRooms(res.rooms); }
      setLoading(false);
    })();
    return () => { active = false; };
  }, [reloadKey]);

  const payable = useMemo(() => rooms.filter((r) => PAYABLE_STATUSES.includes(r.status)), [rooms]);
  const roomNames = useMemo(() => Object.fromEntries(rooms.map((r) => [r.id, r.name])), [rooms]);
  const room = rooms.find((r) => String(r.id) === String(form.room_id));
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  const submit = async () => {
    const { error: problem, values } = validatePaymentForm(form, { availableSeats: room?.availableSeats ?? null });
    if (problem) { setError(problem); return; }
    const ok = await confirm(
      `تأكيد دفع ${formatEgp(values.amount)} من ${form.payer.name || form.payer.email} لغرفة "${room?.name}" (${values.seats} مقعد)؟\nالتأكيد نهائي ومفيش استرداد تلقائي.`,
      { danger: true, confirmLabel: 'تأكيد الدفع' }
    );
    if (!ok) return;
    setSaving(true);
    const { data, error: rpcError } = await callRoomRpc(ROOMS_RPC.confirmPayment, buildConfirmPaymentParams(values));
    setSaving(false);
    if (rpcError) {
      toast(roomErrorText(rpcError, 'تعذّر تأكيد الدفع'), 'error', rpcError);
      return;
    }
    setOutcome(parseConfirmResult(data));
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_payment_confirm', targetType: 'room', targetId: values.room_id,
      details: `تأكيد دفع ${values.amount} ج من ${form.payer.name || form.payer.email} لغرفة "${room?.name}" (${values.seats} مقعد${values.reference ? `، مرجع ${values.reference}` : ''})`,
    });
    toast('اتأكد الدفع');
    setForm((prev) => ({ ...emptyPaymentForm(), room_id: prev.room_id }));
    setLogKey((k) => k + 1);
  };

  if (loading) return <Spinner />;
  if (loadError) return <RoomsLoadError error={loadError} onRetry={() => { setLoading(true); setReloadKey((k) => k + 1); }} title="تعذّر تحميل الغرف" />;

  return (
    <div className="space-y-6">
      {outcome && <PaymentOutcome result={outcome} onClose={() => setOutcome(null)} />}

      <div className="card p-5 max-w-3xl">
        <p className="font-messiri font-bold mb-4">تأكيد دفع</p>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="pay-room">الغرفة</label>
            <select id="pay-room" value={form.room_id} onChange={(e) => set({ room_id: e.target.value })} className="input-field mt-1">
              <option value="">اختار الغرفة</option>
              {payable.map((r) => <option key={r.id} value={r.id}>{r.name} ({statusInfo(r.status).label})</option>)}
            </select>
            {room && (
              <p className="text-[11px] text-muted mt-1">
                سعر المقعد {room.seatPrice === null ? '—' : formatEgp(room.seatPrice)} · السعر الإجمالي {room.price === null ? '—' : formatEgp(room.price)} · مقاعد مدفوعة {room.paidSeats ?? '—'} من {room.totalSeats ?? '—'} · غير مدفوع {room.availableSeats ?? '—'}
              </p>
            )}
          </div>
          <div>
            <p className="text-xs text-muted font-semibold mb-1">الدافع</p>
            <StudentPicker value={form.payer} onChange={(payer) => set({ payer })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor="pay-amount">المبلغ (ج)</label>
              <input id="pay-amount" type="number" min="0" step="0.01" value={form.amount} onChange={(e) => set({ amount: e.target.value })} className="input-field mt-1" dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor="pay-seats">عدد المقاعد</label>
              <input id="pay-seats" type="number" min="1" value={form.seats} onChange={(e) => set({ seats: e.target.value })} className="input-field mt-1" dir="ltr" />
            </div>
          </div>
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="pay-ref">رقم مرجعي (اختياري، مثلًا رقم التحويل)</label>
            <input id="pay-ref" value={form.reference} maxLength={PAYMENT_LIMITS.referenceMax} onChange={(e) => set({ reference: e.target.value })} className="input-field mt-1" dir="ltr" />
          </div>
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="pay-note">ملاحظة (اختياري)</label>
            <input id="pay-note" value={form.note} maxLength={PAYMENT_LIMITS.noteMax} onChange={(e) => set({ note: e.target.value })} className="input-field mt-1" dir="auto" />
          </div>
        </div>
        <p className="text-xs text-muted mt-4">لو الدافع طالب عادي هيدخل الغرفة تلقائيًا. لو الدافع هو صاحب الغرفة (بيدفع لأصحابه) هتطلع أكواد يوزعها.</p>
        <p className="text-xs text-coral-dark font-semibold mt-2">التأكيد نهائي ومفيش استرداد تلقائي.</p>
        {error && <p className="text-sm text-coral-dark font-semibold mt-2" role="alert">{error}</p>}
        <button type="button" onClick={submit} disabled={saving} className="btn-primary mt-3">{saving ? 'جارِ التأكيد...' : 'تأكيد الدفع وإصدار الأكواد'}</button>
      </div>

      <div>
        <p className="font-messiri font-bold mb-3">سجل المدفوعات</p>
        <div className="card p-4"><PaymentsLog roomNames={roomNames} refreshKey={logKey} /></div>
      </div>
    </div>
  );
}
