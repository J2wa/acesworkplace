import { z } from 'zod';
import { audit, config, fail, id, one, stmt } from './auth';
import { getClient } from './database';
import { invoicePdf, type Invoice } from './invoice-pdf';
import { parseDataUrlImage } from './payment-details';
import { invoiceDetail } from './payroll';
import { ensureProfilePayrollSchema } from './profile';
import { PAY_BASES } from './core.mjs';
import type { Row } from './workspace-row';

export const PAID_INVOICE_SUBJECT = 'ACES Intelligence | Payment Confirmation & Invoice';

const sendSchema = z
  .object({
    confirmed: z.literal(true),
  })
  .strict();

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const currencyPhp = (cents: number) =>
  'PHP ' + (cents / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function resolveFromAddress(): string {
  return (
    config('PAYROLL_EMAIL_FROM') ||
    config('INVITATION_FROM') ||
    'ACES Intelligence Payroll <payroll@acesintelligence.xyz>'
  );
}

function resolveReplyTo(): string {
  return config('PAYROLL_REPLY_TO') || 'payroll@acesintelligence.xyz';
}

function resolveLogoUrl(): string {
  const base = config('APP_URL') || 'https://workplace.acesintelligence.xyz';
  try {
    return `${new URL(base).origin}/aces-logo.png`;
  } catch {
    return 'https://workplace.acesintelligence.xyz/aces-logo.png';
  }
}

function resolveWorkzoneUrl(): string {
  const base = config('APP_URL') || 'https://workplace.acesintelligence.xyz';
  try {
    return new URL(base).origin;
  } catch {
    return 'https://workplace.acesintelligence.xyz';
  }
}

function allowLocalResendForTest(): boolean {
  if (process.env.VERCEL || process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview') {
    return false;
  }
  const raw = config('RESEND_API_BASE_URL');
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch {
    return false;
  }
}

function resendEmailsUrl(): string {
  if (allowLocalResendForTest()) {
    return `${new URL(config('RESEND_API_BASE_URL')).origin}/emails`;
  }
  return 'https://api.resend.com/emails';
}

function resolvePayrollMailChannel(): 'workzone_resend' | 'mock_outbox' | 'unconfigured' {
  if (process.env.VERCEL_ENV === 'preview') return 'mock_outbox';
  const mode = process.env.WORKZONE_PAYROLL_MAIL_MODE?.trim().toLowerCase();
  if (mode === 'mock') return 'mock_outbox';

  const hasKey = Boolean(config('RESEND_API_KEY'));
  if (process.env.NODE_ENV === 'test') {
    return allowLocalResendForTest() && hasKey ? 'workzone_resend' : 'mock_outbox';
  }
  if (hasKey) return 'workzone_resend';
  if (process.env.VERCEL_ENV === 'production') return 'unconfigured';
  return 'mock_outbox';
}

export function renderPaidInvoiceEmail(
  invoice: Invoice,
  opts: {
    hasProof: boolean;
    from?: string;
    replyTo?: string;
    logoUrl?: string;
    workzoneUrl?: string;
  },
) {
  const from = opts.from || resolveFromAddress();
  const replyTo = opts.replyTo || resolveReplyTo();
  const logoUrl = opts.logoUrl || resolveLogoUrl();
  const workzoneUrl = opts.workzoneUrl || resolveWorkzoneUrl();

  const distinctProjects = [...new Set(invoice.items.map((l) => l.project_name).filter(Boolean))].join(', ');
  const projectName = invoice.project_name || distinctProjects || 'ACES Workzone Project';
  const itemDates = invoice.items
    .map((l) => l.work_date)
    .filter(Boolean)
    .sort();
  const fallbackPeriod =
    itemDates.length > 0
      ? itemDates[0] === itemDates[itemDates.length - 1]
        ? itemDates[0]
        : `${itemDates[0]} – ${itemDates[itemDates.length - 1]}`
      : 'the covered period';
  const payPeriod = invoice.period_label || fallbackPeriod;
  const amountText = currencyPhp(invoice.total_cents);
  const subtotalCents =
    invoice.subtotal_cents != null
      ? invoice.subtotal_cents
      : invoice.items.reduce((sum, l) => sum + l.amount_cents, 0);
  const adjustmentCents =
    invoice.adjustment_cents != null ? invoice.adjustment_cents : invoice.total_cents - subtotalCents;
  const paidDateText =
    new Intl.DateTimeFormat('en-PH', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Manila',
    }).format(new Date(invoice.paid_at)) + ' PHT';
  const basisLabel = invoice.pay_basis
    ? (PAY_BASES[invoice.pay_basis as keyof typeof PAY_BASES] ?? invoice.pay_basis)
    : 'Multiple';

  const coreParagraph = `Your payment for ${projectName} covering ${payPeriod} has been completed. The total amount paid is ${amountText}. Please find your itemized paid invoice and proof of payment attached for your records.`;

  const textLines = [
    `Hi ${invoice.employee_name},`,
    '',
    coreParagraph,
    '',
    'Thank you for your work.',
    'ACES Intelligence',
    '',
    '---',
    `Invoice / Reference Number: ${invoice.number}`,
    `Project: ${projectName}`,
    `Pay Period: ${payPeriod}`,
    `Pay Basis: ${basisLabel}`,
    `Subtotal: ${currencyPhp(subtotalCents)}`,
    ...(adjustmentCents !== 0
      ? [
          `Adjustment: ${adjustmentCents > 0 ? '+' : ''}${currencyPhp(adjustmentCents)}${invoice.adjustment_reason ? ` (${invoice.adjustment_reason})` : ''}`,
        ]
      : []),
    `Total Paid: ${amountText}`,
    `Payment Date: ${paidDateText}`,
    ...(invoice.reference ? [`Payment Reference: ${invoice.reference}`] : []),
    `Attachments: ${invoice.number}.pdf${opts.hasProof ? `, Proof of payment image` : ' (no proof image uploaded)'}`,
  ];

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(PAID_INVOICE_SUBJECT)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F1F5F9;color:#0F172A;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#F1F5F9;">
    <tr>
      <td align="center" style="padding:28px 16px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;overflow:hidden;box-shadow:0 4px 16px rgba(11,23,48,0.06);">
          <tr>
            <td style="background-color:#0B1730;background-image:linear-gradient(135deg,#0B1730 0%,#0A3594 100%);padding:24px 32px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td valign="middle" style="width:54px;">
                    <div style="background:#FFFFFF;border-radius:10px;padding:5px;width:42px;height:42px;line-height:0;text-align:center;">
                      <img src="${escapeHtml(logoUrl)}" alt="ACES Intelligence" width="40" height="40" style="display:block;width:40px;height:40px;border:0;" />
                    </div>
                  </td>
                  <td valign="middle" style="padding-left:12px;">
                    <div style="font-size:11px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:#93C5FD;">ACES INTELLIGENCE</div>
                    <div style="font-size:18px;font-weight:700;color:#FFFFFF;margin-top:2px;">Payment Confirmation &amp; Invoice</div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr><td style="height:4px;background-color:#1D4ED8;font-size:0;line-height:0;">&nbsp;</td></tr>
          <tr>
            <td style="padding:28px 32px;">
              <div style="margin-bottom:14px;">
                <span style="display:inline-block;padding:4px 10px;border-radius:9999px;background:#DCFCE7;color:#166534;font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;">Payment Completed</span>
              </div>
              <p style="margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#0F172A;font-weight:600;">
                Hi ${escapeHtml(invoice.employee_name)},
              </p>
              <p style="margin:0 0 18px 0;font-size:15px;line-height:1.65;color:#334155;">
                ${escapeHtml(coreParagraph)}
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;margin:0 0 18px 0;">
                <tr>
                  <td style="padding:14px 16px;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="font-size:13px;line-height:1.55;">
                      <tr><td style="color:#64748B;padding:3px 0;">Invoice / Ref #</td><td align="right" style="color:#0F172A;font-weight:700;padding:3px 0;">${escapeHtml(invoice.number)}</td></tr>
                      <tr><td style="color:#64748B;padding:3px 0;">Project</td><td align="right" style="color:#0F172A;font-weight:600;padding:3px 0;">${escapeHtml(projectName)}</td></tr>
                      <tr><td style="color:#64748B;padding:3px 0;">Pay Period</td><td align="right" style="color:#0F172A;font-weight:600;padding:3px 0;">${escapeHtml(payPeriod)}</td></tr>
                      <tr><td style="color:#64748B;padding:3px 0;">Pay Basis</td><td align="right" style="color:#0F172A;padding:3px 0;">${escapeHtml(basisLabel)}</td></tr>
                      <tr><td style="color:#64748B;padding:3px 0;">Subtotal</td><td align="right" style="color:#0F172A;padding:3px 0;">${escapeHtml(currencyPhp(subtotalCents))}</td></tr>
                      ${adjustmentCents !== 0 ? `<tr><td style="color:#64748B;padding:3px 0;">Adjustment${invoice.adjustment_reason ? ` (${escapeHtml(invoice.adjustment_reason)})` : ''}</td><td align="right" style="color:#0F172A;padding:3px 0;">${escapeHtml((adjustmentCents > 0 ? '+' : '') + currencyPhp(adjustmentCents))}</td></tr>` : ''}
                      <tr><td style="border-top:1px solid #CBD5E1;color:#0F172A;font-weight:700;padding:8px 0 3px 0;">Total Paid</td><td align="right" style="border-top:1px solid #CBD5E1;color:#174A99;font-size:16px;font-weight:800;padding:8px 0 3px 0;">${escapeHtml(amountText)}</td></tr>
                      <tr><td style="color:#64748B;padding:3px 0;">Payment Date</td><td align="right" style="color:#334155;padding:3px 0;">${escapeHtml(paidDateText)}</td></tr>
                      ${invoice.reference ? `<tr><td style="color:#64748B;padding:3px 0;">Payment Reference</td><td align="right" style="color:#334155;padding:3px 0;">${escapeHtml(invoice.reference)}</td></tr>` : ''}
                      <tr><td style="color:#64748B;padding:3px 0;">Attachments</td><td align="right" style="color:#334155;padding:3px 0;">${escapeHtml(invoice.number)}.pdf${opts.hasProof ? ' + Proof of payment' : ''}</td></tr>
                    </table>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 4px 0;font-size:14px;line-height:1.6;color:#334155;">Thank you for your work.</p>
              <p style="margin:0;font-size:14px;line-height:1.6;color:#0B1730;font-weight:700;">ACES Intelligence</p>
            </td>
          </tr>
          <tr>
            <td style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:16px 32px;font-size:12px;color:#64748B;">
              Questions? Reply to this email or contact
              <a href="mailto:${escapeHtml(replyTo)}" style="color:#0A3594;text-decoration:underline;">${escapeHtml(replyTo)}</a>.
              &nbsp;·&nbsp;
              <a href="${escapeHtml(workzoneUrl)}" style="color:#475569;text-decoration:underline;">ACES Workzone</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    from,
    replyTo,
    to: invoice.employee_email,
    subject: PAID_INVOICE_SUBJECT,
    text: textLines.join('\n'),
    html,
    projectName,
    payPeriod,
    amountText,
  };
}

