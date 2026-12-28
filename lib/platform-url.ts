export function securePlatformUrl(value?: string | null): string {
  if (!value || !/^https:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
