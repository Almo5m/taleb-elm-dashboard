-- ============================================
-- طالب علم — غرف المذاكرة، المرحلة ٥: التجارب المجانية، مكافآت الانتظام، الدعوات
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v5. إعادة تشغيله آمنة.
--
-- كل رقم قابل للتعديل من اللوحة (app_settings)، وكل المسارات المجانية بسقف مشترك لكل طالب
-- وسقف على التكلفة (مقاعد المكافآت محدودة لكل غرفة، والتجارب بإنشاء الأدمن بس).
-- ============================================

-- ---------- ١) الإعدادات ----------
insert into public.app_settings (key, value)
select 'rooms_trial', '{"max_per_student": 1}'::jsonb
where not exists (select 1 from public.app_settings where key = 'rooms_trial');

-- المكافآت مقفولة افتراضيًا لحد ما تفتحها
insert into public.app_settings (key, value)
select 'rooms_rewards', '{"enabled": false, "days_required": 12, "window_days": 30, "min_minutes_per_day": 20, "pass_validity_days": 30, "max_passes_per_month": 1}'::jsonb
where not exists (select 1 from public.app_settings where key = 'rooms_rewards');

-- mode: open = الغرف لكل الطلاب | invite_only = بالدعوة بس
insert into public.app_settings (key, value)
select 'rooms_access', '{"mode": "open"}'::jsonb
where not exists (select 1 from public.app_settings where key = 'rooms_access');

insert into public.app_settings (key, value)
select 'rooms_invites', '{"codes_per_member": 3, "activation_days": 3, "max_bonus_codes": 5}'::jsonb
where not exists (select 1 from public.app_settings where key = 'rooms_invites');

update public.app_settings
set value = value || case when value ? 'max_free_rooms_per_student' then '{}'::jsonb else '{"max_free_rooms_per_student": 1}'::jsonb end
where key = 'rooms_limits';

-- ---------- ٢) الأعمدة والجداول ----------
-- مقاعد مكافآت في الغرفة العامة (بتتحدد من اللوحة). 0 = الغرفة مش مؤهلة للمكافآت.
alter table public.rooms add column if not exists reward_seat_quota int not null default 0;
alter table public.rooms add column if not exists reward_seats_used int not null default 0;
alter table public.rooms drop constraint if exists rooms_reward_quota_check;
alter table public.rooms add constraint rooms_reward_quota_check check (reward_seat_quota >= 0 and reward_seats_used >= 0);

create table if not exists public.room_trials (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  room_id uuid not null references public.rooms on delete cascade,
  started_at timestamptz not null default now(),
  unique (user_id, room_id)
);

-- أيام المذاكرة الموثوقة (بتتسجل بـtrigger على user_stats، مش من العميل مباشرة)
create table if not exists public.room_study_days (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  minutes int not null default 0 check (minutes >= 0),
  primary key (user_id, day)
);
create table if not exists public.room_study_state (
  user_id uuid primary key references auth.users on delete cascade,
  last_hours numeric not null default 0,
  last_synced_at timestamptz not null default now()
);

create table if not exists public.room_reward_passes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_room_id uuid references public.rooms on delete set null
);
create index if not exists room_reward_passes_user_idx on public.room_reward_passes (user_id, issued_at desc);

