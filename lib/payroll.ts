import { employeeRateField, withEmployeeRate } from './employee-rates';
import type { Invoice } from './invoice-pdf';
import type { Client, InStatement } from '@libsql/client';
import { getClient } from './database';
import { PAYROLL_SCHEMA } from './payroll-schema.mjs';
import { taskHours, day, addDays, weekStart } from './core.mjs';
import { payableWork } from './payroll-core.mjs';
import { sha, id, fail } from './auth';
import { ensureProfilePayrollSchema, maskAccountNumber } from './profile';

import type { Row } from '@/lib/workspace-row';
type Reader = Pick<Client, 'execute'>;
let schemaReady: Promise<void> | undefined;
export function ensurePayrollSchema() {
  if (!schemaReady)
    schemaReady = (async () => {
      const client = getClient();
      await client.execute(PAYROLL_SCHEMA[0]);
      if (!(await client.execute('SELECT version FROM payroll_schema_version WHERE version=1')).rows.length)
        await client.batch(PAYROLL_SCHEMA, 'write');
    })().catch((error) => {
      schemaReady = undefined;
      throw error;
    });
  return schemaReady;
}
const rows = async (reader: Reader, sql: string, args: import('@libsql/client').InValue[] = []) =>
  (await reader.execute({ sql, args })).rows as Row[];

const shortMonthFmt = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'Asia/Manila',
});
const longMonthFmt = new Intl.DateTimeFormat('en-US', {
  month: 'long',
  year: 'numeric',
  timeZone: 'Asia/Manila',
});
const shortDayFmt = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'Asia/Manila',
});

function formatIsoRange(from: string, to: string): string {
  const fromDate = new Date(from + 'T00:00:00+08:00');
  const toDate = new Date(to + 'T00:00:00+08:00');
  if (from === to) return shortMonthFmt.format(fromDate);
  if (from.slice(0, 4) === to.slice(0, 4)) {
    return `${shortDayFmt.format(fromDate)} – ${shortMonthFmt.format(toDate)}`;
  }
  return `${shortMonthFmt.format(fromDate)} – ${shortMonthFmt.format(toDate)}`;
}

