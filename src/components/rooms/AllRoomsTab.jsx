import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EmptyState, Spinner, useToast } from '../UI';
import { formatEgp } from '../../lib/aiPlans';
import { loadRoomsOverview } from '../../lib/roomsApi';
import { ROOM_KINDS, ROOM_STATUSES, categoryLabel, filterRooms, formatCairoDateTime, isMissingFunction, kindLabel } from '../../lib/rooms';
import RoomDetail from './RoomDetail';
import RoomStatusBadge from './RoomStatusBadge';
import RoomsSetupNotice from './RoomsSetupNotice';

// كل الغرف من admin_rooms_overview بفلتر الحالة والنوع. الغرفة المفتوحة في الرابط (?room=) عشان تتشارك.
export default function AllRoomsTab() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [state, setState] = useState({ loading: true, rooms: [], missing: false });
  const [filters, setFilters] = useState({ status: 'all', kind: 'all', query: '' });

  const load = useCallback(async () => {
    const { rooms, error } = await loadRoomsOverview();
    if (error) {
      const missing = isMissingFunction(error);
      if (!missing) toast('تعذّر تحميل الغرف', 'error', error);
      setState({ loading: false, rooms: [], missing });
      return;
    }
    setState({ loading: false, rooms, missing: false });
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const openId = params.get('room');
  const open = (id) => { const next = new URLSearchParams(params); if (id) next.set('room', id); else next.delete('room'); setParams(next, { replace: true }); };
  const visible = useMemo(() => filterRooms(state.rooms, filters), [state.rooms, filters]);
  const selected = state.rooms.find((r) => String(r.id) === openId);

  if (state.loading) return <Spinner />;
  if (state.missing) return <RoomsSetupNotice />;
  if (selected) return <RoomDetail room={selected} onBack={() => open(null)} onChanged={load} />;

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
          <table className="w-full text-sm min-w-[860px]">
            <thead>
              <tr className="text-right text-xs text-muted border-b border-surface-line">
                {['الاسم', 'النوع', 'الحالة', 'الفئة', 'السعة', 'نشطين', 'مقاعد مدفوعة', 'السعر', 'صاحب الغرفة', 'النهاية'].map((h) => <th key={h} className="py-2.5 px-3 font-semibold">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-line">
              {visible.map((r) => (
                <tr key={r.id} onClick={() => open(r.id)} className="cursor-pointer hover:bg-surface transition">
                  <td className="py-2.5 px-3 font-semibold">
                    <button type="button" onClick={(e) => { e.stopPropagation(); open(r.id); }} className="text-right hover:underline" dir="auto">{r.name || 'من غير اسم'}</button>
                  </td>
                  <td className="py-2.5 px-3">{kindLabel(r.kind)}</td>
                  <td className="py-2.5 px-3"><RoomStatusBadge status={r.status} /></td>
                  <td className="py-2.5 px-3">{categoryLabel(r.category)}</td>
                  <td className="py-2.5 px-3">{r.capacity ?? '—'}</td>
                  <td className="py-2.5 px-3">{r.activeMembers ?? '—'}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">{r.paidSeats ?? '—'} / {r.totalSeats ?? '—'}</td>
                  <td className="py-2.5 px-3 whitespace-nowrap">{r.price === null ? '—' : formatEgp(r.price)}</td>
                  <td className="py-2.5 px-3">{r.ownerName || '—'}</td>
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
