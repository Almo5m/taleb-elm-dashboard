// إخفاء طالب من لوحة التصنيف (نقي). الأسماء بالحرف من sql/supabase_leaderboard_moderation.sql.
// مفيش تصحيح لأرقام الطالب: التطبيق بيبعت إجماليه من جهازه في كل مزامنة وهيكتب فوق أي تعديل من السيرفر.

export const LEADERBOARD_RPC = {
  exclude: 'admin_exclude_from_leaderboard',
  include: 'admin_include_in_leaderboard',
};

export const EXCLUDE_REASON_MIN = 3;
export const EXCLUDE_REASON_MAX = 300;

export function validateExcludeReason(text) {
  const reason = (text || '').trim();
  if (reason.length < EXCLUDE_REASON_MIN) return { error: `سبب الإخفاء مطلوب (${EXCLUDE_REASON_MIN} حروف على الأقل)`, reason: null };
  if (reason.length > EXCLUDE_REASON_MAX) return { error: `السبب أقصاه ${EXCLUDE_REASON_MAX} حرف`, reason: null };
  return { error: null, reason };
}

export const buildExcludeParams = (userId, reason) => ({ p_user_id: userId, p_reason: reason });
export const buildIncludeParams = (userId) => ({ p_user_id: userId });

/** جدول أو علاقة مش موجودة (الملف ماتشغّلش): 42P01 من Postgres أو PGRST205 من PostgREST */
export const isMissingTable = (error) => error?.code === '42P01' || error?.code === 'PGRST205';
