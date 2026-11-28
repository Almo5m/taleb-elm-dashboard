import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../../supabaseClient';
import { useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc, loadSanctionHistory, notifyModerationChanged } from '../../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import {
  MODERATION_RPC, SANCTION_LEVELS, SANCTION_REASON_MAX, buildApplySanctionParams, emptySanctionForm, isSanctionActive, levelInfo,
  sanctionConfirmText, suggestNextLevel, validateSanctionForm,
} from '../../../lib/roomsModeration';
import StudentPicker from '../../ai/StudentPicker';

// تطبيق عقوبة. بيظهر تاريخ عقوبات الطالب والمستوى المقترح (تنبيه ← إنذار ← تقييد ← تعليق ← إزالة ← حظر)،
// وتأكيد صريح قبل الإزالة والحظر. prefill = { student, room_id, report_id, level }.
export default function SanctionForm({ prefill, onDone, onCancel }) {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [form, setForm] = useState(() => emptySanctionForm(prefill));
  const [rooms, setRooms] = useState([]);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const levelTouched = useRef(!!prefill?.level);
  const set = (patch) => { setForm((prev) => ({ ...prev, ...patch })); setError(''); };

  useEffect(() => {
    supabase.from('rooms').select('id, name').order('created_at', { ascending: false }).limit(300).then(({ data, error: e }) => {
      if (e) toast('تعذّر تحميل الغرف', 'error', e); else setRooms(data || []);
    });
  }, [toast]);

  // تاريخ الطالب + اقتراح التدرج (بس لو الأدمن ماغيّرش المستوى بإيده)
  useEffect(() => {
    if (!form.student?.id) { setHistory([]); return undefined; }
    let active = true;
    loadSanctionHistory(form.student.id).then(({ rows, error: e }) => {
      if (!active) return;
      if (e) { toast('تعذّر تحميل تاريخ العقوبات', 'error', e); return; }
      setHistory(rows);
      if (!levelTouched.current) setForm((prev) => ({ ...prev, level: suggestNextLevel(rows) }));
    });
    return () => { active = false; };
  }, [form.student?.id, toast]);

  const level = levelInfo(form.level);
  const suggested = suggestNextLevel(history);
  const roomName = (id) => rooms.find((r) => r.id === id)?.name;

  const submit = async () => {
    const { error: problem, values } = validateSanctionForm(form);
    if (problem) { setError(problem); return; }
    const name = form.student.name || form.student.email;
    const confirmText = sanctionConfirmText(values, name, roomName(values.room_id));
    if (confirmText && !(await confirm(confirmText, { danger: true, confirmLabel: `تأكيد ال${levelInfo(values.level).label}` }))) return;
    setSaving(true);
    const { error: rpcError } = await callRoomRpc(MODERATION_RPC.applySanction, buildApplySanctionParams(values));
    setSaving(false);
    if (rpcError) { toast(roomErrorText(rpcError, 'تعذّر تطبيق العقوبة'), 'error', rpcError); return; }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_sanction_apply', targetType: 'user', targetId: values.user_id,
      details: `${levelInfo(values.level).label} على ${name}${values.room_id ? ` في غرفة "${roomName(values.room_id) || ''}"` : ' (كل الغرف)'}: ${values.reason}`,
    });
    toast(`اتطبّق ال${levelInfo(values.level).label}`);
    notifyModerationChanged();
    onDone?.();
  };

  return (
    <div className="bg-surface rounded-xl p-4 mt-3">
      <p className="font-semibold text-sm mb-3">تطبيق عقوبة</p>
      <div className="space-y-3">
        <div>
          <p className="text-xs text-muted font-semibold mb-1">الطالب</p>
          <StudentPicker value={form.student} onChange={(student) => set({ student })} />
        </div>

        {form.student && (
          <div className="bg-white rounded-lg p-3 text-sm">
            <p className="text-xs text-muted font-semibold mb-1">عقوبات سابقة لنفس الطالب</p>
            {history.length === 0 ? (
              <p className="text-xs text-muted">مفيش عقوبات سابقة.</p>
            ) : (
              <ul className="space-y-1 max-h-32 overflow-y-auto">
                {history.map((h) => (
                  <li key={h.id} className="text-xs flex justify-between gap-2">
                    <span><b>{levelInfo(h.level).label}</b>{h.room_id ? '' : ' (كل الغرف)'} · <bdi>{h.reason}</bdi></span>
                    <span className="text-muted shrink-0">{h.revoked_at ? 'اتلغت' : isSanctionActive(h) ? 'سارية' : 'انتهت'} · {formatCairoDateTime(h.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-xs mt-2">المستوى المقترح للتدرج: <b>{levelInfo(suggested).label}</b></p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="sanction-level">المستوى</label>
            <select id="sanction-level" value={form.level} onChange={(e) => { levelTouched.current = true; set({ level: e.target.value }); }} className="input-field mt-1">
              {SANCTION_LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="sanction-room">الغرفة {level.needsRoom ? '(مطلوبة)' : ''}</label>
            <select id="sanction-room" value={form.room_id} onChange={(e) => set({ room_id: e.target.value })} className="input-field mt-1">
              <option value="">كل الغرف</option>
              {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        </div>
        <p className="text-xs text-muted">{level.impact}</p>

        {level.needsExpiry && (
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="sanction-expiry">تاريخ الانتهاء (بتوقيت القاهرة، مطلوب)</label>
            <input id="sanction-expiry" type="datetime-local" value={form.expires_at} onChange={(e) => set({ expires_at: e.target.value })} className="input-field mt-1 sm:max-w-xs" dir="ltr" />
          </div>
        )}

        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="sanction-reason">سبب القرار (مطلوب، بيتسجّل في سجل القرارات)</label>
          <textarea id="sanction-reason" rows={2} value={form.reason} maxLength={SANCTION_REASON_MAX} onChange={(e) => set({ reason: e.target.value })} className="input-field mt-1" dir="auto" />
        </div>
        {form.report_id && <p className="text-[11px] text-muted">العقوبة مربوطة بالبلاغ ده.</p>}
      </div>

      {error && <p className="text-sm text-coral-dark font-semibold mt-3" role="alert">{error}</p>}
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={submit} disabled={saving} className={level.confirm ? 'btn-danger' : 'btn-primary'}>{saving ? 'جارِ التطبيق...' : 'تطبيق العقوبة'}</button>
        <button type="button" onClick={onCancel} disabled={saving} className="btn-ghost">إلغاء</button>
      </div>
    </div>
  );
}
