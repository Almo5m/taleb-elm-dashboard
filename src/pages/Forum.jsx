import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { PageHeader, Spinner, Stamp, EmptyState, useToast, useConfirm } from '../components/UI';
import { useAppUser } from '../context/AppUser';
import { logAction } from '../lib/audit';
import { fetchAll, inChunks } from '../lib/fetchAll';
import { ROLE_STAMP, avatarColumnOf, clearQuotesOf, formatCairoDateTime, replyQuote, uniqueValues } from '../lib/forum';
import ReplyFeed from '../components/forum/ReplyFeed';
import ForumStatsCard from '../components/forum/ForumStatsCard';
import ThreadAdmin from '../components/forum/ThreadAdmin';
import { KINDS, STATUS, STATUS_TONE, filterThreads, hasKindColumn, kindMeta, kindOf, sortThreads, subjectNames, threadStatus } from '../lib/forumKinds';

// عمود صورة الكاتب في جدول الردود بيتكشف مرة واحدة من صف موجود (الجدول معرّف في ريبو التطبيق)
let avatarColumnPromise = null;
function detectReplyAvatarColumn() {
  if (!avatarColumnPromise) {
    avatarColumnPromise = supabase
      .from('forum_replies')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1)
      .then(({ data, error }) => {
        if (error) { avatarColumnPromise = null; return null; } // نجرّب تاني المرة الجاية
        return avatarColumnOf(data?.[0]);
      });
  }
  return avatarColumnPromise;
}

