-- ============================================
-- طالب علم — فروع المادة (هيكل الدروس المرن): مادة ← [فرع] ← [وحدة] ← درس
-- شغّله مرة واحدة في Supabase SQL Editor — بعد supabase_catalog_lessons.sql و supabase_catalog_units.sql.
-- آمن تشغّله أكتر من مرة، وإضافة فقط (مفيش حاجة موجودة بتتمسح أو بتتغيّر بياناتها).
--
-- الفكرة: كل المستويات اختيارية.
--   • الأحياء والفيزياء: وحدات ← دروس (زي دلوقتي بالظبط، مبيتغيّرش فيها حاجة).
--   • العربي: فروع (نحو، بلاغة، قراءة، نصوص) ← وحدات جوه كل فرع ← دروس.
--   • أي فرع ممكن يكون فيه دروس على طول من غير وحدات.
-- التنفيذ: عمود parent_id على catalog_units (الصف اللي من غير parent_id هو "فرع" لو ليه وحدات تحته، وإلا هو وحدة عادية).
-- عمقين بس (فرع ← وحدة)، والدروس بتتربط بأي منهم عن طريق catalog_lessons.unit_id زي الأول.
--
-- بيضيف:
--   catalog_subjects.branch_label    : مسمى الفروع (فرع / قسم / كتاب...) — الافتراضي "فرع"
--   catalog_subjects.branch_numbered : الفروع تتعنون برقم ("الفرع الأول: نحو")؟ الافتراضي لأ (بتظهر بإسمها بس)
--   catalog_units.parent_id          : الفرع اللي الوحدة تحته (فاضي = فرع أو وحدة على مستوى المادة)
--   get_catalog_curriculum_v2(...)   : المنهج بالتداخل (وحدات ← children) + المسميات. دي اللي التطبيق الجديد بينادي عليها.
--
-- ملاحظات:
-- ١. الدالة القديمة get_catalog_curriculum بتفضل شغالة للنسخ القديمة من التطبيق، ومادة من غير فروع بيرجع منها
--    نفس الناتج بالظبط. المواد اللي ليها فروع بتتسطّح فيها: كل وحدة بتظهر بعنوان "الفرع — الوحدة".
-- ٢. الترم (term) بيتحط على الوحدات الفرعية. الفرع اللي تحته وحدات ترمه مبيتحسبش.
-- ٣. تخفية فرع (is_active = false) بتخفي كل وحدات تحته من الطلاب (ومبتتمسحش).
-- ٤. مسح فرع تحته وحدات بيترفض (انقل الوحدات أو امسحها الأول). فرع من غير وحدات بيتمسح عادي ودروسه بتتفضّى.
-- ٥. العنوان الفريد بقى جوه (المادة + الفرع + الترم): "مراجعة" تتكرر في أكتر من فرع.
-- ============================================

alter table public.catalog_subjects
  add column if not exists branch_label text not null default 'فرع';

alter table public.catalog_subjects
  add column if not exists branch_numbered boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'catalog_subjects_branch_label_len') then
    alter table public.catalog_subjects
      add constraint catalog_subjects_branch_label_len check (char_length(btrim(branch_label)) between 1 and 20);
  end if;
end $$;

alter table public.catalog_units
  add column if not exists parent_id bigint references public.catalog_units(id) on delete restrict;

create index if not exists catalog_units_parent_idx
  on public.catalog_units (parent_id, sort_order, id);

-- العنوان الفريد جوه (المادة + الفرع + الترم)
drop index if exists public.catalog_units_uniq;
create unique index if not exists catalog_units_uniq_v2
  on public.catalog_units (subject_id, coalesce(parent_id, 0), coalesce(term, 0), lower(btrim(title)));

-- قواعد الشجرة: عمقين بس، والفرع من نفس المادة، ووحدة مينفعش تبقى تحتها وحدات لو هي نفسها تحت فرع
create or replace function public.catalog_units_parent_check()
returns trigger
language plpgsql
as $$
declare
  p record;
