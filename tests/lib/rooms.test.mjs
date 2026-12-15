import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTROL_LEVELS, buildApproveParams, buildConfirmPaymentParams, buildCreatePublicParams, buildReissueParams, buildRejectParams,
  buildSetStatusParams, cairoToday, controlChanges, controlToValue, defaultControl, emptyApproveForm, emptyPaymentForm, emptyPublicRoomForm,
  cairoEndOfDayIso, extractCodes, parseConfirmResult, paymentOutcomeLines, filterCodes, filterRooms, formatCairoDateTime, formatInviteCode, genderLabel, groupAttempts, isCallMismatch,
  limitChanges, limitsToForm, limitsToValue, memberRoleLabel, memberStatusLabel, normalizeCodeRow, normalizeControl, normalizeInviteCode,
  normalizeMember, normalizeOverviewRow, normalizePayment, parseRoomError, roomErrorText, statusInfo, validateApproveForm, validateControl,
  validateDuration, validateLimits, validatePaymentForm, validatePublicRoomForm, validateRejectReason,
} from '../../src/lib/rooms.js';

const NOW = Date.parse('2026-11-26T10:00:00Z'); // 12:00 بتوقيت القاهرة

test('أخطاء السيرفر: العلامة والنص العربي', () => {
  for (const tag of ['ROOMS_DISABLED', 'FORBIDDEN', 'INVALID_INPUT', 'NOT_ALLOWED', 'ROOMS_LIMIT']) {
    assert.deepEqual(parseRoomError({ message: `${tag}: نص` }), { tag, text: 'نص' }, tag);
  }
  assert.deepEqual(parseRoomError({ message: 'FORBIDDEN: مش مسموح لك' }), { tag: 'FORBIDDEN', text: 'مش مسموح لك' });
  assert.deepEqual(parseRoomError({ message: 'INVALID_INPUT: السعر غلط\nسطر تاني' }), { tag: 'INVALID_INPUT', text: 'السعر غلط\nسطر تاني' });
  assert.equal(parseRoomError({ message: 'connection reset' }).tag, null);
  assert.equal(parseRoomError(null).text, '');
  assert.equal(roomErrorText({ message: 'FORBIDDEN: ممنوع' }, 'احتياطي'), 'ممنوع');
  assert.equal(roomErrorText({ message: 'timeout' }, 'احتياطي'), 'احتياطي');
  assert.equal(roomErrorText({ message: 'FORBIDDEN: ' }, 'احتياطي'), 'احتياطي');
});

test('PGRST202: بنعرض الـhint مش رسالة "شغّل السكريبت"', () => {
  const err = { code: 'PGRST202', message: 'Could not find the function public.admin_x(p_a) in the schema cache', hint: 'Perhaps you meant to call the function public.admin_x(p_b)' };
  assert.equal(isCallMismatch(err), true);
  const text = roomErrorText(err, 'احتياطي');
  assert.match(text, /Perhaps you meant to call the function public\.admin_x\(p_b\)/);
  assert.doesNotMatch(text, /شغّل|SQL|سكريبت/);
  assert.match(roomErrorText({ code: 'PGRST202', message: 'Could not find the function y' }, 'احتياطي'), /Could not find the function y/);
  assert.equal(roomErrorText({ code: 'PGRST202' }, 'احتياطي'), 'احتياطي');
  assert.equal(isCallMismatch({ code: '42883' }), false);
  assert.equal(isCallMismatch(null), false);
});

test('الحالات: كل حالة ليها لون مختلف وغير المعروفة بتظهر زي ما هي', () => {
  const dots = ['pending_approval', 'rejected', 'forming', 'active', 'grace', 'ended', 'suspended', 'closed'].map((s) => statusInfo(s).dot);
  assert.equal(new Set(dots).size, 8);
  assert.equal(statusInfo('active').label, 'شغالة');
  assert.equal(statusInfo('weird').label, 'weird');
  assert.equal(statusInfo(null).label, '—');
});

test('الجنس والأدوار', () => {
  assert.equal(genderLabel('male'), 'ولد');
  assert.equal(genderLabel('female'), 'بنت');
  assert.equal(genderLabel(null), 'لسه ماختارش');
  assert.equal(genderLabel(''), 'لسه ماختارش');
  assert.equal(memberRoleLabel('owner'), 'صاحب الغرفة');
  assert.equal(memberStatusLabel('awaiting_payment'), 'بانتظار الدفع');
  assert.equal(memberStatusLabel('banned'), 'محظور');
  assert.equal(memberStatusLabel('other'), 'other');
});

