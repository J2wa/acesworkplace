import { sqliteTable, text, integer, real, uniqueIndex, index, primaryKey } from 'drizzle-orm/sqlite-core';
export const users = sqliteTable('users', { id: text('id').primaryKey(), name: text('name').notNull(), email: text('email').notNull().unique(), password_hash: text('password_hash'), google_sub: text('google_sub').unique(), role: text('role').notNull().default('EMPLOYEE'), active: integer('active').notNull().default(1), created_at: integer('created_at').notNull() });
export const projects = sqliteTable('projects', { pay_basis: text('pay_basis').notNull().default('WORKING_HOUR'), spreadsheet_id: text('spreadsheet_id').notNull().default(''), id: text('id').primaryKey(), name: text('name').notNull(), description: text('description').notNull().default(''), status: text('status').notNull().default('active'), hourly_target: integer('hourly_target'), rate_cents: integer('rate_cents').notNull().default(0), color: text('color').notNull().default('#647c45') });
export const projectAssignments = sqliteTable('project_assignments', { project_id: text('project_id').notNull().references(() => projects.id), user_id: text('user_id').notNull().references(() => users.id) }, t => [uniqueIndex('project_member').on(t.project_id, t.user_id)]);
export const accounts = sqliteTable('accounts', { id: text('id').primaryKey(), project_id: text('project_id').notNull().references(() => projects.id), name: text('name').notNull(), active: integer('active').notNull().default(1), sheet_tab: text('sheet_tab') }, t => [uniqueIndex('project_account').on(t.project_id, t.name)]);
export const accountAssignments = sqliteTable('account_assignments', { account_id: text('account_id').notNull().references(() => accounts.id), user_id: text('user_id').notNull().references(() => users.id) }, t => [uniqueIndex('account_member').on(t.account_id, t.user_id)]);
export const taskEntries = sqliteTable('task_entries', { pay_basis: text('pay_basis').notNull().default('WORKING_HOUR'), rate_cents: integer('rate_cents').notNull().default(0), id: text('id').primaryKey(), date: text('date').notNull(), project_id: text('project_id').notNull().references(() => projects.id), account_id: text('account_id').notNull().references(() => accounts.id), user_id: text('user_id').notNull().references(() => users.id), video_id: text('video_id').notNull(), duration_seconds: integer('duration_seconds').notNull(), status: text('status').notNull().default('PENDING'), notes: text('notes').notNull().default(''), version: integer('version').notNull().default(1), created_at: integer('created_at').notNull(), updated_at: integer('updated_at').notNull() }, t => [uniqueIndex('unique_video').on(t.project_id, t.account_id, t.video_id), index('task_user_date').on(t.user_id, t.date)]);
export const timeEntries = sqliteTable('time_entries', { pay_basis: text('pay_basis').notNull().default('WORKING_HOUR'), id: text('id').primaryKey(), project_id: text('project_id').notNull().references(() => projects.id), user_id: text('user_id').notNull().references(() => users.id), task_id: text('task_id').references(() => taskEntries.id), start_ms: integer('start_ms').notNull(), end_ms: integer('end_ms'), rate_cents: integer('rate_cents').notNull(), source: text('source').notNull(), notes: text('notes').notNull().default(''), created_at: integer('created_at').notNull() }, t => [index('time_user_start').on(t.user_id, t.start_ms)]);
export const timesheets = sqliteTable('timesheets', { id: text('id').primaryKey(), user_id: text('user_id').notNull().references(() => users.id), week_start: text('week_start').notNull(), start_ms: integer('start_ms').notNull(), end_ms: integer('end_ms').notNull(), status: text('status').notNull().default('SUBMITTED'), comment: text('comment').notNull().default(''), reviewed_by: text('reviewed_by').references(() => users.id), updated_at: integer('updated_at').notNull() }, t => [uniqueIndex('user_week').on(t.user_id, t.week_start)]);
export const auditLog = sqliteTable('audit_log', { id: text('id').primaryKey(), actor_id: text('actor_id').references(() => users.id), entity: text('entity').notNull(), entity_id: text('entity_id').notNull(), action: text('action').notNull(), before_json: text('before_json'), after_json: text('after_json'), created_at: integer('created_at').notNull() });
export const sessions = sqliteTable('sessions', { token_hash: text('token_hash').primaryKey(), user_id: text('user_id').notNull().references(() => users.id), last_seen: integer('last_seen').notNull(), expires_at: integer('expires_at').notNull() });
export const loginAttempts = sqliteTable('login_attempts', { key: text('key').primaryKey(), attempts: integer('attempts').notNull(), reset_at: integer('reset_at').notNull() });
export const oauthStates = sqliteTable('oauth_states', { state_hash: text('state_hash').primaryKey(), verifier: text('verifier').notNull(), expires_at: integer('expires_at').notNull() });
export const syncJobs = sqliteTable('sync_jobs', { task_id: text('task_id').primaryKey().references(() => taskEntries.id), status: text('status').notNull().default('pending'), attempts: integer('attempts').notNull().default(0), last_error: text('last_error'), updated_at: integer('updated_at').notNull() });
export const settings = sqliteTable('settings', { key: text('key').primaryKey(), value: text('value').notNull() });

