import { useState } from 'react';
import { useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { formatEgp } from '../../lib/aiPlans';
import { completionLabel } from '../../lib/roomsContent';
import { callRoomRpc } from '../../lib/roomsApi';
import {
  CONFIRM_STATUSES, ROOMS_RPC, SETTABLE_STATUSES, buildSetStatusParams, audienceLabel, formatCairoDateTime,
  kindLabel, roomErrorText, statusInfo,
} from '../../lib/rooms';
import RoomStatusBadge from './RoomStatusBadge';
import RoomMembersPanel from './RoomMembersPanel';
import PaymentsLog from './PaymentsLog';
import RoomCodesPanel from './RoomCodesPanel';
import RoomTasksPanel from './RoomTasksPanel';
import RoomSchedulePanel from './RoomSchedulePanel';
import RoomChatPanel from './RoomChatPanel';
import RoomChallengesPanel from './RoomChallengesPanel';
import RoomActivityPanel from './RoomActivityPanel';
import RoomStudyPanel from './RoomStudyPanel';
import RoomCoverCard from './RoomCoverCard';

// السيرفر بيرفض تغيير حالة الطلبات (قبل القبول أو بعد الرفض)
const LOCKED_STATUSES = ['pending_approval', 'rejected'];

const TABS = [
  { key: 'members', label: 'الأعضاء' },
  { key: 'tasks', label: 'المهام' },
  { key: 'schedule', label: 'الجدول' },
  { key: 'chat', label: 'المحادثة' },
  { key: 'challenges', label: 'التحديات' },
  { key: 'activity', label: 'النشاط' },
  { key: 'study', label: 'الجلسات' },
  { key: 'payments', label: 'المدفوعات' },
  { key: 'codes', label: 'الأكواد' },
];

// تفاصيل غرفة: بياناتها، تغيير الحالة، وتابات الأعضاء والمدفوعات والأكواد.
export default function RoomDetail({ room, onBack, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [tab, setTab] = useState('members');
  const [nextStatus, setNextStatus] = useState('');
  const [saving, setSaving] = useState(false);

  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'room', targetId: room.id, details });

  const changeStatus = async () => {
    if (!nextStatus) return;
    const label = statusInfo(nextStatus).label;
    if (CONFIRM_STATUSES.includes(nextStatus)) {
      const ok = await confirm(`تحويل غرفة "${room.name}" إلى "${label}"؟`, { danger: true, confirmLabel: `تأكيد: ${label}` });
      if (!ok) return;
    }
    setSaving(true);
    const { error } = await callRoomRpc(ROOMS_RPC.setStatus, buildSetStatusParams(room.id, nextStatus));
    setSaving(false);
    if (error) {
      toast(roomErrorText(error, 'تعذّر تغيير الحالة'), 'error', error);
      return;
    }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_set_status', targetType: 'room', targetId: room.id,
      details: { room: room.name, changes: { الحالة: { from: statusInfo(room.status).label, to: label } } },
    });
    toast(`الغرفة بقت "${label}"`);
    setNextStatus('');
    onChanged();
  };

  const facts = [
    ['النوع', kindLabel(room.kind)],
    ['الفئة', audienceLabel(room.audience)],
    ['السعة', room.capacity ?? '—'],
    ['أعضاء نشطين', room.activeMembers ?? '—'],
    ['مقاعد مدفوعة', room.paidSeats !== null || room.totalSeats !== null ? `${room.paidSeats ?? '—'} من ${room.totalSeats ?? '—'}` : '—'],
    ['سعر المقعد', room.seatPrice === null ? '—' : formatEgp(room.seatPrice)],
    ['السعر الإجمالي', room.price === null ? '—' : formatEgp(room.price)],
    ['نسبة الإنجاز', completionLabel(room.completion)],
    ['صاحب الغرفة', room.ownerName || '—'],
    ['تاريخ النهاية', formatCairoDateTime(room.endsAt)],
  ];

  return (
    <div>
      <button type="button" onClick={onBack} className="text-xs font-semibold text-muted hover:text-inktext mb-3">↩ كل الغرف</button>

      <div className="card p-5 mb-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <p className="font-messiri font-bold text-xl min-w-0" dir="auto">{room.name || 'غرفة من غير اسم'}</p>
          <RoomStatusBadge status={room.status} />
        </div>
        <RoomCoverCard room={room} onChanged={onChanged} audit={audit} />
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3 mt-4 text-sm">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0"><dt className="text-[11px] text-muted font-semibold">{label}</dt><dd className="truncate"><bdi>{value}</bdi></dd></div>
          ))}
        </dl>

        {LOCKED_STATUSES.includes(room.status) ? (
          <p className="text-xs text-muted mt-5">تغيير الحالة مش متاح للطلبات (بانتظار الموافقة أو المرفوضة).</p>
        ) : (
          <div className="flex items-end gap-2 mt-5 flex-wrap">
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor="room-next-status">تغيير الحالة</label>
              <select id="room-next-status" value={nextStatus} onChange={(e) => setNextStatus(e.target.value)} className="input-field mt-1 !w-auto">
                <option value="">اختار الحالة الجديدة</option>
                {SETTABLE_STATUSES.filter((s) => s !== room.status).map((s) => <option key={s} value={s}>{statusInfo(s).label}</option>)}
              </select>
            </div>
            <button type="button" onClick={changeStatus} disabled={!nextStatus || saving} className="btn-ghost text-sm">{saving ? 'جارِ التغيير...' : 'تغيير'}</button>
          </div>
        )}
      </div>

      <div role="tablist" aria-label="أقسام الغرفة" className="flex flex-wrap gap-2 mb-4">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={`px-4 py-1.5 rounded-full text-sm font-semibold border transition ${tab === t.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {t.label}
          </button>
        ))}
      </div>

      <div className="card p-4">
        {tab === 'members' && <RoomMembersPanel roomId={room.id} />}
        {tab === 'tasks' && <RoomTasksPanel room={room} />}
        {tab === 'schedule' && <RoomSchedulePanel room={room} />}
        {tab === 'chat' && <RoomChatPanel room={room} />}
        {tab === 'challenges' && <RoomChallengesPanel room={room} />}
        {tab === 'activity' && <RoomActivityPanel room={room} onChanged={onChanged} />}
        {tab === 'study' && <RoomStudyPanel room={room} onChanged={onChanged} />}
        {tab === 'payments' && <PaymentsLog roomId={room.id} />}
        {tab === 'codes' && <RoomCodesPanel room={room} />}
      </div>
    </div>
  );
}
