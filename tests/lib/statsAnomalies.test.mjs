import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_HOURS_PER_DAY, accountAgeDays, analyzeHistory, buildRateRows, classifyRate, elapsedHours, flagReasonLabel, groupFlags, groupHistoryJumps,
  hoursPerDay, isHardFlag, isUpsertArtifact, minPossibleAgeDays,
} from '../../src/lib/statsAnomalies.js';
import {
  EXCLUDE_REASON_MAX, LEADERBOARD_RPC, buildExcludeParams, buildIncludeParams, isMissingTable, validateExcludeReason,
} from '../../src/lib/leaderboardModeration.js';

const NOW = Date.parse('2026-12-02T12:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 24 * 3600 * 1000).toISOString();

test('عمر الحساب والمعدل', () => {
  assert.equal(accountAgeDays(daysAgo(10), NOW), 10);
  assert.equal(accountAgeDays(daysAgo(0.1), NOW), 1); // على الأقل يوم
  assert.equal(accountAgeDays(null, NOW), null);
  assert.equal(accountAgeDays('x', NOW), null);
  assert.equal(hoursPerDay(100, daysAgo(10), NOW), 10);
  assert.equal(hoursPerDay(100, null, NOW), null);
  assert.equal(hoursPerDay(-5, daysAgo(10), NOW), null);
  assert.equal(hoursPerDay('x', daysAgo(10), NOW), null);
  assert.equal(hoursPerDay(5, daysAgo(0), NOW), 5); // حساب جديد: مقسوم على يوم
});

test('تصنيف المعدل: سقف ١٦ ساعة والمراقبة فوق ١٠', () => {
  assert.equal(MAX_HOURS_PER_DAY, 16);
  assert.equal(classifyRate(null), null);
  assert.equal(classifyRate(5), 'ok');
  assert.equal(classifyRate(10), 'ok');
  assert.equal(classifyRate(10.01), 'high');
  assert.equal(classifyRate(16), 'high');
  assert.equal(classifyRate(16.01), 'impossible');
  assert.equal(minPossibleAgeDays(315.2113888888889), 20); // ٣١٥ ساعة محتاجة ٢٠ يوم على الأقل
  assert.equal(minPossibleAgeDays(149), 10);
  assert.equal(minPossibleAgeDays(0), 0);
});

test('صفوف المعدلات: بتطلّع اللي فيه إشارة بس، الأعلى معدلًا الأول', () => {
  const stats = [
    { user_id: 'ok', display_name: 'عادي', total_study_hours: 100, current_streak: 5, achievements_count: 3 },
    { user_id: 'fast', display_name: 'سريع', total_study_hours: 149, current_streak: 1, achievements_count: 0 }, // ١٤٩ ساعة في ٣ أيام
    { user_id: 'high', display_name: 'عالي', total_study_hours: 120, current_streak: 4, achievements_count: 1 }, // ١٢ ساعة/يوم
    { user_id: 'noage', display_name: 'من غير تاريخ', total_study_hours: 9999, current_streak: 1, achievements_count: 0 },
  ];
  const created = { ok: daysAgo(60), fast: daysAgo(3), high: daysAgo(10) };
  const rows = buildRateRows(stats, created, NOW);
  assert.deepEqual(rows.map((r) => [r.userId, r.level]), [['fast', 'impossible'], ['high', 'high']]);
  assert.equal(rows[0].rate.toFixed(1), '49.7');
  assert.equal(rows[0].minAge, 10);
  assert.equal(rows[0].ageDays, 3);
  assert.deepEqual(buildRateRows(null, {}, NOW), []);
});

test('الـstreak الأطول من عمر الحساب إشارة لوحدها', () => {
  const stats = [
    { user_id: 'a', display_name: 'أ', total_study_hours: 10, current_streak: 30, achievements_count: 0 }, // ٣٠ يوم streak وعمر الحساب ٥
    { user_id: 'b', display_name: 'ب', total_study_hours: 10, current_streak: 6, achievements_count: 0 }, // ضمن هامش اليوم
  ];
  const rows = buildRateRows(stats, { a: daysAgo(5), b: daysAgo(5) }, NOW);
  assert.deepEqual(rows.map((r) => [r.userId, r.streakTooLong, r.level]), [['a', true, 'ok']]);
});

test('أسباب مخالفات الحارس: تسميات ودرجة الخطورة', () => {
  assert.equal(flagReasonLabel('hours_impossible'), 'ساعات مستحيلة (أكتر من ١٥٠٠٠)');
  assert.equal(flagReasonLabel('weird'), 'weird');
  for (const r of ['negative_hours', 'hours_impossible', 'streak_impossible', 'achievements_impossible']) assert.equal(isHardFlag(r), true, r);
  for (const r of ['hours_very_high', 'hours_big_jump', 'weird']) assert.equal(isHardFlag(r), false, r);
});

test('الـupsert بيطلّع hours_big_jump بـold_values فاضي (مش قفزة حقيقية)', () => {
  assert.equal(isUpsertArtifact({ reason: 'hours_big_jump', old_values: null }), true);
  assert.equal(isUpsertArtifact({ reason: 'hours_big_jump' }), true);
  assert.equal(isUpsertArtifact({ reason: 'hours_big_jump', old_values: { total_study_hours: 10 } }), false); // قفزة حقيقية
  assert.equal(isUpsertArtifact({ reason: 'hours_impossible', old_values: null }), false);
});

test('تجميع المخالفات: الحالة الفعلية من البيانات اللي اتلصقت (نفس الطالب مرتين، ٣١٥.٢ ساعة، old فاضي)', () => {
  const flags = [
    { user_id: 'e985', reason: 'hours_big_jump', created_at: '2026-12-01T03:09:47Z', old_values: null, new_values: { total_study_hours: 315.2113888888889 }, clamped: false },
    { user_id: 'e985', reason: 'hours_big_jump', created_at: '2026-11-29T22:41:00Z', old_values: null, new_values: { total_study_hours: 315.2113888888889 }, clamped: false },
  ];
  const [g] = groupFlags(flags);
  assert.equal(g.total, 2);
  assert.deepEqual(g.reasons, { hours_big_jump: 2 });
  assert.equal(g.last, '2026-12-01T03:09:47Z');
  assert.equal(g.hours, 315.2113888888889);
  assert.equal(g.artifactOnly, true); // غالبًا مجرد إجمالي كبير مش قفزة
  assert.equal(g.hard, false);
});

test('تجميع المخالفات: الأخطر ثم الأكتر تكرارًا ثم الأحدث', () => {
  const flags = [
    { user_id: 'a', reason: 'hours_very_high', created_at: '2026-12-01T00:00:00Z', old_values: { x: 1 }, new_values: {} },
    { user_id: 'a', reason: 'hours_very_high', created_at: '2026-11-30T00:00:00Z', old_values: { x: 1 }, new_values: {} },
    { user_id: 'b', reason: 'hours_impossible', created_at: '2026-11-01T00:00:00Z', old_values: null, new_values: { total_study_hours: 99999 }, clamped: true },
    { user_id: 'c', reason: 'hours_very_high', created_at: '2026-12-02T00:00:00Z', old_values: { x: 1 }, new_values: {} },
    { user_id: null, reason: 'hours_very_high', created_at: '2026-12-02T00:00:00Z' },
  ];
  const groups = groupFlags(flags);
  assert.deepEqual(groups.map((g) => g.userId), ['b', 'a', 'c']); // الخطير الأول، وبعده الأكتر تكرارًا
  assert.equal(groups[0].hard, true);
  assert.equal(groups[0].clamped, true);
  assert.equal(groups[0].artifactOnly, false); // hours_impossible مش من الـupsert
  assert.deepEqual(groupFlags(null), []);
});

test('guard_v2: بيدوّر على الصف الموجود في INSERT (الـupsert) وبيحافظ على باقي الحارس', () => {
  const v1 = readFileSync(new URL('../../sql/supabase_user_stats_guard.sql', import.meta.url), 'utf8');
  const v2 = readFileSync(new URL('../../sql/supabase_user_stats_guard_v2.sql', import.meta.url), 'utf8');
  assert.ok(!v1.includes('v_has_prev'));
  assert.ok(v2.includes("select * into v_prev from public.user_stats where user_id = NEW.user_id"));
  assert.ok(v2.includes('v_has_prev := found'));
  // نفس قواعد الحارس بالظبط: أسباب المخالفات والحدود ما اتغيّرتش
  for (const reason of Object.keys({ negative_hours: 1, hours_impossible: 1, hours_very_high: 1, hours_big_jump: 1, streak_impossible: 1, achievements_impossible: 1 })) {
    assert.ok(v2.includes(`'${reason}'`), reason);
  }
  for (const limit of ['c_max_hours   constant numeric := 15000', 'c_watch_hours constant numeric := 2000', 'c_watch_jump  constant numeric := 200']) assert.ok(v2.includes(limit), limit);
  // v2 بيستبدل الدالة بس: مفيش جداول ولا trigger ولا cron جديد
  assert.ok(!/create table/i.test(v2) && !/create trigger/i.test(v2) && !/cron\.schedule/.test(v2.replace(/--.*$/gm, '')));
});

test('الساعات الفعلية ونهاية القياس عند آخر مزامنة', () => {
  assert.equal(elapsedHours(daysAgo(2), NOW), 48);
  assert.equal(elapsedHours(daysAgo(2), NOW, daysAgo(1)), 24); // آخر مزامنة من يوم
  assert.equal(elapsedHours(daysAgo(2), NOW, new Date(NOW + 5 * 3600e3).toISOString()), 48); // ميعاد في المستقبل مايتعدّاش دلوقتي
  assert.equal(elapsedHours(daysAgo(2), NOW, 'x'), 48); // تاريخ غلط = دلوقتي
  assert.equal(elapsedHours(null, NOW), null);
  assert.equal(accountAgeDays(daysAgo(3), NOW, daysAgo(2)), 1); // يوم واحد بيننا وبين آخر مزامنة
  assert.equal(hoursPerDay(100, daysAgo(10), NOW, daysAgo(5)), 20); // ١٠٠ ساعة في ٥ أيام بس
});

test('الحالات الفعلية اللي اتلصقت من الداتا (٢٠٢٦-١٢-٠٣)', () => {
  const now = Date.parse('2026-12-03T12:00:00Z');
  const rows = [
    { user_id: 'farah', display_name: 'Farah', total_study_hours: 32.62916666666667, current_streak: 0, achievements_count: 0, updated_at: '2026-12-03T10:16:57Z' },
    { user_id: 'yousef', display_name: 'يوسف ممتاز', total_study_hours: 330.84305555555557, current_streak: 13, achievements_count: 0, updated_at: '2026-12-02T12:11:46Z' },
    { user_id: 'mariam', display_name: 'Mariam Mohamed', total_study_hours: 31.204166666666666, current_streak: 1, achievements_count: 0, updated_at: '2026-12-02T20:56:55Z' },
    { user_id: 'mahmoud', display_name: 'ENG/Mahmoud', total_study_hours: 79.81722222222223, current_streak: 7, achievements_count: 0, updated_at: '2026-12-02T20:21:27Z' },
    { user_id: 'kahwash', display_name: 'Mohamed Kahwash', total_study_hours: 149.7913888888889, current_streak: 3, achievements_count: 0, updated_at: '2026-11-29T11:04:28Z' },
  ];
  const created = {
    farah: '2026-12-02T09:07:42Z', yousef: '2026-11-20T16:56:38Z', mariam: '2026-12-01T16:56:35Z', mahmoud: '2026-11-26T19:33:56Z', kahwash: '2026-11-19T10:09:48Z',
  };
  const byId = Object.fromEntries(buildRateRows(rows, created, now).map((r) => [r.userId, r]));
  // الإجمالي أكبر من كل الساعات اللي عدّت من التسجيل لحد آخر مزامنة
  for (const id of ['farah', 'yousef', 'mariam']) assert.equal(byId[id].physical, true, id);
  assert.equal(byId.yousef.level, 'impossible');
  assert.ok(byId.yousef.elapsedHours < 330.8); // ٢٨٣ ساعة بس
  // ساعات كتير بس مش أكتر من وقت الدنيا: «عالي» مش «مستحيل ماديًا»
  assert.equal(byId.mahmoud.physical, false);
  assert.equal(byId.mahmoud.level, 'high');
  assert.equal(byId.kahwash.physical, false);
  assert.equal(byId.kahwash.level, 'high');
  assert.equal(byId.kahwash.rate.toFixed(1), '14.9'); // المعدل لحد آخر مزامنة (مش لحد دلوقتي)
  assert.equal(byId.kahwash.streak, 3); // streak ٣ مع ١٤٩ ساعة: مفيش تناقض لوحده
});

test('هامش الساعة: الإجمالي أكبر من الوقت بأقل من ساعة مش «مستحيل ماديًا»', () => {
  const stats = [{ user_id: 'a', display_name: 'أ', total_study_hours: 24.5, current_streak: 1, achievements_count: 0, updated_at: new Date(NOW).toISOString() }];
  assert.equal(buildRateRows(stats, { a: daysAgo(1) }, NOW).find((r) => r.physical), undefined);
  stats[0].total_study_hours = 25.5;
  assert.equal(buildRateRows(stats, { a: daysAgo(1) }, NOW)[0].physical, true);
});

const hrs = (n) => new Date(NOW - n * 3600e3).toISOString();
const histRow = (o) => ({ user_id: 'u', day: '2026-12-02', total_study_hours: 100, hours_before: 90, prev_synced_at: hrs(30), updated_at: hrs(0), ...o });

test('السجل اليومي: المكسب العادي مش مشبوه', () => {
  assert.deepEqual(analyzeHistory([histRow({ hours_before: 92, prev_synced_at: hrs(24) })]), []); // ٨ ساعات في ٢٤
  assert.deepEqual(analyzeHistory([histRow({ hours_before: 100 })]), []); // مفيش مكسب
  assert.deepEqual(analyzeHistory([histRow({ hours_before: 120 })]), []); // نقص مش مكسب
  assert.deepEqual(analyzeHistory([histRow({ hours_before: null })]), []); // أول إدخال (ضيف رفع تاريخه) مش بنحكم عليه
  assert.deepEqual(analyzeHistory(null), []);
});

test('السجل اليومي: أسرع من الوقت الحقيقي', () => {
  const [j] = analyzeHistory([histRow({ hours_before: 70, prev_synced_at: hrs(10) })]); // +٣٠ ساعة في ١٠ ساعات
  assert.equal(j.fasterThanTime, true);
  assert.equal(j.gain, 30);
  assert.equal(j.elapsed, 10);
  assert.equal(analyzeHistory([histRow({ hours_before: 88, prev_synced_at: hrs(10) })]).length, 1); // ١٢ ساعة في ١٠: أكتر من الهامش (ساعة)
  assert.equal(analyzeHistory([histRow({ hours_before: 89, prev_synced_at: hrs(10) })]).length, 0); // ١١ في ١٠: ضمن هامش الساعة
  assert.equal(analyzeHistory([histRow({ hours_before: 90, prev_synced_at: hrs(10) })]).length, 0); // ١٠ في ١٠
});

test('السجل اليومي: فوق ١٦ ساعة في اليوم (بس مش أسرع من الوقت)', () => {
  const [j] = analyzeHistory([histRow({ hours_before: 80, prev_synced_at: hrs(48) })]); // +٢٠ ساعة في يومين = ١٠/يوم: سليم
  assert.equal(j, undefined);
  const [k] = analyzeHistory([histRow({ hours_before: 80, prev_synced_at: hrs(24) })]); // +٢٠ في ٢٤ ساعة
  assert.deepEqual([k.overCap, k.fasterThanTime], [true, false]);
  const noPrev = analyzeHistory([histRow({ hours_before: 83, prev_synced_at: null }), histRow({ hours_before: 85, prev_synced_at: null })]); // +١٧ و+١٥ من غير ميعاد سابق
  assert.deepEqual(noPrev.map((x) => [x.gain, x.overCap, x.fasterThanTime, x.elapsed]), [[17, true, false, null]]);
});

test('السجل اليومي: تجميع بالطالب', () => {
  const jumps = analyzeHistory([
    histRow({ user_id: 'a', day: '2026-12-01', hours_before: 70, prev_synced_at: hrs(10) }),
    histRow({ user_id: 'a', day: '2026-12-02', hours_before: 60, prev_synced_at: hrs(10) }),
    histRow({ user_id: 'b', day: '2026-12-02', hours_before: 80, prev_synced_at: hrs(24) }),
  ]);
  const groups = groupHistoryJumps(jumps);
  assert.deepEqual(groups.map((g) => [g.userId, g.days]), [['a', 2], ['b', 1]]);
  assert.equal(groups[0].maxGain, 40);
  assert.equal(groups[0].lastDay, '2026-12-02');
  assert.equal(groups[0].fasterThanTime, true);
  assert.equal(groups[1].fasterThanTime, false);
  assert.deepEqual(groupHistoryJumps(null), []);
});

test('إخفاء من التصنيف: السبب والباراميترات', () => {
  assert.deepEqual(validateExcludeReason('  أرقام مستحيلة  '), { error: null, reason: 'أرقام مستحيلة' });
  for (const r of ['', ' ', 'ab', null]) assert.match(validateExcludeReason(r).error, /3 حروف/, String(r));
  assert.match(validateExcludeReason('x'.repeat(EXCLUDE_REASON_MAX + 1)).error, /300/);
  assert.equal(validateExcludeReason('abc').error, null);
  assert.deepEqual(buildExcludeParams('u', 'س'), { p_user_id: 'u', p_reason: 'س' });
  assert.deepEqual(buildIncludeParams('u'), { p_user_id: 'u' });
  assert.deepEqual(LEADERBOARD_RPC, { exclude: 'admin_exclude_from_leaderboard', include: 'admin_include_in_leaderboard' });
  assert.equal(isMissingTable({ code: '42P01' }), true);
  assert.equal(isMissingTable({ code: 'PGRST205' }), true);
  assert.equal(isMissingTable({ code: '42501' }), false);
  assert.equal(isMissingTable(null), false);
});
