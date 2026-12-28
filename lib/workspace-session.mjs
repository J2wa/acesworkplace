// Restore from the server's HttpOnly cookie, never from browser-stored user data.
const expired = Symbol('expired');
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function read(fetcher, url, stage, wait) {
  const options = { credentials: 'same-origin', cache: 'no-store' };
  for (let attempt = 0; ; attempt++) {
    let response;
    try {
      response = await fetcher(url, options);
    } catch {
      if (attempt < 2) {
        await wait(350 * 2 ** attempt);
        continue;
      }
      throw new Error('Network error during ' + stage + '. Please reconnect and try again.');
    }
    if ([408, 409, 429, 500, 502, 503, 504].includes(response.status) && attempt < 2) {
      await wait(350 * 2 ** attempt);
      continue;
    }
    if (response.status === 401 && stage === 'workspace loading') return expired;
    if (!response.ok)
      throw new Error(
        'Unable to complete ' + stage + ' (HTTP ' + response.status + '). Please try again.',
      );
    try {
      return await response.json();
    } catch {
      throw new Error('Unexpected response during ' + stage + '. Please try again.');
    }
  }
}

export async function restoreWorkspace(fetcher = fetch, workspaceUrl = '/api/workspace', wait = pause) {
  const auth = await read(fetcher, '/api/auth/me', 'session verification', wait);
  if (!auth || !Object.hasOwn(auth, 'user'))
    throw new Error('Unable to check your session. Please try again.');
  if (auth.user === null) return { auth, data: null };
  if (!auth.user?.id) throw new Error('Invalid session response. Please try again.');
  const data = await read(fetcher, workspaceUrl, 'workspace loading', wait);
  if (data === expired) return { auth: { ...auth, user: null }, data: null };

  // The server binds Employee Preview to the real administrator's session.
  // Check both sides of this mapping before accepting a different effective user.
  const preview = data?.employee_preview;
  if (preview?.active) {
    if (
      auth.user.role !== 'ADMIN' ||
      data.user?.role !== 'EMPLOYEE' ||
      !data.user.id ||
      preview.realAdmin?.id !== auth.user.id ||
      preview.targetUser?.id !== data.user.id ||
      !['generic', 'employee'].includes(preview.mode)
    )
      throw new Error('Employee Preview changed. Please reload Workzone.');
  } else if (data?.user?.id !== auth.user.id) {
    throw new Error('The signed-in user changed. Please reload Workzone.');
  }
  return { auth, data };
}
