import { paymentOutcomeLines } from '../../lib/rooms';
import InviteCodesList from './InviteCodesList';

// نتيجة تأكيد الدفع: إيه اللي حصل للمقاعد (دخول الطالب / مقعد صاحب الغرفة / أكواد) والأكواد لو اتصدرت
export default function PaymentOutcome({ result, onClose }) {
  return (
    <div className="mb-5">
      <div className="card p-5 border-forest/40 mb-3" role="status">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-messiri font-bold mb-1">اتأكد الدفع</p>
            <ul className="text-sm space-y-0.5">
              {paymentOutcomeLines(result).map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
          <button type="button" onClick={onClose} className="btn-ghost !px-3 !py-1.5 text-xs shrink-0">إخفاء</button>
        </div>
      </div>
      <InviteCodesList codes={result.codes} />
    </div>
  );
}
