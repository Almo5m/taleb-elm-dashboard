-- ============================================
-- طالب علم — غرف المذاكرة، المرحلة ١ (الأساس)
-- شغّله مرة واحدة في: Supabase Dashboard → SQL Editor → New Query → Run
-- (بعد supabase_setup.sql و supabase_admin.sql و supabase_profile_division_lock.sql)
-- آمن لإعادة التشغيل أكتر من مرة.
--
-- بيعمل: حقل الجنس، مفتاح الإيقاف، الغرف والأعضاء والمقاعد والمدفوعات وأكواد الدعوة،
-- ودوال الطالب والأدمن. كل العمليات الحساسة بدوال security definer، والجداول
-- عليها RLS للقراءة بس (مفيش insert/update/delete من العميل على أي جدول هنا).
--
-- الغرف بتتسلّم **مقفولة** (rooms_control.all.enabled = false) لحد ما تفتحها من اللوحة.
-- ============================================

-- ---------- ١) الجنس (إجباري، ومقفول بعد الاختيار) ----------
alter table public.profiles add column if not exists gender text;
alter table public.profiles drop constraint if exists profiles_gender_check;
alter table public.profiles add constraint profiles_gender_check
  check (gender is null or gender in ('male', 'female'));

-- نفس دالة قفل الصلاحيات والتقسيم (من supabase_profile_division_lock.sql) + قفل الجنس.
create or replace function public.prevent_profile_self_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then
      new.role := old.role;
    end if;
    if new.banned is distinct from old.banned then
      new.banned := old.banned;
    end if;

    -- قفل التقسيم
    if old.system is not null and new.system is distinct from old.system then
      new.system := old.system;
    end if;
    if old.grade is not null and new.grade is distinct from old.grade then
      new.grade := old.grade;
    end if;
    if old.track is not null and new.track is distinct from old.track then
      new.track := old.track;
    end if;
    if new.grade = 'الصف الأول الثانوي' and old.track is null then
      new.track := null;
    end if;

    -- قفل الجنس: بعد الاختيار الأول التغيير من الأدمن بس
    if old.gender is not null and new.gender is distinct from old.gender then
      new.gender := old.gender;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_profile_self_escalation_trigger on public.profiles;
create trigger prevent_profile_self_escalation_trigger
  before update on public.profiles
  for each row execute function public.prevent_profile_self_escalation();

-- ---------- ٢) الإعدادات (بتتزرع مرة، وبعدها بتتعدّل من اللوحة) ----------
-- مقفولة افتراضيًا. enabled = true يعني المستوى شغال.
insert into public.app_settings (key, value)
select 'rooms_control', jsonb_build_object(
  'all',       jsonb_build_object('enabled', false, 'message', 'غرف المذاكرة هتفتح قريبًا، خليك متابعنا'),
  'chat',      jsonb_build_object('enabled', true,  'message', 'المحادثة متوقفة مؤقتًا، هترجع قريبًا'),
  'new_joins', jsonb_build_object('enabled', true,  'message', 'الانضمام للغرف متوقف مؤقتًا'),
  'new_rooms', jsonb_build_object('enabled', true,  'message', 'طلبات الغرف الجديدة متوقفة مؤقتًا')
)
where not exists (select 1 from public.app_settings where key = 'rooms_control');

insert into public.app_settings (key, value)
select 'rooms_limits', jsonb_build_object(
  'max_public_capacity', 30,
  'max_private_capacity', 10,
  'max_rooms_per_student', 3,
  'max_pending_requests_per_student', 2,
  'grace_days', 3,
  'code_attempts_max', 5,
  'code_attempts_window_minutes', 10
)
where not exists (select 1 from public.app_settings where key = 'rooms_limits');