begin
  if new.parent_id is not null then
    if new.id is not null and new.parent_id = new.id then
      raise exception 'الوحدة مينفعش تبقى تابعة لنفسها' using errcode = '23514';
    end if;
    select id, subject_id, parent_id into p from public.catalog_units where id = new.parent_id;
    if not found or p.subject_id <> new.subject_id then
      raise exception 'الفرع ده مش تابع لنفس مادة الوحدة' using errcode = '23514';
    end if;
    if p.parent_id is not null then
      raise exception 'مستويين بس: فرع ← وحدة (مينفعش وحدة تحت وحدة)' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE'
     and (new.parent_id is not null or new.subject_id <> old.subject_id)
     and exists (select 1 from public.catalog_units c where c.parent_id = new.id) then
    raise exception 'الوحدة دي تحتها وحدات تانية: انقلها الأول' using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists catalog_units_parent_check_trigger on public.catalog_units;
create trigger catalog_units_parent_check_trigger
  before insert or update of parent_id, subject_id on public.catalog_units
  for each row execute function public.catalog_units_parent_check();

-- ============================================
-- الدالة القديمة (للنسخ القديمة من التطبيق): بتسطّح الفروع.
-- مادة من غير فروع: نفس الناتج القديم بالظبط. مادة بفروع: كل وحدة فرعية بتظهر كوحدة عادية عنوانها "الفرع — الوحدة"،
-- والفرع اللي فيه دروس مباشرة بيظهر كوحدة باسمه، والفرع اللي مفيهوش غير وحدات مبيظهرش لوحده.
-- ============================================
create or replace function public.get_catalog_curriculum(p_subject_id bigint)
returns jsonb
language sql
stable
as $$
  with roots as (
    select u.id, u.title, u.term, u.sort_order
    from public.catalog_units u
    where u.subject_id = p_subject_id and u.is_active and u.parent_id is null
  ),
  kids as (
    select c.id, c.title, c.term, c.sort_order, c.parent_id
    from public.catalog_units c
    join roots r on r.id = c.parent_id
    where c.is_active
  ),
  leaves as (
    select r.id, r.title, r.term, r.sort_order as rsort, r.id as rid, -1 as csort, 0::bigint as cid
    from roots r
    where not exists (select 1 from kids k where k.parent_id = r.id)
       or exists (select 1 from public.catalog_lessons l where l.unit_id = r.id and l.is_active)
    union all
    select k.id, r.title || ' — ' || k.title, k.term, r.sort_order, r.id, k.sort_order, k.id
    from kids k
    join roots r on r.id = k.parent_id
  ),
  us as (
    select l.id, l.title, l.term,
           case when exists (select 1 from kids) then
             row_number() over (order by coalesce(l.term, 0), l.rsort, l.rid, l.csort, l.cid)
           else l.rsort end as sort_val,
           row_number() over (partition by coalesce(l.term, 0) order by l.rsort, l.rid, l.csort, l.cid) as no,
           coalesce(l.term, 0) as term_key, l.rsort, l.rid, l.csort, l.cid
    from leaves l
  )
  select jsonb_build_object(
    'unit_label', coalesce((select s.unit_label from public.catalog_subjects s where s.id = p_subject_id), 'وحدة'),
    'units', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', us.id, 'title', us.title, 'term', us.term, 'sort', us.sort_val, 'no', us.no,
          'lessons', coalesce((
            select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort_order) order by l.sort_order, l.id)
            from public.catalog_lessons l
            where l.unit_id = us.id and l.is_active
          ), '[]'::jsonb)
        )
        order by us.term_key, us.rsort, us.rid, us.csort, us.cid
      )
      from us
    ), '[]'::jsonb),
    'loose', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort_order) order by l.sort_order, l.id)
      from public.catalog_lessons l
      where l.subject_id = p_subject_id and l.unit_id is null and l.is_active
    ), '[]'::jsonb)
  )
$$;

grant execute on function public.get_catalog_curriculum(bigint) to anon, authenticated;

-- ============================================
-- الدالة الجديدة (التطبيق الجديد): المنهج بالتداخل.
-- {unit_label, branch_label, branch_numbered,
--  units: [{id,title,term,sort,no, lessons:[...], children:[{id,title,term,sort,no, lessons:[...]}]}], loose:[...]}
-- units = الصفوف اللي من غير parent_id (فرع لو ليه children، وإلا وحدة عادية).
-- no: ترقيم الوحدات الرئيسية جوه ترمها، وترقيم children جوه فرعها وترمها.
-- ============================================
create or replace function public.get_catalog_curriculum_v2(p_subject_id bigint)
returns jsonb
language sql
stable
as $$
  with roots as (
    select u.id, u.title, u.term, u.sort_order,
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
