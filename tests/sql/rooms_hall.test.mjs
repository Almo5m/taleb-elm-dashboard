// اختبار supabase_rooms_hall.sql و supabase_rooms_chat_edit.sql و supabase_rooms_cover.sql على Postgres حقيقي (PGlite)
// بعد تحميل ملفات الغرف الحقيقية v1..v15 بالترتيب. التشغيل: npm i --no-save @electric-sql/pglite && node --test tests/sql/rooms_hall.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { ROOM_COVER_BUCKET } from '../../src/lib/roomsHall.js';

const sql = (name) => readFileSync(new URL(`../../sql/${name}`, import.meta.url), 'utf8');
const files = readdirSync(new URL('../../sql/', import.meta.url));
const roomsChain = ['supabase_rooms_v1.sql', 'supabase_rooms_v1b_catalog.sql', ...Array.from({ length: 14 }, (_, i) => files.find((f) => f.startsWith(`supabase_rooms_v${i + 2}_`)))];

const STUBS = `
  create role anon; create role authenticated;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  create function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('app.is_admin', true), 'off') = 'on' $$;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text);
  create table public.profiles (id uuid primary key references auth.users on delete cascade, name text, email text, role text default 'student', avatar_url text, avatar_kind text);
  create table public.admin_audit_log (id uuid default gen_random_uuid() primary key, admin_id uuid, admin_name text, action text not null, target_type text not null, target_id text, details text, created_at timestamptz default now());
  create table public.app_settings (key text primary key, value jsonb, updated_at timestamptz default now());
  create publication supabase_realtime;
  create schema storage;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid() primary key, bucket_id text, name text);
  alter table storage.objects enable row level security;
`;

const db = new PGlite();
await db.exec(STUBS);
for (const f of ['supabase_device_tokens.sql', ...roomsChain]) await db.exec(sql(f));
const BEFORE_NEW = ['supabase_rooms_hall.sql', 'supabase_rooms_chat_edit.sql', 'supabase_rooms_cover.sql'];
for (const f of BEFORE_NEW) await db.exec(sql(f));

const ADMIN = '00000000-0000-0000-0000-0000000000a1';
const S1 = '00000000-0000-0000-0000-0000000000b1';
const S2 = '00000000-0000-0000-0000-0000000000b2';
const S3 = '00000000-0000-0000-0000-0000000000b3'; // مش عضو
const ROOM = '00000000-0000-0000-0000-0000000000c1';
const ROOM2 = '00000000-0000-0000-0000-0000000000c2';
const COVER = (path) => `https://abc.supabase.co/storage/v1/object/public/room-covers/${path}`;

const who = (uid, admin = false) => db.exec(`set app.uid = '${uid ?? ''}'; set app.is_admin = '${admin ? 'on' : 'off'}'`);
const rows = async (q, params) => (await db.query(q, params)).rows;
const one = async (q, params) => (await rows(q, params))[0];
const call = async (q, params) => (await one(q, params)).r;
const fails = async (promise, pattern) => {
  try { await promise; } catch (e) { if (pattern) assert.match(e.message, pattern); return e; }
  assert.fail('المفروض يفشل');
};

async function reset() {
  await who(ADMIN, true);
  await db.exec(`
    truncate public.rooms, public.room_study_sessions, public.room_study_daily, public.room_message_edits, public.room_messages, public.room_terms_acceptance cascade;
    truncate auth.users cascade;
    insert into auth.users (id, email) values ('${ADMIN}', 'a@x'), ('${S1}', 's1@x'), ('${S2}', 's2@x'), ('${S3}', 's3@x');
    insert into public.profiles (id, name) values ('${ADMIN}', 'أدمن'), ('${S1}', 'سلمى'), ('${S2}', 'سعد'), ('${S3}', 'سامي');
    update public.app_settings set value = jsonb_set(value, '{all,enabled}', 'true') where key = 'rooms_control';
    update public.app_settings set value = value || '{"hall_block_minutes":120,"hall_daily_cap_minutes":720,"hall_max_sessions_per_day":48}'::jsonb where key = 'rooms_study';
    insert into public.rooms (id, kind, name, capacity, status) values ('${ROOM}', 'public', 'غرفة ١', 50, 'active'), ('${ROOM2}', 'public', 'غرفة ٢', 50, 'active');
    insert into public.room_members (room_id, user_id, status) values ('${ROOM}', '${S1}', 'active'), ('${ROOM}', '${S2}', 'active'), ('${ROOM2}', '${S1}', 'active');
    insert into public.room_terms_acceptance (user_id, version) values ('${S1}', 1), ('${S2}', 1);
  `);
}

