import { useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';
import { useToast } from './UI';
import { FREE_LIMIT_BYTES, formatBytes, topTables, usageLevel, usagePct } from '../lib/dbUsage';

const TONE = { ok: 'bg-accent', near: 'bg-amber', full: 'bg-coral' };

// استهلاك قاعدة البيانات: الحجم الكلي مقابل حد الباقة المجانية، وأكبر الجداول (عشان نعرف المستهلك الحقيقي).
export default function DbUsageCard() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, missing: false, total: null, tables: [] });

  useEffect(() => {
    let active = true;
    (async () => {
      const [size, tables] = await Promise.all([supabase.rpc('admin_database_size'), supabase.rpc('admin_table_sizes')]);
      if (!active) return;
      const error = size.error || tables.error;
      if (error) {
        const missing = error.code === 'PGRST202' || error.code === '42883';
        if (!missing) toast('تعذّر تحميل استهلاك قاعدة البيانات', 'error', error);
        setState({ loading: false, missing, total: null, tables: [] });
        return;
      }
      const total = Number(size.data) || 0;
      setState({ loading: false, missing: false, total, tables: topTables(tables.data, total) });
    })();
    return () => { active = false; };
  }, [toast]);

  const level = usageLevel(state.total);

  return (
    <div className="card p-6">
      <div className="flex items-center justify-between mb-1 gap-3 flex-wrap">
        <p className="font-messiri font-bold">استهلاك قاعدة البيانات</p>
        {state.total !== null && (
          <span className={`text-xs font-semibold ${level === 'full' ? 'text-coral-dark' : level === 'near' ? 'text-amber-dark' : 'text-muted'}`}>
            {formatBytes(state.total)} من {formatBytes(FREE_LIMIT_BYTES)} ({usagePct(state.total)}%)
          </span>
        )}
      </div>
      <p className="text-xs text-muted mb-4">حد الباقة المجانية. لو قرّب، شوف أكبر الجداول واحذف أو أرشف اللي مش محتاجه</p>

      {state.loading ? (
        <p className="text-sm text-muted">بيتحمّل...</p>
      ) : state.missing ? (
        <p className="text-sm text-muted">شغّل <span className="font-mono" dir="ltr">sql/supabase_admin_scale.sql</span> في Supabase عشان الكارت ده يشتغل.</p>
      ) : state.total === null ? (
        <p className="text-sm text-coral-dark">تعذّر تحميل البيانات</p>
      ) : (
        <>
          <div className="h-2 rounded-full bg-surface overflow-hidden mb-5" role="progressbar" aria-valuenow={usagePct(state.total)} aria-valuemin={0} aria-valuemax={100} aria-label="استهلاك قاعدة البيانات">
            <div className={`h-full rounded-full ${TONE[level]}`} style={{ width: `${usagePct(state.total)}%` }} />
          </div>
          <ul className="space-y-2">
            {state.tables.map((t) => (
              <li key={t.name} className="flex items-center gap-3 text-sm">
                <span className="w-40 shrink-0 truncate font-mono text-xs" dir="ltr" title={t.name}>{t.name}</span>
                <span className="flex-1 h-1.5 rounded-full bg-surface overflow-hidden">
                  <span className="block h-full rounded-full bg-ink/70" style={{ width: `${t.ofMax}%` }} />
                </span>
                <span className="w-24 shrink-0 text-left text-xs text-muted tabular-nums" dir="ltr">{formatBytes(t.bytes)} · {t.rows.toLocaleString('en-US')}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-muted mt-3">الرقم الثاني: عدد الصفوف التقريبي.</p>
        </>
      )}
    </div>
  );
}
