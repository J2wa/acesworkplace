'use client';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

export default function Preview({
  source,
  onReady,
}: {
  source: File | string;
  onReady?: () => void;
}) {
  const sourceKey =
    typeof source === 'string'
      ? `url:${source}`
      : `file:${source.name}:${source.size}:${source.lastModified}`;
  return <PreviewContent key={sourceKey} source={source} onReady={onReady} />;
}

function PreviewContent({
  source,
  onReady,
}: {
  source: File | string;
  onReady?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy>(),
    [page, setPage] = useState(1),
    [error, setError] = useState(false),
    [zoom, setZoom] = useState(false);
  const callback = useRef(onReady);
  useEffect(() => {
    callback.current = onReady;
  }, [onReady]);
  useEffect(() => {
    let stopped = false;
    let dispose = () => {};
    async function load() {
      const pdf = await import('pdfjs-dist');
      if (stopped) return;
      pdf.GlobalWorkerOptions.workerSrc = '/qa-worker';
      const input =
        typeof source === 'string' ? { url: source } : { data: await source.arrayBuffer() };
      if (stopped) return;
      const task = pdf.getDocument({ ...input, isEvalSupported: false, enableXfa: false });
      dispose = () => {
        void task.destroy();
      };
      const loaded = await task.promise;
      if (!stopped) setDoc(loaded);
    }
    load().catch(() => {
      if (!stopped) setError(true);
    });
    return () => {
      stopped = true;
      dispose();
    };
  }, [source]);
  useEffect(() => {
    if (!doc) return;
    let stopped = false,
      cancel = () => {};
    doc
      .getPage(page)
      .then(async (p) => {
        const el = canvas.current;
        if (!el || stopped) return;
        const base = p.getViewport({ scale: 1 }),
          viewport = p.getViewport({ scale: Math.min(1600 / base.width, 2300 / base.height) });
        el.width = viewport.width;
        el.height = viewport.height;
        const render = p.render({ canvas: el, viewport });
        cancel = () => render.cancel();
        await render.promise;
        if (!stopped) callback.current?.();
      })
      .catch(() => {
        if (!stopped) setError(true);
      });
    return () => {
      stopped = true;
      cancel();
    };
  }, [doc, page]);
  if (error)
    return (
      <p role="alert" className="qr-error">
        Unable to preview this PDF. Check the file or try another browser.
      </p>
    );
  return (
    <div>
      <div className="qr-pdf-bar">
        <div className="qr-pdf-pager">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="qr-pdf-page" aria-live="polite">
            {doc ? `Page ${page} of ${doc.numPages}` : 'Loading PDF…'}
          </span>
          <button
            type="button"
            disabled={!doc || page >= doc.numPages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </button>
        </div>
        <button type="button" onClick={() => setZoom(!zoom)}>
          {zoom ? 'Fit width' : 'Zoom in'}
        </button>
      </div>
      <div className="qr-pages" tabIndex={0} aria-label="PDF preview viewport">
        <canvas
          ref={canvas}
          role="img"
          aria-label={'PDF page ' + page}
          style={{ width: zoom ? '200%' : '100%', maxWidth: 'none' }}
        />
      </div>
    </div>
  );
}