// ---------- تشغيل الملفات ----------

test('الملفات التلاتة بتتشغّل مرة تانية من غير خطأ (idempotent)', async () => {
  for (const f of BEFORE_NEW) await db.exec(sql(f));
});

// ---------- قواعد الصالة ----------

test('قراءة وضبط قواعد الصالة (أدمن)', async () => {
  await reset();
  assert.deepEqual(await call('select public.admin_get_hall_rules() as r'), { block_minutes: 120, daily_cap_minutes: 720, max_sessions_per_day: 48 });
  const saved = await call('select public.admin_set_hall_rules($1, $2) as r', [90, 600]);
  assert.deepEqual(saved, { block_minutes: 90, daily_cap_minutes: 600, max_sessions_per_day: 48 });
  const value = (await one("select value from public.app_settings where key = 'rooms_study'")).value;
  assert.equal(value.hall_block_minutes, 90);
  assert.equal(value.hall_daily_cap_minutes, 600);
  assert.equal(value.board_limit, 50, 'باقي إعدادات المذاكرة متتغيّرتش');
  assert.equal(value.beat_seconds, 60);
});

test('حدود القواعد: السيرفر بيرفض نفس اللي اللوحة بترفضه', async () => {
  await reset();
  const bad = [[29, 720], [481, 960], [120, 59], [120, 961], [240, 200], [null, 720], [120, null]];
  for (const [b, c] of bad) await fails(db.query('select public.admin_set_hall_rules($1, $2)', [b, c]), /INVALID_INPUT/);
  for (const [b, c] of [[30, 60], [480, 960], [240, 240]]) await db.query('select public.admin_set_hall_rules($1, $2)', [b, c]);
  assert.deepEqual(await call('select public.admin_get_hall_rules() as r'), { block_minutes: 240, daily_cap_minutes: 240, max_sessions_per_day: 48 });
});

test('غير الأدمن مرفوض في كل دوال اللوحة', async () => {
  await reset();
  await who(S1, false);
  await fails(db.query('select public.admin_get_hall_rules()'), /FORBIDDEN/);
  await fails(db.query('select public.admin_set_hall_rules(60, 600)'), /FORBIDDEN/);
  await fails(db.query('select public.admin_set_room_hall($1, false)', [ROOM]), /FORBIDDEN/);
  await fails(db.query('select public.admin_set_room_cover($1, null)', [ROOM]), /FORBIDDEN/);
  await who(null, false);
  await fails(db.query('select public.admin_get_hall_rules()'), /FORBIDDEN/);
});

// ---------- قفل الصالة ----------

test('دخول الصالة بيفتح جلسة بمدة الفترة المتواصلة، والتاني بيدخل نفس الجلسة', async () => {
  await reset();
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
  const [s] = await rows('select * from public.room_study_sessions where room_id = $1', [ROOM]);
  assert.equal(s.max_minutes, 120);
  assert.ok(Math.abs(new Date(s.ends_at) - new Date(s.starts_at) - 120 * 60000) < 2000);
  await who(S2);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
  assert.equal((await rows('select * from public.room_study_sessions where room_id = $1', [ROOM])).length, 1);
  assert.equal((await rows('select * from public.room_study_participants where in_session')).length, 2);
});

