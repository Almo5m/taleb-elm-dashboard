import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { EmptyState, Spinner, Stamp, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { isMissingRelation } from '../../lib/clientErrors';
import { fetchProfileMap, personLabel } from '../../lib/roomsApi';
import { formatCairoDateTime, schemeLabel } from '../../lib/rooms';
import RoomsSetupNotice from './RoomsSetupNotice';
import RequestDecisionForm from './RequestDecisionForm';

// طلبات الغرف الخاصة اللي مستنية قرار (الأحدث الأول). القبول بنموذج السعر والمدة، والرفض بسبب إجباري بيظهر للطالب.
export default function RoomRequestsTab({ onChanged }) {
  const toast = useToast();
  const me = useAppUser();
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [requests, setRequests] = useState([]);
  const [owners, setOwners] = useState({});
  const [open, setOpen] = useState(null); // { id, mode: 'approve' | 'reject' }

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('rooms').select('*').eq('kind', 'private').eq('status', 'pending_approval').order('created_at', { ascending: false });
    if (error) {
      if (isMissingRelation(error)) setMissing(true); else toast('تعذّر تحميل طلبات الغرف', 'error', error);
      setLoading(false);
      return;
    }
    setMissing(false);
    setRequests(data || []);
    const { map, error: nameError } = await fetchProfileMap((data || []).map((r) => r.owner_id));
    if (nameError) toast('تعذّر تحميل أسماء أصحاب الطلبات', 'error', nameError);
    setOwners(map);
    setLoading(false);
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const decided = (request, action, details) => {
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'room', targetId: request.id, details });
    setOpen(null);
    load();
    onChanged?.();
  };

  if (loading) return <Spinner />;
  if (missing) return <RoomsSetupNotice />;
  if (requests.length === 0) return <EmptyState icon="◇" title="مفيش طلبات معلّقة" hint="طلبات الغرف الخاصة الجديدة هتظهر هنا." />;

  return (
    <ul className="space-y-3">
      {requests.map((r) => {
        const ownerName = personLabel(owners, r.owner_id);
        const isOpen = open?.id === r.id;
        return (
          <li key={r.id} className="card p-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="font-messiri font-bold text-lg" dir="auto">{r.name || 'غرفة من غير اسم'}</p>
                <p className="text-xs text-muted mt-0.5">من {ownerName} · {formatCairoDateTime(r.created_at)}</p>
              </div>
              <Stamp tone="amber">بانتظار الموافقة</Stamp>
            </div>

            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 mt-3 text-sm">
              <div className="col-span-2 sm:col-span-3"><dt className="text-[11px] text-muted font-semibold">الغرض</dt><dd dir="auto">{r.requested_purpose || '—'}</dd></div>
              <div><dt className="text-[11px] text-muted font-semibold">العدد المطلوب</dt><dd>{r.capacity ?? '—'}</dd></div>
              <div className="col-span-1 sm:col-span-2"><dt className="text-[11px] text-muted font-semibold">طريقة الدفع</dt><dd>{schemeLabel(r.payment_scheme)}</dd></div>
            </dl>

            {!isOpen && (
              <div className="flex gap-2 mt-4">
                <button type="button" onClick={() => setOpen({ id: r.id, mode: 'approve' })} className="btn-primary !px-4 !py-1.5 text-sm">قبول</button>
                <button type="button" onClick={() => setOpen({ id: r.id, mode: 'reject' })} className="btn-danger !px-4 !py-1.5 text-sm">رفض</button>
              </div>
            )}
            {isOpen && (
              <RequestDecisionForm
                request={r}
                ownerName={ownerName}
                mode={open.mode}
                onCancel={() => setOpen(null)}
                onDone={(action, details) => decided(r, action, details)}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
