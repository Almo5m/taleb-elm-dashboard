// الصالة المفتوحة + صورة الغرفة + النص الأصلي للرسايل المعدّلة (supabase_rooms_hall.sql و supabase_rooms_cover.sql و supabase_rooms_chat_edit.sql).
// نقي، من غير React ولا Supabase، والتحقق هنا نسخة من قواعد السيرفر (السيرفر هو اللي بيحكم في الآخر).

export const HALL_RPC = {
  getRules: 'admin_get_hall_rules',
  setRules: 'admin_set_hall_rules',
  setRoomHall: 'admin_set_room_hall',
  setCover: 'admin_set_room_cover',
};

// ---------- قواعد الصالة ----------

export const HALL_BLOCK_MIN = 30;
export const HALL_BLOCK_MAX = 480;
export const HALL_CAP_MIN = 60;
export const HALL_CAP_MAX = 960;

const isBlank = (v) => v === null || v === undefined || String(v).trim() === '';
const toInt = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : NaN);

/** رد admin_get_hall_rules ← قواعد بأسماء ثابتة، أو null لو الشكل مش متوقع */
export function normalizeHallRules(data) {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  const block = Number(row.block_minutes);
  const cap = Number(row.daily_cap_minutes);
  if (!Number.isFinite(block) || !Number.isFinite(cap)) return null;
  const sessions = Number(row.max_sessions_per_day);
  return { blockMinutes: block, dailyCapMinutes: cap, maxSessionsPerDay: Number.isFinite(sessions) ? sessions : null };
}

/** نفس شروط السيرفر: الفترة ٣٠..٤٨٠، الحد اليومي ٦٠..٩٦٠، والحد ≥ الفترة. المدخلات دقايق صحيحة. */
export function validateHallRules(input) {
  const errors = { block: '', cap: '' };
  const block = isBlank(input?.block) ? NaN : toInt(input.block);
  const cap = isBlank(input?.cap) ? NaN : toInt(input.cap);
  if (!Number.isInteger(block)) errors.block = 'اكتب الفترة المتواصلة بالدقايق (رقم صحيح)';
  else if (block < HALL_BLOCK_MIN || block > HALL_BLOCK_MAX) errors.block = `الفترة المتواصلة لازم تكون بين ${HALL_BLOCK_MIN} و${HALL_BLOCK_MAX} دقيقة`;
  if (!Number.isInteger(cap)) errors.cap = 'اكتب الحد اليومي بالدقايق (رقم صحيح)';
  else if (cap < HALL_CAP_MIN || cap > HALL_CAP_MAX) errors.cap = `الحد اليومي لازم يكون بين ${HALL_CAP_MIN} و${HALL_CAP_MAX} دقيقة`;
  if (!errors.block && !errors.cap && cap < block) errors.cap = 'الحد اليومي لازم يكون أكبر من الفترة المتواصلة أو يساويها';
  const ok = !errors.block && !errors.cap;
  return { ok, errors, rules: ok ? { blockMinutes: block, dailyCapMinutes: cap } : null };
}

export const buildSetHallRulesParams = (rules) => ({ p_block_minutes: rules.blockMinutes, p_daily_cap_minutes: rules.dailyCapMinutes });

/** دقايق ← «ساعتين» / «١٢ ساعة» / «ساعة ونص» / «٤٥ دقيقة» للتلميح تحت الخانة */
export function minutesLabel(minutes) {
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return '';
  if (m < 60) return `${m} دقيقة`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  const hours = h === 1 ? 'ساعة' : h === 2 ? 'ساعتين' : `${h} ${h <= 10 ? 'ساعات' : 'ساعة'}`;
  return rest ? `${hours} و${rest} دقيقة` : hours;
}

/** تغييرات القواعد لسجل النشاط */
export function hallRulesChanges(from, to) {
  const changes = {};
  if (from?.blockMinutes !== to.blockMinutes) changes['الفترة المتواصلة (دقيقة)'] = { from: from?.blockMinutes ?? '—', to: to.blockMinutes };
  if (from?.dailyCapMinutes !== to.dailyCapMinutes) changes['الحد اليومي (دقيقة)'] = { from: from?.dailyCapMinutes ?? '—', to: to.dailyCapMinutes };
  return changes;
}

// ---------- قفل الصالة على غرفة ----------

