// منطق غرف المذاكرة (نقي، من غير React ولا Supabase) عشان يتختبر لوحده.
// الكتابة كلها عن طريق دوال RPC على السيرفر (الجداول عليها RLS للقراءة بس)، وأسماء الباراميترات كلها هنا في مكان واحد:
// لو اسم في ملف supabase_rooms_v1.sql طلع مختلف، بنعدّله هنا بس.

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

export const CATEGORIES = [
  { value: 'boys', label: 'أولاد' },
  { value: 'girls', label: 'بنات' },
  { value: 'mixed', label: 'مختلطة' },
];
export const categoryLabel = (value) => CATEGORIES.find((c) => c.value === value)?.label || value || '—';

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
const MEMBER_STATUSES = { active: 'نشط', pending_payment: 'بانتظار الدفع', left: 'غادر', removed: 'اتشال' };
export const memberRoleLabel = (value) => MEMBER_ROLES[value] || value || '—';
export const memberStatusLabel = (value) => MEMBER_STATUSES[value] || value || '—';

// ---------- أخطاء السيرفر ----------

/** الدوال الإدارية بترمي خطأ شكله `FORBIDDEN: نص عربي`. بنرجّع العلامة والنص الجاهز للعرض. */
export function parseRoomError(error) {
  const message = String(error?.message || '').trim();
  const match = message.match(/^([A-Z][A-Z_]+):\s*([\s\S]+)$/);
  if (match) return { tag: match[1], text: match[2].trim() };
  return { tag: null, text: message };
}

/** رسالة العرض: نص السيرفر لو جاي بعلامة، وإلا الرسالة الاحتياطية */
export const roomErrorText = (error, fallback) => {
  const { tag, text } = parseRoomError(error);
  return tag && text ? text : fallback;
};

/** الدالة مش موجودة على السيرفر (الملف لسه ماتشغّلش) */
export function isMissingFunction(error) {
  if (!error) return false;
  const text = `${error.code || ''} ${error.message || ''}`.toLowerCase();
  return error.code === 'PGRST202' || error.code === '42883' || text.includes('could not find the function');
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
];

export const CONTROL_MESSAGE_MAX = 200;
export const CONTROL_KEY = 'rooms_control';
export const LIMITS_KEY = 'rooms_limits';

/** الافتراضي لو الإعداد مش موجود: الغرف كلها متوقفة وباقي المستويات شغّالة (زي ما الـSQL بيسيبها) */
export const defaultControl = () => ({
  all: { enabled: false, message: '' },
  chat: { enabled: true, message: '' },
  new_joins: { enabled: true, message: '' },
  new_rooms: { enabled: true, message: '' },
});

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
];

export const LIMIT_MAX = 100000;

/** نموذج الحدود كنصوص: القيمة المحفوظة، وإلا الافتراضي */
export function limitsToForm(raw) {
  const form = {};
  for (const { key, default: fallback } of LIMIT_FIELDS) {
    const v = raw && raw[key];
    form[key] = String(Number.isInteger(v) && v > 0 ? v : fallback);
  }
  return form;
}

