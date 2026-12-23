// معاينة «شوف زي الطالب»: بتحوّل رد get_catalog_curriculum_v2 (sql/supabase_catalog_branches.sql) لصفوف جاهزة للعرض.
// نقي (من غير React ولا Supabase). الرقم `no` والترتيب جايين من السيرفر زي ما هما، فمفيش حساب محلي هنا.
import { DEFAULT_UNIT_LABEL, formatUnitTitle } from './catalogUnits.js';
import { DEFAULT_BRANCH_LABEL, branchHeading } from './catalogBranches.js';

export const CURRICULUM_RPC = 'get_catalog_curriculum_v2';
export const CURRICULUM_RPC_PARAM = 'p_subject_id';

const arr = (v) => (Array.isArray(v) ? v : []);
const lessonRows = (lessons, depth) => arr(lessons).map((l) => ({ kind: 'lesson', id: l?.id, title: String(l?.title ?? ''), depth }));

/** رد الدالة ← { rows, counts }. أي شكل ناقص بيتحمّل (مفيش خطأ)، بس الرد اللي مش كائن بيرجّع null. */
export function buildStudentPreview(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const unitLabel = String(payload.unit_label ?? '').trim() || DEFAULT_UNIT_LABEL;
  const branchLabel = String(payload.branch_label ?? '').trim() || DEFAULT_BRANCH_LABEL;
  const numbered = payload.branch_numbered === true;
  const rows = [];
  const counts = { branches: 0, units: 0, lessons: 0 };

  for (const u of arr(payload.units)) {
    const kids = arr(u?.children);
    if (kids.length || u?.is_branch === true) {
      counts.branches += 1;
      rows.push({ kind: 'branch', id: u.id, term: u.term ?? null, title: branchHeading(branchLabel, numbered, u.no, u.title), depth: 0 });
      rows.push(...lessonRows(u.lessons, 1));
      for (const k of kids) {
        counts.units += 1;
        rows.push({ kind: 'unit', id: k.id, term: k.term ?? null, title: formatUnitTitle(unitLabel, k.no, k.title), depth: 1 });
        rows.push(...lessonRows(k.lessons, 2));
      }
    } else {
      counts.units += 1;
      rows.push({ kind: 'unit', id: u?.id, term: u?.term ?? null, title: formatUnitTitle(unitLabel, u?.no, u?.title), depth: 0 });
      rows.push(...lessonRows(u?.lessons, 1));
    }
  }
  const loose = arr(payload.loose);
  if (loose.length) rows.push({ kind: 'loose', id: 'loose', title: 'دروس من غير وحدة', depth: 0 }, ...lessonRows(loose, 1));
  counts.lessons = rows.filter((r) => r.kind === 'lesson').length;
  return { rows, counts };
}

/** رسالة خطأ عربي لاستدعاء المعاينة (PGRST202 = الدالة مش موجودة أو الباراميتر مش مطابق) */
export function previewErrorText(error) {
  if (!error) return '';
  if (error.code === 'PGRST202') return `دالة ${CURRICULUM_RPC} مش موجودة على السيرفر: شغّل supabase_catalog_branches.sql.${error.hint ? ` (${error.hint})` : ''}`;
  return `مقدرناش نجيب المعاينة: ${error.message || 'خطأ غير معروف'}`;
}
