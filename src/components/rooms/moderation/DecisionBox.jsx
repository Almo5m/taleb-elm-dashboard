import { useState } from 'react';
import { NOTE_MAX, validateDecisionNote } from '../../../lib/roomsModeration';

// ملاحظة القرار + أزرار القرارات. actions = [{ key, label, tone, requireNote }]. onDecide(key, note) بترجّع وعد.
export default function DecisionBox({ actions, onDecide, busy }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const decide = async (action) => {
    const { error: problem, note: clean } = validateDecisionNote(note, { required: !!action.requireNote });
    if (problem) { setError(problem); return; }
    await onDecide(action.key, clean);
  };

  return (
    <div className="mt-3">
      <textarea
        rows={2}
        value={note}
        maxLength={NOTE_MAX}
        onChange={(e) => { setNote(e.target.value); setError(''); }}
        placeholder="ملاحظة القرار"
        aria-label="ملاحظة القرار"
        className="input-field"
        dir="auto"
      />
      {error && <p className="text-sm text-coral-dark font-semibold mt-1" role="alert">{error}</p>}
      <div className="flex gap-2 mt-2 flex-wrap">
        {actions.map((a) => (
          <button key={a.key} type="button" disabled={busy} onClick={() => decide(a)} className={`${a.tone === 'danger' ? 'btn-danger' : a.tone === 'primary' ? 'btn-primary' : 'btn-ghost'} !px-4 !py-1.5 text-sm`}>
            {a.label}
          </button>
        ))}
      </div>
    </div>
  );
}
