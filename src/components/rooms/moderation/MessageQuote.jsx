import { formatCairoDateTime } from '../../../lib/rooms';
import { MESSAGE_STATE_LABELS, messageState } from '../../../lib/roomsModeration';
import OriginalText from '../OriginalText';

// الرسالة الأصلية (حتى لو مخفية أو محذوفة: الأدمن بيقراها)
export default function MessageQuote({ message, authorName }) {
  if (!message) return <p className="text-xs text-muted bg-surface rounded-lg px-3 py-2">الرسالة اتمسحت نهائيًا (تنضيف قديم) ومش موجودة.</p>;
  const state = messageState(message);
  return (
    <div className="bg-surface rounded-lg px-3 py-2">
      <p className="text-[11px] text-muted mb-0.5">
        {authorName ? <bdi>{authorName}</bdi> : null}{authorName ? ' · ' : ''}{formatCairoDateTime(message.created_at)}
        {state !== 'visible' ? ` · ${MESSAGE_STATE_LABELS[state]}` : ''}
        {message.kind === 'announcement' ? ' · إعلان' : ''}
      </p>
      <p className="text-sm whitespace-pre-wrap break-words" dir="auto">{message.body}</p>
      {message.edited_at && (
        <div className="mt-1">
          <span className="text-[11px] text-muted">معدّلة {formatCairoDateTime(message.edited_at)} · </span>
          <OriginalText messageId={message.id} />
        </div>
      )}
    </div>
  );
}
