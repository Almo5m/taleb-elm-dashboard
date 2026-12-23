# ملفات SQL للوحة طالب علم

كلها بتتشغّل في Supabase → SQL Editor. قبل أي ملف فيه `⚠️` غيّر القيم اللي فيه
(anon key من الـ Legacy بيبدأ بـ `eyJ`، وسر الـ webhook) **من غير علامتي `< >`**.

للتأكد من اللي اتشغّل فعلًا: شغّل `verify_db_state.sql` (قراءة بس).
أدوات فحص تانية (قراءة بس): `inspect_user_stats.sql` (أعمدة وpolicies جدول user_stats)، و`check_rls.sql` (فحص أمان: جداول من غير RLS ودوال مفتوحة للـ API، المفروض يرجّع صفر صفوف ما عدا is_staff).
لمراجعة مخالفات الحارس: `select * from public.user_stats_flags order by created_at desc limit 50;` والوضع الحالي: `select mode from public.user_stats_guard_config;`

| الملف | بيعمل إيه | الحالة (2026-11-05) |
|---|---|---|
| `supabase_dashboard_v2.sql` | email في profiles، استهداف الإعلانات، فهارس | اتشغّل |
| `supabase_dashboard_v3.sql` | مشرف، سجل النشاط، كلمات ممنوعة، app_settings | اتشغّل |
| `supabase_realtime_reports.sql` | تحديث البلاغات لحظيًا | اتشغّل |
| `supabase_ai_assistant.sql` | إعدادات المساعد "بو" | اتشغّل |
| `supabase_admin_improvements.sql` | ai_chat_logs + تنبيهات تليجرام + تنظيف 60 يوم | اتشغّل |
| `supabase_backend_improvements_v2.sql` | rate limit + تصنيف الأسئلة + cron | اتشغّل |
| `supabase_rate_limit_upgrade.sql` | أعمدة نافذة الـ 15 رسالة/دقيقة | اتشغّل (2026-11-04) |
| `supabase_backend_improvements_v3.sql` | جدولة التقرير الأسبوعي | اتشغّل |
| `supabase_fix_signup_notification.sql` | تنبيه "طالب جديد" بعد تسجيل الاسم | اتشغّل |
| `supabase_critical_security_fix.sql` | يمنع الطالب يغيّر role/banned بتاعه | اتشغّل |
| `supabase_push_notifications_log.sql` | سجل الإشعارات | اتشغّل |
| `supabase_device_tokens.sql` | توكنات أجهزة الإشعارات | اتشغّل |
| `supabase_client_errors.sql` | جدول أعطال التطبيق + حد الإغراق | اتشغّل |
| `supabase_client_errors_alert.sql` | تنبيه الأعطال + تنظيفها (cron) | اتشغّل (2026-11-04) |
| `supabase_user_stats_privacy.sql` | قراءة user_stats للمسجّلين بس | اتشغّل (2026-11-05) |
| `supabase_user_stats_guard.sql` | حارس يكشف القيم المستحيلة في أرقام المتصدرين (وضع log ثم clamp)، من غير حسابات وقت | جاهز، لسه مااتشغّلش |
| `supabase_ai_auto_enable.sql` | تفعيل المساعد الذكي تلقائيًا للطلاب الجدد (اختياري، بيتحكم فيه من الإعدادات) | جاهز، لسه مااتشغّلش |
| `supabase_security_hardening.sql` | **مهم**: يقفل جدولين من غير RLS ودالة تليجرام كانت مفتوحة للـ API | جاهز، لسه مااتشغّلش |
| `supabase_ai_usage_alerts.sql` | عدّاد استخدام المساعد دقيق + تنبيه تليجرام عند 80% و100% من السقف الشهري | جاهز، لسه مااتشغّلش |
| `supabase_client_errors_v2.sql` | views تجميع الأعطال بالبصمة + حالة العطل (جاية من كلود التطبيق، **انسخها هنا في فولدر sql** وشغّلها قبل صفحة الأعطال الجديدة) | لسه مااتشغّلش |
| `supabase_client_error_alerts.sql` | تنبيه تليجرام للباجات الحقيقية (3 أجهزة) والأعطال اللي رجعت بعد الإصلاح | جاهز، لسه مااتشغّلش |
| `supabase_division_fix.sql` | تصحيح الطلاب اللي اختاروا شعب مش موجودة (بيبدأ بمعاينة). **من كلود التطبيق، انسخه هنا** | لسه مااتشغّلش |
| `supabase_profile_division_lock.sql` | منع الطالب من تغيير نظامه وصفه وشعبته بنفسه (الأدمن مش متأثر). **من كلود التطبيق** | لسه مااتشغّلش |
| `supabase_catalog_lessons.sql` | جدولين `catalog_subjects` (183 مادة في 20 توليفة) و`catalog_lessons`. **من كلود التطبيق** | اتشغّل (تأكيد معاذ ٢٠٢٦-١٢-١٩) |
| `supabase_division_promotion.sql` | الترقية الجماعية: معاينة + نسخة احتياطية + تنفيذ في معاملة واحدة | جاهز، لسه مااتشغّلش (بعد التلاتة اللي فوق) |
| `supabase_catalog_admin.sql` | view عدّادات الدروس لكل مادة (لصفحة دروس المنهج) | اتشغّل (تأكيد معاذ ٢٠٢٦-١٢-١٩) (بعد `supabase_catalog_lessons.sql`) |
| `supabase_ai_model_state.sql` | حالة موديلات بو (أنهي موديل خلصت حصته ولحد إمتى). بتستخدمها دالة `ai-assistant` الجديدة وكارت "حالة موديلات بو" في الإعدادات. شغّلها قبل نشر الدالة | جاهز، لسه مااتشغّلش (**من كلود التطبيق**) |
| `supabase_ai_plans.sql` | خطط واشتراكات بو + سجل التكلفة (`ai_plans`, `ai_subscriptions`, `ai_usage_events` + views للوحة). شغّلها بعد `supabase_ai_model_state.sql` | جاهز، لسه مااتشغّلش (**من كلود التطبيق**) |
| `supabase_ai_persona.sql` | نسخ شخصية بو ومعرفته بالتطبيق (`ai_persona_versions`، للأدمن بس، آخر ٥٠ نسخة). تبويب "الشخصية" في اللوحة بيكتب فيه ودالة `ai-assistant` بتقرا منه. من غيره بو بيستخدم النص الافتراضي في الكود | جاهز، لسه مااتشغّلش |
| `supabase_catalog_subjects_link.sql` ثم `supabase_catalog_units.sql` | وحدات المنهج وأترامه: `catalog_subjects.unit_label` وجدول `catalog_units` وعمود `catalog_lessons.unit_id` ودالة `get_catalog_curriculum`. **من كلود التطبيق** (انسخهم في `sql/` وشغّلهم بالترتيب بعد `supabase_catalog_lessons.sql`) | اتشغّلوا (تأكيد معاذ ٢٠٢٦-١٢-١٩) |
| `supabase_catalog_units_admin.sql` | view `catalog_subject_unit_stats` (عدد الوحدات والدروس اللي من غير وحدة لكل مادة) لقايمة المواد وكارت التغطية. اختياري، اللوحة بتعدّ من الجداول لو مش موجودة | جاهز، شغّله بعد ملف الوحدات |
| `supabase_forum_v3.sql` ثم `supabase_forum_v4_kinds.sql` ثم `supabase_forum_v5_reply_to.sql` (الاقتباس: `forum_replies.reply_to_id`) | تفاعلات المنتدى (`forum_reactions`، `reactions_count`، `solved_reply_id`) وأنواع المنشورات (`forum_threads.kind`: curriculum/question/discussion/tip). **من كلود التطبيق** (انسخهم في `sql/` وشغّلهم بالترتيب) | جاهز، لسه مااتشغّلوش |
| `supabase_admin_scale.sql` | اللوحة على آلاف الطلاب: فهارس البحث (`pg_trgm`)، `admin_accounts_view` و`admin_division_counts` و`admin_signups_daily`، ودوال `purge_audit_log` و`admin_table_sizes` و`admin_database_size`. بدونها صفحة الحسابات بتشتغل نسخة مبسّطة، وتصدير السجل بيشتغل لكن التصفير واستهلاك القاعدة لأ. اتجرّب على Postgres حقيقي (`npm run test:sql` بعد `npm i --no-save @electric-sql/pglite`) | جاهز، لسه مااتشغّلش |
| `supabase_emails.sql` | الإيميلات | مؤجل (محتاج دومين خاص) |

