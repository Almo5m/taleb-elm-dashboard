import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIT_LIMIT, archiveFileName, auditStatus, cairoDate, cairoStamp, toArchiveRows } from '../../src/lib/auditArchive.js';

test('حالة السجل: التنبيه عند ١٠٠٠٠', () => {
  assert.equal(AUDIT_LIMIT, 10000);
  assert.deepEqual(auditStatus(0), { level: 'ok', pct: 0 });
  assert.deepEqual(auditStatus(7999), { level: 'ok', pct: 80 });
  assert.deepEqual(auditStatus(8000), { level: 'near', pct: 80 });
  assert.deepEqual(auditStatus(9999), { level: 'near', pct: 100 });
  assert.deepEqual(auditStatus(10000), { level: 'full', pct: 100 });
  assert.deepEqual(auditStatus(25000), { level: 'full', pct: 100 });
  assert.deepEqual(auditStatus(null), { level: 'ok', pct: 0 });
  assert.equal(auditStatus(50, 100).level, 'ok');
  assert.equal(auditStatus(100, 100).level, 'full');
});

test('تواريخ القاهرة', () => {
  // ٢٢:٣٠ UTC يوم ١٨ = ٠:٣٠ يوم ١٩ بالقاهرة (شتا)
  assert.equal(cairoDate('2026-11-18T22:30:00Z'), '2026-11-19');
  assert.equal(cairoStamp('2026-11-18T22:30:05Z'), '2026-11-19 00:30:05');
  assert.equal(cairoStamp('2026-07-10T12:00:00Z'), '2026-07-10 15:00:00', 'صيف +٣');
  assert.equal(cairoDate('nope'), '');
  assert.equal(cairoStamp(null), '');
});

test('اسم الملف عربي وواضح', () => {
  assert.equal(
    archiveFileName({ firstIso: '2026-09-01T08:00:00Z', lastIso: '2026-11-24T21:59:59Z', count: 4875 }),
    'سجل-نشاط-لوحة-طالب-علم_من-2026-09-01_إلى-2026-11-24_4875-سجل.csv'
  );
  assert.equal(archiveFileName({ firstIso: '2026-11-18T22:30:00Z', lastIso: '2026-11-18T22:40:00Z', count: 2 }), 'سجل-نشاط-لوحة-طالب-علم_من-2026-11-19_إلى-2026-11-19_2-سجل.csv');
  assert.match(archiveFileName({ firstIso: null, lastIso: null, count: 0 }), /غير-معروف/);
  assert.ok(!/[\\/:*?"<>|\s]/.test(archiveFileName({ firstIso: '2026-09-01T08:00:00Z', lastIso: '2026-11-24T08:00:00Z', count: 10000 })), 'مفيش حروف ممنوعة في اسم الملف');
});

test('صفوف التصدير: أعمدة عربية والإجراء بالاسم العربي', () => {
  const rows = toArchiveRows(
    [{ created_at: '2026-11-18T22:30:05Z', admin_name: null, action: 'ban', target_type: 'profile', target_id: 'u1', details: 'حظر "س"' }, { created_at: '2026-11-18T10:00:00Z', admin_name: 'معاذ', action: 'unknown_x', target_type: null, target_id: null, details: null }],
    (a) => ({ ban: 'حظر حساب' }[a])
  );
  assert.deepEqual(rows[0], { date: '2026-11-19 00:30:05', admin: 'أدمن', action: 'حظر حساب', target_type: 'profile', target_id: 'u1', details: 'حظر "س"' });
  assert.equal(rows[1].action, 'unknown_x', 'إجراء مجهول بيتكتب زي ما هو');
  assert.equal(rows[1].details, '');
  assert.deepEqual(toArchiveRows([]), []);
});
