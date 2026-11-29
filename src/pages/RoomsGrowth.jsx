import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/UI';
import FreeUsageCard from '../components/rooms/growth/FreeUsageCard';
import GrowthSettingsPanel from '../components/rooms/growth/GrowthSettingsPanel';
import TopStudentsList from '../components/rooms/growth/TopStudentsList';
import InviteGrantForm from '../components/rooms/growth/InviteGrantForm';
import AccessPanel from '../components/rooms/growth/AccessPanel';
import TrialRoomForm from '../components/rooms/growth/TrialRoomForm';
import TrialsPanel from '../components/rooms/growth/TrialsPanel';
import PassesPanel from '../components/rooms/growth/PassesPanel';

// نمو الغرف: الدعوات والوصول، التجارب المجانية، ومكافآت الانتظام. كل المسارات المجانية بسقف مشترك لكل طالب وسقف على التكلفة.
export const GROWTH_TABS = [
  { key: 'access', label: 'الدعوات والوصول' },
  { key: 'trials', label: 'التجارب المجانية' },
  { key: 'rewards', label: 'مكافآت الانتظام' },
];

export default function RoomsGrowth() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab');
  const tab = GROWTH_TABS.some((t) => t.key === requested) ? requested : 'access';
  const [refresh, setRefresh] = useState(0);
  const bump = () => setRefresh((k) => k + 1);
  const choose = (key) => setParams(new URLSearchParams({ tab: key }), { replace: true });

  return (
    <div>
      <PageHeader eyebrow="نمو وتكلفة" title="نمو الغرف" />
      <FreeUsageCard key={refresh} />

      <div role="tablist" aria-label="أقسام نمو الغرف" className="flex flex-wrap gap-2 mb-6">
        {GROWTH_TABS.map((t) => (
          <button key={t.key} type="button" role="tab" id={`growth-tab-${t.key}`} aria-selected={tab === t.key} aria-controls="growth-tab-panel" onClick={() => choose(t.key)}
            className={`px-4 py-2 rounded-full text-sm font-semibold border transition ${tab === t.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id="growth-tab-panel" aria-labelledby={`growth-tab-${tab}`} className="space-y-6">
        {tab === 'access' && (
          <>
            <GrowthSettingsPanel settingKey="rooms_access" hint="في «بالدعوة فقط» الطالب من غير وصول مبيشوفش غير شاشة إدخال كود الدعوة. اللي عضو فعلًا في غرفة وصوله بيفضل، والأدمن دايمًا له وصول." />
            <GrowthSettingsPanel settingKey="rooms_invites" hint="صاحب الدعوة بيكسب كود زيادة لما المدعو يتفعّل (يذاكر عدد الأيام ده بعد دخوله) مش بمجرد التسجيل، وده بيمنع الحسابات الوهمية." />
            <TopStudentsList canGrant />
            <InviteGrantForm onDone={bump} />
            <AccessPanel refreshKey={refresh} />
          </>
        )}
        {tab === 'trials' && (
          <>
            <GrowthSettingsPanel settingKey="rooms_trial" hint="فرص التجربة بتتعد وقت الانضمام مش وقت الإكمال. الحد المشترك للغرف المجانية (تجربة + مكافأة) في نفس الوقت في إعدادات الغرف." />
            <TrialRoomForm onCreated={bump} />
            <TrialsPanel refreshKey={refresh} />
          </>
        )}
        {tab === 'rewards' && (
          <>
            <GrowthSettingsPanel settingKey="rooms_rewards" hint="مقفولة افتراضيًا. التكلفة محدودة بمقاعد المكافآت في كل غرفة وبحد التذاكر الشهري وبحد الغرف المجانية للطالب." />
            <PassesPanel />
            <TopStudentsList />
          </>
        )}
      </div>
    </div>
  );
}
