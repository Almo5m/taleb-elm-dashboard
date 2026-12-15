import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCESS_MODES, GROWTH_SETTINGS, INVITE_GRANT_MAX, accessModeLabel, buildCreateTrialParams, buildGrantInvitesParams, buildInviteTree, buildSetAccessParams,
  buildTopStudentsParams, emptyTrialForm, fastUsedInvites, freeUsageCount, heavyInviters, inviteStats, isAccessActive, normalizeTopStudent, passStats,
  rewardQuotaLabel, settingChanges, settingToForm, settingToValue, trialUsage, validateInviteGrant, validateRewardQuota, validateSetting,
  validateTopStudentsQuery, validateTrialForm,
} from '../../src/lib/roomsGrowth.js';

test('الإعدادات: الافتراضيات من الـTODO', () => {
  assert.deepEqual(settingToForm('rooms_trial', null), { max_per_student: '1' });
  assert.deepEqual(settingToForm('rooms_rewards', null), {
    enabled: false, days_required: '12', window_days: '30', min_minutes_per_day: '20', pass_validity_days: '30', max_passes_per_month: '1',
  });
  assert.deepEqual(settingToForm('rooms_access', null), { mode: 'open' });
  assert.deepEqual(settingToForm('rooms_invites', null), { codes_per_member: '3', activation_days: '3', max_bonus_codes: '5' });
  assert.equal(settingToForm('rooms_access', { mode: 'weird' }).mode, 'open');
  assert.equal(settingToForm('rooms_access', { mode: 'invite_only' }).mode, 'invite_only');
  assert.equal(settingToForm('rooms_rewards', { enabled: 'yes' }).enabled, false);
  assert.equal(settingToForm('rooms_rewards', { enabled: true, days_required: 0 }).days_required, '12'); // غير صالح = الافتراضي
  assert.deepEqual(Object.keys(GROWTH_SETTINGS), ['rooms_trial', 'rooms_rewards', 'rooms_access', 'rooms_presence', 'rooms_study', 'rooms_awards', 'rooms_invites']);
  assert.deepEqual(settingToForm('rooms_presence', null), { enabled: true, min_minutes: '10', group_day_min_members: '2' }); // الحضور شغّال افتراضيًا (عكس المكافآت)
  assert.equal(settingToForm('rooms_presence', { enabled: false }).enabled, false);
});

test('الإعدادات: الفحص', () => {
  const rewards = settingToForm('rooms_rewards', null);
  assert.equal(validateSetting('rooms_rewards', rewards).error, null);
  assert.equal(validateSetting('rooms_rewards', { ...rewards, enabled: true }).value.enabled, true);
  for (const bad of ['', '0', '-1', '2.5', 'x', '100001']) assert.match(validateSetting('rooms_rewards', { ...rewards, min_minutes_per_day: bad }).error, /دقايق/, bad);
  assert.match(validateSetting('rooms_rewards', { ...rewards, days_required: '31', window_days: '30' }).error, /نافذة الحساب/); // أيام أكتر من النافذة
  assert.equal(validateSetting('rooms_rewards', { ...rewards, days_required: '30', window_days: '30' }).error, null);
  assert.equal(validateSetting('rooms_access', { mode: 'invite_only' }).value.mode, 'invite_only');
  assert.match(validateSetting('rooms_access', { mode: 'closed' }).error, /الوضع/);
  assert.equal(validateSetting('rooms_trial', { max_per_student: '2' }).value.max_per_student, 2);
  assert.match(validateSetting('rooms_invites', { codes_per_member: '3', activation_days: '0', max_bonus_codes: '5' }).error, /أيام/);
});

