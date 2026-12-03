import { useState } from 'react';
import { useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { roomErrorText } from '../../lib/rooms';
import { callRoomRpc } from '../../lib/roomsApi';
import { EXCLUDE_REASON_MAX, LEADERBOARD_RPC, buildExcludeParams, buildIncludeParams, validateExcludeReason } from '../../lib/leaderboardModeration';

// إخفاء طالب من التصنيف بسبب إجباري (بيتسجّل)، أو إرجاعه. الطالب المخفي بيفضل يشوف أرقامه هو. مفيش تعديل لأرقامه.
export default function ExcludeControl({ userId, name, excluded, onChanged }) {
  const toast = useToast();
  const me = useAppUser();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'user', targetId: userId, details });

  const exclude = async () => {
    const { error: problem, reason: clean } = validateExcludeReason(reason);
    if (problem) { setError(problem); return; }
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(LEADERBOARD_RPC.exclude, buildExcludeParams(userId, clean));
    setBusy(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر إخفاء الطالب'), 'error', rpcError); return; }
    audit('leaderboard_exclude', `إخفاء ${name} من لوحة التصنيف: ${clean}`);
    toast('اتخفى من التصنيف');
    setOpen(false);
    setReason('');
    onChanged();
  };

  const include = async () => {
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(LEADERBOARD_RPC.include, buildIncludeParams(userId));
    setBusy(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر إرجاع الطالب'), 'error', rpcError); return; }
    audit('leaderboard_include', `إرجاع ${name} للوحة التصنيف`);
    toast('رجع للتصنيف');
    onChanged();
  };

  if (excluded) return <button type="button" disabled={busy} onClick={include} className="btn-ghost !px-3 !py-1 text-xs">إرجاع للتصنيف</button>;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="btn-danger !px-3 !py-1 text-xs">إخفاء من التصنيف</button>;

  return (
    <div className="bg-surface rounded-xl p-3 w-full sm:w-72">
      <label className="text-xs text-muted font-semibold" htmlFor={`exclude-${userId}`}>سبب الإخفاء (بيتسجّل)</label>
      <textarea id={`exclude-${userId}`} rows={2} value={reason} maxLength={EXCLUDE_REASON_MAX} onChange={(e) => { setReason(e.target.value); setError(''); }} className="input-field mt-1" dir="auto" />
      {error && <p className="text-xs text-coral-dark font-semibold mt-1" role="alert">{error}</p>}
      <div className="flex gap-2 mt-2">
        <button type="button" disabled={busy} onClick={exclude} className="btn-danger !px-3 !py-1 text-xs">تأكيد الإخفاء</button>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="btn-ghost !px-3 !py-1 text-xs">إلغاء</button>
      </div>
    </div>
  );
}
