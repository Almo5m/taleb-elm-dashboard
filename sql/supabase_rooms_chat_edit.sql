-- ============================================
-- طالب علم — غرف المذاكرة: تعديل الرسالة + صورة الطالب في المحادثة وقايمة الأعضاء
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v15. إعادة تشغيله آمنة.
-- (اسمه من غير رقم نسخة عن قصد، عشان ما يتعارضش مع أي سكريبت تاني بيتضاف بالتوازي.)
--
--   ١) room_messages: عمود edited_at. والنص الأصلي بيتحفظ مرة واحدة في جدول منفصل للأدمن بس (room_message_edits)
--      عشان الإدارة تراجع لو حد عدّل رسالة بعد ما اتبلّغ عنها. **مش عمود في room_messages** لأن أعضاء الغرفة
--      بيقروا الجدول ده (سياسة Realtime) فالنص الأصلي كان هيبان لأي عضو عن طريق الـAPI أو Realtime.
--   ٢) _rooms_message_json: بيضيف edited_at (بيستخدمه list/pinned/send).
--   ٣) room_edit_message: تعديل رسالتي بس، بنفس قواعد الإرسال (عضو نشط، مش معلّق/مقيّد، الشروط، الطول، الكلمات الممنوعة،
--      الحد في الدقيقة) + نافذة زمنية (rooms_limits.chat_edit_window_minutes، الافتراضي ٢٤ ساعة) + مفيش تعديل لو فيه بلاغ مفتوح.
--   ٤) room_members_list: بيضيف identity (الاسم + الصورة اللي اختارها في الرومات) عشان المحادثة وقايمة الأعضاء يعرضوا الصورة.
-- ============================================

alter table public.room_messages add column if not exists edited_at timestamptz;

-- النص الأصلي قبل أول تعديل: الأدمن بس (من غير أي سياسة للطلاب، وRLS مفعّل)
create table if not exists public.room_message_edits (
  message_id bigint primary key references public.room_messages on delete cascade,
  body_original text not null,
  first_edited_at timestamptz not null default now()
);
alter table public.room_message_edits enable row level security;
drop policy if exists "room_message_edits_admin" on public.room_message_edits;
create policy "room_message_edits_admin" on public.room_message_edits for select using (public.is_admin());
revoke all on table public.room_message_edits from anon, authenticated;
grant select on table public.room_message_edits to authenticated;

-- لو النسخة الأولى من السكريبت اتشغّلت قبل كده: انقل النصوص الأصلية للجدول الجديد وامسح العمود
do $mig$
begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'room_messages' and column_name = 'body_original') then
    execute 'insert into public.room_message_edits (message_id, body_original, first_edited_at)
             select id, body_original, coalesce(edited_at, now()) from public.room_messages
             where body_original is not null on conflict (message_id) do nothing';
    execute 'alter table public.room_messages drop column body_original';
  end if;
end
$mig$;

-- ---------- ٢) شكل الرسالة المرجّع للتطبيق ----------
create or replace function public._rooms_message_json(m public.room_messages)
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', m.id, 'author_id', m.author_id, 'body', m.body, 'kind', m.kind,
    'is_pinned', m.is_pinned, 'created_at', m.created_at, 'edited_at', m.edited_at,
    'author_name', (select p.name from public.profiles p where p.id = m.author_id)
  )
$$;

-- ---------- ٣) تعديل رسالة ----------
create or replace function public.room_edit_message(p_message_id bigint, p_body text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  m public.room_messages%rowtype;
  r public.rooms%rowtype;
  new_body text := btrim(coalesce(p_body, ''));
  window_m int := public._rooms_limit('chat_edit_window_minutes', 1440);
  recent int;
begin
  perform public._rooms_require('all');
  perform public._rooms_require('chat');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;

  select * into m from public.room_messages where id = p_message_id for update;
  if not found or m.hidden_at is not null or m.deleted_at is not null then
    raise exception 'INVALID_INPUT: الرسالة مش موجودة';
  end if;
  if m.author_id is distinct from uid then raise exception 'NOT_ALLOWED: تقدر تعدّل رسايلك بس'; end if;
  if m.kind <> 'chat' then raise exception 'NOT_ALLOWED: الإعلانات مبتتعدّلش من هنا'; end if;
  if now() > m.created_at + make_interval(mins => window_m) then
    raise exception 'NOT_ALLOWED: عدّى وقت تعديل الرسالة';
  end if;

  select * into r from public.rooms where id = m.room_id;
  if not found or r.status not in ('active', 'grace') then
    raise exception 'NOT_ALLOWED: المحادثة متاحة بس في الغرفة الشغالة';
  end if;
  if not exists (select 1 from public.room_members where room_id = m.room_id and user_id = uid and status = 'active') then
    raise exception 'NOT_ALLOWED: انت مش عضو نشط في الغرفة دي';
  end if;
  if public._rooms_sanctioned(uid, m.room_id, array['suspend']) then
    raise exception 'NOT_ALLOWED: عضويتك في الغرفة معلّقة مؤقتًا';
  end if;
  if public._rooms_sanctioned(uid, m.room_id, array['restrict']) then
    raise exception 'NOT_ALLOWED: مقيّد من الكتابة مؤقتًا بقرار من الإدارة';
  end if;
  if not public._rooms_terms_ok(uid) then
    raise exception 'NOT_ALLOWED: لازم توافق على شروط الغرف الأول';
  end if;
  if char_length(new_body) = 0 then raise exception 'INVALID_INPUT: اكتب رسالة'; end if;
  if char_length(new_body) > public._rooms_limit('max_message_length', 500) then
    raise exception 'INVALID_INPUT: الرسالة أطول من % حرف', public._rooms_limit('max_message_length', 500);
  end if;
  -- مفيش تغيير فعلي: نرجّع الرسالة زي ما هي (من غير ما نعلّمها معدّلة)
  if new_body = m.body then return public._rooms_message_json(m); end if;
  if exists (select 1 from public.room_reports where message_id = m.id and status in ('open', 'reviewing')) then
    raise exception 'NOT_ALLOWED: الرسالة دي عليها بلاغ مفتوح ومينفعش تتعدّل';
  end if;
  select count(*) into recent from public.room_messages
  where room_id = m.room_id and author_id = uid and edited_at > now() - interval '1 minute';
  if recent >= public._rooms_limit('chat_rate_per_minute', 10) then
    raise exception 'RATE_LIMIT: براحة شوية! استنى لحظة قبل التعديل الجاي';
  end if;
  perform public._rooms_check_banned_words(new_body);

  insert into public.room_message_edits (message_id, body_original) values (m.id, m.body)
  on conflict (message_id) do nothing;
  update public.room_messages set body = new_body, edited_at = now() where id = m.id returning * into m;
  return public._rooms_message_json(m);
end;
$$;

-- ---------- ٤) قايمة الأعضاء + هوية كل عضو (الاسم والصورة) ----------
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
      'identity', public._room_identity(m.user_id),
      'tasks_done', (select count(*) from public.room_task_assignees a
                     where a.room_id = m.room_id and a.user_id = m.user_id and a.status = 'done')
    ) order by (m.role = 'owner') desc, m.joined_at)
    from public.room_members m
    join public.profiles p on p.id = m.user_id
    where m.room_id = p_room_id and m.status in ('active', 'awaiting_payment')
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.room_edit_message(bigint, text) from public, anon;
grant execute on function public.room_edit_message(bigint, text) to authenticated;
