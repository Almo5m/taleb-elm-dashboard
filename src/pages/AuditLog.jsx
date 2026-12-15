import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../supabaseClient';
import { PageHeader, Spinner, Stamp, EmptyState, CopyText, useToast } from '../components/UI';
import { exportToCsv } from '../lib/csv';
import AuditArchiveCard from '../components/AuditArchiveCard';

const ACTION_TONE = {
  ban: 'coral',
  unban: 'forest',
  promote: 'accent',
  demote: 'coral',
  delete_thread: 'coral',
  delete_reply: 'coral',
  delete_report_content: 'coral',
  edit_profile: 'ink',
  publish_announcement: 'ink',
  hide_announcement: 'coral',
  bulk_ban: 'coral',
  bulk_delete_threads: 'coral',
  ai_enable: 'forest',
  client_error_status: 'amber',
  student_division_update: 'accent',
  bulk_promotion: 'coral',
  catalog_lessons_add: 'forest',
  catalog_lessons_copy: 'forest',
  catalog_lessons_reorder: 'amber',
  catalog_lesson_delete: 'coral',
  catalog_subject_add: 'forest',
  catalog_subject_edit: 'amber',
  catalog_subject_delete: 'coral',
  catalog_unit_add: 'forest',
  catalog_unit_edit: 'amber',
  catalog_unit_delete: 'coral',
  catalog_unit_reorder: 'amber',
  catalog_lessons_move: 'amber',
  catalog_curriculum_copy: 'forest',
  catalog_term_update: 'amber',
  material_add: 'forest',
  material_edit: 'amber',
  material_toggle: 'amber',
  material_reorder: 'amber',
  material_replace: 'amber',
  material_delete: 'coral',
  client_error_delete: 'coral',
  bulk_ai_enable: 'forest',
  bulk_ai_disable: 'coral',
  bulk_ai_on: 'forest',
  bulk_ai_off: 'coral',
  bulk_ai_reset_limit: 'amber',
  bulk_unban: 'forest',
  ai_disable: 'coral',
  ai_limit_override: 'amber',
  room_request_approve: 'forest',
  room_request_reject: 'coral',
  room_create_public: 'forest',
  room_set_status: 'amber',
  room_study_max_set: 'amber',
  room_daily_count_set: 'amber',
  room_study_end: 'coral',
  room_profile_report_resolve: 'amber',
  rooms_purge_study: 'coral',
  rooms_awards_generate: 'forest',
  leaderboard_exclude: 'coral',
  leaderboard_include: 'amber',
  room_capacity_decide: 'amber',
  room_challenge_create: 'forest',
  room_challenge_update: 'amber',
  room_challenge_delete: 'coral',
  room_trial_create: 'forest',
  room_reward_quota_set: 'amber',
  rooms_setting_update: 'amber',
  rooms_access_grant: 'forest',
  rooms_access_revoke: 'coral',
  rooms_invites_grant: 'forest',
  room_report_resolve: 'amber',
  room_removal_decide: 'amber',
  room_message_delete: 'coral',
  room_message_pin: 'ink',
  room_announcement_post: 'forest',
  room_review_decide: 'amber',
  room_sanction_apply: 'coral',
  room_sanction_revoke: 'amber',
  rooms_banned_words_update: 'amber',
  room_task_create: 'forest',
  room_task_update: 'amber',
  room_task_delete: 'coral',
  room_event_create: 'forest',
  room_event_update: 'amber',
  room_event_delete: 'coral',
  room_payment_confirm: 'forest',
  room_code_reissue: 'amber',
  rooms_control_update: 'amber',
  rooms_limits_update: 'amber',
  edit_gender: 'ink',
  ai_plan_add: 'forest',
  ai_plan_edit: 'amber',
  ai_plan_toggle: 'amber',
  ai_plan_reorder: 'ink',
  ai_plan_delete: 'coral',
  ai_sub_activate: 'forest',
  ai_sub_renew: 'forest',
  ai_sub_cancel: 'coral',
  ai_pricing_update: 'amber',
  ai_models_update: 'amber',
  ai_persona_update: 'amber',
  audit_purge: 'coral',
  forum_kind_change: 'amber',
  forum_unsolve: 'amber',
};

