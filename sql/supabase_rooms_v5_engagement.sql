-- ============================================
-- طالب علم — غرف المذاكرة، المرحلة ٤: التحديات الجماعية، جلسات التركيز، الشارات، التقييم، تغيير السعة
-- شغّله مرة واحدة في SQL Editor **بعد** v1 و v1b و v2 و v3 و v4. إعادة تشغيله آمنة.
--
-- الروح العامة: تشجيع وتعاون، مش منافسة ولا ضغط:
--   - التحدي هدف للمجموعة كلها، ومساهمات الأعضاء بتتعرض بالاسم من غير ترتيب ولا "الأول والأخير".
--   - جلسة التركيز اختيارية، ومفيش أي عقوبة لو حد ماشاركش أو ماكمّلش.
--   - الشارات بتتحسب على السيرفر ومكانها تشجيع بسيط.
--   - تقييم الغرف للإدارة فقط، من غير تعليقات.
-- ============================================

-- ---------- ١) حدود ----------
update public.app_settings
set value = value
  || case when value ? 'max_active_challenges' then '{}'::jsonb else '{"max_active_challenges": 3}'::jsonb end
  || case when value ? 'max_challenges_per_room' then '{}'::jsonb else '{"max_challenges_per_room": 50}'::jsonb end
  || case when value ? 'max_challenge_log_per_call' then '{}'::jsonb else '{"max_challenge_log_per_call": 50}'::jsonb end
  || case when value ? 'max_focus_sessions_per_day' then '{}'::jsonb else '{"max_focus_sessions_per_day": 20}'::jsonb end
where key = 'rooms_limits';

-- ---------- ٢) الجداول ----------
create table if not exists public.room_challenges (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 100),
  description text check (description is null or char_length(description) <= 300),
  unit text not null default 'مهمة' check (char_length(btrim(unit)) between 1 and 20),
  target int not null check (target between 1 and 100000),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  completed_at timestamptz,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists room_challenges_room_idx on public.room_challenges (room_id, ends_at desc);

create table if not exists public.room_challenge_progress (
  challenge_id uuid not null references public.room_challenges on delete cascade,
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  amount int not null default 0 check (amount >= 0),
  updated_at timestamptz not null default now(),
  primary key (challenge_id, user_id)
);

create table if not exists public.room_focus_sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  started_by uuid references auth.users on delete set null,
  task_id uuid references public.room_tasks on delete set null,
  focus_minutes int not null check (focus_minutes between 5 and 120),
  break_minutes int not null check (break_minutes between 1 and 30),
  starts_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists room_focus_room_idx on public.room_focus_sessions (room_id, starts_at desc);

create table if not exists public.room_focus_participants (
  session_id uuid not null references public.room_focus_sessions on delete cascade,
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  joined_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (session_id, user_id)
);

create table if not exists public.room_badges (
  code text primary key,
  title text not null,
  description text not null,
  sort_order int not null default 0
);
insert into public.room_badges (code, title, description, sort_order) values
  ('first_task', 'أول إنجاز', 'خلّصت أول مهمة في الغرفة', 1),
  ('tasks_5', 'ملتزم', 'خلّصت ٥ مهام في الغرفة', 2),
  ('focus_3', 'مركّز', 'كمّلت ٣ جلسات تركيز مع زمايلك', 3),
  ('challenge_done', 'فريق واحد', 'ساهمت في تحدٍّ جماعي اكتمل', 4)
on conflict (code) do nothing;

create table if not exists public.room_member_badges (
  user_id uuid not null references auth.users on delete cascade,
  room_id uuid not null references public.rooms on delete cascade,
  badge_code text not null references public.room_badges,
  awarded_at timestamptz not null default now(),
  primary key (user_id, room_id, badge_code)
);

create table if not exists public.room_ratings (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid references auth.users on delete set null,
  usefulness smallint not null check (usefulness between 1 and 5),
  owner_organization smallint check (owner_organization is null or owner_organization between 1 and 5),
  content_quality smallint not null check (content_quality between 1 and 5),
  overall smallint not null check (overall between 1 and 5),
  created_at timestamptz not null default now()
);
-- تقييم واحد لكل طالب لكل غرفة (حتى لو حسابه اتمسح بعدين user_id بيبقى null وده مش بيتعارض)
create unique index if not exists room_ratings_one_per_user on public.room_ratings (room_id, user_id);