-- ---------- ٣) الجداول ----------
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('public', 'private')),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  description text check (description is null or char_length(description) <= 500),
  goal text check (goal is null or char_length(goal) <= 300),
  requested_purpose text check (requested_purpose is null or char_length(requested_purpose) <= 500),
  audience text not null default 'mixed' check (audience in ('boys', 'girls', 'mixed')),
  duration_type text not null default 'fixed' check (duration_type in ('recurring', 'fixed')),
  period_days int check (period_days is null or period_days > 0),
  starts_at timestamptz,
  ends_at timestamptz,
  min_members int not null default 2 check (min_members >= 1),
  capacity int not null check (capacity >= 2),
  status text not null default 'pending_approval' check (status in
    ('pending_approval', 'rejected', 'forming', 'active', 'grace', 'ended', 'suspended', 'closed')),
  owner_id uuid references auth.users on delete set null,
  payment_scheme text check (payment_scheme is null or payment_scheme in ('owner_pays_all', 'split')),
  is_trial boolean not null default false,
  price_total numeric(10, 2) check (price_total is null or price_total >= 0),
  reject_reason text,
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  activated_at timestamptz,
  check (capacity >= min_members)
);
create index if not exists rooms_owner_idx on public.rooms (owner_id);
create index if not exists rooms_status_idx on public.rooms (status);

create table if not exists public.room_seats (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  seat_no int not null,
  status text not null default 'unpaid' check (status in ('unpaid', 'paid', 'used')),
  payment_id uuid,
  member_user_id uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  unique (room_id, seat_no)
);

create table if not exists public.room_members (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  status text not null default 'active' check (status in ('awaiting_payment', 'active', 'left', 'removed', 'banned')),
  seat_id uuid references public.room_seats on delete set null,
  joined_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (room_id, user_id)
);
create index if not exists room_members_user_idx on public.room_members (user_id);

create table if not exists public.room_payments (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  payer_id uuid references auth.users on delete set null,
  amount numeric(10, 2) not null check (amount >= 0),
  currency text not null default 'EGP',
  scheme text,
  seats_count int not null check (seats_count > 0),
  provider text not null default 'manual' check (provider in ('manual', 'google_play')),
  external_ref text,
  status text not null default 'confirmed' check (status in ('pending', 'confirmed', 'rejected')),
  confirmed_by uuid references auth.users on delete set null,
  confirmed_at timestamptz,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now()
);
create index if not exists room_payments_room_idx on public.room_payments (room_id);

create table if not exists public.room_invite_codes (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  seat_id uuid not null unique references public.room_seats on delete cascade,
  code text not null unique,
  issued_to uuid references auth.users on delete set null,
  used_by uuid references auth.users on delete set null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists room_codes_room_idx on public.room_invite_codes (room_id);

-- محاولات إدخال الأكواد (للحماية من التخمين). مفيش وصول من العميل.
create table if not exists public.room_code_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  success boolean not null,
  attempted_at timestamptz not null default now()
);
create index if not exists room_code_attempts_idx on public.room_code_attempts (user_id, attempted_at desc);

-- سجل فترات الإيقاف الكامل (عشان نمدّد الاشتراكات بمدة الإيقاف)
create table if not exists public.rooms_pause_log (
  id bigint generated always as identity primary key,
  paused_at timestamptz not null default now(),
  resumed_at timestamptz
);

-- ---------- ٤) دوال مساعدة داخلية ----------
create or replace function public._rooms_setting(p_key text)
returns jsonb
language sql stable security definer
set search_path = public
as $$ select value from public.app_settings where key = p_key $$;

create or replace function public._rooms_limit(p_key text, p_default int)
returns int
language sql stable security definer
set search_path = public
as $$
  select coalesce((select (value ->> p_key)::int from public.app_settings where key = 'rooms_limits'), p_default)
$$;

-- بيرمي ROOMS_DISABLED لو المستوى المطلوب (أو الإيقاف الكامل) مقفول.
-- لو إعدادات التحكم مش موجودة أصلًا نعتبر الغرف مقفولة (الأمان أولًا).
create or replace function public._rooms_require(p_level text)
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

create or replace function public._rooms_require_admin()
returns void
language plpgsql stable security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'FORBIDDEN: العملية دي للإدارة بس';
  end if;
end;
$$;

-- كود دعوة من ٨ حروف (من غير الحروف المتشابهة 0/O و1/I/L). العشوائية من gen_random_uuid.
create or replace function public._rooms_new_code()
returns text
language plpgsql
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  idxs constant int[] := array[0, 1, 2, 3, 4, 5, 7, 9]; -- بايتات UUID اللي مفيهاش بتّات إصدار ثابتة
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
    exit when not exists (select 1 from public.room_invite_codes where code = result);
  end loop;
  return result;
