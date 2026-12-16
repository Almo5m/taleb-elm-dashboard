-- ============================================
-- طالب علم — "ملخصاتنا": ملفات HTML (شرح، أسئلة، امتحانات، ملخصات) بيرفعها الأدمن من لوحة التحكم
-- لمادة (نظام + صف + شعبة/مسار)، ويقراها الطالب جوه التطبيق بس (من غير تنزيل).
-- شغّله مرة واحدة في Supabase SQL Editor — بعد supabase_catalog_lessons.sql (و supabase_catalog_branches.sql لو شغّلته).
-- آمن تشغّله أكتر من مرة، وإضافة فقط.
--
-- بيعمل:
--   catalog_materials          : بيانات الملف (عنوان، نوع، المسار في الـStorage، الحجم، النسخة، ظاهر/مخفي، الترتيب)
--   catalog_material_targets   : الملف لمادة/مواد (ملف واحد ممكن يخدم أكتر من شعبة)
--   material_views             : سجل المشاهدات (للأدمن بس) — بيتسجّل عن طريق دالة، مش من الطالب مباشرة
--   bucket "materials" خاص    : مفيش وصول عام. الأدمن بس بيكتب. الطالب بيقرا الملف المناسب لبروفايله بس (RLS).
--   get_materials_for_subject  : قايمة ملفات مادة (للطالب المسجّل، ومطابقة لنظامه وصفه وشعبته)
--   log_material_view          : تسجيل مشاهدة
--   catalog_material_stats     : إحصائيات للأدمن
--
-- قواعد (السيرفر بيفرضها):
--   • الملف HTML واحد مكتفي بنفسه، حد أقصى ٣ ميجا (بيتفرض على الـbucket والجدول).
--   • الطالب مبيشوفش ملف إلا لو: مسجّل دخول + الملف ظاهر + موجّه لمادة بتطابق نظامه وصفه وشعبته
--     (نفس قاعدة الكتالوج: شعبة المادة فاضية = لكل الشعب).
--   • النوع واحد من: explain (شرح) / questions (أسئلة) / exams (امتحانات) / summary (ملخصات) / other (أخرى).
--   • catalog_unit_id و catalog_lesson_id (ربط الملف بوحدة أو درس) اختياريين ومش مستخدمين لسه في التطبيق.
--   • لما بتبدّل الملف (storage_path بيتغيّر) النسخة (version) بتزيد لوحدها، والتطبيق بيستخدمها عشان الكاش.
-- ============================================

