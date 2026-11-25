// أرشفة سجل النشاط (نقي): تنبيه عند حد معيّن، اسم ملف CSV واضح بالعربي، وصفوف التصدير.
// بعد التصدير بيتصفّر السجل (دالة purge_audit_log في sql/supabase_admin_scale.sql).

export const AUDIT_LIMIT = 10000; // التنبيه بيظهر لما السجل يوصل الرقم ده
export const NEAR_RATIO = 0.8; // تحذير مبكّر من ٨٠٪

/** حالة السجل: ok | near (فوق ٨٠٪) | full (وصل الحد أو عدّاه) */
export function auditStatus(count, limit = AUDIT_LIMIT) {
  const n = Number(count) || 0;
  const pct = Math.min(100, Math.round((n / limit) * 100));
  if (n >= limit) return { level: 'full', pct };
  return { level: n >= limit * NEAR_RATIO ? 'near' : 'ok', pct };
}

const cairo = (iso) => {
  if (iso === null || iso === undefined || iso === '') return null; // new Date(null) بيطلع ١٩٧٠ مش تاريخ غلط
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).map((p) => [p.type, p.value])
  );
  return parts;
};

/** 'YYYY-MM-DD' بتوقيت القاهرة */
export function cairoDate(iso) {
  const p = cairo(iso);
  return p ? `${p.year}-${p.month}-${p.day}` : '';
}

/** 'YYYY-MM-DD HH:mm:ss' بتوقيت القاهرة (للـ CSV) */
export function cairoStamp(iso) {
  const p = cairo(iso);
  return p ? `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}` : '';
}

/**
 * اسم ملف الأرشفة بالعربي: سجل-نشاط-لوحة-طالب-علم_من-2026-09-01_إلى-2026-11-24_4875-سجل.csv
 * (التواريخ بتوقيت القاهرة، من أقدم سجل لأحدث سجل اتصدّر).
 */
export function archiveFileName({ firstIso, lastIso, count }) {
  const from = cairoDate(firstIso) || 'غير-معروف';
  const to = cairoDate(lastIso) || 'غير-معروف';
  return `سجل-نشاط-لوحة-طالب-علم_من-${from}_إلى-${to}_${Number(count) || 0}-سجل.csv`;
}

export const ARCHIVE_COLUMNS = [
  { key: 'date', label: 'التاريخ (توقيت القاهرة)' },
  { key: 'admin', label: 'الأدمن' },
  { key: 'action', label: 'الإجراء' },
  { key: 'target_type', label: 'نوع الهدف' },
  { key: 'target_id', label: 'معرّف الهدف' },
  { key: 'details', label: 'التفاصيل' },
];

/** صفوف السجل لصفوف CSV بأعمدة عربية (الإجراء بالاسم العربي، والتاريخ بتوقيت القاهرة) */
export function toArchiveRows(rows, labelOf = (a) => a) {
  return rows.map((r) => ({
    date: cairoStamp(r.created_at),
    admin: r.admin_name || 'أدمن',
    action: labelOf(r.action) || r.action || '',
    target_type: r.target_type || '',
    target_id: r.target_id || '',
    details: r.details || '',
  }));
}
