import { useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Loading } from './ui';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

/** Draws the pages of a PDF in the page itself; the file never opens in a browser plug-in. */
export function PdfView({ url }: { url: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [pages, setPages] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const host = box.current!;
    host.innerHTML = '';
    setState('loading');
    const task = pdfjs.getDocument({ url, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdfjs/standard_fonts/', withCredentials: true });
    (async () => {
      try {
        const doc = await task.promise;
        if (cancelled) return;
        setPages(doc.numPages);
        const width = Math.min(host.clientWidth || 760, 860);
        for (let i = 1; i <= Math.min(doc.numPages, 30); i++) {
          const page = await doc.getPage(i);
          if (cancelled) return;
          const base = page.getViewport({ scale: 1 });
          const scale = width / base.width;
          const vp = page.getViewport({ scale: scale * window.devicePixelRatio });
          const canvas = document.createElement('canvas');
          canvas.width = vp.width;
          canvas.height = vp.height;
          canvas.style.width = `${width}px`;
          canvas.style.height = `${(vp.height / vp.width) * width}px`;
          canvas.className = 'pdf-page';
          host.appendChild(canvas);
          await page.render({ canvas, viewport: vp }).promise;
          if (i === 1) setState('ready');
        }
      } catch {
        if (!cancelled) setState('error');
      }
    })();
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [url]);
  return (
    <div className="pdf-wrap">
      {state === 'loading' ? <Loading text="PDF を表示しています…" /> : null}
      {state === 'error' ? <div className="error-box">PDF を表示できませんでした。ダウンロードして確認してください。</div> : null}
      <div ref={box} className="pdf-pages" aria-label={`PDF（${pages} ページ）`} />
    </div>
  );
}
