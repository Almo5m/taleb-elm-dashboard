// الإشراف على غرف المذاكرة (نقي، من غير React ولا Supabase). الأسماء بالحرف من supabase_rooms_v3_chat.sql.
// الطلاب أغلبهم تحت ١٨: القرارات كلها بدوال الأدمن، والتصعيد متدرج وكل قرار بيتسجّل.
import { cairoLocalToIso } from './cairoTime.js';

// ---------- البلاغات ----------

// urgent = لون أحمر وأولوية (التهديد والمعلومات الشخصية)
export const REPORT_CATEGORIES = [
  { value: 'threat', label: 'تهديد', urgent: true },
  { value: 'personal_info', label: 'معلومات شخصية', urgent: true },
  { value: 'bullying', label: 'تنمر' },
  { value: 'abuse', label: 'إساءة لفظية' },
  { value: 'harassment', label: 'مضايقة' },
  { value: 'inappropriate', label: 'محتوى غير مناسب' },
  { value: 'rules', label: 'مخالفة قواعد الغرفة' },
];
export const categoryInfo = (v) => {
  const c = REPORT_CATEGORIES.find((x) => x.value === v);
  return c ? { ...c, urgent: !!c.urgent } : { value: v, label: v || '—', urgent: false };
};

export const REPORT_STATUSES = [
  { value: 'open', label: 'مفتوح', dot: 'bg-red-500' },
  { value: 'reviewing', label: 'قيد المراجعة', dot: 'bg-amber-500' },
  { value: 'resolved', label: 'اتحل', dot: 'bg-emerald-600' },
  { value: 'dismissed', label: 'مرفوض', dot: 'bg-slate-400' },
];
export const REPORT_DECISIONS = ['reviewing', 'resolved', 'dismissed']; // اللي admin_resolve_report بيقبله
export const reportStatusInfo = (v) => REPORT_STATUSES.find((s) => s.value === v) || { value: v, label: v || '—', dot: 'bg-slate-300' };

/** الأولوية: البلاغات المفتوحة الخطيرة الأول، وبعدها الأحدث */
export function sortReports(rows) {
  const rank = (r) => (r.status === 'open' || r.status === 'reviewing' ? (categoryInfo(r.category).urgent ? 0 : 1) : 2);
  return [...rows].sort((a, b) => rank(a) - rank(b) || String(b.created_at).localeCompare(String(a.created_at)));
}

export const NOTE_MAX = 500;

export function validateDecisionNote(note, { required = false } = {}) {
  const text = (note || '').trim();
  if (required && text.length < 3) return { error: 'اكتب ملاحظة القرار (3 حروف على الأقل)', note: null };
  if (text.length > NOTE_MAX) return { error: `الملاحظة أقصاها ${NOTE_MAX} حرف`, note: null };
  return { error: null, note: text || null };
}

export const buildResolveReportParams = (reportId, status, note) => ({ p_report_id: reportId, p_status: status, p_note: note });

// ---------- طلبات حذف الرسايل ----------

export const REMOVAL_STATUSES = [
  { value: 'pending', label: 'معلّق' },
  { value: 'approved', label: 'اتوافق' },
  { value: 'rejected', label: 'اترفض' },
];
export const removalStatusLabel = (v) => REMOVAL_STATUSES.find((s) => s.value === v)?.label || v || '—';

export const buildDecideRemovalParams = (requestId, approve, note) => ({ p_request_id: requestId, p_approve: approve, p_note: note });
export const buildDeleteMessageParams = (messageId, reason) => ({ p_message_id: messageId, p_reason: reason });

// ---------- طلبات مراجعة الأعضاء ----------

export const REVIEW_STATUSES = [
  { value: 'open', label: 'مفتوح' },
  { value: 'resolved', label: 'اتحل' },
  { value: 'dismissed', label: 'مرفوض' },
];
export const REVIEW_DECISIONS = ['resolved', 'dismissed'];
export const reviewStatusLabel = (v) => REVIEW_STATUSES.find((s) => s.value === v)?.label || v || '—';

export const buildDecideReviewParams = (requestId, status, note) => ({ p_request_id: requestId, p_status: status, p_note: note });

// ---------- العقوبات المتدرجة ----------