const ACTION_LABEL = {
  ban: 'حظر حساب',
  unban: 'إلغاء حظر',
  promote: 'ترقية',
  demote: 'سحب صلاحية',
  delete_thread: 'حذف سؤال',
  delete_reply: 'حذف رد',
  delete_report_content: 'حذف محتوى مُبلّغ عنه',
  edit_profile: 'تعديل بيانات حساب',
  publish_announcement: 'نشر رسالة عامة',
  hide_announcement: 'إخفاء رسالة عامة',
  bulk_ban: 'حظر جماعي',
  bulk_delete_threads: 'حذف جماعي لأسئلة',
  ai_enable: 'تفعيل المساعد الذكي',
  client_error_status: 'تغيير حالة عطل',
  student_division_update: 'تعديل التقسيم الدراسي لطالب',
  bulk_promotion: 'ترقية جماعية (نقل الصفوف)',
  catalog_lessons_add: 'إضافة دروس منهج',
  catalog_lessons_copy: 'نسخ دروس منهج',
  catalog_lessons_reorder: 'ترتيب دروس منهج',
  catalog_lesson_delete: 'مسح درس منهج',
  catalog_subject_add: 'إضافة مادة منهج',
  catalog_subject_edit: 'تعديل مادة منهج',
  catalog_subject_delete: 'مسح مادة منهج',
  catalog_unit_add: 'إضافة وحدة منهج',
  catalog_unit_edit: 'تعديل وحدة منهج',
  catalog_unit_delete: 'مسح وحدة منهج',
  catalog_unit_reorder: 'ترتيب وحدات منهج',
  catalog_lessons_move: 'نقل دروس بين الوحدات',
  catalog_curriculum_copy: 'نسخ منهج مادة',
  catalog_term_update: 'تغيير الترم الحالي',
  material_add: 'إضافة ملف ملخصاتنا',
  material_edit: 'تعديل ملف ملخصاتنا',
  material_toggle: 'إظهار/إخفاء ملف ملخصاتنا',
  material_reorder: 'ترتيب ملفات ملخصاتنا',
  material_replace: 'تبديل ملف ملخصاتنا',
  material_delete: 'مسح ملف ملخصاتنا',
  client_error_delete: 'حذف تقارير عطل',
  bulk_ai_enable: 'تفعيل جماعي للمساعد الذكي',
  bulk_ai_disable: 'إيقاف جماعي للمساعد الذكي',
  bulk_ai_on: 'تفعيل جماعي للمساعد الذكي',
  bulk_ai_off: 'إيقاف جماعي للمساعد الذكي',
  bulk_ai_reset_limit: 'مسح الحد اليومي المخصص (جماعي)',
  bulk_unban: 'فك حظر جماعي',
  ai_disable: 'إيقاف المساعد الذكي',
  ai_limit_override: 'تعديل حد المساعد الذكي',
  room_request_approve: 'قبول طلب غرفة',
  room_request_reject: 'رفض طلب غرفة',
  room_create_public: 'إنشاء غرفة عامة',
  room_set_status: 'تغيير حالة غرفة',
  room_study_max_set: 'تعديل أقصى مدة لجلسة غرفة',
  room_daily_count_set: 'تعديل عدد المهام اليومية لغرفة',
  room_study_end: 'إنهاء جلسة مذاكرة',
  room_profile_report_resolve: 'قرار في بلاغ بروفايل غرفة',
  rooms_purge_study: 'تنضيف بيانات جلسات المذاكرة',
  rooms_awards_generate: 'توزيع مكافآت الغرف يدويًا',
  leaderboard_exclude: 'إخفاء طالب من لوحة التصنيف',
  leaderboard_include: 'إرجاع طالب للوحة التصنيف',
  room_capacity_decide: 'قرار في طلب تغيير سعة',
  room_challenge_create: 'إنشاء تحدي في غرفة',
  room_challenge_update: 'تعديل تحدي في غرفة',
  room_challenge_delete: 'حذف تحدي من غرفة',
  room_trial_create: 'إنشاء غرفة تجربة مجانية',
  room_reward_quota_set: 'تعديل مقاعد مكافآت غرفة',
  rooms_setting_update: 'تعديل إعداد نمو الغرف',
  rooms_access_grant: 'منح وصول لغرف المذاكرة',
  rooms_access_revoke: 'سحب وصول لغرف المذاكرة',
  rooms_invites_grant: 'منح أكواد دعوة زيادة',
  room_report_resolve: 'قرار في بلاغ غرفة',
  room_removal_decide: 'قرار في طلب حذف رسالة',
  room_message_delete: 'حذف رسالة من غرفة',
  room_message_pin: 'تثبيت رسالة في غرفة',
  room_announcement_post: 'نشر إعلان في غرفة',
  room_review_decide: 'قرار في طلب مراجعة عضو',
  room_sanction_apply: 'تطبيق عقوبة (غرف)',
  room_sanction_revoke: 'إلغاء عقوبة (غرف)',
  rooms_banned_words_update: 'تعديل كلمات الغرف الممنوعة',
  room_task_create: 'إضافة مهمة في غرفة',
  room_task_update: 'تعديل مهمة في غرفة',
  room_task_delete: 'حذف مهمة من غرفة',
  room_event_create: 'إضافة حدث في جدول غرفة',
  room_event_update: 'تعديل حدث في جدول غرفة',
  room_event_delete: 'حذف حدث من جدول غرفة',
  room_payment_confirm: 'تأكيد دفع غرفة',
  room_code_reissue: 'إعادة إصدار كود غرفة',
  rooms_control_update: 'تعديل مفتاح إيقاف الغرف',
  rooms_limits_update: 'تعديل حدود الغرف',
  edit_gender: 'تعديل جنس طالب',
  ai_plan_add: 'إضافة خطة بو',
  ai_plan_edit: 'تعديل خطة بو',
  ai_plan_toggle: 'إظهار/إخفاء خطة بو',
  ai_plan_reorder: 'ترتيب خطط بو',
  ai_plan_delete: 'مسح خطة بو',
  ai_sub_activate: 'تفعيل اشتراك بو',
  ai_sub_renew: 'تجديد اشتراك بو',
  ai_sub_cancel: 'إلغاء اشتراك بو',
  ai_pricing_update: 'تعديل أسعار الموديلات',
  ai_models_update: 'تعديل موديلات بو',
  ai_persona_update: 'تعديل شخصية بو',
  audit_purge: 'تصفير سجل النشاط',
  forum_kind_change: 'تغيير نوع منشور',
  forum_unsolve: 'إلغاء أفضل إجابة',
};

