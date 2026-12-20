# ACES Workzone review and release guide

This branch adds project operations to the existing Next.js application. Deploy the approved main branch with production environment settings. The isolated preview uses temporary storage.

## Review environment

[Pull request](https://github.com/J2wa/acesworkplace/pull/6) · [Protected preview](https://aces-intelligence-workhub-git-feat-wor-dc48cb-aces-intelligence.vercel.app)

Use Vercel team sign-in, then the administrator login provisioned from the project's preview-scoped ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD_HASH. If no preview administrator is configured, set these in the Preview environment and redeploy the branch. Generate a distinct hash with scripts/hash-password.mjs using standard input. Never use real employee details, payment data or production credentials for tests.

When VERCEL_ENV is preview, the API creates a temporary libSQL database per server instance. It ignores the configured Turso connection. That isolates testing from production, but multiple instances or restarts can reset sign-in and records. For persistent multi-user testing, use a separate staging deployment with dedicated nonproduction credentials and a fresh Turso database outside Vercel preview mode. Never point it at the live database.

Preview disables outgoing invitations, OAuth, credentials, infrastructure usage, and live spreadsheet writes. The cron route requires a valid secret and refuses preview execution. The standard local integration tests simulate the external services. There is no bundled password, live employee list or production seed.

## Review path

1. Open Home and use Customize Home to set the company welcome, values, mission, structure and section order. Publish a company announcement and a calendar event. The calendar includes dates from [Philippine Proclamation 1006](https://lawphil.net/executive/proc/proc2025/pdf/proc_1006_2025.pdf) for 2026. Add subsequently proclaimed and future holidays through Calendar.
2. Use Projects to create a test project. Open its dedicated page, apply a starter template in Settings, configure targets and turn on tracking as appropriate. Use the Team tab to grant a project role. Only an administrator can appoint managers or grant QA approval. Existing authorized company administrators keep their finance access. A project role never changes the global employee role.
3. Bulk accounts accepts 1–1,000 rows in batches of 25. Use the CSV or Excel template, tab-separated clipboard data or manual rows. Separate multiple project names or IDs and corresponding roles with a vertical bar. Use Contributor, Lead, QA or Manager. Match existing employees by email. Use project Settings for work accounts, mapping names to Sheets tabs and existing member IDs. Credential changes stay in the protected account editor.
4. Validate first. Review errors and correct them in the grid. A retry uses the same run and row identity. History can deactivate eligible new records. It never deletes work or reverts edits to previously existing records. Directory can resend invitations for active accounts that have no password.
5. Publish a required Guideline on Resources. Employees can open required reading on Home. A new version requires a new receipt. Unacknowledged current mandatory guidelines block new employee task entries. Existing work and paid records remain intact. Schedule and expiration checks use Manila wall time converted to UTC milliseconds. Open dashboards refresh on focus and every 30 seconds.
6. Allocate unique task IDs in Tasks. Submit with the exact task ID and assigned project. Operational jobs match the latest submission for that project, owner and ID. Avoid reusing a job ID across work accounts in the same project. Managers can assign a pending submission to a specific QA reviewer. Unassigned submissions use the shared project queue. QA decisions act on the specific submission and version. Task approvals do not approve time or issue pay. Review payment decisions in the existing payroll workflow.
7. Check project Reports and the company Executive dashboard. Reports use production dates, Manila start dates for worked hours and creation dates for assignments. A paid task has an associated payment. Quality is the mean latest review score. Forecasts use recorded production per calendar day. Revenue and gross profit require captured client rates. Estimated payable uses approved unpaid work.
8. Use Ctrl+K or Command+K to search pages, projects, visible publications, directory names, departments and authorized task IDs. Test mobile navigation and the light/dark theme. Verify contract signing, timer stop, paid locks and invoice download with test identities.

## Deployment after approval

Use Node 24 and pnpm 11.25.0. The Vercel production build runs the Phase 1 index checks, builds Next.js and then runs scripts/release-workzone.mjs. Other Vercel environments skip the production upgrade. Do not reuse a preview build as the production artifact.

The production gate applies migration 0020 in a single write transaction against an existing installation. It identifies the designated active administrator by the pinned address, rejects ambiguous, uncredentialed, deleted and non-admin records and checks VERIFIED_OWNER_ID when configured. The owner binding uses the existing internal ID. It invalidates previous sessions and invitations once, writes an audit event and preserves existing roles. Before committing, the gate verifies all new schema objects, the owner binding, user counts, tasks, time entries, signed contracts, invoices, invoice items and total paid cents. Failure rolls back the transaction and stops the build. Existing persistent backup and point-in-time recovery settings remain independent of this gate.

For a **fresh test database only**, set TURSO_DATABASE_URL to a new local file, then run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm db:migrate
```

For a **manual upgrade outside the production pipeline** with all previous application tables through migration 0019, apply just the additive Workzone migration. Check that the existing contract, claims, payroll, time, deletion and task-target tables are present first. Do not replay older create-table scripts against a previously bootstrapped installation. The manual path requires both owner identifiers.

```sh
node --env-file-if-exists=.env.local scripts/workzone.mjs
```

The designated owner is pinned by the SHA-256 digest of the normalized address in lib/wz-owner.mjs. Before promotion, verify identity and account control, compare the employee ID with the actual users.id, confirm a single active non-deleted record and record the previous role. Set WORKZONE_OWNER_EMAIL to the designated email and VERIFIED_OWNER_ID to that immutable users.id in the release environment. Never commit either value. The example.test identity is accepted only with a local file database.

```sh
node --env-file-if-exists=.env.local scripts/workzone.mjs --bind-owner
```

The transaction requires both identifiers, preserves the existing user ID and history, revokes old sessions and unused activation links, records the elevation and prevents demotion or substitution of the owner. A different address or conflicting existing binding fails closed. In the temporary preview only, the matching preconfigured administrator is bound at startup. After a live binding, sign in again and confirm the Super admin label.

Keep the current work-account encryption key, OAuth settings, cron credentials, Google service account, project links, rate configuration and payout secrets. Google sign-in is opt-in via GOOGLE_LOGIN_ENABLED=true with GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and APP_URL. Confirm the registered redirect URI before enabling it. For email invitations configure a verified INVITATION_FROM, RESEND_API_KEY and HTTPS APP_URL. Invitations expire after 24 hours. Only a token digest is stored and replacement invalidates previous links. The original bulk shared-password form is retired. Individual administrator provision and contract requirements remain available.

After deployment, verify authenticated access, invoice history and configured services with approved test accounts.

## Rollback

1. Pause writes and schedulers. Take a fresh backup of the current state. Keep the pre-release backup separate.
2. Restore the previous verified application deployment. The migration adds tables, indexes and triggers. The prior application does not understand Workzone-only restrictions. Disable the new write triggers during rollback after exporting their definitions from sqlite_master. The command below lists the exact statements for review. Execute the generated statements only during an authorized rollback.

   ```sql
   SELECT 'DROP TRIGGER IF EXISTS "' || replace(name, '"', '""') || '";'
   FROM sqlite_master WHERE type='trigger' AND name GLOB 'wz_*';
   ```
3. Keep all Workzone tables and audit records. If the owner promotion must be reversed, verify the bound ID, restore its recorded prior role and revoke sessions in a reviewed transaction after removing the owner protection trigger. Preserve another working administrator. Review imported records individually and deactivate only eligible new accounts. The old release cannot consume new invitations.
4. Verify historical counts, signed documents, invoice totals, approval locks and Sheets queue integrity before resuming. Avoid overwriting new work with an older snapshot. Reconcile changes before a point-in-time recovery. Reapply the additive migration to restore triggers on a subsequent upgrade.

## Test evidence and boundaries

| Check | Local result |
| --- | --- |
| Unit tests | 51 passed |
| Existing integration and claims | 363 API checks and 118 claim checks passed |
| Payroll | 235 checks passed, including rollback, paid locks and immutable history |
| Contracts | 56 API checks plus document and signature checks passed |
| Sheets and Phase 1 | Passed with simulated Sheets responses, retry checks, session checks and cron authorization |
| Workzone | 151 API responses checked, including 500 employee imports, 100 work accounts, replay, distinct roles, denied access, versioning, mandatory reading, file authorization, reviewer routing, restricted search, review, reversal and activation |
| Browser smoke test | Home, Projects, Settings, Tasks, Executive, Directory and Bulk at 1440 and 390 pixels. Checked page overflow, sign-in and pasted-row validation |
| Schema | Fresh and repeated migrations, production upgrade, simulated rollback and owner verification passed |
| Build | TypeScript and production build passed. ESLint reported 50 warnings and no errors |
| Preview isolation | Local preview-mode server recognized the designated super administrator, accepted test sign-in, served Home, refused external service actions and did not open the inherited database |

Reproduce with pnpm test, pnpm test:integration, pnpm test:phase1, pnpm test:payroll, pnpm test:contracts, pnpm test:sheets, pnpm test:workzone, pnpm lint, pnpm typecheck and pnpm build.

Templates order the built-in Kanban stages and prioritize selected report metrics. They preserve the existing approval and pay rules. Individual submissions can capture up to 15 optional project fields. Bulk task uploads retain their existing columns. The editor supports formatted headings, emphasis and text with a link and one protected attachment up to 2 MB per version.

The preview deploys from the pull request through the repository’s Vercel integration. The hosted login requires team access. Authenticated browser tests ran locally. No real invitation, OAuth callback, Sheets mutation, production migration, live load test or production release was performed during development.
