-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ٩: المهام اليومية للطالب + تصنيفها
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v8. إعادة تشغيله آمنة.
--
-- الفكرة: مفيش مهام عامة لكل الطلاب. الغرفة ليها عدد مهام يومي ثابت (مثلاً ٥ أو ٨)
-- والطالب هو اللي بيكتب اسم كل مهمة لنفسه، وفيه منافسة على عدد المنجز.
--   - مهام الطالب خاصة بيه: زمايله بيشوفوا الأرقام بس (منجز/إجمالي) مش العناوين.
--   - بيتراجع عن "تم" لو علّمها بالغلط. المهمة المنجزة مبتتمسحش ومبتتعدّلش (عشان الترتيب يفضل نضيف).
--   - اليوم بتوقيت القاهرة، والأيام اللي فاتت للقراءة بس.
-- ============================================

-- ---------- ١) الإعدادات والأعمدة ----------
alter table public.rooms add column if not exists daily_tasks_count int not null default 5;
alter table public.rooms drop constraint if exists rooms_daily_tasks_count_check;
alter table public.rooms add constraint rooms_daily_tasks_count_check check (daily_tasks_count between 1 and 12);

-- مستوى إيقاف مستقل للمهام اليومية من لوحة التحكم (rooms_control.tasks)
update public.app_settings
set value = value || jsonb_build_object('tasks', jsonb_build_object('enabled', true, 'message', 'المهام اليومية متوقفة مؤقتًا، هترجع قريبًا'))
where key = 'rooms_control' and not (value ? 'tasks');

-- ---------- ٢) الجدول (مفيش وصول مباشر من العميل) ----------
create table if not exists public.room_daily_tasks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  title text not null check (char_length(btrim(title)) between 2 and 80),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists room_daily_tasks_room_day_idx on public.room_daily_tasks (room_id, day);
create index if not exists room_daily_tasks_user_day_idx on public.room_daily_tasks (user_id, day);

alter table public.room_daily_tasks enable row level security;
revoke all on public.room_daily_tasks from anon, authenticated;

-- ---------- ٣) دوال مساعدة داخلية ----------
-- حارس عام: مستوى الإيقاف + عضو نشط + مش معلّق + الغرفة شغالة
create or replace function public._rooms_member_guard(p_room_id uuid, p_level text)
returns void
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
begin
  perform public._rooms_require(p_level);
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into r from public.rooms where id = p_room_id;
  if not found or r.status not in ('active', 'grace') then raise exception 'NOT_ALLOWED: الغرفة مش شغالة دلوقتي'; end if;
  if not exists (select 1 from public.room_members where room_id = p_room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو نشط في الغرفة دي';
  end if;
  if public._rooms_sanctioned(uid, p_room_id, array['suspend']) then
    raise exception 'NOT_ALLOWED: عضويتك في الغرفة معلّقة مؤقتًا';
  end if;
end;
$$;

-- مهامي النهاردة في الغرفة
create or replace function public._rooms_daily_mine(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := public._rooms_cairo_today();
begin
  return jsonb_build_object(
    'day', today,
    'limit', (select daily_tasks_count from public.rooms where id = p_room_id),
    'done_count', (select count(*) from public.room_daily_tasks where room_id = p_room_id and user_id = uid and day = today and done_at is not null),
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'done', t.done_at is not null, 'done_at', t.done_at) order by t.created_at)
      from public.room_daily_tasks t where t.room_id = p_room_id and t.user_id = uid and t.day = today), '[]'::jsonb));
end;
$$;

