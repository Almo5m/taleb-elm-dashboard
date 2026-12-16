-- ============================================
-- طالب علم — غرف المذاكرة، التحديث ١٠: تصنيف التراكمات (ورقة اللحاق)
-- شغّله مرة واحدة في SQL Editor **بعد** v1..v9. إعادة تشغيله آمنة.
--
-- الفكرة: مفيش جدول جديد في الغرف. كل طالب عنده تراكماته (جدول اللحاق المحلي على جهازه) وبينجز منها كل يوم.
-- التطبيق بيبعت للسيرفر رقمين بس لكل يوم: كام محاضرة خلّصها وكام كان المطلوب منه. مفيش أسماء مواد ولا دروس.
-- والترتيب جوه الغرفة على أساسهم.
--
-- ملحوظة أمان: رقمين التراكمات بيتبعتوا من جهاز الطالب (البيانات محلية)، فمش بنفس قوة وقت المذاكرة اللي السيرفر
-- بيحسبه بنفسه. عشان كده فيه حدود معقولة وبنرفض تواريخ مش قريبة من النهاردة.
-- ============================================

-- مستوى إيقاف مستقل من لوحة التحكم (rooms_control.catchup)
update public.app_settings
set value = value || jsonb_build_object('catchup', jsonb_build_object('enabled', true, 'message', 'تصنيف التراكمات متوقف مؤقتًا، هيرجع قريبًا'))
where key = 'rooms_control' and not (value ? 'catchup');

create table if not exists public.room_catchup_days (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,
  done smallint not null default 0 check (done between 0 and 30),
  target smallint not null default 0 check (target between 0 and 30),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
create index if not exists room_catchup_days_day_idx on public.room_catchup_days (day);

alter table public.room_catchup_days enable row level security;
revoke all on public.room_catchup_days from anon, authenticated;

-- التطبيق بيبعت إنجاز النهاردة (أو امبارح لو الجهاز لسه قافل على اليوم اللي فات)
create or replace function public.room_catchup_sync(p_day date, p_done int, p_target int)
returns void
language plpgsql security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := public._rooms_cairo_today();
begin
  perform public._rooms_require('catchup');
  if uid is null then raise exception 'NOT_ALLOWED: لازم تسجل دخول الأول'; end if;
  if p_day is null or p_day < today - 1 or p_day > today then
    raise exception 'INVALID_INPUT: التاريخ مش صحيح';
  end if;
  if p_done is null or p_done not between 0 and 30 or p_target is null or p_target not between 0 and 30 then
    raise exception 'INVALID_INPUT: الأرقام مش صحيحة';
  end if;
  -- مفيش سبب نخزّن بيانات لحد مش عضو في أي غرفة شغالة
  if not exists (select 1 from public.room_members m join public.rooms r on r.id = m.room_id
                 where m.user_id = uid and m.status = 'active' and r.status in ('active', 'grace')) then
    raise exception 'NOT_ALLOWED: انت مش عضو في أي غرفة';
  end if;
  insert into public.room_catchup_days (user_id, day, done, target, updated_at)
  values (uid, p_day, p_done, p_target, now())
  on conflict (user_id, day) do update set done = excluded.done, target = excluded.target, updated_at = now();
end;
$$;

-- الترتيب: النهاردة بعدد المحاضرات المنجزة (وعند التساوي نسبة المطلوب)، والأسبوع بمجموع المنجز ثم أيام الالتزام
-- (يوم التزام = خلّص المطلوب منه). الأرقام بس، من غير مواد ولا user_id.
create or replace function public.room_catchup_leaderboard(p_room_id uuid, p_period text default 'today')
returns jsonb
language plpgsql stable security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  today date := public._rooms_cairo_today();
  from_day date;
  lim int := public._rooms_study_cfg('board_limit', 50);
  my_rank int; my_done int; my_target int; my_met int;
begin
  perform public._rooms_require('catchup');
  if not (public.is_admin() or public.can_read_room(p_room_id)) then
    raise exception 'NOT_ALLOWED: الغرفة مش متاحة';
  end if;
  if p_period not in ('today', 'week') then raise exception 'INVALID_INPUT: الفترة مش صحيحة'; end if;
  from_day := case p_period when 'today' then today else today - 6 end;

  select q.rk, q.done, q.target, q.met into my_rank, my_done, my_target, my_met from (
    select a.user_id, a.done, a.target, a.met,
           (rank() over (order by a.done desc, a.met desc, a.rate desc))::int as rk
    from (select d.user_id, sum(d.done)::int as done, sum(d.target)::int as target,
                 count(*) filter (where d.target > 0 and d.done >= d.target)::int as met,
                 case when sum(d.target) > 0 then least(sum(d.done)::numeric / sum(d.target), 1) else 0 end as rate
          from public.room_catchup_days d
          where d.day between from_day and today and (d.done > 0 or d.target > 0)
          group by d.user_id) a
    join public.room_members m on m.room_id = p_room_id and m.user_id = a.user_id and m.status = 'active') q
  where q.user_id = uid;

  return jsonb_build_object(
    'period', p_period, 'my_rank', my_rank, 'my_done', coalesce(my_done, 0), 'my_target', coalesce(my_target, 0), 'my_days_met', coalesce(my_met, 0),
    'board', coalesce((
      select jsonb_agg(jsonb_build_object(
               'rank', b.rk, 'done', b.done, 'target', b.target, 'days_met', b.met, 'is_me', b.user_id = uid,
               'identity', public._room_identity(b.user_id)) order by b.rk, b.joined_at)
      from (
        select a.user_id, a.done, a.target, a.met, m.joined_at,
               (rank() over (order by a.done desc, a.met desc, a.rate desc))::int as rk
        from (select d.user_id, sum(d.done)::int as done, sum(d.target)::int as target,
                     count(*) filter (where d.target > 0 and d.done >= d.target)::int as met,
                     case when sum(d.target) > 0 then least(sum(d.done)::numeric / sum(d.target), 1) else 0 end as rate
              from public.room_catchup_days d
              where d.day between from_day and today and (d.done > 0 or d.target > 0)
              group by d.user_id) a
        join public.room_members m on m.room_id = p_room_id and m.user_id = a.user_id and m.status = 'active'
        order by a.done desc, a.met desc, a.rate desc, m.joined_at
        limit lim) b), '[]'::jsonb));
end;
$$;

-- التنظيف الدوري (نفس الدالة + أيام اللحاق الأقدم من ١٢٠ يوم)
create or replace function public.rooms_purge_study()
returns void
language plpgsql security definer
set search_path = public
as $$
begin
  delete from public.room_study_daily where day < public._rooms_cairo_today() - 120;
  delete from public.room_study_sessions where starts_at < now() - interval '90 days';
  delete from public.room_profile_reports where status = 'closed' and closed_at < now() - interval '180 days';
  delete from public.room_daily_tasks where day < public._rooms_cairo_today() - 120;
  delete from public.room_catchup_days where day < public._rooms_cairo_today() - 120;
end;
$$;

revoke all on function public.rooms_purge_study() from public, anon, authenticated;
revoke all on function public.room_catchup_sync(date, int, int) from public, anon;
revoke all on function public.room_catchup_leaderboard(uuid, text) from public, anon;
grant execute on function public.room_catchup_sync(date, int, int) to authenticated;
grant execute on function public.room_catchup_leaderboard(uuid, text) to authenticated;
