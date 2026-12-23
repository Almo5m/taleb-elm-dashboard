// تجهيز صورة الغرفة في المتصفح: قص مربّع من المنتصف وتصغير لـ٥١٢×٥١٢ وتحويل لـWebP (أو JPEG لو المتصفح مش بيدعم WebP).
// بيضغط على مراحل لحد ما الصورة تدخل في حد الـbucket. (متصفح بس: الحسابات النقية في lib/roomsHall.js)
import { COVER_MAX_BYTES, COVER_SIZE, squareCrop } from './roomsHall.js';

const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

export async function toSquareCover(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { return { error: 'الصورة تالفة أو مش مقروءة' }; }
  try {
    const crop = squareCrop(bitmap.width, bitmap.height);
    if (!crop) return { error: 'أبعاد الصورة مش صالحة' };
    const canvas = document.createElement('canvas');
    canvas.width = COVER_SIZE;
    canvas.height = COVER_SIZE;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // الشفافية (PNG) تتحوّل لأبيض بدل الأسود لو اتحوّلت JPEG
    ctx.fillRect(0, 0, COVER_SIZE, COVER_SIZE);
    ctx.drawImage(bitmap, crop.sx, crop.sy, crop.side, crop.side, 0, 0, COVER_SIZE, COVER_SIZE);
    for (const type of ['image/webp', 'image/jpeg']) {
      for (const quality of [0.9, 0.8, 0.65, 0.5]) {
        const blob = await toBlob(canvas, type, quality);
        if (blob && blob.type === type && blob.size > 0 && blob.size <= COVER_MAX_BYTES) return { blob };
      }
    }
    return { error: 'مقدرناش نصغّر الصورة لأقل من ٢ ميجا: جرّب صورة أبسط' };
  } finally {
    bitmap.close?.();
  }
}
