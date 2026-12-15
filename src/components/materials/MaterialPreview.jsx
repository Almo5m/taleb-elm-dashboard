import { useEffect, useRef, useState } from 'react';
import { downloadHtml } from '../../lib/materialsApi';
import { materialErrorText } from '../../lib/materials';

// معاينة الملف زي ما التطبيق هيعرضه: iframe معزول (allow-scripts بس، من غير allow-same-origin) على /material-preview.html
// وهي اللي بتحقن الـCSP. أي مورد خارجي هيبان مكسور وده المقصود.
export default function MaterialPreview({ material, onClose }) {
  const frameRef = useRef(null);
  const [content, setContent] = useState({ loading: true, text: null, error: null });
  const [frameReady, setFrameReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    downloadHtml(material.storage_path).then(({ text, error }) => {
      if (!cancelled) setContent({ loading: false, text, error });
    });
    return () => { cancelled = true; };
  }, [material.storage_path]);

  useEffect(() => {
    const onMessage = (e) => {
      if (e.source === frameRef.current?.contentWindow && e.data?.type === 'material-preview-ready') setFrameReady(true);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    // الـiframe من أصل opaque فالوجهة '*' لازمة؛ المحتوى بيروح لصفحتنا بس
    if (frameReady && content.text !== null) frameRef.current.contentWindow.postMessage({ type: 'material-html', html: content.text }, '*');
  }, [frameReady, content.text]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-ink/60 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`معاينة ${material.title}`}>
      <div className="card w-full max-w-4xl h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 p-3 border-b border-surface-line">
          <div className="min-w-0">
            <p className="font-messiri font-bold truncate">{material.title}</p>
            <p className="text-[11px] text-muted">المعاينة معزولة زي التطبيق: أي صورة أو ستايل أو خط خارجي هيبان مكسور.</p>
          </div>
          <button onClick={onClose} className="btn-ghost !px-3 !py-1.5 text-sm shrink-0">إغلاق</button>
        </div>
        <div className="flex-1 min-h-0 bg-white relative">
          {content.loading && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted">جارِ تحميل الملف...</p>}
          {content.error && (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-coral-dark font-semibold p-6 text-center" role="alert">
              {materialErrorText(content.error) || 'تعذّر تحميل الملف للمعاينة'}
            </p>
          )}
          <iframe
            ref={frameRef}
            title={`معاينة ${material.title}`}
            src="/material-preview.html"
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            className="w-full h-full border-0"
          />
        </div>
      </div>
    </div>
  );
}
