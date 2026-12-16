-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ٨: جلسة المذاكرة + بروفايل الرومات
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v7. إعادة تشغيله آمنة.
--
-- الفكرة: الغرفة جزئين — المحادثة (زي ما هي، مالمسناهاش) وجلسة مذاكرة حيّة:
--   - أي عضو يبدأ جلسة (لو مفيش واحدة شغالة) ولها حد أقصى بالساعات (rooms.session_max_minutes).
--   - الطلاب بيدخلوا ويطلعوا، والسيرفر هو اللي بيحسب كل طالب قعد قد إيه (نبضة كل دقيقة).
--   - الترتيب على أساس وقت القعاد الفعلي. مفيش ثقة في ساعة الجهاز.
--   - كل طالب له بروفايل رومات: اسمه الحقيقي أو اسم مستعار، وصورة (حسابه / جاهزة / مرفوعة).
-- ============================================

-- ---------- ١) الإعدادات والأعمدة ----------
insert into public.app_settings (key, value)
select 'rooms_study', jsonb_build_object(
  'beat_max_gap_seconds', 150,       -- أكبر فجوة بين نبضتين بتتحسب (أكبر من كده = انقطاع، مبيتحسبش)
  'recent_seconds', 150,             -- "شغال دلوقتي" = آخر نبضة من أقل من كده
  'idle_close_minutes', 30,          -- الجلسة اللي محدش فيها ٣٠ دقيقة بتتقفل لوحدها
  'max_sessions_per_day', 6,         -- أقصى عدد جلسات تتبدي في الغرفة في اليوم
  'board_limit', 50
)
where not exists (select 1 from public.app_settings where key = 'rooms_study');

-- مستوى إيقاف مستقل لجلسات المذاكرة من لوحة التحكم (rooms_control.study)
update public.app_settings
set value = value || jsonb_build_object('study', jsonb_build_object('enabled', true, 'message', 'جلسات المذاكرة متوقفة مؤقتًا، هترجع قريبًا'))
where key = 'rooms_control' and not (value ? 'study');

alter table public.rooms add column if not exists session_max_minutes int not null default 480;
alter table public.rooms drop constraint if exists rooms_session_max_minutes_check;
alter table public.rooms add constraint rooms_session_max_minutes_check check (session_max_minutes between 30 and 960);

-- ---------- ٢) الجداول (مفيش وصول مباشر من العميل: كله بدوال RPC) ----------
create table if not exists public.room_profiles (
  user_id uuid primary key references auth.users on delete cascade,
  display_mode text not null default 'real' check (display_mode in ('real', 'alias')),
  alias text check (alias is null or char_length(alias) between 2 and 20),
  avatar_kind text not null default 'account' check (avatar_kind in ('account', 'preset', 'upload')),
  avatar_preset text check (avatar_preset is null or avatar_preset ~ '^[a-z0-9_]{1,20}$'),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500),
  updated_at timestamptz not null default now(),
  check (display_mode = 'real' or alias is not null),
  -- المستعار مينفعش يظهر بصورة حسابه (ده هيكشف هويته)
  check (display_mode = 'real' or avatar_kind <> 'account')
);

-- رمز عشوائي لمسار صورة الرومات: الرابط مبيحتويش user_id، فمفيش حد يقدر يربط الاسم المستعار بحساب الطالب
alter table public.room_profiles add column if not exists upload_token uuid not null default gen_random_uuid();

-- bucket منفصل لصور الرومات (عام للعرض، والكتابة بس في فولدر الرمز بتاع الطالب نفسه)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-avatars', 'room-avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public._room_avatar_folder_ok(p_folder text)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select p_folder is not null and exists (
    select 1 from public.room_profiles where user_id = auth.uid() and upload_token::text = p_folder)
$$;
revoke all on function public._room_avatar_folder_ok(text) from public, anon;
grant execute on function public._room_avatar_folder_ok(text) to authenticated;

drop policy if exists "room avatars public read" on storage.objects;
create policy "room avatars public read" on storage.objects for select using (bucket_id = 'room-avatars');
drop policy if exists "room avatars owner insert" on storage.objects;
create policy "room avatars owner insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'room-avatars' and public._room_avatar_folder_ok((storage.foldername(name))[1]));
drop policy if exists "room avatars owner update" on storage.objects;
create policy "room avatars owner update" on storage.objects for update to authenticated
  using (bucket_id = 'room-avatars' and public._room_avatar_folder_ok((storage.foldername(name))[1]));
