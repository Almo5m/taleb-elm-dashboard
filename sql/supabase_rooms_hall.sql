-- ============================================
-- طالب علم — غرف المذاكرة: الصالة المفتوحة (بدل الجلسة اللي الطالب بيبدّيها)
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v15. إعادة تشغيله آمنة.
-- (اسمه من غير رقم نسخة عن قصد، عشان ما يتعارضش مع أي سكريبت تاني بيتضاف بالتوازي.)
--
-- الفكرة:
--   - الصالة مفتوحة دايمًا. الطالب بيدوس «ادخل الصالة» (room_hall_enter): لو فيه جلسة شغالة بيدخلها،
--     ولو مفيش السيرفر بيفتح جلسة جديدة بمدة «الفترة المتواصلة». الطالب مبيختارش مدة ومبيبدّيش جلسة.
--   - لما الفترة تخلص التطبيق بيسأله «لسه بتذاكر؟» وبيدخل تاني بضغطة (جلسة جديدة).
--   - الترتيب على وقت المذاكرة المتراكم: النهاردة / الأسبوع / الشهر (من room_study_daily).
--   - القواعد بتتضبط من لوحة التحكم مرة واحدة (admin_get_hall_rules / admin_set_hall_rules).
--   - مفيش تغيير في جداول الجلسات ولا في الدفع. التعديلات على دوال المحرك: accrue (حد يومي)،
--     beat (حقل capped)، leaderboard (فترة الشهر).
-- ============================================

-- ---------- ١) القواعد الافتراضية (بتتضاف بس لو مش موجودة، ومبتغيّرش قيمة اتضبطت قبل كده) ----------
update public.app_settings
set value = value || jsonb_build_object(
      'hall_block_minutes', coalesce(value -> 'hall_block_minutes', to_jsonb(120)),
      'hall_daily_cap_minutes', coalesce(value -> 'hall_daily_cap_minutes', to_jsonb(720)),
      'hall_max_sessions_per_day', coalesce(value -> 'hall_max_sessions_per_day', to_jsonb(48)))
where key = 'rooms_study';

-- قفل الصالة على غرفة معينة من لوحة التحكم
alter table public.rooms add column if not exists hall_enabled boolean not null default true;

-- ---------- ٢) الحد اليومي: السيرفر بيوقّف حساب الوقت لما الطالب يوصل للحد في الغرفة دي النهاردة ----------
create or replace function public._rooms_study_accrue(p_session_id uuid, p_user_id uuid)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_study_sessions%rowtype;
  p public.room_study_participants%rowtype;
  gap int := public._rooms_study_cfg('beat_max_gap_seconds', 150);
  cap_s int := public._rooms_study_cfg('hall_daily_cap_minutes', 720) * 60;
  used_s int;
  eff timestamptz;
  delta numeric;
  add_s int := 0;
begin
  select * into s from public.room_study_sessions where id = p_session_id;
  select * into p from public.room_study_participants where session_id = p_session_id and user_id = p_user_id for update;
  if s.id is null or p.id is null or not p.in_session then return 0; end if;
  eff := least(now(), s.ends_at, coalesce(s.ended_at, now()));
  delta := extract(epoch from (eff - p.last_beat_at));
  if delta > 0 and delta <= gap then add_s := floor(delta)::int; end if;
  if add_s > 0 then
    select coalesce(sum(d.seconds), 0)::int into used_s from public.room_study_daily d
    where d.room_id = s.room_id and d.user_id = p_user_id and d.day = public._rooms_cairo_today();
    add_s := least(add_s, greatest(cap_s - used_s, 0));
  end if;
  update public.room_study_participants
  set seconds = seconds + add_s,
      last_beat_at = case when add_s > 0 then last_beat_at + make_interval(secs => add_s) else now() end
  where id = p.id;
  if add_s > 0 then
    insert into public.room_study_daily (room_id, user_id, day, seconds)
    values (s.room_id, p_user_id, public._rooms_cairo_today(), add_s)
    on conflict (room_id, user_id, day) do update set seconds = public.room_study_daily.seconds + excluded.seconds;
  end if;
  return add_s;
end;
$$;

