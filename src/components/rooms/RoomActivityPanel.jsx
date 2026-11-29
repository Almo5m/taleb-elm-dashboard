import { useEffect, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { Spinner, useToast } from '../UI';
import { useAppUser } from '../../context/AppUser';
import { logAction } from '../../lib/audit';
import { fetchProfileMap, personLabel } from '../../lib/roomsApi';
import { loadBadges, loadFocusActivity } from '../../lib/roomsEngagementApi';
import { formatCairoDateTime } from '../../lib/rooms';
import { focusStats, latestBadges } from '../../lib/roomsEngagement';
import { rewardQuotaLabel, validateRewardQuota } from '../../lib/roomsGrowth';

// نشاط الغرفة (قراءة بس): جلسات التركيز آخر ٧ أيام وآخر الشارات. ومعاها مقاعد المكافآت (تعديل مباشر على rooms).
export default function RoomActivityPanel({ room, onChanged }) {
  const toast = useToast();
  const me = useAppUser();
  const [state, setState] = useState({ loading: true, focus: null, badges: [], names: {}, errors: [] });
  const [quota, setQuota] = useState(room.rewardQuota === null ? '' : String(room.rewardQuota));
  const [quotaError, setQuotaError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      const [focus, badges] = await Promise.all([loadFocusActivity(room.id), loadBadges(room.id)]);
      const names = await fetchProfileMap(badges.awards.map((a) => a.user_id));
      if (!active) return;
      setState({
        loading: false,
        focus: focus.error ? null : focusStats(focus.sessions, focus.participants),
        badges: badges.error ? [] : latestBadges(badges.awards, badges.catalog),
        names: names.map,
        errors: [focus.error, badges.error].filter(Boolean),
      });
    })();
    return () => { active = false; };
  }, [room.id]);

  const saveQuota = async () => {
    const { error: problem, value } = validateRewardQuota(quota, { capacity: room.capacity });
    if (problem) { setQuotaError(problem); return; }
    setSaving(true);
    const { error } = await supabase.from('rooms').update({ reward_seat_quota: value }).eq('id', room.id);
    setSaving(false);
    if (error) { toast('تعذّر حفظ مقاعد المكافآت', 'error', error); return; }
    logAction({
      adminId: me?.id, adminName: me?.name || 'أدمن', action: 'room_reward_quota_set', targetType: 'room', targetId: room.id,
      details: { room: room.name, changes: { 'مقاعد المكافآت': { from: room.rewardQuota ?? 0, to: value } } },
    });
    toast('اتحفظت مقاعد المكافآت');
    onChanged?.();
  };

  if (state.loading) return <Spinner />;
  const focus = state.focus;

  return (
    <div className="space-y-5">
      {state.errors.length > 0 && <p className="text-xs text-coral-dark" role="alert">جزء من البيانات ماتحمّلش: {state.errors[0].message}</p>}

      <div>
        <p className="font-semibold text-sm mb-2">جلسات التركيز (آخر ٧ أيام)</p>
        {focus ? (
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div className="bg-surface rounded-xl p-3"><dt className="text-[11px] text-muted font-semibold">الجلسات</dt><dd className="font-bold text-lg">{focus.sessions}</dd></div>
            <div className="bg-surface rounded-xl p-3"><dt className="text-[11px] text-muted font-semibold">متوسط المشاركين</dt><dd className="font-bold text-lg">{focus.avgParticipants ?? '—'}</dd></div>
            <div className="bg-surface rounded-xl p-3"><dt className="text-[11px] text-muted font-semibold">نسبة اللي كمّل</dt><dd className="font-bold text-lg">{focus.completionPercent === null ? '—' : `${focus.completionPercent}%`}</dd></div>
          </dl>
        ) : <p className="text-sm text-muted">مش متاح.</p>}
        <p className="text-[11px] text-muted mt-1">الأعضاء بيبدأوا الجلسات بنفسهم، ومفيش إدارة مطلوبة.</p>
      </div>

      <div>
        <p className="font-semibold text-sm mb-2">آخر الشارات</p>
        {state.badges.length === 0 ? <p className="text-sm text-muted">مفيش شارات اتمنحت لسه.</p> : (
          <ul className="space-y-1">
            {state.badges.map((b) => (
              <li key={`${b.userId}-${b.code}`} className="flex justify-between gap-2 text-sm bg-surface rounded-lg px-3 py-1.5">
                <span><b><bdi>{b.title}</bdi></b> · <bdi>{personLabel(state.names, b.userId)}</bdi></span>
                <span className="text-xs text-muted shrink-0">{formatCairoDateTime(b.awardedAt)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-muted mt-1">إضافة شارة جديدة محتاجة قاعدة في السيرفر (`_rooms_award_badges`)، مش من اللوحة.</p>
      </div>

      {room.rewardQuota !== null && (
        <div>
          <p className="font-semibold text-sm mb-2">مقاعد المكافآت</p>
          <p className="text-xs text-muted mb-2">{rewardQuotaLabel(room.rewardQuota, room.rewardUsed)}. بتتاخد بتذاكر الانتظام، وصفر معناه إن الغرفة مش مؤهلة.</p>
          <div className="flex items-end gap-2 flex-wrap">
            <div>
              <label className="text-xs text-muted font-semibold" htmlFor="reward-quota">عدد المقاعد</label>
              <input id="reward-quota" type="number" min="0" value={quota} onChange={(e) => { setQuota(e.target.value); setQuotaError(''); }} className="input-field mt-1 !w-32" dir="ltr" />
            </div>
            <button type="button" onClick={saveQuota} disabled={saving} className="btn-ghost text-sm">{saving ? 'جارِ الحفظ...' : 'حفظ'}</button>
          </div>
          {quotaError && <p className="text-sm text-coral-dark font-semibold mt-1" role="alert">{quotaError}</p>}
        </div>
      )}
    </div>
  );
}
