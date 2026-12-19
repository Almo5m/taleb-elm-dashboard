-- ============================================
-- طالب علم — وحدات المنهج وأترامه (الخطوة ٢ من "الوحدات والدروس المنظمة")
-- شغّله مرة واحدة في Supabase SQL Editor — بعد supabase_catalog_lessons.sql
-- (ويفضّل بعد supabase_catalog_subjects_link.sql). آمن تشغّله أكتر من مرة.
--
-- بيضيف:
--   catalog_subjects.unit_label : مسمى وحدات المادة (وحدة / فصل / باب...) — الافتراضي "وحدة"
--   catalog_units               : وحدات كل مادة (عنوان + ترتيب + ترم 1/2/فاضي + مفعّل/مخفي)
--   catalog_lessons.unit_id     : الوحدة اللي الدرس تبعها (فاضي = درس من غير وحدة، زي كل الدروس الحالية)
--   get_catalog_curriculum(...) : الدالة اللي التطبيق بينادي عليها: المنهج كله (وحدات ← دروس) مرة واحدة
--
-- ملاحظات:
-- ١. ترقيم الوحدات (الأول، التاني...) بيتحسب هنا من الترتيب جوه كل ترم: مفيش حقل رقم تكتبه بإيدك.
-- ٢. الدروس الحالية (من غير وحدة) والدالتين القديمتين get_catalog_lessons* مبيتغيّروش، فنسخ التطبيق
--    القديمة بتكمّل شغالة.
-- ٣. مسح وحدة بيفضّي دروسها (unit_id = null) ومبيمسحهاش. الأفضل تخفي الوحدة (is_active = false).
-- ٤. العنوان الفريد بقى "جوه الوحدة" بدل المادة كلها (عشان "مراجعة" تتكرر في أكتر من وحدة).
-- ٥. الترم الحالي بيتحدد من app_settings (key = current_term، value = {"term": 1}) — من اللوحة.
-- ============================================

alter table public.catalog_subjects
  add column if not exists unit_label text not null default 'وحدة';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'catalog_subjects_unit_label_len') then
    alter table public.catalog_subjects
      add constraint catalog_subjects_unit_label_len check (char_length(btrim(unit_label)) between 1 and 20);
  end if;
end $$;

create table if not exists public.catalog_units (
  id bigint generated always as identity primary key,
  subject_id bigint not null references public.catalog_subjects(id) on delete cascade,
  title text not null,                 -- اسم الوحدة من غير رقم ولا كلمة "الباب" (التطبيق بيركّب العنوان)
  sort_order int not null default 0,
  term smallint,                       -- 1 أو 2، وnull = منهج السنة كاملة (من غير أترام)
  is_active boolean not null default true,   -- false = مخفي من الطلاب (مثلًا وحدات الترم التاني قبل ما تجهز)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint catalog_units_title_len check (char_length(btrim(title)) between 1 and 200),
  constraint catalog_units_term_chk check (term is null or term in (1, 2))
);

create unique index if not exists catalog_units_uniq
  on public.catalog_units (subject_id, coalesce(term, 0), lower(btrim(title)));
create index if not exists catalog_units_subject_idx
  on public.catalog_units (subject_id, sort_order, id);

drop trigger if exists catalog_units_touch_trigger on public.catalog_units;
create trigger catalog_units_touch_trigger
  before update on public.catalog_units
  for each row execute function public.catalog_lessons_touch();

alter table public.catalog_lessons
  add column if not exists unit_id bigint references public.catalog_units(id) on delete set null;

create index if not exists catalog_lessons_unit_idx
  on public.catalog_lessons (unit_id, sort_order, id);

-- العنوان الفريد جوه الوحدة (والدروس اللي من غير وحدة بتفضل فريدة جوه المادة زي الأول)
drop index if exists public.catalog_lessons_uniq;
create unique index if not exists catalog_lessons_uniq_unit
  on public.catalog_lessons (subject_id, coalesce(unit_id, 0), lower(btrim(title)));

-- الدرس لازم يكون في وحدة من نفس مادته
create or replace function public.catalog_lessons_unit_check()
returns trigger
language plpgsql
as $$
begin
  if new.unit_id is not null
     and not exists (select 1 from public.catalog_units u where u.id = new.unit_id and u.subject_id = new.subject_id) then
    raise exception 'الوحدة دي مش تابعة لمادة الدرس' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists catalog_lessons_unit_check_trigger on public.catalog_lessons;
create trigger catalog_lessons_unit_check_trigger
  before insert or update of unit_id, subject_id on public.catalog_lessons
  for each row execute function public.catalog_lessons_unit_check();

-- الصلاحيات: القراءة للكل (المفعّل بس)، والكتابة للأدمن بس
alter table public.catalog_units enable row level security;

drop policy if exists "Anyone can read active catalog units" on public.catalog_units;
create policy "Anyone can read active catalog units"
  on public.catalog_units for select
  to anon, authenticated
  using (is_active);

drop policy if exists "Admins manage catalog units" on public.catalog_units;
create policy "Admins manage catalog units"
  on public.catalog_units for all
  using (public.is_admin())
  with check (public.is_admin());

-- المنهج كله لمادة واحدة، مرة واحدة: {unit_label, units: [{id,title,term,sort,no,lessons:[...]}], loose: [...]}
--   no    : ترقيم الوحدة جوه ترمها (الأول، التاني...) حسب الترتيب
--   loose : دروس المادة المفعّلة اللي من غير وحدة (الدروس القديمة)
-- الوحدات والدروس المخفية بتختفي تلقائيًا (سياسات القراءة فوق).
create or replace function public.get_catalog_curriculum(p_subject_id bigint)
returns jsonb
language sql
stable
as $$
  with us as (
    select u.id, u.title, u.term, u.sort_order,
           row_number() over (partition by coalesce(u.term, 0) order by u.sort_order, u.id) as no
    from public.catalog_units u
    where u.subject_id = p_subject_id and u.is_active
  )
  select jsonb_build_object(
    'unit_label', coalesce((select s.unit_label from public.catalog_subjects s where s.id = p_subject_id), 'وحدة'),
    'units', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', us.id, 'title', us.title, 'term', us.term, 'sort', us.sort_order, 'no', us.no,
          'lessons', coalesce((
            select jsonb_agg(jsonb_build_object('id', l.id, 'title', l.title, 'sort', l.sort_order) order by l.sort_order, l.id)
            from public.catalog_lessons l
            where l.unit_id = us.id and l.is_active
          ), '[]'::jsonb)
        )
        order by coalesce(us.term, 0), us.sort_order, us.id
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
