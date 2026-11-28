import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../../../supabaseClient';
import { EmptyState, Spinner, useConfirm, useToast } from '../../UI';
import { useAppUser } from '../../../context/AppUser';
import { logAction } from '../../../lib/audit';
import { callRoomRpc, fetchMessagesByIds, fetchProfileMap, fetchRoomNames, loadMessageContext, notifyModerationChanged, personLabel } from '../../../lib/roomsApi';
import { formatCairoDateTime, roomErrorText } from '../../../lib/rooms';
import {
  MODERATION_RPC, REPORT_STATUSES, buildDeleteMessageParams, buildResolveReportParams, categoryInfo, messageState, reportStatusInfo, sortReports,
} from '../../../lib/roomsModeration';
import RoomsLoadError from '../RoomsLoadError';
import DecisionBox from './DecisionBox';
import MessageQuote from './MessageQuote';
import SanctionForm from './SanctionForm';

const FILTERS = [
  { key: 'active', label: 'مفتوحة وقيد المراجعة', statuses: ['open', 'reviewing'] },
  { key: 'resolved', label: 'اتحلت', statuses: ['resolved'] },
  { key: 'dismissed', label: 'مرفوضة', statuses: ['dismissed'] },
  { key: 'all', label: 'الكل', statuses: null },
];

const DECISIONS = [
  { key: 'reviewing', label: 'قيد المراجعة' },
  { key: 'resolved', label: 'تم الحل', tone: 'primary' },
  { key: 'dismissed', label: 'رفض البلاغ' },
];

