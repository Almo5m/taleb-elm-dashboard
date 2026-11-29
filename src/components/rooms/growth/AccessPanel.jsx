import { useCallback, useEffect, useMemo, useState } from 'react';
import { EmptyState, Spinner, useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc, fetchProfileMap, personLabel } from '../../../lib/roomsApi';
import { loadAccessRows, loadInviteRows } from '../../../lib/roomsGrowthApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import {
  FAST_USE_MINUTES, GROWTH_RPC, HEAVY_INVITER_MIN, buildInviteTree, buildSetAccessParams, fastUsedInvites, heavyInviters, inviteStats, isAccessActive,
} from '../../../lib/roomsGrowth';
import RoomsLoadError from '../RoomsLoadError';

const VIA = { invite: 'بدعوة', admin: 'من الأدمن' };

// الوصول والدعوات: شجرة (مين دعا مين)، أعداد الأكواد، وإشارات للمراجعة (مش إدانة). سحب الوصول بتأكيد.
export default function AccessPanel({ refreshKey = 0 }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [state, setState] = useState({ loading: true, access: [], invites: [], names: {}, truncated: false, error: null });

  const load = useCallback(async () => {
    const [access, invites] = await Promise.all([loadAccessRows(), loadInviteRows()]);
    const error = access.error || invites.error;
    if (error) { setState({ loading: false, access: [], invites: [], names: {}, truncated: false, error }); return; }
    const people = await fetchProfileMap([
      ...access.rows.flatMap((r) => [r.user_id, r.invited_by]),
      ...invites.rows.flatMap((r) => [r.owner_id, r.used_by]),
    ]);
    setState({ loading: false, access: access.rows, invites: invites.rows, names: people.map, truncated: !!(access.truncated || invites.truncated), error: null });
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const tree = useMemo(() => buildInviteTree(state.access), [state.access]);
  const stats = useMemo(() => inviteStats(state.invites), [state.invites]);
  const heavy = useMemo(() => heavyInviters(state.access), [state.access]);
  const fast = useMemo(() => fastUsedInvites(state.invites), [state.invites]);
  const activeCount = state.access.filter(isAccessActive).length;

  const revoke = async (row) => {
    const name = personLabel(state.names, row.user_id);
    const ok = await confirm(`سحب وصول ${name}؟ أكواده بتبقى باطلة لو مش عضو في غرفة. الأعضاء في غرف وصولهم بيفضل.`, { danger: true, confirmLabel: 'سحب الوصول' });
    if (!ok) return;
    const { error } = await callRoomRpc(GROWTH_RPC.setAccess, buildSetAccessParams(row.user_id, false));
    if (error) { toast(roomErrorText(error, 'تعذّر سحب الوصول'), 'error', error); return; }
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: 'rooms_access_revoke', targetType: 'user', targetId: row.user_id, details: `سحب وصول لغرف المذاكرة من ${name}` });
    toast('اتسحب الوصول');
    load();
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل الوصول والدعوات" />;

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        {[['لهم وصول', activeCount], ['أكواد الدعوة', stats.total], ['مستخدمة', stats.used], ['غير مستخدمة', stats.unused]].map(([label, value]) => (
          <div key={label} className="bg-surface rounded-xl p-3"><dt className="text-[11px] text-muted font-semibold">{label}</dt><dd className="font-bold text-lg">{value}</dd></div>
        ))}
      </dl>
      {state.truncated && <p className="text-xs text-muted">بنعرض آخر ٢٠٠٠ صف بس.</p>}

      <div className="card p-4">
        <p className="font-semibold text-sm mb-1">إشارات للمراجعة</p>
        <p className="text-[11px] text-muted mb-3">مؤشرات بس مش إدانة: ممكن تكون عادية. راجعها بنفسك قبل أي إجراء.</p>
        {heavy.length === 0 && fast.length === 0 ? <p className="text-sm text-muted">مفيش إشارات دلوقتي.</p> : (
          <ul className="space-y-1 text-sm">
            {heavy.map((h) => <li key={h.userId}><b><bdi>{personLabel(state.names, h.userId)}</bdi></b> دعا {h.count} حسابات (الحد للتنبيه {HEAVY_INVITER_MIN})</li>)}
            {fast.map((f) => (
              <li key={f.id ?? f.code}>كود من <bdi>{personLabel(state.names, f.owner_id)}</bdi> اتستخدم خلال {FAST_USE_MINUTES} دقايق من إنشائه بواسطة <bdi>{personLabel(state.names, f.used_by)}</bdi></li>
            ))}
          </ul>
        )}
      </div>

      <div className="card p-4">
        <p className="font-semibold text-sm mb-3">شجرة الدعوات (مين دعا مين)</p>
        {tree.length === 0 ? <EmptyState icon="◇" title="مفيش حد له وصول لسه" /> : (
          <ul className="space-y-1">
            {tree.map(({ row, depth, children }) => (
              <li key={row.user_id} style={{ paddingInlineStart: `${depth * 20}px` }} className="flex items-center justify-between gap-3 text-sm bg-surface rounded-lg px-3 py-1.5">
                <span className="min-w-0 truncate">
                  <b><bdi>{personLabel(state.names, row.user_id)}</bdi></b>
                  <span className="text-xs text-muted"> · {VIA[row.via] || row.via || '—'}{row.invited_by ? ` من ${personLabel(state.names, row.invited_by)}` : ''}{children ? ` · دعا ${children}` : ''} · {formatCairoDateTime(row.granted_at)}</span>
                </span>
                {isAccessActive(row)
                  ? <button type="button" onClick={() => revoke(row)} className="btn-ghost !px-3 !py-0.5 text-[11px] shrink-0">سحب الوصول</button>
                  : <span className="text-[11px] text-muted shrink-0">اتسحب</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
