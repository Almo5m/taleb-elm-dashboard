import { useCallback, useEffect, useState } from 'react';
import { Spinner, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { callRoomRpc } from '../../lib/roomsApi';
import { roomErrorText } from '../../lib/rooms';
import {
  HALL_BLOCK_MAX, HALL_BLOCK_MIN, HALL_CAP_MAX, HALL_CAP_MIN, HALL_RPC, buildSetHallRulesParams, hallRulesChanges, minutesLabel, normalizeHallRules, validateHallRules,
} from '../../lib/roomsHall';

// قواعد الصالة المفتوحة (مرة واحدة لكل الغرف): الفترة المتواصلة والحد اليومي لكل طالب في الغرفة.
export default function HallRulesCard() {
  const toast = useToast();
  const me = useAppUser();
  const [state, setState] = useState({ loading: true, saved: null, error: null });
  const [form, setForm] = useState({ block: '', cap: '' });
  const [errors, setErrors] = useState({ block: '', cap: '' });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await callRoomRpc(HALL_RPC.getRules);
    const saved = error ? null : normalizeHallRules(data);
    if (!error && !saved) { setState({ loading: false, saved: null, error: { message: 'رد قواعد الصالة جه بشكل مش متوقع' } }); return; }
    setState({ loading: false, saved, error });
    if (saved) setForm({ block: String(saved.blockMinutes), cap: String(saved.dailyCapMinutes) });
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    const v = validateHallRules(form);
    setErrors(v.errors);
    if (!v.ok) return;
    setBusy(true);
    const { data, error } = await callRoomRpc(HALL_RPC.setRules, buildSetHallRulesParams(v.rules));
    setBusy(false);
    if (error) { toast(roomErrorText(error, 'تعذّر حفظ قواعد الصالة'), 'error', error); return; }
    const next = normalizeHallRules(data) || { ...state.saved, ...v.rules };
    const changes = hallRulesChanges(state.saved, next);
    if (Object.keys(changes).length) logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: 'rooms_hall_rules_update', targetType: 'app_setting', targetId: 'rooms_study', details: { changes } });
    setState((s) => ({ ...s, saved: next }));
    setForm({ block: String(next.blockMinutes), cap: String(next.dailyCapMinutes) });
    toast('اتحفظت قواعد الصالة');
  };

  const set = (key) => (e) => { setForm((f) => ({ ...f, [key]: e.target.value })); setErrors((x) => ({ ...x, [key]: '' })); };
  const dirty = state.saved && (String(state.saved.blockMinutes) !== form.block.trim() || String(state.saved.dailyCapMinutes) !== form.cap.trim());

  return (
    <div className="card p-5">
      <p className="font-messiri font-bold text-lg">قواعد الصالة المفتوحة</p>
      <p className="text-xs text-muted mt-1">الصالة مفتوحة دايمًا والطالب بيدخلها بضغطة. القواعد دي بتتطبّق على كل الغرف، وتقدر تقفل الصالة على غرفة معينة من تاب «الجلسات» جوه الغرفة.</p>
      {state.loading ? <Spinner /> : state.error ? (
        <div className="mt-3" role="alert">
          <p className="text-sm text-coral-dark font-semibold">{roomErrorText(state.error, 'تعذّر تحميل قواعد الصالة. لو الملف supabase_rooms_hall.sql ماتشغّلش على Supabase شغّله الأول.')}</p>
          <button type="button" onClick={() => { setState({ loading: true, saved: null, error: null }); load(); }} className="btn-ghost !px-3 !py-1 text-xs mt-2">إعادة المحاولة</button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor="hall-block">الفترة المتواصلة (دقيقة، من {HALL_BLOCK_MIN} لـ {HALL_BLOCK_MAX})</label>
              <input id="hall-block" type="text" inputMode="numeric" value={form.block} onChange={set('block')} className="input-field mt-1 !w-32" dir="ltr" />
              <p className="text-[11px] text-muted mt-1">{minutesLabel(Number(form.block)) || '—'}. بعدها التطبيق بيسأل الطالب «لسه بتذاكر؟».</p>
              {errors.block && <p className="text-xs text-coral-dark font-semibold mt-1" role="alert">{errors.block}</p>}
            </div>
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor="hall-cap">الحد اليومي لكل طالب في الغرفة (دقيقة، من {HALL_CAP_MIN} لـ {HALL_CAP_MAX})</label>
              <input id="hall-cap" type="text" inputMode="numeric" value={form.cap} onChange={set('cap')} className="input-field mt-1 !w-32" dir="ltr" />
              <p className="text-[11px] text-muted mt-1">{minutesLabel(Number(form.cap)) || '—'}. لازم يكون أكبر من الفترة المتواصلة أو يساويها.</p>
              {errors.cap && <p className="text-xs text-coral-dark font-semibold mt-1" role="alert">{errors.cap}</p>}
            </div>
          </div>
          <div className="flex items-center gap-3 mt-4 flex-wrap">
            <button type="button" onClick={save} disabled={busy || !dirty} className="btn-primary !px-4 !py-2 text-sm">{busy ? 'بيتحفظ…' : 'حفظ القواعد'}</button>
            {state.saved?.maxSessionsPerDay != null && <span className="text-[11px] text-muted">حد فتح الجلسات في الغرفة: {state.saved.maxSessionsPerDay} في اليوم (من السيرفر، للقراءة بس).</span>}
          </div>
        </>
      )}
    </div>
  );
}
