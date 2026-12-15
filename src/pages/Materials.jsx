import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase } from '../supabaseClient';
import { PageHeader, Spinner, EmptyState, useToast, useConfirm } from '../components/UI';
import { useAppUser } from '../context/AppUser';
import { logAction } from '../lib/audit';
import { fetchAll } from '../lib/fetchAll';
import { GRADES, SYSTEMS, hasTracks, tracksFor } from '../lib/divisions';
import { isMissingRelation } from '../lib/catalog';
import { timeAgo } from '../lib/timeAgo';
import { inspectUpload } from '../lib/materialsHtml';
import { deleteMaterial, loadMaterials, loadStats, replaceFile, setSortOrders, updateMeta } from '../lib/materialsApi';
import {
  KINDS, filterMaterials, formatBytes, kindLabel, kindTone, materialErrorText, planMove, sortMaterials, statsMap, subjectLabel, targetsByMaterial,
} from '../lib/materials';
import MaterialDialog from '../components/materials/MaterialDialog';
import MaterialPreview from '../components/materials/MaterialPreview';

// «ملخصاتنا» (للأدمن بس): ملفات HTML منسقة (شرح، أسئلة، امتحانات، ملخصات) بترتبط بمواد الكتالوج،
// والطالب بيقراها جوه التطبيق من غير تنزيل. الملف في bucket خاص اسمه materials، والبيانات في catalog_materials.
// المنطق في src/lib/materials*.js، والاتصال في materialsApi.js، والفحص قبل الرفع في materialsHtml.js.

const EMPTY_FILTERS = { system: '', grade: '', track: '', subjectId: '', kind: '', active: '', query: '' };