test('مفتاح الإيقاف: الافتراضي والتطبيع', () => {
  const d = defaultControl();
  assert.equal(d.all.enabled, false);
  assert.equal(d.new_joins.enabled, true);
  const n = normalizeControl({ all: { enabled: true, message: 'x' }, chat: 'bad', new_joins: { enabled: 'yes' } });
  assert.deepEqual(n.all, { enabled: true, message: 'x' });
  assert.deepEqual(n.chat, { enabled: true, message: '' });
  assert.deepEqual(n.new_joins, { enabled: true, message: '' });
  assert.deepEqual(normalizeControl(null), d);
  assert.deepEqual(CONTROL_LEVELS.map((l) => l.key), ['all', 'chat', 'new_joins', 'new_rooms', 'study', 'tasks', 'catchup', 'awards']);
  for (const key of ['study', 'tasks', 'catchup', 'awards']) assert.deepEqual(d[key], { enabled: true, message: '' }, key); // الجديدة شغّالة افتراضيًا
});

test('مفتاح الإيقاف: الفحص والحفظ بيحتفظ بالحقول الزيادة والتغييرات للسجل', () => {
  const c = normalizeControl(null);
  assert.equal(validateControl(c), null);
  assert.match(validateControl({ ...c, chat: { enabled: true, message: 'x'.repeat(201) } }), /المحادثة/);
  const existing = { all: { enabled: false, message: 'old', extra: 1 }, version: 3 };
  const next = { ...c, all: { enabled: true, message: '  جاهزين  ' } };
  const value = controlToValue(next, existing);
  assert.equal(value.version, 3);
  assert.equal(value.all.extra, 1);
  assert.deepEqual({ e: value.all.enabled, m: value.all.message }, { e: true, m: 'جاهزين' });
  const changes = controlChanges(c, next);
  assert.deepEqual(changes['الغرف كلها'], { from: 'متوقف', to: 'شغّال' });
  assert.equal(changes['رسالة الغرف كلها'].to, 'جاهزين');
  assert.deepEqual(controlChanges(c, c), {});
  assert.deepEqual(controlToValue(c, null).chat, { enabled: true, message: '' });
});

test('الحدود: الافتراضي والفحص', () => {
  const form = limitsToForm(null);
  assert.deepEqual(form, {
    max_public_capacity: '30', max_private_capacity: '10', max_rooms_per_student: '3', max_pending_requests_per_student: '2',
    grace_days: '3', code_attempts_max: '5', code_attempts_window_minutes: '10', max_tasks_per_room: '200', max_events_per_room: '200',
    max_message_length: '500', max_announcement_length: '1000', chat_rate_per_minute: '10', chat_page_size: '50', max_pinned_messages: '3',
    max_reports_per_day: '10', chat_retention_days: '90', terms_version: '1', reminder_minutes: '30', task_reminder_hours: '24',
    notifications_retention_days: '30', realtime_enabled: true,
    max_free_rooms_per_student: '1', max_active_challenges: '3', max_challenges_per_room: '50', max_challenge_log_per_call: '50', max_focus_sessions_per_day: '20',
  });
  assert.equal(limitsToForm({ grace_days: 7, code_attempts_max: 0, max_public_capacity: 'x' }).grace_days, '7');
  assert.equal(limitsToForm({ code_attempts_max: 0 }).code_attempts_max, '5');
  const ok = validateLimits(form);
  assert.equal(ok.error, null);
  assert.equal(ok.value.grace_days, 3);
  for (const bad of ['', '0', '-1', '2.5', 'abc', '100001']) {
    assert.match(validateLimits({ ...form, grace_days: bad }).error, /أيام السماح/, bad);
  }
  assert.equal(validateLimits({ ...form, max_public_capacity: '50' }).value.max_public_capacity, 50);
});

test('الحدود: الحفظ بيحتفظ بالحقول الزيادة والتغييرات للسجل', () => {
  const form = limitsToForm(null);
  const { value } = validateLimits({ ...form, grace_days: '5' });
  assert.deepEqual(limitsToValue(value, { other: true }).other, true);
  const changes = limitChanges(form, value);
  assert.deepEqual(Object.values(changes), [{ from: 3, to: 5 }]);
  assert.deepEqual(limitChanges(form, validateLimits(form).value), {});
});

