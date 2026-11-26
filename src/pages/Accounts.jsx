import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { PageHeader, Spinner, Stamp, EmptyState, useToast, useConfirm } from '../components/UI';
import { useAppUser } from '../context/AppUser';
import { logAction } from '../lib/audit';
import { exportToCsv } from '../lib/csv';
import { fetchAll, inChunks } from '../lib/fetchAll';
import { isMissingRelation } from '../lib/clientErrors';
import BulkActionsPanel from '../components/BulkActionsPanel';
import { GRADES } from '../lib/divisions';
import { genderLabel } from '../lib/rooms';
import PromotionPanel from '../components/PromotionPanel';
import DistributionCard from '../components/DistributionCard';
import {
  ALL, DEFAULT_FILTERS, PAGE_SIZE, applyAccountFilters, applyBulkCondition, distributionFromCounts, pageCount, pageRange, planSelected, selectionInfo,
} from '../lib/accountsQuery';

const VIEW = 'admin_accounts_view';
const HEAD = { count: 'exact', head: true };

// إدارة الحسابات على آلاف الطلاب: البحث والفلاتر والترقيم بيحصلوا في السيرفر (view: admin_accounts_view من
// sql/supabase_admin_scale.sql)، والصفحة بتجيب ٥٠ حساب في المرة. لو الـ view لسه مااتعملتش، الصفحة بتشتغل على جدول
// profiles مباشرة (ترقيم وبحث وفلاتر الصف والحالة والتسجيل بس) وبتظهر رسالة بالملف المطلوب.
export default function Accounts() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();

  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [viewMissing, setViewMissing] = useState(false);
  const [aiMap, setAiMap] = useState({});
  const [planByUser, setPlanByUser] = useState({});
  const [genderByUser, setGenderByUser] = useState(null); // null = العمود مش موجود لسه (الغرف مااتفعّلتش على السيرفر)
  const [counts, setCounts] = useState({ total: null, aiEnabled: null, students: null, pending: null, invalid: null });
  const [filteredStudents, setFilteredStudents] = useState(null);
  const [divisionData, setDivisionData] = useState(null);
  const [selection, setSelection] = useState(() => new Map());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [promotionOpen, setPromotionOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const appliedSearch = useRef('');
  const sourceRef = useRef(VIEW);
  const ticketRef = useRef(0);
  const reload = () => setReloadKey((k) => k + 1);
  const useView = !viewMissing;

  const audit = (action, targetId, details) =>
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'profile', targetId, details });

  const setFilter = (key, value) => { setFilters((f) => ({ ...f, [key]: value })); setPage(1); };

  // البحث بيتأخر ٣٠٠ms بعد آخر حرف عشان مانبعتش طلب مع كل ضغطة
  // مهم: الرجوع للصفحة ١ بيحصل لما النص يتغيّر فعلًا بس، وإلا أول تشغيل كان بيرجّعك للصفحة ١ بعد ٣٠٠ms من فتح الصفحة
  useEffect(() => {
    const t = setTimeout(() => {
      if (appliedSearch.current === searchInput) return;
      appliedSearch.current = searchInput;
      setFilters((f) => ({ ...f, search: searchInput }));
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  // الصفحة الحالية
  useEffect(() => {
    const ticket = ++ticketRef.current;
    (async () => {
      setLoading(true);
      const [from, to] = pageRange(page);
      const build = (source) =>
        applyAccountFilters(supabase.from(source).select('*', { count: 'exact' }), filters, { withViewFilters: source === VIEW })
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to);

      let res = await build(sourceRef.current);
      if (res.error && sourceRef.current === VIEW && isMissingRelation(res.error)) {
        sourceRef.current = 'profiles';
        setViewMissing(true);
        res = await build('profiles');
      }
      if (ticket !== ticketRef.current) return; // فلتر أحدث اتبعت بعده
      if (res.error) { toast('تعذّر تحميل الحسابات', 'error', res.error); setLoading(false); return; }

      const data = res.data || [];
      const count = res.count ?? data.length;
      if (data.length === 0 && count > 0 && page > 1) { setPage(pageCount(count)); return; } // الصفحة اتعدّت آخر صفحة بعد فلتر
      setRows(data);
      setTotal(count);

      // حالة المساعد والخطة لطلاب الصفحة دي بس
      const ids = data.map((r) => r.id);
      if (ids.length) {
        // الجنس بيتجاب من profiles مباشرة: الـ view متعمل بـ p.* فمبيشوفش أعمدة اتضافت بعد إنشائه
        const [planRes, aiRes, genderRes] = await Promise.all([
          supabase.from('ai_subscriptions_view').select('user_id, plan_name').eq('effective_status', 'active').in('user_id', ids),
          sourceRef.current === VIEW ? Promise.resolve({ data: null }) : supabase.from('ai_access').select('user_id, enabled').in('user_id', ids),
          supabase.from('profiles').select('id, gender').in('id', ids),
        ]);
        if (ticket !== ticketRef.current) return;
        // الخطط اختيارية: لو الجدول لسه مااتعملش الشارة مش بتظهر وخلاص
        setPlanByUser(planRes.error ? {} : Object.fromEntries((planRes.data || []).map((r) => [r.user_id, r.plan_name])));
        setGenderByUser(genderRes.error ? null : Object.fromEntries((genderRes.data || []).map((r) => [r.id, r.gender])));
        if (aiRes.data) setAiMap(Object.fromEntries(aiRes.data.map((r) => [r.user_id, { enabled: r.enabled }])));
      }
      setLoading(false);
    })();
  }, [filters, page, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // أرقام الهيدر وكارتي التقسيم (عدّ في السيرفر، من غير تحميل صفوف)
  useEffect(() => {
    (async () => {
      const [all, ai, students, pending, invalid, division] = await Promise.all([
        supabase.from('profiles').select('id', HEAD),
        supabase.from('ai_access').select('user_id', HEAD).eq('enabled', true),
        supabase.from(VIEW).select('id', HEAD).eq('is_student', true),
        supabase.from(VIEW).select('id', HEAD).eq('is_student', true).eq('track_pending', true),
        supabase.from(VIEW).select('id', HEAD).eq('is_student', true).eq('division_status', 'invalid'),
        supabase.from('admin_division_counts').select('*'),
      ]);
      if (all.error) toast('تعذّر عدّ الحسابات', 'error', all.error);
      const viewOk = !students.error;
      setCounts({
        total: all.error ? null : all.count ?? 0,
        aiEnabled: ai.error ? null : ai.count ?? 0,
        students: viewOk ? students.count ?? 0 : null,
        pending: viewOk && !pending.error ? pending.count ?? 0 : null,
        invalid: viewOk && !invalid.error ? invalid.count ?? 0 : null,
      });
      setDivisionData(viewOk && !division.error ? distributionFromCounts(division.data) : null);
    })();
  }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // كام طالب مطابق للفلتر الحالي (لنطاق "المطابقين للفلتر" في العمليات الجماعية)
  useEffect(() => {
    if (!useView) { setFilteredStudents(null); return undefined; }
    let active = true;
    (async () => {
      const { count, error } = await applyAccountFilters(supabase.from(VIEW).select('id', HEAD), filters).eq('is_student', true);
      if (active) setFilteredStudents(error ? null : count ?? 0);
    })();
    return () => { active = false; };
  }, [filters, reloadKey, useView]);

  // ---------- التحديد (بيفضل بين الصفحات) ----------
  const toggleSelect = (row) => {
    setSelection((prev) => {
      const next = new Map(prev);
      if (next.has(row.id)) next.delete(row.id); else next.set(row.id, selectionInfo(row));
      return next;
    });
  };
  const selectPage = () => {
    setSelection((prev) => {
      const next = new Map(prev);
      rows.filter((r) => r.role !== 'admin').forEach((r) => next.set(r.id, selectionInfo(r)));
      return next;
    });
  };
  const clearSelection = () => setSelection(new Map());
  const selectAllMatching = async () => {
    setSelectingAll(true);
    const res = await fetchAll(() =>
      applyAccountFilters(supabase.from(VIEW).select('id, role, banned, ai_enabled, ai_daily_override, is_student'), filters).eq('is_student', true).order('id')
    );
    setSelectingAll(false);
    if (res.error) { toast('تعذّر تحديد كل النتائج', 'error', res.error); return; }
    setSelection((prev) => {
      const next = new Map(prev);
      res.data.forEach((r) => next.set(r.id, selectionInfo(r)));
      return next;
    });
    toast(`اتحدد ${res.data.length.toLocaleString('en-US')} طالب`);
  };

  // ---------- العمليات الجماعية ----------
  const scopeQuery = useCallback(
    (scope, action, selectColumns, options) => {
      let q = supabase.from(VIEW).select(selectColumns, options).eq('is_student', true);
      if (scope === 'filtered') q = applyAccountFilters(q, filters);
      return applyBulkCondition(q, action);
    },
    [filters]
  );

  const previewBulk = useCallback(
    async (scope, action) => {
      if (scope === 'selected') { const p = planSelected(action, selection); return { run: p.ids.length, skipped: p.skipped }; }
      const base = scope === 'filtered' ? filteredStudents : counts.students;
      const { count, error } = await scopeQuery(scope, action, 'id', HEAD);
      if (error) throw error;
      return { run: count ?? 0, skipped: Math.max(0, (base ?? count ?? 0) - (count ?? 0)) };
    },
    [selection, scopeQuery, filteredStudents, counts.students]
  );

  const resolveBulkIds = async (scope, action) => {
    if (scope === 'selected') return planSelected(action, selection).ids;
    const res = await fetchAll(() => scopeQuery(scope, action, 'id').order('id'));
    if (res.error) throw res.error;
    return res.data.map((r) => r.id);
  };

  const runBulk = async ({ action, scope, run, skipped, scopeLabel, label, danger }) => {
    if (run === 0 || bulkBusy) return;
    const skipNote = skipped > 0 ? ` (هيتخطّى ${skipped.toLocaleString('en-US')} لأنهم في الحالة دي أصلًا)` : '';
    const ok = await confirm(`${label}: ${scopeLabel}، ${run.toLocaleString('en-US')} طالب${skipNote}. متأكد؟`, {
      danger,
      confirmLabel: `${label} لـ ${run.toLocaleString('en-US')} طالب`,
    });
    if (!ok) return;
    setBulkBusy(true);
    let ids;
    try { ids = await resolveBulkIds(scope, action); } catch (error) {
      toast('تعذّر تجهيز قايمة الطلاب للعملية', 'error', error);
      setBulkBusy(false);
      return;
    }
    if (ids.length === 0) { toast('مفيش حد محتاج الإجراء ده دلوقتي', 'error'); setBulkBusy(false); return; }

    const now = new Date().toISOString();
    let failure = null;
    let done = 0;
    if (action === 'ai_on' || action === 'ai_off') {
      const enabled = action === 'ai_on';
      for (let i = 0; i < ids.length; i += 500) {
        const chunk = ids.slice(i, i + 500).map((id) => ({ user_id: id, enabled, updated_at: now }));
        const { error } = await supabase.from('ai_access').upsert(chunk, { onConflict: 'user_id' });
        if (error) { failure = error; break; }
        done = Math.min(i + 500, ids.length);
      }
    } else if (action === 'ai_reset_limit') {
      ({ error: failure, done } = await inChunks(ids, (part) => supabase.from('ai_access').update({ daily_limit_override: null, updated_at: now }).in('user_id', part)));
    } else {
      const banned = action === 'ban';
      ({ error: failure, done } = await inChunks(ids, (part) => supabase.from('profiles').update({ banned }).in('id', part)));
    }

    if (failure) {
      toast(`${label} وقف بعد ${done.toLocaleString('en-US')} من ${ids.length.toLocaleString('en-US')} طالب. اللي قبل كده اتنفّذ`, 'error', failure);
      setBulkBusy(false);
      reload();
      return;
    }
    audit(`bulk_${action}`, null, `${label} (${scopeLabel}) لـ ${ids.length} طالب`);
    toast(`تم: ${label} لـ ${ids.length.toLocaleString('en-US')} طالب`);
    setBulkBusy(false);
    clearSelection();
    reload();
  };

  // ---------- التصدير ----------
  const exportCsv = async () => {
    setExporting(true);
    const res = await fetchAll(() =>
      applyAccountFilters(supabase.from(sourceRef.current).select('name, email, system, grade, track, role, banned, created_at'), filters, { withViewFilters: sourceRef.current === VIEW })
        .order('created_at', { ascending: false })
        .order('id')
    );
    setExporting(false);
    if (res.error) { toast('تعذّر التصدير', 'error', res.error); return; }
    exportToCsv('حسابات-طالب-علم.csv', res.data, [
      { key: 'name', label: 'الاسم' },
      { key: 'email', label: 'الإيميل' },
      { key: 'system', label: 'النظام' },
      { key: 'grade', label: 'الصف' },
      { key: 'track', label: 'الشعبة' },
      { key: 'role', label: 'الدور' },
      { key: 'banned', label: 'محظور' },
      { key: 'created_at', label: 'تاريخ التسجيل' },
    ]);
    toast(`اتصدّر ${res.data.length.toLocaleString('en-US')} حساب`);
  };

  const pages = pageCount(total);
  const fmt = (n) => (n === null || n === undefined ? '…' : Number(n).toLocaleString('en-US'));
  const aiOn = (p) => (useView ? !!p.ai_enabled : !!aiMap[p.id]?.enabled);
  const showDivisionChips = useView && (counts.pending > 0 || counts.invalid > 0 || filters.division !== ALL);

  return (
    <div>
      <PageHeader
        eyebrow={`${fmt(counts.total)} حساب مسجّل · المساعد الذكي مفعّل لـ ${fmt(counts.aiEnabled)}`}
        title="إدارة الحسابات"
        action={
          <div className="flex gap-2 flex-wrap">
            <button onClick={() => setPromotionOpen((v) => !v)} className="btn-ghost">نقل الصفوف (ترقية)</button>
            <button onClick={exportCsv} disabled={exporting} className="btn-ghost">{exporting ? 'بيصدّر...' : 'تصدير CSV ⭳'}</button>
          </div>
        }
      />

      {viewMissing && (
        <p className="text-sm bg-amber/10 border border-amber/40 rounded-xl p-3 mb-4 text-amber-dark">
          الصفحة شغّالة على نسخة مبسّطة. شغّل <span className="font-mono" dir="ltr">sql/supabase_admin_scale.sql</span> في Supabase SQL Editor عشان تتفعّل فلاتر المساعد الذكي والتقسيم والعمليات الجماعية وكارت التوزيع، وتفضل سريعة مع آلاف الطلاب.
        </p>
      )}

      {promotionOpen && (
        <PromotionPanel
          onClose={() => setPromotionOpen(false)}
          onDone={() => { setPromotionOpen(false); reload(); }}
        />
      )}

      {divisionData && <DistributionCard data={divisionData} onShowInvalid={() => setFilter('division', 'invalid')} />}

      {showDivisionChips && (
        <div className="flex flex-wrap items-center gap-2 mb-4">
          {counts.pending > 0 && (
            <button
              onClick={() => setFilter('division', filters.division === 'pending' ? ALL : 'pending')}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold transition ${filters.division === 'pending' ? 'bg-ink text-accent' : 'bg-white border border-surface-line text-muted'}`}
            >
              في انتظار اختيار الشعبة: {fmt(counts.pending)}
            </button>
          )}
          {counts.invalid > 0 && (
            <button
              onClick={() => setFilter('division', filters.division === 'invalid' ? ALL : 'invalid')}
              className={`px-3 py-1.5 rounded-lg text-sm font-semibold transition ${filters.division === 'invalid' ? 'bg-coral text-white' : 'bg-white border border-coral/40 text-coral-dark'}`}
            >
              تقسيم غير مطابق: {fmt(counts.invalid)}
            </button>
          )}
          {filters.division !== ALL && (
            <button onClick={() => setFilter('division', ALL)} className="text-xs text-muted underline underline-offset-4">إلغاء الفلتر</button>
          )}
        </div>
      )}

      <div className="card p-4 mb-4 flex flex-col md:flex-row md:flex-wrap gap-3">
        <input
          placeholder="ابحث بالاسم أو الإيميل"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          aria-label="بحث"
          className="input-field md:flex-1 md:min-w-[16rem]"
        />
        <select value={filters.grade} onChange={(e) => setFilter('grade', e.target.value)} className="input-field md:w-56" aria-label="الصف">
          <option>{ALL}</option>
          {GRADES.map((g) => <option key={g}>{g}</option>)}
        </select>
        <select value={filters.status} onChange={(e) => setFilter('status', e.target.value)} className="input-field md:w-40" aria-label="الحالة">
          {[ALL, 'نشط', 'مشرف', 'أدمن', 'محظور'].map((s) => <option key={s}>{s}</option>)}
        </select>
        <select value={filters.ai} onChange={(e) => setFilter('ai', e.target.value)} disabled={!useView} className="input-field md:w-48" aria-label="المساعد الذكي">
          <option value={ALL}>المساعد الذكي: الكل</option>
          <option value="مفعّل">المساعد الذكي: مفعّل</option>
          <option value="معطّل">المساعد الذكي: معطّل</option>
        </select>
        <select value={filters.joined} onChange={(e) => setFilter('joined', e.target.value)} className="input-field md:w-44" aria-label="التسجيل">
          {[ALL, 'آخر 24 ساعة', 'آخر 7 أيام'].map((s) => <option key={s} value={s}>{s === ALL ? 'التسجيل: الكل' : `سجّلوا ${s}`}</option>)}
        </select>
      </div>

      {useView && (
        <div className="flex items-center gap-x-4 gap-y-1 mb-4 flex-wrap text-sm">
          <button onClick={selectPage} className="font-semibold text-muted hover:text-inktext">تحديد الصفحة</button>
          <button onClick={selectAllMatching} disabled={selectingAll || !filteredStudents} className="font-semibold text-muted hover:text-inktext disabled:opacity-50">
            {selectingAll ? 'بيحدد...' : `تحديد كل النتائج (${fmt(filteredStudents)} طالب)`}
          </button>
          {selection.size > 0 && (
            <>
              <span className="text-muted">{selection.size.toLocaleString('en-US')} محدد</span>
              <button onClick={clearSelection} className="font-semibold text-muted hover:text-inktext">إلغاء التحديد</button>
            </>
          )}
        </div>
      )}

      {useView && (
        <BulkActionsPanel
          selectedCount={[...selection.values()].filter((i) => i.is_student).length}
          filteredCount={filteredStudents}
          allCount={counts.students}
          preview={previewBulk}
          busy={bulkBusy}
          onRun={runBulk}
        />
      )}

      {loading && rows.length === 0 ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState icon="◉" title="مفيش حسابات مطابقة" hint="جرّب تغيّر البحث أو الفلاتر" />
      ) : (
        <>
          <div className={`space-y-2 transition-opacity ${loading ? 'opacity-50' : ''}`} aria-busy={loading}>
            {rows.map((p) => (
              <Link
                to={`/accounts/${p.id}`}
                key={p.id}
                className="card p-4 flex items-center justify-between gap-3 flex-wrap hover:border-ink transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {useView && p.role !== 'admin' && (
                    <input
                      type="checkbox"
                      checked={selection.has(p.id)}
                      onChange={() => toggleSelect(p)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`تحديد ${p.name || 'حساب'}`}
                      className="w-4 h-4 accent-ink shrink-0"
                    />
                  )}
                  {p.avatar_url ? (
                    <img src={p.avatar_url} className="w-10 h-10 rounded-full object-cover border-2 border-ink shrink-0" alt="" />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-ink text-accent flex items-center justify-center text-sm font-messiri shrink-0">
                      {(p.name || '؟').charAt(0)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold flex items-center gap-2 flex-wrap">
                      {p.name || 'بدون اسم'}
                      {p.role === 'admin' && <Stamp tone="accent">أدمن</Stamp>}
                      {p.role === 'moderator' && <Stamp tone="ink">مشرف</Stamp>}
                      {p.banned && <Stamp tone="coral">محظور</Stamp>}
                      {aiOn(p) && <Stamp tone="forest">AI مفعّل</Stamp>}
                      {planByUser[p.id] && <Stamp tone="accent">خطة {planByUser[p.id]}</Stamp>}
                    </p>
                    <p className="text-xs text-muted truncate">
                      {p.email || '—'} · {p.system || '—'} • {p.grade || '—'} {p.track ? `• ${p.track}` : ''}
                      {genderByUser && p.role === 'student' ? ` • ${genderLabel(genderByUser[p.id])}` : ''}
                    </p>
                    <p className="text-xs text-muted mt-0.5">
                      سجّل في {new Date(p.created_at).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                  </div>
                </div>
                <span className="text-xs font-semibold text-muted shrink-0">الملف الشخصي ←</span>
              </Link>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 mt-5 flex-wrap" role="navigation" aria-label="الصفحات">
            <p className="text-xs text-muted">
              {fmt((page - 1) * PAGE_SIZE + 1)}–{fmt(Math.min(page * PAGE_SIZE, total))} من {fmt(total)} حساب
            </p>
            <div className="flex items-center gap-2">
              <button onClick={() => setPage(1)} disabled={page === 1 || loading} className="btn-ghost !px-3 !py-1.5 text-sm" aria-label="أول صفحة">«</button>
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1 || loading} className="btn-ghost !px-3 !py-1.5 text-sm">السابق</button>
              <span className="text-sm font-semibold px-1">{page} / {fmt(pages)}</span>
              <button onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages || loading} className="btn-ghost !px-3 !py-1.5 text-sm">التالي</button>
              <button onClick={() => setPage(pages)} disabled={page >= pages || loading} className="btn-ghost !px-3 !py-1.5 text-sm" aria-label="آخر صفحة">»</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