export const taskHourReviews = sqliteTable('task_hour_reviews', { task_id: text('task_id').primaryKey().references(() => taskEntries.id), signature: text('signature').notNull(), status: text('status').notNull(), reviewed_by: text('reviewed_by').notNull().references(() => users.id), reviewed_at: integer('reviewed_at').notNull() });

export const paymentBatches = sqliteTable('payment_batches', { id:text('id').primaryKey(), created_by:text('created_by').notNull().references(()=>users.id), created_at:integer('created_at').notNull() });
export const paymentInvoices = sqliteTable('payment_invoices', { id:text('id').primaryKey(), number:text('number').notNull().unique(), batch_id:text('batch_id').notNull().references(()=>paymentBatches.id), user_id:text('user_id').notNull().references(()=>users.id), employee_name:text('employee_name').notNull(), employee_email:text('employee_email').notNull(), paid_at:integer('paid_at').notNull(), total_cents:integer('total_cents').notNull(), reference:text('reference').notNull().default(''), notes:text('notes').notNull().default(''), created_by:text('created_by').notNull().references(()=>users.id) }, t=>[index('invoice_user_date').on(t.user_id,t.paid_at)]);
export const paymentInvoiceItems = sqliteTable('payment_invoice_items', { id:text('id').primaryKey(), invoice_id:text('invoice_id').notNull().references(()=>paymentInvoices.id), user_id:text('user_id').notNull().references(()=>users.id), task_id:text('task_id').references(()=>taskEntries.id), time_entry_id:text('time_entry_id').references(()=>timeEntries.id), work_date:text('work_date').notNull(), project_id:text('project_id').notNull().references(()=>projects.id), project_name:text('project_name').notNull(), account_id:text('account_id'), account_name:text('account_name').notNull(), task_label:text('task_label').notNull(), task_status:text('task_status').notNull(), pay_basis:text('pay_basis').notNull(), units:real('units').notNull(), rate_cents:integer('rate_cents').notNull(), amount_cents:integer('amount_cents').notNull() }, t=>[index('invoice_items_invoice').on(t.invoice_id)]);
export const paymentTasks = sqliteTable('payment_tasks', { task_id:text('task_id').primaryKey().references(()=>taskEntries.id), invoice_id:text('invoice_id').notNull().references(()=>paymentInvoices.id) });
export const paymentTimes = sqliteTable('payment_times', { time_entry_id:text('time_entry_id').primaryKey().references(()=>timeEntries.id), invoice_id:text('invoice_id').notNull().references(()=>paymentInvoices.id) });

export const payrollSchemaVersion = sqliteTable('payroll_schema_version', { version:integer('version').primaryKey() });

// Independent of task_entries so deletion retries survive removal of the task.
export const deletedTaskSync = sqliteTable('deleted_task_sync', { task_id: text('task_id').primaryKey(), spreadsheet_id: text('spreadsheet_id').notNull(), sheet_tab: text('sheet_tab').notNull(), updated_at: integer('updated_at').notNull(), last_error: text('last_error') });

export const projectTimeTracking = sqliteTable('project_time_tracking', { project_id: text('project_id').primaryKey().references(() => projects.id), enabled: integer('enabled').notNull().default(0) });

export const deletedRecords = sqliteTable('deleted_records', { entity:text('entity', {enum:['projects','users','invoices']}).notNull(), entity_id:text('entity_id').notNull(), deleted_at:integer('deleted_at').notNull(), deleted_by:text('deleted_by').notNull().references(()=>users.id), previous_state:text('previous_state').notNull() }, t=>[primaryKey({columns:[t.entity,t.entity_id]})]);

export const projectClientRates = sqliteTable('project_client_rates', { project_id:text('project_id').primaryKey().references(()=>projects.id), rate_cents:integer('rate_cents') });
export const workClientRates = sqliteTable('work_client_rates', { kind:text('kind',{enum:['task','time']}).notNull(), work_id:text('work_id').notNull(), rate_cents:integer('rate_cents') }, t=>[primaryKey({columns:[t.kind,t.work_id]})]);

