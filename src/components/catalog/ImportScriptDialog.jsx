import { useDeferredValue, useMemo, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { useConfirm, useToast } from '../UI';
import {
  IMPORT_LIMITS, SCRIPT_EXAMPLE, buildImportPayload, importErrorText, importResultText, parseScript, planImport, stripHiddenChars,
} from '../../lib/catalogImport';
import { TERM_TABS, termFromSelect } from '../../lib/catalogUnits';

const TERM_OPTIONS = [{ value: '', label: 'السنة كاملة' }, { value: '1', label: 'الترم الأول' }, { value: '2', label: 'الترم الثاني' }];
const termLabel = (term) => TERM_TABS.find((t) => t.term === (term ?? null))?.label || '';

const Badge = ({ tone, children }) => {
  const cls = { new: 'bg-forest/10 text-forest', exists: 'bg-surface text-muted border border-surface-line', skip: 'bg-amber/10 text-amber-dark' }[tone];
  return <span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 shrink-0 ${cls}`}>{children}</span>;
};

function LessonRow({ l }) {
  return (
    <li className="flex items-start gap-2 text-sm" dir="auto">
      <span className="text-muted shrink-0">•</span>
      <span className={`min-w-0 break-words ${l.status === 'skip' ? 'line-through text-muted' : ''}`}>{l.title}</span>
      {l.status === 'skip' && <Badge tone="skip">موجود</Badge>}
    </li>
  );
}

const lessonList = (lessons) => lessons.length > 0 && <ul className="space-y-0.5 pr-4 mt-1">{lessons.map((l, i) => <LessonRow key={`${l.line}-${i}`} l={l} />)}</ul>;

// نافذة «استيراد من اسكريبت»: اكتب أو الصق ← شوف المعاينة ← احفظ في عملية واحدة (كله أو ولا حاجة).
// إضافة بس: مفيش حاجة موجودة بتتمسح أو بتتغيّر. التحقق نفسه بيتعاد على السيرفر (admin_import_catalog_tree).
export default function ImportScriptDialog({ subject, units, lessons, branchesOn, branchLabel, onClose, onImported, audit }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [text, setText] = useState('');
  const [defaultTerm, setDefaultTerm] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [help, setHelp] = useState(false);
  const deferred = useDeferredValue(text);

  const view = useMemo(() => {
    if (!deferred.trim()) return null;
    const parsed = parseScript(deferred, { branchesEnabled: branchesOn, branchLabel, defaultTerm: termFromSelect(defaultTerm) });
    const plan = parsed.errors.length ? null : planImport(parsed, { units, lessons });
    return { parsed, plan, errors: [...parsed.errors, ...(plan?.errors || [])], warnings: [...parsed.warnings, ...(plan?.warnings || [])] };
  }, [deferred, branchesOn, branchLabel, defaultTerm, units, lessons]);

  const stale = text !== deferred;
  const counts = view?.plan?.counts;
  const nothingNew = !!counts && counts.branchesNew + counts.unitsNew + counts.lessonsNew === 0;
  const canSave = !!view && !stale && view.errors.length === 0 && !!counts && !nothingNew && !busy;

  const close = async () => {
    if (busy) return;
    if (text.trim() && !(await confirm('في اسكريبت لسه ماتحفظش. تقفل النافذة وتفقده؟', { danger: true, confirmLabel: 'اقفل' }))) return;
    onClose();
  };

  const save = async () => {
    if (!canSave) return;
    const c = view.plan.counts;
    const parts = [];
    if (c.branchesNew) parts.push(`${c.branchesNew} ${branchLabel}`);
    if (c.unitsNew) parts.push(`${c.unitsNew} وحدة`);
    parts.push(`${c.lessonsNew} درس`);
    const hiddenNote = view.warnings.some((w) => /مخفية/.test(w.message)) ? '\nفيه عناصر مخفية هتتضاف عليها دروس ومش هتظهر للطلاب لحد ما تظهّرها.' : '';
    const ok = await confirm(
      `هتتضاف ${parts.join(' و')} على «${subject.subject_name}»${c.lessonsSkipped ? ` (و${c.lessonsSkipped} درس موجود هيتخطّى)` : ''}.\nمفيش حاجة موجودة هتتمسح أو تتغيّر، والإضافة كلها أو ولا حاجة.${hiddenNote}\nتكمّل؟`,
      { confirmLabel: 'احفظ' }
    );
    if (!ok) return;
    setBusy(true);
    setFailure('');
    const { data, error } = await supabase.rpc('admin_import_catalog_tree', { p_subject_id: subject.id, p_tree: buildImportPayload(view.parsed) });
    setBusy(false);
    if (error) { const msg = importErrorText(error); setFailure(msg); toast(msg, 'error', error); return; }
    audit('catalog_import', `استيراد من اسكريبت إلى "${subject.subject_name}": ${importResultText(data)}`);
    toast(importResultText(data));
    await onImported();
    onClose();
  };

  return (
    <div className="card !p-4 mb-3 border border-ink/20" role="region" aria-label="استيراد من اسكريبت">
      <div className="flex items-center gap-2 mb-2">
        <p className="font-messiri font-bold">استيراد المنهج من اسكريبت</p>
        <button onClick={() => setHelp((v) => !v)} className="btn-ghost !px-3 !py-1 text-xs" aria-expanded={help}>الصيغة</button>
        <button onClick={close} disabled={busy} className="btn-ghost !px-3 !py-1 text-xs mr-auto">إغلاق</button>
      </div>

      {help && (
        <div className="rounded-xl bg-surface p-3 mb-3 text-xs leading-6 text-muted">
          <p><b className="text-inktext"># اسم</b> {branchesOn ? `${branchLabel} (دروسه المباشرة بتيجي تحته، ووحداته بـ##)` : '(مش متاح: المادة دي مفيهاش فروع)'}</p>
          <p><b className="text-inktext">## اسم</b> وحدة (تحت الفرع الحالي لو فيه فرع)</p>
          <p><b className="text-inktext">- اسم</b> درس (تحت آخر وحدة أو فرع، وقبل أي عنوان = درس من غير وحدة). الترقيم 1. أو ١- بيتشال لوحده.</p>
          <p><b className="text-inktext">@ترم1</b> أو <b className="text-inktext">@ترم2</b> أو <b className="text-inktext">@سنة</b> قبل الوحدات: ترم الوحدات اللي بعدها.</p>
          <p><b className="text-inktext">---</b> بتقفل الفرع الحالي (الوحدات بعدها بتبقى عادية).</p>
          <p className="mt-1">اكتب الاسم بس من غير «الباب الأول». الموجود بيتعاد استخدامه والمكرر بيتخطّى، ومفيش حاجة بتتمسح. الحد الأقصى {IMPORT_LIMITS.lessons} درس في المرة.</p>
        </div>
      )}

      <textarea
        value={text}
        onChange={(e) => { setText(e.target.value); setFailure(''); }}
        placeholder={'# نحو\n- درس مباشر على الفرع\n## الإعراب\n- المبتدأ والخبر'}
        className="input-field w-full min-h-[14rem] font-mono text-sm leading-6"
        dir="auto"
        spellCheck={false}
        disabled={busy}
        aria-label="اسكريبت المنهج"
      />

      <div className="flex flex-wrap items-center gap-2 mt-2">
        <label className="text-xs text-muted flex items-center gap-1.5">
          ترم الوحدات (لو مكتبتش @ترم)
          <select value={defaultTerm} onChange={(e) => setDefaultTerm(e.target.value)} disabled={busy} className="input-field !py-1 !px-2 text-xs w-auto">
            {TERM_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <button onClick={() => setText(SCRIPT_EXAMPLE)} disabled={busy || !!text.trim()} className="btn-ghost !px-3 !py-1 text-xs">حط مثال</button>
        <button onClick={() => setText(stripHiddenChars(text))} disabled={busy || !text} className="btn-ghost !px-3 !py-1 text-xs">امسح الرموز المخفية</button>
        <span className="text-[11px] text-muted mr-auto">{text.length.toLocaleString('ar-EG')} / {IMPORT_LIMITS.chars.toLocaleString('ar-EG')} حرف</span>
      </div>

      {view?.errors.length > 0 && (
        <ul className="mt-3 rounded-xl border border-coral/40 bg-coral/5 p-3 text-sm text-coral-dark space-y-1" role="alert">
          {view.errors.slice(0, 12).map((e, i) => <li key={i}>{e.line ? `سطر ${e.line}: ` : ''}{e.message}</li>)}
          {view.errors.length > 12 && <li>… و{view.errors.length - 12} خطأ تاني</li>}
        </ul>
      )}
      {view?.warnings.length > 0 && (
        <ul className="mt-3 rounded-xl border border-amber/40 bg-amber/10 p-3 text-xs text-amber-dark space-y-1">
          {view.warnings.slice(0, 8).map((w, i) => <li key={i}>{w.line ? `سطر ${w.line}: ` : ''}{w.message}</li>)}
          {view.warnings.length > 8 && <li>… و{view.warnings.length - 8} تنبيه تاني</li>}
        </ul>
      )}
      {failure && <p className="mt-3 text-sm text-coral-dark" role="alert">{failure}</p>}

      {view?.plan && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-muted mb-2">
            المعاينة (لسه ماتحفظش):{' '}
            <span className="text-forest">{counts.branchesNew ? `${counts.branchesNew} ${branchLabel} جديد · ` : ''}{counts.unitsNew} وحدة جديدة · {counts.lessonsNew} درس جديد</span>
            {(counts.branchesReused + counts.unitsReused > 0) && <span> · {counts.branchesReused + counts.unitsReused} موجود</span>}
            {counts.lessonsSkipped > 0 && <span className="text-amber-dark"> · {counts.lessonsSkipped} درس مكرر هيتخطّى</span>}
          </p>
          {nothingNew && <p className="text-sm text-amber-dark mb-2">كل اللي في الاسكريبت موجود أصلًا: مفيش حاجة هتتضاف.</p>}
          <ul className="space-y-2 max-h-[26rem] overflow-y-auto rounded-xl bg-surface p-3">
            {view.plan.items.map((it, i) => (
              <li key={`${it.kind}-${i}`} className={it.kind === 'branch' ? 'rounded-lg border-2 border-ink/15 bg-white p-2' : 'rounded-lg border border-surface-line bg-white p-2'}>
                <p className="flex items-center gap-2 font-bold text-sm" dir="auto">
                  <span className="min-w-0 break-words">{it.title}</span>
                  <Badge tone={it.status}>{it.status === 'new' ? 'جديد' : 'موجود'}</Badge>
                  <span className="text-[10px] text-muted font-normal shrink-0">{it.kind === 'branch' ? branchLabel : `وحدة · ${termLabel(it.term)}`}</span>
                </p>
                {lessonList(it.lessons)}
                {it.kind === 'branch' && it.units.length > 0 && (
                  <ul className="mt-2 space-y-2 pr-3 border-r-2 border-surface-line">
                    {it.units.map((u, j) => (
                      <li key={j}>
                        <p className="flex items-center gap-2 font-semibold text-sm" dir="auto">
                          <span className="min-w-0 break-words">{u.title}</span>
                          <Badge tone={u.status}>{u.status === 'new' ? 'جديد' : 'موجود'}</Badge>
                          <span className="text-[10px] text-muted font-normal shrink-0">{termLabel(u.term)}</span>
                        </p>
                        {lessonList(u.lessons)}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
            {view.plan.loose.length > 0 && (
              <li className="rounded-lg border border-dashed border-surface-line bg-white p-2">
                <p className="font-bold text-sm">دروس من غير وحدة</p>
                {lessonList(view.plan.loose)}
              </li>
            )}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mt-3">
        <button onClick={save} disabled={!canSave} className="btn-primary !px-4 !py-2 text-sm">{busy ? 'بيتحفظ…' : 'احفظ الاستيراد'}</button>
        {!view && <span className="text-xs text-muted">اكتب أو الصق الاسكريبت وشوف المعاينة الأول.</span>}
        {view && !canSave && !busy && <span className="text-xs text-muted">{stale ? 'بتتحدّث المعاينة…' : view.errors.length ? 'صلّح الأخطاء الأول.' : nothingNew ? 'مفيش جديد يتحفظ.' : ''}</span>}
      </div>
    </div>
  );
}
