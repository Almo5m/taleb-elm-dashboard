-- ============================================
-- طالب علم — غرف المذاكرة، المرحلة ٢: المهام والجدول وملخص الغرفة
-- شغّله مرة واحدة في SQL Editor **بعد** supabase_rooms_v1.sql و supabase_rooms_v1b_catalog.sql.
-- إعادة تشغيله آمنة.
--
-- نفس القواعد: الجداول للقراءة بس، وكل كتابة بدالة security definer بتتحقق من الصلاحية:
--   - صاحب الغرفة (أو الأدمن) بيدير المهام والجدول.
--   - العضو بيحدّث حالة مهمته هو بس.
--   - القراءة للأعضاء بس، وبتتقفل لو الغرفة معلّقة/مقفولة أو الغرف كلها متوقفة.
-- ============================================

-- ---------- ١) أعمدة وحدود ----------
alter table public.room_members add column if not exists last_seen_at timestamptz;

-- نظهر الحدود الجديدة في rooms_limits عشان تتعدّل من اللوحة (من غير ما نكتب فوق قيمك)
update public.app_settings
set value = value
  || case when value ? 'max_tasks_per_room' then '{}'::jsonb else '{"max_tasks_per_room": 200}'::jsonb end
  || case when value ? 'max_events_per_room' then '{}'::jsonb else '{"max_events_per_room": 200}'::jsonb end
where key = 'rooms_limits';

-- ---------- ٢) الجداول ----------
create table if not exists public.room_tasks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 100),
  description text check (description is null or char_length(description) <= 500),
  subject text check (subject is null or char_length(subject) <= 60),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high')),
  due_at timestamptz,
  for_all boolean not null default true,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists room_tasks_room_idx on public.room_tasks (room_id, created_at desc);

-- تقدم كل عضو في كل مهمة. للمهمة "للكل" الصف بيتعمل لما العضو يحدّث حالته.
create table if not exists public.room_task_assignees (
  task_id uuid not null references public.room_tasks on delete cascade,
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  status text not null default 'not_started' check (status in ('not_started', 'in_progress', 'done')),
  done_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (task_id, user_id)
);
create index if not exists room_task_assignees_room_idx on public.room_task_assignees (room_id);

create table if not exists public.room_events (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  kind text not null default 'study' check (kind in ('study', 'deadline', 'exam', 'review', 'other')),
  title text not null check (char_length(btrim(title)) between 2 and 100),
  description text check (description is null or char_length(description) <= 500),
  starts_at timestamptz not null,
  ends_at timestamptz,
  task_id uuid references public.room_tasks on delete set null,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at)
);
create index if not exists room_events_room_idx on public.room_events (room_id, starts_at);

-- ---------- ٣) دوال مساعدة ----------
create or replace function public._rooms_enabled()
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select (value -> 'all' ->> 'enabled')::boolean from public.app_settings where key = 'rooms_control'), false)
$$;

-- هل المستخدم الحالي يقدر يقرا محتوى الغرفة؟ (عضو، والغرفة مش معلّقة/مقفولة، والغرف شغالة)
create or replace function public.can_read_room(p_room_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select public._rooms_enabled() and exists (
    select 1 from public.room_members m
    join public.rooms r on r.id = m.room_id
    where m.room_id = p_room_id and m.user_id = auth.uid()
      and m.status in ('active', 'awaiting_payment')
      and r.status not in ('pending_approval', 'rejected', 'suspended', 'closed')
  )
$$;

-- حارس الإدارة: الغرف شغالة + الغرفة في حالة تسمح بالتعديل + (صاحب الغرفة أو الأدمن)
create or replace function public._rooms_manage_guard(p_room_id uuid)
returns void
language plpgsql stable security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
begin
  perform public._rooms_require('all');
  if auth.uid() is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into r from public.rooms where id = p_room_id;
  if not found then raise exception 'NOT_ALLOWED: الغرفة مش موجودة'; end if;
  if r.status not in ('forming', 'active', 'grace') then
    raise exception 'NOT_ALLOWED: الغرفة دي مش متاحة للتعديل دلوقتي';
  end if;
  if public.is_admin() then return; end if;
  if r.owner_id is distinct from auth.uid()
     or not exists (select 1 from public.room_members
                    where room_id = p_room_id and user_id = auth.uid() and role = 'owner'
                      and status in ('active', 'awaiting_payment')) then
    raise exception 'NOT_ALLOWED: صاحب الغرفة بس هو اللي يقدر يعمل كده';
  end if;
end;
$$;

-- ---------- ٤) RLS: قراءة للأعضاء بس ----------
alter table public.room_tasks enable row level security;
alter table public.room_task_assignees enable row level security;
alter table public.room_events enable row level security;

