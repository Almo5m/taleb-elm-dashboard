import test from 'node:test';
import assert from 'node:assert/strict';
import { cairoLocalToIso, dateToCairoLocal, isoToCairoLocal } from '../../src/lib/cairoTime.js';
import {
  CONTENT_RPC, activeMembers, buildCreateEventParams, buildCreateTaskParams, buildDeleteEventParams, buildDeleteTaskParams,
  buildUpdateEventParams, buildUpdateTaskParams, canManageContent, completionLabel, completionPercent, emptyEventForm, emptyTaskForm,
  eventKindLabel, eventToForm, normalizeTasks, parseRoomOverview, priorityLabel, taskProgress, taskStatusLabel, taskToForm, validateEventForm, validateTaskForm,
} from '../../src/lib/roomsContent.js';
import { LIMIT_FIELDS, limitsToForm, validateLimits } from '../../src/lib/rooms.js';

test('توقيت القاهرة: شتاء +٢ وصيف +٣ والذهاب والعودة', () => {
  assert.equal(cairoLocalToIso('2026-11-26T20:30'), '2026-11-26T18:30:00.000Z');
  assert.equal(cairoLocalToIso('2026-07-01T20:30'), '2026-07-01T17:30:00.000Z');
  assert.equal(isoToCairoLocal('2026-11-26T18:30:00.000Z'), '2026-11-26T20:30');
  assert.equal(isoToCairoLocal('2026-07-01T17:30:00Z'), '2026-07-01T20:30');
  for (const local of ['2026-01-15T00:00', '2026-06-30T23:59', '2026-11-26T12:05']) assert.equal(isoToCairoLocal(cairoLocalToIso(local)), local, local);
  assert.equal(dateToCairoLocal(new Date('2026-11-26T22:30:00Z')), '2026-11-27T00:30'); // بعد منتصف الليل في القاهرة
});

test('توقيت القاهرة: قيم غير صالحة', () => {
  for (const bad of ['', null, undefined, 'غدا', '2026-11-26', '2026-13-01T10:00', '2026-11-26 10:00', '2026-02-30T10:00']) {
    assert.equal(cairoLocalToIso(bad), null, String(bad));
  }
  assert.equal(isoToCairoLocal(null), '');
  assert.equal(isoToCairoLocal('x'), '');
});

test('الأسماء والتسميات', () => {
  assert.equal(priorityLabel('high'), 'عالية');
  assert.equal(priorityLabel('x'), 'x');
  assert.equal(taskStatusLabel('done'), 'خلّصها');
  assert.equal(eventKindLabel('exam'), 'اختبار');
  assert.equal(eventKindLabel(null), '—');
  assert.equal(canManageContent('forming'), true);
  assert.equal(canManageContent('grace'), true);
  for (const s of ['pending_approval', 'rejected', 'ended', 'suspended', 'closed']) assert.equal(canManageContent(s), false, s);
});

const goodTask = { ...emptyTaskForm(), title: 'حل واجب الفيزياء', subject: 'فيزياء', priority: 'high', due_at: '2026-12-01T18:00' };

test('مهمة: الحالة السليمة (للكل)', () => {
  const { error, values } = validateTaskForm(goodTask);
  assert.equal(error, null);
  assert.deepEqual(values, {
    title: 'حل واجب الفيزياء', description: null, subject: 'فيزياء', priority: 'high', due_at: '2026-12-01T16:00:00.000Z', for_all: true, assignee_ids: null,
  });
});

test('مهمة: مسؤولين محددين', () => {
  const ok = validateTaskForm({ ...goodTask, for_all: false, assignee_ids: ['u1', 'u2', 'u1'] });
  assert.equal(ok.error, null);
  assert.deepEqual(ok.values.assignee_ids, ['u1', 'u2']); // من غير تكرار
  assert.equal(ok.values.for_all, false);
  assert.match(validateTaskForm({ ...goodTask, for_all: false, assignee_ids: [] }).error, /عضو واحد على الأقل/);
  // لو للكل، المسؤولين بيتبعتوا null حتى لو فيه اختيارات قديمة في النموذج
  assert.equal(validateTaskForm({ ...goodTask, for_all: true, assignee_ids: ['u1'] }).values.assignee_ids, null);
});

