import { zipSync, strToU8 } from 'fflate';
import type { ExportColumn, ExportReport, ExportSheet } from './export-data';

const XML_ILLEGAL = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

function escXml(value: unknown): string {
    return String(value ?? '')
        .replace(XML_ILLEGAL, '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&apos;');
}

function colLetter(index: number): string {
    let s = '';
    for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
        s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    }
    return s;
}

function sanitizeSheetNames(sheets: ExportSheet[]): string[] {
    const used = new Set<string>();
    return sheets.map((sheet, idx) => {
        const cleaned = (sheet.name || `Sheet ${idx + 1}`)
            .replace(/[:\\/?*[\]]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 31) || `Sheet ${idx + 1}`;
        let candidate = cleaned;
        let suffix = 2;
        while (used.has(candidate.toLowerCase())) {
            const tag = ` (${suffix++})`;
            candidate = cleaned.slice(0, 31 - tag.length).trimEnd() + tag;
        }
        used.add(candidate.toLowerCase());
        return candidate;
    });
}

// Style indices matching STYLES_XML cellXfs below.
const STYLE = {
    DEFAULT: 0,
    BANNER: 1,
    SUBTITLE: 2,
    KPI_LABEL: 3,
    KPI_VALUE: 4,
    HEADER_LEFT: 5,
    HEADER_RIGHT: 6,
    HEADER_CENTER: 7,
    TEXT_EVEN: 8,
    TEXT_ODD: 9,
    CURR_EVEN: 10,
    CURR_ODD: 11,
    NUM_EVEN: 12,
    NUM_ODD: 13,
    INT_EVEN: 14,
    INT_ODD: 15,
    DATE_EVEN: 16,
    DATE_ODD: 17,
    STATUS_GREEN: 18,
    STATUS_AMBER: 19,
    STATUS_RED: 20,
    STATUS_SLATE: 21,
    TOTAL_LABEL: 22,
    TOTAL_CURR: 23,
    TOTAL_NUM: 24,
    TOTAL_INT: 25,
    TOTAL_TEXT: 26,
    EMPTY_NOTE: 27,
} as const;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="3">
    <numFmt numFmtId="164" formatCode="&quot;PHP &quot;#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0.00"/>
    <numFmt numFmtId="166" formatCode="0.0&quot;%&quot;"/>
  </numFmts>
  <fonts count="11">
    <font><sz val="9.5"/><color rgb="FF172B4D"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><i/><sz val="9"/><color rgb="FF334155"/><name val="Calibri"/></font>
    <font><b/><sz val="8"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF174A99"/><name val="Calibri"/></font>
    <font><b/><sz val="9.5"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF166534"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF92400E"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF991B1B"/><name val="Calibri"/></font>
    <font><b/><sz val="9"/><color rgb="FF475569"/><name val="Calibri"/></font>
    <font><b/><sz val="9.5"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
  </fonts>
  <fills count="12">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF174A99"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEAF1FF"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFFFFF"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="4">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left/><right/><top/><bottom style="thin"><color rgb="FFE2E8F0"/></bottom><diagonal/></border>
    <border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FF174A99"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>
    <border><left/><right/><top style="thin"><color rgb="FF1E3A8A"/></top><bottom style="double"><color rgb="FF1E3A8A"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="28">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" indent="1" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="4" fillId="11" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="5" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="11" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="3" fontId="0" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="3" fontId="0" fillId="6" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="11" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="8" fillId="9" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="9" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="10" fillId="10" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="10" fillId="10" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="10" fillId="10" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="3" fontId="10" fillId="10" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="10" fillId="10" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function statusStyle(value: unknown): number {
    const v = String(value ?? '').trim().toUpperCase();
    if (['APPROVED', 'PAID', 'ACTIVE', 'SIGNED', 'COMPLETED', 'ASSIGNED', 'ACTIVE_ASSIGNED', 'ACCEPTED', 'YES', 'ENABLED', 'DIRECT WORKZONE'].includes(v)) {
        return STYLE.STATUS_GREEN;
    }
    if (['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'SHORTLISTED', 'WAITING', 'DRAFT', 'CLAIMED', 'AVAILABLE', 'WAITLISTED', 'IN PROGRESS', 'ONBOARDING_INVITED', 'EMAIL_VERIFIED', 'CONTRACT_PENDING', 'READY_FOR_ACTIVATION', 'SKIPPED_DUPLICATE', 'LEADS-LINKED'].includes(v)) {
        return STYLE.STATUS_AMBER;
    }
    if (['RETURNED', 'FAILED', 'REJECTED', 'OVERDUE', 'EXPIRED', 'CANCELLED', 'INACTIVE', 'DELETED', 'MISSING', 'BLOCKED_CONTRACTS', 'BLOCKED_ONBOARDING', 'BLOCKED_INACTIVE', 'BLOCKED_INELIGIBLE', 'REMOVED', 'NOT_SELECTED', 'WITHDRAWN', 'ARCHIVED'].includes(v)) {
        return STYLE.STATUS_RED;
    }
    return STYLE.STATUS_SLATE;
}

