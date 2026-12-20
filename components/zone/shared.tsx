import { useState } from 'react';
import { csv } from '@/lib/core.mjs';
import type { Row } from '@/lib/workspace-row';
export type { Row };
export type Props = {
  d: Row;
  p: string;
  save: (action: string, payload: Row, scope?: string) => Promise<boolean>;
  refresh: () => void;
};
export async function api(p: string, action: string, data: unknown) {
  const response = await fetch('/api/zone?' + new URLSearchParams({ project: p, action }), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Unable to save');
  return result;
}
export function download(name: string, body: BlobPart) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export function Table({
  rows,
  columns,
  exportName,
}: {
  rows: Row[];
  columns: string[];
  exportName?: string;
}) {
  const [sort, setSort] = useState(''),
    [dir, setDir] = useState(1),
    [offset, setOffset] = useState(0);
  const ordered = sort
    ? [...rows].sort(
        (a, b) =>
          dir * String(a[sort] ?? '').localeCompare(String(b[sort] ?? ''), undefined, { numeric: true }),
      )
    : rows;
  const start = offset < rows.length ? offset : 0;
  return rows.length ? (
    <>
      <div className="z-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((k) => (
                <th key={k}>
                  <button
                    onClick={() => {
                      setDir(sort === k ? -dir : 1);
                      setSort(k);
                    }}
                  >
                    {k.replaceAll('_', ' ')} {sort === k ? (dir > 0 ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ordered.slice(start, start + 25).map((r, i) => (
              <tr key={i}>
                {columns.map((k) => (
                  <td key={k}>{r[k] ?? '—'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="z-line">
        {rows.length > 25 && (
          <>
            <button disabled={!start} onClick={() => setOffset(start - 25)}>
              Previous
            </button>
            {start + 1}–{Math.min(start + 25, rows.length)} of {rows.length}
            <button disabled={start + 25 >= rows.length} onClick={() => setOffset(start + 25)}>
              Next
            </button>
          </>
        )}
        {exportName && (
          <button
            onClick={() =>
              download(
                exportName + '.csv',
                csv([columns, ...ordered.map((r) => columns.map((k) => r[k]))]),
              )
            }
          >
            Export CSV
          </button>
        )}
      </div>
    </>
  ) : (
    <p>No matching records.</p>
  );
}
export const format = (ms: number) =>
  ms
    ? new Date(ms).toLocaleString('en-PH', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '—';
export function Fields({
  keys,
  value = {},
  areas = [],
}: {
  keys: string[];
  value?: Row;
  areas?: string[];
}) {
  return (
    <div className="z-grid">
      {keys.map((k) => (
        <label key={k}>
          {k.replaceAll('_', ' ')}
          {areas.includes(k) ? (
            <textarea rows={4} name={k} defaultValue={value[k] || ''} />
          ) : (
            <input
              type={
                ['start', 'due'].includes(k)
                  ? 'date'
                  : ['target', 'weekly', 'daily', 'threshold', 'sample', 'score'].includes(k)
                    ? 'number'
                    : ['cover', 'photo', 'work', 'assistant', 'link'].includes(k)
                      ? 'url'
                      : 'text'
              }
              min={0}
              max={['sample', 'score', 'threshold'].includes(k) ? 100 : undefined}
              name={k}
              defaultValue={value[k] ?? ''}
            />
          )}
        </label>
      ))}
    </div>
  );
}
export const fields = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form)) as Record<string, string>;
export function toggle(list: string[], key: string) {
  return list.includes(key) ? list.filter((x) => x !== key) : [...list, key];
}
export function Select({
  people,
  name = 'owner',
  label = 'Assign to',
}: {
  people: Row[];
  name?: string;
  label?: string;
}) {
  return (
    <label>
      {label}
      <select name={name}>
        <option value="">Unassigned</option>
        {people.map((x: Row) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Stats({ values }: { values: Row }) {
  return (
    <div className="z-stats">
      {Object.entries(values).map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}
export const path = (p: string, tab = 'overview') =>
  '/projects/' + encodeURIComponent(p) + (tab === 'overview' ? '' : '/' + tab);
export function jump(page: string) {
  return page === 'Overview' ? '/' : page === 'Projects' ? '/projects' : '/work/' + encodeURIComponent(page);
}
export const phase = (x: Row) =>
  x.status === 'archived' ? 'Archived' : x.phase === 'Archived' ? 'Active' : x.phase || 'Active';
export function progress(x: Row) {
  const target = x.target || x.hourly_target;
  const units = x.target ? x.approved : x.hours;
  return { target, units, percent: target ? Math.min(100, Math.floor((100 * units) / target)) : null };
}
