# ACES Workplace

Task and time tracking for ACES annotation teams, with Asia/Manila dates. Employees sign in to complete contract onboarding, see assigned work, and submit tasks and time. Administrators manage assignments, contracts, reviews, reports, and payroll.

Production is [workplace.acesintelligence.xyz](https://workplace.acesintelligence.xyz). The source of record is [J2wa/acesworkplace](https://github.com/J2wa/acesworkplace).

## Stack and data model

Next.js App Router, React, TypeScript, Tailwind, Zod and Drizzle schema. Production storage is remote Turso/libSQL; local SQLite is for development only. Server-side authorization protects all workspace operations.

Core tables: users, projects, accounts, task_entries, time_entries, timesheets, audit_log. Supporting tables store project/account assignments, sessions, OAuth state, login attempts, Sheets sync jobs and settings. See db/schema.ts and drizzle/0000_brainy_aaron_stack.sql, including overlap and timesheet-lock triggers.

## Local setup

Use Node 24 and pnpm 11.25.0.

```sh
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm db:migrate
```

Set ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD_HASH in .env.local. Generate a hash without putting the password in shell history:

```sh
read -rs -p "Admin password: " WORKHUB_PASSWORD
printf '%s' "$WORKHUB_PASSWORD" | node scripts/hash-password.mjs
unset WORKHUB_PASSWORD
```

Copy the resulting hash into ADMIN_PASSWORD_HASH, then run pnpm dev and visit http://localhost:3000. Use the original password to sign in. Admin provisioning creates a missing account only; changing the environment hash does not reset an existing password or promote an employee.

Passwords are salted and hashed. Sessions expire after 30 minutes idle or 12 hours total. Sign-out deletes the server session. Password changes revoke existing sessions.

## Vercel deployment

The existing Vercel project is `aces-intelligence-workhub` in the `aces-intelligence` team. Use the repository root, `main`, the Next.js preset, and Node.js 24. See the [deployment instructions](docs/VERCEL_MIGRATION.md) for database migrations, OAuth setup, Google Sheets, and smoke checks. Required production variables are APP_URL, TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD_HASH. Google login additionally requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. These are server secrets: never prefix them with NEXT_PUBLIC_.

The admin **Database health** page checks the Workspace database connection and size. To show organization-wide Turso usage and plan capacity, set `TURSO_ORGANIZATION_SLUG` and a server-side `TURSO_PLATFORM_API_TOKEN`. For team-wide Vercel invocation totals, set `VERCEL_USAGE_TEAM_ID` and a `VERCEL_USAGE_TOKEN` with access to that team's billing data. Set `VERCEL_FUNCTION_INVOCATION_BUDGET` to the number of invocations budgeted per calendar month to display remaining invocations. The page flags known usage at 80% of an allowance and shows unknown status when it cannot assess all configured resources.

## Seed and checks

For an empty local migrated database, set SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD and SEED_EMPLOYEE_PASSWORD in .env.local, then run pnpm seed. It creates an admin, three employees, two projects, work accounts and synthetic entries. No default passwords are included; remote production seeding is refused.

```sh
pnpm test
pnpm test:integration
pnpm typecheck
pnpm build
```

Integration checks use a fresh temporary libSQL database and exercise the actual API handler. Google OAuth and Sheets require external credentials and a separate live smoke test.

## Project structure

- app/: sign-in, dashboard, forms, responsive styles and API route.
- lib/api.ts: validation, authorization and workflow operations.
- lib/auth.ts: password hashing, cookie sessions and CSRF.
- lib/database.ts: persistent database connection and atomic batch adapter.
- lib/core.mjs: durations, Manila dates, duplicate rules and exports.
- lib/sheets.ts: Google Sheets sync with durable retry records.
- db/ and drizzle/: typed schema and SQL migrations.
- scripts/: migrations, password hashing and development seed.
- tests/: unit, database and API integration checks.
- docs/: admin, employee and deployment guides.

Google Sheets sync requires a service account with access to the tracker, a spreadsheet ID in Settings, and tab names for each work account. Columns A:E are DATE, VIDEO ID, DURATION, STATUS, ANNOTATOR; F:J must be PROJECT, ACCOUNT, TIME SPENT, NOTES, WORKHUB ID. Back up your existing tracker before connecting it. Saves queue sync work; Settings can retry failed jobs.

## Correcting unpaid work

In Project management, edit a project and choose a scope for each rate under Rate changes. Client and employee rates default to future entries only. For existing work, a Super Admin can select all unpaid entries or choose an inclusive start date in Manila. Each time entry uses its start date, including overnight shifts. New hours linked to an existing task inherit its rates.

Preview the effect on approved pay, pending pay, revenue and gross profit before saving. The change covers the project across dashboard filters and only applies to matching pay units. Finalized invoice items and their linked tasks and time entries stay locked. If the work or pricing changes before saving, refresh the preview. View pricing history shows the latest 20 changes.

Migration 0034 stores employee corrections separately from logged rates. Workzone verifies hour approvals against the original logs before applying the adjusted rates to payroll and reports. The API installs the same schema on existing deployments. No existing work is repriced at installation. Payroll summaries exclude statutory deductions and taxes. Saving rates does not send payments.

## Phase 1 reliability release

See [release configuration, verification and backup recovery](docs/PHASE1.md).
Scheduled Sheets processing requires a production secret and scheduler opt-in.
