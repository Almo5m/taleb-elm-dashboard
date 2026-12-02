import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_HOURS_PER_DAY, accountAgeDays, buildRateRows, classifyRate, flagReasonLabel, groupFlags, hoursPerDay, isHardFlag, isUpsertArtifact,
  minPossibleAgeDays,
} from '../../src/lib/statsAnomalies.js';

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