export function validateLimits(form) {
  const value = {};
  for (const { key, label } of LIMIT_FIELDS) {
    const n = toInt(form[key] ?? '');
    if (!Number.isInteger(n) || n < 1 || n > LIMIT_MAX) {
      return { error: `"${label}" لازم يكون رقم صحيح موجب (من 1 لـ ${LIMIT_MAX})`, value: null };
    }
    value[key] = n;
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
  return changes;
}

// ---------- مدة الغرفة (مشتركة بين قبول الطلب والغرفة العامة) ----------

export const emptyDuration = () => ({ duration_type: 'fixed', cycle_days: '', ends_on: '' });

/** فحص المدة. بيرجّع { error, values: { duration_type, cycle_days, ends_on } } */
export function validateDuration(form, { now = Date.now() } = {}) {
  const type = form.duration_type;
  if (!DURATION_TYPES.some((d) => d.value === type)) return { error: 'اختار نوع المدة (مؤقتة أو مستمرة)', values: null };

  let cycle = null;
  if (!isBlank(form.cycle_days)) {
    cycle = toInt(form.cycle_days);
    if (!Number.isInteger(cycle) || cycle < 1 || cycle > DAYS_MAX) {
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

  return { error: null, values: { duration_type: type, cycle_days: cycle, ends_on: endsOn } };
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
  if (Number.isNaN(price) || price <= 0 || price > MONEY_MAX) {
    return { error: 'السعر لازم يكون رقم أكبر من صفر (لحد خانتين عشرية)', values: null };
  }
  const capacity = toInt(form.capacity ?? '');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > COUNT_MAX) {
    return { error: `السعة لازم تكون رقم صحيح من 1 لـ ${COUNT_MAX}`, values: null };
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

export const PUBLIC_ROOM_LIMITS = { nameMax: 80, descriptionMax: 500, goalMax: 200 };

export const emptyPublicRoomForm = () => ({
  name: '', description: '', goal: '', category: '', min_members: '', capacity: '', total_price: '', ...emptyDuration(),
});

export function validatePublicRoomForm(form, { now } = {}) {
  const name = (form.name || '').trim();
  if (!name) return { error: 'اسم الغرفة مطلوب', values: null };
  if (name.length > PUBLIC_ROOM_LIMITS.nameMax) return { error: `الاسم أقصاه ${PUBLIC_ROOM_LIMITS.nameMax} حرف`, values: null };

  const description = (form.description || '').trim();
  if (description.length > PUBLIC_ROOM_LIMITS.descriptionMax) return { error: `الوصف أقصاه ${PUBLIC_ROOM_LIMITS.descriptionMax} حرف`, values: null };
  const goal = (form.goal || '').trim();
  if (goal.length > PUBLIC_ROOM_LIMITS.goalMax) return { error: `الهدف أقصاه ${PUBLIC_ROOM_LIMITS.goalMax} حرف`, values: null };

  if (!CATEGORIES.some((c) => c.value === form.category)) return { error: 'اختار فئة الغرفة (أولاد أو بنات أو مختلطة)', values: null };

  const min = toInt(form.min_members ?? '');
  if (!Number.isInteger(min) || min < 1 || min > COUNT_MAX) return { error: 'الحد الأدنى للأعضاء لازم يكون رقم صحيح موجب', values: null };
  const capacity = toInt(form.capacity ?? '');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > COUNT_MAX) return { error: 'السعة القصوى لازم تكون رقم صحيح موجب', values: null };
  if (min > capacity) return { error: 'الحد الأدنى للأعضاء لازم يكون أقل من أو يساوي السعة القصوى', values: null };

  if (isBlank(form.total_price)) return { error: 'السعر الإجمالي مطلوب', values: null };
  const price = toMoney(form.total_price);
  if (Number.isNaN(price) || price <= 0 || price > MONEY_MAX) return { error: 'السعر لازم يكون رقم أكبر من صفر (لحد خانتين عشرية)', values: null };

  const duration = validateDuration(form, { now });
  if (duration.error) return { error: duration.error, values: null };

  return {
    error: null,
    values: { name, description: description || null, goal: goal || null, category: form.category, min_members: min, capacity, total_price: price, ...duration.values },
  };
}

// ---------- تأكيد دفع ----------

export const PAYMENT_LIMITS = { referenceMax: 100, noteMax: 300 };

export const emptyPaymentForm = () => ({ room_id: '', payer: null, amount: '', seats: '1', reference: '', note: '' });

export function validatePaymentForm(form) {
  if (!form.room_id) return { error: 'اختار الغرفة', values: null };
  if (!form.payer?.id) return { error: 'اختار الدافع', values: null };
  if (isBlank(form.amount)) return { error: 'المبلغ مطلوب', values: null };
  const amount = toMoney(form.amount);
  if (Number.isNaN(amount) || amount <= 0 || amount > MONEY_MAX) return { error: 'المبلغ لازم يكون رقم أكبر من صفر (لحد خانتين عشرية)', values: null };
  const seats = toInt(form.seats ?? '');
  if (!Number.isInteger(seats) || seats < 1 || seats > COUNT_MAX) return { error: 'عدد المقاعد لازم يكون رقم صحيح موجب', values: null };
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

/** الأكواد من رد admin_confirm_payment (`codes`) أو admin_reissue_code. بتتحمّل أشكال الرد المختلفة. */
export function extractCodes(result) {
  const list = Array.isArray(result) ? result : Array.isArray(result?.codes) ? result.codes : result?.code ? [result.code] : typeof result === 'string' ? [result] : [];
  return list
    .map((item) => (typeof item === 'string' ? item : item?.code))
    .map(normalizeInviteCode)
    .filter(Boolean);
}

export const isCodeUsed = (row) => row.usedBy !== null && row.usedBy !== undefined; // صف مُطبَّع (normalizeCodeRow)

export function filterCodes(rows, filter) {
  if (filter === 'used') return rows.filter(isCodeUsed);
  if (filter === 'unused') return rows.filter((r) => !isCodeUsed(r));
  return rows;
}

// ---------- كل الغرف (admin_rooms_overview) ----------

const pick = (row, keys) => {
  for (const key of keys) if (row[key] !== undefined && row[key] !== null) return row[key];
  return null;
};

/** صف واحد من admin_rooms_overview بأسماء ثابتة، عشان الواجهة ماتتأثرش لو الدالة سمّت عمود بشكل تاني */
export function normalizeOverviewRow(row) {
  return {
    id: pick(row, ['id', 'room_id']),
    name: pick(row, ['name', 'room_name']),
    kind: pick(row, ['kind']),
    status: pick(row, ['status']),
    category: pick(row, ['category']),
    capacity: pick(row, ['capacity']),
    activeMembers: pick(row, ['active_members', 'active_member_count', 'members_active']),
    paidSeats: pick(row, ['paid_seats', 'seats_paid']),
    totalSeats: pick(row, ['total_seats', 'seats_total', 'capacity']),
    price: pick(row, ['total_price', 'price_egp', 'price']),
    ownerName: pick(row, ['owner_name', 'owner']),
    endsAt: pick(row, ['ends_at', 'end_date', 'ends_on']),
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

export const buildApproveParams = (roomId, v) => ({
  p_room_id: roomId,
  p_approve: true,
  p_total_price: v.total_price,
  p_capacity: v.capacity,
  p_duration_type: v.duration_type,
  p_cycle_days: v.cycle_days,
  p_ends_on: v.ends_on,
  p_reject_reason: null,
});

export const buildRejectParams = (roomId, reason) => ({
  p_room_id: roomId,
  p_approve: false,
  p_total_price: null,
  p_capacity: null,
  p_duration_type: null,
  p_cycle_days: null,
  p_ends_on: null,
  p_reject_reason: reason,
});

export const buildCreatePublicParams = (v) => ({
  p_name: v.name,
  p_description: v.description,
  p_goal: v.goal,
  p_category: v.category,
  p_min_members: v.min_members,
  p_capacity: v.capacity,
  p_duration_type: v.duration_type,
  p_cycle_days: v.cycle_days,
  p_ends_on: v.ends_on,
  p_total_price: v.total_price,
});

export const buildSetStatusParams = (roomId, status) => ({ p_room_id: roomId, p_status: status });

export const buildConfirmPaymentParams = (v) => ({
  p_room_id: v.room_id,
  p_payer_id: v.payer_id,
  p_amount: v.amount,
  p_seats: v.seats,
  p_reference: v.reference,
  p_note: v.note,
});

export const buildReissueParams = (code) => ({ p_code: normalizeInviteCode(code) });

// ---------- مراقبة محاولات الأكواد الغلط ----------

/** تجميع محاولات الكود حسب الطالب، الأكتر محاولات الأول */
export function groupAttempts(rows) {
  const byUser = new Map();
  for (const row of rows) {
    const key = row.user_id;
    if (!key) continue;
    const entry = byUser.get(key) || { userId: key, count: 0, last: null };
    entry.count += 1;
    if (!entry.last || (row.created_at && row.created_at > entry.last)) entry.last = row.created_at || entry.last;
    byUser.set(key, entry);
  }
  return [...byUser.values()].sort((a, b) => b.count - a.count || String(b.last).localeCompare(String(a.last)));
}

// ---------- صفوف الجداول (قراءة) بأسماء ثابتة ----------

export const normalizePayment = (row) => ({
  id: pick(row, ['id']),
  roomId: pick(row, ['room_id']),
  payerId: pick(row, ['payer_id', 'user_id']),
  amount: pick(row, ['amount', 'amount_egp']),
  seats: pick(row, ['seats', 'seat_count']),
  reference: pick(row, ['reference', 'reference_no']),
  note: pick(row, ['note']),
  confirmedBy: pick(row, ['confirmed_by']),
  confirmedAt: pick(row, ['confirmed_at', 'created_at']),
  provider: pick(row, ['provider']),
});

export const normalizeMember = (row) => ({
  id: pick(row, ['id']) ?? `${row.room_id}:${row.user_id}`,
  userId: pick(row, ['user_id']),
  role: pick(row, ['role']),
  status: pick(row, ['status']),
  joinedAt: pick(row, ['joined_at', 'created_at']),
});

export const normalizeCodeRow = (row) => ({
  key: pick(row, ['id']) ?? row.code,
  code: pick(row, ['code']),
  issuedTo: pick(row, ['issued_to']),
  usedBy: pick(row, ['used_by']),
  usedAt: pick(row, ['used_at']),
});

export const PROVIDER_LABELS = { manual: 'يدوي', google_play: 'جوجل بلاي' };
export const providerLabel = (value) => PROVIDER_LABELS[value] || value || '—';
