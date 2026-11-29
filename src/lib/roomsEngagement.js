// تحديث ٤ (supabase_rooms_v5_engagement.sql): طلبات تغيير السعة، التقييمات، التحديات، التركيز، الشارات.
// نقي، من غير React ولا Supabase. الأسماء من DASHBOARD_TODO (ملف v5 نفسه لسه ماوصلش، واختبار العقد بيتفعّل أول ما يتنسخ في sql/).
import { cairoLocalToIso, isoToCairoLocal } from './cairoTime.js';

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
const toInt = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN);
const toMoney = (v) => (/^\d+(\.\d{1,2})?$/.test(String(v).trim()) ? Number(v) : NaN);

export const ENGAGEMENT_RPC = {
  decideCapacity: 'admin_decide_capacity_change',
  ratingsSummary: 'admin_room_ratings_summary',
  challengesOverview: 'room_challenges_overview',
  createChallenge: 'room_create_challenge',
  updateChallenge: 'room_update_challenge',
  deleteChallenge: 'room_delete_challenge',
};

// ---------- طلبات تغيير السعة (زيادة بس، صاحب الغرفة الخاصة هو اللي بيطلب) ----------

export const CAPACITY_STATUSES = [
  { value: 'pending', label: 'معلّق' },
  { value: 'approved', label: 'اتوافق' },
  { value: 'rejected', label: 'اترفض' },
];
export const capacityStatusLabel = (v) => CAPACITY_STATUSES.find((s) => s.value === v)?.label || v || '—';

/** السعر الإجمالي المقترح بعد الزيادة = سعر المقعد الحالي × السعة الجديدة (السيرفر بيحسبه برضو لو ماتبعتش) */
export function suggestedTotalPrice(seatPrice, newCapacity) {
  const seat = Number(seatPrice);
  const cap = Number(newCapacity);
  if (seatPrice === null || seatPrice === undefined || seatPrice === '' || !Number.isFinite(seat) || !Number.isInteger(cap) || cap < 1) return null;
  return Math.round(seat * cap * 100) / 100;
}

/** قرار الطلب: الموافقة ممكن تحدد سعر جديد (فاضي = السيرفر يحسبه)، والرفض مفيهوش سعر */
export function validateCapacityDecision({ approve, price, note }) {
  const text = (note || '').trim();
  if (text.length > 500) return { error: 'الملاحظة أقصاها 500 حرف', values: null };
  let newPrice = null;
  if (approve && !isBlank(price)) {
    newPrice = toMoney(price);
    if (Number.isNaN(newPrice) || newPrice > 99999999.99) return { error: 'السعر الجديد لازم يكون رقم موجب (لحد خانتين عشرية)', values: null };
  }
  return { error: null, values: { approve: !!approve, new_price_total: newPrice, note: text || null } };
}

export const buildDecideCapacityParams = (requestId, v) => ({
  p_request_id: requestId,
  p_approve: v.approve,
  p_new_price_total: v.new_price_total,
  p_note: v.note,
});

// ---------- تقييمات الغرف (للإدارة بس، مفيش تعليقات نصية) ----------

const numOrNull = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

export function normalizeRatingRow(row) {
  return {
    roomId: row.room_id ?? null,
    name: row.name ?? null,
    kind: row.kind ?? null,
    count: numOrNull(row.ratings_count) ?? 0,
    usefulness: numOrNull(row.avg_usefulness),
    ownerOrganization: numOrNull(row.avg_owner_organization), // فاضي للغرف العامة (مالهاش صاحب)
    contentQuality: numOrNull(row.avg_content_quality),
    overall: numOrNull(row.avg_overall),
  };
}

export const formatAvg = (v) => (v === null ? '—' : (Math.round(v * 10) / 10).toFixed(1));

const byOverall = (dir) => (a, b) => {
  if (a.overall === null && b.overall === null) return 0;
  if (a.overall === null) return 1; // من غير تقييم دايمًا في الآخر
  if (b.overall === null) return -1;
  return dir * (b.overall - a.overall);
};

export const MIN_RATINGS_FOR_RANKING = 3; // تقييم واحد ميضللش

/** «الأكثر نجاحًا»: الأعلى بالتقييم العام أولًا (بنفس الحد الأدنى للتقييمات) */
export const topRatedRooms = (rows, min = MIN_RATINGS_FOR_RANKING) => rows.filter((r) => r.count >= min && r.overall !== null).sort(byOverall(1));

/** «محتاجة تحسين»: الأقل تقييمًا أولًا، وبحد أدنى لعدد التقييمات */
export const needsImprovementRooms = (rows, min = MIN_RATINGS_FOR_RANKING) => rows.filter((r) => r.count >= min && r.overall !== null).sort(byOverall(-1));

export const filterRatingsByKind = (rows, kind) => (kind === 'all' ? rows : rows.filter((r) => r.kind === kind));

// ---------- التحديات الجماعية ----------

export const CHALLENGE_STATUSES = [
  { value: 'active', label: 'شغّال', dot: 'bg-emerald-600' },
  { value: 'upcoming', label: 'قادم', dot: 'bg-sky-500' },
  { value: 'completed', label: 'اكتمل', dot: 'bg-purple-500' },
  { value: 'expired', label: 'انتهى', dot: 'bg-slate-400' },
];
export const challengeStatusInfo = (v) => CHALLENGE_STATUSES.find((s) => s.value === v) || { value: v, label: v || '—', dot: 'bg-slate-300' };

export const CHALLENGE_LIMITS = { titleMin: 2, titleMax: 100, unitMax: 20, targetMax: 100000 };

/** التحدي المكتمل مبيتعدّلش (السيرفر بيرفض) */
export const canEditChallenge = (c) => c.status !== 'completed';

