import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BRANCH_LABEL_MAX, branchErrorText, branchHeading, childrenByTerm, moveTargets, planUnitMove, supportsBranches, treeSummary, validateBranchLabel, validateBranchTitle,
} from '../../src/lib/catalogBranches.js';
import {
  branchesOf, findDuplicateUnit, moveAmong, moveUnit, planCurriculumCopy, plainRootsOf, reorderUnitRows, unitNumbers,
} from '../../src/lib/catalogUnits.js';

const U = (id, parent, term, order, title = `u${id}`, active = true) => ({ id, subject_id: 's1', parent_id: parent, title, term, sort_order: order, is_active: active });
// العربي: فرعين (نحو، بلاغة) + وحدة عادية. نحو فيه وحدتين في ترم ١ ووحدة في ترم ٢. بلاغة فيه وحدة واحدة
const tree = [
  U(1, null, null, 1, 'نحو'), U(2, null, null, 2, 'بلاغة'), U(3, null, 1, 3, 'قراءة'),
  U(10, 1, 1, 4, 'المبتدأ'), U(11, 1, 1, 5, 'الفاعل'), U(12, 1, 2, 6, 'الحال'), U(13, 2, 1, 7, 'التشبيه'),
];

test('الشجرة: فرع = جذر ليه أبناء، والباقي وحدات عادية', () => {
  assert.deepEqual(branchesOf(tree).map((u) => u.id), [1, 2]);
  assert.deepEqual(plainRootsOf(tree).map((u) => u.id), [3]);
  assert.deepEqual(treeSummary(tree), { branches: 2, children: 4, plain: 1 });
  assert.deepEqual(treeSummary([]), { branches: 0, children: 0, plain: 0 });
  // مادة قديمة من غير parent_id: كلها جذور
  const legacy = [{ id: 1, title: 'a', term: 1, sort_order: 1, is_active: true }, { id: 2, title: 'b', term: 1, sort_order: 2, is_active: true }];
  assert.deepEqual(branchesOf(legacy), []);
  assert.deepEqual(plainRootsOf(legacy).map((u) => u.id), [1, 2]);
});

test('الترقيم: الجذور (فروع ووحدات) في ترمها، والأبناء جوه فرعهم وترمهم', () => {
  const n = unitNumbers(tree);
  assert.deepEqual([n[1], n[2]], [1, 2], 'فرعين من غير ترم: ترقيم السنة كاملة');
  assert.equal(n[3], 1, 'وحدة عادية في ترم ١ بتبدأ من ١');
  assert.deepEqual([n[10], n[11]], [1, 2]);
  assert.equal(n[12], 1, 'ترم ٢ جوه نحو بيبدأ من ١');
  assert.equal(n[13], 1, 'بلاغة ليها ترقيمها');
});

test('الفرع المخفي بيخفي وحداته، والمخفي مبيتعدّش', () => {
  const t = tree.map((u) => (u.id === 1 ? { ...u, is_active: false } : u));
  const n = unitNumbers(t);
  assert.equal(n[1], null);
  assert.deepEqual([n[10], n[11], n[12]], [null, null, null]);
  assert.equal(n[2], 1, 'بلاغة بقت الأولى (نحو المخفي اتخطّى)');
  const hiddenChild = unitNumbers(tree.map((u) => (u.id === 10 ? { ...u, is_active: false } : u)));
  assert.deepEqual([hiddenChild[10], hiddenChild[11]], [null, 1]);
});

test('تحريك وحدة جوه فرعها وترمها بس', () => {
  // 11 لفوق: بتعدّي ترم ٢ وفروع تانية وتتبدّل مع 10
  assert.deepEqual(moveUnit(tree, 11, -1).map((u) => u.id), [1, 2, 3, 11, 10, 12, 13]);
  assert.equal(moveUnit(tree, 10, -1), tree, '10 أول واحدة في نحو/ترم ١');
  assert.equal(moveUnit(tree, 12, 1), tree, '12 لوحدها في نحو/ترم ٢');
  assert.equal(moveUnit(tree, 13, -1), tree, '13 مش بتتبدّل مع وحدات نحو');
  // فرع لفوق: بيتبدّل مع الجذور اللي في ترمه بس (مش مع 3 اللي في ترم ١)
  assert.deepEqual(moveUnit(tree, 1, 1).map((u) => u.id).slice(0, 3), [2, 1, 3]);
});

