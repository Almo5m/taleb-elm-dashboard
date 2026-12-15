// الاتصال بـ Supabase لصفحة «ملخصاتنا»: الجداول والـbucket. المنطق النقي في materials.js.
// كل عملية بترجّع { error } (أو بيانات)، والمستدعي هو اللي يعرض الرسالة. خطوات الرفع بترتيب ثابت ولو خطوة فشلت بننضّف اللي قبلها.
// الأسماء بالحرف من DASHBOARD_TODO_materials.md؛ ملف supabase_catalog_materials.sql لسه مش في sql/ (tests/lib/materials-contract.test.mjs بيتخطى نفسه لحد ما يوصل).
import { supabase } from '../supabaseClient';
import { fetchAll } from './fetchAll.js';
import { BUCKET, newStoragePath, planTargets } from './materials.js';

const TABLE = 'catalog_materials';
const TARGETS = 'catalog_material_targets';
const STATS_RPC = 'catalog_material_stats';

const storage = () => supabase.storage.from(BUCKET);

export async function loadMaterials() {
  const materials = await fetchAll(() => supabase.from(TABLE).select('*').order('id'));
  if (materials.error) return { materials: [], targets: [], error: materials.error };
  // طلبين منفصلين بدل embed: مفيش اعتماد على اكتشاف العلاقة في PostgREST
  const targets = await fetchAll(() => supabase.from(TARGETS).select('material_id, catalog_subject_id').order('material_id').order('catalog_subject_id'));
  if (targets.error) return { materials: [], targets: [], error: targets.error };
  return { materials: materials.data, targets: targets.data, error: null };
}

// المشاهدات ثانوية: لو الدالة فشلت الصفحة بتفضل شغالة من غير أرقام
export async function loadStats() {
  const { data, error } = await supabase.rpc(STATS_RPC);
  return { rows: data || [], error };
}

const removeFile = async (path) => {
  const { error } = await storage().remove([path]);
  return error || null;
};

const uploadHtml = (path, file) => storage().upload(path, file, { contentType: 'text/html', upsert: false }); // text/html بالظبط من غير charset

const cleanDescription = (d) => {
  const v = String(d ?? '').trim();
  return v === '' ? null : v;
};

/** رفع ملف جديد: مسار ← رفع ← صف ← مواد. لو ٣ أو ٤ فشلت بنمسح الملف والصف. */
export async function createMaterial({ file, title, description, kind, sortOrder, isActive, subjectIds }) {
  const path = newStoragePath();
  const up = await uploadHtml(path, file);
  if (up.error) return { error: up.error, step: 'upload' };

  const inserted = await supabase.from(TABLE).insert({
    title: title.trim(),
    description: cleanDescription(description),
    kind,
    storage_path: path,
    file_size: file.size,
    is_active: !!isActive,
    sort_order: Number(sortOrder),
  }).select('id').single();
  if (inserted.error) {
    const leftover = await removeFile(path);
    return { error: inserted.error, step: 'row', leftover: !!leftover };
  }

  const id = inserted.data.id;
  const linked = await supabase.from(TARGETS).insert(subjectIds.map((sid) => ({ material_id: id, catalog_subject_id: sid })));
  if (linked.error) {
    const rowGone = await supabase.from(TABLE).delete().eq('id', id); // الاستهداف بيتمسح معاه تلقائي
    const fileGone = await removeFile(path);
    return { error: linked.error, step: 'targets', leftover: !!(rowGone.error || fileGone) };
  }
  return { error: null, id, path };
}

/** تعديل البيانات الوصفية بس (مفيش تغيير للمسار: الإصدار بيزيد من السيرفر لما المسار يتغيّر). */
export async function updateMeta(id, { title, description, kind, sortOrder, isActive }) {
  const patch = {};
  if (title !== undefined) patch.title = title.trim();
  if (description !== undefined) patch.description = cleanDescription(description);
  if (kind !== undefined) patch.kind = kind;
  if (sortOrder !== undefined) patch.sort_order = Number(sortOrder);
  if (isActive !== undefined) patch.is_active = !!isActive;
  const { error } = await supabase.from(TABLE).update(patch).eq('id', id);
  return { error };
}

export async function setSortOrders(updates) {
  const results = await Promise.all(updates.map((u) => supabase.from(TABLE).update({ sort_order: u.sort_order }).eq('id', u.id)));
  return { error: results.find((r) => r.error)?.error || null };
}

/** المواد: بنضيف الجديد الأول وبعدين نشيل القديم، فالملف عمره ما يبقى من غير مادة لو حصل خطأ في النص. */
export async function syncTargets(id, oldIds, newIds) {
  const { add, remove } = planTargets(oldIds, newIds);
  if (add.length) {
    const { error } = await supabase.from(TARGETS).insert(add.map((sid) => ({ material_id: id, catalog_subject_id: sid })));
    if (error) return { error };
  }
  if (remove.length) {
    const { error } = await supabase.from(TARGETS).delete().eq('material_id', id).in('catalog_subject_id', remove);
    if (error) return { error };
  }
  return { error: null };
}

/** تبديل الملف: مسار جديد ← تحديث storage_path و file_size (النسخة بتزيد لوحدها) ← مسح القديم. مفيش upsert على نفس المسار. */
export async function replaceFile(material, file) {
  const path = newStoragePath();
  const up = await uploadHtml(path, file);
  if (up.error) return { error: up.error, step: 'upload' };
  const { error } = await supabase.from(TABLE).update({ storage_path: path, file_size: file.size }).eq('id', material.id);
  if (error) {
    const leftover = await removeFile(path);
    return { error, step: 'row', leftover: !!leftover };
  }
  const oldLeft = await removeFile(material.storage_path);
  return { error: null, path, oldFileLeft: !!oldLeft };
}

/** الحذف: الصف الأول (الاستهداف والمشاهدات بتتمسح معاه) وبعدين الملف. */
export async function deleteMaterial(material) {
  const { error } = await supabase.from(TABLE).delete().eq('id', material.id);
  if (error) return { error };
  const fileLeft = await removeFile(material.storage_path);
  return { error: null, fileLeft: !!fileLeft };
}

/** محتوى الملف للمعاينة (بيتحمّل بحساب الأدمن، من غير روابط عامة). */
export async function downloadHtml(path) {
  const { data, error } = await storage().download(path);
  if (error) return { text: null, error };
  return { text: await data.text(), error: null };
}