drop policy if exists "room avatars owner delete" on storage.objects;
create policy "room avatars owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'room-avatars' and public._room_avatar_folder_ok((storage.foldername(name))[1]));

create table if not exists public.room_study_sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  started_by uuid references auth.users on delete set null,
  starts_at timestamptz not null default now(),
  max_minutes int not null check (max_minutes between 30 and 960),
  ends_at timestamptz not null,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index if not exists room_study_sessions_room_idx on public.room_study_sessions (room_id, starts_at desc);

create table if not exists public.room_study_participants (
  id uuid primary key default gen_random_uuid(),   -- مرجع معتّم للعميل (مفيش user_id بيتبعت)
  session_id uuid not null references public.room_study_sessions on delete cascade,
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  seconds int not null default 0 check (seconds >= 0),
  in_session boolean not null default true,
  joined_at timestamptz not null default now(),
  last_beat_at timestamptz not null default now(),
  unique (session_id, user_id)
);
create index if not exists room_study_participants_user_idx on public.room_study_participants (user_id);

create table if not exists public.room_study_daily (
  room_id uuid not null references public.rooms on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  seconds int not null default 0 check (seconds >= 0),
  primary key (room_id, user_id, day)
);

create table if not exists public.room_profile_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid references auth.users on delete set null,
  target_user_id uuid not null references auth.users on delete cascade,
  room_id uuid references public.rooms on delete set null,
  reason text not null check (char_length(btrim(reason)) between 3 and 300),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index if not exists room_profile_reports_one_open
  on public.room_profile_reports (reporter_id, target_user_id) where status = 'open';

alter table public.room_profiles enable row level security;
alter table public.room_study_sessions enable row level security;
alter table public.room_study_participants enable row level security;
alter table public.room_study_daily enable row level security;
alter table public.room_profile_reports enable row level security;
revoke all on public.room_profiles, public.room_study_sessions, public.room_study_participants,
  public.room_study_daily, public.room_profile_reports from anon, authenticated;

-- ---------- ٣) دوال مساعدة داخلية ----------
create or replace function public._rooms_study_cfg(p_key text, p_default int)
returns int
language sql stable security definer
set search_path = public
as $$ select coalesce((select (value ->> p_key)::int from public.app_settings where key = 'rooms_study'), p_default) $$;

create or replace function public._rooms_cairo_today()
returns date
language sql stable
as $$ select (now() at time zone 'Africa/Cairo')::date $$;

