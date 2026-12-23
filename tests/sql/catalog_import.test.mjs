// اختبار sql/supabase_catalog_branches_direct.sql و supabase_catalog_import.sql و supabase_telegram_mute_catalog.sql
// على Postgres حقيقي (PGlite)، بتحميل ملفات المنهج الحقيقية بالترتيب. نفس طريقة tests/sql/admin_scale.test.mjs.
// التشغيل: npm i --no-save @electric-sql/pglite && node --test tests/sql/catalog_import.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { FORBIDDEN_CHARS, buildImportPayload, cleanTitle, parseScript, planImport, titleKey } from '../../src/lib/catalogImport.js';

const sql = (name) => readFileSync(new URL(`../../sql/${name}`, import.meta.url), 'utf8');
const CHAIN = ['supabase_catalog_lessons.sql', 'supabase_catalog_units.sql', 'supabase_catalog_branches.sql'];

const BASE = `
  create role anon; create role authenticated;
  create schema if not exists auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  create function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('app.is_admin', true), 'off') = 'on' $$;
  create table public.admin_audit_log (id uuid default gen_random_uuid() primary key, admin_id uuid, admin_name text, action text not null, target_type text not null, target_id text, details text, created_at timestamptz default now());
`;
// زي صلاحيات Supabase الافتراضية: authenticated بياخد الجداول، والـRLS هو اللي بيحمي
const GRANTS = `
  grant usage on schema public to anon, authenticated;
  grant all on all tables in schema public to authenticated;
  grant select on all tables in schema public to anon;
  grant all on all sequences in schema public to authenticated;
`;

async function fresh({ upTo = 'all' } = {}) {
  const db = new PGlite();
  await db.exec(BASE);
  for (const f of CHAIN) await db.exec(sql(f));
  if (upTo === 'branches') return db;
  await db.exec(sql('supabase_catalog_branches_direct.sql'));
  await db.exec(sql('supabase_catalog_import.sql'));
  await db.exec(GRANTS);
  return db;
}
const shared = await fresh();
const as = (db, { admin = false, role = 'authenticated' } = {}) => db.exec(`reset role; set app.is_admin = '${admin ? 'on' : 'off'}'; ${role ? `set role ${role};` : ''}`);
const reset = async (db) => { await db.exec("reset role; truncate public.catalog_lessons, public.catalog_units restart identity cascade; set app.is_admin = 'on'"); };
const SUBJECT = 1;
const rpc = async (db, tree, subject = SUBJECT) => (await db.query('select public.admin_import_catalog_tree($1, $2::jsonb) as r', [subject, JSON.stringify(tree)])).rows[0].r;
const importScript = (db, text, opts) => rpc(db, buildImportPayload(parseScript(text, opts)));
const rejects = async (promise, code) => { try { await promise; } catch (e) { if (code) assert.equal(e.code, code, e.message); return e; } assert.fail('المفروض يترفض'); };
const count = async (db, table, where = 'true') => Number((await db.query(`select count(*)::int c from public.${table} where ${where}`)).rows[0].c);
const state = async (db) => ({
  units: (await db.query('select * from public.catalog_units where subject_id = $1 order by id', [SUBJECT])).rows,
  lessons: (await db.query('select * from public.catalog_lessons where subject_id = $1 order by id', [SUBJECT])).rows,
});
const v2 = async (db) => (await db.query('select public.get_catalog_curriculum_v2($1) as r', [SUBJECT])).rows[0].r;

test('الملفات الجديدة بتتشغّل مرتين من غير خطأ (idempotent)', async () => {
  const db = await fresh();
  await db.exec(sql('supabase_catalog_branches_direct.sql'));
  await db.exec(sql('supabase_catalog_import.sql'));
  await db.close();
});

// ---------- is_branch ----------

