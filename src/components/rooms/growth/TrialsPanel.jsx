import { useEffect, useMemo, useState } from 'react';
import { EmptyState, Spinner } from '../../UI';
import { fetchProfileMap, fetchRoomNames, personLabel } from '../../../lib/roomsApi';
import { loadTrials } from '../../../lib/roomsGrowthApi';
import { trialUsage } from '../../../lib/roomsGrowth';
import RoomsLoadError from '../RoomsLoadError';

// متابعة التجارب: كام فرصة استخدم كل طالب، وكام تجربة في كل غرفة. التجربة بتتعد وقت الانضمام.
// مفيش تحويل تلقائي لاشتراك؛ لو عايز تتابع التحويل قارن الطلاب دول بمدفوعات الغرف بعد كده.
export default function TrialsPanel({ refreshKey = 0 }) {
  const [state, setState] = useState({ loading: true, rows: [], names: {}, rooms: {}, truncated: false, error: null });

  const load = async () => {
    const res = await loadTrials();
    if (res.error) { setState({ loading: false, rows: [], names: {}, rooms: {}, truncated: false, error: res.error }); return; }
    const [people, rooms] = await Promise.all([fetchProfileMap(res.rows.map((r) => r.user_id)), fetchRoomNames(res.rows.map((r) => r.room_id))]);
    setState({ loading: false, rows: res.rows, names: people.map, rooms: rooms.map, truncated: !!res.truncated, error: null });
  };
  useEffect(() => { load(); }, [refreshKey]);

  const usage = useMemo(() => trialUsage(state.rows), [state.rows]);

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل استخدام التجارب" />;
  if (usage.total === 0) return <EmptyState icon="◇" title="مفيش حد استخدم فرصة تجربة لسه" />;

  return (
    <div className="space-y-5">
      <p className="text-sm">إجمالي الفرص المستخدمة: <b>{usage.total}</b>{state.truncated ? ' (آخر ٢٠٠٠ صف)' : ''}</p>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="card p-4">
          <p className="font-semibold text-sm mb-2">الفرص لكل طالب</p>
          <ul className="space-y-1 max-h-72 overflow-y-auto">
            {usage.students.map((s) => (
              <li key={s.userId} className="flex justify-between gap-2 text-sm bg-surface rounded-lg px-3 py-1.5"><bdi>{personLabel(state.names, s.userId)}</bdi><b>{s.count}</b></li>
            ))}
          </ul>
        </div>
        <div className="card p-4">
          <p className="font-semibold text-sm mb-2">التجارب لكل غرفة</p>
          <ul className="space-y-1 max-h-72 overflow-y-auto">
            {usage.rooms.map((r) => (
              <li key={r.roomId} className="flex justify-between gap-2 text-sm bg-surface rounded-lg px-3 py-1.5"><bdi>{state.rooms[r.roomId] || '—'}</bdi><b>{r.count}</b></li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
