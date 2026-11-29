import { useState } from 'react';
import { supabase } from '../../supabaseClient';
import { useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc } from '../../lib/roomsApi';
import {
  AUDIENCES, PUBLIC_ROOM_LIMITS, ROOMS_RPC, buildCreatePublicParams, cairoToday, emptyPublicRoomForm,
  roomErrorText, validatePublicRoomForm,
} from '../../lib/rooms';
import { validateRewardQuota } from '../../lib/roomsGrowth';
import DurationFields from './DurationFields';

// إنشاء غرفة عامة. بتبدأ "بتتجمّع" وبتتفعّل لوحدها لما الأعضاء النشطين يوصلوا للحد الأدنى.
export default function PublicRoomForm({ onCreated }) {
  const toast = useToast();
  const me = useAppUser();
  const [form, setForm] = useState(emptyPublicRoomForm());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  // اكتب واحد من السعرين والسيرفر بيحسب التاني. بنوضّح الناتج لما يكون معروف.
  const seat = Number(form.seat_price);
  const total = Number(form.total_price);
  const cap = Number(form.capacity);
  const priceHint = form.seat_price !== '' && form.total_price === '' && cap >= 2
    ? `الإجمالي هيتحسب: ${Math.round(seat * cap * 100) / 100} ج (${seat} × ${cap})`
    : form.total_price !== '' && form.seat_price === '' && cap >= 2
      ? `سعر المقعد هيتحسب: ${Math.round((total / cap) * 100) / 100} ج (${total} ÷ ${cap})`
      : 'اكتب سعر المقعد (الأنسب للغرف العامة) أو الإجمالي، والتاني بيتحسب لوحده.';

  const submit = async () => {
    const { error: problem, values } = validatePublicRoomForm(form);
    if (problem) { setError(problem); return; }
    // مقاعد المكافآت اختيارية (فاضي = ٠ = الغرفة مش مؤهلة) ولازم تكون ≤ السعة
    const quota = validateRewardQuota(form.reward_seat_quota === '' ? '0' : form.reward_seat_quota, { capacity: values.capacity });
    if (quota.error) { setError(quota.error); return; }
    setSaving(true);
    const { data, error: rpcError } = await callRoomRpc(ROOMS_RPC.createPublic, buildCreatePublicParams(values));
    setSaving(false);
    if (rpcError) {
      toast(roomErrorText(rpcError, 'تعذّر إنشاء الغرفة'), 'error', rpcError);
      return;
    }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_create_public', targetType: 'room', targetId: null,
      details: `إنشاء غرفة عامة "${values.name}" (سعة ${values.capacity}، حد أدنى ${values.min_members}، ${values.seat_price !== null ? `سعر المقعد ${values.seat_price} ج` : `إجمالي ${values.total_price} ج`})`,
    });
    // reward_seat_quota مش باراميتر في الدالة: تعديل مباشر على rooms بصلاحية الأدمن بعد الإنشاء
    if (quota.value > 0 && data) {
      const { error: quotaError } = await supabase.from('rooms').update({ reward_seat_quota: quota.value }).eq('id', data);
      if (quotaError) toast('الغرفة اتعملت لكن مقاعد المكافآت ماتحفظتش. عدّلها من تاب «النشاط» جوه الغرفة', 'error', quotaError);
    }
    toast(`اتعملت الغرفة "${values.name}" وهي بتتجمّع`);
    setForm(emptyPublicRoomForm());
    onCreated?.();
  };

  return (
    <div className="card p-5 max-w-3xl">
      <p className="font-messiri font-bold mb-4">غرفة عامة جديدة</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="pub-name">الاسم</label>
          <input id="pub-name" value={form.name} maxLength={PUBLIC_ROOM_LIMITS.nameMax} onChange={(e) => set({ name: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="pub-desc">الوصف</label>
          <textarea id="pub-desc" rows={2} value={form.description} maxLength={PUBLIC_ROOM_LIMITS.descriptionMax} onChange={(e) => set({ description: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-goal">الهدف</label>
          <input id="pub-goal" value={form.goal} maxLength={PUBLIC_ROOM_LIMITS.goalMax} onChange={(e) => set({ goal: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-audience">الفئة</label>
          <select id="pub-audience" value={form.audience} onChange={(e) => set({ audience: e.target.value })} className="input-field mt-1">
            <option value="">اختار الفئة</option>
            {AUDIENCES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-min">الحد الأدنى للأعضاء</label>
          <input id="pub-min" type="number" min="1" value={form.min_members} onChange={(e) => set({ min_members: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-cap">السعة القصوى</label>
          <input id="pub-cap" type="number" min="2" value={form.capacity} onChange={(e) => set({ capacity: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-seat-price">سعر المقعد (اللي بيدفعه كل طالب) (ج)</label>
          <input id="pub-seat-price" type="number" min="0" step="0.01" value={form.seat_price} onChange={(e) => set({ seat_price: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-price">السعر الإجمالي للغرفة (اختياري) (ج)</label>
          <input id="pub-price" type="number" min="0" step="0.01" value={form.total_price} onChange={(e) => set({ total_price: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <p className="sm:col-span-2 text-[11px] text-muted -mt-1">{priceHint}</p>
      </div>
      <DurationFields idPrefix="pub-dur" form={form} onChange={set} minDate={cairoToday()} />
      <div className="mt-3 sm:max-w-xs">
        <label className="text-xs text-muted font-semibold" htmlFor="pub-reward-quota">مقاعد المكافآت (اختياري)</label>
        <input id="pub-reward-quota" type="number" min="0" value={form.reward_seat_quota} onChange={(e) => set({ reward_seat_quota: e.target.value })} className="input-field mt-1" dir="ltr" />
        <p className="text-[11px] text-muted mt-1">عدد المقاعد اللي الطلاب المنتظمين ياخدوها بتذاكر مجانية. صفر أو فاضي = الغرفة مش مؤهلة.</p>
      </div>
      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <button type="button" onClick={submit} disabled={saving} className="btn-primary mt-4">{saving ? 'جارِ الإنشاء...' : 'إنشاء الغرفة'}</button>
    </div>
  );
}
