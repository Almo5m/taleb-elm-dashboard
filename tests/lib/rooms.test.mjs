import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTROL_LEVELS, buildApproveParams, buildConfirmPaymentParams, buildCreatePublicParams, buildReissueParams, buildRejectParams,
  buildSetStatusParams, cairoToday, controlChanges, controlToValue, defaultControl, emptyApproveForm, emptyPaymentForm, emptyPublicRoomForm,
  extractCodes, filterCodes, filterRooms, formatCairoDateTime, formatInviteCode, genderLabel, groupAttempts, isMissingFunction,
  limitChanges, limitsToForm, limitsToValue, memberRoleLabel, memberStatusLabel, normalizeCodeRow, normalizeControl, normalizeInviteCode,
  normalizeMember, normalizeOverviewRow, normalizePayment, parseRoomError, roomErrorText, statusInfo, validateApproveForm, validateControl,
  validateDuration, validateLimits, validatePaymentForm, validatePublicRoomForm, validateRejectReason,
} from '../../src/lib/rooms.js';

const NOW = Date.parse('2026-11-26T10:00:00Z'); // 12:00 بتوقيت القاهرة

test('أخطاء السيرفر: العلامة والنص العربي', () => {
  assert.deepEqual(parseRoomError({ message: 'FORBIDDEN: مش مسموح لك' }), { tag: 'FORBIDDEN', text: 'مش مسموح لك' });
  assert.deepEqual(parseRoomError({ message: 'INVALID_INPUT: السعر غلط\nسطر تاني' }), { tag: 'INVALID_INPUT', text: 'السعر غلط\nسطر تاني' });
  assert.equal(parseRoomError({ message: 'connection reset' }).tag, null);
  assert.equal(parseRoomError(null).text, '');
  assert.equal(roomErrorText({ message: 'FORBIDDEN: ممنوع' }, 'احتياطي'), 'ممنوع');
  assert.equal(roomErrorText({ message: 'timeout' }, 'احتياطي'), 'احتياطي');
  assert.equal(roomErrorText({ message: 'FORBIDDEN: ' }, 'احتياطي'), 'احتياطي');
});

test('الدالة الناقصة', () => {
  assert.equal(isMissingFunction({ code: 'PGRST202' }), true);
  assert.equal(isMissingFunction({ code: '42883' }), true);
  assert.equal(isMissingFunction({ message: 'Could not find the function public.x in the schema cache' }), true);
  assert.equal(isMissingFunction({ code: '23505', message: 'dup' }), false);
  assert.equal(isMissingFunction(null), false);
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
  assert.equal(memberStatusLabel('pending_payment'), 'بانتظار الدفع');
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
  assert.equal(CONTROL_LEVELS.length, 4);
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
    grace_days: '3', code_attempts_max: '5', code_attempts_window_minutes: '10',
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
  assert.deepEqual(validateDuration({ duration_type: 'fixed', cycle_days: '', ends_on: '' }, { now: NOW }).values, { duration_type: 'fixed', cycle_days: null, ends_on: null });
  assert.deepEqual(validateDuration({ duration_type: 'fixed', cycle_days: '30', ends_on: '2026-12-31' }, { now: NOW }).values, { duration_type: 'fixed', cycle_days: 30, ends_on: '2026-12-31' });
  assert.equal(validateDuration({ duration_type: 'fixed', ends_on: '2026-11-26' }, { now: NOW }).error, null); // النهارده مسموح
  assert.match(validateDuration({ duration_type: 'fixed', ends_on: '2026-11-25' }, { now: NOW }).error, /النهارده أو بعده/);
  assert.match(validateDuration({ duration_type: 'fixed', ends_on: '2026-13-45' }, { now: NOW }).error, /مش صحيح/);
  assert.match(validateDuration({ duration_type: 'fixed', ends_on: 'غدا' }, { now: NOW }).error, /مش صحيح/);
  assert.match(validateDuration({ duration_type: 'recurring', cycle_days: '' }, { now: NOW }).error, /مطلوب للغرفة المستمرة/);
  assert.equal(validateDuration({ duration_type: 'recurring', cycle_days: '30', ends_on: '2026-12-31' }, { now: NOW }).values.ends_on, null); // النهاية للمؤقتة بس
  for (const bad of ['0', '3661', '1.5', 'x', '-3']) assert.match(validateDuration({ duration_type: 'recurring', cycle_days: bad }, { now: NOW }).error, /الدورة/, bad);
  assert.match(validateDuration({ duration_type: '' }, { now: NOW }).error, /نوع المدة/);
  assert.match(validateDuration({ duration_type: 'weekly' }, { now: NOW }).error, /نوع المدة/);
});

