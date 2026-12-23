import { useState } from 'react';
import { useConfirm, useToast } from '../UI';
import { callRoomRpc } from '../../lib/roomsApi';
import { roomErrorText } from '../../lib/rooms';
import { HALL_RPC, buildSetRoomHallParams, hallState } from '../../lib/roomsHall';

// قفل/فتح الصالة على غرفة. القفل بيخلّص الجلسة الشغالة فورًا والغرفة نفسها بتفضل شغالة.
export default function RoomHallToggle({ room, onChanged, audit }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const state = hallState(room);

  const toggle = async () => {
    const enable = state === 'closed';
    if (!enable) {
      const ok = await confirm(`تقفل الصالة في غرفة "${room.name}"؟\nالجلسة الشغالة هتخلص فورًا، والطلاب هيشوفوا «الصالة مقفولة». الغرفة نفسها بتفضل شغالة.`, { danger: true, confirmLabel: 'اقفل الصالة' });
      if (!ok) return;
    }
    setBusy(true);
    const { error } = await callRoomRpc(HALL_RPC.setRoomHall, buildSetRoomHallParams(room.id, enable));
    setBusy(false);
    if (error) { toast(roomErrorText(error, 'تعذّر تغيير حالة الصالة'), 'error', error); return; }
    audit('room_hall_toggle', { room: room.name, changes: { الصالة: { from: enable ? 'مقفولة' : 'مفتوحة', to: enable ? 'مفتوحة' : 'مقفولة' } } });
    toast(enable ? 'الصالة اتفتحت' : 'الصالة اتقفلت واتنهت الجلسة الشغالة');
    onChanged?.();
  };

  return (
    <div className="bg-surface rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap">
      <div className="min-w-0">
        <p className="text-sm font-semibold">الصالة المفتوحة: {state === 'open' ? <span className="text-forest-dark">مفتوحة</span> : state === 'closed' ? <span className="text-coral-dark">مقفولة</span> : <span className="text-muted">مش معروفة</span>}</p>
        <p className="text-[11px] text-muted mt-0.5">
          {state === 'unknown' ? 'شغّل supabase_rooms_hall.sql على Supabase الأول (العمود hall_enabled مش موجود).' : 'القفل مفروض من السيرفر على كل طرق الدخول، وبينهي الجلسة الشغالة.'}
        </p>
      </div>
      <button type="button" onClick={toggle} disabled={busy || state === 'unknown'} className={`${state === 'closed' ? 'btn-primary' : 'btn-danger'} !px-4 !py-1.5 text-sm`}>
        {busy ? 'لحظة…' : state === 'closed' ? 'افتح الصالة' : 'اقفل الصالة'}
      </button>
    </div>
  );
}
