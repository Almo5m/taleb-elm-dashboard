-- ============================================
-- طالب علم — غرف المذاكرة، المرحلة ٣: المحادثة والإعلانات والإشراف
-- شغّله مرة واحدة في SQL Editor **بعد** v1 و v1b و v2. إعادة تشغيله آمنة.
--
-- المحادثة نص فقط (مفيش صور ولا ملفات ولا رسائل خاصة). كل حاجة بدوال على السيرفر:
--  - الإرسال: عضو نشط + موافق على شروط الإشراف + مش مقيّد + سرعة محدودة + فلتر كلمات.
--  - صاحب الغرفة: إعلانات وتثبيت، وطلب حذف رسالة (بتختفي فورًا وتفضل للأدمن) أو مراجعة عضو.
--  - الأدمن وحده: القرار النهائي، العقوبات المتدرجة، وسجل القرارات.
-- ============================================

-- ---------- ١) إعدادات وحدود ----------
update public.app_settings
set value = value
  || case when value ? 'max_message_length' then '{}'::jsonb else '{"max_message_length": 500}'::jsonb end
  || case when value ? 'max_announcement_length' then '{}'::jsonb else '{"max_announcement_length": 1000}'::jsonb end
  || case when value ? 'chat_rate_per_minute' then '{}'::jsonb else '{"chat_rate_per_minute": 10}'::jsonb end
  || case when value ? 'chat_page_size' then '{}'::jsonb else '{"chat_page_size": 50}'::jsonb end
  || case when value ? 'max_pinned_messages' then '{}'::jsonb else '{"max_pinned_messages": 3}'::jsonb end
  || case when value ? 'max_reports_per_day' then '{}'::jsonb else '{"max_reports_per_day": 10}'::jsonb end
  || case when value ? 'chat_retention_days' then '{}'::jsonb else '{"chat_retention_days": 90}'::jsonb end
  || case when value ? 'realtime_enabled' then '{}'::jsonb else '{"realtime_enabled": true}'::jsonb end
  || case when value ? 'terms_version' then '{}'::jsonb else '{"terms_version": 1}'::jsonb end
where key = 'rooms_limits';

-- قايمة الكلمات المحظورة في الغرف (مصفوفة نصوص). بتتعدّل من اللوحة.
insert into public.app_settings (key, value)
select 'rooms_banned_words', '[]'::jsonb
where not exists (select 1 from public.app_settings where key = 'rooms_banned_words');

-- ---------- ٢) الجداول ----------
create table if not exists public.room_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.rooms on delete cascade,
  author_id uuid references auth.users on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  kind text not null default 'chat' check (kind in ('chat', 'announcement')),
  is_pinned boolean not null default false,
  hidden_at timestamptz,
  hidden_reason text,
  deleted_at timestamptz,
  deleted_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists room_messages_room_idx on public.room_messages (room_id, id desc);
create index if not exists room_messages_author_idx on public.room_messages (room_id, author_id, created_at desc);

create table if not exists public.room_terms_acceptance (
  user_id uuid primary key references auth.users on delete cascade,
  version int not null,
  accepted_at timestamptz not null default now()
);

create table if not exists public.room_message_removal_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  message_id bigint references public.room_messages on delete set null,
  requested_by uuid references auth.users on delete set null,
  reason text not null check (char_length(btrim(reason)) between 5 and 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references auth.users on delete set null,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now()
);
create unique index if not exists room_removal_one_pending on public.room_message_removal_requests (message_id) where status = 'pending';

