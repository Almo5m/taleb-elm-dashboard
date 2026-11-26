import { useState } from 'react';
import { useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc } from '../../lib/roomsApi';
import {
  CATEGORIES, PUBLIC_ROOM_LIMITS, ROOMS_RPC, buildCreatePublicParams, cairoToday, emptyPublicRoomForm,
  isMissingFunction, roomErrorText, validatePublicRoomForm,
} from '../../lib/rooms';
import DurationFields from './DurationFields';

// إنشاء غرفة عامة. بتبدأ "بتتجمّع" وبتتفعّل لوحدها لما الأعضاء النشطين يوصلوا للحد الأدنى.
export default function PublicRoomForm({ onCreated }) {
  const toast = useToast();
  const me = useAppUser();
  const [form, setForm] = useState(emptyPublicRoomForm());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  const submit = async () => {
    const { error: problem, values } = validatePublicRoomForm(form);
    if (problem) { setError(problem); return; }
    setSaving(true);
    const { error: rpcError } = await callRoomRpc(ROOMS_RPC.createPublic, buildCreatePublicParams(values));
    setSaving(false);
    if (rpcError) {
      toast(isMissingFunction(rpcError) ? 'دالة إنشاء الغرف مش موجودة على السيرفر. شغّل supabase_rooms_v1.sql' : roomErrorText(rpcError, 'تعذّر إنشاء الغرفة'), 'error', rpcError);
      return;
    }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_create_public', targetType: 'room', targetId: null,
      details: `إنشاء غرفة عامة "${values.name}" (سعة ${values.capacity}، حد أدنى ${values.min_members}، سعر ${values.total_price} ج)`,
    });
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
          <label className="text-xs text-muted font-semibold" htmlFor="pub-category">الفئة</label>
          <select id="pub-category" value={form.category} onChange={(e) => set({ category: e.target.value })} className="input-field mt-1">
            <option value="">اختار الفئة</option>
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-min">الحد الأدنى للأعضاء</label>
          <input id="pub-min" type="number" min="1" value={form.min_members} onChange={(e) => set({ min_members: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-cap">السعة القصوى</label>
          <input id="pub-cap" type="number" min="1" value={form.capacity} onChange={(e) => set({ capacity: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="pub-price">السعر الإجمالي (ج)</label>
          <input id="pub-price" type="number" min="0" step="0.01" value={form.total_price} onChange={(e) => set({ total_price: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
      </div>
      <DurationFields idPrefix="pub-dur" form={form} onChange={set} minDate={cairoToday()} />
      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <button type="button" onClick={submit} disabled={saving} className="btn-primary mt-4">{saving ? 'جارِ الإنشاء...' : 'إنشاء الغرفة'}</button>
    </div>
  );
}
