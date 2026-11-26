import { CopyButton } from '../UI';
import { formatInviteCode } from '../../lib/rooms';

// أكواد الدعوة بشكل كبير مع نسخ كل كود ونسخ الكل (للإرسال على واتساب)
export default function InviteCodesList({ codes, title = 'الأكواد اللي اتصدرت', onClose }) {
  if (!codes.length) return null;
  const formatted = codes.map(formatInviteCode);
  return (
    <div className="card p-5 mb-5 border-forest/40" role="status">
      <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
        <div>
          <p className="font-messiri font-bold">{title}</p>
          <p className="text-xs text-muted mt-0.5">ابعتها للطالب. بتفضل متاحة بعد كده في تاب الأكواد جوه الغرفة.</p>
        </div>
        <div className="flex gap-2">
          <CopyButton text={formatted.join('\n')} label="نسخ الكل" className="btn-primary !px-3 !py-1.5 text-xs" />
          {onClose && <button type="button" onClick={onClose} className="btn-ghost !px-3 !py-1.5 text-xs">إخفاء</button>}
        </div>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {formatted.map((code) => (
          <li key={code} className="flex items-center justify-between gap-3 bg-surface rounded-xl px-4 py-3">
            <span className="font-mono text-xl font-bold tracking-widest" dir="ltr">{code}</span>
            <CopyButton text={code} />
          </li>
        ))}
      </ul>
    </div>
  );
}
