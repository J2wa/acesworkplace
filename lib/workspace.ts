import { employeeRateField, withEmployeeRate } from './employee-rates';
import {platformUrl} from './platform-url';
import {stmt,fail} from './auth';
import {getClient} from './database';
import {claimsReadTransaction,claimsTransaction} from './claims';
import {ensureClaimsSchema} from './claims-schema.mjs';
import {ensureClaimDetailsSchema} from './claim-details-schema.mjs';
import {reserved} from './wz-owner.mjs';
import {companyProfitRows} from './profit-core.mjs';
import {workspaceRange,taskQuery} from './workspace-query';
import {enrichTaskHours} from './workspace-aggregation';
import {computeProfileCompletion, profilePhotoUrl} from './profile';
import type {Row} from '@/lib/workspace-row';
type SnapshotRows = Row[];
const EXPECTED_OPTIONAL_TABLES = [
  'user_profiles',
  'wz_staff',
  'payout_profiles',
  'payout_profile_details',
  'payment_proofs',
  'payment_invoice_metadata',
  'payment_invoice_emails',
  'wz_links',
  'wz_staffing',
  'work_account_controls',
  'work_account_credentials',
  'project_account_claiming',
  'approved_shared_accounts',
  'dedicated_accounts',
  'wz_spaces',
  'wz_roles',
  'user_onboarding',
  'contract_templates',
  'contract_assignments',
  'contract_signatures',
  'wz_recruitment_onboardings',
] as const;
const OPTIONAL_TABLES_SQL = `SELECT name FROM sqlite_master WHERE type IN ('table','view') AND name IN (${EXPECTED_OPTIONAL_TABLES.map(name => `'${name}'`).join(',')})`;
const optionalTablesCache = new WeakMap<object, { names: Set<string>; expiresAt: number }>();

async function getOptionalTables(client: ReturnType<typeof getClient>): Promise<Set<string>> {
  const cached = optionalTablesCache.get(client);
  if (cached && Date.now() < cached.expiresAt) return cached.names;
  const res = await client.execute(OPTIONAL_TABLES_SQL);
  const names = new Set(res.rows.map(r => String(r.name)));
  if (names.size === EXPECTED_OPTIONAL_TABLES.length) {
    optionalTablesCache.set(client, { names, expiresAt: Infinity });
  } else if (process.env.NODE_ENV === 'production') {
    optionalTablesCache.set(client, { names, expiresAt: Date.now() + 60_000 });
  }
  return names;
}