-- النبضة: نفس v14 + حقل capped (الطالب وصل للحد اليومي فالوقت وقف)
create or replace function public.room_study_beat(p_session_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  s public.room_study_sessions%rowtype;
  added int;
  secs int;
  used_s int;
begin
  select * into s from public.room_study_sessions where id = p_session_id;
  if not found then raise exception 'INVALID_INPUT: الجلسة مش موجودة'; end if;
  perform public._rooms_study_guard(s.room_id);
  if not exists (select 1 from public.room_study_participants where session_id = s.id and user_id = uid and in_session) then
    raise exception 'NOT_ALLOWED: انت مش داخل الجلسة دي';
  end if;
  added := public._rooms_study_accrue(s.id, uid);
  select seconds into secs from public.room_study_participants where session_id = s.id and user_id = uid;
  select coalesce(sum(d.seconds), 0)::int into used_s from public.room_study_daily d
  where d.room_id = s.room_id and d.user_id = uid and d.day = public._rooms_cairo_today();
  return jsonb_build_object('added', added, 'my_seconds', secs,
    'over', (s.ended_at is not null or now() >= s.ends_at), 'server_now', now(),
    'capped', used_s >= public._rooms_study_cfg('hall_daily_cap_minutes', 720) * 60,
    'pulse', public._rooms_study_pulse(s.id));
end;
$$;

-- ---------- ٣) ادخل الصالة: دخول لجلسة شغالة أو فتح جلسة جديدة (بقواعد السيرفر) ----------
create or replace function public.room_hall_enter(p_room_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
  live public.room_study_sessions%rowtype;
  s public.room_study_sessions%rowtype;
  block_m int;
  used_s int;
  cap_m int := public._rooms_study_cfg('hall_daily_cap_minutes', 720);
begin
  perform public._rooms_study_guard(p_room_id);
  -- قفل خفيف عشان اتنين مايفتحوش جلسة في نفس اللحظة
  perform pg_advisory_xact_lock(hashtext('room_study:' || p_room_id::text));
  select * into r from public.rooms where id = p_room_id;
  if not r.hall_enabled then
    raise exception 'NOT_ALLOWED: الصالة مقفولة في الغرفة دي دلوقتي';
  end if;
  select coalesce(sum(d.seconds), 0)::int into used_s from public.room_study_daily d
  where d.room_id = p_room_id and d.user_id = uid and d.day = public._rooms_cairo_today();
  if used_s >= cap_m * 60 then
    raise exception 'RATE_LIMIT: وصلت للحد اليومي للمذاكرة في الغرفة دي (% ساعة). ارتاح وارجع بكرة', round(cap_m / 60.0, 1);
  end if;

  live := public._rooms_study_live(p_room_id);
  if live.id is null then
    if (select count(*) from public.room_study_sessions where room_id = p_room_id and starts_at > now() - interval '1 day')
       >= public._rooms_study_cfg('hall_max_sessions_per_day', 48) then
      raise exception 'RATE_LIMIT: الصالة اتفتحت كتير النهاردة، جرّب كمان شوية';
    end if;
    block_m := least(greatest(public._rooms_study_cfg('hall_block_minutes', 120), 30), 960);
    insert into public.room_study_sessions (room_id, started_by, max_minutes, ends_at)
    values (p_room_id, uid, block_m, now() + make_interval(mins => block_m))
    returning * into s;
  else
    s := live;
  end if;
  insert into public.room_study_participants (session_id, room_id, user_id) values (s.id, p_room_id, uid)
  on conflict (session_id, user_id) do update set in_session = true, last_beat_at = now();
  return public.room_study_state(p_room_id);
end;
$$;

-- ---------- ٤) ترتيب الغرفة: النهاردة / آخر ٧ أيام / الشهر (الشهر الميلادي بتوقيت القاهرة) ----------
create or replace function public.room_study_leaderboard(p_room_id uuid, p_period text default 'today')
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := public._rooms_cairo_today();
  from_day date;
  lim int := public._rooms_study_cfg('board_limit', 50);
  recent int := public._rooms_study_cfg('recent_seconds', 150);
  live_id uuid := (public._rooms_study_live(p_room_id)).id;
  my_rank int; my_secs int;
begin
  perform public._rooms_require('study');
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  if p_period not in ('today', 'week', 'month') then raise exception 'INVALID_INPUT: الفترة مش صحيحة'; end if;
  from_day := case p_period
                when 'today' then today
                when 'week' then today - 6
                else date_trunc('month', today)::date end;
  select t.rk, t.seconds into my_rank, my_secs from (
    select d.user_id, d.total::int as seconds, (rank() over (order by d.total desc))::int as rk
    from (select user_id, sum(seconds) as total from public.room_study_daily
          where room_id = p_room_id and day >= from_day group by user_id having sum(seconds) > 0) d
    join public.room_members m on m.room_id = p_room_id and m.user_id = d.user_id and m.status = 'active') t
  where t.user_id = uid;
  return jsonb_build_object(
    'period', p_period, 'my_rank', my_rank, 'my_seconds', coalesce(my_secs, 0),
    'board', coalesce((
      select jsonb_agg(jsonb_build_object(
               'rank', t.rk, 'seconds', t.seconds, 'is_me', t.user_id = uid,
               'live', exists (select 1 from public.room_study_participants p
                               where p.session_id = live_id and p.user_id = t.user_id and p.in_session
                                 and p.last_beat_at > now() - make_interval(secs => recent)),
               'identity', public._room_identity(t.user_id)) order by t.rk, t.joined_at)
      from (
        select d.user_id, d.total::int as seconds, (rank() over (order by d.total desc))::int as rk, m.joined_at
        from (select user_id, sum(seconds) as total from public.room_study_daily
              where room_id = p_room_id and day >= from_day group by user_id having sum(seconds) > 0) d
        join public.room_members m on m.room_id = p_room_id and m.user_id = d.user_id and m.status = 'active'
        order by d.total desc, m.joined_at
        limit lim) t), '[]'::jsonb));
