import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PAY_BASES } from './core.mjs';

export type InvoiceLine = {
  work_date: string;
  task_label: string;
  project_name: string;
  account_name: string;
  pay_basis: string;
  units: number;
  rate_cents: number;
  amount_cents: number;
};

export type Invoice = {
  number: string;
  employee_name: string;
  employee_email: string;
  paid_at: number;
  total_cents: number;
  reference: string;
  notes: string;
  items: InvoiceLine[];
  project_name?: string;
  pay_basis?: string;
  period_type?: string;
  period_from?: string;
  period_to?: string;
  period_label?: string;
  subtotal_cents?: number;
  adjustment_cents?: number;
  adjustment_reason?: string;
  payout_bank_name?: string;
  payout_account_name?: string;
  payout_account_number_masked?: string;
  paid_by_name?: string;
  paid_by_email?: string;
  has_proof?: boolean;
};

const currency = (cents: number) =>
  (cents / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatBasis = (basis?: string) =>
  basis ? (PAY_BASES[basis as keyof typeof PAY_BASES] ?? basis) : 'Mixed';

/** Render branded immutable ACES Intelligence paid invoice PDF snapshots. */
export async function invoicePdf(invoice: Invoice): Promise<Buffer> {
  const regularPath = join(
    process.cwd(),
    'node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff',
  );
  const boldPath = join(
    process.cwd(),
    'node_modules/@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff',
  );
  const logoPath = join(process.cwd(), 'public/aces-logo.png');
  const hasBold = existsSync(boldPath);
  const hasLogo = existsSync(logoPath);

  const margin = 38;
  const doc = new PDFDocument({
    size: 'A4',
    margin,
    bufferPages: true,
    font: regularPath,
    info: {
      Title: invoice.number,
      Author: 'ACES Intelligence',
      Subject: 'Paid Payment Invoice & Receipt',
    },
  });
  doc.registerFont('Sans', regularPath);
  doc.registerFont('SansBold', hasBold ? boldPath : regularPath);

  const chunks: Buffer[] = [];
  const complete = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - margin * 2;
  const paidAtText =
    new Intl.DateTimeFormat('en-PH', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Manila',
    }).format(new Date(invoice.paid_at)) + ' PHT';

  const derivedProjects = [...new Set(invoice.items.map((l) => l.project_name).filter(Boolean))].join(
    ', ',
  );
  const projectName = invoice.project_name || derivedProjects || 'ACES Workzone Project';

  const itemDates = invoice.items
    .map((l) => l.work_date)
    .filter(Boolean)
    .sort();
  const fallbackPeriod =
    itemDates.length > 0
      ? itemDates[0] === itemDates[itemDates.length - 1]
        ? itemDates[0]
        : `${itemDates[0]} to ${itemDates[itemDates.length - 1]}`
      : '—';
  const periodLabel = invoice.period_label || fallbackPeriod;

  const subtotalCents =
    invoice.subtotal_cents != null
      ? invoice.subtotal_cents
      : invoice.items.reduce((sum, l) => sum + l.amount_cents, 0);
  const adjustmentCents =
    invoice.adjustment_cents != null ? invoice.adjustment_cents : invoice.total_cents - subtotalCents;

  // Branded header banner
  const bannerHeight = 76;
  doc.roundedRect(margin, margin, width, bannerHeight, 8).fill('#0b1730');
  doc.rect(margin, margin + bannerHeight - 5, width, 5).fill('#1d4ed8');

  let textX = margin + 18;
  if (hasLogo) {
    try {
      doc.roundedRect(margin + 16, margin + 14, 44, 44, 8).fill('#ffffff');
      doc.image(logoPath, margin + 20, margin + 18, { fit: [36, 36], align: 'center', valign: 'center' });
      textX = margin + 72;
    } catch {
      textX = margin + 18;
    }
  }

  doc
    .font('SansBold')
    .fontSize(8.5)
    .fillColor('#93c5fd')
    .text('ACES INTELLIGENCE', textX, margin + 17, { lineBreak: false });
  doc
    .font('SansBold')
    .fontSize(17)
    .fillColor('#ffffff')
    .text('Paid Payment Invoice', textX, margin + 30, { lineBreak: false });
  doc
    .font('Sans')
    .fontSize(8.5)
    .fillColor('#cbd5e1')
    .text('Official Workzone payment receipt & itemized record', textX, margin + 52, {
      lineBreak: false,
    });

  // PAID badge + Invoice # on right
  const badgeW = 54;
  const badgeX = margin + width - badgeW - 18;
  doc.roundedRect(badgeX, margin + 16, badgeW, 18, 9).fill('#dcfce7');
  doc
    .font('SansBold')
    .fontSize(8)
    .fillColor('#166534')
    .text('PAID', badgeX, margin + 20, { width: badgeW, align: 'center', lineBreak: false });
  doc
    .font('SansBold')
    .fontSize(9.5)
    .fillColor('#ffffff')
    .text(invoice.number, margin + width - 220, margin + 41, {
      width: 202,
      align: 'right',
      lineBreak: false,
    });
  doc
    .font('Sans')
    .fontSize(7.5)
    .fillColor('#cbd5e1')
    .text(paidAtText, margin + width - 220, margin + 55, {
      width: 202,
      align: 'right',
      lineBreak: false,
    });

  // Two-column metadata card
  let y = margin + bannerHeight + 16;
  const colGap = 16;
  const halfW = (width - colGap) / 2;
  const metaPad = 14;
  const leftLines: Array<[string, string]> = [
    ['Employee', invoice.employee_name],
    ['Email', invoice.employee_email],
    ['Project', projectName],
    ['Pay basis', formatBasis(invoice.pay_basis)],
    ['Covered period', periodLabel],
  ];
  const payoutText = [
    invoice.payout_bank_name,
    invoice.payout_account_name,
    invoice.payout_account_number_masked,
  ]
    .filter(Boolean)
    .join(' · ');
  const rightLines: Array<[string, string]> = [
    ['Invoice / Ref #', invoice.number],
    ['Payment date', paidAtText],
    ['Payment reference', invoice.reference || '—'],
    ['Processed by', invoice.paid_by_name || 'ACES Intelligence'],
    ['Payout account', payoutText || 'On file'],
  ];

  const calcBoxHeight = (rows: Array<[string, string]>) => {
    doc.font('SansBold').fontSize(8.5);
    return (
      metaPad * 2 +
      rows.reduce(
        (h, [, val]) => h + Math.max(13, doc.heightOfString(val, { width: halfW - 96 })) + 6,
        0,
      )
    );
  };
  const metaH = Math.max(calcBoxHeight(leftLines), calcBoxHeight(rightLines));
  doc.roundedRect(margin, y, width, metaH, 6).fillAndStroke('#f8fafc', '#e2e8f0');

  const drawMetaColumn = (rows: Array<[string, string]>, startX: number) => {
    let cy = y + metaPad;
    for (const [label, value] of rows) {
      doc.font('Sans').fontSize(7.5).fillColor('#64748b').text(label.toUpperCase(), startX, cy + 1, {
        width: 82,
        lineBreak: false,
      });
      doc.font('SansBold').fontSize(8.5).fillColor('#0f172a');
      const h = Math.max(13, doc.heightOfString(value, { width: halfW - 96 }));
      doc.text(value, startX + 82, cy, { width: halfW - 96 });
      cy += h + 6;
    }
  };
  drawMetaColumn(leftLines, margin + 12);
  doc
    .moveTo(margin + halfW + colGap / 2, y + 10)
    .lineTo(margin + halfW + colGap / 2, y + metaH - 10)
    .strokeColor('#e2e8f0')
    .stroke();
  drawMetaColumn(rightLines, margin + halfW + colGap + 4);

  // Highlighted total strip
  y += metaH + 12;
  const totalBarH = 48;
  doc.roundedRect(margin, y, width, totalBarH, 6).fillAndStroke('#eaf1ff', '#bfdbfe');
  doc
    .font('Sans')
    .fontSize(8.5)
    .fillColor('#1e3a8a')
    .text('TOTAL AMOUNT PAID', margin + 14, y + 11, { lineBreak: false });
  doc
    .font('SansBold')
    .fontSize(19)
    .fillColor('#174a99')
    .text('PHP ' + currency(invoice.total_cents), margin + 14, y + 22, { lineBreak: false });
  const breakdown =
    adjustmentCents !== 0
      ? `Subtotal: PHP ${currency(subtotalCents)}  |  Adjustment: ${adjustmentCents > 0 ? '+' : ''}PHP ${currency(adjustmentCents)}`
      : `${invoice.items.length} approved line item${invoice.items.length === 1 ? '' : 's'} · Locked on payment`;
  doc
    .font('Sans')
    .fontSize(8.5)
    .fillColor('#334155')
    .text(breakdown, margin + width - 290, y + 19, { width: 276, align: 'right', lineBreak: false });

  // Itemized approved work table
  y += totalBarH + 16;
  const columns = [60, 88, 128, 66, 44, 64, width - 450];
  const labels = ['Work Date', 'Task / Entry', 'Project / Account', 'Pay Basis', 'Units', 'Rate PHP', 'Amount PHP'];

  const drawRow = (cells: string[], header = false, zebra = false) => {
    doc.font(header ? 'SansBold' : 'Sans').fontSize(header ? 7.5 : 8);
    const height =
      Math.max(...cells.map((text, i) => doc.heightOfString(text, { width: columns[i] - 10 }))) +
      (header ? 14 : 13);
    if (y + height > doc.page.height - margin - 42) {
      doc.addPage();
      y = margin;
      if (!header) drawRow(labels, true, false);
    }
    if (header) {
      doc.rect(margin, y, width, height).fill('#1e3a8a');
      doc.fillColor('#ffffff');
    } else {
      if (zebra) doc.rect(margin, y, width, height).fill('#f8fafc');
      doc.fillColor('#172b4d');
    }
    let x = margin;
    cells.forEach((text, i) => {
      doc.text(text, x + 5, y + (header ? 6 : 6), {
        width: columns[i] - 10,
        align: i >= 4 ? 'right' : 'left',
      });
      x += columns[i];
    });
    y += height;
    if (!header) {
      doc.moveTo(margin, y).lineTo(margin + width, y).strokeColor('#e2e8f0').stroke();
    }
  };

  drawRow(labels, true);
  invoice.items.forEach((line, idx) => {
    drawRow(
      [
        line.work_date,
        line.task_label,
        [line.project_name, line.account_name].filter(Boolean).join('\n'),
        PAY_BASES[line.pay_basis as keyof typeof PAY_BASES] ?? line.pay_basis,
        line.units.toFixed(line.pay_basis === 'TASK' ? 0 : 4),
        currency(line.rate_cents),
        currency(line.amount_cents),
      ],
      false,
      idx % 2 === 1,
    );
  });

  // Totals & notes summary block
  if (y + 115 > doc.page.height - margin - 42) {
    doc.addPage();
    y = margin;
  }
  y += 14;
  const summaryW = 240;
  const summaryX = margin + width - summaryW;
  const drawSummaryLine = (label: string, val: string, bold = false, accent = false) => {
    doc.font(bold ? 'SansBold' : 'Sans').fontSize(bold ? 10.5 : 8.5);
    doc.fillColor(accent ? '#174a99' : '#334155').text(label, summaryX, y, { width: 125, lineBreak: false });
    doc.fillColor(accent ? '#174a99' : '#0f172a').text(val, summaryX + 125, y, {
      width: summaryW - 125,
      align: 'right',
      lineBreak: false,
    });
    y += bold ? 18 : 14;
  };
  const notesStartY = y;
  drawSummaryLine('Subtotal', 'PHP ' + currency(subtotalCents));
  if (adjustmentCents !== 0) {
    drawSummaryLine(
      `Adjustment${invoice.adjustment_reason ? '' : ''}`,
      `${adjustmentCents > 0 ? '+' : ''}PHP ${currency(adjustmentCents)}`,
    );
  }
  doc.moveTo(summaryX, y).lineTo(summaryX + summaryW, y).strokeColor('#cbd5e1').stroke();
  y += 6;
  drawSummaryLine('Total Paid', 'PHP ' + currency(invoice.total_cents), true, true);

  // Left notes / status box
  let notesY = notesStartY;
  doc.font('Sans').fontSize(8).fillColor('#475569');
  if (invoice.adjustment_reason) {
    doc.font('SansBold').text('Adjustment reason: ', margin, notesY, { continued: true, width: width - summaryW - 20 });
    doc.font('Sans').text(invoice.adjustment_reason);
    notesY = doc.y + 4;
  }
  if (invoice.notes) {
    doc.font('SansBold').text('Notes: ', margin, notesY, { continued: true, width: width - summaryW - 20 });
    doc.font('Sans').text(invoice.notes);
    notesY = doc.y + 4;
  }
  if (invoice.has_proof) {
    doc.font('SansBold').fillColor('#166534').text('Proof of payment: ', margin, notesY, {
      continued: true,
      width: width - summaryW - 20,
    });
    doc.font('Sans').fillColor('#334155').text('Receipt image archived privately with this payment record.');
    notesY = doc.y + 4;
  }
  doc
    .font('Sans')
    .fontSize(7.5)
    .fillColor('#64748b')
    .text(
      'This paid invoice is an immutable snapshot. Included approved tasks and working hours are locked from further edits or duplicate payment.',
      margin,
      Math.max(notesY + 4, y + 6),
      { width },
    );

  // Footer across pages
  const pages = doc.bufferedPageRange();
  for (let index = pages.start; index < pages.start + pages.count; index++) {
    doc.switchToPage(index);
    doc
      .moveTo(margin, doc.page.height - margin - 20)
      .lineTo(margin + width, doc.page.height - margin - 20)
      .strokeColor('#e2e8f0')
      .stroke();
    doc
      .font('Sans')
      .fontSize(7.5)
      .fillColor('#64748b')
      .text(
        `ACES Intelligence · ${invoice.number} · Confidential Payment Receipt`,
        margin,
        doc.page.height - margin - 14,
        { width: width - 80, lineBreak: false },
      );
    doc
      .font('Sans')
      .fontSize(7.5)
      .fillColor('#64748b')
      .text(`Page ${index + 1} of ${pages.count}`, margin + width - 80, doc.page.height - margin - 14, {
        width: 80,
        align: 'right',
        lineBreak: false,
      });
  }

  doc.end();
  return complete;
}
