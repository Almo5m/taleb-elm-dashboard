import { roomErrorText } from '../../lib/rooms';

// فشل تحميل بيانات الغرف: بنعرض رسالة السيرفر (أو الـhint لو الاستدعاء مش مطابق) وزرار إعادة المحاولة
export default function RoomsLoadError({ error, onRetry, title = 'تعذّر تحميل البيانات' }) {
  return (
    <div className="card p-6 max-w-xl" role="alert">
      <p className="font-messiri font-bold mb-1">{title}</p>
      <p className="text-sm text-muted mb-3" dir="auto">{roomErrorText(error, error?.message || 'خطأ غير معروف')}</p>
      {onRetry && <button type="button" onClick={onRetry} className="btn-ghost text-sm">إعادة المحاولة</button>}
    </div>
  );
}
