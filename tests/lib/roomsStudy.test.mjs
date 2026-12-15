import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONTROL_LEVELS, controlChanges, controlToValue, defaultControl, normalizeControl, validateControl,
} from '../../src/lib/rooms.js';
import { GROWTH_SETTINGS, settingChanges, settingToForm, settingToValue, validateSetting } from '../../src/lib/roomsGrowth.js';
import { ACHIEVEMENT_METRICS, metricLabel } from '../../src/lib/achievementMetrics.js';
import {
  DAILY_COUNT_MAX, STUDY_RPC, awardsResultText, buildEndSessionParams, buildResolveProfileReportParams, buildRoomSessionsParams, buildSessionMembersParams,
  buildSetDailyCountParams, buildSetStudyMaxParams, formatSeconds, isSessionOpen, minutesToHours, normalizeProfileReport, normalizeSession, normalizeSessionMember,
  purgeResultText, safeAvatarUrl, sortProfileReports, validateDailyCount, validateSessionMaxHours,
} from '../../src/lib/roomsStudy.js';

test('مستويات الإيقاف الجديدة: study / tasks / catchup / awards بنفس الشكل { enabled, message }', () => {
  const keys = CONTROL_LEVELS.map((l) => l.key);
  for (const key of ['study', 'tasks', 'catchup', 'awards']) assert.ok(keys.includes(key), key);
  const labels = Object.fromEntries(CONTROL_LEVELS.map((l) => [l.key, l.label]));
  assert.deepEqual([labels.study, labels.tasks, labels.catchup, labels.awards], ['جلسات المذاكرة', 'المهام اليومية', 'تصنيف التراكمات', 'المكافآت']);
  const d = defaultControl();
  assert.equal(Object.keys(d).length, CONTROL_LEVELS.length); // مفيش مستوى ناقص من الافتراضي
  assert.equal(d.all.enabled, false);
});

test('إعداد قديم من غير المفاتيح الجديدة بيتطبّع من غير ما يقع، وحفظه بيحتفظ بالباقي', () => {
  const old = { all: { enabled: true, message: 'x' }, chat: { enabled: false, message: 'ش' }, new_joins: { enabled: true }, new_rooms: { enabled: true }, extra: 1 };
  const n = normalizeControl(old);
  assert.deepEqual(n.study, { enabled: true, message: '' });
  assert.deepEqual(n.chat, { enabled: false, message: 'ش' });
  assert.equal(validateControl(n), null);
  const value = controlToValue({ ...n, study: { enabled: false, message: ' موقوف ' } }, old);
  assert.equal(value.extra, 1);
  assert.deepEqual(value.study, { enabled: false, message: 'موقوف' });
  assert.deepEqual(controlChanges(n, { ...n, awards: { enabled: false, message: '' } }), { 'المكافآت': { from: 'شغّال', to: 'متوقف' } });
  assert.match(validateControl({ ...n, tasks: { enabled: true, message: 'x'.repeat(201) } }), /المهام اليومية/);
});

test('إعدادات rooms_study: الافتراضيات والفحص', () => {
  assert.deepEqual(settingToForm('rooms_study', null), { beat_max_gap_seconds: '150', recent_seconds: '150', idle_close_minutes: '30', max_sessions_per_day: '6', board_limit: '50' });
  assert.equal(validateSetting('rooms_study', settingToForm('rooms_study', null)).error, null);
  for (const bad of ['', '0', '-1', '2.5', 'x']) assert.match(validateSetting('rooms_study', { ...settingToForm('rooms_study', null), board_limit: bad }).error, /لوحة الجلسة/, bad);
  const form = settingToForm('rooms_study', null);
  const { value } = validateSetting('rooms_study', { ...form, idle_close_minutes: '45' });
  assert.equal(settingToValue(value, { legacy: 1 }).legacy, 1);
  assert.deepEqual(settingChanges('rooms_study', form, value), { 'قفل الجلسة بعد خمول (دقيقة)': { from: 30, to: 45 } });
});