test('تعبئة: الصف اللي تحته وحدات بيتعلّم فرع، والوحدة العادية لأ', async () => {
  const db = await fresh({ upTo: 'branches' });
  await db.exec(`
    insert into public.catalog_units (subject_id, title) values (1, 'نحو'), (1, 'عادية');
    insert into public.catalog_units (subject_id, title, parent_id) values (1, 'إعراب', 1);`);
  await db.exec(sql('supabase_catalog_branches_direct.sql'));
  const rows = (await db.query('select title, is_branch from public.catalog_units order by id')).rows;
  assert.deepEqual(rows.map((r) => [r.title, r.is_branch]), [['نحو', true], ['عادية', false], ['إعراب', false]]);
  await db.close();
});

test('أول وحدة تحت صف بتحوّله لفرع أوتوماتيك', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_units (subject_id, title) values (1, 'ف'); insert into public.catalog_units (subject_id, title, parent_id) values (1, 'و', 1);`);
  assert.equal((await shared.query('select is_branch from public.catalog_units where id = 1')).rows[0].is_branch, true);
  assert.equal((await shared.query('select is_branch from public.catalog_units where id = 2')).rows[0].is_branch, false);
});

test('فرع فاضي بدروس مباشرة بيفضل فرع في v2 ومبيتحوّلش لوحدة عادية', async () => {
  await reset(shared);
  await shared.exec(`
    insert into public.catalog_units (subject_id, title, is_branch) values (1, 'نصوص', true), (1, 'وحدة', false);
    insert into public.catalog_lessons (subject_id, unit_id, title, sort_order) values (1, 1, 'نص ١', 1), (1, 1, 'نص ٢', 2), (1, 2, 'درس', 1);`);
  const r = await v2(shared);
  const [branch, plain] = r.units;
  assert.equal(branch.title, 'نصوص');
  assert.equal(branch.is_branch, true);
  assert.deepEqual(branch.children, []);
  assert.deepEqual(branch.lessons.map((l) => l.title), ['نص ١', 'نص ٢']);
  assert.equal(plain.is_branch, false);
});

test('v2 فيها كل المفاتيح القديمة + is_branch (إضافة بس)', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_units (subject_id, title) values (1, 'أ')`);
  const r = await v2(shared);
  assert.deepEqual(Object.keys(r).sort(), ['branch_label', 'branch_numbered', 'loose', 'unit_label', 'units']);
  assert.deepEqual(Object.keys(r.units[0]).sort(), ['children', 'id', 'is_branch', 'lessons', 'no', 'sort', 'term', 'title']);
});

test('الدالة القديمة get_catalog_curriculum شغّالة، والفرع بدروس مباشرة بيظهر فيها كوحدة باسمه', async () => {
  await reset(shared);
  await shared.exec(`
    insert into public.catalog_units (subject_id, title, is_branch) values (1, 'نصوص', true);
    insert into public.catalog_lessons (subject_id, unit_id, title) values (1, 1, 'نص ١');`);
  const r = (await shared.query('select public.get_catalog_curriculum($1) as r', [SUBJECT])).rows[0].r;
  assert.equal(r.units.length, 1);
  assert.equal(r.units[0].title, 'نصوص');
  assert.deepEqual(r.units[0].lessons.map((l) => l.title), ['نص ١']);
});

