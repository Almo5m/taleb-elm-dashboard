import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COVER_MAX_BYTES, HALL_RPC, buildSetCoverParams, buildSetHallRulesParams, buildSetRoomHallParams, coverPathFromUrl, coverStoragePath, hallRulesChanges,
  hallState, isRoomCoverUrl, minutesLabel, normalizeHallRules, safeCoverUrl, squareCrop, validateCoverBlob, validateCoverInput, validateHallRules,
} from '../../src/lib/roomsHall.js';

const ID = '3f2b8a52-1c3e-4d0a-9d55-0a1b2c3d4e5f';
const URL_OK = `https://abc.supabase.co/storage/v1/object/public/room-covers/${ID}/1700000000000.webp`;

test('normalizeHallRules: كائن أو قايمة، وأي شكل غلط = null', () => {
  assert.deepEqual(normalizeHallRules({ block_minutes: 120, daily_cap_minutes: 720, max_sessions_per_day: 48 }), { blockMinutes: 120, dailyCapMinutes: 720, maxSessionsPerDay: 48 });
  assert.equal(normalizeHallRules([{ block_minutes: 60, daily_cap_minutes: 300 }]).maxSessionsPerDay, null);
  for (const bad of [null, undefined, 'x', 5, {}, { block_minutes: 'a', daily_cap_minutes: 1 }, []]) assert.equal(normalizeHallRules(bad), null);
});

test('validateHallRules: حدود الفترة والحد اليومي بالظبط', () => {
  const ok = (block, cap) => validateHallRules({ block, cap });
  assert.deepEqual(ok('120', '720').rules, { blockMinutes: 120, dailyCapMinutes: 720 });
  assert.equal(ok(30, 60).ok, true);
  assert.equal(ok(480, 960).ok, true);
  assert.match(ok(29, 720).errors.block, /بين 30 و480/);
  assert.match(ok(481, 960).errors.block, /بين 30 و480/);
  assert.match(ok(120, 59).errors.cap, /بين 60 و960/);
  assert.match(ok(120, 961).errors.cap, /بين 60 و960/);
  assert.match(ok(240, 200).errors.cap, /أكبر من الفترة/);
  assert.equal(ok(240, 240).ok, true);
});

test('validateHallRules: مدخلات غريبة', () => {
  for (const bad of ['', '  ', null, undefined, '1.5', '-5', '1e3', 'abc', '١٢٠', '12 0']) {
    assert.equal(validateHallRules({ block: bad, cap: 720 }).ok, false, JSON.stringify(bad));
    assert.equal(validateHallRules({ block: 120, cap: bad }).ok, false, JSON.stringify(bad));
  }
  assert.equal(validateHallRules(undefined).ok, false);
  assert.equal(validateHallRules({ block: ' 120 ', cap: ' 720 ' }).ok, true);
});

test('الباراميترات بنفس أسماء السيرفر', () => {
  assert.deepEqual(buildSetHallRulesParams({ blockMinutes: 90, dailyCapMinutes: 600 }), { p_block_minutes: 90, p_daily_cap_minutes: 600 });
  assert.deepEqual(buildSetRoomHallParams('r', false), { p_room_id: 'r', p_enabled: false });
  assert.deepEqual(buildSetRoomHallParams('r', undefined), { p_room_id: 'r', p_enabled: false });
  assert.deepEqual(buildSetCoverParams('r', ` ${URL_OK} `), { p_room_id: 'r', p_url: URL_OK });
  assert.deepEqual(buildSetCoverParams('r', null), { p_room_id: 'r', p_url: null });
  assert.deepEqual(buildSetCoverParams('r', ''), { p_room_id: 'r', p_url: null });
  assert.equal(HALL_RPC.setRules, 'admin_set_hall_rules');
});

