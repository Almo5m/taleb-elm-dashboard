// اختبار sql/supabase_admin_scale.sql على Postgres حقيقي (PGlite: Postgres على WASM، من غير سيرفر ولا Docker).
// التشغيل: npm i --no-save @electric-sql/pglite && node --test tests/sql/admin_scale.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { divisionStatus, GRADES, SYSTEMS, allCombos, isPendingTrack } from '../../src/lib/divisions.js';

const SQL = readFileSync(new URL('../../sql/supabase_admin_scale.sql', import.meta.url), 'utf8');

// مخطط مبسّط بيحاكي جداول Supabase اللي الملف بيعتمد عليها. is_admin و auth.uid بيتقروا من إعدادات الجلسة عشان نبدّل المستخدم.
const BASE = `
  create role anon;
  create role authenticated;
  create schema if not exists extensions;
  create schema if not exists auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  create function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('app.is_admin', true), 'off') = 'on' $$;
  create table public.profiles (id uuid primary key, name text, email text, role text, banned boolean default false, grade text, system text, track text, created_at timestamptz default now());
  create table public.ai_access (user_id uuid primary key, enabled boolean not null default false, daily_limit_override int);
  create table public.user_stats (user_id uuid primary key, updated_at timestamptz);
  create table public.admin_audit_log (id uuid default gen_random_uuid() primary key, admin_id uuid, admin_name text, action text not null, target_type text not null, target_id text, details text, created_at timestamptz default now());
`;

async function fresh() {
  const db = new PGlite({ extensions: { pg_trgm } });
  await db.exec(BASE);
  await db.exec(SQL);
  return db;
}
const as = async (db, { admin = false, uid = '' } = {}) => {
  await db.exec(`set app.is_admin = '${admin ? 'on' : 'off'}'; set app.uid = '${uid}';`);
};
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

test('الملف بيتشغّل مرتين من غير خطأ (idempotent) وبيعمل الفهارس', async () => {
  const db = await fresh();
  await db.exec(SQL);
  const idx = (await db.query("select indexname from pg_indexes where schemaname='public' and tablename in ('profiles','user_stats','admin_audit_log')")).rows.map((r) => r.indexname);
  for (const name of ['profiles_name_trgm_idx', 'profiles_email_trgm_idx', 'profiles_created_at_idx', 'user_stats_updated_at_idx', 'admin_audit_log_created_at_idx']) assert.ok(idx.includes(name), name);
  await db.close();
});