-- هوية الطالب جوه الرومات: الاسم + الصورة حسب اختياره (من غير ما نكشف user_id)
create or replace function public._room_identity(p_user_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  rp public.room_profiles%rowtype;
  pr record;
begin
  select * into rp from public.room_profiles where user_id = p_user_id;
  select name, avatar_url into pr from public.profiles where id = p_user_id;
  if rp.user_id is null or rp.display_mode = 'real' then
    return jsonb_build_object(
      'name', coalesce(nullif(btrim(pr.name), ''), 'طالب'),
      'kind', case coalesce(rp.avatar_kind, 'account')
                when 'preset' then 'preset' when 'upload' then 'upload' else 'account' end,
      'value', case coalesce(rp.avatar_kind, 'account')
                when 'preset' then rp.avatar_preset when 'upload' then rp.avatar_url else pr.avatar_url end);
  end if;
  return jsonb_build_object(
    'name', rp.alias,
    'kind', rp.avatar_kind,
    'value', case rp.avatar_kind when 'upload' then rp.avatar_url else rp.avatar_preset end);
end;
$$;

-- حارس جلسة المذاكرة: الإيقاف + عضو نشط + مش معلّق + الغرفة شغالة
create or replace function public._rooms_study_guard(p_room_id uuid)
returns void
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
begin
  perform public._rooms_require('study');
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

-- الجلسة الشغالة دلوقتي في الغرفة (لو فيه): ماخلصتش بالوقت ولا اتقفلت، ومش خاملة أكتر من الحد
create or replace function public._rooms_study_live(p_room_id uuid)
returns public.room_study_sessions
language plpgsql stable security definer
set search_path = public
as $$
declare
  s public.room_study_sessions%rowtype;
  idle int := public._rooms_study_cfg('idle_close_minutes', 30);
begin
  select * into s from public.room_study_sessions x
  where x.room_id = p_room_id and x.ended_at is null and now() < x.ends_at
    and greatest(x.starts_at, coalesce((select max(p.last_beat_at) from public.room_study_participants p
                                        where p.session_id = x.id and p.in_session), x.starts_at))
        > now() - make_interval(mins => idle)
  order by x.starts_at desc limit 1;
  if not found then return null; end if;
  return s;
end;
$$;

-- بيحسب الوقت اللي عدّى من آخر نبضة ويضيفه لو منطقي. السيرفر هو المرجع الوحيد للوقت:
-- مهما عدد النبضات، مش بيتحسب أكتر من الوقت الحقيقي، والفجوة الكبيرة (انقطاع) مبتتحسبش.
create or replace function public._rooms_study_accrue(p_session_id uuid, p_user_id uuid)
returns int
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_study_sessions%rowtype;
  p public.room_study_participants%rowtype;
  gap int := public._rooms_study_cfg('beat_max_gap_seconds', 150);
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

-- لوحة الترتيب لجلسة: مرتبة بالوقت، من غير user_id (مرجع معتّم + is_me)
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
             'ref', t.id, 'rank', t.rk, 'seconds', t.seconds, 'is_me', t.user_id = uid,
             'live', t.live, 'identity', public._room_identity(t.user_id)) order by t.rk, t.joined_at)
    from (
      select p.id, p.user_id, p.seconds, p.joined_at,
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

-- ---------- ٤) بروفايل الرومات ----------
create or replace function public.my_room_profile()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  rp public.room_profiles%rowtype;
  pr record;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into rp from public.room_profiles where user_id = uid;
  select name, avatar_url into pr from public.profiles where id = uid;
  return jsonb_build_object(
    'mode', coalesce(rp.display_mode, 'real'),
    'alias', rp.alias,
    'avatar_kind', coalesce(rp.avatar_kind, 'account'),
    'avatar_preset', rp.avatar_preset,
    'avatar_url', rp.avatar_url,
    'account_name', pr.name,
    'account_avatar', pr.avatar_url);
end;
$$;

-- بيرجّع رمز مسار الرفع الخاص بالطالب (بيتعمل أول مرة). التطبيق بيرفع على: room-avatars/<الرمز>/avatar.<امتداد>
create or replace function public.my_room_avatar_slot()
returns text
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tok uuid;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  insert into public.room_profiles (user_id) values (uid) on conflict (user_id) do nothing;
  select upload_token into tok from public.room_profiles where user_id = uid;
  return tok::text;
end;
$$;
revoke all on function public.my_room_avatar_slot() from public, anon;
grant execute on function public.my_room_avatar_slot() to authenticated;

