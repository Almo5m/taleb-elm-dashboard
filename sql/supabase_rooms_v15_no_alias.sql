-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ١٥: إلغاء الاسم المستعار
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v14. إعادة تشغيله آمنة.
--
-- القرار: كل الطلاب بيظهروا في الرومات باسمهم الحقيقي. بروفايل الرومات فضل للصورة بس
-- (صورة الحساب / صورة جاهزة / صورة مرفوعة). الاسم المستعار اتشال تمامًا:
--   - أي صف قديم باسم مستعار بيتحوّل لاسم حقيقي (الصورة المختارة بتفضل).
--   - set_room_profile بيرفض وضع alias (حتى لو جه من نسخة تطبيق قديمة).
--   - الهوية اللي بتظهر في كل الترتيبات والمكافآت والجلسات اسمها الحقيقي دايمًا.
-- ============================================

update public.room_profiles set display_mode = 'real', alias = null where display_mode <> 'real' or alias is not null;

alter table public.room_profiles drop constraint if exists room_profiles_real_only;
alter table public.room_profiles add constraint room_profiles_real_only check (display_mode = 'real' and alias is null);

-- هوية الطالب جوه الرومات: اسمه الحقيقي + الصورة اللي اختارها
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
  return jsonb_build_object(
    'name', coalesce(nullif(btrim(pr.name), ''), 'طالب'),
    'kind', case coalesce(rp.avatar_kind, 'account') when 'preset' then 'preset' when 'upload' then 'upload' else 'account' end,
    'value', case coalesce(rp.avatar_kind, 'account') when 'preset' then rp.avatar_preset when 'upload' then rp.avatar_url else pr.avatar_url end);
end;
$$;

-- نفس التوقيع القديم (عشان نسخ التطبيق القديمة متكسرش)، لكن الاسم المستعار مرفوض
create or replace function public.set_room_profile(
  p_mode text, p_alias text default null, p_avatar_kind text default 'account',
  p_avatar_preset text default null, p_avatar_url text default null
) returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  up text := nullif(btrim(coalesce(p_avatar_url, '')), '');
  pre text := nullif(btrim(coalesce(p_avatar_preset, '')), '');
begin
  perform public._rooms_require('all');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if p_mode is distinct from 'real' or nullif(btrim(coalesce(p_alias, '')), '') is not null then
    raise exception 'INVALID_INPUT: الاسم المستعار اتلغى، بتظهر في الرومات باسمك الحقيقي';
  end if;
  if p_avatar_kind not in ('account', 'preset', 'upload') then raise exception 'INVALID_INPUT: نوع الصورة مش صحيح'; end if;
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
  values (uid, 'real', null, p_avatar_kind,
          case when p_avatar_kind = 'preset' then pre end,
          case when p_avatar_kind = 'upload' then up end, now())
  on conflict (user_id) do update
    set display_mode = 'real', alias = null, avatar_kind = excluded.avatar_kind,
        avatar_preset = excluded.avatar_preset, avatar_url = excluded.avatar_url, updated_at = now();
  return public.my_room_profile();
end;
$$;

revoke all on function public._room_identity(uuid) from public, anon, authenticated;
revoke all on function public.set_room_profile(text, text, text, text, text) from public, anon;
grant execute on function public.set_room_profile(text, text, text, text, text) to authenticated;
