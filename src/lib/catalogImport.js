// استيراد شجرة المنهج من اسكريبت نصي (نقي، من غير React ولا Supabase) عشان يتختبر لوحده.
// الشكل:  # فرع  |  ## وحدة  |  - درس  |  @ترم1 / @ترم2 / @سنة (ترم الوحدات اللي بعدها)  |  --- (يقفل الفرع الحالي)
// التدفق: parseScript (قراءة وتحقق) ← planImport (مقارنة بالموجود في المادة) ← buildImportPayload (اللي بيتبعت للسيرفر).
// السيرفر (admin_import_catalog_tree) بيعيد التحقق بنفس القواعد، وده مجرد معاينة وحماية أولى.
import { normalizeTitle, APP_MAX } from './catalog.js';
import { validateUnitTitle } from './catalogUnits.js';
import { validateBranchTitle } from './catalogBranches.js';

export const IMPORT_LIMITS = Object.freeze({ chars: 200000, lines: 3000, nodes: 100, unitsPerBranch: 100, lessons: 600, title: 200 });

// رموز تحكّم ورموز مخفية واتجاه ومسافات غريبة: مرفوضة (بتتستخدم في الخداع البصري). لازم تفضل مطابقة لـcatalog_import_title في SQL.
export const FORBIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u1680\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF\uFFF9-\uFFFC]/;
const FORBIDDEN_GLOBAL = new RegExp(FORBIDDEN_CHARS.source, 'g');
const SPACE_LIKE = /[\u1680\u2000-\u200A\u2028\u2029\u202F\u205F]/g;
const COLLAPSE = /[ \t\r\n\u00A0\u3000]+/g;

/** بيمسح الرموز المخفية من النص (المسافات الغريبة بتتحوّل لمسافة عادية) */
export const stripHiddenChars = (text) => String(text ?? '').replace(SPACE_LIKE, ' ').replace(FORBIDDEN_GLOBAL, '');

/** عنوان نضيف أو سبب الرفض. نفس تطبيع السيرفر: رفض الرموز المخفية الأول، بعدين دمج المسافات وقص الأطراف */
export function cleanTitle(raw) {
  const s = String(raw ?? '');
  if (FORBIDDEN_CHARS.test(s)) return { error: 'فيه رموز مخفية أو رموز تحكّم (اضغط «امسح الرموز المخفية»)' };
  const title = s.replace(COLLAPSE, ' ').trim();
  if (!title) return { error: 'العنوان فاضي' };
  if (title.length > IMPORT_LIMITS.title) return { error: `العنوان أطول من ${IMPORT_LIMITS.title} حرف` };
  return { title };
}

/** مفتاح المقارنة (نفس فهارس السيرفر: قص وتوحيد المسافات وتجاهل حالة الأحرف) */
export const titleKey = (title) => normalizeTitle(String(title ?? '').replace(COLLAPSE, ' '));

const BULLET = /^(?:[-*•‣▪–—]\s*|[\d٠-٩]+\s*[.)\-–—،]\s+|\(\s*[\d٠-٩]+\s*\)\s*)/;
const DIRECTIVE = /^@\s*(?:ترم\s*([12١٢])|(سنة|السنة\s*كاملة))$/;
const ARABIC_ONE = '١';

export const SCRIPT_EXAMPLE = `# نحو
- مقدمة في النحو
@ترم1
## الإعراب
- المبتدأ والخبر
- الفاعل ونائب الفاعل
@ترم2
## الأسماء المبنية
- أسماء الإشارة
# نصوص
- نص القراءة الأول
---
@سنة
## وحدة عادية بره الفروع
- درس تاني`;

/**
 * يقرا الاسكريبت. opts: { branchesEnabled = true, branchLabel, defaultTerm = null }
 * بيرجّع { nodes, loose, errors:[{line,message}], warnings:[{line,message}], stats }
 *   nodes: [{ kind:'branch', title, line, lessons:[{title,line}], units:[{title,term,line,lessons}] } | { kind:'unit', title, term, line, lessons }]
 * أي خطأ = الحفظ ممنوع. التحذيرات (دمج، تكرار) مسموحة.
 */