create or replace function public.set_room_profile(
  p_mode text, p_alias text default null, p_avatar_kind text default 'account',
  p_avatar_preset text default null, p_avatar_url text default null
) returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  al text := nullif(btrim(coalesce(p_alias, '')), '');
  up text := nullif(btrim(coalesce(p_avatar_url, '')), '');
  pre text := nullif(btrim(coalesce(p_avatar_preset, '')), '');
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if p_mode not in ('real', 'alias') then raise exception 'INVALID_INPUT: وضع الظهور مش صحيح'; end if;
  if p_avatar_kind not in ('account', 'preset', 'upload') then raise exception 'INVALID_INPUT: نوع الصورة مش صحيح'; end if;

  if al is not null then
    if char_length(al) not between 2 and 20 then raise exception 'INVALID_INPUT: الاسم المستعار من ٢ لـ ٢٠ حرف'; end if;
    if al !~ '^[\u0600-\u06FFa-zA-Z0-9 _.-]+$' then
      raise exception 'INVALID_INPUT: الاسم المستعار حروف وأرقام ومسافة بس';
    end if;
    perform public._rooms_check_banned_words(al);
  end if;
  if p_mode = 'alias' then
    if al is null then raise exception 'INVALID_INPUT: اكتب الاسم المستعار'; end if;
    if p_avatar_kind = 'account' then raise exception 'INVALID_INPUT: مع الاسم المستعار اختار صورة جاهزة أو ارفع صورة'; end if;
  end if;
  if p_avatar_kind = 'preset' and pre is null then raise exception 'INVALID_INPUT: اختار صورة من الجاهزة'; end if;
  if pre is not null and pre !~ '^[a-z0-9_]{1,20}$' then raise exception 'INVALID_INPUT: الصورة الجاهزة مش صحيحة'; end if;
  if p_avatar_kind = 'upload' then
    -- لازم تكون في فولدر الرمز الخاص بيه في bucket صور الرومات (مفيش روابط خارجية ولا فيها user_id)
    if up is null or up !~ '^https://' or position('/storage/v1/object/public/room-avatars/' ||
         (select upload_token::text from public.room_profiles where user_id = uid) || '/' in up) = 0 then
      raise exception 'INVALID_INPUT: رابط الصورة مش صحيح';
    end if;
  end if;

  insert into public.room_profiles (user_id, display_mode, alias, avatar_kind, avatar_preset, avatar_url, updated_at)
  values (uid, p_mode, al, p_avatar_kind,
          case when p_avatar_kind = 'preset' then pre end,
          case when p_avatar_kind = 'upload' then up end, now())
  on conflict (user_id) do update
    set display_mode = excluded.display_mode, alias = excluded.alias, avatar_kind = excluded.avatar_kind,
        avatar_preset = excluded.avatar_preset, avatar_url = excluded.avatar_url, updated_at = now();
  return public.my_room_profile();
end;
$$;

-- ---------- ٥) جلسة المذاكرة ----------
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
    'beat_seconds', 60,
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

