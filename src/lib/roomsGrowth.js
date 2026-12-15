// تحديث ٥ (supabase_rooms_v6_growth.sql): التجارب المجانية، مكافآت الانتظام، الدعوات، الاستخدام المجاني.
// وإعداد الحضور اليومي rooms_presence من تحديث ٧ (supabase_rooms_v7_today.sql).
// نقي، من غير React ولا Supabase. الأسماء من DASHBOARD_TODO (ملف v6 نفسه لسه ماوصلش، واختبار العقد بيتفعّل أول ما يتنسخ في sql/).
// كل المسارات المجانية بسقف مشترك لكل طالب وسقف على التكلفة، فالأرقام هنا حساسة ومبتتحفظش من غير تحقق.

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
const toInt = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN);

export const GROWTH_RPC = {
  createTrial: 'admin_create_trial_room',
  topConsistent: 'admin_top_consistent_students',
  setAccess: 'admin_set_rooms_access',
  grantInvites: 'admin_grant_invites',
};

// ---------- إعدادات app_settings ----------
// type: int = رقم صحيح موجب، bool = true/false، enum = اختيار. المفاتيح وافتراضياتها من الـTODO.

export const ACCESS_MODES = [
  { value: 'open', label: 'مفتوح لكل الطلاب' },
  { value: 'invite_only', label: 'بالدعوة فقط' },
];
export const accessModeLabel = (v) => ACCESS_MODES.find((m) => m.value === v)?.label || v || '—';

export const GROWTH_SETTINGS = {
  rooms_trial: {
    title: 'التجارب المجانية',
    fields: [{ key: 'max_per_student', label: 'فرص التجربة لكل طالب', type: 'int', default: 1 }],
  },
  rooms_rewards: {
    title: 'مكافآت الانتظام (تذاكر غرف مجانية)',
    fields: [
      { key: 'enabled', label: 'مكافآت الانتظام شغّالة', type: 'bool', default: false },
      { key: 'days_required', label: 'أيام المذاكرة المطلوبة', type: 'int', default: 12 },
      { key: 'window_days', label: 'نافذة الحساب (بالأيام)', type: 'int', default: 30 },
      { key: 'min_minutes_per_day', label: 'أقل دقايق في اليوم عشان يتحسب', type: 'int', default: 20 },
      { key: 'pass_validity_days', label: 'صلاحية التذكرة (بالأيام)', type: 'int', default: 30 },
      { key: 'max_passes_per_month', label: 'أقصى تذاكر للطالب في الشهر', type: 'int', default: 1 },
    ],
  },
  rooms_access: {
    title: 'الوصول لغرف المذاكرة',
    fields: [{ key: 'mode', label: 'الوضع', type: 'enum', options: ACCESS_MODES, default: 'open' }],
  },
  rooms_presence: {
    title: 'الحضور اليومي («مين ذاكر النهاردة» وسلسلة الغرفة)',
    fields: [
      { key: 'enabled', label: 'عرض الحضور وسلسلة الغرفة شغّال', type: 'bool', default: true },
      { key: 'min_minutes', label: 'أقل دقايق مذاكرة في اليوم عشان الطالب يتحسب «ذاكر النهاردة»', type: 'int', default: 10 },
      { key: 'group_day_min_members', label: 'أقل عدد أعضاء لازم يذاكروا عشان اليوم يتحسب في سلسلة الغرفة', type: 'int', default: 2 },
    ],
  },
  rooms_study: {
    title: 'جلسات المذاكرة',
    fields: [
      { key: 'beat_max_gap_seconds', label: 'أقصى فجوة بين نبضتين تتحسب مذاكرة (ثانية)', type: 'int', default: 150 },
      { key: 'recent_seconds', label: 'العضو يتعد «شغّال دلوقتي» لو آخر نبضة من (ثانية)', type: 'int', default: 150 },
      { key: 'idle_close_minutes', label: 'قفل الجلسة بعد خمول (دقيقة)', type: 'int', default: 30 },
      { key: 'max_sessions_per_day', label: 'أقصى جلسات للغرفة في اليوم', type: 'int', default: 6 },
      { key: 'board_limit', label: 'عدد الأعضاء في لوحة الجلسة', type: 'int', default: 50 },
    ],
  },
  rooms_awards: {
    title: 'مكافآت الغرف الأسبوعية',
    fields: [
      { key: 'min_members', label: 'أقل عدد أعضاء في الغرفة عشان تتوزع مكافآت', type: 'int', default: 3 },
      { key: 'weeks_back', label: 'عدد الأسابيع اللي بيرجع لها التوزيع', type: 'int', default: 4 },
      { key: 'min_study_minutes', label: 'أقل دقايق مذاكرة في الأسبوع', type: 'int', default: 60 },
      { key: 'consistent_day_minutes', label: 'أقل دقايق في اليوم عشان يتحسب يوم منتظم', type: 'int', default: 30 },
      { key: 'min_consistent_days', label: 'أقل أيام منتظمة في الأسبوع', type: 'int', default: 3 },
      { key: 'min_tasks_done', label: 'أقل مهام منجزة في الأسبوع', type: 'int', default: 5 },
      { key: 'streak_day_minutes', label: 'أقل دقايق في اليوم عشان تكمل سلسلة الأيام', type: 'int', default: 10 },
    ],
  },
  rooms_invites: {
    title: 'الدعوات',
    fields: [
      { key: 'codes_per_member', label: 'أكواد الدعوة لكل عضو', type: 'int', default: 3 },
      { key: 'activation_days', label: 'أيام المذاكرة اللي بيتفعّل بيها المدعو', type: 'int', default: 3 },
      { key: 'max_bonus_codes', label: 'أقصى أكواد بونص لصاحب الدعوة', type: 'int', default: 5 },
    ],
  },
};