end;
$$;

create or replace function public.is_room_member(p_room_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.room_members
    where room_id = p_room_id and user_id = auth.uid() and status in ('active', 'awaiting_payment')
  );
$$;

-- لو الشروط اتحققت تتحول الغرفة من forming لـ active.
--   خاصة: كل المقاعد اتشغلت بأعضاء نشطين. عامة: وصلت للحد الأدنى.
create or replace function public._rooms_maybe_activate(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
  active_count int;
begin
  select * into r from public.rooms where id = p_room_id for update;
  if not found or r.status <> 'forming' then return; end if;

  select count(*) into active_count from public.room_members
  where room_id = p_room_id and status = 'active';

  if (r.kind = 'private' and active_count >= r.capacity)
     or (r.kind = 'public' and active_count >= r.min_members) then
    update public.rooms set
      status = 'active',
      activated_at = now(),
      starts_at = coalesce(starts_at, now()),
      -- المدة بتبدأ من لحظة التفعيل. المؤقتة بتاريخ محدد بتحتفظ بتاريخها.
      ends_at = case
        when duration_type = 'fixed' and ends_at is not null then ends_at
        when period_days is not null then now() + make_interval(days => period_days)
        else ends_at
      end
    where id = p_room_id;
  end if;
end;
$$;

-- ---------- ٥) RLS: قراءة فقط ----------
alter table public.rooms enable row level security;
alter table public.room_seats enable row level security;
alter table public.room_members enable row level security;
alter table public.room_payments enable row level security;
alter table public.room_invite_codes enable row level security;
alter table public.room_code_attempts enable row level security;
alter table public.rooms_pause_log enable row level security;

drop policy if exists "rooms_select" on public.rooms;
create policy "rooms_select" on public.rooms for select
  using (public.is_admin() or owner_id = auth.uid() or public.is_room_member(id));

drop policy if exists "rooms_admin_update" on public.rooms;
create policy "rooms_admin_update" on public.rooms for update
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "room_members_select" on public.room_members;
create policy "room_members_select" on public.room_members for select
  using (user_id = auth.uid() or public.is_room_member(room_id) or public.is_admin());

drop policy if exists "room_seats_select" on public.room_seats;
create policy "room_seats_select" on public.room_seats for select
  using (public.is_admin());

drop policy if exists "room_payments_select" on public.room_payments;
create policy "room_payments_select" on public.room_payments for select
  using (public.is_admin() or payer_id = auth.uid());

-- الكود يشوفه: الأدمن، اللي اتصدر له، ومالك الغرفة (للأكواد اللي بيوزعها بنفسه)
drop policy if exists "room_codes_select" on public.room_invite_codes;
create policy "room_codes_select" on public.room_invite_codes for select
  using (
    public.is_admin()
    or issued_to = auth.uid()
    or (issued_to is null and exists (
      select 1 from public.rooms r where r.id = room_invite_codes.room_id and r.owner_id = auth.uid()))
  );

drop policy if exists "room_attempts_admin" on public.room_code_attempts;
create policy "room_attempts_admin" on public.room_code_attempts for select using (public.is_admin());

drop policy if exists "rooms_pause_admin" on public.rooms_pause_log;
create policy "rooms_pause_admin" on public.rooms_pause_log for select using (public.is_admin());

-- ---------- ٦) دوال الطالب ----------