create table if not exists public.room_change_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  requested_by uuid references auth.users on delete set null,
  new_capacity int not null check (new_capacity >= 3),
  reason text not null check (char_length(btrim(reason)) between 5 and 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references auth.users on delete set null,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now()
);
create unique index if not exists room_change_one_pending on public.room_change_requests (room_id) where status = 'pending';

-- ---------- ٣) RLS: الأدمن بيقرا الكل، والطالب بالدوال بس ----------
alter table public.room_challenges enable row level security;
alter table public.room_challenge_progress enable row level security;
alter table public.room_focus_sessions enable row level security;
alter table public.room_focus_participants enable row level security;
alter table public.room_badges enable row level security;
alter table public.room_member_badges enable row level security;
alter table public.room_ratings enable row level security;
alter table public.room_change_requests enable row level security;

drop policy if exists "room_challenges_select" on public.room_challenges;
create policy "room_challenges_select" on public.room_challenges for select using (public.is_admin() or public.can_read_room(room_id));
drop policy if exists "room_challenge_progress_select" on public.room_challenge_progress;
create policy "room_challenge_progress_select" on public.room_challenge_progress for select using (public.is_admin() or public.can_read_room(room_id));
drop policy if exists "room_focus_sessions_select" on public.room_focus_sessions;
create policy "room_focus_sessions_select" on public.room_focus_sessions for select using (public.is_admin() or public.can_read_room(room_id));
drop policy if exists "room_focus_participants_select" on public.room_focus_participants;
create policy "room_focus_participants_select" on public.room_focus_participants for select using (public.is_admin() or public.can_read_room(room_id));
drop policy if exists "room_badges_select" on public.room_badges;
create policy "room_badges_select" on public.room_badges for select using (auth.uid() is not null);
drop policy if exists "room_member_badges_select" on public.room_member_badges;
create policy "room_member_badges_select" on public.room_member_badges for select using (public.is_admin() or public.can_read_room(room_id));
-- التقييمات: الإدارة فقط (مش بتظهر لأي طالب، ولا حتى صاحبها)
drop policy if exists "room_ratings_admin" on public.room_ratings;
create policy "room_ratings_admin" on public.room_ratings for select using (public.is_admin());
drop policy if exists "room_change_select" on public.room_change_requests;
create policy "room_change_select" on public.room_change_requests for select using (public.is_admin() or requested_by = auth.uid());