export const GROWTH_INT_MAX = 100000;

/** نموذج الإعداد: القيمة المحفوظة وإلا الافتراضي. int كنص، bool كـboolean، enum كنص. */
export function settingToForm(key, raw) {
  const form = {};
  for (const f of GROWTH_SETTINGS[key].fields) {
    const v = raw && typeof raw === 'object' ? raw[f.key] : undefined;
    if (f.type === 'int') form[f.key] = String(Number.isInteger(v) && v > 0 ? v : f.default);
    else if (f.type === 'bool') form[f.key] = typeof v === 'boolean' ? v : f.default;
    else form[f.key] = f.options.some((o) => o.value === v) ? v : f.default;
  }
  return form;
}

export function validateSetting(key, form) {
  const value = {};
  for (const f of GROWTH_SETTINGS[key].fields) {
    if (f.type === 'int') {
      const n = toInt(form[f.key] ?? '');
      if (!Number.isInteger(n) || n < 1 || n > GROWTH_INT_MAX) return { error: `"${f.label}" لازم يكون رقم صحيح موجب (من 1 لـ ${GROWTH_INT_MAX})`, value: null };
      value[f.key] = n;
    } else if (f.type === 'bool') {
      value[f.key] = form[f.key] === true;
    } else {
      if (!f.options.some((o) => o.value === form[f.key])) return { error: `اختار "${f.label}"`, value: null };
      value[f.key] = form[f.key];
    }
  }
  // مش منطقي تطلب أيام مذاكرة أكتر من النافذة اللي بتتحسب فيها
  if (key === 'rooms_rewards' && value.days_required > value.window_days) {
    return { error: 'أيام المذاكرة المطلوبة لازم تكون أقل من أو تساوي نافذة الحساب', value: null };
  }
  return { error: null, value };
}

/** القيمة اللي بتتكتب: بنحتفظ بأي حقول زيادة في القيمة القديمة */
export const settingToValue = (value, existing) => ({ ...(existing && typeof existing === 'object' ? existing : {}), ...value });

export function settingChanges(key, beforeForm, afterValue) {
  const changes = {};
  for (const f of GROWTH_SETTINGS[key].fields) {
    const before = f.type === 'int' ? Number(beforeForm[f.key]) : beforeForm[f.key];
    if (before !== afterValue[f.key]) {
      const show = (v) => (f.type === 'bool' ? (v ? 'شغّال' : 'متوقف') : f.type === 'enum' ? accessModeLabel(v) : v);
      changes[f.label] = { from: show(before), to: show(afterValue[f.key]) };
    }
  }
  return changes;
}

// ---------- غرفة تجربة مجانية (الأدمن بس) ----------

export const TRIAL_LIMITS = { nameMin: 2, nameMax: 60, descriptionMax: 500, goalMax: 300, daysMin: 1, daysMax: 60 };

export const emptyTrialForm = () => ({ name: '', description: '', goal: '', audience: '', min_members: '', capacity: '', duration_days: '' });