create or replace function public.room_study_start(p_room_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
  s public.room_study_sessions%rowtype;
begin
  perform public._rooms_study_guard(p_room_id);
  -- قفل خفيف عشان اتنين مايبدّوش جلسة في نفس اللحظة
  perform pg_advisory_xact_lock(hashtext('room_study:' || p_room_id::text));
  select * into r from public.rooms where id = p_room_id;
  if (public._rooms_study_live(p_room_id)).id is not null then
    raise exception 'INVALID_INPUT: فيه جلسة مذاكرة شغالة دلوقتي، انضم ليها';
  end if;
  if (select count(*) from public.room_study_sessions where room_id = p_room_id and starts_at > now() - interval '1 day')
     >= public._rooms_study_cfg('max_sessions_per_day', 6) then
    raise exception 'RATE_LIMIT: وصلتوا للحد الأقصى من جلسات المذاكرة النهاردة';
  end if;
  insert into public.room_study_sessions (room_id, started_by, max_minutes, ends_at)
  values (p_room_id, uid, r.session_max_minutes, now() + make_interval(mins => r.session_max_minutes))
  returning * into s;
  insert into public.room_study_participants (session_id, room_id, user_id) values (s.id, p_room_id, uid);
  return public.room_study_state(p_room_id);
end;
$$;

create or replace function public.room_study_join(p_session_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  s public.room_study_sessions%rowtype;
begin
  select * into s from public.room_study_sessions where id = p_session_id;
  if not found then raise exception 'INVALID_INPUT: الجلسة مش موجودة'; end if;
  perform public._rooms_study_guard(s.room_id);
  if (public._rooms_study_live(s.room_id)).id is distinct from s.id then
    raise exception 'INVALID_INPUT: الجلسة دي خلصت';
  end if;
  insert into public.room_study_participants (session_id, room_id, user_id) values (s.id, s.room_id, uid)
  on conflict (session_id, user_id) do update set in_session = true, last_beat_at = now();
  return public.room_study_state(s.room_id);
end;
$$;

-- نبضة (كل ~دقيقة من التطبيق وهو مفتوح): بتضيف الوقت الحقيقي بس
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
    'over', (s.ended_at is not null or now() >= s.ends_at), 'server_now', now());
end;
$$;

-- الخروج مسموح دايمًا (حتى لو الغرف اتوقفت) عشان الطالب يقدر يوقّف عدّاده
create or replace function public.room_study_leave(p_session_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  secs int;
begin
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if not exists (select 1 from public.room_study_participants where session_id = p_session_id and user_id = uid) then
    raise exception 'NOT_ALLOWED: انت مش مشارك في الجلسة دي';
  end if;
  perform public._rooms_study_accrue(p_session_id, uid);
  update public.room_study_participants set in_session = false where session_id = p_session_id and user_id = uid;
  select seconds into secs from public.room_study_participants where session_id = p_session_id and user_id = uid;
  return jsonb_build_object('my_seconds', secs);
end;
$$;

-- ترتيب الغرفة: النهاردة / آخر ٧ أيام (بتجميع الجلسات)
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
  if p_period not in ('today', 'week') then raise exception 'INVALID_INPUT: الفترة مش صحيحة'; end if;
  from_day := case p_period when 'today' then today else today - 6 end;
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

-- صاحب الغرفة/الأدمن: الحد الأقصى لساعات الجلسات الجاية، وإنهاء جلسة شغالة
create or replace function public.room_set_study_max(p_room_id uuid, p_minutes int)
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  perform public._rooms_manage_guard(p_room_id);
  if p_minutes is null or p_minutes not between 30 and 960 then
    raise exception 'INVALID_INPUT: الحد الأقصى من نص ساعة لـ ١٦ ساعة';
  end if;
  update public.rooms set session_max_minutes = p_minutes where id = p_room_id;
end;
$$;

create or replace function public.room_study_end(p_session_id uuid)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  s public.room_study_sessions%rowtype;
begin
  select * into s from public.room_study_sessions where id = p_session_id;
  if not found then raise exception 'INVALID_INPUT: الجلسة مش موجودة'; end if;
  perform public._rooms_manage_guard(s.room_id);
  update public.room_study_sessions set ended_at = now() where id = s.id and ended_at is null;
end;
$$;

-- ---------- ٦) الإبلاغ والإدارة ----------
create or replace function public.room_report_study_member(p_ref uuid, p_reason text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  p public.room_study_participants%rowtype;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into p from public.room_study_participants where id = p_ref;
  if not found then raise exception 'INVALID_INPUT: العضو مش موجود'; end if;
  if not exists (select 1 from public.room_members where room_id = p.room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو في الغرفة دي';
  end if;
  if p.user_id = uid then raise exception 'INVALID_INPUT: مينفعش تبلّغ عن نفسك'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'INVALID_INPUT: اكتب سبب البلاغ'; end if;
  insert into public.room_profile_reports (reporter_id, target_user_id, room_id, reason)
  values (uid, p.user_id, p.room_id, left(btrim(p_reason), 300))
  on conflict (reporter_id, target_user_id) where status = 'open' do nothing;
end;
$$;

create or replace function public.admin_profile_reports()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', x.id, 'room_id', x.room_id, 'reason', x.reason, 'created_at', x.created_at,
      'target_user_id', x.target_user_id,
      'real_name', (select name from public.profiles where id = x.target_user_id),
      'alias', rp.alias, 'display_mode', rp.display_mode, 'avatar_kind', rp.avatar_kind, 'avatar_url', rp.avatar_url,
      'reports_count', (select count(*) from public.room_profile_reports y where y.target_user_id = x.target_user_id)) order by x.created_at)
    from public.room_profile_reports x
    left join public.room_profiles rp on rp.user_id = x.target_user_id
    where x.status = 'open'), '[]'::jsonb);
end;
$$;

-- reset = true: بيرجّع بروفايل الطالب للوضع الافتراضي (اسمه الحقيقي وصورة حسابه)
create or replace function public.admin_resolve_profile_report(p_report_id uuid, p_reset boolean default false)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  rep public.room_profile_reports%rowtype;
begin
  perform public._rooms_require_admin();
  select * into rep from public.room_profile_reports where id = p_report_id;
  if not found then raise exception 'INVALID_INPUT: البلاغ مش موجود'; end if;
  if coalesce(p_reset, false) then
    delete from public.room_profiles where user_id = rep.target_user_id;
  end if;
  update public.room_profile_reports set status = 'closed', closed_at = now()
  where target_user_id = rep.target_user_id and status = 'open';
end;
$$;

