import { useEffect, useMemo, useState } from 'react';
import { Spinner } from '../../UI';
import { loadPasses } from '../../../lib/roomsGrowthApi';
import { passStats } from '../../../lib/roomsGrowth';
import RoomsLoadError from '../RoomsLoadError';

// تذاكر مكافآت الانتظام: مصدّرة / مستخدمة / منتهية (من غير استخدام) / سارية
export default function PassesPanel() {
  const [state, setState] = useState({ loading: true, rows: [], truncated: false, error: null });
  const load = async () => {
    const res = await loadPasses();
    setState({ loading: false, rows: res.rows, truncated: !!res.truncated, error: res.error });
  };
  useEffect(() => { load(); }, []);

  const stats = useMemo(() => passStats(state.rows), [state.rows]);

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل التذاكر" />;

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold mb-3">تذاكر المكافآت</p>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        {[['مصدّرة', stats.issued], ['مستخدمة', stats.used], ['منتهية', stats.expired], ['سارية', stats.active]].map(([label, value]) => (
          <div key={label} className="bg-surface rounded-xl p-3"><dt className="text-[11px] text-muted font-semibold">{label}</dt><dd className="font-bold text-lg">{value}</dd></div>
        ))}
      </dl>
      {state.truncated && <p className="text-xs text-muted mt-2">بنعرض آخر ٢٠٠٠ تذكرة بس.</p>}
      <p className="text-[11px] text-muted mt-3">مقاعد المكافآت لكل غرفة بتتحدد من تاب «النشاط» جوه الغرفة، ومن حقل «مقاعد المكافآت» وقت إنشاء الغرفة العامة.</p>
    </div>
  );
}
