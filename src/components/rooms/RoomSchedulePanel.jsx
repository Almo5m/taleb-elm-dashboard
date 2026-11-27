import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { EmptyState, Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc, loadRoomTasks } from '../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText, statusInfo } from '../../lib/rooms';
import {
  CONTENT_RPC, buildCreateEventParams, buildDeleteEventParams, buildUpdateEventParams, canManageContent, emptyEventForm,
  eventKindLabel, eventToForm,
} from '../../lib/roomsContent';
import RoomsLoadError from './RoomsLoadError';
import EventForm from './EventForm';

// جدول الغرفة (أحداث مرتبة بالميعاد). القراءة من room_events مباشرة، والكتابة بدوال الأدمن.
export default function RoomSchedulePanel({ room }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const manageable = canManageContent(room.status);
  const [state, setState] = useState({ loading: true, events: [], error: null });
  const [tasks, setTasks] = useState([]);
  const [editing, setEditing] = useState(null); // 'new' | event id

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('room_events').select('*').eq('room_id', room.id).order('starts_at', { ascending: true });
    setState({ loading: false, events: data || [], error });
  }, [room.id]);

  useEffect(() => { load(); }, [load]);

  // المهام بتتحمّل لما نموذج الإضافة يتفتح (للربط بمهمة)
  const openNew = async () => {
    setEditing('new');
    const res = await loadRoomTasks(room.id);
    setTasks(res.error ? [] : res.tasks);
  };

  const audit = (action, details) =>
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'room', targetId: room.id, details });

  const save = (eventId) => async (values) => {
    const creating = !eventId;
    const { error } = creating
      ? await callRoomRpc(CONTENT_RPC.createEvent, buildCreateEventParams(room.id, values))
      : await callRoomRpc(CONTENT_RPC.updateEvent, buildUpdateEventParams(eventId, values));
    if (error) { toast(roomErrorText(error, creating ? 'تعذّرت إضافة الحدث' : 'تعذّر تعديل الحدث'), 'error', error); return false; }
    audit(creating ? 'room_event_create' : 'room_event_update', `${creating ? 'إضافة' : 'تعديل'} حدث "${values.title}" في جدول غرفة "${room.name}"`);
    toast(creating ? 'اتضاف الحدث' : 'اتعدّل الحدث');
    setEditing(null);
    load();
    return true;
  };

  const remove = async (event) => {
    const ok = await confirm(`حذف الحدث "${event.title}" من الجدول؟`, { danger: true, confirmLabel: 'حذف الحدث' });
    if (!ok) return;
    const { error } = await callRoomRpc(CONTENT_RPC.deleteEvent, buildDeleteEventParams(event.id));
    if (error) { toast(roomErrorText(error, 'تعذّر حذف الحدث'), 'error', error); return; }
    audit('room_event_delete', `حذف حدث "${event.title}" من جدول غرفة "${room.name}"`);
    toast('اتحذف الحدث');
    load();
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل الجدول" />;

  return (
    <div>
      {!manageable && <p className="text-xs text-muted mb-3">التعديل على الجدول مش متاح في الحالة دي ({statusInfo(room.status).label}). المتاح بس للغرف اللي بتتجمّع أو شغالة أو في فترة سماح.</p>}
      {manageable && editing === null && <button type="button" onClick={openNew} className="btn-primary !px-4 !py-1.5 text-sm mb-4">حدث جديد</button>}
      {editing === 'new' && <EventForm initial={emptyEventForm()} tasks={tasks} creating submitLabel="إضافة الحدث" onSubmit={save(null)} onCancel={() => setEditing(null)} />}

      {state.events.length === 0 ? (
        <EmptyState icon="◇" title="الجدول فاضي" />
      ) : (
        <ul className="space-y-3">
          {state.events.map((e) => (
            <li key={e.id} className="border border-surface-line rounded-xl p-3">
              {editing === e.id ? (
                <EventForm initial={eventToForm(e)} tasks={[]} creating={false} submitLabel="حفظ التعديل" onSubmit={save(e.id)} onCancel={() => setEditing(null)} />
              ) : (
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="font-semibold"><bdi>{e.title}</bdi></p>
                    <p className="text-xs text-muted mt-0.5">
                      {eventKindLabel(e.kind)} · {formatCairoDateTime(e.starts_at)}{e.ends_at ? ` ← ${formatCairoDateTime(e.ends_at)}` : ''}{e.task_id ? ' · مربوط بمهمة' : ''}
                    </p>
                    {e.description && <p className="text-sm text-muted mt-1" dir="auto">{e.description}</p>}
                  </div>
                  {manageable && (
                    <div className="flex gap-2 shrink-0">
                      <button type="button" onClick={() => setEditing(e.id)} className="btn-ghost !px-3 !py-1 text-xs">تعديل</button>
                      <button type="button" onClick={() => remove(e)} className="btn-danger !px-3 !py-1 text-xs">حذف</button>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