// بلاغات الغرف: الخطير (تهديد/معلومات شخصية) الأول. كل بلاغ بنص الرسالة والأسماء والسياق، وقراره وعقوبته من نفس الكارت.
export default function ReportsTab() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [filter, setFilter] = useState('active');
  const [state, setState] = useState({ loading: true, rows: [], names: {}, rooms: {}, messages: {}, error: null });
  const [open, setOpen] = useState(null); // { id, mode: 'decide' | 'sanction' }
  const [context, setContext] = useState({}); // reportId -> رسايل
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const statuses = FILTERS.find((f) => f.key === filter).statuses;
    let query = supabase.from('room_reports').select('*').order('created_at', { ascending: false }).limit(100);
    if (statuses) query = query.in('status', statuses);
    const { data, error } = await query;
    if (error) { setState({ loading: false, rows: [], names: {}, rooms: {}, messages: {}, error }); return; }
    const rows = data || [];
    const [people, rooms, messages] = await Promise.all([
      fetchProfileMap(rows.flatMap((r) => [r.reporter_id, r.target_user_id])),
      fetchRoomNames(rows.map((r) => r.room_id)),
      fetchMessagesByIds(rows.map((r) => r.message_id)),
    ]);
    setState({ loading: false, rows, names: people.map, rooms: rooms.map, messages: messages.map, error: null });
  }, [filter]);

  useEffect(() => { setState((s) => ({ ...s, loading: true })); load(); }, [load]);

  const rows = useMemo(() => sortReports(state.rows), [state.rows]);
  const audit = (report, details) => logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: details.action, targetType: 'room', targetId: report.room_id, details: details.text });
  const refresh = () => { setOpen(null); load(); notifyModerationChanged(); };

  const decide = (report) => async (status, note) => {
    setBusy(true);
    const { error } = await callRoomRpc(MODERATION_RPC.resolveReport, buildResolveReportParams(report.id, status, note));
    setBusy(false);
    if (error) { toast(roomErrorText(error, 'تعذّر حفظ القرار'), 'error', error); return; }
    audit(report, { action: 'room_report_resolve', text: `بلاغ (${categoryInfo(report.category).label}) في غرفة "${state.rooms[report.room_id] || ''}" ← ${reportStatusInfo(status).label}${note ? `: ${note}` : ''}` });
    toast('اتحفظ القرار');
    refresh();
  };

  const deleteMessage = async (report) => {
    const ok = await confirm('حذف الرسالة المبلّغ عنها نهائيًا من العرض؟', { danger: true, confirmLabel: 'حذف الرسالة' });
    if (!ok) return;
    const { error } = await callRoomRpc(MODERATION_RPC.deleteMessage, buildDeleteMessageParams(report.message_id, `بلاغ: ${categoryInfo(report.category).label}`));
    if (error) { toast(roomErrorText(error, 'تعذّر حذف الرسالة'), 'error', error); return; }
    audit(report, { action: 'room_message_delete', text: `حذف رسالة مبلّغ عنها في غرفة "${state.rooms[report.room_id] || ''}"` });
    toast('اتحذفت الرسالة');
    load();
  };

  const showContext = async (report) => {
    const { rows: before, error } = await loadMessageContext(report.room_id, report.message_id);
    if (error) { toast('تعذّر تحميل السياق', 'error', error); return; }
    const res = await fetchProfileMap(before.map((m) => m.author_id));
    setState((s) => ({ ...s, names: { ...s.names, ...res.map } }));
    setContext((c) => ({ ...c, [report.id]: [...before].reverse() }));
  };

  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر تحميل البلاغات" />;

  return (
    <div>
      <div className="flex gap-2 mb-4 flex-wrap" role="group" aria-label="فلتر البلاغات">
        {FILTERS.map((f) => (
          <button key={f.key} type="button" aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}
            className={`px-3 py-1 rounded-full text-xs font-semibold border transition ${filter === f.key ? 'bg-ink text-white border-ink' : 'bg-white text-muted border-surface-line hover:text-ink'}`}>
            {f.label}
          </button>
        ))}
      </div>
      {state.loading ? <Spinner /> : rows.length === 0 ? (
        <EmptyState icon="⚑" title="مفيش بلاغات" hint="بلاغات الطلاب على رسايل الغرف هتظهر هنا." />
      ) : (
        <ul className="space-y-3">
          {rows.map((r) => {
            const cat = categoryInfo(r.category);
            const st = reportStatusInfo(r.status);
            const message = state.messages[r.message_id];
            const closed = r.status === 'resolved' || r.status === 'dismissed';
            return (
              <li key={r.id} className={`card p-4 ${cat.urgent && !closed ? 'border-2 border-coral/60' : ''}`}>
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <p className="font-semibold">
                      <span className={cat.urgent ? 'text-coral-dark' : ''}>{cat.label}</span>
                      {cat.urgent && !closed && <span className="text-[11px] font-bold text-coral-dark mr-2">أولوية</span>}
                    </p>
                    <p className="text-xs text-muted mt-0.5">
                      غرفة <bdi>{state.rooms[r.room_id] || '—'}</bdi> · المبلّغ <bdi>{personLabel(state.names, r.reporter_id)}</bdi> · المبلّغ عنه <bdi>{personLabel(state.names, r.target_user_id)}</bdi> · {formatCairoDateTime(r.created_at)}
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap"><span className={`w-2.5 h-2.5 rounded-full ${st.dot}`} aria-hidden="true" />{st.label}</span>
                </div>

                <div className="mt-3 space-y-2">
                  {r.message_id !== null && <MessageQuote message={message} authorName={message ? personLabel(state.names, message.author_id) : null} />}
                  {r.details && <p className="text-sm text-muted" dir="auto">تفاصيل المبلّغ: {r.details}</p>}
                  {r.decision_note && <p className="text-xs text-muted" dir="auto">قرار سابق: {r.decision_note}</p>}
                </div>

                {r.message_id !== null && (
                  <div className="mt-2">
                    {context[r.id] ? (
                      <ul className="space-y-1 mt-1">
                        {context[r.id].length === 0 && <li className="text-xs text-muted">مفيش رسايل قبلها.</li>}
                        {context[r.id].map((m) => <li key={m.id}><MessageQuote message={m} authorName={personLabel(state.names, m.author_id)} /></li>)}
                      </ul>
                    ) : (
                      <button type="button" onClick={() => showContext(r)} className="text-xs font-semibold hover:underline">عرض آخر ١٠ رسايل قبلها (سياق)</button>
                    )}
                  </div>
                )}

                {open?.id === r.id && open.mode === 'sanction' ? (
                  <SanctionForm
                    prefill={{ student: r.target_user_id ? { id: r.target_user_id, name: personLabel(state.names, r.target_user_id) } : null, room_id: r.room_id, report_id: r.id }}
                    onDone={refresh}
                    onCancel={() => setOpen(null)}
                  />
                ) : !closed ? (
                  <>
                    <DecisionBox actions={DECISIONS} busy={busy} onDecide={decide(r)} />
                    <div className="flex gap-2 mt-2 flex-wrap">
                      {r.target_user_id && <button type="button" onClick={() => setOpen({ id: r.id, mode: 'sanction' })} className="btn-ghost !px-4 !py-1.5 text-sm">تطبيق عقوبة على المبلّغ عنه</button>}
                      {message && messageState(message) !== 'deleted' && <button type="button" onClick={() => deleteMessage(r)} className="btn-danger !px-4 !py-1.5 text-sm">حذف الرسالة</button>}
                    </div>
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
