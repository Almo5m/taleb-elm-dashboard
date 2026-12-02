import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../supabaseClient';
import { EmptyState, Spinner, Stamp, useToast } from '../UI';
import { formatCairoDateTime } from '../../lib/rooms';
import {
  MAX_HOURS_PER_DAY, buildRateRows, flagReasonLabel, groupFlags, isHardFlag, WATCH_HOURS_PER_DAY,
} from '../../lib/statsAnomalies';

const TOP_N = 300;

// حالات شاذة في أرقام التصنيف: (١) معدل الساعات في اليوم مقابل عمر الحساب، (٢) مخالفات الحارس في السيرفر.
// كلها إشارات للمراجعة اليدوية مش إدانة: السيرفر مايقدرش يثبت إن الجلسات حقيقية (التطبيق أوفلاين).
export default function AnomaliesTab() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, stats: [], created: {}, names: {}, flags: [], error: null });

  const load = useCallback(async () => {
    const [statsRes, flagsRes] = await Promise.all([
      supabase.from('user_stats').select('user_id, display_name, total_study_hours, current_streak, achievements_count').order('total_study_hours', { ascending: false }).limit(TOP_N),
      supabase.from('user_stats_flags').select('id, created_at, user_id, reason, old_values, new_values, clamped').order('created_at', { ascending: false }).limit(1000),
    ]);
    const error = statsRes.error || flagsRes.error;
    if (error) { toast('تعذّر تحميل الحالات الشاذة', 'error', error); setState((s) => ({ ...s, loading: false, error })); return; }

    const stats = statsRes.data || [];
    const flags = flagsRes.data || [];
    const ids = [...new Set([...stats.map((s) => s.user_id), ...flags.map((f) => f.user_id)])];
    const created = {};
    const names = {};
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await supabase.from('profiles').select('id, name, email, created_at').in('id', ids.slice(i, i + 100));
      (data || []).forEach((p) => { created[p.id] = p.created_at; names[p.id] = p.name || p.email; });
    }
    setState({ loading: false, stats, created, names, flags, error: null });
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const rateRows = useMemo(() => buildRateRows(state.stats, state.created), [state.stats, state.created]);
  const flagGroups = useMemo(() => groupFlags(state.flags), [state.flags]);
  const nameOf = (id, fallback) => state.names[id] || fallback || 'حساب غير معروف';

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
          كل اللي هنا إشارات للمراجعة مش حكم: الطالب اللي سجّل بعد شهور مذاكرة كضيف، أو رجّع بيانات من جهاز تاني، ممكن يظهر هنا وهو سليم.
          المعدل = إجمالي الساعات ÷ عمر الحساب. فوق {MAX_HOURS_PER_DAY} ساعة في اليوم مستحيل كمعدل مستمر، وفوق {WATCH_HOURS_PER_DAY} عالي.
          الأرقام جاية من جهاز الطالب، ومفيش إثبات على السيرفر إن الجلسات حقيقية.
        </p>
      </div>

      <section>
        <p className="font-messiri font-bold mb-3">معدل الساعات في اليوم مقابل عمر الحساب (أعلى {TOP_N} في الساعات)</p>
        {rateRows.length === 0 ? <EmptyState icon="✓" title="مفيش إشارات في المعدلات" /> : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]">
              <thead>
                <tr className="text-right text-xs text-muted border-b border-surface-line">
                  {['الطالب', 'الساعات', 'عمر الحساب', 'المعدل (ساعة/يوم)', 'أقل عمر ممكن', 'Streak', 'الإشارة'].map((h) => <th key={h} className="py-2.5 px-3 font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-line">
                {rateRows.map((r) => (
                  <tr key={r.userId}>
                    <td className="py-2.5 px-3 font-semibold"><Link to={`/accounts/${r.userId}`} className="hover:underline"><bdi>{nameOf(r.userId, r.name)}</bdi></Link></td>
                    <td className="py-2.5 px-3">{r.hours.toFixed(1)}</td>
                    <td className="py-2.5 px-3">{r.ageDays === null ? '—' : `${r.ageDays} يوم`}</td>
                    <td className="py-2.5 px-3 font-bold">{r.rate === null ? '—' : r.rate.toFixed(1)}</td>
                    <td className="py-2.5 px-3">{r.minAge} يوم</td>
                    <td className="py-2.5 px-3">{r.streak}</td>
                    <td className="py-2.5 px-3 space-x-1 space-x-reverse">
                      {r.level === 'impossible' && <Stamp tone="coral">معدل مستحيل</Stamp>}
                      {r.level === 'high' && <Stamp tone="amber">معدل عالي</Stamp>}
                      {r.streakTooLong && <Stamp tone="amber">streak أطول من عمر الحساب</Stamp>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
                </div>
                <div className="shrink-0 space-x-1 space-x-reverse">
                  {g.hard && <Stamp tone="coral">قيمة مستحيلة</Stamp>}
                  {g.artifactOnly && !g.hard && <Stamp tone="ink">غالبًا إجمالي كبير</Stamp>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
