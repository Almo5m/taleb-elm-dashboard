-- ============================================
-- طالب علم — غرف المذاكرة، المرحلة ٣-ب: الإشعارات
-- شغّله مرة واحدة في SQL Editor **بعد** v1 و v1b و v2 و v3. إعادة تشغيله آمنة.
--
-- الفكرة: كل حدث مهم بيتسجّل في جدول `room_notifications` (بـtriggers على الجداول، من غير ما
-- نعدّل أي دالة موجودة). منه بتطلع حاجتين:
--   ١) صندوق الإشعارات جوه التطبيق (جرس + عدّاد غير المقروء) — شغال من غير أي إعداد إضافي.
--   ٢) إشعار Push على الموبايل: بيتبعت بـEdge Function `send-room-pushes` (اختيارية، شوف الشرح تحت).
-- مفيش إشعار لكل رسالة عادية في المحادثة. الأحداث المهمة بس.
-- ============================================

-- ---------- ١) إعدادات ----------
update public.app_settings
set value = value
  || case when value ? 'reminder_minutes' then '{}'::jsonb else '{"reminder_minutes": 30}'::jsonb end
  || case when value ? 'task_reminder_hours' then '{}'::jsonb else '{"task_reminder_hours": 24}'::jsonb end
  || case when value ? 'notifications_retention_days' then '{}'::jsonb else '{"notifications_retention_days": 30}'::jsonb end
where key = 'rooms_limits';

-- ---------- ٢) الجدول ----------
create table if not exists public.room_notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  room_id uuid references public.rooms on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  ref_id text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  push_sent_at timestamptz,
  push_attempts int not null default 0
);
create index if not exists room_notifications_user_idx on public.room_notifications (user_id, id desc);
create index if not exists room_notifications_push_idx on public.room_notifications (id) where push_sent_at is null;
-- تذكير واحد بس لكل (طالب، نوع، عنصر) — بيمنع تكرار تذكيرات المواعيد
create unique index if not exists room_notifications_dedupe on public.room_notifications (user_id, kind, ref_id) where ref_id is not null;

alter table public.room_notifications enable row level security;
drop policy if exists "room_notifications_own" on public.room_notifications;
create policy "room_notifications_own" on public.room_notifications for select
  using (user_id = auth.uid() and public._rooms_enabled());

