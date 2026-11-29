import { useState } from 'react';
import { useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc } from '../../../lib/roomsApi';
import { AUDIENCES, roomErrorText } from '../../../lib/rooms';
import { GROWTH_RPC, TRIAL_LIMITS, buildCreateTrialParams, emptyTrialForm, validateTrialForm } from '../../../lib/roomsGrowth';

// إنشاء غرفة تجربة مجانية (الأدمن بس، الطالب مبينشئش تجربة). بتبدأ لما الأعضاء يوصلوا للحد الأدنى والمدة بتتعد من لحظة التشغيل.
export default function TrialRoomForm({ onCreated }) {
  const toast = useToast();
  const me = useAppUser();
  const [form, setForm] = useState(emptyTrialForm());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => { setForm((p) => ({ ...p, ...patch })); setError(''); };

  const submit = async () => {
    const { error: problem, values } = validateTrialForm(form);
    if (problem) { setError(problem); return; }
    setSaving(true);
    const { error: rpcError } = await callRoomRpc(GROWTH_RPC.createTrial, buildCreateTrialParams(values));
    setSaving(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر إنشاء غرفة التجربة'), 'error', rpcError); return; }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_trial_create', targetType: 'room', targetId: null,
      details: `إنشاء غرفة تجربة مجانية "${values.name}" (سعة ${values.capacity}، حد أدنى ${values.min_members}، ${values.duration_days} يوم)`,
    });
    toast(`اتعملت غرفة التجربة "${values.name}"`);
    setForm(emptyTrialForm());
    onCreated?.();
  };

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold mb-1">غرفة تجربة مجانية جديدة</p>
      <p className="text-xs text-muted mb-4">مجانية (السعر صفر) وبتظهر في كتالوج الغرف العامة بعلامة «تجربة مجانية». الطالب بينضم بضغطة من غير دفع، والفرص محدودة بحد الطالب.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="trial-name">الاسم</label>
          <input id="trial-name" value={form.name} maxLength={TRIAL_LIMITS.nameMax} onChange={(e) => set({ name: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="trial-desc">الوصف</label>
          <textarea id="trial-desc" rows={2} value={form.description} maxLength={TRIAL_LIMITS.descriptionMax} onChange={(e) => set({ description: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="trial-goal">الهدف</label>
          <input id="trial-goal" value={form.goal} maxLength={TRIAL_LIMITS.goalMax} onChange={(e) => set({ goal: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="trial-audience">الفئة</label>
          <select id="trial-audience" value={form.audience} onChange={(e) => set({ audience: e.target.value })} className="input-field mt-1">
            <option value="">اختار الفئة</option>
            {AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="trial-min">الحد الأدنى للأعضاء</label>
          <input id="trial-min" type="number" min="1" value={form.min_members} onChange={(e) => set({ min_members: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="trial-cap">السعة</label>
          <input id="trial-cap" type="number" min="2" value={form.capacity} onChange={(e) => set({ capacity: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="trial-days">مدة التجربة (يوم، من {TRIAL_LIMITS.daysMin} لـ {TRIAL_LIMITS.daysMax})</label>
          <input id="trial-days" type="number" min={TRIAL_LIMITS.daysMin} max={TRIAL_LIMITS.daysMax} value={form.duration_days} onChange={(e) => set({ duration_days: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
      </div>
      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <button type="button" onClick={submit} disabled={saving} className="btn-primary mt-4">{saving ? 'جارِ الإنشاء...' : 'إنشاء غرفة التجربة'}</button>
    </div>
  );
}