function inlineStrCell(ref: string, value: unknown, style: number): string {
    return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escXml(value)}</t></is></c>`;
}

function numericCell(ref: string, value: number, style: number): string {
    return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
}

function dataCell(ref: string, value: string | number | null | undefined, col: ExportColumn, odd: boolean): string {
    if (value === null || value === undefined || value === '') {
        const emptyStyle = col.type === 'date' ? (odd ? STYLE.DATE_ODD : STYLE.DATE_EVEN) : (odd ? STYLE.TEXT_ODD : STYLE.TEXT_EVEN);
        return inlineStrCell(ref, '', emptyStyle);
    }
    if (col.type === 'status') {
        return inlineStrCell(ref, value, statusStyle(value));
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        if (col.type === 'currency') return numericCell(ref, value, odd ? STYLE.CURR_ODD : STYLE.CURR_EVEN);
        if (col.type === 'integer') return numericCell(ref, value, odd ? STYLE.INT_ODD : STYLE.INT_EVEN);
        if (col.type === 'number') return numericCell(ref, value, odd ? STYLE.NUM_ODD : STYLE.NUM_EVEN);
    }
    const strStyle = col.type === 'date' || col.align === 'center'
        ? (odd ? STYLE.DATE_ODD : STYLE.DATE_EVEN)
        : (odd ? STYLE.TEXT_ODD : STYLE.TEXT_EVEN);
    return inlineStrCell(ref, value, strStyle);
}

function totalCell(ref: string, value: string | number | null | undefined, col: ExportColumn, index: number): string {
    if (value === null || value === undefined || value === '') {
        return inlineStrCell(ref, '', index === 0 ? STYLE.TOTAL_LABEL : STYLE.TOTAL_TEXT);
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
        if (col.type === 'currency') return numericCell(ref, value, STYLE.TOTAL_CURR);
        if (col.type === 'integer') return numericCell(ref, value, STYLE.TOTAL_INT);
        if (col.type === 'number') return numericCell(ref, value, STYLE.TOTAL_NUM);
    }
    return inlineStrCell(ref, value, index === 0 ? STYLE.TOTAL_LABEL : STYLE.TOTAL_TEXT);
}

function headerStyle(col: ExportColumn): number {
    if (col.align === 'right' || ['currency', 'number', 'integer'].includes(col.type)) return STYLE.HEADER_RIGHT;
    if (col.align === 'center' || col.type === 'date' || col.type === 'status') return STYLE.HEADER_CENTER;
    return STYLE.HEADER_LEFT;
}

function computeColWidths(sheet: ExportSheet): number[] {
    return sheet.columns.map((col, idx) => {
        let maxLen = Math.max(col.label.length + 3, col.width ?? 12);
        for (const row of sheet.rows.slice(0, 200)) {
            const raw = row[idx];
            if (raw === null || raw === undefined) continue;
            const len = col.type === 'currency' && typeof raw === 'number'
                ? raw.toFixed(2).length + 6
                : String(raw).split('\n')[0].length + 2;
            if (len > maxLen) maxLen = len;
        }
        if (sheet.totalsRow && sheet.totalsRow[idx] !== null && sheet.totalsRow[idx] !== undefined) {
            const totalLen = String(sheet.totalsRow[idx]).length + 4;
            if (totalLen > maxLen) maxLen = totalLen;
        }
        return Math.min(48, Math.max(10, Math.ceil(maxLen)));
    });
}

function buildWorksheetXml(sheet: ExportSheet, report: ExportReport): string {
    const colCount = Math.max(1, sheet.columns.length);
    const lastCol = colLetter(colCount - 1);
    const widths = computeColWidths(sheet);
    const merges: string[] = [];
    const rowsXml: string[] = [];

    // Row 1: Brand banner
    rowsXml.push(`<row r="1" ht="28" customHeight="1">${inlineStrCell('A1', `ACES INTELLIGENCE WORKHUB  —  ${sheet.title}`, STYLE.BANNER)}</row>`);
    if (colCount > 1) merges.push(`A1:${lastCol}1`);

    // Row 2: Subtitle & filter metadata
    const metaParts = [
        sheet.subtitle || report.subtitle,
        `Filters: ${report.filterSummary}`,
        `Generated: ${report.generatedAtManila} by ${report.generatedBy}`,
    ].filter(Boolean);
    rowsXml.push(`<row r="2" ht="20" customHeight="1">${inlineStrCell('A2', metaParts.join('  |  '), STYLE.SUBTITLE)}</row>`);
    if (colCount > 1) merges.push(`A2:${lastCol}2`);

    let r = 4;

    // Optional KPI strip across columns
    const kpis = (sheet.kpis ?? []).slice(0, colCount);
    if (kpis.length > 0) {
        const span = Math.max(1, Math.floor(colCount / kpis.length));
        const labelCells: string[] = [];
        const valueCells: string[] = [];
        kpis.forEach((kpi, idx) => {
            const startCol = idx * span;
            const endCol = idx === kpis.length - 1 ? colCount - 1 : Math.min(colCount - 1, startCol + span - 1);
            if (startCol > colCount - 1) return;
            const sLetter = colLetter(startCol);
            const eLetter = colLetter(endCol);
            labelCells.push(inlineStrCell(`${sLetter}${r}`, kpi.label.toUpperCase(), STYLE.KPI_LABEL));
            valueCells.push(inlineStrCell(`${sLetter}${r + 1}`, kpi.value, STYLE.KPI_VALUE));
            for (let c = startCol + 1; c <= endCol; c++) {
                labelCells.push(inlineStrCell(`${colLetter(c)}${r}`, '', STYLE.KPI_LABEL));
                valueCells.push(inlineStrCell(`${colLetter(c)}${r + 1}`, '', STYLE.KPI_VALUE));
            }
            if (endCol > startCol) {
                merges.push(`${sLetter}${r}:${eLetter}${r}`);
                merges.push(`${sLetter}${r + 1}:${eLetter}${r + 1}`);
            }
        });
        rowsXml.push(`<row r="${r}" ht="17" customHeight="1">${labelCells.join('')}</row>`);
        rowsXml.push(`<row r="${r + 1}" ht="22" customHeight="1">${valueCells.join('')}</row>`);
        r += 3;
    }

    // Table header row
    const headerRowNum = r;
    rowsXml.push(
        `<row r="${headerRowNum}" ht="24" customHeight="1">` +
        sheet.columns.map((col, idx) => inlineStrCell(`${colLetter(idx)}${headerRowNum}`, col.label, headerStyle(col))).join('') +
        `</row>`,
    );
    r++;

    // Data rows (or empty note)
    const firstDataRow = r;
    if (sheet.rows.length === 0) {
        rowsXml.push(`<row r="${r}" ht="22" customHeight="1">${inlineStrCell(`A${r}`, 'No records match the current filters.', STYLE.EMPTY_NOTE)}</row>`);
        if (colCount > 1) merges.push(`A${r}:${lastCol}${r}`);
        r++;
    } else {
        for (let i = 0; i < sheet.rows.length; i++) {
            const row = sheet.rows[i];
            const odd = i % 2 === 1;
            const cells = sheet.columns.map((col, c) => dataCell(`${colLetter(c)}${r}`, row[c], col, odd));
            rowsXml.push(`<row r="${r}">${cells.join('')}</row>`);
            r++;
        }
    }
    const lastDataRow = Math.max(headerRowNum, r - 1);

    // Optional Totals row
    if (sheet.totalsRow && sheet.rows.length > 0) {
        const cells = sheet.columns.map((col, c) => totalCell(`${colLetter(c)}${r}`, sheet.totalsRow![c], col, c));
        rowsXml.push(`<row r="${r}" ht="21" customHeight="1">${cells.join('')}</row>`);
    }

    const colsXml = `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
    const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '';
    const autoFilterXml = `<autoFilter ref="A${headerRowNum}:${lastCol}${lastDataRow}"/>`;

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
        `<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
        `<sheetViews><sheetView workbookViewId="0" showGridLines="1"><pane ySplit="${headerRowNum}" topLeftCell="A${firstDataRow}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
        `<sheetFormatPr defaultRowHeight="18"/>` +
        colsXml +
        `<sheetData>${rowsXml.join('')}</sheetData>` +
        autoFilterXml +
        mergeXml +
        `<pageMargins left="0.35" right="0.35" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>` +
        `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
        `</worksheet>`;
}

/**
 * Render an ExportReport as a styled, multi-sheet OOXML (.xlsx) workbook using fflate.
 * All text cells use inlineStr (never formulas) to prevent formula injection and preserve leading zeroes.
 */
export function renderExportXlsx(report: ExportReport): Uint8Array {
    const sheetNames = sanitizeSheetNames(report.sheets);
    const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const files: Record<string, Uint8Array> = {};

    files['[Content_Types].xml'] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
        `<Default Extension="xml" ContentType="application/xml"/>` +
        `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
        `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
        `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
        `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
        report.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        `</Types>`,
    );

    files['_rels/.rels'] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
        `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
        `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
        `</Relationships>`,
    );

    files['docProps/core.xml'] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
        `<dc:title>${escXml(report.title)}</dc:title>` +
        `<dc:subject>${escXml(report.subtitle)}</dc:subject>` +
        `<dc:creator>${escXml(report.generatedBy)}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>` +
        `<dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>` +
        `</cp:coreProperties>`,
    );

    files['docProps/app.xml'] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">` +
        `<Application>Aces Intelligence Workhub</Application>` +
        `<Company>Aces Intelligence</Company>` +
        `</Properties>`,
    );

    files['xl/workbook.xml'] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
        `<sheets>` +
        sheetNames.map((name, i) => `<sheet name="${escXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        `</sheets>` +
        `</workbook>`,
    );

    files['xl/_rels/workbook.xml.rels'] = strToU8(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        report.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${report.sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        `</Relationships>`,
    );

    files['xl/styles.xml'] = strToU8(STYLES_XML);

    report.sheets.forEach((sheet, i) => {
        files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(buildWorksheetXml(sheet, report));
    });

    return zipSync(files, { level: 6 });
}
