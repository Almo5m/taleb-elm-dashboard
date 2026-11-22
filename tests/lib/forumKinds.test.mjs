import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canClearBest, filterThreads, forumStats, hasKindColumn, isQuestionKind, kindChangeErrorMessage, kindMeta, kindOf, planKindChange, sortThreads,
  subjectNames, threadStatus,
} from '../../src/lib/forumKinds.js';

const T = (id, kind, extra = {}) => ({ id, kind, title: `t${id}`, body: 'نص', author_name: 'س', grade: 'الصف الأول الثانوي', replies_count: 0, reactions_count: 0, solved_reply_id: null, subject_name: null, created_at: `2026-11-0${id}T10:00:00Z`, ...extra });

test('الأنواع: الأسئلة منهج وعام بس', () => {
  assert.equal(isQuestionKind('curriculum'), true);
  assert.equal(isQuestionKind('question'), true);
  assert.equal(isQuestionKind('discussion'), false);
  assert.equal(isQuestionKind('tip'), false);
  assert.equal(kindOf({ kind: 'tip' }), 'tip');
  assert.equal(kindOf({}), 'question', 'من غير العمود = سؤال عام');
  assert.equal(kindOf({ kind: 'weird' }), 'question');
  assert.equal(kindMeta('nope').key, 'question');
  assert.equal(hasKindColumn([{ id: 1 }, { id: 2 }]), false);
  assert.equal(hasKindColumn([{ id: 1, kind: 'tip' }]), true);
  assert.equal(hasKindColumn([]), true);
});

test('حالة السؤال: للأسئلة بس', () => {
  assert.equal(threadStatus(T(1, 'question', { solved_reply_id: 5, replies_count: 3 })), 'solved');
  assert.equal(threadStatus(T(1, 'curriculum', { replies_count: 0 })), 'unanswered');
  assert.equal(threadStatus(T(1, 'question', { replies_count: 2 })), 'answered');
  assert.equal(threadStatus(T(1, 'discussion', { replies_count: 0 })), null);
  assert.equal(threadStatus(T(1, 'tip', { solved_reply_id: 9 })), null);
  assert.equal(threadStatus({ replies_count: '0' }), 'unanswered', 'نص من PostgREST');
});

const data = [
  T(1, 'curriculum', { subject_name: 'الكيمياء', replies_count: 2, solved_reply_id: 11, reactions_count: 3 }),
  T(2, 'question', { replies_count: 0, reactions_count: 1 }),
  T(3, 'discussion', { replies_count: 0, reactions_count: 9 }),
  T(4, 'tip', { replies_count: 5, reactions_count: 2, grade: 'الصف الثاني الثانوي' }),
  T(5, 'curriculum', { subject_name: 'الفيزياء', replies_count: 1, title: 'قانون أوم', author_name: 'منى' }),
];

test('الفلاتر: النوع والمادة والحالة والبحث', () => {
  const ids = (f) => filterThreads(data, f).map((t) => t.id);
  assert.deepEqual(ids({}), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids({ kind: 'curriculum' }), [1, 5]);
  assert.deepEqual(ids({ subject: 'الكيمياء' }), [1]);
  assert.deepEqual(ids({ status: 'solved' }), [1]);
  assert.deepEqual(ids({ status: 'unanswered' }), [2], 'النقاش بدون ردود مش "بدون إجابة"');
  assert.deepEqual(ids({ grade: 'الصف الثاني الثانوي' }), [4]);
  assert.deepEqual(ids({ query: 'أوم' }), [5]);
  assert.deepEqual(ids({ query: 'منى' }), [5]);
  assert.deepEqual(ids({ kind: 'discussion', status: 'unanswered' }), [], 'النقاش مع فلتر حالة = فاضي');
  assert.deepEqual(ids({ query: '  ' }), [1, 2, 3, 4, 5]);
});

