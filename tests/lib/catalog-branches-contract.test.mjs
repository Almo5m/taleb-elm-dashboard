// عقد الفروع مقابل sql/supabase_catalog_branches.sql: أسماء الأعمدة والقيود اللي اللوحة بتكتبها وبتعتمد عليها.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { BRANCH_LABEL_MAX, DEFAULT_BRANCH_LABEL } from '../../src/lib/catalogBranches.js';

const file = new URL('../../sql/supabase_catalog_branches.sql', import.meta.url);
const have = existsSync(file);
const skip = have ? false : 'supabase_catalog_branches.sql مش موجود في sql/';
const sql = have ? readFileSync(file, 'utf8').replace(/--.*$/gm, '') : '';

test('أعمدة المادة: مسمى الفروع وترقيمها بنفس الافتراضي والحد', { skip }, () => {
  assert.ok(new RegExp(`add column if not exists branch_label text not null default '${DEFAULT_BRANCH_LABEL}'`).test(sql));
  assert.ok(/add column if not exists branch_numbered boolean not null default false/.test(sql));
  assert.ok(new RegExp(`char_length\\(btrim\\(branch_label\\)\\) between 1 and ${BRANCH_LABEL_MAX}`).test(sql), 'حد المسمى في الواجهة = قيد السيرفر');
  assert.ok(/catalog_subjects_branch_label_len/.test(sql), 'branchErrorText بتدوّر على اسم القيد ده');
});

test('parent_id: الفرع جذر والمسح مرفوض لو تحته وحدات', { skip }, () => {
  assert.ok(/add column if not exists parent_id bigint references public\.catalog_units\(id\) on delete restrict/.test(sql), 'restrict هو اللي بيرفض مسح فرع بوحداته (23503)');
});

test('عمقين بس بتريجر، ورسايله عربي 23514 (الواجهة بتعرضها زي ما هي)', { skip }, () => {
  assert.ok(/create trigger catalog_units_parent_check_trigger\s+before insert or update of parent_id, subject_id/.test(sql));
  const messages = [...sql.matchAll(/raise exception '([^']+)' using errcode = '23514'/g)].map((m) => m[1]);
  assert.ok(messages.length >= 4, `رسايل التريجر: ${messages.length}`);
  for (const m of messages) assert.ok(/[\u0600-\u06FF]/.test(m), m);
  assert.ok(messages.some((m) => /مستويين/.test(m)));
});

test('الفهرس الفريد بقى جوه (المادة + الفرع + الترم + العنوان)، زي findDuplicateUnit', { skip }, () => {
  assert.ok(/drop index if exists public\.catalog_units_uniq;/.test(sql));
  assert.ok(/create unique index if not exists catalog_units_uniq_v2\s+on public\.catalog_units \(subject_id, coalesce\(parent_id, 0\), coalesce\(term, 0\), lower\(btrim\(title\)\)\)/.test(sql));
});

test('الدالة الجديدة v2 والقديمة لسه مسموحة للتطبيق', { skip }, () => {
  assert.ok(/function public\.get_catalog_curriculum_v2\(p_subject_id bigint\)/.test(sql));
  assert.ok(/grant execute on function public\.get_catalog_curriculum_v2\(bigint\) to anon, authenticated/.test(sql));
  assert.ok(/grant execute on function public\.get_catalog_curriculum\(bigint\) to anon, authenticated/.test(sql));
  // ترقيم الظاهر بس (افتراض unitNumbers في الواجهة)
  assert.ok((sql.match(/where u\.subject_id = p_subject_id and u\.is_active and u\.parent_id is null/g) || []).length >= 2);
});
