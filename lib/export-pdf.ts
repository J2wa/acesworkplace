import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ExportColumn, ExportReport, ExportSheet } from './export-data';

const MAX_PDF_ROWS = 2000;
const MARGIN = 30;
const FOOTER_RESERVE = 34;

const COLORS = {
    brand: '#174a99',
    headerBg: '#1e3a8a',
    tintBg: '#eaf1ff',
    tintBorder: '#bfdbfe',
    zebraBg: '#f8fafc',
    white: '#ffffff',
    text: '#172b4d',
    muted: '#64748b',
    border: '#e2e8f0',
    totalBg: '#e2e8f0',
    greenBg: '#dcfce7',
    greenText: '#166534',
    amberBg: '#fef3c7',
    amberText: '#92400e',
    redBg: '#fee2e2',
    redText: '#991b1b',
    slateBg: '#f1f5f9',
    slateText: '#475569',
};

function statusTone(value: string): { bg: string; text: string } {
    const v = value.trim().toUpperCase();
    if (['APPROVED', 'PAID', 'ACTIVE', 'SIGNED', 'COMPLETED', 'ASSIGNED', 'ACTIVE_ASSIGNED', 'ACCEPTED', 'YES', 'ENABLED', 'DIRECT WORKZONE'].includes(v)) {
        return { bg: COLORS.greenBg, text: COLORS.greenText };
    }
    if (['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'WAITING', 'DRAFT', 'CLAIMED', 'AVAILABLE', 'WAITLISTED', 'IN PROGRESS', 'ONBOARDING_INVITED', 'EMAIL_VERIFIED', 'CONTRACT_PENDING', 'READY_FOR_ACTIVATION', 'SKIPPED_DUPLICATE', 'LEADS-LINKED'].includes(v)) {
        return { bg: COLORS.amberBg, text: COLORS.amberText };
    }
    if (['RETURNED', 'FAILED', 'REJECTED', 'OVERDUE', 'EXPIRED', 'CANCELLED', 'INACTIVE', 'DELETED', 'MISSING', 'BLOCKED_CONTRACTS', 'BLOCKED_ONBOARDING', 'BLOCKED_INACTIVE', 'BLOCKED_INELIGIBLE', 'REMOVED', 'NOT_SELECTED', 'WITHDRAWN', 'ARCHIVED'].includes(v)) {
        return { bg: COLORS.redBg, text: COLORS.redText };
    }
    return { bg: COLORS.slateBg, text: COLORS.slateText };
}

function formatCell(value: string | number | null | undefined, col: ExportColumn): string {
    if (value === null || value === undefined || value === '') return '—';
    let text: string;
    if (typeof value === 'number' && Number.isFinite(value)) {
        if (col.type === 'currency') {
            text = 'PHP ' + value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        } else if (col.type === 'integer') {
            text = Math.round(value).toLocaleString('en-PH');
        } else if (col.type === 'number') {
            text = value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
        } else {
            text = String(value);
        }
    } else {
        text = String(value);
    }
    if (text.length > 360) text = text.slice(0, 357) + '…';
    return text;
}

function columnAlign(col: ExportColumn): 'left' | 'right' | 'center' {
    if (col.align) return col.align;
    if (['currency', 'number', 'integer'].includes(col.type)) return 'right';
    if (col.type === 'date' || col.type === 'status') return 'center';
    return 'left';
}

function computeColWidths(columns: ExportColumn[], contentWidth: number): number[] {
    const weights = columns.map(col => col.pdfWeight ?? col.width ?? 14);
    const totalWeight = weights.reduce((sum, w) => sum + w, 0) || 1;
    const widths = weights.map(w => (w / totalWeight) * contentWidth);
    // Ensure rounding drift does not overflow the printable box.
    const diff = contentWidth - widths.reduce((sum, w) => sum + w, 0);
    if (widths.length > 0) widths[widths.length - 1] += diff;
    return widths;
}

/**
 * Render an ExportReport as a branded, multi-page landscape A4 PDF using pdfkit and Noto Sans.
 */
export async function renderExportPdf(report: ExportReport): Promise<Buffer> {
    const regularPath = join(process.cwd(), 'node_modules/@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff');
    const boldPath = join(process.cwd(), 'node_modules/@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff');
    const hasBold = existsSync(boldPath);

    const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: MARGIN,
        bufferPages: true,
        font: regularPath,
        info: {
            Title: report.title,
            Author: 'Aces Intelligence Workhub',
            Subject: report.subtitle,
        },
    });
    doc.registerFont('Sans', regularPath);
    doc.registerFont('SansBold', hasBold ? boldPath : regularPath);

    const chunks: Buffer[] = [];
    const complete = new Promise<Buffer>((resolve, reject) => {
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
    });

    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const contentWidth = pageWidth - MARGIN * 2;
    const bottomLimit = pageHeight - MARGIN - FOOTER_RESERVE;

    // Branded top banner on page 1
    const bannerHeight = 56;
    doc.rect(MARGIN, MARGIN, contentWidth, bannerHeight).fill(COLORS.brand);
    doc.font('SansBold').fontSize(8.5).fillColor('#bfdbfe')
        .text('ACES INTELLIGENCE WORKHUB', MARGIN + 16, MARGIN + 11, { width: contentWidth - 240, lineBreak: false });
    doc.font('SansBold').fontSize(17).fillColor(COLORS.white)
        .text(report.title, MARGIN + 16, MARGIN + 24, { width: contentWidth - 240, ellipsis: true, lineBreak: false });

    doc.font('Sans').fontSize(7.5).fillColor('#dbeafe')
        .text(`Generated: ${report.generatedAtManila}`, pageWidth - MARGIN - 230, MARGIN + 14, { width: 214, align: 'right', lineBreak: false });
    doc.font('Sans').fontSize(7.5).fillColor('#dbeafe')
        .text(`Prepared by: ${report.generatedBy}`, pageWidth - MARGIN - 230, MARGIN + 27, { width: 214, align: 'right', lineBreak: false });
    doc.font('Sans').fontSize(7).fillColor('#93c5fd')
        .text(report.subtitle, pageWidth - MARGIN - 230, MARGIN + 40, { width: 214, align: 'right', ellipsis: true, lineBreak: false });

    let y = MARGIN + bannerHeight + 8;

    // Filter summary strip
    const filterText = `Filters: ${report.filterSummary}`;
    doc.font('Sans').fontSize(7.5);
    const filterHeight = Math.max(20, doc.heightOfString(filterText, { width: contentWidth - 20 }) + 10);
    doc.roundedRect(MARGIN, y, contentWidth, filterHeight, 3).fillAndStroke(COLORS.tintBg, COLORS.tintBorder);
    doc.fillColor(COLORS.text).text(filterText, MARGIN + 10, y + 5, { width: contentWidth - 20 });
    y += filterHeight + 12;

    const drawSheetSection = (sheet: ExportSheet, idx: number) => {
        if (idx > 0 && y > bottomLimit - 170) {
            doc.addPage();
            y = MARGIN;
        } else if (idx > 0) {
            y += 10;
        }

        // Section heading bar with left brand accent
        doc.rect(MARGIN, y, 4, 24).fill(COLORS.brand);
        doc.font('SansBold').fontSize(11.5).fillColor(COLORS.text)
            .text(sheet.title, MARGIN + 10, y + 1, { width: contentWidth - 10, ellipsis: true, lineBreak: false });
        if (sheet.subtitle) {
            doc.font('Sans').fontSize(7.5).fillColor(COLORS.muted)
                .text(sheet.subtitle, MARGIN + 10, y + 14, { width: contentWidth - 10, ellipsis: true, lineBreak: false });
        }
        y += 30;

        // KPI cards strip (up to 5 cards)
        const kpis = (sheet.kpis ?? []).slice(0, 5);
        if (kpis.length > 0) {
            if (y + 42 > bottomLimit) {
                doc.addPage();
                y = MARGIN;
            }
            const gap = 8;
            const cardWidth = (contentWidth - gap * (kpis.length - 1)) / kpis.length;
            kpis.forEach((kpi, kIdx) => {
                const kx = MARGIN + kIdx * (cardWidth + gap);
                doc.rect(kx, y, cardWidth, 34).fillAndStroke(COLORS.zebraBg, COLORS.border);
                doc.rect(kx, y, cardWidth, 2.5).fill(COLORS.brand);
                doc.font('SansBold').fontSize(6.5).fillColor(COLORS.muted)
                    .text(kpi.label.toUpperCase(), kx + 8, y + 7, { width: cardWidth - 16, ellipsis: true, lineBreak: false });
                doc.font('SansBold').fontSize(11).fillColor(COLORS.brand)
                    .text(kpi.value, kx + 8, y + 17, { width: cardWidth - 16, ellipsis: true, lineBreak: false });
            });
            y += 44;
        }

        const colWidths = computeColWidths(sheet.columns, contentWidth);
        const fontSize = sheet.columns.length >= 11 ? 6.6 : 7.3;
        const padX = 4;
        const padY = 4;

        const drawHeader = () => {
            doc.font('SansBold').fontSize(fontSize);
            const h = Math.max(
                18,
                ...sheet.columns.map((col, c) => doc.heightOfString(col.label, { width: Math.max(10, colWidths[c] - padX * 2) }) + padY * 2),
            );
            doc.rect(MARGIN, y, contentWidth, h).fill(COLORS.headerBg);
            doc.fillColor(COLORS.white);
            let x = MARGIN;
            sheet.columns.forEach((col, c) => {
                doc.text(col.label, x + padX, y + padY, {
                    width: Math.max(10, colWidths[c] - padX * 2),
                    align: columnAlign(col),
                });
                x += colWidths[c];
            });
            y += h;
        };

        if (y + 38 > bottomLimit) {
            doc.addPage();
            y = MARGIN;
        }
        drawHeader();

        if (sheet.rows.length === 0) {
            doc.rect(MARGIN, y, contentWidth, 22).fillAndStroke(COLORS.zebraBg, COLORS.border);
            doc.font('Sans').fontSize(7.5).fillColor(COLORS.muted)
                .text('No records match the current filters.', MARGIN + 8, y + 6, { width: contentWidth - 16, align: 'center', lineBreak: false });
            y += 26;
            return;
        }

        const truncated = sheet.rows.length > MAX_PDF_ROWS;
        const renderRows = truncated ? sheet.rows.slice(0, MAX_PDF_ROWS) : sheet.rows;

        renderRows.forEach((row, rIdx) => {
            doc.font('Sans').fontSize(fontSize);
            const cells = sheet.columns.map((col, c) => formatCell(row[c], col));
            const rowHeight = Math.min(
                72,
                Math.max(
                    15,
                    ...cells.map((text, c) => doc.heightOfString(text, { width: Math.max(10, colWidths[c] - padX * 2) }) + padY * 2),
                ),
            );
            if (y + rowHeight > bottomLimit) {
                doc.addPage();
                y = MARGIN;
                drawHeader();
            }
            doc.rect(MARGIN, y, contentWidth, rowHeight).fill(rIdx % 2 === 1 ? COLORS.zebraBg : COLORS.white);
            let x = MARGIN;
            sheet.columns.forEach((col, c) => {
                const text = cells[c];
                const cellWidth = Math.max(10, colWidths[c] - padX * 2);
                if (col.type === 'status' && text !== '—') {
                    const tone = statusTone(text);
                    doc.rect(x + 1, y + 1, Math.max(4, colWidths[c] - 2), Math.max(4, rowHeight - 2)).fill(tone.bg);
                    doc.font('SansBold').fontSize(Math.max(5.8, fontSize - 0.5)).fillColor(tone.text)
                        .text(text, x + padX, y + padY, { width: cellWidth, align: 'center' });
                } else {
                    doc.font('Sans').fontSize(fontSize).fillColor(COLORS.text)
                        .text(text, x + padX, y + padY, { width: cellWidth, align: columnAlign(col) });
                }
                x += colWidths[c];
            });
            y += rowHeight;
            doc.moveTo(MARGIN, y).lineTo(MARGIN + contentWidth, y).strokeColor(COLORS.border).lineWidth(0.5).stroke();
        });

        if (sheet.totalsRow) {
            doc.font('SansBold').fontSize(fontSize);
            const tCells = sheet.columns.map((col, c) => {
                const v = sheet.totalsRow![c];
                if (v === null || v === undefined || v === '') return '';
                return formatCell(v, col);
            });
            const tHeight = Math.max(
                18,
                ...tCells.map((text, c) => text ? doc.heightOfString(text, { width: Math.max(10, colWidths[c] - padX * 2) }) + padY * 2 : 16),
            );
            if (y + tHeight > bottomLimit) {
                doc.addPage();
                y = MARGIN;
                drawHeader();
            }
            doc.rect(MARGIN, y, contentWidth, tHeight).fill(COLORS.totalBg);
            doc.moveTo(MARGIN, y).lineTo(MARGIN + contentWidth, y).strokeColor(COLORS.headerBg).lineWidth(1).stroke();
            let x = MARGIN;
            sheet.columns.forEach((col, c) => {
                if (tCells[c]) {
                    doc.font('SansBold').fontSize(fontSize).fillColor(COLORS.text)
                        .text(tCells[c], x + padX, y + padY, { width: Math.max(10, colWidths[c] - padX * 2), align: c === 0 ? 'left' : columnAlign(col) });
                }
                x += colWidths[c];
            });
            y += tHeight;
            doc.moveTo(MARGIN, y).lineTo(MARGIN + contentWidth, y).strokeColor(COLORS.headerBg).lineWidth(1).stroke();
        }

        if (truncated) {
            y += 6;
            if (y + 18 > bottomLimit) {
                doc.addPage();
                y = MARGIN;
            }
            doc.rect(MARGIN, y, contentWidth, 18).fillAndStroke(COLORS.amberBg, '#fcd34d');
            doc.font('SansBold').fontSize(7).fillColor(COLORS.amberText)
                .text(`Showing first ${MAX_PDF_ROWS.toLocaleString('en-PH')} of ${sheet.rows.length.toLocaleString('en-PH')} rows in PDF. Export Excel (.xlsx) for the complete dataset.`, MARGIN + 8, y + 5, { width: contentWidth - 16, lineBreak: false });
            y += 22;
        }
    };

    report.sheets.forEach((sheet, idx) => drawSheetSection(sheet, idx));

    // Footers on every buffered page
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        const footerY = pageHeight - MARGIN - 16;
        doc.moveTo(MARGIN, footerY - 5).lineTo(MARGIN + contentWidth, footerY - 5).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
        doc.font('Sans').fontSize(7).fillColor(COLORS.muted)
            .text(`ACES Intelligence Workhub  ·  ${report.title}`, MARGIN, footerY, { width: contentWidth * 0.45, ellipsis: true, lineBreak: false });
        doc.text(report.generatedAtManila, MARGIN + contentWidth * 0.4, footerY, { width: contentWidth * 0.25, align: 'center', lineBreak: false });
        doc.text(`Page ${i + 1} of ${range.count}`, MARGIN + contentWidth * 0.75, footerY, { width: contentWidth * 0.25, align: 'right', lineBreak: false });
    }

    doc.end();
    return complete;
}