test('التكرار جوه نفس الفرع والترم بس', () => {
  assert.equal(findDuplicateUnit(tree, 'مراجعة', 1, null, 1), null);
  const withReview = [...tree, U(20, 1, 1, 8, 'مراجعة')];
  assert.equal(findDuplicateUnit(withReview, ' مراجعة ', 1, null, 1)?.id, 20);
  assert.equal(findDuplicateUnit(withReview, 'مراجعة', 1, null, 2), null, 'نفس الاسم في فرع تاني مسموح');
  assert.equal(findDuplicateUnit(withReview, 'مراجعة', 1), null, 'ومش بيتحسب على الجذور');
  assert.equal(findDuplicateUnit(withReview, 'مراجعة', 2, null, 1), null, 'ترم تاني مسموح');
  assert.equal(findDuplicateUnit(withReview, 'مراجعة', 1, 20, 1), null, 'نفسها مش تكرار');
});

test('حفظ الترتيب بيحافظ على parent_id لو العمود موجود', () => {
  const rows = reorderUnitRows([U(10, 1, 1, 9), U(1, null, null, 3)]);
  assert.deepEqual(rows.map((r) => [r.id, r.parent_id, r.sort_order]), [[10, 1, 1], [1, null, 2]]);
});

test('نقل وحدة تحت فرع أو خارجه', () => {
  assert.deepEqual(planUnitMove(tree, 3, 1).patch, { parent_id: 1, sort_order: 8 });
  assert.deepEqual(planUnitMove(tree, 10, null).patch, { parent_id: null, sort_order: 8 });
  assert.match(planUnitMove(tree, 10, 1).error, /هناك أصلًا/);
  assert.match(planUnitMove(tree, 1, 2).error, /تحتها وحدات/, 'فرع بوحداته مينفعش يتنقل تحت فرع');
  assert.match(planUnitMove(tree, 3, 3).error, /لنفسها/);
  assert.match(planUnitMove(tree, 3, 10).error, /الفرع مش موجود/, 'مينفعش وحدة تحت وحدة');
  assert.match(planUnitMove(tree, 3, 999).error, /الفرع مش موجود/);
  assert.match(planUnitMove(tree, 999, 1).error, /مش موجودة/);
  assert.match(planUnitMove(tree, 3, { x: 1 }).error ?? '', /./);
  const other = [...tree, { ...U(50, null, null, 9, 'فرع غريب'), subject_id: 's2' }];
  assert.match(planUnitMove(other, 3, 50).error, /نفس مادة/);
  const clash = [...tree, U(30, null, 1, 9, 'المبتدأ')];
  assert.match(planUnitMove(clash, 30, 1).error, /بنفس الاسم/, 'المبتدأ موجودة في نحو ترم ١');
});

test('عنوان الفرع للطالب', () => {
  assert.equal(branchHeading('فرع', false, 1, ' نحو '), 'نحو');
  assert.equal(branchHeading('فرع', true, 1, 'نحو'), 'الفرع الأول: نحو');
  assert.equal(branchHeading('قسم', true, 2, 'بلاغة'), 'القسم الثاني: بلاغة');
  assert.equal(branchHeading('كتاب', true, null, 'نصوص'), 'نصوص', 'مخفي من غير رقم');
  assert.equal(branchHeading('', true, 1, 'نحو'), 'الفرع الأول: نحو', 'مسمى فاضي = فرع');
});

