-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ٧: صفحة "النهاردة" والحضور اليومي ونشاط الغرف
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v6. إعادة تشغيله آمنة.
--
-- الفكرة: الغرفة تمشي لوحدها من غير ما صاحب الغرفة أو الأدمن يحرّكها.
--   - "النهاردة": اللي شغال دلوقتي، مهامي، الإعلان المثبّت، ومين ذاكر النهاردة.
--   - الحضور اليومي: علامة ✓ بس (من غير أرقام ولا ترتيب)، ومن بيانات المذاكرة الموجودة أصلًا،
--     وكل طالب يقدر يخفي حضوره في أي وقت.
--   - سلسلة الغرفة: كام يوم ورا بعض كان فيه مذاكرة من أكتر من عضو.
-- ============================================

-- ---------- ١) إعدادات وأعمدة ----------
insert into public.app_settings (key, value)
select 'rooms_presence', '{"enabled": true, "min_minutes": 10, "group_day_min_members": 2}'::jsonb
where not exists (select 1 from public.app_settings where key = 'rooms_presence');

-- إظهار حضوري للأعضاء التانيين (افتراضي: ظاهر، وقابل للإخفاء في أي وقت)
alter table public.room_members add column if not exists show_presence boolean not null default true;

create or replace function public.room_set_presence(p_room_id uuid, p_show boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require('all');
  update public.room_members set show_presence = coalesce(p_show, true)
  where room_id = p_room_id and user_id = auth.uid() and status in ('active', 'awaiting_payment');
  if not found then raise exception 'NOT_ALLOWED: انت مش عضو في الغرفة دي'; end if;
end;
$$;

-- ---------- ٢) صفحة "النهاردة" في الغرفة (استدعاء واحد) ----------
-- الحدث "شغّال دلوقتي": بدأ ولسه ماخلصش (ولو من غير وقت نهاية بنعتبره ساعة).
create or replace function public.room_today(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'Africa/Cairo')::date;
  min_min int := public._rooms_limit_from('rooms_presence', 'min_minutes', 10);
  grp_min int := public._rooms_limit_from('rooms_presence', 'group_day_min_members', 2);
  pres_on boolean := coalesce((select (value ->> 'enabled')::boolean from public.app_settings where key = 'rooms_presence'), true);
  streak int := 0;
  d date;
  n int;
  focus public.room_focus_sessions%rowtype;
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;

  -- سلسلة الغرفة: أيام ورا بعض فيها مذاكرة من grp_min عضو على الأقل. النهاردة لو لسه ماكملش مبيكسرش السلسلة.
  if pres_on then
    d := today;
    loop
      select count(*) into n from public.room_study_days sd
      join public.room_members m on m.user_id = sd.user_id and m.room_id = p_room_id and m.status = 'active'
      where sd.day = d and sd.minutes >= min_min;
      if n >= grp_min then
        streak := streak + 1;
        d := d - 1;
      elsif d = today then
        d := d - 1;
      else
        exit;
      end if;
      exit when streak >= 365 or d < today - 400;
    end loop;
  end if;

  select * into focus from public.room_focus_sessions
  where room_id = p_room_id and now() < starts_at + make_interval(mins => focus_minutes + break_minutes)
  order by starts_at desc limit 1;

  return jsonb_build_object(
    'server_now', now(),
    'ongoing_event', (select jsonb_build_object('id', e.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at, 'ends_at', e.ends_at)
                      from public.room_events e
                      where e.room_id = p_room_id and e.starts_at <= now() and now() < coalesce(e.ends_at, e.starts_at + interval '1 hour')
                      order by e.starts_at desc limit 1),
    'next_event', (select jsonb_build_object('id', e.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at)
                   from public.room_events e where e.room_id = p_room_id and e.starts_at > now()
                   order by e.starts_at limit 1),
    'focus', case when focus.id is null then null else public._rooms_focus_json(focus) end,
    'my_open_tasks', (select count(*) from public.room_tasks t
                      left join public.room_task_assignees a on a.task_id = t.id and a.user_id = uid
                      where t.room_id = p_room_id and (t.for_all or a.user_id is not null) and coalesce(a.status, 'not_started') <> 'done'),
    'my_tasks', coalesce((
      select jsonb_agg(s.x order by s.due_at nulls last, s.created_at desc)
      from (
        select t.due_at, t.created_at,
               jsonb_build_object('id', t.id, 'title', t.title, 'subject', t.subject, 'priority', t.priority, 'due_at', t.due_at,
                                  'my_status', coalesce(a.status, 'not_started')) as x
        from public.room_tasks t
        left join public.room_task_assignees a on a.task_id = t.id and a.user_id = uid
        where t.room_id = p_room_id and (t.for_all or a.user_id is not null) and coalesce(a.status, 'not_started') <> 'done'
        order by t.due_at nulls last, t.created_at desc
        limit 5
      ) s), '[]'::jsonb),
    'pinned', (select jsonb_build_object('id', m.id, 'body', m.body, 'author_name', (select p.name from public.profiles p where p.id = m.author_id))
               from public.room_messages m
               where m.room_id = p_room_id and m.is_pinned and m.hidden_at is null and m.deleted_at is null
               order by m.id desc limit 1),
    'presence_enabled', pres_on,
    'members_count', (select count(*) from public.room_members where room_id = p_room_id and status = 'active'),
    'me_studied', exists (select 1 from public.room_study_days where user_id = uid and day = today and minutes >= min_min),
    'show_presence_me', coalesce((select show_presence from public.room_members where room_id = p_room_id and user_id = uid), true),
    -- مين ذاكر النهاردة: أسامي بس بترتيب أبجدي (مفيش دقايق ولا ترتيب)، ومن مخفيين حضورهم مش بيظهروا
    'studied_today', case when not pres_on then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', p.name) order by p.name)
      from public.room_members m
      join public.profiles p on p.id = m.user_id
      join public.room_study_days sd on sd.user_id = m.user_id and sd.day = today and sd.minutes >= min_min
      where m.room_id = p_room_id and m.status = 'active' and m.show_presence), '[]'::jsonb) end,
    'group_streak', streak
  );
