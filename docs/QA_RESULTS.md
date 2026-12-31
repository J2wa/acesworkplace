# Project QA results

Tagalog Speech QA starts enabled, ignoring capitalization and outer spaces. For another project, the Super Admin opens **Settings → Enable QA results**. Turning it off hides existing results and cancels scheduled reminders. Turning it on restores the history.

## Send a report

1. Open **Tasks** or **Quality** and choose **Send result** on a submitted batch. The Super Admin can send for the project. A project QA reviewer can send for unassigned reviews and reviews routed to them.
2. Upload an unencrypted PDF up to 4 MB. For multiple files, use **Send QA result** above the task list. Separate batch IDs with hyphens in filenames to suggest matches. Check the selected IDs, person, account and document. Only batches for one evaluator can share a PDF. Resolve incorrect task ownership before sending.
3. Optionally enter per-batch counts, feedback, actions and a deadline. The deadline uses Manila time. A blank score stays unscored. For a scored batch, accuracy equals 100 × (reviewed − confirmed mistakes) / reviewed. Combined accuracy uses the sums from the latest scored versions. Pending replays do not count as errors.
4. Workzone notifications are selected by default. Email and attachments are optional. A PDF sent by email cannot be revoked. Check each preview and confirm the recipient. Choose **Save draft** to finish later or send. Bulk uploads publish one report at a time. On failure, check the dashboard for already published reports.
5. Open a result to see its history, answer a question, resolve an appeal or upload a revision. A revision covers the same batches, preserves previous versions and starts a fresh acknowledgment. Only the original sender can retry a failed email. Accepted means the mail service accepted the request.

## Read a report

Open the project and expand **My QA results**, or open **Quality**. Select a report to view or download the PDF. Acknowledging confirms receipt. It does not prevent an appeal. Include the batch and item ID when asking a question or appealing. Mark requested corrections complete after making them in the work platform.

Workzone schedules an in-app reminder 24 hours after publication when acknowledgment is required. Acknowledging or replacing the report cancels the pending reminder. QA notification preferences apply. The report workflow leaves task approval, logged hours, rates, payroll and invoices unchanged.

## Operations

The authenticated Workzone endpoint initializes two additive tables on first use. Reports and PDF bytes are stored in the Workzone database. Use the existing Resend configuration for optional email. Employee preview cannot read reports. Test with pnpm test:workzone and, after a production build, node --import tsx tests/qa-results.browser.mjs with Playwright and CHROMIUM_PATH available.
