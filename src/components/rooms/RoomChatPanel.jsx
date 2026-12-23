import { useCallback, useEffect, useState } from 'react';
import { EmptyState, Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc, countRecentMessages, fetchProfileMap, loadRoomMessages, notifyModerationChanged, personLabel } from '../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../lib/rooms';
import {
  ANNOUNCEMENT_MAX_DEFAULT, CHAT_PAGE, MESSAGE_STATE_LABELS, MODERATION_RPC, buildAnnouncementParams, buildDeleteMessageParams, buildPinParams,
  messageState, validateAnnouncement,
} from '../../lib/roomsModeration';
import { canManageContent } from '../../lib/roomsContent';
import RoomsLoadError from './RoomsLoadError';
import OriginalText from './OriginalText';

// محادثة الغرفة للأدمن: كل الرسايل من الجدول مباشرة (بما فيها المخفي والمحذوف)، حذف مباشر،
// ونشر وتثبيت إعلانات (الغرف العامة مالهاش صاحب فالأدمن هو اللي بينشر فيها).
export default function RoomChatPanel({ room }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const manageable = canManageContent(room.status);
  const [state, setState] = useState({ loading: true, rows: [], hasMore: false, names: {}, error: null });
  const [weekCount, setWeekCount] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [pin, setPin] = useState(false);
  const [formError, setFormError] = useState('');
  const [posting, setPosting] = useState(false);

  const load = useCallback(async () => {
    const [page, count] = await Promise.all([loadRoomMessages(room.id, { size: CHAT_PAGE }), countRecentMessages(room.id)]);
    setWeekCount(count.count);
    if (page.error) { setState({ loading: false, rows: [], hasMore: false, names: {}, error: page.error }); return; }
    const people = await fetchProfileMap(page.rows.map((m) => m.author_id));
    setState({ loading: false, rows: page.rows, hasMore: page.hasMore, names: people.map, error: null });
  }, [room.id]);

  useEffect(() => { load(); }, [load]);

  const more = async () => {
    setLoadingMore(true);
    const last = state.rows[state.rows.length - 1];
    const page = await loadRoomMessages(room.id, { beforeId: last.id, size: CHAT_PAGE });
    setLoadingMore(false);
    if (page.error) { toast('تعذّر تحميل رسايل أقدم', 'error', page.error); return; }
    const people = await fetchProfileMap(page.rows.map((m) => m.author_id));
    setState((s) => ({ ...s, rows: [...s.rows, ...page.rows], hasMore: page.hasMore, names: { ...s.names, ...people.map } }));
  };

  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'room', targetId: room.id, details });

  const post = async () => {
    const { error: problem, body } = validateAnnouncement(announcement, { max: ANNOUNCEMENT_MAX_DEFAULT });
    if (problem) { setFormError(problem); return; }
    setPosting(true);
    const { error } = await callRoomRpc(MODERATION_RPC.postAnnouncement, buildAnnouncementParams(room.id, body, pin));
    setPosting(false);
    if (error) { toast(roomErrorText(error, 'تعذّر نشر الإعلان'), 'error', error); return; }
    audit('room_announcement_post', `نشر إعلان${pin ? ' مثبّت' : ''} في غرفة "${room.name}"`);
    toast('اتنشر الإعلان');
    setAnnouncement('');
    setPin(false);
    load();
  };

  const togglePin = async (m) => {
    const { error } = await callRoomRpc(MODERATION_RPC.setPinned, buildPinParams(m.id, !m.is_pinned));
    if (error) { toast(roomErrorText(error, 'تعذّر تغيير التثبيت'), 'error', error); return; }
    audit('room_message_pin', `${m.is_pinned ? 'إلغاء تثبيت' : 'تثبيت'} رسالة في غرفة "${room.name}"`);
    load();
  };

  const remove = async (m) => {
    const ok = await confirm('حذف الرسالة دي نهائيًا من العرض؟', { danger: true, confirmLabel: 'حذف الرسالة' });
    if (!ok) return;
    const { error } = await callRoomRpc(MODERATION_RPC.deleteMessage, buildDeleteMessageParams(m.id, 'حذف من الإدارة'));
    if (error) { toast(roomErrorText(error, 'تعذّر حذف الرسالة'), 'error', error); return; }
    audit('room_message_delete', `حذف رسالة من غرفة "${room.name}"`);
    toast('اتحذفت الرسالة');
    load();
    notifyModerationChanged();
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل المحادثة" />;

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <p className="text-sm text-muted">رسايل آخر ٧ أيام: <b className="text-inktext">{weekCount ?? '—'}</b></p>
        <button type="button" onClick={load} className="btn-ghost !px-3 !py-1 text-xs">تحديث</button>
      </div>

      {manageable ? (
        <div className="bg-surface rounded-xl p-4 mb-5">
          <label className="text-xs text-muted font-semibold" htmlFor="announce-body">إعلان جديد (بيظهر لكل الأعضاء)</label>
          <textarea id="announce-body" rows={2} value={announcement} maxLength={ANNOUNCEMENT_MAX_DEFAULT} onChange={(e) => { setAnnouncement(e.target.value); setFormError(''); }} className="input-field mt-1" dir="auto" />
          {formError && <p className="text-sm text-coral-dark font-semibold mt-1" role="alert">{formError}</p>}
          <div className="flex items-center gap-4 mt-2 flex-wrap">
            <label className="flex items-center gap-2 cursor-pointer text-sm">
              <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} className="w-4 h-4 accent-forest" />
              تثبيت الإعلان
            </label>
            <button type="button" onClick={post} disabled={posting} className="btn-primary !px-4 !py-1.5 text-sm">{posting ? 'جارِ النشر...' : 'نشر الإعلان'}</button>
          </div>
        </div>
      ) : (
        <p className="text-xs text-muted mb-4">النشر والتثبيت مش متاح في الحالة دي. المتاح بس للغرف اللي بتتجمّع أو شغالة أو في فترة سماح. الحذف متاح دايمًا.</p>
      )}

      {state.rows.length === 0 ? (
        <EmptyState icon="◇" title="مفيش رسايل في الغرفة دي" />
      ) : (
        <ul className="space-y-2">
          {state.rows.map((m) => {
            const mstate = messageState(m);
            return (
              <li key={m.id} className={`rounded-xl border px-3 py-2 ${mstate === 'visible' ? 'border-surface-line' : 'border-coral/40 bg-coral/5'}`}>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <p className="text-[11px] text-muted">
                    <b className="text-inktext"><bdi>{personLabel(state.names, m.author_id)}</bdi></b> · {formatCairoDateTime(m.created_at)}
                    {m.kind === 'announcement' ? ' · إعلان' : ''}{m.is_pinned ? ' · 📌 مثبّتة' : ''}
                    {mstate !== 'visible' ? ` · ${MESSAGE_STATE_LABELS[mstate]}` : ''}
                    {m.hidden_reason ? ` · ${m.hidden_reason}` : ''}
                  </p>
                  {mstate !== 'deleted' && (
                    <div className="flex gap-2 shrink-0">
                      {manageable && mstate === 'visible' && <button type="button" onClick={() => togglePin(m)} className="btn-ghost !px-2.5 !py-0.5 text-[11px]">{m.is_pinned ? 'إلغاء التثبيت' : 'تثبيت'}</button>}
                      <button type="button" onClick={() => remove(m)} className="btn-danger !px-2.5 !py-0.5 text-[11px]">حذف</button>
                    </div>
                  )}
                </div>
                <p className="text-sm mt-1 whitespace-pre-wrap break-words" dir="auto">{m.body}</p>
                {m.edited_at && <div className="mt-1"><span className="text-[11px] text-muted">معدّلة {formatCairoDateTime(m.edited_at)} · </span><OriginalText messageId={m.id} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      {state.hasMore && (
        <div className="text-center mt-4">
          <button type="button" onClick={more} disabled={loadingMore} className="btn-ghost text-sm">{loadingMore ? 'جارِ التحميل...' : 'تحميل رسايل أقدم'}</button>
        </div>
      )}
    </div>
  );
}
