import { useEffect, useState } from 'react';
import { supabase } from '../supabaseClient';
import { useToast, useConfirm } from './UI';
import { exportToCsv } from '../lib/csv';
import { fetchAll } from '../lib/fetchAll';
import { AUDIT_LIMIT, ARCHIVE_COLUMNS, archiveFileName, auditStatus, toArchiveRows } from '../lib/auditArchive';

const HEAD = { count: 'exact', head: true };
const fmt = (n) => Number(n).toLocaleString('en-US');

// أرشفة سجل النشاط: عدّاد وتنبيه عند ١٠٠٠٠ سجل، تصدير كامل بملف اسمه واضح، وبعده تصفير (بعد تأكيد).
// القطع بيتم بأحدث created_at وقت التصدير (وقت السيرفر)، فأي سجل يتكتب أثناء التصدير بيفضل.
export default function AuditArchiveCard({ labelOf, onPurged, refreshKey = 0 }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [count, setCount] = useState(null);
  const [busy, setBusy] = useState(null); // 'export' | 'purge'
  const [archived, setArchived] = useState(null); // { cutoff, count, fileName }

  const loadCount = async () => {
    const { count: c, error } = await supabase.from('admin_audit_log').select('id', HEAD);
    if (error) { toast('تعذّر عدّ سجل النشاط', 'error', error); return; }
    setCount(c ?? 0);
  };
  useEffect(() => { loadCount(); }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const status = auditStatus(count);

  const exportAll = async () => {
    setBusy('export');
    setArchived(null);
    try {
      const edge = async (ascending) => {
        const { data, error } = await supabase.from('admin_audit_log').select('created_at').order('created_at', { ascending }).limit(1);
        if (error) throw error;
        return data?.[0]?.created_at || null;
      };
      const [cutoff, first] = await Promise.all([edge(false), edge(true)]);
      if (!cutoff) { toast('السجل فاضي، مفيش حاجة تتصدّر', 'error'); return; }

      const res = await fetchAll(() =>
        supabase.from('admin_audit_log').select('created_at, admin_name, action, target_type, target_id, details').lte('created_at', cutoff).order('created_at').order('id')
      );
      if (res.error) throw res.error;

      // أمان: عدد اللي اتصدّر لازم يساوي اللي هيتمسح (نفس شرط القطع)
      const { count: expected, error: countError } = await supabase.from('admin_audit_log').select('id', HEAD).lte('created_at', cutoff);
      if (countError) throw countError;
      if (expected !== res.data.length) {
        toast(`العدد مااتطابقش (${res.data.length} متصدّر من ${expected}). السجل اتغيّر أثناء التصدير، جرّب تاني`, 'error');
        return;
      }

      const fileName = archiveFileName({ firstIso: first, lastIso: cutoff, count: res.data.length });
      exportToCsv(fileName, toArchiveRows(res.data, labelOf), ARCHIVE_COLUMNS);
      setArchived({ cutoff, count: res.data.length, fileName });
      toast(`اتصدّر ${fmt(res.data.length)} سجل. اتأكد إن الملف اتنزّل قبل التصفير`);
    } catch (error) {
      toast('تعذّر تصدير السجل', 'error', error);
    } finally {
      setBusy(null);
    }
  };

  const purge = async () => {
    if (!archived) return;
    const ok = await confirm(
      `هتمسح ${fmt(archived.count)} سجل من سجل النشاط نهائيًا.\nالملف المصدَّر: ${archived.fileName}\nاتأكد إنه اتنزّل واتحفظ، لأنه النسخة الوحيدة بعد المسح. السجلات الأحدث من وقت التصدير بتفضل، وبيتسجّل سطر بالتصفير نفسه. متأكد؟`,
      { danger: true, confirmLabel: `امسح ${fmt(archived.count)} سجل` }
    );
    if (!ok) return;
    setBusy('purge');
    const { data, error } = await supabase.rpc('purge_audit_log', { p_before: archived.cutoff, p_file: archived.fileName });
    setBusy(null);
    if (error) {
      const missing = error.code === 'PGRST202' || error.code === '42883';
      toast(missing ? 'دالة التصفير مش موجودة. شغّل sql/supabase_admin_scale.sql في Supabase' : 'تعذّر تصفير السجل', 'error', missing ? undefined : error);
      return;
    }
    toast(`اتصفّر السجل: اتمسح ${fmt(data)} سجل`);
    setArchived(null);
    await loadCount();
    onPurged?.();
  };

  return (
    <div className={`card p-4 mb-4 ${status.level === 'full' ? 'border-coral' : status.level === 'near' ? 'border-amber/60' : ''}`}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <p className="font-messiri font-bold">أرشفة السجل</p>
          <p className="text-xs text-muted mt-0.5">
            {count === null ? 'بيتعدّ...' : <><b className="text-inktext">{fmt(count)}</b> من {fmt(AUDIT_LIMIT)} سجل</>}
            {status.level === 'full' && <b className="text-coral-dark"> · وصل الحد. صدّر السجل وصفّره عشان ميستهلكش من الخدمة</b>}
            {status.level === 'near' && <b className="text-amber-dark"> · قرّب من الحد</b>}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={exportAll} disabled={busy !== null || count === 0} className={status.level === 'full' ? 'btn-primary !px-4 !py-2 text-sm' : 'btn-ghost !px-4 !py-2 text-sm'}>
            {busy === 'export' ? 'بيصدّر...' : 'تصدير السجل كامل (CSV)'}
          </button>
          {archived && (
            <button onClick={purge} disabled={busy !== null} className="btn-danger !px-4 !py-2 text-sm">
              {busy === 'purge' ? 'بيمسح...' : `تصفير السجل (${fmt(archived.count)} سجل)`}
            </button>
          )}
        </div>
      </div>
      <div className="h-1.5 rounded-full bg-surface overflow-hidden mt-3" role="progressbar" aria-valuenow={status.pct} aria-valuemin={0} aria-valuemax={100} aria-label="امتلاء السجل">
        <div className={`h-full rounded-full ${status.level === 'full' ? 'bg-coral' : status.level === 'near' ? 'bg-amber' : 'bg-accent'}`} style={{ width: `${status.pct}%` }} />
      </div>
      {archived && <p className="text-xs text-muted mt-2">اتصدّر: <span dir="auto">{archived.fileName}</span>. التصفير بيمسح اللي اتصدّر بس.</p>}
    </div>
  );
}