test('minutesLabel وhallRulesChanges وhallState', () => {
  assert.deepEqual([45, 60, 90, 120, 180, 720, 960, 0, NaN].map(minutesLabel), ['45 دقيقة', 'ساعة', 'ساعة و30 دقيقة', 'ساعتين', '3 ساعات', '12 ساعة', '16 ساعة', '', '']);
  assert.deepEqual(hallRulesChanges({ blockMinutes: 120, dailyCapMinutes: 720 }, { blockMinutes: 90, dailyCapMinutes: 720 }), { 'الفترة المتواصلة (دقيقة)': { from: 120, to: 90 } });
  assert.deepEqual(hallRulesChanges(null, { blockMinutes: 90, dailyCapMinutes: 600 }), { 'الفترة المتواصلة (دقيقة)': { from: '—', to: 90 }, 'الحد اليومي (دقيقة)': { from: '—', to: 600 } });
  assert.deepEqual([{ hallEnabled: true }, { hallEnabled: false }, { hallEnabled: null }, {}, null].map(hallState), ['open', 'closed', 'unknown', 'unknown', 'unknown']);
});

test('رابط الصورة: نفس شرط السيرفر ورفض أي حاجة تانية', () => {
  assert.equal(isRoomCoverUrl(URL_OK), true);
  for (const bad of [
    `http://abc.supabase.co/storage/v1/object/public/room-covers/${ID}/a.webp`,
    `https://abc.supabase.co/storage/v1/object/public/other-bucket/${ID}/a.webp`,
    'https://evil.example/pic.png',
    'javascript:alert(1)', 'data:image/png;base64,AAAA', '', '   ', null, undefined, 5,
    `${URL_OK}${'a'.repeat(500)}`,
  ]) assert.equal(isRoomCoverUrl(bad), false, String(bad).slice(0, 50));
  assert.equal(safeCoverUrl(URL_OK), URL_OK);
  assert.equal(safeCoverUrl(`  ${URL_OK}  `), URL_OK);
  assert.equal(safeCoverUrl('https://evil.example/x.png'), null);
});

test('مسار الملف من الرابط (للمسح): بيرفض المسارات المشبوهة', () => {
  assert.equal(coverPathFromUrl(URL_OK), `${ID}/1700000000000.webp`);
  assert.equal(coverPathFromUrl(`${URL_OK}?v=2`), `${ID}/1700000000000.webp`);
  const base = 'https://abc.supabase.co/storage/v1/object/public/room-covers/';
  for (const bad of [`${base}../secret.png`, `${base}${ID}/../../x`, `${base}%2e%2e/x.png`, `${base}`, `${base}/x.png`, `${base}${ID}//x.png`, `${base}%E0%A4%A.png`, 'https://x.co/a.png', null]) {
    assert.equal(coverPathFromUrl(bad), null, String(bad));
  }
});

test('مسار الرفع: اسم جديد بالـuuid، ومفيش حقن مسار', () => {
  assert.equal(coverStoragePath(ID, 'image/webp', 1700000000123), `${ID}/1700000000123.webp`);
  assert.equal(coverStoragePath(ID, 'image/jpeg', 5.9), `${ID}/5.jpg`);
  assert.notEqual(coverStoragePath(ID, 'image/png', 1), coverStoragePath(ID, 'image/png', 2));
  for (const bad of ['../x', 'a/b', '', null, 'abc', `${ID}/..`]) assert.equal(coverStoragePath(bad, 'image/webp', 1), null, String(bad));
  assert.equal(coverStoragePath(ID, 'image/gif', 1), null);
  assert.equal(coverStoragePath(ID, 'image/webp', NaN), null);
});

test('الملف المختار: النوع والحجم', () => {
  const f = (type, size) => ({ type, size });
  assert.equal(validateCoverInput(f('image/png', 1000)), '');
  assert.equal(validateCoverInput(f('image/jpeg', 14 * 1024 * 1024)), '');
  assert.match(validateCoverInput(f('image/gif', 1000)), /JPG أو PNG أو WebP/);
  assert.match(validateCoverInput(f('image/svg+xml', 1000)), /JPG أو PNG/);
  assert.match(validateCoverInput(f('application/pdf', 1000)), /JPG/);
  assert.match(validateCoverInput(f('image/png', 0)), /فاضي/);
  assert.match(validateCoverInput(f('image/png', 16 * 1024 * 1024)), /كبيرة/);
  assert.match(validateCoverInput(null), /اختار/);
});