test('قواعد الشجرة: مفيش فرع تحت فرع، ولا وحدة بعلامة فرع تحت فرع', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_units (subject_id, title, is_branch) values (1, 'ف١', true), (1, 'ف٢', true)`);
  await rejects(shared.exec('update public.catalog_units set parent_id = 1 where id = 2'), '23514');
  await rejects(shared.exec(`insert into public.catalog_units (subject_id, title, parent_id, is_branch) values (1, 'خ', 1, true)`), '23514');
  assert.equal(await count(shared, 'catalog_units'), 2);
});

// ---------- الاستيراد: الأساسيات والصلاحيات ----------

test('الاستيراد بيبني الشجرة كلها بالترتيب وبترتيب الدروس', async () => {
  await reset(shared);
  const res = await importScript(shared, SCRIPT);
  assert.deepEqual(res, { branches_created: 2, branches_reused: 0, units_created: 3, units_reused: 0, lessons_created: 6, lessons_skipped: 0 });
  const r = await v2(shared);
  assert.deepEqual(r.units.map((u) => [u.title, u.is_branch, u.children.length, u.lessons.length]), [['نحو', true, 2, 1], ['نصوص', true, 0, 1], ['وحدة عادية', false, 0, 1]]);
  assert.deepEqual(r.units[0].children.map((c) => [c.title, c.term, c.lessons.map((l) => l.title)]), [['الإعراب', 1, ['المبتدأ', 'الفاعل']], ['الأسماء المبنية', 2, ['أسماء الإشارة']]]);
  const { units, lessons } = await state(shared);
  assert.deepEqual(units.map((u) => u.sort_order), [1, 2, 3, 4, 5]);
  assert.equal(units.find((u) => u.title === 'نحو').term, null);
  assert.ok(units.every((u) => u.is_active));
  assert.deepEqual(lessons.filter((l) => l.unit_id === units[0].id).map((l) => l.sort_order), [1]);
});
const SCRIPT = `# نحو
- مقدمة
@ترم1
## الإعراب
- المبتدأ
- الفاعل
@ترم2
## الأسماء المبنية
- أسماء الإشارة
# نصوص
- نص ١
---
@سنة
## وحدة عادية
- درس`;

test('مش أدمن: مرفوض، وزي كده anon، ومفيش حاجة بتتكتب', async () => {
  await reset(shared);
  await as(shared, { admin: false });
  const e1 = await rejects(importScript(shared, SCRIPT), '42501');
  assert.match(e1.message, /للأدمن/);
  await as(shared, { admin: false, role: 'anon' });
  await rejects(importScript(shared, SCRIPT), '42501'); // مفيش execute صلاحية أصلًا
  await as(shared, { admin: true });
  assert.equal(await count(shared, 'catalog_units'), 0);
});

test('الأدمن بصلاحية authenticated بينجح تحت الـRLS', async () => {
  await reset(shared);
  await as(shared, { admin: true });
  const res = await importScript(shared, '# ف\n- د');
  assert.equal(res.branches_created, 1);
  await as(shared, { admin: true, role: null });
});

test('مادة مش موجودة أو null أو حمولة مش كائن', async () => {
  await reset(shared);
  await rejects(rpc(shared, { nodes: [] }, 999999), '22023');
  await rejects(shared.query('select public.admin_import_catalog_tree(null, \'{}\'::jsonb)'), '22023');
  for (const bad of ['[]', '"x"', '1', 'null']) await rejects(shared.query(`select public.admin_import_catalog_tree(1, '${bad}'::jsonb)`), '22023');
  await rejects(shared.query('select public.admin_import_catalog_tree(1, null)'), '22023');
});

test('الاستيراد مرتين = مفيش تكرار (idempotent)', async () => {
  await reset(shared);
  await importScript(shared, SCRIPT);
  const before = await state(shared);
  const res = await importScript(shared, SCRIPT);
  assert.deepEqual(res, { branches_created: 0, branches_reused: 2, units_created: 0, units_reused: 3, lessons_created: 0, lessons_skipped: 6 });
  assert.deepEqual(await state(shared), before);
});

test('بيضيف على الموجود من غير ما يمسح أو ينقل أو يغيّر: الأرقام والإخفاء والدروس القديمة زي ما هي', async () => {
  await reset(shared);
  await importScript(shared, '# نحو\n## الإعراب\n- أ\n## مخفية\n- ب');
  await shared.exec(`update public.catalog_units set is_active = false where title = 'مخفية'; update public.catalog_lessons set is_active = false where title = 'أ'; insert into public.catalog_lessons (subject_id, title) values (1, 'قديم بدون وحدة')`);
  const before = await state(shared);
  const res = await importScript(shared, '# نحو\n- جديد على الفرع\n## الإعراب\n- أ\n- ج\n## مخفية\n- د\n## جديدة\n- هـ');
  assert.deepEqual(res, { branches_created: 0, branches_reused: 1, units_created: 1, units_reused: 2, lessons_created: 4, lessons_skipped: 1 });
  const after = await state(shared);
  for (const row of before.units) assert.deepEqual(after.units.find((u) => u.id === row.id), row, 'وحدة موجودة اتغيّرت');
  for (const row of before.lessons) assert.deepEqual(after.lessons.find((l) => l.id === row.id), row, 'درس موجود اتغيّر');
  assert.equal(after.units.find((u) => u.title === 'مخفية').is_active, false);
  assert.equal(after.lessons.find((l) => l.title === 'قديم بدون وحدة').unit_id, null);
  assert.equal(after.units.find((u) => u.title === 'جديدة').sort_order, Math.max(...before.units.map((u) => u.sort_order)) + 1);
});

test('نفس عنوان الدرس في وحدتين مختلفتين مسموح، ومن غير وحدة منفصل', async () => {
  await reset(shared);
  const res = await importScript(shared, '## أ\n- مراجعة\n## ب\n- مراجعة\n---\n- مراجعة');
  assert.equal(res.lessons_created, 3);
  assert.equal(res.lessons_skipped, 0);
});

test('دروس من غير وحدة بتتضاف وبتترتّب بعد الموجود', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_lessons (subject_id, title, sort_order) values (1, 'قديم', 7)`);
  const res = await importScript(shared, '- جديد١\n- قديم\n- جديد٢');
  assert.equal(res.lessons_created, 2);
  assert.equal(res.lessons_skipped, 1);
  const { lessons } = await state(shared);
  assert.deepEqual(lessons.map((l) => [l.title, l.sort_order, l.unit_id]), [['قديم', 7, null], ['جديد١', 8, null], ['جديد٢', 9, null]]);
});