create table if not exists public.room_reports (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  reporter_id uuid references auth.users on delete set null,
  message_id bigint references public.room_messages on delete set null,
  target_user_id uuid references auth.users on delete set null,
  category text not null check (category in ('bullying', 'abuse', 'harassment', 'threat', 'inappropriate', 'personal_info', 'rules')),
  details text check (details is null or char_length(details) <= 500),
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  decided_by uuid references auth.users on delete set null,
  decision_note text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists room_reports_status_idx on public.room_reports (status, created_at desc);
create unique index if not exists room_reports_one_open_per_message on public.room_reports (reporter_id, message_id) where status in ('open', 'reviewing') and message_id is not null;

create table if not exists public.room_member_review_requests (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.rooms on delete cascade,
  requested_by uuid references auth.users on delete set null,
  target_user_id uuid references auth.users on delete set null,
  reason text not null check (char_length(btrim(reason)) between 5 and 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  decided_by uuid references auth.users on delete set null,
  decision_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

-- العقوبات المتدرجة + سجل القرارات. room_id فاضي = على كل الغرف.
create table if not exists public.room_sanctions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users on delete cascade,
  room_id uuid references public.rooms on delete cascade,
  level text not null check (level in ('notice', 'warning', 'restrict', 'suspend', 'remove', 'ban')),
  reason text not null check (char_length(btrim(reason)) >= 3),
  report_id uuid references public.room_reports on delete set null,
  decided_by uuid references auth.users on delete set null,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists room_sanctions_user_idx on public.room_sanctions (user_id, created_at desc);

-- ---------- ٣) دوال مساعدة ----------
-- هل على المستخدم عقوبة سارية من المستويات دي (على الغرفة دي أو على كل الغرف)؟
create or replace function public._rooms_sanctioned(p_user_id uuid, p_room_id uuid, p_levels text[])
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.room_sanctions s
    where s.user_id = p_user_id and s.level = any (p_levels)
      and s.revoked_at is null
      and (s.expires_at is null or s.expires_at > now())
      and (s.room_id is null or s.room_id = p_room_id)
  )
$$;

-- القراءة: زي ما كانت + المعلّق (suspend) مبيشوفش الغرفة خالص مدة العقوبة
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
  ) and not public._rooms_sanctioned(auth.uid(), p_room_id, array['suspend'])
$$;

-- تطبيع النص العربي للفلتر: حروف صغيرة، توحيد الألف والياء والتاء المربوطة، شيل التشكيل والتطويل
create or replace function public._rooms_normalize_text(p_text text)
returns text
language sql immutable
as $$
  select lower(translate(
    regexp_replace(coalesce(p_text, ''), '[\u064B-\u0652\u0640]', '', 'g'),
    'أإآىة', 'ااايه'
  ))
$$;

-- بيرمي INVALID_INPUT لو النص فيه كلمة محظورة. مطابقة ككلمة كاملة، ولو الكلمة ٤ حروف أو أكتر
-- بنفحص كمان بعد شيل المسافات والرموز (عشان "ك ل ب" و"ك-ل-ب").
create or replace function public._rooms_check_banned_words(p_text text)
returns void
language plpgsql stable security definer
set search_path = public
as $$
declare
  words jsonb := coalesce((select value from public.app_settings where key = 'rooms_banned_words'), '[]'::jsonb);
  w text;
  norm text := public._rooms_normalize_text(p_text);
  seps constant text := '[\s.,;:!?،؛؟"''()\[\]{}\-_/\\|*+=<>~`@#$%^&]+';
  tokens text[] := regexp_split_to_array(norm, seps);
  stripped text := regexp_replace(norm, seps, '', 'g');
begin
  if jsonb_typeof(words) <> 'array' then return; end if;
  for w in select public._rooms_normalize_text(btrim(x)) from jsonb_array_elements_text(words) as x loop
    continue when w = '';
    if w = any (tokens) or (char_length(w) >= 4 and position(w in stripped) > 0) then
      raise exception 'INVALID_INPUT: الرسالة فيها كلمات مش مسموحة في الغرف';
    end if;
  end loop;
end;
$$;

