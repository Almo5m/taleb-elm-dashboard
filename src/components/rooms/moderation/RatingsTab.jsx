import { useEffect, useMemo, useState } from 'react';
import { EmptyState, Spinner } from '../../UI';
import { loadRatingsSummary } from '../../../lib/roomsEngagementApi';
import { ROOM_KINDS, kindLabel } from '../../../lib/rooms';
import {
  MIN_RATINGS_FOR_RANKING, filterRatingsByKind, formatAvg, needsImprovementRooms, topRatedRooms,
} from '../../../lib/roomsEngagement';
import RoomsLoadError from '../RoomsLoadError';

const VIEWS = [
  { key: 'all', label: 'كل الغرف' },
  { key: 'top', label: 'الأكثر نجاحًا' },
  { key: 'improve', label: 'محتاجة تحسين' },
];

// تقييمات الغرف: للإدارة بس. مفيش تعليقات نصية ولا أسماء طلاب (الأرقام المتوسطة بس).
export default function RatingsTab() {
  const [state, setState] = useState({ loading: true, rows: [], error: null });
  const [kind, setKind] = useState('all');
  const [view, setView] = useState('all');

  const load = async () => {
    const { rows, error } = await loadRatingsSummary();
    setState({ loading: false, rows, error });
  };
  useEffect(() => { load(); }, []);

  const rows = useMemo(() => {
    const byKind = filterRatingsByKind(state.rows, kind);
    return view === 'top' ? topRatedRooms(byKind) : view === 'improve' ? needsImprovementRooms(byKind) : byKind;
  }, [state.rows, kind, view]);

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل التقييمات" />;

  return (
    <div>
      <div className="flex gap-2 mb-2 flex-wrap items-center">
        <div className="flex gap-2 flex-wrap" role="group" aria-label="عرض التقييمات">
          {VIEWS.map((v) => (
            <button key={v.key} type="button" aria-pressed={view === v.key} onClick={() => setView(v.key)}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${view === v.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
              {v.label}
            </button>
          ))}
        </div>
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="input-field !w-auto text-sm" aria-label="النوع">
          <option value="all">كل الأنواع</option>
          {ROOM_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
      </div>
      {view !== 'all' && <p className="text-xs text-muted mb-3">بنعرض الغرف اللي ليها {MIN_RATINGS_FOR_RANKING} تقييمات أو أكتر بس، عشان تقييم واحد ميضللش.</p>}

      {rows.length === 0 ? (
        <EmptyState icon="★" title="مفيش تقييمات للعرض" />
      ) : (
        <div className="card overflow-x-auto mt-3">
          <table className="w-full text-sm min-w-[720px]">
            <thead>
              <tr className="text-right text-xs text-muted border-b border-surface-line">
                {['الغرفة', 'النوع', 'عدد التقييمات', 'الفايدة', 'تنظيم صاحب الغرفة', 'جودة المحتوى', 'التقييم العام'].map((h) => <th key={h} className="py-2.5 px-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-line">
              {rows.map((r) => (
                <tr key={r.roomId}>
                  <td className="py-2.5 px-3 font-semibold"><bdi>{r.name || '—'}</bdi></td>
                  <td className="py-2.5 px-3">{kindLabel(r.kind)}</td>
                  <td className="py-2.5 px-3">{r.count}</td>
                  <td className="py-2.5 px-3">{formatAvg(r.usefulness)}</td>
                  <td className="py-2.5 px-3">{formatAvg(r.ownerOrganization)}</td>
                  <td className="py-2.5 px-3">{formatAvg(r.contentQuality)}</td>
                  <td className="py-2.5 px-3 font-bold">{formatAvg(r.overall)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
