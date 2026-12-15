// مهام وجدول غرف المذاكرة (نقي، من غير React ولا Supabase). الأسماء بالحرف من supabase_rooms_v2_content.sql.
// الغرف العامة مالهاش صاحب، فالأدمن هو اللي بيدير مهامها وجدولها من اللوحة.
import { cairoLocalToIso, isoToCairoLocal } from './cairoTime.js';

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';

// ---------- الأنواع ----------

export const TASK_PRIORITIES = [
  { value: 'low', label: 'عادية' },
  { value: 'medium', label: 'متوسطة' },
  { value: 'high', label: 'عالية' },
];
export const priorityLabel = (v) => TASK_PRIORITIES.find((p) => p.value === v)?.label || v || '—';

export const TASK_STATUSES = [
  { value: 'not_started', label: 'لسه' },
  { value: 'in_progress', label: 'شغّال عليها' },
  { value: 'done', label: 'خلّصها' },
];
export const taskStatusLabel = (v) => TASK_STATUSES.find((s) => s.value === v)?.label || v || '—';

export const EVENT_KINDS = [
  { value: 'study', label: 'جلسة مذاكرة' },
  { value: 'deadline', label: 'موعد تسليم' },
  { value: 'exam', label: 'اختبار' },
  { value: 'review', label: 'مراجعة' },
  { value: 'other', label: 'حدث' },
];
export const eventKindLabel = (v) => EVENT_KINDS.find((k) => k.value === v)?.label || v || '—';

// الدوال بتشتغل للأدمن على الغرف دي بس، وغير كده بترمي NOT_ALLOWED
export const MANAGEABLE_STATUSES = ['forming', 'active', 'grace'];
export const canManageContent = (roomStatus) => MANAGEABLE_STATUSES.includes(roomStatus);

export const CONTENT_LIMITS = { titleMin: 2, titleMax: 100, descriptionMax: 500, subjectMax: 60 };

// ---------- المهام ----------

export const emptyTaskForm = () => ({ title: '', description: '', subject: '', priority: 'medium', due_at: '', for_all: true, assignee_ids: [] });

export const taskToForm = (task) => ({
  title: task.title || '',
  description: task.description || '',
  subject: task.subject || '',
  priority: task.priority || 'medium',
  due_at: isoToCairoLocal(task.due_at),
  for_all: task.for_all !== false,
  assignee_ids: (task.assignees || []).map((a) => a.user_id),
});

/** فحص نموذج المهمة بنفس قيود السيرفر. due_at بتوقيت القاهرة (datetime-local) */
export function validateTaskForm(form) {
  const title = (form.title || '').trim();
  if (title.length < CONTENT_LIMITS.titleMin || title.length > CONTENT_LIMITS.titleMax) {
    return { error: `عنوان المهمة لازم يكون من ${CONTENT_LIMITS.titleMin} لـ ${CONTENT_LIMITS.titleMax} حرف`, values: null };
  }
  const description = (form.description || '').trim();
  if (description.length > CONTENT_LIMITS.descriptionMax) return { error: `الوصف أقصاه ${CONTENT_LIMITS.descriptionMax} حرف`, values: null };
  const subject = (form.subject || '').trim();
  if (subject.length > CONTENT_LIMITS.subjectMax) return { error: `اسم المادة أقصاه ${CONTENT_LIMITS.subjectMax} حرف`, values: null };
  if (!TASK_PRIORITIES.some((p) => p.value === form.priority)) return { error: 'اختار الأولوية', values: null };

  let dueAt = null;
  if (!isBlank(form.due_at)) {
    dueAt = cairoLocalToIso(form.due_at);
    if (!dueAt) return { error: 'موعد المهمة مش صحيح', values: null };
  }

  const forAll = form.for_all !== false;
  const ids = [...new Set(form.assignee_ids || [])];
  if (!forAll && ids.length === 0) return { error: 'اختار عضو واحد على الأقل أو خلّي المهمة للكل', values: null };

  return {
    error: null,
    values: { title, description: description || null, subject: subject || null, priority: form.priority, due_at: dueAt, for_all: forAll, assignee_ids: forAll ? null : ids },
  };
}

export const buildCreateTaskParams = (roomId, v) => ({
  p_room_id: roomId,
  p_title: v.title,
  p_description: v.description,
  p_subject: v.subject,
  p_priority: v.priority,
  p_due_at: v.due_at,
  p_for_all: v.for_all,
  p_assignee_ids: v.assignee_ids,
});

export const buildUpdateTaskParams = (taskId, v) => ({
  p_task_id: taskId,
  p_title: v.title,
  p_description: v.description,
  p_subject: v.subject,
  p_priority: v.priority,
  p_due_at: v.due_at,
  p_for_all: v.for_all,
  p_assignee_ids: v.assignee_ids,
});

export const buildDeleteTaskParams = (taskId) => ({ p_task_id: taskId });

/** تقدم المهمة: كام مسؤول خلّصها من إجمالي المسؤولين */
export function taskProgress(task) {
  const list = Array.isArray(task.assignees) ? task.assignees : [];
  const done = list.filter((a) => a.status === 'done').length;
  return { done, total: list.length, percent: list.length ? Math.round((done / list.length) * 100) : null };
}

