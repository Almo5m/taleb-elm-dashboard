import { useEffect, useRef, useState } from 'react';
import { supabase } from '../../supabaseClient';
import { useConfirm, useToast } from '../UI';
import { callRoomRpc } from '../../lib/roomsApi';
import { roomErrorText } from '../../lib/rooms';
import { toSquareCover } from '../../lib/squareImage';
import {
  COVER_MIME, HALL_RPC, ROOM_COVER_BUCKET, buildSetCoverParams, coverPathFromUrl, coverStoragePath, safeCoverUrl, validateCoverBlob, validateCoverInput,
} from '../../lib/roomsHall';

// صورة الغرفة: اختار صورة ← بتتقص مربّعة وتتصغّر ٥١٢×٥١٢ ← معاينة ← حفظ. اسم الملف جديد كل مرة (الكاش)، والقديم بيتمسح بعد النجاح.
export default function RoomCoverCard({ room, onChanged, audit }) {
  const toast = useToast();
  const confirm = useConfirm();
  const inputRef = useRef(null);
  const [pending, setPending] = useState(null); // { blob, url }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const current = safeCoverUrl(room.coverUrl);

  useEffect(() => () => { if (pending?.url) URL.revokeObjectURL(pending.url); }, [pending]);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    const problem = validateCoverInput(file);
    if (problem) { setError(problem); return; }
    setBusy(true);
    const { blob, error: prepError } = await toSquareCover(file);
    setBusy(false);
    if (prepError) { setError(prepError); return; }
    const blobProblem = validateCoverBlob(blob);
    if (blobProblem) { setError(blobProblem); return; }
    setPending({ blob, url: URL.createObjectURL(blob) });
  };

  // مسح ملف قديم من الـbucket: محاولة واحدة، وفشلها مش بيبوّظ حاجة (الصورة بتتغيّر في الغرفة أصلًا)
  const removeFile = async (url) => {
    const path = coverPathFromUrl(url);
    if (path && path.startsWith(`${room.id}/`)) await supabase.storage.from(ROOM_COVER_BUCKET).remove([path]);
  };

  const save = async () => {
    if (!pending || busy) return;
    const path = coverStoragePath(room.id, pending.blob.type);
    if (!path) { setError('تعذّر تجهيز مسار الرفع'); return; }
    setBusy(true);
    setError('');
    const up = await supabase.storage.from(ROOM_COVER_BUCKET).upload(path, pending.blob, { contentType: pending.blob.type, upsert: false });
    if (up.error) { setBusy(false); setError('تعذّر رفع الصورة'); toast('تعذّر رفع الصورة', 'error', up.error); return; }
    const publicUrl = supabase.storage.from(ROOM_COVER_BUCKET).getPublicUrl(path).data.publicUrl;
    const { error: rpcError } = await callRoomRpc(HALL_RPC.setCover, buildSetCoverParams(room.id, publicUrl));
    if (rpcError) {
      await supabase.storage.from(ROOM_COVER_BUCKET).remove([path]); // مفيش ملف يتيم
      setBusy(false);
      const msg = roomErrorText(rpcError, 'تعذّر حفظ صورة الغرفة');
      setError(msg);
      toast(msg, 'error', rpcError);
      return;
    }
    if (room.coverUrl) await removeFile(room.coverUrl);
    setBusy(false);
    setPending(null);
    audit(room.coverUrl ? 'room_cover_change' : 'room_cover_set', `${room.coverUrl ? 'تغيير' : 'إضافة'} صورة غرفة "${room.name}"`);
    toast('اتحفظت صورة الغرفة');
    onChanged?.();
  };

  const remove = async () => {
    const ok = await confirm(`تشيل صورة غرفة "${room.name}"؟`, { danger: true, confirmLabel: 'شيل الصورة' });
    if (!ok) return;
    setBusy(true);
    const { error: rpcError } = await callRoomRpc(HALL_RPC.setCover, buildSetCoverParams(room.id, null));
    if (rpcError) { setBusy(false); toast(roomErrorText(rpcError, 'تعذّر شيل الصورة'), 'error', rpcError); return; }
    if (room.coverUrl) await removeFile(room.coverUrl);
    setBusy(false);
    audit('room_cover_remove', `شيل صورة غرفة "${room.name}"`);
    toast('اتشالت الصورة');
    onChanged?.();
  };

  const shown = pending?.url || current;
  return (
    <div className="flex items-center gap-4 flex-wrap bg-surface rounded-xl p-3 mt-4">
      <div className="w-20 h-20 rounded-xl overflow-hidden bg-white border border-surface-line shrink-0 flex items-center justify-center text-muted text-xs">
        {shown ? <img src={shown} alt={`صورة غرفة ${room.name || ''}`} className="w-full h-full object-cover" /> : 'من غير صورة'}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">صورة الغرفة{pending ? ' (معاينة، لسه ماتحفظتش)' : ''}</p>
        <p className="text-[11px] text-muted mt-0.5">بتتقص مربّعة وتتصغّر ٥١٢×٥١٢ أوتوماتيك. JPG أو PNG أو WebP.</p>
        <div className="flex flex-wrap gap-2 mt-2">
          <input ref={inputRef} type="file" accept={COVER_MIME.join(',')} onChange={pick} className="hidden" aria-label="اختيار صورة الغرفة" />
          {pending ? (
            <>
              <button type="button" onClick={save} disabled={busy} className="btn-primary !px-3 !py-1 text-xs">{busy ? 'بيتحفظ…' : 'احفظ الصورة'}</button>
              <button type="button" onClick={() => { setPending(null); setError(''); }} disabled={busy} className="btn-ghost !px-3 !py-1 text-xs">إلغاء</button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => inputRef.current?.click()} disabled={busy} className="btn-ghost !px-3 !py-1 text-xs">{busy ? 'بيجهّز الصورة…' : current ? 'تغيير الصورة' : 'رفع صورة'}</button>
              {current && <button type="button" onClick={remove} disabled={busy} className="btn-ghost !px-3 !py-1 text-xs text-coral-dark">شيل الصورة</button>}
            </>
          )}
        </div>
        {error && <p className="text-xs text-coral-dark font-semibold mt-2" role="alert">{error}</p>}
      </div>
    </div>
  );
}
