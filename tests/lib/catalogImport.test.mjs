import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FORBIDDEN_CHARS, IMPORT_LIMITS, SCRIPT_EXAMPLE, buildImportPayload, cleanTitle, importErrorText, importResultText, parseScript, planImport, stripHiddenChars, titleKey,
} from '../../src/lib/catalogImport.js';

const parse = (text, opts) => parseScript(text, opts);
const msgs = (list) => list.map((e) => e.message);

// ---------- القراءة الأساسية ----------

test('مثال الاسكريبت اللي في النافذة بيتقرا من غير أخطاء ولا تحذيرات', () => {
  const p = parse(SCRIPT_EXAMPLE);
  assert.deepEqual([p.errors, p.warnings], [[], []]);
  assert.deepEqual(p.stats, { branches: 2, rootUnits: 1, childUnits: 2, units: 3, lessons: 6 });
});

test('دروس بس من غير أي عناوين = دروس من غير وحدة', () => {
  const p = parse('درس أ\nدرس ب\n- درس ج');
  assert.deepEqual(p.loose.map((l) => l.title), ['درس أ', 'درس ب', 'درس ج']);
  assert.equal(p.nodes.length, 0);
});

test('فرع فيه دروس مباشرة من غير أي وحدة', () => {
  const p = parse('# نصوص\n- نص ١\n- نص ٢');
  assert.equal(p.errors.length, 0);
  assert.equal(p.nodes[0].kind, 'branch');
  assert.deepEqual(p.nodes[0].lessons.map((l) => l.title), ['نص ١', 'نص ٢']);
  assert.deepEqual(p.nodes[0].units, []);
});

test('فرع فاضي (عنوان بس) مسموح', () => {
  const p = parse('# بلاغة');
  assert.equal(p.errors.length, 0);
  assert.equal(p.nodes[0].title, 'بلاغة');
});

test('وحدات عادية من غير فروع، والدروس تحت آخر وحدة', () => {
  const p = parse('## الخلية\n- أ\n- ب\n## الوراثة\n- ج');
  assert.deepEqual(p.nodes.map((n) => [n.kind, n.title, n.lessons.length]), [['unit', 'الخلية', 2], ['unit', 'الوراثة', 1]]);
});

test('الوحدة تحت الفرع الحالي، و--- بتقفل الفرع فالوحدة اللي بعدها عادية', () => {
  const p = parse('# ف\n## و١\n- د١\n---\n## و٢\n- د٢\n- د٣');
  assert.equal(p.nodes[0].units[0].title, 'و١');
  assert.deepEqual(p.nodes[1], { kind: 'unit', title: 'و٢', term: null, line: 5, lessons: [{ title: 'د٢', line: 6 }, { title: 'د٣', line: 7 }] });
});

test('--- بعد فرع بتخلّي الدروس اللي بعدها من غير وحدة', () => {
  const p = parse('# ف\n- د١\n---\n- حر');
  assert.deepEqual(p.nodes[0].lessons.map((l) => l.title), ['د١']);
  assert.deepEqual(p.loose.map((l) => l.title), ['حر']);
});

test('الدرس بعد فرع فيه وحدة بيروح للوحدة مش للفرع', () => {
  const p = parse('# ف\n- مباشر\n## و\n- في وحدة');
  assert.deepEqual(p.nodes[0].lessons.map((l) => l.title), ['مباشر']);
  assert.deepEqual(p.nodes[0].units[0].lessons.map((l) => l.title), ['في وحدة']);
});

// ---------- الترم ----------

test('@ترم بتأثر على الوحدات اللي بعدها لحد ما يتغيّر، و@سنة بترجّعه', () => {
  const p = parse('@ترم1\n## أ\n## ب\n@ترم٢\n## ج\n@سنة\n## د');
  assert.deepEqual(p.nodes.map((n) => n.term), [1, 1, 2, null]);
});

test('الترم الافتراضي من النافذة، والفرع نفسه من غير ترم', () => {
  const p = parse('# ف\n## و\n', { defaultTerm: 2 });
  assert.equal(p.nodes[0].units[0].term, 2);
  assert.equal('term' in p.nodes[0], false);
});

test('نفس الوحدة في ترمين مختلفين تتعامل كوحدتين', () => {
  const p = parse('@ترم1\n## مراجعة\n- أ\n@ترم2\n## مراجعة\n- ب');
  assert.equal(p.nodes.length, 2);
  assert.equal(p.warnings.length, 0);
});

test('سطر @ غلط = خطأ برقم السطر', () => {
  for (const bad of ['@ترم3', '@term1', '@', '@ترم', '@ترم 1 2']) {
    const p = parse(`## و\n${bad}`);
    assert.equal(p.errors.length, 1, bad);
    assert.equal(p.errors[0].line, 2, bad);
  }
});

