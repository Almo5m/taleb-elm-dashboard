import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { CopyText, EmptyState, Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc, fetchProfileMap, personLabel } from '../../lib/roomsApi';
import {
  ROOMS_RPC, buildReissueParams, extractCodes, filterCodes, formatCairoDateTime, formatInviteCode, isCodeUsed,
  isCodeRevoked, normalizeCodeRow, roomErrorText,
} from '../../lib/rooms';
import InviteCodesList from './InviteCodesList';

const FILTERS = [
  { key: 'all', label: 'الكل' },
  { key: 'unused', label: 'غير مستخدم' },
  { key: 'used', label: 'مستخدم' },
];

// أكواد الدعوة لغرفة: اتصدر لمين، استخدمه مين ومتى، وإعادة إصدار لكود غير مستخدم (لو اتسرّب أو ضاع).
export default function RoomCodesPanel({ room }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [state, setState] = useState({ loading: true, rows: [], people: {} });
  const [filter, setFilter] = useState('all');
  const [busyCode, setBusyCode] = useState(null);
  const [fresh, setFresh] = useState([]);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('room_invite_codes').select('*').eq('room_id', room.id);
    if (error) { toast('تعذّر تحميل الأكواد', 'error', error); setState({ loading: false, rows: [], people: {} }); return; }
    const rows = (data || []).map(normalizeCodeRow);
    const { map } = await fetchProfileMap(rows.flatMap((r) => [r.issuedTo, r.usedBy]));
    setState({ loading: false, rows, people: map });
  }, [room.id, toast]);

  useEffect(() => { load(); }, [load]);

  const reissue = async (row) => {
    const ok = await confirm(`إعادة إصدار الكود ${formatInviteCode(row.code)}؟ الكود القديم هيتبطل.`, { danger: true, confirmLabel: 'أعد الإصدار' });
    if (!ok) return;
    setBusyCode(row.id);
    const { data, error } = await callRoomRpc(ROOMS_RPC.reissueCode, buildReissueParams(row.id));
    setBusyCode(null);
    if (error) {
      toast(roomErrorText(error, 'تعذّرت إعادة إصدار الكود'), 'error', error);
      return;
    }
    setFresh(extractCodes(data));
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_code_reissue', targetType: 'room', targetId: room.id, details: `إعادة إصدار كود في غرفة "${room.name}"` });
    toast('اتصدر كود جديد');
    load();
  };

  if (state.loading) return <Spinner />;
  const visible = filterCodes(state.rows, filter);

  return (
    <div>
      <InviteCodesList codes={fresh} title="الكود الجديد" onClose={() => setFresh([])} />
      <div className="flex gap-2 mb-3 flex-wrap" role="group" aria-label="فلتر الأكواد">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
            className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${filter === f.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {f.label}
          </button>
        ))}
      </div>
      {visible.length === 0 ? (
        <EmptyState
          icon="◇"
          title="مفيش أكواد"
          hint={room.kind === 'public' ? 'الغرف العامة العادية مفيهاش أكواد: الطالب الدافع بيدخل الغرفة مباشرة. الأكواد بتطلع بس لو طالب دفع أكتر من مقعد.' : 'الأكواد بتطلع بس لو صاحب الغرفة دفع لأصحابه، أو طالب دفع أكتر من مقعد.'}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="text-right text-xs text-muted border-b border-surface-line">
                <th className="py-2 px-2 font-semibold">الكود</th>
                <th className="py-2 px-2 font-semibold">اتصدر لـ</th>
                <th className="py-2 px-2 font-semibold">استخدمه</th>
                <th className="py-2 px-2 font-semibold" />
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-line">
              {visible.map((r) => (
                <tr key={r.id ?? r.code}>
                  <td className="py-2 px-2 font-mono font-bold tracking-wider" dir="ltr"><CopyText value={formatInviteCode(r.code)}>{formatInviteCode(r.code)}</CopyText></td>
                  <td className="py-2 px-2">{r.issuedTo ? personLabel(state.people, r.issuedTo) : <span className="text-muted text-xs">بيوزعه صاحب الغرفة</span>}</td>
                  <td className="py-2 px-2">
                    {isCodeUsed(r) ? (
                      <>
                        <span className="block">{personLabel(state.people, r.usedBy)}</span>
                        <span className="block text-[11px] text-muted">{formatCairoDateTime(r.usedAt)}</span>
                      </>
                    ) : isCodeRevoked(r) ? <span className="text-muted text-xs">ملغي</span> : <span className="text-muted text-xs">لسه</span>}
                  </td>
                  <td className="py-2 px-2 text-left">
                    {!isCodeUsed(r) && !isCodeRevoked(r) && (
                      <button type="button" disabled={busyCode === r.id} onClick={() => reissue(r)} className="btn-ghost !px-3 !py-1 text-xs">إعادة إصدار</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
