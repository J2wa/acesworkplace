import { z } from 'zod';
import { fail, one, stmt } from './auth';
import { getClient } from './database';

const schema = [
  `CREATE TABLE IF NOT EXISTS payout_profiles (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    bank_name TEXT NOT NULL, account_name TEXT NOT NULL, qr_image TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS payment_proofs (
    invoice_id TEXT PRIMARY KEY NOT NULL REFERENCES payment_invoices(id),
    image TEXT NOT NULL, uploaded_by TEXT NOT NULL REFERENCES users(id), uploaded_at INTEGER NOT NULL)`,
];
let ready: Promise<unknown> | undefined;
function ensureTables() {
  return ready ??= getClient().batch(schema, 'write').catch(error => { ready = undefined; throw error; });
}
const maxBytes = 2 * 1024 * 1024;
const name = z.string().trim().min(1).max(150);
const reply = (data: unknown) => Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
type User = {id: string; role: string};

async function readForm(req: Request) {
  if (Number(req.headers.get('content-length')) > maxBytes + 8192) fail('Choose an image of 2 MB or less.', 413);
  return req.formData();
}
async function paymentImage(file: FormDataEntryValue | null) {
  if (!(file instanceof File) || !file.size) return fail('Choose a PNG or JPEG image.');
  if (file.size > maxBytes) return fail('Choose an image of 2 MB or less.', 413);
  const bytes = Buffer.from(await file.arrayBuffer());
  const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND';
  const jpeg = bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8 && bytes[2] === 0xff &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  if (!png && !jpeg) return fail('Choose a PNG or JPEG image.');
  return 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64');
}

export async function payoutProfile(req: Request, user: User) {
  const target = new URL(req.url).searchParams.get('user') ?? user.id;
  if (target !== user.id && (req.method !== 'GET' || user.role !== 'ADMIN')) {
    fail('You can only manage your own payment details.', 403);
  }
  await ensureTables();
  if (req.method === 'POST') {
    const form = await readForm(req);
    const bank = name.parse(form.get('bank_name')), account = name.parse(form.get('account_name'));
    if (form.has('qr')) {
      const image = await paymentImage(form.get('qr'));
      await stmt(`INSERT INTO payout_profiles(user_id,bank_name,account_name,qr_image) VALUES(?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET bank_name=excluded.bank_name,account_name=excluded.account_name,qr_image=excluded.qr_image`,
        user.id, bank, account, image).run();
    } else {
      const result = await stmt('UPDATE payout_profiles SET bank_name=?,account_name=? WHERE user_id=?', bank, account, user.id).run();
      if (!result.rowsAffected) fail('Upload a payment QR code.');
    }
  }
  return reply(await one('SELECT bank_name,account_name,qr_image FROM payout_profiles WHERE user_id=?', target));
}

export async function paymentProof(req: Request, user: User, invoiceId: string) {
  if (req.method === 'POST' && user.role !== 'ADMIN') fail('Administrator access required.', 403);
  const invoice = await one('SELECT user_id FROM payment_invoices WHERE id=?', invoiceId);
  if (!invoice || (user.role !== 'ADMIN' && invoice.user_id !== user.id)) fail('Invoice not found.', 404);
  await ensureTables();
  if (req.method === 'POST') {
    const image = await paymentImage((await readForm(req)).get('proof'));
    await stmt(`INSERT INTO payment_proofs(invoice_id,image,uploaded_by,uploaded_at) VALUES(?,?,?,?)
      ON CONFLICT(invoice_id) DO UPDATE SET image=excluded.image,uploaded_by=excluded.uploaded_by,uploaded_at=excluded.uploaded_at`,
      invoiceId, image, user.id, Date.now()).run();
    return reply({saved: true});
  }
  return reply(await one('SELECT image,uploaded_at FROM payment_proofs WHERE invoice_id=?', invoiceId));
}
