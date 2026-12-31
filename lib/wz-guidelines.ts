import { fail } from './auth';
import { getClient } from './database';

export const MAX_GUIDELINE_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/x-pdf',
  'application/octet-stream',
]);

export const PROJECT_GUIDELINE_SQL = `CREATE TABLE IF NOT EXISTS wz_project_guidelines(
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  content BLOB NOT NULL,
  uploaded_by TEXT REFERENCES users(id),
  uploaded_at INTEGER NOT NULL
)`;

let ready: Promise<unknown> | undefined;
export async function ensureProjectGuidelineSchema() {
  await (ready ??= getClient()
    .execute(PROJECT_GUIDELINE_SQL)
    .catch((error) => {
      ready = undefined;
      throw error;
    }));
}

export function sanitizeGuidelineDisplayName(raw: string): string {
  const leaf = raw.replace(/\\/g, '/').split('/').pop() ?? '';
  const cleaned = leaf.replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!cleaned || !/\.pdf$/i.test(cleaned)) {
    fail('Choose a valid PDF document (.pdf).', 400);
  }
  if (cleaned.length <= 150) return cleaned;
  const stem = cleaned.slice(0, -4).slice(0, 146).trim();
  return `${stem || 'project-guideline'}.pdf`;
}

export function sanitizePdfDownloadName(raw: string): string {
  const leaf = raw.replace(/\\/g, '/').split('/').pop() ?? '';
  const safe = leaf.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  if (!safe) return 'project-guideline.pdf';
  const withExt = /\.pdf$/i.test(safe) ? safe : `${safe}.pdf`;
  return withExt.slice(0, 150);
}

export async function readGuidelineUpload(
  req: Request,
): Promise<{ filename: string; bytes: Buffer }> {
  const contentLength = Number(req.headers.get('content-length') ?? 0);
  if (contentLength > MAX_GUIDELINE_BYTES + 32768) {
    fail('Upload a PDF file of 4 MB or less.', 413);
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    fail('Invalid upload request. Submit a PDF using multipart form data.', 400);
  }
  return parsePdf(form);
}

export async function parsePdf(form: FormData) {
  const entry = form.get('file');
  if (!(entry instanceof File) || entry.size <= 0) {
    fail('Choose a PDF file to upload.', 400);
  }
  if (entry.size > MAX_GUIDELINE_BYTES) {
    fail('Upload a PDF file of 4 MB or less.', 413);
  }
  const filename = sanitizeGuidelineDisplayName(entry.name || '');
  const mime = (entry.type || '').trim().toLowerCase();
  if (mime && !ALLOWED_MIME_TYPES.has(mime)) {
    fail('Choose a valid PDF document.', 400);
  }
  const bytes = Buffer.from(await entry.arrayBuffer());
  if (bytes.length > MAX_GUIDELINE_BYTES) {
    fail('Upload a PDF file of 4 MB or less.', 413);
  }
  if (bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') {
    fail('Choose a valid PDF document.', 400);
  }
  return { filename, bytes };
}

export function toPdfUint8Array(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new Error('Invalid PDF content.');
}

export function guidelinePdfResponse(
  bytes: Uint8Array,
  filename: string,
  download: boolean,
): Response {
  const safeName = sanitizePdfDownloadName(filename);
  const body = new Uint8Array(bytes.byteLength);
  body.set(bytes);
  return new Response(body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${safeName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