test('الفترة المتواصلة المتغيّرة بتتطبّق على الجلسة الجديدة', async () => {
  await reset();
  await who(ADMIN, true);
  await db.query('select public.admin_set_hall_rules(45, 300)');
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
  assert.equal((await one('select max_minutes from public.room_study_sessions where room_id = $1', [ROOM])).max_minutes, 45);
});

test('غير العضو أو غرفة مش شغالة أو من غير تسجيل دخول: مرفوض', async () => {
  await reset();
  await who(S3);
  await fails(db.query('select public.room_hall_enter($1)', [ROOM]), /مش عضو نشط/);
  await who(ADMIN, true);
  await db.query("update public.rooms set status = 'closed' where id = $1", [ROOM2]);
  await who(S1);
  await fails(db.query('select public.room_hall_enter($1)', [ROOM2]), /الغرفة مش شغالة/);
  await who(null);
  await fails(db.query('select public.room_hall_enter($1)', [ROOM]), /سجل دخول/);
  assert.equal((await rows('select 1 from public.room_study_sessions')).length, 0, 'مفيش جلسة اتفتحت من المحاولات المرفوضة');
});

test('قفل الصالة: بيرفض الدخول وبيخلّص الجلسة الشغالة، والغرفة التانية مش بتتأثر', async () => {
  await reset();
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
  await db.query('select public.room_hall_enter($1)', [ROOM2]);
  await who(ADMIN, true);
  await db.query('select public.admin_set_room_hall($1, false)', [ROOM]);
  assert.equal((await one('select hall_enabled from public.rooms where id = $1', [ROOM])).hall_enabled, false);
  assert.equal((await rows('select 1 from public.room_study_sessions where room_id = $1 and ended_at is null', [ROOM])).length, 0, 'الجلسة الشغالة لازم تخلص');
  assert.equal((await rows('select 1 from public.room_study_sessions where room_id = $1 and ended_at is null', [ROOM2])).length, 1);
  await who(S2);
  await fails(db.query('select public.room_hall_enter($1)', [ROOM]), /الصالة مقفولة/);
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM2]); // لسه شغّالة
  assert.equal((await one("select status from public.rooms where id = $1", [ROOM])).status, 'active', 'الغرفة نفسها فاضلة شغالة');
});

test('القفل مفروض على الطرق القديمة كمان (room_study_start وإدخال مباشر)', async () => {
  await reset();
  await who(ADMIN, true);
  await db.query('select public.admin_set_room_hall($1, false)', [ROOM]);
  await who(S1);
  await fails(db.query('select public.room_study_start($1)', [ROOM]), /مقفولة/);
  await db.exec(`insert into public.room_study_sessions (id, room_id, started_by, max_minutes, ends_at) values ('00000000-0000-0000-0000-0000000000e1', '${ROOM}', '${S1}', 60, now() + interval '1 hour')`);
  await fails(db.exec(`insert into public.room_study_participants (session_id, room_id, user_id) values ('00000000-0000-0000-0000-0000000000e1', '${ROOM}', '${S1}')`), /مقفولة/);
});

test('فتح الصالة تاني بيرجّع الدخول', async () => {
  await reset();
  await who(ADMIN, true);
  await db.query('select public.admin_set_room_hall($1, false)', [ROOM]);
  await db.query('select public.admin_set_room_hall($1, true)', [ROOM]);
  await db.query('select public.admin_set_room_hall($1, null)', [ROOM]); // null = مفتوحة
  assert.equal((await one('select hall_enabled from public.rooms where id = $1', [ROOM])).hall_enabled, true);
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
});

test('غرفة مش موجودة في admin_set_room_hall وadmin_set_room_cover', async () => {
  await reset();
  await who(ADMIN, true);
  await fails(db.query('select public.admin_set_room_hall($1, false)', ['00000000-0000-0000-0000-00000000dead']), /مش موجودة/);
  await fails(db.query('select public.admin_set_room_cover($1, null)', ['00000000-0000-0000-0000-00000000dead']), /مش موجودة/);
});