// بالترتيب: تنبيه ← إنذار ← تقييد ← تعليق ← إزالة ← حظر. needsExpiry من قيود السيرفر، confirm = تأكيد صريح.
export const SANCTION_LEVELS = [
  { value: 'notice', label: 'تنبيه', impact: 'تسجيل بس، مفيش تأثير على الطالب.' },
  { value: 'warning', label: 'إنذار', impact: 'تسجيل بس، مفيش تأثير على الطالب.' },
  { value: 'restrict', label: 'تقييد', impact: 'مبيكتبش في المحادثة لحد تاريخ الانتهاء، لكنه بيقرا.', needsExpiry: true },
  { value: 'suspend', label: 'تعليق', impact: 'مبيشوفش الغرفة خالص (رسايل ومهام) لحد تاريخ الانتهاء.', needsExpiry: true },
  { value: 'remove', label: 'إزالة', impact: 'بيتشال من الغرفة ومبيرجعش بالأكواد. مقعده المدفوع بيفضل مستخدم.', needsRoom: true, confirm: true },
  { value: 'ban', label: 'حظر', impact: 'لو اخترت غرفة: حظر من الغرفة دي. لو سبت «كل الغرف»: حظر عام من نظام الغرف كله، كل عضوياته بتتقفل ومبيقدرش ينضم لأي غرفة.', confirm: true },
];
export const levelInfo = (v) => SANCTION_LEVELS.find((l) => l.value === v) || { value: v, label: v || '—', impact: '' };
const LEVEL_ORDER = SANCTION_LEVELS.map((l) => l.value);

/** هل العقوبة سارية دلوقتي؟ (مش ملغية ولا منتهية) */
export const isSanctionActive = (s, now = Date.now()) => !s.revoked_at && (!s.expires_at || new Date(s.expires_at).getTime() > now);

/**
 * المستوى المقترح بعد تاريخ الطالب: اللي بعد أعلى مستوى اتطبّق عليه (من غير الملغي).
 * ده اقتراح للتدرج بس، والأدمن بيقرر. الحظر آخر مستوى فبيفضل حظر.
 */
export function suggestNextLevel(history) {
  const used = (history || []).filter((s) => !s.revoked_at).map((s) => LEVEL_ORDER.indexOf(s.level)).filter((i) => i >= 0);
  if (used.length === 0) return 'notice';
  return LEVEL_ORDER[Math.min(Math.max(...used) + 1, LEVEL_ORDER.length - 1)];
}

export const SANCTION_REASON_MIN = 3;
export const SANCTION_REASON_MAX = 500;

export const emptySanctionForm = (prefill = {}) => ({
  student: prefill.student || null,
  room_id: prefill.room_id || '',
  level: prefill.level || 'notice',
  reason: '',
  expires_at: '',
  report_id: prefill.report_id || null,
});

/** فحص نموذج العقوبة بنفس قيود السيرفر. expires_at بتوقيت القاهرة (datetime-local). */
export function validateSanctionForm(form, { now = Date.now() } = {}) {
  if (!form.student?.id) return { error: 'اختار الطالب', values: null };
  const level = SANCTION_LEVELS.find((l) => l.value === form.level);
  if (!level) return { error: 'اختار مستوى العقوبة', values: null };
  const reason = (form.reason || '').trim();
  if (reason.length < SANCTION_REASON_MIN) return { error: 'سبب القرار مطلوب (3 حروف على الأقل)', values: null };
  if (reason.length > SANCTION_REASON_MAX) return { error: `السبب أقصاه ${SANCTION_REASON_MAX} حرف`, values: null };
  if (level.needsRoom && !form.room_id) return { error: 'حدد الغرفة اللي الطالب هيتشال منها', values: null };

  let expiresAt = null;
  if (level.needsExpiry) {
    expiresAt = cairoLocalToIso(form.expires_at);
    if (!expiresAt) return { error: 'حدد تاريخ انتهاء العقوبة', values: null };
    if (new Date(expiresAt).getTime() <= now) return { error: 'تاريخ الانتهاء لازم يكون في المستقبل', values: null };
  }
  // تنبيه وإنذار وإزالة وحظر: مفيش تاريخ انتهاء (السيرفر بيتجاهله)، فمبنبعتوش
  return {
    error: null,
    values: { user_id: form.student.id, room_id: form.room_id || null, level: level.value, reason, report_id: form.report_id || null, expires_at: expiresAt },
  };
}

export const buildApplySanctionParams = (v) => ({
  p_user_id: v.user_id,
  p_room_id: v.room_id,
  p_level: v.level,
  p_reason: v.reason,
  p_report_id: v.report_id,
  p_expires_at: v.expires_at,
});

