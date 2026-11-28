// يطابق استدعاءات الواجهة على ملف الـSQL نفسه (sql/supabase_rooms_v1.sql): أسماء الدوال والباراميترات والأعمدة.
// PostgREST بيرفض الاستدعاء لو اسم باراميتر واحد مختلف (PGRST202)، فالاختبار ده بيمسك الغلط قبل النشر.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTENT_RPC, buildCreateEventParams, buildCreateTaskParams, buildDeleteEventParams, buildDeleteTaskParams, buildUpdateEventParams, buildUpdateTaskParams,
} from '../../src/lib/roomsContent.js';
import { LIMIT_FIELDS } from '../../src/lib/rooms.js';
import {
  BANNED_WORDS_KEY, MODERATION_RPC, REPORT_CATEGORIES, SANCTION_LEVELS, buildAnnouncementParams, buildApplySanctionParams, buildDecideRemovalParams,
  buildDecideReviewParams, buildDeleteMessageParams, buildPinParams, buildResolveReportParams, buildRevokeSanctionParams,
} from '../../src/lib/roomsModeration.js';
import {
  ROOMS_RPC, buildApproveParams, buildConfirmPaymentParams, buildCreatePublicParams, buildReissueParams, buildRejectParams,
  buildSetStatusParams, normalizeCodeRow, normalizeMember, normalizeOverviewRow, normalizePayment,
} from '../../src/lib/rooms.js';

// v1 ثم v1b ثم v2 ثم v3 ثم v4: v1b بيعيد تعريف دوال (زي admin_create_public_room) فالتعريف الأخير هو اللي شغّال على السيرفر
const read = (name) => readFileSync(new URL(`../../sql/${name}`, import.meta.url), 'utf8');
const sql = `${read('supabase_rooms_v1.sql')}\n${read('supabase_rooms_v1b_catalog.sql')}\n${read('supabase_rooms_v2_content.sql')}\n${read('supabase_rooms_v3_chat.sql')}\n${read('supabase_rooms_v4_notifications.sql')}`;

