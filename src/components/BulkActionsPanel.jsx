import { useEffect, useRef, useState } from 'react';
import { BULK_ACTIONS, BULK_SCOPES } from '../lib/bulk';

// عملية واحدة على مجموعة طلاب: النطاق (المحدَّدين / المطابقين للفلتر / كل الطلاب) والإجراء.
// الأعداد بتيجي من السيرفر (preview)، فمفيش تحميل لكل الطلاب في المتصفح. للطلاب بس، مش الأدمن ولا المشرفين.
// preview(scope, action) => { run, skipped } : كام هيتنفّذ عليهم وكام هيتخطّى لأنهم في الحالة دي أصلًا.
export default function BulkActionsPanel({ selectedCount, filteredCount, allCount, preview, busy, onRun }) {
  const [scope, setScope] = useState('filtered');
  const [action, setAction] = useState('ai_off');
  const [plan, setPlan] = useState({ loading: true, run: 0, skipped: 0, failed: false });
  const ticket = useRef(0);

  const counts = { selected: selectedCount, filtered: filteredCount, all: allCount };
  // لو النطاق المختار "المحدَّدين" ومفيش تحديد، نرجع للفلتر تلقائيًا
  const effectiveScope = scope === 'selected' && selectedCount === 0 ? 'filtered' : scope;

  useEffect(() => {
    const mine = ++ticket.current;
    setPlan((p) => ({ ...p, loading: true, failed: false }));
    const timer = setTimeout(async () => {
      try {
        const result = await preview(effectiveScope, action);
        if (mine === ticket.current) setPlan({ loading: false, run: result.run, skipped: result.skipped, failed: false });
      } catch {
        if (mine === ticket.current) setPlan({ loading: false, run: 0, skipped: 0, failed: true });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [effectiveScope, action, preview, selectedCount, filteredCount, allCount]);

  const actionMeta = BULK_ACTIONS.find((a) => a.key === action);
  const scopeLabel = BULK_SCOPES.find((s) => s.key === effectiveScope).label;
  const fmt = (n) => Number(n).toLocaleString('en-US');

  return (
    <div className="card p-4 mb-4">
      <p className="font-messiri font-bold mb-0.5">عملية جماعية على الطلاب</p>
      <p className="text-xs text-muted mb-3">للطلاب بس، مش الأدمن ولا المشرفين. اختار النطاق والإجراء وهتشوف العدد قبل التنفيذ.</p>

      <div className="flex flex-wrap gap-2 mb-3" role="radiogroup" aria-label="نطاق العملية">
        {BULK_SCOPES.map((s) => {
          const disabled = s.key === 'selected' && selectedCount === 0;
          const active = effectiveScope === s.key;
          return (
            <button
              key={s.key}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => setScope(s.key)}
              className={`px-3.5 py-1.5 rounded-full text-sm font-semibold border transition disabled:opacity-40 ${
                active ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'
              }`}
            >
              {s.label} <span className={active ? 'text-white/70' : 'text-muted/70'}>{counts[s.key] === null ? '…' : fmt(counts[s.key])}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
        <select value={action} onChange={(e) => setAction(e.target.value)} className="input-field sm:w-80" aria-label="الإجراء">
          {BULK_ACTIONS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
        </select>
        <button
          type="button"
          disabled={busy || plan.loading || plan.failed || plan.run === 0}
          onClick={() => onRun({ action, scope: effectiveScope, run: plan.run, skipped: plan.skipped, scopeLabel, label: actionMeta.label, danger: actionMeta.danger })}
          className={`${actionMeta.danger ? 'btn-danger' : 'btn-primary'} !px-4 !py-2 text-sm`}
        >
          {busy ? 'جارِ التنفيذ...' : plan.loading ? 'بيحسب...' : `نفّذ على ${fmt(plan.run)} طالب`}
        </button>
      </div>
      <p className="text-xs text-muted mt-2">
        {plan.failed
          ? 'تعذّر حساب العدد. جرّب تاني.'
          : plan.loading
            ? ' '
            : plan.run === 0
              ? 'مفيش حد محتاج الإجراء ده في النطاق ده.'
              : plan.skipped > 0
                ? `هيتخطّى ${fmt(plan.skipped)} لأنهم في الحالة دي أصلًا.`
                : 'مفيش حد هيتخطّى.'}
      </p>
    </div>
  );
}
