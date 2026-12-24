import { z } from 'zod';
import { audit, fail, one, stmt } from './auth';
import { getClient } from './database';

export const PROFILE_PAYROLL_ENHANCEMENT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS user_profiles (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    preferred_name TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    emergency_contact_name TEXT NOT NULL DEFAULT '',
    emergency_contact_phone TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    photo_mime TEXT,
    photo_base64 TEXT,
    photo_updated_at INTEGER,
    updated_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS payout_profile_details (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_number TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS payment_invoice_metadata (
    invoice_id TEXT PRIMARY KEY NOT NULL REFERENCES payment_invoices(id),
    project_id TEXT,
    project_name TEXT NOT NULL DEFAULT '',
    pay_basis TEXT NOT NULL DEFAULT '',
    period_type TEXT NOT NULL DEFAULT 'custom' CHECK(period_type IN ('weekly','monthly','custom')),
    period_from TEXT NOT NULL DEFAULT '',
    period_to TEXT NOT NULL DEFAULT '',
    period_label TEXT NOT NULL DEFAULT '',
    subtotal_cents INTEGER NOT NULL DEFAULT 0,
    adjustment_cents INTEGER NOT NULL DEFAULT 0,
    adjustment_reason TEXT NOT NULL DEFAULT '',
    payout_bank_name TEXT NOT NULL DEFAULT '',
    payout_account_name TEXT NOT NULL DEFAULT '',
    payout_account_number_masked TEXT NOT NULL DEFAULT '',
    paid_by_name TEXT NOT NULL DEFAULT '',
    paid_by_email TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS payment_invoice_emails (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL UNIQUE REFERENCES payment_invoices(id),
    recipient_email TEXT NOT NULL,
    recipient_name TEXT NOT NULL,
    subject TEXT NOT NULL,
    body_text TEXT NOT NULL,
    body_html TEXT NOT NULL,
    include_proof INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sent','mock_sent','failed')),
    delivery_channel TEXT NOT NULL DEFAULT 'mock_outbox',
    provider_id TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    sent_by TEXT NOT NULL REFERENCES users(id),
    sent_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_payment_invoice_emails_state ON payment_invoice_emails(state, updated_at DESC)`,
];

let ready: Promise<unknown> | undefined;

export function ensureProfilePayrollSchema(): Promise<unknown> {
  return (ready ??= getClient()
    .batch(PROFILE_PAYROLL_ENHANCEMENT_SCHEMA, 'write')
    .catch((error) => {
      ready = undefined;
      throw error;
    }));
}

export function resetProfilePayrollSchemaCacheForTest(): void {
  ready = undefined;
}

export type PayoutFieldKey = 'bank_name' | 'account_name' | 'account_number' | 'qr_image';

export type ProfileCompletionChecklistItem = {
  key: PayoutFieldKey;
  label: string;
  complete: boolean;
  required: true;
};

export type ProfileCompletion = {
  complete: boolean;
  status: 'complete' | 'incomplete';
  requiredCount: 4;
  completedCount: number;
  missingFields: PayoutFieldKey[];
  missingLabels: string[];
  checklist: ProfileCompletionChecklistItem[];
};

export function computeProfileCompletion(
  payout:
    | {
        bank_name?: unknown;
        account_name?: unknown;
        account_number?: unknown;
        qr_image?: unknown;
      }
    | null
    | undefined,
): ProfileCompletion {
  const bankName = typeof payout?.bank_name === 'string' ? payout.bank_name.trim() : '';
  const accountName = typeof payout?.account_name === 'string' ? payout.account_name.trim() : '';
  const accountNumber =
    typeof payout?.account_number === 'string' ? payout.account_number.trim() : '';
  const qrImage = typeof payout?.qr_image === 'string' ? payout.qr_image.trim() : '';

  const checklist: ProfileCompletionChecklistItem[] = [
    { key: 'bank_name', label: 'Bank Name', complete: bankName.length > 0, required: true },
    { key: 'account_name', label: 'Account Name', complete: accountName.length > 0, required: true },
    {
      key: 'account_number',
      label: 'Account Number',
      complete: accountNumber.length >= 4,
      required: true,
    },
    {
      key: 'qr_image',
      label: 'Payment QR Code',
      complete: qrImage.startsWith('data:image/'),
      required: true,
    },
  ];

  const missing = checklist.filter((item) => !item.complete);
  const completedCount = checklist.length - missing.length;
  const complete = missing.length === 0;
  return {
    complete,
    status: complete ? 'complete' : 'incomplete',
    requiredCount: 4,
    completedCount,
    missingFields: missing.map((item) => item.key),
    missingLabels: missing.map((item) => item.label),
    checklist,
  };
}

export function maskAccountNumber(raw: string): string {
  const compact = String(raw ?? '').replace(/\s+/g, '');
  if (compact.length < 4) return '';
  return `•••• ${compact.slice(-4)}`;
}

export function profilePhotoUrl(
  userId: string,
  photoUpdatedAt: unknown,
  legacyPhoto?: unknown,
): string | null {
  const ts = Number(photoUpdatedAt);
  if (photoUpdatedAt != null && photoUpdatedAt !== '' && Number.isFinite(ts) && ts > 0) {
    return `/api/profile/photo/${encodeURIComponent(userId)}?v=${Math.trunc(ts)}`;
  }
  if (typeof legacyPhoto === 'string' && legacyPhoto.trim().length > 0) {
    return legacyPhoto.trim();
  }
  return null;
}

const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

export async function validateProfileImageFile(
  file: FormDataEntryValue | null,
): Promise<{ mime: 'image/png' | 'image/jpeg' | 'image/webp'; base64: string }> {
  if (!(file instanceof File) || !file.size) {
    return fail('Choose a PNG, JPEG, or WebP image.');
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return fail('Choose an image of 2 MB or less.', 413);
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const isPng =
    bytes.length >= 24 &&
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
    bytes.toString('ascii', 12, 16) === 'IHDR' &&
    bytes.toString('ascii', bytes.length - 8, bytes.length - 4) === 'IEND';
  const isJpeg =
    bytes.length > 4 &&
    bytes.readUInt16BE(0) === 0xffd8 &&
    bytes[2] === 0xff &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  const isWebp =
    bytes.length >= 12 &&
    bytes.toString('ascii', 0, 4) === 'RIFF' &&
    bytes.toString('ascii', 8, 12) === 'WEBP';

  if (!isPng && !isJpeg && !isWebp) {
    return fail('Choose a PNG, JPEG, or WebP image.');
  }
  const mime: 'image/png' | 'image/jpeg' | 'image/webp' = isPng
    ? 'image/png'
    : isJpeg
      ? 'image/jpeg'
      : 'image/webp';
  return { mime, base64: bytes.toString('base64') };
}

const personalSchema = z
  .object({
    preferred_name: z.string().trim().max(100).default(''),
    phone: z.string().trim().max(40).default(''),
    address: z.string().trim().max(300).default(''),
    emergency_contact_name: z.string().trim().max(120).default(''),
    emergency_contact_phone: z.string().trim().max(40).default(''),
    bio: z.string().trim().max(500).default(''),
  })
  .strict();

type ProfileActor = { id: string; role: string; name?: string; email?: string };

async function existingTables(): Promise<Set<string>> {
  const res = await getClient().execute(
    `SELECT name FROM sqlite_master WHERE type='table' AND name IN (
      'user_profiles','wz_staff','wz_roles','wz_links','deleted_records',
      'payout_profiles','payout_profile_details','contract_templates',
      'contract_assignments','contract_signatures'
    )`,
  );
  return new Set(res.rows.map((r) => String(r.name)));
}

const replyPrivate = (data: unknown) =>
  Response.json(data, { headers: { 'Cache-Control': 'private, no-store' } });

export async function getProfilePayload(user: ProfileActor, opts?: { readOnly?: boolean }) {
  if (!opts?.readOnly) {
    await ensureProfilePayrollSchema();
  }
  const client = getClient();
  const tables = await existingTables();

  const userRow = (
    await client.execute({
      sql: 'SELECT id, name, email, role, active, created_at FROM users WHERE id=? LIMIT 1',
      args: [user.id],
    })
  ).rows[0];
  if (!userRow) fail('Account unavailable.', 404);

  const personalRow = tables.has('user_profiles')
    ? (
        await client.execute({
          sql: `SELECT preferred_name, phone, address, emergency_contact_name, emergency_contact_phone, bio, photo_updated_at, updated_at
                FROM user_profiles WHERE user_id=? LIMIT 1`,
          args: [user.id],
        })
      ).rows[0]
    : undefined;

  const staffRow = tables.has('wz_staff')
    ? (
        await client.execute({
          sql: `SELECT code, department, position, employment, start, availability, skills, languages, photo
                FROM wz_staff WHERE user_id=? LIMIT 1`,
          args: [user.id],
        })
      ).rows[0]
    : undefined;

  const payoutBase = tables.has('payout_profiles')
    ? (
        await client.execute({
          sql: 'SELECT bank_name, account_name, qr_image FROM payout_profiles WHERE user_id=? LIMIT 1',
          args: [user.id],
        })
      ).rows[0]
    : undefined;

  const payoutDetail = tables.has('payout_profile_details')
    ? (
        await client.execute({
          sql: 'SELECT account_number, updated_at FROM payout_profile_details WHERE user_id=? LIMIT 1',
          args: [user.id],
        })
      ).rows[0]
    : undefined;

  const payout =
    payoutBase || payoutDetail
      ? {
          bank_name: String(payoutBase?.bank_name ?? ''),
          account_name: String(payoutBase?.account_name ?? ''),
          account_number: String(payoutDetail?.account_number ?? ''),
          qr_image: String(payoutBase?.qr_image ?? ''),
        }
      : null;

  const completion = computeProfileCompletion(payout);

  const roleJoin = tables.has('wz_roles')
    ? 'LEFT JOIN wz_roles r ON r.project_id = pa.project_id AND r.user_id = pa.user_id'
    : '';
  const roleSelect = tables.has('wz_roles') ? `COALESCE(r.role, 'Contributor')` : `'Contributor'`;
  const linkedSelect = tables.has('wz_links')
    ? `EXISTS(SELECT 1 FROM wz_links wl WHERE wl.project_id = p.id)`
    : '0';
  const deletedFilter = tables.has('deleted_records')
    ? `AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='projects' AND d.entity_id=p.id)`
    : '';

  const projRows = (
    await client.execute({
      sql: `SELECT p.id, p.name, p.description, p.status, p.pay_basis, p.rate_cents, p.color,
                   ${roleSelect} AS project_role,
                   ${linkedSelect} AS is_leads_linked
            FROM project_assignments pa
            JOIN projects p ON p.id = pa.project_id
            ${roleJoin}
            WHERE pa.user_id = ? ${deletedFilter}
            ORDER BY p.status = 'active' DESC, p.name ASC`,
      args: [user.id],
    })
  ).rows;

  const accountRows = (
    await client.execute({
      sql: `SELECT a.id, a.project_id, a.name, a.active
            FROM account_assignments aa
            JOIN accounts a ON a.id = aa.account_id
            WHERE aa.user_id = ?
            ORDER BY a.name ASC`,
      args: [user.id],
    })
  ).rows;

  const accountsByProject = new Map<string, Array<{ id: string; name: string; active: boolean }>>();
  for (const a of accountRows) {
    const pid = String(a.project_id);
    const list = accountsByProject.get(pid) ?? [];
    list.push({ id: String(a.id), name: String(a.name), active: Number(a.active) === 1 });
    accountsByProject.set(pid, list);
  }

  let totalContracts = 0;
  let signedContracts = 0;
  if (tables.has('contract_templates') && tables.has('contract_assignments') && tables.has('contract_signatures')) {
    const cRes = (
      await client.execute({
        sql: `SELECT COUNT(*) AS total,
                     SUM(CASE WHEN s.signed_at IS NOT NULL THEN 1 ELSE 0 END) AS signed
              FROM contract_assignments a
              LEFT JOIN contract_signatures s ON s.assignment_id = a.id
              WHERE a.user_id = ?`,
        args: [user.id],
      })
    ).rows[0];
    totalContracts = Number(cRes?.total ?? 0);
    signedContracts = Number(cRes?.signed ?? 0);
  }

  const photo = profilePhotoUrl(
    user.id,
    personalRow?.photo_updated_at ?? null,
    staffRow?.photo ?? null,
  );

  return replyPrivate({
    user: {
      id: String(userRow.id),
      name: String(userRow.name),
      email: String(userRow.email),
      role: String(userRow.role),
      active: Number(userRow.active) === 1,
      created_at: Number(userRow.created_at),
      photo,
      has_uploaded_photo: Boolean(personalRow?.photo_updated_at),
    },
    staff: {
      code: String(staffRow?.code ?? ''),
      department: String(staffRow?.department ?? ''),
      position: String(staffRow?.position ?? ''),
      employment: String(staffRow?.employment ?? ''),
      start: String(staffRow?.start ?? ''),
      availability: String(staffRow?.availability ?? ''),
      skills: String(staffRow?.skills ?? ''),
      languages: String(staffRow?.languages ?? ''),
    },
    personal: {
      preferred_name: String(personalRow?.preferred_name ?? ''),
      phone: String(personalRow?.phone ?? ''),
      address: String(personalRow?.address ?? ''),
      emergency_contact_name: String(personalRow?.emergency_contact_name ?? ''),
      emergency_contact_phone: String(personalRow?.emergency_contact_phone ?? ''),
      bio: String(personalRow?.bio ?? ''),
      updated_at: Number(personalRow?.updated_at ?? 0),
    },
    payout: payoutBase
      ? {
          bank_name: String(payoutBase.bank_name),
          account_name: String(payoutBase.account_name),
          account_number: String(payoutDetail?.account_number ?? ''),
          qr_image: String(payoutBase.qr_image),
        }
      : payoutDetail?.account_number
        ? {
            bank_name: '',
            account_name: '',
            account_number: String(payoutDetail.account_number),
            qr_image: '',
          }
        : null,
    completion,
    assigned_projects: projRows.map((p) => {
      const pid = String(p.id);
      const isLinked = Number(p.is_leads_linked) === 1;
      return {
        id: pid,
        name: String(p.name),
        description: String(p.description ?? ''),
        status: String(p.status),
        pay_basis: String(p.pay_basis ?? 'WORKING_HOUR'),
        rate_cents: Number(p.rate_cents ?? 0),
        color: String(p.color ?? '#2563eb'),
        project_role: String(p.project_role ?? 'Contributor'),
        access_status: 'active',
        is_leads_linked: isLinked,
        project_source: isLinked ? 'leads_linked' : 'direct',
        accounts: accountsByProject.get(pid) ?? [],
      };
    }),
    contracts_summary: {
      total: totalContracts,
      signed: signedContracts,
      pending: Math.max(0, totalContracts - signedContracts),
    },
  });
}

export async function updatePersonalProfile(user: ProfileActor, rawInput: unknown) {
  const input = personalSchema.parse(rawInput);
  await ensureProfilePayrollSchema();
  const before = await one(
    `SELECT preferred_name, phone, address, emergency_contact_name, emergency_contact_phone, bio
     FROM user_profiles WHERE user_id=?`,
    user.id,
  );
  const now = Date.now();
  await getClient().batch(
    [
      stmt(
        `INSERT INTO user_profiles(
          user_id, preferred_name, phone, address, emergency_contact_name, emergency_contact_phone, bio, updated_at
        ) VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET
          preferred_name=excluded.preferred_name,
          phone=excluded.phone,
          address=excluded.address,
          emergency_contact_name=excluded.emergency_contact_name,
          emergency_contact_phone=excluded.emergency_contact_phone,
          bio=excluded.bio,
          updated_at=excluded.updated_at`,
        user.id,
        input.preferred_name,
        input.phone,
        input.address,
        input.emergency_contact_name,
        input.emergency_contact_phone,
        input.bio,
        now,
      ),
      audit(user, 'user_profiles', user.id, 'updated', before, input),
    ],
    'write',
  );
  return { saved: true, personal: { ...input, updated_at: now } };
}

export async function uploadProfilePhoto(req: Request, user: ProfileActor) {
  if (Number(req.headers.get('content-length')) > MAX_PHOTO_BYTES + 8192) {
    fail('Choose an image of 2 MB or less.', 413);
  }
  const form = await req.formData();
  const { mime, base64 } = await validateProfileImageFile(form.get('photo'));
  await ensureProfilePayrollSchema();
  const now = Date.now();
  await getClient().batch(
    [
      stmt(
        `INSERT INTO user_profiles(user_id, photo_mime, photo_base64, photo_updated_at, updated_at)
         VALUES(?,?,?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET
           photo_mime=excluded.photo_mime,
           photo_base64=excluded.photo_base64,
           photo_updated_at=excluded.photo_updated_at,
           updated_at=excluded.updated_at`,
        user.id,
        mime,
        base64,
        now,
        now,
      ),
      audit(user, 'user_profiles', user.id, 'photo_updated', null, { mime, size_bytes: Math.floor((base64.length * 3) / 4) }),
    ],
    'write',
  );
  return {
    saved: true,
    photo: profilePhotoUrl(user.id, now),
    photo_updated_at: now,
  };
}

export async function removeProfilePhoto(user: ProfileActor) {
  await ensureProfilePayrollSchema();
  const now = Date.now();
  const tables = await existingTables();
  const batch = [
    stmt(
      `INSERT INTO user_profiles(user_id, photo_mime, photo_base64, photo_updated_at, updated_at)
       VALUES(?, NULL, NULL, NULL, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         photo_mime=NULL,
         photo_base64=NULL,
         photo_updated_at=NULL,
         updated_at=excluded.updated_at`,
      user.id,
      now,
    ),
    audit(user, 'user_profiles', user.id, 'photo_removed', null, { removed: true }),
  ];
  if (tables.has('wz_staff')) {
    batch.push(stmt('UPDATE wz_staff SET photo=NULL WHERE user_id=?', user.id));
  }
  await getClient().batch(batch, 'write');
  return { saved: true, photo: null };
}

export async function serveProfilePhoto(user: ProfileActor, targetUserId: string) {
  const cleanId = targetUserId.trim();
  if (!cleanId || cleanId.length > 100) fail('Photo not found.', 404);
  const tables = await existingTables();
  if (!tables.has('user_profiles')) fail('Photo not found.', 404);

  if (user.role !== 'ADMIN' && cleanId !== user.id) {
    const deletedClause = tables.has('deleted_records')
      ? `AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=users.id)`
      : '';
    const allowed = await one(
      `SELECT 1 FROM users WHERE id=? AND active=1 ${deletedClause} LIMIT 1`,
      cleanId,
    );
    if (!allowed) fail('Photo not found.', 404);
  }

  const row = await one(
    'SELECT photo_mime, photo_base64 FROM user_profiles WHERE user_id=? LIMIT 1',
    cleanId,
  );
  if (!row?.photo_mime || !row?.photo_base64) fail('Photo not found.', 404);

  const bytes = Buffer.from(String(row.photo_base64), 'base64');
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': String(row.photo_mime),
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}

export function genericPreviewProfile() {
  return {
    user: {
      id: 'preview-synthetic-employee',
      name: 'Sample Employee (Synthetic)',
      email: 'employee.preview@synthetic.local',
      role: 'EMPLOYEE',
      active: true,
      created_at: Date.now() - 86_400_000 * 30,
      photo: null,
      has_uploaded_photo: false,
    },
    staff: {
      code: 'SYN-001',
      department: 'Operations',
      position: 'Annotator',
      employment: 'Contractor',
      start: '',
      availability: 'Available',
      skills: '',
      languages: 'English',
    },
    personal: {
      preferred_name: 'Sample',
      phone: '',
      address: '',
      emergency_contact_name: '',
      emergency_contact_phone: '',
      bio: 'Synthetic read-only preview profile.',
      updated_at: 0,
    },
    payout: null,
    completion: computeProfileCompletion(null),
    assigned_projects: [
      {
        id: 'syn-proj-audio-01',
        name: 'Sample Audio QA (Synthetic)',
        description: 'Synthetic project used for read-only Employee Preview.',
        status: 'active',
        pay_basis: 'WORKING_HOUR',
        rate_cents: 18500,
        color: '#2563eb',
        project_role: 'Contributor',
        access_status: 'active',
        is_leads_linked: false,
        project_source: 'direct',
        accounts: [{ id: 'syn-acct-01', name: 'sample-account-01', active: true }],
      },
    ],
    contracts_summary: { total: 0, signed: 0, pending: 0 },
  };
}