test('الإعدادات: الحفظ بيحتفظ بالحقول الزيادة، والتغييرات للسجل', () => {
  const form = settingToForm('rooms_rewards', null);
  const { value } = validateSetting('rooms_rewards', { ...form, enabled: true, days_required: '10' });
  assert.equal(settingToValue(value, { legacy: 1 }).legacy, 1);
  assert.equal(settingToValue(value, null).enabled, true);
  const changes = settingChanges('rooms_rewards', form, value);
  assert.deepEqual(changes['مكافآت الانتظام شغّالة'], { from: 'متوقف', to: 'شغّال' });
  assert.deepEqual(changes['أيام المذاكرة المطلوبة'], { from: 12, to: 10 });
  assert.equal(Object.keys(changes).length, 2);
  const access = settingToForm('rooms_access', null);
  assert.deepEqual(settingChanges('rooms_access', access, { mode: 'invite_only' })['الوضع'], { from: 'مفتوح لكل الطلاب', to: 'بالدعوة فقط' });
  assert.deepEqual(settingChanges('rooms_access', access, { mode: 'open' }), {});
  assert.equal(ACCESS_MODES.length, 2);
  assert.equal(accessModeLabel('x'), 'x');
});

const goodTrial = { ...emptyTrialForm(), name: 'تجربة الثانوية', audience: 'mixed', min_members: '3', capacity: '20', duration_days: '14' };

test('غرفة تجربة: الحالة السليمة', () => {
  const { error, values } = validateTrialForm(goodTrial);
  assert.equal(error, null);
  assert.deepEqual(values, { name: 'تجربة الثانوية', description: null, goal: null, audience: 'mixed', min_members: 3, capacity: 20, duration_days: 14 });
  assert.deepEqual(Object.keys(buildCreateTrialParams(values)), ['p_name', 'p_description', 'p_goal', 'p_audience', 'p_min_members', 'p_capacity', 'p_duration_days']);
});

test('غرفة تجربة: كل حد بيترفض', () => {
  const bad = (patch) => validateTrialForm({ ...goodTrial, ...patch }).error;
  assert.match(bad({ name: 'x' }), /2 لـ 60/);
  assert.match(bad({ name: 'x'.repeat(61) }), /2 لـ 60/);
  assert.match(bad({ description: 'x'.repeat(501) }), /500/);
  assert.match(bad({ goal: 'x'.repeat(301) }), /300/);
  for (const a of ['', 'all']) assert.match(bad({ audience: a }), /فئة/, a);
  for (const m of ['', '0', 'x']) assert.match(bad({ min_members: m }), /الحد الأدنى/, m);
  for (const c of ['', '1', 'x']) assert.match(bad({ capacity: c }), /السعة/, c);
  assert.match(bad({ min_members: '21' }), /أقل من أو يساوي/);
  for (const d of ['', '0', '61', '1.5', 'x']) assert.match(bad({ duration_days: d }), /1 لـ 60/, d); // ١ لـ ٦٠ زي الـTODO
  assert.equal(bad({ duration_days: '60' }), null);
  assert.equal(bad({ duration_days: '1' }), null);
});

test('مقاعد المكافآت', () => {
  assert.deepEqual(validateRewardQuota('5', { capacity: 10 }), { error: null, value: 5 });
  assert.equal(validateRewardQuota('0').value, 0); // صفر = مش مؤهلة
  assert.equal(validateRewardQuota('10', { capacity: 10 }).error, null);
  assert.match(validateRewardQuota('11', { capacity: 10 }).error, /سعة الغرفة \(10\)/);
  for (const bad of ['', ' ', '-1', '1.5', 'x']) assert.ok(validateRewardQuota(bad).error, JSON.stringify(bad));
  assert.match(rewardQuotaLabel(0, 0), /مش مؤهلة/);
  assert.match(rewardQuotaLabel(null, null), /مش مؤهلة/);
  assert.equal(rewardQuotaLabel(5, 2), '2 مستخدم من 5');
});