test('تطبيع المسافات والحالة: درس موجود بمسافات زيادة بيتعتبر مكرر', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_lessons (subject_id, title) values (1, '  Hello   World ')`);
  const res = await importScript(shared, '- hello world');
  assert.equal(res.lessons_skipped, 1);
});

// ---------- التعارض والذرّية ----------

test('فرع باسم وحدة عادية موجودة = رفض كامل (والعكس)، ومفيش حاجة من اللي قبله اتكتبت', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_units (subject_id, title) values (1, 'نحو')`);
  const e = await rejects(rpc(shared, { nodes: [{ kind: 'unit', title: 'سليمة', lessons: ['د'] }, { kind: 'branch', title: 'نحو', lessons: [] }] }), '22023');
  assert.match(e.message, /موجود كوحدة عادية/);
  assert.equal(await count(shared, 'catalog_units'), 1);
  assert.equal(await count(shared, 'catalog_lessons'), 0);

  await reset(shared);
  await shared.exec(`insert into public.catalog_units (subject_id, title, is_branch) values (1, 'نحو', true)`);
  const e2 = await rejects(rpc(shared, { nodes: [{ kind: 'unit', title: 'نحو', term: null, lessons: [] }] }), '22023');
  assert.match(e2.message, /موجود كفرع/);
});

test('ذرّية: خطأ في آخر عنصر بيلغي كل اللي قبله', async () => {
  await reset(shared);
  const tree = { nodes: [{ kind: 'branch', title: 'سليم', lessons: ['أ', 'ب'], units: [{ title: 'و', term: 1, lessons: ['ج'] }] }, { kind: 'unit', title: 'غلط', term: 3, lessons: [] }] };
  await rejects(rpc(shared, tree), '22023');
  assert.equal(await count(shared, 'catalog_units'), 0);
  assert.equal(await count(shared, 'catalog_lessons'), 0);
  await rejects(rpc(shared, { nodes: [{ kind: 'unit', title: 'سليم', lessons: ['أ'] }], loose: ['ب', 7] }), '22023');
  assert.equal(await count(shared, 'catalog_units'), 0);
});

