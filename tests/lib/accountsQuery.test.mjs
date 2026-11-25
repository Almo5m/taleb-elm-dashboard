import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_SIZE, activeFilterCount, applyAccountFilters, applyBulkCondition, distributionFromCounts, pageCount, pageRange, planSelected, selectionInfo,
} from '../../src/lib/accountsQuery.js';
import { GRADES, SYSTEMS, distribution } from '../../src/lib/divisions.js';

// استعلام وهمي بيسجّل النداءات بالترتيب
const recorder = () => {
  const calls = [];
  const q = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); return q; } });
  return { q, calls };
};
const run = (filters, opts) => { const { q, calls } = recorder(); applyAccountFilters(q, filters, opts); return calls; };

test('الفلاتر بتتترجم لفلاتر السيرفر بنفس معاني الواجهة القديمة', () => {
  assert.deepEqual(run({}), [], 'من غير فلاتر = من غير شروط');
  assert.deepEqual(run({ search: ' أحمد ' }), [['or', 'name.ilike.%أحمد%,email.ilike.%أحمد%']]);
  assert.deepEqual(run({ grade: GRADES[1] }), [['eq', 'grade', GRADES[1]]]);
  assert.deepEqual(run({ status: 'محظور' }), [['eq', 'banned', true]]);
  assert.deepEqual(run({ status: 'أدمن' }), [['eq', 'role', 'admin']]);
  assert.deepEqual(run({ status: 'مشرف' }), [['eq', 'role', 'moderator']]);
  assert.deepEqual(run({ status: 'نشط' }), [['eq', 'role', 'student'], ['not', 'banned', 'is', true]]);
  assert.deepEqual(run({ ai: 'مفعّل' }), [['eq', 'ai_enabled', true]]);
  assert.deepEqual(run({ ai: 'معطّل' }), [['eq', 'ai_enabled', false]]);
  assert.deepEqual(run({ division: 'pending' }), [['eq', 'is_student', true], ['eq', 'track_pending', true]]);
  assert.deepEqual(run({ division: 'invalid' }), [['eq', 'is_student', true], ['eq', 'division_status', 'invalid']]);
  const now = Date.parse('2026-11-24T12:00:00Z');
  assert.deepEqual(run({ joined: 'آخر 24 ساعة' }, { now }), [['gte', 'created_at', '2026-11-23T12:00:00.000Z']]);
  assert.deepEqual(run({ joined: 'آخر 7 أيام' }, { now }), [['gte', 'created_at', '2026-11-17T12:00:00.000Z']]);
  assert.deepEqual(run({ joined: 'الكل' }), []);
});

test('البحث: الحروف الخطرة بتتشال (مفيش حقن في فلتر or)', () => {
  assert.deepEqual(run({ search: 'a,email.eq.x%' }), [['or', 'name.ilike.%a email.eq.x%,email.ilike.%a email.eq.x%']].map(() => ['or', 'name.ilike.%a email.eq.x%,email.ilike.%a email.eq.x%']));
  const [[, expr]] = run({ search: 'x),(banned.eq.true' });
  assert.ok(!/[(),]/.test(expr.replace(/,email\.ilike\./, '')), expr);
  assert.deepEqual(run({ search: '%_*' }), [], 'بحث كله رموز = من غير فلتر');
});

test('من غير الـ view: فلاتر المساعد والتقسيم بتتجاهل والباقي شغّال', () => {
  assert.deepEqual(run({ ai: 'مفعّل', division: 'pending', grade: GRADES[0] }, { withViewFilters: false }), [['eq', 'grade', GRADES[0]]]);
});

test('كذا فلتر مع بعض بيتجمّعوا', () => {
  const calls = run({ grade: GRADES[2], status: 'نشط', ai: 'معطّل' });
  assert.equal(calls.length, 4);
  assert.equal(activeFilterCount({ grade: GRADES[2], status: 'نشط', search: '  ' }), 2);
  assert.equal(activeFilterCount({}), 0);
});

