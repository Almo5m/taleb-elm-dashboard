-- ============================================================
-- إدارة لوحة التصنيف: إخفاء طالب منها + سجل يومي للإحصائيات
-- ------------------------------------------------------------
-- شغّله مرة واحدة في SQL Editor. إعادة تشغيله آمنة. بيعتمد على public.is_admin() وجدول user_stats.
--
-- ١) إخفاء من التصنيف (leaderboard_exclusions): الطالب المخفي بيختفي من التصنيف عند الباقي، وبيفضل يشوف أرقامه هو.
--    مفيش تعديل لأرقام الطالب: التطبيق بيبعت إجماليه من جهازه في كل مزامنة، فأي تصحيح من السيرفر كان هيتكتب فوقه.
--    سياسة القراءة بتستدعي دالة security definer لأن جدول الإخفاء نفسه عليه RLS للأدمن بس
--    (subquery مباشر في السياسة كان هيشوف صفر صفوف عند الطالب فمفيش حد كان هيتخفي).
--
-- ٢) سجل يومي (user_stats_history): لكل طالب في كل يوم (بتوقيت القاهرة) صف واحد فيه الإجمالي آخر اليوم،
--    وقيمته قبل أول كتابة في اليوم، وميعاد المزامنة اللي قبلها. ده اللي بيفرّق بين:
--      - ضيف سجّل وأول مزامنة رفعت تاريخه (قفزة واحدة، hours_before فاضي)
--      - إجمالي بيزيد أسرع من الوقت الحقيقي بين مزامنتين (مستحيل لو الجلسات اتسجّلت لايف)
--    بيتملي من دلوقتي وللأمام (مفيش تاريخ قديم). الـtrigger مابيمنعش ولا بيرمي أي خطأ: لو فشل التطبيق مش بيتأثر.
-- ============================================================

-- ---------- ١) الإخفاء من التصنيف ----------
create table if not exists public.leaderboard_exclusions (
  user_id uuid primary key references auth.users on delete cascade,
  reason text not null check (char_length(btrim(reason)) >= 3),
  excluded_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now()
);

alter table public.leaderboard_exclusions enable row level security;
drop policy if exists "leaderboard_exclusions_admin_select" on public.leaderboard_exclusions;
create policy "leaderboard_exclusions_admin_select" on public.leaderboard_exclusions for select using (public.is_admin());
-- مفيش سياسات كتابة: الكتابة بالدوال تحت بس

create or replace function public._leaderboard_excluded(p_user_id uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$ select exists (select 1 from public.leaderboard_exclusions where user_id = p_user_id) $$;

revoke all on function public._leaderboard_excluded(uuid) from public, anon;
grant execute on function public._leaderboard_excluded(uuid) to authenticated;

-- نفس سياسة القراءة بالاسم القديم + استثناء المخفيين (الطالب نفسه والأدمن بيشوفوا الصف دايمًا)
drop policy if exists "Everyone can view leaderboard stats" on public.user_stats;
create policy "Everyone can view leaderboard stats" on public.user_stats for select to authenticated
  using (user_id = auth.uid() or public.is_admin() or not public._leaderboard_excluded(user_id));

create or replace function public.admin_exclude_from_leaderboard(p_user_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'FORBIDDEN: أدمن بس' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'INVALID_INPUT: اكتب سبب الإخفاء (٣ حروف على الأقل)'; end if;
  if not exists (select 1 from auth.users where id = p_user_id) then raise exception 'INVALID_INPUT: الحساب مش موجود'; end if;
  insert into public.leaderboard_exclusions (user_id, reason, excluded_by)
  values (p_user_id, btrim(p_reason), auth.uid())
  on conflict (user_id) do update set reason = excluded.reason, excluded_by = excluded.excluded_by, created_at = now();
end;
$$;

create or replace function public.admin_include_in_leaderboard(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'FORBIDDEN: أدمن بس' using errcode = '42501'; end if;
  delete from public.leaderboard_exclusions where user_id = p_user_id;
  if not found then raise exception 'INVALID_INPUT: الطالب مش مخفي من التصنيف'; end if;
end;
$$;

revoke all on function public.admin_exclude_from_leaderboard(uuid, text) from public, anon;
revoke all on function public.admin_include_in_leaderboard(uuid) from public, anon;
grant execute on function public.admin_exclude_from_leaderboard(uuid, text) to authenticated;
grant execute on function public.admin_include_in_leaderboard(uuid) to authenticated;

-- ---------- ٢) السجل اليومي ----------
create table if not exists public.user_stats_history (
  user_id uuid not null references auth.users on delete cascade,
  day date not null,                              -- اليوم بتوقيت القاهرة
  total_study_hours numeric not null,             -- الإجمالي بعد آخر كتابة في اليوم
  current_streak int,
  achievements_count int,
  hours_before numeric,                           -- الإجمالي قبل أول كتابة في اليوم (فاضي = أول إدخال للصف)
  prev_synced_at timestamptz,                     -- ميعاد المزامنة اللي قبل أول كتابة في اليوم
  writes int not null default 1,
  updated_at timestamptz not null default now(),  -- ميعاد آخر كتابة في اليوم
  primary key (user_id, day)
);
create index if not exists user_stats_history_day_idx on public.user_stats_history (day desc);

alter table public.user_stats_history enable row level security;
drop policy if exists "user_stats_history_admin_select" on public.user_stats_history;
create policy "user_stats_history_admin_select" on public.user_stats_history for select using (public.is_admin());

-- AFTER trigger: الـupsert اللي نتيجته تحديث بيوصل هنا كـ UPDATE ومعاه OLD (عكس BEFORE INSERT)
create or replace function public.user_stats_history_snap()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Africa/Cairo')::date;
begin
  insert into public.user_stats_history (user_id, day, total_study_hours, current_streak, achievements_count, hours_before, prev_synced_at)
  values (
    NEW.user_id, v_day, coalesce(NEW.total_study_hours, 0), NEW.current_streak, NEW.achievements_count,
    case when tg_op = 'UPDATE' then OLD.total_study_hours else null end,
    case when tg_op = 'UPDATE' then OLD.updated_at else null end
  )
  on conflict (user_id, day) do update
    set total_study_hours = excluded.total_study_hours,
        current_streak = excluded.current_streak,
        achievements_count = excluded.achievements_count,
        writes = public.user_stats_history.writes + 1,
        updated_at = now();
  return null;
exception when others then
  return null; -- السجل للمراجعة بس: مايوقّفش مزامنة الطالب أبدًا
end;
$$;

revoke all on function public.user_stats_history_snap() from public, anon, authenticated;

drop trigger if exists user_stats_history_trg on public.user_stats;
create trigger user_stats_history_trg after insert or update on public.user_stats
  for each row execute function public.user_stats_history_snap();

-- تنضيف اختياري (لو pg_cron متفعّل): بيمسح السجل الأقدم من ١٨٠ يوم
create or replace function public.purge_user_stats_history(p_days int default 180)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  delete from public.user_stats_history where day < (now() at time zone 'Africa/Cairo')::date - greatest(coalesce(p_days, 180), 30);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.purge_user_stats_history(int) from public, anon, authenticated;
-- select cron.schedule('user-stats-history-purge', '15 3 * * *', $$select public.purge_user_stats_history()$$);
