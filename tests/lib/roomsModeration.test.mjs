import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BANNED_WORDS_MAX, SANCTION_LEVELS, addBannedWord, buildAnnouncementParams, buildApplySanctionParams, buildDecideRemovalParams, buildDecideReviewParams,
  buildDeleteMessageParams, buildPinParams, buildResolveReportParams, buildRevokeSanctionParams, categoryInfo, emptySanctionForm, isSanctionActive,
  isShortBannedWord, levelInfo, messageState, normalizeArabic, normalizeWordList, removeBannedWord, reportStatusInfo, sanctionConfirmText,
  sortReports, suggestNextLevel, validateAnnouncement, validateDecisionNote, validateSanctionForm,
} from '../../src/lib/roomsModeration.js';
import { LIMIT_FIELDS, LIMIT_FLAGS, limitChanges, limitsToForm, termsVersionRaised, validateLimits } from '../../src/lib/rooms.js';

const NOW = Date.parse('2026-11-26T10:00:00Z');

test('تصنيف البلاغات: التهديد والمعلومات الشخصية أولوية', () => {
  assert.equal(categoryInfo('threat').urgent, true);
  assert.equal(categoryInfo('personal_info').urgent, true);
  for (const c of ['bullying', 'abuse', 'harassment', 'inappropriate', 'rules']) assert.equal(categoryInfo(c).urgent, false, c);
  assert.equal(categoryInfo('x').label, 'x');
  assert.equal(reportStatusInfo('open').label, 'مفتوح');
  assert.equal(new Set(['open', 'reviewing', 'resolved', 'dismissed'].map((s) => reportStatusInfo(s).dot)).size, 4);
});

test('ترتيب البلاغات: الخطير المفتوح الأول، وبعده الأحدث، والمقفول آخر حاجة', () => {
  const rows = [
    { id: 1, category: 'rules', status: 'open', created_at: '2026-11-26T09:00:00Z' },
    { id: 2, category: 'threat', status: 'open', created_at: '2026-11-20T09:00:00Z' },
    { id: 3, category: 'threat', status: 'resolved', created_at: '2026-11-26T11:00:00Z' },
    { id: 4, category: 'bullying', status: 'reviewing', created_at: '2026-11-26T10:00:00Z' },
    { id: 5, category: 'personal_info', status: 'reviewing', created_at: '2026-11-25T10:00:00Z' },
  ];
  assert.deepEqual(sortReports(rows).map((r) => r.id), [5, 2, 4, 1, 3]);
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4, 5]); // الأصل مابيتغيّرش
});

test('ملاحظة القرار', () => {
  assert.deepEqual(validateDecisionNote('  تم  '), { error: null, note: 'تم' });
  assert.deepEqual(validateDecisionNote('   '), { error: null, note: null });
  assert.deepEqual(validateDecisionNote(null), { error: null, note: null });
  assert.match(validateDecisionNote('', { required: true }).error, /ملاحظة القرار/);
  assert.match(validateDecisionNote('ab', { required: true }).error, /3 حروف/);
  assert.match(validateDecisionNote('x'.repeat(501)).error, /500/);
});

test('مستويات العقوبة: الترتيب والتأثير والقيود', () => {
  assert.deepEqual(SANCTION_LEVELS.map((l) => l.value), ['notice', 'warning', 'restrict', 'suspend', 'remove', 'ban']);
  assert.deepEqual(SANCTION_LEVELS.filter((l) => l.needsExpiry).map((l) => l.value), ['restrict', 'suspend']);
  assert.deepEqual(SANCTION_LEVELS.filter((l) => l.confirm).map((l) => l.value), ['remove', 'ban']);
  assert.deepEqual(SANCTION_LEVELS.filter((l) => l.needsRoom).map((l) => l.value), ['remove']);
  assert.equal(levelInfo('restrict').label, 'تقييد');
  assert.equal(levelInfo('x').label, 'x');
});