drop policy if exists "room_tasks_select" on public.room_tasks;
create policy "room_tasks_select" on public.room_tasks for select
  using (public.is_admin() or public.can_read_room(room_id));
drop policy if exists "room_task_assignees_select" on public.room_task_assignees;
create policy "room_task_assignees_select" on public.room_task_assignees for select
  using (public.is_admin() or public.can_read_room(room_id));
drop policy if exists "room_events_select" on public.room_events;
create policy "room_events_select" on public.room_events for select
  using (public.is_admin() or public.can_read_room(room_id));

-- ---------- ٥) المهام ----------
create or replace function public._rooms_check_task_input(
  p_title text, p_description text, p_subject text, p_priority text
) returns void
language plpgsql immutable
as $$
begin
  if char_length(btrim(coalesce(p_title, ''))) not between 2 and 100 then
    raise exception 'INVALID_INPUT: عنوان المهمة لازم يكون من ٢ لـ ١٠٠ حرف';
  end if;
  if p_description is not null and char_length(p_description) > 500 then
    raise exception 'INVALID_INPUT: الوصف أطول من ٥٠٠ حرف';
  end if;
  if p_subject is not null and char_length(p_subject) > 60 then
    raise exception 'INVALID_INPUT: اسم المادة أطول من ٦٠ حرف';
  end if;
  if p_priority not in ('low', 'medium', 'high') then
    raise exception 'INVALID_INPUT: الأولوية غلط';
  end if;
end;
$$;

