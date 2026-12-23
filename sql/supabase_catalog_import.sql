-- ============================================
-- طالب علم — استيراد شجرة المنهج من اسكريبت (فرع ← وحدة ← درس) في عملية واحدة آمنة
-- شغّله مرة واحدة في Supabase SQL Editor — بعد supabase_catalog_branches_direct.sql. آمن تشغّله أكتر من مرة.
--
-- بيضيف الدالة admin_import_catalog_tree(p_subject_id, p_tree) اللي نافذة «استيراد من اسكريبت» في اللوحة بتناديها.
-- الأمان (طبقات):
--   ١. للأدمن بس (is_admin() جوه الدالة) + security invoker، يعني سياسات RLS بتفضل شغّالة مش متخطّية.
--   ٢. ذرّية: كله أو ولا حاجة (أي خطأ بيرجّع كل اللي اتعمل في الاستدعاء ده).
--   ٣. إضافة بس: مفيش حاجة موجودة بتتمسح ولا بتتنقل ولا بيتغيّر اسمها. الموجود بيتعاد استخدامه والمكرر بيتخطّى.
--   ٤. تحقق كامل من المدخلات على السيرفر (مش بنثق في اللوحة): أنواع، أطوال، رموز مخفية/تحكّم، حدود كمية وحجم.
--   ٥. قفل استشاري بالمادة: استيرادين في نفس الوقت لنفس المادة مبيتداخلوش.
--
-- شكل p_tree:
--   { "nodes": [ { "kind": "branch", "title": "نحو", "lessons": ["..."],
--                  "units": [ { "title": "الإعراب", "term": 1, "lessons": ["..."] } ] },
--                { "kind": "unit", "title": "وحدة عادية", "term": null, "lessons": ["..."] } ],
--     "loose": ["درس من غير وحدة"] }
--   term: null (السنة كاملة) أو 1 أو 2. الفرع نفسه ترمه null دايمًا.
-- بيرجّع: { branches_created, branches_reused, units_created, units_reused, lessons_created, lessons_skipped }
-- ============================================

create or replace function public.catalog_import_title(p jsonb, p_what text, p_max int default 200)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  raw text;
  t text;
begin
  if p is null or jsonb_typeof(p) <> 'string' then
    raise exception '% لازم يكون نص', p_what using errcode = '22023';
  end if;
  raw := p #>> '{}';
  -- رموز تحكّم ورموز مخفية واتجاه ومسافات غريبة (بتتستخدم في الخداع البصري): مرفوضة. لازم تفضل مطابقة لـFORBIDDEN_CHARS في lib/catalogImport.js
  if raw ~ '[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u061C\u1680\u2000-\u200F\u2028-\u202F\u205F-\u206F\uFEFF\uFFF9-\uFFFC]' then
    raise exception '% فيه رموز مخفية أو رموز تحكّم', p_what using errcode = '22023';
  end if;
  t := btrim(regexp_replace(raw, '[ \t\r\n\u00A0\u3000]+', ' ', 'g'));
  if char_length(t) = 0 then
    raise exception '% فاضي', p_what using errcode = '22023';
  end if;
  if char_length(t) > p_max then
    raise exception '% أطول من % حرف', p_what, p_max using errcode = '22023';
  end if;
  return t;
end;
$$;

