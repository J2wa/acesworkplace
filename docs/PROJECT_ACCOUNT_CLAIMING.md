# Project account claiming

## Release sequence

1. Verify the target database and take a protected backup with the existing backup tool. Confirm the deployed credential key is unchanged. Avoid legacy account edits during rollout.
2. Run the read-only inventory check on Node 24 with the exact expected project name and labels. It checks one active project, the exact set of non-deleted accounts, credential row presence, active membership, exclusive logins and authorized additional assignments and project URL safety. It never reads the encrypted payload or tests an external login.

   ```sh
   node --env-file-if-exists=.env.local scripts/check-project-accounts.mjs "Example project" QA-01 QA-02 QA-03 QA-04 QA-05
   ```

3. Resolve inventory mismatches before activation. Confirm the external platform supports HTTPS and that previously distributed passwords are safe to issue. Existing shared credentials fail closed for employees. Shared batch trackers without credentials can continue outside projects using dedicated accounts. Do not enable a project that intentionally shares trackers.
4. On Vercel the production build runs `scripts/release-project-accounts.mjs` after the earlier release gates. This applies 0030 and 0031 in one transaction and verifies both checksums and schema before switching traffic. Migration 0031 tracks Super Admin grants and replaces two guards without rewriting existing assignments or credentials. Do not replay bootstrap migrations against legacy installations. Migration 0030 creates the policy and state tables, view, index and triggers. It does not insert, replace or modify any existing account, credential or owner. A legacy assignment with no recorded start date shows an unknown date.
5. For a one-time rollout the production-only encrypted setting `WZ_ACCOUNT_ROLLOUT_0030` accepts a JSON object with a project name in `project` and exactly five unique account names in `labels`. The build checks the complete inventory in the migration transaction, verifies owners and unchanged ciphertext, and records activation once. A failed inventory check rolls back the transaction. Clear the setting after deployment. A later administrator pause is preserved on redeploy. Without this setting, existing project flags are untouched.
6. Deploy the reviewed build. Confirm the project inventory in **Projects → Project page → Accounts**. Review any link warnings, including individual login URLs in **Account credentials**. Reserve or disable accounts that should stay unavailable. Turn on **Self-service claiming** only for the intended project. This switch is independent of task claiming.
7. Use isolated fixtures for the smoke test. Run `pnpm test:accounts` plus `pnpm test:integration`. Do not make trial claims on live logins. The isolated hosted preview blocks credential requests by design.

## Operation and recovery

- Open **Accounts** on an active project to add or edit accounts, configure credentials, assign members and review history. Select a member who already has a login and choose **Assign additional account** as Super Admin. Each account stays exclusive. Other administrators can assign only the first login.
- Members with any existing project login cannot claim another. They see all their logins under **Work Account** and should choose the corresponding account when logging tasks. Password updates by employees remain limited to self-claimed logins. Disable and release affect just the selected account.
- Members select a label and confirm once. Their login remains under **My Work Account** across sessions and batches. Password reveal is an authenticated no-store request. The UI hides it after 30 seconds or when leaving the tab.
- **Disable** suspends access while retaining ownership. **Release** removes the owner. Project removal also removes access. Immediately terminate external sessions and change the password on the external platform. Workzone cannot end sessions on other services.
- Save a different password and confirm the external change in the credential editor. The account stays reserved until an admin assigns it or selects **Make available**. Audit events preserve the assignment and release records independently of the actor's action.
- To halt new claims, pause self-service. This preserves current ownership and enforcement. For an application rollback keep the migration and audit history, restrict access to credential routes and legacy edits, and redeploy a compatible build. Never restore an old snapshot over intervening payroll, task or account changes.
