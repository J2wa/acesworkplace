'use client';
import { useEffect, useId, useRef, useState } from 'react';
import {
  FileText,
  Upload,
  Eye,
  EyeOff,
  ExternalLink,
  Download,
  Trash2,
  X,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { format, type Row } from './shared';

export type GuidelineMeta = {
  filename: string;
  size_bytes: number;
  uploaded_at: number;
  uploaded_by_name?: string | null;
};

const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['application/pdf', 'application/x-pdf', 'application/octet-stream']);

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function guidelineUrl(projectId: string, uploadedAt: number, download = false): string {
  const params = new URLSearchParams({
    project: projectId,
    action: 'guideline',
    v: String(uploadedAt),
  });
  if (download) params.set('download', '1');
  return '/api/zone?' + params.toString();
}

export function GuidelinePdfViewer({
  projectId,
  guideline,
  defaultOpen = false,
  compact = false,
}: {
  projectId: string;
  guideline: GuidelineMeta;
  defaultOpen?: boolean;
  compact?: boolean;
}) {
  const [previewOpen, setPreviewOpen] = useState(defaultOpen);
  const frameId = useId();

  const inlineUrl = guidelineUrl(projectId, guideline.uploaded_at, false);
  const downloadUrl = guidelineUrl(projectId, guideline.uploaded_at, true);

  return (
    <div className={`z-pdf-viewer${compact ? ' z-pdf-viewer--compact' : ''}`}>
      <div className="z-pdf-bar">
        <div className="z-pdf-meta">
          <span className="z-pdf-icon" aria-hidden="true">
            <FileText size={18} />
          </span>
          <div className="z-pdf-info">
            <strong className="z-pdf-name" title={guideline.filename}>
              {guideline.filename}
            </strong>
            <small>
              {formatBytes(guideline.size_bytes)} · Updated {format(guideline.uploaded_at)}
              {guideline.uploaded_by_name ? ` by ${guideline.uploaded_by_name}` : ''}
            </small>
          </div>
        </div>
        <div className="z-pdf-actions">
          <button
            type="button"
            className="z-btn-subtle"
            aria-expanded={previewOpen}
            aria-controls={frameId}
            onClick={() => setPreviewOpen((v) => !v)}
          >
            {previewOpen ? <EyeOff size={14} /> : <Eye size={14} />}
            {previewOpen ? 'Hide preview' : 'Preview PDF'}
          </button>
          <a
            className="z-link-pill"
            href={inlineUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <ExternalLink size={13} />
            Open in new tab
          </a>
          <a className="z-link-pill" href={downloadUrl}>
            <Download size={13} />
            Download
          </a>
        </div>
      </div>
      {previewOpen && (
        <div id={frameId} className="z-pdf-frame-wrap">
          <iframe
            className="z-pdf-preview"
            src={inlineUrl}
            title={`Guideline PDF: ${guideline.filename}`}
          />
        </div>
      )}
    </div>
  );
}

export function ProjectGuidelineUpload({
  projectId,
  guideline,
  save,
  refresh,
}: {
  projectId: string;
  guideline: GuidelineMeta | null | undefined;
  save: (action: string, payload: Row, scope?: string) => Promise<boolean>;
  refresh: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const objectUrlRef = useRef<string>('');
  const draftFrameId = useId();
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [stagedUrl, setStagedUrl] = useState<string>('');
  const [stagedPreviewOpen, setStagedPreviewOpen] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [justUploaded, setJustUploaded] = useState(false);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = '';
      }
    };
  }, []);

  function clearStaged() {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = '';
    }
    setStagedFile(null);
    setStagedUrl('');
    setStagedPreviewOpen(true);
    if (inputRef.current) inputRef.current.value = '';
  }

  function selectFile(file: File | null | undefined) {
    setError('');
    setStatus('');
    setConfirmRemove(false);
    if (!file) return;
    const isPdfName = /\.pdf$/i.test(file.name);
    const mime = (file.type || '').trim().toLowerCase();
    const isPdfMime = !mime || ALLOWED_TYPES.has(mime);
    if (!isPdfName || !isPdfMime) {
      clearStaged();
      setError('Choose a valid PDF document (.pdf).');
      return;
    }
    if (file.size <= 0) {
      clearStaged();
      setError('The selected PDF file is empty.');
      return;
    }
    if (file.size > MAX_BYTES) {
      clearStaged();
      setError('Upload a PDF file of 4 MB or less.');
      return;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    objectUrlRef.current = nextUrl;
    setStagedFile(file);
    setStagedUrl(nextUrl);
    setStagedPreviewOpen(true);
  }

  async function handleUpload() {
    if (!stagedFile || uploading) return;
    setUploading(true);
    setError('');
    setStatus('');
    try {
      const form = new FormData();
      form.append('file', stagedFile);
      const response = await fetch(
        '/api/zone?' + new URLSearchParams({ project: projectId, action: 'guideline' }),
        { method: 'POST', body: form },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Unable to upload guideline PDF.');
      }
      clearStaged();
      setJustUploaded(true);
      setStatus('Guideline PDF uploaded.');
      refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function handleRemove() {
    if (removing) return;
    setRemoving(true);
    setError('');
    setStatus('');
    try {
      const ok = await save('guideline_remove', {});
      if (ok) {
        setConfirmRemove(false);
        setJustUploaded(false);
        setStatus('Guideline PDF removed.');
      }
    } finally {
      setRemoving(false);
    }
  }

  const busy = uploading || removing;

  return (
    <article className="z-card z-pdf-card">
      <div className="z-card-head">
        <h2>Project guideline PDF</h2>
        <p className="z-sub">
          Upload a PDF guideline for this project. Team members can preview and download it from
          Overview and Resources.
        </p>
      </div>

      {guideline && (
        <div className="z-pdf-current">
          <GuidelinePdfViewer
            key={`${guideline.uploaded_at}-${justUploaded}`}
            projectId={projectId}
            guideline={guideline}
            defaultOpen={justUploaded}
          />
          <div className="z-pdf-manage-row">
            {confirmRemove ? (
              <div className="z-pdf-confirm" role="alertdialog" aria-label="Confirm removing guideline PDF">
                <span>Remove this guideline PDF?</span>
                <button
                  type="button"
                  className="z-btn-danger"
                  disabled={busy}
                  onClick={() => void handleRemove()}
                >
                  {removing ? 'Removing…' : 'Confirm remove'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmRemove(false)}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="z-btn-ghost z-pdf-remove-btn"
                disabled={busy}
                onClick={() => {
                  setError('');
                  setStatus('');
                  setConfirmRemove(true);
                }}
              >
                <Trash2 size={14} />
                Remove PDF
              </button>
            )}
          </div>
        </div>
      )}

      <div
        className={`z-pdf-dropzone${dragging ? ' is-dragging' : ''}`}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          selectFile(e.dataTransfer.files?.[0]);
        }}
      >
        <input
          ref={inputRef}
          className="sr-only"
          type="file"
          id={`guideline-upload-${projectId}`}
          accept="application/pdf,.pdf"
          disabled={busy}
          onChange={(e) => selectFile(e.target.files?.[0])}
        />
        <div className="z-pdf-dropzone-inner">
          <span className="z-pdf-drop-icon" aria-hidden="true">
            <Upload size={20} />
          </span>
          <div>
            <strong>
              {guideline ? 'Drop a replacement PDF here, or ' : 'Drop a guideline PDF here, or '}
              <label
                htmlFor={`guideline-upload-${projectId}`}
                className="z-pdf-browse-link"
              >
                choose a file
              </label>
            </strong>
            <small>PDF format only · up to 4 MB</small>
          </div>
        </div>
      </div>

      {stagedFile && stagedUrl && (
        <div className="z-pdf-staged">
          <div className="z-pdf-bar">
            <div className="z-pdf-meta">
              <span className="z-pdf-icon" aria-hidden="true">
                <FileText size={18} />
              </span>
              <div className="z-pdf-info">
                <strong className="z-pdf-name" title={stagedFile.name}>
                  {stagedFile.name}
                </strong>
                <small>
                  {formatBytes(stagedFile.size)} ·{' '}
                  <span className="z-mini-tag is-amber">
                    Previewing selected file — not uploaded yet
                  </span>
                </small>
              </div>
            </div>
            <div className="z-pdf-actions">
              <button
                type="button"
                className="z-btn-subtle"
                aria-expanded={stagedPreviewOpen}
                aria-controls={draftFrameId}
                onClick={() => setStagedPreviewOpen((v) => !v)}
              >
                {stagedPreviewOpen ? <EyeOff size={14} /> : <Eye size={14} />}
                {stagedPreviewOpen ? 'Hide preview' : 'Preview PDF'}
              </button>
              <button
                type="button"
                className="z-primary"
                disabled={busy}
                onClick={() => void handleUpload()}
              >
                <Upload size={14} />
                {uploading ? 'Uploading…' : guideline ? 'Replace PDF' : 'Upload PDF'}
              </button>
              <button type="button" disabled={busy} onClick={clearStaged}>
                <X size={14} />
                Cancel
              </button>
            </div>
          </div>
          {stagedPreviewOpen && (
            <div id={draftFrameId} className="z-pdf-frame-wrap">
              <iframe
                className="z-pdf-preview"
                src={stagedUrl}
                title={`Preview selected PDF: ${stagedFile.name}`}
              />
            </div>
          )}
        </div>
      )}

      {error && (
        <p className="z-error-text z-pdf-feedback" role="alert">
          <AlertCircle size={14} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
      {status && (
        <p className="z-pdf-feedback z-pdf-feedback--ok" role="status">
          <CheckCircle2 size={14} aria-hidden="true" />
          <span>{status}</span>
        </p>
      )}
    </article>
  );
}