test('تاريخ القاهرة', () => {
  assert.equal(cairoToday(NOW), '2026-11-26');
  assert.equal(cairoToday(Date.parse('2026-11-26T23:30:00Z')), '2026-11-27'); // بعد منتصف الليل في القاهرة
  assert.equal(formatCairoDateTime(null), '—');
  assert.equal(formatCairoDateTime('x'), '—');
  assert.notEqual(formatCairoDateTime('2026-11-26T10:00:00Z'), '—');
});

test('المدة: مؤقتة ومستمرة وحالات الرفض', () => {
  assert.match(validateDuration({ duration_type: 'fixed', period_days: '', ends_on: '' }, { now: NOW }).error, /مدة الغرفة/); // السيرفر بيرفضها
  assert.deepEqual(validateDuration({ duration_type: 'fixed', period_days: '30', ends_on: '' }, { now: NOW }).values, { duration_type: 'fixed', period_days: 30, ends_on: null });
  assert.deepEqual(validateDuration({ duration_type: 'fixed', period_days: '', ends_on: '2026-12-31' }, { now: NOW }).values, { duration_type: 'fixed', period_days: null, ends_on: '2026-12-31' });
  assert.deepEqual(validateDuration({ duration_type: 'fixed', period_days: '30', ends_on: '2026-12-31' }, { now: NOW }).values, { duration_type: 'fixed', period_days: 30, ends_on: '2026-12-31' });
  assert.equal(validateDuration({ duration_type: 'fixed', ends_on: '2026-11-26' }, { now: NOW }).error, null); // النهارده مسموح
  assert.match(validateDuration({ duration_type: 'fixed', ends_on: '2026-11-25' }, { now: NOW }).error, /النهارده أو بعده/);
  assert.match(validateDuration({ duration_type: 'fixed', ends_on: '2026-13-45' }, { now: NOW }).error, /مش صحيح/);
  assert.match(validateDuration({ duration_type: 'fixed', ends_on: 'غدا' }, { now: NOW }).error, /مش صحيح/);
  assert.match(validateDuration({ duration_type: 'recurring', period_days: '' }, { now: NOW }).error, /مطلوب للغرفة المستمرة/);
  assert.equal(validateDuration({ duration_type: 'recurring', period_days: '30', ends_on: '2026-12-31' }, { now: NOW }).values.ends_on, null); // النهاية للمؤقتة بس
  for (const bad of ['0', '3661', '1.5', 'x', '-3']) assert.match(validateDuration({ duration_type: 'recurring', period_days: bad }, { now: NOW }).error, /الدورة/, bad);
  assert.match(validateDuration({ duration_type: '' }, { now: NOW }).error, /نوع المدة/);
  assert.match(validateDuration({ duration_type: 'weekly' }, { now: NOW }).error, /نوع المدة/);
});

test('قبول طلب: الحالة السليمة والرفض', () => {
  const form = { ...emptyApproveForm({ capacity: 8 }), total_price: '400.50', period_days: '30', duration_type: 'recurring' };
  assert.equal(form.capacity, '8');
  const { error, values } = validateApproveForm(form, { now: NOW });
  assert.equal(error, null);
  assert.deepEqual(values, { total_price: 400.5, capacity: 8, duration_type: 'recurring', period_days: 30, ends_on: null });
  const bad = (patch) => validateApproveForm({ ...form, ...patch }, { now: NOW }).error;
  assert.match(bad({ total_price: '' }), /مطلوب/);
  assert.equal(bad({ total_price: '0' }), null); // السيرفر بيقبل السعر صفر
  for (const v of ['-5', '10.999', 'abc', '1e3']) assert.match(bad({ total_price: v }), /السعر/, v);
  for (const v of ['', '0', '1', '2.5', 'x', '10001']) assert.match(bad({ capacity: v }), /السعة/, v);
  assert.equal(bad({ capacity: '2' }), null); // أقل سعة مسموحة ٢
  assert.match(bad({ period_days: '' }), /الدورة/);
  assert.equal(emptyApproveForm(null).capacity, '');
});