export function parseScript(text, opts = {}) {
  const { branchesEnabled = true, branchLabel, defaultTerm = null } = opts;
  const errors = [];
  const warnings = [];
  const nodes = [];
  const loose = [];
  const err = (line, message) => errors.push({ line, message });
  const warn = (line, message) => warnings.push({ line, message });
  const finish = () => ({ nodes, loose, errors, warnings, stats: statsOf(nodes, loose) });

  const source = String(text ?? '').replace(/^\uFEFF/, '');
  if (source.length > IMPORT_LIMITS.chars) { err(0, `الاسكريبت أكبر من ${IMPORT_LIMITS.chars} حرف: قسّمه على أكتر من مرة`); return finish(); }
  const lines = source.split(/\r\n|\n|\r/);
  if (lines.length > IMPORT_LIMITS.lines) { err(0, `الاسكريبت أطول من ${IMPORT_LIMITS.lines} سطر: قسّمه على أكتر من مرة`); return finish(); }

  let term = defaultTerm === 1 || defaultTerm === 2 ? defaultTerm : null;
  let branch = null; // النود الحالي من نوع فرع
  let target = null; // { list, label } اللي هتتضاف عليه الدروس
  const seenKeys = new Map(); // قايمة دروس ← مفاتيح عناوينها (عشان فحص التكرار يفضل سريع)

  const findNode = (kind, key, t) => nodes.find((n) => n.kind === kind && titleKey(n.title) === key && (kind === 'branch' || (n.term ?? null) === (t ?? null)));

  lines.forEach((rawLine, i) => {
    const line = i + 1;
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    if (trimmed.startsWith('@')) {
      const m = DIRECTIVE.exec(trimmed.replace(/\s+/g, ' '));
      if (!m) { err(line, 'سطر @ مش مفهوم: اكتب @ترم1 أو @ترم2 أو @سنة'); return; }
      term = m[2] ? null : (m[1] === '2' || m[1] === '٢' ? 2 : m[1] === '1' || m[1] === ARABIC_ONE ? 1 : null);
      return;
    }

    if (/^-{3,}$/.test(trimmed)) { branch = null; target = null; return; }

    const h = /^(#+)\s*(.*)$/.exec(trimmed);
    if (h) {
      const level = h[1].length;
      if (level > 2) { err(line, 'مستويين بس: # للفرع و## للوحدة'); return; }
      const c = cleanTitle(h[2]);
      if (c.error) { err(line, `${level === 1 ? 'اسم الفرع' : 'اسم الوحدة'}: ${c.error}`); return; }
      if (level === 1) {
        if (!branchesEnabled) { err(line, 'المادة دي مفيهاش فروع: فعّل الفروع أو استخدم ## للوحدات'); return; }
        const problem = validateBranchTitle(c.title, branchLabel);
        if (problem) { err(line, problem); return; }
        const key = titleKey(c.title);
        const plain = findNode('unit', key, undefined) || nodes.find((n) => n.kind === 'unit' && titleKey(n.title) === key);
        if (plain) { err(line, `«${c.title}» مكتوبة قبل كده كوحدة عادية (سطر ${plain.line}): غيّر أحد الاسمين`); return; }
        let node = findNode('branch', key);
        if (node) warn(line, `الفرع «${c.title}» مكرر: اتدمج مع اللي فوق (سطر ${node.line})`);
        else { node = { kind: 'branch', title: c.title, line, lessons: [], units: [] }; nodes.push(node); }
        branch = node; target = { list: node.lessons, label: `الفرع «${c.title}»` };
        return;
      }
      const problem = validateUnitTitle(c.title);
      if (problem) { err(line, problem); return; }
      const key = titleKey(c.title);
      if (branch) {
        let u = branch.units.find((x) => titleKey(x.title) === key && (x.term ?? null) === term);
        if (u) warn(line, `الوحدة «${c.title}» مكررة تحت «${branch.title}»: اتدمجت مع اللي فوق (سطر ${u.line})`);
        else { u = { title: c.title, term, line, lessons: [] }; branch.units.push(u); }
        target = { list: u.lessons, label: `الوحدة «${c.title}»` };
      } else {
        if (nodes.some((n) => n.kind === 'branch' && titleKey(n.title) === key)) { err(line, `«${c.title}» مكتوبة قبل كده كفرع: غيّر أحد الاسمين`); return; }
        let u = findNode('unit', key, term);
        if (u) warn(line, `الوحدة «${c.title}» مكررة: اتدمجت مع اللي فوق (سطر ${u.line})`);
        else { u = { kind: 'unit', title: c.title, term, line, lessons: [] }; nodes.push(u); }
        target = { list: u.lessons, label: `الوحدة «${c.title}»` };
      }
      return;
    }

    // درس
    const body = trimmed.replace(BULLET, '');
    const c = cleanTitle(body);
    if (c.error) { err(line, `عنوان الدرس: ${c.error}`); return; }
    const list = target ? target.list : loose;
    const key = titleKey(c.title);
    let seen = seenKeys.get(list);
    if (!seen) { seen = new Set(list.map((l) => titleKey(l.title))); seenKeys.set(list, seen); }
    if (seen.has(key)) {
      warn(line, `الدرس «${c.title}» مكرر جوه ${target ? target.label : 'الدروس من غير وحدة'}: اتخطّى`);
      return;
    }
    seen.add(key);
    list.push({ title: c.title, line });
  });

  const stats = statsOf(nodes, loose);
  if (!errors.length) {
    if (stats.branches + stats.rootUnits === 0 && stats.lessons === 0) err(0, 'الاسكريبت فاضي');
    if (nodes.length > IMPORT_LIMITS.nodes) err(0, `أكتر من ${IMPORT_LIMITS.nodes} فرع/وحدة رئيسية في مرة واحدة`);
    for (const n of nodes) if (n.kind === 'branch' && n.units.length > IMPORT_LIMITS.unitsPerBranch) err(n.line, `أكتر من ${IMPORT_LIMITS.unitsPerBranch} وحدة تحت «${n.title}»`);
    if (stats.lessons > IMPORT_LIMITS.lessons) err(0, `أكتر من ${IMPORT_LIMITS.lessons} درس في مرة واحدة (فيه ${stats.lessons}): قسّم الاسكريبت`);
  }
  return finish();
}

function statsOf(nodes, loose) {
  let branches = 0; let rootUnits = 0; let childUnits = 0; let lessons = loose.length;
  for (const n of nodes) {
    lessons += n.lessons.length;
    if (n.kind === 'branch') { branches += 1; childUnits += n.units.length; for (const u of n.units) lessons += u.lessons.length; } else rootUnits += 1;
  }
  return { branches, rootUnits, childUnits, units: rootUnits + childUnits, lessons };
}

/** الحمولة اللي بتتبعت لـadmin_import_catalog_tree (عناوين نضيفة بس) */
export function buildImportPayload(parsed) {
  const titles = (list) => list.map((l) => l.title);
  return {
    nodes: parsed.nodes.map((n) => (n.kind === 'branch'
      ? { kind: 'branch', title: n.title, lessons: titles(n.lessons), units: n.units.map((u) => ({ title: u.title, term: u.term ?? null, lessons: titles(u.lessons) })) }
      : { kind: 'unit', title: n.title, term: n.term ?? null, lessons: titles(n.lessons) })),
    loose: titles(parsed.loose),
  };
}

const isBranchRow = (units, u) => u.is_branch === true || units.some((c) => (c.parent_id ?? null) === u.id);

/**
 * المعاينة: بيقارن الاسكريبت بالموجود (units, lessons من جداول المادة) بنفس قواعد السيرفر بالظبط.
 * بيرجّع { items, counts, errors, warnings } — items شجرة للعرض، counts تطابق اللي هيرجّعه السيرفر.
 * existing: { units: [{id,parent_id,title,term,is_active,is_branch}], lessons: [{unit_id,title,is_active}] }
 */
export function planImport(parsed, existing = { units: [], lessons: [] }) {
  const units = existing.units || [];
  const lessons = existing.lessons || [];
  const errors = [];
  const warnings = [];
  const counts = { branchesNew: 0, branchesReused: 0, unitsNew: 0, unitsReused: 0, lessonsNew: 0, lessonsSkipped: 0 };
  const roots = units.filter((u) => (u.parent_id ?? null) === null);
  // unitId = -1 معناها وحدة جديدة (مفيش دروس موجودة ليها)
  const lessonKeys = (unitId) => new Set(lessons.filter((l) => (l.unit_id ?? null) === unitId).map((l) => titleKey(l.title)));
  const hiddenNote = (what, title) => warnings.push({ line: 0, message: `${what} «${title}» مخفية عن الطلاب: الدروس هتتضاف بس مش هتظهر لحد ما تظهّرها` });

  const planLessons = (list, unitId) => {
    const have = lessonKeys(unitId);
    return list.map((l) => {
      const dup = have.has(titleKey(l.title));
      if (dup) counts.lessonsSkipped += 1; else counts.lessonsNew += 1;
      return { title: l.title, line: l.line, status: dup ? 'skip' : 'new' };
    });
  };

  const items = [];
  for (const n of parsed.nodes) {
    const key = titleKey(n.title);
    if (n.kind === 'branch') {
      const matches = roots.filter((u) => titleKey(u.title) === key)
        .sort((a, b) => Number(isBranchRow(units, b)) - Number(isBranchRow(units, a)) || Number(a.term == null ? 0 : 1) - Number(b.term == null ? 0 : 1) || a.id - b.id);
      const ex = matches[0] || null;
      if (ex && !isBranchRow(units, ex)) { errors.push({ line: n.line, message: `«${n.title}» موجودة كوحدة عادية: غيّر اسم الفرع أو حوّل الوحدة لفرع من اللوحة` }); continue; }
      if (ex) { counts.branchesReused += 1; if (ex.is_active === false) hiddenNote('الفرع', n.title); } else counts.branchesNew += 1;
      const item = { kind: 'branch', title: n.title, line: n.line, status: ex ? 'exists' : 'new', lessons: planLessons(n.lessons, ex ? ex.id : -1), units: [] };
      const kids = ex ? units.filter((c) => c.parent_id === ex.id) : [];
      for (const u of n.units) {
        const exu = kids.find((c) => (c.term ?? null) === (u.term ?? null) && titleKey(c.title) === titleKey(u.title)) || null;
        if (exu) { counts.unitsReused += 1; if (exu.is_active === false) hiddenNote('الوحدة', u.title); } else counts.unitsNew += 1;
        item.units.push({ title: u.title, term: u.term ?? null, line: u.line, status: exu ? 'exists' : 'new', lessons: planLessons(u.lessons, exu ? exu.id : -1) });
      }
      items.push(item);
    } else {
      const ex = roots.find((u) => (u.term ?? null) === (n.term ?? null) && titleKey(u.title) === key) || null;
      if (ex && isBranchRow(units, ex)) { errors.push({ line: n.line, message: `«${n.title}» موجودة كفرع: اكتبها كفرع (#) أو غيّر الاسم` }); continue; }
      if (ex) { counts.unitsReused += 1; if (ex.is_active === false) hiddenNote('الوحدة', n.title); } else counts.unitsNew += 1;
      items.push({ kind: 'unit', title: n.title, term: n.term ?? null, line: n.line, status: ex ? 'exists' : 'new', lessons: planLessons(n.lessons, ex ? ex.id : -1) });
    }
  }
  const looseItems = planLessons(parsed.loose, null);

  const activeNow = lessons.filter((l) => l.is_active !== false).length;
  if (activeNow + counts.lessonsNew > APP_MAX) warnings.push({ line: 0, message: `بعد الاستيراد هيبقى عندك ${activeNow + counts.lessonsNew} درس ظاهر، والتطبيق بياخد ${APP_MAX} درس بس للمادة` });
  return { items, loose: looseItems, counts, errors, warnings };
}

/** رسالة خطأ عربي لاستدعاء الاستيراد */
export function importErrorText(error) {
  if (!error) return '';
  const msg = String(error.message || '');
  if (error.code === 'PGRST202' || error.code === '42883') return 'دالة الاستيراد مش موجودة على السيرفر: شغّل supabase_catalog_import.sql (وقبله supabase_catalog_branches_direct.sql)';
  if (error.code === '42501') return 'الاستيراد للأدمن بس';
  if (error.code === '22023' && /[\u0600-\u06FF]/.test(msg)) return `السيرفر رفض الاسكريبت: ${msg}`;
  if (error.code === '23505') return 'فيه اسم مكرر اتضاف في نفس الوقت: حدّث الصفحة وجرّب تاني';
  if (error.code === '23514' && /[\u0600-\u06FF]/.test(msg)) return msg;
  if (error.code === '57014') return 'الاستيراد أخد وقت أطول من المسموح: قسّم الاسكريبت لأجزاء أصغر';
  return `تعذّر الاستيراد، ومفيش حاجة اتحفظت: ${msg || 'خطأ غير معروف'}`;
}

/** ملخص نتيجة السيرفر للعرض */
export function importResultText(r) {
  if (!r || typeof r !== 'object') return 'تم الاستيراد';
  const parts = [];
  const n = (v) => Number(v) || 0;
  if (n(r.branches_created)) parts.push(`${n(r.branches_created)} فرع`);
  if (n(r.units_created)) parts.push(`${n(r.units_created)} وحدة`);
  parts.push(`${n(r.lessons_created)} درس`);
  const skipped = n(r.lessons_skipped);
  return `اتضاف ${parts.join(' و')}${skipped ? ` (اتخطّى ${skipped} مكرر)` : ''}`;
}
