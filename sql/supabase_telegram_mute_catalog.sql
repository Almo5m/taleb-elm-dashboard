-- ============================================
-- طالب علم — وقف رسايل التليجرام لتعديلات المنهج والملخصات الروتينية
-- شغّله مرة واحدة في Supabase SQL Editor. آمن تشغّله أكتر من مرة، ومبيلمسش notify_telegram ولا أسرارها.
--
-- السبب: كل تعديل في دروس المنهج بيتسجّل في admin_audit_log، وتريجر التليجرام على الجدول ده كان
-- بيبعت رسالة مع كل صف، فتعديل ٢٠ درس = ٢٠ رسالة. دلوقتي الإجراءات اللي أسماؤها بتبدأ بـ catalog_ أو material_
-- بتتسجّل في سجل النشاط عادي (بتشوفها في اللوحة) من غير ما تتبعت للتليجرام. باقي الإجراءات الإدارية زي ما هي.
-- لو عايز تكتم نوع تاني: عدّل التعبير في telegram_mutes_audit_action بس.
-- ============================================

create or replace function public.telegram_mutes_audit_action(p_action text)
returns boolean
language sql
immutable
set search_path = public
as $$
  select coalesce(p_action, '') ~ '^(catalog_|material_)'
$$;

do $$
begin
  if to_regclass('public.admin_audit_log') is null then
    raise notice 'admin_audit_log مش موجود: مفيش حاجة تتعدّل';
    return;
  end if;
  if to_regprocedure('public.notify_telegram_trigger()') is null then
    raise notice 'notify_telegram_trigger مش موجودة: شغّل supabase_admin_improvements.sql الأول';
    return;
  end if;
  drop trigger if exists trg_notify_telegram_insert_admin_audit_log on public.admin_audit_log;
  create trigger trg_notify_telegram_insert_admin_audit_log
    after insert on public.admin_audit_log
    for each row
    when (not public.telegram_mutes_audit_action(new.action))
    execute function public.notify_telegram_trigger();
end $$;