test('قبول طلب: الحالة السليمة والرفض', () => {
  const form = { ...emptyApproveForm({ capacity: 8 }), total_price: '400.50', cycle_days: '30', duration_type: 'recurring' };
  assert.equal(form.capacity, '8');
  const { error, values } = validateApproveForm(form, { now: NOW });
  assert.equal(error, null);
  assert.deepEqual(values, { total_price: 400.5, capacity: 8, duration_type: 'recurring', cycle_days: 30, ends_on: null });
  const bad = (patch) => validateApproveForm({ ...form, ...patch }, { now: NOW }).error;
  assert.match(bad({ total_price: '' }), /مطلوب/);
  for (const v of ['0', '-5', '10.999', 'abc', '1e3']) assert.match(bad({ total_price: v }), /السعر/, v);
  for (const v of ['', '0', '2.5', 'x', '10001']) assert.match(bad({ capacity: v }), /السعة/, v);
  assert.match(bad({ cycle_days: '' }), /الدورة/);
  assert.equal(emptyApproveForm(null).capacity, '');
});

test('سبب الرفض', () => {
  assert.equal(validateRejectReason('  مش مناسب  ').reason, 'مش مناسب');
  assert.match(validateRejectReason('ab').error, /3 حروف/);
  assert.match(validateRejectReason('   ').error, /مطلوب/);
  assert.match(validateRejectReason('x'.repeat(301)).error, /300/);
  assert.equal(validateRejectReason('abc').error, null);
});

const goodRoom = { name: 'غرفة الثانوية', description: 'وصف', goal: 'نذاكر سوا', category: 'girls', min_members: '3', capacity: '10', total_price: '500', duration_type: 'fixed', cycle_days: '30', ends_on: '' };

test('غرفة عامة: الحالة السليمة', () => {
  const { error, values } = validatePublicRoomForm(goodRoom, { now: NOW });
  assert.equal(error, null);
  assert.deepEqual(values, { name: 'غرفة الثانوية', description: 'وصف', goal: 'نذاكر سوا', category: 'girls', min_members: 3, capacity: 10, total_price: 500, duration_type: 'fixed', cycle_days: 30, ends_on: null });
  assert.equal(validatePublicRoomForm({ ...goodRoom, description: ' ', goal: '' }, { now: NOW }).values.description, null);
});

