import {stmt,config,fail} from './auth';
import {getClient} from './database';
import {claimsReadTransaction,claimsTransaction} from './claims';
import {ensureClaimsSchema} from './claims-schema.mjs';
import {ensureClaimDetailsSchema} from './claim-details-schema.mjs';
import {reserved} from './wz-owner.mjs';
import {companyProfitRows} from './profit-core.mjs';
import {workspaceRange,taskQuery} from './workspace-query';
import {enrichTaskHours} from './workspace-aggregation';
import type {Row} from '@/lib/workspace-row';
type SnapshotRows = Row[];
export async function snapshot(u: {id:string;role:string;email?:string}, q?: URLSearchParams, opts?: { readOnly?: boolean }) {
  const client = getClient();
  if (!opts?.readOnly) {
    await Promise.all([ensureClaimsSchema(client), ensureClaimDetailsSchema(client)]);
  }
  const range = workspaceRange(q), lightTasks = q?.get('view') === 'tasks';
  const where = u.role === 'ADMIN' ? '' : ' WHERE t.user_id=?', args = u.role === 'ADMIN' ? [] : [u.id];
  const timeRange = lightTasks ? 't.end_ms IS NULL' : range ? '(t.end_ms IS NULL OR (t.start_ms<? AND t.end_ms>?) OR (t.start_ms<? AND t.end_ms>?))' : '1=1';
  const timeArgs = !lightTasks && range ? [range.end,range.start,range.weekEnd,range.weekStart] : [];
  const taskRange = lightTasks ? 't.id IN (SELECT task_id FROM time_entries WHERE end_ms IS NULL)' : range ? '(t.date BETWEEN ? AND ? OR t.id IN (SELECT task_id FROM time_entries t WHERE '+timeRange+'))' : '1=1';
  const taskArgs = !lightTasks && range ? [range.from,range.to,...timeArgs] : [];
  const taskWhere = where + (where ? ' AND ' : ' WHERE ') + "t.status!='FAILED' AND " + taskRange;
  const selectedTasks = 'SELECT t.id FROM task_entries t' + taskWhere;
  const timesWhere = where + (where ? ' AND ' : ' WHERE ') + "(t.task_id IS NULL OR NOT EXISTS(SELECT 1 FROM task_entries f WHERE f.id=t.task_id AND f.status='FAILED')) AND (" + timeRange + ' OR t.task_id IN (' + selectedTasks + '))';
  const isAdmin = u.role === 'ADMIN';
  const checkSuperAdmin = isAdmin && reserved(u.email ?? '');

  const buildBatch = () => {
    const entries: { key: string; s: ReturnType<typeof stmt> }[] = [
      { key: 'due', s: stmt("SELECT 1 FROM task_pool WHERE status='CLAIMED' AND overdue=0 AND deadline_at<=? LIMIT 1", Date.now()) },
      {
        key: 'task_pool',
        s: stmt(`SELECT p.*,d.english_subtitles,CASE WHEN d.requested_by=p.claimed_by THEN d.extension_hours END AS extension_hours,CASE WHEN d.requested_by=p.claimed_by THEN d.extension_reason END AS extension_reason,CASE WHEN d.requested_by=p.claimed_by THEN d.extension_status END AS extension_status,(SELECT notes FROM task_entries t WHERE t.id=p.task_entry_id) AS task_notes,(SELECT status FROM task_entries t WHERE t.id=p.task_entry_id) AS task_status FROM task_pool p LEFT JOIN task_pool_details d ON d.pool_id=p.id WHERE ${isAdmin?'1=1':`p.claimed_by=? OR (p.status='AVAILABLE' AND EXISTS(SELECT 1 FROM project_task_claiming c WHERE c.project_id=p.project_id AND c.enabled=1) AND EXISTS(SELECT 1 FROM projects x WHERE x.id=p.project_id AND x.status='active') AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=p.account_id AND a.active=1) AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.project_id) AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=p.account_id) AND EXISTS(SELECT 1 FROM project_assignments WHERE project_id=p.project_id AND user_id=?) AND EXISTS(SELECT 1 FROM account_assignments WHERE account_id=p.account_id AND user_id=?))`} ORDER BY p.created_at,p.id`, ...(isAdmin?[]:[u.id,u.id,u.id])),
      },
      { key: 'users', s: stmt('SELECT id,name,email,role,active,(SELECT deleted_at FROM deleted_records WHERE entity=\'users\' AND entity_id=users.id) AS deleted_at FROM users' + (isAdmin ? '' : ' WHERE id=?'), ...args) },
      { key: 'projects', s: stmt('SELECT p.*,(SELECT json_extract(data,\'$.fields\') FROM wz_spaces WHERE scope=p.id) AS task_fields,(SELECT deleted_at FROM deleted_records WHERE entity=\'projects\' AND entity_id=p.id) AS deleted_at,COALESCE(ea.enabled,0) AS employee_approval_enabled,COALESCE(s.enabled,0) AS time_tracking_enabled,COALESCE(l.work_enabled,0) AS work_enabled,COALESCE(l.work_url,\'\') AS work_url,COALESCE(l.assistant_enabled,0) AS assistant_enabled,COALESCE(l.assistant_url,\'\') AS assistant_url FROM projects p LEFT JOIN project_employee_approval ea ON ea.project_id=p.id LEFT JOIN project_time_tracking s ON s.project_id=p.id LEFT JOIN project_links l ON l.project_id=p.id' + (isAdmin ? '' : ' WHERE p.id IN (SELECT project_id FROM project_assignments WHERE user_id=?)'), ...args) },
      { key: 'accounts', s: stmt('SELECT accounts.*,(SELECT deleted_at FROM deleted_work_accounts WHERE account_id=accounts.id) AS deleted_at FROM accounts' + (isAdmin ? '' : ' WHERE id IN (SELECT a.account_id FROM account_assignments a JOIN project_assignments m ON m.user_id=a.user_id AND m.project_id=accounts.project_id WHERE a.user_id=?)'), ...args) },
      { key: 'assignments', s: stmt('SELECT * FROM project_assignments' + (isAdmin ? '' : ' WHERE user_id=?'), ...args) },
      { key: 'account_assignments', s: stmt('SELECT * FROM account_assignments' + (isAdmin ? '' : ' WHERE user_id=? AND EXISTS(SELECT 1 FROM accounts a JOIN project_assignments m ON m.project_id=a.project_id WHERE a.id=account_assignments.account_id AND m.user_id=account_assignments.user_id)'), ...args) },
      { key: 'tasks', s: stmt('SELECT t.*,EXISTS(SELECT 1 FROM payment_invoice_items i WHERE i.task_id=t.id OR i.time_entry_id IN (SELECT id FROM time_entries WHERE task_id=t.id)) AS invoice_locked,EXISTS(SELECT 1 FROM task_hour_reviews r WHERE r.task_id=t.id AND r.status=\'APPROVED\') AS review_approved,EXISTS(SELECT 1 FROM deleted_task_sync d WHERE d.task_id=t.id) AS removal_pending,(SELECT invoice_id FROM payment_tasks WHERE task_id=t.id) AS paid_invoice_id,(SELECT COALESCE(SUM((end_ms-start_ms)/1000),0) FROM time_entries WHERE task_id=t.id AND end_ms IS NOT NULL) AS spent_seconds FROM task_entries t' + taskWhere + ' ORDER BY date DESC,created_at DESC,t.id DESC', ...args,...taskArgs) },
      { key: 'times', s: stmt('SELECT t.*,(SELECT invoice_id FROM payment_times WHERE time_entry_id=t.id) AS paid_invoice_id FROM time_entries t' + timesWhere + ' ORDER BY start_ms DESC', ...args,...timeArgs,...args,...taskArgs) },
      { key: 'sheets', s: stmt('SELECT t.* FROM timesheets t' + where + ' ORDER BY week_start DESC', ...args) },
      { key: 'claimSettings', s: stmt('SELECT * FROM project_task_claiming') },
      { key: 'taskTargets', s: stmt('SELECT project_id,target FROM project_task_targets') },
      { key: 'reviews', s: stmt('SELECT r.* FROM task_hour_reviews r WHERE r.task_id IN ('+selectedTasks+')', ...args,...taskArgs) },
    ];
    if (!lightTasks) {
      entries.push(
        { key: 'invoices', s: stmt('SELECT t.*,(SELECT deleted_at FROM deleted_records WHERE entity=\'invoices\' AND entity_id=t.id) AS deleted_at FROM payment_invoices t' + where + ' ORDER BY paid_at DESC,number DESC', ...args) },
        { key: 'invoice_items', s: stmt('SELECT t.* FROM payment_invoice_items t' + where, ...args) },
      );
    }
    if (isAdmin) {
      entries.push(
        { key: 'sync', s: stmt("SELECT task_id,status,last_error,updated_at FROM sync_jobs UNION ALL SELECT task_id,CASE WHEN last_error IS NULL THEN 'pending' ELSE 'error' END,last_error,updated_at FROM deleted_task_sync") },
        { key: 'settings', s: stmt("SELECT key,value FROM settings WHERE key IN ('spreadsheet_id','sync_last_run')") },
        { key: 'clientRates', s: stmt('SELECT * FROM project_client_rates') },
      );
      if (!lightTasks) {
        entries.push({ key: 'workClientRates', s: stmt('SELECT * FROM work_client_rates') });
      }
      if (checkSuperAdmin) {
        entries.push({ key: 'superAdmin', s: stmt('SELECT 1 FROM wz_owner WHERE user_id=?', u.id) });
      }
    }
    return entries;
  };

  const runRead = async () => {
    const entries = buildBatch();
    const res = await client.batch(entries.map(e => e.s), 'read');
    return Object.fromEntries(entries.map((e, i) => [e.key, res[i].rows as SnapshotRows])) as Record<string, SnapshotRows>;
  };

  let rows = await runRead();
  if (rows.due.length && !opts?.readOnly) {
    await claimsTransaction(async () => {});
    rows = await runRead();
  }

  const task_pool = rows.task_pool.map(p => {
    if (isAdmin) return p;
    const safe = { ...p };
    delete safe.created_by;
    delete safe.expiry_count;
    return safe;
  });
  const claimSettingsMap = new Map(rows.claimSettings.map(c => [c.project_id, c]));
  const taskTargetsMap = new Map(rows.taskTargets.map(row => [row.project_id, row.target]));
  let projects: Row[] = rows.projects.map(p => {
    const c = claimSettingsMap.get(p.id);
    return { ...p, task_target: taskTargetsMap.get(p.id) ?? null, claiming_enabled: c?.enabled ?? 0, claim_deadline_hours: c?.deadline_hours ?? 24, claim_max_active: c?.max_active ?? 1 };
  });
  const claimMap = new Map(task_pool.map(c => [c.task_entry_id, c]));
  const baseTasks = rows.tasks.map(t => {
    const c = claimMap.get(t.id);
    return { ...t, claim_id: c?.id ?? null, claim_status: c?.status ?? null, claim_deadline_at: c?.deadline_at ?? null, claim_overdue: c?.overdue ?? 0 };
  });
  const tasks = enrichTaskHours(baseTasks, rows.times, rows.reviews, rows.sheets);
  const settingsMap = isAdmin ? new Map(rows.settings.map(r => [String(r.key), r.value])) : null;
  const result = {
    task_pool,
    claim_counts: isAdmin ? { overdue: task_pool.filter(p => p.overdue === 1).length, expired: task_pool.reduce((n, p) => n + Number(p.expiry_count ?? 0), 0) } : undefined,
    user: u,
    users: rows.users,
    projects,
    accounts: rows.accounts,
    assignments: rows.assignments,
    account_assignments: rows.account_assignments,
    tasks,
    times: rows.times,
    sheets: rows.sheets,
    invoices: lightTasks ? [] : rows.invoices,
    invoice_items: lightTasks ? [] : rows.invoice_items,
    sync: isAdmin ? rows.sync : [],
    settings: isAdmin ? {
      spreadsheet_id: settingsMap?.get('spreadsheet_id') ?? '',
      google_configured: false,
      sync_last_run: settingsMap?.get('sync_last_run') ?? null,
      sheets_configured: !!config('GOOGLE_SERVICE_ACCOUNT_JSON'),
      google_only: false,
    } : {},
    super_admin: checkSuperAdmin ? !!rows.superAdmin?.[0] : false,
  };
  if (isAdmin) {
    const clientRates = rows.clientRates;
    const optRes = await client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('wz_links','wz_staffing')");
    const optNames = new Set(optRes.rows.map(r => String(r.name)));
    const linkedProjects = new Set<string>();
    const staffedProjects = new Set<string>();
    if (optNames.has('wz_links')) {
      const lr = await client.execute('SELECT project_id FROM wz_links');
      for (const r of lr.rows) linkedProjects.add(String(r.project_id));
    }
    if (optNames.has('wz_staffing')) {
      const sr = await client.execute('SELECT DISTINCT ws.project_id FROM wz_staffing ws, json_each(ws.needs)');
      for (const r of sr.rows) staffedProjects.add(String(r.project_id));
    }
    projects = projects.map(p => {
      const pid = String(p.id);
      const isLinked = linkedProjects.has(pid);
      return {
        ...p,
        client_rate_cents: clientRates.find(r => r.project_id === p.id)?.rate_cents ?? null,
        is_leads_linked: isLinked,
        project_source: isLinked ? 'leads_linked' : 'direct',
        has_staffing_requirements: staffedProjects.has(pid),
        requires_workforce_approval: isLinked,
      };
    });
    result.projects = projects;
    return { ...result, profit_rows: lightTasks ? [] : companyProfitRows(result, rows.workClientRates ?? []) };
  }
  return result;
}