export const emptyChallengeForm = () => ({ title: '', description: '', unit: '', target: '', starts_at: '', ends_at: '' });

export const challengeToForm = (c) => ({
  title: c.title || '',
  description: c.description || '',
  unit: c.unit || '',
  target: String(c.target ?? ''),
  starts_at: '',
  ends_at: isoToCairoLocal(c.ends_at),
});

/** فحص نموذج التحدي. `withStart` للإنشاء بس (التعديل مفيهوش p_starts_at). ends_at لازم في المستقبل. */
export function validateChallengeForm(form, { withStart = true, now = Date.now() } = {}) {
  const title = (form.title || '').trim();
  if (title.length < CHALLENGE_LIMITS.titleMin || title.length > CHALLENGE_LIMITS.titleMax) {
    return { error: `عنوان التحدي لازم يكون من ${CHALLENGE_LIMITS.titleMin} لـ ${CHALLENGE_LIMITS.titleMax} حرف`, values: null };
  }
  const unit = (form.unit || '').trim();
  if (!unit) return { error: 'اكتب وحدة القياس (مثلًا محاضرة أو سؤال أو جلسة)', values: null };
  if (unit.length > CHALLENGE_LIMITS.unitMax) return { error: `الوحدة أقصاها ${CHALLENGE_LIMITS.unitMax} حرف`, values: null };
  const target = toInt(form.target ?? '');
  if (!Number.isInteger(target) || target < 1 || target > CHALLENGE_LIMITS.targetMax) {
    return { error: `الهدف لازم يكون رقم صحيح من 1 لـ ${CHALLENGE_LIMITS.targetMax}`, values: null };
  }

  let startsAt = null;
  if (withStart && !isBlank(form.starts_at)) {
    startsAt = cairoLocalToIso(form.starts_at);
    if (!startsAt) return { error: 'ميعاد البداية مش صحيح', values: null };
  }
  if (isBlank(form.ends_at)) return { error: 'حدد ميعاد نهاية التحدي', values: null };
  const endsAt = cairoLocalToIso(form.ends_at);
  if (!endsAt) return { error: 'ميعاد النهاية مش صحيح', values: null };
  if (new Date(endsAt).getTime() <= now) return { error: 'ميعاد النهاية لازم يكون في المستقبل', values: null };
  if (startsAt && endsAt <= startsAt) return { error: 'ميعاد النهاية لازم يكون بعد البداية', values: null };

  const description = (form.description || '').trim();
  const values = { title, description: description || null, unit, target, ends_at: endsAt };
  if (withStart) values.starts_at = startsAt; // null = دلوقتي
  return { error: null, values };
}

export const buildCreateChallengeParams = (roomId, v) => ({
  p_room_id: roomId,
  p_title: v.title,
  p_description: v.description,
  p_unit: v.unit,
  p_target: v.target,
  p_starts_at: v.starts_at,
  p_ends_at: v.ends_at,
});

export const buildUpdateChallengeParams = (challengeId, v) => ({
  p_challenge_id: challengeId,
  p_title: v.title,
  p_description: v.description,
  p_unit: v.unit,
  p_target: v.target,
  p_ends_at: v.ends_at,
});

export const buildDeleteChallengeParams = (challengeId) => ({ p_challenge_id: challengeId });

/** رد room_challenges_overview. المساهمين بنفس ترتيب السيرفر (أبجدي): مفيش لوحة صدارة ولا ترتيب بالأكتر. */
export function normalizeChallenges(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter((c) => c && c.id)
    .map((c) => ({
      id: c.id,
      title: c.title ?? '',
      description: c.description ?? null,
      unit: c.unit ?? '',
      target: numOrNull(c.target) ?? 0,
      starts_at: c.starts_at ?? null,
      ends_at: c.ends_at ?? null,
      completed_at: c.completed_at ?? null,
      status: c.status ?? 'active',
      total: numOrNull(c.total) ?? 0,
      contributors: Array.isArray(c.contributors) ? c.contributors : [],
    }));
}

export const challengePercent = (c) => (c.target > 0 ? Math.min(100, Math.round((c.total / c.target) * 100)) : 0);

// ---------- جلسات التركيز (قراءة بس) ----------

/**
 * إحصائيات التركيز لآخر ٧ أيام: عدد الجلسات، متوسط المشاركين في الجلسة، ونسبة اللي كمّل.
 * sessions: صفوف room_focus_sessions، participants: صفوف room_focus_participants.
 */
export function focusStats(sessions, participants, now = Date.now()) {
  const since = now - 7 * 24 * 3600 * 1000;
  const recent = (sessions || []).filter((s) => new Date(s.starts_at).getTime() > since);
  const ids = new Set(recent.map((s) => s.id));
  const parts = (participants || []).filter((p) => ids.has(p.session_id));
  return {
    sessions: recent.length,
    avgParticipants: recent.length ? Math.round((parts.length / recent.length) * 10) / 10 : null,
    completionPercent: parts.length ? Math.round((parts.filter((p) => p.completed_at).length / parts.length) * 100) : null,
  };
}

// ---------- الشارات (قراءة بس) ----------

/** آخر الشارات المكتسبة بعناوينها من الكتالوج (الكود غير المعروف بيظهر زي ما هو) */
export function latestBadges(awards, catalog, limit = 10) {
  const titles = Object.fromEntries((catalog || []).map((b) => [b.code, b.title]));
  return [...(awards || [])]
    .sort((a, b) => String(b.awarded_at).localeCompare(String(a.awarded_at)))
    .slice(0, limit)
    .map((a) => ({ userId: a.user_id, code: a.badge_code, title: titles[a.badge_code] || a.badge_code, awardedAt: a.awarded_at }));
}
