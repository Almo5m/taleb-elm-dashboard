import { useState } from 'react';
import { CHALLENGE_LIMITS, validateChallengeForm } from '../../lib/roomsEngagement';

// نموذج تحدي جماعي (إنشاء أو تعديل). البداية للإنشاء بس (فاضي = دلوقتي). النهاية لازم في المستقبل.
export default function ChallengeForm({ initial, creating, submitLabel, onSubmit, onCancel }) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  const submit = async () => {
    const { error: problem, values } = validateChallengeForm(form, { withStart: creating });
    if (problem) { setError(problem); return; }
    setSaving(true);
    await onSubmit(values);
    setSaving(false);
  };

  return (
    <div className="bg-surface rounded-xl p-4 mb-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="ch-title">عنوان التحدي</label>
          <input id="ch-title" value={form.title} maxLength={CHALLENGE_LIMITS.titleMax} onChange={(e) => set({ title: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="ch-desc">الوصف (اختياري)</label>
          <textarea id="ch-desc" rows={2} value={form.description} onChange={(e) => set({ description: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="ch-unit">الوحدة (مثلًا محاضرة / سؤال / جلسة)</label>
          <input id="ch-unit" value={form.unit} maxLength={CHALLENGE_LIMITS.unitMax} onChange={(e) => set({ unit: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="ch-target">الهدف الجماعي</label>
          <input id="ch-target" type="number" min="1" max={CHALLENGE_LIMITS.targetMax} value={form.target} onChange={(e) => set({ target: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        {creating && (
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="ch-start">البداية (بتوقيت القاهرة، فاضي = دلوقتي)</label>
            <input id="ch-start" type="datetime-local" value={form.starts_at} onChange={(e) => set({ starts_at: e.target.value })} className="input-field mt-1" dir="ltr" />
          </div>
        )}
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="ch-end">النهاية (بتوقيت القاهرة)</label>
          <input id="ch-end" type="datetime-local" value={form.ends_at} onChange={(e) => set({ ends_at: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
      </div>
      {!creating && <p className="text-[11px] text-muted mt-3">تخفيض الهدف تحت المجموع الحالي بيكمّل التحدي. التحدي المكتمل مبيتعدّلش.</p>}
      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={submit} disabled={saving} className="btn-primary">{saving ? 'جارِ الحفظ...' : submitLabel}</button>
        <button type="button" onClick={onCancel} disabled={saving} className="btn-ghost">إلغاء</button>
      </div>
    </div>
  );
}
