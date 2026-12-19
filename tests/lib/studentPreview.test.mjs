import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { CURRICULUM_RPC, CURRICULUM_RPC_PARAM, buildStudentPreview, previewErrorText } from '../../src/lib/studentPreview.js';

const file = new URL('../../sql/supabase_catalog_branches.sql', import.meta.url);
const sql = existsSync(file) ? readFileSync(file, 'utf8').replace(/--.*$/gm, '') : '';
const skip = sql ? false : 'supabase_catalog_branches.sql مش موجود';

test('عقد: اسم الدالة والباراميتر ومفاتيح الرد موجودين في الـSQL', { skip }, () => {
  assert.ok(new RegExp(`function public\\.${CURRICULUM_RPC}\\(${CURRICULUM_RPC_PARAM} bigint\\)`).test(sql));
  for (const k of ['unit_label', 'branch_label', 'branch_numbered', 'units', 'children', 'lessons', 'loose', 'no']) assert.ok(sql.includes(`'${k}'`), k);
});

test('مادة بفروع: فرع ← وحدات ← دروس، ودروس الفرع المباشرة قبل وحداته', () => {
  const v = buildStudentPreview({
    unit_label: 'باب', branch_label: 'قسم', branch_numbered: false,
    units: [
      { id: 1, title: 'نحو', term: null, no: 1, lessons: [{ id: 9, title: 'مقدمة' }], children: [
        { id: 2, title: 'الإعراب', term: 1, no: 1, lessons: [{ id: 10, title: 'المبتدأ' }], children: [] },
        { id: 3, title: 'الأسماء', term: 2, no: 1, lessons: [], children: [] },
      ] },
      { id: 4, title: 'نصوص', term: null, no: 2, lessons: [{ id: 11, title: 'نص١' }], children: [] },
    ],
    loose: [{ id: 12, title: 'حرّ' }],
  });
  assert.deepEqual(v.rows.map((r) => [r.kind, r.depth]), [
    ['branch', 0], ['lesson', 1], ['unit', 1], ['lesson', 2], ['unit', 1], ['unit', 0], ['lesson', 1], ['loose', 0], ['lesson', 1],
  ]);
  assert.equal(v.rows[0].title, 'نحو');
  assert.equal(v.rows[2].title, 'الباب الأول: الإعراب');
  assert.deepEqual(v.counts, { branches: 1, units: 3, lessons: 4 });
});

test('الفروع المترقّمة بتتعنون برقم السيرفر', () => {
  const v = buildStudentPreview({ branch_numbered: true, branch_label: 'فرع', unit_label: 'وحدة', units: [{ id: 1, title: 'نحو', no: 1, children: [{ id: 2, title: 'س', no: 1 }] }] });
  assert.equal(v.rows[0].title, 'الفرع الأول: نحو');
});

test('أشكال ناقصة أو غلط بتتحمّل', () => {
  assert.equal(buildStudentPreview(null), null);
  assert.equal(buildStudentPreview([]), null);
  assert.deepEqual(buildStudentPreview({}).rows, []);
  assert.equal(buildStudentPreview({ units: [{ id: 1, title: 'أ', no: 1 }] }).rows.length, 1);
});

test('رسايل الخطأ', () => {
  assert.match(previewErrorText({ code: 'PGRST202', hint: 'x' }), /supabase_catalog_branches\.sql/);
  assert.match(previewErrorText({ message: 'boom' }), /boom/);
  assert.equal(previewErrorText(null), '');
});