export const buildRevokeSanctionParams = (id) => ({ p_sanction_id: id });

/** نص تأكيد العقوبات الثقيلة (إزالة / حظر). null لو مفيش داعي لتأكيد صريح. */
export function sanctionConfirmText(values, studentName, roomName) {
  const level = levelInfo(values.level);
  if (!level.confirm) return null;
  if (values.level === 'ban' && !values.room_id) {
    return `حظر ${studentName} عام من نظام الغرف كله؟ كل عضوياته هتتقفل ومش هيقدر ينضم لأي غرفة.`;
  }
  return `${level.label} ${studentName} ${values.level === 'ban' ? 'من' : 'من'} غرفة "${roomName || '—'}"؟`;
}

// ---------- كلمات الغرف المحظورة (app_settings.rooms_banned_words) ----------

export const BANNED_WORDS_KEY = 'rooms_banned_words';
export const BANNED_WORD_MAX = 40;
export const BANNED_WORDS_MAX = 500;

/** نفس تطبيع السيرفر (_rooms_normalize_text): حروف صغيرة، شيل التشكيل والتطويل، توحيد أ/إ/آ ← ا و ى ← ي و ة ← ه */
export function normalizeArabic(text) {
  return String(text ?? '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
}

/** القايمة المحفوظة كمصفوفة نصوص. أي شكل تاني (أو عناصر مش نصوص) بيتنضّف. */
export const normalizeWordList = (raw) => (Array.isArray(raw) ? raw.filter((w) => typeof w === 'string' && w.trim()).map((w) => w.trim()) : []);

/** إضافة كلمة: فحص + منع التكرار بعد التطبيع (السيرفر بيطابق بالنسخة المطبّعة). */
export function addBannedWord(list, input) {
  const word = String(input ?? '').trim();
  if (!word) return { error: 'اكتب الكلمة', list };
  if (word.length > BANNED_WORD_MAX) return { error: `الكلمة أقصاها ${BANNED_WORD_MAX} حرف`, list };
  if (normalizeArabic(word).replace(/[\s\-_.]+/g, '') === '') return { error: 'الكلمة لازم تحتوي على حروف', list };
  if (list.length >= BANNED_WORDS_MAX) return { error: `وصلت للحد الأقصى (${BANNED_WORDS_MAX} كلمة)`, list };
  const norm = normalizeArabic(word);
  if (list.some((w) => normalizeArabic(w) === norm)) return { error: 'الكلمة دي (أو شكل مطابق ليها) موجودة بالفعل', list };
  return { error: null, list: [...list, word] };
}

export const removeBannedWord = (list, word) => list.filter((w) => w !== word);

/** الكلمات أقل من ٤ حروف بتتطابق ككلمة كاملة بس (عشان مفيش إنذار كاذب) */
export const isShortBannedWord = (word) => normalizeArabic(word).length < 4;

// ---------- المحادثة (قراءة الأدمن + إعلانات وتثبيت) ----------

export const ANNOUNCEMENT_MAX_DEFAULT = 1000;

export function validateAnnouncement(body, { max = ANNOUNCEMENT_MAX_DEFAULT } = {}) {
  const text = (body || '').trim();
  if (!text) return { error: 'اكتب الإعلان', body: null };
  if (text.length > max) return { error: `الإعلان أقصاه ${max} حرف`, body: null };
  return { error: null, body: text };
}

export const buildAnnouncementParams = (roomId, body, pin) => ({ p_room_id: roomId, p_body: body, p_pin: !!pin });
export const buildPinParams = (messageId, pinned) => ({ p_message_id: messageId, p_pinned: !!pinned });

/** حالة الرسالة للعرض: ظاهرة / مخفية (طلب حذف معلّق) / محذوفة */
export function messageState(m) {
  if (m.deleted_at) return 'deleted';
  if (m.hidden_at) return 'hidden';
  return 'visible';
}

export const MESSAGE_STATE_LABELS = { visible: '', hidden: 'مخفية (طلب حذف معلّق)', deleted: 'محذوفة' };

export const CHAT_PAGE = 50;

export const MODERATION_RPC = {
  resolveReport: 'admin_resolve_report',
  decideRemoval: 'admin_decide_removal',
  deleteMessage: 'admin_delete_message',
  decideReview: 'admin_decide_review',
  applySanction: 'admin_apply_sanction',
  revokeSanction: 'admin_revoke_sanction',
  postAnnouncement: 'room_post_announcement',
  setPinned: 'room_set_pinned',
};
