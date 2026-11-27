// تحويل وقت بتوقيت القاهرة (من حقول datetime-local) إلى ISO والعكس، مع التوقيت الصيفي.
// توقيت القاهرة بيتبدّل بين +02:00 و+03:00، فبنجرّب الاتنين ونتأكد إن الرجوع للقاهرة بيطلع نفس الوقت.

const PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** وقت القاهرة لـ Date بصيغة YYYY-MM-DDTHH:mm (قيمة حقل datetime-local) */
export function dateToCairoLocal(date) {
  const parts = PARTS.formatToParts(date);
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** ISO (UTC) -> قيمة datetime-local بتوقيت القاهرة. فاضي لو القيمة مش صالحة */
export function isoToCairoLocal(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : dateToCairoLocal(d);
}

/** قيمة datetime-local (توقيت القاهرة) -> ISO UTC. null لو القيمة مش صالحة أو مش موجودة في القاهرة */
export function cairoLocalToIso(local) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(local || ''))) return null;
  for (const offset of ['+03:00', '+02:00']) {
    const candidate = new Date(`${local}:00${offset}`);
    if (Number.isNaN(candidate.getTime())) return null;
    if (dateToCairoLocal(candidate) === local) return candidate.toISOString();
  }
  return null;
}
