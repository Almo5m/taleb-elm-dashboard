# دليل كتابة ملفات "ملخصاتنا" (HTML)

الملف بيتفتح جوه التطبيق في عارض معزول من غير نت. اتبع القواعد دي عشان يظهر زي ما صممته بالظبط.

## القواعد
1. **ملف واحد مكتفي بنفسه.** كل CSS و(لو فيه) JavaScript جوه نفس الملف. مفيش `<link>` ولا `<script src>` خارجي.
2. **الصور جوه الملف** بصيغة `data:` (base64): `<img src="data:image/webp;base64,...">`. الأفضل WebP أو JPEG مضغوط. الصور الكبيرة بتكبّر الملف بسرعة.
3. **الخطوط:** استخدم خطوط النظام (`font-family: system-ui, "Segoe UI", Tahoma, sans-serif`). لو عايز خط معيّن ضمّنه `@font-face` بصيغة `data:` (WOFF2 الأخف)، وخد بالك من الحجم.
4. **الحجم ≤ ٣ ميجا.** الأفضل أقل من ١ ميجا (الطالب بيحمّله من النت كل نسخة جديدة).
5. **الاتجاه عربي:** `<html lang="ar" dir="rtl">` و`<meta charset="utf-8">`.
6. **الموبايل أولًا:** `<meta name="viewport" content="width=device-width, initial-scale=1">`، وعرض مرن (`max-width: 100%`)، وجداول عريضة جوه `div` بـ`overflow-x: auto`.
7. **التصميم يشتغل فاتح وداكن:** استخدم `@media (prefers-color-scheme: dark)` (التطبيق بيبعت وضع الجهاز)، أو خلفية بيضا وخطك غامق دايمًا لو مش هتعمل داكن.
8. **JavaScript مسموح** (اختبارات تفاعلية مثلًا)، بس من غير شبكة: مفيش `fetch` ولا `XMLHttpRequest` ولا `WebSocket` ولا `localStorage`. الصفحة بتتحمّل كل مرة من الأول.
9. **الروابط الخارجية مبتفتحش.** روابط الصفحة نفسها (`#section`) شغالة.
10. **مفيش** `<iframe>` و`<object>` و`<embed>` و`<base>` و`<form>` للإرسال.

## هيكل مقترح
```html
<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>عنوان الملف</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, "Segoe UI", Tahoma, sans-serif; line-height: 1.9; margin: 0; padding: 16px; }
  h1, h2 { line-height: 1.4; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #8884; padding: 8px; }
  img { max-width: 100%; height: auto; }
</style>
</head>
<body>
  <h1>...</h1>
</body>
</html>
```

## قبل ما ترفع
- افتحه في متصفح بوضع الطيران، ولو في حاجة مش ظاهرة يبقى فيه مورد خارجي.
- شوف حجمه، وشغّل "معاينة" في اللوحة (نفس عزل التطبيق).
