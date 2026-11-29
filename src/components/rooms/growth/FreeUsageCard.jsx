import { useEffect, useState } from 'react';
import { loadFreeUsage } from '../../../lib/roomsGrowthApi';
import { roomErrorText } from '../../../lib/rooms';

// الاستخدام المجاني الفعلي: طلاب في غرف مجانية دلوقتي (مقعد مستخدم من غير دفعة، في غرف بتتجمّع أو شغالة أو في سماح). ده مقياس التكلفة.
export default function FreeUsageCard() {
  const [state, setState] = useState({ loading: true, count: null, error: null });
  useEffect(() => {
    let active = true;
    loadFreeUsage().then((res) => { if (active) setState({ loading: false, count: res.count, error: res.error }); });
    return () => { active = false; };
  }, []);

  return (
    <div className="card p-5 mb-6 flex items-center justify-between gap-4 flex-wrap">
      <div>
        <p className="text-xs text-muted font-semibold">الاستخدام المجاني دلوقتي</p>
        <p className="text-xs text-muted mt-0.5">طلاب في غرف مجانية (تجربة أو مكافأة)</p>
      </div>
      <p className="font-messiri font-bold text-3xl" aria-live="polite">
        {state.loading ? '…' : state.error ? '—' : state.count}
      </p>
      {state.error && <p className="text-xs text-coral-dark w-full" role="alert" dir="auto">{roomErrorText(state.error, state.error.message)}</p>}
    </div>
  );
}
