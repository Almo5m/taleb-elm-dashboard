import { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { useToast } from '../UI';
import { isMissingRelation } from '../../lib/clientErrors';
import { fetchProfileMap, personLabel } from '../../lib/roomsApi';
import { formatCairoDateTime, groupAttempts } from '../../lib/rooms';

const SAMPLE = 500;

// مراقبة: مين بيحاول أكواد غلط كتير (آخر 500 محاولة). مفيد لو حد بيخمّن الأكواد.
export default function CodeAttemptsCard() {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, missing: false, rows: [], names: {} });

  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error } = await supabase.from('room_code_attempts').select('*').order('created_at', { ascending: false }).limit(SAMPLE);
      if (!active) return;
      if (error) {
        if (isMissingRelation(error)) { setState({ loading: false, missing: true, rows: [], names: {} }); return; }
        toast('تعذّر تحميل محاولات الأكواد', 'error', error);
        setState({ loading: false, missing: false, rows: [], names: {} });
        return;
      }
      const grouped = groupAttempts(data || []).slice(0, 15);
      const { map } = await fetchProfileMap(grouped.map((g) => g.userId));
      if (active) setState({ loading: false, missing: false, rows: grouped, names: map });
    })();
    return () => { active = false; };
  }, [toast]);

  if (state.missing) return null;

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold mb-1">محاولات الأكواد</p>
      <p className="text-xs text-muted mb-3">الطلاب الأكتر محاولات في آخر {SAMPLE} محاولة مسجّلة.</p>
      {state.loading ? (
        <p className="text-sm text-muted">جارِ التحميل...</p>
      ) : state.rows.length === 0 ? (
        <p className="text-sm text-muted">مفيش محاولات مسجّلة.</p>
      ) : (
        <ul className="divide-y divide-surface-line">
          {state.rows.map((r) => (
            <li key={r.userId} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 truncate font-semibold">{personLabel(state.names, r.userId)}</span>
              <span className="text-xs text-muted shrink-0">{r.count} محاولة · آخرها {formatCairoDateTime(r.last)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