export async function previewPaidInvoiceEmail(actor: { id: string; role: string }, invoiceId: string) {
  if (actor.role !== 'ADMIN') fail('Administrator access required.', 403);
  const invoice = await invoiceDetail(actor, invoiceId);
  if (invoice.deleted_at) fail('Restore this deleted invoice before sending confirmation.', 409);

  const hasProofsTable = Boolean(
    (await getClient().execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='payment_proofs'")).rows
      .length,
  );
  const proofRow = hasProofsTable
    ? (
        await getClient().execute({
          sql: `SELECT image, uploaded_at FROM payment_proofs WHERE invoice_id=? LIMIT 1`,
          args: [invoiceId],
        })
      ).rows[0]
    : undefined;
  const parsedProof = proofRow?.image ? parseDataUrlImage(String(proofRow.image)) : null;
  const pdfBuffer = await invoicePdf(invoice);
  const rendered = renderPaidInvoiceEmail(invoice, { hasProof: Boolean(parsedProof) });

  const attachments: Array<{ filename: string; content_type: string; size_bytes: number }> = [
    { filename: `${invoice.number}.pdf`, content_type: 'application/pdf', size_bytes: pdfBuffer.length },
  ];
  if (parsedProof) {
    attachments.push({
      filename: `${invoice.number}-proof.${parsedProof.ext}`,
      content_type: parsedProof.mime,
      size_bytes: parsedProof.bytes.length,
    });
  }

  return {
    invoice: {
      id: invoice.id,
      number: invoice.number,
      employee_name: invoice.employee_name,
      employee_email: invoice.employee_email,
      project_name: rendered.projectName,
      period_label: rendered.payPeriod,
      total_cents: invoice.total_cents,
      paid_at: invoice.paid_at,
    },
    preview: rendered,
    attachments,
    has_proof: Boolean(parsedProof),
    delivery_channel: resolvePayrollMailChannel(),
    email: invoice.email_delivery ?? null,
  };
}

export async function sendPaidInvoiceEmail(
  actor: { id: string; role: string; name?: string; email?: string },
  invoiceId: string,
  rawInput: unknown,
) {
  if (actor.role !== 'ADMIN') fail('Administrator access required.', 403);
  sendSchema.parse(rawInput);
  await ensureProfilePayrollSchema();

  const invoice = await invoiceDetail(actor, invoiceId);
  if (invoice.deleted_at) fail('Restore this deleted invoice before sending confirmation.', 409);

  const proofRow = await one('SELECT image FROM payment_proofs WHERE invoice_id=? LIMIT 1', invoiceId);
  const parsedProof = proofRow?.image ? parseDataUrlImage(String(proofRow.image)) : null;
  const rendered = renderPaidInvoiceEmail(invoice, { hasProof: Boolean(parsedProof) });

  // Phase 1: short write tx to claim pending send attempt and prevent duplicate sends
  const now = Date.now();
  let emailRowId = '';
  let attempt = 1;
  const tx = await getClient().transaction('write');
  try {
    const existing = (
      await tx.execute({
        sql: 'SELECT id, state, attempts, updated_at FROM payment_invoice_emails WHERE invoice_id=? LIMIT 1',
        args: [invoiceId],
      })
    ).rows[0] as Row | undefined;

    if (existing) {
      const state = String(existing.state);
      if (state === 'sent' || state === 'mock_sent') {
        fail('Paid invoice email has already been sent for this payment.', 409);
      }
      if (state === 'pending' && Number(existing.updated_at) > now - 60_000) {
        fail('Paid invoice email delivery is already in progress.', 409);
      }
      emailRowId = String(existing.id);
      attempt = Number(existing.attempts ?? 0) + 1;
      await tx.execute(
        stmt(
          `UPDATE payment_invoice_emails
           SET state='pending', attempts=?, sent_by=?, last_error=NULL, include_proof=?, subject=?, body_text=?, body_html=?, updated_at=?
           WHERE id=?`,
          attempt,
          actor.id,
          parsedProof ? 1 : 0,
          rendered.subject,
          rendered.text,
          rendered.html,
          now,
          emailRowId,
        ),
      );
    } else {
      emailRowId = id();
      attempt = 1;
      await tx.execute(
        stmt(
          `INSERT INTO payment_invoice_emails(
            id, invoice_id, recipient_email, recipient_name, subject, body_text, body_html,
            include_proof, state, delivery_channel, provider_id, attempts, last_error, sent_by, sent_at, created_at, updated_at
          ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          emailRowId,
          invoiceId,
          rendered.to,
          invoice.employee_name,
          rendered.subject,
          rendered.text,
          rendered.html,
          parsedProof ? 1 : 0,
          'pending',
          resolvePayrollMailChannel(),
          null,
          attempt,
          null,
          actor.id,
          null,
          now,
          now,
        ),
      );
    }
    await tx.commit();
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }

  // Phase 2: build PDF/proof attachments and execute delivery outside DB write lock
  const channel = resolvePayrollMailChannel();
  let finalState: 'sent' | 'mock_sent' | 'failed' = 'mock_sent';
  let providerId: string | null = null;
  let lastError: string | null = null;

  try {
    const pdfBuf = await invoicePdf(invoice);
    const attachments: Array<{ filename: string; content: string; content_type: string }> = [
      {
        filename: `${invoice.number}.pdf`,
        content: pdfBuf.toString('base64'),
        content_type: 'application/pdf',
      },
    ];
    if (parsedProof) {
      attachments.push({
        filename: `${invoice.number}-proof.${parsedProof.ext}`,
        content: parsedProof.bytes.toString('base64'),
        content_type: parsedProof.mime,
      });
    }

    if (channel === 'mock_outbox') {
      finalState = 'mock_sent';
      providerId = `mock-${emailRowId.slice(0, 8)}-a${attempt}`;
    } else if (channel === 'unconfigured') {
      finalState = 'failed';
      lastError = 'mail_unconfigured: Configure RESEND_API_KEY and PAYROLL_EMAIL_FROM in Vercel, then click Retry.';
    } else {
      const apiKey = config('RESEND_API_KEY');
      const res = await fetch(resendEmailsUrl(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `workzone-invoice/${invoice.id}/a${attempt}`,
        },
        body: JSON.stringify({
          from: rendered.from,
          to: [rendered.to],
          reply_to: rendered.replyTo,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
          attachments,
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        finalState = 'failed';
        lastError = `http_${res.status}`;
      } else {
        const body = (await res.json().catch(() => ({}))) as { id?: string };
        finalState = 'sent';
        providerId = body.id ? String(body.id) : null;
      }
    }
  } catch (err) {
    finalState = 'failed';
    lastError = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network_error';
  }

  // Phase 3: persist outcome + audit log
  const doneAt = Date.now();
  const sentAt = finalState === 'sent' || finalState === 'mock_sent' ? doneAt : null;
  await getClient().batch(
    [
      stmt(
        `UPDATE payment_invoice_emails
         SET state=?, delivery_channel=?, provider_id=?, last_error=?, sent_at=?, updated_at=?
         WHERE id=?`,
        finalState,
        channel,
        providerId,
        lastError,
        sentAt,
        doneAt,
        emailRowId,
      ),
      audit(actor, 'payment_invoice_email', invoiceId, finalState, null, {
        invoice_number: invoice.number,
        recipient_email: rendered.to,
        delivery_channel: channel,
        include_proof: Boolean(parsedProof),
        attempt,
        provider_id: providerId,
        last_error: lastError,
      }),
    ],
    'write',
  );

  const savedEmail = await one(
    `SELECT id, state, delivery_channel, recipient_email, subject, include_proof, attempts, last_error, sent_at, updated_at
     FROM payment_invoice_emails WHERE id=? LIMIT 1`,
    emailRowId,
  );

  return {
    saved: true,
    sent: finalState === 'sent' || finalState === 'mock_sent',
    email: savedEmail,
  };
}