test('التدرج المقترح من تاريخ الطالب', () => {
  assert.equal(suggestNextLevel([]), 'notice');
  assert.equal(suggestNextLevel(null), 'notice');
  assert.equal(suggestNextLevel([{ level: 'notice' }]), 'warning');
  assert.equal(suggestNextLevel([{ level: 'warning' }, { level: 'notice' }]), 'restrict'); // بأعلى مستوى اتطبّق
  assert.equal(suggestNextLevel([{ level: 'suspend' }]), 'remove');
  assert.equal(suggestNextLevel([{ level: 'remove' }]), 'ban');
  assert.equal(suggestNextLevel([{ level: 'ban' }]), 'ban'); // آخر مستوى
  assert.equal(suggestNextLevel([{ level: 'suspend', revoked_at: 't' }, { level: 'warning' }]), 'restrict'); // الملغي مابيتحسبش
  assert.equal(suggestNextLevel([{ level: 'weird' }]), 'notice');
});

test('العقوبة السارية', () => {
  assert.equal(isSanctionActive({ level: 'restrict', expires_at: '2026-11-27T00:00:00Z' }, NOW), true);
  assert.equal(isSanctionActive({ level: 'restrict', expires_at: '2026-11-25T00:00:00Z' }, NOW), false);
  assert.equal(isSanctionActive({ level: 'ban', expires_at: null }, NOW), true);
  assert.equal(isSanctionActive({ level: 'ban', expires_at: null, revoked_at: 't' }, NOW), false);
});

const student = { id: 'u1', name: 'سارة' };

test('عقوبة: التنبيه والإنذار من غير تاريخ', () => {
  const ok = validateSanctionForm({ ...emptySanctionForm({ student }), level: 'warning', reason: 'ألفاظ', expires_at: '2030-01-01T10:00' }, { now: NOW });
  assert.equal(ok.error, null);
  assert.deepEqual(ok.values, { user_id: 'u1', room_id: null, level: 'warning', reason: 'ألفاظ', report_id: null, expires_at: null }); // الانتهاء مابيتبعتش
});

test('عقوبة: التقييد والتعليق لازم تاريخ مستقبلي بتوقيت القاهرة', () => {
  const form = { ...emptySanctionForm({ student, room_id: 'r1', report_id: 'rep1' }), level: 'restrict', reason: 'تنمر' };
  const ok = validateSanctionForm({ ...form, expires_at: '2026-12-01T18:00' }, { now: NOW });
  assert.equal(ok.error, null);
  assert.equal(ok.values.expires_at, '2026-12-01T16:00:00.000Z');
  assert.equal(ok.values.room_id, 'r1');
  assert.equal(ok.values.report_id, 'rep1');
  assert.match(validateSanctionForm({ ...form, expires_at: '' }, { now: NOW }).error, /تاريخ انتهاء/);
  assert.match(validateSanctionForm({ ...form, expires_at: 'x' }, { now: NOW }).error, /تاريخ انتهاء/);
  assert.match(validateSanctionForm({ ...form, expires_at: '2026-11-26T11:00' }, { now: NOW }).error, /المستقبل/); // 09:00Z، قبل الدلوقتي
  assert.match(validateSanctionForm({ ...form, level: 'suspend', expires_at: '2020-01-01T10:00' }, { now: NOW }).error, /المستقبل/);
  assert.equal(validateSanctionForm({ ...form, level: 'suspend', expires_at: '2026-12-01T18:00' }, { now: NOW }).error, null);
});

test('عقوبة: الإزالة لازم غرفة، والحظر العام من غير غرفة مسموح', () => {
  const base = { ...emptySanctionForm({ student }), reason: 'سبب' };
  assert.match(validateSanctionForm({ ...base, level: 'remove' }, { now: NOW }).error, /الغرفة/);
  assert.equal(validateSanctionForm({ ...base, level: 'remove', room_id: 'r1' }, { now: NOW }).error, null);
  const ban = validateSanctionForm({ ...base, level: 'ban' }, { now: NOW });
  assert.equal(ban.error, null);
  assert.equal(ban.values.room_id, null);
});

test('عقوبة: باقي الرفض', () => {
  const base = { ...emptySanctionForm({ student }), level: 'notice', reason: 'سبب' };
  const bad = (patch) => validateSanctionForm({ ...base, ...patch }, { now: NOW }).error;
  assert.match(bad({ student: null }), /الطالب/);
  assert.match(bad({ level: 'death' }), /مستوى/);
  for (const r of ['', ' ', 'ab']) assert.match(bad({ reason: r }), /سبب/, JSON.stringify(r));
  assert.equal(bad({ reason: 'abc' }), null);
  assert.match(bad({ reason: 'x'.repeat(501) }), /500/);
});