test('فحص مسمى الفروع واسم الفرع', () => {
  assert.equal(validateBranchLabel('فرع'), null);
  assert.match(validateBranchLabel('  '), /اكتب/);
  assert.equal(validateBranchLabel('ا'.repeat(BRANCH_LABEL_MAX)), null);
  assert.match(validateBranchLabel('ا'.repeat(BRANCH_LABEL_MAX + 1)), /أطول/);
  assert.equal(validateBranchTitle('نحو'), null);
  assert.equal(validateBranchTitle('الفروع والأقسام'), null, 'كلمة شبه الفرع مش رقم');
  for (const bad of ['الفرع الأول: نحو', 'فرع 2', 'قسم ٣', 'الكتاب الثاني', 'فرع الحادي عشر']) assert.match(validateBranchTitle(bad), /من غير رقم/, bad);
  assert.match(validateBranchTitle('الملحق الأول', 'ملحق'), /من غير رقم/, 'المسمى المخصص كمان');
  assert.match(validateBranchTitle('  '), /اسم الفرع/);
  assert.match(validateBranchTitle('ا'.repeat(201)), /أطول/);
});

test('وجهات نقل الدروس: جذور ثم أبناء كل فرع، من غير الحالية', () => {
  const t = moveTargets(tree, { unitLabel: 'وحدة', branchLabel: 'فرع', branchNumbered: true }, 10);
  assert.deepEqual(t.map((x) => x.id), [1, 11, 12, 2, 13, 3]);
  assert.equal(t[0].text, 'فرع • الفرع الأول: نحو (دروس الفرع مباشرة)');
  assert.equal(t[1].text, 'الفرع الأول: نحو › الترم الأول • الوحدة الثانية: الفاعل');
  assert.equal(t[5].text, 'الترم الأول • الوحدة الأولى: قراءة');
  assert.equal(moveTargets(tree, {}, 1).some((x) => x.id === 1), false);
  assert.equal(moveTargets(tree.map((u) => (u.id === 2 ? { ...u, is_active: false } : u)), {}, null).find((x) => x.id === 13).text.endsWith('(مخفية)'), false, 'الابن نفسه ظاهر');
  assert.ok(moveTargets(tree.map((u) => (u.id === 2 ? { ...u, is_active: false } : u)), {}, null).find((x) => x.id === 2).text.endsWith('(مخفية)'));
});

test('أبناء الفرع مجمّعين بالترم', () => {
  const g = childrenByTerm(tree, 1);
  assert.deepEqual(g.map((x) => [x.key, x.units.map((u) => u.id)]), [['1', [10, 11]], ['2', [12]]]);
  assert.deepEqual(childrenByTerm(tree, 3), []);
});

