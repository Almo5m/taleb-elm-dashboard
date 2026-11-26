import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { PageHeader } from '../components/UI';
import RoomsSettingsTab from '../components/rooms/RoomsSettingsTab';
import RoomRequestsTab from '../components/rooms/RoomRequestsTab';
import PublicRoomForm from '../components/rooms/PublicRoomForm';
import AllRoomsTab from '../components/rooms/AllRoomsTab';
import ConfirmPaymentTab from '../components/rooms/ConfirmPaymentTab';

// كل حاجة تخص غرف المذاكرة في صفحة واحدة. التبويب في الرابط (?tab=) عشان يتفتح مباشرة ويتشارك.
export const ROOM_TABS = [
  { key: 'settings', label: 'الإعدادات' },
  { key: 'requests', label: 'طلبات الغرف الخاصة' },
  { key: 'create', label: 'غرفة عامة جديدة' },
  { key: 'rooms', label: 'كل الغرف' },
  { key: 'payments', label: 'تأكيد الدفع' },
];

export default function Rooms() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab = ROOM_TABS.some((t) => t.key === requested) ? requested : 'rooms';
  const [pending, setPending] = useState(0);

  const loadPending = useCallback(async () => {
    const { count, error } = await supabase.from('rooms').select('id', { count: 'exact', head: true }).eq('kind', 'private').eq('status', 'pending_approval');
    if (!error) setPending(count || 0);
  }, []);

  useEffect(() => { loadPending(); }, [loadPending, tab]);

  const choose = (key) => {
    const next = new URLSearchParams();
    next.set('tab', key);
    setParams(next, { replace: true });
  };

  return (
    <div>
      <PageHeader eyebrow="مذاكرة جماعية" title="الغرف" />

      <div role="tablist" aria-label="أقسام الغرف" className="flex flex-wrap gap-2 mb-6">
        {ROOM_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            id={`rooms-tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls="rooms-tab-panel"
            onClick={() => choose(t.key)}
            className={`px-4 py-2 rounded-full text-sm font-semibold border transition flex items-center gap-2 ${
              tab === t.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'
            }`}
          >
            {t.label}
            {t.key === 'requests' && pending > 0 && (
              <span className="min-w-[20px] h-5 px-1.5 flex items-center justify-center rounded-full bg-coral text-white text-[11px] font-bold">{pending}</span>
            )}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="rooms-tab-panel" aria-labelledby={`rooms-tab-${tab}`}>
        {tab === 'settings' && <RoomsSettingsTab />}
        {tab === 'requests' && <RoomRequestsTab onChanged={loadPending} />}
        {tab === 'create' && <PublicRoomForm onCreated={() => choose('rooms')} />}
        {tab === 'rooms' && <AllRoomsTab />}
        {tab === 'payments' && <ConfirmPaymentTab />}
      </div>
    </div>
  );
}