test('إعدادات rooms_awards: الافتراضيات من الـTODO', () => {
  assert.deepEqual(settingToForm('rooms_awards', null), {
    min_members: '3', weeks_back: '4', min_study_minutes: '60', consistent_day_minutes: '30', min_consistent_days: '3', min_tasks_done: '5', streak_day_minutes: '10',
  });
  assert.equal(GROWTH_SETTINGS.rooms_awards.fields.length, 7);
  assert.match(validateSetting('rooms_awards', { ...settingToForm('rooms_awards', null), min_tasks_done: '0' }).error, /مهام/);
});

test('أنواع الإنجازات: الأربعة الجديدة بعد الخمسة القديمة', () => {
  assert.deepEqual(ACHIEVEMENT_METRICS.slice(0, 5).map((m) => m.value), ['study_hours', 'tasks', 'sessions', 'streak', 'subjects_completed']);
  assert.deepEqual(ACHIEVEMENT_METRICS.filter((m) => m.rooms).map((m) => m.value), ['room_study_hours', 'room_streak', 'room_tasks_done', 'room_awards']);
  assert.equal(new Set(ACHIEVEMENT_METRICS.map((m) => m.value)).size, 9);
  assert.equal(metricLabel('room_awards'), 'عدد مكافآت الغرف');
  assert.equal(metricLabel('weird'), 'weird');
});

test('أقصى مدة للجلسة: ساعات في الواجهة ودقايق في السيرفر (٣٠ لـ ٩٦٠)', () => {
  assert.deepEqual(validateSessionMaxHours('2'), { error: null, minutes: 120 });
  assert.deepEqual(validateSessionMaxHours('1.5'), { error: null, minutes: 90 });
  assert.deepEqual(validateSessionMaxHours('0.5'), { error: null, minutes: 30 }); // الحد الأدنى
  assert.deepEqual(validateSessionMaxHours('16'), { error: null, minutes: 960 }); // الحد الأقصى
  assert.equal(validateSessionMaxHours('1,5').minutes, 90); // فاصلة عربية
  for (const bad of ['', ' ', '0', '0.4', '16.1', '17', '-1', 'x', '1.555']) assert.ok(validateSessionMaxHours(bad).error, JSON.stringify(bad));
  assert.equal(minutesToHours(90), '1.5');
  assert.equal(minutesToHours(120), '2');
  assert.equal(minutesToHours(null), '');
  assert.deepEqual(buildSetStudyMaxParams('r', 90), { p_room_id: 'r', p_minutes: 90 });
});

test('المهام اليومية: ١ لـ ١٢', () => {
  assert.deepEqual(validateDailyCount('5'), { error: null, count: 5 });
  assert.equal(validateDailyCount('1').error, null);
  assert.equal(validateDailyCount(String(DAILY_COUNT_MAX)).error, null);
  for (const bad of ['', '0', '13', '2.5', 'x', '-1']) assert.match(validateDailyCount(bad).error, /1 لـ 12/, bad);
  assert.deepEqual(buildSetDailyCountParams('r', 5), { p_room_id: 'r', p_count: 5 });
});

test('بلاغات الأسماء والصور: التطبيع والترتيب والباراميترات', () => {
  // v15: alias دايمًا null وdisplay_mode دايمًا real، فمبنحمّلهمش في الشكل المطبَّع حتى لو السيرفر لسه بيرجّعهم
  const r = normalizeProfileReport({ id: 'p1', room_id: 'r', reason: 'اسم مسيء', created_at: 't', target_user_id: 'u', real_name: 'سارة', alias: null, display_mode: 'real', avatar_kind: 'photo', avatar_url: 'https://x.com/a.png', reports_count: '3' });
  assert.deepEqual(r, { id: 'p1', roomId: 'r', reason: 'اسم مسيء', createdAt: 't', targetUserId: 'u', realName: 'سارة', avatarKind: 'photo', avatarUrl: 'https://x.com/a.png', reportsCount: 3 });
  assert.ok(!('alias' in r) && !('displayMode' in r));
  assert.equal(normalizeProfileReport({}).reportsCount, 1);
  const rows = [{ id: 'a', reportsCount: 1, createdAt: '2026-12-02' }, { id: 'b', reportsCount: 3, createdAt: '2026-11-01' }, { id: 'c', reportsCount: 1, createdAt: '2026-12-03' }];
  assert.deepEqual(sortProfileReports(rows).map((x) => x.id), ['b', 'c', 'a']);
  assert.deepEqual(sortProfileReports(null), []);
  assert.deepEqual(buildResolveProfileReportParams('p1', true), { p_report_id: 'p1', p_reset: true });
  assert.deepEqual(buildResolveProfileReportParams('p1', 0), { p_report_id: 'p1', p_reset: false });
});