// ---------- التحقق على السيرفر (مش بنثق في العميل) ----------

test('السيرفر بيرفض كل شكل غلط في الحمولة', async () => {
  await reset(shared);
  const bad = {
    'kind غلط': { nodes: [{ kind: 'x', title: 'أ' }] },
    'kind ناقص': { nodes: [{ title: 'أ' }] },
    'عنصر مش كائن': { nodes: ['نص'] },
    'عنوان رقم': { nodes: [{ kind: 'unit', title: 5 }] },
    'عنوان null': { nodes: [{ kind: 'unit', title: null }] },
    'عنوان فاضي': { nodes: [{ kind: 'unit', title: '   ' }] },
    'عنوان طويل': { nodes: [{ kind: 'unit', title: 'أ'.repeat(201) }] },
    'ترم ٣': { nodes: [{ kind: 'unit', title: 'أ', term: 3 }] },
    'ترم نص': { nodes: [{ kind: 'unit', title: 'أ', term: '1' }] },
    'ترم صفر': { nodes: [{ kind: 'unit', title: 'أ', term: 0 }] },
    'ترم 1.5': { nodes: [{ kind: 'unit', title: 'أ', term: 1.5 }] },
    'دروس مش قايمة': { nodes: [{ kind: 'unit', title: 'أ', lessons: 'x' }] },
    'دروس كائن': { nodes: [{ kind: 'unit', title: 'أ', lessons: { a: 1 } }] },
    'درس مش نص': { nodes: [{ kind: 'unit', title: 'أ', lessons: [{ t: 1 }] }] },
    'درس null': { nodes: [{ kind: 'unit', title: 'أ', lessons: [null] }] },
    'درس فاضي': { nodes: [{ kind: 'unit', title: 'أ', lessons: [''] }] },
    'وحدات الفرع مش قايمة': { nodes: [{ kind: 'branch', title: 'ف', units: 'x' }] },
    'وحدة الفرع مش كائن': { nodes: [{ kind: 'branch', title: 'ف', units: [1] }] },
    'nodes مش قايمة': { nodes: { a: 1 } },
    'loose مش قايمة': { loose: 'x' },
    'درس مخفي بالرموز': { nodes: [{ kind: 'unit', title: 'أ', lessons: ['ب\u200Bج'] }] },
    'اتجاه معكوس': { nodes: [{ kind: 'unit', title: 'ا\u202Eب' }] },
  };
  for (const [name, tree] of Object.entries(bad)) {
    await rejects(rpc(shared, tree), '22023').catch((e) => { throw new Error(`${name}: ${e.message}`); });
  }
  assert.equal(await count(shared, 'catalog_units') + await count(shared, 'catalog_lessons'), 0);
});

test('حدود الكمية والحجم على السيرفر', async () => {
  await reset(shared);
  const lessons = (n) => Array.from({ length: n }, (_, i) => `د${i}`);
  await rejects(rpc(shared, { nodes: [{ kind: 'unit', title: 'أ', lessons: lessons(601) }] }), '22023');
  await rejects(rpc(shared, { nodes: [{ kind: 'unit', title: 'أ', lessons: lessons(300) }, { kind: 'unit', title: 'ب', lessons: lessons(301) }] }), '22023');
  await rejects(rpc(shared, { nodes: [{ kind: 'unit', title: 'أ', lessons: lessons(300) }], loose: lessons(301) }), '22023');
  await rejects(rpc(shared, { nodes: Array.from({ length: 101 }, (_, i) => ({ kind: 'unit', title: `و${i}` })) }), '22023');
  await rejects(rpc(shared, { nodes: [{ kind: 'branch', title: 'ف', units: Array.from({ length: 101 }, (_, i) => ({ title: `و${i}` })) }] }), '22023');
  await rejects(rpc(shared, { nodes: [{ kind: 'unit', title: 'أ', lessons: Array.from({ length: 590 }, (_, i) => 'ع'.repeat(200) + i) }] }), '22023'); // أكبر من ٤٠٠ ألف بايت
  assert.equal(await count(shared, 'catalog_units') + await count(shared, 'catalog_lessons'), 0);
  const ok = await rpc(shared, { nodes: [{ kind: 'unit', title: 'أ', lessons: lessons(600) }] });
  assert.equal(ok.lessons_created, 600);
});

