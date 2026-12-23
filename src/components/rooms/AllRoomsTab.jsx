import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, Spinner } from '../UI';
import { formatEgp } from '../../lib/aiPlans';
import { loadCompletions, loadRoomsOverview } from '../../lib/roomsApi';
import { MANAGEABLE_STATUSES, completionLabel } from '../../lib/roomsContent';
import { ROOM_KINDS, ROOM_STATUSES, audienceLabel, filterRooms, formatCairoDateTime, kindLabel } from '../../lib/rooms';
import RoomDetail from './RoomDetail';
import { safeCoverUrl } from '../../lib/roomsHall';
import RoomStatusBadge from './RoomStatusBadge';
import RoomsLoadError from './RoomsLoadError';

// كل الغرف من admin_rooms_overview بفلتر الحالة والنوع. الغرفة المفتوحة في الرابط (?room=) عشان تتشارك.
export default function AllRoomsTab() {
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState({ loading: true, rooms: [], error: null });
  const [filters, setFilters] = useState({ status: 'all', kind: 'all', query: '' });
  // نسبة الإنجاز: { roomId: رقم | null }. المفتاح الغايب = لسه بيتحمّل
  const [completions, setCompletions] = useState({});

  const load = useCallback(async () => {
    const { rooms, error } = await loadRoomsOverview();
    if (error) { setState({ loading: false, rooms: [], error }); return; }
    setState({ loading: false, rooms, error: null });
  }, []);

  useEffect(() => { load(); }, [load]);

  // get_room_overview بياخد غرفة واحدة، فبنجيب النسب على دفعات بعد ما الجدول يظهر (الغرف اللي المهام بتتدار فيها بس)
  useEffect(() => {
    let cancelled = false;
    const ids = state.rooms.filter((r) => MANAGEABLE_STATUSES.includes(r.status)).map((r) => r.id).slice(0, 100);
    setCompletions({});
    if (ids.length) loadCompletions(ids, (batch) => setCompletions((prev) => ({ ...prev, ...batch })), () => cancelled);
    return () => { cancelled = true; };
  }, [state.rooms]);

  const withCompletion = (r) => ({ ...r, completion: r.id in completions ? completions[r.id].completion : null });

  const openId = params.get('room');
  const open = (id) => { const next = new URLSearchParams(params); if (id) next.set('room', id); else next.delete('room'); setParams(next, { replace: true }); };
  const visible = useMemo(() => filterRooms(state.rooms, filters), [state.rooms, filters]);
  const selected = state.rooms.find((r) => String(r.id) === openId);

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل الغرف" />;
  if (selected) return <RoomDetail room={withCompletion(selected)} onBack={() => open(null)} onChanged={load} />;

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-4">
        <input value={filters.query} onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))} placeholder="ابحث باسم الغرفة" aria-label="بحث باسم الغرفة" className="input-field sm:w-64" dir="auto" />
        <select value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} className="input-field sm:w-48" aria-label="الحالة">
          <option value="all">كل الحالات</option>
          {ROOM_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </select>
        <select value={filters.kind} onChange={(e) => setFilters((f) => ({ ...f, kind: e.target.value }))} className="input-field sm:w-40" aria-label="النوع">
          <option value="all">كل الأنواع</option>
          {ROOM_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
      </div>

      {visible.length === 0 ? (
        <EmptyState icon="◇" title={state.rooms.length ? 'مفيش غرف بالفلتر ده' : 'مفيش غرف لسه'} hint={state.rooms.length ? undefined : 'أنشئ غرفة عامة أو اقبل طلب غرفة خاصة.'} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm min-w-[1180px]">
            <thead>
              <tr className="text-right text-xs text-muted border-b border-surface-line">
                {['الاسم', 'النوع', 'الحالة', 'الفئة', 'السعة', 'نشطين', 'مقاعد مدفوعة', 'سعر المقعد', 'الإجمالي', 'الإنجاز', 'تحدي شغّال', 'تركيز لايف', 'صاحب الغرفة', 'النهاية'].map((h) => <th key={h} className="py-2.5 px-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-line">
              {visible.map((r) => (
                <tr key={r.id} onClick={() => open(r.id)} className="cursor-pointer hover:bg-surface transition">
                  <td className="py-2.5 px-3 font-semibold">
                    <div className="flex items-center gap-2">
                      {safeCoverUrl(r.coverUrl) && <img src={safeCoverUrl(r.coverUrl)} alt="" loading="lazy" className="w-8 h-8 rounded-lg object-cover shrink-0" />}
                      <button type="button" onClick={(e) => { e.stopPropagation(); open(r.id); }} className="text-right hover:underline" dir="auto">{r.name || 'من غير اسم'}</button>
                      {r.hallEnabled === false && <span className="text-[10px] font-semibold text-coral-dark bg-coral/10 rounded-full px-2 py-0.5 shrink-0">الصالة مقفولة</span>}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">{kindLabel(r.kind)}</td>
                  <td className="py-2.5 px-3"><RoomStatusBadge status={r.status} /></td>
                  <td className="py-2.5 px-3">{audienceLabel(r.audience)}</td>
                  <td className="py-2.5 px-3">{r.capacity ?? '—'}</td>
                  <td className="py-2.5 px-3">{r.activeMembers ?? '—'}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">{r.paidSeats ?? '—'} من {r.totalSeats ?? '—'}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">{r.seatPrice === null ? '—' : formatEgp(r.seatPrice)}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">{r.price === null ? '—' : formatEgp(r.price)}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">{MANAGEABLE_STATUSES.includes(r.status) && !(r.id in completions) ? '…' : completionLabel(completions[r.id]?.completion ?? null)}</td>
                  <td className="py-2.5 px-3 max-w-[200px]">{completions[r.id]?.activeChallenge ? <span className="text-xs"><bdi>{completions[r.id].activeChallenge.title}</bdi> ({completions[r.id].activeChallenge.total}/{completions[r.id].activeChallenge.target})</span> : '—'}</td>
                  <td className="py-2.5 px-3 text-center">{completions[r.id]?.focusLive ? <span className="inline-flex items-center gap-1 text-xs font-semibold text-forest-dark"><span className="w-2 h-2 rounded-full bg-emerald-600" aria-hidden="true" />لايف</span> : '—'}</td>
                  <td className="py-2.5 px-3"><bdi>{r.ownerName || '—'}</bdi></td>
                  <td className="py-2.5 px-3 text-xs whitespace-nowrap">{formatCairoDateTime(r.endsAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
