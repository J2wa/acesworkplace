// Only for external work platforms. Never use this to validate service origins.
export function platformUrl(value?: string | null): string {
  if (typeof value !== 'string' || !/^https?:\/\/[^/?#]/i.test(value)) return '';
  if (/[\s\\]/.test(value) || Array.from(value).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    return url.hostname && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}
