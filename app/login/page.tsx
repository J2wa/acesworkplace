import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import LoginForm from '@/components/login-form';
import { handle } from '@/lib/api';
import { sanitizeNextPath } from '@/lib/login-redirect';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const safeNext = sanitizeNextPath(next);

  const cookieStore = await cookies();
  const sessionToken = cookieStore.get('aces_session')?.value;
  if (sessionToken) {
    let signedIn = false;
    try {
      const cookieHeader = cookieStore
        .getAll()
        .map((c) => `${c.name}=${c.value}`)
        .join('; ');
      const meRes = await handle(
        new Request('http://127.0.0.1/api/auth/me', {
          headers: { cookie: cookieHeader },
        }),
      );
      if (meRes.ok) {
        const auth = (await meRes.json()) as { user?: { id?: string } | null };
        if (auth?.user?.id) signedIn = true;
      }
    } catch {
      /* Render login form if session check fails transiently. */
    }
    if (signedIn) redirect(safeNext);
  }

  return <LoginForm preview={process.env.VERCEL_ENV === 'preview'} nextPath={safeNext} />;
}