test('نص التأكيد: الإزالة والحظر بس', () => {
  assert.equal(sanctionConfirmText({ level: 'warning', room_id: null }, 'سارة', null), null);
  assert.equal(sanctionConfirmText({ level: 'suspend', room_id: 'r' }, 'سارة', 'غ'), null);
  assert.match(sanctionConfirmText({ level: 'remove', room_id: 'r1' }, 'سارة', 'غرفة أ'), /إزالة سارة من غرفة "غرفة أ"/);
  assert.match(sanctionConfirmText({ level: 'ban', room_id: 'r1' }, 'سارة', 'غرفة أ'), /حظر سارة من غرفة "غرفة أ"/);
  const global = sanctionConfirmText({ level: 'ban', room_id: null }, 'سارة', null);
  assert.match(global, /عام من نظام الغرف كله/);
  assert.match(global, /مش هيقدر ينضم لأي غرفة/);
});

test('باراميترات القرارات بالأسماء من العقد', () => {
  assert.deepEqual(buildResolveReportParams('r', 'resolved', 'ن'), { p_report_id: 'r', p_status: 'resolved', p_note: 'ن' });
  assert.deepEqual(buildDecideRemovalParams('q', true, null), { p_request_id: 'q', p_approve: true, p_note: null });
  assert.deepEqual(buildDeleteMessageParams(5, 'س'), { p_message_id: 5, p_reason: 'س' });
  assert.deepEqual(buildDecideReviewParams('q', 'dismissed', 'ن'), { p_request_id: 'q', p_status: 'dismissed', p_note: 'ن' });
  assert.deepEqual(buildApplySanctionParams({ user_id: 'u', room_id: null, level: 'ban', reason: 'س', report_id: null, expires_at: null }),
    { p_user_id: 'u', p_room_id: null, p_level: 'ban', p_reason: 'س', p_report_id: null, p_expires_at: null });
  assert.deepEqual(buildRevokeSanctionParams('s'), { p_sanction_id: 's' });
  assert.deepEqual(buildAnnouncementParams('r', 'ب', true), { p_room_id: 'r', p_body: 'ب', p_pin: true });
  assert.deepEqual(buildAnnouncementParams('r', 'ب', undefined), { p_room_id: 'r', p_body: 'ب', p_pin: false });
  assert.deepEqual(buildPinParams(7, 1), { p_message_id: 7, p_pinned: true });
});

test('تطبيع العربي زي السيرفر', () => {
  assert.equal(normalizeArabic('إِنْسَـان'), 'انسان'); // تشكيل وتطويل وهمزة
  assert.equal(normalizeArabic('مدرسة'), 'مدرسه');
  assert.equal(normalizeArabic('على'), 'علي');
  assert.equal(normalizeArabic('ABC'), 'abc');
  assert.equal(normalizeArabic(null), '');
});

test('كلمات الغرف: إضافة وتكرار وحدود', () => {
  const a = addBannedWord([], '  كلمة  ');
  assert.equal(a.error, null);
  assert.deepEqual(a.list, ['كلمة']);
  // نفس الكلمة بتشكيل أو بهمزة مختلفة = مكررة (السيرفر بيطابق بالنسخة المطبّعة)
  assert.match(addBannedWord(['أحمق'], 'احمق').error, /موجودة بالفعل/);
  assert.match(addBannedWord(['مدرسة'], 'مَدرسَه').error, /موجودة بالفعل/);
  assert.match(addBannedWord([], '   ').error, /اكتب/);
  assert.match(addBannedWord([], '- - -').error, /حروف/);
  assert.match(addBannedWord([], 'x'.repeat(41)).error, /40/);
  assert.match(addBannedWord(Array.from({ length: BANNED_WORDS_MAX }, (_, i) => `w${i}`), 'جديدة').error, /للحد الأقصى/);
  const before = ['أ'];
  addBannedWord(before, 'ب');
  assert.deepEqual(before, ['أ']); // القايمة الأصلية مابتتغيّرش
  assert.deepEqual(removeBannedWord(['أ', 'ب'], 'أ'), ['ب']);
});

