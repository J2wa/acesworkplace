import { redirect } from 'next/navigation';
import WorkhubEntry from '@/components/workhub-entry';
import WorkhubLive from '@/components/workhub-live';
import { buildLoginUrl } from '@/lib/login-redirect';
import { loadInitialWorkhubState } from '@/lib/server-bootstrap';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage({
  params,
}: {
  params: Promise<{ parts?: string[] }>;
}) {
  const { parts } = await params;
  const decodedParts = (parts ?? []).map(decodeURIComponent);
  const p = decodedParts[0] ?? '';
  const rawTab = decodedParts[1] ?? 'overview';
  const tab = rawTab === 'guidelines' ? 'resources' : rawTab;
  const route = { page: 'Projects', p, tab };
  const initialState = await loadInitialWorkhubState(route);
  if (initialState.initialSignedOut) {
    const currentPath =
      '/projects' + (decodedParts.length ? '/' + decodedParts.map(encodeURIComponent).join('/') : '');
    redirect(buildLoginUrl(currentPath));
  }
  if (initialState.initialData && initialState.initialAuth?.user && initialState.initialWorkspaceUrl) {
    return (
      <WorkhubLive
        initialAuth={initialState.initialAuth}
        initialData={initialState.initialData}
        initialWorkspaceUrl={initialState.initialWorkspaceUrl}
        initialRoute={initialState.initialRoute ?? route}
      />
    );
  }
  return <WorkhubEntry {...initialState} />;
}