test('الترتيب بالأكثر تفاعلًا ثم الردود ثم الأحدث', () => {
  assert.deepEqual(sortThreads(data, 'reactions').map((t) => t.id), [3, 1, 4, 2, 5]);
  assert.equal(sortThreads(data, 'newest'), data);
  const tie = [T(1, 'tip', { reactions_count: 2, replies_count: 1 }), T(2, 'tip', { reactions_count: 2, replies_count: 4 }), T(3, 'tip', { reactions_count: 2, replies_count: 4 })];
  assert.deepEqual(sortThreads(tie, 'reactions').map((t) => t.id), [3, 2, 1]);
  assert.deepEqual(data.map((t) => t.id), [1, 2, 3, 4, 5], 'الأصل متعدّلش');
  assert.deepEqual(subjectNames(data), ['الفيزياء', 'الكيمياء']);
});

test('الإحصائيات: النسبة من الأسئلة بس', () => {
  const s = forumStats(data);
  assert.deepEqual(s.byKind, { curriculum: 2, question: 1, discussion: 1, tip: 1 });
  assert.equal(s.total, 5);
  assert.equal(s.questions, 3);
  assert.equal(s.solved, 1);
  assert.equal(s.solvedPct, 33);
  assert.equal(s.unanswered, 1);
  assert.equal(s.reactions, 15);
  assert.equal(forumStats([T(1, 'tip')]).solvedPct, null, 'مفيش أسئلة');
  assert.equal(forumStats([]).total, 0);
});

test('تغيير النوع: القواعد', () => {
  const solvedQ = T(1, 'question', { solved_reply_id: 7 });
  // سؤال محلول ← نقاش: بيصفّر أفضل إجابة
  assert.deepEqual(planKindChange(solvedQ, 'discussion'), { error: null, patch: { kind: 'discussion', solved_reply_id: null }, clearsSolved: true });
  // نقاش ← سؤال منهج من غير مادة: مرفوض برسالة
  assert.match(planKindChange(T(2, 'discussion'), 'curriculum').error, /مادة/);
  assert.match(planKindChange(T(2, 'discussion'), 'curriculum', '   ').error, /مادة/);
  // ومعاه مادة: تمام
  assert.deepEqual(planKindChange(T(2, 'discussion'), 'curriculum', 'الكيمياء').patch, { kind: 'curriculum', subject_name: 'الكيمياء' });
  // نقاش عليه مادة قديمة ← منهج: بياخد المادة الموجودة
  assert.equal(planKindChange(T(2, 'discussion', { subject_name: 'الأحياء' }), 'curriculum').patch.subject_name, 'الأحياء');
  // سؤال محلول ← سؤال عام: أفضل إجابة تفضل (لسه سؤال)
  assert.deepEqual(planKindChange(solvedQ, 'curriculum', 'الفيزياء').patch, { kind: 'curriculum', subject_name: 'الفيزياء' });
  assert.equal(planKindChange(T(3, 'question', { solved_reply_id: 7 }), 'curriculum', 'م').clearsSolved, false);
  // نقاش ← نصيحة: من غير تصفير (ملهوش أفضل إجابة أصلًا)
  assert.deepEqual(planKindChange(T(4, 'discussion'), 'tip'), { error: null, patch: { kind: 'tip' }, clearsSolved: false });
  // نفس النوع ونوع مجهول
  assert.match(planKindChange(T(5, 'tip'), 'tip').error, /نفس النوع/);
  assert.match(planKindChange(T(5, 'tip'), 'zzz').error, /مش معروف/);
  // منهج ← منهج بمادة تانية: تعديل مادة مسموح
  assert.equal(planKindChange(T(6, 'curriculum', { subject_name: 'أ' }), 'curriculum', 'ب').error, null);
  assert.match(kindChangeErrorMessage({ code: '23514' }), /مادة/);
  assert.equal(kindChangeErrorMessage({ code: '42501' }), null);
});

test('إلغاء أفضل إجابة: للأسئلة المحلولة بس', () => {
  assert.equal(canClearBest(T(1, 'question', { solved_reply_id: 3 })), true);
  assert.equal(canClearBest(T(1, 'question')), false);
  assert.equal(canClearBest(T(1, 'tip', { solved_reply_id: 3 })), false);
});