test('نسخ منهج فيه فروع: الفرع ووحداته، ودمج في فرع موجود', () => {
  const L = (id, unit, title, active = true) => ({ id, subject_id: 's1', unit_id: unit, title, sort_order: id, is_active: active });
  const sourceLessons = [L(1, 1, 'ب'), L(2, 10, 'ج'), L(3, 11, 'د'), L(4, 12, 'هـ', false), L(5, null, 'قديم')];
  const plan = planCurriculumCopy({ sourceUnits: tree, sourceLessons, targetUnits: [], targetLessons: [] });
  assert.deepEqual(plan.createUnits.map((u) => [u.title, u.lessons]), [['نحو', ['ب']], ['بلاغة', []], ['قراءة', []]]);
  assert.deepEqual(plan.createChildren.map((c) => [c.parentIndex, c.title, c.term, c.lessons]), [[0, 'المبتدأ', 1, ['ج']], [0, 'الفاعل', 1, ['د']], [0, 'الحال', 2, []], [1, 'التشبيه', 1, []]]);
  assert.equal(plan.createUnits.length + plan.createChildren.length, plan.addedUnits);
  assert.equal(plan.addedLessons, 4); // ب ج د + قديم
  // الترتيب العام متتالي ومتداخل (فرع ثم وحداته)، والنسبي جوه كل مجموعة محفوظ
  assert.deepEqual(plan.createUnits.map((u) => u.sort_order), [1, 5, 7]);
  assert.deepEqual(plan.createChildren.map((c) => c.sort_order), [2, 3, 4, 6]);

  // الهدف فيه فرع «نحو» ووحدة «الفاعل» جواه بدرس موجود
  const targetUnits = [{ id: 100, subject_id: 't', parent_id: null, title: ' نحو ', term: null, sort_order: 1, is_active: true }, { id: 101, subject_id: 't', parent_id: 100, title: 'الفاعل', term: 1, sort_order: 2, is_active: true }];
  const targetLessons = [{ id: 90, subject_id: 't', unit_id: 101, title: 'د', sort_order: 1, is_active: true }];
  const merged = planCurriculumCopy({ sourceUnits: tree, sourceLessons, targetUnits, targetLessons });
  assert.deepEqual(merged.mergeUnits.map((m) => [m.unitId, m.toAdd]), [[100, ['ب']]]);
  assert.deepEqual(merged.mergeChildren.map((m) => [m.unitId, m.toAdd]), [[101, []]]);
  assert.deepEqual(merged.createChildren.filter((c) => c.parentId === 100).map((c) => c.title), ['المبتدأ', 'الحال']);
  assert.equal(merged.skippedLessons, 1);
  assert.ok(merged.createChildren.some((c) => c.parentIndex === 0 && c.title === 'التشبيه'), 'بلاغة جديدة فتحتها وحداتها بـparentIndex');

  // فرع مخفي مبيتنسخش ولا وحداته
  const hidden = planCurriculumCopy({ sourceUnits: tree.map((u) => (u.id === 1 ? { ...u, is_active: false } : u)), sourceLessons, targetUnits: [], targetLessons: [] });
  assert.deepEqual(hidden.createUnits.map((u) => u.title), ['بلاغة', 'قراءة']);
  assert.deepEqual(hidden.createChildren.map((c) => c.title), ['التشبيه']);
});

test('رسايل الأخطاء', () => {
  assert.equal(branchErrorText({ code: '23503', message: 'update or delete on table "catalog_units" violates foreign key constraint "catalog_units_parent_id_fkey" on table "catalog_units"' }), 'الفرع ده تحته وحدات: انقلها أو امسحها الأول');
  assert.equal(branchErrorText({ code: '23514', message: 'مستويين بس: فرع ← وحدة (مينفعش وحدة تحت وحدة)' }), 'مستويين بس: فرع ← وحدة (مينفعش وحدة تحت وحدة)');
  assert.equal(branchErrorText({ code: '23514', message: 'new row violates check constraint "catalog_subjects_branch_label_len"' }), `مسمى الفروع من ١ لـ ${BRANCH_LABEL_MAX} حرف`);
  assert.equal(branchErrorText({ code: '23505', message: 'duplicate' }), null);
  assert.equal(branchErrorText({ code: '23503', message: 'violates foreign key constraint "catalog_lessons_x"' }), null);
  assert.equal(branchErrorText(null), null);
  assert.equal(supportsBranches({ branch_label: 'فرع' }), true);
  assert.equal(supportsBranches({ unit_label: 'وحدة' }), false);
  assert.equal(supportsBranches(null), false);
});