test('division_status في SQL = divisionStatus في JS (كل التقسيمات وكل الحالات الشاذة)', async () => {
  const db = await fresh();
  const tracks = new Set([null, '', '   ', 'غريب', 'علمي', 'أدبي', 'علمي علوم', 'علمي رياضة', 'مسار الأعمال', 'مسار الطب وعلوم الحياة', ' علمي']);
  allCombos().forEach((c) => c.track && tracks.add(c.track));
  const systems = [...SYSTEMS, 'نظام تاني', null, ''];
  const grades = [...GRADES, 'صف غلط', null, ''];
  let checked = 0;
  for (const system of systems) {
    for (const grade of grades) {
      for (const track of tracks) {
        const { rows } = await db.query('select public.division_status($1,$2,$3) as s', [system, grade, track]);
        const js = divisionStatus({ system: system ?? undefined, grade: grade ?? undefined, track: track ?? undefined });
        assert.equal(rows[0].s, js, JSON.stringify({ system, grade, track }));
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 400, `اتفحص ${checked}`);
  await db.close();
});

test('الـ view: حالة AI والتقسيم والمعلّق زي المنطق في الواجهة', async () => {
  const db = await fresh();
  const rows = [
    { name: 'أحمد', email: 'a@x.com', role: 'student', grade: GRADES[0], system: SYSTEMS[0], track: null },
    { name: 'منى', email: 'm@x.com', role: 'student', grade: GRADES[1], system: SYSTEMS[0], track: null }, // معلّقة
    { name: 'كريم', email: 'k@x.com', role: null, grade: GRADES[2], system: SYSTEMS[1], track: 'مسار الأعمال' },
    { name: 'سارة', email: 's@x.com', role: 'student', grade: GRADES[1], system: 'نظام غلط', track: '' }, // غير مطابقة
    { name: 'معاذ', email: 'mo@x.com', role: 'admin', grade: GRADES[1], system: SYSTEMS[0], track: null },
  ].map((r) => ({ id: uuid(), ...r }));
  for (const r of rows) await db.query('insert into profiles (id,name,email,role,grade,system,track) values ($1,$2,$3,$4,$5,$6,$7)', [r.id, r.name, r.email, r.role, r.grade, r.system, r.track]);
  await db.query('insert into ai_access (user_id, enabled, daily_limit_override) values ($1, true, 50)', [rows[0].id]);
  await db.query('insert into ai_access (user_id, enabled) values ($1, false)', [rows[1].id]);

  const { rows: v } = await db.query('select * from admin_accounts_view order by name');
  const by = Object.fromEntries(v.map((r) => [r.name, r]));
  assert.equal(by['أحمد'].ai_enabled, true);
  assert.equal(by['أحمد'].ai_daily_override, 50);
  assert.equal(by['منى'].ai_enabled, false);
  assert.equal(by['كريم'].ai_enabled, false, 'من غير صف ai_access = مقفول');
  assert.equal(by['كريم'].is_student, true, 'role فاضي = طالب');
  assert.equal(by['معاذ'].is_student, false);
  for (const r of rows) {
    const x = by[r.name];
    assert.equal(x.division_status, divisionStatus(r), r.name);
    assert.equal(x.track_pending, isPendingTrack(r), `${r.name} track_pending`);
  }
  assert.equal(v.length, 5, 'مفيش تكرار صفوف من الـ join');
  await db.close();
});

test('توزيع الطلاب: بيعدّ الطلاب بس ويجمّع بالتقسيم', async () => {
  const db = await fresh();
  const add = async (role, system, grade, track, count = 1) => {
    for (let i = 0; i < count; i += 1) await db.query('insert into profiles (id,role,system,grade,track) values ($1,$2,$3,$4,$5)', [uuid(), role, system, grade, track]);
  };
  await add('student', SYSTEMS[0], GRADES[0], null, 3);
  await add('student', SYSTEMS[0], GRADES[1], 'علمي', 2);
  await add('student', SYSTEMS[0], GRADES[1], null, 4);
  await add(null, SYSTEMS[2], GRADES[2], 'أدبي', 1);
  await add('admin', SYSTEMS[0], GRADES[0], null, 5);
  await add('moderator', SYSTEMS[0], GRADES[0], null, 2);
  const { rows } = await db.query('select * from admin_division_counts');
  assert.equal(rows.reduce((s, r) => s + r.students, 0), 10, 'الأدمن والمشرف مش محسوبين');
  assert.equal(rows.find((r) => r.division_status === 'pending').students, 4);
  assert.equal(rows.find((r) => r.grade === GRADES[0]).students, 3);
  await db.close();
});

test('التسجيلات اليومية بتوقيت القاهرة', async () => {
  const db = await fresh();
  // ٢٢:٣٠ UTC يوم ١٨ = ٠:٣٠ يوم ١٩ بالقاهرة (شتا +٢)
  await db.query("insert into profiles (id, created_at) values ($1, '2026-11-18T22:30:00Z'), ($2, '2026-11-19T10:00:00Z'), ($3, '2026-11-18T10:00:00Z')", [uuid(), uuid(), uuid()]);
  const { rows } = await db.query("select to_char(day,'YYYY-MM-DD') as day, signups from admin_signups_daily order by day");
  assert.deepEqual(rows, [{ day: '2026-11-18', signups: 1 }, { day: '2026-11-19', signups: 2 }]);
  await db.close();
});

test('تصفير سجل النشاط: أدمن بس، بيمسح لحد وقت القطع، ويسيب الأحدث ويسجّل العملية', async () => {
  const db = await fresh();
  const admin = uuid();
  await db.query('insert into profiles (id, name, role) values ($1, $2, $3)', [admin, 'معاذ', 'admin']);
  for (let i = 1; i <= 5; i += 1) {
    await db.query("insert into admin_audit_log (admin_name, action, target_type, created_at) values ('x', 'ban', 'profile', $1)", [`2026-11-0${i}T10:00:00Z`]);
  }
  // مش أدمن: مرفوض ومفيش مسح
  await as(db, { admin: false, uid: uuid() });
  await assert.rejects(() => db.query("select purge_audit_log('2026-11-03T12:00:00Z', 'f.csv')"), /FORBIDDEN/);
  assert.equal((await db.query('select count(*)::int as c from admin_audit_log')).rows[0].c, 5);

  // أدمن: وقت قطع في المستقبل مرفوض
  await as(db, { admin: true, uid: admin });
  await assert.rejects(() => db.query("select purge_audit_log(now() + interval '1 day', 'f.csv')"), /BAD_CUTOFF/);
  await assert.rejects(() => db.query('select purge_audit_log(null, null)'), /BAD_CUTOFF/);

  // أدمن: بيمسح أول ٣ (حتى 3 نوفمبر ١٢:٠٠) ويسيب ٢ + سطر التصفير
  const { rows } = await db.query("select purge_audit_log('2026-11-03T12:00:00Z', 'سجل.csv') as deleted");
  assert.equal(rows[0].deleted, 3);
  const left = (await db.query('select action, details, admin_id from admin_audit_log order by created_at')).rows;
  assert.equal(left.length, 3);
  assert.deepEqual(left.map((r) => r.action), ['ban', 'ban', 'audit_purge']);
  assert.match(left[2].details, /اتمسح 3 سجل/);
  assert.match(left[2].details, /سجل\.csv/);
  assert.equal(left[2].admin_id, admin);
  await db.close();
});

test('استهلاك القاعدة: أدمن بس', async () => {
  const db = await fresh();
  await as(db, { admin: false });
  await assert.rejects(() => db.query('select * from admin_table_sizes()'), /FORBIDDEN/);
  await assert.rejects(() => db.query('select admin_database_size()'), /FORBIDDEN/);
  await as(db, { admin: true });
  const sizes = (await db.query('select * from admin_table_sizes()')).rows;
  assert.ok(sizes.length >= 4 && sizes.every((r) => Number(r.total_bytes) > 0 && Number(r.row_estimate) >= 0));
  assert.ok(sizes.map((r) => r.table_name).includes('profiles'));
  const sorted = sizes.map((r) => Number(r.total_bytes));
  assert.deepEqual([...sorted].sort((a, b) => b - a), sorted, 'مرتبة من الأكبر');
  assert.ok(Number((await db.query('select admin_database_size() as s')).rows[0].s) > 1_000_000);
  await db.close();
});