-- ---------- ٣) دوال داخلية ----------
create or replace function public._rooms_notify(
  p_user_id uuid, p_room_id uuid, p_kind text, p_title text, p_body text, p_ref_id text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_user_id is null then return; end if;
  insert into public.room_notifications (user_id, room_id, kind, title, body, ref_id)
  values (p_user_id, p_room_id, p_kind, left(p_title, 100), left(p_body, 300), p_ref_id)
  on conflict do nothing;
end;
$$;

-- لكل الأعضاء النشطين في الغرفة (ماعدا p_except)
create or replace function public._rooms_notify_members(
  p_room_id uuid, p_kind text, p_title text, p_body text, p_ref_id text default null, p_except uuid default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  m record;
begin
  for m in select user_id from public.room_members
           where room_id = p_room_id and status = 'active' and user_id is distinct from p_except loop
    perform public._rooms_notify(m.user_id, p_room_id, p_kind, p_title, p_body, p_ref_id);
  end loop;
end;
$$;

create or replace function public._rooms_room_name(p_room_id uuid)
returns text
language sql stable security definer
set search_path = public
as $$ select coalesce((select name from public.rooms where id = p_room_id), 'الغرفة') $$;

-- ---------- ٤) triggers على الأحداث المهمة ----------
-- تغيّر حالة الغرفة
create or replace function public._rooms_trg_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n text := new.name;
begin
  if new.status is not distinct from old.status then return new; end if;

  if old.status = 'pending_approval' and new.status = 'forming' then
    perform public._rooms_notify(new.owner_id, new.id, 'room_approved', 'طلب الغرفة اتقبل',
      'الإدارة وافقت على غرفة «' || n || '». تواصل معاها عشان تأكّد الدفع.');
  elsif old.status = 'pending_approval' and new.status = 'rejected' then
    perform public._rooms_notify(new.owner_id, new.id, 'room_rejected', 'طلب الغرفة اترفض',
      'للأسف طلب غرفة «' || n || '» اترفض' || case when coalesce(new.reject_reason, '') <> '' then '. السبب: ' || new.reject_reason else '.' end);
  elsif old.status = 'forming' and new.status = 'active' then
    perform public._rooms_notify_members(new.id, 'room_started', 'الغرفة بدأت', 'غرفة «' || n || '» اكتملت وبدأت. يلا نذاكر!');
  elsif new.status = 'grace' then
    perform public._rooms_notify_members(new.id, 'room_grace', 'اشتراك الغرفة خلص',
      'اشتراك غرفة «' || n || '» انتهى وهي في فترة سماح. تواصل مع الإدارة قبل ما تتقفل.');
  elsif new.status = 'suspended' then
    perform public._rooms_notify_members(new.id, 'room_suspended', 'الغرفة معلّقة', 'غرفة «' || n || '» اتعلّقت مؤقتًا من الإدارة.');
  elsif new.status = 'closed' then
    perform public._rooms_notify_members(new.id, 'room_closed', 'الغرفة اتقفلت', 'غرفة «' || n || '» اتقفلت.');
  elsif new.status = 'ended' then
    perform public._rooms_notify_members(new.id, 'room_ended', 'الغرفة انتهت', 'غرفة «' || n || '» انتهت.');
  elsif old.status in ('suspended', 'grace') and new.status = 'active' then
    perform public._rooms_notify_members(new.id, 'room_resumed', 'الغرفة رجعت', 'غرفة «' || n || '» رجعت شغالة.');
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_notify_status on public.rooms;
create trigger rooms_notify_status after update of status on public.rooms
  for each row execute function public._rooms_trg_status();

-- تأكيد الدفع
create or replace function public._rooms_trg_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'confirmed' and new.payer_id is not null then
    perform public._rooms_notify(new.payer_id, new.room_id, 'payment_confirmed', 'الدفع اتأكد',
      'الإدارة أكّدت دفعتك لغرفة «' || public._rooms_room_name(new.room_id) || '».', new.id::text);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_notify_payment on public.room_payments;
create trigger rooms_notify_payment after insert on public.room_payments
  for each row execute function public._rooms_trg_payment();

-- انضمام عضو (من كود أو من تأكيد دفع)
create or replace function public._rooms_trg_member()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role = 'member' and new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    perform public._rooms_notify(new.user_id, new.room_id, 'joined', 'انضممت لغرفة',
      'بقيت عضو في غرفة «' || public._rooms_room_name(new.room_id) || '».', new.room_id::text);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_notify_member on public.room_members;
create trigger rooms_notify_member after insert or update of status on public.room_members
  for each row execute function public._rooms_trg_member();

-- إعلان مهم في الغرفة (الرسايل العادية مفيهاش إشعارات)
create or replace function public._rooms_trg_announcement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.kind = 'announcement' then
    perform public._rooms_notify_members(new.room_id, 'announcement', 'إعلان جديد في ' || public._rooms_room_name(new.room_id),
      left(new.body, 120), new.id::text, new.author_id);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_notify_announcement on public.room_messages;
create trigger rooms_notify_announcement after insert on public.room_messages
  for each row execute function public._rooms_trg_announcement();

-- قرارات الإشراف اللي تخص الطالب (من غير تفاصيل داخلية)
create or replace function public._rooms_trg_sanction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t text;
  b text;
begin
  case new.level
    when 'notice' then t := 'تنبيه من الإدارة'; b := 'وصلك تنبيه من الإدارة بخصوص سلوكك في الغرف.';
    when 'warning' then t := 'إنذار من الإدارة'; b := 'وصلك إنذار من الإدارة. تكرار المخالفة ممكن يؤدي لعقوبة أشد.';
    when 'restrict' then t := 'اتقيّدت من الكتابة'; b := 'الإدارة قيّدتك من الكتابة في المحادثة لفترة مؤقتة.';
    when 'suspend' then t := 'عضويتك معلّقة'; b := 'الإدارة علّقت عضويتك مؤقتًا.';
    when 'remove' then t := 'اتشلت من الغرفة'; b := 'الإدارة شالتك من غرفة «' || public._rooms_room_name(new.room_id) || '».';
    else t := 'حظر من الغرف'; b := 'الإدارة حظرتك من غرف المذاكرة.';
  end case;
  if coalesce(new.reason, '') <> '' then b := b || ' السبب: ' || left(new.reason, 120); end if;
  perform public._rooms_notify(new.user_id, new.room_id, 'sanction_' || new.level, t, b, new.id::text);
  return new;
end;
$$;
drop trigger if exists rooms_notify_sanction on public.room_sanctions;
create trigger rooms_notify_sanction after insert on public.room_sanctions
  for each row execute function public._rooms_trg_sanction();

-- ردود الإدارة على طلبات وبلاغات الطالب
create or replace function public._rooms_trg_removal_decided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'rejected') then
    perform public._rooms_notify(new.requested_by, new.room_id, 'removal_decided', 'قرار طلب الحذف',
      case when new.status = 'approved' then 'الإدارة وافقت على حذف الرسالة اللي طلبتها.' else 'الإدارة رفضت طلب حذف الرسالة وأعادتها.' end,
      new.id::text);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_notify_removal on public.room_message_removal_requests;
