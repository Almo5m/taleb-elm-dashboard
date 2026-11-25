import { pageCount } from '../lib/accountsQuery';

// ترقيم الصفحات: «  السابق  ١ / ٣  التالي  ». page بيبدأ من ١.
export default function Pager({ page, total, size, onPage, loading = false }) {
  const pages = pageCount(total, size);
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const first = total === 0 ? 0 : (page - 1) * size + 1;
  return (
    <div className="flex items-center justify-between gap-3 mt-5 flex-wrap" role="navigation" aria-label="الصفحات">
      <p className="text-xs text-muted">{fmt(first)}–{fmt(Math.min(page * size, total))} من {fmt(total)}</p>
      <div className="flex items-center gap-2">
        <button onClick={() => onPage(1)} disabled={page === 1 || loading} className="btn-ghost !px-3 !py-1.5 text-sm" aria-label="أول صفحة">«</button>
        <button onClick={() => onPage(Math.max(1, page - 1))} disabled={page === 1 || loading} className="btn-ghost !px-3 !py-1.5 text-sm">السابق</button>
        <span className="text-sm font-semibold px-1">{page} / {fmt(pages)}</span>
        <button onClick={() => onPage(Math.min(pages, page + 1))} disabled={page >= pages || loading} className="btn-ghost !px-3 !py-1.5 text-sm">التالي</button>
        <button onClick={() => onPage(pages)} disabled={page >= pages || loading} className="btn-ghost !px-3 !py-1.5 text-sm" aria-label="آخر صفحة">»</button>
      </div>
    </div>
  );
}
