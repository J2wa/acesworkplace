import { snapshot } from './workspace';
import { getClient } from './database';
import { fail } from './auth';
import {
    PAY_BASES,
    STATUSES,
    addDays,
    csv,
    day,
    duration,
    midnight,
    payrollRows,
    splitDays,
    weekStart,
} from './core.mjs';
import { profitSummary } from './profit-core.mjs';
import type { Row } from './workspace-row';

export type ExportKind = 'tasks' | 'timesheets' | 'payroll' | 'profit' | 'roster' | 'workzone' | 'all';
export type ExportFormat = 'xlsx' | 'pdf' | 'csv';
export type ExportCellType = 'text' | 'currency' | 'number' | 'integer' | 'date' | 'status';

export interface ExportColumn {
    key: string;
    label: string;
    type: ExportCellType;
    width?: number;
    align?: 'left' | 'right' | 'center';
    pdfWeight?: number;
}

export interface ExportKpi {
    label: string;
    value: string;
}

export interface ExportSheet {
    name: string;
    title: string;
    subtitle?: string;
    kpis?: ExportKpi[];
    columns: ExportColumn[];
    rows: (string | number | null)[][];
    totalsRow?: (string | number | null)[];
}

export interface ExportReport {
    kind: ExportKind;
    title: string;
    subtitle: string;
    filenameBase: string;
    generatedAtManila: string;
    generatedBy: string;
    filterSummary: string;
    sheets: ExportSheet[];
}

export const EXPORT_KINDS: ExportKind[] = ['tasks', 'timesheets', 'payroll', 'profit', 'roster', 'workzone', 'all'];
export const ADMIN_ONLY_KINDS = new Set<ExportKind>(['profit', 'roster', 'workzone', 'all']);

const php = (value: number) => 'PHP ' + value.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (value: number) => Math.round(value * 100) / 100;
const round4 = (value: number) => Math.round(value * 10000) / 10000;
const hoursFromSeconds = (seconds: number) => round2(seconds / 3600);
const formatManilaDateTime = (ms: number | null | undefined): string => {
    if (!ms || !Number.isFinite(Number(ms))) return '';
    return new Date(Number(ms) + 28800000).toISOString().slice(0, 16).replace('T', ' ');
};
const formatManilaIso = (ms: number | null | undefined): string => {
    if (!ms || !Number.isFinite(Number(ms))) return '';
    return new Date(Number(ms) + 28800000).toISOString().slice(0, 19).replace('T', ' ');
};

interface EffectiveFilters {
    allTime: boolean;
    from: string;
    to: string;
    project: string;
    employee: string;
    account: string;
    status: string;
    search: string;
}

async function listExistingTables(names: string[]): Promise<Set<string>> {
    if (!names.length) return new Set();
    const placeholders = names.map(() => '?').join(',');
    const res = await getClient().execute({
        sql: `SELECT name FROM sqlite_master WHERE type='table' AND name IN (${placeholders})`,
        args: names,
    });
    return new Set(res.rows.map(r => String(r.name)));
}

async function safeQuery(sql: string, args: (string | number)[] = []): Promise<Row[]> {
    const res = await getClient().execute({ sql, args });
    return res.rows as unknown as Row[];
}

function buildFilterSummary(filters: EffectiveFilters, data: Row, isAdmin: boolean): string {
    if (filters.allTime) {
        return isAdmin ? 'All time · Entire workspace (no dashboard filters)' : 'All time · Your assigned records only';
    }
    const parts: string[] = [];
    if (filters.from !== '1970-01-01' || filters.to !== '2100-01-01') {
        const fromLabel = filters.from === '1970-01-01' ? 'Beginning' : filters.from;
        const toLabel = filters.to === '2100-01-01' ? 'Latest' : filters.to;
        parts.push(`Dates: ${fromLabel} to ${toLabel}`);
    } else {
        parts.push('Dates: All time');
    }
    if (filters.project) {
        const pName = data.projects.find((p: Row) => p.id === filters.project)?.name ?? filters.project;
        parts.push(`Project: ${pName}`);
    }
    if (filters.employee) {
        const uName = data.users.find((u: Row) => u.id === filters.employee)?.name ?? filters.employee;
        parts.push(`Employee: ${uName}`);
    }
    if (filters.account) {
        const aName = data.accounts.find((a: Row) => a.id === filters.account)?.name ?? filters.account;
        parts.push(`Account: ${aName}`);
    }
    if (filters.status) parts.push(`Status: ${filters.status}`);
    if (filters.search) parts.push(`Search: "${filters.search}"`);
    if (!isAdmin) parts.push('Scope: Your records only');
    return parts.join('  ·  ');
}

function buildTaskSheets(data: Row, filters: EffectiveFilters): { sheets: ExportSheet[]; taskCount: number; approvedCount: number; pendingCount: number; totalSpentSeconds: number } {
    const person = (x: string) => data.users.find((p: Row) => p.id === x)?.name ?? '';
    const project = (x: string) => data.projects.find((p: Row) => p.id === x)?.name ?? '';
    const account = (x: string) => data.accounts.find((p: Row) => p.id === x)?.name ?? '';
    const searchLower = filters.search.toLowerCase();

    const tasks: Row[] = data.tasks.filter((t: Row) =>
        t.date >= filters.from &&
        t.date <= filters.to &&
        (!filters.project || t.project_id === filters.project) &&
        (!filters.employee || t.user_id === filters.employee) &&
        (!filters.account || t.account_id === filters.account) &&
        (!filters.status || t.status === filters.status) &&
        (!searchLower || [t.video_id, t.notes, person(t.user_id), account(t.account_id), project(t.project_id)].join(' ').toLowerCase().includes(searchLower)),
    );

    const totalVideoSec = tasks.reduce((sum, t) => sum + Number(t.duration_seconds ?? 0), 0);
    const totalSpentSec = tasks.reduce((sum, t) => sum + Number(t.spent_seconds ?? 0), 0);
    const approvedCount = tasks.filter(t => t.status === 'APPROVED').length;
    const pendingCount = tasks.filter(t => t.status === 'PENDING').length;
    const returnedOrSkipped = tasks.filter(t => t.status === 'RETURNED' || t.status === 'SKIPPED (NO CHANGES)').length;

    const columns: ExportColumn[] = [
        { key: 'date', label: 'Date', type: 'date', width: 12, pdfWeight: 9 },
        { key: 'video_id', label: 'Task / Video ID', type: 'text', width: 18, pdfWeight: 14 },
        { key: 'status', label: 'Status', type: 'status', width: 18, pdfWeight: 11 },
        { key: 'hours_status', label: 'Hours Approval', type: 'status', width: 14, pdfWeight: 10 },
        { key: 'annotator', label: 'Annotator', type: 'text', width: 18, pdfWeight: 13 },
        { key: 'project', label: 'Project', type: 'text', width: 22, pdfWeight: 15 },
        { key: 'account', label: 'Work Account', type: 'text', width: 16, pdfWeight: 12 },
        { key: 'pay_basis', label: 'Pay Basis', type: 'text', width: 15, pdfWeight: 11 },
        { key: 'video_dur', label: 'Video Duration', type: 'text', align: 'right', width: 13, pdfWeight: 9 },
        { key: 'work_time', label: 'Working Time', type: 'text', align: 'right', width: 13, pdfWeight: 9 },
        { key: 'rate', label: 'Rate (PHP)', type: 'currency', width: 13, pdfWeight: 10 },
        { key: 'payment', label: 'Payment', type: 'status', width: 11, pdfWeight: 8 },
        { key: 'notes', label: 'Notes', type: 'text', width: 28, pdfWeight: 16 },
    ];

    const rows = tasks.map(t => [
        String(t.date ?? ''),
        String(t.video_id ?? ''),
        String(t.status ?? ''),
        String(t.hours_status ?? 'NO HOURS'),
        person(t.user_id),
        project(t.project_id),
        account(t.account_id),
        PAY_BASES[t.pay_basis as keyof typeof PAY_BASES] ?? String(t.pay_basis ?? ''),
        duration(Number(t.duration_seconds ?? 0)),
        duration(Number(t.spent_seconds ?? 0)),
        round2(Number(t.rate_cents ?? 0) / 100),
        t.paid_invoice_id ? 'PAID' : 'UNPAID',
        String(t.notes ?? ''),
    ]);

    const taskSheet: ExportSheet = {
        name: 'Task Logs',
        title: 'Task Logs',
        subtitle: 'Filtered task submissions with linked working time and payment status',
        kpis: [
            { label: 'Total Tasks', value: tasks.length.toLocaleString('en-PH') },
            { label: 'Approved', value: approvedCount.toLocaleString('en-PH') },
            { label: 'Pending', value: pendingCount.toLocaleString('en-PH') },
            { label: 'Returned / Skipped', value: returnedOrSkipped.toLocaleString('en-PH') },
            { label: 'Working Hours', value: `${hoursFromSeconds(totalSpentSec).toFixed(2)} h` },
        ],
        columns,
        rows,
        totalsRow: [
            'TOTAL',
            `${tasks.length} task${tasks.length === 1 ? '' : 's'}`,
            null,
            null,
            null,
            null,
            null,
            null,
            duration(totalVideoSec),
            duration(totalSpentSec),
            null,
            null,
            null,
        ],
    };

    const summaryCols: ExportColumn[] = [
        { key: 'status', label: 'Status', type: 'status', width: 24, pdfWeight: 20 },
        { key: 'count', label: 'Task Count', type: 'integer', width: 14, pdfWeight: 12 },
        { key: 'share', label: 'Share (%)', type: 'number', width: 12, pdfWeight: 10 },
        { key: 'video_dur', label: 'Video Duration', type: 'text', align: 'right', width: 16, pdfWeight: 14 },
        { key: 'work_time', label: 'Working Time', type: 'text', align: 'right', width: 16, pdfWeight: 14 },
    ];
    const summaryRows = STATUSES.map(status => {
        const subset = tasks.filter(t => t.status === status);
        const share = tasks.length ? round2((subset.length / tasks.length) * 100) : 0;
        return [
            status,
            subset.length,
            share,
            duration(subset.reduce((s, t) => s + Number(t.duration_seconds ?? 0), 0)),
            duration(subset.reduce((s, t) => s + Number(t.spent_seconds ?? 0), 0)),
        ];
    });
    const summarySheet: ExportSheet = {
        name: 'Status Summary',
        title: 'Task Status Summary',
        subtitle: 'Distribution of filtered task entries by status',
        columns: summaryCols,
        rows: summaryRows,
        totalsRow: ['TOTAL', tasks.length, tasks.length ? 100 : 0, duration(totalVideoSec), duration(totalSpentSec)],
    };

    return { sheets: [taskSheet, summarySheet], taskCount: tasks.length, approvedCount, pendingCount, totalSpentSeconds: totalSpentSec };
}

