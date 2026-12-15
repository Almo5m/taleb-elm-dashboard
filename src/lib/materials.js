// منطق صفحة «ملخصاتنا» (نقي، من غير React ولا Supabase) عشان يتختبر لوحده.
// الجداول: catalog_materials و catalog_material_targets (ملف ← أكتر من مادة) و material_views (القراءة بدالة).
import { GRADES, SYSTEMS, cleanTrack, hasTracks } from './divisions.js';
import { MAX_FILE_BYTES } from './materialsHtml.js';

export const BUCKET = 'materials';
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 400;

// ترتيب العرض الافتراضي بالنوع. القيم لازم تطابق قيد kind في السيرفر
export const KINDS = [
  { value: 'explain', label: 'شرح', tone: 'bg-accent/20 text-accent-dark' },
  { value: 'questions', label: 'أسئلة', tone: 'bg-amber/20 text-amber-dark' },
  { value: 'exams', label: 'امتحانات', tone: 'bg-coral/15 text-coral-dark' },
  { value: 'summary', label: 'ملخصات', tone: 'bg-forest/15 text-forest' },
  { value: 'other', label: 'أخرى', tone: 'bg-surface-line text-muted' },
];
const KIND_BY_VALUE = Object.fromEntries(KINDS.map((k) => [k.value, k]));
export const isKind = (v) => v in KIND_BY_VALUE;
export const kindLabel = (v) => KIND_BY_VALUE[v]?.label ?? String(v ?? '—');
export const kindTone = (v) => KIND_BY_VALUE[v]?.tone ?? 'bg-surface-line text-muted';

export function formatBytes(bytes) {
  const n = bytes === null || bytes === undefined || bytes === '' ? NaN : Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${n} بايت`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} ك.ب`;
  return `${(n / 1024 / 1024).toFixed(1)} م.ب`;
}

// المسار في الـbucket: m/<uuid>.html بس (مفيش `..` ولا بداية بـ/). المسار الجديد في كل رفع، عمره ما بنكتب فوق مسار
const PATH_PATTERN = /^m\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.html$/;
export const isSafeStoragePath = (p) => PATH_PATTERN.test(String(p ?? ''));
export const newStoragePath = (uuid = globalThis.crypto.randomUUID()) => {
  const path = `m/${uuid}.html`;
  if (!isSafeStoragePath(path)) throw new Error('مسار تخزين غير صالح');
  return path;
};

export function validateMeta({ title, description, kind, sortOrder, subjectIds }) {
  const t = String(title ?? '').trim();
  if (!t) return 'اكتب عنوان الملف';
  if (t.length > TITLE_MAX) return `العنوان أطول من ${TITLE_MAX} حرف`;
  if (String(description ?? '').trim().length > DESCRIPTION_MAX) return `الوصف أطول من ${DESCRIPTION_MAX} حرف`;
  if (!isKind(kind)) return 'اختار نوع الملف';
  const n = Number(sortOrder);
  if (!Number.isInteger(n) || n < 0) return 'الترتيب لازم يكون رقم صحيح';
  if (!subjectIds || subjectIds.length === 0) return 'اختار مادة واحدة على الأقل';
  return null;
}

// ترتيب الصفوف في الجدول: النوع (بترتيب KINDS) ثم sort_order ثم id
export function sortMaterials(list) {
  const rank = (k) => { const i = KINDS.findIndex((x) => x.value === k); return i === -1 ? KINDS.length : i; };
  return [...list].sort((a, b) => rank(a.kind) - rank(b.kind)
    || (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0)
    || String(a.id).localeCompare(String(b.id)));
}

export const nextSortOrder = (materials, kind) => materials
  .filter((m) => m.kind === kind)
  .reduce((max, m) => Math.max(max, Number(m.sort_order) || 0), 0) + 1;

// ---- المواد المستهدفة ----

// «ثانوية عامة › الصف الثالث › علمي علوم › أحياء» (من غير الشعبة لو المادة عامة للصف)
export function subjectLabel(subject) {
  if (!subject) return 'مادة محذوفة';
  return [subject.system, subject.grade, cleanTrack(subject.track), subject.subject_name].filter(Boolean).join(' › ');
}

// مواد الاختيار لتقسيم معيّن: مواد الشعبة نفسها + المواد العامة للصف («لكل الشعب»)
export function targetableSubjects(subjects, { system, grade, track }) {
  const t = hasTracks(grade) ? cleanTrack(track) : null;
  return subjects
    .filter((s) => s.system === system && s.grade === grade && (cleanTrack(s.track) === null || cleanTrack(s.track) === t))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.subject_name).localeCompare(String(b.subject_name), 'ar'));
}

export const isGeneralSubject = (s) => cleanTrack(s.track) === null;

