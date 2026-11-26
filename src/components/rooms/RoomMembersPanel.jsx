import { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { EmptyState, Spinner, useToast } from '../UI';
import { fetchProfileMap, personLabel } from '../../lib/roomsApi';
import { formatCairoDateTime, memberRoleLabel, memberStatusLabel, normalizeMember } from '../../lib/rooms';

// أعضاء الغرفة: الاسم، الدور، الحالة، تاريخ الانضمام
export default function RoomMembersPanel({ roomId }) {
  const toast = useToast();
  const [state, setState] = useState({ loading: true, rows: [], people: {} });

  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error } = await supabase.from('room_members').select('*').eq('room_id', roomId);
      if (!active) return;
      if (error) { toast('تعذّر تحميل أعضاء الغرفة', 'error', error); setState({ loading: false, rows: [], people: {} }); return; }
      const rows = (data || []).map(normalizeMember).sort((a, b) => String(a.joinedAt).localeCompare(String(b.joinedAt)));
      const { map, error: nameError } = await fetchProfileMap(rows.map((r) => r.userId));
      if (nameError) toast('تعذّر تحميل أسماء الأعضاء', 'error', nameError);
      if (active) setState({ loading: false, rows, people: map });
    })();
    return () => { active = false; };
  }, [roomId, toast]);

  if (state.loading) return <Spinner />;
  if (state.rows.length === 0) return <EmptyState icon="◇" title="مفيش أعضاء في الغرفة دي" />;

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[480px]">
        <thead>
          <tr className="text-right text-xs text-muted border-b border-surface-line">
            <th className="py-2 px-2 font-semibold">الاسم</th>
            <th className="py-2 px-2 font-semibold">الدور</th>
            <th className="py-2 px-2 font-semibold">الحالة</th>
            <th className="py-2 px-2 font-semibold">تاريخ الانضمام</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-surface-line">
          {state.rows.map((m) => (
            <tr key={m.id}>
              <td className="py-2 px-2 font-semibold">{personLabel(state.people, m.userId)}</td>
              <td className="py-2 px-2">{memberRoleLabel(m.role)}</td>
              <td className="py-2 px-2">{memberStatusLabel(m.status)}</td>
              <td className="py-2 px-2 text-xs whitespace-nowrap">{formatCairoDateTime(m.joinedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
