'use client';
import { useState } from 'react';
import { unzipSync, strFromU8 } from 'fflate';
import { csv, xlsx } from '@/lib/core.mjs';
import { headings, workHeadings } from '@/lib/wz-common';
import { api, download, type Row } from './shared';

export function delimited(source: string) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const sep = text.split('\n')[0].includes('\t') ? '\t' : ',';
  const result: string[][] = [];
  let line: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (ch === '\n' || ch === sep)) {
      line.push(cell.trim());
      cell = '';
      if (ch === '\n') {
        if (line.some(Boolean)) result.push(line);
        line = [];
      }
    } else cell += ch;
  }
  if (quoted) throw Error('Check the closing quotes.');
  return result;
}
async function workbook(file: File) {
  let bytes = 0;
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter: (f) => {
      if (!['xl/sharedStrings.xml', 'xl/worksheets/sheet1.xml'].includes(f.name)) return false;
      bytes += f.originalSize;
      if (bytes > 8000000) throw Error('Workbook too large.');
      return true;
    },
  });
  const xml = (name: string) =>
    new DOMParser().parseFromString(
      files[name] ? strFromU8(files[name]) : '<empty/>',
      'application/xml',
    );
  const strings = Array.from(
    xml('xl/sharedStrings.xml').querySelectorAll('si'),
    (el) => el.textContent || '',
  );
  const sheet = xml('xl/worksheets/sheet1.xml');
  if (sheet.querySelector('f,parsererror')) throw Error('Use plain values on the first sheet.');
  return Array.from(sheet.querySelectorAll('row'), (r) => {
    const row: string[] = [];
    for (const cell of r.querySelectorAll('c')) {
      const col = cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0] || 'A';
      const v = cell.textContent || '';
      if (col.length > 1 && v) throw Error('Unexpected columns.');
      const idx = col.charCodeAt(0) - 65;
      row[idx] =
        cell.getAttribute('t') === 's'
          ? strings[Number(v)] || ''
          : idx === 8 && /^\d{5}$/.test(v)
            ? new Date((Number(v) - 25569) * 86400000).toISOString().slice(0, 10)
            : v;
    }
    return row;
  }).filter((r) => r.some(Boolean));
}
export default function Importer({ p, runs, refresh }: { p: string; runs: Row[]; refresh: () => void }) {
  const cols = p ? workHeadings : headings;
  const [grid, setGrid] = useState<string[][]>([]),
    [result, setResult] = useState<Row[]>([]),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(''),
    [done, setDone] = useState(0),
    [mode, setMode] = useState('skip'),
    [fields, setFields] = useState<string[]>([]),
    [run, setRun] = useState(''),
    [offset, setOffset] = useState(0),
    [send, setSend] = useState(false),
    [paste, setPaste] = useState('');
  const key = (r: string[]) => r[p ? 0 : 1]?.trim().toLowerCase();
  function load(rows: string[][]) {
    if (rows[0]?.[0]?.trim().toLowerCase() === cols[0].toLowerCase()) rows = rows.slice(1);
    if (!rows.length || rows.length > 1000 || rows.some((r) => r.length > cols.length))
      throw Error('Use 1–1,000 rows and the exact template columns. Never include passwords.');
    setGrid(rows.map((r) => cols.map((_, i) => r[i] || '')));
    setOffset(0);
    setRun(crypto.randomUUID());
    setResult([]);
    setMsg('');
  }
  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setMsg('');
    try {
      await work();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function process(write: boolean) {
    return attempt(async () => {
      const seen = new Set<string>(),
        codes = new Set<string>();
      const output: Row[] = [];
      setDone(0);
      for (let start = 0; start < grid.length; start += 25) {
        const rows = grid.slice(start, start + 25);
        const reply = await api(p, write ? 'import' : 'validate', {
          run,
          offset: start,
          mode,
          fields,
          rows,
        });
        reply.results.forEach((v: Row, i: number) => {
          const k = key(rows[i]);
          const code = !p ? rows[i][2]?.trim().toLowerCase() : '';
          output.push(
            k && seen.has(k)
              ? { error: p ? 'Duplicate account' : 'Duplicate email' }
              : code && codes.has(code)
                ? { error: 'Duplicate employee ID' }
                : v,
          );
          if (code) codes.add(code);
          seen.add(k);
        });
        setDone(output.length);
        setResult([...output]);
      }
      if (write) {
        const failed = output.filter((x) => x.error).length;
        let issues = 0;
        if (send && !p)
          for (const item of output)
            if (item.outcome === 'created' && !item.replay) {
              try {
                await api('', 'invite', { id: item.entity });
              } catch {
                item.inviteFailed = true;
                issues++;
              }
            }
        setResult([...output]);
        setMsg(
          `${output.length - failed} rows processed · ${failed} failed · ${issues} invitations to retry in Directory`,
        );
        refresh();
      }
    });
  }
  const invalid = result.filter((r) => r.error).length,
    ready = result.length === grid.length && grid.length > 0 && !invalid;
  return (
    <article className="z-card">
      <h2>{p ? 'Work accounts' : 'Employee accounts'}</h2>
      <p>
        {p
          ? 'Use project member IDs separated by |. Existing credentials stay encrypted.'
          : 'Separate multiple projects and roles with |. Use Contributor, Lead, QA or Manager. Dates use YYYY-MM-DD.'}
      </p>
      <fieldset disabled={busy}>
        <div className="z-line">
          <button onClick={() => download('accounts.csv', csv([cols]))}>CSV template</button>
          <button
            onClick={() =>
              download('accounts.xlsx', new Uint8Array(xlsx([{ name: 'Accounts', rows: [cols] }])))
            }
          >
            Excel template
          </button>
          <input
            type="file"
            aria-label="Upload spreadsheet"
            accept=".csv,.xlsx,.tsv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file)
                void attempt(async () => {
                  if (file.size > 4000000) throw Error('Use a file up to 4 MB.');
                  load(
                    file.name.toLowerCase().endsWith('.xlsx')
                      ? await workbook(file)
                      : delimited(await file.text()),
                  );
                });
            }}
          />
        </div>
        {p && (
          <form
            className="z-line"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const start = String(f.get('start'));
              load(
                Array.from({ length: Number(f.get('count')) }, (_, i) => {
                  const name =
                    String(f.get('prefix')) + String(Number(start) + i).padStart(start.length, '0');
                  return [name, String(f.get('member')), name, 'Active'];
                }),
              );
            }}
          >
            <label>
              Prefix
              <input name="prefix" defaultValue="ACES-AUDIO-" required />
            </label>
            <label>
              Start
              <input name="start" pattern="[0-9]{1,9}" defaultValue="001" required />
            </label>
            <label>
              Quantity
              <input name="count" type="number" defaultValue={100} min={1} max={1000} required />
            </label>
            <label>
              Employee IDs
              <input name="member" />
            </label>
            <button>Generate</button>
          </form>
        )}
        <textarea
          rows={3}
          aria-label="Paste spreadsheet"
          placeholder="Paste cells from Google Sheets here"
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
        />
        <div className="z-line">
          <button onClick={() => attempt(async () => load(delimited(paste)))}>Load pasted rows</button>
          <button
            onClick={() =>
              attempt(async () => {
                load([...grid, []]);
                setOffset(Math.floor(grid.length / 25) * 25);
              })
            }
          >
            Add row
          </button>
          <select
            aria-label="Existing records"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value);
              setResult([]);
            }}
          >
            <option value="skip">Skip existing</option>
            <option value="assign">Add assignments</option>
            <option value="update">Update selected fields and assign</option>
          </select>
          {mode === 'update' &&
            (p ? ['sheet', 'status'] : ['name', 'department', 'employment', 'start', 'status']).map(
              (f) => (
                <label key={f}>
                  <input
                    type="checkbox"
                    checked={fields.includes(f)}
                    onChange={() => {
                      setFields(fields.includes(f) ? fields.filter((x) => x !== f) : [...fields, f]);
                      setResult([]);
                    }}
                  />
                  {f}
                </label>
              ),
            )}
        </div>
        {!!grid.length && (
          <>
            <div className="z-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Result</th>
                    {cols.map((v) => (
                      <th key={v}>{v}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grid.slice(offset, offset + 25).map((r, i) => {
                    const n = i + offset,
                      v = result[n];
                    return (
                      <tr key={n}>
                        <td>
                          {n + 1} · {v?.error || v?.outcome || 'Unchecked'}{' '}
                          <button
                            aria-label="Remove row"
                            onClick={() => {
                              setGrid(grid.filter((_, j) => j !== n));
                              setResult([]);
                            }}
                          >
                            ×
                          </button>
                        </td>
                        {r.map((s, j) => (
                          <td key={j}>
                            <input
                              aria-label={cols[j] + ' ' + (n + 1)}
                              value={s}
                              onChange={(e) => {
                                setGrid(
                                  grid.map((row, k) =>
                                    k === n
                                      ? row.map((x, col) => (col === j ? e.target.value : x))
                                      : row,
                                  ),
                                );
                                setResult([]);
                              }}
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="z-line">
              <button disabled={!offset} onClick={() => setOffset(offset - 25)}>
                Previous
              </button>
              {offset + 1}–{Math.min(grid.length, offset + 25)} of {grid.length}
              <button disabled={offset + 25 >= grid.length} onClick={() => setOffset(offset + 25)}>
                Next
              </button>
              <button onClick={() => process(false)}>Validate</button>
              {!p && (
                <label>
                  <input type="checkbox" checked={send} onChange={() => setSend(!send)} />
                  Email activation invitations
                </label>
              )}
              <button className="z-primary" disabled={!ready} onClick={() => process(true)}>
                Import {grid.length}
              </button>
            </div>
            <p>
              {result.length - invalid} valid · {invalid} invalid ·{' '}
              {result.filter((r) => r.existing).length} existing ·{' '}
              {result.filter((r) => r.error?.includes('Duplicate')).length} duplicates
            </p>
            {invalid > 0 && (
              <>
                <button
                  onClick={() =>
                    download('failed.csv', csv([cols, ...grid.filter((_, i) => result[i]?.error)]))
                  }
                >
                  Download failed rows
                </button>
                <button onClick={() => load(grid.filter((_, i) => result[i]?.error))}>
                  Correct failed rows
                </button>
              </>
            )}
          </>
        )}
      </fieldset>
      {busy && <progress value={done} max={grid.length || 1} />}
      <p role="status">{msg}</p>
      <details>
        <summary>Import history</summary>
        {runs?.map((r) => (
          <div className="z-line" key={r.run}>
            {new Date(r.created).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} · {r.processed}{' '}
            rows · {r.added} created · {r.reversed} reversed
            {r.added > r.reversed && (
              <button
                onClick={() => {
                  if (
                    confirm(
                      'Deactivate eligible new records? Existing work and history will be retained.',
                    )
                  )
                    void attempt(async () => {
                      let n = 0,
                        count;
                      do {
                        count = (await api(p, 'reverse', { run: r.run })).count;
                        n += count;
                      } while (count === 25);
                      setMsg(n + ' deactivated');
                      refresh();
                    });
                }}
              >
                Reverse eligible
              </button>
            )}
          </div>
        ))}
      </details>
    </article>
  );
}
