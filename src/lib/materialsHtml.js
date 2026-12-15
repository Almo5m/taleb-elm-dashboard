// فحص ملف HTML في المتصفح قبل رفعه لـ«ملخصاتنا». نقي ومن غير Supabase عشان يتختبر في Node.
// الفحص ده تسهيل للأدمن (يشوف المشكلة قبل الرفع). العزل الحقيقي في التطبيق (sandbox + CSP) مش هنا.
// بنفحص النص زي ما هو من غير ما نشيل التعليقات: `<!-->` بيخلّي مسح التعليقات بالـregex يخبّي وسم خطر.

export const MAX_FILE_BYTES = 3145728; // ٣ ميجا، نفس حد الـbucket وقيد file_size
export const ALLOWED_EXTENSIONS = ['.html', '.htm'];

const EXTERNAL_URL = /^\s*(?:https?:)?\/\//i;

const tagsOf = (html, name) => html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || [];

// قيمة خاصية جوه وسم واحد (بين " " أو ' ' أو من غير علامات). null لو الخاصية مش موجودة
export function attrValue(tag, name) {
  const m = tag.match(new RegExp(`(?:^|[\\s"'/])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

const hasExternalAttr = (tag, name) => {
  const v = attrValue(tag, name);
  return v !== null && EXTERNAL_URL.test(v);
};

const countExternalAttr = (html, tagName, attr) => tagsOf(html, tagName).filter((t) => hasExternalAttr(t, attr)).length;

// الأخطاء بترفض الرفع، والتحذيرات بتتعرض بس
export function inspectHtml(html) {
  const text = String(html ?? '');
  const errors = [];
  const warnings = [];

  for (const name of ['iframe', 'object', 'embed', 'base']) {
    if (new RegExp(`<${name}\\b`, 'i').test(text)) errors.push(`الملف فيه <${name}> وده ممنوع`);
  }
  if (tagsOf(text, 'meta').some((t) => /refresh/i.test(attrValue(t, 'http-equiv') ?? ''))) {
    errors.push('الملف فيه <meta http-equiv="refresh"> وده ممنوع');
  }
  if (countExternalAttr(text, 'script', 'src') > 0) errors.push('الملف بيحمّل سكريبت خارجي (<script src="http...">). ضمّن السكريبت جوه الملف');
  if (countExternalAttr(text, 'form', 'action') > 0) errors.push('الملف فيه <form> بيبعت لرابط خارجي وده ممنوع');

  const external = countExternalAttr(text, 'img', 'src')
    + countExternalAttr(text, 'link', 'href')
    + (text.match(/url\(\s*["']?\s*(?:https?:)?\/\//gi) || []).length
    + (text.match(/@import\b/gi) || []).length;
  if (external > 0) warnings.push(`فيه ${external} مورد خارجي (صورة أو ستايل أو خط). المورد ده مش هيتحمّل في التطبيق: ضمّنه جوه الملف (data:)`);

  const links = countExternalAttr(text, 'a', 'href');
  if (links > 0) warnings.push(`فيه ${links} رابط خارجي (<a href="http...">). الروابط الخارجية مبتفتحش في التطبيق`);

  return { errors, warnings };
}

export const hasExtension = (name) => ALLOWED_EXTENSIONS.some((ext) => String(name ?? '').toLowerCase().endsWith(ext));

// فحص الاسم والحجم قبل قراءة المحتوى
export function checkFileBasics({ name, size }) {
  if (!hasExtension(name)) return 'لازم HTML (الامتداد .html أو .htm)';
  if (!size) return 'الملف فاضي';
  if (size > MAX_FILE_BYTES) return 'الملف أكبر من ٣ ميجا';
  return null;
}

// قراءة البايتات كـUTF-8. أي رمز استبدال (\uFFFD) معناه الملف مش UTF-8 سليم
export function decodeUtf8(buffer) {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
  if (text.includes('\uFFFD')) return { text: null, error: 'الملف مش UTF-8' };
  return { text, error: null };
}

// الفحص الكامل لملف (File) في المتصفح. بيرجّع errors/warnings دايمًا، وok = مفيش أخطاء
export async function inspectUpload(file) {
  const basic = checkFileBasics({ name: file?.name, size: file?.size });
  if (basic) return { ok: false, errors: [basic], warnings: [], text: null };
  const { text, error } = decodeUtf8(await file.arrayBuffer());
  if (error) return { ok: false, errors: [error], warnings: [], text: null };
  if (!text.trim()) return { ok: false, errors: ['الملف فاضي'], warnings: [], text: null };
  const { errors, warnings } = inspectHtml(text);
  return { ok: errors.length === 0, errors, warnings, text };
}
