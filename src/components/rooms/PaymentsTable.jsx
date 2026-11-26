import { formatEgp } from '../../lib/aiPlans';
import { formatCairoDateTime, providerLabel } from '../../lib/rooms';
import { personLabel } from '../../lib/roomsApi';

// جدول المدفوعات (سجل التأكيدات). roomNames = { roomId: اسم } لعمود الغرفة، ولو فاضي العمود بيتشال.
export default function PaymentsTable({ rows, people, roomNames }) {
  const showRoom = !!roomNames;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[640px]">
        <thead>
          <tr className="text-right text-xs text-muted border-b border-surface-line">
            <th className="py-2 px-2 font-semibold">التاريخ</th>
            {showRoom && <th className="py-2 px-2 font-semibold">الغرفة</th>}
            <th className="py-2 px-2 font-semibold">الدافع</th>
            <th className="py-2 px-2 font-semibold">المبلغ</th>
            <th className="py-2 px-2 font-semibold">المقاعد</th>
            <th className="py-2 px-2 font-semibold">المرجع</th>
            <th className="py-2 px-2 font-semibold">أكّده</th>
            <th className="py-2 px-2 font-semibold">الوسيلة</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-surface-line">
          {rows.map((p) => (
            <tr key={p.id ?? `${p.roomId}-${p.confirmedAt}-${p.payerId}`} className="align-top">
              <td className="py-2 px-2 whitespace-nowrap text-xs">{formatCairoDateTime(p.confirmedAt)}</td>
              {showRoom && <td className="py-2 px-2"><bdi>{roomNames[p.roomId] || '—'}</bdi></td>}
              <td className="py-2 px-2">{personLabel(people, p.payerId)}</td>
              <td className="py-2 px-2 font-semibold whitespace-nowrap">{formatEgp(p.amount)}</td>
              <td className="py-2 px-2">{p.seats ?? '—'}</td>
              <td className="py-2 px-2 font-mono text-xs" dir="ltr">{p.reference || '—'}</td>
              <td className="py-2 px-2">{personLabel(people, p.confirmedBy)}</td>
              <td className="py-2 px-2 text-xs">{providerLabel(p.provider)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