test('سبب الرفض', () => {
  assert.equal(validateRejectReason('  مش مناسب  ').reason, 'مش مناسب');
  assert.match(validateRejectReason('ab').error, /3 حروف/);
  assert.match(validateRejectReason('   ').error, /مطلوب/);
  assert.match(validateRejectReason('x'.repeat(301)).error, /300/);
  assert.equal(validateRejectReason('abc').error, null);
});

const goodRoom = { name: 'غرفة الثانوية', description: 'وصف', goal: 'نذاكر سوا', audience: 'girls', min_members: '3', capacity: '10', total_price: '500', duration_type: 'fixed', period_days: '30', ends_on: '' };

test('غرفة عامة: الحالة السليمة', () => {
  const { error, values } = validatePublicRoomForm(goodRoom, { now: NOW });
  assert.equal(error, null);
  assert.deepEqual(values, { name: 'غرفة الثانوية', description: 'وصف', goal: 'نذاكر سوا', audience: 'girls', min_members: 3, capacity: 10, seat_price: null, total_price: 500, duration_type: 'fixed', period_days: 30, ends_on: null });
  assert.equal(validatePublicRoomForm({ ...goodRoom, description: ' ', goal: '' }, { now: NOW }).values.description, null);
});

test('غرفة عامة: سعر المقعد أو الإجمالي (واحد كفاية، والاتنين لازم يتطابقوا)', () => {
  const ok = (patch) => validatePublicRoomForm({ ...goodRoom, ...patch }, { now: NOW });
  const seatOnly = ok({ seat_price: '50', total_price: '' });
  assert.equal(seatOnly.error, null);
  assert.deepEqual([seatOnly.values.seat_price, seatOnly.values.total_price], [50, null]); // السيرفر بيحسب الإجمالي
  assert.deepEqual([ok({ seat_price: '', total_price: '500' }).values.seat_price, ok({ seat_price: '', total_price: '500' }).values.total_price], [null, 500]);
  assert.equal(ok({ seat_price: '50', total_price: '500' }).error, null); // 50 × 10
  assert.match(ok({ seat_price: '50', total_price: '400' }).error, /يساوي سعر المقعد × السعة \(500\)/);
  assert.equal(ok({ seat_price: '33.33', total_price: '333.30' }).error, null);
  assert.match(ok({ seat_price: '', total_price: '' }).error, /سعر المقعد/);
  for (const v of ['-1', 'x', '5.555']) assert.match(ok({ seat_price: v, total_price: '' }).error, /سعر المقعد/, v);
  assert.equal(ok({ seat_price: '0', total_price: '' }).error, null); // السيرفر بيقبل ٠
});

test('غرفة عامة: كل حد بيترفض برسالة', () => {
  const bad = (patch) => validatePublicRoomForm({ ...goodRoom, ...patch }, { now: NOW }).error;
  assert.match(bad({ name: '  ' }), /اسم الغرفة/);
  assert.match(bad({ name: 'x' }), /2 لـ 60/);
  assert.match(bad({ name: 'x'.repeat(61) }), /2 لـ 60/);
  assert.equal(bad({ name: 'xy' }), null);
  assert.match(bad({ description: 'x'.repeat(501) }), /500/);
  assert.match(bad({ goal: 'x'.repeat(301) }), /300/);
  assert.equal(bad({ goal: 'x'.repeat(300) }), null);
  for (const v of ['', 'other']) assert.match(bad({ audience: v }), /فئة/, v);
  for (const v of ['', '0', '1.5', 'x']) assert.match(bad({ min_members: v }), /الحد الأدنى/, v);
  for (const v of ['', '0', '1', 'x']) assert.match(bad({ capacity: v }), /السعة/, v);
  assert.match(bad({ min_members: '11' }), /أقل من أو يساوي/);
  assert.equal(bad({ min_members: '10' }), null); // الحد الأدنى = السعة مسموح
  assert.match(bad({ total_price: '' }), /سعر المقعد/); // لازم أحد السعرين
  assert.equal(bad({ total_price: '0' }), null);
  assert.match(bad({ total_price: '-1' }), /السعر الإجمالي/);
  assert.match(bad({ duration_type: 'recurring', period_days: '' }), /الدورة/);
  assert.equal(emptyPublicRoomForm().audience, ''); // الفئة لازم تتختار صراحة
});

