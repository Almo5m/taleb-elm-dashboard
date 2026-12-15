// أنواع الإنجازات (حقل metric في achievements_catalog). الأربعة الأخيرة من supabase_rooms_v11_awards.sql
// وبتتقاس بنشاط غرف المذاكرة، ونفس حقل threshold الرقمي.
export const ACHIEVEMENT_METRICS = [
  { value: 'study_hours', label: 'ساعات المذاكرة' },
  { value: 'tasks', label: 'المهام المنجزة' },
  { value: 'sessions', label: 'جلسات المذاكرة' },
  { value: 'streak', label: 'أيام متتالية' },
  { value: 'subjects_completed', label: 'مواد مكتملة' },
  { value: 'room_study_hours', label: 'ساعات مذاكرة الغرف', rooms: true },
  { value: 'room_streak', label: 'أيام متتالية في الغرف', rooms: true },
  { value: 'room_tasks_done', label: 'مهام الغرف المنجزة', rooms: true },
  { value: 'room_awards', label: 'عدد مكافآت الغرف', rooms: true },
];

export const metricLabel = (value) => ACHIEVEMENT_METRICS.find((m) => m.value === value)?.label || value || '—';