test('مهمة: كل حد بيترفض', () => {
  const bad = (patch) => validateTaskForm({ ...goodTask, ...patch }).error;
  for (const v of ['', ' ', 'x']) assert.match(bad({ title: v }), /2 لـ 100/, JSON.stringify(v));
  assert.match(bad({ title: 'x'.repeat(101) }), /2 لـ 100/);
  assert.equal(bad({ title: 'xy' }), null);
  assert.equal(bad({ title: 'x'.repeat(100) }), null);
  assert.match(bad({ description: 'x'.repeat(501) }), /500/);
  assert.match(bad({ subject: 'x'.repeat(61) }), /60/);
  assert.equal(bad({ subject: 'x'.repeat(60) }), null);
  for (const v of ['', 'urgent']) assert.match(bad({ priority: v }), /الأولوية/, v);
  assert.match(bad({ due_at: 'غدا' }), /موعد/);
  assert.equal(bad({ due_at: '' }), null); // الموعد اختياري
  assert.equal(validateTaskForm({ ...goodTask, due_at: '' }).values.due_at, null);
});

test('مهمة: التحويل للنموذج والرجوع، والتقدم', () => {
  const task = normalizeTasks([{ id: 't1', title: 'م', priority: 'low', due_at: '2026-12-01T16:00:00Z', for_all: false, assignees: [{ user_id: 'u1', name: 'أ', status: 'done' }, { user_id: 'u2', name: 'ب', status: 'not_started' }] }])[0];
  const form = taskToForm(task);
  assert.equal(form.due_at, '2026-12-01T18:00');
  assert.deepEqual(form.assignee_ids, ['u1', 'u2']);
  assert.equal(form.for_all, false);
  assert.deepEqual(taskProgress(task), { done: 1, total: 2, percent: 50 });
  assert.deepEqual(taskProgress({ assignees: [] }), { done: 0, total: 0, percent: null });
  assert.deepEqual(taskProgress({}), { done: 0, total: 0, percent: null });
  assert.equal(taskToForm({ title: 't' }).due_at, '');
});

test('رد room_tasks_overview: تنضيف وأشكال غريبة', () => {
  assert.deepEqual(normalizeTasks(null), []);
  assert.deepEqual(normalizeTasks({}), []);
  assert.deepEqual(normalizeTasks([null, {}, { id: 'a' }]).map((t) => t.id), ['a']);
  const t = normalizeTasks([{ id: 'a', for_all: true }])[0];
  assert.deepEqual([t.title, t.priority, t.assignees], ['', 'medium', []]);
  assert.deepEqual(activeMembers([{ user_id: 'u', status: 'active' }, { user_id: 'v', status: 'awaiting_payment' }, null, { status: 'active' }]).map((m) => m.user_id), ['u']);
  assert.deepEqual(activeMembers(null), []);
});

test('باراميترات المهام', () => {
  const v = { title: 'ت', description: null, subject: null, priority: 'low', due_at: null, for_all: false, assignee_ids: ['u'] };
  assert.deepEqual(Object.keys(buildCreateTaskParams('r', v)), ['p_room_id', 'p_title', 'p_description', 'p_subject', 'p_priority', 'p_due_at', 'p_for_all', 'p_assignee_ids']);
  assert.deepEqual(Object.keys(buildUpdateTaskParams('t', v)), ['p_task_id', 'p_title', 'p_description', 'p_subject', 'p_priority', 'p_due_at', 'p_for_all', 'p_assignee_ids']);
  assert.deepEqual(buildDeleteTaskParams('t'), { p_task_id: 't' });
});

const goodEvent = { ...emptyEventForm(), title: 'جلسة مراجعة', starts_at: '2026-12-01T18:00', ends_at: '2026-12-01T20:00' };

test('حدث: الحالة السليمة', () => {
  const { error, values } = validateEventForm(goodEvent);
  assert.equal(error, null);
  assert.deepEqual(values, { kind: 'study', title: 'جلسة مراجعة', description: null, starts_at: '2026-12-01T16:00:00.000Z', ends_at: '2026-12-01T18:00:00.000Z', task_id: null });
  assert.equal(validateEventForm({ ...goodEvent, ends_at: '' }).values.ends_at, null);
  assert.equal(validateEventForm({ ...goodEvent, task_id: 't9' }).values.task_id, 't9');
  assert.equal('task_id' in validateEventForm(goodEvent, { withTask: false }).values, false); // التعديل من غير ربط
});

