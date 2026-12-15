import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DESCRIPTION_MAX, KINDS, TITLE_MAX, filterMaterials, formatBytes, isSafeStoragePath, kindLabel, materialErrorText, newStoragePath,
  nextSortOrder, planMove, planTargets, sortMaterials, statsMap, subjectLabel, targetableSubjects, targetsByMaterial, validateMeta,
} from '../../src/lib/materials.js';

const subjects = [
  { id: 1, system: 'الثانوية العامة', grade: 'الصف الثالث الثانوي', track: null, subject_name: 'عربي', sort_order: 1 },
  { id: 2, system: 'الثانوية العامة', grade: 'الصف الثالث الثانوي', track: 'علمي علوم', subject_name: 'أحياء', sort_order: 2 },
  { id: 3, system: 'الثانوية العامة', grade: 'الصف الثالث الثانوي', track: 'علمي رياضة', subject_name: 'ميكانيكا', sort_order: 3 },
  { id: 4, system: 'الثانوية العامة', grade: 'الصف الأول الثانوي', track: null, subject_name: 'عربي', sort_order: 1 },
  { id: 5, system: 'البكالوريا المصرية', grade: 'الصف الثالث الثانوي', track: 'مسار الأعمال', subject_name: 'محاسبة', sort_order: 1 },
];
const byId = Object.fromEntries(subjects.map((s) => [s.id, s]));

test('أنواع الملفات بالترتيب المطلوب', () => {
  assert.deepEqual(KINDS.map((k) => k.value), ['explain', 'questions', 'exams', 'summary', 'other']);
  assert.deepEqual(KINDS.map((k) => k.label), ['شرح', 'أسئلة', 'امتحانات', 'ملخصات', 'أخرى']);
  assert.equal(kindLabel('exams'), 'امتحانات');
  assert.equal(kindLabel('zzz'), 'zzz');
});

test('حجم الملف بالعربي', () => {
  assert.equal(formatBytes(0), '0 بايت');
  assert.equal(formatBytes(512), '512 بايت');
  assert.equal(formatBytes(2048), '2.0 ك.ب');
  assert.equal(formatBytes(204800), '200 ك.ب');
  assert.equal(formatBytes(3145728), '3.0 م.ب');
  assert.equal(formatBytes(null), '—');
  assert.equal(formatBytes(undefined), '—');
  assert.equal(formatBytes(''), '—');
  assert.equal(formatBytes(-1), '—');
});

test('مسار التخزين: m/<uuid>.html بس', () => {
  const p = newStoragePath();
  assert.ok(isSafeStoragePath(p), p);
  assert.notEqual(newStoragePath(), newStoragePath(), 'كل رفع بمسار جديد');
  assert.ok(isSafeStoragePath('m/123e4567-e89b-12d3-a456-426614174000.html'));
  for (const bad of ['/m/123e4567-e89b-12d3-a456-426614174000.html', 'm/../x.html', 'm/x.html', 'm/123e4567-e89b-12d3-a456-426614174000.htm',
    'x/123e4567-e89b-12d3-a456-426614174000.html', 'm/123e4567-e89b-12d3-a456-426614174000.html/..', '', null, undefined, 'm/123E4567-e89b-12d3-a456-426614174000.html']) {
    assert.equal(isSafeStoragePath(bad), false, String(bad));
  }
  assert.throws(() => newStoragePath('../etc'), /مسار/);
});

test('فحص البيانات قبل الحفظ', () => {
  const ok = { title: 'شرح الدرس', description: '', kind: 'explain', sortOrder: '1', subjectIds: [1] };
  assert.equal(validateMeta(ok), null);
  assert.match(validateMeta({ ...ok, title: '   ' }), /عنوان/);
  assert.equal(validateMeta({ ...ok, title: 'ا'.repeat(TITLE_MAX) }), null);
  assert.match(validateMeta({ ...ok, title: 'ا'.repeat(TITLE_MAX + 1) }), /أطول/);
  assert.equal(validateMeta({ ...ok, description: 'ا'.repeat(DESCRIPTION_MAX) }), null);
  assert.match(validateMeta({ ...ok, description: 'ا'.repeat(DESCRIPTION_MAX + 1) }), /الوصف/);
  assert.match(validateMeta({ ...ok, kind: 'video' }), /نوع/);
  assert.match(validateMeta({ ...ok, sortOrder: '-1' }), /الترتيب/);
  assert.match(validateMeta({ ...ok, sortOrder: '1.5' }), /الترتيب/);
  assert.match(validateMeta({ ...ok, sortOrder: 'x' }), /الترتيب/);
  assert.equal(validateMeta({ ...ok, sortOrder: '0' }), null);
  assert.match(validateMeta({ ...ok, subjectIds: [] }), /مادة واحدة/);
  assert.match(validateMeta({ ...ok, subjectIds: undefined }), /مادة واحدة/);
});