-- ---------- ٤) مهام الطالب ----------
create or replace function public.room_daily_my(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_member_guard(p_room_id, 'tasks');
  return public._rooms_daily_mine(p_room_id);
end;
$$;

create or replace function public.room_daily_add(p_room_id uuid, p_title text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := public._rooms_cairo_today();
  t text := btrim(coalesce(p_title, ''));
  lim int;
begin
  perform public._rooms_member_guard(p_room_id, 'tasks');
  if char_length(t) not between 2 and 80 then raise exception 'INVALID_INPUT: اسم المهمة من ٢ لـ ٨٠ حرف'; end if;
  perform public._rooms_check_banned_words(t);
  perform pg_advisory_xact_lock(hashtext('room_daily:' || p_room_id::text || uid::text));
  select daily_tasks_count into lim from public.rooms where id = p_room_id;
  if (select count(*) from public.room_daily_tasks where room_id = p_room_id and user_id = uid and day = today) >= lim then
    raise exception 'INVALID_INPUT: وصلت للحد الأقصى للمهام النهاردة (%)', lim;
  end if;
  insert into public.room_daily_tasks (room_id, user_id, day, title) values (p_room_id, uid, today, t);
  return public._rooms_daily_mine(p_room_id);
end;
$$;

-- تعديل/مسح مهمة: بتاعتك، النهاردة بس، ومنجزتش (المنجزة بتتراجع عنها الأول)
create or replace function public.room_daily_rename(p_task_id uuid, p_title text)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tk public.room_daily_tasks%rowtype;
  t text := btrim(coalesce(p_title, ''));
begin
  select * into tk from public.room_daily_tasks where id = p_task_id and user_id = uid;
  if not found then raise exception 'NOT_ALLOWED: المهمة مش موجودة'; end if;
  perform public._rooms_member_guard(tk.room_id, 'tasks');
  if tk.day <> public._rooms_cairo_today() then raise exception 'NOT_ALLOWED: مهام الأيام اللي فاتت للقراءة بس'; end if;
  if tk.done_at is not null then raise exception 'INVALID_INPUT: المهمة المنجزة مبتتعدّلش، اتراجع عن "تم" الأول'; end if;
  if char_length(t) not between 2 and 80 then raise exception 'INVALID_INPUT: اسم المهمة من ٢ لـ ٨٠ حرف'; end if;
  perform public._rooms_check_banned_words(t);
  update public.room_daily_tasks set title = t where id = tk.id;
  return public._rooms_daily_mine(tk.room_id);
end;
$$;

create or replace function public.room_daily_delete(p_task_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tk public.room_daily_tasks%rowtype;
begin
  select * into tk from public.room_daily_tasks where id = p_task_id and user_id = uid;
  if not found then raise exception 'NOT_ALLOWED: المهمة مش موجودة'; end if;
  perform public._rooms_member_guard(tk.room_id, 'tasks');
  if tk.day <> public._rooms_cairo_today() then raise exception 'NOT_ALLOWED: مهام الأيام اللي فاتت للقراءة بس'; end if;
  if tk.done_at is not null then raise exception 'INVALID_INPUT: المهمة المنجزة مبتتمسحش، اتراجع عن "تم" الأول'; end if;
  delete from public.room_daily_tasks where id = tk.id;
  return public._rooms_daily_mine(tk.room_id);
end;
$$;

-- "تم" أو التراجع عنه (لو علّمتها بالغلط)
create or replace function public.room_daily_set_done(p_task_id uuid, p_done boolean)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tk public.room_daily_tasks%rowtype;
begin
  select * into tk from public.room_daily_tasks where id = p_task_id and user_id = uid;
  if not found then raise exception 'NOT_ALLOWED: المهمة مش موجودة'; end if;
  perform public._rooms_member_guard(tk.room_id, 'tasks');
  if tk.day <> public._rooms_cairo_today() then raise exception 'NOT_ALLOWED: مهام الأيام اللي فاتت للقراءة بس'; end if;
  update public.room_daily_tasks
  set done_at = case when coalesce(p_done, false) then coalesce(done_at, now()) else null end
  where id = tk.id;
  return public._rooms_daily_mine(tk.room_id);
end;
$$;

-- ---------- ٥) الترتيب ----------
-- بالمنجز (وعند التعادل بنسبة الإنجاز). الأرقام بس: عناوين المهام خاصة بصاحبها.
create or replace function public.room_daily_leaderboard(p_room_id uuid, p_period text default 'today')
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := public._rooms_cairo_today();
  from_day date;
  lim int := public._rooms_study_cfg('board_limit', 50);
  my_rank int; my_done int; my_total int;
begin
  perform public._rooms_require('tasks');
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  if p_period not in ('today', 'week') then raise exception 'INVALID_INPUT: الفترة مش صحيحة'; end if;
  from_day := case p_period when 'today' then today else today - 6 end;

  select q.rk, q.done, q.total into my_rank, my_done, my_total from (
    select a.user_id, a.done, a.total, (rank() over (order by a.done desc, a.done::numeric / a.total desc))::int as rk
    from (select t.user_id, count(*) filter (where t.done_at is not null)::int as done, count(*)::int as total
          from public.room_daily_tasks t
          where t.room_id = p_room_id and t.day >= from_day
          group by t.user_id) a
    join public.room_members m on m.room_id = p_room_id and m.user_id = a.user_id and m.status = 'active') q
  where q.user_id = uid;

  return jsonb_build_object(
    'period', p_period, 'my_rank', my_rank, 'my_done', coalesce(my_done, 0), 'my_total', coalesce(my_total, 0),
    'board', coalesce((
      select jsonb_agg(jsonb_build_object(
               'rank', b.rk, 'done', b.done, 'total', b.total, 'is_me', b.user_id = uid,
               'identity', public._room_identity(b.user_id)) order by b.rk, b.joined_at)
      from (
        select a.user_id, a.done, a.total, m.joined_at,
               (rank() over (order by a.done desc, a.done::numeric / a.total desc))::int as rk
        from (select t.user_id, count(*) filter (where t.done_at is not null)::int as done, count(*)::int as total
              from public.room_daily_tasks t
              where t.room_id = p_room_id and t.day >= from_day
              group by t.user_id) a
        join public.room_members m on m.room_id = p_room_id and m.user_id = a.user_id and m.status = 'active'
        order by a.done desc, a.done::numeric / a.total desc, m.joined_at
        limit lim) b), '[]'::jsonb));
end;
$$;

-- صاحب الغرفة/الأدمن: عدد المهام اليومي (الجديد بيسري من النهاردة، والمهام الموجودة بتفضل)
create or replace function public.room_set_daily_count(p_room_id uuid, p_count int)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public._rooms_manage_guard(p_room_id);
  if p_count is null or p_count not between 1 and 12 then
    raise exception 'INVALID_INPUT: عدد المهام اليومي من ١ لـ ١٢';
  end if;
  update public.rooms set daily_tasks_count = p_count where id = p_room_id;
end;
$$;

-- التنظيف الدوري (نفس دالة v8 + المهام القديمة)
create or replace function public.rooms_purge_study()
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  delete from public.room_study_daily where day < public._rooms_cairo_today() - 120;
  delete from public.room_study_sessions where starts_at < now() - interval '90 days';
  delete from public.room_profile_reports where status = 'closed' and closed_at < now() - interval '180 days';
  delete from public.room_daily_tasks where day < public._rooms_cairo_today() - 120;
end;
$$;

-- ---------- ٦) الصلاحيات ----------
revoke all on function public._rooms_member_guard(uuid, text) from public, anon, authenticated;
revoke all on function public._rooms_daily_mine(uuid) from public, anon, authenticated;
revoke all on function public.rooms_purge_study() from public, anon, authenticated;
revoke all on function public.room_daily_my(uuid) from public, anon;
revoke all on function public.room_daily_add(uuid, text) from public, anon;
revoke all on function public.room_daily_rename(uuid, text) from public, anon;
revoke all on function public.room_daily_delete(uuid) from public, anon;
revoke all on function public.room_daily_set_done(uuid, boolean) from public, anon;
revoke all on function public.room_daily_leaderboard(uuid, text) from public, anon;
revoke all on function public.room_set_daily_count(uuid, int) from public, anon;
grant execute on function public.room_daily_my(uuid) to authenticated;
grant execute on function public.room_daily_add(uuid, text) to authenticated;
grant execute on function public.room_daily_rename(uuid, text) to authenticated;
grant execute on function public.room_daily_delete(uuid) to authenticated;
grant execute on function public.room_daily_set_done(uuid, boolean) to authenticated;
grant execute on function public.room_daily_leaderboard(uuid, text) to authenticated;
grant execute on function public.room_set_daily_count(uuid, int) to authenticated;
