import { useCallback, useEffect, useState } from 'react';
import { Spinner, useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { fetchSetting, writeSetting } from '../../../lib/appSettings';
import { GROWTH_SETTINGS, settingChanges, settingToForm, settingToValue, validateSetting } from '../../../lib/roomsGrowth';
import RoomsLoadError from '../RoomsLoadError';

// إعداد من app_settings (rooms_trial / rooms_rewards / rooms_access / rooms_invites) بحقول من الإعدادات المعرّفة في roomsGrowth.
// لو القراءة فشلت مبنعرضش افتراضي (الحفظ بعدها كان هيكتب فوق الحقيقي). التفعيل اللي بيفتح وصول أو تكلفة بيطلب تأكيد.
export default function GrowthSettingsPanel({ settingKey, hint }) {
  const spec = GROWTH_SETTINGS[settingKey];
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [state, setState] = useState({ loading: true, raw: null, saved: null, error: null });
  const [form, setForm] = useState(() => settingToForm(settingKey, null));
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const res = await fetchSetting(settingKey);
    if (res.error) { setState({ loading: false, raw: null, saved: null, error: res.error }); return; }
    const next = settingToForm(settingKey, res.value);
    setForm(next);
    setState({ loading: false, raw: res.value, saved: next, error: null });
  }, [settingKey]);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    const { error: problem, value } = validateSetting(settingKey, form);
    if (problem) { toast(problem, 'error'); return; }
    if (settingKey === 'rooms_access' && value.mode === 'invite_only' && state.saved.mode !== 'invite_only') {
      const ok = await confirm('تفعيل «بالدعوة فقط»: الطالب من غير وصول مش هيشوف غير شاشة إدخال كود الدعوة. الأعضاء الحاليين في غرف وصولهم بيفضل، والأدمن دايمًا له وصول.', { danger: true, confirmLabel: 'تفعيل الدعوة فقط' });
      if (!ok) return;
    }
    if (settingKey === 'rooms_rewards' && value.enabled && !state.saved.enabled) {
      const ok = await confirm('تفعيل مكافآت الانتظام بيفتح مقاعد مجانية للطلاب المنتظمين (محدودة بمقاعد المكافآت في كل غرفة وبحد التذاكر الشهري). متأكد؟', { confirmLabel: 'تفعيل المكافآت' });
      if (!ok) return;
    }
    if (settingKey === 'rooms_presence' && !value.enabled && state.saved.enabled) {
      const ok = await confirm('إيقاف الحضور اليومي بيخفي «مين ذاكر النهاردة» وسلسلة الغرفة من كل الغرف. متأكد؟', { danger: true, confirmLabel: 'إيقاف' });
      if (!ok) return;
    }
    setSaving(true);
    const { error } = await writeSetting(settingKey, settingToValue(value, state.raw));
    setSaving(false);
    if (error) { toast('تعذّر حفظ الإعداد', 'error', error); return; }
    const changes = settingChanges(settingKey, state.saved, value);
    if (Object.keys(changes).length) {
      logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: 'rooms_setting_update', targetType: 'app_setting', targetId: settingKey, details: { setting: spec.title, changes } });
    }
    const next = settingToForm(settingKey, value);
    setForm(next);
    setState((s) => ({ ...s, raw: settingToValue(value, s.raw), saved: next }));
    toast(`اتحفظ إعداد «${spec.title}»`);
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title={`تعذّر قراءة إعداد «${spec.title}»`} />;

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold mb-1">{spec.title}</p>
      {hint && <p className="text-xs text-muted mb-3">{hint}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
        {spec.fields.map((f) => (
          <div key={f.key} className={f.type === 'bool' ? 'sm:col-span-2' : ''}>
            {f.type === 'bool' ? (
              <label className="flex items-center gap-3 cursor-pointer bg-surface rounded-xl p-3">
                <input type="checkbox" checked={form[f.key] === true} onChange={(e) => setForm((p) => ({ ...p, [f.key]: e.target.checked }))} className="w-5 h-5 accent-forest" />
                <span className="font-semibold text-sm">{f.label}: {form[f.key] ? 'شغّال' : 'متوقف'}</span>
              </label>
            ) : f.type === 'enum' ? (
              <>
                <label className="text-xs text-muted font-semibold" htmlFor={`${settingKey}-${f.key}`}>{f.label}</label>
                <select id={`${settingKey}-${f.key}`} value={form[f.key]} onChange={(e) => setForm((p) => ({ ...p, [f.key]: e.target.value }))} className="input-field mt-1">
                  {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </>
            ) : (
              <>
                <label className="text-xs text-muted font-semibold" htmlFor={`${settingKey}-${f.key}`}>{f.label}</label>
                <input id={`${settingKey}-${f.key}`} type="number" min="1" value={form[f.key]} onChange={(e) => setForm((p) => ({ ...p, [f.key]: e.target.value }))} className="input-field mt-1" dir="ltr" />
              </>
            )}
          </div>
        ))}
      </div>
      <button type="button" onClick={save} disabled={saving} className="btn-primary mt-4">{saving ? 'جارِ الحفظ...' : 'حفظ'}</button>
    </div>
  );
}
