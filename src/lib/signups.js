// التسجيلات اليومية للرئيسية (نقي). الأيام بتوقيت القاهرة، مش "كل ٢٤ ساعة ورا" زي الأول،
// فعدّاد النهارده بيبدأ من نص الليل بتوقيت القاهرة.

const pad = (n) => String(n).padStart(2, '0');
const keyOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;

/** آخر n يوم بتوقيت القاهرة 'YYYY-MM-DD' (الأقدم الأول، وآخرهم النهارده). حساب تقويم صرف، فمفيش مشكلة مع تغيير التوقيت الصيفي */
export function cairoDayKeys(n, now = Date.now()) {
  const today = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  const [y, m, d] = today.split('-').map(Number);
  const keys = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const dt = new Date(Date.UTC(y, m - 1, d - i));
    keys.push(keyOf(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()));
  }
  return keys;
}

/** صفوف admin_signups_daily ({ day, signups }) لمصفوفة أعداد بنفس ترتيب المفاتيح */
export function bucketsFromDaily(rows, keys) {
  const byDay = new Map((rows || []).map((r) => [String(r.day).slice(0, 10), Number(r.signups) || 0]));
  return keys.map((k) => byDay.get(k) || 0);
}