function isFullMonth(from: string, to: string): boolean {
  if (!/^\d{4}-\d{2}-01$/.test(from) || from.slice(0, 7) !== to.slice(0, 7)) return false;
  const year = Number(from.slice(0, 4));
  const month = Number(from.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Number(to.slice(8, 10)) === lastDay;
}

function isFullWeek(from: string, to: string): boolean {
  try {
    return weekStart(from) === from && addDays(from, 6) === to;
  } catch {
    return false;
  }
}

export function formatCoveredPeriod(
  periodType: string | undefined,
  from: string | undefined,
  to: string | undefined,
  itemDates: string[],
): { period_type: 'weekly' | 'monthly' | 'custom'; period_from: string; period_to: string; period_label: string } {
  const sortedDates = [...itemDates].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const minDate = sortedDates[0] ?? day();
  const maxDate = sortedDates.at(-1) ?? minDate;
  const pFrom = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : minDate;
  const pTo = to && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : maxDate;

  let resolvedType: 'weekly' | 'monthly' | 'custom' = 'custom';
  if (periodType === 'weekly' || (!periodType && isFullWeek(pFrom, pTo))) {
    resolvedType = 'weekly';
  } else if (periodType === 'monthly' || (!periodType && isFullMonth(pFrom, pTo))) {
    resolvedType = 'monthly';
  }

  const rangeText = formatIsoRange(pFrom, pTo);
  const period_label =
    resolvedType === 'weekly'
      ? `Weekly · ${rangeText}`
      : resolvedType === 'monthly'
        ? `Monthly · ${longMonthFmt.format(new Date(pFrom + 'T00:00:00+08:00'))} (${rangeText})`
        : rangeText;

  return { period_type: resolvedType, period_from: pFrom, period_to: pTo, period_label };
}

export async function payrollData(user: Row, reader: Reader = getClient()) {
  const suffix = user.role === 'ADMIN' ? '' : ' WHERE t.user_id=?',
    args = user.role === 'ADMIN' ? [] : [user.id];
  const tasks = await rows(
    reader,
    'SELECT t.*,'+employeeRateField('task')+',p.invoice_id AS paid_invoice_id FROM task_entries t LEFT JOIN payment_tasks p ON p.task_id=t.id' +
      suffix,
    args,
  );
  const times = await rows(
    reader,
    'SELECT t.*,'+employeeRateField('time')+',p.invoice_id AS paid_invoice_id FROM time_entries t LEFT JOIN payment_times p ON p.time_entry_id=t.id' +
      suffix,
    args,
  );
  const sheets = await rows(reader, 'SELECT t.* FROM timesheets t' + suffix, args);
  const reviews = await rows(
    reader,
    'SELECT r.* FROM task_hour_reviews r JOIN task_entries t ON t.id=r.task_id' + suffix,
    args,
  );
  return {
    tasks: tasks.map((task) =>
      taskHours(
        task,
        times,
        reviews.find((review) => review.task_id === task.id),
        sheets,
      ),
    ).map(withEmployeeRate),
    times:times.map(withEmployeeRate),
    sheets,
    users: await rows(
      reader,
      'SELECT id,name,email FROM users' + (user.role === 'ADMIN' ? '' : ' WHERE id=?'),
      args,
    ),
    projects: await rows(reader, 'SELECT * FROM projects'),
    accounts: await rows(reader, 'SELECT * FROM accounts'),
  };
}

export async function paymentPreview(user: Row, filters: Row, reader: Reader = getClient()) {
  const data = await payrollData(user, reader);
  const preview = payableWork(data, filters);
  const allLines = preview.items.flatMap((item) => item.lines as Row[]);
  const dates = allLines.map((l) => String(l.date)).filter(Boolean).sort();
  const units_total = allLines.reduce((sum, l) => sum + Number(l.units ?? 0), 0);
  const rates = [...new Set(allLines.map((l) => Number(l.rate_cents ?? 0)))].sort((a, b) => a - b);
  const projectIds = [...new Set(allLines.map((l) => String(l.project_id ?? '')))].filter(Boolean);
  const projectNames = [...new Set(allLines.map((l) => String(l.project_name ?? '')))].filter(Boolean);
  const payBases = [...new Set(allLines.map((l) => String(l.pay_basis ?? '')))].filter(Boolean);

  return {
    ...preview,
    units_total,
    rates,
    date_min: dates[0] ?? null,
    date_max: dates.at(-1) ?? null,
    project_id: projectIds.length === 1 ? projectIds[0] : (filters.project ?? null),
    project_name:
      projectNames.length > 0
        ? projectNames.join(', ')
        : filters.project
          ? String(data.projects.find((p) => p.id === filters.project)?.name ?? '')
          : '',
    pay_basis: payBases.length === 1 ? payBases[0] : (filters.pay_basis ?? ''),
    signature: await sha(JSON.stringify(preview.items)),
  };
}

export async function recordPayment(user: Row, input: Row) {
  await ensureProfilePayrollSchema();
  const client = getClient();
  const tx = await client.transaction('write');
  try {
    const previous = (await rows(tx, 'SELECT * FROM payment_batches WHERE id=?', [input.request_id]))[0];
    if (previous) {
      if (previous.created_by !== user.id) fail('This payment request is already in use.', 409);
      const invoices = await rows(
        tx,
        `SELECT i.*, m.project_id AS meta_project_id, m.project_name AS meta_project_name, m.pay_basis AS meta_pay_basis,
                m.period_type, m.period_from, m.period_to, m.period_label,
                m.subtotal_cents, m.adjustment_cents, m.adjustment_reason,
                CASE WHEN pp.invoice_id IS NOT NULL THEN 1 ELSE 0 END AS has_proof
         FROM payment_invoices i
         LEFT JOIN payment_invoice_metadata m ON m.invoice_id = i.id
         LEFT JOIN payment_proofs pp ON pp.invoice_id = i.id
         WHERE i.batch_id=? ORDER BY i.number`,
        [input.request_id],
      );
      await tx.commit();
      return { saved: true, invoices, already_recorded: true };
    }
    // The write transaction holds the data stable between checking the preview and recording payment.
    const preview = await paymentPreview(user, input.filters, tx);
    if (preview.signature !== input.signature) {
      fail('Approved pay changed. Review a fresh payment preview before paying.', 409);
    }
    if (
      !Number.isSafeInteger(preview.total_cents) ||
      preview.items.some((item) =>
        item.lines.some((line: Row) => !Number.isSafeInteger(line.cents) || line.cents < 0),
      )
    ) {
      fail('The payment amount is outside the supported range.');
    }
    if (!preview.total_cents) {
      fail('There is no unpaid approved pay in this selection.', 409);
    }

    const adjustmentCents = Number(input.adjustment_cents ?? 0);
    const adjustmentReason = String(input.adjustment_reason ?? '').trim();
    if (!Number.isSafeInteger(adjustmentCents) || Math.abs(adjustmentCents) > 100_000_000) {
      fail('Enter a valid adjustment amount.');
    }
    if (adjustmentCents !== 0 && preview.people.length !== 1) {
      fail('Adjustments are supported when paying a single employee row.');
    }
    if (adjustmentCents !== 0 && !adjustmentReason) {
      fail('Enter a reason for the payment adjustment.');
    }

    const adminRow = (
      await rows(tx, 'SELECT name, email FROM users WHERE id=? LIMIT 1', [user.id])
    )[0];
    const paidByName = String(adminRow?.name ?? user.name ?? 'Administrator');
    const paidByEmail = String(adminRow?.email ?? user.email ?? '');

    const now = Date.now(),
      statements: InStatement[] = [
        {
          sql: 'INSERT INTO payment_batches(id,created_by,created_at) VALUES(?,?,?)',
          args: [input.request_id, user.id, now],
        },
      ];
    const invoices: Row[] = [];
    const proofImage =
      typeof input.proof_image === 'string' && input.proof_image.startsWith('data:image/')
        ? input.proof_image
        : null;

    if (proofImage && preview.people.length !== 1) {
      fail('Attach proof directly during single-employee payments.');
    }

    for (const person of preview.people) {
      const personItems = preview.items.filter((item) => item.user_id === person.user_id);
      const personLines = personItems.flatMap((item) => item.lines as Row[]);
      const subtotalCents = Number(person.total_cents);
      const adj = preview.people.length === 1 ? adjustmentCents : 0;
      const finalTotalCents = subtotalCents + adj;

      if (!Number.isSafeInteger(finalTotalCents) || finalTotalCents <= 0) {
        fail('Final payable amount must be greater than PHP 0.00.');
      }
      if (
        input.expected_total_cents != null &&
        preview.people.length === 1 &&
        Number(input.expected_total_cents) !== finalTotalCents
      ) {
        fail('Payment total changed. Review a fresh payment preview before confirming.', 409);
      }

      const invoiceId = id(),
        number = `ACES-${day(now).replaceAll('-', '')}-${invoiceId.replaceAll('-', '').slice(0, 12).toUpperCase()}`;
      const invoice = {
        id: invoiceId,
        number,
        batch_id: input.request_id,
        user_id: person.user_id,
        employee_name: person.name,
        employee_email: person.email,
        paid_at: now,
        total_cents: finalTotalCents,
        reference: input.reference ?? '',
        notes: input.notes ?? '',
        created_by: user.id,
      };

      const itemDates = personLines.map((l) => String(l.date)).filter(Boolean);
      const periodInfo = formatCoveredPeriod(
        input.period_type,
        input.filters?.from,
        input.filters?.to,
        itemDates,
      );
      const periodLabel = String(input.period_label ?? '').trim() || periodInfo.period_label;
      const projIds = [...new Set(personLines.map((l) => String(l.project_id ?? '')))].filter(Boolean);
      const projNames = [...new Set(personLines.map((l) => String(l.project_name ?? '')))].filter(Boolean);
      const bases = [...new Set(personLines.map((l) => String(l.pay_basis ?? '')))].filter(Boolean);

      const payoutRow = (
        await rows(
          tx,
          `SELECT p.bank_name, p.account_name, COALESCE(d.account_number,'') AS account_number
           FROM payout_profiles p
           LEFT JOIN payout_profile_details d ON d.user_id = p.user_id
           WHERE p.user_id = ? LIMIT 1`,
          [person.user_id],
        )
      )[0];

      const maskedAccount = payoutRow?.account_number
        ? maskAccountNumber(String(payoutRow.account_number))
        : '';

      const meta = {
        invoice_id: invoiceId,
        project_id: projIds.length === 1 ? projIds[0] : null,
        project_name: projNames.join(', '),
        pay_basis: bases.length === 1 ? bases[0] : String(input.filters?.pay_basis ?? ''),
        period_type: periodInfo.period_type,
        period_from: periodInfo.period_from,
        period_to: periodInfo.period_to,
        period_label: periodLabel,
        subtotal_cents: subtotalCents,
        adjustment_cents: adj,
        adjustment_reason: adj !== 0 ? adjustmentReason : '',
        payout_bank_name: String(payoutRow?.bank_name ?? ''),
        payout_account_name: String(payoutRow?.account_name ?? ''),
        payout_account_number_masked: maskedAccount,
        paid_by_name: paidByName,
        paid_by_email: paidByEmail,
        created_at: now,
      };

      const hasProof = Boolean(proofImage && preview.people.length === 1);
      invoices.push({ ...invoice, ...meta, has_proof: hasProof ? 1 : 0 });

      statements.push({
        sql: 'INSERT INTO payment_invoices(id,number,batch_id,user_id,employee_name,employee_email,paid_at,total_cents,reference,notes,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        args: Object.values(invoice),
      });
      statements.push({
        sql: `INSERT INTO payment_invoice_metadata(
          invoice_id, project_id, project_name, pay_basis, period_type, period_from, period_to, period_label,
          subtotal_cents, adjustment_cents, adjustment_reason, payout_bank_name, payout_account_name,
          payout_account_number_masked, paid_by_name, paid_by_email, created_at
        ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        args: Object.values(meta),
      });
      if (hasProof && proofImage) {
        statements.push({
          sql: `INSERT INTO payment_proofs(invoice_id,image,uploaded_by,uploaded_at) VALUES(?,?,?,?)
                ON CONFLICT(invoice_id) DO UPDATE SET image=excluded.image,uploaded_by=excluded.uploaded_by,uploaded_at=excluded.uploaded_at`,
          args: [invoiceId, proofImage, user.id, now],
        });
      }
      for (const item of personItems) {
        for (const line of item.lines) {
          statements.push({
            sql: 'INSERT INTO payment_invoice_items(id,invoice_id,user_id,task_id,time_entry_id,work_date,project_id,project_name,account_id,account_name,task_label,task_status,pay_basis,units,rate_cents,amount_cents) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            args: [
              id(),
              invoiceId,
              person.user_id,
              line.task_id ?? null,
              line.time_entry_id ?? null,
              line.date,
              line.project_id,
              line.project_name,
              line.account_id,
              line.account_name,
              line.task_label,
              line.task_status,
              line.pay_basis,
              line.units,
              line.rate_cents,
              line.cents,
            ],
          });
        }
        statements.push(
          item.task_id
            ? {
                sql: 'INSERT INTO payment_tasks(task_id,invoice_id) VALUES(?,?)',
                args: [item.task_id, invoiceId],
              }
            : {
                sql: 'INSERT INTO payment_times(time_entry_id,invoice_id) VALUES(?,?)',
                args: [item.time_entry_id!, invoiceId],
              },
        );
      }
      statements.push({
        sql: "INSERT INTO audit_log(id,actor_id,entity,entity_id,action,before_json,after_json,created_at) VALUES(?,?,'payment_invoice',?,'paid',NULL,?,?)",
        args: [
          id(),
          user.id,
          invoiceId,
          JSON.stringify({
            ...invoice,
            subtotal_cents: subtotalCents,
            adjustment_cents: adj,
            adjustment_reason: adj !== 0 ? adjustmentReason : '',
            period_label: periodLabel,
            project_name: meta.project_name,
            pay_basis: meta.pay_basis,
            has_proof: hasProof,
          }),
          now,
        ],
      });
    }
    await tx.batch(statements);
    await tx.commit();
    return { saved: true, invoices, already_recorded: false };
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  } finally {
    tx.close();
  }
}

export async function invoiceDetail(user: Row, invoiceId: string): Promise<Invoice & { id: string; project_id?: string | null; deleted_at?: number | null; has_proof?: boolean; proof_uploaded_at?: number | null; email_delivery?: Row | null }> {
  const client = getClient();
  const invoice = (
    await rows(
      client,
      `SELECT i.*, (SELECT deleted_at FROM deleted_records WHERE entity='invoices' AND entity_id=i.id) AS deleted_at
       FROM payment_invoices i WHERE i.id=?` + (user.role === 'ADMIN' ? '' : ' AND i.user_id=?'),
      user.role === 'ADMIN' ? [invoiceId] : [invoiceId, user.id],
    )
  )[0];
  if (!invoice) fail('Invoice not found.', 404);

  const optRes = await client.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('payment_invoice_metadata','payment_proofs','payment_invoice_emails')",
  );
  const opt = new Set(optRes.rows.map((r) => String(r.name)));

  const items = await rows(
    client,
    'SELECT * FROM payment_invoice_items WHERE invoice_id=? ORDER BY work_date,task_label,id',
    [invoiceId],
  );
  const meta = opt.has('payment_invoice_metadata')
    ? (await rows(client, 'SELECT * FROM payment_invoice_metadata WHERE invoice_id=? LIMIT 1', [invoiceId]))[0]
    : undefined;
  const proof = opt.has('payment_proofs')
    ? (await rows(client, 'SELECT uploaded_at FROM payment_proofs WHERE invoice_id=? LIMIT 1', [invoiceId]))[0]
    : undefined;
  const emailRow = opt.has('payment_invoice_emails')
    ? (
        await rows(
          client,
          `SELECT id, state, delivery_channel, recipient_email, subject, include_proof, attempts, last_error, sent_at, updated_at
           FROM payment_invoice_emails WHERE invoice_id=? LIMIT 1`,
          [invoiceId],
        )
      )[0]
    : undefined;

  const subtotalFromItems = items.reduce((sum, l) => sum + Number(l.amount_cents ?? 0), 0);
  const itemDates = items.map((l) => String(l.work_date ?? '')).filter(Boolean).sort();
  const distinctProjects = [...new Set(items.map((l) => String(l.project_name ?? '')).filter(Boolean))];
  const distinctBases = [...new Set(items.map((l) => String(l.pay_basis ?? '')).filter(Boolean))];
  const fallbackPeriod = formatCoveredPeriod(undefined, undefined, undefined, itemDates);

  return {
    ...invoice,
    id: String(invoice.id),
    number: String(invoice.number),
    employee_name: String(invoice.employee_name),
    employee_email: String(invoice.employee_email),
    paid_at: Number(invoice.paid_at),
    total_cents: Number(invoice.total_cents),
    reference: String(invoice.reference ?? ''),
    notes: String(invoice.notes ?? ''),
    deleted_at: invoice.deleted_at == null ? null : Number(invoice.deleted_at),
    project_id: meta?.project_id == null ? null : String(meta.project_id),
    project_name: String(meta?.project_name || distinctProjects.join(', ')),
    pay_basis: String(meta?.pay_basis || (distinctBases.length === 1 ? distinctBases[0] : '')),
    period_type: String(meta?.period_type || fallbackPeriod.period_type),
    period_from: String(meta?.period_from || fallbackPeriod.period_from),
    period_to: String(meta?.period_to || fallbackPeriod.period_to),
    period_label: String(meta?.period_label || fallbackPeriod.period_label),
    subtotal_cents: meta ? Number(meta.subtotal_cents) : subtotalFromItems,
    adjustment_cents: meta ? Number(meta.adjustment_cents) : Number(invoice.total_cents) - subtotalFromItems,
    adjustment_reason: String(meta?.adjustment_reason ?? ''),
    payout_bank_name: String(meta?.payout_bank_name ?? ''),
    payout_account_name: String(meta?.payout_account_name ?? ''),
    payout_account_number_masked: String(meta?.payout_account_number_masked ?? ''),
    paid_by_name: String(meta?.paid_by_name ?? ''),
    paid_by_email: String(meta?.paid_by_email ?? ''),
    has_proof: Boolean(proof),
    proof_uploaded_at: proof ? Number(proof.uploaded_at) : null,
    email_delivery: emailRow ?? null,
    items: items as unknown as Invoice['items'],
  };
}
