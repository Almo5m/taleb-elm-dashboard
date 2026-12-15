// منطق غرف المذاكرة (نقي، من غير React ولا Supabase) عشان يتختبر لوحده.
// الكتابة كلها عن طريق دوال RPC على السيرفر (الجداول عليها RLS للقراءة بس).
// أسماء الدوال والباراميترات والأعمدة هنا مطابقة بالحرف لـ supabase_rooms_v1.sql (ملحق "العقد الدقيق"):
// PostgREST بيرفض الاستدعاء لو اسم باراميتر واحد مختلف، فمتتغيّرش من غير ما تتراجع على الملف.

// ---------- الحالات والأنواع ----------

// dot = لون النقطة اللي جنب الحالة (ألوان مختلفة لكل حالة، والنص بيفضل بلون الصفحة عشان التباين)
export const ROOM_STATUSES = [
  { value: 'pending_approval', label: 'بانتظار الموافقة', dot: 'bg-amber-500' },
  { value: 'rejected', label: 'مرفوضة', dot: 'bg-red-500' },
  { value: 'forming', label: 'بتتجمّع', dot: 'bg-sky-500' },
  { value: 'active', label: 'شغالة', dot: 'bg-emerald-600' },
  { value: 'grace', label: 'فترة سماح', dot: 'bg-orange-500' },
  { value: 'ended', label: 'منتهية', dot: 'bg-slate-400' },
  { value: 'suspended', label: 'معلّقة', dot: 'bg-purple-500' },
  { value: 'closed', label: 'مقفولة', dot: 'bg-zinc-800' },
];

export const statusInfo = (value) =>
  ROOM_STATUSES.find((s) => s.value === value) || { value, label: value || '—', dot: 'bg-slate-300' };

// الحالات اللي الأدمن يقدر يحوّل لها غرفة، واللي محتاجة تأكيد صريح قبلها
export const SETTABLE_STATUSES = ['active', 'grace', 'ended', 'suspended', 'closed'];
export const CONFIRM_STATUSES = ['suspended', 'closed'];

// الغرف اللي ينفع تتأكد لها مدفوعات (مش مرفوضة ولا منتهية ولا مقفولة)
export const PAYABLE_STATUSES = ['forming', 'active', 'grace'];

export const ROOM_KINDS = [
  { value: 'public', label: 'عامة' },
  { value: 'private', label: 'خاصة' },
];
export const kindLabel = (value) => ROOM_KINDS.find((k) => k.value === value)?.label || value || '—';

export const AUDIENCES = [
  { value: 'boys', label: 'أولاد' },
  { value: 'girls', label: 'بنات' },
  { value: 'mixed', label: 'مختلطة' },
];
export const audienceLabel = (value) => AUDIENCES.find((c) => c.value === value)?.label || value || '—';

export const PAYMENT_SCHEMES = [
  { value: 'owner_pays_all', label: 'صاحب الغرفة يدفع للكل' },
  { value: 'split', label: 'كل عضو يدفع حصته' },
];
export const schemeLabel = (value) => PAYMENT_SCHEMES.find((s) => s.value === value)?.label || value || '—';

export const DURATION_TYPES = [
  { value: 'fixed', label: 'مؤقتة' },
  { value: 'recurring', label: 'مستمرة' },
];

export const GENDERS = [
  { value: 'male', label: 'ولد' },
  { value: 'female', label: 'بنت' },
];
export const genderLabel = (value) => GENDERS.find((g) => g.value === value)?.label || 'لسه ماختارش';

// الأدوار وحالات العضو: القيم المعروفة بالعربي، وأي قيمة تانية بتظهر زي ما هي
const MEMBER_ROLES = { owner: 'صاحب الغرفة', member: 'عضو' };
const MEMBER_STATUSES = { active: 'نشط', awaiting_payment: 'بانتظار الدفع', left: 'غادر', removed: 'اتشال', banned: 'محظور' };
export const memberRoleLabel = (value) => MEMBER_ROLES[value] || value || '—';
export const memberStatusLabel = (value) => MEMBER_STATUSES[value] || value || '—';

// ---------- أخطاء السيرفر ----------