function buildTimesheetSheets(data: Row, filters: EffectiveFilters): { sheets: ExportSheet[]; totalHours: number; totalGross: number; entryCount: number } {
    const person = (x: string) => data.users.find((p: Row) => p.id === x)?.name ?? '';
    const project = (x: string) => data.projects.find((p: Row) => p.id === x)?.name ?? '';
    const taskById = new Map<string, Row>(data.tasks.map((t: Row) => [String(t.id), t]));
    const searchLower = filters.search.toLowerCase();

    const entryRows: (string | number | null)[][] = [];
    let totalSeconds = 0;
    let totalGross = 0;

    for (const t of data.times as Row[]) {
        if (!t.end_ms) continue;
        if (filters.employee && filters.employee !== t.user_id) continue;
        if (filters.project && filters.project !== t.project_id) continue;
        const linkedTask = t.task_id ? taskById.get(String(t.task_id)) : undefined;
        if (filters.account && linkedTask?.account_id !== filters.account) continue;
        if (filters.status && linkedTask?.status !== filters.status) continue;
        if (searchLower && ![linkedTask?.video_id, t.notes, person(t.user_id), project(t.project_id)].join(' ').toLowerCase().includes(searchLower)) continue;

        for (const d of splitDays(t.start_ms, t.end_ms)) {
            if (d.date < filters.from || d.date > filters.to) continue;
            const sheetStatus = data.sheets.find((s: Row) => s.user_id === t.user_id && s.week_start === weekStart(d.date))?.status ?? 'DRAFT';
            const hrs = round4(d.seconds / 3600);
            const rate = round2(Number(t.rate_cents ?? 0) / 100);
            const gross = round2((d.seconds / 3600) * (Number(t.rate_cents ?? 0) / 100));
            totalSeconds += d.seconds;
            totalGross += gross;
            entryRows.push([
                d.date,
                person(t.user_id),
                project(t.project_id),
                String(linkedTask?.video_id ?? ''),
                formatManilaIso(Math.max(t.start_ms, midnight(d.date))),
                formatManilaIso(Math.min(t.end_ms, midnight(addDays(d.date, 1)))),
                hrs,
                rate,
                gross,
                String(t.source ?? ''),
                String(sheetStatus),
                String(t.notes ?? ''),
            ]);
        }
    }

    const filteredSheets = (data.sheets as Row[]).filter(s => {
        const wEnd = addDays(String(s.week_start), 6);
        if (wEnd < filters.from || String(s.week_start) > filters.to) return false;
        if (filters.employee && s.user_id !== filters.employee) return false;
        return true;
    });

    const approvedWeeks = filteredSheets.filter(s => s.status === 'APPROVED').length;
    const submittedWeeks = filteredSheets.filter(s => s.status === 'SUBMITTED').length;

    const timeColumns: ExportColumn[] = [
        { key: 'date', label: 'Date', type: 'date', width: 12, pdfWeight: 9 },
        { key: 'employee', label: 'Employee', type: 'text', width: 18, pdfWeight: 13 },
        { key: 'project', label: 'Project', type: 'text', width: 22, pdfWeight: 14 },
        { key: 'task_id', label: 'Linked Task ID', type: 'text', width: 16, pdfWeight: 11 },
        { key: 'start', label: 'Start (Manila)', type: 'date', width: 19, pdfWeight: 13 },
        { key: 'end', label: 'End (Manila)', type: 'date', width: 19, pdfWeight: 13 },
        { key: 'hours', label: 'Hours', type: 'number', width: 10, pdfWeight: 8 },
        { key: 'rate', label: 'Hourly Rate (PHP)', type: 'currency', width: 15, pdfWeight: 10 },
        { key: 'gross', label: 'Gross Pay (PHP)', type: 'currency', width: 15, pdfWeight: 10 },
        { key: 'source', label: 'Source', type: 'text', align: 'center', width: 10, pdfWeight: 7 },
        { key: 'status', label: 'Timesheet Status', type: 'status', width: 14, pdfWeight: 10 },
        { key: 'notes', label: 'Notes', type: 'text', width: 24, pdfWeight: 14 },
    ];

    const timeSheet: ExportSheet = {
        name: 'Time Entries',
        title: 'Timesheet Entries',
        subtitle: 'Daily-split Asia/Manila working time intervals and gross hourly amounts',
        kpis: [
            { label: 'Entries', value: entryRows.length.toLocaleString('en-PH') },
            { label: 'Total Hours', value: `${round2(totalSeconds / 3600).toFixed(2)} h` },
            { label: 'Gross Pay', value: php(round2(totalGross)) },
            { label: 'Approved Weeks', value: approvedWeeks.toLocaleString('en-PH') },
            { label: 'Submitted Weeks', value: submittedWeeks.toLocaleString('en-PH') },
        ],
        columns: timeColumns,
        rows: entryRows,
        totalsRow: ['TOTAL', null, null, `${entryRows.length} entries`, null, null, round4(totalSeconds / 3600), null, round2(totalGross), null, null, null],
    };

    const weekRows = filteredSheets.map(s => {
        const wStart = String(s.week_start);
        const wEnd = addDays(wStart, 6);
        let sec = 0;
        for (const t of data.times as Row[]) {
            if (!t.end_ms || t.user_id !== s.user_id) continue;
            if (filters.project && t.project_id !== filters.project) continue;
            const overlapStart = Math.max(Number(t.start_ms), Number(s.start_ms));
            const overlapEnd = Math.min(Number(t.end_ms), Number(s.end_ms));
            if (overlapEnd > overlapStart) sec += (overlapEnd - overlapStart) / 1000;
        }
        return [wStart, wEnd, person(s.user_id), String(s.status ?? 'DRAFT'), round2(sec / 3600), String(s.comment ?? '')];
    });

    const weeklySheet: ExportSheet = {
        name: 'Weekly Timesheets',
        title: 'Weekly Timesheet Submissions',
        subtitle: 'Monday–Sunday Asia/Manila review status and coordinator comments',
        columns: [
            { key: 'week_start', label: 'Week Start', type: 'date', width: 13, pdfWeight: 10 },
            { key: 'week_end', label: 'Week End', type: 'date', width: 13, pdfWeight: 10 },
            { key: 'employee', label: 'Employee', type: 'text', width: 22, pdfWeight: 18 },
            { key: 'status', label: 'Status', type: 'status', width: 14, pdfWeight: 12 },
            { key: 'hours', label: 'Logged Hours', type: 'number', width: 13, pdfWeight: 11 },
            { key: 'comment', label: 'Comment', type: 'text', width: 34, pdfWeight: 26 },
        ],
        rows: weekRows,
        totalsRow: ['TOTAL', null, `${weekRows.length} weeks`, null, round2(weekRows.reduce((s, r) => s + Number(r[4] ?? 0), 0)), null],
    };

    return { sheets: [timeSheet, weeklySheet], totalHours: round2(totalSeconds / 3600), totalGross: round2(totalGross), entryCount: entryRows.length };
}

