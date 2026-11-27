import { useState } from 'react';
import { CONTENT_LIMITS, EVENT_KINDS, validateEventForm } from '../../lib/roomsContent';

// نموذج حدث في جدول الغرفة. الربط بمهمة بيتحدد وقت الإضافة بس (السيرفر مفيهوش ده في التعديل).
export default function EventForm({ initial, tasks, creating, submitLabel, onSubmit, onCancel }) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  const submit = async () => {
    const { error: problem, values } = validateEventForm(form, { withTask: creating });
    if (problem) { setError(problem); return; }
    setSaving(true);
    await onSubmit(values);
    setSaving(false);
  };

  return (
    <div className="bg-surface rounded-xl p-4 mb-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="event-kind">النوع</label>
          <select id="event-kind" value={form.kind} onChange={(e) => set({ kind: e.target.value })} className="input-field mt-1">
            {EVENT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="event-title">العنوان</label>
          <input id="event-title" value={form.title} maxLength={CONTENT_LIMITS.titleMax} onChange={(e) => set({ title: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="event-desc">الوصف (اختياري)</label>
          <textarea id="event-desc" rows={2} value={form.description} maxLength={CONTENT_LIMITS.descriptionMax} onChange={(e) => set({ description: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="event-start">البداية (بتوقيت القاهرة)</label>
          <input id="event-start" type="datetime-local" value={form.starts_at} onChange={(e) => set({ starts_at: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="event-end">النهاية (اختياري)</label>
          <input id="event-end" type="datetime-local" min={form.starts_at || undefined} value={form.ends_at} onChange={(e) => set({ ends_at: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        {creating && (
          <div className="sm:col-span-2">
            <label className="text-xs text-muted font-semibold" htmlFor="event-task">ربط بمهمة (اختياري)</label>
            <select id="event-task" value={form.task_id} onChange={(e) => set({ task_id: e.target.value })} className="input-field mt-1">
              <option value="">من غير ربط</option>
              {tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </div>
        )}
      </div>
      <p className="text-[11px] text-muted mt-3">الطلاب بيشوفوا علامة «اتعدّل» على الحدث اللي اتغيّر بعد إنشائه بدقيقة، فمتعدّلش من غير داعي.</p>
      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={submit} disabled={saving} className="btn-primary">{saving ? 'جارِ الحفظ...' : submitLabel}</button>
        <button type="button" onClick={onCancel} disabled={saving} className="btn-ghost">إلغاء</button>
      </div>
    </div>
  );
}