test('مفاتيح زيادة أو غريبة في الحمولة بتتجاهل ومبتأثرش (is_active, id, parent_id, sort_order)', async () => {
  await reset(shared);
  await rpc(shared, { nodes: [{ kind: 'unit', title: 'أ', id: 99, is_active: false, parent_id: 5, sort_order: 100, term: null, lessons: ['د'] }], is_admin: true, subject_id: 2 });
  const { units } = await state(shared);
  assert.equal(units.length, 1);
  assert.equal(units[0].is_active, true);
  assert.equal(units[0].parent_id, null);
  assert.equal(units[0].subject_id, SUBJECT);
  assert.notEqual(units[0].id, 99);
});

test('نصوص حقن SQL والـHTML بتتخزّن حرفيًا كنص (الاستعلامات parameterized)', async () => {
  await reset(shared);
  const evil = ["'; drop table public.catalog_lessons; --", '<script>alert(1)</script>', '${1+1}', '\\x00', '%s %I', '"quoted"', '😀'];
  const res = await rpc(shared, { nodes: [{ kind: 'unit', title: evil[0], lessons: evil.slice(1) }] });
  assert.equal(res.lessons_created, evil.length - 1);
  const { lessons, units } = await state(shared);
  assert.equal(units[0].title, evil[0]);
  assert.deepEqual(lessons.map((l) => l.title), evil.slice(1));
});

test('مادة تانية مش بتتأثر (عزل المواد)', async () => {
  await reset(shared);
  await importScript(shared, '# ف\n## و\n- د');
  await importScript(shared, '# ف\n## و\n- د');
  const res = await rpc(shared, buildImportPayload(parseScript('# ف\n## و\n- د')), 2);
  assert.equal(res.branches_created, 1);
  assert.equal(await count(shared, 'catalog_units', 'subject_id = 2'), 2);
  assert.equal(await count(shared, 'catalog_units', 'subject_id = 1'), 2);
});

// ---------- المعاينة (JS) = السيرفر ----------

test('المعاينة في اللوحة بتطلّع نفس أرقام السيرفر بالظبط في سيناريوهات متتابعة (وبعد كل واحد المعاينة بتقول "مفيش جديد")', async () => {
  await reset(shared);
  const scripts = [
    '# نحو\n- مقدمة\n@ترم1\n## إعراب\n- أ\n- ب',
    '# نحو\n- مقدمة\n- جديد\n@ترم1\n## إعراب\n- أ\n- ج\n@ترم2\n## إعراب\n- أ',
    '## وحدة\n- د\n## وحدة\n- د\n- ه',
    '# نصوص\n- ن١\n# بلاغة\n---\n- حر١\n- حر٢',
    '@ترم2\n## وحدة\n- د\n@سنة\n## وحدة\n- د',
    '# نحو\n## إعراب\n- ب\n- أ',
    '- حر١\n- حر٣',
    '# فرع مخفي جديد\n## وحدة\n- د',
  ];
  for (const text of scripts) {
    const parsed = parseScript(text);
    assert.deepEqual(parsed.errors, [], text);
    const { units, lessons } = await state(shared);
    const plan = planImport(parsed, { units, lessons });
    assert.deepEqual(plan.errors, [], text);
    const res = await rpc(shared, buildImportPayload(parsed));
    assert.deepEqual(
      { branchesNew: res.branches_created, branchesReused: res.branches_reused, unitsNew: res.units_created, unitsReused: res.units_reused, lessonsNew: res.lessons_created, lessonsSkipped: res.lessons_skipped },
      plan.counts, `الأرقام مختلفة عن السيرفر في:\n${text}`,
    );
    const after = await state(shared);
    const again = planImport(parsed, after);
    assert.equal(again.counts.branchesNew + again.counts.unitsNew + again.counts.lessonsNew, 0, `المعاينة التانية لازم تبقى فاضية:\n${text}`);
    if (text.startsWith('# نصوص')) await shared.exec("update public.catalog_units set is_active = false where title = 'بلاغة'");
  }
});

