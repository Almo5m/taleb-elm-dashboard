-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ١١: المكافآت الأسبوعية + أنواع إنجازات جديدة
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v10. إعادة تشغيله آمنة.
--
-- المكافآت (أسبوعية، لكل غرفة، بتتحسب على أسبوع كامل خلص — السبت لحد الجمعة):
--   most_study      الأكثر مذاكرة: أكبر وقت قعاد في جلسات المذاكرة (السيرفر هو اللي بيحسبه، موثوق).
--   most_consistent الأكثر انتظامًا: أكتر أيام فيها ٣٠ دقيقة مذاكرة على الأقل (برضو موثوق).
--   most_achiever   الأكثر إنجازًا: أكتر مهام يومية منجزة (الطالب هو اللي بيعلّمها، فالحد اليومي للغرفة بيقيّد الغش).
-- المكافآت بتتسجّل في room_awards بمعرّف ثابت: الشهادة (لاحقًا) هتتولّد منه، فمحدش يقدر يطلّع شهادة لنفسه.
--
-- أنواع إنجازات جديدة (metric في achievements_catalog، بتتحسب من بيانات السيرفر):
--   room_study_hours  ساعات المذاكرة في جلسات الرومات (إجمالي)
--   room_streak       أيام متتالية بمذاكرة في الرومات (١٠ دقايق على الأقل في اليوم)
--   room_tasks_done   مهام الرومات المنجزة (إجمالي)
--   room_awards       عدد المكافآت الأسبوعية اللي كسبتها
-- ============================================

-- ---------- ١) الإعدادات ----------
insert into public.app_settings (key, value)
select 'rooms_awards', jsonb_build_object(
  'min_members', 3,             -- أقل عدد أعضاء نشطين عشان المنافسة تبقى حقيقية
  'weeks_back', 4,              -- بنوزّع مكافآت آخر كام أسبوع خلصوا
  'min_study_minutes', 60,      -- أقل وقت مذاكرة في الأسبوع للأكثر مذاكرة
  'consistent_day_minutes', 30, -- اليوم بيتحسب "منتظم" لو فيه ٣٠ دقيقة مذاكرة
  'min_consistent_days', 3,     -- أقل عدد أيام منتظمة للأكثر انتظامًا
  'min_tasks_done', 5,          -- أقل عدد مهام منجزة للأكثر إنجازًا
  'streak_day_minutes', 10      -- اليوم بيدخل في السلسلة لو فيه ١٠ دقايق مذاكرة
)
where not exists (select 1 from public.app_settings where key = 'rooms_awards');

update public.app_settings
set value = value || jsonb_build_object('awards', jsonb_build_object('enabled', true, 'message', 'المكافآت متوقفة مؤقتًا، هترجع قريبًا'))
where key = 'rooms_control' and not (value ? 'awards');

-- ---------- ٢) الجداول ----------
create table if not exists public.room_awards (
  id uuid primary key default gen_random_uuid(),   -- رقم الجائزة (هيتطبع على الشهادة ويتتحقق منه)
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('most_study', 'most_consistent', 'most_achiever')),
  period_start date not null,
  period_end date not null,
  value int not null check (value >= 0),            -- ثواني | أيام | مهام حسب النوع
  created_at timestamptz not null default now(),
  unique (room_id, kind, period_start, user_id),
  check (period_end = period_start + 6)
);
create index if not exists room_awards_user_idx on public.room_awards (user_id, period_start desc);
create index if not exists room_awards_room_idx on public.room_awards (room_id, period_start desc);

-- أرقام تراكمية قديمة: التنظيف الدوري بيمسح التفاصيل القديمة، فبنحفظ مجموعها هنا عشان الإنجازات متتراجعش
create table if not exists public.room_user_totals (
  user_id uuid primary key references auth.users on delete cascade,
  study_seconds_archived bigint not null default 0,
  tasks_done_archived int not null default 0
);

alter table public.room_awards enable row level security;
alter table public.room_user_totals enable row level security;
revoke all on public.room_awards, public.room_user_totals from anon, authenticated;

