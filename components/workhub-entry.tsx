'use client';

import '@/app/auth.css';
import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { AuthShell, AuthSignInFeatures } from '@/components/auth-shell';
import LoadingStatus from '@/components/loading-status';
import { buildLoginUrl } from '@/lib/login-redirect';
import { restoreWorkspace } from '@/lib/workspace-session.mjs';
import { addDays, day, weekStart } from '@/lib/core.mjs';
import type { Row } from '@/lib/workspace-row';
import type { InitialRoute } from './workhub-app';

function computeClientWorkspaceUrl(page: string) {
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

const WorkhubApp = dynamic(() => import('./workhub-app'), {
  ssr: false,
  loading: () => (
    <main className="loading auth-loading" role="status">
      <aces-logo className="aces-logo" size="128" theme="light" loading="" data-animate="none" />
      <LoadingStatus>Opening Workzone…</LoadingStatus>
    </main>
  ),
});

export type WorkhubEntryProps = {
  initialSignedOut?: boolean;
  initialPreview?: boolean;
  initialAuth?: Row | null;
  initialData?: Row | null;
  initialWorkspaceUrl?: string | null;
  initialRoute?: InitialRoute;
};

type LiveState = {
  auth: Row;
  data: Row;
  workspaceUrl: string;
  route: InitialRoute;
};

const DEFAULT_ROUTE: InitialRoute = { page: 'Overview', p: '', tab: 'overview' };

export default function WorkhubEntry({
  initialAuth = null,
  initialData = null,
  initialWorkspaceUrl = null,
  initialRoute = DEFAULT_ROUTE,
}: WorkhubEntryProps) {
  const [dark, setDark] = useState(false);
  const [view, setView] = useState<'loading' | 'unavailable' | 'live'>(() => {
    if (initialData && initialAuth?.user && initialWorkspaceUrl) return 'live';
    return 'loading';
  });
  const [live, setLive] = useState<LiveState | null>(() =>
    initialData && initialAuth?.user && initialWorkspaceUrl
      ? {
          auth: initialAuth,
          data: initialData,
          workspaceUrl: initialWorkspaceUrl,
          route: initialRoute,
        }
      : null,
  );
  const [sessionError, setSessionError] = useState('');
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      try {
        const saved = localStorage.getItem('aces-theme');
        const initialDark =
          saved === 'dark'
            ? true
            : saved === 'light'
              ? false
              : document.documentElement.dataset.theme === 'dark' ||
                window.matchMedia('(prefers-color-scheme: dark)').matches;
        setDark(initialDark);
        document.documentElement.dataset.theme = initialDark ? 'dark' : 'light';
      } catch {
        /* ignore storage errors */
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    try {
      localStorage.setItem('aces-theme', next ? 'dark' : 'light');
    } catch {
      /* ignore storage errors */
    }
  }

  useEffect(() => {
    if (view !== 'loading') return;
    let cancelled = false;
    const targetUrl = initialWorkspaceUrl ?? computeClientWorkspaceUrl(initialRoute.page);
    void import('./workhub-app');
    restoreWorkspace(fetch, targetUrl)
      .then(({ auth: restoredAuth, data: workspace }) => {
        if (cancelled) return;
        if (workspace) {
          setLive({ auth: restoredAuth, data: workspace, workspaceUrl: targetUrl, route: initialRoute });
          setView('live');
        } else {
          window.location.replace(
            buildLoginUrl(window.location.pathname + window.location.search),
          );
        }
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setSessionError(
          cause instanceof Error ? cause.message : 'Unable to restore your workspace. Please try again.',
        );
        setView('unavailable');
      });
    return () => {
      cancelled = true;
    };
  }, [view, restoreAttempt, initialWorkspaceUrl, initialRoute]);

  if (view === 'live' && live) {
    return (
      <WorkhubApp
        initialAuth={live.auth}
        initialData={live.data}
        initialWorkspaceUrl={live.workspaceUrl}
        initialRoute={live.route}
        dark={dark}
        onToggleTheme={toggleTheme}
        onSignedOut={() => {
          window.location.replace('/login');
        }}
      />
    );
  }

  if (view === 'unavailable') {
    return (
      <AuthShell
        dark={dark}
        onToggleTheme={toggleTheme}
        brandTitle="Work thoughtfully. Build intelligently."
        brandSubtitle="One unified workspace for tasks, projects, and Asia/Manila working time."
        brandBody={<AuthSignInFeatures />}
        eyebrow="ACES INTELLIGENCE"
        title="Unable to open Workzone"
      >
        <div className="auth-alert is-error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{sessionError}</span>
        </div>
        <button
          className="button primary auth-submit"
          onClick={() => {
            setSessionError('');
            setRestoreAttempt((attempt) => attempt + 1);
            setView('loading');
          }}
        >
          Try again
          <RefreshCw size={16} />
        </button>
      </AuthShell>
    );
  }

  return (
    <main className="loading auth-loading" role="status">
      <aces-logo className="aces-logo" size="128" theme={dark ? 'dark' : 'light'} loading="" data-animate="none" />
      <LoadingStatus>Opening Workzone…</LoadingStatus>
    </main>
  );
}
