import { statusInfo } from '../../lib/rooms';

// حالة الغرفة: نقطة بلون مميز لكل حالة + اسمها بالعربي
export default function RoomStatusBadge({ status }) {
  const info = statusInfo(status);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-inktext whitespace-nowrap">
      <span className={`w-2.5 h-2.5 rounded-full ${info.dot}`} aria-hidden="true" />
      {info.label}
    </span>
  );
}
