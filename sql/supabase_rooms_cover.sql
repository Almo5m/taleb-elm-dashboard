-- ============================================
-- طالب علم — غرف المذاكرة: صورة الغرفة (بتترفع من لوحة التحكم)
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v15. إعادة تشغيله آمنة.
-- (اسمه من غير رقم نسخة عن قصد، عشان ما يتعارضش مع أي سكريبت تاني بيتضاف بالتوازي.)
--
--   - عمود rooms.cover_url: رابط الصورة (https فقط). التطبيق بيقراه أوتوماتيك لأنه بيعمل select على جدول rooms،
--     فمفيش دالة اتغيّرت (ولا أي حاجة ليها علاقة بالدفع).
--   - bucket عام للعرض اسمه room-covers: الأدمن بس هو اللي بيرفع/يمسح (is_admin).
--   - admin_set_room_cover: بيحفظ الرابط (أو null عشان تشيل الصورة).
-- ============================================

alter table public.rooms add column if not exists cover_url text;
alter table public.rooms drop constraint if exists rooms_cover_url_check;
alter table public.rooms add constraint rooms_cover_url_check
  check (cover_url is null or (char_length(cover_url) <= 500 and cover_url ~ '^https://'));

-- صور الغرف: عامة للقراءة (بتظهر لكل الطلاب)، والكتابة للأدمن بس. ٢ ميجا، صور بس.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('room-covers', 'room-covers', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "room covers public read" on storage.objects;
create policy "room covers public read" on storage.objects
  for select using (bucket_id = 'room-covers');

drop policy if exists "room covers admin write" on storage.objects;
create policy "room covers admin write" on storage.objects
  for all to authenticated
  using (bucket_id = 'room-covers' and public.is_admin())
  with check (bucket_id = 'room-covers' and public.is_admin());

-- حفظ رابط الصورة. الرابط لازم يكون من bucket الصور ده (مفيش روابط خارجية). null = شيل الصورة.
create or replace function public.admin_set_room_cover(p_room_id uuid, p_url text)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  u text := nullif(btrim(coalesce(p_url, '')), '');
begin
  perform public._rooms_require_admin();
  if u is not null and position('/storage/v1/object/public/room-covers/' in u) = 0 then
    raise exception 'INVALID_INPUT: الرابط لازم يكون من تخزين صور الغرف';
  end if;
  update public.rooms set cover_url = u where id = p_room_id;
  if not found then raise exception 'INVALID_INPUT: الغرفة مش موجودة'; end if;
end;
$$;

revoke all on function public.admin_set_room_cover(uuid, text) from public, anon;
grant execute on function public.admin_set_room_cover(uuid, text) to authenticated;