const TASK_SELECT = 'SELECT t.*,EXISTS(SELECT 1 FROM payment_invoice_items i WHERE i.task_id=t.id OR i.time_entry_id IN (SELECT id FROM time_entries WHERE task_id=t.id)) AS invoice_locked,EXISTS(SELECT 1 FROM task_hour_reviews r WHERE r.task_id=t.id AND r.status=\'APPROVED\') AS review_approved,EXISTS(SELECT 1 FROM deleted_task_sync d WHERE d.task_id=t.id) AS removal_pending,(SELECT invoice_id FROM payment_tasks WHERE task_id=t.id) AS paid_invoice_id,(SELECT COALESCE(SUM((end_ms-start_ms)/1000),0) FROM time_entries WHERE task_id=t.id AND end_ms IS NOT NULL) AS spent_seconds FROM task_entries t';

export async function employeeTaskArchive(u: {id:string;role:string}, page: number) {
 if (u.role !== 'EMPLOYEE') fail('Employee access required.',403);
 const limit = 25;
 return claimsReadTransaction(async tx => {
    const [count, entries] = await tx.batch([
        stmt("SELECT COUNT(*) AS total FROM task_entries WHERE user_id=? AND status='FAILED'",u.id),
        stmt(`SELECT t.id,t.video_id,t.date,t.updated_at,t.notes,p.name AS project,a.name AS account
              FROM task_entries t JOIN projects p ON p.id=t.project_id JOIN accounts a ON a.id=t.account_id
              WHERE t.user_id=? AND t.status='FAILED' ORDER BY t.updated_at DESC,t.id DESC LIMIT ? OFFSET ?`,u.id,limit,page*limit)
    ]);
    return {tasks:entries.rows,total:Number(count.rows[0].total),limit};
 });
}

