import test from 'node:test';
import assert from 'node:assert/strict';
import { FREE_LIMIT_BYTES, formatBytes, topTables, usageLevel, usagePct } from '../../src/lib/dbUsage.js';

const MB = 1024 * 1024;
test('مستوى الاستهلاك على ٥٠٠ ميجا', () => {
  assert.equal(FREE_LIMIT_BYTES, 500 * MB);
  assert.equal(usageLevel(100 * MB), 'ok');
  assert.equal(usageLevel(349 * MB), 'ok');
  assert.equal(usageLevel(350 * MB), 'near');
  assert.equal(usageLevel(449 * MB), 'near');
  assert.equal(usageLevel(450 * MB), 'full');
  assert.equal(usageLevel(900 * MB), 'full');
  assert.equal(usageLevel(null), 'ok');
  assert.equal(usagePct(250 * MB), 50);
  assert.equal(usagePct(900 * MB), 100);
});

test('تنسيق الحجم', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(900), '900 B');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(5 * MB), '5.0 MB');
  assert.equal(formatBytes(123 * MB), '123 MB');
  assert.equal(formatBytes(2.5 * 1024 * MB), '2.5 GB');
  assert.equal(formatBytes('x'), '0 B');
});

test('أكبر الجداول', () => {
  const rows = [{ table_name: 'a', total_bytes: '1000', row_estimate: 5 }, { table_name: 'b', total_bytes: 4000, row_estimate: 20 }, { table_name: 'c', total_bytes: 500, row_estimate: 1 }];
  const top = topTables(rows, 10000, 2);
  assert.deepEqual(top.map((t) => t.name), ['b', 'a']);
  assert.deepEqual(top[0], { name: 'b', bytes: 4000, rows: 20, ofMax: 100, ofTotal: 40 });
  assert.equal(top[1].ofMax, 25);
  assert.deepEqual(topTables(null, 0), []);
  assert.equal(topTables(rows, 0)[0].ofTotal, 0);
});