-- ---------- ٤) التحديات ----------
create or replace function public.room_create_challenge(
  p_room_id uuid, p_title text, p_description text, p_unit text, p_target int,
  p_starts_at timestamptz, p_ends_at timestamptz
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  starts timestamptz := coalesce(p_starts_at, now());
  new_id uuid;
begin
  perform public._rooms_manage_guard(p_room_id);
  if char_length(btrim(coalesce(p_title, ''))) not between 2 and 100 then
    raise exception 'INVALID_INPUT: عنوان التحدي لازم يكون من ٢ لـ ١٠٠ حرف';
  end if;
  if p_description is not null and char_length(p_description) > 300 then
    raise exception 'INVALID_INPUT: الوصف أطول من ٣٠٠ حرف';
  end if;
  if char_length(btrim(coalesce(p_unit, ''))) not between 1 and 20 then
    raise exception 'INVALID_INPUT: وحدة القياس لازم تكون كلمة قصيرة (مثلًا: محاضرة، سؤال، جلسة)';
  end if;
  if p_target is null or p_target < 1 or p_target > 100000 then
    raise exception 'INVALID_INPUT: الهدف لازم يكون رقم موجب';
  end if;
  if p_ends_at is null or p_ends_at <= starts or p_ends_at <= now() then
    raise exception 'INVALID_INPUT: تاريخ نهاية التحدي لازم يكون في المستقبل وبعد البداية';
  end if;
  if (select count(*) from public.room_challenges where room_id = p_room_id) >= public._rooms_limit('max_challenges_per_room', 50) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من التحديات في الغرفة';
  end if;
  if (select count(*) from public.room_challenges
      where room_id = p_room_id and completed_at is null and ends_at > now()) >= public._rooms_limit('max_active_challenges', 3) then
    raise exception 'ROOMS_LIMIT: فيه تحديات شغالة كتير، استنى لما واحد يخلص';
  end if;
  insert into public.room_challenges (room_id, title, description, unit, target, starts_at, ends_at, created_by)
  values (p_room_id, btrim(p_title), nullif(btrim(coalesce(p_description, '')), ''), btrim(p_unit), p_target, starts, p_ends_at, auth.uid())
  returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.room_update_challenge(
  p_challenge_id uuid, p_title text, p_description text, p_unit text, p_target int, p_ends_at timestamptz
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.room_challenges%rowtype;
begin
  select * into c from public.room_challenges where id = p_challenge_id;
  if not found then raise exception 'INVALID_INPUT: التحدي مش موجود'; end if;
  perform public._rooms_manage_guard(c.room_id);
  if c.completed_at is not null then raise exception 'NOT_ALLOWED: التحدي اكتمل ومينفعش يتعدّل'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 2 and 100 then
    raise exception 'INVALID_INPUT: عنوان التحدي لازم يكون من ٢ لـ ١٠٠ حرف';
  end if;
  if char_length(btrim(coalesce(p_unit, ''))) not between 1 and 20 then
    raise exception 'INVALID_INPUT: وحدة القياس لازم تكون كلمة قصيرة';
  end if;
  if p_target is null or p_target < 1 or p_target > 100000 then raise exception 'INVALID_INPUT: الهدف لازم يكون رقم موجب'; end if;
  if p_ends_at is null or p_ends_at <= c.starts_at then raise exception 'INVALID_INPUT: تاريخ النهاية لازم يكون بعد البداية'; end if;
  update public.room_challenges set title = btrim(p_title), description = nullif(btrim(coalesce(p_description, '')), ''),
    unit = btrim(p_unit), target = p_target, ends_at = p_ends_at
  where id = p_challenge_id;
  -- لو الهدف اتخفّض وبقى المجموع محقّقه نكمّل التحدي
  perform public._rooms_check_challenge_complete(p_challenge_id);
end;
$$;

create or replace function public.room_delete_challenge(p_challenge_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.room_challenges%rowtype;
begin
  select * into c from public.room_challenges where id = p_challenge_id;
  if not found then raise exception 'INVALID_INPUT: التحدي مش موجود'; end if;
  perform public._rooms_manage_guard(c.room_id);
  delete from public.room_challenges where id = p_challenge_id;
end;
$$;

-- لو مجموع المساهمات وصل للهدف: التحدي يكتمل (مرة واحدة)
create or replace function public._rooms_check_challenge_complete(p_challenge_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.room_challenges%rowtype;
  total bigint;
begin
  select * into c from public.room_challenges where id = p_challenge_id for update;
  if not found or c.completed_at is not null then return; end if;
  select coalesce(sum(amount), 0) into total from public.room_challenge_progress where challenge_id = p_challenge_id;
  if total >= c.target then
    update public.room_challenges set completed_at = now() where id = p_challenge_id;
  end if;
end;
$$;

-- العضو بيسجّل مساهمته (بيضيفها على اللي سجّله قبل كده)
create or replace function public.room_challenge_log(p_challenge_id uuid, p_amount int)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  c public.room_challenges%rowtype;
  r public.rooms%rowtype;
  total bigint;
  max_call int := public._rooms_limit('max_challenge_log_per_call', 50);
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into c from public.room_challenges where id = p_challenge_id;
  if not found then raise exception 'INVALID_INPUT: التحدي مش موجود'; end if;
  select * into r from public.rooms where id = c.room_id;
  if r.status not in ('active', 'grace') then raise exception 'NOT_ALLOWED: الغرفة مش شغالة دلوقتي'; end if;
  if not exists (select 1 from public.room_members where room_id = c.room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو نشط في الغرفة دي';
  end if;
  if public._rooms_sanctioned(uid, c.room_id, array['suspend']) then
    raise exception 'NOT_ALLOWED: عضويتك في الغرفة معلّقة مؤقتًا';
  end if;
  if c.completed_at is not null then raise exception 'NOT_ALLOWED: التحدي اكتمل بالفعل، برافو عليكم!'; end if;
  if c.starts_at > now() then raise exception 'NOT_ALLOWED: التحدي لسه مابدأش'; end if;
  if c.ends_at <= now() then raise exception 'NOT_ALLOWED: التحدي انتهى'; end if;
  if p_amount is null or p_amount < 1 or p_amount > max_call then
    raise exception 'INVALID_INPUT: سجّل رقم من ١ لـ %', max_call;
  end if;

  insert into public.room_challenge_progress (challenge_id, room_id, user_id, amount)
  values (p_challenge_id, c.room_id, uid, p_amount)
  on conflict (challenge_id, user_id) do update set amount = room_challenge_progress.amount + excluded.amount, updated_at = now();

  perform public._rooms_check_challenge_complete(p_challenge_id);
  select coalesce(sum(amount), 0) into total from public.room_challenge_progress where challenge_id = p_challenge_id;
  return jsonb_build_object('total', total, 'target', c.target,
                            'completed', (select completed_at is not null from public.room_challenges where id = p_challenge_id));
end;
$$;

create or replace function public.room_challenges_overview(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return coalesce((
    select jsonb_agg(s.x order by s.rank, s.ends_at desc)
    from (
      select
        case when c.completed_at is not null then 3 when c.starts_at > now() then 1 when c.ends_at <= now() then 4 else 0 end as rank,
        c.ends_at,
        jsonb_build_object(
          'id', c.id, 'title', c.title, 'description', c.description, 'unit', c.unit, 'target', c.target,
          'starts_at', c.starts_at, 'ends_at', c.ends_at, 'completed_at', c.completed_at,
          'status', case when c.completed_at is not null then 'completed' when c.starts_at > now() then 'upcoming'
                         when c.ends_at <= now() then 'expired' else 'active' end,
          'total', coalesce((select sum(p.amount) from public.room_challenge_progress p where p.challenge_id = c.id), 0),
          'my_amount', coalesce((select p.amount from public.room_challenge_progress p where p.challenge_id = c.id and p.user_id = auth.uid()), 0),
          -- المساهمات بالاسم من غير ترتيب بالأعلى: ترتيب أبجدي بس، عشان مفيش منافسة سلبية
          'contributors', coalesce((
            select jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', pr.name, 'amount', p.amount) order by pr.name)
            from public.room_challenge_progress p join public.profiles pr on pr.id = p.user_id
            where p.challenge_id = c.id and p.amount > 0), '[]'::jsonb)
        ) as x
      from public.room_challenges c
      where c.room_id = p_room_id
      order by 1, c.ends_at desc
      limit 30
    ) s
  ), '[]'::jsonb);
end;
$$;

-- ---------- ٥) جلسات التركيز ----------
create or replace function public._rooms_focus_json(s public.room_focus_sessions)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', s.id, 'room_id', s.room_id, 'focus_minutes', s.focus_minutes, 'break_minutes', s.break_minutes,
    'starts_at', s.starts_at, 'server_now', now(),
    'task_id', s.task_id, 'task_title', (select t.title from public.room_tasks t where t.id = s.task_id),
    'started_by_name', (select p.name from public.profiles p where p.id = s.started_by),
    'participants', (select count(*) from public.room_focus_participants x where x.session_id = s.id),
    'joined', exists (select 1 from public.room_focus_participants x where x.session_id = s.id and x.user_id = auth.uid())
  )
$$;

-- جلسة "شغالة" = لسه ماخلصش وقت التركيز + الاستراحة
create or replace function public.room_focus_start(
  p_room_id uuid, p_task_id uuid default null, p_focus_minutes int default 25, p_break_minutes int default 5
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
  s public.room_focus_sessions%rowtype;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into r from public.rooms where id = p_room_id;
  if not found or r.status not in ('active', 'grace') then raise exception 'NOT_ALLOWED: الغرفة مش شغالة دلوقتي'; end if;
  if not exists (select 1 from public.room_members where room_id = p_room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو نشط في الغرفة دي';
  end if;
  if public._rooms_sanctioned(uid, p_room_id, array['suspend']) then
    raise exception 'NOT_ALLOWED: عضويتك في الغرفة معلّقة مؤقتًا';
  end if;
  if p_focus_minutes is null or p_focus_minutes not between 5 and 120 then
    raise exception 'INVALID_INPUT: مدة التركيز من ٥ لـ ١٢٠ دقيقة';
  end if;
  if p_break_minutes is null or p_break_minutes not between 1 and 30 then
    raise exception 'INVALID_INPUT: مدة الاستراحة من ١ لـ ٣٠ دقيقة';
  end if;
  if p_task_id is not null and not exists (select 1 from public.room_tasks where id = p_task_id and room_id = p_room_id) then
    raise exception 'INVALID_INPUT: المهمة مش في الغرفة دي';
  end if;
  if exists (select 1 from public.room_focus_sessions
             where room_id = p_room_id and now() < starts_at + make_interval(mins => focus_minutes + break_minutes)) then
    raise exception 'INVALID_INPUT: فيه جلسة تركيز شغالة دلوقتي، انضم ليها';
  end if;
  if (select count(*) from public.room_focus_sessions where room_id = p_room_id and starts_at > now() - interval '1 day')
     >= public._rooms_limit('max_focus_sessions_per_day', 20) then
    raise exception 'RATE_LIMIT: وصلتوا للحد الأقصى من جلسات التركيز النهاردة';
  end if;
  insert into public.room_focus_sessions (room_id, started_by, task_id, focus_minutes, break_minutes)
  values (p_room_id, uid, p_task_id, p_focus_minutes, p_break_minutes)
  returning * into s;
  insert into public.room_focus_participants (session_id, room_id, user_id) values (s.id, p_room_id, uid);
  return public._rooms_focus_json(s);
end;
$$;

create or replace function public.room_focus_join(p_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  s public.room_focus_sessions%rowtype;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into s from public.room_focus_sessions where id = p_session_id;
  if not found then raise exception 'INVALID_INPUT: الجلسة مش موجودة'; end if;
  if not exists (select 1 from public.room_members where room_id = s.room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو نشط في الغرفة دي';
  end if;
  if public._rooms_sanctioned(uid, s.room_id, array['suspend']) then
    raise exception 'NOT_ALLOWED: عضويتك في الغرفة معلّقة مؤقتًا';
  end if;
  if now() >= s.starts_at + make_interval(mins => s.focus_minutes + s.break_minutes) then
    raise exception 'INVALID_INPUT: الجلسة دي خلصت';
  end if;
  insert into public.room_focus_participants (session_id, room_id, user_id) values (s.id, s.room_id, uid)
  on conflict do nothing;
  return public._rooms_focus_json(s);
end;
$$;

-- بيعلّم إن العضو كمّل وقت التركيز. لو الوقت لسه ماخلصش ببساطة مفيش حاجة بتحصل (مفيش عقوبة).
create or replace function public.room_focus_complete(p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  s public.room_focus_sessions%rowtype;
begin
  perform public._rooms_require('all');
  select * into s from public.room_focus_sessions where id = p_session_id;
  if not found or not exists (select 1 from public.room_focus_participants where session_id = p_session_id and user_id = uid) then
    raise exception 'NOT_ALLOWED: انت مش مشارك في الجلسة دي';
  end if;
  if now() < s.starts_at + make_interval(mins => s.focus_minutes) then return false; end if;
  update public.room_focus_participants set completed_at = coalesce(completed_at, now())
  where session_id = p_session_id and user_id = uid;
  return true;
end;
$$;

create or replace function public.room_focus_current(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  s public.room_focus_sessions%rowtype;
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  select * into s from public.room_focus_sessions
  where room_id = p_room_id and now() < starts_at + make_interval(mins => focus_minutes + break_minutes)
  order by starts_at desc limit 1;
  if not found then return null; end if;
  return public._rooms_focus_json(s);
end;
$$;

-- ---------- ٦) الشارات ----------
create or replace function public._rooms_award_badges(p_user_id uuid, p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  tasks_done int;
  focus_done int;
  challenges_done int;
  v_code text;
  b public.room_badges%rowtype;
begin
  select count(*) into tasks_done from public.room_task_assignees where room_id = p_room_id and user_id = p_user_id and status = 'done';
  select count(*) into focus_done from public.room_focus_participants where room_id = p_room_id and user_id = p_user_id and completed_at is not null;
  select count(*) into challenges_done from public.room_challenge_progress p
    join public.room_challenges c on c.id = p.challenge_id
    where p.room_id = p_room_id and p.user_id = p_user_id and p.amount > 0 and c.completed_at is not null;

  for v_code in
    select x from unnest(array[
      case when tasks_done >= 1 then 'first_task' end,
      case when tasks_done >= 5 then 'tasks_5' end,
      case when focus_done >= 3 then 'focus_3' end,
      case when challenges_done >= 1 then 'challenge_done' end
    ]) as x where x is not null
  loop
    insert into public.room_member_badges (user_id, room_id, badge_code) values (p_user_id, p_room_id, v_code)
    on conflict do nothing;
    if found then
      select * into b from public.room_badges where room_badges.code = v_code;
      perform public._rooms_notify(p_user_id, p_room_id, 'badge', 'شارة جديدة: ' || b.title,
        b.description || ' في غرفة «' || public._rooms_room_name(p_room_id) || '»', 'badge:' || v_code || ':' || p_room_id::text);
    end if;
  end loop;
end;
$$;

create or replace function public._rooms_trg_badge_task()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'done' then perform public._rooms_award_badges(new.user_id, new.room_id); end if;
  return new;
end;
$$;
drop trigger if exists rooms_badge_task on public.room_task_assignees;
create trigger rooms_badge_task after insert or update of status on public.room_task_assignees
  for each row execute function public._rooms_trg_badge_task();

create or replace function public._rooms_trg_badge_focus()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.completed_at is not null then perform public._rooms_award_badges(new.user_id, new.room_id); end if;
  return new;
end;
$$;
drop trigger if exists rooms_badge_focus on public.room_focus_participants;
create trigger rooms_badge_focus after update of completed_at on public.room_focus_participants
  for each row execute function public._rooms_trg_badge_focus();

-- اكتمال تحدي: شارة لكل مساهم + إشعار لكل أعضاء الغرفة. إنشاء تحدي: إشعار للأعضاء.
create or replace function public._rooms_trg_challenge_complete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  u record;
begin
  if old.completed_at is null and new.completed_at is not null then
    for u in select user_id from public.room_challenge_progress where challenge_id = new.id and amount > 0 loop
      perform public._rooms_award_badges(u.user_id, new.room_id);
    end loop;
    perform public._rooms_notify_members(new.room_id, 'challenge_done', 'التحدي اكتمل! 🎉',
      'غرفة «' || public._rooms_room_name(new.room_id) || '» حققت تحدي «' || new.title || '». برافو عليكم.', new.id::text);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_challenge_complete on public.room_challenges;
create trigger rooms_challenge_complete after update of completed_at on public.room_challenges
  for each row execute function public._rooms_trg_challenge_complete();

create or replace function public._rooms_trg_challenge_new()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_notify_members(new.room_id, 'challenge_new', 'تحدي جديد في ' || public._rooms_room_name(new.room_id),
    new.title || ' — الهدف ' || new.target || ' ' || new.unit, new.id::text, new.created_by);
  return new;
end;
$$;
drop trigger if exists rooms_challenge_new on public.room_challenges;
create trigger rooms_challenge_new after insert on public.room_challenges
  for each row execute function public._rooms_trg_challenge_new();

create or replace function public.room_badges_overview(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return jsonb_build_object(
    'catalog', coalesce((select jsonb_agg(jsonb_build_object('code', b.code, 'title', b.title, 'description', b.description) order by b.sort_order) from public.room_badges b), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(mb.badge_code) from public.room_member_badges mb where mb.room_id = p_room_id and mb.user_id = auth.uid()), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(jsonb_build_object('name', pr.name, 'title', b.title, 'awarded_at', x.awarded_at) order by x.awarded_at desc)
      from (select * from public.room_member_badges where room_id = p_room_id order by awarded_at desc limit 8) x
      join public.room_badges b on b.code = x.badge_code
      join public.profiles pr on pr.id = x.user_id), '[]'::jsonb)
  );
end;
$$;

-- ---------- ٧) تقييم الغرفة (للإدارة فقط) ----------
-- بيظهر للعضو بعد انتهاء تجربته: الغرفة انتهت/اتقفلت، أو غادرها، أو غرفة تجربة وقتها خلص. صاحب الغرفة مبيقيّمش غرفته.
create or replace function public._rooms_can_rate(p_room_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.room_members m join public.rooms r on r.id = m.room_id
    where m.room_id = p_room_id and m.user_id = p_user_id and m.role = 'member' and m.status in ('active', 'left')
      and (r.status in ('ended', 'closed') or m.status = 'left' or (r.is_trial and r.ends_at is not null and r.ends_at <= now()))
  )
$$;

create or replace function public.room_rating_status(p_room_id uuid)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'can_rate', public._rooms_can_rate(p_room_id, auth.uid())
                and not exists (select 1 from public.room_ratings where room_id = p_room_id and user_id = auth.uid()),
    'rated', exists (select 1 from public.room_ratings where room_id = p_room_id and user_id = auth.uid()),
    'has_owner', (select owner_id is not null from public.rooms where id = p_room_id)
  )
$$;

create or replace function public.room_submit_rating(
  p_room_id uuid, p_usefulness int, p_owner_organization int, p_content_quality int, p_overall int
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  has_owner boolean;
begin
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if not public._rooms_can_rate(p_room_id, uid) then
    raise exception 'NOT_ALLOWED: التقييم بيتفتح بعد ما تجربتك في الغرفة تخلص';
  end if;
  if exists (select 1 from public.room_ratings where room_id = p_room_id and user_id = uid) then
    raise exception 'INVALID_INPUT: انت قيّمت الغرفة دي قبل كده';
  end if;
  select owner_id is not null into has_owner from public.rooms where id = p_room_id;
  if p_usefulness not between 1 and 5 or p_content_quality not between 1 and 5 or p_overall not between 1 and 5 then
    raise exception 'INVALID_INPUT: التقييمات من ١ لـ ٥';
  end if;
  if has_owner and (p_owner_organization is null or p_owner_organization not between 1 and 5) then
    raise exception 'INVALID_INPUT: قيّم تنظيم صاحب الغرفة من ١ لـ ٥';
  end if;
  insert into public.room_ratings (room_id, user_id, usefulness, owner_organization, content_quality, overall)
  values (p_room_id, uid, p_usefulness, case when has_owner then p_owner_organization end, p_content_quality, p_overall);
end;
$$;

create or replace function public.admin_room_ratings_summary()
returns table (
  room_id uuid, name text, kind text, ratings_count bigint,
  avg_usefulness numeric, avg_owner_organization numeric, avg_content_quality numeric, avg_overall numeric
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  return query
  select r.id, r.name, r.kind, count(x.*),
         round(avg(x.usefulness), 2), round(avg(x.owner_organization), 2),
         round(avg(x.content_quality), 2), round(avg(x.overall), 2)
  from public.rooms r join public.room_ratings x on x.room_id = r.id
  group by r.id, r.name, r.kind
  order by avg(x.overall) desc;
end;
$$;

-- ---------- ٨) طلب تغيير السعة (زيادة بس، بموافقة الأدمن) ----------
create or replace function public.room_request_capacity_change(p_room_id uuid, p_new_capacity int, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
  new_id uuid;
begin
  perform public._rooms_manage_guard(p_room_id);
  select * into r from public.rooms where id = p_room_id;
  if r.owner_id is distinct from auth.uid() then
    raise exception 'NOT_ALLOWED: صاحب الغرفة بس هو اللي يطلب تغيير السعة';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then
    raise exception 'INVALID_INPUT: اكتب سبب الطلب (٥ حروف على الأقل)';
  end if;
  if p_new_capacity is null or p_new_capacity <= r.capacity then
    raise exception 'INVALID_INPUT: السعة الجديدة لازم تكون أكبر من الحالية (%)', r.capacity;
  end if;
  if p_new_capacity > public._rooms_limit('max_private_capacity', 10) then
    raise exception 'INVALID_INPUT: أقصى سعة مسموحة % عضو', public._rooms_limit('max_private_capacity', 10);
  end if;
  begin
    insert into public.room_change_requests (room_id, requested_by, new_capacity, reason)
    values (p_room_id, auth.uid(), p_new_capacity, btrim(p_reason)) returning id into new_id;
  exception when unique_violation then
    raise exception 'INVALID_INPUT: عندك طلب تغيير سعة لسه بيتراجع';
  end;
  return new_id;
end;
$$;

-- الموافقة بتزوّد السعة وبتعمل المقاعد الجديدة (غير مدفوعة). السعر الجديد: p_new_price_total،
-- ولو مااتحددش بنحسبه من سعر المقعد الحالي × السعة الجديدة.
create or replace function public.admin_decide_capacity_change(
  p_request_id uuid, p_approve boolean, p_new_price_total numeric default null, p_note text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  q public.room_change_requests%rowtype;
  r public.rooms%rowtype;
  new_total numeric;
begin
  perform public._rooms_require_admin();
  select * into q from public.room_change_requests where id = p_request_id for update;
  if not found or q.status <> 'pending' then raise exception 'INVALID_INPUT: الطلب مش موجود أو اتراجع قبل كده'; end if;
  select * into r from public.rooms where id = q.room_id for update;

  if p_approve then
    if r.status not in ('forming', 'active', 'grace') then
      raise exception 'INVALID_INPUT: الغرفة مش في حالة تسمح بتغيير السعة';
    end if;
    new_total := coalesce(p_new_price_total, case when r.seat_price is not null then r.seat_price * q.new_capacity end, r.price_total);
    update public.rooms set
      capacity = q.new_capacity,
      min_members = case when kind = 'private' and status = 'forming' then q.new_capacity else min_members end,
      price_total = new_total,
      seat_price = case when new_total is not null then round(new_total / q.new_capacity, 2) else seat_price end
    where id = r.id;
    perform public._rooms_create_seats(r.id, q.new_capacity);
  end if;

  update public.room_change_requests
  set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(), decision_note = p_note
  where id = p_request_id;
end;
$$;

create or replace function public._rooms_trg_capacity_decided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'rejected') then
    perform public._rooms_notify(new.requested_by, new.room_id, 'capacity_decided', 'قرار طلب زيادة السعة',
      case when new.status = 'approved'
           then 'الإدارة وافقت على زيادة سعة غرفة «' || public._rooms_room_name(new.room_id) || '» لـ ' || new.new_capacity || ' عضو. تواصل معاها لدفع المقاعد الجديدة.'
           else 'الإدارة رفضت طلب زيادة السعة.' end, new.id::text);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_capacity_decided on public.room_change_requests;
create trigger rooms_capacity_decided after update of status on public.room_change_requests
  for each row execute function public._rooms_trg_capacity_decided();

-- ---------- ٩) ملخص الغرفة: نفس المفاتيح + التحدي النشط ----------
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
    'new_events', case when since is null then 0 else (select count(*) from public.room_events where room_id = r.id and created_at > since) end,
    'active_challenge', (select jsonb_build_object('id', c.id, 'title', c.title, 'unit', c.unit, 'target', c.target, 'ends_at', c.ends_at,
                                                   'total', coalesce((select sum(p.amount) from public.room_challenge_progress p where p.challenge_id = c.id), 0))
                         from public.room_challenges c
                         where c.room_id = r.id and c.completed_at is null and c.starts_at <= now() and c.ends_at > now()
                         order by c.ends_at limit 1),
    'focus_live', exists (select 1 from public.room_focus_sessions f
                          where f.room_id = r.id and now() < f.starts_at + make_interval(mins => f.focus_minutes + f.break_minutes))
  );
end;
$$;

-- ---------- ١٠) الصلاحيات ----------
revoke all on function public._rooms_check_challenge_complete(uuid) from public, anon, authenticated;
revoke all on function public._rooms_focus_json(public.room_focus_sessions) from public, anon, authenticated;
revoke all on function public._rooms_award_badges(uuid, uuid) from public, anon, authenticated;
revoke all on function public._rooms_trg_badge_task() from public, anon, authenticated;
revoke all on function public._rooms_trg_badge_focus() from public, anon, authenticated;
revoke all on function public._rooms_trg_challenge_complete() from public, anon, authenticated;
revoke all on function public._rooms_trg_challenge_new() from public, anon, authenticated;
revoke all on function public._rooms_trg_capacity_decided() from public, anon, authenticated;
revoke all on function public._rooms_can_rate(uuid, uuid) from public, anon, authenticated;

revoke all on function public.room_create_challenge(uuid, text, text, text, int, timestamptz, timestamptz) from public, anon;
revoke all on function public.room_update_challenge(uuid, text, text, text, int, timestamptz) from public, anon;
revoke all on function public.room_delete_challenge(uuid) from public, anon;
revoke all on function public.room_challenge_log(uuid, int) from public, anon;
revoke all on function public.room_challenges_overview(uuid) from public, anon;
revoke all on function public.room_focus_start(uuid, uuid, int, int) from public, anon;
revoke all on function public.room_focus_join(uuid) from public, anon;
revoke all on function public.room_focus_complete(uuid) from public, anon;
revoke all on function public.room_focus_current(uuid) from public, anon;
revoke all on function public.room_badges_overview(uuid) from public, anon;
revoke all on function public.room_rating_status(uuid) from public, anon;
revoke all on function public.room_submit_rating(uuid, int, int, int, int) from public, anon;
revoke all on function public.room_request_capacity_change(uuid, int, text) from public, anon;
revoke all on function public.get_room_overview(uuid) from public, anon;
grant execute on function public.room_create_challenge(uuid, text, text, text, int, timestamptz, timestamptz) to authenticated;
grant execute on function public.room_update_challenge(uuid, text, text, text, int, timestamptz) to authenticated;
grant execute on function public.room_delete_challenge(uuid) to authenticated;
grant execute on function public.room_challenge_log(uuid, int) to authenticated;
grant execute on function public.room_challenges_overview(uuid) to authenticated;
grant execute on function public.room_focus_start(uuid, uuid, int, int) to authenticated;
grant execute on function public.room_focus_join(uuid) to authenticated;
grant execute on function public.room_focus_complete(uuid) to authenticated;
grant execute on function public.room_focus_current(uuid) to authenticated;
grant execute on function public.room_badges_overview(uuid) to authenticated;
grant execute on function public.room_rating_status(uuid) to authenticated;
grant execute on function public.room_submit_rating(uuid, int, int, int, int) to authenticated;
grant execute on function public.room_request_capacity_change(uuid, int, text) to authenticated;
grant execute on function public.get_room_overview(uuid) to authenticated;

revoke all on function public.admin_room_ratings_summary() from public, anon;
revoke all on function public.admin_decide_capacity_change(uuid, boolean, numeric, text) from public, anon;
grant execute on function public.admin_room_ratings_summary() to authenticated;
grant execute on function public.admin_decide_capacity_change(uuid, boolean, numeric, text) to authenticated;
