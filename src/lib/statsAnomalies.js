// كشف الأرقام الشاذة في لوحة التصنيف (نقي، من غير React ولا Supabase).
// الحارس في السيرفر (supabase_user_stats_guard.sql) بيمسك المستحيل فقط، ومش بيحسب أي حاجة بالوقت (التطبيق أوفلاين).
// فالمقارنة بعمر الحساب بتحصل هنا في اللوحة، كإشارة للمراجعة اليدوية مش حكم: الضيف اللي سجّل بعد شهور من المذاكرة مشروع.

export const MAX_HOURS_PER_DAY = 16; // نفس السقف اللي بتستخدمه مكافآت الانتظام (مفيش إنسان بيذاكر أكتر منه يوميًا بشكل مستمر)
export const WATCH_HOURS_PER_DAY = 10;
const DAY_MS = 24 * 3600 * 1000;

/** عمر الحساب بالأيام (على الأقل يوم، عشان الحساب الجديد مايطلعش معدل لانهائي) */
export function accountAgeDays(createdAt, now = Date.now()) {
  const t = new Date(createdAt).getTime();
  if (!createdAt || Number.isNaN(t)) return null;
  return Math.max(1, (now - t) / DAY_MS);
}

/** متوسط ساعات المذاكرة في اليوم منذ إنشاء الحساب */
export function hoursPerDay(totalHours, createdAt, now = Date.now()) {
  const age = accountAgeDays(createdAt, now);
  const hours = Number(totalHours);
  if (age === null || !Number.isFinite(hours) || hours < 0) return null;
  return hours / age;
}

/** impossible: فوق سقف اليوم. high: عالي. ok. null: مفيش بيانات كفاية. */
export function classifyRate(rate) {
  if (rate === null) return null;
  if (rate > MAX_HOURS_PER_DAY) return 'impossible';
  if (rate > WATCH_HOURS_PER_DAY) return 'high';
  return 'ok';
}

/** أقل عمر ممكن للحساب (بالأيام) عشان الساعات دي تكون معقولة بسقف ١٦ ساعة في اليوم */
export const minPossibleAgeDays = (totalHours) => Math.ceil(Number(totalHours || 0) / MAX_HOURS_PER_DAY);

/**
 * صفوف المعدلات: stats = صفوف user_stats، createdMap = { userId: created_at }.
 * بيرجّع الصفوف اللي فيها إشارة بس، الأعلى معدلًا الأول. إشارة الـstreak: أطول من عمر الحساب.
 */
export function buildRateRows(stats, createdMap, now = Date.now()) {
  const out = [];
  for (const s of stats || []) {
    const createdAt = createdMap[s.user_id];
    const rate = hoursPerDay(s.total_study_hours, createdAt, now);
    const level = classifyRate(rate);
    const age = accountAgeDays(createdAt, now);
    const streak = Number(s.current_streak || 0);
    const streakTooLong = age !== null && streak > Math.ceil(age) + 1; // +١ هامش اليوم الحالي
    if (level === 'impossible' || level === 'high' || streakTooLong) {
      out.push({
        userId: s.user_id,
        name: s.display_name,
        hours: Number(s.total_study_hours || 0),
        streak,
        achievements: Number(s.achievements_count || 0),
        ageDays: age === null ? null : Math.floor(age),
        rate,
        level,
        minAge: minPossibleAgeDays(s.total_study_hours),
        streakTooLong,
      });
    }
  }
  return out.sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
}

// ---------- مخالفات الحارس (user_stats_flags) ----------

export const FLAG_REASONS = {
  negative_hours: { label: 'ساعات سالبة', hard: true },
  hours_impossible: { label: 'ساعات مستحيلة (أكتر من ١٥٠٠٠)', hard: true },
  hours_very_high: { label: 'ساعات عالية جدًا (أكتر من ٢٠٠٠)', hard: false },
  hours_big_jump: { label: 'إجمالي أو قفزة أكتر من ٢٠٠ ساعة', hard: false },
  negative_streak: { label: 'streak سالب', hard: true },
  streak_impossible: { label: 'streak مستحيل (أكتر من ٢٠٠٠)', hard: true },
  negative_achievements: { label: 'إنجازات سالبة', hard: true },
  achievements_impossible: { label: 'إنجازات أكتر من المسموح', hard: true },
  display_name_too_long: { label: 'اسم طويل جدًا', hard: true },
  avatar_url_too_long: { label: 'رابط صورة طويل جدًا', hard: true },
};
export const flagReasonLabel = (r) => FLAG_REASONS[r]?.label || r || '—';
export const isHardFlag = (r) => FLAG_REASONS[r]?.hard === true;

const numberAt = (obj, key) => {
  const v = obj && typeof obj === 'object' ? Number(obj[key]) : NaN;
  return Number.isFinite(v) ? v : null;
};

/**
 * hours_big_jump مع old_values فاضي مش معناه قفزة حقيقية: التطبيق بيكتب بـupsert، وPostgreSQL بيشغّل
 * BEFORE INSERT حتى لو النتيجة تحديث، فالحارس القديم بيشوف القيمة القديمة صفر. (اتصلّح في guard_v2.)
 */
export const isUpsertArtifact = (flag) => flag.reason === 'hours_big_jump' && (flag.old_values === null || flag.old_values === undefined);

/** تجميع المخالفات حسب الطالب: الأخطر ثم الأكتر تكرارًا ثم الأحدث */
export function groupFlags(flags) {
  const byUser = new Map();
  for (const f of flags || []) {
    if (!f.user_id) continue;
    const g = byUser.get(f.user_id) || { userId: f.user_id, total: 0, reasons: {}, last: null, hours: null, hard: false, clamped: false, artifactOnly: true };
    g.total += 1;
    g.reasons[f.reason] = (g.reasons[f.reason] || 0) + 1;
    if (!g.last || String(f.created_at) > String(g.last)) {
      g.last = f.created_at;
      g.hours = numberAt(f.new_values, 'total_study_hours') ?? g.hours;
    }
    if (isHardFlag(f.reason)) g.hard = true;
    if (f.clamped) g.clamped = true;
    if (!isUpsertArtifact(f)) g.artifactOnly = false;
    byUser.set(f.user_id, g);
  }
  return [...byUser.values()].sort((a, b) => Number(b.hard) - Number(a.hard) || b.total - a.total || String(b.last).localeCompare(String(a.last)));
}