create or replace function public._rooms_terms_ok(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select coalesce((select version from public.room_terms_acceptance where user_id = p_user_id), 0)
         >= public._rooms_limit('terms_version', 1)
$$;

-- نفس إضافة العضو بتاعة v1-ب + منع اللي عليه حظر من نظام الغرف
create or replace function public._rooms_add_member(p_room_id uuid, p_user_id uuid, p_seat_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.rooms%rowtype;
  prof public.profiles%rowtype;
  joined_count int;
begin
  select * into r from public.rooms where id = p_room_id;
  select * into prof from public.profiles where id = p_user_id;
  if r.id is null or prof.id is null then
    raise exception 'NOT_ALLOWED: الغرفة أو الحساب مش موجود';
  end if;
  if coalesce(prof.banned, false) or public._rooms_sanctioned(p_user_id, p_room_id, array['ban']) then
    raise exception 'ACCOUNT_BANNED: الحساب موقوف ومينفعش ينضم لغرف';
  end if;
  if prof.gender is null then
    raise exception 'GENDER_REQUIRED: لازم الطالب يختار جنسه الأول (بتظهر له شاشة الاختيار عند فتح التطبيق)';
  end if;
  if (r.audience = 'boys' and prof.gender <> 'male') or (r.audience = 'girls' and prof.gender <> 'female') then
    raise exception 'NOT_ALLOWED: الغرفة دي مش مخصصة لفئة الحساب ده (أولاد/بنات)';
  end if;
  if exists (select 1 from public.room_members
             where room_id = r.id and user_id = p_user_id and status in ('active', 'awaiting_payment')) then
    raise exception 'ALREADY_MEMBER: عضو في الغرفة دي أصلًا';
  end if;
  if exists (select 1 from public.room_members
             where room_id = r.id and user_id = p_user_id and status in ('removed', 'banned')) then
    raise exception 'NOT_ALLOWED: الطالب ده متشال أو محظور من الغرفة دي';
  end if;

  select count(*) into joined_count from public.room_members m
  join public.rooms rr on rr.id = m.room_id
  where m.user_id = p_user_id and m.status in ('active', 'awaiting_payment')
    and rr.status in ('forming', 'active', 'grace');
  if joined_count >= public._rooms_limit('max_rooms_per_student', 3) then
    raise exception 'ROOMS_LIMIT: وصل للحد الأقصى من الغرف (لازم يخرج من غرفة الأول)';
  end if;

  insert into public.room_members (room_id, user_id, role, status, seat_id, joined_at, left_at)
  values (r.id, p_user_id, 'member', 'active', p_seat_id, now(), null)
  on conflict (room_id, user_id) do update
    set status = 'active', seat_id = excluded.seat_id, joined_at = now(), left_at = null, role = 'member';

  update public.room_seats set status = 'used', member_user_id = p_user_id where id = p_seat_id;
end;
$$;

-- ---------- ٤) RLS ----------
alter table public.room_messages enable row level security;
alter table public.room_terms_acceptance enable row level security;
alter table public.room_message_removal_requests enable row level security;
alter table public.room_reports enable row level security;
alter table public.room_member_review_requests enable row level security;
alter table public.room_sanctions enable row level security;

-- الرسائل: الأعضاء بيشوفوا الظاهر بس. المخفي والمحذوف للأدمن بس. (ده كمان اللي بيحكم Realtime.)
drop policy if exists "room_messages_select" on public.room_messages;
create policy "room_messages_select" on public.room_messages for select
  using (public.is_admin() or (hidden_at is null and deleted_at is null and public.can_read_room(room_id)));

drop policy if exists "room_terms_own" on public.room_terms_acceptance;
create policy "room_terms_own" on public.room_terms_acceptance for select
  using (user_id = auth.uid() or public.is_admin());

drop policy if exists "room_removal_select" on public.room_message_removal_requests;
create policy "room_removal_select" on public.room_message_removal_requests for select
  using (public.is_admin() or requested_by = auth.uid());
drop policy if exists "room_reports_select" on public.room_reports;
create policy "room_reports_select" on public.room_reports for select
  using (public.is_admin() or reporter_id = auth.uid());
drop policy if exists "room_review_select" on public.room_member_review_requests;
create policy "room_review_select" on public.room_member_review_requests for select
  using (public.is_admin() or requested_by = auth.uid());
-- العقوبات: الأدمن بس (الطالب بيعرف بتأثيرها من رسايل الخطأ)
drop policy if exists "room_sanctions_select" on public.room_sanctions;
create policy "room_sanctions_select" on public.room_sanctions for select using (public.is_admin());

-- Realtime على الرسائل (لو الـpublication موجودة). الـRLS فوق هي اللي بتحدد مين يستلم.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'room_messages') then
    alter publication supabase_realtime add table public.room_messages;
  end if;