ملفات الأصل (`supabase_setup/forum/admin/moderation/features.sql`) في ريبو التطبيق مش هنا.
| `supabase_rooms_v1.sql` | غرف المذاكرة: جداول `rooms` و`room_seats` و`room_members` و`room_payments` و`room_invite_codes` و`room_code_attempts` ودوال الطالب والأدمن وعمود `profiles.gender` وإعدادي `rooms_control` و`rooms_limits`. الغرف بتفضل مقفولة لحد ما تفتحها من اللوحة. `tests/lib/rooms-contract.test.mjs` بيطابق الواجهة عليه | لسه مااتشغّلش (**من كلود التطبيق**، موجود هنا في الفولدر) |
| `supabase_rooms_v1b_catalog.sql` | كتالوج الغرف العامة للطلاب، عمود `rooms.seat_price`، وتبسيط الأكواد: الطالب الدافع بيدخل الغرفة مباشرة (الأكواد لصاحب الغرفة أو المقاعد الزيادة). بيعيد تعريف `admin_create_public_room` (بـ`p_seat_price`) و`admin_confirm_payment` و`redeem_room_code`. **شغّله بعد `supabase_rooms_v1.sql`** | لسه مااتشغّلش (**من كلود التطبيق**، موجود هنا في الفولدر) |
| `supabase_rooms_v2_content.sql` | مهام وجدول الغرف: جداول `room_tasks` و`room_task_assignees` و`room_events` ودوال `room_create_task`/`room_update_task`/`room_delete_task` و`room_create_event`/`room_update_event`/`room_delete_event` و`room_tasks_overview` و`room_members_list` و`get_room_overview` (نسبة الإنجاز) وحدّي `max_tasks_per_room` و`max_events_per_room`. **شغّله بعد v1 وv1b** | لسه مااتشغّلش (**من كلود التطبيق**، موجود هنا في الفولدر) |
| `supabase_rooms_v3_chat.sql` | المحادثة والإشراف: `room_messages` وبلاغات وطلبات حذف ومراجعة وعقوبات متدرجة وسجل قرارات، وكلمات الغرف الممنوعة، وحدود المحادثة. **شغّله بعد v1 وv1b وv2** | لسه مااتشغّلش (**من كلود التطبيق**، موجود هنا في الفولدر) |
| `supabase_rooms_v4_notifications.sql` | إشعارات الغرف: `room_notifications` وtriggers وتذكيرات المواعيد وحدّي التذكير. **شغّله بعد v3**. التذكيرات والتنضيف محتاجين `pg_cron` | لسه مااتشغّلش (**من كلود التطبيق**، موجود هنا في الفولدر) |
| `supabase_rooms_v5_engagement.sql` | التحديات الجماعية وجلسات التركيز والشارات والتقييمات وطلبات تغيير السعة. **شغّله بعد v1..v4** | لسه مااتشغّلش. **الملف نفسه مش في الفولدر**: انسخه هنا عشان `tests/lib/rooms-contract-v5v6.test.mjs` يطابق الأسماء |
| `supabase_rooms_v6_growth.sql` | التجارب المجانية ومكافآت الانتظام (`reward_seat_quota`) والدعوات (`rooms_access`) وأكتر الطلاب انتظامًا. **شغّله بعد v5** | لسه مااتشغّلش. **الملف نفسه مش في الفولدر**: نفس الملاحظة |
| `supabase_rooms_v7_today.sql` | الحضور اليومي («مين ذاكر النهاردة») وسلسلة الغرفة وإعداد `rooms_presence`. **شغّله بعد v6** | لسه مااتشغّلش. **الملف نفسه مش في الفولدر**: انسخه هنا عشان اختبار العقد يتفعّل |
| `supabase_user_stats_guard_v2.sql` | إصلاح الحارس للـupsert: بيقرا الصف الموجود في INSERT بدل ما يعتبره صفر (بيصلّح تسجيل «قفزة» كاذبة، ومنع مسح الساعات في وضع clamp). بيستبدل الدالة بس. **شغّله بعد `supabase_user_stats_guard.sql` وقبل أي تحويل لـ clamp** | لسه مااتشغّلش |
| `supabase_leaderboard_moderation.sql` | إخفاء طالب من لوحة التصنيف (جدول + دالتين + **استبدال سياسة القراءة** `Everyone can view leaderboard stats` بنفس الاسم) وسجل يومي `user_stats_history` بـAFTER trigger. **شغّله بعد `supabase_user_stats_guard_v2.sql`**. بعده جرّب الإخفاء بحساب طالب عادي | لسه مااتشغّلش |
| `supabase_rooms_v8_study_session.sql` | جلسات المذاكرة وبروفايل الرومات (الاسم المستعار والصورة) وبلاغاتها، وإعداد `rooms_study` ومفتاح `study`، و`room_set_study_max` و`rooms_purge_study`. **شغّله بعد v7** | لسه مااتشغّلش. **الملف نفسه مش في الفولدر**: انسخه هنا عشان اختبار العقد يتفعّل |
| `supabase_rooms_v9_daily_tasks.sql` | المهام اليومية: `rooms.daily_tasks_count` و`room_set_daily_count` ومفتاح `tasks`. **بعد v8** | لسه مااتشغّلش. **الملف مش في الفولدر** |
| `supabase_rooms_v10_catchup_rank.sql` | تصنيف التراكمات ومفتاح `catchup`. **بعد v9** | لسه مااتشغّلش. **الملف مش في الفولدر** |
| `supabase_rooms_v11_awards.sql` | المكافآت الأسبوعية وأنواع الإنجازات الجديدة (`room_*`) وإعداد `rooms_awards` ومفتاح `awards` و`admin_generate_room_awards`. **بعد v10** | لسه مااتشغّلش. **الملف مش في الفولدر** |
| `supabase_catalog_materials.sql` | «ملخصاتنا»: جداول `catalog_materials` و`catalog_material_targets` و`material_views`، وbucket `materials` الخاص (`text/html`، ٣ ميجا)، ودالة `catalog_material_stats()` للأدمن. **من كلود التطبيق، بعد ملفات الكتالوج** | اتشغّل على Supabase (تأكيد معاذ ٢٠٢٦-١٢-١٩). العقد `materials-contract.test.mjs` شغّال عليه. بيحتاج `catalog_units` و`catalog_lessons` و`catalog_subjects` و`profiles` و`is_admin()` |
| `supabase_catalog_branches.sql` | فروع المادة: مادة ← [فرع] ← [وحدة] ← درس. `catalog_units.parent_id` (عمقين بتريجر) و`catalog_subjects.branch_label/branch_numbered` والدالة `get_catalog_curriculum_v2`، ويشيل الفهرس `catalog_units_uniq` ويحط `catalog_units_uniq_v2` (المادة + الفرع + الترم + العنوان). **بعد `supabase_catalog_units.sql`**، وإضافة فقط | اتشغّل على Supabase (تأكيد معاذ ٢٠٢٦-١٢-١٩). العقد `catalog-branches-contract.test.mjs` شغّال عليه |
| `supabase_rooms_v12_live_summary.sql` | ملخص «لايف» لقايمة الغرف: `_rooms_streak_days` و`my_rooms_live` (و`my_room_stats` بالدالة المشتركة) | **ماعليهاش اختبار عقد** |
| `supabase_rooms_v13_beat_tuning.sql` | تكرار النبضات من الإعدادات (`rooms_study.beat_seconds`، وغيّر `beat_max_gap_seconds` و`recent_seconds` معاه) | عقد الإعدادات متغطّي في اختبار v8..v11 |
| `supabase_rooms_v14_study_lounge.sql` | صالة المذاكرة: مفتاح العضو المعتّم و`room_study_pulse` والنبض المضغوط | **ماعليهاش اختبار عقد** |
| `supabase_rooms_v15_no_alias.sql` | إلغاء الاسم المستعار: `room_profiles` اسم حقيقي دايمًا (`alias` فاضي) و`set_room_profile` بيرفضه | الواجهة مابتعرضش alias (`roomsStudy.js`) |