// ---------- تنضيف السطور ----------

test('علامات القوائم والترقيم بتتشال من الدروس بس لما تكون علامة فعلًا', () => {
  const p = parse(['- أ', '* ب', '• ج', '– د', '1. هـ', '2) و', '٣- ز', '(4) ح', '12 - ط', 'ي', '3-4 مسائل', '2024 امتحان', '1984'].join('\n'));
  assert.deepEqual(p.loose.map((l) => l.title), ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي', '3-4 مسائل', '2024 امتحان', '1984']);
});

test('CRLF وCR وسطور فاضية ومسافات زيادة وBOM', () => {
  const p = parse('\uFEFF# ف\r\n\r\n   -   درس   كبير   \r- تاني\r\r');
  assert.equal(p.errors.length, 0);
  assert.deepEqual(p.nodes[0].lessons.map((l) => l.title), ['درس كبير', 'تاني']);
});

test('رقم السطر في الأخطاء صح حتى مع السطور الفاضية', () => {
  const p = parse('# ف\n\n\n### غلط');
  assert.deepEqual(p.errors, [{ line: 4, message: 'مستويين بس: # للفرع و## للوحدة' }]);
});

// ---------- التحقق والأمان ----------

test('عنوان فاضي بعد # أو ## أو علامة قايمة', () => {
  for (const t of ['#', '# ', '##', '## ', '-', '- ', '*']) assert.ok(parse(t).errors.length > 0, JSON.stringify(t));
});

test('رموز مخفية واتجاه وتحكّم مرفوضة بسطرها', () => {
  const bad = ['\u200B', '\u200E', '\u202E', '\u2066', '\u061C', '\u0001', '\u007F', '\u0085', '\u2028', '\u00AD'.replace('\u00AD', '\uFEFF'), '\uFFFC'];
  for (const ch of bad) {
    const p = parse(`- درس${ch}خطير`);
    assert.equal(p.errors.length, 1, JSON.stringify(ch));
    assert.match(p.errors[0].message, /رموز مخفية/);
  }
});

test('stripHiddenChars بيصلّح النص والنتيجة بتعدّي', () => {
  const dirty = '# ف\u200B\n- د\u202Eرس\n- ب\u2003ج';
  assert.ok(parse(dirty).errors.length > 0);
  const clean = stripHiddenChars(dirty);
  assert.equal(FORBIDDEN_CHARS.test(clean), false);
  const p = parse(clean);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.nodes[0].lessons.map((l) => l.title), ['درس', 'ب ج']);
});

test('عنوان أطول من ٢٠٠ حرف مرفوض، و٢٠٠ بالظبط مقبول', () => {
  assert.equal(parse(`- ${'أ'.repeat(200)}`).errors.length, 0);
  assert.equal(parse(`- ${'أ'.repeat(201)}`).errors.length, 1);
  assert.equal(parse(`## ${'أ'.repeat(201)}`).errors.length, 1);
});

test('نصوص خبيثة بتتعامل كنص عادي (مفيش تنفيذ ولا تفسير)', () => {
  const p = parse(['- <script>alert(1)</script>', "- '; drop table catalog_lessons; --", '- ${process.env.X}', '- 😀 درس', '- javascript:alert(1)'].join('\n'));
  assert.equal(p.errors.length, 0);
  assert.equal(p.loose.length, 5);
  assert.equal(p.loose[0].title, '<script>alert(1)</script>');
});

test('عناوين وحدات بترقيم "الباب الأول" مرفوضة زي المحرر', () => {
  const p = parse('## الباب الأول: الإعراب');
  assert.equal(p.errors.length, 1);
  assert.match(p.errors[0].message, /من غير رقم/);
});

test('عنوان فرع فيه كلمة "فرع ١" مرفوض', () => {
  assert.equal(parse('# الفرع الأول: نحو').errors.length, 1);
  assert.equal(parse('# قسم 2', { branchLabel: 'قسم' }).errors.length, 1);
});

test('المادة من غير فروع: # = خطأ، و## عادي', () => {
  const p = parse('# ف\n## و', { branchesEnabled: false });
  assert.equal(p.errors.length, 1);
  assert.match(p.errors[0].message, /مفيهاش فروع/);
  assert.equal(parse('## و\n- د', { branchesEnabled: false }).errors.length, 0);
});

test('اسكريبت فاضي أو تعليق بس = خطأ', () => {
  for (const t of ['', '   \n\n  ', null, undefined]) assert.ok(parse(t).errors.some((e) => /فاضي/.test(e.message)), String(t));
});

// ---------- التكرار جوه الاسكريبت ----------