-- الانضمام بكود. الرسايل الموحدة (من غير ما نفرّق بين كود مش موجود ومستخدم) عشان مفيش تخمين.
create or replace function public.redeem_room_code(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  prof public.profiles%rowtype;
  norm text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  c public.room_invite_codes%rowtype;
  r public.rooms%rowtype;
  fails int;
  max_fails int := public._rooms_limit('code_attempts_max', 5);
  win_min int := public._rooms_limit('code_attempts_window_minutes', 10);
  joined_count int;
begin
  perform public._rooms_require('all');
  perform public._rooms_require('new_joins');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;

  select * into prof from public.profiles where id = uid;
  if not found then raise exception 'NOT_ALLOWED: كمّل بيانات حسابك الأول'; end if;
  if coalesce(prof.banned, false) then
    raise exception 'ACCOUNT_BANNED: حسابك موقوف ومينفعش تنضم لغرف. لو شايف ده بالغلط تواصل معنا';
  end if;
  if prof.gender is null then raise exception 'GENDER_REQUIRED: اختار جنسك الأول من إعدادات الحساب'; end if;

  -- الحماية من التخمين
  select count(*) into fails from public.room_code_attempts
  where user_id = uid and success = false
    and attempted_at > now() - make_interval(mins => win_min);
  if fails >= max_fails then
    raise exception 'CODE_LOCKED: محاولات كتير غلط، جرّب تاني بعد % دقيقة', win_min;
  end if;

  -- ملحوظة: فشل الكود بيرجّع {ok:false} مش exception، لأن الـexception بيلغي تسجيل المحاولة
  -- الفاشلة (نفس الـtransaction)، وبالتالي الحماية من التخمين متشتغلش.
  if length(norm) <> 8 then
    insert into public.room_code_attempts (user_id, success) values (uid, false);
    return jsonb_build_object('ok', false, 'error', 'INVALID_CODE', 'message', 'الكود غلط أو مستخدم قبل كده');
  end if;

  select * into c from public.room_invite_codes where code = norm for update;
  if not found or c.used_by is not null or c.revoked_at is not null
     or (c.issued_to is not null and c.issued_to <> uid) then
    insert into public.room_code_attempts (user_id, success) values (uid, false);
    return jsonb_build_object('ok', false, 'error', 'INVALID_CODE', 'message', 'الكود غلط أو مستخدم قبل كده');
  end if;

  select * into r from public.rooms where id = c.room_id for update;
  if r.status not in ('forming', 'active', 'grace') then
    raise exception 'ROOM_NOT_JOINABLE: الغرفة دي مش متاحة للانضمام دلوقتي';
  end if;

  if (r.audience = 'boys' and prof.gender <> 'male') or (r.audience = 'girls' and prof.gender <> 'female') then
    raise exception 'NOT_ALLOWED: الغرفة دي مش مخصصة لفئتك';
  end if;

  if exists (select 1 from public.room_members
             where room_id = r.id and user_id = uid and status in ('active', 'awaiting_payment')) then
    raise exception 'ALREADY_MEMBER: انت عضو في الغرفة دي أصلًا';
  end if;
  if exists (select 1 from public.room_members
             where room_id = r.id and user_id = uid and status in ('removed', 'banned')) then
    raise exception 'NOT_ALLOWED: مينفعش تنضم للغرفة دي';
  end if;

  select count(*) into joined_count from public.room_members m
  join public.rooms rr on rr.id = m.room_id
  where m.user_id = uid and m.status in ('active', 'awaiting_payment')
    and rr.status in ('forming', 'active', 'grace');
  if joined_count >= public._rooms_limit('max_rooms_per_student', 3) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من الغرف، اخرج من غرفة الأول';
  end if;

  insert into public.room_members (room_id, user_id, role, status, seat_id, joined_at, left_at)
  values (r.id, uid, 'member', 'active', c.seat_id, now(), null)
  on conflict (room_id, user_id) do update
    set status = 'active', seat_id = excluded.seat_id, joined_at = now(), left_at = null, role = 'member';

  update public.room_seats set status = 'used', member_user_id = uid where id = c.seat_id;
  update public.room_invite_codes set used_by = uid, used_at = now() where id = c.id;
  insert into public.room_code_attempts (user_id, success) values (uid, true);

  perform public._rooms_maybe_activate(r.id);

  return jsonb_build_object('ok', true, 'room_id', r.id, 'status', (select status from public.rooms where id = r.id));
end;
$$;

-- طلب غرفة خاصة (بتستنى موافقة الأدمن)
create or replace function public.request_private_room(
  p_name text, p_purpose text, p_members int, p_scheme text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  prof public.profiles%rowtype;
  new_id uuid;
  pending_count int;
begin
  perform public._rooms_require('all');
  perform public._rooms_require('new_rooms');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;

  select * into prof from public.profiles where id = uid;
  if not found then raise exception 'NOT_ALLOWED: كمّل بيانات حسابك الأول'; end if;
  if coalesce(prof.banned, false) then raise exception 'ACCOUNT_BANNED: حسابك موقوف'; end if;
  if prof.gender is null then raise exception 'GENDER_REQUIRED: اختار جنسك الأول من إعدادات الحساب'; end if;

  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 60 then
    raise exception 'INVALID_INPUT: اسم الغرفة لازم يكون من ٢ لـ ٦٠ حرف';
  end if;
  if char_length(btrim(coalesce(p_purpose, ''))) not between 10 and 500 then
    raise exception 'INVALID_INPUT: اكتب الغرض من الغرفة (من ١٠ لـ ٥٠٠ حرف)';
  end if;
  if p_members is null or p_members < 2 or p_members > public._rooms_limit('max_private_capacity', 10) then
    raise exception 'INVALID_INPUT: عدد الأعضاء لازم يكون بين ٢ و %', public._rooms_limit('max_private_capacity', 10);
  end if;
  if p_scheme not in ('owner_pays_all', 'split') then
    raise exception 'INVALID_INPUT: اختار طريقة الدفع';
  end if;

  select count(*) into pending_count from public.rooms
  where owner_id = uid and status = 'pending_approval';
  if pending_count >= public._rooms_limit('max_pending_requests_per_student', 2) then
    raise exception 'ROOMS_LIMIT: عندك طلبات لسه منتظرة المراجعة';
  end if;

  insert into public.rooms (kind, name, requested_purpose, capacity, min_members, payment_scheme,
                            owner_id, created_by, status, audience)
  values ('private', btrim(p_name), btrim(p_purpose), p_members, p_members, p_scheme,
          uid, uid, 'pending_approval', 'mixed')
  returning id into new_id;
  return new_id;
end;
$$;

-- مغادرة الغرفة: العضوية بتبقى left، والمقعد بيفضل مستخدَم (مفيش استرداد ولا نقل)
create or replace function public.leave_room(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  m public.room_members%rowtype;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into m from public.room_members
  where room_id = p_room_id and user_id = uid and status in ('active', 'awaiting_payment') for update;
  if not found then raise exception 'NOT_ALLOWED: انت مش عضو في الغرفة دي'; end if;
  if m.role = 'owner' then
    raise exception 'NOT_ALLOWED: صاحب الغرفة مينفعش يغادرها، تواصل مع الإدارة';
  end if;
  update public.room_members set status = 'left', left_at = now()
  where room_id = p_room_id and user_id = uid;
end;
$$;

-- ملخص الغرفة للأعضاء (عدد الأعضاء النشطين)
create or replace function public.get_room_overview(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
begin
  select * into r from public.rooms where id = p_room_id;
  if not found or not (public.is_admin() or r.owner_id = auth.uid() or public.is_room_member(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return jsonb_build_object(
    'room_id', r.id,
    'active_members', (select count(*) from public.room_members where room_id = r.id and status = 'active'),
    'capacity', r.capacity,
    'min_members', r.min_members,
    'status', r.status,
    'ends_at', r.ends_at
  );
end;
$$;

-- ---------- ٧) دوال الأدمن ----------

create or replace function public._rooms_create_seats(p_room_id uuid, p_capacity int)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  have int;
begin
  select coalesce(max(seat_no), 0) into have from public.room_seats where room_id = p_room_id;
  for i in have + 1 .. p_capacity loop
    insert into public.room_seats (room_id, seat_no) values (p_room_id, i);
  end loop;
end;
$$;

create or replace function public.admin_create_public_room(
  p_name text, p_description text, p_goal text, p_audience text,
  p_min_members int, p_capacity int, p_duration_type text, p_period_days int,
  p_ends_at timestamptz, p_price_total numeric
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  perform public._rooms_require_admin();
  insert into public.rooms (kind, name, description, goal, audience, min_members, capacity,
                            duration_type, period_days, ends_at, price_total, status, created_by)
  values ('public', btrim(p_name), p_description, p_goal, p_audience, p_min_members, p_capacity,
          p_duration_type, p_period_days, p_ends_at, p_price_total, 'forming', auth.uid())
  returning id into new_id;
  perform public._rooms_create_seats(new_id, p_capacity);
  return new_id;
end;
$$;

-- مراجعة طلب غرفة خاصة: قبول (بتحديد السعر والسعة والمدة) أو رفض (بسبب)
create or replace function public.admin_review_room_request(
  p_room_id uuid, p_approve boolean, p_price_total numeric default null,
  p_capacity int default null, p_duration_type text default 'fixed',
  p_period_days int default null, p_ends_at timestamptz default null,
  p_reject_reason text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
  cap int;
begin
  perform public._rooms_require_admin();
  select * into r from public.rooms where id = p_room_id for update;
  if not found or r.kind <> 'private' or r.status <> 'pending_approval' then
    raise exception 'INVALID_INPUT: الطلب مش موجود أو اتراجع قبل كده';
  end if;

  if not p_approve then
    if char_length(btrim(coalesce(p_reject_reason, ''))) < 3 then
      raise exception 'INVALID_INPUT: اكتب سبب الرفض';
    end if;
    update public.rooms set status = 'rejected', reject_reason = btrim(p_reject_reason) where id = p_room_id;
    return;
  end if;

  cap := coalesce(p_capacity, r.capacity);
  if cap < 2 then raise exception 'INVALID_INPUT: السعة لازم تكون ٢ على الأقل'; end if;
  if p_price_total is null then raise exception 'INVALID_INPUT: حدد سعر الغرفة'; end if;
  if p_duration_type not in ('recurring', 'fixed') then raise exception 'INVALID_INPUT: نوع المدة غلط'; end if;
  if p_duration_type = 'recurring' and p_period_days is null then
    raise exception 'INVALID_INPUT: حدد مدة الدورة بالأيام';
  end if;
  if p_duration_type = 'fixed' and p_period_days is null and p_ends_at is null then
    raise exception 'INVALID_INPUT: حدد مدة الغرفة أو تاريخ نهايتها';
  end if;

  update public.rooms set
    status = 'forming', capacity = cap, min_members = cap, price_total = p_price_total,
    duration_type = p_duration_type, period_days = p_period_days, ends_at = p_ends_at,
    reject_reason = null
  where id = p_room_id;

  perform public._rooms_create_seats(p_room_id, cap);

  -- المالك عضو من أول لحظة، بس مقعده مش نشط لحد ما يتأكد دفعه
  insert into public.room_members (room_id, user_id, role, status)
  values (p_room_id, r.owner_id, 'owner', 'awaiting_payment')
  on conflict (room_id, user_id) do nothing;
end;
$$;

-- تأكيد دفع (يدوي): بيعلّم مقاعد مدفوعة وبيصدر الأكواد، وبيجرّب يفعّل الغرفة.
--   - لو الدافع هو المالك: أول مقعد بيروح له، والباقي أكواد بيوزعها.
--   - لو الدافع طالب تاني: كل مقعد ليه كود مخصوص باسمه.
create or replace function public.admin_confirm_payment(
  p_room_id uuid, p_payer_id uuid, p_amount numeric, p_seats int,
  p_external_ref text default null, p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
  pay_id uuid;
  unpaid int;
  s record;
  new_code text;
  codes text[] := '{}';
  owner_seat_given boolean := false;
begin
  perform public._rooms_require_admin();
  select * into r from public.rooms where id = p_room_id for update;
  if not found or r.status not in ('forming', 'active', 'grace') then
    raise exception 'INVALID_INPUT: الغرفة مش في حالة تسمح بتأكيد دفع';
  end if;
  if p_amount is null or p_amount < 0 then raise exception 'INVALID_INPUT: المبلغ غلط'; end if;
  if not exists (select 1 from auth.users where id = p_payer_id) then
    raise exception 'INVALID_INPUT: الدافع مش موجود';
  end if;

  select count(*) into unpaid from public.room_seats where room_id = p_room_id and status = 'unpaid';
  if p_seats is null or p_seats < 1 or p_seats > unpaid then
    raise exception 'INVALID_INPUT: عدد المقاعد غلط (المتاح غير المدفوع: %)', unpaid;
  end if;

  insert into public.room_payments (room_id, payer_id, amount, scheme, seats_count, provider,
                                    external_ref, status, confirmed_by, confirmed_at, note)
  values (p_room_id, p_payer_id, p_amount, r.payment_scheme, p_seats, 'manual',
          p_external_ref, 'confirmed', auth.uid(), now(), p_note)
  returning id into pay_id;

  for s in
    select id from public.room_seats
    where room_id = p_room_id and status = 'unpaid'
    order by seat_no limit p_seats for update
  loop
    update public.room_seats set status = 'paid', payment_id = pay_id where id = s.id;

    if p_payer_id = r.owner_id and not owner_seat_given
       and exists (select 1 from public.room_members
                   where room_id = p_room_id and user_id = p_payer_id and role = 'owner' and status = 'awaiting_payment') then
      update public.room_seats set status = 'used', member_user_id = p_payer_id where id = s.id;
      update public.room_members set status = 'active', seat_id = s.id, joined_at = now()
      where room_id = p_room_id and user_id = p_payer_id;
      owner_seat_given := true;
    else
      new_code := public._rooms_new_code();
      insert into public.room_invite_codes (room_id, seat_id, code, issued_to)
      values (p_room_id, s.id, new_code,
              case when p_payer_id = r.owner_id then null else p_payer_id end);
      codes := codes || new_code;
    end if;
  end loop;

  perform public._rooms_maybe_activate(p_room_id);
  return jsonb_build_object('payment_id', pay_id, 'codes', to_jsonb(codes), 'owner_seat_given', owner_seat_given);
end;
$$;

-- إلغاء كود لسه ما اتستخدمش وإصدار بديل لنفس المقعد (الأدمن بس)
create or replace function public.admin_reissue_code(p_code_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.room_invite_codes%rowtype;
  new_code text;
begin
  perform public._rooms_require_admin();
  select * into c from public.room_invite_codes where id = p_code_id for update;
  if not found or c.used_by is not null then
    raise exception 'INVALID_INPUT: الكود مش موجود أو اتستخدم';
  end if;
  new_code := public._rooms_new_code();
  update public.room_invite_codes set code = new_code, revoked_at = null where id = p_code_id;
  return new_code;
end;
$$;

-- تغيير حالة غرفة يدويًا (تعليق/إغلاق/إنهاء/إعادة تفعيل)
create or replace function public.admin_set_room_status(p_room_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  if p_status not in ('active', 'grace', 'ended', 'suspended', 'closed') then
    raise exception 'INVALID_INPUT: حالة غلط';
  end if;
  update public.rooms set status = p_status where id = p_room_id and status not in ('pending_approval', 'rejected');
  if not found then raise exception 'INVALID_INPUT: الغرفة مش موجودة أو لسه طلب'; end if;
end;
$$;

-- نظرة عامة للأدمن: كل غرفة بعدد أعضائها النشطين ومقاعدها
create or replace function public.admin_rooms_overview()
returns table (
  id uuid, kind text, name text, status text, audience text, capacity int, min_members int,
  price_total numeric, owner_id uuid, owner_name text, active_members bigint,
  seats_paid bigint, seats_total bigint, ends_at timestamptz, created_at timestamptz
)
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  return query
  select r.id, r.kind, r.name, r.status, r.audience, r.capacity, r.min_members, r.price_total,
         r.owner_id, p.name,
         (select count(*) from public.room_members m where m.room_id = r.id and m.status = 'active'),
         (select count(*) from public.room_seats s where s.room_id = r.id and s.status <> 'unpaid'),
         (select count(*) from public.room_seats s where s.room_id = r.id),
         r.ends_at, r.created_at
  from public.rooms r
  left join public.profiles p on p.id = r.owner_id
  order by r.created_at desc;
end;
$$;

-- ---------- ٨) انتهاء المدد (بيتنادى بجدول زمني، وبيقدر الأدمن ينادي عليه يدويًا) ----------
create or replace function public.rooms_tick()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  changed int := 0;
  n int;
  grace_days int := public._rooms_limit('grace_days', 3);
begin
  -- الدورة المدفوعة خلصت: المستمرة بتدخل فترة سماح، والمؤقتة بتنتهي
  update public.rooms set status = case when duration_type = 'recurring' then 'grace' else 'ended' end
  where status = 'active' and ends_at is not null and ends_at < now();
  get diagnostics n = row_count; changed := changed + n;

  update public.rooms set status = 'ended'
  where status = 'grace' and ends_at is not null and ends_at + make_interval(days => grace_days) < now();
  get diagnostics n = row_count; changed := changed + n;

  return changed;
end;
$$;

-- ---------- ٩) تمديد الاشتراكات بمدة الإيقاف الكامل ----------
create or replace function public._rooms_control_changed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  was_on boolean;
  is_on boolean;
  open_id bigint;
  open_at timestamptz;
begin
  if new.key <> 'rooms_control' then return new; end if;
  was_on := coalesce((old.value -> 'all' ->> 'enabled')::boolean, false);
  is_on := coalesce((new.value -> 'all' ->> 'enabled')::boolean, false);

  if was_on and not is_on then
    insert into public.rooms_pause_log (paused_at) values (now());
  elsif is_on and not was_on then
    select id, paused_at into open_id, open_at from public.rooms_pause_log
    where resumed_at is null order by id desc limit 1;
    if open_id is not null then
      update public.rooms_pause_log set resumed_at = now() where id = open_id;
      update public.rooms set ends_at = ends_at + (now() - open_at)
      where status in ('active', 'grace') and ends_at is not null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists rooms_control_changed_trigger on public.app_settings;
create trigger rooms_control_changed_trigger
  after update on public.app_settings
  for each row execute function public._rooms_control_changed();

-- ---------- ١٠) الصلاحيات على الدوال ----------
-- الدوال الداخلية والأدمن مش للـ anon. الطالب المسجل بينادي على دوال الطالب بس،
-- والدوال الإدارية بتتأكد جواها من is_admin().
revoke all on function public._rooms_setting(text) from public, anon, authenticated;
revoke all on function public._rooms_limit(text, int) from public, anon, authenticated;
revoke all on function public._rooms_require(text) from public, anon, authenticated;
revoke all on function public._rooms_require_admin() from public, anon, authenticated;
revoke all on function public._rooms_new_code() from public, anon, authenticated;
revoke all on function public._rooms_maybe_activate(uuid) from public, anon, authenticated;
revoke all on function public._rooms_create_seats(uuid, int) from public, anon, authenticated;
revoke all on function public._rooms_control_changed() from public, anon, authenticated;
revoke all on function public.rooms_tick() from public, anon, authenticated;

revoke all on function public.redeem_room_code(text) from public, anon;
revoke all on function public.request_private_room(text, text, int, text) from public, anon;
revoke all on function public.leave_room(uuid) from public, anon;
revoke all on function public.get_room_overview(uuid) from public, anon;
grant execute on function public.redeem_room_code(text) to authenticated;
grant execute on function public.request_private_room(text, text, int, text) to authenticated;
grant execute on function public.leave_room(uuid) to authenticated;
grant execute on function public.get_room_overview(uuid) to authenticated;
grant execute on function public.is_room_member(uuid) to authenticated;

revoke all on function public.admin_create_public_room(text, text, text, text, int, int, text, int, timestamptz, numeric) from public, anon;
revoke all on function public.admin_review_room_request(uuid, boolean, numeric, int, text, int, timestamptz, text) from public, anon;
revoke all on function public.admin_confirm_payment(uuid, uuid, numeric, int, text, text) from public, anon;
revoke all on function public.admin_reissue_code(uuid) from public, anon;
revoke all on function public.admin_set_room_status(uuid, text) from public, anon;
revoke all on function public.admin_rooms_overview() from public, anon;
grant execute on function public.admin_create_public_room(text, text, text, text, int, int, text, int, timestamptz, numeric) to authenticated;
grant execute on function public.admin_review_room_request(uuid, boolean, numeric, int, text, int, timestamptz, text) to authenticated;
grant execute on function public.admin_confirm_payment(uuid, uuid, numeric, int, text, text) to authenticated;
grant execute on function public.admin_reissue_code(uuid) to authenticated;
grant execute on function public.admin_set_room_status(uuid, text) to authenticated;
grant execute on function public.admin_rooms_overview() to authenticated;

-- ---------- ١١) جدولة انتهاء المدد (اختياري، لو pg_cron متفعّل عندك) ----------
-- select cron.schedule('rooms-tick', '*/30 * * * *', $$select public.rooms_tick()$$);
