import { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { CURRICULUM_RPC, CURRICULUM_RPC_PARAM, buildStudentPreview, previewErrorText } from '../../lib/studentPreview';

// «شوف زي الطالب»: بينادي نفس دالة التطبيق (get_catalog_curriculum_v2) ويعرض اللي هيشوفه الطالب بالظبط (المخفي مش بيظهر).
export default function StudentPreview({ subjectId, onClose }) {
  const [state, setState] = useState({ loading: true, error: '', view: null });

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data, error } = await supabase.rpc(CURRICULUM_RPC, { [CURRICULUM_RPC_PARAM]: subjectId });
      if (!alive) return;
      if (error) return setState({ loading: false, error: previewErrorText(error), view: null });
      const view = buildStudentPreview(data);
      setState(view ? { loading: false, error: '', view } : { loading: false, error: 'رد المعاينة جه بشكل مش متوقع', view: null });
    })();
    return () => { alive = false; };
  }, [subjectId]);

  const { loading, error, view } = state;
  return (
    <div className="card !p-4 mb-3 border border-forest/30" role="region" aria-label="معاينة الطالب">
      <div className="flex items-center gap-2 mb-2">
        <p className="font-messiri font-bold">المنهج زي ما الطالب شايفه</p>
        {view && <span className="text-xs text-muted">{view.counts.branches ? `${view.counts.branches} فرع · ` : ''}{view.counts.units} وحدة · {view.counts.lessons} درس</span>}
        <button onClick={onClose} className="btn-ghost !px-3 !py-1 text-xs mr-auto">إغلاق</button>
      </div>
      {loading && <p className="text-sm text-muted">بنجيب المعاينة…</p>}
      {error && <p className="text-sm text-coral-dark" role="alert">{error}</p>}
      {view && !view.rows.length && <p className="text-sm text-muted">مفيش حاجة ظاهرة للطالب في المادة دي لسه.</p>}
      {view && view.rows.length > 0 && (
        <ul className="text-sm space-y-1 max-h-96 overflow-y-auto">
          {view.rows.map((r, i) => (
            <li key={`${r.kind}-${r.id}-${i}`} style={{ paddingInlineStart: `${r.depth * 1.25}rem` }} className={r.kind === 'lesson' ? 'text-muted' : 'font-bold'}>
              {r.kind === 'lesson' ? '• ' : ''}{r.title}{r.term && r.kind !== 'lesson' ? <span className="text-xs text-muted font-normal"> · ترم {r.term}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