function buildPayrollSheets(data: Row, filters: EffectiveFilters): { sheets: ExportSheet[]; estimated: number; unpaidApproved: number; paid: number; lineCount: number } {
    const person = (x: string) => data.users.find((p: Row) => p.id === x)?.name ?? '';
    const project = (x: string) => data.projects.find((p: Row) => p.id === x)?.name ?? '';
    const taskById = new Map<string, Row>(data.tasks.map((t: Row) => [String(t.id), t]));
    const invoiceNumById = new Map<string, string>((data.invoices ?? []).map((inv: Row) => [String(inv.id), String(inv.number ?? inv.id)]));

    const pay = payrollRows(data, {
        from: filters.from,
        to: filters.to,
        project: filters.project,
        employee: filters.employee,
        account: filters.account,
        status: filters.status,
    }) as Row[];

    let totalUnits = 0;
    let totalEstimatedCents = 0;
    let totalUnpaidApprovedCents = 0;
    let totalPaidCents = 0;

    const byEmployee = new Map<string, { name: string; count: number; estimated: number; unpaidApproved: number; paid: number; invoices: Set<string> }>();

    const rows = pay.map(r => {
        const estCents = Math.round(Number(r.cents ?? 0));
        const unpaidAppCents = r.paid_invoice_id ? 0 : Math.round(Number(r.approved_cents ?? 0));
        const paidCents = r.paid_invoice_id ? estCents : 0;
        const units = round4(Number(r.units ?? 0));
        totalUnits += units;
        totalEstimatedCents += estCents;
        totalUnpaidApprovedCents += unpaidAppCents;
        totalPaidCents += paidCents;

        const empId = String(r.user_id);
        if (!byEmployee.has(empId)) {
            byEmployee.set(empId, { name: person(empId) || empId, count: 0, estimated: 0, unpaidApproved: 0, paid: 0, invoices: new Set() });
        }
        const agg = byEmployee.get(empId)!;
        agg.count++;
        agg.estimated += estCents;
        agg.unpaidApproved += unpaidAppCents;
        agg.paid += paidCents;
        if (r.paid_invoice_id) agg.invoices.add(String(r.paid_invoice_id));

        return [
            String(r.date ?? ''),
            person(empId),
            project(r.project_id),
            String(taskById.get(String(r.task_id))?.video_id ?? ''),
            PAY_BASES[r.pay_basis as keyof typeof PAY_BASES] ?? String(r.pay_basis ?? ''),
            units,
            round2(Number(r.rate_cents ?? 0) / 100),
            estCents / 100,
            unpaidAppCents / 100,
            paidCents / 100,
            String(r.status ?? ''),
            r.paid_invoice_id ? 'PAID' : 'UNPAID',
            r.paid_invoice_id ? (invoiceNumById.get(String(r.paid_invoice_id)) ?? String(r.paid_invoice_id)) : '',
        ];
    });

    const ledgerSheet: ExportSheet = {
        name: 'Payroll Ledger',
        title: 'Payroll Ledger by Pay Basis',
        subtitle: 'Each entry captures one pay basis; approved unpaid amounts are separated from paid invoices',
        kpis: [
            { label: 'Line Items', value: rows.length.toLocaleString('en-PH') },
            { label: 'Estimated Pay', value: php(totalEstimatedCents / 100) },
            { label: 'Unpaid Approved', value: php(totalUnpaidApprovedCents / 100) },
            { label: 'Total Paid', value: php(totalPaidCents / 100) },
        ],
        columns: [
            { key: 'date', label: 'Date', type: 'date', width: 12, pdfWeight: 8 },
            { key: 'employee', label: 'Employee', type: 'text', width: 18, pdfWeight: 12 },
            { key: 'project', label: 'Project', type: 'text', width: 20, pdfWeight: 13 },
            { key: 'task_id', label: 'Task ID', type: 'text', width: 15, pdfWeight: 10 },
            { key: 'pay_basis', label: 'Pay Basis', type: 'text', width: 16, pdfWeight: 11 },
            { key: 'units', label: 'Units', type: 'number', width: 10, pdfWeight: 7 },
            { key: 'rate', label: 'Rate (PHP)', type: 'currency', width: 13, pdfWeight: 9 },
            { key: 'estimated', label: 'Estimated Pay (PHP)', type: 'currency', width: 16, pdfWeight: 10 },
            { key: 'unpaid_approved', label: 'Unpaid Approved (PHP)', type: 'currency', width: 17, pdfWeight: 10 },
            { key: 'paid', label: 'Paid (PHP)', type: 'currency', width: 14, pdfWeight: 9 },
            { key: 'status', label: 'Status', type: 'status', width: 13, pdfWeight: 9 },
            { key: 'payment_status', label: 'Payment', type: 'status', width: 11, pdfWeight: 8 },
            { key: 'invoice', label: 'Invoice #', type: 'text', width: 16, pdfWeight: 11 },
        ],
        rows,
        totalsRow: [
            'TOTAL',
            null,
            null,
            `${rows.length} items`,
            null,
            round4(totalUnits),
            null,
            round2(totalEstimatedCents / 100),
            round2(totalUnpaidApprovedCents / 100),
            round2(totalPaidCents / 100),
            null,
            null,
            null,
        ],
    };

    const empRows = [...byEmployee.values()]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(e => [e.name, e.count, e.estimated / 100, e.unpaidApproved / 100, e.paid / 100, e.invoices.size]);

    const employeeSummarySheet: ExportSheet = {
        name: 'Employee Summary',
        title: 'Payroll Summary by Employee',
        subtitle: 'Aggregated payable and paid totals per employee for the selected filters',
        columns: [
            { key: 'employee', label: 'Employee', type: 'text', width: 24, pdfWeight: 22 },
            { key: 'count', label: 'Line Items', type: 'integer', width: 12, pdfWeight: 10 },
            { key: 'estimated', label: 'Estimated Pay (PHP)', type: 'currency', width: 18, pdfWeight: 16 },
            { key: 'unpaid_approved', label: 'Unpaid Approved (PHP)', type: 'currency', width: 20, pdfWeight: 16 },
            { key: 'paid', label: 'Total Paid (PHP)', type: 'currency', width: 18, pdfWeight: 16 },
            { key: 'invoices', label: 'Invoices', type: 'integer', width: 11, pdfWeight: 10 },
        ],
        rows: empRows,
        totalsRow: [
            'TOTAL',
            rows.length,
            round2(totalEstimatedCents / 100),
            round2(totalUnpaidApprovedCents / 100),
            round2(totalPaidCents / 100),
            empRows.reduce((s, r) => s + Number(r[5] ?? 0), 0),
        ],
    };

    const invoices = ((data.invoices ?? []) as Row[]).filter(inv => {
        if (inv.deleted_at) return false;
        if (filters.employee && inv.user_id !== filters.employee) return false;
        const paidDate = day(Number(inv.paid_at));
        if (paidDate < filters.from || paidDate > filters.to) return false;
        return true;
    });
    const invoiceItemCounts = new Map<string, number>();
    for (const item of (data.invoice_items ?? []) as Row[]) {
        const iid = String(item.invoice_id);
        invoiceItemCounts.set(iid, (invoiceItemCounts.get(iid) ?? 0) + 1);
    }
    const invoiceRows = invoices.map(inv => [
        String(inv.number ?? inv.id),
        formatManilaDateTime(Number(inv.paid_at)),
        String(inv.employee_name ?? ''),
        String(inv.employee_email ?? ''),
        invoiceItemCounts.get(String(inv.id)) ?? 0,
        round2(Number(inv.total_cents ?? 0) / 100),
        String(inv.reference ?? ''),
        String(inv.notes ?? ''),
    ]);
    const invoiceTotal = invoices.reduce((s, inv) => s + Number(inv.total_cents ?? 0), 0);

    const invoicesSheet: ExportSheet = {
        name: 'Payment Invoices',
        title: 'Payment Invoices',
        subtitle: 'Immutable recorded payment invoices and line-item counts',
        columns: [
            { key: 'number', label: 'Invoice #', type: 'text', width: 18, pdfWeight: 14 },
            { key: 'paid_at', label: 'Paid On (Manila)', type: 'date', width: 18, pdfWeight: 13 },
            { key: 'employee', label: 'Employee', type: 'text', width: 20, pdfWeight: 14 },
            { key: 'email', label: 'Email', type: 'text', width: 24, pdfWeight: 16 },
            { key: 'items', label: 'Line Items', type: 'integer', width: 11, pdfWeight: 8 },
            { key: 'total', label: 'Total Paid (PHP)', type: 'currency', width: 16, pdfWeight: 12 },
            { key: 'reference', label: 'Reference', type: 'text', width: 18, pdfWeight: 12 },
            { key: 'notes', label: 'Notes', type: 'text', width: 24, pdfWeight: 14 },
        ],
        rows: invoiceRows,
        totalsRow: ['TOTAL', null, `${invoiceRows.length} invoices`, null, invoiceRows.reduce((s, r) => s + Number(r[4] ?? 0), 0), round2(invoiceTotal / 100), null, null],
    };

    return {
        sheets: [ledgerSheet, employeeSummarySheet, invoicesSheet],
        estimated: round2(totalEstimatedCents / 100),
        unpaidApproved: round2(totalUnpaidApprovedCents / 100),
        paid: round2(totalPaidCents / 100),
        lineCount: rows.length,
    };
}