test('المعاينة والسيرفر متفقين على التعارضات (المعاينة بتكتشف، والسيرفر بيرفض)', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_units (subject_id, title) values (1, 'عادية'); insert into public.catalog_units (subject_id, title, is_branch) values (1, 'فرع', true)`);
  for (const text of ['# عادية', '## فرع']) {
    const parsed = parseScript(text);
    assert.deepEqual(parsed.errors, []);
    const { units, lessons } = await state(shared);
    assert.equal(planImport(parsed, { units, lessons }).errors.length, 1, text);
    await rejects(rpc(shared, buildImportPayload(parsed)), '22023');
  }
});

// ---------- JS و SQL بيتفقوا على الرموز المسموحة والمرفوضة ----------

test('تطابق كامل بين cleanTitle (JS) و catalog_import_title (SQL) على كل رمز من ١ لـ٣١٠٠ والمناطق الخاصة', async () => {
  await reset(shared);
  await shared.exec(`
    create or replace function pg_temp.probe(cp int) returns text language plpgsql as $f$
    begin
      return public.catalog_import_title(to_jsonb('a' || chr(cp) || chr(cp) || 'b'), 'x');
    exception when sqlstate '22023' then return null;
    end $f$;`);
  const cps = [];
  for (let c = 1; c <= 0x3100; c++) if (c < 0xD800 || c > 0xDFFF) cps.push(c);
  for (let c = 0xFE00; c <= 0xFFFD; c++) cps.push(c);
  cps.push(0x10000, 0x1F600, 0xE0001);
  const rows = (await shared.query('select cp, pg_temp.probe(cp) as t from unnest($1::int[]) cp', [cps])).rows;
  const diffs = [];
  for (const { cp, t } of rows) {
    const js = cleanTitle(`a${String.fromCodePoint(cp)}${String.fromCodePoint(cp)}b`);
    const jsOut = js.error ? null : js.title;
    if (jsOut !== t) diffs.push(`U+${cp.toString(16).toUpperCase()}: js=${JSON.stringify(jsOut)} sql=${JSON.stringify(t)}`);
  }
  assert.deepEqual(diffs, []);
  assert.ok(rows.some((r) => r.t === null) && rows.some((r) => r.t !== null));
  assert.equal(FORBIDDEN_CHARS.test('عادي'), false);
});

test('مفتاح المقارنة في JS = SQL لعناوين عربية وإنجليزية ومسافات', async () => {
  const samples = ['  Hello   World ', 'مراجعة\u00A0عامة', 'أ\tب\nج', 'ABC def', 'الإعراب', ' x '];
  const rows = (await shared.query('select s, public.catalog_import_key(s) as k from unnest($1::text[]) s', [samples])).rows;
  for (const { s, k } of rows) assert.equal(titleKey(s), k, JSON.stringify(s));
});

// ---------- تليجرام ----------

test('كتم تليجرام لإجراءات catalog_* و material_* بس، والباقي بيتبعت', async () => {
  const db = new PGlite();
  await db.exec(BASE);
  await db.exec(`
    create table public.tg_log (action text);
    create function public.notify_telegram_trigger() returns trigger language plpgsql as $$ begin insert into public.tg_log values (new.action); return new; end $$;
    create trigger trg_notify_telegram_insert_admin_audit_log after insert on public.admin_audit_log for each row execute function public.notify_telegram_trigger();`);
  const ins = (a) => db.query("insert into public.admin_audit_log (action, target_type) values ($1, 't')", [a]);
  await ins('catalog_unit_edit');
  assert.equal(await count(db, 'tg_log'), 1, 'قبل الملف: بيبعت لكل حاجة');
  await db.exec(sql('supabase_telegram_mute_catalog.sql'));
  await db.exec(sql('supabase_telegram_mute_catalog.sql'));
  await db.exec('truncate public.tg_log');
  const muted = ['catalog_unit_add', 'catalog_unit_edit', 'catalog_lessons_add', 'catalog_lesson_delete', 'catalog_unit_reorder', 'catalog_import', 'material_add', 'material_edit', 'material_delete', 'material_toggle', 'catalog_'];
  const sent = ['delete_account', 'leaderboard_exclude', 'edit_profile', 'publish_announcement', 'room_create_public', 'catalogue_x', 'materials_x', 'my_catalog_unit', 'CATALOG_UNIT_ADD', ''];
  for (const a of [...muted, ...sent]) await ins(a);
  assert.equal(await count(db, 'admin_audit_log'), 1 + muted.length + sent.length, 'التسجيل في السجل بيحصل لكل الإجراءات');
  assert.deepEqual((await db.query('select action from public.tg_log order by action')).rows.map((r) => r.action).sort(), [...sent].sort());
  await db.query("insert into public.admin_audit_log (action, target_type) values (null, 't')").catch(() => {});
  await db.close();
});

test('كتم تليجرام: لو دالة الإشعار مش موجودة الملف مبيكسرش ومبيلمسش حاجة', async () => {
  const db = new PGlite();
  await db.exec(BASE);
  await db.exec(sql('supabase_telegram_mute_catalog.sql'));
  assert.equal((await db.query("select count(*)::int c from pg_trigger where tgname = 'trg_notify_telegram_insert_admin_audit_log'")).rows[0].c, 0);
  await db.close();
});

test('حفظ ترتيب الوحدات من اللوحة (upsert من غير is_branch) مبيمسحش علامة الفرع', async () => {
  await reset(shared);
  await shared.exec(`insert into public.catalog_units (subject_id, title, is_branch, sort_order) values (1, 'ف', true, 1), (1, 'و', false, 2)`);
  // نفس شكل reorderUnitRows: id, subject_id, title, term, is_active, sort_order, parent_id (من غير is_branch)
  await shared.exec(`
    insert into public.catalog_units (id, subject_id, title, term, is_active, sort_order, parent_id) overriding system value
    values (1, 1, 'ف', null, true, 2, null), (2, 1, 'و', null, true, 1, null)
    on conflict (id) do update set subject_id = excluded.subject_id, title = excluded.title, term = excluded.term,
      is_active = excluded.is_active, sort_order = excluded.sort_order, parent_id = excluded.parent_id`);
  const rows = (await shared.query('select id, is_branch, sort_order from public.catalog_units order by id')).rows;
  assert.deepEqual(rows, [{ id: 1, is_branch: true, sort_order: 2 }, { id: 2, is_branch: false, sort_order: 1 }]);
});

test('نقل آخر وحدة من فرع بيسيبه فرع (مش بيرجع وحدة عادية)، ومسح الفرع الفاضي بيفضّي دروسه بس', async () => {
  await reset(shared);
  await importScript(shared, '# ف\n- مباشر\n## و\n- د');
  await shared.exec(`update public.catalog_units set parent_id = null where title = 'و'`);
  const r = await v2(shared);
  const branch = r.units.find((u) => u.title === 'ف');
  assert.equal(branch.is_branch, true);
  assert.deepEqual(branch.children, []);
  await shared.exec(`delete from public.catalog_units where title = 'ف'`);
  const { lessons } = await state(shared);
  assert.equal(lessons.find((l) => l.title === 'مباشر').unit_id, null);
  assert.equal(lessons.length, 2);
});
