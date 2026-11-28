import { useState } from 'react';
import { supabase } from '../supabaseClient';
import { PageHeader } from './UI';

// بوابة تأكيد الباسورد للمحتوى الحساس (الكلمات الممنوعة). التحقق حقيقي على السيرفر عن طريق Supabase Auth
// (signInWithPassword) مفيش أي كلمة سر مخزّنة أو مكتوبة في الكود. نفس مفتاح الجلسة للمنتدى والغرف،
// فتأكيد واحد بيفتح الاتنين.
export const SESSION_KEY = 'banned_words_unlocked';

export default function SensitiveGate({ onUnlock, title = 'الكلمات الممنوعة' }) {
  const [input, setInput] = useState('');
  const [error, setError] = useState(false);
  const [checking, setChecking] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setChecking(true);
    setError(false);

    const { data: sessionData } = await supabase.auth.getSession();
    const email = sessionData?.session?.user?.email;

    const { error: authError } = await supabase.auth.signInWithPassword({ email, password: input });

    if (authError) {
      setError(true);
      setChecking(false);
      return;
    }

    sessionStorage.setItem(SESSION_KEY, '1');
    onUnlock();
  };

  return (
    <div>
      <PageHeader eyebrow="محتوى مقيّد" title={title} />
      <form onSubmit={submit} className="card p-6 max-w-sm">
        <div className="w-12 h-12 rounded-full bg-ink text-accent flex items-center justify-center text-xl mb-4">🔒</div>
        <p className="font-semibold mb-1">أكّد باسورد حسابك للمتابعة</p>
        <p className="text-sm text-muted mb-4">المحتوى حساس — محتاجين تأكيد إضافي إنك فعلاً صاحب الحساب</p>
        <input
          type="password"
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(false); }}
          autoFocus
          className="input-field mb-3"
          placeholder="باسورد حسابك"
        />
        {error && <p className="text-coral-dark text-sm font-semibold mb-3">الباسورد غلط</p>}
        <button type="submit" disabled={checking} className="btn-primary w-full">
          {checking ? 'جارِ التحقق...' : 'تأكيد'}
        </button>
      </form>
    </div>
  );
}
