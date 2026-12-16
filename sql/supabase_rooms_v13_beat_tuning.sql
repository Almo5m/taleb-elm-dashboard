-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ١٣: ضبط تكرار النبضات من الإعدادات (لتقليل الطلبات والـlogs)
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v12. إعادة تشغيله آمنة.
--
-- كل طالب جوه جلسة بيبعت نبضة كل دقيقة، وكل طلب بيتسجل في logs السيرفر (الخطة المجانية فيها ١ جيجا logs في الشهر).
-- دلوقتي تكرار النبضات (beat_seconds) بيتحدد من الإعدادات، والتطبيق بيقراه من السيرفر، فتقدر تقلل الطلبات من غير تحديث للتطبيق:
--   update public.app_settings set value = value || '{"beat_seconds":120,"beat_max_gap_seconds":270,"recent_seconds":270}'::jsonb where key = 'rooms_study';
-- (الثلاثة لازم يتغيّروا مع بعض: الفجوة المسموحة والـ"شغال دلوقتي" لازم يكونوا أكبر من فترة النبضة.)
-- ============================================

update public.app_settings
set value = value || jsonb_build_object('beat_seconds', 60)
where key = 'rooms_study' and not (value ? 'beat_seconds');

create or replace function public.room_study_state(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
  s public.room_study_sessions%rowtype;
  l public.room_study_sessions%rowtype;
  recent int := public._rooms_study_cfg('recent_seconds', 150);
  lim int := public._rooms_study_cfg('board_limit', 50);
  me public.room_study_participants%rowtype;
  today date := public._rooms_cairo_today();
  my_rank int;
begin
  perform public._rooms_require('study');
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  select * into r from public.rooms where id = p_room_id;
  s := public._rooms_study_live(p_room_id);
  if s.id is not null then
    select * into me from public.room_study_participants where session_id = s.id and user_id = uid;
    select rk into my_rank from (
      select p.user_id, rank() over (order by p.seconds desc) as rk
      from public.room_study_participants p
      join public.room_members m on m.room_id = p.room_id and m.user_id = p.user_id and m.status = 'active'
      where p.session_id = s.id) q where q.user_id = uid;
  else
    -- آخر جلسة خلصت في آخر ٢٤ ساعة (للعرض: "الترتيب النهائي")
    select * into l from public.room_study_sessions
    where room_id = p_room_id and starts_at > now() - interval '1 day'
    order by starts_at desc limit 1;
  end if;
  return jsonb_build_object(
    'server_now', now(),
    'beat_seconds', public._rooms_study_cfg('beat_seconds', 60),
    'room_max_minutes', r.session_max_minutes,
    'can_manage', (r.owner_id = uid or public.is_admin()),
    'session', case when s.id is null then null else jsonb_build_object(
        'id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'max_minutes', s.max_minutes,
        'started_by_name', (select public._room_identity(s.started_by) ->> 'name'),
        'live_count', (select count(*) from public.room_study_participants p
                       join public.room_members m on m.room_id = p.room_id and m.user_id = p.user_id and m.status = 'active'
                       where p.session_id = s.id and p.in_session and p.last_beat_at > now() - make_interval(secs => recent)),
        'participants', (select count(*) from public.room_study_participants where session_id = s.id),
        'i_in', coalesce(me.in_session, false),
        'i_joined', me.id is not null,
        'my_seconds', coalesce(me.seconds, 0),
        'my_rank', my_rank) end,
    'board', case when s.id is not null then public._rooms_study_board(s.id, lim) else '[]'::jsonb end,
    'last', case when l.id is null then null else jsonb_build_object(
        'id', l.id, 'starts_at', l.starts_at, 'ends_at', least(l.ends_at, coalesce(l.ended_at, l.ends_at)),
        'board', public._rooms_study_board(l.id, 10)) end,
    'my_today_seconds', coalesce((select seconds from public.room_study_daily where room_id = p_room_id and user_id = uid and day = today), 0)
  );
end;
$$;

revoke all on function public.room_study_state(uuid) from public, anon;
grant execute on function public.room_study_state(uuid) to authenticated;