test('غرفة عامة: كل حد بيترفض برسالة', () => {
  const bad = (patch) => validatePublicRoomForm({ ...goodRoom, ...patch }, { now: NOW }).error;
  assert.match(bad({ name: '  ' }), /اسم الغرفة/);
  assert.match(bad({ name: 'x'.repeat(81) }), /80/);
  assert.match(bad({ description: 'x'.repeat(501) }), /500/);
  assert.match(bad({ goal: 'x'.repeat(201) }), /200/);
  for (const v of ['', 'other']) assert.match(bad({ category: v }), /فئة/, v);
  for (const v of ['', '0', '1.5', 'x']) assert.match(bad({ min_members: v }), /الحد الأدنى/, v);
  for (const v of ['', '0', 'x']) assert.match(bad({ capacity: v }), /السعة/, v);
  assert.match(bad({ min_members: '11' }), /أقل من أو يساوي/);
  assert.equal(bad({ min_members: '10' }), null); // الحد الأدنى = السعة مسموح
  assert.match(bad({ total_price: '' }), /السعر/);
  assert.match(bad({ total_price: '0' }), /السعر/);
  assert.match(bad({ duration_type: 'recurring', cycle_days: '' }), /الدورة/);
  assert.equal(emptyPublicRoomForm().category, ''); // الفئة لازم تتختار صراحة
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
  for (const v of ['0', '-1', '5.555', 'x']) assert.match(bad({ amount: v }), /المبلغ/, v);
  for (const v of ['', '0', '1.5', 'x']) assert.match(bad({ seats: v }), /المقاعد/, v);
  assert.match(bad({ reference: 'x'.repeat(101) }), /المرجعي/);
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

test('الأكواد: الفلتر مستخدم / غير مستخدم', () => {
  const rows = [
    normalizeCodeRow({ id: 1, code: 'AAAABBBB', used_by: 'u1', used_at: 't' }),
    normalizeCodeRow({ id: 2, code: 'CCCCDDDD', used_by: null }),
    normalizeCodeRow({ code: 'EEEEFFFF' }),
  ];
  assert.equal(rows[2].key, 'EEEEFFFF');
  assert.equal(filterCodes(rows, 'used').length, 1);
  assert.equal(filterCodes(rows, 'unused').length, 2);
  assert.equal(filterCodes(rows, 'all').length, 3);
});

test('كل الغرف: تطبيع صف الدالة وأسماء بديلة', () => {
  const row = normalizeOverviewRow({ room_id: 'r1', name: 'أ', kind: 'public', status: 'active', capacity: 10, active_member_count: 4, paid_seats: 3, total_price: '500.00', owner_name: 'منى', end_date: '2026-12-01' });
  assert.equal(row.id, 'r1');
  assert.equal(row.activeMembers, 4);
  assert.equal(row.paidSeats, 3);
  assert.equal(row.totalSeats, 10); // بيرجع للسعة لو مفيش total_seats
  assert.equal(row.price, '500.00');
  assert.equal(row.endsAt, '2026-12-01');
  const empty = normalizeOverviewRow({});
  assert.equal(empty.id, null);
  assert.equal(empty.price, null);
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

test('صفوف الأعضاء والمدفوعات', () => {
  assert.deepEqual(normalizeMember({ room_id: 'r', user_id: 'u', role: 'owner', status: 'active', created_at: 't' }), { id: 'r:u', userId: 'u', role: 'owner', status: 'active', joinedAt: 't' });
  const p = normalizePayment({ id: 1, room_id: 'r', user_id: 'u', amount: 10, seats: 1, reference: 'x', confirmed_by: 'a', confirmed_at: 't', provider: 'manual' });
  assert.equal(p.payerId, 'u');
  assert.equal(p.provider, 'manual');
  assert.equal(normalizePayment({ payer_id: 'p', user_id: 'u' }).payerId, 'p');
});

test('باراميترات الدوال', () => {
  const approve = buildApproveParams('r1', { total_price: 400, capacity: 8, duration_type: 'fixed', cycle_days: null, ends_on: '2026-12-01' });
  assert.equal(approve.p_approve, true);
  assert.equal(approve.p_reject_reason, null);
  assert.equal(approve.p_room_id, 'r1');
  const reject = buildRejectParams('r1', 'سبب');
  assert.equal(reject.p_approve, false);
  assert.equal(reject.p_reject_reason, 'سبب');
  assert.equal(reject.p_total_price, null);
  assert.equal(Object.keys(approve).sort().join(), Object.keys(reject).sort().join()); // نفس الدالة بنفس الباراميترات
  assert.deepEqual(buildSetStatusParams('r1', 'closed'), { p_room_id: 'r1', p_status: 'closed' });
  assert.equal(buildReissueParams('abcd-efgh').p_code, 'ABCDEFGH');
  const pay = buildConfirmPaymentParams({ room_id: 'r', payer_id: 'u', amount: 5, seats: 1, reference: null, note: null });
  assert.deepEqual(Object.keys(pay), ['p_room_id', 'p_payer_id', 'p_amount', 'p_seats', 'p_reference', 'p_note']);
  assert.equal(buildCreatePublicParams({ name: 'n', description: null, goal: null, category: 'mixed', min_members: 2, capacity: 5, duration_type: 'fixed', cycle_days: null, ends_on: null, total_price: 1 }).p_category, 'mixed');
});

test('محاولات الأكواد: التجميع والترتيب', () => {
  const rows = [
    { user_id: 'a', created_at: '2026-11-26T10:00:00Z' },
    { user_id: 'b', created_at: '2026-11-26T11:00:00Z' },
    { user_id: 'a', created_at: '2026-11-26T12:00:00Z' },
    { user_id: null, created_at: 'x' },
  ];
  const groups = groupAttempts(rows);
  assert.deepEqual(groups.map((g) => [g.userId, g.count]), [['a', 2], ['b', 1]]);
  assert.equal(groups[0].last, '2026-11-26T12:00:00Z');
  assert.deepEqual(groupAttempts([]), []);
});