test('عنوان المادة في الشريحة', () => {
  assert.equal(subjectLabel(byId[2]), 'الثانوية العامة › الصف الثالث الثانوي › علمي علوم › أحياء');
  assert.equal(subjectLabel(byId[1]), 'الثانوية العامة › الصف الثالث الثانوي › عربي', 'مادة عامة من غير شعبة');
  assert.equal(subjectLabel(undefined), 'مادة محذوفة');
});

test('مواد الاستهداف: مواد الشعبة + العامة (لكل الشعب)', () => {
  const g3 = { system: 'الثانوية العامة', grade: 'الصف الثالث الثانوي' };
  assert.deepEqual(targetableSubjects(subjects, { ...g3, track: 'علمي علوم' }).map((s) => s.id), [1, 2]);
  assert.deepEqual(targetableSubjects(subjects, { ...g3, track: 'علمي رياضة' }).map((s) => s.id), [1, 3]);
  assert.deepEqual(targetableSubjects(subjects, { ...g3, track: null }).map((s) => s.id), [1], 'عامة للصف بس');
  assert.deepEqual(targetableSubjects(subjects, { system: 'الثانوية العامة', grade: 'الصف الأول الثانوي', track: 'علمي علوم' }).map((s) => s.id), [4], 'الصف الأول من غير شعب');
  assert.deepEqual(targetableSubjects(subjects, { system: 'البكالوريا المصرية', grade: 'الصف الثالث الثانوي', track: 'مسار الأعمال' }).map((s) => s.id), [5]);
  assert.deepEqual(targetableSubjects(subjects, { system: 'الأزهر الشريف', grade: 'الصف الثالث الثانوي', track: null }), []);
});

test('الفرق بين مواد قديمة وجديدة', () => {
  assert.deepEqual(planTargets([1, 2], [2, 3]), { add: [3], remove: [1] });
  assert.deepEqual(planTargets([1], [1]), { add: [], remove: [] });
  assert.deepEqual(planTargets([], [1, 1, 2]), { add: [1, 2], remove: [] }, 'من غير تكرار');
  assert.deepEqual(targetsByMaterial([{ material_id: 'a', catalog_subject_id: 1 }, { material_id: 'a', catalog_subject_id: 2 }, { material_id: 'b', catalog_subject_id: 1 }]), { a: [1, 2], b: [1] });
  assert.deepEqual(targetsByMaterial(null), {});
});

const mats = [
  { id: 'a', title: 'شرح الأحياء', kind: 'explain', is_active: true, sort_order: 2 },
  { id: 'b', title: 'امتحان عربي', kind: 'exams', is_active: false, sort_order: 1 },
  { id: 'c', title: 'شرح عربي', kind: 'explain', is_active: true, sort_order: 1 },
  { id: 'd', title: 'ملخص', kind: 'summary', is_active: true, sort_order: 1 },
  { id: 'e', title: 'متنوع', kind: 'weird', is_active: true, sort_order: 0 },
];
const tg = { a: [2], b: [1], c: [1, 4], d: [5], e: [] };

test('الترتيب الافتراضي: النوع ثم sort_order ثم id', () => {
  assert.deepEqual(sortMaterials(mats).map((m) => m.id), ['c', 'a', 'b', 'd', 'e']);
  assert.deepEqual(mats.map((m) => m.id), ['a', 'b', 'c', 'd', 'e'], 'مابيعدّلش الأصل');
  assert.equal(nextSortOrder(mats, 'explain'), 3);
  assert.equal(nextSortOrder(mats, 'other'), 1);
});

test('الفلاتر: نظام ← صف ← شعبة ← مادة + النوع والظهور والبحث', () => {
  const ids = (f) => filterMaterials(mats, tg, byId, f).map((m) => m.id);
  assert.deepEqual(ids({}), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(ids({ system: 'البكالوريا المصرية' }), ['d']);
  assert.deepEqual(ids({ grade: 'الصف الأول الثانوي' }), ['c']);
  assert.deepEqual(ids({ system: 'الثانوية العامة', grade: 'الصف الثالث الثانوي' }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ track: 'علمي علوم' }), ['a']);
  assert.deepEqual(ids({ subjectId: '1' }), ['b', 'c']);
  assert.deepEqual(ids({ subjectId: 1 }), ['b', 'c']);
  assert.deepEqual(ids({ kind: 'explain' }), ['a', 'c']);
  assert.deepEqual(ids({ active: 'off' }), ['b']);
  assert.deepEqual(ids({ active: 'on', kind: 'explain' }), ['a', 'c']);
  assert.deepEqual(ids({ query: ' عربي ' }), ['b', 'c']);
  assert.deepEqual(ids({ system: 'الأزهر الشريف' }), []);
  // ملف من غير مواد بيظهر من غير فلتر تقسيم بس
  assert.ok(ids({}).includes('e'));
  assert.ok(!ids({ system: 'الثانوية العامة' }).includes('e'));
  // الفلاتر بتتطابق على نفس المادة مش على موادّ مختلفة (نظام بكالوريا + صف أول = لا شيء)
  assert.deepEqual(ids({ system: 'البكالوريا المصرية', grade: 'الصف الأول الثانوي' }), []);
});

