// منطق أنواع منشورات المنتدى والحالة والفلاتر والإحصائيات (نقي، من غير React ولا Supabase) عشان يتختبر لوحده.
// النوع (forum_threads.kind): curriculum سؤال منهج | question سؤال عام | discussion نقاش | tip نصيحة أو تجربة.
// "الأسئلة" = curriculum + question. المحلول وأفضل إجابة وبدون إجابة للأسئلة بس.

export const KINDS = [
  { key: 'curriculum', label: '📚 سؤال منهج', tone: 'accent', isQuestion: true },
  { key: 'question', label: '❓ سؤال عام', tone: 'forest', isQuestion: true },
  { key: 'discussion', label: '💬 نقاش', tone: 'ink', isQuestion: false },
  { key: 'tip', label: '🌟 نصيحة أو تجربة', tone: 'amber', isQuestion: false },
];

export const kindMeta = (key) => KINDS.find((k) => k.key === key) || KINDS[1];
export const isQuestionKind = (key) => kindMeta(key).isQuestion;

/** نوع المنشور. من غير العمود (الـ SQL لسه ماتشغّلش) بنعتبره سؤال عام عشان الصفحة تفضل شغّالة */
export const kindOf = (thread) => (KINDS.some((k) => k.key === thread?.kind) ? thread.kind : 'question');

/** العمود موجود؟ (بنكتشفه من صف حقيقي) */
export const hasKindColumn = (threads) => threads.length === 0 || threads.some((t) => t && 'kind' in t);

export const STATUS = { solved: 'محلول', unanswered: 'مستني إجابة', answered: 'فيه ردود' };
export const STATUS_TONE = { solved: 'forest', unanswered: 'coral', answered: 'ink' };

/** حالة السؤال، أو null للنقاش والنصيحة (مفيش حالة) */
export function threadStatus(thread) {
  if (!isQuestionKind(kindOf(thread))) return null;
  if (thread.solved_reply_id) return 'solved';
  return Number(thread.replies_count) === 0 ? 'unanswered' : 'answered';
}

const num = (v) => Number(v) || 0;

/**
 * فلترة المنشورات. status بيشتغل على الأسئلة بس: لما يتحدد (solved | unanswered) النقاش والنصيحة بيتشالوا.
 * subject: اسم المادة أو 'الكل'. kind: مفتاح نوع أو 'الكل'. grade: اسم الصف أو 'الكل'.
 */
export function filterThreads(threads, { grade = 'الكل', kind = 'الكل', subject = 'الكل', status = 'الكل', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  return threads.filter((t) => {
    if (grade !== 'الكل' && t.grade !== grade) return false;
    if (kind !== 'الكل' && kindOf(t) !== kind) return false;
    if (subject !== 'الكل' && (t.subject_name || '') !== subject) return false;
    if (status !== 'الكل' && threadStatus(t) !== status) return false;
    if (!q) return true;
    return [t.title, t.body, t.author_name].some((v) => String(v ?? '').toLowerCase().includes(q));
  });
}

/** الترتيب: newest (الافتراضي من السيرفر) أو reactions (التفاعلات ثم الردود ثم الأحدث) */
export function sortThreads(threads, mode) {
  if (mode !== 'reactions') return threads;
  return [...threads].sort(
    (a, b) => num(b.reactions_count) - num(a.reactions_count)
      || num(b.replies_count) - num(a.replies_count)
      || (new Date(b.created_at).getTime() || 0) - (new Date(a.created_at).getTime() || 0)
  );
}

/** أسماء المواد الموجودة في المنشورات (للفلتر)، مرتبة */
export const subjectNames = (threads) => [...new Set(threads.map((t) => t.subject_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));

/** إحصائيات الكارت. نسبة المحلول من الأسئلة بس مش كل المنشورات */
export function forumStats(threads) {
  const byKind = Object.fromEntries(KINDS.map((k) => [k.key, 0]));
  let questions = 0;
  let solved = 0;
  let unanswered = 0;
  let reactions = 0;
  for (const t of threads) {
    byKind[kindOf(t)] += 1;
    reactions += num(t.reactions_count);
    const s = threadStatus(t);
    if (s === null) continue;
    questions += 1;
    if (s === 'solved') solved += 1;
    if (s === 'unanswered') unanswered += 1;
  }
  return { total: threads.length, byKind, questions, solved, unanswered, solvedPct: questions ? Math.round((solved / questions) * 100) : null, reactions };
}

/**
 * تغيير نوع منشور. بيرجّع { error, patch, clearsSolved }.
 * - curriculum لازم مادة (السيرفر بيرفض غير كده بـ check constraint، فبنمنعها قبل كده برسالة مفهومة).
 * - من سؤال لنقاش/نصيحة وفيه أفضل إجابة: بنصفّرها في نفس العملية.
 */
export function planKindChange(thread, newKind, subjectName) {
  if (!KINDS.some((k) => k.key === newKind)) return { error: 'نوع مش معروف', patch: null, clearsSolved: false };
  if (newKind === kindOf(thread) && !(newKind === 'curriculum' && (subjectName || '') !== (thread.subject_name || ''))) {
    return { error: 'ده نفس النوع الحالي', patch: null, clearsSolved: false };
  }
  const patch = { kind: newKind };
  if (newKind === 'curriculum') {
    const subject = String(subjectName ?? thread.subject_name ?? '').trim();
    if (!subject) return { error: 'سؤال المنهج لازم يكون ليه مادة. اختار المادة الأول', patch: null, clearsSolved: false };
    patch.subject_name = subject;
  }
  const clearsSolved = !isQuestionKind(newKind) && !!thread.solved_reply_id;
  if (clearsSolved) patch.solved_reply_id = null;
  return { error: null, patch, clearsSolved };
}

/** رسالة مفهومة لخطأ تغيير النوع من السيرفر */
export function kindChangeErrorMessage(error) {
  if (error?.code === '23514') return 'السيرفر رفض التغيير: سؤال المنهج لازم يكون ليه مادة';
  return null;
}

/** أفضل إجابة تتلغى للأسئلة اللي فيها اختيار بس */
export const canClearBest = (thread) => isQuestionKind(kindOf(thread)) && !!thread.solved_reply_id;