/** رد room_tasks_overview (مصفوفة jsonb) بعد تنضيفه. أي شكل تاني بيرجّع مصفوفة فاضية. */
export function normalizeTasks(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter((t) => t && t.id)
    .map((t) => ({
      id: t.id,
      title: t.title ?? '',
      description: t.description ?? null,
      subject: t.subject ?? null,
      priority: t.priority ?? 'medium',
      due_at: t.due_at ?? null,
      for_all: t.for_all !== false,
      created_at: t.created_at ?? null,
      assignees: Array.isArray(t.assignees) ? t.assignees : [],
    }));
}

/** رد room_members_list: الأعضاء النشطين بس (السيرفر بيشترط مسؤولين نشطين) */
export function activeMembers(data) {
  return (Array.isArray(data) ? data : []).filter((m) => m && m.user_id && m.status === 'active');
}

// ---------- الجدول (الأحداث) ----------

export const emptyEventForm = () => ({ kind: 'study', title: '', description: '', starts_at: '', ends_at: '', task_id: '' });

export const eventToForm = (event) => ({
  kind: event.kind || 'study',
  title: event.title || '',
  description: event.description || '',
  starts_at: isoToCairoLocal(event.starts_at),
  ends_at: isoToCairoLocal(event.ends_at),
  task_id: event.task_id || '',
});

/** فحص نموذج الحدث. `withTask` للإضافة بس (التعديل مفيهوش p_task_id) */
export function validateEventForm(form, { withTask = true } = {}) {
  if (!EVENT_KINDS.some((k) => k.value === form.kind)) return { error: 'اختار نوع الحدث', values: null };
  const title = (form.title || '').trim();
  if (title.length < CONTENT_LIMITS.titleMin || title.length > CONTENT_LIMITS.titleMax) {
    return { error: `عنوان الحدث لازم يكون من ${CONTENT_LIMITS.titleMin} لـ ${CONTENT_LIMITS.titleMax} حرف`, values: null };
  }
  const description = (form.description || '').trim();
  if (description.length > CONTENT_LIMITS.descriptionMax) return { error: `الوصف أقصاه ${CONTENT_LIMITS.descriptionMax} حرف`, values: null };

  if (isBlank(form.starts_at)) return { error: 'حدد ميعاد الحدث', values: null };
  const startsAt = cairoLocalToIso(form.starts_at);
  if (!startsAt) return { error: 'ميعاد الحدث مش صحيح', values: null };
  let endsAt = null;
  if (!isBlank(form.ends_at)) {
    endsAt = cairoLocalToIso(form.ends_at);
    if (!endsAt) return { error: 'وقت النهاية مش صحيح', values: null };
    if (endsAt < startsAt) return { error: 'وقت النهاية قبل وقت البداية', values: null };
  }

  const values = { kind: form.kind, title, description: description || null, starts_at: startsAt, ends_at: endsAt };
  if (withTask) values.task_id = isBlank(form.task_id) ? null : form.task_id;
  return { error: null, values };
}

// p_task_id اختياري في السيرفر (default null) لكن بنبعته دايمًا
export const buildCreateEventParams = (roomId, v) => ({
  p_room_id: roomId,
  p_kind: v.kind,
  p_title: v.title,
  p_description: v.description,
  p_starts_at: v.starts_at,
  p_ends_at: v.ends_at,
  p_task_id: v.task_id,
});

export const buildUpdateEventParams = (eventId, v) => ({
  p_event_id: eventId,
  p_kind: v.kind,
  p_title: v.title,
  p_description: v.description,
  p_starts_at: v.starts_at,
  p_ends_at: v.ends_at,
});

export const buildDeleteEventParams = (eventId) => ({ p_event_id: eventId });

// ---------- نسبة الإنجاز (get_room_overview) ----------

/** completion_percent من رد get_room_overview: رقم 0-100 أو null لو مفيش مهام */
export function completionPercent(data) {
  const n = data && typeof data === 'object' ? data.completion_percent : null;
  return n === null || n === undefined || Number.isNaN(Number(n)) ? null : Number(n);
}

export const completionLabel = (percent) => (percent === null ? '—' : `${percent}%`);

/**
 * رد get_room_overview كله في استدعاء واحد: نسبة الإنجاز (v2) + التحدي الشغّال و«تركيز لايف» (v5).
 * active_challenge: { id, title, unit, target, ends_at, total } أو null. focus_live: boolean.
 */
export function parseRoomOverview(data) {
  const d = data && typeof data === 'object' ? data : {};
  const ch = d.active_challenge && typeof d.active_challenge === 'object' ? d.active_challenge : null;
  return {
    completion: completionPercent(d),
    activeChallenge: ch ? { title: ch.title ?? '', unit: ch.unit ?? '', target: Number(ch.target) || 0, total: Number(ch.total) || 0 } : null,
    focusLive: d.focus_live === true,
  };
}

export const CONTENT_RPC = {
  tasksOverview: 'room_tasks_overview',
  createTask: 'room_create_task',
  updateTask: 'room_update_task',
  deleteTask: 'room_delete_task',
  membersList: 'room_members_list',
  createEvent: 'room_create_event',
  updateEvent: 'room_update_event',
  deleteEvent: 'room_delete_event',
  roomOverview: 'get_room_overview',
};
