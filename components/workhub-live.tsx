'use client';

import { useEffect, useState } from 'react';
import WorkhubApp, { type InitialRoute } from './workhub-app';
import type { Row } from '@/lib/workspace-row';

export default function WorkhubLive({
  initialAuth,
  initialData,
  initialWorkspaceUrl,
  initialRoute,
}: {
  initialAuth: Row;
  initialData: Row;
  initialWorkspaceUrl: string;
  initialRoute: InitialRoute;
}) {
  const [dark, setDark] = useState(false);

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

  return (
    <WorkhubApp
      initialAuth={initialAuth}
      initialData={initialData}
      initialWorkspaceUrl={initialWorkspaceUrl}
      initialRoute={initialRoute}
      dark={dark}
      onToggleTheme={toggleTheme}
      onSignedOut={() => {
        window.location.replace('/login');
      }}
    />
  );
}
