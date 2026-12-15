import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState, Spinner, useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { supabase } from '../../../supabaseClient';
import { logAction } from '../../../lib/audit';
import { callRoomRpc, fetchRoomNames } from '../../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import { STUDY_RPC, buildResolveProfileReportParams, normalizeProfileReport, safeAvatarUrl, sortProfileReports } from '../../../lib/roomsStudy';
import RoomsLoadError from '../RoomsLoadError';

// بلاغات الأسماء والصور في بروفايل الرومات: الاسم الحقيقي والصورة (الاسم المستعار اتلغى من تحديث ١٥).
// «تجاهل» بيقفل البلاغ، و«إعادة ضبط» بيرجّع البروفايل للافتراضي (الاسم الحقيقي وصورة الحساب) ويقفل كل بلاغاته المفتوحة.
export default function ProfileReportsTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [state, setState] = useState({ loading: true, rows: [], rooms: {}, error: null });
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc(STUDY_RPC.profileReports);
    if (error) { setState({ loading: false, rows: [], rooms: {}, error }); return; }
    const rows = (Array.isArray(data) ? data : []).map(normalizeProfileReport);
    const rooms = await fetchRoomNames(rows.map((r) => r.roomId));
    setState({ loading: false, rows, rooms: rooms.map, error: null });
  }, []);

  useEffect(() => { load(); }, [load]);

  const sorted = useMemo(() => sortProfileReports(state.rows), [state.rows]);

  const resolve = async (report, reset) => {
    if (reset) {
      const ok = await confirm(`إعادة ضبط بروفايل ${report.realName || 'الطالب'} للافتراضي (اسمه الحقيقي وصورة حسابه)؟ ده بيقفل كل بلاغاته المفتوحة.`, { danger: true, confirmLabel: 'إعادة ضبط' });
      if (!ok) return;
    }
    setBusyId(report.id);
    const { error } = await callRoomRpc(STUDY_RPC.resolveProfileReport, buildResolveProfileReportParams(report.id, reset));
    setBusyId(null);
    if (error) { toast(roomErrorText(error, 'تعذّر حفظ القرار'), 'error', error); return; }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_profile_report_resolve', targetType: 'user', targetId: report.targetUserId,
      details: `${reset ? 'إعادة ضبط بروفايل' : 'تجاهل بلاغ بروفايل'} ${report.realName || ''}`,
    });
    toast(reset ? 'اتعمل ضبط للبروفايل' : 'اتقفل البلاغ');
    load();
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل بلاغات الأسماء والصور" />;
  if (sorted.length === 0) return <EmptyState icon="◇" title="مفيش بلاغات أسماء أو صور" hint="بلاغات الطلاب على أسماء وصور زمايلهم في الرومات بتظهر هنا." />;

  return (
    <ul className="space-y-3">
      {sorted.map((r) => {
        const avatar = safeAvatarUrl(r.avatarUrl);
        return (
          <li key={r.id} className="card p-4">
            <div className="flex items-start gap-4 flex-wrap">
              <div className="w-16 h-16 rounded-xl bg-surface overflow-hidden shrink-0 flex items-center justify-center text-xs text-muted text-center">
                {avatar ? <img src={avatar} alt="صورة البروفايل المبلّغ عنها" referrerPolicy="no-referrer" loading="lazy" className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} /> : (r.avatarKind || 'من غير صورة')}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm">
                  الاسم الحقيقي: <b><bdi>{r.targetUserId ? <Link to={`/accounts/${r.targetUserId}`} className="hover:underline">{r.realName || 'حساب غير معروف'}</Link> : r.realName || '—'}</bdi></b>
                </p>
                <p className="text-xs text-muted mt-0.5">غرفة <bdi>{state.rooms[r.roomId] || '—'}</bdi> · {formatCairoDateTime(r.createdAt)} · {r.reportsCount} {r.reportsCount === 1 ? 'بلاغ' : 'بلاغات'} على نفس الطالب</p>
                {r.reason && <p className="text-sm mt-1" dir="auto"><span className="text-xs text-muted">السبب: </span>{r.reason}</p>}
              </div>
            </div>
            <div className="flex gap-2 mt-3">
              <button type="button" disabled={busyId === r.id} onClick={() => resolve(r, false)} className="btn-ghost !px-4 !py-1.5 text-sm">تجاهل</button>
              <button type="button" disabled={busyId === r.id} onClick={() => resolve(r, true)} className="btn-danger !px-4 !py-1.5 text-sm">إعادة ضبط</button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