-- ---------- ٣) دوال داخلية ----------
create or replace function public._rooms_award_cfg(p_key text, p_default int)
returns int
language sql stable security definer
set search_path = public
as $$ select coalesce((select (value ->> p_key)::int from public.app_settings where key = 'rooms_awards'), p_default) $$;

-- أول يوم في الأسبوع (السبت) اللي فيه التاريخ ده
create or replace function public._rooms_week_start(p_day date)
returns date
language sql immutable
as $$ select p_day - ((extract(dow from p_day)::int + 1) % 7) $$;

-- بيوزّع مكافآت أسبوع واحد خلص لغرفة واحدة (آمن يتكرر: unique + on conflict)
create or replace function public._rooms_award_week(p_room_id uuid, p_week_start date)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  w_end date := p_week_start + 6;
  today date := public._rooms_cairo_today();
  n int := 0;
  step int;
  day_min int := public._rooms_award_cfg('consistent_day_minutes', 30);
begin
  if w_end >= today then return 0; end if;   -- مفيش مكافآت لأسبوع لسه شغال
  if not exists (select 1 from public.rooms where id = p_room_id and status in ('active', 'grace')) then return 0; end if;
  if (select count(*) from public.room_members where room_id = p_room_id and status = 'active') < public._rooms_award_cfg('min_members', 3) then
    return 0;
  end if;

  -- الأكثر مذاكرة
  insert into public.room_awards (room_id, user_id, kind, period_start, period_end, value)
  select p_room_id, t.user_id, 'most_study', p_week_start, w_end, t.total
  from (select d.user_id, sum(d.seconds)::int as total from public.room_study_daily d
        join public.room_members m on m.room_id = d.room_id and m.user_id = d.user_id and m.status = 'active'
        where d.room_id = p_room_id and d.day between p_week_start and w_end group by d.user_id) t
  where t.total >= public._rooms_award_cfg('min_study_minutes', 60) * 60
    and t.total = (select max(x.total) from (select sum(d2.seconds)::int as total from public.room_study_daily d2
                                              join public.room_members m2 on m2.room_id = d2.room_id and m2.user_id = d2.user_id and m2.status = 'active'
                                              where d2.room_id = p_room_id and d2.day between p_week_start and w_end group by d2.user_id) x)
  on conflict do nothing;
  get diagnostics step = row_count; n := n + step;

  -- الأكثر انتظامًا: أكتر أيام منتظمة، وعند التساوي الأكتر وقتًا
  insert into public.room_awards (room_id, user_id, kind, period_start, period_end, value)
  select p_room_id, c.user_id, 'most_consistent', p_week_start, w_end, c.days
  from (select d.user_id,
               count(*) filter (where d.seconds >= day_min * 60)::int as days,
               sum(d.seconds)::int as total
        from public.room_study_daily d
        join public.room_members m on m.room_id = d.room_id and m.user_id = d.user_id and m.status = 'active'
        where d.room_id = p_room_id and d.day between p_week_start and w_end
        group by d.user_id) c
  where c.days >= public._rooms_award_cfg('min_consistent_days', 3)
    and (c.days, c.total) = (
      select y.days, y.total from (
        select count(*) filter (where d3.seconds >= day_min * 60)::int as days, sum(d3.seconds)::int as total
        from public.room_study_daily d3
        join public.room_members m3 on m3.room_id = d3.room_id and m3.user_id = d3.user_id and m3.status = 'active'
        where d3.room_id = p_room_id and d3.day between p_week_start and w_end
        group by d3.user_id) y
      order by y.days desc, y.total desc limit 1)
  on conflict do nothing;
  get diagnostics step = row_count; n := n + step;

  -- الأكثر إنجازًا (مهام يومية منجزة)
  insert into public.room_awards (room_id, user_id, kind, period_start, period_end, value)
  select p_room_id, a.user_id, 'most_achiever', p_week_start, w_end, a.done
  from (select t.user_id, count(*)::int as done from public.room_daily_tasks t
        join public.room_members m on m.room_id = t.room_id and m.user_id = t.user_id and m.status = 'active'
        where t.room_id = p_room_id and t.day between p_week_start and w_end and t.done_at is not null
        group by t.user_id) a
  where a.done >= public._rooms_award_cfg('min_tasks_done', 5)
    and a.done = (select max(z.done) from (select count(*)::int as done from public.room_daily_tasks t2
                                           join public.room_members m2 on m2.room_id = t2.room_id and m2.user_id = t2.user_id and m2.status = 'active'
                                           where t2.room_id = p_room_id and t2.day between p_week_start and w_end and t2.done_at is not null
                                           group by t2.user_id) z)
  on conflict do nothing;
  get diagnostics step = row_count; n := n + step;
  return n;
