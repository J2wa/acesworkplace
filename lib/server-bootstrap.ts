import { cookies } from 'next/headers';
import { handle } from './api';
import { addDays, day, weekStart } from './core.mjs';
import type { Row } from './workspace-row';
import type { InitialRoute } from '@/components/workhub-app';
import type { WorkhubEntryProps } from '@/components/workhub-entry';

export function computeInitialWorkspaceUrl(page: string): string {
  const lightTaskPage = [
    'Projects',
    'Calendar',
    'Resources',
    'Bulk',
    'Notifications',
    'Directory',
    'Task log',
    'Task archive',
    'Database health',
  ].includes(page);
  if (lightTaskPage) return '/api/workspace?view=tasks';
  const today = day();
  const week = weekStart();
  const from = page === 'Executive' ? addDays(today, -29) : week;
  return (
    '/api/workspace?' +
    new URLSearchParams({
      scope: ['Home', 'Executive', 'Overview', 'Timesheets'].includes(page) ? '1' : '0',
      from,
      to: today,
      week,
    }).toString()
  );
}

function isValidBootstrapPair(auth: Row, data: Row): boolean {
  if (!auth?.user?.id || !data?.user?.id) return false;
  const preview = data.employee_preview;
  if (preview?.active) {
    return (
      auth.user.role === 'ADMIN' &&
      data.user.role === 'EMPLOYEE' &&
      preview.realAdmin?.id === auth.user.id &&
      preview.targetUser?.id === data.user.id &&
      ['generic', 'employee'].includes(preview.mode)
    );
  }
  return data.user.id === auth.user.id;
}

export async function loadInitialWorkhubState(initialRoute: InitialRoute): Promise<WorkhubEntryProps> {
  const previewEnv = process.env.VERCEL_ENV === 'preview';
  try {
    const cookieStore = await cookies();
    const sessionToken = cookieStore.get('aces_session')?.value;
    if (!sessionToken) {
      return {
        initialSignedOut: true,
        initialPreview: previewEnv,
        initialAuth: { user: null, preview: previewEnv },
        initialData: null,
        initialWorkspaceUrl: null,
        initialRoute,
      };
    }

    const cookieHeader = cookieStore
      .getAll()
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');

    const meRes = await handle(
      new Request('http://127.0.0.1/api/auth/me', {
        headers: { cookie: cookieHeader },
      }),
    );
    if (!meRes.ok) {
      return { initialSignedOut: false, initialPreview: previewEnv, initialRoute };
    }
    const auth = (await meRes.json()) as Row;
    if (!auth || auth.user === null) {
      return {
        initialSignedOut: true,
        initialPreview: Boolean(auth?.preview ?? previewEnv),
        initialAuth: auth ?? { user: null, preview: previewEnv },
        initialData: null,
        initialWorkspaceUrl: null,
        initialRoute,
      };
    }

    const workspaceUrl = computeInitialWorkspaceUrl(initialRoute.page);
    const wsRes = await handle(
      new Request('http://127.0.0.1' + workspaceUrl, {
        headers: { cookie: cookieHeader },
      }),
    );
    if (wsRes.status === 401) {
      return {
        initialSignedOut: true,
        initialPreview: Boolean(auth.preview),
        initialAuth: { ...auth, user: null },
        initialData: null,
        initialWorkspaceUrl: null,
        initialRoute,
      };
    }
    if (!wsRes.ok) {
      return { initialSignedOut: false, initialPreview: Boolean(auth.preview), initialRoute };
    }
    const data = (await wsRes.json()) as Row;
    if (!isValidBootstrapPair(auth, data)) {
      return { initialSignedOut: false, initialPreview: Boolean(auth.preview), initialRoute };
    }
    return {
      initialSignedOut: false,
      initialPreview: Boolean(auth.preview),
      initialAuth: auth,
      initialData: data,
      initialWorkspaceUrl: workspaceUrl,
      initialRoute,
    };
  } catch {
    return { initialSignedOut: false, initialPreview: previewEnv, initialRoute };
  }
}