export default function AuditLog() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('الكل');
  const [adminFilter, setAdminFilter] = useState('الكل');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    load();
  }, [reloadKey]);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('admin_audit_log')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) toast('تعذّر تحميل سجل النشاط', 'error', error);
    setRows(data || []);
    setLoading(false);
  };

  const admins = useMemo(() => {
    const names = new Set(rows.map((r) => r.admin_name || 'أدمن'));
    return ['الكل', ...Array.from(names).sort()];
  }, [rows]);

  const actionsPresent = useMemo(() => {
    const acts = new Set(rows.map((r) => r.action));
    return ['الكل', ...Array.from(acts).sort()];
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const from = dateFrom ? new Date(dateFrom + 'T00:00:00') : null;
    const to = dateTo ? new Date(dateTo + 'T23:59:59') : null;
    return rows.filter((r) => {
      const matchesSearch = !q || (r.details || '').toLowerCase().includes(q) || (r.admin_name || '').toLowerCase().includes(q);
      const matchesAction = actionFilter === 'الكل' || r.action === actionFilter;
      const matchesAdmin = adminFilter === 'الكل' || (r.admin_name || 'أدمن') === adminFilter;
      const createdAt = new Date(r.created_at);
      const matchesFrom = !from || createdAt >= from;
      const matchesTo = !to || createdAt <= to;
      return matchesSearch && matchesAction && matchesAdmin && matchesFrom && matchesTo;
    });
  }, [rows, search, actionFilter, adminFilter, dateFrom, dateTo]);

  const exportCsv = () => {
    exportToCsv(
      'سجل-النشاط-طالب-علم.csv',
      filtered,
      [
        { key: 'created_at', label: 'التاريخ' },
        { key: 'admin_name', label: 'الأدمن' },
        { key: 'action', label: 'الإجراء' },
        { key: 'target_type', label: 'نوع الهدف' },
        { key: 'details', label: 'التفاصيل' },
      ]
    );
  };

  const clearFilters = () => {
    setSearch('');
    setActionFilter('الكل');
    setAdminFilter('الكل');
    setDateFrom('');
    setDateTo('');
  };

  const hasActiveFilters = search || actionFilter !== 'الكل' || adminFilter !== 'الكل' || dateFrom || dateTo;

  return (
    <div>
      <PageHeader eyebrow="شفافية وتتبّع" title="سجل النشاط" />

      <AuditArchiveCard labelOf={(a) => ACTION_LABEL[a]} refreshKey={reloadKey} onPurged={() => setReloadKey((k) => k + 1)} />

      <div className="flex flex-wrap gap-2 mb-5">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="بحث في التفاصيل أو اسم الأدمن..."
          className="input-field flex-1 min-w-[200px]"
        />
        <select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className="input-field md:w-56">
          {actionsPresent.map((a) => (
            <option key={a} value={a}>{a === 'الكل' ? 'كل الإجراءات' : (ACTION_LABEL[a] || a)}</option>
          ))}
        </select>
        <select value={adminFilter} onChange={(e) => setAdminFilter(e.target.value)} className="input-field md:w-44">
          {admins.map((a) => <option key={a}>{a}</option>)}
        </select>
        <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="input-field md:w-40" title="من تاريخ" />
        <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="input-field md:w-40" title="إلى تاريخ" />
        {hasActiveFilters && (
          <button onClick={clearFilters} className="btn-ghost !px-3 text-xs">مسح الفلاتر</button>
        )}
        <button onClick={exportCsv} disabled={filtered.length === 0} className="btn-primary !px-4 text-xs">تصدير CSV</button>
      </div>

      {loading ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <EmptyState icon="⧉" title="مفيش نشاط مسجّل لسه" hint="كل إجراء إداري (حظر، حذف، ترقية) هيظهر هنا تلقائيًا" />
      ) : filtered.length === 0 ? (
        <EmptyState icon="⧉" title="مفيش نتائج مطابقة للفلاتر دي" />
      ) : (
        <div className="card divide-y divide-surface-line overflow-hidden">
          {filtered.map((r) => (
            <div key={r.id} className="p-4 flex items-start gap-3">
              <Stamp tone={ACTION_TONE[r.action] || 'ink'}>{ACTION_LABEL[r.action] || r.action}</Stamp>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold select-text">{r.details || r.target_type}</p>
                <p className="text-xs text-muted mt-0.5">
                  {r.admin_name || 'أدمن'} · {new Date(r.created_at).toLocaleString('ar-EG')}
                </p>
                {r.target_id && (
                  <p className="text-[11px] text-muted mt-0.5" dir="ltr">
                    {r.target_type}: <CopyText value={r.target_id} />
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && rows.length === 500 && (
        <p className="text-xs text-muted mt-4">
          الفلاتر شغالة على آخر 500 إجراء بس (أحدث سجلات). لو محتاج تفتيش أبعد من كده، صدّر CSV بشكل دوري.
        </p>
      )}
    </div>
  );
}
