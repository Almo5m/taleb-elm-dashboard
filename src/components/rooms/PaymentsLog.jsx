import { useCallback, useEffect, useState } from 'react';
import { EmptyState, Spinner, useToast } from '../UI';
import { isMissingRelation } from '../../lib/clientErrors';
import { loadPayments } from '../../lib/roomsApi';
import PaymentsTable from './PaymentsTable';

// سجل المدفوعات (الأحدث الأول) لكل الغرف أو لغرفة واحدة، بيتحمّل ٥٠ في المرة.
export default function PaymentsLog({ roomId = null, roomNames = null, refreshKey = 0 }) {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, rows: [], people: {}, hasMore: false, missing: false });
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true }));
    const res = await loadPayments({ roomId });
    if (res.error) {
      if (!isMissingRelation(res.error)) toast('تعذّر تحميل سجل المدفوعات', 'error', res.error);
      setState({ loading: false, rows: [], people: {}, hasMore: false, missing: isMissingRelation(res.error) });
      return;
    }
    setState({ loading: false, rows: res.rows, people: res.people, hasMore: res.hasMore, missing: false });
  }, [roomId, toast]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const more = async () => {
    setLoadingMore(true);
    const res = await loadPayments({ roomId, from: state.rows.length });
    setLoadingMore(false);
    if (res.error) { toast('تعذّر تحميل المزيد', 'error', res.error); return; }
    setState((prev) => ({ ...prev, rows: [...prev.rows, ...res.rows], people: { ...prev.people, ...res.people }, hasMore: res.hasMore }));
  };

  if (state.loading) return <Spinner />;
  if (state.missing) return null;
  if (state.rows.length === 0) return <EmptyState icon="◇" title="مفيش مدفوعات متأكدة لسه" />;

  return (
    <div>
      <PaymentsTable rows={state.rows} people={state.people} roomNames={roomNames} />
      {state.hasMore && (
        <div className="text-center mt-4">
          <button type="button" onClick={more} disabled={loadingMore} className="btn-ghost text-sm">{loadingMore ? 'جارِ التحميل...' : 'تحميل المزيد'}</button>
        </div>
      )}
    </div>
  );
}
