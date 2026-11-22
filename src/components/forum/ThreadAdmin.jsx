import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { useToast, useConfirm } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { KINDS, canClearBest, kindChangeErrorMessage, kindMeta, kindOf, planKindChange } from '../../lib/forumKinds';

// أدوات الأدمن على منشور واحد: تغيير النوع (لو حد نشر سؤال كنقاش بالغلط) وإلغاء "أفضل إجابة".
// السيرفر هو اللي بيفرض القواعد، واللوحة بتمنع الغلط قبلها برسائل مفهومة.
export default function ThreadAdmin({ thread, onChanged }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const current = kindOf(thread);
  const [kind, setKind] = useState(current);
  const [subject, setSubject] = useState(thread.subject_name || '');
  const [subjects, setSubjects] = useState(null);
  const [busy, setBusy] = useState(false);

  // المواد المتاحة لسؤال المنهج: مواد صف المنشور، ولو مفيش نرجع لكل الأسماء
  useEffect(() => {
    if (kind !== 'curriculum' || subjects !== null) return;
    let active = true;
    (async () => {
      const { data, error } = await supabase.from('catalog_subjects').select('subject_name, grade').order('subject_name');
      if (!active) return;
      if (error) { setSubjects([]); return; }
      const sameGrade = (data || []).filter((s) => s.grade === thread.grade);
      const names = [...new Set((sameGrade.length ? sameGrade : data || []).map((s) => s.subject_name))];
      if (thread.subject_name && !names.includes(thread.subject_name)) names.unshift(thread.subject_name);
      setSubjects(names);
    })();
    return () => { active = false; };
  }, [kind, subjects, thread.grade, thread.subject_name]);

  const plan = useMemo(() => planKindChange(thread, kind, subject), [thread, kind, subject]);
  const audit = (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'forum_thread', targetId: thread.id, details });

  const saveKind = async () => {
    if (plan.error) { toast(plan.error, 'error'); return; }
    if (plan.clearsSolved) {
      const ok = await confirm('المنشور ده محلول (فيه أفضل إجابة). تغيير نوعه لنقاش أو نصيحة هيشيل أفضل إجابة لأنها للأسئلة بس. تكمّل؟', { confirmLabel: 'غيّر النوع' });
      if (!ok) return;
    }
    setBusy(true);
    const { data, error } = await supabase.from('forum_threads').update(plan.patch).eq('id', thread.id).select();
    setBusy(false);
    if (error) { toast(kindChangeErrorMessage(error) || 'تعذّر تغيير النوع', 'error', kindChangeErrorMessage(error) ? undefined : error); return; }
    if (!data?.length) { toast('النوع ماتغيّرش (الصلاحية رفضت). حدّث الصفحة وجرّب تاني', 'error'); return; }
    audit('forum_kind_change', `تغيير نوع منشور "${thread.title}": ${kindMeta(current).label} ← ${kindMeta(kind).label}${plan.patch.subject_name ? ` (${plan.patch.subject_name})` : ''}${plan.clearsSolved ? ' (اتشالت أفضل إجابة)' : ''}`);
    toast('اتغيّر نوع المنشور');
    onChanged(data[0]);
  };

  const clearBest = async () => {
    const ok = await confirm('هتلغي أفضل إجابة على السؤال ده. صاحب السؤال يقدر يختار تاني من التطبيق. تكمّل؟', { confirmLabel: 'ألغِ أفضل إجابة' });
    if (!ok) return;
    setBusy(true);
    const { data, error } = await supabase.from('forum_threads').update({ solved_reply_id: null }).eq('id', thread.id).select();
    setBusy(false);
    if (error) { toast('تعذّر إلغاء أفضل إجابة', 'error', error); return; }
    if (!data?.length) { toast('ماتلغاش (الصلاحية رفضت). حدّث الصفحة وجرّب تاني', 'error'); return; }
    audit('forum_unsolve', `إلغاء أفضل إجابة على "${thread.title}"`);
    toast('اتلغت أفضل إجابة');
    onChanged(data[0]);
  };

  return (
    <div className="bg-white border border-surface-line rounded-xl p-3 mb-2">
      <div className="flex flex-wrap items-end gap-2">
        <div>
          <label className="text-[11px] text-muted font-semibold block mb-1" htmlFor={`kind-${thread.id}`}>نوع المنشور</label>
          <select id={`kind-${thread.id}`} value={kind} onChange={(e) => setKind(e.target.value)} className="input-field !py-1.5 text-sm w-auto" disabled={busy}>
            {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
          </select>
        </div>
        {kind === 'curriculum' && (
          <div className="min-w-[10rem]">
            <label className="text-[11px] text-muted font-semibold block mb-1" htmlFor={`subject-${thread.id}`}>المادة (إجبارية لسؤال المنهج)</label>
            <select id={`subject-${thread.id}`} value={subject} onChange={(e) => setSubject(e.target.value)} className="input-field !py-1.5 text-sm w-auto max-w-full" disabled={busy || subjects === null}>
              <option value="">{subjects === null ? 'بيتحمّل...' : 'اختار المادة'}</option>
              {(subjects || []).map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        )}
        <button type="button" onClick={saveKind} disabled={busy || !!plan.error && plan.error === 'ده نفس النوع الحالي'} className="btn-primary !px-3 !py-1.5 text-xs">
          حفظ النوع
        </button>
        {canClearBest(thread) && (
          <button type="button" onClick={clearBest} disabled={busy} className="btn-ghost !px-3 !py-1.5 text-xs mr-auto">إلغاء أفضل إجابة</button>
        )}
      </div>
    </div>
  );
}