test('حدث: كل حد بيترفض', () => {
  const bad = (patch, opts) => validateEventForm({ ...goodEvent, ...patch }, opts).error;
  assert.match(bad({ kind: '' }), /نوع الحدث/);
  assert.match(bad({ kind: 'party' }), /نوع الحدث/);
  assert.match(bad({ title: 'x' }), /2 لـ 100/);
  assert.match(bad({ description: 'x'.repeat(501) }), /500/);
  assert.match(bad({ starts_at: '' }), /حدد ميعاد/);
  assert.match(bad({ starts_at: 'x' }), /مش صحيح/);
  assert.match(bad({ ends_at: 'x' }), /مش صحيح/);
  assert.match(bad({ ends_at: '2026-12-01T17:00' }), /قبل وقت البداية/);
  assert.equal(bad({ ends_at: '2026-12-01T18:00' }), null); // النهاية = البداية مسموحة (زي السيرفر)
});

test('حدث: التحويل للنموذج والباراميترات', () => {
  const form = eventToForm({ kind: 'exam', title: 'ت', starts_at: '2026-07-01T17:30:00Z', ends_at: null, task_id: 't1' });
  assert.deepEqual(form, { kind: 'exam', title: 'ت', description: '', starts_at: '2026-07-01T20:30', ends_at: '', task_id: 't1' });
  const v = { kind: 'study', title: 'ت', description: null, starts_at: 'a', ends_at: null, task_id: null };
  assert.deepEqual(Object.keys(buildCreateEventParams('r', v)), ['p_room_id', 'p_kind', 'p_title', 'p_description', 'p_starts_at', 'p_ends_at', 'p_task_id']);
  assert.deepEqual(Object.keys(buildUpdateEventParams('e', v)), ['p_event_id', 'p_kind', 'p_title', 'p_description', 'p_starts_at', 'p_ends_at']);
  assert.deepEqual(buildDeleteEventParams('e'), { p_event_id: 'e' });
});

test('نسبة الإنجاز', () => {
  assert.equal(completionPercent({ completion_percent: 40 }), 40);
  assert.equal(completionPercent({ completion_percent: '67' }), 67);
  assert.equal(completionPercent({ completion_percent: 0 }), 0);
  for (const v of [null, undefined, {}, { completion_percent: null }, { completion_percent: 'x' }]) assert.equal(completionPercent(v), null);
  assert.equal(completionLabel(40), '40%');
  assert.equal(completionLabel(0), '0%');
  assert.equal(completionLabel(null), '—');
  assert.equal(CONTENT_RPC.roomOverview, 'get_room_overview');
});

test('حدود المهام والأحداث في الإعدادات', () => {
  const keys = LIMIT_FIELDS.map((f) => f.key);
  assert.ok(keys.includes('max_tasks_per_room') && keys.includes('max_events_per_room'));
  const form = limitsToForm(null);
  assert.equal(form.max_tasks_per_room, '200');
  assert.equal(form.max_events_per_room, '200');
  assert.equal(limitsToForm({ max_tasks_per_room: 50 }).max_tasks_per_room, '50');
  assert.equal(validateLimits({ ...form, max_tasks_per_room: '0' }).error.includes('مهام'), true);
  assert.equal(validateLimits({ ...form, max_events_per_room: '300' }).value.max_events_per_room, 300);
});

test('get_room_overview كله: الإنجاز والتحدي الشغّال وتركيز لايف', () => {
  const full = parseRoomOverview({
    completion_percent: 40, tasks_total: 5, active_members: 4, focus_live: true,
    active_challenge: { id: 'c1', title: 'تحدي المحاضرات', unit: 'محاضرة', target: '100', ends_at: 't', total: '35' },
  });
  assert.deepEqual(full, { completion: 40, activeChallenge: { title: 'تحدي المحاضرات', unit: 'محاضرة', target: 100, total: 35 }, focusLive: true });
  // رد v2 القديم من غير الحقلين الجداد: مفيش تحدي ومفيش تركيز
  assert.deepEqual(parseRoomOverview({ completion_percent: null }), { completion: null, activeChallenge: null, focusLive: false });
  assert.equal(parseRoomOverview({ active_challenge: null }).activeChallenge, null);
  assert.equal(parseRoomOverview({ focus_live: 'true' }).focusLive, false); // boolean فعلي بس
  for (const bad of [null, undefined, 'x', 5, []]) assert.deepEqual(parseRoomOverview(bad), { completion: null, activeChallenge: null, focusLive: false }, String(bad));
});
