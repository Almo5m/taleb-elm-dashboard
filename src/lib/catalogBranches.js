// منطق فروع المادة (نقي، من غير React ولا Supabase): مادة ← [فرع] ← [وحدة] ← درس.
// الأصل: sql/supabase_catalog_branches.sql. الفرع = وحدة جذر ليها وحدات تحتها (parent_id)، عمقين بس.
// الفرع من غير وحدات هو وحدة عادية بالتعريف (نفس منطق السيرفر والتطبيق)، فالفرع بيتكوّن لما تضيف له أول وحدة.
import {
  DEFAULT_UNIT_LABEL, TERM_TABS, childrenOf, findDuplicateUnit, formatUnitTitle, hasChildren, isBranchUnit, nextUnitOrder, parentOf,
  rootsOf, unitNumbers, unitsOfTerm, validateUnitTitle,
} from './catalogUnits.js';

export const BRANCH_LABEL_MAX = 20; // قيد catalog_subjects_branch_label_len: ١ لـ ٢٠ حرف
export const DEFAULT_BRANCH_LABEL = 'فرع';
export const BRANCH_LABEL_SUGGESTIONS = ['فرع', 'قسم', 'كتاب', 'جزء'];

/** المادة جاية من سيرفر شغّل ملف الفروع؟ (العمود موجود في الصف) */
export const supportsBranches = (subject) => !!subject && 'branch_label' in subject;

export function validateBranchLabel(label) {
  const l = String(label ?? '').trim();
  if (!l) return 'اكتب مسمى الفروع (مثلًا: فرع، قسم، كتاب)';
  if (l.length > BRANCH_LABEL_MAX) return `المسمى أطول من ${BRANCH_LABEL_MAX} حرف`;
  return null;
}

const ORDINALS = '(?:الأول|الثاني|الثالث|الرابع|الخامس|السادس|السابع|الثامن|التاسع|العاشر)[ةىي]?|الحادي عشر|الثاني عشر';
const escapeRegExp = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** اسم الفرع بس: الرقم والكلمة («الفرع الأول: ...») بيتحسبوا لوحدهم لو الفروع مترقّمة */
export function validateBranchTitle(title, branchLabel = DEFAULT_BRANCH_LABEL) {
  const t = String(title ?? '').trim();
  if (!t) return 'اكتب اسم الفرع';
  if (t.length > 200) return 'الاسم أطول من 200 حرف';
  const words = [...new Set([...BRANCH_LABEL_SUGGESTIONS, String(branchLabel ?? '').trim()].filter(Boolean))].map(escapeRegExp).join('|');
  const pattern = new RegExp(`^(?:ال)?(?:${words})\\s*(?:\\d+|[٠-٩]+|${ORDINALS})(?![\\u0621-\\u064A\\w])`, 'i');
  if (pattern.test(t)) return 'اكتب اسم الفرع بس من غير رقم ولا كلمة «فرع». الرقم بيتحسب تلقائي لو الفروع مترقّمة';
  return null;
}

/**
 * عنوان الفرع زي ما هيظهر للطالب: بإسمه بس، أو «الفرع الأول: نحو» لو المادة فروعها مترقّمة (branch_numbered).
 * ⚠️ الصيغة من وصف التصميم («الفرع الأول: نحو»)، وترقيم الفروع بيتحسب مع الوحدات العادية في نفس الترم (زي get_catalog_curriculum_v2). راجعها على التطبيق.
 */
export function branchHeading(label, numbered, number, title) {
  const name = String(title ?? '').trim();
  return numbered ? formatUnitTitle(String(label ?? '').trim() || DEFAULT_BRANCH_LABEL, number, name) : name;
}

const byOrder = (a, b) => (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0) || (a.id > b.id ? 1 : a.id < b.id ? -1 : 0);

/**
 * وجهات نقل الدروس (وحدات المادة كلها ماعدا excludeId) بالترتيب: جذور (السنة كاملة، الأول، التاني)، وتحت كل فرع وحداته.
 * الفرع نفسه وجهة (الدروس بتتحط عليه مباشرة بدون وحدة).
 */
