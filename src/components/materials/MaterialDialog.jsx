import { useState } from 'react';
import { useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { inspectUpload } from '../../lib/materialsHtml';
import { createMaterial, syncTargets, updateMeta } from '../../lib/materialsApi';
import { DESCRIPTION_MAX, KINDS, TITLE_MAX, formatBytes, materialErrorText, nextSortOrder, planTargets, validateMeta } from '../../lib/materials';
import TargetPicker from './TargetPicker';

// إضافة ملف (فحص ← رفع ← صف ← مواد) أو تعديل بياناته ومواده. تبديل الملف نفسه من زرار «تبديل الملف» في الجدول.
export default function MaterialDialog({ mode, material, materials, subjects, subjectsById, currentTargetIds = [], defaults, onClose, onSaved }) {
  const toast = useToast();
  const me = useAppUser();
  const editing = mode === 'edit';

  const [title, setTitle] = useState(editing ? material.title : '');
  const [description, setDescription] = useState(editing ? material.description || '' : '');
  const [kind, setKind] = useState(editing ? material.kind : KINDS[0].value);
  const [sortOrder, setSortOrder] = useState(editing ? String(material.sort_order ?? 0) : String(nextSortOrder(materials, KINDS[0].value)));
  const [isActive, setIsActive] = useState(editing ? !!material.is_active : true);
  const [subjectIds, setSubjectIds] = useState(editing ? currentTargetIds : []);
  const [file, setFile] = useState(null);
  const [inspection, setInspection] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const pickKind = (v) => {
    setKind(v);
    if (!editing) setSortOrder(String(nextSortOrder(materials, v)));
  };

  const pickFile = async (e) => {
    const chosen = e.target.files?.[0] || null;
    setError('');
    if (!chosen) { setFile(null); setInspection(null); return; }
    setFile(chosen);
    setInspection(await inspectUpload(chosen));
  };

  const logTitle = title.trim();

  const saveNew = async () => {
    const result = await createMaterial({ file, title, description, kind, sortOrder, isActive, subjectIds });
    if (result.error) {
      const fallback = { upload: 'تعذّر رفع الملف', row: 'تعذّر حفظ بيانات الملف', targets: 'تعذّر ربط الملف بالمواد' }[result.step];
      toast(materialErrorText(result.error) || fallback, 'error', result.error);
      if (result.leftover) toast('فضل ملف أو صف زيادة من المحاولة دي، راجع القايمة والـbucket', 'error');
      return false;
    }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'material_add', targetType: 'catalog_material', targetId: result.id,
      details: `إضافة ملف \"${logTitle}\" (${kind}، ${formatBytes(file.size)}) لـ${subjectIds.length} مادة`,
    });
    toast('اترفع الملف');
    return true;
  };

  const saveEdit = async () => {
    const meta = await updateMeta(material.id, { title, description, kind, sortOrder, isActive });
    if (meta.error) { toast(materialErrorText(meta.error) || 'تعذّر حفظ بيانات الملف', 'error', meta.error); return false; }
    const { add, remove } = planTargets(currentTargetIds, subjectIds);
    if (add.length || remove.length) {
      const synced = await syncTargets(material.id, currentTargetIds, subjectIds);
      if (synced.error) { toast('اتحفظت البيانات بس تعذّر تعديل المواد', 'error', synced.error); return false; }
    }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'material_edit', targetType: 'catalog_material', targetId: material.id,
      details: `تعديل ملف \"${logTitle}\" (مواد: +${add.length} -${remove.length})`,
    });
    toast('اتعدّل الملف');
    return true;
  };

  const save = async () => {
    const problem = validateMeta({ title, description, kind, sortOrder, subjectIds });
    const fileProblem = !editing && (!file ? 'اختار ملف HTML' : !inspection?.ok ? 'الملف فيه مشاكل، صلّحها الأول' : null);
    setError(problem || fileProblem || '');
    if (problem || fileProblem) return;
    setSaving(true);
    const ok = editing ? await saveEdit() : await saveNew();
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <div className="card p-5 mb-5 border-accent/40">
      <div className="flex items-start justify-between gap-3 mb-4">
        <p className="font-messiri font-bold">{editing ? `تعديل: ${material.title}` : 'إضافة ملف'}</p>
        <button onClick={onClose} className="btn-ghost !px-3 !py-1.5 text-sm shrink-0">إلغاء</button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_11rem_7rem] gap-3 mb-3">
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="mat-title">العنوان</label>
          <input id="mat-title" value={title} maxLength={TITLE_MAX} onChange={(e) => { setTitle(e.target.value); setError(''); }} className="input-field mt-1" />
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="mat-kind">النوع</label>
          <select id="mat-kind" value={kind} onChange={(e) => pickKind(e.target.value)} className="input-field mt-1">
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="mat-order">الترتيب</label>
          <input id="mat-order" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} inputMode="numeric" dir="ltr" className="input-field mt-1 text-left" />
        </div>
      </div>

      <div className="mb-3">
        <label className="text-xs text-muted font-semibold" htmlFor="mat-desc">الوصف (اختياري)</label>
        <textarea id="mat-desc" value={description} maxLength={DESCRIPTION_MAX} rows={2} onChange={(e) => setDescription(e.target.value)} className="input-field mt-1" />
        <p className="text-[11px] text-muted mt-1">{description.length} / {DESCRIPTION_MAX}</p>
      </div>

      <label className="flex items-center gap-2 text-sm font-semibold mb-4 cursor-pointer">
        <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} className="accent-[#0A2A5E] w-4 h-4" />
        ظاهر للطلاب
      </label>

      <p className="text-sm font-semibold mb-2">المواد المستهدفة</p>
      <div className="mb-4">
        <TargetPicker subjects={subjects} subjectsById={subjectsById} selectedIds={subjectIds} onChange={(ids) => { setSubjectIds(ids); setError(''); }} defaults={defaults} />
      </div>

      {editing ? (
        <p className="text-sm text-muted mb-4">الملف الحالي: {formatBytes(material.file_size)} · نسخة {material.version ?? 1}. لتبديله استخدم زرار «تبديل الملف» في الجدول.</p>
      ) : (
        <div className="mb-4">
          <label className="text-xs text-muted font-semibold" htmlFor="mat-file">ملف HTML</label>
          <input id="mat-file" type="file" accept=".html,.htm,text/html" onChange={pickFile} className="input-field mt-1" />
          <p className="text-[11px] text-muted mt-1.5">الملف لازم يكون مكتفي بنفسه: CSS وصور (base64) وخطوط داخله. الحد ٣ ميجا. قواعد الكتابة في docs/MATERIALS_HTML_GUIDE.md.</p>
          {inspection && (
            <div className="mt-2 space-y-1.5">
              {inspection.errors.map((m) => <p key={m} className="text-sm text-coral-dark font-semibold" role="alert">✕ {m}</p>)}
              {inspection.warnings.map((m) => <p key={m} className="text-sm bg-amber/10 border border-amber/40 rounded-lg p-2 text-amber-dark">⚠ {m}</p>)}
              {inspection.ok && inspection.warnings.length === 0 && <p className="text-sm text-forest font-semibold">✓ الملف سليم ({formatBytes(file.size)})</p>}
            </div>
          )}
        </div>
      )}

      {error && <p className="text-sm text-coral-dark font-semibold mb-2" role="alert">{error}</p>}
      <button onClick={save} disabled={saving} className="btn-primary !px-5 !py-2 text-sm">
        {saving ? 'بيتحفظ...' : editing ? 'حفظ التعديل' : 'رفع الملف'}
      </button>
    </div>
  );
}