// ---------- الحد اليومي ----------

test('الحد اليومي: الدخول بيترفض بعد الوصول، والنبضة بتقص الوقت وبترجّع capped', async () => {
  await reset();
  await who(ADMIN, true);
  await db.query('select public.admin_set_hall_rules(60, 60)'); // ساعة في اليوم
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
  const sid = (await one('select id from public.room_study_sessions where room_id = $1', [ROOM])).id;
  await db.exec(`
    insert into public.room_study_daily (room_id, user_id, day, seconds) values ('${ROOM}', '${S1}', (now() at time zone 'Africa/Cairo')::date, 3570)
    on conflict (room_id, user_id, day) do update set seconds = 3570;
    update public.room_study_participants set last_beat_at = now() - interval '60 seconds' where session_id = '${sid}' and user_id = '${S1}';`);
  const beat = await call('select public.room_study_beat($1) as r', [sid]);
  assert.equal(beat.added, 30, 'اتضاف المتبقي بس (٣٠ ثانية)');
  assert.equal(beat.capped, true);
  assert.equal((await one(`select seconds from public.room_study_daily where room_id = '${ROOM}' and user_id = '${S1}' and day = (now() at time zone 'Africa/Cairo')::date`)).seconds, 3600);
  await db.exec(`update public.room_study_participants set last_beat_at = now() - interval '60 seconds' where session_id = '${sid}' and user_id = '${S1}'`);
  const again = await call('select public.room_study_beat($1) as r', [sid]);
  assert.equal(again.added, 0);
  assert.equal(again.capped, true);
  await fails(db.query('select public.room_hall_enter($1)', [ROOM]), /RATE_LIMIT.*اليومي/);
  // طالب تاني في نفس الغرفة، وغرفة تانية لنفس الطالب: مش متأثرين
  await who(S2);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM2]);
});

test('النبضة العادية: بتضيف الوقت ومن غير capped', async () => {
  await reset();
  await who(S1);
  await db.query('select public.room_hall_enter($1)', [ROOM]);
  const sid = (await one('select id from public.room_study_sessions where room_id = $1', [ROOM])).id;
  await db.exec(`update public.room_study_participants set last_beat_at = now() - interval '45 seconds' where session_id = '${sid}' and user_id = '${S1}'`);
  const beat = await call('select public.room_study_beat($1) as r', [sid]);
  assert.ok(beat.added >= 44 && beat.added <= 46, String(beat.added));
  assert.equal(beat.capped, false);
});

test('حد الجلسات اليومية للغرفة (hall_max_sessions_per_day)', async () => {
  await reset();
  await db.exec(`update public.app_settings set value = value || '{"hall_max_sessions_per_day":2}'::jsonb where key = 'rooms_study'`);
  await db.exec(`insert into public.room_study_sessions (room_id, started_by, max_minutes, ends_at, ended_at, starts_at) values
    ('${ROOM}', '${S2}', 60, now() - interval '1 hour', now() - interval '2 hours', now() - interval '3 hours'),
    ('${ROOM}', '${S2}', 60, now() - interval '1 hour', now() - interval '2 hours', now() - interval '4 hours')`);
  await who(S1);
  await fails(db.query('select public.room_hall_enter($1)', [ROOM]), /RATE_LIMIT.*كتير/);
});

// ---------- الترتيب ----------

