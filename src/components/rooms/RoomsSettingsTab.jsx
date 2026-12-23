import { useCallback, useEffect, useState } from 'react';
import { Spinner, useConfirm, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { fetchSetting, writeSetting } from '../../lib/appSettings';
import {
  CONTROL_KEY, CONTROL_LEVELS, CONTROL_MESSAGE_MAX, LIMITS_KEY, LIMIT_FIELDS, termsVersionRaised,
  controlChanges, controlToValue, limitChanges, limitsToForm, limitsToValue, normalizeControl, validateControl, validateLimits,
} from '../../lib/rooms';
import CodeAttemptsCard from './CodeAttemptsCard';
import GrowthSettingsPanel from './growth/GrowthSettingsPanel';
import StudyMaintenanceCard from './StudyMaintenanceCard';
import HallRulesCard from './HallRulesCard';

// إعدادات الغرف: مفتاح الإيقاف (rooms_control) والحدود الرقمية (rooms_limits) في app_settings.
export default function RoomsSettingsTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [raw, setRaw] = useState({ control: null, limits: null }); // القيمة الخام المحفوظة، عشان نحتفظ بأي حقول زيادة
  const [savedControl, setSavedControl] = useState(normalizeControl(null));
  const [control, setControl] = useState(normalizeControl(null));
  const [savedLimits, setSavedLimits] = useState(limitsToForm(null));
  const [limits, setLimits] = useState(limitsToForm(null));
  const [busy, setBusy] = useState(false);

  const audit = useCallback(
    (action, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action, targetType: 'app_setting', targetId: action.includes('limits') ? LIMITS_KEY : CONTROL_KEY, details }),
    [me]
  );

  const load = useCallback(async () => {
    setLoading(true);
    const [c, l] = await Promise.all([fetchSetting(CONTROL_KEY), fetchSetting(LIMITS_KEY)]);
    // لو القراءة فشلت مانعرضش قيم افتراضية: الحفظ بعدها كان هيكتب فوق الحقيقية
    if (c.error || l.error) { setLoadError(c.error || l.error); setLoading(false); return; }
    setLoadError(null);
    setRaw({ control: c.value, limits: l.value });
    const nextControl = normalizeControl(c.value);
    setSavedControl(nextControl);
    setControl(nextControl);
    const nextLimits = limitsToForm(l.value);
    setSavedLimits(nextLimits);
    setLimits(nextLimits);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const setLevel = (key, patch) => setControl((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));

  const persistControl = async (next) => {
    const problem = validateControl(next);
    if (problem) { toast(problem, 'error'); return false; }
    setBusy(true);
    const { error } = await writeSetting(CONTROL_KEY, controlToValue(next, raw.control));
    setBusy(false);
    if (error) { toast('تعذّر حفظ مفتاح الإيقاف', 'error', error); return false; }
    const changes = controlChanges(savedControl, next);
    if (Object.keys(changes).length) audit('rooms_control_update', { changes });
    setRaw((prev) => ({ ...prev, control: controlToValue(next, prev.control) }));
    setSavedControl(next);
    return true;
  };

  // الإيقاف الكامل: تأكيد صريح، وبيحفظ على المحفوظ (من غير ما يشيل تعديلات غير محفوظة في المستويات التانية)
  const toggleAll = async () => {
    const turningOff = savedControl.all.enabled;
    const ok = await confirm(
      turningOff
        ? 'إيقاف الغرف كلها؟ هتتقفل عند كل الطلاب والطالب هيشوف الرسالة بس.'
        : 'تشغيل الغرف؟ اشتراكات الغرف النشطة هتتمدد تلقائيًا بمدة الإيقاف.',
      { danger: turningOff, confirmLabel: turningOff ? 'إيقاف الغرف كلها' : 'تشغيل الغرف' }
    );
    if (!ok) return;
    const next = { ...savedControl, all: { enabled: !turningOff, message: control.all.message } };
    if (await persistControl(next)) {
      setLevel('all', { enabled: next.all.enabled });
      toast(turningOff ? 'الغرف اتوقفت' : 'الغرف شغّالة');
    }
  };

  const saveControl = async () => {
    // الإيقاف الكامل بيتغيّر من الزرار الكبير بس
    const next = { ...control, all: { ...control.all, enabled: savedControl.all.enabled } };
    if (await persistControl(next)) toast('اتحفظ مفتاح الإيقاف');
  };

  const saveLimits = async () => {
    const { error: problem, value } = validateLimits(limits);
    if (problem) { toast(problem, 'error'); return; }
    if (termsVersionRaised(savedLimits, value)) {
      const ok = await confirm('رفع نسخة شروط الإشراف معناه إن كل الطلاب هيوافقوا على الشروط من جديد قبل ما يكتبوا في أي محادثة. متأكد؟', { confirmLabel: 'رفع النسخة' });
      if (!ok) return;
    }
    setBusy(true);
    const { error } = await writeSetting(LIMITS_KEY, limitsToValue(value, raw.limits));
    setBusy(false);
    if (error) { toast('تعذّر حفظ الحدود', 'error', error); return; }
    const changes = limitChanges(savedLimits, value);
    if (Object.keys(changes).length) audit('rooms_limits_update', { changes });
    setRaw((prev) => ({ ...prev, limits: limitsToValue(value, prev.limits) }));
    const next = limitsToForm(value);
    setSavedLimits(next);
    setLimits(next);
    toast('اتحفظت الحدود');
  };

  if (loading) return <Spinner />;

  if (loadError) {
    return (
      <div className="card p-6 max-w-xl">
        <p className="font-messiri font-bold mb-1">تعذّر قراءة إعدادات الغرف</p>
        <p className="text-sm text-muted mb-3">مانعرضش قيم افتراضية عشان الحفظ ماكتبش فوق الإعدادات الحقيقية.</p>
        <button type="button" onClick={load} className="btn-ghost text-sm">إعادة المحاولة</button>
        <p className="text-xs text-coral-dark mt-3" dir="ltr">{loadError.message}</p>
      </div>
    );
  }

  const allOn = savedControl.all.enabled;
  const others = CONTROL_LEVELS.filter((l) => l.key !== 'all');
  const dirtyControl = others.some((l) => control[l.key].enabled !== savedControl[l.key].enabled || control[l.key].message !== savedControl[l.key].message)
    || control.all.message !== savedControl.all.message;

  return (
    <div className="space-y-6">
      <div className={`card p-5 border-2 ${allOn ? 'border-forest/40' : 'border-coral/40'}`}>
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="min-w-0">
            <p className="font-messiri font-bold text-lg">{allOn ? 'الغرف شغّالة' : 'الغرف متوقفة'}</p>
            <p className="text-xs text-muted mt-1 max-w-md">لما ترجّع التشغيل، اشتراكات الغرف النشطة بتتمدد تلقائيًا بمدة الإيقاف.</p>
          </div>
          <button type="button" onClick={toggleAll} disabled={busy} className={allOn ? 'btn-danger' : 'btn-primary'}>
            {allOn ? 'إيقاف الغرف كلها' : 'تشغيل الغرف'}
          </button>
        </div>
        <label className="text-xs text-muted font-semibold block mt-4" htmlFor="rooms-msg-all">رسالة بتظهر للطالب لما الغرف تتوقف</label>
        <input id="rooms-msg-all" value={control.all.message} maxLength={CONTROL_MESSAGE_MAX} onChange={(e) => setLevel('all', { message: e.target.value })} className="input-field mt-1" dir="auto" />
        <p className="text-[11px] text-muted mt-1">الرسالة بتتحفظ مع زرار "حفظ المفتاح" تحت، أو مع الإيقاف/التشغيل.</p>
      </div>

      <div className="card p-5">
        <p className="font-messiri font-bold mb-1">مفتاح الإيقاف الجزئي</p>
        <p className="text-xs text-muted mb-4">كل مستوى ليه سويتش ورسالة بتظهر للطالب لما يتوقف.</p>
        <ul className="space-y-4">
          {others.map(({ key, label, hint }) => (
            <li key={key} className="bg-surface rounded-xl p-3">
              <label className="flex items-center gap-3 cursor-pointer">
                <input type="checkbox" checked={control[key].enabled} onChange={(e) => setLevel(key, { enabled: e.target.checked })} className="w-5 h-5 accent-forest" />
                <span className="min-w-0">
                  <span className="font-semibold text-sm block">{label}: {control[key].enabled ? 'شغّال' : 'متوقف'}</span>
                  <span className="text-[11px] text-muted block">{hint}</span>
                </span>
              </label>
              <input
                value={control[key].message}
                maxLength={CONTROL_MESSAGE_MAX}
                onChange={(e) => setLevel(key, { message: e.target.value })}
                placeholder="رسالة الطالب لما يتوقف"
                aria-label={`رسالة ${label}`}
                className="input-field mt-2"
                dir="auto"
              />
            </li>
          ))}
        </ul>
        <button type="button" onClick={saveControl} disabled={busy || !dirtyControl} className="btn-primary mt-4">حفظ المفتاح</button>
      </div>

      <div className="card p-5">
        <p className="font-messiri font-bold mb-4">الحدود</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LIMIT_FIELDS.filter((f) => !f.chat).map(({ key, label }) => (
            <div key={key}>
              <label className="text-xs text-muted font-semibold" htmlFor={`limit-${key}`}>{label}</label>
              <input id={`limit-${key}`} type="number" min="1" value={limits[key]} onChange={(e) => setLimits((prev) => ({ ...prev, [key]: e.target.value }))} className="input-field mt-1" dir="ltr" />
            </div>
          ))}
        </div>
        <p className="font-semibold text-sm mt-6 mb-3">المحادثة والإشراف والإشعارات</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {LIMIT_FIELDS.filter((f) => f.chat).map(({ key, label, max }) => (
            <div key={key}>
              <label className="text-xs text-muted font-semibold" htmlFor={`limit-${key}`}>{label}</label>
              <input id={`limit-${key}`} type="number" min="1" max={max} value={limits[key]} onChange={(e) => setLimits((prev) => ({ ...prev, [key]: e.target.value }))} className="input-field mt-1" dir="ltr" />
            </div>
          ))}
        </div>
        <label className="flex items-start gap-3 cursor-pointer mt-4 bg-surface rounded-xl p-3">
          <input type="checkbox" checked={!!limits.realtime_enabled} onChange={(e) => setLimits((prev) => ({ ...prev, realtime_enabled: e.target.checked }))} className="w-5 h-5 accent-forest mt-0.5" />
          <span>
            <span className="font-semibold text-sm block">المحادثة اللحظية (Realtime): {limits.realtime_enabled ? 'شغّالة' : 'متوقفة'}</span>
            <span className="text-[11px] text-muted block">اقفلها لو الاتصالات اللحظية زادت عن حد خطة Supabase. المحادثة هتفضل شغّالة بالاستطلاع كل ٨ ثواني وهي مفتوحة بدل الاتصال اللحظي.</span>
          </span>
        </label>
        <p className="text-[11px] text-muted mt-2">تنضيف الرسايل والإشعارات الأقدم من مدة الاحتفاظ، وتذكيرات المواعيد، بيشتغلوا بس لو فعّلت جدولة pg_cron (السطور المعلّقة في آخر ملفي v3 وv4).</p>
        <button type="button" onClick={saveLimits} disabled={busy} className="btn-primary mt-4">حفظ الحدود</button>
      </div>

      <GrowthSettingsPanel
        settingKey="rooms_presence"
        hint="الطلاب بيشوفوا علامة ✓ بالاسم بس (من غير دقايق ولا ترتيب)، وكل طالب يقدر يخفي حضوره. الحضور بيتحسب من أيام المذاكرة الموثوقة (مزامنة إحصائيات الطالب)."
      />

      <GrowthSettingsPanel settingKey="rooms_study" hint="نبضات الجلسة بتتحسب مذاكرة لو الفجوة بينها أقل من الحد ده. اقفل الجلسات لوحدها من «جلسات المذاكرة» في المفتاح الجزئي فوق." />
      <GrowthSettingsPanel settingKey="rooms_awards" hint="التوزيع بيحصل تلقائي كل أسبوع. الأرقام دي بتحدد مين يستحق مكافأة." />
      <HallRulesCard />
      <StudyMaintenanceCard />

      <CodeAttemptsCard />
    </div>
  );
}
