// صفحة معاينة ملفات «ملخصاتنا»: بتتفتح جوه iframe بـ sandbox="allow-scripts" (من غير allow-same-origin)،
// وبتستقبل نص الـHTML من لوحة التحكم برسالة وتكتبه في نفسها تحت نفس سياسة الـCSP اللي التطبيق بيستخدمها.
// ليه صفحة مستقلة بدل iframe srcdoc: الـsrcdoc بيرث CSP الصفحة الأم (script-src 'self' وfont-src من غير data:)،
// فالسكريبتات والخطوط المضمّنة ماكانتش هتشتغل في المعاينة. الهيدر الخاص بالصفحة دي في vercel.json.
(function () {
  var PREVIEW_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'";
  var META = '<meta http-equiv="Content-Security-Policy" content="' + PREVIEW_CSP + '">';

  // الـCSP لازم يكون أول حاجة في <head>. لو مفيش <head> بنعمل واحد بعد <html> (أو بعد الـdoctype)
  function injectCsp(html) {
    var head = /<head(?:\s[^>]*)?>/i.exec(html);
    if (head) return html.slice(0, head.index + head[0].length) + META + html.slice(head.index + head[0].length);
    var root = /<html(?:\s[^>]*)?>/i.exec(html);
    if (root) return html.slice(0, root.index + root[0].length) + '<head>' + META + '</head>' + html.slice(root.index + root[0].length);
    var doctype = /^\s*<!doctype[^>]*>/i.exec(html);
    if (doctype) return html.slice(0, doctype[0].length) + '<head>' + META + '</head>' + html.slice(doctype[0].length);
    return '<head>' + META + '</head>' + html;
  }

  var rendered = false;
  window.addEventListener('message', function (event) {
    var data = event.data;
    if (rendered || event.source !== window.parent) return;
    if (!data || data.type !== 'material-html' || typeof data.html !== 'string') return;
    rendered = true;
    document.open();
    document.write(injectCsp(data.html));
    document.close();
  });

  // اللوحة بتبعت المحتوى بعد ما تسمع إن الصفحة جاهزة
  window.parent.postMessage({ type: 'material-preview-ready' }, '*');
})();