test('تحريك بين الإخوات الظاهرين بس', () => {
  // وحدة عادية (3) وفرعين في نفس الترم: في تبويب الوحدات 3 لوحدها، فالأسهم متتحركش حاجة
  assert.equal(moveAmong(tree, [tree[2]], 3, -1), tree);
  assert.equal(moveAmong(tree, [tree[2]], 3, 1), tree);
  // الفرعين ظاهرين مع بعض: بلاغة لفوق بتتبدّل مع نحو، والعرض بيتحرك
  const branches = [tree[0], tree[1]];
  const after = moveAmong(tree, branches, 2, -1);
  assert.deepEqual(after.map((u) => u.id).slice(0, 2), [2, 1]);
  assert.deepEqual(after.map((u) => u.sort_order), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(unitNumbers(after)[2], 1);
  // أبناء فرع في ترم واحد
  assert.deepEqual(moveAmong(tree, [tree[3], tree[4]], 11, -1).map((u) => u.id), [1, 2, 3, 11, 10, 12, 13]);
  assert.equal(moveAmong(tree, [tree[3], tree[4]], 99, 1), tree);
});

// ---------- فرع بدروس مباشرة من غير وحدات (is_branch) ----------
import { isBranchUnit, branchesOf as _branchesOf, plainRootsOf as _plainRootsOf } from '../../src/lib/catalogUnits.js';
import { moveTargets as _moveTargets, planUnitMove as _planUnitMove, treeSummary as _treeSummary, branchErrorText as _branchErrorText } from '../../src/lib/catalogBranches.js';
import { buildStudentPreview as _preview } from '../../src/lib/studentPreview.js';

const row = (id, title, o = {}) => ({ id, subject_id: 1, title, parent_id: null, term: null, is_active: true, sort_order: id, is_branch: false, ...o });

test('is_branch: فرع من غير وحدات بيتعدّ فرع، والوحدة العادية لأ، والقديم (تحته وحدات من غير علامة) فرع', () => {
  const units = [row(1, 'نصوص', { is_branch: true }), row(2, 'عادية'), row(3, 'قديم'), row(4, 'س', { parent_id: 3 })];
  assert.deepEqual(_branchesOf(units).map((u) => u.id), [1, 3]);
  assert.deepEqual(_plainRootsOf(units).map((u) => u.id), [2]);
  assert.equal(isBranchUnit(units, units[1]), false);
  assert.equal(isBranchUnit(units, null), false);
  assert.deepEqual(_treeSummary(units), { branches: 2, children: 1, plain: 1 });
});

test('وجهات نقل الدروس: الفرع الفاضي وجهة (دروس مباشرة)', () => {
  const units = [row(1, 'نصوص', { is_branch: true })];
  const t = _moveTargets(units, {});
  assert.equal(t.length, 1);
  assert.match(t[0].text, /دروس الفرع مباشرة/);
});

test('نقل: فرع (حتى الفاضي) مينفعش يتنقل تحت فرع، ووحدة عادية تتنقل تحت فرع فاضي', () => {
  const units = [row(1, 'ف١', { is_branch: true }), row(2, 'ف٢', { is_branch: true }), row(3, 'عادية')];
  assert.match(_planUnitMove(units, 2, 1).error, /مستويين بس/);
  assert.equal(_planUnitMove(units, 3, 1).patch.parent_id, 1);
});

test('رسالة خطأ لو عمود is_branch مش موجود على السيرفر', () => {
  assert.match(_branchErrorText({ code: 'PGRST204', message: "Could not find the 'is_branch' column of 'catalog_units'" }), /supabase_catalog_branches_direct\.sql/);
  assert.match(_branchErrorText({ code: '42703', message: 'column "is_branch" does not exist' }), /branches_direct/);
  assert.equal(_branchErrorText({ code: 'PGRST204', message: 'other column' }), null);
});

test('معاينة الطالب: فرع بعلامة is_branch من غير children بيتعرض فرع بدروسه', () => {
  const v = _preview({ units: [{ id: 1, title: 'نصوص', no: 1, is_branch: true, lessons: [{ id: 5, title: 'نص١' }], children: [] }, { id: 2, title: 'عادية', no: 2, is_branch: false, lessons: [], children: [] }] });
  assert.deepEqual(v.rows.map((r) => [r.kind, r.depth, r.title]), [['branch', 0, 'نصوص'], ['lesson', 1, 'نص١'], ['unit', 0, 'الوحدة الثانية: عادية']]);
  assert.equal(v.counts.branches, 1);
});
