// الاسم المستعار اتلغى من تحديث ١٥ (alias دايمًا null وdisplay_mode دايمًا real): مبنعرضهم في أي مكان.
// تحديثات ٨ و٩ و١٠ و١١ (supabase_rooms_v8..v11): جلسات المذاكرة، بروفايل الرومات، المهام اليومية، تصنيف التراكمات، المكافآت.
// نقي، من غير React ولا Supabase. الأسماء من DASHBOARD_TODO (ملفات v8..v11 لسه ماوصلتش، واختبار العقد بيتفعّل أول ما تتنسخ في sql/).

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
const toInt = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN);

export const STUDY_RPC = {
  setStudyMax: 'room_set_study_max',
  setDailyCount: 'room_set_daily_count',
  profileReports: 'admin_profile_reports',
  resolveProfileReport: 'admin_resolve_profile_report',
  roomSessions: 'admin_room_study_sessions',
  sessionMembers: 'admin_study_session_members',
  endSession: 'room_study_end',
  purge: 'rooms_purge_study',
  generateAwards: 'admin_generate_room_awards',
};

// ---------- أقصى مدة لجلسة الغرفة (بالساعات في الواجهة، بالدقايق في السيرفر: ٣٠ لـ ٩٦٠) ----------

export const SESSION_MAX_MIN = 30;
export const SESSION_MAX_MAX = 960;

export const minutesToHours = (minutes) => (minutes === null || minutes === undefined || Number.isNaN(Number(minutes)) ? '' : String(Math.round((Number(minutes) / 60) * 100) / 100));

/** الأدمن بيكتب ساعات (مثلًا 1.5) والسيرفر عايز دقايق صحيحة من ٣٠ لـ ٩٦٠ */
export function validateSessionMaxHours(input) {
  if (isBlank(input)) return { error: 'اكتب المدة بالساعات', minutes: null };
  const text = String(input).trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return { error: 'المدة لازم تكون رقم بالساعات (مثلًا 2 أو 1.5)', minutes: null };
  const minutes = Math.round(Number(text) * 60);
  if (minutes < SESSION_MAX_MIN || minutes > SESSION_MAX_MAX) {
    return { error: `المدة لازم تكون من ${SESSION_MAX_MIN / 60} لـ ${SESSION_MAX_MAX / 60} ساعة`, minutes: null };
  }
  return { error: null, minutes };
}

export const buildSetStudyMaxParams = (roomId, minutes) => ({ p_room_id: roomId, p_minutes: minutes });

// ---------- عدد المهام اليومية للغرفة (١ لـ ١٢) ----------

export const DAILY_COUNT_MIN = 1;
export const DAILY_COUNT_MAX = 12;

export function validateDailyCount(input) {
  const n = toInt(input ?? '');
  if (!Number.isInteger(n) || n < DAILY_COUNT_MIN || n > DAILY_COUNT_MAX) return { error: `عدد المهام اليومية لازم يكون من ${DAILY_COUNT_MIN} لـ ${DAILY_COUNT_MAX}`, count: null };
  return { error: null, count: n };
}

export const buildSetDailyCountParams = (roomId, count) => ({ p_room_id: roomId, p_count: count });

// ---------- بلاغات الأسماء والصور ----------

export function normalizeProfileReport(row) {
  return {
    id: row.id ?? null,
    roomId: row.room_id ?? null,
    reason: row.reason ?? '',
    createdAt: row.created_at ?? null,
    targetUserId: row.target_user_id ?? null,
    realName: row.real_name ?? null,
    avatarKind: row.avatar_kind ?? null,
    avatarUrl: row.avatar_url ?? null,
    reportsCount: Number(row.reports_count ?? 1) || 1,
  };
}

/** الطالب الأكتر بلاغات الأول، وبعده الأحدث */
export function sortProfileReports(rows) {
  return [...(rows || [])].sort((a, b) => b.reportsCount - a.reportsCount || String(b.createdAt).localeCompare(String(a.createdAt)));
}

/** صورة بروفايل بتتعرض بس لو رابط https (الرابط جاي من الطالب، فمبنعرضش أي بروتوكول تاني) */
export function safeAvatarUrl(url) {
  if (typeof url !== 'string') return null;
  const text = url.trim();
  if (!/^https:\/\//i.test(text) || text.length > 2048) return null;
  try { return new URL(text).protocol === 'https:' ? text : null; } catch { return null; }
}

export const buildResolveProfileReportParams = (reportId, reset) => ({ p_report_id: reportId, p_reset: !!reset });

// ---------- جلسات المذاكرة (إشراف) ----------

export const buildRoomSessionsParams = (roomId) => ({ p_room_id: roomId });
export const buildSessionMembersParams = (sessionId) => ({ p_session_id: sessionId });
export const buildEndSessionParams = (sessionId) => ({ p_session_id: sessionId });

export function normalizeSession(row) {
  return {
    id: row.id ?? null,
    startsAt: row.starts_at ?? null,
    endsAt: row.ends_at ?? null,
    endedAt: row.ended_at ?? null,
    maxMinutes: Number(row.max_minutes ?? 0) || null,
    participants: Number(row.participants ?? 0) || 0,
    totalSeconds: Number(row.total_seconds ?? 0) || 0,
  };
}

/** الجلسة شغّالة لو ماخلصتش (ended_at فاضي). إنهاؤها من الأدمن بيقفلها. */
export const isSessionOpen = (s) => !s.endedAt;

/** ثواني → «٢ س ١٥ د» (لأقرب دقيقة، وأقل من دقيقة = «أقل من دقيقة») */
export function formatSeconds(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  if (minutes < 1) return 'أقل من دقيقة';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} س${m ? ` ${m} د` : ''}` : `${m} د`;
}

export function normalizeSessionMember(row) {
  // shown_as لسه بيرجع من السيرفر لكن من v15 دايمًا نفس الاسم الحقيقي (الاسم المستعار اتلغى)، فمبنعرضوش
  return {
    userId: row.user_id ?? null,
    realName: row.real_name ?? null,
    seconds: Number(row.seconds ?? 0) || 0,
    inSession: row.in_session === true,
  };
}

// ---------- التنظيف والمكافآت اليدوية ----------

/** رد rooms_purge_study: لو رقم بنعرضه، وغير كده رسالة عامة (شكل الرد مش متوصّف في الـTODO) */
export function purgeResultText(data) {
  const n = typeof data === 'number' ? data : Number.isFinite(Number(data)) && data !== null && data !== '' && typeof data !== 'object' ? Number(data) : null;
  return n === null ? 'اتنضّفت البيانات القديمة' : n === 0 ? 'مفيش بيانات قديمة تتمسح' : `اتنضّفت البيانات القديمة (${n} صف)`;
}

/** رد admin_generate_room_awards: عدد المكافآت الجديدة */
export function awardsResultText(data) {
  const n = Number(data);
  if (data === null || data === undefined || data === '' || !Number.isFinite(n)) return 'اتنفّذ التوزيع';
  return n === 0 ? 'مفيش مكافآت جديدة (التوزيع بيحصل تلقائي وكل حاجة اتوزّعت قبل كده)' : `اتوزّع ${n} ${n === 1 ? 'مكافأة جديدة' : 'مكافآت جديدة'}`;
}