export default function Forum() {
  const [threads, setThreads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [gradeFilter, setGradeFilter] = useState('الكل');
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState('الكل');
  const [subjectFilter, setSubjectFilter] = useState('الكل');
  const [statusFilter, setStatusFilter] = useState('الكل');
  const [sortMode, setSortMode] = useState('newest');
  const [expandedId, setExpandedId] = useState(null);
  const [replies, setReplies] = useState({});
  const [selected, setSelected] = useState(new Set());
  const [replyDrafts, setReplyDrafts] = useState({});
  const [sendingReply, setSendingReply] = useState({});
  const [roles, setRoles] = useState({}); // user_id -> role (لكتّاب الردود المعروضة)
  const [view, setView] = useState('threads'); // threads | replies
  const [params, setParams] = useSearchParams();
  const openedFromLink = useRef(null);
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();

  const grades = ['الكل', 'الصف الأول الثانوي', 'الصف الثاني الثانوي', 'الصف الثالث الثانوي'];

  useEffect(() => {
    loadThreads();
  }, []);

  const loadThreads = async () => {
    setLoading(true);
    // fetchAll: Supabase بيقطع الاستعلام عند 1000 صف، والبحث هنا بيتم على كل الأسئلة
    const { data, error } = await fetchAll(() => supabase.from('forum_threads').select('*').order('created_at', { ascending: false }).order('id'));
    if (error) toast('تعذّر تحميل كل الأسئلة — اللي ظاهر ممكن يكون ناقص', 'error', error);
    setThreads(data || []);
    setLoading(false);
  };

  const audit = (action, targetId, details) =>
    logAction({ adminId: me?.id, adminName: me?.name || 'مشرف', action, targetType: 'thread', targetId, details });

  // أدوار كتّاب الردود (أدمن/مشرف) عشان الرد الإداري يتميّز
  const loadRoles = async (rows) => {
    const ids = uniqueValues(rows, 'author_id').filter((id) => !(id in roles));
    if (ids.length === 0) return;
    const { data } = await supabase.from('profiles').select('id, role').in('id', ids);
    setRoles((prev) => ({ ...prev, ...Object.fromEntries((data || []).map((p) => [p.id, p.role])) }));
  };

  const loadReplies = async (id) => {
    const { data, error } = await supabase.from('forum_replies').select('*').eq('thread_id', id).order('created_at');
    if (error) toast('تعذّر تحميل الردود', 'error', error);
    setReplies((prev) => ({ ...prev, [id]: data || [] }));
    loadRoles(data);
  };

  const toggleExpand = async (id) => {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
    if (!replies[id]) await loadReplies(id);
  };

  // فتح سؤال معيّن: من رابط التليجرام (?thread=) أو من فيد آخر الردود
  const openThread = async (id) => {
    setView('threads');
    setSearch('');
    setGradeFilter('الكل');
    setKindFilter('الكل');
    setSubjectFilter('الكل');
    setStatusFilter('الكل');
    setExpandedId(id);
    if (!replies[id]) await loadReplies(id);
    setTimeout(() => document.getElementById(`thread-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const threadParam = params.get('thread');
  useEffect(() => {
    if (!threadParam || loading || openedFromLink.current === threadParam) return;
    openedFromLink.current = threadParam;
    if (!threads.some((t) => String(t.id) === threadParam)) {
      toast('السؤال ده مش موجود (ممكن يكون اتمسح)', 'error');
    } else {
      openThread(threads.find((t) => String(t.id) === threadParam).id);
    }
    const next = new URLSearchParams(params);
    next.delete('thread');
    setParams(next, { replace: true });
  }, [threadParam, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  const deleteThread = async (t) => {
    const ok = await confirm('هتحذف السؤال ده وكل الردود عليه، متأكد؟', { danger: true, confirmLabel: 'حذف السؤال' });
    if (!ok) return;
    const { error } = await supabase.from('forum_threads').delete().eq('id', t.id);
    if (error) { toast('تعذّر حذف السؤال', 'error', error); return; }
    setThreads((prev) => prev.filter((x) => x.id !== t.id));
    audit('delete_thread', t.id, `حذف سؤال: ${t.title}`);
    toast('تم حذف السؤال');
  };

  const deleteReply = async (threadId, replyId) => {
    const ok = await confirm('هتحذف الرد ده، متأكد؟', { danger: true, confirmLabel: 'حذف الرد' });
    if (!ok) return;
    const { error } = await supabase.from('forum_replies').delete().eq('id', replyId);
    if (error) { toast('تعذّر حذف الرد', 'error', error); return; }
    // الردود اللي كانت بتقتبس الرد ده بيتفضّى اقتباسها (السيرفر بيعمل نفس الشيء)
    setReplies((prev) => ({ ...prev, [threadId]: clearQuotesOf(prev[threadId], replyId) }));
    // لو الرد المحذوف كان "أفضل إجابة" السيرفر بيفضّي solved_reply_id، فبنعمل نفس الشيء محليًا
    setThreads((prev) => prev.map((t) => (t.id === threadId ? { ...t, replies_count: Math.max(0, t.replies_count - 1), solved_reply_id: t.solved_reply_id === replyId ? null : t.solved_reply_id } : t)));
    logAction({ adminId: me?.id, adminName: me?.name || 'مشرف', action: 'delete_reply', targetType: 'reply', targetId: replyId, details: 'حذف رد من سؤال' });
    toast('تم حذف الرد');
  };

  const addReply = async (threadId) => {
    const body = (replyDrafts[threadId] || '').trim();
    if (!body) return;
    setSendingReply((prev) => ({ ...prev, [threadId]: true }));
    // صورة الأدمن بتتبعت مع الرد لو جدول الردود فيه عمود صورة (كان ردّك بيظهر في التطبيق من غير صورة)
    const avatarColumn = await detectReplyAvatarColumn();
    const row = { thread_id: threadId, author_id: me?.id, author_name: me?.name || 'الإدارة', body };
    if (avatarColumn && me?.avatar_url) row[avatarColumn] = me.avatar_url;
    const { data, error } = await supabase.from('forum_replies').insert(row).select().single();
    setSendingReply((prev) => ({ ...prev, [threadId]: false }));
    if (error) { toast('تعذّر إرسال الرد', 'error', error); return; }
    setReplies((prev) => ({ ...prev, [threadId]: [...(prev[threadId] || []), data] }));
    setRoles((prev) => ({ ...prev, [me?.id]: me?.role }));
    setThreads((prev) => prev.map((t) => (t.id === threadId ? { ...t, replies_count: t.replies_count + 1 } : t)));
    setReplyDrafts((prev) => ({ ...prev, [threadId]: '' }));
    logAction({ adminId: me?.id, adminName: me?.name || 'مشرف', action: 'admin_reply', targetType: 'thread', targetId: threadId, details: 'رد إداري على سؤال في المنتدى' });
    toast('تم إرسال الرد');
  };

  const kindsReady = useMemo(() => hasKindColumn(threads), [threads]);
  const subjects = useMemo(() => subjectNames(threads), [threads]);
  const filtered = useMemo(
    () => sortThreads(filterThreads(threads, { grade: gradeFilter, kind: kindFilter, subject: subjectFilter, status: statusFilter, query: search }), sortMode),
    [threads, gradeFilter, kindFilter, subjectFilter, statusFilter, search, sortMode]
  );

  // منشور اتغيّر (نوعه أو أفضل إجابته) من ThreadAdmin: بنحدّث الصف المحلي بالقيم الجديدة من السيرفر
  const patchThread = (row) => setThreads((prev) => prev.map((t) => (t.id === row.id ? { ...t, ...row } : t)));

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const bulkDelete = async () => {
    const ids = [...selected];
    if (ids.length === 0) return;
    const ok = await confirm(`هتحذف ${ids.length} سؤال وكل الردود عليهم، متأكد؟`, { danger: true, confirmLabel: `حذف ${ids.length} سؤال` });
    if (!ok) return;
    const { error, done } = await inChunks(ids, (part) => supabase.from('forum_threads').delete().in('id', part));
    if (error) {
      toast(`الحذف الجماعي وقف بعد ${done} من ${ids.length} سؤال — اللي قبل كده اتحذف`, 'error', error);
      loadThreads();
      return;
    }
    setThreads((prev) => prev.filter((t) => !ids.includes(t.id)));
    audit('bulk_delete_threads', null, `حذف جماعي لـ ${ids.length} سؤال`);
    toast(`تم حذف ${ids.length} سؤال`);
    setSelected(new Set());
  };

  return (
    <div>
      <PageHeader eyebrow={`${threads.length} منشور في المنتدى`} title="إدارة المنتدى" />

      <div role="tablist" aria-label="عرض المنتدى" className="flex gap-2 mb-4">
        {[['threads', 'الأسئلة'], ['replies', 'آخر الردود']].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={view === key}
            onClick={() => setView(key)}
            className={`px-4 py-2 rounded-full text-sm font-semibold border transition ${
              view === key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {view === 'replies' && <ReplyFeed onOpenThread={openThread} />}

      {view === 'threads' && (<>

      <ForumStatsCard threads={threads} kindsReady={kindsReady} />

      <div className="card p-4 mb-4 flex flex-col md:flex-row md:flex-wrap gap-3">
        <input
          placeholder="ابحث في العناوين والأسئلة"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="input-field md:flex-1 md:min-w-[16rem]"
        />
        <select value={gradeFilter} onChange={(e) => setGradeFilter(e.target.value)} className="input-field md:w-56" aria-label="الصف">
          {grades.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        {kindsReady && (
          <>
            <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)} className="input-field md:w-48" aria-label="النوع">
              <option value="الكل">كل الأنواع</option>
              {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
            <select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} className="input-field md:w-48" aria-label="المادة">
              <option value="الكل">كل المواد</option>
              {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="input-field md:w-48" aria-label="حالة الأسئلة">
              <option value="الكل">كل الحالات</option>
              <option value="solved">أسئلة محلولة</option>
              <option value="unanswered">أسئلة بدون إجابة</option>
            </select>
          </>
        )}
        <select value={sortMode} onChange={(e) => setSortMode(e.target.value)} className="input-field md:w-48" aria-label="الترتيب">
          <option value="newest">الأحدث</option>
          <option value="reactions">الأكثر تفاعلًا</option>
        </select>
      </div>

      {selected.size > 0 && (
        <div className="flex items-center justify-between mb-4 card !p-3 bg-coral/5 border-coral/30">
          <span className="text-sm font-semibold">{selected.size} سؤال محدَّد</span>
          <div className="flex gap-2">
            <button onClick={() => setSelected(new Set())} className="btn-ghost !px-3 !py-1.5 text-xs">إلغاء التحديد</button>
            <button onClick={bulkDelete} className="btn-danger !px-3 !py-1.5 text-xs">حذف المحدَّد</button>
          </div>
        </div>
      )}

      {loading ? (
        <Spinner />
      ) : filtered.length === 0 ? (
        <EmptyState icon="◈" title="مفيش مواضيع مطابقة" />
      ) : (
        <div className="space-y-3">
          {filtered.map((t) => (
            <div key={t.id} id={`thread-${t.id}`} className="card overflow-hidden scroll-mt-4">
              <div className="p-4 flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 flex-1 min-w-0">
                  <input
                    type="checkbox"
                    checked={selected.has(t.id)}
                    onChange={() => toggleSelect(t.id)}
                    className="w-4 h-4 accent-ink mt-1.5 shrink-0"
                  />
                  <div className="flex-1 cursor-pointer min-w-0" onClick={() => toggleExpand(t.id)}>
                    <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                      {kindsReady && <Stamp tone={kindMeta(kindOf(t)).tone}>{kindMeta(kindOf(t)).label}</Stamp>}
                      {kindsReady && threadStatus(t) && <Stamp tone={STATUS_TONE[threadStatus(t)]}>{STATUS[threadStatus(t)]}</Stamp>}
                      <Stamp tone="ink">{t.grade}</Stamp>
                      {t.track && <span className="text-xs border border-surface-line px-2 py-0.5 rounded-lg text-muted">{t.track}</span>}
                      {t.subject_name && <span className="text-xs bg-ink text-surface px-2 py-0.5 rounded-lg">{t.subject_name}</span>}
                    </div>
                    <h3 className="font-bold">{t.title}</h3>
                    <p className="text-sm text-muted mt-1 line-clamp-2">{t.body}</p>
                    <p className="text-xs text-muted mt-2">
                      {t.author_id ? (
                        <Link to={`/accounts/${t.author_id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{t.author_name}</Link>
                      ) : t.author_name} • {formatCairoDateTime(t.created_at)} • {t.replies_count} رد{kindsReady ? ` • ${Number(t.reactions_count) || 0} تفاعل` : ''}
                    </p>
                  </div>
                </div>
                <button onClick={() => deleteThread(t)} className="btn-danger !px-3 !py-1.5 text-xs whitespace-nowrap shrink-0">
                  حذف السؤال
                </button>
              </div>

              {expandedId === t.id && (
                <div className="border-t border-surface-line bg-surface p-4 space-y-2">
                  {kindsReady && <ThreadAdmin key={`${t.id}-${t.kind}-${t.solved_reply_id}`} thread={t} onChanged={patchThread} />}
                  {!replies[t.id] || replies[t.id].length === 0 ? (
                    <p className="text-sm text-muted">مفيش ردود</p>
                  ) : (
                    replies[t.id].map((r) => (
                      <div key={r.id} className="bg-surface-card border border-surface-line rounded-xl p-3 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold flex items-center gap-2 flex-wrap">
                            {t.solved_reply_id && t.solved_reply_id === r.id && <Stamp tone="forest">أفضل إجابة</Stamp>}
                            {r.author_id ? <Link to={`/accounts/${r.author_id}`} className="hover:underline">{r.author_name}</Link> : r.author_name}
                            {ROLE_STAMP[roles[r.author_id]] && <Stamp tone={ROLE_STAMP[roles[r.author_id]][0]}>{ROLE_STAMP[roles[r.author_id]][1]}</Stamp>}
                          </p>
                          {(() => {
                            const quote = replyQuote(r, replies[t.id]);
                            return quote && (
                              <p className="text-xs text-muted bg-surface rounded-lg px-2 py-1 my-1 border-r-2 border-accent break-words" dir="auto">
                                ردًّا على <b>{quote.author}</b>{quote.excerpt ? `: ${quote.excerpt}` : ''}
                              </p>
                            );
                          })()}
                          <p className="text-sm text-muted whitespace-pre-wrap break-words" dir="auto">{r.body}</p>
                          <p className="text-xs text-muted mt-1">{formatCairoDateTime(r.created_at)}</p>
                        </div>
                        <button onClick={() => deleteReply(t.id, r.id)} className="text-xs font-semibold text-muted hover:text-coral px-2 py-1 whitespace-nowrap shrink-0">
                          حذف
                        </button>
                      </div>
                    ))
                  )}
                  {!me?.avatar_url && (
                    <p className="text-[11px] text-amber-dark pt-1">
                      حسابك من غير صورة، فردك هيظهر للطالب بدونها. <Link to="/profile" className="font-semibold underline">ضيف صورتك</Link>
                    </p>
                  )}
                  <div className="flex gap-2 pt-2">
                    <input
                      value={replyDrafts[t.id] || ''}
                      onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))}
                      onKeyDown={(e) => e.key === 'Enter' && addReply(t.id)}
                      onClick={(e) => e.stopPropagation()}
                      placeholder="اكتب ردك هنا..."
                      className="input-field flex-1"
                    />
                    <button
                      onClick={(e) => { e.stopPropagation(); addReply(t.id); }}
                      disabled={sendingReply[t.id]}
                      className="btn-primary shrink-0"
                    >
                      {sendingReply[t.id] ? 'جارِ الإرسال...' : 'إرسال رد'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      </>)}
    </div>
  );
}