create or replace function public.catalog_import_key(t text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(btrim(regexp_replace(coalesce(t, ''), '[ \t\r\n\u00A0\u3000]+', ' ', 'g')))
$$;

create or replace function public.catalog_import_term(p jsonb, p_what text)
returns smallint
language plpgsql
immutable
set search_path = public
as $$
begin
  if p is null or p = 'null'::jsonb then return null; end if;
  if p = '1'::jsonb then return 1; end if;
  if p = '2'::jsonb then return 2; end if;
  raise exception 'ترم % لازم يكون 1 أو 2 أو فاضي', p_what using errcode = '22023';
end;
$$;

create or replace function public.admin_import_catalog_tree(p_subject_id bigint, p_tree jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  c_max_nodes    constant int := 100;
  c_max_units    constant int := 100;
  c_max_lessons  constant int := 600;
  c_max_bytes    constant int := 400000;

  v_node jsonb;
  v_unit jsonb;
  v_arr jsonb;
  v_kind text;
  v_title text;
  v_unit_title text;
  v_term smallint;
  v_ex record;
  v_target_id bigint;
  v_parent_id bigint;
  v_unit_order int;
  v_total int := 0;

  n_branch_new int := 0; n_branch_old int := 0;
  n_unit_new int := 0;   n_unit_old int := 0;
  n_les_new int := 0;    n_les_skip int := 0;
begin
  if not public.is_admin() then
    raise exception 'الاستيراد للأدمن بس' using errcode = '42501';
  end if;
  if p_subject_id is null or not exists (select 1 from public.catalog_subjects s where s.id = p_subject_id) then
    raise exception 'المادة مش موجودة' using errcode = '22023';
  end if;
  if p_tree is null or jsonb_typeof(p_tree) <> 'object' then
    raise exception 'شكل الاسكريبت غلط' using errcode = '22023';
  end if;
  if octet_length(p_tree::text) > c_max_bytes then
    raise exception 'الاسكريبت كبير أوي (الحد الأقصى % بايت)', c_max_bytes using errcode = '22023';
  end if;
  if p_tree ? 'nodes' and jsonb_typeof(p_tree -> 'nodes') <> 'array' then
    raise exception 'nodes لازم يكون قايمة' using errcode = '22023';
  end if;
  if p_tree ? 'loose' and jsonb_typeof(p_tree -> 'loose') <> 'array' then
    raise exception 'loose لازم يكون قايمة' using errcode = '22023';
  end if;
  if jsonb_array_length(coalesce(p_tree -> 'nodes', '[]'::jsonb)) > c_max_nodes then
    raise exception 'أكتر من % فرع/وحدة رئيسية في استيراد واحد', c_max_nodes using errcode = '22023';
  end if;

  -- استيرادين لنفس المادة مبيتداخلوش (القفل بيتفك لوحده مع آخر الـtransaction)
  perform pg_advisory_xact_lock(hashtextextended('catalog_import:' || p_subject_id::text, 0));

  select coalesce(max(u.sort_order), 0) into v_unit_order from public.catalog_units u where u.subject_id = p_subject_id;

  for v_node in select value from jsonb_array_elements(coalesce(p_tree -> 'nodes', '[]'::jsonb)) loop
    if jsonb_typeof(v_node) <> 'object' then
      raise exception 'عنصر رئيسي مش مفهوم' using errcode = '22023';
    end if;
    v_kind := v_node ->> 'kind';
    if v_kind is null or v_kind not in ('branch', 'unit') then
      raise exception 'نوع العنصر لازم يكون branch أو unit' using errcode = '22023';
    end if;
    v_title := public.catalog_import_title(v_node -> 'title', case when v_kind = 'branch' then 'اسم الفرع' else 'اسم الوحدة' end);

    if v_kind = 'branch' then
      -- ابحث عن فرع بنفس الاسم (أي ترم)، وفضّل اللي ترمه فاضي
      select u.id, u.is_branch or exists (select 1 from public.catalog_units c where c.parent_id = u.id) as branchy
        into v_ex
        from public.catalog_units u
       where u.subject_id = p_subject_id and u.parent_id is null
         and public.catalog_import_key(u.title) = public.catalog_import_key(v_title)
       order by (u.is_branch or exists (select 1 from public.catalog_units c where c.parent_id = u.id)) desc,
                (u.term is null) desc, u.id
       limit 1;
      if found then
        if not v_ex.branchy then
          raise exception 'الاسم "%" موجود كوحدة عادية: غيّر اسم الفرع في الاسكريبت أو حوّل الوحدة لفرع من اللوحة', v_title using errcode = '22023';
        end if;
        v_target_id := v_ex.id;
        n_branch_old := n_branch_old + 1;
      else
        v_unit_order := v_unit_order + 1;
        insert into public.catalog_units (subject_id, parent_id, title, term, sort_order, is_active, is_branch)
        values (p_subject_id, null, v_title, null, v_unit_order, true, true)
        returning id into v_target_id;
        n_branch_new := n_branch_new + 1;
      end if;
      v_parent_id := v_target_id;

      -- دروس الفرع المباشرة
      v_arr := coalesce(v_node -> 'lessons', '[]'::jsonb);
      if jsonb_typeof(v_arr) <> 'array' then raise exception 'دروس الفرع "%" لازم تكون قايمة', v_title using errcode = '22023'; end if;
      v_total := v_total + jsonb_array_length(v_arr);
      if v_total > c_max_lessons then raise exception 'أكتر من % درس في استيراد واحد', c_max_lessons using errcode = '22023'; end if;
      select a.created, a.skipped into v_ex from public.catalog_import_lessons(p_subject_id, v_target_id, v_arr, 'دروس الفرع "' || v_title || '"') a;
      n_les_new := n_les_new + v_ex.created; n_les_skip := n_les_skip + v_ex.skipped;

      -- وحدات الفرع
      v_arr := coalesce(v_node -> 'units', '[]'::jsonb);
      if jsonb_typeof(v_arr) <> 'array' then raise exception 'وحدات الفرع "%" لازم تكون قايمة', v_title using errcode = '22023'; end if;
      if jsonb_array_length(v_arr) > c_max_units then raise exception 'أكتر من % وحدة تحت الفرع "%"', c_max_units, v_title using errcode = '22023'; end if;
      for v_unit in select value from jsonb_array_elements(v_arr) loop
        if jsonb_typeof(v_unit) <> 'object' then raise exception 'وحدة مش مفهومة تحت الفرع "%"', v_title using errcode = '22023'; end if;
        v_unit_title := public.catalog_import_title(v_unit -> 'title', 'اسم الوحدة تحت "' || v_title || '"');
        v_term := public.catalog_import_term(v_unit -> 'term', 'الوحدة "' || v_unit_title || '"');
        select u.id into v_target_id from public.catalog_units u
         where u.subject_id = p_subject_id and u.parent_id = v_parent_id
           and coalesce(u.term, 0) = coalesce(v_term, 0)
           and public.catalog_import_key(u.title) = public.catalog_import_key(v_unit_title)
         limit 1;
        if found then
          n_unit_old := n_unit_old + 1;
        else
          v_unit_order := v_unit_order + 1;
          insert into public.catalog_units (subject_id, parent_id, title, term, sort_order, is_active, is_branch)
          values (p_subject_id, v_parent_id, v_unit_title, v_term, v_unit_order, true, false)
          returning id into v_target_id;
          n_unit_new := n_unit_new + 1;
        end if;
        v_arr := coalesce(v_unit -> 'lessons', '[]'::jsonb);
        if jsonb_typeof(v_arr) <> 'array' then raise exception 'دروس الوحدة "%" لازم تكون قايمة', v_unit_title using errcode = '22023'; end if;
        v_total := v_total + jsonb_array_length(v_arr);
        if v_total > c_max_lessons then raise exception 'أكتر من % درس في استيراد واحد', c_max_lessons using errcode = '22023'; end if;
        select a.created, a.skipped into v_ex from public.catalog_import_lessons(p_subject_id, v_target_id, v_arr, 'دروس الوحدة "' || v_unit_title || '"') a;
        n_les_new := n_les_new + v_ex.created; n_les_skip := n_les_skip + v_ex.skipped;
      end loop;

    else
      v_term := public.catalog_import_term(v_node -> 'term', 'الوحدة "' || v_title || '"');
      select u.id, u.is_branch or exists (select 1 from public.catalog_units c where c.parent_id = u.id) as branchy
        into v_ex
        from public.catalog_units u
       where u.subject_id = p_subject_id and u.parent_id is null
         and coalesce(u.term, 0) = coalesce(v_term, 0)
         and public.catalog_import_key(u.title) = public.catalog_import_key(v_title)
       limit 1;
      if found then
        if v_ex.branchy then
          raise exception 'الاسم "%" موجود كفرع: اكتبه كفرع في الاسكريبت أو غيّر الاسم', v_title using errcode = '22023';
        end if;
        v_target_id := v_ex.id;
        n_unit_old := n_unit_old + 1;
      else
        v_unit_order := v_unit_order + 1;
        insert into public.catalog_units (subject_id, parent_id, title, term, sort_order, is_active, is_branch)
        values (p_subject_id, null, v_title, v_term, v_unit_order, true, false)
        returning id into v_target_id;
        n_unit_new := n_unit_new + 1;
      end if;
      v_arr := coalesce(v_node -> 'lessons', '[]'::jsonb);
      if jsonb_typeof(v_arr) <> 'array' then raise exception 'دروس الوحدة "%" لازم تكون قايمة', v_title using errcode = '22023'; end if;
      v_total := v_total + jsonb_array_length(v_arr);
      if v_total > c_max_lessons then raise exception 'أكتر من % درس في استيراد واحد', c_max_lessons using errcode = '22023'; end if;
      select a.created, a.skipped into v_ex from public.catalog_import_lessons(p_subject_id, v_target_id, v_arr, 'دروس الوحدة "' || v_title || '"') a;
      n_les_new := n_les_new + v_ex.created; n_les_skip := n_les_skip + v_ex.skipped;
    end if;
  end loop;

  -- دروس من غير وحدة
  v_arr := coalesce(p_tree -> 'loose', '[]'::jsonb);
  v_total := v_total + jsonb_array_length(v_arr);
  if v_total > c_max_lessons then raise exception 'أكتر من % درس في استيراد واحد', c_max_lessons using errcode = '22023'; end if;
  select a.created, a.skipped into v_ex from public.catalog_import_lessons(p_subject_id, null, v_arr, 'الدروس من غير وحدة') a;
  n_les_new := n_les_new + v_ex.created; n_les_skip := n_les_skip + v_ex.skipped;

  return jsonb_build_object(
    'branches_created', n_branch_new, 'branches_reused', n_branch_old,
    'units_created', n_unit_new, 'units_reused', n_unit_old,
    'lessons_created', n_les_new, 'lessons_skipped', n_les_skip
  );
end;
$$;

-- إضافة دروس لوحدة/فرع (أو من غير وحدة لو p_unit_id = null): بتتخطّى المكرر (بنفس قاعدة الفهرس الفريد)
create or replace function public.catalog_import_lessons(p_subject_id bigint, p_unit_id bigint, p_titles jsonb, p_what text)
returns table (created int, skipped int)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v jsonb;
  t text;
  v_order int;
begin
  created := 0; skipped := 0;
  select coalesce(max(l.sort_order), 0) into v_order
    from public.catalog_lessons l
   where l.subject_id = p_subject_id and l.unit_id is not distinct from p_unit_id;
  for v in select value from jsonb_array_elements(p_titles) loop
    t := public.catalog_import_title(v, 'عنوان درس في ' || p_what);
    if exists (
      select 1 from public.catalog_lessons l
       where l.subject_id = p_subject_id and l.unit_id is not distinct from p_unit_id
         and public.catalog_import_key(l.title) = public.catalog_import_key(t)
    ) then
      skipped := skipped + 1;
    else
      v_order := v_order + 1;
      insert into public.catalog_lessons (subject_id, unit_id, title, sort_order, is_active)
      values (p_subject_id, p_unit_id, t, v_order, true);
      created := created + 1;
    end if;
  end loop;
  return next;
end;
$$;

revoke all on function public.catalog_import_title(jsonb, text, int) from public, anon;
revoke all on function public.catalog_import_key(text) from public, anon;
revoke all on function public.catalog_import_term(jsonb, text) from public, anon;
revoke all on function public.catalog_import_lessons(bigint, bigint, jsonb, text) from public, anon;
revoke all on function public.admin_import_catalog_tree(bigint, jsonb) from public, anon;
grant execute on function public.catalog_import_title(jsonb, text, int) to authenticated;
grant execute on function public.catalog_import_key(text) to authenticated;
grant execute on function public.catalog_import_term(jsonb, text) to authenticated;
grant execute on function public.catalog_import_lessons(bigint, bigint, jsonb, text) to authenticated;
grant execute on function public.admin_import_catalog_tree(bigint, jsonb) to authenticated;