end;
$$;

-- آخر كام أسبوع خلصوا لغرفة
create or replace function public._rooms_award_room(p_room_id uuid)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  last_week date := public._rooms_week_start(public._rooms_cairo_today()) - 7;
  k int;
  n int := 0;
begin
  for k in 0 .. greatest(public._rooms_award_cfg('weeks_back', 4), 1) - 1 loop
    n := n + public._rooms_award_week(p_room_id, last_week - 7 * k);
  end loop;
  return n;
end;
$$;

-- ---------- ٤) دوال العميل ----------
-- مكافآت غرفة (آخر ٨ أسابيع): من غير user_id، وبهوية بروفايل الرومات
create or replace function public.room_awards(p_room_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  perform public._rooms_require('awards');
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  perform public._rooms_award_room(p_room_id);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'kind', a.kind, 'week_start', a.period_start, 'week_end', a.period_end, 'value', a.value,
             'is_me', a.user_id = uid, 'identity', public._room_identity(a.user_id))
           order by a.period_start desc, a.kind, a.created_at)
    from (select * from public.room_awards where room_id = p_room_id order by period_start desc, kind limit 60) a), '[]'::jsonb);
end;
$$;

-- مكافآتي في كل الغرف (للشهادة والعرض في الإنجازات)
create or replace function public.my_room_awards()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r record;
begin
  perform public._rooms_require('awards');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  for r in select m.room_id from public.room_members m where m.user_id = uid and m.status = 'active' loop
    perform public._rooms_award_room(r.room_id);
  end loop;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'room_name', rm.name, 'kind', a.kind, 'week_start', a.period_start, 'week_end', a.period_end, 'value', a.value)
           order by a.period_start desc, a.kind)
    from public.room_awards a join public.rooms rm on rm.id = a.room_id where a.user_id = uid), '[]'::jsonb);
end;
$$;

-- أرقامي للإنجازات الجديدة (السيرفر هو المرجع)
create or replace function public.my_room_stats()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := public._rooms_cairo_today();
  streak_min int := public._rooms_award_cfg('streak_day_minutes', 10);
  study bigint; tasks int; streak int := 0; awards int; d date; r record;
  tot public.room_user_totals%rowtype;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  for r in select m.room_id from public.room_members m where m.user_id = uid and m.status = 'active' loop
    perform public._rooms_award_room(r.room_id);
  end loop;
  select * into tot from public.room_user_totals where user_id = uid;
  study := coalesce(tot.study_seconds_archived, 0) + coalesce((select sum(seconds) from public.room_study_daily where user_id = uid), 0);
  tasks := coalesce(tot.tasks_done_archived, 0) + (select count(*) from public.room_daily_tasks where user_id = uid and done_at is not null);
  select count(*) into awards from public.room_awards where user_id = uid;
  -- السلسلة: أيام متتالية (بتنتهي النهاردة أو امبارح) بمذاكرة >= الحد، من كل الغرف مجمّعة
  d := today;
  if coalesce((select sum(seconds) from public.room_study_daily where user_id = uid and day = d), 0) < streak_min * 60 then d := today - 1; end if;
  while coalesce((select sum(seconds) from public.room_study_daily where user_id = uid and day = d), 0) >= streak_min * 60 loop
    streak := streak + 1; d := d - 1;
    exit when streak >= 400;
  end loop;
  return jsonb_build_object('study_seconds', study, 'tasks_done', tasks, 'streak_days', streak, 'awards_count', awards);
end;
$$;