test('تأكيد دفع', () => {
  const form = { ...emptyPaymentForm(), room_id: 'r1', payer: { id: 'u1', name: 'سارة' }, amount: '250', seats: '2', reference: ' TX-99 ', note: '' };
  const { error, values } = validatePaymentForm(form);
  assert.equal(error, null);
  assert.deepEqual(values, { room_id: 'r1', payer_id: 'u1', amount: 250, seats: 2, reference: 'TX-99', note: null });
  const bad = (patch) => validatePaymentForm({ ...form, ...patch }).error;
  assert.match(bad({ room_id: '' }), /الغرفة/);
  assert.match(bad({ payer: null }), /الدافع/);
  assert.match(bad({ amount: '' }), /المبلغ/);
  assert.equal(bad({ amount: '0' }), null); // السيرفر بيقبل ٠
  for (const v of ['-1', '5.555', 'x']) assert.match(bad({ amount: v }), /المبلغ/, v);
  for (const v of ['', '0', '1.5', 'x']) assert.match(bad({ seats: v }), /المقاعد/, v);
  assert.match(bad({ reference: 'x'.repeat(101) }), /المرجعي/);
  const withAvail = (seats, availableSeats) => validatePaymentForm({ ...form, seats }, { availableSeats }).error;
  assert.equal(withAvail('2', 2), null);
  assert.match(withAvail('3', 2), /2 بس/);
  assert.match(withAvail('1', 0), /مفيش مقاعد غير مدفوعة/);
  assert.equal(withAvail('50', null), null); // مقاعد غير معروفة: السيرفر هو اللي يرفض
  assert.match(bad({ note: 'x'.repeat(301) }), /الملاحظة/);
  assert.equal(emptyPaymentForm().seats, '1');
});

test('أكواد الدعوة: الشرطة والتطبيع', () => {
  assert.equal(formatInviteCode('abcdefgh'), 'ABCD-EFGH');
  assert.equal(formatInviteCode('ABCD-EFGH'), 'ABCD-EFGH');
  assert.equal(formatInviteCode(' abcd efgh '), 'ABCD-EFGH');
  assert.equal(formatInviteCode('AB12'), 'AB12');
  assert.equal(formatInviteCode(null), '');
  assert.equal(normalizeInviteCode('abcd-efgh'), 'ABCDEFGH');
});

test('أكواد الدعوة: استخراج من أشكال الرد المختلفة', () => {
  assert.deepEqual(extractCodes({ codes: ['abcd-efgh', 'IJKLMNOP'] }), ['ABCDEFGH', 'IJKLMNOP']);
  assert.deepEqual(extractCodes(['ABCDEFGH']), ['ABCDEFGH']);
  assert.deepEqual(extractCodes({ codes: [{ code: 'abcdefgh', issued_to: 'u' }] }), ['ABCDEFGH']);
  assert.deepEqual(extractCodes({ code: 'abcdefgh' }), ['ABCDEFGH']);
  assert.deepEqual(extractCodes('abcdefgh'), ['ABCDEFGH']);
  assert.deepEqual(extractCodes({ codes: [] }), []);
  assert.deepEqual(extractCodes(null), []);
  assert.deepEqual(extractCodes({ codes: ['', null, '---'] }), []);
});

test('الأكواد: الفلتر مستخدم / غير مستخدم / الملغي', () => {
  const rows = [
    normalizeCodeRow({ id: 1, code: 'AAAABBBB', used_by: 'u1', used_at: 't' }),
    normalizeCodeRow({ id: 2, code: 'CCCCDDDD', used_by: null }),
    normalizeCodeRow({ id: 3, code: 'EEEEFFFF', revoked_at: '2026-11-01T00:00:00Z' }),
  ];
  assert.equal(rows[1].id, 2);
  assert.equal(filterCodes(rows, 'used').length, 1);
  assert.deepEqual(filterCodes(rows, 'unused').map((r) => r.id), [2]); // الملغي مش "غير مستخدم"
  assert.equal(filterCodes(rows, 'all').length, 3);
});