/** أسماء باراميترات الدالة من تعريفها في الـSQL */
function sqlParams(fn) {
  const all = [...sql.matchAll(new RegExp(`create or replace function public\\.${fn}\\(([\\s\\S]*?)\\)\\s*(?:returns|\\n)`, 'g'))];
  assert.ok(all.length, `الدالة ${fn} مش موجودة في الـSQL`);
  const m = all[all.length - 1];
  return m[1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
}

/** أعمدة جدول من تعريفه في الـSQL */
function sqlColumns(table) {
  const m = sql.match(new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`));
  assert.ok(m, `الجدول ${table} مش موجود في الـSQL`);
  return m[1].split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z_]+$/.test(w) && !['primary', 'unique', 'check'].includes(w));
}

test('v1b: رد تأكيد الدفع فيه payer_joined، والتوقيع القديم لإنشاء غرفة عامة اتشال', () => {
  assert.ok(sql.includes("'payer_joined', payer_joined"));
  assert.ok(sql.includes('drop function if exists public.admin_create_public_room(text, text, text, text, int, int, text, int, timestamptz, numeric);'));
  assert.ok(sqlParams(ROOMS_RPC.createPublic).includes('p_seat_price'));
});

test('أسماء الدوال موجودة في الـSQL', () => {
  for (const fn of Object.values(ROOMS_RPC)) assert.ok(sql.includes(`function public.${fn}(`), fn);
});

test('كل باراميتر بنبعته موجود في تعريف الدالة بنفس الاسم', () => {
  const calls = {
    [ROOMS_RPC.review]: [
      buildApproveParams('r', { total_price: 1, capacity: 2, duration_type: 'fixed', period_days: 1, ends_on: null }),
      buildRejectParams('r', 'سبب'),
    ],
    [ROOMS_RPC.createPublic]: [buildCreatePublicParams({})],
    [ROOMS_RPC.confirmPayment]: [buildConfirmPaymentParams({})],
    [ROOMS_RPC.reissueCode]: [buildReissueParams('id')],
    [ROOMS_RPC.setStatus]: [buildSetStatusParams('r', 'closed')],
  };
  for (const [fn, variants] of Object.entries(calls)) {
    const declared = sqlParams(fn);
    for (const params of variants) {
      for (const key of Object.keys(params)) assert.ok(declared.includes(key), `${fn}: الباراميتر ${key} مش في الـSQL (${declared.join(', ')})`);
    }
  }
});

test('الباراميترات اللي مفيش لها قيمة افتراضية في الـSQL بتتبعت دايمًا', () => {
  // admin_create_public_room مفيهاش defaults. admin_confirm_payment: أول ٤ إجبارية. admin_review: أول ٢ إجبارية.
  assert.deepEqual(Object.keys(buildCreatePublicParams({})).sort(), sqlParams(ROOMS_RPC.createPublic).sort());
  const confirm = Object.keys(buildConfirmPaymentParams({}));
  for (const required of ['p_room_id', 'p_payer_id', 'p_amount', 'p_seats']) assert.ok(confirm.includes(required), required);
  for (const params of [buildApproveParams('r', { ends_on: null }), buildRejectParams('r', 'x')]) {
    assert.ok('p_room_id' in params && 'p_approve' in params);
  }
});

test('أعمدة الجداول والنظرة العامة اللي بنقراها موجودة في الـSQL', () => {
  const need = {
    room_members: ['room_id', 'user_id', 'role', 'status', 'joined_at'],
    room_payments: ['id', 'room_id', 'payer_id', 'amount', 'seats_count', 'external_ref', 'note', 'confirmed_by', 'confirmed_at', 'provider', 'status'],
    room_invite_codes: ['id', 'room_id', 'code', 'issued_to', 'used_by', 'used_at', 'revoked_at'],
    room_code_attempts: ['user_id', 'success', 'attempted_at'],
    rooms: ['id', 'kind', 'name', 'requested_purpose', 'capacity', 'payment_scheme', 'owner_id', 'created_at', 'status'],
  };
  for (const [table, cols] of Object.entries(need)) {
    const declared = sqlColumns(table);
    for (const col of cols) assert.ok(declared.includes(col), `${table}.${col} مش في الـSQL`);
  }
  const overview = sql.match(/function public\.admin_rooms_overview\(\)\s*returns table \(([\s\S]*?)\)\s*language/);
  assert.ok(overview);
  const returned = overview[1].split(',').map((c) => c.trim().split(/\s+/)[0]);
  for (const col of ['id', 'kind', 'name', 'status', 'audience', 'capacity', 'min_members', 'price_total', 'owner_id', 'owner_name', 'active_members', 'seats_paid', 'seats_total', 'ends_at', 'created_at']) {
    assert.ok(returned.includes(col), `admin_rooms_overview.${col}`);
  }
});

test('v1b: عمود rooms.seat_price موجود (بنقراه من جدول rooms مش من النظرة العامة)', () => {
  assert.ok(sql.includes('add column if not exists seat_price'));
  const overview = sql.match(/function public\.admin_rooms_overview\(\)\s*returns table \(([\s\S]*?)\)\s*language/)[1];
  assert.ok(!overview.includes('seat_price'), 'seat_price دخل النظرة العامة: الواجهة لازم تقراه منها');
});

test('المطبِّعات بتقرا نفس أسماء الأعمدة اللي في الـSQL (مفيش اسم مخترع)', () => {
  const row = (cols) => Object.fromEntries(cols.map((c) => [c, `v_${c}`]));
  const payment = normalizePayment(row(sqlColumns('room_payments')));
  assert.equal(payment.seats, 'v_seats_count');
  assert.equal(payment.reference, 'v_external_ref');
  const code = normalizeCodeRow(row(sqlColumns('room_invite_codes')));
  assert.equal(code.revokedAt, 'v_revoked_at');
  const member = normalizeMember(row(sqlColumns('room_members')));
  assert.equal(member.joinedAt, 'v_joined_at');
  const ov = normalizeOverviewRow({ seats_paid: 1, seats_total: 4, owner_name: 'x', audience: 'mixed' });
  assert.equal(ov.availableSeats, 3);
});

test('v2: كل باراميتر بنبعته للمهام والجدول موجود في تعريف الدالة بنفس الاسم', () => {
  const task = { title: 't', description: null, subject: null, priority: 'low', due_at: null, for_all: true, assignee_ids: null };
  const event = { kind: 'study', title: 't', description: null, starts_at: 'a', ends_at: null, task_id: null };
  const calls = {
    [CONTENT_RPC.createTask]: buildCreateTaskParams('r', task),
    [CONTENT_RPC.updateTask]: buildUpdateTaskParams('t', task),
    [CONTENT_RPC.deleteTask]: buildDeleteTaskParams('t'),
    [CONTENT_RPC.createEvent]: buildCreateEventParams('r', event),
    [CONTENT_RPC.updateEvent]: buildUpdateEventParams('e', event),
    [CONTENT_RPC.deleteEvent]: buildDeleteEventParams('e'),
    [CONTENT_RPC.membersList]: { p_room_id: 'r' },
    [CONTENT_RPC.tasksOverview]: { p_room_id: 'r' },
    [CONTENT_RPC.roomOverview]: { p_room_id: 'r' },
  };
  for (const [fn, params] of Object.entries(calls)) {
    const declared = sqlParams(fn);
    assert.deepEqual(Object.keys(params).sort(), declared.sort(), fn); // نفس الأسماء بالظبط، لا أكتر ولا أقل
  }
});

test('v2: الأعمدة اللي بنقراها وحدود الإعدادات موجودة في الـSQL', () => {
  for (const col of ['id', 'room_id', 'kind', 'title', 'description', 'starts_at', 'ends_at', 'task_id']) {
    assert.ok(sqlColumns('room_events').includes(col), `room_events.${col}`);
  }
  for (const key of ['max_tasks_per_room', 'max_events_per_room']) {
    assert.ok(LIMIT_FIELDS.some((f) => f.key === key), key);
    assert.ok(sql.includes(`'${key}'`), `${key} في الـSQL`);
  }
  // مفاتيح الردود اللي الواجهة بتقراها
  for (const key of ["'completion_percent'", "'assignees'", "'user_id', m.user_id, 'name', p.name", "'tasks_done'"]) assert.ok(sql.includes(key), key);
  // القيم المسموحة في الواجهة هي نفسها قيود الـSQL
  assert.ok(sql.includes("priority in ('low', 'medium', 'high')"));
  assert.ok(sql.includes("kind in ('study', 'deadline', 'exam', 'review', 'other')"));
});

test('v3: كل باراميتر بنبعته للإشراف موجود في تعريف الدالة بنفس الاسم', () => {
  const calls = {
    [MODERATION_RPC.resolveReport]: buildResolveReportParams('r', 'resolved', null),
    [MODERATION_RPC.decideRemoval]: buildDecideRemovalParams('q', true, null),
    [MODERATION_RPC.deleteMessage]: buildDeleteMessageParams(1, 'س'),
    [MODERATION_RPC.decideReview]: buildDecideReviewParams('q', 'resolved', null),
    [MODERATION_RPC.applySanction]: buildApplySanctionParams({ user_id: 'u', room_id: null, level: 'ban', reason: 'س', report_id: null, expires_at: null }),
    [MODERATION_RPC.revokeSanction]: buildRevokeSanctionParams('s'),
    [MODERATION_RPC.postAnnouncement]: buildAnnouncementParams('r', 'ب', false),
    [MODERATION_RPC.setPinned]: buildPinParams(1, true),
  };
  for (const [fn, params] of Object.entries(calls)) {
    assert.deepEqual(Object.keys(params).sort(), sqlParams(fn).sort(), fn); // نفس الأسماء بالظبط
  }
});

test('v3: أعمدة جداول الإشراف والرسايل موجودة في الـSQL', () => {
  const need = {
    room_reports: ['id', 'room_id', 'reporter_id', 'message_id', 'target_user_id', 'category', 'details', 'status', 'decision_note', 'created_at'],
    room_message_removal_requests: ['id', 'room_id', 'message_id', 'requested_by', 'reason', 'status', 'decision_note', 'created_at'],
    room_member_review_requests: ['id', 'room_id', 'requested_by', 'target_user_id', 'reason', 'status', 'decision_note', 'created_at'],
    room_sanctions: ['id', 'user_id', 'room_id', 'level', 'reason', 'report_id', 'decided_by', 'expires_at', 'revoked_at', 'created_at'],
    room_messages: ['id', 'room_id', 'author_id', 'body', 'kind', 'is_pinned', 'hidden_at', 'hidden_reason', 'deleted_at', 'created_at'],
  };
  for (const [table, cols] of Object.entries(need)) {
    const declared = sqlColumns(table);
    for (const col of cols) assert.ok(declared.includes(col), `${table}.${col}`);
  }
});

test('v3: تصنيفات البلاغات ومستويات العقوبة في الواجهة هي نفسها قيود الـSQL', () => {
  const sqlList = (re) => [...sql.match(re)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(REPORT_CATEGORIES.map((c) => c.value).sort(), sqlList(/category text not null check \(category in \(([^)]*)\)/));
  assert.deepEqual(SANCTION_LEVELS.map((l) => l.value).sort(), sqlList(/level text not null check \(level in \(([^)]*)\)/));
});

test('v3: مفاتيح الإعدادات (كلمات الغرف والحدود الجديدة) موجودة في الـSQL', () => {
  assert.ok(sql.includes(`'${BANNED_WORDS_KEY}'`));
  const chatKeys = ['max_message_length', 'max_announcement_length', 'chat_rate_per_minute', 'chat_page_size', 'max_pinned_messages', 'max_reports_per_day', 'chat_retention_days', 'realtime_enabled', 'terms_version'];
  for (const key of [...chatKeys, 'reminder_minutes', 'task_reminder_hours', 'notifications_retention_days']) assert.ok(sql.includes(`"${key}"`), `${key} في الـSQL`);
  for (const key of ['reminder_minutes', 'task_reminder_hours', 'notifications_retention_days']) assert.ok(LIMIT_FIELDS.some((f) => f.key === key), key);
  // الحد الأقصى لحجم الصفحة في الـSQL ١٠٠ زي الواجهة
  assert.ok(sql.includes('least(greatest(coalesce(p_limit, public._rooms_limit(\'chat_page_size\', 50)), 1), 100)'));
  assert.equal(LIMIT_FIELDS.find((f) => f.key === 'chat_page_size').max, 100);
});

test('v4: الإشعارات تتولّد بالسيرفر، واللوحة مش بتبعت حاجة منها', () => {
  assert.ok(sql.includes('create table if not exists public.room_notifications'));
  for (const col of ['id', 'user_id', 'room_id', 'kind', 'title', 'body', 'ref_id', 'created_at', 'read_at', 'push_sent_at', 'push_attempts']) {
    assert.ok(sqlColumns('room_notifications').includes(col), col);
  }
  // مفيش دالة إدارية في v4: اللوحة مالهاش استدعاءات هناك
  const v4 = read('supabase_rooms_v4_notifications.sql');
  assert.ok(!/function public\.admin_/.test(v4));
});

test('v4: سياسة قراءة الإشعارات للطالب صاحبها بس (الأدمن مش مسموح له يقراها)', () => {
  // ده سبب إن سجل الإشعارات للأدمن مش مبني: لازم سياسة جديدة بـ is_admin() من السيرفر الأول.
  const v4 = read('supabase_rooms_v4_notifications.sql');
  const policy = v4.match(/create policy "room_notifications_own"[\s\S]*?;/)[0];
  assert.ok(policy.includes('user_id = auth.uid()'));
  assert.ok(!policy.includes('is_admin'));
});