-- للأدمن (زرار في اللوحة أو مجدول): بيوزّع مكافآت الأسابيع اللي خلصت لكل الغرف الشغالة
create or replace function public.admin_generate_room_awards()
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  r record;
  n int := 0;
begin
  perform public._rooms_require_admin();
  for r in select id from public.rooms where status in ('active', 'grace') loop
    n := n + public._rooms_award_room(r.id);
  end loop;
  return n;
end;
$$;

-- ---------- ٥) التنظيف الدوري (نفس الدالة السابقة + حفظ مجموع القديم قبل ما يتمسح) ----------
create or replace function public.rooms_purge_study()
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  cutoff date := public._rooms_cairo_today() - 120;
begin
  insert into public.room_user_totals (user_id, study_seconds_archived)
  select user_id, sum(seconds) from public.room_study_daily where day < cutoff group by user_id
  on conflict (user_id) do update set study_seconds_archived = public.room_user_totals.study_seconds_archived + excluded.study_seconds_archived;
  insert into public.room_user_totals (user_id, tasks_done_archived)
  select user_id, count(*) from public.room_daily_tasks where day < cutoff and done_at is not null group by user_id
  on conflict (user_id) do update set tasks_done_archived = public.room_user_totals.tasks_done_archived + excluded.tasks_done_archived;

  delete from public.room_study_daily where day < cutoff;
  delete from public.room_study_sessions where starts_at < now() - interval '90 days';
  delete from public.room_profile_reports where status = 'closed' and closed_at < now() - interval '180 days';
  delete from public.room_daily_tasks where day < cutoff;
  delete from public.room_catchup_days where day < cutoff;
end;
$$;

-- ---------- ٦) أنواع الإنجازات الجديدة في الكتالوج (الأدمن يعدّل أو يضيف من اللوحة) ----------
do $$
begin
  if to_regclass('public.achievements_catalog') is not null then
    insert into public.achievements_catalog (title, description, icon, metric, threshold)
    select v.title, v.description, v.icon, v.metric, v.threshold
    from (values
      ('أول ساعة مع زمايلك', 'ذاكرت ساعة كاملة في جلسة مذاكرة جماعية', 'hourglass_bottom', 'room_study_hours', 1),
      ('10 ساعات جماعية', 'وصلت لـ 10 ساعات في جلسات مذاكرة الرومات', 'timer', 'room_study_hours', 10),
      ('50 ساعة جماعية', 'وصلت لـ 50 ساعة في جلسات مذاكرة الرومات', 'emoji_events', 'room_study_hours', 50),
      ('أسبوع متواصل في الرومات', 'ذاكرت مع الرومات 7 أيام ورا بعض', 'local_fire_department', 'room_streak', 7),
      ('100 مهمة منجزة في الرومات', 'أنجزت 100 مهمة يومية في الرومات', 'done_all', 'room_tasks_done', 100),
      ('بطل الأسبوع', 'كسبت مكافأة أسبوعية في غرفتك', 'military_tech', 'room_awards', 1),
      ('5 مكافآت أسبوعية', 'كسبت 5 مكافآت أسبوعية', 'workspace_premium', 'room_awards', 5)
    ) as v(title, description, icon, metric, threshold)
    where not exists (select 1 from public.achievements_catalog c where c.title = v.title);
  end if;
end $$;

-- ---------- ٧) الصلاحيات ----------
revoke all on function public._rooms_award_cfg(text, int) from public, anon, authenticated;
revoke all on function public._rooms_week_start(date) from public, anon, authenticated;
revoke all on function public._rooms_award_week(uuid, date) from public, anon, authenticated;
revoke all on function public._rooms_award_room(uuid) from public, anon, authenticated;
revoke all on function public.rooms_purge_study() from public, anon, authenticated;
revoke all on function public.room_awards(uuid) from public, anon;
revoke all on function public.my_room_awards() from public, anon;
revoke all on function public.my_room_stats() from public, anon;
revoke all on function public.admin_generate_room_awards() from public, anon;
grant execute on function public.room_awards(uuid) to authenticated;
grant execute on function public.my_room_awards() to authenticated;
grant execute on function public.my_room_stats() to authenticated;
grant execute on function public.admin_generate_room_awards() to authenticated;