test('كل الغرف: تطبيع صف admin_rooms_overview (الأعمدة بالحرف)', () => {
  const row = normalizeOverviewRow({
    id: 'r1', kind: 'public', name: 'أ', status: 'active', audience: 'girls', capacity: 10, min_members: 3, price_total: '500.00',
    owner_id: 'u1', owner_name: 'منى', active_members: 4, seats_paid: 3, seats_total: 10, ends_at: '2026-12-01T00:00:00Z', created_at: 't',
  });
  assert.deepEqual(row, {
    id: 'r1', name: 'أ', kind: 'public', status: 'active', audience: 'girls', capacity: 10, minMembers: 3, price: '500.00', seatPrice: null, rewardQuota: null, rewardUsed: null, sessionMaxMinutes: null, dailyTasksCount: null, ownerId: 'u1',
    ownerName: 'منى', activeMembers: 4, paidSeats: 3, totalSeats: 10, availableSeats: 7, endsAt: '2026-12-01T00:00:00Z', createdAt: 't',
  });
  assert.equal(normalizeOverviewRow({ id: 'x', seats_paid: '2', seats_total: '5' }).availableSeats, 3); // bigint ممكن يجي نص
  const empty = normalizeOverviewRow({});
  assert.equal(empty.id, null);
  assert.equal(empty.price, null);
  assert.equal(empty.availableSeats, null);
  assert.equal(normalizeOverviewRow({ seats_paid: 12, seats_total: 10 }).availableSeats, 0);
});

test('كل الغرف: الفلاتر', () => {
  const rooms = [
    { id: 1, name: 'رياضيات', status: 'active', kind: 'public' },
    { id: 2, name: 'فيزياء', status: 'forming', kind: 'private' },
    { id: 3, name: 'كيمياء', status: 'active', kind: 'private' },
  ];
  assert.equal(filterRooms(rooms, {}).length, 3);
  assert.deepEqual(filterRooms(rooms, { status: 'active' }).map((r) => r.id), [1, 3]);
  assert.deepEqual(filterRooms(rooms, { kind: 'private', status: 'active' }).map((r) => r.id), [3]);
  assert.deepEqual(filterRooms(rooms, { query: ' فيز ' }).map((r) => r.id), [2]);
  assert.equal(filterRooms(rooms, { query: 'مش موجود' }).length, 0);
  assert.equal(filterRooms([{ id: 9, name: null, status: 'active', kind: 'public' }], { query: 'x' }).length, 0);
});

test('صفوف الأعضاء والمدفوعات (الأعمدة بالحرف)', () => {
  assert.deepEqual(normalizeMember({ room_id: 'r', user_id: 'u', role: 'owner', status: 'awaiting_payment', joined_at: 't', left_at: null, seat_id: null }), { id: 'r:u', userId: 'u', role: 'owner', status: 'awaiting_payment', joinedAt: 't' });
  const p = normalizePayment({ id: 1, room_id: 'r', payer_id: 'u', amount: 10, seats_count: 2, external_ref: 'x', note: 'n', confirmed_by: 'a', confirmed_at: 't', provider: 'manual', status: 'confirmed' });
  assert.deepEqual(p, { id: 1, roomId: 'r', payerId: 'u', amount: 10, seats: 2, reference: 'x', note: 'n', confirmedBy: 'a', confirmedAt: 't', provider: 'manual' });
});

test('تاريخ النهاية: نهاية اليوم بتوقيت القاهرة (مع التوقيت الصيفي)', () => {
  assert.equal(cairoEndOfDayIso('2026-11-26'), '2026-11-26T21:59:59.000Z'); // شتاء +٢
  assert.equal(cairoEndOfDayIso('2026-07-01'), '2026-07-01T20:59:59.000Z'); // صيف +٣
  assert.equal(cairoEndOfDayIso('2026-13-45'), null);
});