test('الترقيم', () => {
  assert.equal(PAGE_SIZE, 50);
  assert.deepEqual(pageRange(1), [0, 49]);
  assert.deepEqual(pageRange(3), [100, 149]);
  assert.equal(pageCount(0), 1);
  assert.equal(pageCount(50), 1);
  assert.equal(pageCount(51), 2);
  assert.equal(pageCount(7000), 140);
});

test('شروط العمليات الجماعية بتطابق منطق التخطي', () => {
  const cond = (action) => { const { q, calls } = recorder(); applyBulkCondition(q, action); return calls; };
  assert.deepEqual(cond('ai_on'), [['eq', 'ai_enabled', false]]);
  assert.deepEqual(cond('ai_off'), [['eq', 'ai_enabled', true]]);
  assert.deepEqual(cond('ai_reset_limit'), [['not', 'ai_daily_override', 'is', null]]);
  assert.deepEqual(cond('ban'), [['not', 'banned', 'is', true]]);
  assert.deepEqual(cond('unban'), [['eq', 'banned', true]]);
  assert.deepEqual(cond('x'), []);
});

test('خطة المحدَّدين عبر الصفحات: طلاب بس، وتخطّي اللي في الحالة دي', () => {
  const sel = new Map([
    ['s1', selectionInfo({ role: 'student', banned: false, ai_enabled: true, ai_daily_override: 40 })],
    ['s2', selectionInfo({ role: null, banned: true, ai_enabled: false })],
    ['m1', selectionInfo({ role: 'moderator', banned: false, ai_enabled: false })],
    ['s3', selectionInfo({ role: 'student', banned: false, ai_enabled: false })],
  ]);
  assert.deepEqual(planSelected('ai_on', sel), { ids: ['s2', 's3'], skipped: 1, total: 3, nonStudents: 1 });
  assert.deepEqual(planSelected('ai_off', sel), { ids: ['s1'], skipped: 2, total: 3, nonStudents: 1 });
  assert.deepEqual(planSelected('unban', sel).ids, ['s2']);
  assert.deepEqual(planSelected('ban', sel).ids, ['s1', 's3']);
  assert.deepEqual(planSelected('ai_reset_limit', sel).ids, ['s1']);
  assert.deepEqual(planSelected('ban', new Map()), { ids: [], skipped: 0, total: 0, nonStudents: 0 });
});

test('كارت التوزيع من الأعداد = من البروفايلات نفسها', () => {
  const profiles = [];
  const add = (system, grade, track, n) => { for (let i = 0; i < n; i += 1) profiles.push({ role: 'student', system, grade, track }); };
  add(SYSTEMS[0], GRADES[0], null, 5);
  add(SYSTEMS[0], GRADES[1], 'علمي', 3);
  add(SYSTEMS[1], GRADES[2], 'مسار الأعمال', 2);
  add(SYSTEMS[0], GRADES[1], null, 4);        // معلّق
  add(SYSTEMS[0], GRADES[1], '  ', 1);        // معلّق (شعبة فاضية بمسافات)
  add('نظام غلط', GRADES[0], null, 2);        // غير مطابق
  add(SYSTEMS[2], GRADES[2], 'شعبة غريبة', 3); // غير مطابق
  const grouped = new Map();
  for (const p of profiles) { const k = JSON.stringify([p.system, p.grade, p.track]); grouped.set(k, (grouped.get(k) || 0) + 1); }
  const rows = [...grouped].map(([k, students]) => { const [system, grade, track] = JSON.parse(k); return { system, grade, track, students }; });
  const sortKey = (a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b));
  const a = distribution(profiles);
  const b = distributionFromCounts(rows);
  assert.equal(b.total, a.total);
  assert.equal(b.pendingCount, a.pendingCount);
  assert.equal(b.invalidCount, a.invalidCount);
  assert.deepEqual([...b.valid].sort(sortKey), [...a.valid].sort(sortKey));
  assert.deepEqual([...b.pending].sort(sortKey), [...a.pending].sort(sortKey));
  assert.deepEqual([...b.invalid].sort(sortKey), [...a.invalid].sort(sortKey));
  assert.equal(distributionFromCounts([]).total, 0);
  assert.equal(distributionFromCounts(null).total, 0);
});
