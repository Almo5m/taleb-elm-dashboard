-- ============================================
-- طالب علم — غرف المذاكرة، تحديث ١-ب: كتالوج الغرف العامة + تبسيط الأكواد
-- شغّله مرة واحدة في SQL Editor **بعد** supabase_rooms_v1.sql. إعادة تشغيله آمنة.
--
-- بيعمل:
--  ١) الغرف العامة تظهر لكل الطلاب (الاسم، الوصف، الهدف، السعر، المقاعد...) قبل الاشتراك.
--  ٢) سعر المقعد (seat_price) عمود مستقل.
--  ٣) تأكيد الدفع لطالب (مش صاحب الغرفة) بيدخّله الغرفة مباشرة من غير كود.
--     الأكواد بقت بس لحالة واحدة: صاحب الغرفة بيدفع لأصحابه ويوزّع عليهم أكواد.
-- ============================================

-- ---------- ١) سعر المقعد ----------
alter table public.rooms add column if not exists seat_price numeric(10, 2);
alter table public.rooms drop constraint if exists rooms_seat_price_check;
alter table public.rooms add constraint rooms_seat_price_check check (seat_price is null or seat_price >= 0);

update public.rooms set seat_price = round(price_total / capacity, 2)
where seat_price is null and price_total is not null and capacity > 0;

-- ---------- ٢) إضافة عضو (فحوصات الأهلية كلها في مكان واحد) ----------
-- بتتنادى من: الانضمام بكود، وتأكيد الدفع من الأدمن. أي فحص يفشل بيرمي خطأ بعلامة.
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
  if coalesce(prof.banned, false) then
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

-- ---------- ٣) الانضمام بكود (نفس السلوك، بس بيستخدم الدالة المشتركة) ----------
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

  select count(*) into fails from public.room_code_attempts
  where user_id = uid and success = false
    and attempted_at > now() - make_interval(mins => win_min);
  if fails >= max_fails then
    raise exception 'CODE_LOCKED: محاولات كتير غلط، جرّب تاني بعد % دقيقة', win_min;
  end if;

  -- فشل الكود بيرجّع {ok:false} مش exception، عشان تسجيل المحاولة الفاشلة ميتلغيش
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

  perform public._rooms_add_member(r.id, uid, c.seat_id);

  update public.room_invite_codes set used_by = uid, used_at = now() where id = c.id;
  insert into public.room_code_attempts (user_id, success) values (uid, true);
  perform public._rooms_maybe_activate(r.id);

  return jsonb_build_object('ok', true, 'room_id', r.id, 'status', (select status from public.rooms where id = r.id));
end;
$$;

-- ---------- ٤) تأكيد الدفع: الطالب الدافع بيدخل الغرفة مباشرة ----------
--   - الدافع = صاحب الغرفة: أول مقعد له، والباقي أكواد بيوزعها على أصحابه.
--   - الدافع = طالب تاني: أول مقعد بيدخّله الغرفة فورًا (من غير كود). أي مقاعد زيادة
--     بيدفعها بتتحول لأكواد باسمه هو (بيوزعها على أصحابه).
--   - لو الطالب مينفعش يدخل (محظور، فئة غلط، وصل الحد...) العملية كلها بتتلغي برسالة
--     واضحة للأدمن، ومفيش دفعة بتتسجل.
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
  payer_joined boolean := false;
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

    elsif p_payer_id <> coalesce(r.owner_id, '00000000-0000-0000-0000-000000000000'::uuid)
          and not payer_joined
          and not exists (select 1 from public.room_members
                          where room_id = p_room_id and user_id = p_payer_id and status in ('active', 'awaiting_payment')) then
      perform public._rooms_add_member(p_room_id, p_payer_id, s.id);
      payer_joined := true;

    else
      new_code := public._rooms_new_code();
      insert into public.room_invite_codes (room_id, seat_id, code, issued_to)
      values (p_room_id, s.id, new_code,
              case when p_payer_id = r.owner_id then null else p_payer_id end);
      codes := codes || new_code;
    end if;
  end loop;

  perform public._rooms_maybe_activate(p_room_id);
  return jsonb_build_object('payment_id', pay_id, 'codes', to_jsonb(codes),
                            'owner_seat_given', owner_seat_given, 'payer_joined', payer_joined);
end;
$$;