test('باراميترات الدوال مطابقة للعقد بالحرف', () => {
  const approve = buildApproveParams('r1', { total_price: 400, capacity: 8, duration_type: 'fixed', period_days: null, ends_on: '2026-11-26' });
  assert.deepEqual(approve, {
    p_room_id: 'r1', p_approve: true, p_price_total: 400, p_capacity: 8, p_duration_type: 'fixed', p_period_days: null, p_ends_at: '2026-11-26T21:59:59.000Z',
  });
  assert.equal(buildApproveParams('r1', { total_price: 1, capacity: 2, duration_type: 'recurring', period_days: 30, ends_on: null }).p_ends_at, null);
  // الرفض: p_room_id و p_approve و p_reject_reason بس
  assert.deepEqual(buildRejectParams('r1', 'سبب'), { p_room_id: 'r1', p_approve: false, p_reject_reason: 'سبب' });
  assert.deepEqual(buildSetStatusParams('r1', 'closed'), { p_room_id: 'r1', p_status: 'closed' });
  assert.deepEqual(buildReissueParams('code-uuid'), { p_code_id: 'code-uuid' });
  assert.deepEqual(
    buildConfirmPaymentParams({ room_id: 'r', payer_id: 'u', amount: 5, seats: 1, reference: 'ref', note: null }),
    { p_room_id: 'r', p_payer_id: 'u', p_amount: 5, p_seats: 1, p_external_ref: 'ref', p_note: null }
  );
  const pub = buildCreatePublicParams({ name: 'n', description: null, goal: null, audience: 'mixed', min_members: 2, capacity: 5, duration_type: 'fixed', period_days: 30, ends_on: null, seat_price: 20, total_price: null });
  assert.deepEqual(Object.keys(pub), ['p_name', 'p_description', 'p_goal', 'p_audience', 'p_min_members', 'p_capacity', 'p_duration_type', 'p_period_days', 'p_ends_at', 'p_price_total', 'p_seat_price']);
  assert.equal(pub.p_audience, 'mixed');
  assert.equal(pub.p_seat_price, 20);
  assert.equal(pub.p_price_total, null); // السيرفر بيحسبه (سعر المقعد × السعة)
  assert.equal(pub.p_ends_at, null);
});

test('محاولات الأكواد: الغلط بس، التجميع والترتيب', () => {
  const rows = [
    { user_id: 'a', success: false, attempted_at: '2026-11-26T10:00:00Z' },
    { user_id: 'b', success: false, attempted_at: '2026-11-26T11:00:00Z' },
    { user_id: 'a', success: false, attempted_at: '2026-11-26T12:00:00Z' },
    { user_id: 'b', success: true, attempted_at: '2026-11-26T13:00:00Z' },
    { user_id: null, success: false, attempted_at: 'x' },
  ];
  const groups = groupAttempts(rows);
  assert.deepEqual(groups.map((g) => [g.userId, g.count]), [['a', 2], ['b', 1]]);
  assert.equal(groups[0].last, '2026-11-26T12:00:00Z');
  assert.deepEqual(groupAttempts([]), []);
});

test('رد تأكيد الدفع: طالب دخل / صاحب الغرفة / أكواد', () => {
  const joined = parseConfirmResult({ payment_id: 'p1', codes: [], owner_seat_given: false, payer_joined: true });
  assert.deepEqual(joined, { paymentId: 'p1', codes: [], ownerSeatGiven: false, payerJoined: true });
  assert.deepEqual(paymentOutcomeLines(joined), ['الطالب اتضاف للغرفة (من غير كود).']);

  const owner = parseConfirmResult({ payment_id: 'p2', codes: ['abcdefgh', 'ijklmnop'], owner_seat_given: true, payer_joined: false });
  assert.deepEqual(owner.codes, ['ABCDEFGH', 'IJKLMNOP']);
  const lines = paymentOutcomeLines(owner);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /صاحب الغرفة/);
  assert.match(lines[1], /2 أكواد/);

  // الطالب دفع أكتر من مقعد: أول مقعد له والباقي أكواد
  const multi = paymentOutcomeLines(parseConfirmResult({ codes: ['ABCDEFGH'], owner_seat_given: false, payer_joined: true }));
  assert.equal(multi.length, 2);
  assert.match(multi[1], /1 كود/);

  // صاحب الغرفة دفع مقعد واحد: مفيش أكواد ولا انضمام، والرسالة لازم توضّح ده
  const ownerOnly = paymentOutcomeLines(parseConfirmResult({ codes: [], owner_seat_given: true, payer_joined: false }));
  assert.deepEqual(ownerOnly, ['مقعد صاحب الغرفة اتفعّل.']);

  assert.match(paymentOutcomeLines(parseConfirmResult(null))[0], /مفيش انضمام ولا أكواد/);
  assert.deepEqual(parseConfirmResult([]).codes, []);
});

test('أخطاء الانضمام في تأكيد الدفع بتعرض نص السيرفر', () => {
  for (const tag of ['ACCOUNT_BANNED', 'GENDER_REQUIRED', 'NOT_ALLOWED', 'ALREADY_MEMBER', 'ROOMS_LIMIT']) {
    assert.equal(roomErrorText({ message: `${tag}: نص ${tag}` }, 'احتياطي'), `نص ${tag}`, tag);
  }
});