test('أكتر الطلاب انتظامًا: الافتراضيات والحدود', () => {
  assert.deepEqual(validateTopStudentsQuery({ days: '', limit: '' }).values, { days: 30, limit: 50 });
  assert.deepEqual(validateTopStudentsQuery({ days: '7', limit: '10' }).values, { days: 7, limit: 10 });
  for (const d of ['0', '366', 'x', '1.5']) assert.match(validateTopStudentsQuery({ days: d, limit: '10' }).error, /الأيام/, d);
  for (const l of ['0', '501', 'x']) assert.match(validateTopStudentsQuery({ days: '30', limit: l }).error, /الطلاب/, l);
  assert.deepEqual(buildTopStudentsParams({ days: 30, limit: 50 }), { p_days: 30, p_limit: 50 });
  assert.deepEqual(normalizeTopStudent({ user_id: 'u', name: 'س', study_days: '12', total_minutes: 480, has_access: true }), { userId: 'u', name: 'س', studyDays: 12, totalMinutes: 480, hasAccess: true });
  assert.equal(normalizeTopStudent({ has_access: 'true' }).hasAccess, false); // boolean فعلي بس
});

test('منح الوصول والأكواد الزيادة', () => {
  assert.deepEqual(buildSetAccessParams('u', true), { p_user_id: 'u', p_grant: true });
  assert.deepEqual(buildSetAccessParams('u', 0), { p_user_id: 'u', p_grant: false });
  assert.deepEqual(validateInviteGrant('3'), { error: null, count: 3 });
  assert.equal(validateInviteGrant(String(INVITE_GRANT_MAX)).error, null);
  for (const c of ['', '0', '21', '1.5', 'x']) assert.match(validateInviteGrant(c).error, /1 لـ 20/, c);
  assert.deepEqual(buildGrantInvitesParams('u', 5), { p_user_id: 'u', p_count: 5 });
});

const acc = (user, by, at, extra = {}) => ({ user_id: user, via: by ? 'invite' : 'admin', invited_by: by, granted_at: at, revoked_at: null, ...extra });

test('شجرة الدعوات: جذور وأطفال بالتدريج', () => {
  const rows = [
    acc('c', 'a', '2026-11-03'), acc('a', null, '2026-11-01'), acc('b', 'a', '2026-11-02'), acc('d', 'b', '2026-11-04'), acc('z', null, '2026-11-05'),
  ];
  const tree = buildInviteTree(rows);
  assert.deepEqual(tree.map((n) => [n.row.user_id, n.depth]), [['a', 0], ['b', 1], ['d', 2], ['c', 1], ['z', 0]]);
  assert.equal(tree.find((n) => n.row.user_id === 'a').children, 2);
});

test('شجرة الدعوات: داعي مش في القايمة = جذر، وحماية من الدايرة', () => {
  assert.deepEqual(buildInviteTree([acc('x', 'ghost', '2026-11-01')]).map((n) => [n.row.user_id, n.depth]), [['x', 0]]);
  assert.deepEqual(buildInviteTree([acc('a', 'a', '2026-11-01')]).map((n) => n.row.user_id), ['a']); // بيدعي نفسه
  const cycle = buildInviteTree([acc('a', 'b', '2026-11-01'), acc('b', 'a', '2026-11-02'), acc('r', null, '2026-11-03')]);
  assert.ok(cycle.length <= 3); // مفيش loop لانهائي
  assert.deepEqual(buildInviteTree(null), []);
});

test('الدعوات: الأعداد وإشارات الإساءة', () => {
  const invites = [
    { code: '1', owner_id: 'a', used_by: 'b', created_at: '2026-11-01T10:00:00Z', used_at: '2026-11-01T10:03:00Z' },
    { code: '2', owner_id: 'a', used_by: 'c', created_at: '2026-11-01T10:00:00Z', used_at: '2026-11-02T10:00:00Z' },
    { code: '3', owner_id: 'a', used_by: null, created_at: '2026-11-01T10:00:00Z', used_at: null },
    { code: '4', owner_id: 'a', used_by: 'd', created_at: '2026-11-01T10:00:00Z', used_at: '2026-11-01T09:00:00Z' }, // وقت غلط: مش بنتهم
  ];
  assert.deepEqual(inviteStats(invites), { total: 4, used: 3, unused: 1 });
  assert.deepEqual(fastUsedInvites(invites).map((i) => i.code), ['1']);
  assert.deepEqual(fastUsedInvites(invites, 2000).map((i) => i.code), ['1', '2']);
  assert.deepEqual(inviteStats(null), { total: 0, used: 0, unused: 0 });
  const rows = [...Array.from({ length: 5 }, (_, i) => acc(`k${i}`, 'big', '2026-11-01')), acc('x', 'small', '2026-11-01')];
  assert.deepEqual(heavyInviters(rows), [{ userId: 'big', count: 5 }]);
  assert.deepEqual(heavyInviters(rows, 1).map((h) => h.userId), ['big', 'small']);
  assert.equal(isAccessActive({ revoked_at: null }), true);
  assert.equal(isAccessActive({ revoked_at: 't' }), false);
});