-- ---------- ٥) إنشاء غرفة عامة + سعر المقعد ----------
-- التوقيع القديم (١٠ باراميترات) بيتشال عشان ميبقاش فيه نسختين متعارضتين.
drop function if exists public.admin_create_public_room(text, text, text, text, int, int, text, int, timestamptz, numeric);

create or replace function public.admin_create_public_room(
  p_name text, p_description text, p_goal text, p_audience text,
  p_min_members int, p_capacity int, p_duration_type text, p_period_days int,
  p_ends_at timestamptz, p_price_total numeric,
  p_seat_price numeric default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_id uuid;
  v_seat numeric := p_seat_price;
  v_total numeric := p_price_total;
begin
  perform public._rooms_require_admin();
  -- أحد السعرين كفاية: سعر المقعد (للطالب) أو إجمالي الغرفة، والتاني بيتحسب
  if v_seat is null and v_total is not null and p_capacity > 0 then v_seat := round(v_total / p_capacity, 2); end if;
  if v_total is null and v_seat is not null then v_total := v_seat * p_capacity; end if;

  insert into public.rooms (kind, name, description, goal, audience, min_members, capacity,
                            duration_type, period_days, ends_at, price_total, seat_price, status, created_by)
  values ('public', btrim(p_name), p_description, p_goal, p_audience, p_min_members, p_capacity,
          p_duration_type, p_period_days, p_ends_at, v_total, v_seat, 'forming', auth.uid())
  returning id into new_id;
  perform public._rooms_create_seats(new_id, p_capacity);
  return new_id;
end;
$$;

-- نفس مراجعة الطلبات + حساب سعر المقعد (الإجمالي ÷ السعة)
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
    seat_price = round(p_price_total / cap, 2),
    duration_type = p_duration_type, period_days = p_period_days, ends_at = p_ends_at,
    reject_reason = null
  where id = p_room_id;

  perform public._rooms_create_seats(p_room_id, cap);

  insert into public.room_members (room_id, user_id, role, status)
  values (p_room_id, r.owner_id, 'owner', 'awaiting_payment')
  on conflict (room_id, user_id) do nothing;
end;
$$;

-- ---------- ٦) كتالوج الغرف العامة (لكل الطلاب المسجلين) ----------
-- مفيش وصول مباشر لجدول rooms للغرف اللي الطالب مش عضو فيها: الكتالوج بيرجّع حقول آمنة بس
-- (من غير صاحب الغرفة ولا الأعضاء ولا المدفوعات).
create or replace function public.list_public_rooms()
returns table (
  id uuid, name text, description text, goal text, audience text, status text,
  min_members int, capacity int, active_members bigint, seats_left bigint,
  seat_price numeric, duration_type text, period_days int,
  starts_at timestamptz, ends_at timestamptz, is_member boolean, audience_ok boolean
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
         -- لو لسه ماختارش جنسه نعتبرها مناسبة (هيتطلب منه الاختيار قبل أي اشتراك)
         (r.audience = 'mixed' or g is null or (r.audience = 'boys' and g = 'male') or (r.audience = 'girls' and g = 'female'))
  from public.rooms r
  where r.kind = 'public' and r.status in ('forming', 'active')
  order by r.created_at desc;
end;
$$;

-- ---------- ٧) الصلاحيات ----------
revoke all on function public._rooms_add_member(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.list_public_rooms() from public, anon;
grant execute on function public.list_public_rooms() to authenticated;

revoke all on function public.admin_create_public_room(text, text, text, text, int, int, text, int, timestamptz, numeric, numeric) from public, anon;
grant execute on function public.admin_create_public_room(text, text, text, text, int, int, text, int, timestamptz, numeric, numeric) to authenticated;
revoke all on function public.admin_review_room_request(uuid, boolean, numeric, int, text, int, timestamptz, text) from public, anon;
grant execute on function public.admin_review_room_request(uuid, boolean, numeric, int, text, int, timestamptz, text) to authenticated;
revoke all on function public.admin_confirm_payment(uuid, uuid, numeric, int, text, text) from public, anon;
grant execute on function public.admin_confirm_payment(uuid, uuid, numeric, int, text, text) to authenticated;
revoke all on function public.redeem_room_code(text) from public, anon;
grant execute on function public.redeem_room_code(text) to authenticated;