function buildProfitSheets(data: Row, filters: EffectiveFilters): { sheets: ExportSheet[]; revenue: number; cost: number; profit: number; marginPct: number } {
    const person = (x: string) => data.users.find((p: Row) => p.id === x)?.name ?? '';
    const project = (x: string) => data.projects.find((p: Row) => p.id === x)?.name ?? '';
    const account = (x: string) => data.accounts.find((a: Row) => a.id === x)?.name ?? '';

    const allProfitRows = (data.profit_rows ?? []) as Row[];
    const summaryGroups = profitSummary(allProfitRows, {
        from: filters.from,
        to: filters.to,
        project: filters.project,
        employee: filters.employee,
        account: filters.account,
        status: filters.status,
    }) as Row[];

    let totalRevCents = 0;
    let totalCostCents = 0;
    let totalProfitCents = 0;
    let totalUnpriced = 0;
    let totalUnits = 0;

    const summaryRows = summaryGroups.map(g => {
        totalRevCents += Number(g.revenue_cents ?? 0);
        totalCostCents += Number(g.employee_cents ?? 0);
        totalProfitCents += Number(g.profit_cents ?? 0);
        totalUnpriced += Number(g.unpriced ?? 0);
        totalUnits += Number(g.units ?? 0);
        const margin = g.revenue_cents > 0 ? round2((g.profit_cents / g.revenue_cents) * 100) : 0;
        return [
            project(g.project_id),
            PAY_BASES[g.pay_basis as keyof typeof PAY_BASES] ?? String(g.pay_basis ?? ''),
            round4(Number(g.units ?? 0)),
            round2(Number(g.revenue_cents ?? 0) / 100),
            round2(Number(g.employee_cents ?? 0) / 100),
            round2(Number(g.profit_cents ?? 0) / 100),
            margin,
            Number(g.unpriced ?? 0),
        ];
    });
    const overallMargin = totalRevCents > 0 ? round2((totalProfitCents / totalRevCents) * 100) : 0;

    const summarySheet: ExportSheet = {
        name: 'Profit by Project',
        title: 'Company Profit by Project',
        subtitle: 'Earned client revenue value vs employee pay cost for approved/paid work',
        kpis: [
            { label: 'Client Revenue', value: php(totalRevCents / 100) },
            { label: 'Employee Cost', value: php(totalCostCents / 100) },
            { label: 'Gross Profit', value: php(totalProfitCents / 100) },
            { label: 'Gross Margin', value: `${overallMargin.toFixed(1)}%` },
            { label: 'Unpriced Items', value: totalUnpriced.toLocaleString('en-PH') },
        ],
        columns: [
            { key: 'project', label: 'Project', type: 'text', width: 26, pdfWeight: 22 },
            { key: 'pay_basis', label: 'Pay Basis', type: 'text', width: 16, pdfWeight: 13 },
            { key: 'units', label: 'Approved Units', type: 'number', width: 14, pdfWeight: 11 },
            { key: 'revenue', label: 'Client Revenue (PHP)', type: 'currency', width: 18, pdfWeight: 14 },
            { key: 'cost', label: 'Employee Cost (PHP)', type: 'currency', width: 18, pdfWeight: 14 },
            { key: 'profit', label: 'Gross Profit (PHP)', type: 'currency', width: 18, pdfWeight: 14 },
            { key: 'margin', label: 'Margin (%)', type: 'number', width: 12, pdfWeight: 9 },
            { key: 'unpriced', label: 'Unpriced', type: 'integer', width: 11, pdfWeight: 8 },
        ],
        rows: summaryRows,
        totalsRow: [
            'TOTAL',
            null,
            round4(totalUnits),
            round2(totalRevCents / 100),
            round2(totalCostCents / 100),
            round2(totalProfitCents / 100),
            overallMargin,
            totalUnpriced,
        ],
    };

    const filteredLedger = allProfitRows.filter(r =>
        r.date >= filters.from &&
        r.date <= filters.to &&
        (!filters.project || r.project_id === filters.project) &&
        (!filters.employee || r.user_id === filters.employee) &&
        (!filters.account || r.account_id === filters.account) &&
        (!filters.status || r.task_status === filters.status),
    );
    const ledgerRows = filteredLedger.map(r => [
        String(r.date ?? ''),
        person(r.user_id),
        project(r.project_id),
        account(r.account_id),
        PAY_BASES[r.pay_basis as keyof typeof PAY_BASES] ?? String(r.pay_basis ?? ''),
        round4(Number(r.units ?? 0)),
        r.client_rate_cents == null ? null : round2(Number(r.client_rate_cents) / 100),
        round2(Number(r.rate_cents ?? 0) / 100),
        r.revenue_cents == null ? null : round2(Number(r.revenue_cents) / 100),
        round2(Number(r.cents ?? 0) / 100),
        r.profit_cents == null ? null : round2(Number(r.profit_cents) / 100),
        String(r.paid_invoice_id ? 'PAID' : r.status ?? ''),
    ]);

    const ledgerSheet: ExportSheet = {
        name: 'Profit Ledger',
        title: 'Company Profit Ledger',
        subtitle: 'Line-item client rate, employee cost, and gross profit breakdown',
        columns: [
            { key: 'date', label: 'Date', type: 'date', width: 12, pdfWeight: 8 },
            { key: 'employee', label: 'Employee', type: 'text', width: 18, pdfWeight: 12 },
            { key: 'project', label: 'Project', type: 'text', width: 20, pdfWeight: 13 },
            { key: 'account', label: 'Work Account', type: 'text', width: 16, pdfWeight: 11 },
            { key: 'pay_basis', label: 'Pay Basis', type: 'text', width: 15, pdfWeight: 10 },
            { key: 'units', label: 'Units', type: 'number', width: 10, pdfWeight: 7 },
            { key: 'client_rate', label: 'Client Rate (PHP)', type: 'currency', width: 15, pdfWeight: 9 },
            { key: 'emp_rate', label: 'Employee Rate (PHP)', type: 'currency', width: 15, pdfWeight: 9 },
            { key: 'revenue', label: 'Revenue (PHP)', type: 'currency', width: 15, pdfWeight: 10 },
            { key: 'cost', label: 'Cost (PHP)', type: 'currency', width: 15, pdfWeight: 10 },
            { key: 'profit', label: 'Profit (PHP)', type: 'currency', width: 15, pdfWeight: 10 },
            { key: 'status', label: 'Status', type: 'status', width: 13, pdfWeight: 9 },
        ],
        rows: ledgerRows,
        totalsRow: [
            'TOTAL',
            null,
            null,
            `${ledgerRows.length} items`,
            null,
            round4(filteredLedger.reduce((s, r) => s + Number(r.units ?? 0), 0)),
            null,
            null,
            round2(filteredLedger.reduce((s, r) => s + Number(r.revenue_cents ?? 0), 0) / 100),
            round2(filteredLedger.reduce((s, r) => s + Number(r.cents ?? 0), 0) / 100),
            round2(filteredLedger.reduce((s, r) => s + Number(r.profit_cents ?? 0), 0) / 100),
            null,
        ],
    };

    return {
        sheets: [summarySheet, ledgerSheet],
        revenue: round2(totalRevCents / 100),
        cost: round2(totalCostCents / 100),
        profit: round2(totalProfitCents / 100),
        marginPct: overallMargin,
    };
}