test('ترتيب الغرفة: النهاردة / الأسبوع / الشهر (الشهر الميلادي بتوقيت القاهرة)', async () => {
  await reset();
  const { today, monthStart } = await one("select (now() at time zone 'Africa/Cairo')::date as today, date_trunc('month', now() at time zone 'Africa/Cairo')::date as \"monthStart\"");
  const dayMs = 86400000;
  const shift = (d, n) => new Date(new Date(d).getTime() + n * dayMs);
  const iso = (d) => d.toISOString().slice(0, 10);
  const fixture = [
    [S1, today, 600], [S1, shift(today, -3), 700], [S1, shift(today, -20), 800],
    [S2, today, 100], [S2, shift(monthStart, -1), 9999], [S2, shift(today, -6), 50], [S2, shift(today, -7), 25],
  ];
  for (const [u, d, secs] of fixture) await db.query('insert into public.room_study_daily (room_id, user_id, day, seconds) values ($1, $2, $3, $4) on conflict (room_id, user_id, day) do update set seconds = excluded.seconds', [ROOM, u, iso(new Date(d)), secs]);
  const expected = (user, from) => fixture.filter(([u, d]) => u === user && iso(new Date(d)) >= iso(new Date(from))).reduce((a, [, , x]) => a + x, 0);
  await who(S1);
  const board = (p) => call('select public.room_study_leaderboard($1, $2) as r', [ROOM, p]);
  for (const [period, from] of [['today', today], ['week', shift(today, -6)], ['month', monthStart]]) {
    const r = await board(period);
    const byId = Object.fromEntries(r.board.map((b) => [b.identity?.user_id ?? b.rank, b]));
    assert.equal(r.my_seconds, expected(S1, from), `${period}: ثواني الطالب`);
    const seconds = r.board.map((b) => b.seconds).sort((a, b) => b - a);
    const wantS2 = expected(S2, from);
    const want = [expected(S1, from), ...(wantS2 > 0 ? [wantS2] : [])].sort((a, b) => b - a);
    assert.deepEqual(seconds, want, `${period}: الترتيب`);
    assert.ok(!seconds.includes(9999) || monthStart <= shift(monthStart, -1), 'الشهر اللي فات مبيتحسبش');
    assert.equal(r.period, period);
    assert.ok(byId);
  }
  await fails(db.query('select public.room_study_leaderboard($1, $2)', [ROOM, 'year']), /الفترة/);
  await who(S3);
  await fails(db.query('select public.room_study_leaderboard($1, $2)', [ROOM, 'today']), /مش متاحة/);
});

// ---------- صورة الغرفة ----------

test('صورة الغرفة: الرابط من الـbucket بس، وnull بيشيلها', async () => {
  await reset();
  await who(ADMIN, true);
  const good = COVER(`${ROOM}/1700000000000.webp`);
  await db.query('select public.admin_set_room_cover($1, $2)', [ROOM, good]);
  assert.equal((await one('select cover_url from public.rooms where id = $1', [ROOM])).cover_url, good);
  await db.query('select public.admin_set_room_cover($1, $2)', [ROOM, `  ${good}  `]);
  assert.equal((await one('select cover_url from public.rooms where id = $1', [ROOM])).cover_url, good, 'المسافات بتتقصّ');
  for (const bad of ['https://evil.example/x.png', COVER('x').replace('room-covers', 'avatars'), 'javascript:alert(1)', 'data:image/png;base64,AA']) {
    await fails(db.query('select public.admin_set_room_cover($1, $2)', [ROOM, bad]), /INVALID_INPUT|check/);
  }
  await fails(db.query('select public.admin_set_room_cover($1, $2)', [ROOM, COVER(`${ROOM}/${'a'.repeat(500)}.webp`)]), /rooms_cover_url_check|violates/);
  await fails(db.query('select public.admin_set_room_cover($1, $2)', [ROOM, good.replace('https://', 'http://')]), /rooms_cover_url_check|violates/);
  assert.equal((await one('select cover_url from public.rooms where id = $1', [ROOM])).cover_url, good, 'المرفوض مغيّرش حاجة');
  await db.query('select public.admin_set_room_cover($1, null)', [ROOM]);
  assert.equal((await one('select cover_url from public.rooms where id = $1', [ROOM])).cover_url, null);
  await db.query('select public.admin_set_room_cover($1, $2)', [ROOM, '   ']);
  assert.equal((await one('select cover_url from public.rooms where id = $1', [ROOM])).cover_url, null);
});