-- المسؤولين لازم يكونوا أعضاء نشطين في نفس الغرفة
create or replace function public._rooms_set_task_assignees(p_task_id uuid, p_room_id uuid, p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid;
begin
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then
    raise exception 'INVALID_INPUT: اختار عضو واحد على الأقل أو خلّي المهمة للكل';
  end if;
  foreach uid in array p_ids loop
    if not exists (select 1 from public.room_members
                   where room_id = p_room_id and user_id = uid and status = 'active') then
      raise exception 'INVALID_INPUT: واحد من المختارين مش عضو نشط في الغرفة';
    end if;
  end loop;
  delete from public.room_task_assignees where task_id = p_task_id and not (user_id = any (p_ids));
  insert into public.room_task_assignees (task_id, room_id, user_id)
  select p_task_id, p_room_id, x from unnest(p_ids) as x
  on conflict (task_id, user_id) do nothing;
end;
$$;

create or replace function public.room_create_task(
  p_room_id uuid, p_title text, p_description text, p_subject text, p_priority text,
  p_due_at timestamptz, p_for_all boolean, p_assignee_ids uuid[]
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  perform public._rooms_manage_guard(p_room_id);
  perform public._rooms_check_task_input(p_title, p_description, p_subject, p_priority);
  if (select count(*) from public.room_tasks where room_id = p_room_id) >= public._rooms_limit('max_tasks_per_room', 200) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من المهام في الغرفة';
  end if;
  insert into public.room_tasks (room_id, title, description, subject, priority, due_at, for_all, created_by)
  values (p_room_id, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''),
          nullif(btrim(coalesce(p_subject, '')), ''), p_priority, p_due_at, coalesce(p_for_all, true), auth.uid())
  returning id into new_id;
  if not coalesce(p_for_all, true) then
    perform public._rooms_set_task_assignees(new_id, p_room_id, p_assignee_ids);
  end if;
  return new_id;
end;
$$;

create or replace function public.room_update_task(
  p_task_id uuid, p_title text, p_description text, p_subject text, p_priority text,
  p_due_at timestamptz, p_for_all boolean, p_assignee_ids uuid[]
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.room_tasks%rowtype;
begin
  select * into t from public.room_tasks where id = p_task_id;
  if not found then raise exception 'INVALID_INPUT: المهمة مش موجودة'; end if;
  perform public._rooms_manage_guard(t.room_id);
  perform public._rooms_check_task_input(p_title, p_description, p_subject, p_priority);
  update public.room_tasks set
    title = btrim(p_title), description = nullif(btrim(coalesce(p_description, '')), ''),
    subject = nullif(btrim(coalesce(p_subject, '')), ''), priority = p_priority,
    due_at = p_due_at, for_all = coalesce(p_for_all, true), updated_at = now()
  where id = p_task_id;
  if not coalesce(p_for_all, true) then
    perform public._rooms_set_task_assignees(p_task_id, t.room_id, p_assignee_ids);
  end if;
end;
$$;

create or replace function public.room_delete_task(p_task_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.room_tasks%rowtype;
begin
  select * into t from public.room_tasks where id = p_task_id;
  if not found then raise exception 'INVALID_INPUT: المهمة مش موجودة'; end if;
  perform public._rooms_manage_guard(t.room_id);
  delete from public.room_tasks where id = p_task_id;
end;
$$;

-- العضو بيحدّث حالة مهمته هو بس
create or replace function public.room_set_my_task_status(p_task_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  t public.room_tasks%rowtype;
  r public.rooms%rowtype;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if p_status not in ('not_started', 'in_progress', 'done') then
    raise exception 'INVALID_INPUT: الحالة غلط';
  end if;
  select * into t from public.room_tasks where id = p_task_id;
  if not found then raise exception 'INVALID_INPUT: المهمة مش موجودة'; end if;
  select * into r from public.rooms where id = t.room_id;
  if r.status not in ('forming', 'active', 'grace') then
    raise exception 'NOT_ALLOWED: الغرفة دي مش متاحة للتعديل دلوقتي';
  end if;
  if not exists (select 1 from public.room_members where room_id = t.room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو نشط في الغرفة دي';
  end if;
  if not t.for_all and not exists (select 1 from public.room_task_assignees where task_id = p_task_id and user_id = uid) then
    raise exception 'NOT_ALLOWED: المهمة دي مش مسندة ليك';
  end if;
  insert into public.room_task_assignees (task_id, room_id, user_id, status, done_at, updated_at)
  values (p_task_id, t.room_id, uid, p_status, case when p_status = 'done' then now() end, now())
  on conflict (task_id, user_id) do update
    set status = excluded.status, done_at = excluded.done_at, updated_at = now();
end;
$$;

-- كل مهام الغرفة بمسؤوليها وتقدمهم (استدعاء واحد للشاشة)
create or replace function public.room_tasks_overview(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return coalesce((
    select jsonb_agg(x order by (x ->> 'due_sort') nulls last, x ->> 'created_at' desc)
    from (
      select jsonb_build_object(
        'id', t.id, 'title', t.title, 'description', t.description, 'subject', t.subject,
        'priority', t.priority, 'due_at', t.due_at, 'for_all', t.for_all, 'created_at', t.created_at,
        'due_sort', to_char(t.due_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS'),
        'my_status', (select a.status from public.room_task_assignees a where a.task_id = t.id and a.user_id = auth.uid()),
        'assignees', coalesce((
          select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', p.name,
                                              'status', coalesce(a.status, 'not_started')) order by p.name)
          from public.room_members m
          join public.profiles p on p.id = m.user_id
          left join public.room_task_assignees a on a.task_id = t.id and a.user_id = m.user_id
          where m.room_id = t.room_id and m.status = 'active'
            and (t.for_all or a.user_id is not null)
        ), '[]'::jsonb)
      ) as x
      from public.room_tasks t
      where t.room_id = p_room_id
      order by t.created_at desc
      limit 500
    ) s
  ), '[]'::jsonb);
end;
$$;

-- ---------- ٦) الجدول (الأحداث) ----------
create or replace function public._rooms_check_event_input(
  p_kind text, p_title text, p_description text, p_starts_at timestamptz, p_ends_at timestamptz
) returns void
language plpgsql immutable
as $$
begin
  if p_kind not in ('study', 'deadline', 'exam', 'review', 'other') then
    raise exception 'INVALID_INPUT: نوع الحدث غلط';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 2 and 100 then
    raise exception 'INVALID_INPUT: عنوان الحدث لازم يكون من ٢ لـ ١٠٠ حرف';
  end if;
  if p_description is not null and char_length(p_description) > 500 then
    raise exception 'INVALID_INPUT: الوصف أطول من ٥٠٠ حرف';
  end if;
  if p_starts_at is null then raise exception 'INVALID_INPUT: حدد ميعاد الحدث'; end if;
  if p_ends_at is not null and p_ends_at < p_starts_at then
    raise exception 'INVALID_INPUT: وقت النهاية قبل وقت البداية';
  end if;
end;
$$;

create or replace function public.room_create_event(
  p_room_id uuid, p_kind text, p_title text, p_description text,
  p_starts_at timestamptz, p_ends_at timestamptz, p_task_id uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  perform public._rooms_manage_guard(p_room_id);
  perform public._rooms_check_event_input(p_kind, p_title, p_description, p_starts_at, p_ends_at);
  if (select count(*) from public.room_events where room_id = p_room_id) >= public._rooms_limit('max_events_per_room', 200) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من الأحداث في الغرفة';
  end if;
  if p_task_id is not null and not exists (select 1 from public.room_tasks where id = p_task_id and room_id = p_room_id) then
    raise exception 'INVALID_INPUT: المهمة المربوطة مش في الغرفة دي';
  end if;
  insert into public.room_events (room_id, kind, title, description, starts_at, ends_at, task_id, created_by)
  values (p_room_id, p_kind, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''),
          p_starts_at, p_ends_at, p_task_id, auth.uid())
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.room_update_event(
  p_event_id uuid, p_kind text, p_title text, p_description text,
  p_starts_at timestamptz, p_ends_at timestamptz
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.room_events%rowtype;
begin
  select * into e from public.room_events where id = p_event_id;
  if not found then raise exception 'INVALID_INPUT: الحدث مش موجود'; end if;
  perform public._rooms_manage_guard(e.room_id);
  perform public._rooms_check_event_input(p_kind, p_title, p_description, p_starts_at, p_ends_at);
  update public.room_events set
    kind = p_kind, title = btrim(p_title), description = nullif(btrim(coalesce(p_description, '')), ''),
    starts_at = p_starts_at, ends_at = p_ends_at, updated_at = now()
  where id = p_event_id;
end;
$$;

create or replace function public.room_delete_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  e public.room_events%rowtype;
begin
  select * into e from public.room_events where id = p_event_id;
  if not found then raise exception 'INVALID_INPUT: الحدث مش موجود'; end if;
  perform public._rooms_manage_guard(e.room_id);
  delete from public.room_events where id = p_event_id;
end;
$$;

-- ---------- ٧) الأعضاء + آخر زيارة + ملخص الغرفة ----------
create or replace function public.room_members_list(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', m.user_id, 'name', p.name, 'role', m.role, 'status', m.status, 'joined_at', m.joined_at,
      'tasks_done', (select count(*) from public.room_task_assignees a
                     where a.room_id = m.room_id and a.user_id = m.user_id and a.status = 'done')
    ) order by (m.role = 'owner') desc, m.joined_at)
    from public.room_members m
    join public.profiles p on p.id = m.user_id
    where m.room_id = p_room_id and m.status in ('active', 'awaiting_payment')
  ), '[]'::jsonb);
end;
$$;

create or replace function public.room_mark_seen(p_room_id uuid)
returns void
language sql security definer
set search_path = public
as $$
  update public.room_members set last_seen_at = now()
  where room_id = p_room_id and user_id = auth.uid() and status in ('active', 'awaiting_payment')
$$;

-- ملخص الغرفة (بدل النسخة القديمة بنفس الاسم): نفس المفاتيح + الإنجاز والموعد الجاي والجديد
create or replace function public.get_room_overview(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
  active_n int;
  total_slots int;
  done_slots int;
  since timestamptz;
begin
  select * into r from public.rooms where id = p_room_id;
  if not found or not (public.is_admin() or r.owner_id = auth.uid() or public.is_room_member(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;

  select count(*) into active_n from public.room_members where room_id = r.id and status = 'active';

  select coalesce(sum(case when t.for_all then active_n
                           else (select count(*) from public.room_task_assignees a
                                 join public.room_members m on m.room_id = a.room_id and m.user_id = a.user_id and m.status = 'active'
                                 where a.task_id = t.id) end), 0)
  into total_slots from public.room_tasks t where t.room_id = r.id;

  select count(*) into done_slots from public.room_task_assignees a
  join public.room_members m on m.room_id = a.room_id and m.user_id = a.user_id and m.status = 'active'
  where a.room_id = r.id and a.status = 'done';

  select coalesce(m.last_seen_at, m.joined_at) into since from public.room_members m
  where m.room_id = r.id and m.user_id = auth.uid();

  return jsonb_build_object(
    'room_id', r.id,
    'active_members', active_n,
    'capacity', r.capacity,
    'min_members', r.min_members,
    'status', r.status,
    'ends_at', r.ends_at,
    'tasks_total', (select count(*) from public.room_tasks where room_id = r.id),
    'completion_percent', case when total_slots > 0 then round(100.0 * least(done_slots, total_slots) / total_slots) end,
    'my_open_tasks', (select count(*) from public.room_tasks t
                      where t.room_id = r.id
                        and (t.for_all or exists (select 1 from public.room_task_assignees a where a.task_id = t.id and a.user_id = auth.uid()))
                        and coalesce((select a.status from public.room_task_assignees a where a.task_id = t.id and a.user_id = auth.uid()), 'not_started') <> 'done'),
    'next_event', (select jsonb_build_object('id', e.id, 'title', e.title, 'kind', e.kind, 'starts_at', e.starts_at)
                   from public.room_events e where e.room_id = r.id and e.starts_at >= now()
                   order by e.starts_at limit 1),
    'new_tasks', case when since is null then 0 else (select count(*) from public.room_tasks where room_id = r.id and created_at > since) end,
    'new_events', case when since is null then 0 else (select count(*) from public.room_events where room_id = r.id and created_at > since) end
  );
end;
$$;

-- ---------- ٨) الصلاحيات ----------
revoke all on function public._rooms_enabled() from public, anon, authenticated;
revoke all on function public._rooms_manage_guard(uuid) from public, anon, authenticated;
revoke all on function public._rooms_check_task_input(text, text, text, text) from public, anon, authenticated;
revoke all on function public._rooms_set_task_assignees(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public._rooms_check_event_input(text, text, text, timestamptz, timestamptz) from public, anon, authenticated;

revoke all on function public.can_read_room(uuid) from public, anon;
grant execute on function public.can_read_room(uuid) to authenticated;

revoke all on function public.room_create_task(uuid, text, text, text, text, timestamptz, boolean, uuid[]) from public, anon;
revoke all on function public.room_update_task(uuid, text, text, text, text, timestamptz, boolean, uuid[]) from public, anon;
revoke all on function public.room_delete_task(uuid) from public, anon;
revoke all on function public.room_set_my_task_status(uuid, text) from public, anon;
revoke all on function public.room_tasks_overview(uuid) from public, anon;
revoke all on function public.room_create_event(uuid, text, text, text, timestamptz, timestamptz, uuid) from public, anon;
revoke all on function public.room_update_event(uuid, text, text, text, timestamptz, timestamptz) from public, anon;
revoke all on function public.room_delete_event(uuid) from public, anon;
revoke all on function public.room_members_list(uuid) from public, anon;
revoke all on function public.room_mark_seen(uuid) from public, anon;
revoke all on function public.get_room_overview(uuid) from public, anon;
grant execute on function public.room_create_task(uuid, text, text, text, text, timestamptz, boolean, uuid[]) to authenticated;
grant execute on function public.room_update_task(uuid, text, text, text, text, timestamptz, boolean, uuid[]) to authenticated;
grant execute on function public.room_delete_task(uuid) to authenticated;
grant execute on function public.room_set_my_task_status(uuid, text) to authenticated;
grant execute on function public.room_tasks_overview(uuid) to authenticated;
grant execute on function public.room_create_event(uuid, text, text, text, timestamptz, timestamptz, uuid) to authenticated;
grant execute on function public.room_update_event(uuid, text, text, text, timestamptz, timestamptz) to authenticated;
grant execute on function public.room_delete_event(uuid) to authenticated;
grant execute on function public.room_members_list(uuid) to authenticated;
grant execute on function public.room_mark_seen(uuid) to authenticated;
grant execute on function public.get_room_overview(uuid) to authenticated;
