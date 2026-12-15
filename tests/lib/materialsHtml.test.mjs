import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FILE_BYTES, attrValue, checkFileBasics, decodeUtf8, hasExtension, inspectHtml, inspectUpload } from '../../src/lib/materialsHtml.js';

const page = (body, head = '') => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`;

test('الامتداد والحجم والفاضي', () => {
  assert.equal(hasExtension('a.html'), true);
  assert.equal(hasExtension('A.HTM'), true);
  assert.equal(hasExtension('a.png'), false);
  assert.equal(hasExtension('a.html.exe'), false);
  assert.equal(hasExtension(undefined), false);
  assert.equal(checkFileBasics({ name: 'a.html', size: 10 }), null);
  assert.equal(checkFileBasics({ name: 'a.html', size: MAX_FILE_BYTES }), null);
  assert.equal(checkFileBasics({ name: 'a.html', size: MAX_FILE_BYTES + 1 }), 'الملف أكبر من ٣ ميجا');
  assert.equal(checkFileBasics({ name: 'a.html', size: 0 }), 'الملف فاضي');
  assert.match(checkFileBasics({ name: 'a.png', size: 10 }), /HTML/);
  assert.equal(MAX_FILE_BYTES, 3 * 1024 * 1024);
});

test('UTF-8: رمز الاستبدال معناه ملف مش سليم', () => {
  const ok = decodeUtf8(new TextEncoder().encode('مرحبا <b>عالم</b>'));
  assert.equal(ok.error, null);
  assert.equal(ok.text, 'مرحبا <b>عالم</b>');
  const bad = decodeUtf8(Uint8Array.from([0x3c, 0x70, 0x3e, 0xff, 0xfe, 0x3c, 0x2f, 0x70, 0x3e]).buffer); // بايتات غير صالحة
  assert.equal(bad.error, 'الملف مش UTF-8');
  assert.equal(bad.text, null);
  // windows-1256 لكلمة عربي مش UTF-8
  assert.equal(decodeUtf8(Uint8Array.from([0xda, 0xd1, 0xc8, 0xca]).buffer).error, 'الملف مش UTF-8');
});

test('ملف سليم من غير أخطاء ولا تحذيرات', () => {
  const r = inspectHtml(page('<h1>درس</h1><img src="data:image/png;base64,AAAA"><style>@font-face{src:url(data:font/woff2;base64,AAAA)}</style><a href="#x">x</a>'));
  assert.deepEqual(r, { errors: [], warnings: [] });
});

test('الأخطاء: iframe وobject وembed وbase', () => {
  for (const tag of ['iframe', 'object', 'embed', 'base']) {
    for (const variant of [`<${tag} src="x">`, `<${tag.toUpperCase()} src="x">`, `<${tag}\n src="x">`, `<${tag}>`]) {
      const r = inspectHtml(page(variant));
      assert.equal(r.errors.length, 1, variant);
      assert.ok(r.errors[0].includes(`<${tag}>`));
    }
  }
  // تعليق فيه iframe بيترفض برضه (مبنشيلش التعليقات عن قصد)
  assert.equal(inspectHtml(page('<!-- <iframe src=x> -->')).errors.length, 1);
  assert.equal(inspectHtml(page('<!--><iframe src="https://evil.example"></iframe>-->')).errors.length, 1);
  // كلمات شبه الوسم مش وسم
  assert.deepEqual(inspectHtml(page('<p>الـ iframe وسم، و<baseline></baseline> و<objective>')).errors, []);
});

test('الأخطاء: meta refresh', () => {
  assert.equal(inspectHtml(page('', '<meta http-equiv="refresh" content="0;url=https://x.y">')).errors.length, 1);
  assert.equal(inspectHtml(page('', "<meta content='5' HTTP-EQUIV='Refresh'>")).errors.length, 1);
  assert.equal(inspectHtml(page('', '<meta http-equiv="content-type" content="text/html">')).errors.length, 0);
  assert.equal(inspectHtml(page('', '<meta name="viewport" content="width=device-width">')).errors.length, 0);
});

test('الأخطاء: سكريبت خارجي وفورم خارجي', () => {
  for (const src of ['https://cdn.example/x.js', 'http://x/y.js', '//cdn.example/x.js', ' HTTPS://x/y.js']) {
    assert.equal(inspectHtml(page(`<script src="${src}"></script>`)).errors.length, 1, src);
  }
  assert.equal(inspectHtml(page("<script src='https://x/y.js'></script>")).errors.length, 1);
  assert.equal(inspectHtml(page('<script src=https://x/y.js></script>')).errors.length, 1);
  assert.equal(inspectHtml(page('<script>var src="https://x";</script>')).errors.length, 0, 'نص جوه سكريبت مش src');
  assert.equal(inspectHtml(page('<script src="data:text/javascript;base64,AAAA"></script>')).errors.length, 0);
  assert.equal(inspectHtml(page('<script>1+1</script>')).errors.length, 0);
  assert.equal(inspectHtml(page('<form action="https://x/y"><input></form>')).errors.length, 1);
  assert.equal(inspectHtml(page('<form action="//x/y"></form>')).errors.length, 1);
  assert.equal(inspectHtml(page('<form action="#"></form>')).errors.length, 0);
  assert.equal(inspectHtml(page('<form></form>')).errors.length, 0);
});

test('التحذيرات: موارد خارجية من غير رفض', () => {
  const r = inspectHtml(page('<img src="https://x/y.png"><link rel="stylesheet" href="https://x/s.css"><div style="background:url(https://x/b.png)"></div><style>@import "a.css";</style>'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /4 مورد خارجي/);
  assert.match(r.warnings[0], /data:/);
  const links = inspectHtml(page('<a href="https://a.b">1</a><a href="http://c.d">2</a><a href="#top">3</a>'));
  assert.equal(links.warnings.length, 1);
  assert.match(links.warnings[0], /2 رابط خارجي/);
  assert.match(links.warnings[0], /مبتفتحش/);
  assert.equal(inspectHtml(page('<style>.a{background:url("//x/y.png")}</style>')).warnings.length, 1);
  assert.equal(inspectHtml(page('<style>.a{background:url(images/y.png)}</style>')).warnings.length, 0);
});

test('خطأ وتحذير مع بعض', () => {
  const r = inspectHtml(page('<iframe src="x"></iframe><img src="https://x/y.png">'));
  assert.equal(r.errors.length, 1);
  assert.equal(r.warnings.length, 1);
});

test('attrValue: الاقتباسات والاسم الجزئي', () => {
  assert.equal(attrValue('<a href="x" data-href="y">', 'href'), 'x');
  assert.equal(attrValue("<a href='x'>", 'href'), 'x');
  assert.equal(attrValue('<a href=x>', 'href'), 'x');
  assert.equal(attrValue('<a data-href="y">', 'href'), null);
  assert.equal(attrValue('<a>', 'href'), null);
});

test('inspectUpload: ملف كامل من البداية للنهاية', async () => {
  const file = (name, content) => new File([content], name, { type: 'text/html' });
  assert.equal((await inspectUpload(file('a.png', 'x'))).ok, false);
  assert.deepEqual((await inspectUpload(file('a.html', ''))).errors, ['الملف فاضي']);
  assert.deepEqual((await inspectUpload(file('a.html', '   \n '))).errors, ['الملف فاضي']);
  assert.deepEqual((await inspectUpload(new File([Uint8Array.from([0xff, 0xfe, 0x41])], 'a.html'))).errors, ['الملف مش UTF-8']);
  const good = await inspectUpload(file('a.htm', page('<p>أهلا</p>')));
  assert.equal(good.ok, true);
  assert.ok(good.text.includes('أهلا'));
  const bad = await inspectUpload(file('a.html', page('<iframe></iframe>')));
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.length, 1);
  const big = await inspectUpload(new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'a.html'));
  assert.deepEqual(big.errors, ['الملف أكبر من ٣ ميجا']);
});
