import { useState } from 'react';
import { useToast } from '../UI';
import { callRoomRpc } from '../../lib/roomsApi';
import {
  ROOMS_RPC, buildApproveParams, buildRejectParams, cairoToday, emptyApproveForm, isMissingFunction, roomErrorText,
  validateApproveForm, validateRejectReason, REJECT_REASON_MAX,
} from '../../lib/rooms';
import DurationFields from './DurationFields';

// نموذج قبول أو رفض طلب غرفة خاصة (بيتفتح تحت الطلب).
export default function RequestDecisionForm({ request, ownerName, mode, onCancel, onDone }) {
  const toast = useToast();
  const approving = mode === 'approve';
  const [form, setForm] = useState(() => emptyApproveForm(request));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  const submit = async () => {
    let params;
    let details;
    if (approving) {
      const { error: problem, values } = validateApproveForm(form);
      if (problem) { setError(problem); return; }
      params = buildApproveParams(request.id, values);
      details = `قبول طلب غرفة "${request.name}" لـ ${ownerName} (سعر ${values.total_price} ج، سعة ${values.capacity})`;
    } else {
      const { error: problem, reason: clean } = validateRejectReason(reason);
      if (problem) { setError(problem); return; }
      params = buildRejectParams(request.id, clean);
      details = `رفض طلب غرفة "${request.name}" لـ ${ownerName}: ${clean}`;
    }
    setSaving(true);
    const { error: rpcError } = await callRoomRpc(ROOMS_RPC.review, params);
    setSaving(false);
    if (rpcError) {
      const text = isMissingFunction(rpcError) ? 'دالة مراجعة الطلبات مش موجودة على السيرفر. شغّل supabase_rooms_v1.sql' : roomErrorText(rpcError, approving ? 'تعذّر قبول الطلب' : 'تعذّر رفض الطلب');
      toast(text, 'error', rpcError);
      return;
    }
    toast(approving ? 'اتقبل الطلب والغرفة بقت بتتجمّع' : 'اترفض الطلب وسبب الرفض هيظهر للطالب');
    onDone(approving ? 'room_request_approve' : 'room_request_reject', details);
  };

  return (
    <div className="bg-surface rounded-xl p-4 mt-4">
      {approving ? (
        <>
          <p className="font-semibold text-sm mb-3">قبول الطلب</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor={`price-${request.id}`}>السعر الإجمالي (ج)</label>
              <input id={`price-${request.id}`} type="number" min="0" step="0.01" value={form.total_price} onChange={(e) => set({ total_price: e.target.value })} className="input-field mt-1" dir="ltr" />
            </div>
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor={`cap-${request.id}`}>السعة (العدد المطلوب {request.capacity ?? '—'})</label>
              <input id={`cap-${request.id}`} type="number" min="1" value={form.capacity} onChange={(e) => set({ capacity: e.target.value })} className="input-field mt-1" dir="ltr" />
            </div>
          </div>
          <DurationFields idPrefix={`dur-${request.id}`} form={form} onChange={set} minDate={cairoToday()} />
        </>
      ) : (
        <>
          <p className="font-semibold text-sm mb-1">رفض الطلب</p>
          <label className="text-xs text-muted font-semibold" htmlFor={`reason-${request.id}`}>سبب الرفض (بيظهر للطالب)</label>
          <textarea id={`reason-${request.id}`} value={reason} maxLength={REJECT_REASON_MAX} rows={3} onChange={(e) => { setReason(e.target.value); setError(''); }} className="input-field mt-1" dir="auto" />
        </>
      )}
      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={submit} disabled={saving} className={approving ? 'btn-primary' : 'btn-danger'}>
          {saving ? 'جارِ التنفيذ...' : approving ? 'تأكيد القبول' : 'تأكيد الرفض'}
        </button>
        <button type="button" onClick={onCancel} disabled={saving} className="btn-ghost">إلغاء</button>
      </div>
    </div>
  );
}