create table if not exists public.catalog_materials (
  id bigint generated always as identity primary key,
  title text not null,
  description text,
  kind text not null default 'summary',
  storage_path text not null,
  file_size integer not null,
  version integer not null default 1,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  catalog_unit_id bigint references public.catalog_units(id) on delete set null,
  catalog_lesson_id bigint references public.catalog_lessons(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_materials_title_len check (char_length(btrim(title)) between 1 and 120),
  constraint catalog_materials_desc_len check (description is null or char_length(description) <= 400),
  constraint catalog_materials_kind check (kind in ('explain', 'questions', 'exams', 'summary', 'other')),
  constraint catalog_materials_size check (file_size > 0 and file_size <= 3145728),
  constraint catalog_materials_path check (char_length(storage_path) between 1 and 200 and storage_path !~ '(^/|\.\.)')
);

create unique index if not exists catalog_materials_path_uniq on public.catalog_materials (storage_path);
create index if not exists catalog_materials_list_idx on public.catalog_materials (is_active, kind, sort_order, id);

create table if not exists public.catalog_material_targets (
  material_id bigint not null references public.catalog_materials(id) on delete cascade,
  catalog_subject_id bigint not null references public.catalog_subjects(id) on delete cascade,
  primary key (material_id, catalog_subject_id)
);
create index if not exists catalog_material_targets_subject_idx on public.catalog_material_targets (catalog_subject_id);

create table if not exists public.material_views (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  material_id bigint not null references public.catalog_materials(id) on delete cascade,
  viewed_at timestamptz not null default now()
);
create index if not exists material_views_material_idx on public.material_views (material_id, viewed_at desc);
create index if not exists material_views_user_idx on public.material_views (user_id, viewed_at desc);

-- تحديث updated_at، وزيادة النسخة لما الملف نفسه يتبدّل
create or replace function public.catalog_materials_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.storage_path <> old.storage_path then
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;

drop trigger if exists catalog_materials_touch_trigger on public.catalog_materials;
create trigger catalog_materials_touch_trigger
  before update on public.catalog_materials
  for each row execute function public.catalog_materials_touch();

-- الملف ده مناسب للطالب الحالي؟ (مسجّل دخول + موجّه لمادة بتطابق نظامه وصفه وشعبته). الأدمن بيشوف كله.
create or replace function public.material_visible_to_me(p_material_id bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    public.is_admin()
    or exists (
      select 1
      from public.catalog_material_targets t
      join public.catalog_subjects s on s.id = t.catalog_subject_id
      join public.profiles p on p.id = auth.uid()
      where t.material_id = p_material_id
        and s.system = p.system
        and s.grade = p.grade
        and (s.track is null or s.track = p.track)
    )
  )
$$;

revoke all on function public.material_visible_to_me(bigint) from public;
grant execute on function public.material_visible_to_me(bigint) to authenticated;

-- ============================================
-- الصلاحيات (RLS)
-- ============================================
alter table public.catalog_materials enable row level security;
alter table public.catalog_material_targets enable row level security;
alter table public.material_views enable row level security;

drop policy if exists "materials admin all" on public.catalog_materials;
create policy "materials admin all" on public.catalog_materials
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "materials student read" on public.catalog_materials;
create policy "materials student read" on public.catalog_materials
  for select to authenticated using (is_active and public.material_visible_to_me(id));

drop policy if exists "material targets admin all" on public.catalog_material_targets;
create policy "material targets admin all" on public.catalog_material_targets
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "material views admin read" on public.material_views;
create policy "material views admin read" on public.material_views
  for select to authenticated using (public.is_admin());

-- ============================================
-- التخزين: bucket خاص، HTML بس، ٣ ميجا. الأدمن بيكتب، والطالب بيقرا الملف المناسب له بس.
-- ============================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('materials', 'materials', false, 3145728, array['text/html'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "materials storage admin all" on storage.objects;
create policy "materials storage admin all" on storage.objects
  for all to authenticated
  using (bucket_id = 'materials' and public.is_admin())
  with check (bucket_id = 'materials' and public.is_admin());

drop policy if exists "materials storage student read" on storage.objects;
create policy "materials storage student read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'materials'
    and exists (
      select 1 from public.catalog_materials m
      where m.storage_path = storage.objects.name
        and m.is_active
        and public.material_visible_to_me(m.id)
    )
  );

-- ============================================
-- الدوال
-- ============================================

-- قايمة ملفات مادة من الكتالوج، للطالب المسجّل (لازم المادة تطابق نظامه وصفه وشعبته).
-- بترجّع: [{id,title,description,kind,sort,version,size,updated_at,unit_id,lesson_id,path}] مرتبة بالنوع ثم الترتيب.
create or replace function public.get_materials_for_subject(p_catalog_subject_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id, 'title', m.title, 'description', m.description, 'kind', m.kind,
      'sort', m.sort_order, 'version', m.version, 'size', m.file_size, 'updated_at', m.updated_at,
      'unit_id', m.catalog_unit_id, 'lesson_id', m.catalog_lesson_id, 'path', m.storage_path
    )
    order by case m.kind when 'explain' then 1 when 'questions' then 2 when 'exams' then 3 when 'summary' then 4 else 5 end,
             m.sort_order, m.id
  ), '[]'::jsonb)
  from public.catalog_materials m
  where m.is_active
    and auth.uid() is not null
    and exists (select 1 from public.catalog_material_targets t where t.material_id = m.id and t.catalog_subject_id = p_catalog_subject_id)
    and public.material_visible_to_me(m.id)
    -- المادة المطلوبة نفسها لازم تطابق بروفايل الطالب (ملف موجّه لمادتين مبيظهرش تحت مادة مش بتاعته)
    and (
      public.is_admin()
      or exists (
        select 1
        from public.catalog_subjects s
        join public.profiles p on p.id = auth.uid()
        where s.id = p_catalog_subject_id
          and s.system = p.system and s.grade = p.grade
          and (s.track is null or s.track = p.track)
      )
    )
$$;

revoke all on function public.get_materials_for_subject(bigint) from public;
grant execute on function public.get_materials_for_subject(bigint) to authenticated;

-- تسجيل مشاهدة (بس لو الملف ظاهر للطالب ده). بترجّع true لو اتسجّلت.
create or replace function public.log_material_view(p_material_id bigint)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return false; end if;
  if not exists (select 1 from public.catalog_materials m where m.id = p_material_id and m.is_active) then return false; end if;
  if not public.material_visible_to_me(p_material_id) then return false; end if;
  insert into public.material_views (user_id, material_id) values (auth.uid(), p_material_id);
  return true;
end;
$$;

revoke all on function public.log_material_view(bigint) from public;
grant execute on function public.log_material_view(bigint) to authenticated;

-- إحصائيات للأدمن: لكل ملف عدد المشاهدات وعدد الطلاب وآخر مشاهدة
create or replace function public.catalog_material_stats()
returns table (material_id bigint, views bigint, viewers bigint, last_viewed timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'للأدمن بس' using errcode = '42501';
  end if;
  return query
    select v.material_id, count(*), count(distinct v.user_id), max(v.viewed_at)
    from public.material_views v
    group by v.material_id;
end;
$$;

revoke all on function public.catalog_material_stats() from public;
grant execute on function public.catalog_material_stats() to authenticated;
