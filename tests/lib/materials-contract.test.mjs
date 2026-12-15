// عقد «ملخصاتنا» مقابل sql/supabase_catalog_materials.sql: أسماء الجداول والأعمدة والدالة والـbucket اللي الواجهة بتستخدمها.
// الملف ماوصلش وقت بناء الصفحة (الأسماء من DASHBOARD_TODO_materials.md)، فالاختبار بيتخطى نفسه لحد ما يتنسخ في sql/،
// وبعدها بيشتغل لوحده. لو فشل، الأسماء في src/lib/materialsApi.js وmaterials.js هي اللي تتصلّح (بند ٢٧ و٣٠ في PROBLEMS_LOG).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { BUCKET, KINDS } from '../../src/lib/materials.js';
import { MAX_FILE_BYTES } from '../../src/lib/materialsHtml.js';

const file = new URL('../../sql/supabase_catalog_materials.sql', import.meta.url);
const have = existsSync(file);
const skip = have ? false : 'supabase_catalog_materials.sql مش موجود في sql/ (انسخه هناك عشان العقد يتفعّل)';
const sql = have ? readFileSync(file, 'utf8').replace(/--.*$/gm, '') : '';

function tableBody(table) {
  const m = sql.match(new RegExp(`create table (?:if not exists )?(?:public\\.)?${table}\\s*\\(([\\s\\S]*?)\\n\\);`, 'i'));
  assert.ok(m, `الجدول ${table} مش موجود`);
  return m[1];
}
const columns = (table) => tableBody(table).split('\n').map((l) => l.trim().split(/\s+/)[0]).filter((w) => /^[a-z_]+$/.test(w) && !['primary', 'unique', 'check', 'constraint', 'foreign'].includes(w));

test('أعمدة catalog_materials اللي الواجهة بتقراها وبتكتبها', { skip }, () => {
  const cols = columns('catalog_materials');
  for (const c of ['id', 'title', 'description', 'kind', 'storage_path', 'file_size', 'version', 'is_active', 'sort_order', 'created_at', 'updated_at']) assert.ok(cols.includes(c), c);
});

test('جدول الاستهداف: ملف ← مادة بمفتاح مركّب', { skip }, () => {
  const cols = columns('catalog_material_targets');
  assert.ok(cols.includes('material_id'));
  assert.ok(cols.includes('catalog_subject_id'));
  assert.ok(/primary key\s*\(\s*material_id\s*,\s*catalog_subject_id\s*\)/i.test(tableBody('catalog_material_targets')));
  assert.ok(/on delete cascade/i.test(tableBody('catalog_material_targets')), 'الحذف لازم يمسح الاستهداف معاه (الصفحة مبتمسحوش بإيدها)');
});

test('قيد kind بنفس قيم الواجهة بالظبط', { skip }, () => {
  const body = tableBody('catalog_materials');
  const check = body.match(/kind[^\n]*check\s*\(([^)]*)\)/i)?.[1] ?? body.match(/check\s*\(\s*kind\s+in\s*\(([^)]*)\)/i)?.[1];
  assert.ok(check, 'قيد kind مش موجود');
  const values = [...check.matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(values, KINDS.map((k) => k.value).sort());
});

test('الدالة catalog_material_stats وأعمدة رجوعها، واسم عمود المعرّف اللي statsMap بتقبله', { skip }, () => {
  const fn = sql.match(/create or replace function public\.catalog_material_stats\s*\(([\s\S]*?)\$\$/i);
  assert.ok(fn, 'الدالة مش موجودة');
  const head = fn[0];
  for (const c of ['views', 'viewers', 'last_viewed']) assert.ok(new RegExp(`\\b${c}\\b`).test(head), c);
  assert.ok(/\b(material_id|id)\b/.test(head), 'عمود معرّف الملف لازم يكون material_id أو id (statsMap بتقبل الاتنين بس)');
  assert.ok(/is_admin\(\)/.test(fn[0] + sql.slice(fn.index, fn.index + 1500)), 'للأدمن بس');
});

test('الـbucket: خاص، text/html بس، ٣ ميجا', { skip }, () => {
  assert.ok(new RegExp(`'${BUCKET}'`).test(sql), 'اسم الـbucket');
  assert.ok(/public[^\n]*false/i.test(sql.slice(sql.indexOf(`'${BUCKET}'`) - 50, sql.indexOf(`'${BUCKET}'`) + 300)), 'الـbucket لازم يكون خاص');
  assert.ok(/'text\/html'/.test(sql));
  assert.ok(new RegExp(`${MAX_FILE_BYTES}`).test(sql), 'حد الحجم 3145728');
});

test('material_views بتتكتب بدالة مش بسياسة كتابة للطلاب', { skip }, () => {
  assert.ok(/material_views/.test(sql));
  assert.ok(!/create policy[^;]*material_views[^;]*for (insert|update|delete|all)/i.test(sql));
});
