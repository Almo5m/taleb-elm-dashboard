import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { isMissingRelation } from '../../lib/clientErrors';
import { KINDS, forumStats } from '../../lib/forumKinds';

const fmt = (n) => Number(n).toLocaleString('en-US');

function Figure({ label, value, tone = '', hint }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-muted font-semibold">{label}</p>
      <p className={`font-messiri font-extrabold text-xl truncate ${tone}`}>{value}</p>
      {hint && <p className="text-[11px] text-muted mt-0.5">{hint}</p>}
    </div>
  );
}

// إحصائيات المنتدى: توزيع الأنواع، نسبة الأسئلة المحلولة (من الأسئلة بس)، أسئلة بدون إجابة، إجمالي التفاعلات،
// وحجم جدول التفاعلات (عدد الصفوف) عشان نراقب مساحة Supabase.
export default function ForumStatsCard({ threads, kindsReady }) {
  const stats = useMemo(() => forumStats(threads), [threads]);
  const [table, setTable] = useState({ loading: true, missing: false, rows: null });

  useEffect(() => {
    let active = true;
    (async () => {
      const { count, error } = await supabase.from('forum_reactions').select('id', { count: 'exact', head: true });
      if (!active) return;
      if (error) { setTable({ loading: false, missing: isMissingRelation(error), rows: null }); return; }
      setTable({ loading: false, missing: false, rows: count ?? 0 });
    })();
    return () => { active = false; };
  }, []);

  const maxKind = Math.max(1, ...Object.values(stats.byKind));

  return (
    <div className="card p-5 mb-4">
      <p className="font-messiri font-bold mb-4">إحصائيات المنتدى</p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-5">
        <Figure label="نسبة الأسئلة المحلولة" value={stats.solvedPct === null ? '—' : `${stats.solvedPct}%`} tone="text-forest" hint={`${fmt(stats.solved)} من ${fmt(stats.questions)} سؤال`} />
        <Figure label="أسئلة بدون إجابة" value={fmt(stats.unanswered)} tone={stats.unanswered > 0 ? 'text-coral-dark' : ''} hint={stats.unanswered > 0 ? 'محتاجة حد يرد' : undefined} />
        <Figure label="إجمالي التفاعلات" value={fmt(stats.reactions)} hint="على المنشورات نفسها" />
        <Figure
          label="حجم جدول التفاعلات"
          value={table.loading ? '...' : table.rows === null ? '—' : `${fmt(table.rows)} صف`}
          hint={table.missing ? 'شغّل supabase_forum_v3.sql' : table.rows === null && !table.loading ? 'تعذّر العدّ' : 'منشورات وردود'}
        />
      </div>

      {kindsReady ? (
        <ul className="space-y-2" aria-label="توزيع المنشورات حسب النوع">
          {KINDS.map((k) => (
            <li key={k.key} className="flex items-center gap-3 text-sm">
              <span className="w-36 shrink-0 truncate">{k.label}</span>
              <span className="flex-1 h-2 rounded-full bg-surface overflow-hidden">
                <span className="block h-full rounded-full bg-accent" style={{ width: `${(stats.byKind[k.key] / maxKind) * 100}%` }} />
              </span>
              <span className="w-12 text-left text-xs text-muted tabular-nums" dir="ltr">{fmt(stats.byKind[k.key])}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm bg-amber/10 border border-amber/40 rounded-xl p-3 text-amber-dark">
          أنواع المنشورات لسه مش متفعّلة. شغّل في Supabase SQL Editor بالترتيب: <span className="font-mono" dir="ltr">supabase_forum_v3.sql</span> ثم <span className="font-mono" dir="ltr">supabase_forum_v4_kinds.sql</span>.
        </p>
      )}
    </div>
  );
}