create trigger rooms_notify_removal after update of status on public.room_message_removal_requests
  for each row execute function public._rooms_trg_removal_decided();

create or replace function public._rooms_trg_report_decided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status in ('open', 'reviewing') and new.status in ('resolved', 'dismissed') then
    perform public._rooms_notify(new.reporter_id, new.room_id, 'report_decided', 'راجعنا بلاغك',
      'شكرًا على بلاغك. الإدارة راجعته واتخذت القرار المناسب.', new.id::text);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_notify_report on public.room_reports;
create trigger rooms_notify_report after update of status on public.room_reports
  for each row execute function public._rooms_trg_report_decided();

create or replace function public._rooms_trg_review_decided()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status = 'open' and new.status in ('resolved', 'dismissed') then
    perform public._rooms_notify(new.requested_by, new.room_id, 'review_decided', 'قرار مراجعة العضو',
      'الإدارة راجعت طلبك بخصوص العضو واتخذت القرار.', new.id::text);
  end if;
  return new;
end;
$$;
drop trigger if exists rooms_notify_review on public.room_member_review_requests;
create trigger rooms_notify_review after update of status on public.room_member_review_requests
  for each row execute function public._rooms_trg_review_decided();

-- ---------- ٥) تذكيرات المواعيد (بتتنادى بجدول زمني) ----------
-- جلسة/اختبار/تسليم هيبدأ خلال reminder_minutes، ومهمة موعدها خلال task_reminder_hours ولسه ماخلصتش.
-- تذكير واحد بس لكل عنصر (الفهرس الفريد بيمنع التكرار).
create or replace function public.rooms_notify_due()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n_before int;
  n_after int;
  ev record;
  tk record;
  mem record;
  mins int := public._rooms_limit('reminder_minutes', 30);
  hrs int := public._rooms_limit('task_reminder_hours', 24);
begin
  if not public._rooms_enabled() then return 0; end if;
  select count(*) into n_before from public.room_notifications;

  for ev in
    select e.* from public.room_events e join public.rooms r on r.id = e.room_id
    where r.status in ('active', 'grace') and e.starts_at > now() and e.starts_at <= now() + make_interval(mins => mins)
  loop
    perform public._rooms_notify_members(ev.room_id, 'event_soon',
      case ev.kind when 'exam' then 'اختبار قريب' when 'deadline' then 'موعد تسليم قريب' else 'ميعاد قريب' end,
      ev.title || ' — في غرفة «' || public._rooms_room_name(ev.room_id) || '»', ev.id::text);
  end loop;

  for tk in
    select t.* from public.room_tasks t join public.rooms r on r.id = t.room_id
    where r.status in ('active', 'grace') and t.due_at > now() and t.due_at <= now() + make_interval(hours => hrs)
  loop
    for mem in
      select m.user_id from public.room_members m
      where m.room_id = tk.room_id and m.status = 'active'
        and (tk.for_all or exists (select 1 from public.room_task_assignees a where a.task_id = tk.id and a.user_id = m.user_id))
        and coalesce((select a.status from public.room_task_assignees a where a.task_id = tk.id and a.user_id = m.user_id), 'not_started') <> 'done'
    loop
      perform public._rooms_notify(mem.user_id, tk.room_id, 'task_due', 'مهمة موعدها قرب',
        tk.title || ' — في غرفة «' || public._rooms_room_name(tk.room_id) || '»', tk.id::text);
    end loop;
  end loop;

  select count(*) into n_after from public.room_notifications;
  return n_after - n_before;
end;
$$;