end $$;

-- ---------- ٥) الموافقة على شروط الإشراف ----------
create or replace function public.room_terms_status()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'required', public._rooms_limit('terms_version', 1),
    'accepted', coalesce((select version from public.room_terms_acceptance where user_id = auth.uid()), 0)
  )
$$;

create or replace function public.accept_room_terms(p_version int)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require('all');
  if auth.uid() is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if p_version is distinct from public._rooms_limit('terms_version', 1) then
    raise exception 'INVALID_INPUT: النسخة دي مش الحالية، حدّث التطبيق';
  end if;
  insert into public.room_terms_acceptance (user_id, version) values (auth.uid(), p_version)
  on conflict (user_id) do update set version = excluded.version, accepted_at = now();
end;
$$;

-- ---------- ٦) الرسائل ----------
create or replace function public._rooms_message_json(m public.room_messages)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', m.id, 'author_id', m.author_id, 'body', m.body, 'kind', m.kind,
    'is_pinned', m.is_pinned, 'created_at', m.created_at,
    'author_name', (select p.name from public.profiles p where p.id = m.author_id)
  )
$$;

create or replace function public.room_send_message(p_room_id uuid, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rooms%rowtype;
  body text := btrim(coalesce(p_body, ''));
  recent int;
  m public.room_messages%rowtype;
begin
  perform public._rooms_require('all');
  perform public._rooms_require('chat');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  select * into r from public.rooms where id = p_room_id;
  if not found or r.status not in ('active', 'grace') then
    raise exception 'NOT_ALLOWED: المحادثة متاحة بس في الغرفة الشغالة';
  end if;
  if not exists (select 1 from public.room_members where room_id = p_room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو نشط في الغرفة دي';
  end if;
  if public._rooms_sanctioned(uid, p_room_id, array['suspend']) then
    raise exception 'NOT_ALLOWED: عضويتك في الغرفة معلّقة مؤقتًا';
  end if;
  if public._rooms_sanctioned(uid, p_room_id, array['restrict']) then
    raise exception 'NOT_ALLOWED: مقيّد من الكتابة مؤقتًا بقرار من الإدارة';
  end if;
  if not public._rooms_terms_ok(uid) then
    raise exception 'NOT_ALLOWED: لازم توافق على شروط الغرف الأول';
  end if;
  if char_length(body) = 0 then raise exception 'INVALID_INPUT: اكتب رسالة'; end if;
  if char_length(body) > public._rooms_limit('max_message_length', 500) then
    raise exception 'INVALID_INPUT: الرسالة أطول من % حرف', public._rooms_limit('max_message_length', 500);
  end if;
  select count(*) into recent from public.room_messages
  where room_id = p_room_id and author_id = uid and created_at > now() - interval '1 minute';
  if recent >= public._rooms_limit('chat_rate_per_minute', 10) then
    raise exception 'RATE_LIMIT: براحة شوية! استنى لحظة قبل الرسالة الجاية';
  end if;
  perform public._rooms_check_banned_words(body);

  insert into public.room_messages (room_id, author_id, body) values (p_room_id, uid, body) returning * into m;
  return public._rooms_message_json(m);
end;
$$;

-- آخر الرسائل (الأحدث أولًا) بالترقيم: p_before_id = آخر id وصلت له قبل كده
create or replace function public.room_list_messages(p_room_id uuid, p_before_id bigint default null, p_limit int default null)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  lim int := least(greatest(coalesce(p_limit, public._rooms_limit('chat_page_size', 50)), 1), 100);
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return coalesce((
    select jsonb_agg(public._rooms_message_json(t) order by t.id desc)
    from (
      select * from public.room_messages
      where room_id = p_room_id and hidden_at is null and deleted_at is null
        and (p_before_id is null or id < p_before_id)
      order by id desc limit lim
    ) t
  ), '[]'::jsonb);
end;
$$;

create or replace function public.room_pinned_messages(p_room_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  return coalesce((
    select jsonb_agg(public._rooms_message_json(t) order by t.id desc)
    from (
      select * from public.room_messages
      where room_id = p_room_id and is_pinned and hidden_at is null and deleted_at is null
      order by id desc limit 10
    ) t
  ), '[]'::jsonb);
end;
$$;

-- ---------- ٧) الإعلانات والتثبيت (صاحب الغرفة أو الأدمن) ----------
create or replace function public.room_post_announcement(p_room_id uuid, p_body text, p_pin boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  body text := btrim(coalesce(p_body, ''));
  m public.room_messages%rowtype;
begin
  perform public._rooms_manage_guard(p_room_id);
  if char_length(body) = 0 then raise exception 'INVALID_INPUT: اكتب الإعلان'; end if;
  if char_length(body) > public._rooms_limit('max_announcement_length', 1000) then
    raise exception 'INVALID_INPUT: الإعلان أطول من % حرف', public._rooms_limit('max_announcement_length', 1000);
  end if;
  perform public._rooms_check_banned_words(body);
  if coalesce(p_pin, false)
     and (select count(*) from public.room_messages where room_id = p_room_id and is_pinned and deleted_at is null)
         >= public._rooms_limit('max_pinned_messages', 3) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من الرسائل المثبتة، شيل تثبيت واحدة الأول';
  end if;
  insert into public.room_messages (room_id, author_id, body, kind, is_pinned)
  values (p_room_id, auth.uid(), body, 'announcement', coalesce(p_pin, false))
  returning * into m;
  return public._rooms_message_json(m);
end;
$$;

create or replace function public.room_set_pinned(p_message_id bigint, p_pinned boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.room_messages%rowtype;
begin
  select * into m from public.room_messages where id = p_message_id;
  if not found or m.hidden_at is not null or m.deleted_at is not null then
    raise exception 'INVALID_INPUT: الرسالة مش موجودة';
  end if;
  perform public._rooms_manage_guard(m.room_id);
  if p_pinned and not m.is_pinned
     and (select count(*) from public.room_messages where room_id = m.room_id and is_pinned and deleted_at is null)
         >= public._rooms_limit('max_pinned_messages', 3) then
    raise exception 'ROOMS_LIMIT: وصلت للحد الأقصى من الرسائل المثبتة، شيل تثبيت واحدة الأول';
  end if;
  update public.room_messages set is_pinned = p_pinned where id = p_message_id;
end;
$$;

-- ---------- ٨) البلاغات وطلبات الحذف والمراجعة ----------
create or replace function public.room_report(
  p_room_id uuid, p_message_id bigint, p_target_user_id uuid, p_category text, p_details text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  msg public.room_messages%rowtype;
  target uuid := p_target_user_id;
  new_id uuid;
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if not public.can_read_room(p_room_id) then raise exception 'NOT_ALLOWED: الغرفة مش متاحة'; end if;
  if p_category not in ('bullying', 'abuse', 'harassment', 'threat', 'inappropriate', 'personal_info', 'rules') then
    raise exception 'INVALID_INPUT: اختار سبب البلاغ';
  end if;
  if p_details is not null and char_length(p_details) > 500 then
    raise exception 'INVALID_INPUT: التفاصيل أطول من ٥٠٠ حرف';
  end if;
  if p_message_id is not null then
    select * into msg from public.room_messages where id = p_message_id and room_id = p_room_id;
    if not found then raise exception 'INVALID_INPUT: الرسالة مش موجودة'; end if;
    target := msg.author_id;
  end if;
  if p_message_id is null and p_target_user_id is null then
    raise exception 'INVALID_INPUT: حدد الرسالة أو العضو اللي بتبلّغ عنه';
  end if;
  if target = uid then raise exception 'INVALID_INPUT: مينفعش تبلّغ عن نفسك'; end if;
  if (select count(*) from public.room_reports where reporter_id = uid and created_at > now() - interval '1 day')
     >= public._rooms_limit('max_reports_per_day', 10) then
    raise exception 'RATE_LIMIT: وصلت للحد الأقصى من البلاغات النهاردة';
  end if;
  begin
    insert into public.room_reports (room_id, reporter_id, message_id, target_user_id, category, details)
    values (p_room_id, uid, p_message_id, target, p_category, nullif(btrim(coalesce(p_details, '')), ''))
    returning id into new_id;
  exception when unique_violation then
    raise exception 'INVALID_INPUT: انت بلّغت عن الرسالة دي قبل كده وبتتراجع';
  end;
  return new_id;
end;
$$;

-- صاحب الغرفة بيطلب حذف رسالة: بتختفي فورًا من العرض العادي وتفضل محفوظة للأدمن
create or replace function public.room_request_message_removal(p_message_id bigint, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  m public.room_messages%rowtype;
  new_id uuid;
begin
  select * into m from public.room_messages where id = p_message_id;
  if not found or m.deleted_at is not null then raise exception 'INVALID_INPUT: الرسالة مش موجودة'; end if;
  perform public._rooms_manage_guard(m.room_id);
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 300 then
    raise exception 'INVALID_INPUT: اكتب سبب واضح للحذف (٥ حروف على الأقل)';
  end if;
  if m.hidden_at is not null then raise exception 'INVALID_INPUT: الرسالة دي عليها طلب حذف بالفعل'; end if;
  insert into public.room_message_removal_requests (room_id, message_id, requested_by, reason)
  values (m.room_id, p_message_id, auth.uid(), btrim(p_reason))
  returning id into new_id;
  update public.room_messages set hidden_at = now(), hidden_reason = 'removal_requested', is_pinned = false
  where id = p_message_id;
  return new_id;
end;
$$;

create or replace function public.room_request_member_review(p_room_id uuid, p_user_id uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  perform public._rooms_manage_guard(p_room_id);
  if char_length(btrim(coalesce(p_reason, ''))) not between 5 and 500 then
    raise exception 'INVALID_INPUT: اكتب السبب (٥ حروف على الأقل)';
  end if;
  if not exists (select 1 from public.room_members
                 where room_id = p_room_id and user_id = p_user_id and role = 'member' and status = 'active') then
    raise exception 'INVALID_INPUT: العضو مش موجود في الغرفة';
  end if;
  insert into public.room_member_review_requests (room_id, requested_by, target_user_id, reason)
  values (p_room_id, auth.uid(), p_user_id, btrim(p_reason))
  returning id into new_id;
  return new_id;
end;
$$;

-- ---------- ٩) قرارات الأدمن ----------
create or replace function public.admin_decide_removal(p_request_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  q public.room_message_removal_requests%rowtype;
begin
  perform public._rooms_require_admin();
  select * into q from public.room_message_removal_requests where id = p_request_id for update;
  if not found or q.status <> 'pending' then raise exception 'INVALID_INPUT: الطلب مش موجود أو اتراجع قبل كده'; end if;
  update public.room_message_removal_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), decision_note = p_note
  where id = p_request_id;
  if q.message_id is not null then
    if p_approve then
      update public.room_messages set deleted_at = now(), deleted_by = auth.uid(), is_pinned = false where id = q.message_id;
    else
      update public.room_messages set hidden_at = null, hidden_reason = null where id = q.message_id;
    end if;
  end if;
end;
$$;

create or replace function public.admin_delete_message(p_message_id bigint, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  update public.room_messages
  set deleted_at = now(), deleted_by = auth.uid(), is_pinned = false, hidden_reason = coalesce(p_reason, hidden_reason)
  where id = p_message_id and deleted_at is null;
  if not found then raise exception 'INVALID_INPUT: الرسالة مش موجودة'; end if;
end;
$$;

create or replace function public.admin_resolve_report(p_report_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  if p_status not in ('reviewing', 'resolved', 'dismissed') then raise exception 'INVALID_INPUT: حالة غلط'; end if;
  update public.room_reports
  set status = p_status, decided_by = auth.uid(), decision_note = p_note,
      resolved_at = case when p_status in ('resolved', 'dismissed') then now() end
  where id = p_report_id;
  if not found then raise exception 'INVALID_INPUT: البلاغ مش موجود'; end if;
end;
$$;

create or replace function public.admin_decide_review(p_request_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  if p_status not in ('resolved', 'dismissed') then raise exception 'INVALID_INPUT: حالة غلط'; end if;
  update public.room_member_review_requests
  set status = p_status, decided_by = auth.uid(), decision_note = p_note, decided_at = now()
  where id = p_request_id and status = 'open';
  if not found then raise exception 'INVALID_INPUT: الطلب مش موجود أو اتراجع قبل كده'; end if;
end;
$$;

-- عقوبة متدرجة:
--   notice/warning: تسجيل بس. restrict: منع الكتابة لحد expires_at. suspend: منع دخول الغرفة لحد expires_at.
--   remove: الإزالة من غرفة (room_id إجباري). ban: حظر من غرفة، أو من كل الغرف لو room_id فاضي.
create or replace function public.admin_apply_sanction(
  p_user_id uuid, p_room_id uuid, p_level text, p_reason text,
  p_report_id uuid default null, p_expires_at timestamptz default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
begin
  perform public._rooms_require_admin();
  if p_level not in ('notice', 'warning', 'restrict', 'suspend', 'remove', 'ban') then
    raise exception 'INVALID_INPUT: مستوى العقوبة غلط';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'INVALID_INPUT: اكتب سبب القرار'; end if;
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'INVALID_INPUT: الطالب مش موجود'; end if;
  if p_level in ('restrict', 'suspend') and (p_expires_at is null or p_expires_at <= now()) then
    raise exception 'INVALID_INPUT: حدد تاريخ انتهاء العقوبة (في المستقبل)';
  end if;
  if p_level = 'remove' and p_room_id is null then
    raise exception 'INVALID_INPUT: حدد الغرفة اللي هيتشال منها';
  end if;
  if p_room_id is not null and not exists (select 1 from public.rooms where id = p_room_id) then
    raise exception 'INVALID_INPUT: الغرفة مش موجودة';
  end if;
  if exists (select 1 from public.rooms where id = p_room_id and owner_id = p_user_id) and p_level in ('remove', 'ban') then
    raise exception 'INVALID_INPUT: ده صاحب الغرفة. علّق الغرفة أو اقفلها من إعدادات الغرفة';
  end if;

  insert into public.room_sanctions (user_id, room_id, level, reason, report_id, decided_by, expires_at)
  values (p_user_id, p_room_id, p_level, btrim(p_reason), p_report_id, auth.uid(),
          case when p_level in ('restrict', 'suspend') then p_expires_at end)
  returning id into new_id;

  if p_level in ('remove', 'ban') and p_room_id is not null then
    update public.room_members
    set status = case when p_level = 'ban' then 'banned' else 'removed' end, left_at = now()
    where room_id = p_room_id and user_id = p_user_id and status in ('active', 'awaiting_payment');
  elsif p_level = 'ban' and p_room_id is null then
    -- حظر عام من نظام الغرف: كل عضوياته الحالية بتتقفل (المقاعد المدفوعة بتفضل مستخدمة)
    update public.room_members set status = 'banned', left_at = now()
    where user_id = p_user_id and status in ('active', 'awaiting_payment') and role = 'member';
  end if;
  return new_id;
end;
$$;

create or replace function public.admin_revoke_sanction(p_sanction_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public._rooms_require_admin();
  update public.room_sanctions set revoked_at = now() where id = p_sanction_id and revoked_at is null;
  if not found then raise exception 'INVALID_INPUT: العقوبة مش موجودة أو اتلغت قبل كده'; end if;
end;
$$;

-- ---------- ١٠) تنضيف الرسايل القديمة (اختياري، بجدول زمني) ----------
create or replace function public.rooms_purge_old_messages()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  delete from public.room_messages
  where created_at < now() - make_interval(days => public._rooms_limit('chat_retention_days', 90))
    and not is_pinned;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------- ١١) الصلاحيات ----------
revoke all on function public._rooms_sanctioned(uuid, uuid, text[]) from public, anon, authenticated;
revoke all on function public._rooms_normalize_text(text) from public, anon, authenticated;
revoke all on function public._rooms_check_banned_words(text) from public, anon, authenticated;
revoke all on function public._rooms_terms_ok(uuid) from public, anon, authenticated;
revoke all on function public._rooms_message_json(public.room_messages) from public, anon, authenticated;
revoke all on function public._rooms_add_member(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.rooms_purge_old_messages() from public, anon, authenticated;

revoke all on function public.can_read_room(uuid) from public, anon;
grant execute on function public.can_read_room(uuid) to authenticated;

revoke all on function public.room_terms_status() from public, anon;
revoke all on function public.accept_room_terms(int) from public, anon;
revoke all on function public.room_send_message(uuid, text) from public, anon;
revoke all on function public.room_list_messages(uuid, bigint, int) from public, anon;
revoke all on function public.room_pinned_messages(uuid) from public, anon;
revoke all on function public.room_post_announcement(uuid, text, boolean) from public, anon;
revoke all on function public.room_set_pinned(bigint, boolean) from public, anon;
revoke all on function public.room_report(uuid, bigint, uuid, text, text) from public, anon;
revoke all on function public.room_request_message_removal(bigint, text) from public, anon;
revoke all on function public.room_request_member_review(uuid, uuid, text) from public, anon;
grant execute on function public.room_terms_status() to authenticated;
grant execute on function public.accept_room_terms(int) to authenticated;
grant execute on function public.room_send_message(uuid, text) to authenticated;
grant execute on function public.room_list_messages(uuid, bigint, int) to authenticated;
grant execute on function public.room_pinned_messages(uuid) to authenticated;
grant execute on function public.room_post_announcement(uuid, text, boolean) to authenticated;
grant execute on function public.room_set_pinned(bigint, boolean) to authenticated;
grant execute on function public.room_report(uuid, bigint, uuid, text, text) to authenticated;
grant execute on function public.room_request_message_removal(bigint, text) to authenticated;
grant execute on function public.room_request_member_review(uuid, uuid, text) to authenticated;

revoke all on function public.admin_decide_removal(uuid, boolean, text) from public, anon;
revoke all on function public.admin_delete_message(bigint, text) from public, anon;
revoke all on function public.admin_resolve_report(uuid, text, text) from public, anon;
revoke all on function public.admin_decide_review(uuid, text, text) from public, anon;
revoke all on function public.admin_apply_sanction(uuid, uuid, text, text, uuid, timestamptz) from public, anon;
revoke all on function public.admin_revoke_sanction(uuid) from public, anon;
grant execute on function public.admin_decide_removal(uuid, boolean, text) to authenticated;
grant execute on function public.admin_delete_message(bigint, text) to authenticated;
grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated;
grant execute on function public.admin_decide_review(uuid, text, text) to authenticated;
grant execute on function public.admin_apply_sanction(uuid, uuid, text, text, uuid, timestamptz) to authenticated;
grant execute on function public.admin_revoke_sanction(uuid) to authenticated;

-- ---------- ١٢) جدولة التنضيف (اختياري، لو pg_cron متفعّل) ----------
-- select cron.schedule('rooms-purge', '0 3 * * *', $$select public.rooms_purge_old_messages()$$);
