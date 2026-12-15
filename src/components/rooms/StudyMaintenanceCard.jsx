import { useState } from 'react';
import { useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc } from '../../lib/roomsApi';
import { roomErrorText } from '../../lib/rooms';
import { STUDY_RPC, awardsResultText, purgeResultText } from '../../lib/roomsStudy';

// صيانة جلسات المذاكرة والمكافآت: تنظيف البيانات القديمة (يدوي أو بجدولة) وتوزيع مكافآت الأسابيع يدويًا (التوزيع بيحصل تلقائي).
export default function StudyMaintenanceCard() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [busy, setBusy] = useState(null);

  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'app_setting', targetId: 'rooms_study', details });

  const purge = async () => {
    const ok = await confirm('تنضيف البيانات القديمة: الجلسات الأقدم من ٩٠ يوم، والإحصاء اليومي الأقدم من ١٢٠ يوم، والمهام وأيام اللحاق الأقدم من ١٢٠ يوم. مجموع الوقت والمهام القديمة بيتحفظ قبل المسح. متأكد؟', { danger: true, confirmLabel: 'تنضيف' });
    if (!ok) return;
    setBusy('purge');
    const { data, error } = await callRoomRpc(STUDY_RPC.purge);
    setBusy(null);
    if (error) { toast(roomErrorText(error, 'تعذّر تنضيف البيانات'), 'error', error); return; }
    audit('rooms_purge_study', purgeResultText(data));
    toast(purgeResultText(data));
  };

  const generate = async () => {
    setBusy('awards');
    const { data, error } = await callRoomRpc(STUDY_RPC.generateAwards);
    setBusy(null);
    if (error) { toast(roomErrorText(error, 'تعذّر توزيع المكافآت'), 'error', error); return; }
    audit('rooms_awards_generate', awardsResultText(data));
    toast(awardsResultText(data));
  };

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold mb-3">صيانة جلسات المذاكرة والمكافآت</p>
      <div className="flex gap-3 flex-wrap">
        <button type="button" onClick={purge} disabled={busy !== null} className="btn-ghost text-sm">{busy === 'purge' ? 'جارِ التنضيف...' : 'تنضيف البيانات القديمة'}</button>
        <button type="button" onClick={generate} disabled={busy !== null} className="btn-ghost text-sm">{busy === 'awards' ? 'جارِ التوزيع...' : 'وزّع مكافآت الأسابيع'}</button>
      </div>
      <p className="text-[11px] text-muted mt-3">توزيع المكافآت بيحصل تلقائي، والزرار للتأكد بس (مبيكرّرش مكافآت اتوزّعت). التنضيف ممكن يتجدول بدل الزرار.</p>
    </div>
  );
}
