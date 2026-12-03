import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../supabaseClient';
import { EmptyState, Spinner, Stamp, useToast } from '../UI';
import { formatCairoDateTime } from '../../lib/rooms';
import { isMissingTable } from '../../lib/leaderboardModeration';
import {
  MAX_HOURS_PER_DAY, WATCH_HOURS_PER_DAY, analyzeHistory, buildRateRows, flagReasonLabel, groupFlags, groupHistoryJumps, isHardFlag,
} from '../../lib/statsAnomalies';
import ExcludeControl from './ExcludeControl';

const TOP_N = 300;

// حالات شاذة في أرقام التصنيف. كلها إشارات للمراجعة اليدوية مش إدانة: السيرفر مايقدرش يثبت إن الجلسات حقيقية (التطبيق أوفلاين،
// وفيه وضع ضيف قبل التسجيل وتسجيل يدوي لجلسات قديمة). الإجراء المتاح: إخفاء الطالب من التصنيف (أرقامه مابتتعدّلش).
export default function AnomaliesTab() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, stats: [], created: {}, names: {}, flags: [], history: null, historyError: null, excluded: null, excludedError: null, error: null });

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 14 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const [statsRes, flagsRes, historyRes, excludedRes] = await Promise.all([
      supabase.from('user_stats').select('user_id, display_name, total_study_hours, current_streak, achievements_count, updated_at').order('total_study_hours', { ascending: false }).limit(TOP_N),
      supabase.from('user_stats_flags').select('id, created_at, user_id, reason, old_values, new_values, clamped').order('created_at', { ascending: false }).limit(1000),
      supabase.from('user_stats_history').select('user_id, day, total_study_hours, hours_before, prev_synced_at, updated_at').gte('day', since).limit(5000),
      supabase.from('leaderboard_exclusions').select('user_id, reason, created_at').order('created_at', { ascending: false }),
    ]);
    const error = statsRes.error || flagsRes.error;
    if (error) { toast('تعذّر تحميل الحالات الشاذة', 'error', error); setState((s) => ({ ...s, loading: false, error })); return; }

    const stats = statsRes.data || [];
    const flags = flagsRes.data || [];
    const excluded = excludedRes.error ? null : excludedRes.data || [];
    const history = historyRes.error ? null : historyRes.data || [];
    const ids = [...new Set([...stats.map((s) => s.user_id), ...flags.map((f) => f.user_id), ...(history || []).map((h) => h.user_id), ...(excluded || []).map((e) => e.user_id)])];
    const created = {};
    const names = {};
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await supabase.from('profiles').select('id, name, email, created_at').in('id', ids.slice(i, i + 100));
      (data || []).forEach((p) => { created[p.id] = p.created_at; names[p.id] = p.name || p.email; });
    }
    setState({ loading: false, stats, created, names, flags, history, historyError: historyRes.error, excluded, excludedError: excludedRes.error, error: null });
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const rateRows = useMemo(() => buildRateRows(state.stats, state.created), [state.stats, state.created]);
  const flagGroups = useMemo(() => groupFlags(state.flags), [state.flags]);
  const historyGroups = useMemo(() => groupHistoryJumps(analyzeHistory(state.history)), [state.history]);
  const excludedIds = useMemo(() => new Set((state.excluded || []).map((e) => e.user_id)), [state.excluded]);
  const nameOf = (id, fallback) => state.names[id] || fallback || 'حساب غير معروف';
  // لو جدول الإخفاء مش موجود الزرار مبيظهرش (مفيش فايدة منه)، وبتظهر رسالة واضحة
  const canExclude = state.excluded !== null;

  if (state.loading) return <Spinner />;
  if (state.error) {
    return (
      <div className="card p-6 max-w-xl" role="alert">
        <p className="font-messiri font-bold mb-1">تعذّر تحميل الحالات الشاذة</p>
        <p className="text-sm text-muted mb-3" dir="auto">{state.error.message}</p>
        <button type="button" onClick={load} className="btn-ghost text-sm">إعادة المحاولة</button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="card p-4 bg-accent/10 border-accent/40">
        <p className="text-sm font-semibold mb-1">إزاي تقرا الصفحة دي</p>
        <p className="text-xs text-muted">
          كل اللي هنا إشارات للمراجعة مش حكم. التطبيق فيه وضع ضيف قبل التسجيل وتسجيل يدوي لجلسات قديمة، فطالب جديد بساعات كتير ممكن يكون سليم.
          المعدل = إجمالي الساعات ÷ المدة من التسجيل لحد آخر مزامنة. فوق {MAX_HOURS_PER_DAY} ساعة في اليوم مستحيل كمعدل مستمر، وفوق {WATCH_HOURS_PER_DAY} عالي.
          «أكتر من كل الساعات اللي عدّت» معناها إن الإجمالي أكبر من الوقت الفعلي من التسجيل، يعني الساعات دي أكيد من قبل التسجيل أو متسجّلة يدوي أو متلاعب فيها.
          إخفاء الطالب بيشيله من التصنيف عند الباقي بس، وأرقامه مابتتغيّرش (التطبيق هيرجّعها في أول مزامنة).
        </p>
      </div>
      {state.excludedError && !isMissingTable(state.excludedError) && <p className="text-xs text-coral-dark" role="alert">تعذّر تحميل المخفيين: {state.excludedError.message}</p>}
      {state.excludedError && isMissingTable(state.excludedError) && (
        <p className="text-xs text-muted" role="status">إخفاء الطلاب من التصنيف مش متاح لسه: جدول <span className="font-mono" dir="ltr">leaderboard_exclusions</span> مش موجود (ملف <span className="font-mono" dir="ltr">supabase_leaderboard_moderation.sql</span>).</p>
      )}

      <section>
        <p className="font-messiri font-bold mb-3">معدل الساعات في اليوم (أعلى {TOP_N} في الساعات)</p>
        {rateRows.length === 0 ? <EmptyState icon="✓" title="مفيش إشارات في المعدلات" /> : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm min-w-[860px]">
              <thead>
                <tr className="text-right text-xs text-muted border-b border-surface-line">
                  {['الطالب', 'الساعات', 'المدة (للمزامنة الأخيرة)', 'المعدل (ساعة/يوم)', 'Streak', 'الإشارة', ''].map((h) => <th key={h} className="py-2.5 px-3 font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-line">
                {rateRows.map((r) => (
                  <tr key={r.userId} className="align-top">
                    <td className="py-2.5 px-3 font-semibold"><Link to={`/accounts/${r.userId}`} className="hover:underline"><bdi>{nameOf(r.userId, r.name)}</bdi></Link></td>
                    <td className="py-2.5 px-3">{r.hours.toFixed(1)}</td>
                    <td className="py-2.5 px-3">{r.elapsedHours === null ? '—' : `${(r.elapsedHours / 24).toFixed(1)} يوم`}</td>
                    <td className="py-2.5 px-3 font-bold">{r.rate === null ? '—' : r.rate.toFixed(1)}</td>
                    <td className="py-2.5 px-3">{r.streak}</td>
                    <td className="py-2.5 px-3 space-y-1">
                      {r.physical && <div><Stamp tone="coral">أكتر من كل الساعات اللي عدّت</Stamp></div>}
                      {!r.physical && r.level === 'impossible' && <div><Stamp tone="coral">معدل مستحيل</Stamp></div>}
                      {r.level === 'high' && <div><Stamp tone="amber">معدل عالي</Stamp></div>}
                      {r.streakTooLong && <div><Stamp tone="amber">streak أطول من عمر الحساب</Stamp></div>}
                    </td>
                    <td className="py-2.5 px-3">
                      {canExclude && <ExcludeControl userId={r.userId} name={nameOf(r.userId, r.name)} excluded={excludedIds.has(r.userId)} onChanged={load} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <p className="font-messiri font-bold mb-1">قفزات يومية من السجل (آخر ١٤ يوم)</p>
        <p className="text-xs text-muted mb-3">ده اللي بيفرّق الضيف اللي رفع تاريخه (قفزة واحدة في أول مزامنة، مش بتظهر هنا) عن إجمالي بيزيد أسرع من الوقت الحقيقي بين مزامنتين. بيتملي من تاريخ تشغيل الملف وللأمام.</p>
        {state.historyError ? (
          <p className="text-sm text-muted" role="status">
            {isMissingTable(state.historyError) ? 'السجل اليومي لسه مش متفعّل: جدول user_stats_history مش موجود (ملف supabase_leaderboard_moderation.sql).' : `تعذّر تحميل السجل: ${state.historyError.message}`}
          </p>
        ) : historyGroups.length === 0 ? <EmptyState icon="✓" title="مفيش قفزات في السجل لسه" /> : (
          <ul className="space-y-2">
            {historyGroups.map((g) => (
              <li key={g.userId} className="card p-3 flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <Link to={`/accounts/${g.userId}`} className="font-semibold hover:underline"><bdi>{nameOf(g.userId)}</bdi></Link>
                  <p className="text-xs text-muted mt-0.5">{g.days} {g.days === 1 ? 'يوم' : 'أيام'} فيها قفزة · أكبر مكسب {g.maxGain.toFixed(1)} ساعة · آخر يوم {g.lastDay}</p>
                  {g.fasterThanTime && <p className="mt-1"><Stamp tone="coral">أسرع من الوقت الحقيقي</Stamp></p>}
                </div>
                {canExclude && <ExcludeControl userId={g.userId} name={nameOf(g.userId)} excluded={excludedIds.has(g.userId)} onChanged={load} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <p className="font-messiri font-bold mb-1">مخالفات الحارس (آخر ٩٠ يوم)</p>
        <p className="text-xs text-muted mb-3">«إجمالي أو قفزة أكتر من ٢٠٠ ساعة» لوحدها ممكن تكون مجرد إن إجمالي الطالب عدّى ٢٠٠ ساعة (التطبيق بيكتب بـupsert فالحارس القديم بيشوف القيمة القديمة صفر). شغّل <span className="font-mono" dir="ltr">supabase_user_stats_guard_v2.sql</span> عشان يتصلّح.</p>
        {flagGroups.length === 0 ? <EmptyState icon="✓" title="الحارس مسجّلش مخالفات" /> : (
          <ul className="space-y-2">
            {flagGroups.map((g) => (
              <li key={g.userId} className="card p-3 flex items-start justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <Link to={`/accounts/${g.userId}`} className="font-semibold hover:underline"><bdi>{nameOf(g.userId)}</bdi></Link>
                  <p className="text-xs text-muted mt-0.5">
                    آخر مخالفة {formatCairoDateTime(g.last)}{g.hours !== null ? ` · الساعات وقتها ${g.hours.toFixed(1)}` : ''}{g.clamped ? ' · اتصحّح' : ''}
                  </p>
                  <p className="text-xs mt-1">
                    {Object.entries(g.reasons).map(([reason, n]) => (
                      <span key={reason} className={`inline-block ml-2 ${isHardFlag(reason) ? 'text-coral-dark font-semibold' : ''}`}>{flagReasonLabel(reason)} ×{n}</span>
                    ))}
                  </p>
                  <div className="mt-1 space-x-1 space-x-reverse">
                    {g.hard && <Stamp tone="coral">قيمة مستحيلة</Stamp>}
                    {g.artifactOnly && !g.hard && <Stamp tone="ink">غالبًا إجمالي كبير</Stamp>}
                  </div>
                </div>
                {canExclude && <ExcludeControl userId={g.userId} name={nameOf(g.userId)} excluded={excludedIds.has(g.userId)} onChanged={load} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      {canExclude && (
        <section>
          <p className="font-messiri font-bold mb-3">المخفيين من التصنيف ({state.excluded.length})</p>
          {state.excluded.length === 0 ? <EmptyState icon="◇" title="مفيش حد مخفي" /> : (
            <ul className="space-y-2">
              {state.excluded.map((e) => (
                <li key={e.user_id} className="card p-3 flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <Link to={`/accounts/${e.user_id}`} className="font-semibold hover:underline"><bdi>{nameOf(e.user_id)}</bdi></Link>
                    <p className="text-xs text-muted mt-0.5" dir="auto">{e.reason} · {formatCairoDateTime(e.created_at)}</p>
                  </div>
                  <ExcludeControl userId={e.user_id} name={nameOf(e.user_id)} excluded onChanged={load} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
