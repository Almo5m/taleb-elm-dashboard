import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { PageHeader, Spinner, Stamp, useToast } from '../components/UI';
import { cairoDate, DAY_MS, isMissingRelation, sumDaily } from '../lib/clientErrors';
import { fetchAll } from '../lib/fetchAll';
import { bucketsFromDaily, cairoDayKeys } from '../lib/signups';
import AuditLimitNotice from '../components/AuditLimitNotice';
import DbUsageCard from '../components/DbUsageCard';

function topSubjects(threads) {
  const counts = {};
  threads.forEach((t) => {
    const key = t.subject_name;
    if (!key) return;
    counts[key] = (counts[key] || 0) + 1;
  });
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
}

function daysAgoLabel(n) {
  const days = ['أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];
  const d = new Date();
  d.setDate(d.getDate() - n);
  return days[d.getDay()];
}

export default function Overview() {
  const toast = useToast();
  const [stats, setStats] = useState({ users: 0, threads: 0, replies: 0, banned: 0, reports: 0 });
  const [weekly, setWeekly] = useState(Array(7).fill(0));
  const [activity, setActivity] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [signupsError, setSignupsError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [aiInfo, setAiInfo] = useState({ loading: true, error: false, enabled: false, count: null, limit: null, activeStudents: 0 });
  const [aiLeaderboard, setAiLeaderboard] = useState({ loading: true, rows: [] });
  const [recentQuestions, setRecentQuestions] = useState({ loading: true, rows: [] });
  const [errors24h, setErrors24h] = useState(null); // null = لسه بيحمّل أو الجدول مش موجود
  // كروت الأعطال الجديدة (من views sql/supabase_client_errors_v2.sql). null = الـ views مش موجودة لسه
  const [errorCards, setErrorCards] = useState(null); // { bugToday, bugYesterday, regressed }
  const [health, setHealth] = useState({ status: 'idle', latencyMs: null });

  const checkHealth = async () => {
    setHealth({ status: 'checking', latencyMs: null });
    const started = performance.now();
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const { error } = await supabase.functions.invoke('admin-ai-usage', {
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
      });
      if (error) throw error;
      setHealth({ status: 'ok', latencyMs: Math.round(performance.now() - started) });
    } catch (err) {
      toast('فحص الاتصال فشل', 'error', err);
      setHealth({ status: 'error', latencyMs: Math.round(performance.now() - started) });
    }
  };

  useEffect(() => {
    load();
    loadAiInfo();
    loadAiLeaderboard();
    loadRecentQuestions();
    loadErrors24h();
    loadErrorCards();
  }, []);

  // منفصلة عن load() عمدًا: لو sql/supabase_client_errors.sql لسه ماتشغّلش، الكارت بس
  // هيعرض "—" ومش هيكسر باقي صفحة النظرة العامة
  const loadErrorCards = async () => {
    const today = cairoDate();
    const yesterday = cairoDate(Date.now() - DAY_MS);
    const [daily, regressed] = await Promise.all([
      fetchAll(() => supabase.from('client_error_daily').select('*').gte('day', yesterday).order('day').order('kind').order('app_version')),
      supabase.from('client_error_groups').select('*', { count: 'exact', head: true }).eq('regressed', true),
    ]);
    const failure = daily.error || regressed.error;
    if (failure) {
      // الـ views لسه ماتعملتش: بنرجع للكارت القديم من غير ما نزعج
      if (!isMissingRelation(failure)) toast('تعذّر تحميل كروت الأعطال', 'error', failure);
      setErrorCards(null);
      return;
    }
    setErrorCards({
      bugToday: sumDaily(daily.data, { day: today, kind: 'bug' }),
      bugYesterday: sumDaily(daily.data, { day: yesterday, kind: 'bug' }),
      regressed: regressed.count ?? 0,
    });
  };

  const loadErrors24h = async () => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count, error } = await supabase
      .from('client_errors')
      .select('*', { count: 'exact', head: true })
      .gte('created_at', since);
    setErrors24h(error ? null : count ?? 0);
  };

  const loadAiLeaderboard = async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const { data, error } = await supabase.functions.invoke('admin-ai-usage', {
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
        body: { leaderboard: true },
      });
      if (error) throw error;
      setAiLeaderboard({ loading: false, rows: data?.leaderboard ?? [] });
    } catch (err) {
      console.error('AI leaderboard error:', err);
      toast('تعذّر تحميل أكتر الطلاب استخدامًا للمساعد', 'error', err);
      setAiLeaderboard({ loading: false, rows: [] });
    }
  };

  const loadRecentQuestions = async () => {
    try {
      const { data: logs, error } = await supabase
        .from('ai_chat_logs')
        .select('id, user_id, question, category, created_at')
        .order('created_at', { ascending: false })
        .limit(10);
      if (error) throw error;

      const userIds = [...new Set((logs ?? []).map((l) => l.user_id))];
      const { data: profiles } = userIds.length
        ? await supabase.from('profiles').select('id, name').in('id', userIds)
        : { data: [] };
      const nameById = new Map((profiles ?? []).map((p) => [p.id, p.name]));

      setRecentQuestions({
        loading: false,
        rows: (logs ?? []).map((l) => ({ ...l, full_name: nameById.get(l.user_id) ?? 'طالب' })),
      });
    } catch (err) {
      console.error('Recent AI questions error:', err);
      toast('تعذّر تحميل آخر أسئلة المساعد', 'error', err);
      setRecentQuestions({ loading: false, rows: [] });
    }
  };

  const loadAiInfo = async () => {
    try {
      const [{ data: settingsRow }, { count: activeStudents }] = await Promise.all([
        supabase.from('app_settings').select('value').eq('key', 'ai_assistant').maybeSingle(),
        supabase.from('ai_access').select('*', { count: 'exact', head: true }).eq('enabled', true),
      ]);
      const settings = settingsRow?.value || {};
      const { data: sessionData } = await supabase.auth.getSession();
      const { data, error } = await supabase.functions.invoke('admin-ai-usage', {
        headers: { Authorization: `Bearer ${sessionData.session.access_token}` },
      });
      if (error) throw error;
      setAiInfo({
        loading: false,
        error: false,
        enabled: !!settings.enabled,
        count: data?.message_count ?? 0,
        limit: settings.monthly_limit_global ?? 3000,
        activeStudents: activeStudents || 0,
      });
    } catch (err) {
      toast('تعذّر تحميل استخدام المساعد الذكي', 'error', err);
      setAiInfo((prev) => ({ ...prev, loading: false, error: true }));
    }
  };

  const load = async () => {
    setLoading(true);
    const fourteenDaysAgo = new Date();
    fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 7);
    const signupKeys = cairoDayKeys(7);

    const [
      usersRes,
      threadsRes,
      repliesRes,
      bannedRes,
      reportsRes,
      signupsRes,
      recentThreadsRes,
      recentReportsRes,
      subjectRowsRes,
    ] = await Promise.all([
      supabase.from('profiles').select('*', { count: 'exact', head: true }),
      supabase.from('forum_threads').select('*', { count: 'exact', head: true }),
      supabase.from('forum_replies').select('*', { count: 'exact', head: true }),
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('banned', true),
      supabase.from('forum_reports').select('*', { count: 'exact', head: true }).eq('status', 'pending'),
      // تسجيلات آخر ٧ أيام بتوقيت القاهرة، متجمّعة في السيرفر (admin_signups_daily من sql/supabase_admin_scale.sql)
      supabase.from('admin_signups_daily').select('day, signups').gte('day', signupKeys[0]),
      supabase.from('forum_threads').select('id, title, author_name, created_at').order('created_at', { ascending: false }).limit(5),
      supabase.from('forum_reports').select('id, reason, created_at').order('created_at', { ascending: false }).limit(4),
      supabase.from('forum_threads').select('subject_name').not('subject_name', 'is', null).limit(2000),
    ]);

    // الـ view لسه مااتعملتش: نرجع للطريقة القديمة (تاريخ كل تسجيل آخر ٧ أيام)
    let signupsDaily = true;
    if (signupsRes.error && isMissingRelation(signupsRes.error)) {
      signupsDaily = false;
      const fallback = await supabase.from('profiles').select('created_at').gte('created_at', fourteenDaysAgo.toISOString()).order('created_at', { ascending: false }).limit(1000);
      signupsRes.data = fallback.data;
      signupsRes.error = fallback.error;
    }

    // نطبع أي خطأ في الكونسول عشان تشخيص أسهل لو حصلت مشكلة تاني
    [usersRes, threadsRes, repliesRes, bannedRes, reportsRes, signupsRes, recentThreadsRes, recentReportsRes, subjectRowsRes].forEach((r) => {
      if (r.error) {
        console.error('Overview query error:', r.error);
        toast('تعذّر تحميل جزء من إحصائيات الرئيسية', 'error', r.error);
      }
    });
    setSignupsError(signupsRes.error ? signupsRes.error.message : null);

    const { count: users } = usersRes;
    const { count: threads } = threadsRes;
    const { count: replies } = repliesRes;
    const { count: banned } = bannedRes;
    const { count: reports } = reportsRes;
    const { data: signups } = signupsRes;
    const { data: recentThreads } = recentThreadsRes;
    const { data: recentReports } = recentReportsRes;
    const { data: subjectRows } = subjectRowsRes;

    setStats({ users: users || 0, threads: threads || 0, replies: replies || 0, banned: banned || 0, reports: reports || 0 });

    let buckets = Array(7).fill(0);
    if (signupsDaily) {
      buckets = bucketsFromDaily(signups, signupKeys);
    } else {
      (signups || []).forEach((s) => {
        const diff = Math.floor((Date.now() - new Date(s.created_at).getTime()) / 86400000);
        if (diff >= 0 && diff < 7) buckets[6 - diff]++;
      });
    }
    setWeekly(buckets);

    const merged = [
      ...(recentThreads || []).map((t) => ({ kind: 'thread', ...t })),
      ...(recentReports || []).map((r) => ({ kind: 'report', ...r })),
    ].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 6);
    setActivity(merged);
    setSubjects(topSubjects(subjectRows || []));

    setLoading(false);
  };

  const cards = [
    { label: 'إجمالي الطلاب', value: stats.users, icon: '◉', tone: 'ink' },
    { label: 'أسئلة المنتدى', value: stats.threads, icon: '◈', tone: 'ink' },
    { label: 'الردود', value: stats.replies, icon: '✎', tone: 'ink' },
    { label: 'بلاغات معلّقة', value: stats.reports, icon: '⚑', tone: 'coral' },
    { label: 'حسابات محظورة', value: stats.banned, icon: '⊘', tone: 'coral' },
    ...(errorCards
      ? [
          {
            label: 'أعطال حقيقية النهارده (أجهزة)',
            value: errorCards.bugToday,
            sub: `أمس: ${errorCards.bugYesterday}`,
            icon: '⚠',
            tone: errorCards.bugToday > 0 ? 'coral' : 'ink',
            to: '/client-errors',
          },
          {
            label: 'عطل رجع تاني بعد الإصلاح',
            value: errorCards.regressed,
            icon: '↺',
            tone: errorCards.regressed > 0 ? 'coral' : 'ink',
            to: '/client-errors?filter=regressed',
          },
        ]
      : [{ label: 'أعطال آخر ٢٤ ساعة', value: errors24h ?? '—', icon: '⚠', tone: errors24h > 0 ? 'coral' : 'ink', to: '/client-errors' }]),
  ];

  if (loading) return <Spinner />;

  const maxBar = Math.max(...weekly, 1);

  return (
    <div>
      <PageHeader eyebrow="لوحة التحكم" title="نظرة عامة" />

      <AuditLimitNotice />

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 mb-8">
        {cards.map((c) => {
          const Wrapper = c.to ? Link : 'div';
          return (
          <Wrapper key={c.label} {...(c.to ? { to: c.to } : {})} className="card p-5 block">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center text-lg mb-3 ${c.tone === 'coral' ? 'bg-coral/10 text-coral' : 'bg-ink text-accent'}`}>
              {c.icon}
            </div>
            <p className="text-2xl font-extrabold font-messiri">{c.value}</p>
            <p className="text-sm text-muted">{c.label}</p>
            {c.sub && <p className="text-[11px] text-muted mt-0.5">{c.sub}</p>}
          </Wrapper>
          );
        })}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-5">
        <div className="card p-6">
          <p className="font-messiri font-bold mb-1">تسجيلات آخر ٧ أيام</p>
          <p className="text-xs text-muted mb-5">عدد الطلاب اللي عملوا حساب جديد</p>
          {signupsError && (
            <p className="text-xs text-coral-dark bg-coral/10 border border-coral/30 rounded-lg px-2 py-1.5 mb-3">
              تعذّر تحميل بيانات التسجيلات: {signupsError}
            </p>
          )}
          <div className="flex justify-between gap-2 h-32">
            {weekly.map((v, i) => (
              <div key={i} className="flex-1 flex flex-col justify-end items-center gap-2">
                <div
                  className="w-full rounded-t-md bg-ink/90"
                  style={{ height: `${Math.max((v / maxBar) * 100, v > 0 ? 8 : 2)}%`, background: v === 0 ? '#DCE4F0' : undefined }}
                  title={`${v}`}
                />
                <span className="text-[10px] text-muted">{daysAgoLabel(6 - i)}</span>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted mt-3">
            إجمالي التسجيلات في آخر ٧ أيام: {weekly.reduce((a, b) => a + b, 0)} من إجمالي {stats.users} حساب
          </p>
        </div>

        <div className="card p-6">
          <p className="font-messiri font-bold mb-1">أكتر المواد سؤالًا</p>
          <p className="text-xs text-muted mb-5">من عناوين أسئلة المنتدى</p>
          {subjects.length === 0 ? (
            <p className="text-sm text-muted">مفيش بيانات كفاية لسه</p>
          ) : (
            <div className="space-y-3">
              {subjects.map(([name, count]) => {
                const max = subjects[0][1];
                return (
                  <div key={name}>
                    <div className="flex justify-between text-sm mb-1">
                      <span className="font-semibold">{name}</span>
                      <span className="text-muted">{count}</span>
                    </div>
                    <div className="h-2 rounded-full bg-surface overflow-hidden">
                      <div className="h-full bg-accent rounded-full" style={{ width: `${(count / max) * 100}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-5">
        <div className="card p-6">
          <div className="flex items-center justify-between mb-1">
            <p className="font-messiri font-bold">المساعد الذكي</p>
            <Link to="/settings" className="text-xs font-semibold text-muted hover:text-inktext">الإعدادات ←</Link>
          </div>
          <p className="text-xs text-muted mb-5">الاستهلاك الشهري مقابل السقف الإجمالي</p>
          {aiInfo.loading ? (
            <p className="text-sm text-muted">جارِ التحميل...</p>
          ) : aiInfo.error ? (
            <p className="text-sm text-coral-dark">تعذّر تحميل بيانات المساعد الذكي</p>
          ) : !aiInfo.enabled ? (
            <p className="text-sm text-muted">المساعد الذكي مش مفعّل حاليًا من الإعدادات</p>
          ) : (
            <>
              <p className="text-2xl font-extrabold font-messiri mb-1">
                {aiInfo.count.toLocaleString('en-US')} <span className="text-sm font-normal text-muted">/ {aiInfo.limit.toLocaleString('en-US')} رسالة</span>
              </p>
              <div className="h-2 rounded-full bg-surface overflow-hidden mb-3">
                <div className="h-full bg-accent rounded-full" style={{ width: `${Math.min((aiInfo.count / (aiInfo.limit || 1)) * 100, 100)}%` }} />
              </div>
              {aiInfo.activeStudents === 0 ? (
                <p className="text-xs text-coral-dark bg-coral/10 border border-coral/30 rounded-lg px-2 py-1.5">
                  الميزة مفعّلة بس مفيش أي طالب مفعّل له الوصول من صفحة الحسابات
                </p>
              ) : (
                <p className="text-xs text-muted">{aiInfo.activeStudents} طالب مفعّل له الوصول حاليًا</p>
              )}
            </>
          )}
        </div>

        <div className="card p-6">
          <p className="font-messiri font-bold mb-1">صحة النظام</p>
          <p className="text-xs text-muted mb-5">فحص فوري لـ Edge Functions</p>

          <div className="flex items-center gap-3">
            <button onClick={checkHealth} disabled={health.status === 'checking'} className="btn-primary !px-4 !py-2 text-xs">
              {health.status === 'checking' ? 'جارِ الفحص...' : 'فحص admin-ai-usage الآن'}
            </button>
            {health.status === 'ok' && (
              <span className="text-xs text-forest font-semibold">شغالة ✅ ({health.latencyMs}ms)</span>
            )}
            {health.status === 'error' && (
              <span className="text-xs text-coral-dark font-semibold">فيها مشكلة ⚠️ — راجع Logs في Edge Functions</span>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-5">
        <div className="card p-6">
          <div className="flex items-center justify-between mb-1">
            <p className="font-messiri font-bold">أكتر الطلاب استخدامًا للـ AI</p>
            <span className="text-xs font-semibold text-muted">هذا الشهر</span>
          </div>
          <p className="text-xs text-muted mb-4">إجمالي رسايل كل طالب للمساعد الذكي</p>
          {aiLeaderboard.loading ? (
            <p className="text-sm text-muted">جارِ التحميل...</p>
          ) : aiLeaderboard.rows.length === 0 ? (
            <p className="text-sm text-muted">مفيش استخدام مسجّل الشهر ده لسه</p>
          ) : (
            <div className="divide-y divide-surface-line">
              {aiLeaderboard.rows.map((r, i) => (
                <Link
                  key={r.user_id}
                  to={`/accounts/${r.user_id}`}
                  className="flex items-center gap-3 py-2 hover:bg-surface/60 -mx-2 px-2 rounded-lg"
                >
                  <span className="w-6 text-xs font-bold text-muted shrink-0">{i + 1}</span>
                  <span className="flex-1 min-w-0 truncate text-sm font-semibold">{r.full_name}</span>
                  <Stamp tone="accent">{r.message_count} رسالة</Stamp>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="card p-6">
          <div className="flex items-center justify-between mb-1">
            <p className="font-messiri font-bold">أحدث أسئلة الطلاب للمساعد الذكي</p>
            <Link to="/ai?tab=questions" className="text-xs font-semibold text-muted hover:text-inktext">كل الأسئلة بنصها الكامل ←</Link>
          </div>
          <p className="text-xs text-muted mb-4">
            راجع الأسئلة لتقييم هل الاستخدام في المنهج ولا لأ — بتتمسح تلقائيًا بعد 60 يوم
          </p>
          {recentQuestions.loading ? (
            <p className="text-sm text-muted">جارِ التحميل...</p>
          ) : recentQuestions.rows.length === 0 ? (
            <p className="text-sm text-muted">مفيش أسئلة مسجّلة لسه</p>
          ) : (
            <div className="divide-y divide-surface-line max-h-72 overflow-y-auto">
              {recentQuestions.rows.map((q) => (
                <div key={q.id} className="py-2">
                  <div className="flex items-center gap-2 mb-0.5">
                    <p className="text-xs font-semibold text-muted">{q.full_name}</p>
                    {q.category && (
                      <Stamp
                        tone={
                          q.category === 'منهج' ? 'forest' : q.category === 'خارج النطاق' ? 'coral' : 'amber'
                        }
                      >
                        {q.category}
                      </Stamp>
                    )}
                  </div>
                  <p className="text-sm line-clamp-3 whitespace-pre-wrap break-words" dir="auto">{q.question}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5">
        <div className="card p-6">
          <div className="flex items-center justify-between mb-4">
            <p className="font-messiri font-bold">آخر نشاط</p>
            <Link to="/forum" className="text-xs font-semibold text-muted hover:text-inktext">كل المنتدى ←</Link>
          </div>
          {activity.length === 0 ? (
            <p className="text-sm text-muted">مفيش نشاط لسه</p>
          ) : (
            <div className="space-y-3">
              {activity.map((a) => (
                <div key={`${a.kind}-${a.id}`} className="flex items-center gap-3 pb-3 border-b border-surface-line last:border-0 last:pb-0">
                  {a.kind === 'thread' ? <Stamp tone="ink">سؤال</Stamp> : <Stamp tone="coral">بلاغ</Stamp>}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">{a.kind === 'thread' ? a.title : a.reason}</p>
                    <p className="text-xs text-muted">
                      {a.kind === 'thread' ? a.author_name : 'بلاغ جديد'} • {new Date(a.created_at).toLocaleDateString('ar-EG')}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mb-5">
        <DbUsageCard />
      </div>
    </div>
  );
}