create or replace function public.rooms_purge_old_notifications()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  delete from public.room_notifications
  where created_at < now() - make_interval(days => public._rooms_limit('notifications_retention_days', 30));
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---------- ٦) دوال التطبيق ----------
create or replace function public.my_room_notifications(p_limit int default 50)
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
begin
  perform public._rooms_require('all');
  if auth.uid() is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', n.id, 'room_id', n.room_id, 'kind', n.kind, 'title', n.title,
                                        'body', n.body, 'created_at', n.created_at, 'read', n.read_at is not null)
                     order by n.id desc)
    from (select * from public.room_notifications where user_id = auth.uid()
          order by id desc limit least(greatest(coalesce(p_limit, 50), 1), 100)) n
  ), '[]'::jsonb);
end;
$$;

create or replace function public.room_unread_notifications_count()
returns int
language sql stable security definer
set search_path = public
as $$
  select case when public._rooms_enabled() and auth.uid() is not null
              then (select count(*)::int from public.room_notifications where user_id = auth.uid() and read_at is null)
              else 0 end
$$;

-- بيعلّم كل اللي id بتاعه <= p_up_to_id مقروء (أو كله لو null)
create or replace function public.mark_room_notifications_read(p_up_to_id bigint default null)
returns void
language sql security definer
set search_path = public
as $$
  update public.room_notifications set read_at = now()
  where user_id = auth.uid() and read_at is null and (p_up_to_id is null or id <= p_up_to_id)
$$;

-- ---------- ٧) للـEdge Function (service_role بس): الإشعارات اللي لسه ماتبعتتش ----------
create or replace function public.rooms_pending_pushes(p_limit int default 100)
returns table (id bigint, user_id uuid, title text, body text, room_id uuid, tokens text[])
language sql security definer
set search_path = public
as $$
  select n.id, n.user_id, n.title, n.body, n.room_id,
         coalesce((select array_agg(d.token) from public.device_tokens d where d.user_id = n.user_id), '{}')
  from public.room_notifications n
  where n.push_sent_at is null and n.push_attempts < 3 and n.created_at > now() - interval '1 day'
  order by n.id limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;

create or replace function public.rooms_mark_push_result(p_id bigint, p_sent boolean)
returns void
language sql security definer
set search_path = public
as $$
  update public.room_notifications
  set push_sent_at = case when p_sent then now() end, push_attempts = push_attempts + 1
  where id = p_id
$$;

-- ---------- ٨) الصلاحيات ----------
revoke all on function public._rooms_notify(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public._rooms_notify_members(uuid, text, text, text, text, uuid) from public, anon, authenticated;
revoke all on function public._rooms_room_name(uuid) from public, anon, authenticated;
revoke all on function public._rooms_trg_status() from public, anon, authenticated;
revoke all on function public._rooms_trg_payment() from public, anon, authenticated;
revoke all on function public._rooms_trg_member() from public, anon, authenticated;
revoke all on function public._rooms_trg_announcement() from public, anon, authenticated;
revoke all on function public._rooms_trg_sanction() from public, anon, authenticated;
revoke all on function public._rooms_trg_removal_decided() from public, anon, authenticated;
revoke all on function public._rooms_trg_report_decided() from public, anon, authenticated;
revoke all on function public._rooms_trg_review_decided() from public, anon, authenticated;
revoke all on function public.rooms_notify_due() from public, anon, authenticated;
revoke all on function public.rooms_purge_old_notifications() from public, anon, authenticated;
revoke all on function public.rooms_pending_pushes(int) from public, anon, authenticated;
revoke all on function public.rooms_mark_push_result(bigint, boolean) from public, anon, authenticated;

revoke all on function public.my_room_notifications(int) from public, anon;
revoke all on function public.room_unread_notifications_count() from public, anon;
revoke all on function public.mark_room_notifications_read(bigint) from public, anon;
grant execute on function public.my_room_notifications(int) to authenticated;
grant execute on function public.room_unread_notifications_count() to authenticated;
grant execute on function public.mark_room_notifications_read(bigint) to authenticated;
-- سياسة قراءة الإشعارات بتستخدم _rooms_enabled، فلازم الطالب يقدر ينفّذها (بترجّع true/false بس)
grant execute on function public._rooms_enabled() to authenticated;
-- (rooms_pending_pushes و rooms_mark_push_result بيتنادوا بـservice_role بس، وهو بيتخطى الصلاحيات)

-- ---------- ٩) الجدولة (اختياري، لو pg_cron متفعّل) ----------
-- select cron.schedule('rooms-due', '*/10 * * * *', $$select public.rooms_notify_due()$$);
-- select cron.schedule('rooms-purge-notifications', '30 3 * * *', $$select public.rooms_purge_old_notifications()$$);