/** الدوال بترمي خطأ شكله `FORBIDDEN: نص عربي`. بنرجّع العلامة والنص الجاهز للعرض. */
export function parseRoomError(error) {
  const message = String(error?.message || '').trim();
  const match = message.match(/^([A-Z][A-Z_]+):\s*([\s\S]+)$/);
  if (match) return { tag: match[1], text: match[2].trim() };
  return { tag: null, text: message };
}

/**
 * PGRST202 معناه إن الاستدعاء مش مطابق لتوقيع الدالة (اسم أو نوع باراميتر)، مش إن الـSQL ماتشغّلش.
 * الـhint فيه التوقيع الصح فبنعرضه زي ما هو.
 */
export const isCallMismatch = (error) => error?.code === 'PGRST202';

/** رسالة العرض: نص السيرفر لو جاي بعلامة، والـhint لو الاستدعاء مش مطابق، وإلا الرسالة الاحتياطية */
export function roomErrorText(error, fallback) {
  if (isCallMismatch(error)) {
    const detail = String(error.hint || error.message || '').trim();
    return detail ? `الاستدعاء مش مطابق لتوقيع الدالة. ${detail}` : fallback;
  }
  const { tag, text } = parseRoomError(error);
  return tag && text ? text : fallback;
}

// ---------- التواريخ والأرقام ----------

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
const toInt = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN);
const toMoney = (v) => (/^\d+(\.\d{1,2})?$/.test(String(v).trim()) ? Number(v) : NaN);
const MONEY_MAX = 99999999.99;
const COUNT_MAX = 10000;
const DAYS_MAX = 3660;

