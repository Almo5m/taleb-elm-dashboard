-- ============================================
-- طالب علم — فرع بدروس مباشرة من غير وحدات (is_branch)
-- شغّله مرة واحدة في Supabase SQL Editor — بعد supabase_catalog_branches.sql. آمن تشغّله أكتر من مرة.
-- ⚠️ لو شغّلت supabase_catalog_branches.sql تاني بعد الملف ده، شغّل الملف ده تاني بعده (الأول بيرجّع get_catalog_curriculum_v2 للنسخة من غير is_branch).
--
-- المشكلة: الفرع كان بيتعرّف بوجود وحدات تحته بس، فمكنش ينفع تعمل فرع وتحط فيه دروس على طول.
-- الحل: عمود catalog_units.is_branch. الفرع = صف من غير parent_id و is_branch = true (حتى لو مفيهوش وحدات).
--   • الصفوف اللي ليها وحدات تحتها بتتعلّم is_branch = true أوتوماتيك (تعبئة للقديم + تريجر للجديد). مفيش بيانات بتتمسح.
--   • فرع مينفعش يبقى تحت فرع (نفس قاعدة العمقين).
--   • فرع فاضي من الوحدات فضل فرع: دروسه المباشرة بتظهر تحته، ومبيرجعش وحدة عادية.
--   • get_catalog_curriculum_v2 بتزوّد مفتاح is_branch في كل صف رئيسي (إضافة بس، المفاتيح القديمة زي ما هي).
--   • الدالة القديمة get_catalog_curriculum متتغيّرتش: الفرع اللي من غير وحدات بيظهر فيها كوحدة باسمه (زي أي وحدة عادية).
-- ============================================

alter table public.catalog_units
  add column if not exists is_branch boolean not null default false;

-- تعبئة: أي صف تحته وحدات هو فرع
update public.catalog_units p
   set is_branch = true
 where not p.is_branch
   and exists (select 1 from public.catalog_units c where c.parent_id = p.id);

-- الفرع جذر بس: مينفعش وحدة تحت فرع تتعلّم فرع، ولا فرع يتنقل تحت فرع
create or replace function public.catalog_units_branch_flag_check()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.is_branch and new.parent_id is not null then
    raise exception 'الفرع مينفعش يبقى تحت فرع: مستويين بس' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists catalog_units_branch_flag_check_trigger on public.catalog_units;
create trigger catalog_units_branch_flag_check_trigger
  before insert or update of is_branch, parent_id on public.catalog_units
  for each row execute function public.catalog_units_branch_flag_check();

-- أول وحدة تتحط تحت صف بتحوّله لفرع أوتوماتيك
create or replace function public.catalog_units_mark_parent_branch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.parent_id is not null then
    update public.catalog_units set is_branch = true where id = new.parent_id and not is_branch;
  end if;
  return null;
end;
$$;

drop trigger if exists catalog_units_mark_parent_branch_trigger on public.catalog_units;
create trigger catalog_units_mark_parent_branch_trigger
  after insert or update of parent_id on public.catalog_units
  for each row execute function public.catalog_units_mark_parent_branch();

-- المنهج بالتداخل + is_branch (باقي الشكل زي ما هو)
create or replace function public.get_catalog_curriculum_v2(p_subject_id bigint)
returns jsonb
language sql
stable
as $$
  with roots as (
    select u.id, u.title, u.term, u.sort_order, u.is_branch,
           row_number() over (partition by coalesce(u.term, 0) order by u.sort_order, u.id) as no
    from public.catalog_units u
    where u.subject_id = p_subject_id and u.is_active and u.parent_id is null
  ),
  kids as (
    select c.id, c.title, c.term, c.sort_order, c.parent_id,
           row_number() over (partition by c.parent_id, coalesce(c.term, 0) order by c.sort_order, c.id) as no
    from public.catalog_units c
    join roots r on r.id = c.parent_id
    where c.is_active
  )
  select jsonb_build_object(
    'unit_label', coalesce((select s.unit_label from public.catalog_subjects s where s.id = p_subject_id), 'وحدة'),
    'branch_label', coalesce((select s.branch_label from public.catalog_subjects s where s.id = p_subject_id), 'فرع'),
    'branch_numbered', coalesce((select s.branch_numbered from public.catalog_subjects s where s.id = p_subject_id), false),
    'units', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', r.id, 'title', r.title, 'term', r.term, 'sort', r.sort_order, 'no', r.no,
          'is_branch', (r.is_branch or exists (select 1 from kids kk where kk.parent_id = r.id)),
          'lessons', coalesce((
            select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort_order) order by l.sort_order, l.id)
            from public.catalog_lessons l
            where l.unit_id = r.id and l.is_active
          ), '[]'::jsonb),
          'children', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', k.id, 'title', k.title, 'term', k.term, 'sort', k.sort_order, 'no', k.no,
                'lessons', coalesce((
                  select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort_order) order by l.sort_order, l.id)
                  from public.catalog_lessons l
                  where l.unit_id = k.id and l.is_active
                ), '[]'::jsonb)
              )
              order by coalesce(k.term, 0), k.sort_order, k.id
            )
            from kids k
            where k.parent_id = r.id
          ), '[]'::jsonb)
        )
        order by coalesce(r.term, 0), r.sort_order, r.id
      )
      from roots r
    ), '[]'::jsonb),
    'loose', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort_order) order by l.sort_order, l.id)
      from public.catalog_lessons l
      where l.subject_id = p_subject_id and l.unit_id is null and l.is_active
    ), '[]'::jsonb)
  )
$$;

grant execute on function public.get_catalog_curriculum_v2(bigint) to anon, authenticated;