test('الصورة الجاية من الطالب: https بس', () => {
  assert.equal(safeAvatarUrl('https://example.com/a.png'), 'https://example.com/a.png');
  assert.equal(safeAvatarUrl('  https://example.com/a.png  '), 'https://example.com/a.png');
  for (const bad of ['http://example.com/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '//example.com/a.png', 'ftp://x.com/a', 'https://', '', null, undefined, 5, `https://x.com/${'a'.repeat(2100)}`]) {
    assert.equal(safeAvatarUrl(bad), null, String(bad).slice(0, 40));
  }
});

test('الجلسات: التطبيع والحالة والأعضاء', () => {
  const s = normalizeSession({ id: 's', starts_at: 'a', ends_at: 'b', ended_at: null, max_minutes: 120, participants: '4', total_seconds: '5400' });
  assert.deepEqual(s, { id: 's', startsAt: 'a', endsAt: 'b', endedAt: null, maxMinutes: 120, participants: 4, totalSeconds: 5400 });
  assert.equal(isSessionOpen(s), true);
  assert.equal(isSessionOpen({ ...s, endedAt: 't' }), false);
  const m = normalizeSessionMember({ user_id: 'u', real_name: 'سارة', shown_as: { name: 'سارة', kind: 'real', value: null }, seconds: '3700', in_session: true });
  assert.deepEqual(m, { userId: 'u', realName: 'سارة', seconds: 3700, inSession: true }); // shown_as مبنعرضوش (v15: نفس الاسم الحقيقي)
  assert.ok(!('shownName' in m));
  assert.equal(normalizeSessionMember({ in_session: 'yes' }).inSession, false); // boolean فعلي بس
  assert.deepEqual(buildRoomSessionsParams('r'), { p_room_id: 'r' });
  assert.deepEqual(buildSessionMembersParams('s'), { p_session_id: 's' });
  assert.deepEqual(buildEndSessionParams('s'), { p_session_id: 's' });
});

test('تنسيق الثواني', () => {
  assert.equal(formatSeconds(0), 'أقل من دقيقة');
  assert.equal(formatSeconds(59), 'أقل من دقيقة');
  assert.equal(formatSeconds(60), '1 د');
  assert.equal(formatSeconds(3600), '1 س');
  assert.equal(formatSeconds(3720), '1 س 2 د');
  assert.equal(formatSeconds(-5), 'أقل من دقيقة');
  assert.equal(formatSeconds('x'), 'أقل من دقيقة');
});

test('ردود التنضيف وتوزيع المكافآت (شكل الرد مش متوصّف: بنتحمّل أي شكل)', () => {
  assert.equal(purgeResultText(12), 'اتنضّفت البيانات القديمة (12 صف)');
  assert.equal(purgeResultText('7'), 'اتنضّفت البيانات القديمة (7 صف)');
  assert.equal(purgeResultText(0), 'مفيش بيانات قديمة تتمسح');
  for (const v of [null, undefined, {}, [], '']) assert.equal(purgeResultText(v), 'اتنضّفت البيانات القديمة', JSON.stringify(v));
  assert.equal(awardsResultText(3), 'اتوزّع 3 مكافآت جديدة');
  assert.equal(awardsResultText(1), 'اتوزّع 1 مكافأة جديدة');
  assert.match(awardsResultText(0), /مفيش مكافآت جديدة/);
  for (const v of [null, undefined, 'x', '']) assert.equal(awardsResultText(v), 'اتنفّذ التوزيع', String(v));
  assert.deepEqual(Object.values(STUDY_RPC).length, 9);
});
