-- ==========================================================
-- لوحة التحكم على آلاف الطلاب: صفحة الحسابات وأرقام الرئيسية وسجل النشاط واستهلاك القاعدة
-- ==========================================================
-- ليه؟ الحسابات كانت بتحمّل كل الطلاب في المتصفح (٥ ثواني على ١٠٠٠، وهتتعطّل على ٧٠٠٠). دلوقتي البحث والفلتر
-- والترقيم بيحصلوا هنا في السيرفر، واللوحة بتجيب ٥٠ طالب في المرة.
--
-- بيعمل:
--   ١) فهارس: بحث بالاسم والإيميل (pg_trgm) وترتيب التسجيل وآخر نشاط.
--   ٢) division_status(): نفس منطق divisionStatus في src/lib/divisions.js بالظبط (اختبار بيقارنهم).
--   ٣) admin_accounts_view: الحسابات + حالة المساعد الذكي + حالة التقسيم، للفلترة في السيرفر.
--   ٤) admin_division_counts: عدد الطلاب لكل تقسيم (كارت التوزيع) من غير تحميل الطلاب.
--   ٥) admin_signups_daily: التسجيلات اليومية (مخطط الرئيسية) بدل تحميل تاريخ كل حساب.
--   ٦) purge_audit_log(): تصفير سجل النشاط بعد تصديره (أدمن بس، وبيسجّل سطر بالعملية).
--   ٧) admin_table_sizes() و admin_database_size(): كارت "استهلاك قاعدة البيانات" (أدمن بس).
--
-- الـ views بـ security_invoker: بتحترم صلاحيات اللي بيقرا (الأدمن بس بيشوف كل الحسابات).
-- شغّله مرة واحدة في Supabase SQL Editor. آمن لو اتشغّل أكتر من مرة.
-- بيفترض إن الدوال public.is_admin() والجداول profiles و ai_access و user_stats و admin_audit_log موجودة (من الملفات السابقة).

-- ---------- ١) الفهارس ----------
do $$
declare ext_schema text;
begin
  create extension if not exists pg_trgm with schema extensions;
  select n.nspname into ext_schema
    from pg_extension e join pg_namespace n on n.oid = e.extnamespace
   where e.extname = 'pg_trgm';
  execute format('create index if not exists profiles_name_trgm_idx on public.profiles using gin (name %I.gin_trgm_ops)', ext_schema);
  execute format('create index if not exists profiles_email_trgm_idx on public.profiles using gin (email %I.gin_trgm_ops)', ext_schema);
end $$;

create index if not exists profiles_created_at_idx on public.profiles (created_at desc, id);
create index if not exists user_stats_updated_at_idx on public.user_stats (updated_at desc);
create index if not exists admin_audit_log_created_at_idx on public.admin_audit_log (created_at desc);

-- ---------- ٢) حالة التقسيم (نفس divisions.js) ----------
-- valid: نظام وصف وشعبة مطابقين للقايمة الرسمية | pending: الشعبة لسه ماتحددتش | invalid: أي حاجة تانية
create or replace function public.division_status(p_system text, p_grade text, p_track text)
returns text
language sql
immutable
as $$
  select case
    when p_system in ('الثانوية العامة', 'البكالوريا المصرية', 'الأزهر الشريف')
         and p_grade in ('الصف الأول الثانوي', 'الصف الثاني الثانوي', 'الصف الثالث الثانوي')
         and (
           (p_grade = 'الصف الأول الثانوي' and t.track is null)
           or (p_grade <> 'الصف الأول الثانوي' and t.track is not null and t.track = any (
                case
                  when p_system = 'الثانوية العامة' and p_grade = 'الصف الثاني الثانوي' then array['علمي', 'أدبي']
                  when p_system = 'الثانوية العامة' then array['علمي علوم', 'علمي رياضة', 'أدبي']
                  when p_system = 'البكالوريا المصرية' then array['مسار الطب وعلوم الحياة', 'مسار الهندسة وعلوم الحاسب', 'مسار الأعمال', 'مسار الآداب والفنون']
                  else array['علمي', 'أدبي']
                end))
         )
      then 'valid'
    when p_system in ('الثانوية العامة', 'البكالوريا المصرية', 'الأزهر الشريف')
         and p_grade in ('الصف الثاني الثانوي', 'الصف الثالث الثانوي')
         and t.track is null
      then 'pending'
    else 'invalid'
  end
  from (select case when p_track is null or btrim(p_track) = '' then null else p_track end as track) t