test('الصورة بعد التصغير: حد الـbucket ٢ ميجا', () => {
  assert.equal(validateCoverBlob({ type: 'image/webp', size: COVER_MAX_BYTES }), '');
  assert.match(validateCoverBlob({ type: 'image/webp', size: COVER_MAX_BYTES + 1 }), /٢ ميجا/);
  assert.match(validateCoverBlob({ type: 'image/gif', size: 10 }), /صيغة/);
  assert.match(validateCoverBlob({ type: 'image/png', size: 0 }), /فاضية/);
  assert.match(validateCoverBlob(null), /صيغة/);
});

test('squareCrop: قص مربّع من المنتصف', () => {
  assert.deepEqual(squareCrop(1000, 500), { sx: 250, sy: 0, side: 500 });
  assert.deepEqual(squareCrop(500, 1000), { sx: 0, sy: 250, side: 500 });
  assert.deepEqual(squareCrop(512, 512), { sx: 0, sy: 0, side: 512 });
  assert.deepEqual(squareCrop(101, 50), { sx: 25, sy: 0, side: 50 });
  for (const [w, h] of [[0, 10], [10, 0], [-1, 5], ['a', 5], [NaN, 4]]) assert.equal(squareCrop(w, h), null);
});

// ---------- عقد مع ملفات الـSQL (بيتخطى لو الملفات مش في sql/) ----------
import { existsSync, readFileSync } from 'node:fs';
const sqlPath = (n) => new URL(`../../sql/${n}`, import.meta.url);
const FILES = ['supabase_rooms_hall.sql', 'supabase_rooms_cover.sql', 'supabase_rooms_chat_edit.sql'];
const haveSql = FILES.every((f) => existsSync(sqlPath(f)));
const allSql = haveSql ? FILES.map((f) => readFileSync(sqlPath(f), 'utf8')).join('\n') : '';
const skipSql = haveSql ? false : 'ملفات الصالة/الصورة مش في sql/';

const sqlParams = (fn) => {
  const m = allSql.match(new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`));
  assert.ok(m, `الدالة ${fn} مش موجودة في الـSQL`);
  return m[1].split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean);
};

test('عقد: أسماء الدوال وباراميتراتها مطابقة للـSQL بالحرف', { skip: skipSql }, () => {
  assert.deepEqual(sqlParams(HALL_RPC.setRules), Object.keys(buildSetHallRulesParams({ blockMinutes: 1, dailyCapMinutes: 1 })));
  assert.deepEqual(sqlParams(HALL_RPC.setRoomHall), Object.keys(buildSetRoomHallParams('r', true)));
  assert.deepEqual(sqlParams(HALL_RPC.setCover), Object.keys(buildSetCoverParams('r', null)));
  assert.deepEqual(sqlParams(HALL_RPC.getRules), []);
});

test('عقد: حدود الفترة والحد اليومي والـbucket في الـSQL = الثوابت في اللوحة', { skip: skipSql }, async () => {
  const { HALL_BLOCK_MIN, HALL_BLOCK_MAX, HALL_CAP_MIN, HALL_CAP_MAX, ROOM_COVER_BUCKET, COVER_MIME, COVER_MAX_BYTES, COVER_URL_MAX } = await import('../../src/lib/roomsHall.js');
  assert.match(allSql, new RegExp(`p_block_minutes < ${HALL_BLOCK_MIN} or p_block_minutes > ${HALL_BLOCK_MAX}`));
  assert.match(allSql, new RegExp(`p_daily_cap_minutes < ${HALL_CAP_MIN} or p_daily_cap_minutes > ${HALL_CAP_MAX}`));
  assert.ok(allSql.includes(`'${ROOM_COVER_BUCKET}', '${ROOM_COVER_BUCKET}', true, ${COVER_MAX_BYTES}`));
  for (const mime of COVER_MIME) assert.ok(allSql.includes(`'${mime}'`), mime);
  assert.ok(allSql.includes(`char_length(cover_url) <= ${COVER_URL_MAX}`));
  assert.ok(allSql.includes('/storage/v1/object/public/room-covers/'));
});

test('عقد: الأعمدة اللي اللوحة بتقراها موجودة في الـSQL', { skip: skipSql }, () => {
  for (const col of ['hall_enabled boolean', 'cover_url text', 'edited_at timestamptz', 'body_original text not null', 'first_edited_at timestamptz']) assert.ok(allSql.includes(col), col);
  assert.match(allSql, /create table if not exists public\.room_message_edits/);
});
