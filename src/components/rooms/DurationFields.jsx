import { DURATION_TYPES } from '../../lib/rooms';

// نوع المدة وأيام الدورة وتاريخ النهاية. بيتستخدم في قبول الطلب وإنشاء الغرفة العامة.
export default function DurationFields({ idPrefix, form, onChange, minDate }) {
  const recurring = form.duration_type === 'recurring';
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      <div>
        <label className="text-xs text-muted font-semibold" htmlFor={`${idPrefix}-type`}>نوع المدة</label>
        <select id={`${idPrefix}-type`} value={form.duration_type} onChange={(e) => onChange({ duration_type: e.target.value })} className="input-field mt-1">
          {DURATION_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
      </div>
      <div>
        <label className="text-xs text-muted font-semibold" htmlFor={`${idPrefix}-period`}>
          عدد أيام الدورة {recurring ? '(مطلوب)' : '(اختياري)'}
        </label>
        <input id={`${idPrefix}-period`} type="number" min="1" value={form.period_days} onChange={(e) => onChange({ period_days: e.target.value })} className="input-field mt-1" />
      </div>
      {!recurring && (
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor={`${idPrefix}-ends`}>تاريخ النهاية (اختياري)</label>
          <input id={`${idPrefix}-ends`} type="date" min={minDate} value={form.ends_on} onChange={(e) => onChange({ ends_on: e.target.value })} className="input-field mt-1" dir="ltr" />
        </div>
      )}
    </div>
  );
}