export default function Materials() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const replaceInput = useRef(null);
  const replaceTarget = useRef(null);

  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [subjects, setSubjects] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [targets, setTargets] = useState({});
  const [stats, setStats] = useState({});
  const [statsFailed, setStatsFailed] = useState(false);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [dialog, setDialog] = useState(null); // { mode: 'add' } | { mode: 'edit', material }
  const [preview, setPreview] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const subjectsById = useMemo(() => Object.fromEntries(subjects.map((s) => [s.id, s])), [subjects]);

  const refreshStats = async () => {
    const { rows, error } = await loadStats();
    setStatsFailed(!!error);
    setStats(error ? {} : statsMap(rows));
  };

  const refresh = async () => {
    const result = await loadMaterials();
    if (result.error) {
      if (isMissingRelation(result.error)) { setMissing(true); return; }
      toast('تعذّر تحميل الملفات', 'error', result.error);
      return;
    }
    setMissing(false);
    setMaterials(result.materials);
    setTargets(targetsByMaterial(result.targets));
    await refreshStats();
  };

  useEffect(() => {
    (async () => {
      const subs = await fetchAll(() => supabase.from('catalog_subjects').select('*').order('sort_order').order('id'));
      if (isMissingRelation(subs.error)) { setMissing(true); setLoading(false); return; }
      if (subs.error) toast('تعذّر تحميل المواد', 'error', subs.error);
      setSubjects(subs.data || []);
      await refresh();
      setLoading(false);
    })();
    // التحميل مرة واحدة عند الفتح
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = useMemo(
    () => sortMaterials(filterMaterials(materials, targets, subjectsById, filters)),
    [materials, targets, subjectsById, filters],
  );
  const visibleIds = useMemo(() => new Set(rows.map((m) => m.id)), [rows]);

  const setFilter = (key, value) => setFilters((f) => {
    const next = { ...f, [key]: value };
    // تغيير مستوى فوق بيصفّر اللي تحته عشان مايبقاش فلتر ماتش مستحيل
    if (key === 'system' || key === 'grade') { next.track = ''; next.subjectId = ''; }
    if (key === 'track') next.subjectId = '';
    return next;
  });

  const subjectChoices = useMemo(() => subjects.filter((s) => {
    if (filters.system && s.system !== filters.system) return false;
    if (filters.grade && s.grade !== filters.grade) return false;
    if (filters.track && s.track !== filters.track) return false;
    return true;
  }), [subjects, filters.system, filters.grade, filters.track]);

  const audit = (action, material, details) => logAction({
    adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'catalog_material', targetId: material.id, details,
  });

  const toggleActive = async (m) => {
    setBusyId(m.id);
    const next = !m.is_active;
    const { error } = await updateMeta(m.id, { isActive: next });
    setBusyId(null);
    if (error) { toast('تعذّر تغيير الظهور', 'error', error); return; }
    setMaterials((list) => list.map((x) => (x.id === m.id ? { ...x, is_active: next } : x)));
    audit('material_toggle', m, `${next ? 'إظهار' : 'إخفاء'} ملف \"${m.title}\"`);
  };

  const move = async (m, dir) => {
    const updates = planMove(materials, visibleIds, m.id, dir);
    if (updates.length === 0) return;
    setBusyId(m.id);
    const { error } = await setSortOrders(updates);
    setBusyId(null);
    if (error) { toast('تعذّر تغيير الترتيب', 'error', error); await refresh(); return; }
    const byId = new Map(updates.map((u) => [u.id, u.sort_order]));
    setMaterials((list) => list.map((x) => (byId.has(x.id) ? { ...x, sort_order: byId.get(x.id) } : x)));
    audit('material_reorder', m, `ترتيب ملفات نوع \"${kindLabel(m.kind)}\" (تحريك \"${m.title}\")`);
  };

  const remove = async (m) => {
    const ok = await confirm(
      `هتمسح \"${m.title}\" نهائيًا: الملف من الـbucket، ومعاه استهدافه وسجل مشاهداته. متأكد؟`,
      { danger: true, confirmLabel: 'مسح الملف' },
    );
    if (!ok) return;
    setBusyId(m.id);
    const result = await deleteMaterial(m);
    setBusyId(null);
    if (result.error) { toast('تعذّر مسح الملف', 'error', result.error); return; }
    if (result.fileLeft) toast('اتمسح الصف بس الملف فضل في الـbucket، امسحه يدويًا', 'error');
    audit('material_delete', m, `مسح ملف \"${m.title}\" (${kindLabel(m.kind)})`);
    toast('اتمسح الملف');
    await refresh();
  };

  const askReplace = (m) => {
    replaceTarget.current = m;
    if (replaceInput.current) { replaceInput.current.value = ''; replaceInput.current.click(); }
  };

  const onReplacePicked = async (e) => {
    const file = e.target.files?.[0];
    const m = replaceTarget.current;
    if (!file || !m) return;
    const check = await inspectUpload(file);
    if (!check.ok) { toast(check.errors[0], 'error'); return; }
    const warn = check.warnings.length ? `\n\nتنبيهات:\n- ${check.warnings.join('\n- ')}` : '';
    const ok = await confirm(
      `هتبدّل ملف \"${m.title}\" بـ \"${file.name}\" (${formatBytes(file.size)}). النسخة هتزيد والملف القديم هيتمسح.${warn}`,
      { confirmLabel: 'تبديل الملف' },
    );
    if (!ok) return;
    setBusyId(m.id);
    const result = await replaceFile(m, file);
    setBusyId(null);
    if (result.error) {
      toast(materialErrorText(result.error) || (result.step === 'upload' ? 'تعذّر رفع الملف الجديد' : 'تعذّر تحديث الملف'), 'error', result.error);
      if (result.leftover) toast('فضل ملف زيادة في الـbucket من المحاولة دي', 'error');
      return;
    }
    if (result.oldFileLeft) toast('اتبدّل الملف بس القديم فضل في الـbucket، امسحه يدويًا', 'error');
    audit('material_replace', m, `تبديل ملف \"${m.title}\" (${formatBytes(file.size)})`);
    toast('اتبدّل الملف');
    await refresh();
  };

  if (loading) return <Spinner />;

  if (missing) {
    return (
      <div>
        <PageHeader eyebrow="إدارة المحتوى" title="ملخصاتنا" />
        <EmptyState
          icon="⚙"
          title="لازم تشغّل ملف ملخصاتنا الأول"
          hint="شغّل supabase_catalog_materials.sql في Supabase (SQL Editor) بعد ملفات الكتالوج، وبعدها حدّث الصفحة. الملف بيعمل الجداول والـbucket والصلاحيات."
        />
      </div>
    );
  }

  const anyFilter = Object.values(filters).some(Boolean);

  return (
    <div>
      <PageHeader
        eyebrow="إدارة المحتوى"
        title="ملخصاتنا"
        action={<button onClick={() => setDialog({ mode: 'add' })} className="btn-primary">إضافة ملف</button>}
      />
      <p className="text-sm text-muted mb-5 -mt-3">
        ملفات HTML بتظهر للطالب في قسم «ملخصاتنا» جوه المادة ويفتحها في التطبيق من غير تنزيل. الملف لازم يكون مكتفي بنفسه (CSS وصور base64 وخطوط داخله).
      </p>

      {dialog && (
        <MaterialDialog
          key={dialog.mode + (dialog.material?.id || '')}
          mode={dialog.mode}
          material={dialog.material}
          materials={materials}
          subjects={subjects}
          subjectsById={subjectsById}
          currentTargetIds={dialog.material ? targets[dialog.material.id] || [] : []}
          defaults={{ system: filters.system, grade: filters.grade, track: filters.track }}
          onClose={() => setDialog(null)}
          onSaved={async () => { setDialog(null); await refresh(); }}
        />
      )}

      <div className="card p-4 mb-5 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <select aria-label="النظام" value={filters.system} onChange={(e) => setFilter('system', e.target.value)} className="input-field">
            <option value="">كل الأنظمة</option>
            {SYSTEMS.map((s) => <option key={s}>{s}</option>)}
          </select>
          <select aria-label="الصف" value={filters.grade} onChange={(e) => setFilter('grade', e.target.value)} className="input-field">
            <option value="">كل الصفوف</option>
            {GRADES.map((g) => <option key={g}>{g}</option>)}
          </select>
          <select aria-label="الشعبة" value={filters.track} onChange={(e) => setFilter('track', e.target.value)} className="input-field" disabled={filters.grade !== '' && !hasTracks(filters.grade)}>
            <option value="">كل الشعب</option>
            {[...new Set(filters.system && filters.grade ? tracksFor(filters.system, filters.grade) : subjects.map((s) => s.track).filter(Boolean))].map((t) => <option key={t}>{t}</option>)}
          </select>
          <select aria-label="المادة" value={filters.subjectId} onChange={(e) => setFilter('subjectId', e.target.value)} className="input-field">
            <option value="">كل المواد</option>
            {subjectChoices.map((s) => <option key={s.id} value={s.id}>{filters.system && filters.grade ? s.subject_name : subjectLabel(s)}</option>)}
          </select>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-[10rem_10rem_minmax(0,1fr)_auto] gap-3 items-center">
          <select aria-label="النوع" value={filters.kind} onChange={(e) => setFilter('kind', e.target.value)} className="input-field">
            <option value="">كل الأنواع</option>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
          <select aria-label="الظهور" value={filters.active} onChange={(e) => setFilter('active', e.target.value)} className="input-field">
            <option value="">ظاهر ومخفي</option>
            <option value="on">ظاهر بس</option>
            <option value="off">مخفي بس</option>
          </select>
          <input aria-label="بحث بالعنوان" placeholder="بحث بالعنوان" value={filters.query} onChange={(e) => setFilter('query', e.target.value)} className="input-field" />
          {anyFilter && <button onClick={() => setFilters(EMPTY_FILTERS)} className="btn-ghost !px-3 !py-2 text-sm">مسح الفلاتر</button>}
        </div>
      </div>

      {statsFailed && (
        <p className="text-sm bg-amber/10 border border-amber/40 rounded-xl p-3 mb-5 text-amber-dark">
          تعذّر تحميل المشاهدات (دالة catalog_material_stats). باقي الصفحة شغّال.
        </p>
      )}

      <input ref={replaceInput} type="file" accept=".html,.htm,text/html" onChange={onReplacePicked} className="hidden" aria-hidden="true" tabIndex={-1} />

      {rows.length === 0 ? (
        <EmptyState icon="☷" title={anyFilter ? 'مفيش ملفات بالفلاتر دي' : 'لسه مفيش ملفات'} hint={anyFilter ? 'غيّر الفلاتر أو امسحها.' : 'اضغط «إضافة ملف» وارفع أول ملف.'} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm min-w-[64rem]">
            <thead>
              <tr className="text-xs text-muted text-right border-b border-surface-line">
                <th className="p-3 font-semibold">العنوان</th>
                <th className="p-3 font-semibold">النوع</th>
                <th className="p-3 font-semibold">المواد</th>
                <th className="p-3 font-semibold">الحجم · النسخة</th>
                <th className="p-3 font-semibold">ظاهر</th>
                <th className="p-3 font-semibold">المشاهدات</th>
                <th className="p-3 font-semibold">آخر تحديث</th>
                <th className="p-3 font-semibold">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-surface-line">
              {rows.map((m) => {
                const ids = targets[m.id] || [];
                const st = stats[m.id];
                const busy = busyId === m.id;
                return (
                  <tr key={m.id} className={`align-top ${m.is_active ? '' : 'opacity-60'}`}>
                    <td className="p-3 max-w-[16rem]">
                      <span className="block font-semibold break-words">{m.title}</span>
                      {m.description && <span className="block text-xs text-muted break-words">{m.description}</span>}
                    </td>
                    <td className="p-3"><span className={`inline-block px-2 py-0.5 rounded-md text-xs font-bold ${kindTone(m.kind)}`}>{kindLabel(m.kind)}</span></td>
                    <td className="p-3 max-w-[18rem]">
                      <div className="flex flex-wrap gap-1">
                        {ids.length === 0 && <span className="text-xs text-coral-dark font-semibold">من غير مادة</span>}
                        {ids.map((id) => <span key={id} className="px-2 py-0.5 rounded-md bg-ink/5 text-[11px] leading-5">{subjectLabel(subjectsById[id])}</span>)}
                      </div>
                    </td>
                    <td className="p-3 whitespace-nowrap">{formatBytes(m.file_size)} · v{m.version ?? 1}</td>
                    <td className="p-3">
                      <button
                        role="switch"
                        aria-checked={!!m.is_active}
                        aria-label={`ظهور ${m.title}`}
                        disabled={busy}
                        onClick={() => toggleActive(m)}
                        className={`w-11 h-6 rounded-full relative transition disabled:opacity-40 ${m.is_active ? 'bg-forest' : 'bg-surface-line'}`}
                      >
                        <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${m.is_active ? 'right-0.5' : 'right-[1.375rem]'}`} />
                      </button>
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      {statsFailed ? '—' : (
                        <>
                          <span className="font-semibold">{st?.views ?? 0}</span>
                          <span className="block text-[11px] text-muted">{st?.viewers ?? 0} قارئ{st?.lastViewed ? ` · ${timeAgo(st.lastViewed)}` : ''}</span>
                        </>
                      )}
                    </td>
                    <td className="p-3 whitespace-nowrap text-xs text-muted">{timeAgo(m.updated_at || m.created_at)}</td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1">
                        <button aria-label="فوق" disabled={busy} onClick={() => move(m, -1)} className="btn-ghost !px-2 !py-1 text-xs">↑</button>
                        <button aria-label="تحت" disabled={busy} onClick={() => move(m, 1)} className="btn-ghost !px-2 !py-1 text-xs">↓</button>
                        <button disabled={busy} onClick={() => setPreview(m)} className="btn-ghost !px-2.5 !py-1 text-xs">معاينة</button>
                        <button disabled={busy} onClick={() => setDialog({ mode: 'edit', material: m })} className="btn-ghost !px-2.5 !py-1 text-xs">تعديل</button>
                        <button disabled={busy} onClick={() => askReplace(m)} className="btn-ghost !px-2.5 !py-1 text-xs">تبديل الملف</button>
                        <button disabled={busy} onClick={() => remove(m)} className="btn-ghost !px-2.5 !py-1 text-xs text-coral-dark">حذف</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {preview && <MaterialPreview material={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