export const buildSetRoomHallParams = (roomId, enabled) => ({ p_room_id: roomId, p_enabled: !!enabled });

/** حالة الصالة للغرفة: 'open' | 'closed' | 'unknown' (العمود مش موجود لسه = السكريبت ماتشغّلش) */
export const hallState = (room) => (room?.hallEnabled === true ? 'open' : room?.hallEnabled === false ? 'closed' : 'unknown');

// ---------- صورة الغرفة ----------

export const ROOM_COVER_BUCKET = 'room-covers';
export const COVER_SIZE = 512;
export const COVER_MAX_BYTES = 2 * 1024 * 1024; // حد الـbucket
export const COVER_INPUT_MAX_BYTES = 15 * 1024 * 1024; // الصورة الأصلية قبل التصغير
export const COVER_MIME = ['image/jpeg', 'image/png', 'image/webp'];
export const COVER_URL_MAX = 500;
const PUBLIC_MARKER = `/storage/v1/object/public/${ROOM_COVER_BUCKET}/`;

/** ملف الصورة المختار (قبل التصغير) */
export function validateCoverInput(file) {
  if (!file || typeof file !== 'object') return 'اختار صورة';
  if (!COVER_MIME.includes(file.type)) return 'الصورة لازم تكون JPG أو PNG أو WebP';
  if (!(file.size > 0)) return 'الملف فاضي';
  if (file.size > COVER_INPUT_MAX_BYTES) return 'الصورة كبيرة أوي (الحد الأقصى ١٥ ميجا قبل التصغير)';
  return '';
}

/** الصورة بعد التصغير: لازم تدخل في حد الـbucket (٢ ميجا) وبنوع مسموح */
export function validateCoverBlob(blob) {
  if (!blob || !COVER_MIME.includes(blob.type)) return 'تعذّر تجهيز الصورة بصيغة مسموحة';
  if (!(blob.size > 0)) return 'الصورة طلعت فاضية';
  if (blob.size > COVER_MAX_BYTES) return 'الصورة لسه أكبر من ٢ ميجا بعد التصغير: جرّب صورة أبسط';
  return '';
}

/** قص مربّع من منتصف الصورة */
export function squareCrop(width, height) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!(w > 0) || !(h > 0)) return null;
  const side = Math.min(w, h);
  return { sx: Math.floor((w - side) / 2), sy: Math.floor((h - side) / 2), side };
}

const EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
/** مسار الرفع: اسم جديد كل مرة عشان الكاش. roomId لازم uuid (مفيش / ولا ..) */
export function coverStoragePath(roomId, mime, now = Date.now()) {
  if (!/^[0-9a-fA-F-]{8,64}$/.test(String(roomId ?? ''))) return null;
  const ext = EXT[mime];
  if (!ext || !Number.isFinite(now)) return null;
  return `${roomId}/${Math.floor(now)}.${ext}`;
}

/** نفس شرط السيرفر: https، أقل من ٥٠٠ حرف، ومن مسار الـbucket ده */
export function isRoomCoverUrl(url) {
  if (typeof url !== 'string') return false;
  const u = url.trim();
  return u.length > 0 && u.length <= COVER_URL_MAX && /^https:\/\//.test(u) && u.includes(PUBLIC_MARKER);
}

/** رابط صورة يتعرض في <img>: https بس ومن الـbucket ده، غير كده null (الرابط جاي من قاعدة البيانات لكن مبنثقش) */
export function safeCoverUrl(url) {
  if (!isRoomCoverUrl(url)) return null;
  try { return new URL(url.trim()).protocol === 'https:' ? url.trim() : null; } catch { return null; }
}

/** مسار الملف جوه الـbucket من رابطه العام (لمسح الصورة القديمة). null لو الرابط مش من الـbucket أو المسار مشبوه */
export function coverPathFromUrl(url) {
  if (!isRoomCoverUrl(url)) return null;
  const rest = url.trim().split(PUBLIC_MARKER)[1] || '';
  let path;
  try { path = decodeURIComponent(rest.split(/[?#]/)[0]); } catch { return null; }
  if (!path || path.startsWith('/') || path.split('/').some((p) => p === '' || p === '.' || p === '..')) return null;
  return path;
}

export const buildSetCoverParams = (roomId, url) => ({ p_room_id: roomId, p_url: url ? String(url).trim() : null });
