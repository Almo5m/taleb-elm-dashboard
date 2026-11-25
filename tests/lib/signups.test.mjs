import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketsFromDaily, cairoDayKeys } from '../../src/lib/signups.js';

test('آخر ٧ أيام بتوقيت القاهرة', () => {
  assert.deepEqual(cairoDayKeys(7, Date.parse('2026-11-24T12:00:00Z')), ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22', '2026-11-23', '2026-11-24']);
  // ٢٢:٣٠ UTC = ٠:٣٠ اليوم اللي بعده بالقاهرة
  assert.equal(cairoDayKeys(1, Date.parse('2026-11-24T22:30:00Z'))[0], '2026-11-25');
  assert.equal(cairoDayKeys(3, Date.parse('2026-11-24T21:30:00Z')).at(-1), '2026-11-24');
  // عبور الشهر والسنة
  assert.deepEqual(cairoDayKeys(3, Date.parse('2027-01-01T10:00:00Z')), ['2026-12-30', '2026-12-31', '2027-01-01']);
  assert.deepEqual(cairoDayKeys(2, Date.parse('2026-03-01T10:00:00Z')), ['2026-02-28', '2026-03-01']);
  // يوم تغيير التوقيت الصيفي (آخر جمعة في أبريل): مفيش يوم بيتكرر أو بيضيع
  const keys = cairoDayKeys(10, Date.parse('2026-04-30T10:00:00Z'));
  assert.equal(new Set(keys).size, 10);
  assert.equal(keys[0], '2026-04-21');
});

test('الأعداد حسب اليوم، والأيام الفاضية صفر', () => {
  const keys = cairoDayKeys(3, Date.parse('2026-11-24T12:00:00Z'));
  assert.deepEqual(bucketsFromDaily([{ day: '2026-11-24', signups: 5 }, { day: '2026-11-22', signups: '2' }, { day: '2026-10-01', signups: 99 }], keys), [2, 0, 5]);
  assert.deepEqual(bucketsFromDaily(null, keys), [0, 0, 0]);
  assert.deepEqual(bucketsFromDaily([{ day: '2026-11-24T00:00:00', signups: 1 }], keys), [0, 0, 1]);
});