export async function snapshot(u: {id:string;role:string;email?:string}, q?: URLSearchParams, opts?: { readOnly?: boolean }) {
  const client = getClient();
  if (!opts?.readOnly) {
    await Promise.all([ensureClaimsSchema(client), ensureClaimDetailsSchema(client)]);
  }
  const optNames = await getOptionalTables(client);
  const hasUserProfiles = optNames.has('user_profiles');
  const hasWzStaff = optNames.has('wz_staff');
  const hasPayoutProfiles = optNames.has('payout_profiles');
  const hasPayoutDetails = optNames.has('payout_profile_details');
  const hasPaymentProofs = optNames.has('payment_proofs');
  const hasInvoiceMeta = optNames.has('payment_invoice_metadata');
  const hasInvoiceEmails = optNames.has('payment_invoice_emails');
  const hasWorkAccountCredentials = optNames.has('work_account_credentials');
  const hasAccountClaiming = optNames.has('project_account_claiming');
  const hasSharedAccountsView = optNames.has('approved_shared_accounts');
  const hasDedicatedAccountsView = optNames.has('dedicated_accounts');
  const hasWzSpaces = optNames.has('wz_spaces');
  const hasWzRoles = optNames.has('wz_roles');
  const hasUserOnboarding = optNames.has('user_onboarding');
  const hasContracts =
    optNames.has('contract_templates') &&
    optNames.has('contract_assignments') &&
    optNames.has('contract_signatures');
  const hasWzRecruitmentOnboardings = optNames.has('wz_recruitment_onboardings');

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

  const userPhotoSelect = `${hasUserProfiles ? 'up.photo_updated_at' : 'NULL'} AS photo_updated_at, ${hasWzStaff ? 'ws.photo' : 'NULL'} AS staff_photo${isAdmin && hasWzStaff ? ', ws.department, ws.position, ws.employment, ws.availability, ws.code' : ''}`;
  const userPhotoJoins = `${hasUserProfiles ? ' LEFT JOIN user_profiles up ON up.user_id=users.id' : ''}${hasWzStaff ? ' LEFT JOIN wz_staff ws ON ws.user_id=users.id' : ''}`;

  const invoiceMetaCols = hasInvoiceMeta
    ? `, m.project_id AS meta_project_id, m.project_name AS meta_project_name, m.pay_basis AS meta_pay_basis, m.period_type, m.period_from, m.period_to, m.period_label, m.subtotal_cents, m.adjustment_cents, m.adjustment_reason, m.payout_bank_name, m.payout_account_name, m.payout_account_number_masked, m.paid_by_name, m.paid_by_email`
    : '';
  const invoiceMetaJoin = hasInvoiceMeta ? ' LEFT JOIN payment_invoice_metadata m ON m.invoice_id=t.id' : '';
  const invoiceProofCol = hasPaymentProofs ? ', CASE WHEN pp.invoice_id IS NOT NULL THEN 1 ELSE 0 END AS has_proof' : ', 0 AS has_proof';
  const invoiceProofJoin = hasPaymentProofs ? ' LEFT JOIN payment_proofs pp ON pp.invoice_id=t.id' : '';
  const invoiceEmailCols = hasInvoiceEmails
    ? ', em.state AS email_state, em.attempts AS email_attempts, em.last_error AS email_last_error, em.sent_at AS email_sent_at, em.delivery_channel AS email_delivery_channel'
    : ', NULL AS email_state, 0 AS email_attempts, NULL AS email_last_error, NULL AS email_sent_at, NULL AS email_delivery_channel';
  const invoiceEmailJoin = hasInvoiceEmails ? ' LEFT JOIN payment_invoice_emails em ON em.invoice_id=t.id' : '';

  const hasDedicatedAccounts = optNames.has('work_account_controls');
  const accountSetting = !isAdmin && hasDedicatedAccounts && hasAccountClaiming
    ? '(SELECT c.enabled FROM project_account_claiming c WHERE c.project_id=p.id) AS account_claiming,'
    : '';
  const projectRoleSelect = !isAdmin && hasWzRoles
    ? "COALESCE((SELECT r.role FROM wz_roles r WHERE r.project_id=p.id AND r.user_id=?),'Contributor') AS project_role,"
    : '';
  const projectRoleArgs = !isAdmin && hasWzRoles ? [u.id] : [];
  const availableAccountSelect = !isAdmin && hasDedicatedAccounts && hasWorkAccountCredentials && hasDedicatedAccountsView && hasAccountClaiming
    ? "(SELECT COUNT(*) FROM accounts a LEFT JOIN work_account_controls wc ON wc.account_id=a.id WHERE a.project_id=p.id AND a.active=1 AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts dw WHERE dw.account_id=a.id) AND NOT EXISTS(SELECT 1 FROM account_assignments aa WHERE aa.account_id=a.id) AND COALESCE(wc.reserved,0)=0 AND COALESCE(wc.rotation_required,0)=0 AND EXISTS(SELECT 1 FROM work_account_credentials wcr WHERE wcr.account_id=a.id)) AS available_account_count,"
    : '0 AS available_account_count,';
  const spaceCols = hasWzSpaces
    ? "json_extract(ws_p.data,'$.fields') AS task_fields,json_extract(ws_p.data,'$.category') AS category,json_extract(ws_p.data,'$.status') AS phase,json_extract(ws_p.data,'$.due') AS due,json_extract(ws_p.data,'$.icon') AS icon,"
    : 'NULL AS task_fields,NULL AS category,NULL AS phase,NULL AS due,NULL AS icon,';
  const spaceJoin = hasWzSpaces ? ' LEFT JOIN wz_spaces ws_p ON ws_p.scope=p.id' : '';
  const accountMetaCols = [
    hasDedicatedAccounts && hasDedicatedAccountsView
      ? 'EXISTS(SELECT 1 FROM dedicated_accounts da WHERE da.id=accounts.id) AS dedicated,'
      : '',
    hasDedicatedAccounts
      ? 'COALESCE((SELECT s.reserved FROM work_account_controls s WHERE s.account_id=accounts.id),0) AS reserved,COALESCE((SELECT s.rotation_required FROM work_account_controls s WHERE s.account_id=accounts.id),0) AS rotation_required,'
      : '0 AS reserved,0 AS rotation_required,',
    hasWorkAccountCredentials
      ? 'EXISTS(SELECT 1 FROM work_account_credentials wc WHERE wc.account_id=accounts.id) AS configured,'
      : '0 AS configured,',
    hasSharedAccountsView
      ? 'EXISTS(SELECT 1 FROM approved_shared_accounts sa WHERE sa.account_id=accounts.id) AS shared,'
      : '0 AS shared,',
    '(SELECT COUNT(*) FROM account_assignments aa WHERE aa.account_id=accounts.id) AS owners_count,',
  ].join('');
  const pendingOnboardingClauses: string[] = [];
  if (hasUserOnboarding) {
    pendingOnboardingClauses.push(
      'EXISTS(SELECT 1 FROM user_onboarding uo WHERE uo.user_id=u.id AND uo.require_password_change=1)',
    );
  }
  if (hasContracts) {
    pendingOnboardingClauses.push(
      'EXISTS(SELECT 1 FROM contract_templates ct WHERE NOT EXISTS(SELECT 1 FROM contract_assignments ca JOIN contract_signatures cs ON cs.assignment_id=ca.id WHERE ca.template_id=ct.id AND ca.user_id=u.id))',
    );
  }
  if (hasWzRecruitmentOnboardings) {
    pendingOnboardingClauses.push(
      "EXISTS(SELECT 1 FROM wz_recruitment_onboardings ro WHERE ro.workzone_user_id=u.id AND ro.status IN ('shortlisted','onboarding_invited','email_verified','contract_pending','ready_for_activation'))",
    );
  }
  const buildBatch = () => {
    const entries: { key: string; s: ReturnType<typeof stmt> }[] = [
      { key: 'due', s: stmt("SELECT 1 FROM task_pool WHERE status='CLAIMED' AND overdue=0 AND deadline_at<=? LIMIT 1", Date.now()) },
      {
        key: 'task_pool',
        s: stmt(`SELECT p.*,d.english_subtitles,CASE WHEN d.requested_by=p.claimed_by THEN d.extension_hours END AS extension_hours,CASE WHEN d.requested_by=p.claimed_by THEN d.extension_reason END AS extension_reason,CASE WHEN d.requested_by=p.claimed_by THEN d.extension_status END AS extension_status,(SELECT notes FROM task_entries t WHERE t.id=p.task_entry_id) AS task_notes,(SELECT status FROM task_entries t WHERE t.id=p.task_entry_id) AS task_status FROM task_pool p LEFT JOIN task_pool_details d ON d.pool_id=p.id WHERE ${isAdmin?'1=1':`p.claimed_by=? OR (p.status='AVAILABLE' AND EXISTS(SELECT 1 FROM project_task_claiming c WHERE c.project_id=p.project_id AND c.enabled=1) AND EXISTS(SELECT 1 FROM projects x WHERE x.id=p.project_id AND x.status='active') AND EXISTS(SELECT 1 FROM accounts a WHERE a.id=p.account_id AND a.active=1) AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.project_id) AND NOT EXISTS(SELECT 1 FROM deleted_work_accounts WHERE account_id=p.account_id) AND EXISTS(SELECT 1 FROM project_assignments WHERE project_id=p.project_id AND user_id=?) AND EXISTS(SELECT 1 FROM account_assignments WHERE account_id=p.account_id AND user_id=?))`} ORDER BY p.created_at,p.id`, ...(isAdmin?[]:[u.id,u.id,u.id])),
      },
      { key: 'users', s: stmt(`SELECT users.id,users.name,users.email,users.role,users.active,(SELECT deleted_at FROM deleted_records WHERE entity='users' AND entity_id=users.id) AS deleted_at,${userPhotoSelect} FROM users${userPhotoJoins}` + (isAdmin ? '' : ' WHERE users.id=?'), ...args) },
      { key: 'projects', s: stmt('SELECT p.*,' + accountSetting + projectRoleSelect + availableAccountSelect + spaceCols + '(SELECT deleted_at FROM deleted_records WHERE entity=\'projects\' AND entity_id=p.id) AS deleted_at,COALESCE(ea.enabled,0) AS employee_approval_enabled,COALESCE(s.enabled,0) AS time_tracking_enabled,COALESCE(l.work_enabled,0) AS work_enabled,COALESCE(l.work_url,\'\') AS work_url,COALESCE(l.assistant_enabled,0) AS assistant_enabled,COALESCE(l.assistant_url,\'\') AS assistant_url FROM projects p' + spaceJoin + ' LEFT JOIN project_employee_approval ea ON ea.project_id=p.id LEFT JOIN project_time_tracking s ON s.project_id=p.id LEFT JOIN project_links l ON l.project_id=p.id' + (isAdmin ? '' : ' WHERE p.id IN (SELECT project_id FROM project_assignments WHERE user_id=?)'), ...projectRoleArgs, ...args) },
      { key: 'accounts', s: stmt('SELECT accounts.*,' + accountMetaCols + '(SELECT deleted_at FROM deleted_work_accounts WHERE account_id=accounts.id) AS deleted_at FROM accounts' + (isAdmin ? '' : ' WHERE id IN (SELECT a.account_id FROM account_assignments a JOIN project_assignments m ON m.user_id=a.user_id AND m.project_id=accounts.project_id WHERE a.user_id=?)'), ...args) },
      { key: 'assignments', s: stmt('SELECT * FROM project_assignments' + (isAdmin ? '' : ' WHERE user_id=?'), ...args) },
      { key: 'account_assignments', s: stmt('SELECT * FROM account_assignments' + (isAdmin ? '' : ' WHERE user_id=? AND EXISTS(SELECT 1 FROM accounts a JOIN project_assignments m ON m.project_id=a.project_id WHERE a.id=account_assignments.account_id AND m.user_id=account_assignments.user_id)'), ...args) },
      { key: 'tasks', s: stmt('SELECT t.*,'+employeeRateField('task')+',EXISTS(SELECT 1 FROM payment_invoice_items i WHERE i.task_id=t.id OR i.time_entry_id IN (SELECT id FROM time_entries WHERE task_id=t.id)) AS invoice_locked,EXISTS(SELECT 1 FROM task_hour_reviews r WHERE r.task_id=t.id AND r.status=\'APPROVED\') AS review_approved,(SELECT invoice_id FROM payment_tasks WHERE task_id=t.id) AS paid_invoice_id,(SELECT COALESCE(SUM((end_ms-start_ms)/1000),0) FROM time_entries WHERE task_id=t.id AND end_ms IS NOT NULL) AS spent_seconds FROM task_entries t' + taskWhere + ' ORDER BY date DESC,created_at DESC,t.id DESC', ...args,...taskArgs) },
      { key: 'times', s: stmt('SELECT t.*,'+employeeRateField('time')+',(SELECT invoice_id FROM payment_times WHERE time_entry_id=t.id) AS paid_invoice_id FROM time_entries t' + timesWhere + ' ORDER BY start_ms DESC', ...args,...timeArgs,...args,...taskArgs) },
      { key: 'sheets', s: stmt('SELECT t.* FROM timesheets t' + where + ' ORDER BY week_start DESC', ...args) },
      { key: 'claimSettings', s: stmt('SELECT * FROM project_task_claiming') },
      { key: 'taskTargets', s: stmt('SELECT project_id,target FROM project_task_targets') },
      { key: 'reviews', s: stmt('SELECT r.* FROM task_hour_reviews r WHERE r.task_id IN ('+selectedTasks+')', ...args,...taskArgs) },
    ];
    if (hasPayoutProfiles) {
      const payoutSelect = hasPayoutDetails
        ? 'p.user_id, p.bank_name, p.account_name, CASE WHEN length(trim(COALESCE(p.qr_image,\'\')))>0 THEN \'data:image/present\' ELSE \'\' END AS qr_image, COALESCE(d.account_number,\'\') AS account_number'
        : 'p.user_id, p.bank_name, p.account_name, CASE WHEN length(trim(COALESCE(p.qr_image,\'\')))>0 THEN \'data:image/present\' ELSE \'\' END AS qr_image, \'\' AS account_number';
      const payoutJoin = hasPayoutDetails ? ' LEFT JOIN payout_profile_details d ON d.user_id=p.user_id' : '';
      entries.push({
        key: 'payoutStatus',
        s: stmt(`SELECT ${payoutSelect} FROM payout_profiles p${payoutJoin}` + (isAdmin ? '' : ' WHERE p.user_id=?'), ...args),
      });
    }
    if (!lightTasks) {
      entries.push(
        { key: 'invoices', s: stmt(`SELECT t.*,(SELECT deleted_at FROM deleted_records WHERE entity='invoices' AND entity_id=t.id) AS deleted_at${invoiceMetaCols}${invoiceProofCol}${invoiceEmailCols} FROM payment_invoices t${invoiceMetaJoin}${invoiceProofJoin}${invoiceEmailJoin}` + where + ' ORDER BY paid_at DESC,number DESC', ...args) },
        { key: 'invoice_items', s: stmt('SELECT t.* FROM payment_invoice_items t' + where, ...args) },
      );
    }
    if (isAdmin) {
      entries.push(
        { key: 'clientRates', s: stmt('SELECT * FROM project_client_rates') },
      );
      if (pendingOnboardingClauses.length > 0) {
        entries.push({
          key: 'pendingOnboarding',
          s: stmt(
            `SELECT u.id FROM users u WHERE u.role='EMPLOYEE' AND u.active=1 AND NOT EXISTS(SELECT 1 FROM deleted_records d WHERE d.entity='users' AND d.entity_id=u.id) AND (${pendingOnboardingClauses.join(' OR ')})`,
          ),
        });
      }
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

  const users = rows.users.map(r => {
    const uid = String(r.id);
    const photo = profilePhotoUrl(uid, r.photo_updated_at, r.staff_photo);
    return {
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      active: r.active,
      deleted_at: r.deleted_at,
      photo,
      ...(isAdmin && hasWzStaff
        ? {
            department: r.department ?? '',
            position: r.position ?? '',
            employment: r.employment ?? '',
            availability: r.availability ?? '',
            code: r.code ?? '',
          }
        : {}),
    };
  });
  const currentUserPhoto = users.find(r => String(r.id) === u.id)?.photo ?? null;

  const payoutRowsByUser = new Map<string, Row>();
  for (const r of rows.payoutStatus ?? []) {
    payoutRowsByUser.set(String(r.user_id), r);
  }
  const profile_completion = computeProfileCompletion(payoutRowsByUser.get(u.id));

  const task_pool = rows.task_pool.map(p => {
    if (isAdmin) return p;
    const safe = { ...p };
    delete safe.created_by;
    delete safe.expiry_count;
    return safe;
  });
  const claimSettingsMap = new Map(rows.claimSettings.map(c => [c.project_id, c]));
  const taskTargetsMap = new Map(rows.taskTargets.map(row => [row.project_id, row.target]));
  const accountsByProject = new Map<string, Row[]>();
  const owned = new Map<string, 'start' | 'support'>();
  for (const a of rows.accounts) {
    const pid = String(a.project_id);
    const list = accountsByProject.get(pid);
    if (list) list.push(a);
    else accountsByProject.set(pid, [a]);
    if (isAdmin || !a.dedicated || owned.get(pid) === 'start') continue;
    owned.set(pid, a.active && !a.deleted_at ? 'start' : 'support');
  }
  let projects: Row[] = rows.projects.map(p => {
    const c = claimSettingsMap.get(p.id);
    const pid = String(p.id);
    let work_action_reason: string | undefined;
    const availableCount = Number(p.available_account_count ?? 0);
    if (!isAdmin && p.status === 'active' && !p.deleted_at) {
      const account = owned.get(pid);
      if (account) p.work_action = account;
      else if (p.account_claiming != null) p.work_action = p.account_claiming ? 'claim' : 'support';
      const activeDedicated = (accountsByProject.get(pid) ?? []).filter(
        a => a.dedicated && a.active && !a.deleted_at,
      );
      if (p.work_action === 'start') {
        if (hasDedicatedAccounts && activeDedicated.length > 0 && activeDedicated.every(a => Number(a.rotation_required) === 1)) {
          work_action_reason = 'rotation_required';
        } else if (!hasDedicatedAccounts && !platformUrl(p.work_url)) {
          work_action_reason = 'no_work_url';
        } else {
          work_action_reason = 'ready';
        }
      } else if (p.work_action === 'claim') {
        work_action_reason = availableCount > 0 ? 'claim_available' : 'all_assigned';
      } else if (p.work_action === 'support') {
        if (account === 'support') work_action_reason = 'account_disabled';
        else if (p.account_claiming != null && !p.account_claiming) work_action_reason = 'claiming_disabled';
        else work_action_reason = 'no_work_url';
      } else {
        work_action_reason = platformUrl(p.work_url) && p.work_enabled ? 'ready' : 'no_work_url';
      }
    }
    if (!isAdmin && !platformUrl(p.work_url)) p={...p,work_enabled:0,work_url:''};
    return {
      ...p,
      project_role: isAdmin ? 'Admin' : String(p.project_role || 'Contributor'),
      available_account_count: availableCount,
      ...(work_action_reason ? { work_action_reason } : {}),
      task_target: taskTargetsMap.get(p.id) ?? null,
      claiming_enabled: c?.enabled ?? 0,
      claim_deadline_hours: c?.deadline_hours ?? 24,
      claim_max_active: c?.max_active ?? 1,
    };
  });
  const claimMap = new Map(task_pool.map(c => [c.task_entry_id, c]));
  const baseTasks = rows.tasks.map(t => {
    const c = claimMap.get(t.id);
    return { ...t, claim_id: c?.id ?? null, claim_status: c?.status ?? null, claim_deadline_at: c?.deadline_at ?? null, claim_overdue: c?.overdue ?? 0 };
  });
  const tasks = enrichTaskHours(baseTasks, rows.times, rows.reviews, rows.sheets);
  const result: Row = {
    task_pool,
    claim_counts: isAdmin ? { overdue: task_pool.filter(p => p.overdue === 1).length, expired: task_pool.reduce((n, p) => n + Number(p.expiry_count ?? 0), 0) } : undefined,
    user: { ...u, photo: currentUserPhoto },
    profile_completion,
    users,
    projects,
    accounts: rows.accounts,
    assignments: rows.assignments,
    account_assignments: rows.account_assignments,
    tasks: tasks.map(withEmployeeRate),
    times: rows.times.map(withEmployeeRate),
    sheets: rows.sheets,
    invoices: lightTasks ? [] : rows.invoices,
    invoice_items: lightTasks ? [] : rows.invoice_items,
    sync: [],
    settings: isAdmin ? {
      google_configured: false,
      google_only: false,
    } : {},
    super_admin: checkSuperAdmin ? !!rows.superAdmin?.[0] : false,
  };
  if (isAdmin) {
    const payout_status_by_user: Record<string, { complete: boolean; missingFields: string[]; missingLabels: string[] }> = {};
    for (const person of users) {
      if (person.deleted_at) continue;
      const uid = String(person.id);
      const comp = computeProfileCompletion(payoutRowsByUser.get(uid));
      payout_status_by_user[uid] = {
        complete: comp.complete,
        missingFields: comp.missingFields,
        missingLabels: comp.missingLabels,
      };
    }
    result.payout_status_by_user = payout_status_by_user;
    result.pending_onboarding_user_ids = (rows.pendingOnboarding ?? []).map(r => String(r.id));

    const clientRates = rows.clientRates;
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

const TASK_SELECT = 'SELECT t.*,'+employeeRateField('task')+',EXISTS(SELECT 1 FROM payment_invoice_items i WHERE i.task_id=t.id OR i.time_entry_id IN (SELECT id FROM time_entries WHERE task_id=t.id)) AS invoice_locked,EXISTS(SELECT 1 FROM task_hour_reviews r WHERE r.task_id=t.id AND r.status=\'APPROVED\') AS review_approved,(SELECT invoice_id FROM payment_tasks WHERE task_id=t.id) AS paid_invoice_id,(SELECT COALESCE(SUM((end_ms-start_ms)/1000),0) FROM time_entries WHERE task_id=t.id AND end_ms IS NOT NULL) AS spent_seconds FROM task_entries t';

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
    stmt('SELECT t.*,'+employeeRateField('time')+',(SELECT invoice_id FROM payment_times WHERE time_entry_id=t.id) AS paid_invoice_id FROM time_entries t WHERE task_id IN ('+marks+')',...ids),
    stmt('SELECT * FROM task_hour_reviews WHERE task_id IN ('+marks+')',...ids),
    stmt('SELECT * FROM timesheets WHERE user_id IN (SELECT user_id FROM task_entries WHERE id IN ('+marks+'))',...ids),
    stmt('SELECT * FROM task_pool WHERE task_entry_id IN ('+marks+')',...ids)
  ])).map(result => result.rows as SnapshotRows);
  const claimMap = new Map(claims.map(c=>[c.task_entry_id,c]));
  const enriched = enrichTaskHours(tasks,times,reviews,sheets).map(t=>{const c=claimMap.get(t.id);return {...t,claim_id:c?.id??null,claim_status:c?.status??null,claim_deadline_at:c?.deadline_at??null,claim_overdue:c?.overdue??0};});
  return {tasks:enriched.map(withEmployeeRate),times:times.map(withEmployeeRate),summaries,total,page:query.page,limit:query.limit};
 });
}