end;
$$;

-- ---------- ٥) لوحة التحكم: القواعد + قفل الصالة على غرفة ----------
create or replace function public.admin_get_hall_rules()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  return jsonb_build_object(
    'block_minutes', public._rooms_study_cfg('hall_block_minutes', 120),
    'daily_cap_minutes', public._rooms_study_cfg('hall_daily_cap_minutes', 720),
    'max_sessions_per_day', public._rooms_study_cfg('hall_max_sessions_per_day', 48));
end;
$$;

create or replace function public.admin_set_hall_rules(p_block_minutes int, p_daily_cap_minutes int)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  if p_block_minutes is null or p_block_minutes < 30 or p_block_minutes > 480 then
    raise exception 'INVALID_INPUT: الفترة المتواصلة لازم تكون بين 30 و480 دقيقة';
  end if;
  if p_daily_cap_minutes is null or p_daily_cap_minutes < 60 or p_daily_cap_minutes > 960 then
    raise exception 'INVALID_INPUT: الحد اليومي لازم يكون بين 60 و960 دقيقة';
  end if;
  if p_daily_cap_minutes < p_block_minutes then
    raise exception 'INVALID_INPUT: الحد اليومي لازم يكون أكبر من الفترة المتواصلة أو يساويها';
  end if;
  update public.app_settings
  set value = value || jsonb_build_object('hall_block_minutes', p_block_minutes, 'hall_daily_cap_minutes', p_daily_cap_minutes)
  where key = 'rooms_study';
  if not found then raise exception 'INVALID_INPUT: إعدادات المذاكرة مش موجودة (شغّل v8 الأول)'; end if;
  return public.admin_get_hall_rules();
end;
$$;

create or replace function public.admin_set_room_hall(p_room_id uuid, p_enabled boolean)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  update public.rooms set hall_enabled = coalesce(p_enabled, true) where id = p_room_id;
  if not found then raise exception 'INVALID_INPUT: الغرفة مش موجودة'; end if;
  -- القفل بيوقّف الجلسة الشغالة كمان (الطالب في التطبيق بيشوفها خلصت ولما يحاول يدخل يلاقيها مقفولة)
  if not coalesce(p_enabled, true) then
    update public.room_study_sessions set ended_at = now() where room_id = p_room_id and ended_at is null;
  end if;
end;
$$;

-- حماية في السيرفر: القفل ميتخطّاش بالدوال القديمة (room_study_start / room_study_join) ولا بأي عميل معدّل
create or replace function public._rooms_hall_closed_guard()
returns trigger
language plpgsql security definer
set search_path = public
as $$
begin
  if new.in_session and exists (select 1 from public.rooms r where r.id = new.room_id and not r.hall_enabled) then
    raise exception 'NOT_ALLOWED: الصالة مقفولة في الغرفة دي دلوقتي';
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_hall_closed_guard on public.room_study_participants;
create trigger rooms_hall_closed_guard
  before insert or update of in_session on public.room_study_participants
  for each row execute function public._rooms_hall_closed_guard();
revoke all on function public._rooms_hall_closed_guard() from public, anon, authenticated;

-- ---------- ٦) الصلاحيات (نفس نمط v8: مقفولة عن anon) ----------
revoke all on function public.room_hall_enter(uuid) from public, anon;
revoke all on function public.admin_get_hall_rules() from public, anon;
revoke all on function public.admin_set_hall_rules(int, int) from public, anon;
revoke all on function public.admin_set_room_hall(uuid, boolean) from public, anon;

grant execute on function public.room_hall_enter(uuid) to authenticated;
grant execute on function public.admin_get_hall_rules() to authenticated;
grant execute on function public.admin_set_hall_rules(int, int) to authenticated;
grant execute on function public.admin_set_room_hall(uuid, boolean) to authenticated;
