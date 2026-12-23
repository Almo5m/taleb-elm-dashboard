import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { Stamp, useToast, useConfirm } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { fetchAll } from '../../lib/fetchAll';
import { APP_MAX, WARN_VISIBLE, isUniqueViolation, lessonStats, trackLabel } from '../../lib/catalog';
import {
  DEFAULT_UNIT_LABEL, TERM_TABS, branchesOf, findDuplicateUnit, formatUnitTitle, isBranchUnit, lessonCountsByUnit, moveAmong, nextUnitOrder,
  parentOf, plainRootsOf, reorderUnitRows, termFromSelect, termSelectValue, unitNumbers, unitOrderChanged, unitsOfTerm, validateUnitTitle,
} from '../../lib/catalogUnits';
import {
  DEFAULT_BRANCH_LABEL, branchErrorText, branchHeading, childrenByTerm, planUnitMove, supportsBranches, treeSummary, validateBranchTitle,
} from '../../lib/catalogBranches';
import CopyCurriculumDialog from './CopyCurriculumDialog';
import UnitLessons from './UnitLessons';
import StudentPreview from './StudentPreview';
import ImportScriptDialog from './ImportScriptDialog';

const UNIT_DUPLICATE = 'فيه وحدة بنفس الاسم في نفس المادة والترم (قص المسافات وتجاهل حالة الأحرف)';
const CHILD_DUPLICATE = 'فيه وحدة بنفس الاسم في نفس الفرع والترم (قص المسافات وتجاهل حالة الأحرف)';
const BRANCH_DUPLICATE = 'فيه فرع أو وحدة بنفس الاسم على مستوى المادة (قص المسافات وتجاهل حالة الأحرف)';

const TERM_OPTIONS = [{ value: '1', label: 'الترم الأول' }, { value: '2', label: 'الترم الثاني' }, { value: '', label: 'السنة كاملة' }];