-- الأدمن بيشوف الهويات الحقيقية لأعضاء جلسة (للإشراف بس)
create or replace function public.admin_study_session_members(p_session_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'real_name', pr.name, 'shown_as', public._room_identity(p.user_id),
      'seconds', p.seconds, 'in_session', p.in_session) order by p.seconds desc)
    from public.room_study_participants p
    left join public.profiles pr on pr.id = p.user_id
    where p.session_id = p_session_id), '[]'::jsonb);
end;
$$;

-- آخر جلسات الغرفة (للأدمن): عشان يوصل لـ admin_study_session_members من اللوحة
create or replace function public.admin_room_study_sessions(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  return coalesce((
    select jsonb_agg(x order by x.starts_at desc) from (
      select s.id, s.starts_at, s.ends_at, s.ended_at, s.max_minutes,
             (select count(*) from public.room_study_participants p where p.session_id = s.id) as participants,
             (select coalesce(sum(p.seconds), 0) from public.room_study_participants p where p.session_id = s.id) as total_seconds
      from public.room_study_sessions s where s.room_id = p_room_id
      order by s.starts_at desc limit 20) x), '[]'::jsonb);
end;
$$;

-- تنظيف دوري (ينفع تتجدول): بيمسح التفاصيل القديمة عشان الجداول مبتكبرش
create or replace function public.rooms_purge_study()
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  delete from public.room_study_daily where day < public._rooms_cairo_today() - 120;
  delete from public.room_study_sessions where starts_at < now() - interval '90 days';
  delete from public.room_profile_reports where status = 'closed' and closed_at < now() - interval '180 days';
end;
$$;

-- ---------- ٧) الصلاحيات ----------
revoke all on function public._rooms_study_cfg(text, int) from public, anon, authenticated;
revoke all on function public._rooms_cairo_today() from public, anon, authenticated;
revoke all on function public._room_identity(uuid) from public, anon, authenticated;
revoke all on function public._rooms_study_guard(uuid) from public, anon, authenticated;
revoke all on function public._rooms_study_live(uuid) from public, anon, authenticated;
revoke all on function public._rooms_study_accrue(uuid, uuid) from public, anon, authenticated;
revoke all on function public._rooms_study_board(uuid, int) from public, anon, authenticated;
revoke all on function public.rooms_purge_study() from public, anon, authenticated;

revoke all on function public.my_room_profile() from public, anon;
revoke all on function public.set_room_profile(text, text, text, text, text) from public, anon;
revoke all on function public.room_study_state(uuid) from public, anon;
revoke all on function public.room_study_start(uuid) from public, anon;
revoke all on function public.room_study_join(uuid) from public, anon;
revoke all on function public.room_study_beat(uuid) from public, anon;
revoke all on function public.room_study_leave(uuid) from public, anon;
revoke all on function public.room_study_leaderboard(uuid, text) from public, anon;
revoke all on function public.room_set_study_max(uuid, int) from public, anon;
revoke all on function public.room_study_end(uuid) from public, anon;
revoke all on function public.room_report_study_member(uuid, text) from public, anon;
revoke all on function public.admin_profile_reports() from public, anon;
revoke all on function public.admin_resolve_profile_report(uuid, boolean) from public, anon;
revoke all on function public.admin_study_session_members(uuid) from public, anon;
revoke all on function public.admin_room_study_sessions(uuid) from public, anon;

grant execute on function public.my_room_profile() to authenticated;
grant execute on function public.set_room_profile(text, text, text, text, text) to authenticated;
grant execute on function public.room_study_state(uuid) to authenticated;
grant execute on function public.room_study_start(uuid) to authenticated;
grant execute on function public.room_study_join(uuid) to authenticated;
grant execute on function public.room_study_beat(uuid) to authenticated;
grant execute on function public.room_study_leave(uuid) to authenticated;
grant execute on function public.room_study_leaderboard(uuid, text) to authenticated;
grant execute on function public.room_set_study_max(uuid, int) to authenticated;
grant execute on function public.room_study_end(uuid) to authenticated;
grant execute on function public.room_report_study_member(uuid, text) to authenticated;
grant execute on function public.admin_profile_reports() to authenticated;
grant execute on function public.admin_resolve_profile_report(uuid, boolean) to authenticated;
grant execute on function public.admin_study_session_members(uuid) to authenticated;
grant execute on function public.admin_room_study_sessions(uuid) to authenticated;
