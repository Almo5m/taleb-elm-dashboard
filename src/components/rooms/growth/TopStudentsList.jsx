import { useState } from 'react';
import { EmptyState, Spinner, useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc } from '../../../lib/roomsApi';
import { loadTopStudents } from '../../../lib/roomsGrowthApi';
import { roomErrorText } from '../../../lib/rooms';
import { GROWTH_RPC, TOP_STUDENTS_DEFAULTS, buildSetAccessParams, validateTopStudentsQuery } from '../../../lib/roomsGrowth';

// أكتر الطلاب انتظامًا (admin_top_consistent_students): لاختيار أول دفعة للدعوات ولتقدير تكلفة المكافآت.
// canGrant بيظهر زرار منح الوصول (تاب الدعوات)، وغير كده قراءة بس.
export default function TopStudentsList({ canGrant = false }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [query, setQuery] = useState({ days: String(TOP_STUDENTS_DEFAULTS.days), limit: String(TOP_STUDENTS_DEFAULTS.limit) });
  const [error, setError] = useState('');
  const [state, setState] = useState({ loading: false, loaded: false, rows: [] });
  const [busyId, setBusyId] = useState(null);

  const run = async () => {
    const { error: problem, values } = validateTopStudentsQuery(query);
    if (problem) { setError(problem); return; }
    setError('');
    setState((s) => ({ ...s, loading: true }));
    const { rows, error: rpcError } = await loadTopStudents(values);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر تحميل الطلاب'), 'error', rpcError); setState({ loading: false, loaded: false, rows: [] }); return; }
    setState({ loading: false, loaded: true, rows });
  };

  const grant = async (s) => {
    const name = s.name || 'الطالب';
    const ok = await confirm(`منح ${name} وصول لغرف المذاكرة؟ هياخد أكواد دعوة تلقائيًا.`, { confirmLabel: 'منح الوصول' });
    if (!ok) return;
    setBusyId(s.userId);
    const { error: rpcError } = await callRoomRpc(GROWTH_RPC.setAccess, buildSetAccessParams(s.userId, true));
    setBusyId(null);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر منح الوصول'), 'error', rpcError); return; }
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: 'rooms_access_grant', targetType: 'user', targetId: s.userId, details: `منح وصول لغرف المذاكرة لـ ${name}` });
    toast('اتمنح الوصول');
    setState((prev) => ({ ...prev, rows: prev.rows.map((r) => (r.userId === s.userId ? { ...r, hasAccess: true } : r)) }));
  };

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold mb-1">أكتر الطلاب انتظامًا</p>
      <p className="text-xs text-muted mb-3">أيام المذاكرة بتتحسب من مزامنة إحصائيات الطالب (محدودة بالوقت الحقيقي وبحد ١٦ ساعة في اليوم). البيانات من جهاز الطالب، فالتزوير الكامل مش ممكن نمنعه، والتكلفة محدودة بالحدود اللي في الإعدادات.</p>
      <div className="flex items-end gap-2 flex-wrap">
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="top-days">آخر كام يوم</label>
          <input id="top-days" type="number" min="1" max="365" value={query.days} onChange={(e) => setQuery((q) => ({ ...q, days: e.target.value }))} className="input-field mt-1 !w-28" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="top-limit">عدد الطلاب</label>
          <input id="top-limit" type="number" min="1" max="500" value={query.limit} onChange={(e) => setQuery((q) => ({ ...q, limit: e.target.value }))} className="input-field mt-1 !w-28" dir="ltr" />
        </div>
        <button type="button" onClick={run} disabled={state.loading} className="btn-primary text-sm">{state.loaded ? 'تحديث' : 'عرض'}</button>
      </div>
      {error && <p className="text-sm text-coral-dark font-semibold mt-2" role="alert">{error}</p>}

      {state.loading ? <Spinner /> : state.loaded && (
        state.rows.length === 0 ? <EmptyState icon="◇" title="مفيش طلاب" /> : (
          <div className="overflow-x-auto mt-4">
            <table className="w-full text-sm min-w-[480px]">
              <thead>
                <tr className="text-right text-xs text-muted border-b border-surface-line">
                  {['الطالب', 'أيام المذاكرة', 'إجمالي الدقايق', 'الوصول', ''].map((h) => <th key={h} className="py-2 px-2 font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-line">
                {state.rows.map((s) => (
                  <tr key={s.userId}>
                    <td className="py-2 px-2 font-semibold"><bdi>{s.name || 'حساب غير معروف'}</bdi></td>
                    <td className="py-2 px-2">{s.studyDays}</td>
                    <td className="py-2 px-2">{s.totalMinutes}</td>
                    <td className="py-2 px-2 text-xs">{s.hasAccess ? 'عنده وصول' : 'من غير وصول'}</td>
                    <td className="py-2 px-2 text-left">
                      {canGrant && !s.hasAccess && <button type="button" disabled={busyId === s.userId} onClick={() => grant(s)} className="btn-ghost !px-3 !py-1 text-xs">منح وصول</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}
