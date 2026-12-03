// كشف الأرقام الشاذة في لوحة التصنيف (نقي، من غير React ولا Supabase).
// الحارس في السيرفر (supabase_user_stats_guard.sql) بيمسك المستحيل فقط، ومش بيحسب أي حاجة بالوقت (التطبيق أوفلاين).
// فالمقارنة بعمر الحساب بتحصل هنا في اللوحة، كإشارة للمراجعة اليدوية مش حكم: الضيف اللي سجّل بعد شهور من المذاكرة مشروع.

export const MAX_HOURS_PER_DAY = 16; // نفس السقف اللي بتستخدمه مكافآت الانتظام (مفيش إنسان بيذاكر أكتر منه يوميًا بشكل مستمر)
export const WATCH_HOURS_PER_DAY = 10;
const DAY_MS = 24 * 3600 * 1000;

const HOUR_MS = 3600 * 1000;

/** نهاية فترة القياس: آخر مزامنة (لو معروفة وقبل دلوقتي) وإلا دلوقتي. الساعات مابتزيدش بعد آخر مزامنة. */
function windowEnd(endAt, now) {
  const e = endAt ? new Date(endAt).getTime() : NaN;
  return Number.isNaN(e) ? now : Math.min(e, now);
}

/** الساعات الفعلية اللي عدّت من إنشاء الحساب لحد نهاية الفترة. null لو التاريخ مش معروف. */
export function elapsedHours(createdAt, now = Date.now(), endAt = null) {
  const t = new Date(createdAt).getTime();
  if (!createdAt || Number.isNaN(t)) return null;
  return Math.max(0, (windowEnd(endAt, now) - t) / HOUR_MS);
}

/** عمر الحساب بالأيام (على الأقل يوم، عشان الحساب الجديد مايطلعش معدل لانهائي) */
export function accountAgeDays(createdAt, now = Date.now(), endAt = null) {
  const hours = elapsedHours(createdAt, now, endAt);
  return hours === null ? null : Math.max(1, hours / 24);
}

/** متوسط ساعات المذاكرة في اليوم منذ إنشاء الحساب لحد آخر مزامنة (endAt) أو دلوقتي */
export function hoursPerDay(totalHours, createdAt, now = Date.now(), endAt = null) {
  const age = accountAgeDays(createdAt, now, endAt);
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
    const rate = hoursPerDay(s.total_study_hours, createdAt, now, s.updated_at);
    const level = classifyRate(rate);
    const age = accountAgeDays(createdAt, now, s.updated_at);
    const streak = Number(s.current_streak || 0);
    const streakTooLong = age !== null && streak > Math.ceil(age) + 1; // +١ هامش اليوم الحالي
    // الإجمالي أكبر من كل ساعات الدنيا اللي عدّت من التسجيل لحد آخر مزامنة (حتى لو ذاكر ٢٤ ساعة من غير نوم).
    // مستحيل لو الجلسات اتسجّلت لايف بعد التسجيل: يبقى ضيف رفع تاريخه، أو تسجيل يدوي، أو تلاعب.
    const elapsed = elapsedHours(createdAt, now, s.updated_at);
    const physical = elapsed !== null && Number(s.total_study_hours || 0) > elapsed + 1; // +١ ساعة هامش فرق الساعات
    if (level === 'impossible' || level === 'high' || streakTooLong || physical) {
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
        physical,
        elapsedHours: elapsed,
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

// ---------- السجل اليومي (user_stats_history، من supabase_leaderboard_moderation.sql) ----------

export const HISTORY_GAIN_MARGIN_HOURS = 1; // هامش فرق الساعات بين الجهاز والسيرفر

/**
 * قفزات يومية من السجل. لكل (طالب، يوم) فيه hours_before: المكسب = الإجمالي آخر اليوم - القيمة قبل أول كتابة.
 * الوقت المسموح = من المزامنة اللي قبلها (prev_synced_at) لحد آخر كتابة في اليوم.
 *  - faster_than_time: المكسب أكبر من الوقت اللي عدّى فعليًا (مستحيل لو لايف: تسجيل يدوي أو جهاز تاني أو تلاعب).
 *  - over_cap: المكسب أكتر من ١٦ ساعة × أيام الفترة (بحد أدنى يوم).
 * hours_before فاضي = أول إدخال للصف (ضيف رفع تاريخه): مش قفزة بنحكم عليها هنا.
 */
export function analyzeHistory(rows) {
  const out = [];
  for (const r of rows || []) {
    if (r.hours_before === null || r.hours_before === undefined) continue;
    const gain = Number(r.total_study_hours) - Number(r.hours_before);
    if (!Number.isFinite(gain) || gain <= 0) continue;
    const prev = r.prev_synced_at ? new Date(r.prev_synced_at).getTime() : NaN;
    const last = r.updated_at ? new Date(r.updated_at).getTime() : NaN;
    const elapsed = Number.isNaN(prev) || Number.isNaN(last) ? null : Math.max(0, (last - prev) / HOUR_MS);
    const fasterThanTime = elapsed !== null && gain > elapsed + HISTORY_GAIN_MARGIN_HOURS;
    const allowedByCap = MAX_HOURS_PER_DAY * Math.max(1, elapsed === null ? 1 : elapsed / 24);
    const overCap = gain > allowedByCap;
    if (fasterThanTime || overCap) out.push({ userId: r.user_id, day: r.day, gain, elapsed, fasterThanTime, overCap, total: Number(r.total_study_hours) });
  }
  return out;
}

/** تجميع قفزات السجل حسب الطالب: الأكتر أيام ثم الأكبر مكسبًا */
export function groupHistoryJumps(jumps) {
  const byUser = new Map();
  for (const j of jumps || []) {
    const g = byUser.get(j.userId) || { userId: j.userId, days: 0, maxGain: 0, lastDay: null, fasterThanTime: false };
    g.days += 1;
    g.maxGain = Math.max(g.maxGain, j.gain);
    if (!g.lastDay || String(j.day) > String(g.lastDay)) g.lastDay = j.day;
    if (j.fasterThanTime) g.fasterThanTime = true;
    byUser.set(j.userId, g);
  }
  return [...byUser.values()].sort((a, b) => b.days - a.days || b.maxGain - a.maxGain);
}