-- الوصول بالدعوة: مين له وصول لنظام الغرف لما الوضع invite_only
create table if not exists public.room_access (
  user_id uuid primary key references auth.users on delete cascade,
  via text not null check (via in ('invite', 'admin')),
  invited_by uuid references auth.users on delete set null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz
);
create table if not exists public.room_app_invites (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  owner_id uuid not null references auth.users on delete cascade,
  bonus boolean not null default false,
  for_invitee uuid unique references auth.users on delete set null,
  used_by uuid references auth.users on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists room_app_invites_owner_idx on public.room_app_invites (owner_id);

alter table public.room_trials enable row level security;
alter table public.room_study_days enable row level security;
alter table public.room_study_state enable row level security;
alter table public.room_reward_passes enable row level security;
alter table public.room_access enable row level security;
alter table public.room_app_invites enable row level security;
drop policy if exists "room_trials_select" on public.room_trials;
create policy "room_trials_select" on public.room_trials for select using (public.is_admin());
drop policy if exists "room_study_days_select" on public.room_study_days;
create policy "room_study_days_select" on public.room_study_days for select using (public.is_admin());
drop policy if exists "room_study_state_select" on public.room_study_state;
create policy "room_study_state_select" on public.room_study_state for select using (public.is_admin());
drop policy if exists "room_reward_passes_select" on public.room_reward_passes;
create policy "room_reward_passes_select" on public.room_reward_passes for select using (public.is_admin() or user_id = auth.uid());
drop policy if exists "room_access_select" on public.room_access;
create policy "room_access_select" on public.room_access for select using (public.is_admin());
drop policy if exists "room_app_invites_select" on public.room_app_invites;
create policy "room_app_invites_select" on public.room_app_invites for select using (public.is_admin() or owner_id = auth.uid());

-- ---------- ٣) تسجيل أيام المذاكرة بشكل موثوق ----------
-- user_stats بيتكتب من جهاز الطالب (ينفع يتزوّر). عشان المكافآت، بنحسب أيام المذاكرة من فرق
-- الساعات بين مزامنتين، ومحدود بالوقت الحقيقي اللي عدّى على السيرفر: مستحيل تذاكر ساعات أكتر من
-- الوقت اللي فات. وفوقها حد أقصى ١٦ ساعة في اليوم. (التزوير لسه ممكن بالمزامنة المتكررة، بس الضرر
-- محدود بسقف المقاعد المجانية.) مفيش تعديل على user_stats نفسه، فالتصنيف شغال زي ما هو.
create or replace function public._rooms_log_study()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st public.room_study_state%rowtype;
  delta_min numeric;
  elapsed_min numeric;
  credit int;
  today date := (now() at time zone 'Africa/Cairo')::date;
begin
  select * into st from public.room_study_state where user_id = new.user_id;
  if not found then
    -- أول مزامنة: خط أساس بس، من غير تسجيل أيام (التاريخ القديم مش موثوق)
    insert into public.room_study_state (user_id, last_hours, last_synced_at)
    values (new.user_id, coalesce(new.total_study_hours, 0), now());
    return new;
  end if;

  delta_min := (coalesce(new.total_study_hours, 0) - st.last_hours) * 60;
  if delta_min > 0 then
    elapsed_min := extract(epoch from (now() - st.last_synced_at)) / 60;
    credit := floor(least(delta_min, elapsed_min, 960));
    if credit > 0 then
      insert into public.room_study_days (user_id, day, minutes) values (new.user_id, today, credit)
      on conflict (user_id, day) do update set minutes = least(room_study_days.minutes + excluded.minutes, 960);
    end if;
  end if;
  update public.room_study_state set last_hours = coalesce(new.total_study_hours, 0), last_synced_at = now()
  where user_id = new.user_id;
  return new;
end;
$$;

do $$
begin
  if to_regclass('public.user_stats') is not null then
    drop trigger if exists rooms_log_study on public.user_stats;
    create trigger rooms_log_study after insert or update of total_study_hours on public.user_stats
      for each row execute function public._rooms_log_study();
  end if;
end $$;

-- ---------- ٤) الوصول بالدعوة ----------
create or replace function public._rooms_has_access(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select case
    when coalesce((select value ->> 'mode' from public.app_settings where key = 'rooms_access'), 'open') <> 'invite_only' then true
    else public.is_admin()
         or exists (select 1 from public.room_access where user_id = p_user_id and revoked_at is null)
         -- اللي عضو فعلًا في غرفة بيفضل له وصول (عشان تفعيل الوضع مايقفلش على الأعضاء الحاليين)
         or exists (select 1 from public.room_members where user_id = p_user_id and status in ('active', 'awaiting_payment'))
  end
$$;

-- نفس منطق v1 (الإيقاف بالمستويات) من غير فحص الوصول: بنستخدمه لدوال إدخال كود الدعوة نفسها
create or replace function public._rooms_require_open(p_level text)
returns void
language plpgsql stable security definer
set search_path = public
as $$
declare
  c jsonb := public._rooms_setting('rooms_control');
  lvl jsonb;
begin
  lvl := c -> 'all';
  if c is null or lvl is null or coalesce((lvl ->> 'enabled')::boolean, false) = false then
    raise exception 'ROOMS_DISABLED: %', coalesce(nullif(lvl ->> 'message', ''), 'غرف المذاكرة متوقفة حاليًا');
  end if;
  if p_level <> 'all' then
    lvl := c -> p_level;
    if lvl is not null and coalesce((lvl ->> 'enabled')::boolean, true) = false then
      raise exception 'ROOMS_DISABLED: %', coalesce(nullif(lvl ->> 'message', ''), 'الخدمة دي متوقفة مؤقتًا');
    end if;
  end if;
end;
$$;

-- الدالة الأصلية اللي كل الدوال بتناديها: دلوقتي بتفحص الإيقاف + الوصول بالدعوة
create or replace function public._rooms_require(p_level text)
returns void
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_open(p_level);
  if auth.uid() is not null and not public._rooms_has_access(auth.uid()) then
    raise exception 'ROOMS_INVITE_ONLY: غرف المذاكرة بالدعوة حاليًا. اطلب كود دعوة من صاحبك اللي عنده وصول';
  end if;
end;
$$;

create or replace function public.rooms_access_status()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'mode', coalesce((select value ->> 'mode' from public.app_settings where key = 'rooms_access'), 'open'),
    'has_access', case when auth.uid() is null then false else public._rooms_has_access(auth.uid()) end
  )
