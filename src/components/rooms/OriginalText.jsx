import { useState } from 'react';
import { fetchMessageOriginal } from '../../lib/roomsApi';
import { formatCairoDateTime } from '../../lib/rooms';

// «النص الأصلي» لرسالة اتعدّلت: بيتجاب لما الأدمن يطلبه (جدول room_message_edits للأدمن بس).
export default function OriginalText({ messageId }) {
  const [state, setState] = useState({ status: 'idle', original: null, at: null });

  const show = async () => {
    setState({ status: 'loading', original: null, at: null });
    const { original, at, error } = await fetchMessageOriginal(messageId);
    if (error) { setState({ status: error.code === '42P01' ? 'missing' : 'error', original: null, at: null }); return; }
    setState({ status: 'done', original, at });
  };

  if (state.status === 'idle') return <button type="button" onClick={show} className="text-[11px] font-semibold text-muted hover:text-inktext underline">النص الأصلي</button>;
  if (state.status === 'loading') return <span className="text-[11px] text-muted">بيتحمّل…</span>;
  if (state.status === 'missing') return <span className="text-[11px] text-coral-dark">شغّل supabase_rooms_chat_edit.sql الأول</span>;
  if (state.status === 'error') return <button type="button" onClick={show} className="text-[11px] text-coral-dark underline">تعذّر التحميل، جرّب تاني</button>;
  return (
    <div className="mt-1 rounded-lg border border-dashed border-surface-line bg-white px-3 py-2">
      <p className="text-[11px] text-muted">النص الأصلي قبل أول تعديل{state.at ? ` (${formatCairoDateTime(state.at)})` : ''}</p>
      {state.original === null ? <p className="text-xs text-muted">مش متاح.</p> : <p className="text-sm whitespace-pre-wrap break-words" dir="auto">{state.original}</p>}
    </div>
  );
}