test('bucket الصور: عام، ٢ ميجا، صور بس، والكتابة للأدمن بس', async () => {
  const b = await one("select * from storage.buckets where id = $1", [ROOM_COVER_BUCKET]);
  assert.equal(b.public, true);
  assert.equal(Number(b.file_size_limit), 2097152);
  assert.deepEqual([...b.allowed_mime_types].sort(), ['image/jpeg', 'image/png', 'image/webp']);
  const pol = await rows("select policyname, cmd, roles::text, qual, with_check from pg_policies where tablename = 'objects' and policyname like 'room covers%' order by policyname");
  assert.equal(pol.length, 2);
  const write = pol.find((p) => p.policyname === 'room covers admin write');
  assert.match(write.qual, /is_admin/);
  assert.match(write.with_check, /is_admin/);
  assert.match(write.qual, /room-covers/);
  assert.equal(pol.find((p) => p.policyname === 'room covers public read').cmd, 'SELECT');
});

// ---------- تعديل الرسالة ----------

const addMessage = async (id, author, body, createdAgo = '0 minutes') => {
  await db.exec(`insert into public.room_messages (room_id, author_id, body, created_at) values ('${ROOM}', '${author}', '${body}', now() - interval '${createdAgo}')`);
  return (await one('select max(id)::int as id from public.room_messages')).id;
};

test('تعديل الرسالة: بيحفظ الأصلي مرة واحدة في جدول الأدمن بس، وedited_at بيتحط', async () => {
  await reset();
  const id = await addMessage(1, S1, 'نص أصلي');
  await who(S1);
  const edited = await call('select public.room_edit_message($1, $2) as r', [id, '  نص معدّل  ']);
  assert.equal(edited.body, 'نص معدّل');
  assert.ok(edited.edited_at);
  await db.query('select public.room_edit_message($1, $2)', [id, 'تعديل تاني']);
  const orig = await rows('select * from public.room_message_edits where message_id = $1', [id]);
  assert.equal(orig.length, 1);
  assert.equal(orig[0].body_original, 'نص أصلي', 'الأصلي الأول بس');
  assert.equal((await one('select body from public.room_messages where id = $1', [id])).body, 'تعديل تاني');
  const cols = (await rows("select column_name from information_schema.columns where table_name = 'room_messages'")).map((c) => c.column_name);
  assert.ok(!cols.includes('body_original'), 'مفيش عمود body_original في room_messages');
});

test('تعديل الرسالة: قواعد الأمان', async () => {
  await reset();
  const mine = await addMessage(1, S1, 'رسالتي');
  const theirs = await addMessage(2, S2, 'رسالتهم');
  await who(S1);
  await fails(db.query('select public.room_edit_message($1, $2)', [theirs, 'سرقة']), /رسايلك بس/);
  await fails(db.query('select public.room_edit_message($1, $2)', [mine, '   ']), /اكتب رسالة/);
  await fails(db.query('select public.room_edit_message($1, $2)', [mine, 'أ'.repeat(501)]), /أطول من/);
  await fails(db.query('select public.room_edit_message($1, $2)', [999999, 'x']), /مش موجودة/);
  const same = await call('select public.room_edit_message($1, $2) as r', [mine, 'رسالتي']);
  assert.equal(same.edited_at, null, 'نفس النص مش بيتعلّم معدّل');
  assert.equal((await rows('select 1 from public.room_message_edits')).length, 0);
  await who(null);
  await fails(db.query('select public.room_edit_message($1, $2)', [mine, 'x']), /سجل دخول/);
});