// الفرق بين المواد القديمة والجديدة: اللي يتضاف واللي يتشال
export function planTargets(oldIds, newIds) {
  const before = new Set(oldIds);
  const after = new Set(newIds);
  return {
    add: [...after].filter((id) => !before.has(id)),
    remove: [...before].filter((id) => !after.has(id)),
  };
}

// خريطة material_id ← [subject ids] من صفوف catalog_material_targets
export function targetsByMaterial(rows) {
  const map = {};
  for (const r of rows || []) (map[r.material_id] ||= []).push(r.catalog_subject_id);
  return map;
}

// ---- الفلاتر ----

// الفلاتر الإدارية: نظام ← صف ← شعبة ← مادة، والنوع، وظاهر/مخفي، وبحث بالعنوان
// الفلتر بيطابق لو أي مادة مستهدفة بتحقق كل فلاتر التقسيم المختارة مع بعض
export function filterMaterials(materials, targets, subjectsById, filters = {}) {
  const { system = '', grade = '', track = '', subjectId = '', kind = '', active = '', query = '' } = filters;
  const q = String(query).trim().toLowerCase();
  const divisionFiltered = !!(system || grade || track || subjectId);
  return materials.filter((m) => {
    if (kind && m.kind !== kind) return false;
    if (active === 'on' && !m.is_active) return false;
    if (active === 'off' && m.is_active) return false;
    if (q && !String(m.title).toLowerCase().includes(q)) return false;
    if (!divisionFiltered) return true;
    return (targets[m.id] || []).some((sid) => {
      const s = subjectsById[sid];
      if (!s) return false;
      if (subjectId && String(s.id) !== String(subjectId)) return false;
      if (system && s.system !== system) return false;
      if (grade && s.grade !== grade) return false;
      if (track && cleanTrack(s.track) !== track) return false;
      return true;
    });
  });
}

// ---- الترتيب بالأسهم ----

// تحريك ملف خطوة (dir = -1 فوق، +1 تحت) بين الملفات الظاهرة من نفس النوع.
// بنرتّب النوع كله (الظاهر والمخفي بالفلتر) بأرقام متتالية من 1، وبنرجّع الصفوف اللي رقمها اتغيّر بس
export function planMove(allMaterials, visibleIds, id, dir) {
  const moving = allMaterials.find((m) => m.id === id);
  if (!moving) return [];
  const group = sortMaterials(allMaterials.filter((m) => m.kind === moving.kind));
  const visible = group.filter((m) => visibleIds.has(m.id));
  const at = visible.findIndex((m) => m.id === id);
  const neighbor = visible[at + dir];
  if (at === -1 || !neighbor) return [];
  const next = [...group];
  const a = next.findIndex((m) => m.id === id);
  const b = next.findIndex((m) => m.id === neighbor.id);
  [next[a], next[b]] = [next[b], next[a]];
  const before = new Map(group.map((m) => [m.id, Number(m.sort_order)]));
  return next.map((m, i) => ({ id: m.id, sort_order: i + 1 })).filter((u) => before.get(u.id) !== u.sort_order);
}

// ---- الإحصائيات (دالة catalog_material_stats للأدمن) ----
// اسم عمود المعرّف مش متوصّف في الوصف: بنقبل material_id أو id لحد ما ملف الـSQL يوصل ويتأكد (rooms-contract بيتخطى نفسه)
export function statsMap(rows) {
  const map = {};
  for (const r of rows || []) {
    const id = r.material_id ?? r.id;
    if (id === undefined || id === null) continue;
    map[id] = { views: Number(r.views) || 0, viewers: Number(r.viewers) || 0, lastViewed: r.last_viewed ?? null };
  }
  return map;
}

// ---- رسايل الأخطاء بالعربي ----
// بترجّع null لو الخطأ مش من المعروفين، والمستدعي يعرض الرسالة العامة مع تفاصيل الخطأ
export function materialErrorText(error) {
  if (!error) return null;
  const text = `${error.message || ''} ${error.details || ''}`.toLowerCase();
  const status = String(error.statusCode ?? error.status ?? '');
  if (status === '413' || /maximum allowed size|payload too large/.test(text)) return 'الملف أكبر من ٣ ميجا';
  if (status === '415' || /mime type|invalid_mime/.test(text)) return 'لازم HTML';
  if (error.code === '23514' && /file_size/.test(text)) return 'الملف أكبر من ٣ ميجا';
  if (error.code === '23514' && /kind/.test(text)) return 'نوع غير صحيح';
  if (error.code === '23505' && /storage_path/.test(text)) return 'المسار مكرر، حاول تاني';
  return null;
}

export { GRADES, SYSTEMS, MAX_FILE_BYTES };