test('كلمات الغرف: القايمة المحفوظة بأشكال غريبة والكلمات القصيرة', () => {
  assert.deepEqual(normalizeWordList(['  أ ', '', 3, null, 'ب']), ['أ', 'ب']);
  assert.deepEqual(normalizeWordList(null), []);
  assert.deepEqual(normalizeWordList({}), []);
  assert.equal(isShortBannedWord('كلب'), true);
  assert.equal(isShortBannedWord('حمارر'), false);
  assert.equal(isShortBannedWord('أحمق'), false); // ٤ حروف = مش قصيرة
});

test('إعلان الأدمن', () => {
  assert.deepEqual(validateAnnouncement('  مرحبا  '), { error: null, body: 'مرحبا' });
  assert.match(validateAnnouncement('  ').error, /اكتب/);
  assert.match(validateAnnouncement('x'.repeat(1001)).error, /1000/);
  assert.equal(validateAnnouncement('x'.repeat(1000)).error, null);
  assert.match(validateAnnouncement('x'.repeat(11), { max: 10 }).error, /10/);
});

test('حالة الرسالة', () => {
  assert.equal(messageState({}), 'visible');
  assert.equal(messageState({ hidden_at: 't' }), 'hidden');
  assert.equal(messageState({ deleted_at: 't' }), 'deleted');
  assert.equal(messageState({ hidden_at: 't', deleted_at: 't' }), 'deleted'); // المحذوف أقوى
});

test('حدود المحادثة في الإعدادات', () => {
  const keys = LIMIT_FIELDS.map((f) => f.key);
  for (const k of ['max_message_length', 'max_announcement_length', 'chat_rate_per_minute', 'chat_page_size', 'max_pinned_messages', 'max_reports_per_day', 'chat_retention_days', 'terms_version']) {
    assert.ok(keys.includes(k), k);
  }
  assert.deepEqual(LIMIT_FLAGS.map((f) => f.key), ['realtime_enabled']);
  const form = limitsToForm(null);
  assert.equal(form.max_message_length, '500');
  assert.equal(form.chat_page_size, '50');
  assert.equal(form.chat_retention_days, '90');
  assert.equal(form.terms_version, '1');
  assert.equal(form.realtime_enabled, true);
  assert.equal(limitsToForm({ realtime_enabled: false }).realtime_enabled, false);
  assert.equal(limitsToForm({ realtime_enabled: 'no' }).realtime_enabled, true); // غير boolean = الافتراضي
});

test('حدود المحادثة: الفحص والحفظ', () => {
  const form = limitsToForm(null);
  assert.equal(validateLimits(form).value.realtime_enabled, true);
  assert.equal(validateLimits({ ...form, realtime_enabled: false }).value.realtime_enabled, false);
  assert.equal(validateLimits({ ...form, chat_page_size: '100' }).error, null);
  assert.match(validateLimits({ ...form, chat_page_size: '101' }).error, /من 1 لـ 100/); // أقصى ١٠٠ زي السيرفر
  assert.match(validateLimits({ ...form, chat_rate_per_minute: '0' }).error, /الدقيقة/);
  assert.match(validateLimits({ ...form, terms_version: 'x' }).error, /الشروط/);
});

test('تغييرات الحدود ورفع نسخة الشروط', () => {
  const form = limitsToForm(null);
  const { value } = validateLimits({ ...form, realtime_enabled: false, terms_version: '2', chat_rate_per_minute: '5' });
  const changes = limitChanges(form, value);
  assert.deepEqual(changes['المحادثة اللحظية (Realtime)'], { from: 'شغّالة', to: 'متوقفة' });
  assert.equal(Object.keys(changes).length, 3);
  const notif = limitsToForm(null);
  assert.deepEqual([notif.reminder_minutes, notif.task_reminder_hours, notif.notifications_retention_days], ['30', '24', '30']);
  assert.match(validateLimits({ ...notif, reminder_minutes: '0' }).error, /دقيقة/);
  assert.equal(validateLimits({ ...notif, task_reminder_hours: '48' }).value.task_reminder_hours, 48);
  assert.equal(termsVersionRaised(form, value), true);
  assert.equal(termsVersionRaised(form, validateLimits(form).value), false);
  assert.equal(termsVersionRaised({ ...form, terms_version: '3' }, value), false); // تنزيل النسخة مش رفع
  assert.deepEqual(limitChanges(form, validateLimits(form).value), {});
});
