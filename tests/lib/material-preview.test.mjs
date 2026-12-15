// صفحة المعاينة (public/material-preview.js) سكريبت عادي مش موديول: بنشغّله في vm بـwindow/document وهميين.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../../public/material-preview.js', import.meta.url), 'utf8');
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'";

function boot() {
  const written = [];
  const posted = [];
  const listeners = {};
  const parent = { postMessage: (msg, target) => posted.push({ msg, target }) };
  const window = { parent, addEventListener: (type, fn) => { listeners[type] = fn; } };
  const document = { open: () => written.push('<open>'), write: (h) => written.push(h), close: () => written.push('<close>') };
  vm.runInNewContext(source, { window, document });
  return { written, posted, parent, send: (data, source = parent) => listeners.message({ data, source }) };
}

test('بيبلّغ اللوحة إنه جاهز', () => {
  const { posted } = boot();
  assert.deepEqual(JSON.parse(JSON.stringify(posted)), [{ msg: { type: 'material-preview-ready' }, target: '*' }]); // JSON عشان كائنات الـvm من realm تاني
});

test('بيحقن الـCSP أول حاجة في <head> بنفس سياسة التطبيق', () => {
  const { written, send } = boot();
  send({ type: 'material-html', html: '<!doctype html><html><head><title>x</title></head><body>م</body></html>' });
  assert.equal(written[0], '<open>');
  assert.equal(written[2], '<close>');
  assert.equal(written[1], `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${CSP}"><title>x</title></head><body>م</body></html>`);
});

test('<header> مش <head>، ومن غير head بنعمل واحد بعد <html> أو الـdoctype أو في الأول', () => {
  const run = (html) => { const b = boot(); b.send({ type: 'material-html', html }); return b.written[1]; };
  const meta = `<meta http-equiv="Content-Security-Policy" content="${CSP}">`;
  assert.equal(run('<header>h</header>'), `<head>${meta}</head><header>h</header>`);
  assert.equal(run('<html lang="ar"><body>b</body></html>'), `<html lang="ar"><head>${meta}</head><body>b</body></html>`);
  assert.equal(run('<!DOCTYPE html><p>x</p>'), `<!DOCTYPE html><head>${meta}</head><p>x</p>`);
  assert.equal(run('<HEAD lang="ar"><title>t</title>'), `<HEAD lang="ar">${meta}<title>t</title>`);
});

test('بيقبل رسالة واحدة من الصفحة الأم بس', () => {
  const b = boot();
  b.send({ type: 'material-html', html: '<p>1</p>' }, { other: true }); // مش من الأب
  b.send({ type: 'x', html: '<p>2</p>' });
  b.send({ type: 'material-html', html: 42 });
  b.send(null);
  assert.deepEqual(b.written, []);
  b.send({ type: 'material-html', html: '<p>3</p>' });
  b.send({ type: 'material-html', html: '<p>4</p>' });
  assert.equal(b.written.length, 3, 'مرة واحدة بس');
  assert.ok(b.written[1].includes('<p>3</p>'));
});