async function buildRosterSheets(data: Row, filters: EffectiveFilters): Promise<{ sheets: ExportSheet[]; memberCount: number; activeEmployees: number; projectCount: number; accountCount: number }> {
    const person = (x: string) => data.users.find((p: Row) => p.id === x)?.name ?? '';
    const project = (x: string) => data.projects.find((p: Row) => p.id === x)?.name ?? '';
    const tables = await listExistingTables(['user_presence', 'contract_templates', 'contract_assignments', 'contract_signatures']);

    const presenceByUser = new Map<string, number>();
    if (tables.has('user_presence')) {
        for (const r of await safeQuery('SELECT user_id, last_active_at FROM user_presence')) {
            presenceByUser.set(String(r.user_id), Number(r.last_active_at));
        }
    }

    const templates: Row[] = tables.has('contract_templates')
        ? await safeQuery('SELECT id, title FROM contract_templates ORDER BY created_at DESC')
        : [];
    const contractRows: Row[] = (tables.has('contract_assignments') && tables.has('contract_signatures') && tables.has('contract_templates'))
        ? await safeQuery(`
            SELECT a.user_id, t.id AS template_id, t.title, s.signed_at, s.method
            FROM contract_assignments a
            JOIN contract_templates t ON t.id = a.template_id
            LEFT JOIN contract_signatures s ON s.assignment_id = a.id
            ORDER BY t.title ASC, a.assigned_at DESC
        `)
        : [];

    const signedCountByUser = new Map<string, number>();
    for (const c of contractRows) {
        if (c.signed_at) {
            const uid = String(c.user_id);
            signedCountByUser.set(uid, (signedCountByUser.get(uid) ?? 0) + 1);
        }
    }

    const users = (data.users as Row[]).filter(u => !filters.employee || u.id === filters.employee);
    const projects = (data.projects as Row[]).filter(p => !filters.project || p.id === filters.project);
    const accounts = (data.accounts as Row[]).filter(a => (!filters.project || a.project_id === filters.project) && (!filters.account || a.id === filters.account));

    const taskCountByUser = new Map<string, number>();
    for (const t of data.tasks as Row[]) {
        const uid = String(t.user_id);
        taskCountByUser.set(uid, (taskCountByUser.get(uid) ?? 0) + 1);
    }
    const secondsByUser = new Map<string, number>();
    for (const t of data.times as Row[]) {
        if (!t.end_ms) continue;
        const uid = String(t.user_id);
        secondsByUser.set(uid, (secondsByUser.get(uid) ?? 0) + (Number(t.end_ms) - Number(t.start_ms)) / 1000);
    }

    const rosterRows = users.map(u => {
        const assignedNames = data.assignments
            .filter((a: Row) => a.user_id === u.id)
            .map((a: Row) => project(a.project_id))
            .filter(Boolean)
            .join(', ');
        const signed = signedCountByUser.get(String(u.id)) ?? 0;
        const status = u.deleted_at ? 'DELETED' : u.active ? 'ACTIVE' : 'INACTIVE';
        return [
            String(u.name ?? ''),
            String(u.email ?? ''),
            u.role === 'ADMIN' ? 'Administrator' : 'Employee',
            status,
            assignedNames || '—',
            taskCountByUser.get(String(u.id)) ?? 0,
            hoursFromSeconds(secondsByUser.get(String(u.id)) ?? 0),
            templates.length ? `${signed} / ${templates.length}` : String(signed),
            formatManilaDateTime(presenceByUser.get(String(u.id))),
        ];
    });

    const activeEmployees = data.users.filter((u: Row) => !u.deleted_at && u.active && u.role === 'EMPLOYEE').length;
    const adminCount = data.users.filter((u: Row) => !u.deleted_at && u.role === 'ADMIN').length;
    const activeProjects = data.projects.filter((p: Row) => !p.deleted_at && p.status === 'active').length;

    const rosterSheet: ExportSheet = {
        name: 'Team Roster',
        title: 'Team Roster & Activity',
        subtitle: 'Workspace accounts, project assignments, logged work, and contract compliance',
        kpis: [
            { label: 'Total Members', value: data.users.length.toLocaleString('en-PH') },
            { label: 'Active Employees', value: activeEmployees.toLocaleString('en-PH') },
            { label: 'Administrators', value: adminCount.toLocaleString('en-PH') },
            { label: 'Active Projects', value: activeProjects.toLocaleString('en-PH') },
            { label: 'Work Accounts', value: data.accounts.length.toLocaleString('en-PH') },
        ],
        columns: [
            { key: 'name', label: 'Name', type: 'text', width: 20, pdfWeight: 15 },
            { key: 'email', label: 'Email', type: 'text', width: 26, pdfWeight: 18 },
            { key: 'role', label: 'Role', type: 'text', width: 14, pdfWeight: 10 },
            { key: 'status', label: 'Status', type: 'status', width: 12, pdfWeight: 9 },
            { key: 'projects', label: 'Assigned Projects', type: 'text', width: 28, pdfWeight: 18 },
            { key: 'tasks', label: 'Tasks Logged', type: 'integer', width: 13, pdfWeight: 9 },
            { key: 'hours', label: 'Working Hours', type: 'number', width: 13, pdfWeight: 9 },
            { key: 'contracts', label: 'Contracts Signed', type: 'text', align: 'center', width: 15, pdfWeight: 10 },
            { key: 'last_active', label: 'Last Active (Manila)', type: 'date', width: 18, pdfWeight: 13 },
        ],
        rows: rosterRows,
    };

    const projectRows = projects.map(p => {
        const assignedCount = data.assignments.filter((a: Row) => a.project_id === p.id).length;
        const accountCount = data.accounts.filter((a: Row) => a.project_id === p.id && !a.deleted_at).length;
        const target = p.pay_basis === 'TASK'
            ? (p.task_target ? `${p.task_target} tasks` : '—')
            : `${p.hourly_target ?? 0} hrs/wk`;
        return [
            String(p.name ?? ''),
            p.is_leads_linked ? 'Leads-linked' : 'Direct Workzone',
            p.deleted_at ? 'DELETED' : String(p.status ?? 'active').toUpperCase(),
            PAY_BASES[p.pay_basis as keyof typeof PAY_BASES] ?? String(p.pay_basis ?? ''),
            round2(Number(p.rate_cents ?? 0) / 100),
            p.client_rate_cents == null ? null : round2(Number(p.client_rate_cents) / 100),
            target,
            p.time_tracking_enabled === 1 ? 'ENABLED' : 'DISABLED',
            p.claiming_enabled === 1 ? 'ENABLED' : 'DISABLED',
            assignedCount,
            accountCount,
        ];
    });

    const projectsSheet: ExportSheet = {
        name: 'Projects',
        title: 'Projects Directory',
        subtitle: 'Direct Workzone and Leads-linked projects with pay rates and feature toggles',
        columns: [
            { key: 'name', label: 'Project', type: 'text', width: 26, pdfWeight: 20 },
            { key: 'source', label: 'Source', type: 'status', width: 16, pdfWeight: 12 },
            { key: 'status', label: 'Status', type: 'status', width: 12, pdfWeight: 9 },
            { key: 'pay_basis', label: 'Pay Basis', type: 'text', width: 15, pdfWeight: 11 },
            { key: 'emp_rate', label: 'Employee Rate (PHP)', type: 'currency', width: 16, pdfWeight: 11 },
            { key: 'client_rate', label: 'Client Rate (PHP)', type: 'currency', width: 16, pdfWeight: 11 },
            { key: 'target', label: 'Target', type: 'text', align: 'center', width: 13, pdfWeight: 9 },
            { key: 'timer', label: 'Time Tracking', type: 'status', width: 13, pdfWeight: 9 },
            { key: 'claiming', label: 'Task Claiming', type: 'status', width: 13, pdfWeight: 9 },
            { key: 'members', label: 'Members', type: 'integer', width: 10, pdfWeight: 7 },
            { key: 'accounts', label: 'Accounts', type: 'integer', width: 10, pdfWeight: 7 },
        ],
        rows: projectRows,
    };

    const accountRows = accounts.map(a => {
        const members = data.account_assignments
            .filter((x: Row) => x.account_id === a.id)
            .map((x: Row) => person(x.user_id))
            .filter(Boolean)
            .join(', ');
        return [
            String(a.name ?? ''),
            project(a.project_id),
            a.deleted_at ? 'DELETED' : a.active ? 'ACTIVE' : 'INACTIVE',
            members || 'Unassigned',
        ];
    });

    const accountsSheet: ExportSheet = {
        name: 'Work Accounts',
        title: 'Work Accounts & Assignments',
        subtitle: 'Project work accounts and assigned team members',
        columns: [
            { key: 'account', label: 'Work Account', type: 'text', width: 22, pdfWeight: 20 },
            { key: 'project', label: 'Project', type: 'text', width: 26, pdfWeight: 24 },
            { key: 'status', label: 'Status', type: 'status', width: 12, pdfWeight: 12 },
            { key: 'members', label: 'Assigned Employees', type: 'text', width: 40, pdfWeight: 38 },
        ],
        rows: accountRows,
    };

    const contractByKey = new Map<string, Row>();
    for (const c of contractRows) contractByKey.set(`${c.user_id}:${c.template_id}`, c);
    const complianceRows: (string | number | null)[][] = [];
    if (templates.length > 0) {
        for (const u of users.filter(x => !x.deleted_at && x.role === 'EMPLOYEE')) {
            for (const tpl of templates) {
                const match = contractByKey.get(`${u.id}:${tpl.id}`);
                complianceRows.push([
                    String(u.name ?? ''),
                    String(u.email ?? ''),
                    String(tpl.title ?? ''),
                    match?.signed_at ? 'SIGNED' : 'MISSING',
                    formatManilaDateTime(match?.signed_at ? Number(match.signed_at) : null),
                    String(match?.method ?? ''),
                ]);
            }
        }
    }

    const contractsSheet: ExportSheet = {
        name: 'Contracts Compliance',
        title: 'Employee Contracts Compliance',
        subtitle: 'Signature status across active employees and assigned contract templates',
        columns: [
            { key: 'employee', label: 'Employee', type: 'text', width: 22, pdfWeight: 18 },
            { key: 'email', label: 'Email', type: 'text', width: 26, pdfWeight: 20 },
            { key: 'template', label: 'Contract Template', type: 'text', width: 28, pdfWeight: 24 },
            { key: 'status', label: 'Status', type: 'status', width: 12, pdfWeight: 10 },
            { key: 'signed_at', label: 'Signed On (Manila)', type: 'date', width: 18, pdfWeight: 14 },
            { key: 'method', label: 'Method', type: 'text', align: 'center', width: 12, pdfWeight: 10 },
        ],
        rows: complianceRows,
    };

    return {
        sheets: [rosterSheet, projectsSheet, accountsSheet, contractsSheet],
        memberCount: data.users.length,
        activeEmployees,
        projectCount: data.projects.length,
        accountCount: data.accounts.length,
    };
}