export function validateTrialForm(form) {
  const name = (form.name || '').trim();
  if (name.length < TRIAL_LIMITS.nameMin || name.length > TRIAL_LIMITS.nameMax) {
    return { error: `الاسم لازم يكون من ${TRIAL_LIMITS.nameMin} لـ ${TRIAL_LIMITS.nameMax} حرف`, values: null };
  }
  const description = (form.description || '').trim();
  if (description.length > TRIAL_LIMITS.descriptionMax) return { error: `الوصف أقصاه ${TRIAL_LIMITS.descriptionMax} حرف`, values: null };
  const goal = (form.goal || '').trim();
  if (goal.length > TRIAL_LIMITS.goalMax) return { error: `الهدف أقصاه ${TRIAL_LIMITS.goalMax} حرف`, values: null };
  if (!['boys', 'girls', 'mixed'].includes(form.audience)) return { error: 'اختار فئة الغرفة (أولاد أو بنات أو مختلطة)', values: null };
  const min = toInt(form.min_members ?? '');
  if (!Number.isInteger(min) || min < 1) return { error: 'الحد الأدنى للأعضاء لازم يكون رقم صحيح موجب', values: null };
  const capacity = toInt(form.capacity ?? '');
  if (!Number.isInteger(capacity) || capacity < 2) return { error: 'السعة لازم تكون رقم صحيح (٢ على الأقل)', values: null };
  if (min > capacity) return { error: 'الحد الأدنى للأعضاء لازم يكون أقل من أو يساوي السعة', values: null };
  const days = toInt(form.duration_days ?? '');
  if (!Number.isInteger(days) || days < TRIAL_LIMITS.daysMin || days > TRIAL_LIMITS.daysMax) {
    return { error: `مدة التجربة لازم تكون من ${TRIAL_LIMITS.daysMin} لـ ${TRIAL_LIMITS.daysMax} يوم`, values: null };
  }
  return { error: null, values: { name, description: description || null, goal: goal || null, audience: form.audience, min_members: min, capacity, duration_days: days } };
}

export const buildCreateTrialParams = (v) => ({
  p_name: v.name,
  p_description: v.description,
  p_goal: v.goal,
  p_audience: v.audience,
  p_min_members: v.min_members,
  p_capacity: v.capacity,
  p_duration_days: v.duration_days,
});

// ---------- مقاعد المكافآت (rooms.reward_seat_quota، تعديل مباشر بصلاحية الأدمن) ----------

/** عدد مقاعد المكافآت: صفر = الغرفة مش مؤهلة. مينفعش يزيد عن سعة الغرفة لو معروفة. */
export function validateRewardQuota(input, { capacity = null } = {}) {
  if (isBlank(input)) return { error: 'اكتب عدد المقاعد (٠ = الغرفة مش مؤهلة)', value: null };
  const n = toInt(input);
  if (!Number.isInteger(n) || n < 0 || n > GROWTH_INT_MAX) return { error: 'العدد لازم يكون رقم صحيح من 0', value: null };
  if (Number.isInteger(capacity) && n > capacity) return { error: `مقاعد المكافآت لازم تكون أقل من أو تساوي سعة الغرفة (${capacity})`, value: null };
  return { error: null, value: n };
}

export const rewardQuotaLabel = (quota, used) => (!quota ? 'الغرفة مش مؤهلة لمقاعد المكافآت' : `${used ?? 0} مستخدم من ${quota}`);

// ---------- أكتر الطلاب انتظامًا + الوصول + الدعوات الزيادة ----------

export const TOP_STUDENTS_DEFAULTS = { days: 30, limit: 50 };

export function validateTopStudentsQuery(form) {
  const days = isBlank(form.days) ? TOP_STUDENTS_DEFAULTS.days : toInt(form.days);
  const limit = isBlank(form.limit) ? TOP_STUDENTS_DEFAULTS.limit : toInt(form.limit);
  if (!Number.isInteger(days) || days < 1 || days > 365) return { error: 'عدد الأيام لازم يكون من 1 لـ 365', values: null };
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) return { error: 'عدد الطلاب لازم يكون من 1 لـ 500', values: null };
  return { error: null, values: { days, limit } };
}

export const buildTopStudentsParams = (v) => ({ p_days: v.days, p_limit: v.limit });
export const buildSetAccessParams = (userId, grant) => ({ p_user_id: userId, p_grant: !!grant });

export const INVITE_GRANT_MAX = 20;
export function validateInviteGrant(count) {
  const n = toInt(count ?? '');
  if (!Number.isInteger(n) || n < 1 || n > INVITE_GRANT_MAX) return { error: `عدد الأكواد لازم يكون من 1 لـ ${INVITE_GRANT_MAX}`, count: null };
  return { error: null, count: n };
}
export const buildGrantInvitesParams = (userId, count) => ({ p_user_id: userId, p_count: count });

export function normalizeTopStudent(row) {
  return {
    userId: row.user_id ?? null,
    name: row.name ?? null,
    studyDays: Number(row.study_days ?? 0),
    totalMinutes: Number(row.total_minutes ?? 0),
    hasAccess: row.has_access === true,
  };
}

