# مطلوب من لوحة التحكم — الصالة المفتوحة + صورة الغرفة

> السكريبتات دي لازم تتشغّل في Supabase **قبل** ما اللوحة تستخدم أي حاجة هنا:
> `supabase_rooms_hall.sql` و`supabase_rooms_chat_edit.sql` و`supabase_rooms_cover.sql` (بعد v1..v15).
> كل الدوال أدمن بس (`is_admin`). لو اللوحة بتنادي من حساب مش أدمن هترجع `NOT_ALLOWED`.

## ١) قواعد الصالة (شاشة واحدة، بتتضبط مرة واحدة)
- قراءة: `supabase.rpc('admin_get_hall_rules')` ← `{ block_minutes, daily_cap_minutes, max_sessions_per_day }`
- حفظ: `supabase.rpc('admin_set_hall_rules', { p_block_minutes, p_daily_cap_minutes })` ← بيرجّع القواعد الجديدة.
  - **الفترة المتواصلة** `p_block_minutes`: من 30 لـ480 (الافتراضي 120). بعد ما تخلص التطبيق بيسأل الطالب «لسه بتذاكر؟».
  - **الحد اليومي لكل طالب في الغرفة** `p_daily_cap_minutes`: من 60 لـ960 (الافتراضي 720) ولازم يكون ≥ الفترة المتواصلة.
- الرسايل بترجع بالعربي في `error.message` (بتبدأ بـ`INVALID_INPUT:`) فاعرضها زي ما هي.

## ٢) قفل الصالة على غرفة معينة
- في قايمة الغرف عمود جديد `rooms.hall_enabled` (boolean، الافتراضي true).
- تغييره: `supabase.rpc('admin_set_room_hall', { p_room_id, p_enabled })`.
- لما تتقفل: **الجلسة الشغالة بتخلص فورًا**، والطالب بيشوف «الصالة مقفولة في الغرفة دي دلوقتي» (الغرفة نفسها بتفضل شغالة). والقفل مفروض من السيرفر على كل طرق الدخول.

## ٣) صورة الغرفة
- عمود جديد `rooms.cover_url`. الصورة بتظهر في هيدر الغرفة وكارت الغرفة وشيت المعلومات.
- الرفع (الأدمن بس) على bucket اسمه **`room-covers`** (عام للقراءة): مربّعة ويفضل 512×512، jpg/png/webp، أقل من 2 ميجا (الـbucket بيرفض غير كده).
  1. `supabase.storage.from('room-covers').upload(`${roomId}/${Date.now()}.webp`, file, { contentType })` — **اسم ملف جديد كل مرة** عشان الكاش.
  2. `const { data } = supabase.storage.from('room-covers').getPublicUrl(path)`
  3. `supabase.rpc('admin_set_room_cover', { p_room_id: roomId, p_url: data.publicUrl })`
- الشيل: `admin_set_room_cover` بـ`p_url: null` (والأحسن تمسح الملف القديم من الـbucket بعدها).
- الدالة بترفض أي رابط مش من الـbucket ده.

## ٤) اختياري (مراجعة المحتوى)
- الطالب بقى يقدر يعدّل رسالته (افتراضي لحد ٢٤ ساعة، وتتضبط من `app_settings` → `rooms_limits` → `chat_edit_window_minutes`).
- وقت التعديل في `room_messages.edited_at`. أول تعديل بيحفظ النص الأصلي في جدول **منفصل للأدمن بس**: `room_message_edits` (`message_id`, `body_original`, `first_edited_at`). **مفيش عمود `body_original` في `room_messages`** (أعضاء الغرفة بيقروا الجدول ده، فالنص الأصلي كان هيبان لهم).
  لو شاشة البلاغات في اللوحة بتعرض نص الرسالة، يستاهل تعرض معاه «النص الأصلي» من `room_message_edits` (قراءة بس: `supabase.from('room_message_edits').select('body_original').eq('message_id', id).maybeSingle()`).
- التعديل مبيتسمحش لو فيه بلاغ مفتوح على الرسالة.

## ٥) ملاحظات
- «الشهر» في ترتيب الصالة الشهر الميلادي بتوقيت القاهرة (بيتحسب من `room_study_daily` ومحفوظ ١٢٠ يوم).
- مفيش حاجة هنا بتلمس الدفع.