/** تاريخ النهاردة بتوقيت القاهرة بصيغة YYYY-MM-DD */
export const cairoToday = (now = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** نهاية يوم (23:59:59) بتوقيت القاهرة بصيغة ISO، لـ p_ends_at (timestamptz). بتراعي التوقيت الصيفي. */
export function cairoEndOfDayIso(dateStr) {
  for (const offset of ['+03:00', '+02:00']) {
    const candidate = new Date(`${dateStr}T23:59:59${offset}`);
    if (Number.isNaN(candidate.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(candidate);
    const get = (type) => parts.find((p) => p.type === type)?.value;
    if (`${get('year')}-${get('month')}-${get('day')}` === dateStr && get('hour') === '23') return candidate.toISOString();
  }
  return null;
}

/** تاريخ ووقت بتوقيت القاهرة */
export function formatCairoDateTime(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

// ---------- مفتاح الإيقاف: rooms_control ----------

export const CONTROL_LEVELS = [
  { key: 'all', label: 'الغرف كلها', hint: 'لو اتوقفت، الغرف كلها بتتقفل والطالب بيشوف الرسالة بس.' },
  { key: 'chat', label: 'المحادثة', hint: 'للمرحلة الجاية. موجود دلوقتي في الإعدادات بس.' },
  { key: 'new_joins', label: 'الانضمام والأكواد الجديدة', hint: 'بيمنع الانضمام بكود جديد.' },
  { key: 'new_rooms', label: 'طلبات الغرف الخاصة الجديدة', hint: 'بيمنع الطلاب يطلبوا غرف خاصة.' },
  // supabase_rooms_v8..v11: كل ميزة ليها إيقاف مستقل من غير ما تقفل باقي الغرف
  { key: 'study', label: 'جلسات المذاكرة', hint: 'بيمنع بدء جلسات المذاكرة الجماعية.' },
  { key: 'tasks', label: 'المهام اليومية', hint: 'بيوقف المهام اليومية للطلاب.' },
  { key: 'catchup', label: 'تصنيف التراكمات', hint: 'بيوقف تصنيف التراكمات.' },
  { key: 'awards', label: 'المكافآت', hint: 'بيوقف توزيع وعرض المكافآت.' },
];

export const CONTROL_MESSAGE_MAX = 200;
export const CONTROL_KEY = 'rooms_control';
export const LIMITS_KEY = 'rooms_limits';

/** الافتراضي لو الإعداد مش موجود: الغرف كلها متوقفة وباقي المستويات شغّالة (زي ما الـSQL بيسيبها) */
// مبنية من CONTROL_LEVELS عشان أي مستوى جديد مايفضلش ناقص منها: الغرف كلها متوقفة وباقي المستويات شغّالة
export const defaultControl = () => Object.fromEntries(CONTROL_LEVELS.map(({ key }) => [key, { enabled: key !== 'all', message: '' }]));

export function normalizeControl(raw) {
  const base = defaultControl();
  const out = {};
  for (const { key } of CONTROL_LEVELS) {
    const level = raw && typeof raw[key] === 'object' && raw[key] ? raw[key] : {};
    out[key] = {
      enabled: typeof level.enabled === 'boolean' ? level.enabled : base[key].enabled,
      message: typeof level.message === 'string' ? level.message : '',
    };
  }
  return out;
}

export function validateControl(control) {
  for (const { key, label } of CONTROL_LEVELS) {
    if ((control[key]?.message || '').length > CONTROL_MESSAGE_MAX) {
      return `رسالة "${label}" أقصاها ${CONTROL_MESSAGE_MAX} حرف`;
    }
  }
  return null;
}

/** القيمة اللي بتتكتب في app_settings: بنحتفظ بأي حقول زيادة موجودة في القيمة القديمة */
export function controlToValue(control, existing) {
  const base = existing && typeof existing === 'object' ? existing : {};
  const out = { ...base };
  for (const { key } of CONTROL_LEVELS) {
    const old = base[key] && typeof base[key] === 'object' ? base[key] : {};
    out[key] = { ...old, enabled: !!control[key].enabled, message: (control[key].message || '').trim() };
  }
  return out;
}

/** التغييرات بين نسختين من الإعداد، للعرض في سجل النشاط */
export function controlChanges(before, after) {
  const changes = {};
  for (const { key, label } of CONTROL_LEVELS) {
    if (before[key].enabled !== after[key].enabled) {
      changes[label] = { from: before[key].enabled ? 'شغّال' : 'متوقف', to: after[key].enabled ? 'شغّال' : 'متوقف' };
    }
    const fromMsg = (before[key].message || '').trim();
    const toMsg = (after[key].message || '').trim();
    if (fromMsg !== toMsg) changes[`رسالة ${label}`] = { from: fromMsg, to: toMsg };
  }
  return changes;
}

// ---------- الحدود: rooms_limits ----------

export const LIMIT_FIELDS = [
  { key: 'max_public_capacity', label: 'أقصى سعة لغرفة عامة', default: 30 },
  { key: 'max_private_capacity', label: 'أقصى عدد أعضاء لغرفة خاصة يطلبها طالب', default: 10 },
  { key: 'max_rooms_per_student', label: 'أقصى عدد غرف للطالب', default: 3 },
  { key: 'max_pending_requests_per_student', label: 'أقصى طلبات معلّقة للطالب', default: 2 },
  { key: 'grace_days', label: 'أيام السماح بعد انتهاء دورة الغرفة المستمرة', default: 3 },
  { key: 'code_attempts_max', label: 'محاولات الكود الغلط قبل القفل', default: 5 },
  { key: 'code_attempts_window_minutes', label: 'مدة عدّ المحاولات (دقيقة)', default: 10 },
  { key: 'max_tasks_per_room', label: 'أقصى عدد مهام في الغرفة', default: 200 },
  { key: 'max_events_per_room', label: 'أقصى عدد أحداث في جدول الغرفة', default: 200 },
  { key: 'max_free_rooms_per_student', label: 'أقصى غرف مجانية (تجربة + مكافأة) في نفس الوقت للطالب', default: 1 },
  // المحادثة والإشراف (supabase_rooms_v3_chat.sql)
  { key: 'max_message_length', label: 'أقصى طول رسالة (حرف)', default: 500, chat: true },
  { key: 'max_announcement_length', label: 'أقصى طول إعلان (حرف)', default: 1000, chat: true },
  { key: 'chat_rate_per_minute', label: 'أقصى رسايل للعضو في الدقيقة', default: 10, chat: true },
  { key: 'chat_page_size', label: 'عدد الرسايل في كل تحميل (أقصاه 100)', default: 50, max: 100, chat: true },
  { key: 'max_pinned_messages', label: 'أقصى رسايل مثبتة في الغرفة', default: 3, chat: true },
  { key: 'max_reports_per_day', label: 'أقصى بلاغات للطالب في اليوم', default: 10, chat: true },
  { key: 'chat_retention_days', label: 'أيام الاحتفاظ بالرسايل (الأقدم بيتمسح ما عدا المثبتة)', default: 90, chat: true },
  { key: 'terms_version', label: 'نسخة شروط الإشراف (زوّدها لو غيّرت الشروط)', default: 1, chat: true },
  // التحديات والتركيز (supabase_rooms_v5_engagement.sql)
  { key: 'max_active_challenges', label: 'أقصى تحديات شغّالة في نفس الوقت في الغرفة', default: 3, chat: true },
  { key: 'max_challenges_per_room', label: 'أقصى إجمالي تحديات في الغرفة', default: 50, chat: true },
  { key: 'max_challenge_log_per_call', label: 'أقصى رقم يسجّله العضو في المرة (حماية من التلاعب)', default: 50, chat: true },
  { key: 'max_focus_sessions_per_day', label: 'أقصى جلسات تركيز للغرفة في اليوم', default: 20, chat: true },
  // الإشعارات (supabase_rooms_v4_notifications.sql)
  { key: 'reminder_minutes', label: 'تذكير قبل ميعاد الجلسة/الاختبار/التسليم بكام دقيقة', default: 30, chat: true },
  { key: 'task_reminder_hours', label: 'تذكير قبل موعد المهمة بكام ساعة (لمن لسه ماخلّصهاش)', default: 24, chat: true },
  { key: 'notifications_retention_days', label: 'أيام الاحتفاظ بالإشعارات (الأقدم بيتمسح)', default: 30, chat: true },
];

// مفاتيح true/false في rooms_limits
export const LIMIT_FLAGS = [{ key: 'realtime_enabled', default: true }];

export const LIMIT_MAX = 100000;

/** نموذج الحدود كنصوص: القيمة المحفوظة، وإلا الافتراضي */
export function limitsToForm(raw) {
  const form = {};
  for (const { key, default: fallback } of LIMIT_FIELDS) {
    const v = raw && raw[key];
    form[key] = String(Number.isInteger(v) && v > 0 ? v : fallback);
  }
  for (const { key, default: fallback } of LIMIT_FLAGS) {
    const v = raw && raw[key];
    form[key] = typeof v === 'boolean' ? v : fallback;
  }
  return form;
}

export function validateLimits(form) {
  const value = {};
  for (const { key, label, max = LIMIT_MAX } of LIMIT_FIELDS) {
    const n = toInt(form[key] ?? '');
    if (!Number.isInteger(n) || n < 1 || n > max) {
      return { error: `"${label}" لازم يكون رقم صحيح موجب (من 1 لـ ${max})`, value: null };
    }
    value[key] = n;
  }
  for (const { key, default: fallback } of LIMIT_FLAGS) {
    value[key] = typeof form[key] === 'boolean' ? form[key] : fallback;
  }
  return { error: null, value };
}

/** القيمة اللي بتتكتب: بنحتفظ بأي حقول زيادة في القيمة القديمة */
export const limitsToValue = (value, existing) => ({ ...(existing && typeof existing === 'object' ? existing : {}), ...value });

export function limitChanges(beforeForm, afterValue) {
  const changes = {};
  for (const { key, label } of LIMIT_FIELDS) {
    if (Number(beforeForm[key]) !== afterValue[key]) changes[label] = { from: Number(beforeForm[key]), to: afterValue[key] };
  }
  for (const { key } of LIMIT_FLAGS) {
    if (beforeForm[key] !== afterValue[key]) changes['المحادثة اللحظية (Realtime)'] = { from: beforeForm[key] ? 'شغّالة' : 'متوقفة', to: afterValue[key] ? 'شغّالة' : 'متوقفة' };
  }
  return changes;
}

/** رفع نسخة الشروط معناه إن كل الطلاب هيوافقوا من جديد قبل ما يكتبوا، فبنأكد قبل الحفظ */
export const termsVersionRaised = (beforeForm, afterValue) => afterValue.terms_version > Number(beforeForm.terms_version);

// ---------- مدة الغرفة (مشتركة بين قبول الطلب والغرفة العامة) ----------

export const emptyDuration = () => ({ duration_type: 'fixed', period_days: '', ends_on: '' });

/** فحص المدة. بيرجّع { error, values: { duration_type, period_days, ends_on } } */
export function validateDuration(form, { now = Date.now() } = {}) {
  const type = form.duration_type;
  if (!DURATION_TYPES.some((d) => d.value === type)) return { error: 'اختار نوع المدة (مؤقتة أو مستمرة)', values: null };

  let period = null;
  if (!isBlank(form.period_days)) {
    period = toInt(form.period_days);
    if (!Number.isInteger(period) || period < 1 || period > DAYS_MAX) {
      return { error: `عدد أيام الدورة لازم يكون رقم صحيح من 1 لـ ${DAYS_MAX}`, values: null };
    }
  } else if (type === 'recurring') {
    return { error: 'عدد أيام الدورة مطلوب للغرفة المستمرة', values: null };
  }

  // تاريخ النهاية للمؤقتة بس
  let endsOn = null;
  if (type === 'fixed' && !isBlank(form.ends_on)) {
    endsOn = String(form.ends_on).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(endsOn) || Number.isNaN(new Date(`${endsOn}T00:00:00Z`).getTime())) {
      return { error: 'تاريخ النهاية مش صحيح', values: null };
    }
    if (endsOn < cairoToday(now)) return { error: 'تاريخ النهاية لازم يكون النهارده أو بعده', values: null };
  }

  // السيرفر بيرفض المؤقتة من غير أيام ولا تاريخ نهاية
  if (type === 'fixed' && period === null && endsOn === null) {
    return { error: 'حدد مدة الغرفة بالأيام أو تاريخ نهايتها', values: null };
  }

  return { error: null, values: { duration_type: type, period_days: period, ends_on: endsOn } };
}

// ---------- قبول ورفض طلب غرفة خاصة ----------

export const emptyApproveForm = (request) => ({
  total_price: '',
  capacity: String(request?.capacity ?? ''),
  ...emptyDuration(),
});

export function validateApproveForm(form, { now } = {}) {
  const price = toMoney(form.total_price ?? '');
  if (isBlank(form.total_price)) return { error: 'السعر الإجمالي مطلوب', values: null };
  if (Number.isNaN(price) || price > MONEY_MAX) {
    return { error: 'السعر لازم يكون رقم موجب (لحد خانتين عشرية)', values: null };
  }
  const capacity = toInt(form.capacity ?? '');
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > COUNT_MAX) {
    return { error: `السعة لازم تكون رقم صحيح من 2 لـ ${COUNT_MAX}`, values: null };
  }
  const duration = validateDuration(form, { now });
  if (duration.error) return { error: duration.error, values: null };
  return { error: null, values: { total_price: price, capacity, ...duration.values } };
}

export const REJECT_REASON_MIN = 3;
export const REJECT_REASON_MAX = 300;

export function validateRejectReason(text) {
  const reason = (text || '').trim();
  if (reason.length < REJECT_REASON_MIN) return { error: `سبب الرفض مطلوب (${REJECT_REASON_MIN} حروف على الأقل)، وبيظهر للطالب`, reason: null };
  if (reason.length > REJECT_REASON_MAX) return { error: `سبب الرفض أقصاه ${REJECT_REASON_MAX} حرف`, reason: null };
  return { error: null, reason };
}

// ---------- غرفة عامة ----------

export const PUBLIC_ROOM_LIMITS = { nameMin: 2, nameMax: 60, descriptionMax: 500, goalMax: 300 }; // نفس قيود جدول rooms

export const emptyPublicRoomForm = () => ({
  name: '', description: '', goal: '', audience: '', min_members: '', capacity: '', seat_price: '', total_price: '', reward_seat_quota: '', ...emptyDuration(),
});

export function validatePublicRoomForm(form, { now } = {}) {
  const name = (form.name || '').trim();
  if (!name) return { error: 'اسم الغرفة مطلوب', values: null };
  if (name.length < PUBLIC_ROOM_LIMITS.nameMin || name.length > PUBLIC_ROOM_LIMITS.nameMax) {
    return { error: `الاسم لازم يكون من ${PUBLIC_ROOM_LIMITS.nameMin} لـ ${PUBLIC_ROOM_LIMITS.nameMax} حرف`, values: null };
  }

  const description = (form.description || '').trim();
  if (description.length > PUBLIC_ROOM_LIMITS.descriptionMax) return { error: `الوصف أقصاه ${PUBLIC_ROOM_LIMITS.descriptionMax} حرف`, values: null };
  const goal = (form.goal || '').trim();
  if (goal.length > PUBLIC_ROOM_LIMITS.goalMax) return { error: `الهدف أقصاه ${PUBLIC_ROOM_LIMITS.goalMax} حرف`, values: null };

  if (!AUDIENCES.some((c) => c.value === form.audience)) return { error: 'اختار فئة الغرفة (أولاد أو بنات أو مختلطة)', values: null };

  const min = toInt(form.min_members ?? '');
  if (!Number.isInteger(min) || min < 1 || min > COUNT_MAX) return { error: 'الحد الأدنى للأعضاء لازم يكون رقم صحيح موجب', values: null };
  const capacity = toInt(form.capacity ?? '');
  if (!Number.isInteger(capacity) || capacity < 2 || capacity > COUNT_MAX) return { error: 'السعة القصوى لازم تكون رقم صحيح (٢ على الأقل)', values: null };
  if (min > capacity) return { error: 'الحد الأدنى للأعضاء لازم يكون أقل من أو يساوي السعة القصوى', values: null };

  // أحد السعرين كفاية (سعر المقعد اللي بيدفعه الطالب، أو إجمالي الغرفة) والسيرفر بيحسب التاني.
  // لو الاتنين اتكتبوا لازم يتطابقوا، عشان سعر المقعد والإجمالي مايتخزنوش متعارضين.
  const hasSeat = !isBlank(form.seat_price);
  const hasTotal = !isBlank(form.total_price);
  if (!hasSeat && !hasTotal) return { error: 'اكتب سعر المقعد (أو السعر الإجمالي للغرفة)', values: null };
  const seatPrice = hasSeat ? toMoney(form.seat_price) : null;
  if (hasSeat && (Number.isNaN(seatPrice) || seatPrice > MONEY_MAX)) return { error: 'سعر المقعد لازم يكون رقم موجب (لحد خانتين عشرية)', values: null };
  const totalPrice = hasTotal ? toMoney(form.total_price) : null;
  if (hasTotal && (Number.isNaN(totalPrice) || totalPrice > MONEY_MAX)) return { error: 'السعر الإجمالي لازم يكون رقم موجب (لحد خانتين عشرية)', values: null };
  if (hasSeat && hasTotal && Math.abs(totalPrice - Math.round(seatPrice * capacity * 100) / 100) >= 0.005) {
    return { error: `السعر الإجمالي لازم يساوي سعر المقعد × السعة (${Math.round(seatPrice * capacity * 100) / 100}). اكتب واحد منهم بس وهيتحسب التاني`, values: null };
  }

  const duration = validateDuration(form, { now });
  if (duration.error) return { error: duration.error, values: null };

  return {
    error: null,
    values: {
      name, description: description || null, goal: goal || null, audience: form.audience, min_members: min, capacity,
      seat_price: seatPrice, total_price: totalPrice, ...duration.values,
    },
  };
}

// ---------- تأكيد دفع ----------

export const PAYMENT_LIMITS = { referenceMax: 100, noteMax: 300 };

export const emptyPaymentForm = () => ({ room_id: '', payer: null, amount: '', seats: '1', reference: '', note: '' });

/** availableSeats = المقاعد غير المدفوعة في الغرفة (من النظرة العامة) لو معروفة، والسيرفر بيرفض الزيادة */
export function validatePaymentForm(form, { availableSeats = null } = {}) {
  if (!form.room_id) return { error: 'اختار الغرفة', values: null };
  if (!form.payer?.id) return { error: 'اختار الدافع', values: null };
  if (isBlank(form.amount)) return { error: 'المبلغ مطلوب', values: null };
  const amount = toMoney(form.amount);
  if (Number.isNaN(amount) || amount > MONEY_MAX) return { error: 'المبلغ لازم يكون رقم موجب (لحد خانتين عشرية)', values: null };
  const seats = toInt(form.seats ?? '');
  if (!Number.isInteger(seats) || seats < 1 || seats > COUNT_MAX) return { error: 'عدد المقاعد لازم يكون رقم صحيح موجب', values: null };
  if (Number.isInteger(availableSeats) && seats > availableSeats) {
    return { error: availableSeats > 0 ? `المقاعد غير المدفوعة في الغرفة ${availableSeats} بس` : 'مفيش مقاعد غير مدفوعة في الغرفة دي', values: null };
  }
  const reference = (form.reference || '').trim();
  if (reference.length > PAYMENT_LIMITS.referenceMax) return { error: `الرقم المرجعي أقصاه ${PAYMENT_LIMITS.referenceMax} حرف`, values: null };
  const note = (form.note || '').trim();
  if (note.length > PAYMENT_LIMITS.noteMax) return { error: `الملاحظة أقصاها ${PAYMENT_LIMITS.noteMax} حرف`, values: null };
  return {
    error: null,
    values: { room_id: form.room_id, payer_id: form.payer.id, amount, seats, reference: reference || null, note: note || null },
  };
}

// ---------- أكواد الدعوة ----------

/** الكود بيتخزن من غير شرطة وبيتعرض ABCD-EFGH */
export const normalizeInviteCode = (code) => String(code ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();

export function formatInviteCode(code) {
  const clean = normalizeInviteCode(code);
  return clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
}

/** رد admin_confirm_payment: { payment_id, codes, owner_seat_given, payer_joined } */
export function parseConfirmResult(data) {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  return {
    paymentId: d.payment_id ?? null,
    codes: extractCodes(d),
    ownerSeatGiven: d.owner_seat_given === true,
    payerJoined: d.payer_joined === true,
  };
}

/** سطور توضيح نتيجة تأكيد الدفع للأدمن (إيه اللي حصل بالظبط للمقاعد) */
export function paymentOutcomeLines(result) {
  const lines = [];
  if (result.payerJoined) lines.push('الطالب اتضاف للغرفة (من غير كود).');
  if (result.ownerSeatGiven) lines.push('مقعد صاحب الغرفة اتفعّل.');
  if (result.codes.length) lines.push(`اتصدر ${result.codes.length} ${result.codes.length === 1 ? 'كود' : 'أكواد'} للمقاعد الزيادة، ابعتها للدافع يوزعها على أصحابه.`);
  if (lines.length === 0) lines.push('الدفع اتسجّل، ومفيش انضمام ولا أكواد في الدفعة دي.');
  return lines;
}

/** الأكواد من رد admin_confirm_payment (`codes`) أو admin_reissue_code. بتتحمّل أشكال الرد المختلفة. */
export function extractCodes(result) {
  const list = Array.isArray(result) ? result : Array.isArray(result?.codes) ? result.codes : result?.code ? [result.code] : typeof result === 'string' ? [result] : [];
  return list
    .map((item) => (typeof item === 'string' ? item : item?.code))
    .map(normalizeInviteCode)
    .filter(Boolean);
}

// الصفوف هنا مُطبَّعة (normalizeCodeRow). الكود الملغي (revoked_at) مبيتقبلش في الانضمام فمبنعتبرهوش "غير مستخدم".
export const isCodeUsed = (row) => row.usedBy !== null && row.usedBy !== undefined;
export const isCodeRevoked = (row) => !!row.revokedAt;

export function filterCodes(rows, filter) {
  if (filter === 'used') return rows.filter(isCodeUsed);
  if (filter === 'unused') return rows.filter((r) => !isCodeUsed(r) && !isCodeRevoked(r));
  return rows;
}

// ---------- كل الغرف (admin_rooms_overview) ----------

const numberOrNull = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/** صف واحد من admin_rooms_overview (الأعمدة بالحرف زي العقد) بأسماء camelCase للواجهة */
export function normalizeOverviewRow(row) {
  const seatsPaid = numberOrNull(row.seats_paid);
  const seatsTotal = numberOrNull(row.seats_total);
  return {
    id: row.id ?? null,
    name: row.name ?? null,
    kind: row.kind ?? null,
    status: row.status ?? null,
    audience: row.audience ?? null,
    capacity: numberOrNull(row.capacity),
    minMembers: numberOrNull(row.min_members),
    price: row.price_total ?? null,
    seatPrice: null, // مش في admin_rooms_overview، بتتجاب من جدول rooms (roomsApi)
    rewardQuota: null,
    rewardUsed: null,
    sessionMaxMinutes: null,
    dailyTasksCount: null,
    ownerId: row.owner_id ?? null,
    ownerName: row.owner_name ?? null,
    activeMembers: numberOrNull(row.active_members),
    paidSeats: seatsPaid,
    totalSeats: seatsTotal,
    availableSeats: seatsPaid !== null && seatsTotal !== null ? Math.max(0, seatsTotal - seatsPaid) : null,
    endsAt: row.ends_at ?? null,
    createdAt: row.created_at ?? null,
  };
}

export function filterRooms(rooms, { status = 'all', kind = 'all', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  return rooms.filter(
    (r) =>
      (status === 'all' || r.status === status) &&
      (kind === 'all' || r.kind === kind) &&
      (!q || String(r.name || '').toLowerCase().includes(q))
  );
}

// ---------- باراميترات الدوال (RPC) ----------

export const ROOMS_RPC = {
  overview: 'admin_rooms_overview',
  review: 'admin_review_room_request',
  createPublic: 'admin_create_public_room',
  setStatus: 'admin_set_room_status',
  confirmPayment: 'admin_confirm_payment',
  reissueCode: 'admin_reissue_code',
};

// قبول: الباراميترات الاختيارية كلها بتتبعت. الرفض: p_room_id و p_approve و p_reject_reason بس (حسب العقد).
export const buildApproveParams = (roomId, v) => ({
  p_room_id: roomId,
  p_approve: true,
  p_price_total: v.total_price,
  p_capacity: v.capacity,
  p_duration_type: v.duration_type,
  p_period_days: v.period_days,
  p_ends_at: v.ends_on ? cairoEndOfDayIso(v.ends_on) : null,
});

export const buildRejectParams = (roomId, reason) => ({
  p_room_id: roomId,
  p_approve: false,
  p_reject_reason: reason,
});

// admin_create_public_room: p_seat_price اختياري في السيرفر لكن بنبعته دايمًا. أحد السعرين بس ممكن يكون null والسيرفر بيحسب التاني
export const buildCreatePublicParams = (v) => ({
  p_name: v.name,
  p_description: v.description,
  p_goal: v.goal,
  p_audience: v.audience,
  p_min_members: v.min_members,
  p_capacity: v.capacity,
  p_duration_type: v.duration_type,
  p_period_days: v.period_days,
  p_ends_at: v.ends_on ? cairoEndOfDayIso(v.ends_on) : null,
  p_price_total: v.total_price,
  p_seat_price: v.seat_price,
});

export const buildSetStatusParams = (roomId, status) => ({ p_room_id: roomId, p_status: status });

export const buildConfirmPaymentParams = (v) => ({
  p_room_id: v.room_id,
  p_payer_id: v.payer_id,
  p_amount: v.amount,
  p_seats: v.seats,
  p_external_ref: v.reference,
  p_note: v.note,
});

export const buildReissueParams = (codeId) => ({ p_code_id: codeId });

// ---------- مراقبة محاولات الأكواد الغلط ----------

/** تجميع محاولات الكود الغلط حسب الطالب، الأكتر محاولات الأول */
export function groupAttempts(rows) {
  const byUser = new Map();
  for (const row of rows) {
    const key = row.user_id;
    if (!key || row.success !== false) continue; // المحاولات الغلط بس
    const entry = byUser.get(key) || { userId: key, count: 0, last: null };
    entry.count += 1;
    if (!entry.last || (row.attempted_at && row.attempted_at > entry.last)) entry.last = row.attempted_at || entry.last;
    byUser.set(key, entry);
  }
  return [...byUser.values()].sort((a, b) => b.count - a.count || String(b.last).localeCompare(String(a.last)));
}

// ---------- صفوف الجداول (قراءة): الأعمدة بالحرف زي العقد ----------

export const normalizePayment = (row) => ({
  id: row.id ?? null,
  roomId: row.room_id ?? null,
  payerId: row.payer_id ?? null,
  amount: row.amount ?? null,
  seats: row.seats_count ?? null,
  reference: row.external_ref ?? null,
  note: row.note ?? null,
  confirmedBy: row.confirmed_by ?? null,
  confirmedAt: row.confirmed_at ?? null,
  provider: row.provider ?? null,
});

export const normalizeMember = (row) => ({
  id: `${row.room_id}:${row.user_id}`, // المفتاح الأساسي مركّب (room_id, user_id)
  userId: row.user_id ?? null,
  role: row.role ?? null,
  status: row.status ?? null,
  joinedAt: row.joined_at ?? null,
});

export const normalizeCodeRow = (row) => ({
  id: row.id ?? null,
  code: row.code ?? null,
  issuedTo: row.issued_to ?? null,
  usedBy: row.used_by ?? null,
  usedAt: row.used_at ?? null,
  revokedAt: row.revoked_at ?? null,
});

export const PROVIDER_LABELS = { manual: 'يدوي', google_play: 'جوجل بلاي' };
export const providerLabel = (value) => PROVIDER_LABELS[value] || value || '—';