async function buildWorkzoneSheets(data: Row, filters: EffectiveFilters): Promise<{ sheets: ExportSheet[]; poolCount: number; directAssignCount: number; offerCount: number; onboardingCount: number; auditCount: number }> {
    const person = (x: string) => data.users.find((p: Row) => p.id === x)?.name ?? x ?? '';
    const project = (x: string) => data.projects.find((p: Row) => p.id === x)?.name ?? x ?? '';
    const account = (x: string) => data.accounts.find((a: Row) => a.id === x)?.name ?? x ?? '';
    const tables = await listExistingTables([
        'wz_direct_assignment_history',
        'p5_assignments',
        'p5_offers',
        'p5_decisions',
        'wz_links',
        'wz_recruitment_onboardings',
        'wz_project_applications',
        'audit_log',
    ]);

    const poolRows = (data.task_pool ?? [])
        .filter((p: Row) => (!filters.project || p.project_id === filters.project) && (!filters.account || p.account_id === filters.account))
        .map((p: Row) => [
            String(p.video_id ?? ''),
            project(p.project_id),
            account(p.account_id),
            String(p.status ?? ''),
            p.claimed_by ? person(p.claimed_by) : '',
            formatManilaDateTime(p.deadline_at ? Number(p.deadline_at) : null),
            p.overdue ? 'OVERDUE' : 'NO',
            String(p.extension_status ?? ''),
            duration(Number(p.duration_seconds ?? 0)),
            String(p.notes ?? ''),
        ]);

    const poolSheet: ExportSheet = {
        name: 'Task Pool',
        title: 'Task Claiming Pool',
        subtitle: 'Available, claimed, completed, and overdue pool items',
        kpis: [
            { label: 'Pool Items', value: poolRows.length.toLocaleString('en-PH') },
            { label: 'Available', value: poolRows.filter((r: (string | number | null)[]) => r[3] === 'AVAILABLE').length.toLocaleString('en-PH') },
            { label: 'Claimed', value: poolRows.filter((r: (string | number | null)[]) => r[3] === 'CLAIMED').length.toLocaleString('en-PH') },
            { label: 'Overdue', value: poolRows.filter((r: (string | number | null)[]) => r[6] === 'OVERDUE').length.toLocaleString('en-PH') },
        ],
        columns: [
            { key: 'video_id', label: 'Task ID', type: 'text', width: 16, pdfWeight: 12 },
            { key: 'project', label: 'Project', type: 'text', width: 20, pdfWeight: 14 },
            { key: 'account', label: 'Work Account', type: 'text', width: 16, pdfWeight: 12 },
            { key: 'status', label: 'Status', type: 'status', width: 12, pdfWeight: 9 },
            { key: 'claimed_by', label: 'Claimed By', type: 'text', width: 18, pdfWeight: 13 },
            { key: 'deadline', label: 'Deadline (Manila)', type: 'date', width: 18, pdfWeight: 13 },
            { key: 'overdue', label: 'Overdue', type: 'status', width: 11, pdfWeight: 8 },
            { key: 'ext', label: 'Extension', type: 'status', width: 12, pdfWeight: 9 },
            { key: 'dur', label: 'Video Duration', type: 'text', align: 'right', width: 13, pdfWeight: 9 },
            { key: 'notes', label: 'Notes', type: 'text', width: 26, pdfWeight: 15 },
        ],
        rows: poolRows,
    };

    const directAssignRaw = tables.has('wz_direct_assignment_history')
        ? await safeQuery(
            `SELECT h.created_at, h.project_id, h.user_id, h.admin_id, h.project_role, h.outcome, h.reason
             FROM wz_direct_assignment_history h
             ORDER BY h.created_at DESC LIMIT 500`,
        )
        : [];
    const directAssignRows = directAssignRaw
        .filter(r => (!filters.project || r.project_id === filters.project) && (!filters.employee || r.user_id === filters.employee))
        .map(r => [
            formatManilaDateTime(Number(r.created_at)),
            project(String(r.project_id)),
            person(String(r.user_id)),
            String(r.project_role ?? ''),
            String(r.outcome ?? '').toUpperCase(),
            person(String(r.admin_id)),
            String(r.reason ?? ''),
        ]);

    const directAssignSheet: ExportSheet = {
        name: 'Direct Assignments',
        title: 'Direct Assignment History',
        subtitle: 'Latest 500 audited direct individual and bulk assignment decisions',
        columns: [
            { key: 'at', label: 'Timestamp (Manila)', type: 'date', width: 18, pdfWeight: 13 },
            { key: 'project', label: 'Project', type: 'text', width: 22, pdfWeight: 16 },
            { key: 'employee', label: 'Employee', type: 'text', width: 20, pdfWeight: 14 },
            { key: 'role', label: 'Project Role', type: 'text', width: 14, pdfWeight: 10 },
            { key: 'outcome', label: 'Outcome', type: 'status', width: 18, pdfWeight: 14 },
            { key: 'admin', label: 'Assigned By', type: 'text', width: 18, pdfWeight: 13 },
            { key: 'reason', label: 'Reason / Details', type: 'text', width: 32, pdfWeight: 22 },
        ],
        rows: directAssignRows,
    };

    let offerRows: (string | number | null)[][] = [];
    if (tables.has('p5_assignments') && tables.has('p5_offers')) {
        const hasLinks = tables.has('wz_links');
        const hasDecisions = tables.has('p5_decisions');
        const linkExpr = hasLinks ? 'EXISTS(SELECT 1 FROM wz_links l WHERE l.project_id = a.project) AS is_linked' : '0 AS is_linked';
        const decisionJoin = hasDecisions ? 'LEFT JOIN p5_decisions d ON d.offer = o.id' : '';
        const decisionCols = hasDecisions ? 'd.decision, d.signed_at' : 'NULL AS decision, NULL AS signed_at';
        const rawOffers = await safeQuery(
            `SELECT a.project, a.person, a.role, a.manager, a.ended, o.version, o.start, o.end, o.hours, ${decisionCols}, ${linkExpr}
             FROM p5_assignments a
             JOIN p5_offers o ON o.assignment = a.id
             ${decisionJoin}
             ORDER BY o.issued DESC LIMIT 500`,
        );
        offerRows = rawOffers
            .filter(r => !filters.project || r.project === filters.project)
            .map(r => {
                const stage = r.ended ? 'ENDED' : r.decision === 'sign' ? (r.manager ? 'ACTIVE' : 'SIGNED') : r.decision ? String(r.decision).toUpperCase() : 'PENDING';
                return [
                    project(String(r.project)),
                    Number(r.is_linked) === 1 ? 'Leads-linked' : 'Direct Workzone',
                    person(String(r.person)),
                    String(r.role ?? ''),
                    Number(r.version ?? 1),
                    String(r.start ?? ''),
                    String(r.end ?? ''),
                    round2(Number(r.hours ?? 0)),
                    stage,
                    formatManilaDateTime(r.signed_at ? Number(r.signed_at) : null),
                ];
            });
    }

    const offersSheet: ExportSheet = {
        name: 'Project Offers',
        title: 'Project Offers & Staffing Decisions',
        subtitle: 'Direct Workzone and Leads-linked project offer history',
        columns: [
            { key: 'project', label: 'Project', type: 'text', width: 22, pdfWeight: 16 },
            { key: 'source', label: 'Source', type: 'status', width: 15, pdfWeight: 12 },
            { key: 'person', label: 'Person / Employee', type: 'text', width: 20, pdfWeight: 14 },
            { key: 'role', label: 'Role', type: 'text', width: 14, pdfWeight: 10 },
            { key: 'version', label: 'Version', type: 'integer', width: 9, pdfWeight: 6 },
            { key: 'start', label: 'Start Date', type: 'date', width: 12, pdfWeight: 9 },
            { key: 'end', label: 'End Date', type: 'date', width: 12, pdfWeight: 9 },
            { key: 'hours', label: 'Weekly Hrs', type: 'number', width: 11, pdfWeight: 8 },
            { key: 'stage', label: 'Stage', type: 'status', width: 12, pdfWeight: 9 },
            { key: 'signed_at', label: 'Signed At (Manila)', type: 'date', width: 18, pdfWeight: 12 },
        ],
        rows: offerRows,
    };

    const onboardingRaw = tables.has('wz_recruitment_onboardings')
        ? await safeQuery(
            `SELECT applicant_name, applicant_email, identity_resolution, target_project_id, target_project_name, target_project_role, status, status_reason, updated_at
             FROM wz_recruitment_onboardings ORDER BY updated_at DESC LIMIT 500`,
        )
        : [];
    const onboardingRows = onboardingRaw
        .filter(r => !filters.project || r.target_project_id === filters.project)
        .map(r => [
            String(r.applicant_name ?? ''),
            String(r.applicant_email ?? ''),
            String(r.identity_resolution ?? ''),
            String(r.target_project_name || (r.target_project_id ? project(String(r.target_project_id)) : '')),
            String(r.target_project_role ?? ''),
            String(r.status ?? '').toUpperCase(),
            String(r.status_reason ?? ''),
            formatManilaDateTime(Number(r.updated_at)),
        ]);

    const onboardingSheet: ExportSheet = {
        name: 'Recruitment Onboarding',
        title: 'Recruitment Onboarding Pipeline',
        subtitle: 'Latest 500 applicant onboarding records and activation statuses',
        columns: [
            { key: 'name', label: 'Applicant', type: 'text', width: 20, pdfWeight: 14 },
            { key: 'email', label: 'Email', type: 'text', width: 24, pdfWeight: 17 },
            { key: 'mode', label: 'Identity Mode', type: 'text', width: 20, pdfWeight: 14 },
            { key: 'project', label: 'Target Project', type: 'text', width: 20, pdfWeight: 14 },
            { key: 'role', label: 'Target Role', type: 'text', width: 14, pdfWeight: 10 },
            { key: 'status', label: 'Status', type: 'status', width: 18, pdfWeight: 13 },
            { key: 'reason', label: 'Status Reason', type: 'text', width: 26, pdfWeight: 16 },
            { key: 'updated', label: 'Updated (Manila)', type: 'date', width: 18, pdfWeight: 12 },
        ],
        rows: onboardingRows,
    };

    const appsRaw = tables.has('wz_project_applications')
        ? await safeQuery(
            `SELECT a.user_id, a.project_id, a.status, a.created_at, u.name AS user_name, u.email AS user_email
             FROM wz_project_applications a
             LEFT JOIN users u ON u.id = a.user_id
             ORDER BY a.created_at DESC LIMIT 500`,
        )
        : [];
    const appRows = appsRaw
        .filter(r => (!filters.project || r.project_id === filters.project) && (!filters.employee || r.user_id === filters.employee))
        .map(r => [
            String(r.user_name ?? person(String(r.user_id))),
            String(r.user_email ?? ''),
            project(String(r.project_id)),
            String(r.status ?? '').toUpperCase(),
            formatManilaDateTime(Number(r.created_at)),
        ]);

    const appsSheet: ExportSheet = {
        name: 'Marketplace Apps',
        title: 'Internal Project Applications',
        subtitle: 'Employee applications submitted through the internal project marketplace',
        columns: [
            { key: 'employee', label: 'Employee', type: 'text', width: 22, pdfWeight: 18 },
            { key: 'email', label: 'Email', type: 'text', width: 26, pdfWeight: 22 },
            { key: 'project', label: 'Project', type: 'text', width: 26, pdfWeight: 22 },
            { key: 'status', label: 'Status', type: 'status', width: 15, pdfWeight: 14 },
            { key: 'submitted', label: 'Submitted (Manila)', type: 'date', width: 18, pdfWeight: 16 },
        ],
        rows: appRows,
    };

    const auditRaw = tables.has('audit_log')
        ? await safeQuery('SELECT created_at, actor_id, entity, entity_id, action FROM audit_log ORDER BY created_at DESC LIMIT 500')
        : [];
    const auditRows = auditRaw
        .filter(r => {
            if (filters.allTime) return true;
            const d = day(Number(r.created_at));
            return d >= filters.from && d <= filters.to;
        })
        .map(r => [
            formatManilaIso(Number(r.created_at)),
            r.actor_id ? person(String(r.actor_id)) : 'System',
            String(r.entity ?? ''),
            String(r.entity_id ?? ''),
            String(r.action ?? ''),
        ]);

    const auditSheet: ExportSheet = {
        name: 'Audit Log',
        title: 'Workspace Audit Log',
        subtitle: 'Latest 500 recorded administrative and employee mutations',
        columns: [
            { key: 'at', label: 'Timestamp (Manila)', type: 'date', width: 20, pdfWeight: 16 },
            { key: 'actor', label: 'Actor', type: 'text', width: 20, pdfWeight: 16 },
            { key: 'entity', label: 'Entity', type: 'text', width: 20, pdfWeight: 16 },
            { key: 'entity_id', label: 'Entity ID', type: 'text', width: 28, pdfWeight: 24 },
            { key: 'action', label: 'Action', type: 'text', width: 22, pdfWeight: 18 },
        ],
        rows: auditRows,
    };

    return {
        sheets: [poolSheet, directAssignSheet, offersSheet, onboardingSheet, appsSheet, auditSheet],
        poolCount: poolRows.length,
        directAssignCount: directAssignRows.length,
        offerCount: offerRows.length,
        onboardingCount: onboardingRows.length,
        auditCount: auditRows.length,
    };
}