// ---------- شجرة الدعوات وإشارات الإساءة (مؤشرات للمراجعة مش إدانة) ----------

export const FAST_USE_MINUTES = 10; // كود اتستخدم خلال ١٠ دقايق من إنشائه = مشبوه
export const HEAVY_INVITER_MIN = 5; // حساب دعا ٥ أو أكتر = للمراجعة

/** صفوف room_access (user_id, via, invited_by, granted_at, revoked_at) كشجرة: الجذور (بدعوة الأدمن أو من غير داعي) ثم المدعوين تحتهم */
export function buildInviteTree(accessRows) {
  const rows = accessRows || [];
  const ids = new Set(rows.map((r) => r.user_id));
  const children = new Map();
  for (const r of rows) {
    if (r.invited_by && ids.has(r.invited_by) && r.invited_by !== r.user_id) {
      if (!children.has(r.invited_by)) children.set(r.invited_by, []);
      children.get(r.invited_by).push(r);
    }
  }
  const byDate = (a, b) => String(a.granted_at).localeCompare(String(b.granted_at));
  const roots = rows.filter((r) => !(r.invited_by && ids.has(r.invited_by) && r.invited_by !== r.user_id)).sort(byDate);
  const out = [];
  const seen = new Set();
  const walk = (row, depth) => {
    if (seen.has(row.user_id)) return; // حماية من أي دايرة في البيانات
    seen.add(row.user_id);
    out.push({ row, depth, children: (children.get(row.user_id) || []).length });
    for (const child of (children.get(row.user_id) || []).sort(byDate)) walk(child, depth + 1);
  };
  roots.forEach((r) => walk(r, 0));
  return out;
}

export function inviteStats(inviteRows) {
  const rows = inviteRows || [];
  const used = rows.filter((r) => r.used_by).length;
  return { total: rows.length, used, unused: rows.length - used };
}

/** أكواد اتستخدمت بسرعة بعد إنشائها */
export function fastUsedInvites(inviteRows, minutes = FAST_USE_MINUTES) {
  return (inviteRows || []).filter((r) => {
    if (!r.used_at || !r.created_at) return false;
    const gap = new Date(r.used_at).getTime() - new Date(r.created_at).getTime();
    return gap >= 0 && gap < minutes * 60 * 1000;
  });
}

/** الحسابات اللي دعت كتير (عدد المدعوين من room_access) */
export function heavyInviters(accessRows, min = HEAVY_INVITER_MIN) {
  const counts = new Map();
  for (const r of accessRows || []) if (r.invited_by) counts.set(r.invited_by, (counts.get(r.invited_by) || 0) + 1);
  return [...counts.entries()].filter(([, n]) => n >= min).map(([userId, count]) => ({ userId, count })).sort((a, b) => b.count - a.count);
}

export const isAccessActive = (row) => !row.revoked_at;

// ---------- استخدام التجارب والتذاكر والمجاني ----------

/** استخدام التجارب (بيتعد وقت الانضمام): كام فرصة لكل طالب، وكام تجربة لكل غرفة */
export function trialUsage(trials) {
  const byUser = new Map();
  const byRoom = new Map();
  for (const t of trials || []) {
    byUser.set(t.user_id, (byUser.get(t.user_id) || 0) + 1);
    byRoom.set(t.room_id, (byRoom.get(t.room_id) || 0) + 1);
  }
  const rank = (m, key) => [...m.entries()].map(([id, count]) => ({ [key]: id, count })).sort((a, b) => b.count - a.count);
  return { total: (trials || []).length, students: rank(byUser, 'userId'), rooms: rank(byRoom, 'roomId') };
}

/** تذاكر المكافآت: مصدّرة، مستخدمة، منتهية (من غير استخدام)، وسارية */
export function passStats(passes, now = Date.now()) {
  const rows = passes || [];
  const used = rows.filter((p) => p.used_at).length;
  const expired = rows.filter((p) => !p.used_at && p.expires_at && new Date(p.expires_at).getTime() <= now).length;
  return { issued: rows.length, used, expired, active: rows.length - used - expired };
}

export const FREE_USAGE_STATUSES = ['forming', 'active', 'grace'];

/**
 * الاستخدام المجاني الفعلي: أعضاء نشطين مقعدهم مستخدم من غير دفعة (room_seats.payment_id فاضي وحالته used)
 * في غرف forming/active/grace. freeSeats = صفوف المقاعد دي، roomStatus = { roomId: status }.
 */
export function freeUsageCount(freeSeats, roomStatus) {
  return (freeSeats || []).filter((s) => FREE_USAGE_STATUSES.includes(roomStatus[s.room_id])).length;
}