test('تعديل الرسالة: النافذة الزمنية، البلاغ المفتوح، الإعلانات، المخفي، غير العضو', async () => {
  await reset();
  const old = await addMessage(1, S1, 'قديمة', '2 days');
  await who(S1);
  await fails(db.query('select public.room_edit_message($1, $2)', [old, 'جديد']), /عدّى وقت تعديل/);
  await who(ADMIN, true);
  await db.exec(`update public.app_settings set value = value || '{"chat_edit_window_minutes": 4000}'::jsonb where key = 'rooms_limits'`);
  await who(S1);
  await db.query('select public.room_edit_message($1, $2)', [old, 'جديد بعد توسيع النافذة']);

  await reset();
  const reported = await addMessage(1, S1, 'عليها بلاغ');
  await db.exec(`insert into public.room_reports (room_id, reporter_id, message_id, category) values ('${ROOM}', '${S2}', ${reported}, 'rules')`);
  await who(S1);
  await fails(db.query('select public.room_edit_message($1, $2)', [reported, 'محاولة تهرّب']), /بلاغ مفتوح/);
  await who(ADMIN, true);
  await db.exec(`update public.room_reports set status = 'resolved' where message_id = ${reported}`);
  await who(S1);
  await db.query('select public.room_edit_message($1, $2)', [reported, 'بعد قفل البلاغ']);

  await db.exec(`insert into public.room_messages (room_id, author_id, body, kind) values ('${ROOM}', '${S1}', 'إعلان', 'announcement')`);
  const ann = (await one('select max(id)::int as id from public.room_messages')).id;
  await fails(db.query('select public.room_edit_message($1, $2)', [ann, 'x']), /الإعلانات/);
  const hidden = await addMessage(3, S1, 'مخفية');
  await db.exec(`update public.room_messages set hidden_at = now() where id = ${hidden}`);
  await fails(db.query('select public.room_edit_message($1, $2)', [hidden, 'x']), /مش موجودة/);
  const last = await addMessage(4, S1, 'قبل ما يمشي');
  await who(ADMIN, true);
  await db.exec(`update public.room_members set status = 'left' where room_id = '${ROOM}' and user_id = '${S1}'`);
  await who(S1);
  await fails(db.query('select public.room_edit_message($1, $2)', [last, 'بعد ما مشي']), /مش عضو نشط/);
});

test('جدول النصوص الأصلية: الأدمن بس بيقرا (RLS)', async () => {
  await reset();
  const id = await addMessage(1, S1, 'أصلي');
  await who(S1);
  await db.query('select public.room_edit_message($1, $2)', [id, 'معدّل']);
  await db.exec('grant usage on schema public to authenticated; grant select on public.room_message_edits to authenticated');
  await who(S2, false);
  await db.exec('set role authenticated');
  assert.equal((await rows('select * from public.room_message_edits')).length, 0, 'العضو العادي مبيشوفش النص الأصلي');
  await db.exec("reset role");
  await who(ADMIN, true);
  await db.exec('set role authenticated');
  assert.equal((await rows('select body_original from public.room_message_edits')).map((r) => r.body_original).join(), 'أصلي');
  await db.exec('reset role');
});

test('ترحيل النسخة القديمة: عمود body_original بيتنقل للجدول المنفصل وبيتمسح', async () => {
  await reset();
  const id = await addMessage(1, S1, 'بعد التعديل');
  await db.exec(`alter table public.room_messages add column body_original text; update public.room_messages set body_original = 'الأصلي القديم', edited_at = now() where id = ${id}; truncate public.room_message_edits`);
  await db.exec(sql('supabase_rooms_chat_edit.sql'));
  const cols = (await rows("select column_name from information_schema.columns where table_name = 'room_messages'")).map((c) => c.column_name);
  assert.ok(!cols.includes('body_original'));
  assert.equal((await one('select body_original from public.room_message_edits where message_id = $1', [id])).body_original, 'الأصلي القديم');
});

test('قايمة الأعضاء فيها identity', async () => {
  await reset();
  await who(S1);
  const list = await call('select public.room_members_list($1) as r', [ROOM]);
  assert.equal(list.length, 2);
  assert.ok(list.every((m) => 'identity' in m && 'tasks_done' in m));
});