test('درس مكرر جوه نفس الوحدة بيتخطّى بتحذير، ونفس الدرس في وحدتين مختلفتين مسموح', () => {
  const p = parse('## أ\n- مراجعة\n-   مراجعة  \n- المراجعة\n## ب\n- مراجعة');
  assert.equal(p.errors.length, 0);
  assert.equal(p.nodes[0].lessons.length, 2);
  assert.equal(p.nodes[1].lessons.length, 1);
  assert.equal(p.warnings.length, 1);
});

test('حالة الأحرف اللاتينية والمسافات المتعددة بتتعامل كتكرار', () => {
  const p = parse('- Unit Test\n- unit   TEST');
  assert.equal(p.loose.length, 1);
  assert.equal(p.warnings.length, 1);
});

test('فرع أو وحدة مكررة بتتدمج بتحذير', () => {
  const p = parse('# نحو\n- أ\n# بلاغة\n# نحو\n- ب\n## و\n- ج\n## و\n- د');
  assert.equal(p.nodes.length, 2);
  assert.deepEqual(p.nodes[0].lessons.map((l) => l.title), ['أ', 'ب']);
  assert.deepEqual(p.nodes[0].units[0].lessons.map((l) => l.title), ['ج', 'د']);
  assert.equal(p.warnings.length, 2);
});

test('نفس الاسم كفرع وكوحدة عادية = خطأ (من الاتجاهين)', () => {
  assert.equal(parse('# نحو\n---\n## نحو').errors.length, 1);
  assert.equal(parse('## نحو\n# نحو').errors.length, 1);
});

// ---------- الحدود ----------

test('حدود الحجم: حروف، سطور، دروس، فروع، وحدات', () => {
  assert.equal(parse('أ'.repeat(IMPORT_LIMITS.chars + 1)).errors.length, 1);
  assert.equal(parse('\n'.repeat(IMPORT_LIMITS.lines + 1)).errors.length, 1);
  const lessons = Array.from({ length: IMPORT_LIMITS.lessons + 1 }, (_, i) => `- درس ${i}`).join('\n');
  assert.ok(parse(lessons).errors.some((e) => /أكتر من 600 درس/.test(e.message)));
  const ok = Array.from({ length: IMPORT_LIMITS.lessons }, (_, i) => `- درس ${i}`).join('\n');
  assert.equal(parse(ok).errors.length, 0);
  const nodes = Array.from({ length: IMPORT_LIMITS.nodes + 1 }, (_, i) => `## و${i}`).join('\n');
  assert.ok(parse(nodes).errors.some((e) => /فرع\/وحدة رئيسية/.test(e.message)));
  const units = `# ف\n${Array.from({ length: IMPORT_LIMITS.unitsPerBranch + 1 }, (_, i) => `## و${i}`).join('\n')}`;
  assert.ok(parse(units).errors.some((e) => /وحدة تحت/.test(e.message)));
});

test('اسكريبت ضخم (٣٠٠٠ سطر عناوين) بيتقرا في وقت معقول', () => {
  const t0 = Date.now();
  parse(Array.from({ length: 3000 }, (_, i) => `- درس رقم ${i}`).join('\n'));
  assert.ok(Date.now() - t0 < 1500);
});

// ---------- cleanTitle و titleKey ----------

test('cleanTitle: دمج المسافات وNBSP والتاب وقص الأطراف', () => {
  assert.equal(cleanTitle('  أ \t\u00A0\u3000 ب  ').title, 'أ ب');
  assert.ok(cleanTitle('أ\u200Bب').error);
  assert.ok(cleanTitle('   ').error);
  assert.equal(titleKey('  Ab   Cd '), 'ab cd');
});

// ---------- الحمولة ----------

test('buildImportPayload بيطلّع نصوص نضيفة بس وبنفس الترتيب', () => {
  const payload = buildImportPayload(parse(SCRIPT_EXAMPLE));
  assert.deepEqual(Object.keys(payload).sort(), ['loose', 'nodes']);
  assert.equal(payload.nodes[0].units[0].term, 1);
  assert.equal(payload.nodes[2].kind, 'unit');
  assert.ok(JSON.stringify(payload).indexOf('line') === -1);
});

// ---------- المعاينة قصاد الموجود ----------

const U = (id, title, o = {}) => ({ id, title, parent_id: null, term: null, is_active: true, is_branch: false, ...o });
const L = (unit_id, title, o = {}) => ({ unit_id, title, is_active: true, ...o });

