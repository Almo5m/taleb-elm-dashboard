import { useState } from 'react';
import { CONTENT_LIMITS, TASK_PRIORITIES, validateTaskForm } from '../../lib/roomsContent';

// نموذج مهمة (إضافة أو تعديل). المسؤولين من أعضاء الغرفة النشطين، أو المهمة "للكل".
export default function TaskForm({ initial, members, membersError, submitLabel, onSubmit, onCancel }) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  const toggleMember = (id) =>
    set({ assignee_ids: form.assignee_ids.includes(id) ? form.assignee_ids.filter((x) => x !== id) : [...form.assignee_ids, id] });

  const submit = async () => {
    const { error: problem, values } = validateTaskForm(form);
    if (problem) { setError(problem); return; }
    setSaving(true);
    const ok = await onSubmit(values);
    setSaving(false);
    if (ok === false) return;
  };

  return (
    <div className="bg-surface rounded-xl p-4 mb-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="task-title">عنوان المهمة</label>
          <input id="task-title" value={form.title} maxLength={CONTENT_LIMITS.titleMax} onChange={(e) => set({ title: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div className="sm:col-span-2">
          <label className="text-xs text-muted font-semibold" htmlFor="task-desc">الوصف (اختياري)</label>
          <textarea id="task-desc" rows={2} value={form.description} maxLength={CONTENT_LIMITS.descriptionMax} onChange={(e) => set({ description: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="task-subject">المادة (اختياري)</label>
          <input id="task-subject" value={form.subject} maxLength={CONTENT_LIMITS.subjectMax} onChange={(e) => set({ subject: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="task-priority">الأولوية</label>
          <select id="task-priority" value={form.priority} onChange={(e) => set({ priority: e.target.value })} className="input-field mt-1">
            {TASK_PRIORITIES.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="task-due">الموعد (بتوقيت القاهرة، اختياري)</label>
          <input id="task-due" type="datetime-local" value={form.due_at} onChange={(e) => set({ due_at: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
        <label className="flex items-center gap-2 cursor-pointer sm:self-end sm:pb-2">
          <input type="checkbox" checked={form.for_all} onChange={(e) => set({ for_all: e.target.checked })} className="w-5 h-5 accent-forest" />
          <span className="text-sm font-semibold">المهمة للكل</span>
        </label>
      </div>

      {!form.for_all && (
        <div className="mt-3">
          <p className="text-xs text-muted font-semibold mb-1">المسؤولين (أعضاء نشطين)</p>
          {membersError ? (
            <p className="text-sm text-coral-dark">تعذّر تحميل الأعضاء. {membersError}</p>
          ) : members.length === 0 ? (
            <p className="text-sm text-muted">مفيش أعضاء نشطين في الغرفة لسه، فمينفعش تحدد مسؤولين. خلّي المهمة للكل.</p>
          ) : (
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto">
              {members.map((m) => (
                <li key={m.user_id}>
                  <label className="flex items-center gap-2 cursor-pointer text-sm">
                    <input type="checkbox" checked={form.assignee_ids.includes(m.user_id)} onChange={() => toggleMember(m.user_id)} className="w-4 h-4 accent-forest" />
                    <bdi>{m.name || 'حساب غير معروف'}</bdi>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={submit} disabled={saving} className="btn-primary">{saving ? 'جارِ الحفظ...' : submitLabel}</button>
        <button type="button" onClick={onCancel} disabled={saving} className="btn-ghost">إلغاء</button>
      </div>
    </div>
  );
}