test('تحريك الملف بالأسهم: ترقيم متتالي للنوع كله وتحديث اللي اتغيّر بس', () => {
  const all = [
    { id: 'x', kind: 'explain', sort_order: 1 }, { id: 'y', kind: 'explain', sort_order: 2 },
    { id: 'z', kind: 'explain', sort_order: 3 }, { id: 'q', kind: 'exams', sort_order: 1 },
  ];
  const everyone = new Set(['x', 'y', 'z', 'q']);
  assert.deepEqual(planMove(all, everyone, 'y', -1), [{ id: 'y', sort_order: 1 }, { id: 'x', sort_order: 2 }]);
  assert.deepEqual(planMove(all, everyone, 'y', 1), [{ id: 'z', sort_order: 2 }, { id: 'y', sort_order: 3 }]);
  assert.deepEqual(planMove(all, everyone, 'x', -1), [], 'أول واحد');
  assert.deepEqual(planMove(all, everyone, 'z', 1), [], 'آخر واحد');
  assert.deepEqual(planMove(all, everyone, 'q', 1), [], 'نوع لوحده');
  assert.deepEqual(planMove(all, everyone, 'nope', 1), []);
  // فلتر مخبّي y: x تنزل تحت z (جارها الظاهر) والرقم بيتحسب على النوع كله
  const hidden = new Set(['x', 'z', 'q']);
  assert.deepEqual(planMove(all, hidden, 'x', 1), [{ id: 'z', sort_order: 1 }, { id: 'x', sort_order: 3 }]);
  // أرقام متكررة أو بفجوات: بتتظبط
  const ties = [{ id: 'a', kind: 'summary', sort_order: 0 }, { id: 'b', kind: 'summary', sort_order: 0 }, { id: 'c', kind: 'summary', sort_order: 9 }];
  const r = planMove(ties, new Set(['a', 'b', 'c']), 'b', -1);
  assert.deepEqual(r.map((u) => u.id).sort(), ['a', 'b', 'c']);
  assert.equal(r.find((u) => u.id === 'b').sort_order, 1);
  assert.equal(r.find((u) => u.id === 'a').sort_order, 2);
});

test('إحصائيات المشاهدات', () => {
  assert.deepEqual(statsMap([{ material_id: 'a', views: '5', viewers: 2, last_viewed: '2026-12-01T10:00:00Z' }, { id: 'b', views: 0, viewers: 0, last_viewed: null }, { views: 3 }]),
    { a: { views: 5, viewers: 2, lastViewed: '2026-12-01T10:00:00Z' }, b: { views: 0, viewers: 0, lastViewed: null } });
  assert.deepEqual(statsMap(null), {});
});

test('رسايل الأخطاء بالعربي', () => {
  const pg = (code, message) => ({ code, message });
  assert.equal(materialErrorText(pg('23514', 'new row violates check constraint "catalog_materials_file_size_check"')), 'الملف أكبر من ٣ ميجا');
  assert.equal(materialErrorText(pg('23514', 'new row violates check constraint "catalog_materials_kind_check"')), 'نوع غير صحيح');
  assert.equal(materialErrorText(pg('23505', 'duplicate key value violates unique constraint "catalog_materials_storage_path_key"')), 'المسار مكرر، حاول تاني');
  assert.equal(materialErrorText({ statusCode: '413', message: 'The object exceeded the maximum allowed size' }), 'الملف أكبر من ٣ ميجا');
  assert.equal(materialErrorText({ status: 413, message: 'x' }), 'الملف أكبر من ٣ ميجا');
  assert.equal(materialErrorText({ statusCode: '415', message: 'mime type text/plain is not supported' }), 'لازم HTML');
  assert.equal(materialErrorText({ message: 'mime type image/png is not supported' }), 'لازم HTML');
  assert.equal(materialErrorText(pg('23514', 'violates check constraint "other_check"')), null, 'قيد تاني مش معروف');
  assert.equal(materialErrorText(pg('23505', 'duplicate key ... "other_key"')), null);
  assert.equal(materialErrorText(null), null);
});