$$;

create or replace function public._rooms_new_invite_code()
returns text
language plpgsql
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  idxs constant int[] := array[0, 1, 2, 3, 4, 5, 7, 9];
  bytes bytea;
  result text;
  i int;
begin
  loop
    bytes := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    result := '';
    for i in 1..8 loop
      result := result || substr(alphabet, (get_byte(bytes, idxs[i]) % 31) + 1, 1);
    end loop;
    -- مفيش تعارض مع أكواد المقاعد ولا أكواد الدعوة التانية
    exit when not exists (select 1 from public.room_app_invites where code = result)
          and not exists (select 1 from public.room_invite_codes where code = result);
  end loop;
  return result;
end;
$$;

-- دخول الوصول بكود دعوة (متاح حتى لو الطالب لسه معندوش وصول)
create or replace function public.redeem_app_invite(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  norm text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  inv public.room_app_invites%rowtype;
  fails int;
  max_fails int := public._rooms_limit('code_attempts_max', 5);
  win_min int := public._rooms_limit('code_attempts_window_minutes', 10);
begin
  perform public._rooms_require_open('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if exists (select 1 from public.room_access where user_id = uid and revoked_at is null) then
    raise exception 'ALREADY_MEMBER: عندك وصول لغرف المذاكرة بالفعل';
  end if;

  select count(*) into fails from public.room_code_attempts
  where user_id = uid and success = false and attempted_at > now() - make_interval(mins => win_min);
  if fails >= max_fails then
    raise exception 'CODE_LOCKED: محاولات كتير غلط، جرّب تاني بعد % دقيقة', win_min;
  end if;

  if length(norm) = 8 then
    select * into inv from public.room_app_invites where code = norm for update;
  end if;
  if inv.id is null or inv.used_by is not null or inv.owner_id = uid
     or not exists (select 1 from public.room_access a where a.user_id = inv.owner_id and a.revoked_at is null)
        and not exists (select 1 from public.room_members m where m.user_id = inv.owner_id and m.status in ('active', 'awaiting_payment')) then
    insert into public.room_code_attempts (user_id, success) values (uid, false);
    return jsonb_build_object('ok', false, 'error', 'INVALID_CODE', 'message', 'كود الدعوة غلط أو مستخدم قبل كده');
  end if;

  insert into public.room_access (user_id, via, invited_by) values (uid, 'invite', inv.owner_id)
  on conflict (user_id) do update set via = 'invite', invited_by = excluded.invited_by, granted_at = now(), revoked_at = null;
  update public.room_app_invites set used_by = uid, used_at = now() where id = inv.id;
  insert into public.room_code_attempts (user_id, success) values (uid, true);
  perform public._rooms_notify(inv.owner_id, null, 'invite_used', 'صاحبك دخل بكود دعوتك',
    'واحد من أصحابك استخدم كود دعوتك وبقى عنده وصول لغرف المذاكرة.', 'invite:' || inv.id::text);
  return jsonb_build_object('ok', true);
end;
$$;

-- دعواتي: الأكواد (بتتولّد لحد الحصة)، وبونص لما المدعو يتفعّل (يذاكر X أيام)
create or replace function public.my_invites()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  quota int := public._rooms_limit_from('rooms_invites', 'codes_per_member', 3);
  act_days int := public._rooms_limit_from('rooms_invites', 'activation_days', 3);
  max_bonus int := public._rooms_limit_from('rooms_invites', 'max_bonus_codes', 5);
  min_min int := public._rooms_limit_from('rooms_rewards', 'min_minutes_per_day', 20);
  base_count int;
  bonus_count int;
  inv record;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;

  -- بونص: كل مدعو اتفعّل (ذاكر act_days يوم على الأقل بعد دخوله) بيجيب كود زيادة، لحد سقف
  select count(*) into bonus_count from public.room_app_invites where owner_id = uid and bonus;
  for inv in select a.user_id, a.granted_at from public.room_access a
             where a.invited_by = uid and a.via = 'invite' and a.revoked_at is null
               and not exists (select 1 from public.room_app_invites b where b.for_invitee = a.user_id) loop
    exit when bonus_count >= max_bonus;
    if (select count(*) from public.room_study_days d
        where d.user_id = inv.user_id and d.day >= (inv.granted_at at time zone 'Africa/Cairo')::date and d.minutes >= min_min) >= act_days then
      insert into public.room_app_invites (code, owner_id, bonus, for_invitee)
      values (public._rooms_new_invite_code(), uid, true, inv.user_id);
      bonus_count := bonus_count + 1;
      perform public._rooms_notify(uid, null, 'invite_bonus', 'كسبت كود دعوة جديد',
        'صاحبك اللي دعيته بقى منتظم في المذاكرة، فكسبت كود دعوة زيادة.', 'bonus:' || inv.user_id::text);
    end if;
  end loop;

  -- الأكواد الأساسية: لحد الحصة
  select count(*) into base_count from public.room_app_invites where owner_id = uid and not bonus;
  while base_count < quota loop
    insert into public.room_app_invites (code, owner_id) values (public._rooms_new_invite_code(), uid);
    base_count := base_count + 1;
  end loop;

  return jsonb_build_object(
    'quota', quota,
    'codes', coalesce((select jsonb_agg(jsonb_build_object('code', i.code, 'used', i.used_by is not null, 'bonus', i.bonus) order by i.created_at, i.code)
                       from public.room_app_invites i where i.owner_id = uid), '[]'::jsonb),
    'invited_count', (select count(*) from public.room_app_invites where owner_id = uid and used_by is not null),
    'activated_count', (select count(*) from public.room_app_invites where owner_id = uid and for_invitee is not null)
  );
end;
$$;

-- قراءة رقم من مفتاح إعدادات (مفتاح، حقل، افتراضي)
create or replace function public._rooms_limit_from(p_key text, p_field text, p_default int)
returns int
language sql stable security definer
set search_path = public
as $$
  select coalesce((select (value ->> p_field)::int from public.app_settings where key = p_key), p_default)
$$;

-- للأدمن: منح/سحب الوصول، أكواد زيادة، وأكتر الطلاب انتظامًا (لبداية الدعوات)
create or replace function public.admin_set_rooms_access(p_user_id uuid, p_grant boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'INVALID_INPUT: الطالب مش موجود'; end if;
  if p_grant then
    insert into public.room_access (user_id, via) values (p_user_id, 'admin')
    on conflict (user_id) do update set revoked_at = null, granted_at = now(), via = case when room_access.via = 'invite' then 'invite' else 'admin' end;
  else
    update public.room_access set revoked_at = now() where user_id = p_user_id;
  end if;
end;
$$;

create or replace function public.admin_grant_invites(p_user_id uuid, p_count int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  i int;
begin
  perform public._rooms_require_admin();
  if p_count is null or p_count < 1 or p_count > 20 then raise exception 'INVALID_INPUT: العدد من ١ لـ ٢٠'; end if;
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'INVALID_INPUT: الطالب مش موجود'; end if;
  for i in 1..p_count loop
    insert into public.room_app_invites (code, owner_id, bonus) values (public._rooms_new_invite_code(), p_user_id, true);
  end loop;
  return p_count;
end;
$$;

create or replace function public.admin_top_consistent_students(p_days int default 30, p_limit int default 50)
returns table (user_id uuid, name text, study_days bigint, total_minutes bigint, has_access boolean)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  return query
  select d.user_id, p.name, count(*) filter (where d.minutes >= public._rooms_limit_from('rooms_rewards', 'min_minutes_per_day', 20)),
         sum(d.minutes)::bigint,
         exists (select 1 from public.room_access a where a.user_id = d.user_id and a.revoked_at is null)
  from public.room_study_days d join public.profiles p on p.id = d.user_id
  where d.day >= (now() at time zone 'Africa/Cairo')::date - greatest(coalesce(p_days, 30), 1)
  group by d.user_id, p.name
  order by 3 desc, 4 desc
  limit least(greatest(coalesce(p_limit, 50), 1), 500);
end;
$$;

-- ---------- ٥) التجارب المجانية ----------
create or replace function public._rooms_free_count(p_user_id uuid)
returns int
language sql stable security definer
set search_path = public
as $$
  select count(*)::int from public.room_seats s
  join public.rooms r on r.id = s.room_id
  join public.room_members m on m.room_id = s.room_id and m.user_id = s.member_user_id and m.status = 'active'
  where s.member_user_id = p_user_id and s.payment_id is null and s.status = 'used' and r.status in ('forming', 'active', 'grace')
$$;

-- الأدمن بس بينشئ غرف التجربة. المدة بالأيام من لحظة تشغيل الغرفة.
create or replace function public.admin_create_trial_room(
  p_name text, p_description text, p_goal text, p_audience text,
  p_min_members int, p_capacity int, p_duration_days int
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  perform public._rooms_require_admin();
  if p_duration_days is null or p_duration_days < 1 or p_duration_days > 60 then
    raise exception 'INVALID_INPUT: مدة التجربة من ١ لـ ٦٠ يوم';
  end if;
  insert into public.rooms (kind, name, description, goal, audience, min_members, capacity, duration_type, period_days,
                            price_total, seat_price, is_trial, status, created_by)
  values ('public', btrim(p_name), p_description, p_goal, p_audience, p_min_members, p_capacity, 'fixed', p_duration_days,
          0, 0, true, 'forming', auth.uid())
  returning id into new_id;
  perform public._rooms_create_seats(new_id, p_capacity);
  return new_id;
end;
$$;

create or replace function public.join_trial_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
  seat uuid;
  max_trials int := public._rooms_limit_from('rooms_trial', 'max_per_student', 1);
begin
  perform public._rooms_require('all');
  perform public._rooms_require('new_joins');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into r from public.rooms where id = p_room_id for update;
  if not found or not r.is_trial or r.kind <> 'public' or r.status not in ('forming', 'active') then
    raise exception 'NOT_ALLOWED: الغرفة دي مش غرفة تجربة متاحة';
  end if;
  if (select count(*) from public.room_trials where user_id = uid) >= max_trials then
    raise exception 'ROOMS_LIMIT: استخدمت فرص التجربة المجانية المتاحة ليك';
  end if;
  if public._rooms_free_count(uid) >= public._rooms_limit('max_free_rooms_per_student', 1) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من الغرف المجانية في نفس الوقت';
  end if;
  select id into seat from public.room_seats where room_id = p_room_id and status = 'unpaid' order by seat_no limit 1 for update skip locked;
  if seat is null then raise exception 'NOT_ALLOWED: مفيش مقاعد فاضية في غرفة التجربة'; end if;
  update public.room_seats set status = 'paid' where id = seat;  -- مقعد مجاني: من غير دفعة
  perform public._rooms_add_member(p_room_id, uid, seat);        -- بيرمي لو الطالب مينفعش، والمقعد بيرجع
  insert into public.room_trials (user_id, room_id) values (uid, p_room_id);
  perform public._rooms_maybe_activate(p_room_id);
  return jsonb_build_object('ok', true, 'room_id', p_room_id, 'trials_left', greatest(max_trials - (select count(*) from public.room_trials where user_id = uid), 0));
end;
$$;

-- ---------- ٦) مكافآت الانتظام ----------
create or replace function public._rooms_reward_days(p_user_id uuid)
returns int
language sql stable security definer
set search_path = public
as $$
  select count(*)::int from public.room_study_days d
  where d.user_id = p_user_id
    and d.day > (now() at time zone 'Africa/Cairo')::date - public._rooms_limit_from('rooms_rewards', 'window_days', 30)
    and d.minutes >= public._rooms_limit_from('rooms_rewards', 'min_minutes_per_day', 20)
$$;

create or replace function public.my_reward_status()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cfg jsonb := coalesce(public._rooms_setting('rooms_rewards'), '{}'::jsonb);
  enabled boolean := coalesce((cfg ->> 'enabled')::boolean, false);
  req int := public._rooms_limit_from('rooms_rewards', 'days_required', 12);
  done int;
  p public.room_reward_passes%rowtype;
  month_start timestamptz := date_trunc('month', now() at time zone 'Africa/Cairo') at time zone 'Africa/Cairo';
  issued_month int;
  max_month int := public._rooms_limit_from('rooms_rewards', 'max_passes_per_month', 1);
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  done := public._rooms_reward_days(uid);
  select * into p from public.room_reward_passes where user_id = uid and used_at is null and expires_at > now() order by issued_at desc limit 1;
  select count(*) into issued_month from public.room_reward_passes where user_id = uid and issued_at >= month_start;
  return jsonb_build_object(
    'enabled', enabled,
    'days_done', done, 'days_required', req,
    'window_days', public._rooms_limit_from('rooms_rewards', 'window_days', 30),
    'min_minutes', public._rooms_limit_from('rooms_rewards', 'min_minutes_per_day', 20),
    'has_pass', p.id is not null, 'pass_expires_at', p.expires_at,
    'passes_this_month', issued_month, 'max_passes_per_month', max_month,
    'can_claim', enabled and p.id is null and done >= req and issued_month < max_month
  );
end;
$$;

create or replace function public.claim_reward_pass()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  st jsonb;
  new_pass public.room_reward_passes%rowtype;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  perform pg_advisory_xact_lock(hashtext('reward:' || uid::text));  -- بيمنع الاستلام المتزامن مرتين
  st := public.my_reward_status();
  if not (st ->> 'enabled')::boolean then raise exception 'NOT_ALLOWED: مكافآت الانتظام مش متاحة دلوقتي'; end if;
  if (st ->> 'has_pass')::boolean then raise exception 'NOT_ALLOWED: عندك تذكرة صالحة بالفعل، استخدمها الأول'; end if;
  if (st ->> 'passes_this_month')::int >= (st ->> 'max_passes_per_month')::int then
    raise exception 'NOT_ALLOWED: خدت الحد الأقصى من التذاكر الشهر ده';
  end if;
  if (st ->> 'days_done')::int < (st ->> 'days_required')::int then
    raise exception 'NOT_ALLOWED: محتاج % أيام مذاكرة منتظمة في آخر % يوم، وإنت عملت %',
      st ->> 'days_required', st ->> 'window_days', st ->> 'days_done';
  end if;
  insert into public.room_reward_passes (user_id, expires_at)
  values (uid, now() + make_interval(days => public._rooms_limit_from('rooms_rewards', 'pass_validity_days', 30)))
  returning * into new_pass;
  perform public._rooms_notify(uid, null, 'reward_pass', 'كسبت تذكرة غرفة مجانية',
    'برافو على انتظامك! تقدر تستخدم التذكرة في أي غرفة مؤهلة للمكافآت.', 'pass:' || new_pass.id::text);
  return jsonb_build_object('pass_id', new_pass.id, 'expires_at', new_pass.expires_at);
end;
$$;

create or replace function public.use_reward_pass(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
  pass public.room_reward_passes%rowtype;
  seat uuid;
begin
  perform public._rooms_require('all');
  perform public._rooms_require('new_joins');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  perform pg_advisory_xact_lock(hashtext('reward:' || uid::text));
  select * into pass from public.room_reward_passes where user_id = uid and used_at is null and expires_at > now()
  order by expires_at limit 1 for update;
  if not found then raise exception 'NOT_ALLOWED: معندكش تذكرة مكافأة صالحة'; end if;
  select * into r from public.rooms where id = p_room_id for update;
  if not found or r.kind <> 'public' or r.status not in ('forming', 'active') then
    raise exception 'NOT_ALLOWED: الغرفة دي مش متاحة';
  end if;
  if r.reward_seat_quota - r.reward_seats_used <= 0 then
    raise exception 'NOT_ALLOWED: مقاعد المكافآت في الغرفة دي خلصت أو الغرفة مش مؤهلة';
  end if;
  if public._rooms_free_count(uid) >= public._rooms_limit('max_free_rooms_per_student', 1) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من الغرف المجانية في نفس الوقت';
  end if;
  select id into seat from public.room_seats where room_id = p_room_id and status = 'unpaid' order by seat_no limit 1 for update skip locked;
  if seat is null then raise exception 'NOT_ALLOWED: مفيش مقاعد فاضية في الغرفة'; end if;
  update public.room_seats set status = 'paid' where id = seat;
  perform public._rooms_add_member(p_room_id, uid, seat);
  update public.rooms set reward_seats_used = reward_seats_used + 1 where id = p_room_id;
  update public.room_reward_passes set used_at = now(), used_room_id = p_room_id where id = pass.id;
  perform public._rooms_maybe_activate(p_room_id);
  return jsonb_build_object('ok', true, 'room_id', p_room_id);
end;
$$;

-- ---------- ٧) الكتالوج: مع التجارب ومقاعد المكافآت ----------
drop function if exists public.list_public_rooms();
create or replace function public.list_public_rooms()
returns table (
  id uuid, name text, description text, goal text, audience text, status text,
  min_members int, capacity int, active_members bigint, seats_left bigint,
  seat_price numeric, duration_type text, period_days int,
  starts_at timestamptz, ends_at timestamptz, is_member boolean, audience_ok boolean,
  is_trial boolean, reward_seats_left int
)
language plpgsql stable security definer
set search_path = public
as $$
declare
  g text;
begin
  perform public._rooms_require('all');
  if auth.uid() is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select p.gender into g from public.profiles p where p.id = auth.uid();

  return query
  select r.id, r.name, r.description, r.goal, r.audience, r.status,
         r.min_members, r.capacity,
         (select count(*) from public.room_members m where m.room_id = r.id and m.status = 'active'),
         (select count(*) from public.room_seats s where s.room_id = r.id and s.status = 'unpaid'),
         r.seat_price, r.duration_type, r.period_days, r.starts_at, r.ends_at,
         exists (select 1 from public.room_members m
                 where m.room_id = r.id and m.user_id = auth.uid() and m.status in ('active', 'awaiting_payment')),
         (r.audience = 'mixed' or g is null or (r.audience = 'boys' and g = 'male') or (r.audience = 'girls' and g = 'female')),
         r.is_trial,
         greatest(r.reward_seat_quota - r.reward_seats_used, 0)
  from public.rooms r
  where r.kind = 'public' and r.status in ('forming', 'active')
  order by r.created_at desc;
end;
$$;

-- ---------- ٨) الصلاحيات ----------
revoke all on function public._rooms_log_study() from public, anon, authenticated;
revoke all on function public._rooms_has_access(uuid) from public, anon, authenticated;
revoke all on function public._rooms_require_open(text) from public, anon, authenticated;
revoke all on function public._rooms_require(text) from public, anon, authenticated;
revoke all on function public._rooms_new_invite_code() from public, anon, authenticated;
revoke all on function public._rooms_limit_from(text, text, int) from public, anon, authenticated;
revoke all on function public._rooms_free_count(uuid) from public, anon, authenticated;
revoke all on function public._rooms_reward_days(uuid) from public, anon, authenticated;

revoke all on function public.rooms_access_status() from public, anon;
revoke all on function public.redeem_app_invite(text) from public, anon;
revoke all on function public.my_invites() from public, anon;
revoke all on function public.join_trial_room(uuid) from public, anon;
revoke all on function public.my_reward_status() from public, anon;
revoke all on function public.claim_reward_pass() from public, anon;
revoke all on function public.use_reward_pass(uuid) from public, anon;
revoke all on function public.list_public_rooms() from public, anon;
grant execute on function public.rooms_access_status() to authenticated;
grant execute on function public.redeem_app_invite(text) to authenticated;
grant execute on function public.my_invites() to authenticated;
grant execute on function public.join_trial_room(uuid) to authenticated;
grant execute on function public.my_reward_status() to authenticated;
grant execute on function public.claim_reward_pass() to authenticated;
grant execute on function public.use_reward_pass(uuid) to authenticated;
grant execute on function public.list_public_rooms() to authenticated;

revoke all on function public.admin_set_rooms_access(uuid, boolean) from public, anon;
revoke all on function public.admin_grant_invites(uuid, int) from public, anon;
revoke all on function public.admin_top_consistent_students(int, int) from public, anon;
revoke all on function public.admin_create_trial_room(text, text, text, text, int, int, int) from public, anon;
grant execute on function public.admin_set_rooms_access(uuid, boolean) to authenticated;
grant execute on function public.admin_grant_invites(uuid, int) to authenticated;
grant execute on function public.admin_top_consistent_students(int, int) to authenticated;
grant execute on function public.admin_create_trial_room(text, text, text, text, int, int, int) to authenticated;
