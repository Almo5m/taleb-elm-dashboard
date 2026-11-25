// استهلاك قاعدة البيانات (نقي). الباقة المجانية في Supabase: ٥٠٠ ميجا للمشروع.
// لو الباقة اتغيّرت، غيّر FREE_LIMIT_BYTES.

export const FREE_LIMIT_BYTES = 500 * 1024 * 1024;

/** ok | near (من ٧٠٪) | full (من ٩٠٪) */
export function usageLevel(bytes, limit = FREE_LIMIT_BYTES) {
  const ratio = (Number(bytes) || 0) / limit;
  if (ratio >= 0.9) return 'full';
  return ratio >= 0.7 ? 'near' : 'ok';
}

export const usagePct = (bytes, limit = FREE_LIMIT_BYTES) => Math.min(100, Math.round(((Number(bytes) || 0) / limit) * 100));

/** حجم مقروء: 1.5 MB، 320 KB، 2.1 GB (أرقام إنجليزي عشان تتقري صح جنب الأسماء) */
export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

/** أكبر n جداول بالحجم + النسبة من الأكبر (لعرض أعمدة) والنسبة من إجمالي القاعدة */
export function topTables(rows, total, n = 8) {
  const sorted = [...(rows || [])].map((r) => ({ name: r.table_name, bytes: Number(r.total_bytes) || 0, rows: Number(r.row_estimate) || 0 })).sort((a, b) => b.bytes - a.bytes).slice(0, n);
  const max = sorted[0]?.bytes || 1;
  return sorted.map((t) => ({ ...t, ofMax: Math.round((t.bytes / max) * 100), ofTotal: total ? Math.round((t.bytes / total) * 100) : 0 }));
}