## فرع بدروس مباشرة + استيراد المنهج من اسكريبت + كتم تليجرام (٢٠٢٦-١٢-٢٢)
شغّلهم بالترتيب ده بعد `supabase_catalog_branches.sql`. كلهم آمنين تشغّلهم أكتر من مرة، وإضافة بس (مفيش بيانات بتتمسح):

| الملف | بيعمل إيه |
|---|---|
| `supabase_catalog_branches_direct.sql` | عمود `is_branch`: الفرع يفضل فرع حتى من غير وحدات، ودروسه المباشرة تظهر تحته. بيزوّد مفتاح `is_branch` في `get_catalog_curriculum_v2`. |
| `supabase_catalog_import.sql` | الدالة `admin_import_catalog_tree` اللي نافذة «استيراد من اسكريبت» بتناديها (ذرّية، أدمن بس، تحقق كامل على السيرفر). |
| `supabase_telegram_mute_catalog.sql` | بيمنع رسايل التليجرام لإجراءات `catalog_*` و`material_*` (بتفضل في سجل النشاط). |

⚠️ لو شغّلت `supabase_catalog_branches.sql` تاني بعد كده، شغّل `supabase_catalog_branches_direct.sql` تاني بعده.

## الصالة المفتوحة + صورة الغرفة + تعديل الرسايل (٢٠٢٦-١٢-٢٣)
جايين من تطبيق الطالب، وبيتشغّلوا بعد `supabase_rooms_v1..v15`. كلهم آمنين تشغّلهم أكتر من مرة:

| الملف | بيعمل إيه |
|---|---|
| `supabase_rooms_hall.sql` | الصالة: `admin_get_hall_rules` و`admin_set_hall_rules` و`admin_set_room_hall`، وعمود `rooms.hall_enabled`، والحد اليومي، وترتيب النهاردة/الأسبوع/الشهر. |
| `supabase_rooms_chat_edit.sql` | تعديل الطالب لرسالته: `edited_at` وجدول `room_message_edits` (النص الأصلي، أدمن بس). |
| `supabase_rooms_cover.sql` | عمود `rooms.cover_url` وbucket `room-covers` (عام للقراءة، ٢ ميجا، أدمن بس للكتابة) و`admin_set_room_cover`. |
