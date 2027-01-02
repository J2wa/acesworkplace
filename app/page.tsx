import { redirect } from 'next/navigation';
import WorkhubEntry from '@/components/workhub-entry';
import WorkhubLive from '@/components/workhub-live';
import { loadInitialWorkhubState } from '@/lib/server-bootstrap';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const route = { page: 'Overview', p: '', tab: 'overview' };
  const initialState = await loadInitialWorkhubState(route);
  if (initialState.initialSignedOut) {
    redirect('/login');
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
