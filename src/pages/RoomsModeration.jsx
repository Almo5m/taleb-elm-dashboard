import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/UI';
import ReportsTab from '../components/rooms/moderation/ReportsTab';
import RemovalsTab from '../components/rooms/moderation/RemovalsTab';
import ReviewsTab from '../components/rooms/moderation/ReviewsTab';
import SanctionsTab from '../components/rooms/moderation/SanctionsTab';
import WordsTab from '../components/rooms/moderation/WordsTab';
import CapacityTab from '../components/rooms/moderation/CapacityTab';
import RatingsTab from '../components/rooms/moderation/RatingsTab';
import ProfileReportsTab from '../components/rooms/moderation/ProfileReportsTab';

// الإشراف على الغرف: بلاغات، طلبات حذف رسايل، طلبات مراجعة أعضاء، عقوبات وسجل قرارات، وكلمات الغرف.
// التبويب في الرابط (?tab=) عشان يتفتح مباشرة.
export const MODERATION_TABS = [
  { key: 'reports', label: 'البلاغات' },
  { key: 'removals', label: 'طلبات حذف الرسايل' },
  { key: 'reviews', label: 'طلبات مراجعة الأعضاء' },
  { key: 'sanctions', label: 'العقوبات وسجل القرارات' },
  { key: 'capacity', label: 'طلبات تغيير السعة' },
  { key: 'ratings', label: 'تقييمات الغرف' },
  { key: 'profiles', label: 'بلاغات الأسماء والصور' },
  { key: 'words', label: 'كلمات الغرف' },
];

export default function RoomsModeration() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab = MODERATION_TABS.some((t) => t.key === requested) ? requested : 'reports';

  const choose = (key) => setParams(new URLSearchParams({ tab: key }), { replace: true });

  return (
    <div>
      <PageHeader eyebrow="حماية الطلاب" title="الإشراف على الغرف" />

      <div role="tablist" aria-label="أقسام الإشراف" className="flex flex-wrap gap-2 mb-6">
        {MODERATION_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" id={`mod-tab-${t.key}`} aria-selected={tab === t.key} aria-controls="mod-tab-panel" onClick={() => choose(t.key)}
            className={`px-4 py-2 rounded-full text-sm font-semibold border transition ${tab === t.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="mod-tab-panel" aria-labelledby={`mod-tab-${tab}`}>
        {tab === 'reports' && <ReportsTab />}
        {tab === 'removals' && <RemovalsTab />}
        {tab === 'reviews' && <ReviewsTab />}
        {tab === 'sanctions' && <SanctionsTab />}
        {tab === 'capacity' && <CapacityTab />}
        {tab === 'ratings' && <RatingsTab />}
        {tab === 'profiles' && <ProfileReportsTab />}
        {tab === 'words' && <WordsTab />}
      </div>
    </div>
  );
}
