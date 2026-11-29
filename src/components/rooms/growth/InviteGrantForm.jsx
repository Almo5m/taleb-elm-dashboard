import { useState } from 'react';
import { useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc } from '../../../lib/roomsApi';
import { roomErrorText } from '../../../lib/rooms';
import { GROWTH_RPC, INVITE_GRANT_MAX, buildGrantInvitesParams, buildSetAccessParams, validateInviteGrant } from '../../../lib/roomsGrowth';
import StudentPicker from '../../ai/StudentPicker';

// منح وصول لطالب بعينه أو أكواد دعوة زيادة (١ لـ ٢٠). كل واحد له وصول بياخد أكواده تلقائيًا من التطبيق.
export default function InviteGrantForm({ onDone }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [student, setStudent] = useState(null);
  const [count, setCount] = useState('3');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'user', targetId: student.id, details });
  const name = () => student.name || student.email;

  const grantAccess = async () => {
    if (!student?.id) { setError('اختار الطالب'); return; }
    if (!(await confirm(`منح ${name()} وصول لغرف المذاكرة؟`, { confirmLabel: 'منح الوصول' }))) return;
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(GROWTH_RPC.setAccess, buildSetAccessParams(student.id, true));
    setBusy(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر منح الوصول'), 'error', rpcError); return; }
    audit('rooms_access_grant', `منح وصول لغرف المذاكرة لـ ${name()}`);
    toast('اتمنح الوصول');
    onDone?.();
  };

  const grantInvites = async () => {
    if (!student?.id) { setError('اختار الطالب'); return; }
    const { error: problem, count: n } = validateInviteGrant(count);
    if (problem) { setError(problem); return; }
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(GROWTH_RPC.grantInvites, buildGrantInvitesParams(student.id, n));
    setBusy(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر منح الأكواد'), 'error', rpcError); return; }
    audit('rooms_invites_grant', `منح ${n} أكواد دعوة زيادة لـ ${name()}`);
    toast(`اتمنح ${n} أكواد`);
    onDone?.();
  };

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold mb-3">منح وصول أو أكواد دعوة</p>
      <p className="text-xs text-muted font-semibold mb-1">الطالب</p>
      <StudentPicker value={student} onChange={(s) => { setStudent(s); setError(''); }} />
      <div className="flex items-end gap-2 flex-wrap mt-3">
        <button type="button" onClick={grantAccess} disabled={busy} className="btn-primary text-sm">منح وصول</button>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="invite-count">أكواد زيادة (١ لـ {INVITE_GRANT_MAX})</label>
          <input id="invite-count" type="number" min="1" max={INVITE_GRANT_MAX} value={count} onChange={(e) => { setCount(e.target.value); setError(''); }} className="input-field mt-1 !w-24" dir="ltr" />
        </div>
        <button type="button" onClick={grantInvites} disabled={busy} className="btn-ghost text-sm">منح الأكواد</button>
      </div>
      {error && <p className="text-sm text-coral-dark font-semibold mt-2" role="alert">{error}</p>}
    </div>
  );
}