test('استخدام التجارب بيتعد وقت الانضمام: لكل طالب ولكل غرفة', () => {
  const trials = [{ user_id: 'a', room_id: 'r1' }, { user_id: 'a', room_id: 'r2' }, { user_id: 'b', room_id: 'r1' }];
  const usage = trialUsage(trials);
  assert.equal(usage.total, 3);
  assert.deepEqual(usage.students, [{ userId: 'a', count: 2 }, { userId: 'b', count: 1 }]);
  assert.deepEqual(usage.rooms, [{ roomId: 'r1', count: 2 }, { roomId: 'r2', count: 1 }]);
  assert.deepEqual(trialUsage(null), { total: 0, students: [], rooms: [] });
});

test('تذاكر المكافآت', () => {
  const now = Date.parse('2026-11-26T10:00:00Z');
  const passes = [
    { used_at: 't', expires_at: '2026-12-30T00:00:00Z' },
    { used_at: null, expires_at: '2026-11-01T00:00:00Z' }, // منتهية
    { used_at: null, expires_at: '2026-12-30T00:00:00Z' }, // سارية
    { used_at: 't', expires_at: '2026-11-01T00:00:00Z' }, // اتستخدمت قبل ما تنتهي: مش منتهية
  ];
  assert.deepEqual(passStats(passes, now), { issued: 4, used: 2, expired: 1, active: 1 });
  assert.deepEqual(passStats(null, now), { issued: 0, used: 0, expired: 0, active: 0 });
});

test('الاستخدام المجاني: غرف forming/active/grace بس', () => {
  const seats = [{ room_id: 'r1' }, { room_id: 'r1' }, { room_id: 'r2' }, { room_id: 'r3' }, { room_id: 'r4' }];
  const status = { r1: 'active', r2: 'forming', r3: 'ended', r4: 'grace' };
  assert.equal(freeUsageCount(seats, status), 4);
  assert.equal(freeUsageCount(seats, {}), 0);
  assert.equal(freeUsageCount(null, status), 0);
});

test('الحضور اليومي: الفحص والتغييرات', () => {
  const form = settingToForm('rooms_presence', null);
  assert.equal(validateSetting('rooms_presence', form).error, null);
  assert.equal(validateSetting('rooms_presence', { ...form, enabled: false }).value.enabled, false);
  for (const bad of ['', '0', '-5', '2.5', 'x']) assert.match(validateSetting('rooms_presence', { ...form, min_minutes: bad }).error, /دقايق/, bad);
  for (const bad of ['', '0', 'x']) assert.match(validateSetting('rooms_presence', { ...form, group_day_min_members: bad }).error, /أعضاء/, bad);
  const { value } = validateSetting('rooms_presence', { ...form, enabled: false, min_minutes: '20' });
  const changes = settingChanges('rooms_presence', form, value);
  assert.deepEqual(changes['عرض الحضور وسلسلة الغرفة شغّال'], { from: 'شغّال', to: 'متوقف' });
  assert.equal(Object.keys(changes).length, 2);
  assert.equal(settingToValue(value, { extra: 1 }).extra, 1); // بيحتفظ بحقول زيادة
});