end;
$$;

-- ---------- ٣) نشاط كل غرفة (لقايمة "غرفي") في استدعاء واحد ----------
create or replace function public.my_rooms_activity()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := (now() at time zone 'Africa/Cairo')::date;
  min_min int := public._rooms_limit_from('rooms_presence', 'min_minutes', 10);
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'room_id', r.id,
      'my_open_tasks', (select count(*) from public.room_tasks t
                        left join public.room_task_assignees a on a.task_id = t.id and a.user_id = uid
                        where t.room_id = r.id and (t.for_all or a.user_id is not null) and coalesce(a.status, 'not_started') <> 'done'),
      'new_count', case when coalesce(m.last_seen_at, m.joined_at) is null then 0 else
                   (select count(*) from public.room_tasks where room_id = r.id and created_at > coalesce(m.last_seen_at, m.joined_at))
                   + (select count(*) from public.room_events where room_id = r.id and created_at > coalesce(m.last_seen_at, m.joined_at))
                   + (select count(*) from public.room_messages where room_id = r.id and kind = 'announcement' and hidden_at is null and deleted_at is null and created_at > coalesce(m.last_seen_at, m.joined_at)) end,
      'focus_live', exists (select 1 from public.room_focus_sessions f
                            where f.room_id = r.id and now() < f.starts_at + make_interval(mins => f.focus_minutes + f.break_minutes)),
      'ongoing_event', exists (select 1 from public.room_events e
                               where e.room_id = r.id and e.starts_at <= now() and now() < coalesce(e.ends_at, e.starts_at + interval '1 hour')),
      'next_event_title', (select e.title from public.room_events e where e.room_id = r.id and e.starts_at > now() order by e.starts_at limit 1),
      'next_event_at', (select e.starts_at from public.room_events e where e.room_id = r.id and e.starts_at > now() order by e.starts_at limit 1),
      'studied_today', (select count(*) from public.room_members mm
                        join public.room_study_days sd on sd.user_id = mm.user_id and sd.day = today and sd.minutes >= min_min
                        where mm.room_id = r.id and mm.status = 'active')
    ))
    from public.room_members m
    join public.rooms r on r.id = m.room_id
    where m.user_id = uid and m.status in ('active', 'awaiting_payment')
      and r.status in ('forming', 'active', 'grace')
      and not public._rooms_sanctioned(uid, r.id, array['suspend'])
  ), '[]'::jsonb);
end;
$$;

-- ---------- ٤) الصلاحيات ----------
revoke all on function public.room_set_presence(uuid, boolean) from public, anon;
revoke all on function public.room_today(uuid) from public, anon;
revoke all on function public.my_rooms_activity() from public, anon;
grant execute on function public.room_set_presence(uuid, boolean) to authenticated;
grant execute on function public.room_today(uuid) to authenticated;
grant execute on function public.my_rooms_activity() to authenticated;