test('مادة فاضية: كله جديد', () => {
  const plan = planImport(parse(SCRIPT_EXAMPLE), { units: [], lessons: [] });
  assert.deepEqual(plan.counts, { branchesNew: 2, branchesReused: 0, unitsNew: 3, unitsReused: 0, lessonsNew: 6, lessonsSkipped: 0 });
  assert.deepEqual([plan.errors, plan.warnings], [[], []]);
});

test('بيعيد استخدام الفرع والوحدة الموجودين ويتخطّى الدرس الموجود في نفس الوحدة بس', () => {
  const units = [U(1, 'نحو', { is_branch: true }), U(2, 'الإعراب', { parent_id: 1, term: 1 })];
  const lessons = [L(2, 'المبتدأ والخبر'), L(1, 'مقدمة في النحو'), L(null, 'الفاعل ونائب الفاعل')];
  const plan = planImport(parse(SCRIPT_EXAMPLE), { units, lessons });
  assert.equal(plan.counts.branchesReused, 1);
  assert.equal(plan.counts.unitsReused, 1);
  assert.equal(plan.counts.lessonsSkipped, 2); // الفاعل اللي موجود من غير وحدة مش بيتحسب مكرر جوه الإعراب
  assert.equal(plan.counts.lessonsNew, 4);
});

test('فرع موجود كوحدة عادية = خطأ، ووحدة موجودة كفرع = خطأ', () => {
  const a = planImport(parse('# نحو'), { units: [U(1, 'نحو')], lessons: [] });
  assert.equal(a.errors.length, 1);
  const b = planImport(parse('## نحو'), { units: [U(1, 'نحو', { is_branch: true })], lessons: [] });
  assert.equal(b.errors.length, 1);
  const c = planImport(parse('## نحو'), { units: [U(1, 'نحو'), U(2, 'س', { parent_id: 1 })], lessons: [] });
  assert.equal(c.errors.length, 1, 'فرع معروف بوجود وحدات تحته حتى لو العلامة false');
});

test('ترم مختلف = وحدة جديدة مش موجودة', () => {
  const plan = planImport(parse('@ترم2\n## مراجعة'), { units: [U(1, 'مراجعة', { term: 1 })], lessons: [] });
  assert.equal(plan.counts.unitsNew, 1);
});

test('تحذير لما الهدف مخفي، وحد التطبيق ٥٠٠ درس', () => {
  const hidden = planImport(parse('# نحو\n## و\n- د'), { units: [U(1, 'نحو', { is_branch: true, is_active: false })], lessons: [] });
  assert.ok(hidden.warnings.some((w) => /مخفية/.test(w.message)));
  const many = Array.from({ length: 499 }, (_, i) => L(null, `ق${i}`));
  const over = planImport(parse('- أ\n- ب'), { units: [], lessons: many });
  assert.ok(over.warnings.some((w) => /500/.test(w.message)));
  const hiddenLessons = Array.from({ length: 600 }, (_, i) => L(null, `ق${i}`, { is_active: false }));
  assert.equal(planImport(parse('- أ'), { units: [], lessons: hiddenLessons }).warnings.length, 0);
});

test('اسم الفرع بيتطابق مع جذر بنفس الاسم حتى لو ترمه مش فاضي، وبيفضّل اللي ترمه فاضي', () => {
  const units = [U(5, 'نحو', { term: 2, is_branch: true }), U(3, 'نحو', { term: null, is_branch: true })];
  const plan = planImport(parse('# نحو\n- درس'), { units, lessons: [L(3, 'درس')] });
  assert.equal(plan.counts.lessonsSkipped, 1);
});

test('مفيش وحدات/دروس: existing ناقص ما بيكسرش', () => {
  assert.equal(planImport(parse('## و'), undefined).counts.unitsNew, 1);
  assert.equal(planImport(parse('## و'), {}).counts.unitsNew, 1);
});

// ---------- الرسايل ----------

test('رسايل الخطأ والنتيجة', () => {
  assert.match(importErrorText({ code: 'PGRST202' }), /supabase_catalog_import\.sql/);
  assert.match(importErrorText({ code: '42501' }), /للأدمن/);
  assert.match(importErrorText({ code: '22023', message: 'اسم الفرع فاضي' }), /اسم الفرع فاضي/);
  assert.match(importErrorText({ code: '57014' }), /قسّم/);
  assert.match(importErrorText({ message: 'boom' }), /مفيش حاجة اتحفظت.*boom/);
  assert.equal(importErrorText(null), '');
  assert.equal(importResultText({ branches_created: 1, units_created: 2, lessons_created: 5, lessons_skipped: 1 }), 'اتضاف 1 فرع و2 وحدة و5 درس (اتخطّى 1 مكرر)');
  assert.equal(importResultText({ lessons_created: 0 }), 'اتضاف 0 درس');
  assert.equal(importResultText(null), 'تم الاستيراد');
});