export function moveTargets(units, { unitLabel = DEFAULT_UNIT_LABEL, branchLabel = DEFAULT_BRANCH_LABEL, branchNumbered = false } = {}, excludeId = null) {
  const numbers = unitNumbers(units);
  const hidden = (u) => (u.is_active ? '' : ' (مخفية)');
  const out = [];
  for (const tab of TERM_TABS) {
    for (const u of unitsOfTerm(rootsOf(units), tab.term)) {
      const branch = isBranchUnit(units, u);
      if (u.id !== excludeId) {
        out.push({
          id: u.id,
          text: branch
            ? `${branchLabel} • ${branchHeading(branchLabel, branchNumbered, numbers[u.id], u.title)} (دروس الفرع مباشرة)${hidden(u)}`
            : `${tab.label} • ${formatUnitTitle(unitLabel, numbers[u.id], u.title) || u.title}${hidden(u)}`,
        });
      }
      if (!branch) continue;
      const head = branchHeading(branchLabel, branchNumbered, numbers[u.id], u.title);
      for (const ctab of TERM_TABS) {
        for (const c of unitsOfTerm(childrenOf(units, u.id), ctab.term)) {
          if (c.id === excludeId) continue;
          out.push({ id: c.id, text: `${head} › ${ctab.label} • ${formatUnitTitle(unitLabel, numbers[c.id], c.title) || c.title}${hidden(c)}` });
        }
      }
    }
  }
  return out;
}

const DUPLICATE = 'فيه وحدة بنفس الاسم في نفس الفرع والترم (قص المسافات وتجاهل حالة الأحرف)';

/**
 * نقل وحدة تحت فرع (newParentId = id الفرع) أو خارج الفرع (null). بيرجّع { patch } أو { error }.
 * القواعد هي نفس تريجر السيرفر: الفرع جذر من نفس المادة، والوحدة اللي تحتها وحدات مينفعش تتنقل تحت فرع.
 */
export function planUnitMove(units, id, newParentId) {
  const unit = units.find((u) => u.id === id);
  if (!unit) return { error: 'الوحدة مش موجودة' };
  const target = newParentId === null || newParentId === undefined ? null : units.find((u) => u.id === newParentId);
  if (newParentId !== null && newParentId !== undefined) {
    if (!target || parentOf(target) !== null) return { error: 'الفرع مش موجود' };
    if (target.id === unit.id) return { error: 'الوحدة مينفعش تبقى تابعة لنفسها' };
    if (target.subject_id !== unit.subject_id) return { error: 'الفرع ده مش تابع لنفس مادة الوحدة' };
    if (isBranchUnit(units, unit)) return { error: hasChildren(units, unit.id) ? 'الوحدة دي تحتها وحدات تانية: انقلها الأول' : 'الفرع مينفعش يبقى تحت فرع: مستويين بس' };
  }
  const parent = target ? target.id : null;
  if (parentOf(unit) === parent) return { error: 'الوحدة هناك أصلًا' };
  if (findDuplicateUnit(units, unit.title, unit.term ?? null, unit.id, parent)) return { error: DUPLICATE };
  return { patch: { parent_id: parent, sort_order: nextUnitOrder(units) } };
}

/** ملخص الشجرة للعدّادات: فروع، وحدات تحت فروع، وحدات عادية */
export function treeSummary(units) {
  const roots = rootsOf(units);
  const branches = roots.filter((u) => isBranchUnit(units, u));
  return { branches: branches.length, children: units.length - roots.length, plain: roots.length - branches.length };
}

/** ترتيب أبناء فرع للعرض: بالترم (السنة كاملة ثم الأول ثم التاني) وجوه الترم بالترتيب */
export function childrenByTerm(units, branchId) {
  return TERM_TABS.map((tab) => ({ ...tab, units: unitsOfTerm(childrenOf(units, branchId), tab.term).sort(byOrder) })).filter((g) => g.units.length > 0);
}

/** رسايل أخطاء الفروع بالعربي (أو null لو الخطأ مش منها) */
export function branchErrorText(error) {
  if (!error) return null;
  const text = `${error.message || ''} ${error.details || ''}`;
  if (error.code === '23514' && /branch_label_len/.test(text)) return `مسمى الفروع من ١ لـ ${BRANCH_LABEL_MAX} حرف`;
  if (error.code === '23514' && /[\u0600-\u06FF]/.test(error.message || '')) return error.message; // رسايل تريجر الشجرة (عربي من السيرفر)
  if (error.code === '23503' && /parent_id|catalog_units/i.test(text)) return 'الفرع ده تحته وحدات: انقلها أو امسحها الأول';
  if ((error.code === 'PGRST204' || error.code === '42703') && /is_branch/.test(text)) return 'الفرع من غير وحدات محتاج تشغّل supabase_catalog_branches_direct.sql على Supabase الأول';
  return null;
}

export { validateUnitTitle };