$$;

-- ---------- ٣) الحسابات للوحة ----------
create or replace view public.admin_accounts_view
with (security_invoker = true) as
select
  p.*,
  coalesce(a.enabled, false) as ai_enabled,
  a.daily_limit_override as ai_daily_override,
  (coalesce(p.role, 'student') = 'student') as is_student,
  public.division_status(p.system, p.grade, p.track) as division_status,
  -- نفس isPendingTrack: صف ثاني أو ثالث والشعبة فاضية (من غير شرط النظام)
  (p.grade in ('الصف الثاني الثانوي', 'الصف الثالث الثانوي') and nullif(btrim(coalesce(p.track, '')), '') is null) as track_pending
from public.profiles p
left join public.ai_access a on a.user_id = p.id;

-- ---------- ٤) توزيع الطلاب على التقسيمات ----------
create or replace view public.admin_division_counts
with (security_invoker = true) as
select system, grade, track, division_status, count(*)::int as students
from public.admin_accounts_view
where is_student
group by system, grade, track, division_status;

-- ---------- ٥) التسجيلات اليومية (بتوقيت القاهرة) ----------
create or replace view public.admin_signups_daily
with (security_invoker = true) as
select (created_at at time zone 'Africa/Cairo')::date as day, count(*)::int as signups
from public.profiles
group by 1;

-- ---------- ٦) تصفير سجل النشاط بعد التصدير ----------
-- بيمسح السجلات اللي created_at بتاعها <= p_before بس (وقت بداية التصدير)، فأي سجل اتكتب أثناء التصدير بيفضل.
-- وبيضيف سطر واحد "audit_purge" بعدد المسح واسم الملف، فالتصفير نفسه ليه أثر.
create or replace function public.purge_audit_log(p_before timestamptz, p_file text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
  v_name text;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN: أدمن بس' using errcode = '42501';
  end if;
  if p_before is null or p_before > now() then
    raise exception 'BAD_CUTOFF: وقت القطع لازم يكون قبل دلوقتي' using errcode = '22023';
  end if;

  delete from public.admin_audit_log where created_at <= p_before;
  get diagnostics v_deleted = row_count;

  select name into v_name from public.profiles where id = auth.uid();
  insert into public.admin_audit_log (admin_id, admin_name, action, target_type, target_id, details)
  values (
    auth.uid(), coalesce(v_name, 'أدمن'), 'audit_purge', 'audit_log', null,
    format('تصفير سجل النشاط: اتمسح %s سجل حتى %s. الملف المصدَّر: %s',
           v_deleted, to_char(p_before at time zone 'Africa/Cairo', 'YYYY-MM-DD HH24:MI'), coalesce(nullif(p_file, ''), '—'))
  );
  return v_deleted;
end;
$$;

-- ---------- ٧) استهلاك قاعدة البيانات ----------
create or replace function public.admin_table_sizes()
returns table (table_name text, total_bytes bigint, row_estimate bigint)
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN: أدمن بس' using errcode = '42501';
  end if;
  return query
    select c.relname::text, pg_total_relation_size(c.oid)::bigint, greatest(c.reltuples, 0)::bigint
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    order by pg_total_relation_size(c.oid) desc;
end;
$$;

create or replace function public.admin_database_size()
returns bigint
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN: أدمن بس' using errcode = '42501';
  end if;
  return pg_database_size(current_database());
end;
$$;

-- ---------- الصلاحيات ----------
revoke all on function public.purge_audit_log(timestamptz, text) from public, anon;
revoke all on function public.admin_table_sizes() from public, anon;
revoke all on function public.admin_database_size() from public, anon;
grant execute on function public.purge_audit_log(timestamptz, text) to authenticated;
grant execute on function public.admin_table_sizes() to authenticated;
grant execute on function public.admin_database_size() to authenticated;

revoke all on public.admin_accounts_view from anon;
revoke all on public.admin_division_counts from anon;
revoke all on public.admin_signups_daily from anon;
grant select on public.admin_accounts_view to authenticated;
grant select on public.admin_division_counts to authenticated;
grant select on public.admin_signups_daily to authenticated;
