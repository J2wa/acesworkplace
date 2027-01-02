import { redirect } from 'next/navigation';
import WorkhubEntry from '@/components/workhub-entry';
import WorkhubLive from '@/components/workhub-live';
import { buildLoginUrl } from '@/lib/login-redirect';
import { loadInitialWorkhubState } from '@/lib/server-bootstrap';

export const dynamic = 'force-dynamic';

export default async function WorkSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const page = decodeURIComponent(section);
  const route = { page, p: '', tab: 'overview' };
  const initialState = await loadInitialWorkhubState(route);
  if (initialState.initialSignedOut) {
    redirect(buildLoginUrl('/work/' + encodeURIComponent(page)));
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