export async function buildExportReport(
    u: { id: string; role: string; name?: string; email?: string },
    q: URLSearchParams,
): Promise<{ report: ExportReport; format: ExportFormat }> {
    const rawKind = (q.get('kind') || 'tasks').trim().toLowerCase();
    if (!EXPORT_KINDS.includes(rawKind as ExportKind)) {
        fail('Invalid export report type.', 400);
    }
    const kind = rawKind as ExportKind;
    const isAdmin = u.role === 'ADMIN';
    if (ADMIN_ONLY_KINDS.has(kind) && !isAdmin) {
        fail('Administrator access required.', 403);
    }

    const rawFormat = q.get('format')?.trim().toLowerCase();
    const format = (rawFormat || (kind === 'all' ? 'xlsx' : 'csv')) as ExportFormat;
    if (!['xlsx', 'pdf', 'csv'].includes(format)) {
        fail('Invalid export format. Choose xlsx, pdf, or csv.', 400);
    }
    if (kind === 'all' && format === 'csv') {
        fail('CSV supports single-table reports. Choose Excel (.xlsx) or PDF (.pdf) for a full workspace export.', 400);
    }

    const allTime = q.get('all_time') === '1' || q.get('all_time') === 'true';
    const from = allTime ? '1970-01-01' : (q.get('from') || '1970-01-01');
    const to = allTime ? '2100-01-01' : (q.get('to') || '2100-01-01');
    midnight(from);
    midnight(to);

    const filters: EffectiveFilters = {
        allTime,
        from,
        to,
        project: allTime ? '' : (q.get('project') || ''),
        employee: allTime ? '' : (q.get('employee') || ''),
        account: allTime ? '' : (q.get('account') || ''),
        status: allTime ? '' : (q.get('status') || ''),
        search: allTime ? '' : (q.get('search') || '').trim(),
    };

    const data = await snapshot(u) as Row;
    const generatedAtManila = `${formatManilaDateTime(Date.now())} (Asia/Manila)`;
    const generatedBy = u.name || u.email || u.id;
    const filterSummary = buildFilterSummary(filters, data, isAdmin);
    const todayStamp = day();

    const base = {
        kind,
        filenameBase: `aces-${kind}-${todayStamp}`,
        generatedAtManila,
        generatedBy,
        filterSummary,
    };

    if (kind === 'tasks') {
        const res = buildTaskSheets(data, filters);
        return {
            format,
            report: { ...base, title: 'Task Logs Report', subtitle: 'Tasks, durations, approvals, and status summary', sheets: res.sheets },
        };
    }
    if (kind === 'timesheets') {
        const res = buildTimesheetSheets(data, filters);
        return {
            format,
            report: { ...base, title: 'Timesheets Report', subtitle: 'Working time entries and weekly review status', sheets: res.sheets },
        };
    }
    if (kind === 'payroll') {
        const res = buildPayrollSheets(data, filters);
        return {
            format,
            report: { ...base, title: 'Payroll & Invoices Report', subtitle: 'Payable estimates, approved unpaid totals, and paid invoices', sheets: res.sheets },
        };
    }
    if (kind === 'profit') {
        const res = buildProfitSheets(data, filters);
        return {
            format,
            report: { ...base, title: 'Company Profit Report', subtitle: 'Client revenue value, employee costs, and gross margins', sheets: res.sheets },
        };
    }
    if (kind === 'roster') {
        const res = await buildRosterSheets(data, filters);
        return {
            format,
            report: { ...base, title: 'Team, Projects & Contracts Report', subtitle: 'Roster, project setup, work accounts, and contract compliance', sheets: res.sheets },
        };
    }
    if (kind === 'workzone') {
        const res = await buildWorkzoneSheets(data, filters);
        return {
            format,
            report: { ...base, title: 'Workzone Operations Report', subtitle: 'Task pool, direct assignments, offers, recruitment, and audit log', sheets: res.sheets },
        };
    }

    // kind === 'all' (Admin-only Full Workspace Snapshot)
    const tasksRes = buildTaskSheets(data, filters);
    const timesRes = buildTimesheetSheets(data, filters);
    const payrollRes = buildPayrollSheets(data, filters);
    const profitRes = buildProfitSheets(data, filters);
    const rosterRes = await buildRosterSheets(data, filters);
    const wzRes = await buildWorkzoneSheets(data, filters);

    const execSheet: ExportSheet = {
        name: 'Executive Summary',
        title: 'Full Workspace Executive Summary',
        subtitle: 'Cross-module snapshot of tasks, timesheets, payroll, profitability, roster, and Workzone operations',
        kpis: [
            { label: 'Total Tasks', value: tasksRes.taskCount.toLocaleString('en-PH') },
            { label: 'Working Hours', value: `${timesRes.totalHours.toFixed(2)} h` },
            { label: 'Total Paid', value: php(payrollRes.paid) },
            { label: 'Gross Profit', value: php(profitRes.profit) },
            { label: 'Active Employees', value: rosterRes.activeEmployees.toLocaleString('en-PH') },
        ],
        columns: [
            { key: 'module', label: 'Module', type: 'text', width: 22, pdfWeight: 18 },
            { key: 'metric', label: 'Metric', type: 'text', width: 32, pdfWeight: 28 },
            { key: 'value', label: 'Value', type: 'text', align: 'right', width: 22, pdfWeight: 18 },
            { key: 'notes', label: 'Notes', type: 'text', width: 38, pdfWeight: 32 },
        ],
        rows: [
            ['Workforce', 'Total Members', rosterRes.memberCount.toLocaleString('en-PH'), `${rosterRes.activeEmployees} active employees`],
            ['Projects', 'Total Projects', rosterRes.projectCount.toLocaleString('en-PH'), `${rosterRes.accountCount} work accounts`],
            ['Tasks', 'Filtered Tasks', tasksRes.taskCount.toLocaleString('en-PH'), `${tasksRes.approvedCount} approved · ${tasksRes.pendingCount} pending`],
            ['Timesheets', 'Time Entries', timesRes.entryCount.toLocaleString('en-PH'), `${timesRes.totalHours.toFixed(2)} hrs · ${php(timesRes.totalGross)} gross`],
            ['Payroll', 'Estimated Pay', php(payrollRes.estimated), `${payrollRes.lineCount} ledger items`],
            ['Payroll', 'Unpaid Approved Pay', php(payrollRes.unpaidApproved), 'Approved work awaiting payment'],
            ['Payroll', 'Total Paid', php(payrollRes.paid), 'Recorded on immutable payment invoices'],
            ['Company Profit', 'Client Revenue Value', php(profitRes.revenue), 'Approved & paid work with captured client rates'],
            ['Company Profit', 'Gross Profit', php(profitRes.profit), `${profitRes.marginPct.toFixed(1)}% gross margin`],
            ['Workzone', 'Task Pool Items', wzRes.poolCount.toLocaleString('en-PH'), 'Available, claimed, completed, and overdue'],
            ['Workzone', 'Direct Assignments', wzRes.directAssignCount.toLocaleString('en-PH'), 'Latest audited assignment history rows (max 500)'],
            ['Workzone', 'Project Offers', wzRes.offerCount.toLocaleString('en-PH'), 'Direct Workzone & Leads-linked offer records'],
            ['Workzone', 'Recruitment Onboardings', wzRes.onboardingCount.toLocaleString('en-PH'), 'Latest applicant onboarding rows (max 500)'],
            ['Workzone', 'Audit Log Entries', wzRes.auditCount.toLocaleString('en-PH'), 'Latest workspace audit events (max 500)'],
        ],
    };

    return {
        format,
        report: {
            ...base,
            title: 'Full Workspace Report',
            subtitle: 'Complete branded snapshot across all Workhub and Workzone datasets',
            sheets: [
                execSheet,
                ...tasksRes.sheets,
                ...timesRes.sheets,
                ...payrollRes.sheets,
                ...profitRes.sheets,
                ...rosterRes.sheets,
                ...wzRes.sheets,
            ],
        },
    };
}

export function renderExportCsv(report: ExportReport): string {
    const primary = report.sheets[0];
    const rows: unknown[][] = [
        primary.columns.map(c => c.label.toUpperCase()),
        ...primary.rows.map(row => row.map(v => v ?? '')),
    ];
    return csv(rows);
}