export const projectLinks = sqliteTable('project_links', { project_id:text('project_id').primaryKey().references(()=>projects.id,{onDelete:'cascade'}),work_enabled:integer('work_enabled').notNull().default(0),work_url:text('work_url').notNull().default(''),assistant_enabled:integer('assistant_enabled').notNull().default(0),assistant_url:text('assistant_url').notNull().default('') });

export const deletedWorkAccounts = sqliteTable('deleted_work_accounts',{account_id:text('account_id').primaryKey().references(()=>accounts.id,{onDelete:'cascade'}),deleted_at:integer('deleted_at').notNull(),deleted_by:text('deleted_by').notNull().references(()=>users.id),previous_active:integer('previous_active').notNull()});

export const userPresence = sqliteTable('user_presence',{user_id:text('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}),last_active_at:integer('last_active_at').notNull()});
export const sessionPresence = sqliteTable('session_presence',{token_hash:text('token_hash').primaryKey().references(()=>sessions.token_hash,{onDelete:'cascade'}),last_active_at:integer('last_active_at').notNull()});

export const projectTaskClaiming = sqliteTable('project_task_claiming', {
 project_id:text('project_id').primaryKey().references(()=>projects.id,{onDelete:'cascade'}),
 enabled:integer('enabled').notNull().default(0), deadline_hours:integer('deadline_hours').notNull().default(24), max_active:integer('max_active').notNull().default(1)
});
export const taskPool = sqliteTable('task_pool', {
 id:text('id').primaryKey(),project_id:text('project_id').notNull().references(()=>projects.id,{onDelete:'cascade'}),account_id:text('account_id').notNull().references(()=>accounts.id,{onDelete:'cascade'}),
 video_id:text('video_id').notNull(),duration_seconds:integer('duration_seconds').notNull().default(0),notes:text('notes').notNull().default(''),status:text('status',{enum:['AVAILABLE','CLAIMED','COMPLETED','CANCELLED']}).notNull().default('AVAILABLE'),
 claimed_by:text('claimed_by').references(()=>users.id),claimed_at:integer('claimed_at'),deadline_at:integer('deadline_at'),task_entry_id:text('task_entry_id').unique(),version:integer('version').notNull().default(1),overdue:integer('overdue').notNull().default(0),completed_at:integer('completed_at'),expiry_count:integer('expiry_count').notNull().default(0),created_by:text('created_by').notNull().references(()=>users.id),created_at:integer('created_at').notNull()
},t=>[uniqueIndex('pool_identity').on(t.project_id,t.account_id,t.video_id),index('claim_deadlines').on(t.status,t.overdue,t.deadline_at),index('claim_employee').on(t.project_id,t.claimed_by,t.status)]);

export const workAccountCredentials = sqliteTable('work_account_credentials', { account_id: text('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }), ciphertext: text('ciphertext').notNull() });
export const taskPoolDetails = sqliteTable('task_pool_details', { pool_id: text('pool_id').primaryKey(), english_subtitles: integer('english_subtitles'), extension_hours: integer('extension_hours'), extension_reason: text('extension_reason'), extension_status: text('extension_status'), requested_by: text('requested_by').references(() => users.id) });

export const projectEmployeeApproval = sqliteTable('project_employee_approval', { project_id: text('project_id').primaryKey().references(() => projects.id, {onDelete:'cascade'}), enabled: integer('enabled').notNull().default(0) });

export const contractTemplates = sqliteTable('contract_templates', { id:text('id').primaryKey(), title:text('title').notNull(), pdf_base64:text('pdf_base64').notNull(), sha256:text('sha256').notNull().unique(), created_by:text('created_by').notNull().references(()=>users.id), created_at:integer('created_at').notNull() });
export const contractAssignments = sqliteTable('contract_assignments', { id:text('id').primaryKey(), template_id:text('template_id').notNull().references(()=>contractTemplates.id), user_id:text('user_id').notNull().references(()=>users.id), assigned_at:integer('assigned_at').notNull() }, t=>[uniqueIndex('contract_assignment_unique').on(t.template_id,t.user_id)]);
export const contractSignatures = sqliteTable('contract_signatures', { assignment_id:text('assignment_id').primaryKey().references(()=>contractAssignments.id), signer_name:text('signer_name').notNull(), signer_email:text('signer_email').notNull(), address:text('address').notNull(), method:text('method',{enum:['typed','drawn','uploaded']}).notNull(), consent:text('consent').notNull(), signed_at:integer('signed_at').notNull(), document_sha256:text('document_sha256').notNull(), pdf_base64:text('pdf_base64').notNull() });
export const userOnboarding = sqliteTable('user_onboarding', { user_id:text('user_id').primaryKey().references(()=>users.id,{onDelete:'cascade'}), require_password_change:integer('require_password_change').notNull().default(1) });

export const payoutProfiles = sqliteTable('payout_profiles', {
  user_id: text('user_id').primaryKey().references(() => users.id, {onDelete:'cascade'}),
  bank_name: text('bank_name').notNull(),
  account_name: text('account_name').notNull(),
  qr_image: text('qr_image').notNull(),
});

export const paymentProofs = sqliteTable('payment_proofs', {
  invoice_id: text('invoice_id').primaryKey().references(() => paymentInvoices.id),
  image: text('image').notNull(),
  uploaded_by: text('uploaded_by').notNull().references(() => users.id),
  uploaded_at: integer('uploaded_at').notNull(),
});

export const userProfiles = sqliteTable('user_profiles', {
  user_id: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  preferred_name: text('preferred_name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  address: text('address').notNull().default(''),
  emergency_contact_name: text('emergency_contact_name').notNull().default(''),
  emergency_contact_phone: text('emergency_contact_phone').notNull().default(''),
  bio: text('bio').notNull().default(''),
  photo_mime: text('photo_mime'),
  photo_base64: text('photo_base64'),
  photo_updated_at: integer('photo_updated_at'),
  updated_at: integer('updated_at').notNull().default(0),
});

export const payoutProfileDetails = sqliteTable('payout_profile_details', {
  user_id: text('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  account_number: text('account_number').notNull().default(''),
  updated_at: integer('updated_at').notNull().default(0),
});

export const paymentInvoiceMetadata = sqliteTable('payment_invoice_metadata', {
  invoice_id: text('invoice_id').primaryKey().references(() => paymentInvoices.id),
  project_id: text('project_id'),
  project_name: text('project_name').notNull().default(''),
  pay_basis: text('pay_basis').notNull().default(''),
  period_type: text('period_type', { enum: ['weekly', 'monthly', 'custom'] }).notNull().default('custom'),
  period_from: text('period_from').notNull().default(''),
  period_to: text('period_to').notNull().default(''),
  period_label: text('period_label').notNull().default(''),
  subtotal_cents: integer('subtotal_cents').notNull().default(0),
  adjustment_cents: integer('adjustment_cents').notNull().default(0),
  adjustment_reason: text('adjustment_reason').notNull().default(''),
  payout_bank_name: text('payout_bank_name').notNull().default(''),
  payout_account_name: text('payout_account_name').notNull().default(''),
  payout_account_number_masked: text('payout_account_number_masked').notNull().default(''),
  paid_by_name: text('paid_by_name').notNull().default(''),
  paid_by_email: text('paid_by_email').notNull().default(''),
  created_at: integer('created_at').notNull(),
});

export const paymentInvoiceEmails = sqliteTable('payment_invoice_emails', {
  id: text('id').primaryKey(),
  invoice_id: text('invoice_id').notNull().unique().references(() => paymentInvoices.id),
  recipient_email: text('recipient_email').notNull(),
  recipient_name: text('recipient_name').notNull(),
  subject: text('subject').notNull(),
  body_text: text('body_text').notNull(),
  body_html: text('body_html').notNull(),
  include_proof: integer('include_proof').notNull().default(1),
  state: text('state', { enum: ['pending', 'sent', 'mock_sent', 'failed'] }).notNull().default('pending'),
  delivery_channel: text('delivery_channel').notNull().default('mock_outbox'),
  provider_id: text('provider_id'),
  attempts: integer('attempts').notNull().default(0),
  last_error: text('last_error'),
  sent_by: text('sent_by').notNull().references(() => users.id),
  sent_at: integer('sent_at'),
  created_at: integer('created_at').notNull(),
  updated_at: integer('updated_at').notNull(),
}, t => [index('idx_payment_invoice_emails_state').on(t.state, t.updated_at)]);


export const projectAccountClaiming = sqliteTable('project_account_claiming', {
  project_id: text('project_id').primaryKey().references(() => projects.id, { onDelete: 'cascade' }),
  enabled: integer('enabled').notNull(),
});
export const workAccountControls = sqliteTable('work_account_controls', {
  account_id: text('account_id').primaryKey().references(() => accounts.id, { onDelete: 'cascade' }),
  reserved: integer('reserved').notNull().default(0),
  rotation_required: integer('rotation_required').notNull().default(0),
  revision: integer('revision').notNull().default(0),
});
