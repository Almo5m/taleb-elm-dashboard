-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ١٤: صالة المذاكرة (تجربة شبه ديسكورد)
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v13. إعادة تشغيله آمنة.
--
-- الفكرة: لما الطالب يفتح الجلسة يشوف زمايله كلهم (اللي بيذاكر دلوقتي، واللي خرج، واللي لسه مدخلش) وترتيبهم لحظيًا.
-- عشان نوفّر النقل (الخطة المجانية فيها ٥ جيجا): الهوية (الاسم والصورة) بتتبعت مرة واحدة مع حالة الجلسة،
-- وبعد كده كل نبضة (كل دقيقة) بترجّع "نبض" صغير بس: [{k, s, st}] = مفتاح العضو، ثواني مذاكرته، وحالته (live/away).
--   k = مفتاح معتّم ثابت للعضو في الغرفة (مش user_id) بيربط النبض بالهوية اللي التطبيق شايلها.
-- ============================================

create or replace function public._rooms_member_key(p_room_id uuid, p_user_id uuid)
returns text
language sql immutable
as $$ select md5(p_room_id::text || ':' || p_user_id::text) $$;

create or replace function public._rooms_study_board(p_session_id uuid, p_limit int)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  recent int := public._rooms_study_cfg('recent_seconds', 150);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'ref', t.id, 'k', public._rooms_member_key(t.room_id, t.user_id), 'rank', t.rk, 'seconds', t.seconds, 'is_me', t.user_id = uid,
             'live', t.live, 'state', case when t.live then 'live' else 'away' end,
             'identity', public._room_identity(t.user_id)) order by t.rk, t.joined_at)
    from (
      select p.id, p.room_id, p.user_id, p.seconds, p.joined_at,
             rank() over (order by p.seconds desc) as rk,
             (p.in_session and p.last_beat_at > now() - make_interval(secs => recent)
              and exists (select 1 from public.room_study_sessions s2 where s2.id = p.session_id and s2.ended_at is null and now() < s2.ends_at)) as live
      from public.room_study_participants p
      join public.room_members m on m.room_id = p.room_id and m.user_id = p.user_id and m.status = 'active'
      where p.session_id = p_session_id
      order by p.seconds desc, p.joined_at
      limit greatest(p_limit, 1)
    ) t), '[]'::jsonb);
end;
$$;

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
    'absent', case when s.id is null then '[]'::jsonb else coalesce((
        select jsonb_agg(jsonb_build_object('k', public._rooms_member_key(m.room_id, m.user_id), 'is_me', m.user_id = uid,
                                           'identity', public._room_identity(m.user_id)) order by m.joined_at)
        from (select * from public.room_members mm
              where mm.room_id = p_room_id and mm.status = 'active'
                and not exists (select 1 from public.room_study_participants pp where pp.session_id = s.id and pp.user_id = mm.user_id)
              order by mm.joined_at limit 100) m), '[]'::jsonb) end,
    'last', case when l.id is null then null else jsonb_build_object(
        'id', l.id, 'starts_at', l.starts_at, 'ends_at', least(l.ends_at, coalesce(l.ended_at, l.ends_at)),
        'board', public._rooms_study_board(l.id, 10)) end,
    'my_today_seconds', coalesce((select seconds from public.room_study_daily where room_id = p_room_id and user_id = uid and day = today), 0)
  );
end;
$$;

-- نبض الجلسة (مضغوط): كل مشارك فيه الجلسة بمفتاحه وثواني مذاكرته وحالته
create or replace function public._rooms_study_pulse(p_session_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  recent int := public._rooms_study_cfg('recent_seconds', 150);
  lim int := public._rooms_study_cfg('board_limit', 50);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('k', public._rooms_member_key(t.room_id, t.user_id), 's', t.seconds,
                                        'st', case when t.live then 'live' else 'away' end) order by t.seconds desc, t.joined_at)
    from (
      select p.room_id, p.user_id, p.seconds, p.joined_at,
             (p.in_session and p.last_beat_at > now() - make_interval(secs => recent)
              and exists (select 1 from public.room_study_sessions s2 where s2.id = p.session_id and s2.ended_at is null and now() < s2.ends_at)) as live
      from public.room_study_participants p
      join public.room_members m on m.room_id = p.room_id and m.user_id = p.user_id and m.status = 'active'
      where p.session_id = p_session_id
      order by p.seconds desc, p.joined_at
      limit greatest(lim, 1)
    ) t), '[]'::jsonb);
end;
$$;

-- النبضة بترجّع النبض كمان: طلب واحد كل دقيقة بيحسب وقتك ويحدّث شاشتك بترتيب الكل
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
begin
  select * into s from public.room_study_sessions where id = p_session_id;
  if not found then raise exception 'INVALID_INPUT: الجلسة مش موجودة'; end if;
  perform public._rooms_study_guard(s.room_id);
  if not exists (select 1 from public.room_study_participants where session_id = s.id and user_id = uid and in_session) then
    raise exception 'NOT_ALLOWED: انت مش داخل الجلسة دي';
  end if;
  added := public._rooms_study_accrue(s.id, uid);
  select seconds into secs from public.room_study_participants where session_id = s.id and user_id = uid;
  return jsonb_build_object('added', added, 'my_seconds', secs,
    'over', (s.ended_at is not null or now() >= s.ends_at), 'server_now', now(),
    'pulse', public._rooms_study_pulse(s.id));
end;
$$;

-- نبض من غير ما أكون جوه الجلسة (لو بتتفرج): بدون حساب وقت
create or replace function public.room_study_pulse(p_session_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  s public.room_study_sessions%rowtype;
begin
  select * into s from public.room_study_sessions where id = p_session_id;
  if not found then raise exception 'INVALID_INPUT: الجلسة مش موجودة'; end if;
  perform public._rooms_require('study');
  if not (public.is_admin() or public.can_read_room(s.room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return jsonb_build_object('over', (s.ended_at is not null or now() >= s.ends_at), 'server_now', now(),
                            'pulse', public._rooms_study_pulse(s.id));
end;
$$;

revoke all on function public._rooms_member_key(uuid, uuid) from public, anon, authenticated;
revoke all on function public._rooms_study_pulse(uuid) from public, anon, authenticated;
revoke all on function public._rooms_study_board(uuid, int) from public, anon, authenticated;
revoke all on function public.room_study_state(uuid) from public, anon;
revoke all on function public.room_study_beat(uuid) from public, anon;
revoke all on function public.room_study_pulse(uuid) from public, anon;
grant execute on function public.room_study_state(uuid) to authenticated;
grant execute on function public.room_study_beat(uuid) to authenticated;
grant execute on function public.room_study_pulse(uuid) to authenticated;