// حقل اسم + (اختياري) ترم + زرار. onSubmit بترجّع true لو نجحت (فنفضّي الحقل)
function InlineAdd({ id, placeholder, buttonLabel, withTerm = false, defaultTerm = '1', disabled, onSubmit }) {
  const [title, setTitle] = useState('');
  const [term, setTerm] = useState(defaultTerm);
  const submit = async () => { if (await onSubmit(title, termFromSelect(term))) setTitle(''); };
  return (
    <div className="flex flex-wrap gap-2">
      <input
        id={id}
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        placeholder={placeholder}
        className="input-field flex-1 min-w-[10rem]"
        disabled={disabled}
        aria-label={placeholder}
      />
      {withTerm && (
        <select value={term} onChange={(e) => setTerm(e.target.value)} disabled={disabled} className="input-field w-auto" aria-label="ترم الوحدة">
          {TERM_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
      <button onClick={submit} disabled={disabled} className="btn-primary !px-4 !py-2 text-sm shrink-0">{buttonLabel}</button>
    </div>
  );
}

function NewBranchForm({ branchLabel, disabled, directOk, onCreate }) {
  const [branchTitle, setBranchTitle] = useState('');
  const [unitTitle, setUnitTitle] = useState('');
  const [term, setTerm] = useState('1');
  const submit = async () => {
    if (await onCreate(branchTitle, unitTitle, termFromSelect(term))) { setBranchTitle(''); setUnitTitle(''); }
  };
  return (
    <div className="rounded-xl bg-surface p-3 mb-4">
      <p className="text-xs text-muted font-semibold mb-2">إضافة {branchLabel} جديد. أول وحدة اختيارية: سيبها فاضية لو {branchLabel} هتحط فيه دروس على طول من غير وحدات{directOk ? '' : ' (محتاج تشغّل supabase_catalog_branches_direct.sql الأول)'}</p>
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2">
        <input value={branchTitle} onChange={(e) => setBranchTitle(e.target.value)} placeholder={`اسم ${branchLabel} (مثلًا: نحو)`} aria-label={`اسم ${branchLabel}`} className="input-field" disabled={disabled} />
        <input value={unitTitle} onChange={(e) => setUnitTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}  placeholder="اسم أول وحدة جواه (اختياري)" aria-label="اسم أول وحدة (اختياري)" className="input-field" disabled={disabled} />
        <select value={term} onChange={(e) => setTerm(e.target.value)} disabled={disabled} className="input-field w-auto" aria-label="ترم الوحدة">
          {TERM_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
      <button onClick={submit} disabled={disabled} className="btn-primary !px-4 !py-2 text-sm mt-2">إضافة {branchLabel}</button>
    </div>
  );
}

// محرر منهج مادة: مادة ← [فرع] ← وحدات (حسب الترم) ← دروس. الفرع صف عليه is_branch (حتى من غير وحدات: دروسه مباشرة)، أو صف تحته وحدات.
// قبل الفروع كانت: مادة ← وحدات (حسب الترم) ← دروس. الترتيب ثابت في التطبيق وبتحدده انت،
// والرقم بيتحسب تلقائي من الترتيب جوه كل ترم (المعاينة جنب كل وحدة هي اللي هيشوفها الطالب).
export default function CurriculumEditor({ subject, subjects, onChanged, onClose }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const label = subject.unit_label || DEFAULT_UNIT_LABEL;
  const branchesOn = supportsBranches(subject);
  const branchLabel = subject.branch_label || DEFAULT_BRANCH_LABEL;
  const branchNumbered = !!subject.branch_numbered;

  const [units, setUnits] = useState(null);
  const [savedUnits, setSavedUnits] = useState([]);
  const [lessons, setLessons] = useState(null);
  const [savedLessons, setSavedLessons] = useState([]);
  const [tab, setTab] = useState('1'); // '1' | '2' | 'year' | 'branches' | 'none'
  const [openUnit, setOpenUnit] = useState(null);
  const [convertId, setConvertId] = useState(null);
  const [newTitle, setNewTitle] = useState('');
  const [newHidden, setNewHidden] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [directOk, setDirectOk] = useState(true); // السيرفر شغّل supabase_catalog_branches_direct.sql؟ (فرع من غير وحدات)

  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'catalog_subject', targetId: subject.id, details });

  const load = async () => {
    const [u, l] = await Promise.all([
      fetchAll(() => supabase.from('catalog_units').select('*').eq('subject_id', subject.id).order('sort_order').order('id')),
      fetchAll(() => supabase.from('catalog_lessons').select('*').eq('subject_id', subject.id).order('sort_order').order('id')),
    ]);
    if (u.error || l.error) toast('تعذّر تحميل منهج المادة', 'error', u.error || l.error);
    setUnits(u.data || []); setSavedUnits(u.data || []);
    setLessons(l.data || []); setSavedLessons(l.data || []);
    if (!u.error) {
      if ((u.data || []).length) setDirectOk('is_branch' in u.data[0]);
      else setDirectOk(!(await supabase.from('catalog_units').select('is_branch').limit(1)).error);
    }
    return u.data || [];
  };

  useEffect(() => {
    setUnits(null); setLessons(null); setTab('1'); setOpenUnit(null); setConvertId(null); setNewTitle(''); setEditingId(null); setCopyOpen(false); setImportOpen(false); setPreviewOpen(false);
    load().then((data) => {
      // مادة كلها فروع: نفتح تبويب الفروع من الأول
      if (branchesOn && branchesOf(data).length > 0 && plainRootsOf(data).length === 0) setTab('branches');
    });
  }, [subject.id]);

  const reload = async () => { await load(); await onChanged(); };

  const allUnits = units || [];
  const allLessons = lessons || [];
  const unitsDirty = units !== null && unitOrderChanged(savedUnits, units);
  const locked = busy || unitsDirty;
  const numbers = useMemo(() => unitNumbers(allUnits), [allUnits]);
  const counts = useMemo(() => lessonCountsByUnit(allLessons), [allLessons]);
  const stat = lessonStats(allLessons);
  const noUnit = counts.none || { visible: 0, hidden: 0 };
  const noUnitTotal = noUnit.visible + noUnit.hidden;

  const plain = useMemo(() => plainRootsOf(allUnits), [allUnits]);
  const branches = useMemo(() => TERM_TABS.flatMap((t) => unitsOfTerm(branchesOf(allUnits), t.term)), [allUnits]);
  const summary = treeSummary(allUnits);
  const termTabs = TERM_TABS.map((t) => ({ ...t, count: unitsOfTerm(plain, t.term).length }));
  const activeTerm = TERM_TABS.find((t) => t.key === tab);
  const shown = activeTerm ? unitsOfTerm(plain, activeTerm.term) : [];
  const parentOfUnit = (u) => allUnits.find((x) => x.id === parentOf(u)) || null;

  const failure = (error, fallback) => branchErrorText(error) || fallback;

  // ---------- إضافة ----------
  const addUnit = async () => {
    const problem = validateUnitTitle(newTitle);
    if (problem) { toast(problem, 'error'); return; }
    const term = activeTerm.term;
    if (findDuplicateUnit(allUnits, newTitle, term)) { toast(UNIT_DUPLICATE, 'error'); return; }
    setBusy(true);
    const title = newTitle.trim();
    const { error } = await supabase.from('catalog_units').insert({ subject_id: subject.id, title, term, sort_order: nextUnitOrder(allUnits), is_active: !newHidden });
    setBusy(false);
    if (error) { toast(isUniqueViolation(error) ? UNIT_DUPLICATE : 'تعذّرت إضافة الوحدة', 'error', error); return; }
    audit('catalog_unit_add', `إضافة ${label} \"${title}\" (${activeTerm.label}${newHidden ? '، مخفية' : ''}) إلى \"${subject.subject_name}\"`);
    setNewTitle('');
    toast('اتضافت الوحدة');
    await reload();
  };

  // وحدة تحت فرع موجود (أو وحدة عادية بتتحوّل لفرع بأول وحدة تتضاف تحتها)
  const addChild = async (parent, title, term, converted = false) => {
    const problem = validateUnitTitle(title);
    if (problem) { toast(problem, 'error'); return false; }
    if (findDuplicateUnit(allUnits, title, term, null, parent.id)) { toast(CHILD_DUPLICATE, 'error'); return false; }
    setBusy(true);
    const t = title.trim();
    const { error } = await supabase.from('catalog_units').insert({ subject_id: subject.id, parent_id: parent.id, title: t, term, sort_order: nextUnitOrder(allUnits), is_active: true });
    setBusy(false);
    if (error) { toast(isUniqueViolation(error) ? CHILD_DUPLICATE : failure(error, 'تعذّرت إضافة الوحدة'), 'error', error); return false; }
    const termLabel = TERM_TABS.find((x) => x.term === term).label;
    audit('catalog_unit_add', `${converted ? `تحويل \"${parent.title}\" لفرع بإضافة ` : 'إضافة '}${label} \"${t}\" (${termLabel}) تحت ${branchLabel} \"${parent.title}\" في \"${subject.subject_name}\"`);
    toast(converted ? `اتحوّلت لـ${branchLabel}. شوفها في تبويب «الفروع»` : 'اتضافت الوحدة');
    if (converted) { setConvertId(null); setTab('branches'); }
    await reload();
    return true;
  };

  const createBranch = async (branchTitle, unitTitle, term) => {
    const bProblem = validateBranchTitle(branchTitle, branchLabel);
    if (bProblem) { toast(bProblem, 'error'); return false; }
    const bt = branchTitle.trim();
    const ut = unitTitle.trim();
    if (ut) {
      const uProblem = validateUnitTitle(unitTitle);
      if (uProblem) { toast(uProblem, 'error'); return false; }
    } else if (!directOk) {
      toast(`${branchLabel} من غير وحدات محتاج تشغّل supabase_catalog_branches_direct.sql على Supabase الأول`, 'error');
      return false;
    }
    if (findDuplicateUnit(allUnits, branchTitle, null)) { toast(BRANCH_DUPLICATE, 'error'); return false; }
    setBusy(true);
    const root = await supabase.from('catalog_units').insert({ subject_id: subject.id, title: bt, term: null, sort_order: nextUnitOrder(allUnits), is_active: true, ...(directOk ? { is_branch: true } : {}) }).select('id').single();
    if (root.error) { setBusy(false); toast(isUniqueViolation(root.error) ? BRANCH_DUPLICATE : failure(root.error, `تعذّرت إضافة ${branchLabel}`), 'error', root.error); return false; }
    if (ut) {
      const child = await supabase.from('catalog_units').insert({ subject_id: subject.id, parent_id: root.data.id, title: ut, term, sort_order: nextUnitOrder(allUnits) + 1, is_active: true });
      if (child.error) {
        const cleanup = await supabase.from('catalog_units').delete().eq('id', root.data.id); // الإضافة كلها أو ولا حاجة
        setBusy(false);
        toast(failure(child.error, 'تعذّرت إضافة أول وحدة') + (cleanup.error ? `. و${branchLabel} اتضاف من غير وحدات، امسحه يدويًا لو مش عايزه` : ''), 'error', child.error);
        if (cleanup.error) await reload();
        return false;
      }
    }
    setBusy(false);
    audit('catalog_unit_add', ut
      ? `إضافة ${branchLabel} "${bt}" بوحدة "${ut}" (${TERM_TABS.find((x) => x.term === term).label}) إلى "${subject.subject_name}"`
      : `إضافة ${branchLabel} "${bt}" (من غير وحدات) إلى "${subject.subject_name}"`);
    toast(`اتضاف ${branchLabel} "${bt}"${ut ? '' : '. ضيف دروسه من زرار «دروس ' + branchLabel + ' مباشرة»'}`);
    await reload();
    return true;
  };

  // تحويل وحدة عادية لفرع من غير وحدات (دروسها بتفضل دروس الفرع المباشرة)
  const convertToEmptyBranch = async (unit) => {
    if (!directOk) { toast('محتاج تشغّل supabase_catalog_branches_direct.sql على Supabase الأول', 'error'); return; }
    setBusy(true);
    const { error } = await supabase.from('catalog_units').update({ is_branch: true }).eq('id', unit.id);
    setBusy(false);
    if (error) { toast(failure(error, `تعذّر التحويل لـ${branchLabel}`), 'error', error); return; }
    audit('catalog_unit_edit', `تحويل "${unit.title}" لـ${branchLabel} من غير وحدات في "${subject.subject_name}"`);
    toast(`اتحوّلت لـ${branchLabel}. شوفها في تبويب «الفروع»`);
    setConvertId(null);
    setTab('branches');
    await reload();
  };

  // ---------- تعديل ----------
  const saveTitle = async (unit) => {
    const branch = isBranchUnit(allUnits, unit);
    const problem = branch ? validateBranchTitle(editTitle, branchLabel) : validateUnitTitle(editTitle);
    if (problem) { toast(problem, 'error'); return; }
    const title = editTitle.trim();
    if (title === unit.title) { setEditingId(null); return; }
    const dup = parentOf(unit) === null ? UNIT_DUPLICATE : CHILD_DUPLICATE;
    if (findDuplicateUnit(allUnits, title, unit.term, unit.id, parentOf(unit))) { toast(dup, 'error'); return; }
    if (unit.is_active) {
      const ok = await confirm(
        `${branch ? 'الفرع' : 'الوحدة'} دي ظاهرة للطلاب. تعديل اسمها بيخلّيها \"جديدة\" عند الطلاب اللي نسخوا القديمة فهتطلعلهم مكررة.\nصحّح الأخطاء الإملائية قبل ما الطلاب ينسخوا. تكمّل؟`,
        { confirmLabel: 'عدّل الاسم' }
      );
      if (!ok) return;
    }
    setBusy(true);
    const { error } = await supabase.from('catalog_units').update({ title }).eq('id', unit.id);
    setBusy(false);
    if (error) { toast(isUniqueViolation(error) ? dup : 'تعذّر تعديل الاسم', 'error', error); return; }
    audit('catalog_unit_edit', `تعديل اسم ${branch ? branchLabel : 'وحدة'} في \"${subject.subject_name}\": \"${unit.title}\" ← \"${title}\"`);
    setEditingId(null);
    toast('اتعدّل الاسم');
    await reload();
  };

  const changeTerm = async (unit, value) => {
    const term = termFromSelect(value);
    if (term === (unit.term ?? null)) return;
    if (findDuplicateUnit(allUnits, unit.title, term, unit.id, parentOf(unit))) { toast(parentOf(unit) === null ? UNIT_DUPLICATE : CHILD_DUPLICATE, 'error'); return; }
    if (unit.is_active) {
      const ok = await confirm('تغيير ترم وحدة ظاهرة بيغيّر أرقام الوحدات في الترمين، وبيتحدّث عند الطلاب اللي نسخوها. تكمّل؟', { confirmLabel: 'غيّر الترم' });
      if (!ok) return;
    }
    setBusy(true);
    const { error } = await supabase.from('catalog_units').update({ term }).eq('id', unit.id);
    setBusy(false);
    if (error) { toast(isUniqueViolation(error) ? UNIT_DUPLICATE : 'تعذّر تغيير الترم', 'error', error); return; }
    audit('catalog_unit_edit', `نقل وحدة \"${unit.title}\" في \"${subject.subject_name}\" إلى ${TERM_TABS.find((t) => t.term === term).label}`);
    toast('اتغيّر الترم');
    await reload();
  };

  const toggleActive = async (unit) => {
    const branch = isBranchUnit(allUnits, unit);
    if (branch && unit.is_active) {
      const n = allUnits.filter((u) => parentOf(u) === unit.id && u.is_active).length;
      const ok = await confirm(`إخفاء ${branchLabel} \"${unit.title}\" بيخفي كل وحداته الظاهرة (${n}) عن الطلاب. ماحدش بيتمسح، وبترجع بإظهاره تاني. تكمّل؟`, { confirmLabel: 'إخفاء' });
      if (!ok) return;
    }
    setBusy(true);
    const { error } = await supabase.from('catalog_units').update({ is_active: !unit.is_active }).eq('id', unit.id);
    setBusy(false);
    if (error) { toast('تعذّر تغيير الحالة', 'error', error); return; }
    audit('catalog_unit_edit', `${unit.is_active ? 'إخفاء' : 'إظهار'} ${branch ? branchLabel : 'وحدة'} \"${unit.title}\" في \"${subject.subject_name}\"`);
    await reload();
  };

  const removeUnit = async (unit) => {
    const c = counts[unit.id] || { visible: 0, hidden: 0 };
    const n = c.visible + c.hidden;
    const what = isBranchUnit(allUnits, unit) ? branchLabel : 'الوحدة';
    const ok = await confirm(
      `هتمسح ${what} \"${unit.title}\" نهائيًا.\nدروسها (${n}${c.hidden ? `، منهم ${c.hidden} مخفي` : ''}) مش هتتمسح: هتبقى \"من غير وحدة\" وهتظهر للطلاب كدروس قديمة.\nالإخفاء أفضل دايمًا. متأكد؟`,
      { danger: true, confirmLabel: `مسح ${what}` }
    );
    if (!ok) return;
    setBusy(true);
    const { error } = await supabase.from('catalog_units').delete().eq('id', unit.id);
    setBusy(false);
    if (error) { toast(failure(error, 'تعذّر مسح الوحدة'), 'error', error); return; }
    audit('catalog_unit_delete', `مسح وحدة \"${unit.title}\" من \"${subject.subject_name}\" (${n} درس بقوا من غير وحدة)`);
    toast(n ? `اتمسحت الوحدة. ${n} درس بقوا من غير وحدة` : 'اتمسحت الوحدة');
    if (openUnit === unit.id) setOpenUnit(null);
    await reload();
  };

  // نقل وحدة تحت فرع أو خارجه (value = id الفرع كنص، أو '' = وحدة عادية)
  const moveUnitTo = async (unit, value) => {
    const target = value === '' ? null : allUnits.find((u) => String(u.id) === value)?.id ?? null;
    const plan = planUnitMove(allUnits, unit.id, target);
    if (plan.error) { toast(plan.error, 'error'); return; }
    if (unit.is_active) {
      const ok = await confirm('نقل وحدة ظاهرة بيغيّر ترتيبها وأرقام الوحدات، وبيتحدّث عند الطلاب اللي نسخوها. تكمّل؟', { confirmLabel: 'انقل' });
      if (!ok) return;
    }
    setBusy(true);
    const { error } = await supabase.from('catalog_units').update(plan.patch).eq('id', unit.id);
    setBusy(false);
    if (error) { toast(isUniqueViolation(error) ? CHILD_DUPLICATE : failure(error, 'تعذّر نقل الوحدة'), 'error', error); return; }
    const to = target === null ? 'وحدة عادية' : `${branchLabel} \"${allUnits.find((u) => u.id === target).title}\"`;
    audit('catalog_unit_edit', `نقل وحدة \"${unit.title}\" في \"${subject.subject_name}\" إلى ${to}`);
    toast('اتنقلت الوحدة');
    await reload();
  };

  const saveUnitOrder = async () => {
    setBusy(true);
    const { error } = await supabase.from('catalog_units').upsert(reorderUnitRows(allUnits), { onConflict: 'id' });
    setBusy(false);
    if (error) { toast(failure(error, 'تعذّر حفظ ترتيب الوحدات'), 'error', error); return; }
    audit('catalog_unit_reorder', `ترتيب ${allUnits.length} وحدة في \"${subject.subject_name}\"`);
    toast('اتحفظ الترتيب. الأرقام اتحدّثت');
    await reload();
  };

  const lessonProps = { subject: { ...subject, unit_label: label }, units: allUnits, lessons: allLessons, savedLessons, setLessons, onReload: reload, parentLocked: unitsDirty };

  // ---------- كارت وحدة (عادية أو تحت فرع) ----------
  const renderUnit = (u, i, siblings) => {
    const c = counts[u.id] || { visible: 0, hidden: 0 };
    const parent = parentOfUnit(u);
    const preview = formatUnitTitle(label, numbers[u.id], u.title);
    const open = openUnit === u.id;
    const parentHidden = parent && !parent.is_active;
    const otherBranches = branches.filter((b) => b.id !== u.id);
    return (
      <li key={u.id} className={`rounded-xl border p-3 ${u.is_active && !parentHidden ? 'border-surface-line bg-white' : 'border-dashed border-surface-line bg-surface opacity-80'}`}>
        {editingId === u.id ? (
          <div className="flex gap-2 mb-2">
            <input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') saveTitle(u); if (e.key === 'Escape') setEditingId(null); }}
              className="input-field flex-1 min-w-0"
              aria-label="تعديل اسم الوحدة"
              autoFocus
            />
            <button onClick={() => saveTitle(u)} disabled={busy} className="btn-primary !px-3 !py-1 text-xs shrink-0">حفظ</button>
            <button onClick={() => setEditingId(null)} className="btn-ghost !px-3 !py-1 text-xs shrink-0">إلغاء</button>
          </div>
        ) : (
          <div className="mb-2">
            <p className="font-semibold text-sm break-words" dir="auto">{preview}</p>
            <p className="text-[11px] text-muted mt-0.5">
              {parentHidden ? `مخفية لأن ${branchLabel} نفسه مخفي` : u.is_active ? 'ده اللي هيظهر للطالب' : 'مخفية: مش ظاهرة للطلاب ومالهاش رقم'} · {c.visible} درس ظاهر{c.hidden ? ` · ${c.hidden} مخفي` : ''}
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={() => setUnits((prev) => moveAmong(prev, siblings, u.id, -1))} disabled={busy || i === 0} className="btn-ghost !px-2 !py-1 text-xs" aria-label="فوق" title="فوق">▲</button>
          <button onClick={() => setUnits((prev) => moveAmong(prev, siblings, u.id, 1))} disabled={busy || i === siblings.length - 1} className="btn-ghost !px-2 !py-1 text-xs" aria-label="تحت" title="تحت">▼</button>
          <select value={termSelectValue(u.term)} onChange={(e) => changeTerm(u, e.target.value)} disabled={locked} className="input-field !py-1 !px-2 text-xs w-auto" aria-label="ترم الوحدة">
            <option value="1">الترم الأول</option>
            <option value="2">الترم الثاني</option>
            <option value="">السنة كاملة</option>
          </select>
          {branchesOn && (parent || otherBranches.length > 0) && (
            <select value={parent ? String(parent.id) : ''} onChange={(e) => moveUnitTo(u, e.target.value)} disabled={locked} className="input-field !py-1 !px-2 text-xs w-auto" aria-label={`نقل تحت ${branchLabel}`}>
              <option value="">{parent ? 'خارج الفروع (وحدة عادية)' : `نقل تحت ${branchLabel}...`}</option>
              {(parent ? branches : otherBranches).map((b) => <option key={b.id} value={String(b.id)}>{b.title}</option>)}
            </select>
          )}
          <button onClick={() => { setEditingId(u.id); setEditTitle(u.title); }} disabled={locked} className="btn-ghost !px-2.5 !py-1 text-xs">تعديل</button>
          <button onClick={() => toggleActive(u)} disabled={locked} className="btn-ghost !px-2.5 !py-1 text-xs">{u.is_active ? 'إخفاء' : 'إظهار'}</button>
          <button onClick={() => removeUnit(u)} disabled={locked} className="btn-ghost !px-2.5 !py-1 text-xs text-coral-dark">مسح</button>
          {branchesOn && !parent && (
            <button onClick={() => setConvertId(convertId === u.id ? null : u.id)} disabled={locked} className="btn-ghost !px-2.5 !py-1 text-xs" aria-expanded={convertId === u.id}>حوّلها لـ{branchLabel}</button>
          )}
          <button onClick={() => setOpenUnit(open ? null : u.id)} className="btn-primary !px-3 !py-1 text-xs mr-auto" aria-expanded={open}>
            {open ? 'إخفاء الدروس' : `الدروس (${c.visible + c.hidden})`}
          </button>
        </div>

        {convertId === u.id && (
          <div className="mt-3 rounded-lg bg-surface p-3">
            <p className="text-xs text-muted mb-2">«{u.title}» هتبقى {branchLabel}. دروسها الحالية بتفضل دروس {branchLabel} مباشرة، وتقدر تضيف وحدات تحتها دلوقتي أو بعدين.</p>
            <InlineAdd placeholder="اسم أول وحدة تحتها" buttonLabel="تحويل بوحدة" withTerm disabled={locked} onSubmit={(title, term) => addChild(u, title, term, true)} />
            <button onClick={() => convertToEmptyBranch(u)} disabled={locked || !directOk} className="btn-ghost !px-3 !py-1 text-xs mt-2" title={directOk ? '' : 'شغّل supabase_catalog_branches_direct.sql الأول'}>تحويل من غير وحدات (دروس مباشرة بس)</button>
          </div>
        )}

        {open && <UnitLessons key={u.id} unit={u} {...lessonProps} />}
      </li>
    );
  };

  // ---------- كارت فرع ----------
  const renderBranch = (b, i) => {
    const c = counts[b.id] || { visible: 0, hidden: 0 };
    const heading = branchHeading(branchLabel, branchNumbered, numbers[b.id], b.title);
    const groups = childrenByTerm(allUnits, b.id);
    const open = openUnit === b.id;
    const childCount = groups.reduce((n, g) => n + g.units.length, 0);
    return (
      <li key={b.id} className={`rounded-xl border-2 p-3 ${b.is_active ? 'border-ink/20 bg-white' : 'border-dashed border-surface-line bg-surface opacity-80'}`}>
        {editingId === b.id ? (
          <div className="flex gap-2 mb-2">
            <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveTitle(b); if (e.key === 'Escape') setEditingId(null); }} className="input-field flex-1 min-w-0" aria-label={`تعديل اسم ${branchLabel}`} autoFocus />
            <button onClick={() => saveTitle(b)} disabled={busy} className="btn-primary !px-3 !py-1 text-xs shrink-0">حفظ</button>
            <button onClick={() => setEditingId(null)} className="btn-ghost !px-3 !py-1 text-xs shrink-0">إلغاء</button>
          </div>
        ) : (
          <div className="mb-2">
            <p className="font-messiri font-bold break-words" dir="auto">{heading}</p>
            <p className="text-[11px] text-muted mt-0.5">
              {b.is_active ? `${branchLabel} ظاهر` : `مخفي: كل وحداته مخفية عن الطلاب`} · {childCount} وحدة · {c.visible} درس مباشر{c.hidden ? ` (+${c.hidden} مخفي)` : ''}
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          <button onClick={() => setUnits((prev) => moveAmong(prev, branches, b.id, -1))} disabled={busy || i === 0} className="btn-ghost !px-2 !py-1 text-xs" aria-label="فوق" title="فوق">▲</button>
          <button onClick={() => setUnits((prev) => moveAmong(prev, branches, b.id, 1))} disabled={busy || i === branches.length - 1} className="btn-ghost !px-2 !py-1 text-xs" aria-label="تحت" title="تحت">▼</button>
          <button onClick={() => { setEditingId(b.id); setEditTitle(b.title); }} disabled={locked} className="btn-ghost !px-2.5 !py-1 text-xs">تعديل</button>
          <button onClick={() => toggleActive(b)} disabled={locked} className="btn-ghost !px-2.5 !py-1 text-xs">{b.is_active ? 'إخفاء' : 'إظهار'}</button>
          {childCount === 0
            ? <button onClick={() => removeUnit(b)} disabled={locked} className="btn-ghost !px-2.5 !py-1 text-xs text-coral-dark">مسح</button>
            : <button disabled className="btn-ghost !px-2.5 !py-1 text-xs opacity-50" title={`مينفعش تمسح ${branchLabel} تحته وحدات: انقلها أو امسحها الأول`}>مسح</button>}
          <button onClick={() => setOpenUnit(open ? null : b.id)} className="btn-ghost !px-3 !py-1 text-xs mr-auto" aria-expanded={open}>
            {open ? 'إخفاء الدروس المباشرة' : `دروس ${branchLabel} مباشرة (${c.visible + c.hidden})`}
          </button>
        </div>
        {open && <div className="mb-3"><UnitLessons key={b.id} unit={b} {...lessonProps} /></div>}

        <div className="space-y-3 pr-3 border-r-2 border-surface-line">
          {childCount === 0 && <p className="text-[11px] text-muted">{branchLabel} من غير وحدات: دروسه بتتضاف عليه مباشرة من زرار «دروس {branchLabel} مباشرة»، ولو احتجت وحدات ضيفها من تحت.</p>}
          {groups.map((g) => (
            <div key={g.key}>
              <p className="text-xs font-semibold text-muted mb-1.5">{g.label}</p>
              <ol className="space-y-3">{g.units.map((u, idx) => renderUnit(u, idx, g.units))}</ol>
            </div>
          ))}
          <div>
            <p className="text-[11px] text-muted mb-1">إضافة وحدة تحت «{b.title}»</p>
            <InlineAdd placeholder="اسم الوحدة بس (من غير رقم)" buttonLabel="إضافة" withTerm disabled={locked} onSubmit={(title, term) => addChild(b, title, term)} />
          </div>
        </div>
      </li>
    );
  };

  const tabClass = (active, warn) => `px-3 py-1.5 rounded-lg text-sm font-semibold transition ${active ? 'bg-ink text-accent' : warn ? 'bg-amber/10 border border-amber/50 text-amber-dark' : 'bg-white border border-surface-line text-muted hover:text-ink'}`;

  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3 mb-1">
        <div className="min-w-0">
          <p className="font-messiri font-bold text-lg break-words">{subject.subject_name}</p>
          <p className="text-xs text-muted">{subject.system} • {subject.grade} • {trackLabel(subject.track)} • مسمى الوحدات: <b>{label}</b>{branchesOn ? <> • مسمى الفروع: <b>{branchLabel}</b>{branchNumbered ? ' (مترقّمة)' : ''}</> : null}</p>
        </div>
        <button onClick={onClose} className="btn-ghost !px-3 !py-1.5 text-sm shrink-0">إغلاق</button>
      </div>

      <div className="flex flex-wrap items-center gap-2 my-3">
        <Stamp tone="forest">{stat.visible} درس ظاهر</Stamp>
        <Stamp tone="ink">{stat.hidden} مخفي</Stamp>
        <span className="text-xs text-muted">{summary.plain + summary.children} وحدة{summary.branches ? ` · ${summary.branches} ${branchLabel}` : ''}</span>
        <button onClick={() => setImportOpen((v) => !v)} className="btn-ghost !px-3 !py-1 text-xs mr-auto" disabled={lessons === null || units === null || unitsDirty} aria-expanded={importOpen} title={unitsDirty ? 'احفظ ترتيب الوحدات الأول' : ''}>استيراد من اسكريبت</button>
        <button onClick={() => setPreviewOpen((v) => !v)} className="btn-ghost !px-3 !py-1 text-xs" aria-expanded={previewOpen}>شوف زي الطالب</button>
        <button onClick={() => setCopyOpen((v) => !v)} className="btn-ghost !px-3 !py-1 text-xs" disabled={lessons === null || units === null}>نسخ المنهج لمواد تانية</button>
      </div>
      {importOpen && units !== null && lessons !== null && (
        <ImportScriptDialog subject={subject} units={savedUnits} lessons={savedLessons} branchesOn={branchesOn} branchLabel={branchLabel} audit={audit} onClose={() => setImportOpen(false)} onImported={reload} />
      )}
      {previewOpen && <StudentPreview key={`${subject.id}-${savedUnits.length}-${savedLessons.length}`} subjectId={subject.id} onClose={() => setPreviewOpen(false)} />}

      {stat.visible > WARN_VISIBLE && (
        <p className="text-sm bg-amber/10 border border-amber/40 rounded-xl p-3 mb-3 text-amber-dark font-semibold" role="alert">
          الدروس الظاهرة ({stat.visible}) عدّت {WARN_VISIBLE}. التطبيق بياخد {APP_MAX} بحد أقصى للمادة{stat.visible > APP_MAX ? '، وفيه دروس زيادة مش هتظهر للطلاب' : ''}.
        </p>
      )}

      {copyOpen && (
        <CopyCurriculumDialog source={subject} sourceUnits={allUnits} sourceLessons={allLessons} subjects={subjects} onClose={() => setCopyOpen(false)} onDone={onChanged} />
      )}

      {units === null || lessons === null ? (
        <p className="text-sm text-muted">بيتحمّل...</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mb-4" role="tablist" aria-label="ترمات المادة">
            {termTabs.map((t) => (
              <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)} className={tabClass(tab === t.key)}>
                {t.label} <span className="text-xs opacity-70">{t.count}</span>
              </button>
            ))}
            {branchesOn && (
              <button role="tab" aria-selected={tab === 'branches'} onClick={() => setTab('branches')} className={tabClass(tab === 'branches')}>
                {branchLabel === DEFAULT_BRANCH_LABEL ? 'الفروع' : branchLabel} <span className="text-xs opacity-70">{branches.length}</span>
              </button>
            )}
            <button role="tab" aria-selected={tab === 'none'} onClick={() => setTab('none')} className={tabClass(tab === 'none', noUnitTotal > 0)}>
              دروس من غير وحدة <span className="text-xs opacity-70">{noUnitTotal}</span>
            </button>
          </div>

          {unitsDirty && (
            <div className="flex flex-wrap items-center gap-2 bg-accent/10 border border-accent/40 rounded-xl p-3 mb-3 text-sm">
              <span className="font-semibold">ترتيب الوحدات اتغيّر ومش محفوظ (الأرقام هتتغيّر بعد الحفظ).</span>
              <button onClick={saveUnitOrder} disabled={busy} className="btn-primary !px-4 !py-1.5 text-sm mr-auto">حفظ الترتيب</button>
              <button onClick={() => setUnits(savedUnits)} disabled={busy} className="btn-ghost !px-3 !py-1.5 text-sm">تراجع</button>
            </div>
          )}

          {tab === 'none' ? (
            <>
              {noUnit.visible > 0 && (
                <p className="text-sm bg-amber/10 border border-amber/40 rounded-xl p-3 mb-3 text-amber-dark font-semibold" role="alert">
                  {noUnit.visible} درس ظاهر من غير وحدة. حدّدهم وانقلهم لوحدة، وحتى كده بيظهروا للطلاب كدروس قديمة.
                </p>
              )}
              <UnitLessons key="none" unit={null} {...lessonProps} />
            </>
          ) : tab === 'branches' ? (
            <>
              <NewBranchForm branchLabel={branchLabel} disabled={locked} directOk={directOk} onCreate={createBranch} />
              {branches.length === 0 ? (
                <p className="text-sm text-muted">مفيش {branchLabel} في المادة دي. ضيف {branchLabel} من النموذج فوق (بوحدة أو من غيرها)، أو استورد شجرة كاملة من زرار «استيراد من اسكريبت».</p>
              ) : (
                <ol className="space-y-4">{branches.map((b, i) => renderBranch(b, i))}</ol>
              )}
            </>
          ) : (
            <>
              <div className="mb-4">
                <label className="text-xs text-muted font-semibold" htmlFor="unit-new">إضافة {label} في {activeTerm.label}</label>
                <div className="flex gap-2 mt-1">
                  <input
                    id="unit-new"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') addUnit(); }}
                    placeholder="اسم الوحدة بس (من غير رقم ولا كلمة الباب)"
                    className="input-field flex-1 min-w-0"
                    disabled={locked}
                  />
                  <button onClick={addUnit} disabled={locked} className="btn-primary !px-4 !py-2 text-sm shrink-0">إضافة</button>
                </div>
                <label className="flex items-center gap-2 text-xs text-muted mt-2 cursor-pointer w-fit">
                  <input type="checkbox" checked={newHidden} onChange={(e) => setNewHidden(e.target.checked)} className="accent-accent-dark" />
                  أضفها مخفية (لتجهيز الترم التاني قبل ما تظهر للطلاب)
                </label>
              </div>

              {shown.length === 0 ? (
                <p className="text-sm text-muted">مفيش وحدات في {activeTerm.label}. أضف أول وحدة.</p>
              ) : (
                <ol className="space-y-3">{shown.map((u, i) => renderUnit(u, i, shown))}</ol>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
