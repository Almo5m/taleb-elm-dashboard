import { useMemo, useState } from 'react';
import { GRADES, SYSTEMS, cleanTrack, hasTracks, reconcileTrack, tracksFor } from '../../lib/divisions';
import { isGeneralSubject, subjectLabel, targetableSubjects } from '../../lib/materials';

// اختيار المواد المستهدفة: النظام ← الصف ← الشعبة، وتحتها مربعات اختيار بمواد الكتالوج.
// المواد العامة للصف («لكل الشعب») بتظهر مع أي شعبة. الاختيار بيفضل محفوظ لما تغيّر القوايم، فتقدر توجّه لأكتر من تقسيم.
export default function TargetPicker({ subjects, subjectsById, selectedIds, onChange, defaults }) {
  const [system, setSystem] = useState(defaults.system || SYSTEMS[0]);
  const [grade, setGrade] = useState(defaults.grade || GRADES[0]);
  const [track, setTrack] = useState(cleanTrack(defaults.track));

  const options = useMemo(() => targetableSubjects(subjects, { system, grade, track }), [subjects, system, grade, track]);
  const selected = new Set(selectedIds.map(String));

  const toggle = (id) => {
    const key = String(id);
    onChange(selected.has(key) ? selectedIds.filter((x) => String(x) !== key) : [...selectedIds, id]);
  };
  const pickSystem = (v) => { setSystem(v); setTrack(reconcileTrack(v, grade, track)); };
  const pickGrade = (v) => { setGrade(v); setTrack(reconcileTrack(system, v, track)); };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="mat-system">النظام</label>
          <select id="mat-system" value={system} onChange={(e) => pickSystem(e.target.value)} className="input-field mt-1">
            {SYSTEMS.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-muted font-semibold" htmlFor="mat-grade">الصف</label>
          <select id="mat-grade" value={grade} onChange={(e) => pickGrade(e.target.value)} className="input-field mt-1">
            {GRADES.map((g) => <option key={g}>{g}</option>)}
          </select>
        </div>
        {hasTracks(grade) && (
          <div>
            <label className="text-xs text-muted font-semibold" htmlFor="mat-track">الشعبة</label>
            <select id="mat-track" value={track ?? ''} onChange={(e) => setTrack(cleanTrack(e.target.value))} className="input-field mt-1">
              <option value="">المواد العامة للصف بس</option>
              {tracksFor(system, grade).map((t) => <option key={t}>{t}</option>)}
            </select>
          </div>
        )}
      </div>

      {options.length === 0 ? (
        <p className="text-sm text-muted">مفيش مواد في التقسيم ده في الكتالوج.</p>
      ) : (
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 max-h-56 overflow-y-auto rounded-xl border border-surface-line p-3">
          {options.map((s) => (
            <li key={s.id}>
              <label className="flex items-center gap-2 text-sm cursor-pointer py-1">
                <input type="checkbox" checked={selected.has(String(s.id))} onChange={() => toggle(s.id)} className="accent-[#0A2A5E] w-4 h-4" />
                <span className="min-w-0 break-words">{s.subject_name}</span>
                {isGeneralSubject(s) && hasTracks(grade) && <span className="text-[11px] text-muted shrink-0">لكل الشعب</span>}
              </label>
            </li>
          ))}
        </ul>
      )}

      <div>
        <p className="text-xs text-muted font-semibold mb-1.5">المواد المختارة ({selectedIds.length})</p>
        {selectedIds.length === 0 ? (
          <p className="text-xs text-coral-dark">لازم تختار مادة واحدة على الأقل.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {selectedIds.map((id) => (
              <button key={id} type="button" onClick={() => toggle(id)} title="شيل المادة" className="px-2.5 py-1 rounded-lg bg-ink/5 hover:bg-coral/10 text-xs font-semibold text-ink text-right">
                {subjectLabel(subjectsById[id])} ✕
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
