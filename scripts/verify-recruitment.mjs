import { execFileSync } from 'node:child_process';

// Synthetic DBs and a loopback mail/service fixture only.
if (process.env.VERCEL_ENV === 'preview') {
  execFileSync(process.execPath, ['--import','tsx','scripts/onboarding-pilot.ts'], {
    stdio: 'inherit', env: {PATH:process.env.PATH, HOME:process.env.HOME}
  });
  execFileSync(process.execPath, [
    '--import', 'tsx', '--test', '--test-concurrency=1',
    'tests/project-settings.test.ts',
    'tests/direct-assignment.test.ts',
    'tests/project-invites.test.ts',
    'tests/direct-project-offers.test.ts',
    'tests/password-reset.test.ts',
    'tests/employee-preview.test.ts',
    'tests/marketplace.test.ts',
    'tests/unified-recruitment.test.ts',
    'tests/workzone-account-detection.test.ts',
    'tests/exports.test.ts',
    'tests/onboarding-email-workflow.test.ts',
    'tests/profile-payroll-enhancements.test.ts',
  ], {
    stdio: 'inherit',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test' },
  });
}
