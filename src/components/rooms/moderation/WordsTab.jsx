import { useEffect, useState } from 'react';
import { useAppUser } from '../../../context/AppUser';
import { Spinner, useConfirm, useToast } from '../../UI';
import SensitiveGate, { SESSION_KEY } from '../../SensitiveGate';
import { logAction } from '../../../lib/audit';
import { fetchSetting, writeSetting } from '../../../lib/appSettings';
import { BANNED_WORDS_KEY, BANNED_WORD_MAX, addBannedWord, isShortBannedWord, normalizeWordList, removeBannedWord } from '../../../lib/roomsModeration';
import RoomsLoadError from '../RoomsLoadError';

function WordsContent() {
  const toast = useToast();
  const confirm = useConfirm();
  const me = useAppUser();
  const [state, setState] = useState({ loading: true, list: [], error: null });
  const [input, setInput] = useState('');
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const res = await fetchSetting(BANNED_WORDS_KEY);
    // لو القراءة فشلت مبنعرضش قايمة فاضية: الحفظ بعدها كان هيمسح الكلمات الحقيقية
    if (res.error) { setState({ loading: false, list: [], error: res.error }); return; }
    setState({ loading: false, list: normalizeWordList(res.value), error: null });
  };

  useEffect(() => { load(); }, []);

  const persist = async (next, auditText) => {
    setSaving(true);
    const { error } = await writeSetting(BANNED_WORDS_KEY, next);
    setSaving(false);
    if (error) { toast('تعذّر حفظ قايمة الكلمات', 'error', error); return false; }
    // سجل النشاط بيسجّل العدد مش الكلمة نفسها (محتوى حساس)
    logAction({ adminId: me?.id, adminName: me?.name || 'أدمن', action: 'rooms_banned_words_update', targetType: 'app_setting', targetId: BANNED_WORDS_KEY, details: auditText });
    setState((s) => ({ ...s, list: next }));
    return true;
  };

  const add = async () => {
    const { error, list } = addBannedWord(state.list, input);
    if (error) { toast(error, 'error'); return; }
    if (await persist(list, `إضافة كلمة لفلتر الغرف (الإجمالي ${list.length})`)) { setInput(''); toast('اتضافت الكلمة لفلتر الغرف'); }
  };

  const remove = async (word) => {
    const ok = await confirm('هتشيل الكلمة دي من فلتر الغرف، متأكد؟', { danger: true, confirmLabel: 'حذف' });
    if (!ok) return;
    const list = removeBannedWord(state.list, word);
    if (await persist(list, `حذف كلمة من فلتر الغرف (الإجمالي ${list.length})`)) toast('اتحذفت الكلمة');
  };

  if (state.loading) return <Spinner />;
  if (state.error) return <RoomsLoadError error={state.error} onRetry={load} title="تعذّر قراءة كلمات الغرف" />;

  return (
    <div className="max-w-xl">
      <div className="card p-5 bg-accent/10 border-accent/40 mb-5">
        <p className="font-semibold text-sm mb-1">فلتر كلمات الغرف (منفصل عن فلتر المنتدى)</p>
        <ul className="text-xs text-muted space-y-1 list-disc pr-4">
          <li>المطابقة بتتجاهل التشكيل والتطويل والفرق بين أ/إ/آ/ا وبين ى/ي وبين ة/ه.</li>
          <li>بتلقط الكلمة حتى لو اتكتبت بمسافات أو شرطات بين حروفها (للكلمات ٤ حروف أو أكتر).</li>
          <li>الكلمات الأقصر من ٤ حروف بتتطابق ككلمة كاملة بس، عشان مايحصلش إنذار كاذب.</li>
        </ul>
        <div className="flex gap-2 mt-4">
          <input value={input} maxLength={BANNED_WORD_MAX} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} placeholder="كلمة جديدة" aria-label="كلمة جديدة" className="input-field" dir="auto" />
          <button type="button" onClick={add} disabled={saving} className="btn-primary shrink-0">إضافة</button>
        </div>
      </div>

      <div className="flex items-center justify-between mb-3">
        <p className="font-semibold text-sm">{state.list.length} كلمة</p>
        <label className="flex items-center gap-2 cursor-pointer text-sm text-muted font-semibold">
          <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} className="w-4 h-4 accent-ink" />
          إظهار الكلمات
        </label>
      </div>
      {state.list.length === 0 ? (
        <p className="text-sm text-muted">القايمة فاضية.</p>
      ) : (
        <ul className="card divide-y divide-surface-line">
          {state.list.map((w) => (
            <li key={w} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 truncate"><bdi>{reveal ? w : '•'.repeat(Math.min(w.length, 12))}</bdi></span>
              <span className="flex items-center gap-3 shrink-0">
                {isShortBannedWord(w) && <span className="text-[11px] text-muted">ككلمة كاملة بس</span>}
                <button type="button" onClick={() => remove(w)} disabled={saving} className="btn-ghost !px-3 !py-1 text-xs">حذف</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// نفس بوابة الباسورد بتاعة الكلمات الممنوعة في المنتدى (جلسة واحدة بتفتح الاتنين)
export default function WordsTab() {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem(SESSION_KEY) === '1');
  if (!unlocked) return <SensitiveGate onUnlock={() => setUnlocked(true)} title="كلمات الغرف الممنوعة" />;
  return <WordsContent />;
}
