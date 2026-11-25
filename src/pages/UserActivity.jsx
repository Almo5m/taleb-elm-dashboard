import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { PageHeader, Spinner, Stamp, EmptyState, useToast } from '../components/UI';
import Pager from '../components/Pager';
import { pageRange } from '../lib/accountsQuery';

const DAY = 24 * 60 * 60 * 1000;

function activityTone(updatedAt) {
  if (!updatedAt) return 'ink';
  const diff = Date.now() - new Date(updatedAt).getTime();
  if (diff <= DAY) return 'forest';
  if (diff <= 7 * DAY) return 'amber';
  return 'coral';
}

function activityLabel(updatedAt) {
  if (!updatedAt) return 'مفيش بيانات نشاط';
  const days = Math.floor((Date.now() - new Date(updatedAt).getTime()) / DAY);
  if (days <= 0) return 'النهاردة';
  if (days === 1) return 'من يوم';
  return `من ${days} يوم`;
}

const PAGE_SIZE = 50;
const HEAD = { count: 'exact', head: true };

// نشاط المستخدمين على آلاف الطلاب: الأرقام بتتعدّ في السيرفر والقايمة صفحات (٥٠). كانت بتجيب الجدول كله بأمر واحد،
// وSupabase بيقطع أي استعلام عند ١٠٠٠ صف من غير تنبيه، فالإجمالي كان بيقف عند ١٠٠٠ والطلاب الأقدم نشاطًا مبيظهروش.
export default function UserActivity() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [sortDir, setSortDir] = useState('desc'); // desc = الأحدث نشاطًا فوق
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ today: null, week: null, accounts: null });

  // أرقام الكروت
  useEffect(() => {
    (async () => {
      const now = Date.now();
      const since = (ms) => new Date(now - ms).toISOString();
      const [today, week, accounts] = await Promise.all([
        supabase.from('user_stats').select('user_id', HEAD).gte('updated_at', since(DAY)),
        supabase.from('user_stats').select('user_id', HEAD).gte('updated_at', since(7 * DAY)),
        supabase.from('profiles').select('id', HEAD).or('role.is.null,role.eq.student'),
      ]);
      const failure = today.error || week.error || accounts.error;
      if (failure) toast('تعذّر عدّ نشاط الطلاب', 'error', failure);
      setStats({ today: today.error ? null : today.count ?? 0, week: week.error ? null : week.count ?? 0, accounts: accounts.error ? null : accounts.count ?? 0 });
    })();
  }, [toast]);

  // الصفحة الحالية
  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const [from, to] = pageRange(page, PAGE_SIZE);
      const { data, count, error } = await supabase
        .from('user_stats')
        .select('user_id, display_name, avatar_url, updated_at', { count: 'exact' })
        .order('updated_at', { ascending: sortDir === 'asc', nullsFirst: false })
        .order('user_id')
        .range(from, to);
      if (!active) return;
      if (error) {
        console.error('User activity load error:', error);
        toast('تعذّر تحميل نشاط الطلاب', 'error', error);
      }
      setRows(data || []);
      setTotal(count ?? (data || []).length);
      setLoading(false);
    })();
    return () => { active = false; };
  }, [page, sortDir, toast]);

  const fmt = (n) => (n === null ? '…' : Number(n).toLocaleString('en-US'));
  const noSync = stats.accounts !== null && total > 0 ? Math.max(0, stats.accounts - total) : 0;

  return (
    <div>
      <PageHeader eyebrow="تحليلات" title="نشاط المستخدمين" />
      <p className="text-xs text-muted mb-6 -mt-4">
        آخر نشاط بيتحسب من آخر مرة اتعمل فيها مزامنة بيانات الطالب — بيتحدّث كل مرة يفتح فيها التطبيق
      </p>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <div className="card p-4">
          <p className="text-2xl font-extrabold font-messiri">{fmt(stats.today)}</p>
          <p className="text-xs text-muted mt-1">نشط آخر 24 ساعة</p>
        </div>
        <div className="card p-4">
          <p className="text-2xl font-extrabold font-messiri">{fmt(stats.week)}</p>
          <p className="text-xs text-muted mt-1">نشط آخر 7 أيام</p>
        </div>
        <div className="card p-4">
          <p className="text-2xl font-extrabold font-messiri">{fmt(total)}</p>
          <p className="text-xs text-muted mt-1">إجمالي المسجّلين في الإحصائيات</p>
        </div>
        <div className="card p-4">
          <p className="text-2xl font-extrabold font-messiri">{fmt(stats.accounts)}</p>
          <p className="text-xs text-muted mt-1">حسابات الطلاب</p>
          {noSync > 0 && <p className="text-[11px] text-muted mt-1">{fmt(noSync)} منهم لسه ماعملوش مزامنة</p>}
        </div>
      </div>

      <div className="flex justify-end mb-3">
        <button onClick={() => { setSortDir((d) => (d === 'desc' ? 'asc' : 'desc')); setPage(1); }} className="btn-ghost text-xs">
          {sortDir === 'desc' ? 'الأحدث نشاطًا أولًا ▾' : 'الأقدم نشاطًا أولًا ▴'}
        </button>
      </div>

      {loading && rows.length === 0 ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState icon="◇" title="مفيش بيانات نشاط لسه" />
      ) : (
        <>
          <div className={`card divide-y divide-surface-line overflow-hidden transition-opacity ${loading ? 'opacity-50' : ''}`} aria-busy={loading}>
            {rows.map((r) => (
              <Link
                key={r.user_id}
                to={`/accounts/${r.user_id}`}
                className="flex items-center gap-4 p-4 hover:bg-surface/60"
              >
                <div className="w-9 h-9 rounded-full bg-ink text-accent flex items-center justify-center text-xs font-messiri shrink-0 overflow-hidden">
                  {r.avatar_url ? (
                    <img src={r.avatar_url} alt="" className="w-full h-full object-cover" />
                  ) : (
                    (r.display_name || '؟').charAt(0)
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-semibold truncate">{r.display_name || 'مستخدم'}</p>
                </div>
                <div className="text-left shrink-0">
                  <Stamp tone={activityTone(r.updated_at)}>{activityLabel(r.updated_at)}</Stamp>
                </div>
              </Link>
            ))}
          </div>
          <Pager page={page} total={total} size={PAGE_SIZE} onPage={setPage} loading={loading} />
        </>
      )}
    </div>
  );
}