export async function taskPage(u: {id:string;role:string}, params: URLSearchParams) {
 const query = taskQuery(params,u);
 return claimsReadTransaction(async tx => {
  const joins = ' JOIN users u ON u.id=t.user_id JOIN accounts a ON a.id=t.account_id';
  // Two batches preserve one read snapshot without a network round trip per query.
  const summaryGroups = u.role === 'ADMIN' ? [['employee','user_id'],['project','project_id'],['account','account_id']] : [];
  const results = await tx.batch([
    stmt('SELECT COUNT(*) AS n FROM task_entries t'+joins+query.where,...query.args),
    stmt(TASK_SELECT+joins+query.where+' ORDER BY '+query.order+' LIMIT ? OFFSET ?',...query.args,query.limit,query.page*query.limit),
    ...summaryGroups.map(([,column]) => stmt(`SELECT t.${column} AS id,COUNT(*) AS tasks,
      SUM(t.status='PENDING') AS pending,SUM(t.status='APPROVED') AS approved,
      SUM(t.status='RETURNED') AS returned,SUM(t.status='SKIPPED (NO CHANGES)') AS skipped,
      SUM(t.duration_seconds) AS video_seconds,
      SUM((SELECT COALESCE(SUM((end_ms-start_ms)/1000),0) FROM time_entries WHERE task_id=t.id AND end_ms IS NOT NULL)) AS spent_seconds
      FROM task_entries t`+joins+query.where+` GROUP BY t.${column}`,...query.args))
  ]);
  const total = Number(results[0].rows[0].n), tasks = results[1].rows as SnapshotRows;
  const summaries: Record<string,SnapshotRows> = Object.fromEntries(summaryGroups.map(([group],i) => [group,results[i+2].rows as SnapshotRows]));
  if(!tasks.length) return {tasks:[],times:[],summaries,total,page:query.page,limit:query.limit};
  const marks = tasks.map(()=>'?').join(','), ids = tasks.map(t=>t.id);
  const [times,reviews,sheets,claims] = (await tx.batch([
    stmt('SELECT t.*,(SELECT invoice_id FROM payment_times WHERE time_entry_id=t.id) AS paid_invoice_id FROM time_entries t WHERE task_id IN ('+marks+')',...ids),
    stmt('SELECT * FROM task_hour_reviews WHERE task_id IN ('+marks+')',...ids),
    stmt('SELECT * FROM timesheets WHERE user_id IN (SELECT user_id FROM task_entries WHERE id IN ('+marks+'))',...ids),
    stmt('SELECT * FROM task_pool WHERE task_entry_id IN ('+marks+')',...ids)
  ])).map(result => result.rows as SnapshotRows);
  const claimMap = new Map(claims.map(c=>[c.task_entry_id,c]));
  const enriched = enrichTaskHours(tasks,times,reviews,sheets).map(t=>{const c=claimMap.get(t.id);return {...t,claim_id:c?.id??null,claim_status:c?.status??null,claim_deadline_at:c?.deadline_at??null,claim_overdue:c?.overdue??0};});
  return {tasks:enriched,times,summaries,total,page:query.page,limit:query.limit};
 });
}
