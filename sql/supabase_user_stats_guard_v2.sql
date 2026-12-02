-- ============================================================
-- حارس user_stats — النسخة ٢: إصلاح الـupsert
-- ------------------------------------------------------------
-- شغّله مرة واحدة في SQL Editor بعد supabase_user_stats_guard.sql. إعادة تشغيله آمنة.
-- بيستبدل الدالة guard_user_stats() بس: مابيغيّرش الجداول ولا الـtrigger ولا الوضع (log/clamp) ولا الـcron.
--
-- المشكلة اللي بيصلّحها: التطبيق بيكتب بـ upsert، فالحارس (BEFORE INSERT OR UPDATE) كان بيشتغل بـ tg_op = 'INSERT'
-- من غير OLD حتى لو الصف موجود. النتيجة:
--   * old_values = null في سجل المخالفات، وأي إجمالي فوق ٢٠٠ ساعة بيتسجّل hours_big_jump كأنها قفزة من صفر.
--   * في وضع clamp: أي قيمة مستحيلة كانت هترجّع لـ least(0, الحد) = صفر، يعني بتمسح ساعات طالب سليم!
-- دلوقتي لو الصف موجود بنقرا قيمه القديمة منه، فالقفزة بتتحسب صح وclamp بيرجّع للقيمة الحقيقية.
--
-- مهم: ماتحوّلش الوضع لـ clamp قبل ما تشغّل الملف ده.
-- اختبار بعد التشغيل: نفس اختبار آخر الملف الأصلي (update على قيمة 99999 بوضع log) المتوقع reason = hours_impossible.
-- ============================================================

create or replace function public.guard_user_stats()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- حدود "مستحيل"
  c_max_hours   constant numeric := 15000;
  c_max_streak  constant int     := 2000;
  c_max_name    constant int     := 100;
  c_max_avatar  constant int     := 1000;
  c_fallback_ach constant int    := 200;   -- لو جدول achievements_catalog مش موجود
  -- حدود "مراقبة"
  c_watch_hours constant numeric := 2000;
  c_watch_jump  constant numeric := 200;

  v_mode       text;
  v_old        jsonb;
  v_new        jsonb;
  v_reasons    text[] := '{}';
  v_reason     text;
  v_old_hours  numeric;
  v_old_streak int;
  v_old_ach    int;
  v_ach_cap    int;
  v_clamp      boolean;
  v_prev       public.user_stats%rowtype;
  v_has_prev   boolean := false;
