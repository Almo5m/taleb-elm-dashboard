import { useCallback, useEffect, useState } from 'react';
import { EmptyState, Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc, loadActiveMembers, loadRoomTasks } from '../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText, statusInfo } from '../../lib/rooms';
import {
  CONTENT_RPC, buildCreateTaskParams, buildDeleteTaskParams, buildUpdateTaskParams, canManageContent, emptyTaskForm,
  priorityLabel, taskProgress, taskStatusLabel, taskToForm,
} from '../../lib/roomsContent';
import RoomsLoadError from './RoomsLoadError';
import TaskForm from './TaskForm';

const PRIORITY_DOT = { low: 'bg-slate-400', medium: 'bg-amber-500', high: 'bg-red-500' };

// مهام الغرفة. الغرف العامة مالهاش صاحب فالأدمن هو اللي بيديرها من هنا.
export default function RoomTasksPanel({ room }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const manageable = canManageContent(room.status);
  const [state, setState] = useState({ loading: true, tasks: [], error: null });
  const [members, setMembers] = useState({ list: [], error: '' });
  const [editing, setEditing] = useState(null); // 'new' | task id
  const [expanded, setExpanded] = useState(null);

  const load = useCallback(async () => {
    const { tasks, error } = await loadRoomTasks(room.id);
    setState({ loading: false, tasks, error });
  }, [room.id]);

  useEffect(() => { load(); }, [load]);

  // الأعضاء بيتحمّلوا أول مرة النموذج يتفتح بس
  const openForm = async (which) => {
    setEditing(which);
    const { members: list, error } = await loadActiveMembers(room.id);
    setMembers({ list, error: error ? roomErrorText(error, error.message) : '' });
  };

  const audit = (action, details, targetId) =>
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'room', targetId, details });

  const save = (taskId) => async (values) => {
    const creating = !taskId;
    const { data, error } = creating
      ? await callRoomRpc(CONTENT_RPC.createTask, buildCreateTaskParams(room.id, values))
      : await callRoomRpc(CONTENT_RPC.updateTask, buildUpdateTaskParams(taskId, values));
    if (error) { toast(roomErrorText(error, creating ? 'تعذّرت إضافة المهمة' : 'تعذّر تعديل المهمة'), 'error', error); return false; }
    audit(creating ? 'room_task_create' : 'room_task_update', `${creating ? 'إضافة' : 'تعديل'} مهمة "${values.title}" في غرفة "${room.name}"`, room.id);
    toast(creating ? 'اتضافت المهمة' : 'اتعدّلت المهمة');
    setEditing(null);
    load();
    return data ?? true;
  };

  const remove = async (task) => {
    const ok = await confirm(`حذف المهمة "${task.title}"؟ تقدم الأعضاء فيها هيتمسح.`, { danger: true, confirmLabel: 'حذف المهمة' });
    if (!ok) return;
    const { error } = await callRoomRpc(CONTENT_RPC.deleteTask, buildDeleteTaskParams(task.id));
    if (error) { toast(roomErrorText(error, 'تعذّر حذف المهمة'), 'error', error); return; }
    audit('room_task_delete', `حذف مهمة "${task.title}" من غرفة "${room.name}"`, room.id);
    toast('اتحذفت المهمة');
    load();
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل المهام" />;

  return (
    <div>
      {!manageable && <p className="text-xs text-muted mb-3">التعديل على المهام مش متاح في الحالة دي ({statusInfo(room.status).label}). المتاح بس للغرف اللي بتتجمّع أو شغالة أو في فترة سماح.</p>}
      {manageable && editing === null && (
        <button type="button" onClick={() => openForm('new')} className="btn-primary !px-4 !py-1.5 text-sm mb-4">مهمة جديدة</button>
      )}
      {editing === 'new' && (
        <TaskForm initial={emptyTaskForm()} members={members.list} membersError={members.error} submitLabel="إضافة المهمة" onSubmit={save(null)} onCancel={() => setEditing(null)} />
      )}

      {state.tasks.length === 0 ? (
        <EmptyState icon="◇" title="مفيش مهام لسه" />
      ) : (
        <ul className="space-y-3">
          {state.tasks.map((t) => {
            const progress = taskProgress(t);
            return (
              <li key={t.id} className="border border-surface-line rounded-xl p-3">
                {editing === t.id ? (
                  <TaskForm initial={taskToForm(t)} members={members.list} membersError={members.error} submitLabel="حفظ التعديل" onSubmit={save(t.id)} onCancel={() => setEditing(null)} />
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <p className="font-semibold"><bdi>{t.title}</bdi></p>
                        <p className="text-xs text-muted mt-0.5 flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1.5"><span className={`w-2 h-2 rounded-full ${PRIORITY_DOT[t.priority] || 'bg-slate-300'}`} aria-hidden="true" />{priorityLabel(t.priority)}</span>
                          {t.subject && <span>· <bdi>{t.subject}</bdi></span>}
                          <span>· {t.due_at ? `الموعد ${formatCairoDateTime(t.due_at)}` : 'من غير موعد'}</span>
                          <span>· {t.for_all ? 'للكل' : 'لمسؤولين محددين'}</span>
                        </p>
                      </div>
                      {manageable && (
                        <div className="flex gap-2 shrink-0">
                          <button type="button" onClick={() => openForm(t.id)} className="btn-ghost !px-3 !py-1 text-xs">تعديل</button>
                          <button type="button" onClick={() => remove(t)} className="btn-danger !px-3 !py-1 text-xs">حذف</button>
                        </div>
                      )}
                    </div>
                    {t.description && <p className="text-sm text-muted mt-2" dir="auto">{t.description}</p>}
                    <button type="button" onClick={() => setExpanded(expanded === t.id ? null : t.id)} className="text-xs font-semibold mt-2 hover:underline" aria-expanded={expanded === t.id}>
                      التقدم: {progress.done} من {progress.total} خلّصوها{progress.percent !== null ? ` (${progress.percent}%)` : ''}
                    </button>
                    {expanded === t.id && (
                      <ul className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1 text-sm">
                        {t.assignees.length === 0 && <li className="text-muted text-xs">مفيش مسؤولين نشطين.</li>}
                        {t.assignees.map((a) => (
                          <li key={a.user_id} className="flex justify-between gap-2 bg-surface rounded-lg px-3 py-1.5">
                            <bdi>{a.name || 'حساب غير معروف'}</bdi>
                            <span className="text-xs text-muted">{taskStatusLabel(a.status)}</span>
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
