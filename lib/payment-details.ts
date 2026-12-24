import { z } from 'zod';
import { audit, fail, one, stmt } from './auth';
import { getClient } from './database';
import { computeProfileCompletion } from './profile';

const schema = [
  `CREATE TABLE IF NOT EXISTS payout_profiles (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_name TEXT NOT NULL, account_name TEXT NOT NULL, qr_image TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS payout_profile_details (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_number TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS payment_proofs (
    invoice_id TEXT PRIMARY KEY NOT NULL REFERENCES payment_invoices(id),
    image TEXT NOT NULL, uploaded_by TEXT NOT NULL REFERENCES users(id), uploaded_at INTEGER NOT NULL)`,
];
let ready: Promise<unknown> | undefined;
function ensureTables() {
  return (ready ??= getClient()
    .batch(schema, 'write')
    .catch((error) => {
      ready = undefined;
      throw error;
    }));
}
const maxBytes = 2 * 1024 * 1024;
const name = z.string().trim().min(1).max(150);
const accountNumberSchema = z
  .string()
  .trim()
  .min(4, 'Account number must be 4 to 64 characters.')
  .max(64, 'Account number must be 4 to 64 characters.')
  .regex(/^[A-Za-z0-9\s-]+$/, 'Account number may only contain letters, numbers, spaces, and hyphens.');
const reply = (data: unknown) =>
  Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
type User = { id: string; role: string; name?: string; email?: string };

async function readForm(req: Request) {
  if (Number(req.headers.get('content-length')) > maxBytes + 8192)
    fail('Choose an image of 2 MB or less.', 413);
  return req.formData();
}

export function validatePaymentImageBuffer(bytes: Buffer): string {
  const png =
    bytes.length >= 24 &&
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND';
  const jpeg =
    bytes.length > 4 &&
    bytes.readUInt16BE(0) === 0xffd8 &&
    bytes[2] === 0xff &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  if (!png && !jpeg) return fail('Choose a PNG or JPEG image.');
  return 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64');
}

export async function validatePaymentImageFile(file: FormDataEntryValue | null): Promise<string> {
  if (!(file instanceof File) || !file.size) return fail('Choose a PNG or JPEG image.');
  if (file.size > maxBytes) return fail('Choose an image of 2 MB or less.', 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  return validatePaymentImageBuffer(bytes);
}

export function parseDataUrlImage(dataUrl: string): { mime: 'image/png' | 'image/jpeg'; ext: 'png' | 'jpg'; bytes: Buffer } | null {
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1] as 'image/png' | 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : 'jpg';
  return { mime, ext, bytes: Buffer.from(match[2], 'base64') };
}

async function readPayoutRow(target: string) {
  const row = await one(
    `SELECT p.bank_name, p.account_name, p.qr_image, COALESCE(d.account_number, '') AS account_number
     FROM payout_profiles p
     LEFT JOIN payout_profile_details d ON d.user_id = p.user_id
     WHERE p.user_id = ?`,
    target,
  );
  if (!row) return null;
  const payout = {
    bank_name: String(row.bank_name),
    account_name: String(row.account_name),
    account_number: String(row.account_number ?? ''),
    qr_image: String(row.qr_image),
  };
  return { ...payout, completion: computeProfileCompletion(payout) };
}

export async function payoutProfile(req: Request, user: User) {
  const target = new URL(req.url).searchParams.get('user') ?? user.id;
  if (target !== user.id && (req.method !== 'GET' || user.role !== 'ADMIN')) {
    fail('You can only manage your own payment details.', 403);
  }
  await ensureTables();
  if (req.method === 'POST') {
    const form = await readForm(req);
    const bank = name.parse(form.get('bank_name')),
      account = name.parse(form.get('account_name'));

    const existingDetail = await one(
      'SELECT account_number FROM payout_profile_details WHERE user_id=?',
      user.id,
    );
    let finalAcctNum = String(existingDetail?.account_number ?? '');
    const hasAccountNumber = form.has('account_number');
    if (hasAccountNumber) {
      const rawAcctNum = String(form.get('account_number') ?? '').trim();
      if (form.get('require_account_number') === '1' && !rawAcctNum) {
        fail('Enter your account number.');
      }
      if (rawAcctNum) {
        finalAcctNum = accountNumberSchema.parse(rawAcctNum);
      } else {
        finalAcctNum = '';
      }
    }

    const qrEntry = form.get('qr');
    const uploadingQr = form.has('qr') && (!(qrEntry instanceof File) || qrEntry.size > 0);
    if (uploadingQr) {
      const image = await validatePaymentImageFile(qrEntry);
      await stmt(
        `INSERT INTO payout_profiles(user_id,bank_name,account_name,qr_image) VALUES(?,?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET bank_name=excluded.bank_name,account_name=excluded.account_name,qr_image=excluded.qr_image`,
        user.id,
        bank,
        account,
        image,
      ).run();
    } else {
      const result = await stmt(
        'UPDATE payout_profiles SET bank_name=?,account_name=? WHERE user_id=?',
        bank,
        account,
        user.id,
      ).run();
      if (!result.rowsAffected) fail('Upload a payment QR code.');
    }

    const now = Date.now();
    if (hasAccountNumber) {
      await stmt(
        `INSERT INTO payout_profile_details(user_id,account_number,updated_at) VALUES(?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET account_number=excluded.account_number,updated_at=excluded.updated_at`,
        user.id,
        finalAcctNum,
        now,
      ).run();
    } else {
      await stmt(
        `INSERT OR IGNORE INTO payout_profile_details(user_id,account_number,updated_at) VALUES(?, '', ?)`,
        user.id,
        now,
      ).run();
    }

    await audit(user, 'payout_profiles', user.id, 'updated', null, {
      bank_name: bank,
      account_name: account,
      has_account_number: Boolean(finalAcctNum),
      has_qr: true,
    }).run();
  }
  return reply(await readPayoutRow(target));
}

export async function paymentProof(req: Request, user: User, invoiceId: string) {
  if (req.method === 'POST' && user.role !== 'ADMIN') fail('Administrator access required.', 403);
  const invoice = await one('SELECT user_id, number FROM payment_invoices WHERE id=?', invoiceId);
  if (!invoice || (user.role !== 'ADMIN' && invoice.user_id !== user.id))
    fail('Invoice not found.', 404);
  await ensureTables();
  if (req.method === 'POST') {
    const image = await validatePaymentImageFile((await readForm(req)).get('proof'));
    await stmt(
      `INSERT INTO payment_proofs(invoice_id,image,uploaded_by,uploaded_at) VALUES(?,?,?,?)
       ON CONFLICT(invoice_id) DO UPDATE SET image=excluded.image,uploaded_by=excluded.uploaded_by,uploaded_at=excluded.uploaded_at`,
      invoiceId,
      image,
      user.id,
      Date.now(),
    ).run();
    return reply({ saved: true });
  }
  const proof = await one(
    'SELECT image, uploaded_at FROM payment_proofs WHERE invoice_id=?',
    invoiceId,
  );
  if (new URL(req.url).searchParams.get('download') === '1') {
    if (!proof?.image) fail('Proof of payment not found.', 404);
    const parsed = parseDataUrlImage(String(proof.image));
    if (!parsed) fail('Proof of payment image could not be read.', 500);
    const safeNumber = String(invoice.number ?? invoiceId).replace(/[^A-Za-z0-9_-]/g, '');
    return new Response(new Uint8Array(parsed.bytes), {
      headers: {
        'Content-Type': parsed.mime,
        'Content-Disposition': `attachment; filename="${safeNumber}-proof.${parsed.ext}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  return reply(proof);
}
