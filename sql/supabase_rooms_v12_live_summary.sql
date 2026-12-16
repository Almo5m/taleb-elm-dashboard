-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ١٢: ملخص "لايف" لقايمة الغرف
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v11. إعادة تشغيله آمنة.
--
-- قايمة الغرف الجديدة بتعرض لكل غرفة: كام واحد بيذاكر دلوقتي، وهل فيه جلسة شغالة، وكام دقيقة ذاكرتها النهاردة،
-- ومعاها سلسلة أيامك. ده رقمين لكل غرفة بس (مفيش أسماء ولا هويات)، ومن بيانات السيرفر الموثوقة.
-- ============================================

-- سلسلة الأيام (أيام متتالية بمذاكرة >= الحد، بتنتهي النهاردة أو امبارح). كانت مكتوبة جوه my_room_stats، اتفصلت عشان تتشارك.
create or replace function public._rooms_streak_days(p_user_id uuid)
returns int
language plpgsql stable security definer
set search_path = public
as $$
declare
  today date := public._rooms_cairo_today();
  need int := public._rooms_award_cfg('streak_day_minutes', 10) * 60;
  d date := today;
  n int := 0;
begin
  if coalesce((select sum(seconds) from public.room_study_daily where user_id = p_user_id and day = d), 0) < need then d := today - 1; end if;
  while coalesce((select sum(seconds) from public.room_study_daily where user_id = p_user_id and day = d), 0) >= need loop
    n := n + 1; d := d - 1;
    exit when n >= 400;
  end loop;
  return n;
end;
$$;

-- نفس my_room_stats بتاع v11 لكن بيستخدم الدالة المشتركة للسلسلة (السلوك واحد، واختباراته القديمة لسه شغالة)
create or replace function public.my_room_stats()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  study bigint; tasks int; awards int; r record;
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
  return jsonb_build_object('study_seconds', study, 'tasks_done', tasks, 'streak_days', public._rooms_streak_days(uid), 'awards_count', awards);
end;
$$;

-- ملخص غرفي: لكل غرفة أنا عضو فيها
create or replace function public.my_rooms_live()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  recent int := public._rooms_study_cfg('recent_seconds', 150);
  today date := public._rooms_cairo_today();
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  return jsonb_build_object(
    'streak_days', public._rooms_streak_days(uid),
    'today_seconds', coalesce((select sum(seconds) from public.room_study_daily where user_id = uid and day = today), 0),
    'rooms', coalesce((
      select jsonb_agg(jsonb_build_object(
        'room_id', x.room_id,
        'has_session', x.live_id is not null,
        'live_count', case when x.live_id is null then 0 else (
            select count(*) from public.room_study_participants p
            join public.room_members pm on pm.room_id = p.room_id and pm.user_id = p.user_id and pm.status = 'active'
            where p.session_id = x.live_id and p.in_session and p.last_beat_at > now() - make_interval(secs => recent)) end,
        'my_today_seconds', coalesce((select sum(d.seconds) from public.room_study_daily d where d.room_id = x.room_id and d.user_id = uid and d.day = today), 0)))
      from (select m.room_id, (public._rooms_study_live(m.room_id)).id as live_id
            from public.room_members m join public.rooms r on r.id = m.room_id
            where m.user_id = uid and m.status = 'active' and r.status in ('active', 'grace')) x), '[]'::jsonb));
end;
$$;

revoke all on function public._rooms_streak_days(uuid) from public, anon, authenticated;
revoke all on function public.my_room_stats() from public, anon;
revoke all on function public.my_rooms_live() from public, anon;
grant execute on function public.my_room_stats() to authenticated;
grant execute on function public.my_rooms_live() to authenticated;
