// استعلامات صفحة الحسابات من السيرفر (نقي، من غير React ولا اتصال) عشان يتختبر لوحده.
// الفلاتر هنا بتتترجم لفلاتر PostgREST على view اسمها admin_accounts_view (sql/supabase_admin_scale.sql).
// الصفحة بتجيب ٥٠ حساب في المرة بدل تحميل كل الطلاب في المتصفح، فتفضل سريعة مع آلاف الطلاب.
import { cleanSearch } from './aiQuestions.js';
import { distribution } from './divisions.js';
import { planBulkAction } from './bulk.js';

export const PAGE_SIZE = 50;
export const ALL = 'الكل';

export const DEFAULT_FILTERS = { search: '', grade: ALL, status: ALL, ai: ALL, joined: ALL, division: ALL };

/** الفلاتر اللي بتحتاج الـ view (مش موجودة على جدول profiles العادي) */
export const VIEW_ONLY_FILTERS = ['ai', 'division'];

const JOINED_DAYS = { 'آخر 24 ساعة': 1, 'آخر 7 أيام': 7 };

/**
 * بيطبّق الفلاتر على استعلام Supabase ويرجّعه. withViewFilters = false لما الـ view لسه مااتعملتش (فلاتر المساعد والتقسيم بتتجاهل).
 * نفس معاني فلاتر الواجهة القديمة بالظبط:
 *  - نشط = طالب (role = student) وغير محظور، محظور = banned = true، أدمن/مشرف بالدور.
 *  - تقسيم "pending": طالب في صف ثاني/ثالث والشعبة فاضية. "invalid": طالب وتقسيمه مش مطابق للقايمة الرسمية.
 */
export function applyAccountFilters(query, filters, { now = Date.now(), withViewFilters = true } = {}) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  let q = query;
  const text = cleanSearch(f.search);
  if (text) q = q.or(`name.ilike.%${text}%,email.ilike.%${text}%`);
  if (f.grade !== ALL) q = q.eq('grade', f.grade);
  if (f.status === 'محظور') q = q.eq('banned', true);
  else if (f.status === 'أدمن') q = q.eq('role', 'admin');
  else if (f.status === 'مشرف') q = q.eq('role', 'moderator');
  else if (f.status === 'نشط') q = q.eq('role', 'student').not('banned', 'is', true);
  if (JOINED_DAYS[f.joined]) q = q.gte('created_at', new Date(now - JOINED_DAYS[f.joined] * 86400000).toISOString());
  if (withViewFilters) {
    if (f.ai === 'مفعّل') q = q.eq('ai_enabled', true);
    else if (f.ai === 'معطّل') q = q.eq('ai_enabled', false);
    if (f.division === 'pending') q = q.eq('is_student', true).eq('track_pending', true);
    else if (f.division === 'invalid') q = q.eq('is_student', true).eq('division_status', 'invalid');
  }
  return q;
}

/** الفلاتر المتطبّقة فعلًا (غير الافتراضي)، للعرض "N فلتر شغّال" */
export const activeFilterCount = (filters) => Object.entries({ ...DEFAULT_FILTERS, ...filters }).filter(([k, v]) => v !== DEFAULT_FILTERS[k] && String(v).trim() !== '').length;

/** مدى الصف للصفحة (range بيبدأ من صفر وشامل الطرفين) */
export const pageRange = (page, size = PAGE_SIZE) => [(page - 1) * size, page * size - 1];

export const pageCount = (total, size = PAGE_SIZE) => Math.max(1, Math.ceil(total / size));

// ---------- العمليات الجماعية ----------

/** شرط "محتاج الإجراء ده" على الـ view، عشان العدّ والتنفيذ يتخطّوا اللي في الحالة دي أصلًا (نفس planBulkAction) */
export function applyBulkCondition(query, action) {
  switch (action) {
    case 'ai_on': return query.eq('ai_enabled', false);
    case 'ai_off': return query.eq('ai_enabled', true);
    case 'ai_reset_limit': return query.not('ai_daily_override', 'is', null);
    case 'ban': return query.not('banned', 'is', true);
    case 'unban': return query.eq('banned', true);
    default: return query;
  }
}

/** معلومات الصف اللي بنحتفظ بيها للمحدَّدين (الصفحة بتحدّد من صفحات مختلفة) */
export const selectionInfo = (row) => ({ is_student: row.is_student !== false && (row.role || 'student') === 'student', banned: !!row.banned, ai_enabled: !!row.ai_enabled, override: row.ai_daily_override ?? null });

/** خطة العملية على المحدَّدين (Map id → info): بتتخطى غير الطلاب واللي في الحالة دي أصلًا */
export function planSelected(action, selection) {
  const entries = [...selection].filter(([, info]) => info.is_student);
  const profiles = entries.map(([id, info]) => ({ id, role: 'student', banned: info.banned }));
  const aiAccess = Object.fromEntries(entries.map(([id, info]) => [id, { enabled: info.ai_enabled, daily_limit_override: info.override }]));
  const plan = planBulkAction(action, entries.map(([id]) => id), profiles, aiAccess);
  return { ...plan, total: entries.length, nonStudents: selection.size - entries.length };
}

// ---------- كارت التوزيع من أعداد السيرفر ----------

/**
 * نفس مخرجات distribution(profiles) لكن من صفوف admin_division_counts (system, grade, track, students).
 * بنفرد كل صف لعدد من البروفايلات الوهمية بدل ما نكرر منطق التجميع، فالنتيجة مضمونة تطابق الأصلي.
 */
export function distributionFromCounts(rows) {
  const expanded = [];
  for (const r of rows || []) {
    for (let i = 0; i < Number(r.students || 0); i += 1) expanded.push({ role: 'student', system: r.system, grade: r.grade, track: r.track });
  }
  return distribution(expanded);
}
