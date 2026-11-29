import { useCallback, useEffect, useState } from 'react';
import { EmptyState, Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc } from '../../lib/roomsApi';
import { loadChallenges } from '../../lib/roomsEngagementApi';
import { formatCairoDateTime, roomErrorText } from '../../lib/rooms';
import {
  ENGAGEMENT_RPC, buildCreateChallengeParams, buildDeleteChallengeParams, buildUpdateChallengeParams, canEditChallenge, challengePercent,
  challengeStatusInfo, challengeToForm, emptyChallengeForm,
} from '../../lib/roomsEngagement';
import RoomsLoadError from './RoomsLoadError';
import ChallengeForm from './ChallengeForm';

// التحديات الجماعية. التقدم جماعي ومساهمات الأعضاء بالترتيب الأبجدي (مفيش لوحة صدارة ولا ترتيب بالأكتر).
// الغرف العامة مالهاش صاحب فالأدمن بيديرها من هنا، والخاصة بيديرها صاحبها (للأدمن قراءة بس).
export default function RoomChallengesPanel({ room }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const manageable = room.kind === 'public';
  const [state, setState] = useState({ loading: true, challenges: [], error: null });
  const [editing, setEditing] = useState(null); // 'new' | challenge id
  const [expanded, setExpanded] = useState(null);

  const load = useCallback(async () => {
    const { challenges, error } = await loadChallenges(room.id);
    setState({ loading: false, challenges, error });
  }, [room.id]);

  useEffect(() => { load(); }, [load]);

  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'room', targetId: room.id, details });

  const save = (challengeId) => async (values) => {
    const creating = !challengeId;
    const { error } = creating
      ? await callRoomRpc(ENGAGEMENT_RPC.createChallenge, buildCreateChallengeParams(room.id, values))
      : await callRoomRpc(ENGAGEMENT_RPC.updateChallenge, buildUpdateChallengeParams(challengeId, values));
    if (error) { toast(roomErrorText(error, creating ? 'تعذّر إنشاء التحدي' : 'تعذّر تعديل التحدي'), 'error', error); return; }
    audit(creating ? 'room_challenge_create' : 'room_challenge_update', `${creating ? 'إنشاء' : 'تعديل'} تحدي "${values.title}" في غرفة "${room.name}"`);
    toast(creating ? 'اتعمل التحدي' : 'اتعدّل التحدي');
    setEditing(null);
    load();
  };

  const remove = async (c) => {
    const ok = await confirm(`حذف التحدي "${c.title}"؟ مساهمات الأعضاء فيه هتتمسح.`, { danger: true, confirmLabel: 'حذف التحدي' });
    if (!ok) return;
    const { error } = await callRoomRpc(ENGAGEMENT_RPC.deleteChallenge, buildDeleteChallengeParams(c.id));
    if (error) { toast(roomErrorText(error, 'تعذّر حذف التحدي'), 'error', error); return; }
    audit('room_challenge_delete', `حذف تحدي "${c.title}" من غرفة "${room.name}"`);
    toast('اتحذف التحدي');
    load();
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل التحديات" />;

  return (
    <div>
      {!manageable && <p className="text-xs text-muted mb-3">التحديات في الغرف الخاصة بيديرها صاحب الغرفة من التطبيق. هنا قراءة بس.</p>}
      {manageable && editing === null && <button type="button" onClick={() => setEditing('new')} className="btn-primary !px-4 !py-1.5 text-sm mb-4">تحدي جديد</button>}
      {editing === 'new' && <ChallengeForm initial={emptyChallengeForm()} creating submitLabel="إنشاء التحدي" onSubmit={save(null)} onCancel={() => setEditing(null)} />}

      {state.challenges.length === 0 ? (
        <EmptyState icon="◇" title="مفيش تحديات لسه" />
      ) : (
        <ul className="space-y-3">
          {state.challenges.map((c) => {
            const info = challengeStatusInfo(c.status);
            const percent = challengePercent(c);
            return (
              <li key={c.id} className="border border-surface-line rounded-xl p-3">
                {editing === c.id ? (
                  <ChallengeForm initial={challengeToForm(c)} creating={false} submitLabel="حفظ التعديل" onSubmit={save(c.id)} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <p className="font-semibold"><bdi>{c.title}</bdi></p>
                        <p className="text-xs text-muted mt-0.5 flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${info.dot}`} aria-hidden="true" />{info.label}</span>
                          <span>· من {formatCairoDateTime(c.starts_at)} لحد {formatCairoDateTime(c.ends_at)}</span>
                        </p>
                      </div>
                      {manageable && (
                        <div className="flex gap-2 shrink-0">
                          {canEditChallenge(c) && <button type="button" onClick={() => setEditing(c.id)} className="btn-ghost !px-3 !py-1 text-xs">تعديل</button>}
                          <button type="button" onClick={() => remove(c)} className="btn-danger !px-3 !py-1 text-xs">حذف</button>
                        </div>
                      )}
                    </div>
                    {c.description && <p className="text-sm text-muted mt-2" dir="auto">{c.description}</p>}
                    <div className="mt-3">
                      <div className="h-2 rounded-full bg-surface overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={`تقدم ${c.title}`}>
                        <div className="h-full bg-forest" style={{ width: `${percent}%` }} />
                      </div>
                      <p className="text-xs mt-1">{c.total} من {c.target} <bdi>{c.unit}</bdi> ({percent}%)</p>
                    </div>
                    <button type="button" onClick={() => setExpanded(expanded === c.id ? null : c.id)} className="text-xs font-semibold mt-2 hover:underline" aria-expanded={expanded === c.id}>
                      مساهمات الأعضاء ({c.contributors.length})
                    </button>
                    {expanded === c.id && (
                      <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1 text-sm">
                        {c.contributors.length === 0 && <li className="text-xs text-muted">مفيش مساهمات لسه.</li>}
                        {c.contributors.map((p) => (
                          <li key={p.user_id} className="flex justify-between gap-2 bg-surface rounded-lg px-3 py-1.5">
                            <bdi>{p.name || 'حساب غير معروف'}</bdi>
                            <span className="text-xs text-muted">{p.amount}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