begin
  -- طلبات السيرفر (SQL Editor / service_role) مالهاش auth.uid(): مش بنتدخل
  if auth.uid() is null then
    return NEW;
  end if;

  begin
    select mode into v_mode from public.user_stats_guard_config where id;
    v_clamp := coalesce(v_mode, 'log') = 'clamp';

    v_new := to_jsonb(NEW);

    -- التطبيق بيكتب بـ upsert (insert ... on conflict do update). PostgreSQL بيشغّل BEFORE INSERT حتى لو
    -- النتيجة تحديث لصف موجود، فـ tg_op بيبقى 'INSERT' وOLD مش متاح. من غير السطر ده الحارس كان بيشوف القيمة
    -- القديمة صفر: (١) أي إجمالي فوق ٢٠٠ ساعة بيتسجّل «قفزة» في كل يوم، (٢) في وضع clamp أي قيمة مستحيلة
    -- كانت هترجّع الطالب لصفر بدل قيمته الحقيقية. فبندوّر على الصف الموجود لو فيه.
    if tg_op = 'INSERT' then
      select * into v_prev from public.user_stats where user_id = NEW.user_id;
      v_has_prev := found;
    end if;

    v_old := case when tg_op = 'UPDATE' then to_jsonb(OLD)
                  when v_has_prev then to_jsonb(v_prev)
                  else null end;

    v_old_hours  := coalesce(case when tg_op = 'UPDATE' then OLD.total_study_hours when v_has_prev then v_prev.total_study_hours end, 0);
    v_old_streak := coalesce(case when tg_op = 'UPDATE' then OLD.current_streak when v_has_prev then v_prev.current_streak end, 0);
    v_old_ach    := coalesce(case when tg_op = 'UPDATE' then OLD.achievements_count when v_has_prev then v_prev.achievements_count end, 0);

    -- ساعات المذاكرة
    if NEW.total_study_hours is not null then
      if NEW.total_study_hours < 0 then
        v_reasons := array_append(v_reasons, 'negative_hours'::text);
        if v_clamp then NEW.total_study_hours := v_old_hours; end if;
      elsif NEW.total_study_hours > c_max_hours then
        v_reasons := array_append(v_reasons, 'hours_impossible'::text);
        if v_clamp then NEW.total_study_hours := least(v_old_hours, c_max_hours); end if;
      else
        if NEW.total_study_hours > c_watch_hours then
          v_reasons := array_append(v_reasons, 'hours_very_high'::text);
        end if;
        if NEW.total_study_hours - v_old_hours > c_watch_jump then
          v_reasons := array_append(v_reasons, 'hours_big_jump'::text);
        end if;
      end if;
    end if;

    -- الاستمرارية (streak)
    if NEW.current_streak is not null then
      if NEW.current_streak < 0 then
        v_reasons := array_append(v_reasons, 'negative_streak'::text);
        if v_clamp then NEW.current_streak := v_old_streak; end if;
      elsif NEW.current_streak > c_max_streak then
        v_reasons := array_append(v_reasons, 'streak_impossible'::text);
        if v_clamp then NEW.current_streak := least(v_old_streak, c_max_streak); end if;
      end if;
    end if;

    -- الإنجازات: الحد الأقصى من الكتالوج وقيم الساعات والـ streak اللي في نفس الكتابة
    if NEW.achievements_count is not null then
      if to_regclass('public.achievements_catalog') is not null then
        select count(*) filter (where metric = 'study_hours' and threshold <= greatest(coalesce(NEW.total_study_hours, 0), 0))
             + count(*) filter (where metric = 'streak' and threshold <= greatest(coalesce(NEW.current_streak, 0), 0))
             + count(*) filter (where metric not in ('study_hours', 'streak'))
          into v_ach_cap
        from public.achievements_catalog;
      else
        v_ach_cap := c_fallback_ach;
      end if;

      if NEW.achievements_count < 0 then
        v_reasons := array_append(v_reasons, 'negative_achievements'::text);
        if v_clamp then NEW.achievements_count := v_old_ach; end if;
      elsif NEW.achievements_count > v_ach_cap then
        v_reasons := array_append(v_reasons, 'achievements_impossible'::text);
        if v_clamp then NEW.achievements_count := v_ach_cap; end if;
      end if;
    end if;

    -- نصوص طويلة
    if char_length(coalesce(NEW.display_name, '')) > c_max_name then
      v_reasons := array_append(v_reasons, 'display_name_too_long'::text);
      if v_clamp then NEW.display_name := left(NEW.display_name, c_max_name); end if;
    end if;
    if char_length(coalesce(NEW.avatar_url, '')) > c_max_avatar then
      v_reasons := array_append(v_reasons, 'avatar_url_too_long'::text);
      if v_clamp then NEW.avatar_url := left(NEW.avatar_url, c_max_avatar); end if;
    end if;

    -- التسجيل: قواعد المراقبة مرة في اليوم لكل طالب، والباقي مرة في الساعة
    -- (عشان المزامنة عند كل فتح للتطبيق ماتغرقش الجدول)
    foreach v_reason in array v_reasons loop
      if not exists (
        select 1 from public.user_stats_flags f
        where f.user_id = NEW.user_id and f.reason = v_reason
          and f.created_at > now() - case when v_reason in ('hours_very_high', 'hours_big_jump')
                                          then interval '1 day' else interval '1 hour' end
      ) then
        insert into public.user_stats_flags (user_id, reason, old_values, new_values, clamped)
        values (NEW.user_id, v_reason, v_old, v_new,
                v_clamp and v_reason not in ('hours_very_high', 'hours_big_jump'));
      end if;
    end loop;

  exception when others then
    -- الحارس عمره ما يوقّف مزامنة طالب عادي: لو حصل أي خطأ فيه بنكمّل
    raise warning 'guard_user_stats: %', sqlerrm;
  end;

  return NEW;
end;
$$;
