'use client';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from 'react';
import { Download, FileText, Send, X } from 'lucide-react';
import { api } from './shared';
import {
  actions,
  results,
  score,
  suggest,
  type Details,
  type Batch,
  type Candidate,
  type Board,
  type Report,
} from '@/lib/qa-common';
import Preview from './qa-preview';
import './qa.css';
const url = (project: string, action: string, id = '') =>
  '/api/zone?' + new URLSearchParams({ project, action: 'qa.' + action, id });
const date = (time: number) =>
  new Date(time).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const message = (e: unknown) => (e instanceof Error ? e.message : 'Unable to update QA results.');
const labels = (r: Report) => r.details.batches.map((t) => t.label).join(', ');
const status = (r: Report) =>
  !r.sent ? 'Draft' : r.acknowledged ? 'Acknowledged' : r.viewed ? 'Viewed' : 'Unread';
const appeal = (r: Report) =>
  r.events.map((e) => e.type).lastIndexOf('appeal') >
  r.events.map((e) => e.type).lastIndexOf('resolve');
const batch = (t: Candidate): Batch => ({
  id: t.id,
  label: t.label,
  reviewed: null,
  mistakes: null,
  replay: null,
});
type Edit = {
  file?: File;
  draft?: string;
  previous?: string;
  details: Details;
  ready: boolean;
  confirmed: boolean;
};
const create = (tasks: Candidate[] = [], file?: File, r?: Report): Edit => ({
  file,
  draft: r && !r.sent ? r.id : undefined,
  previous: r?.sent ? r.id : r?.previous || undefined,
  details: r?.details || {
    batches: tasks.map(batch),
    result: 'Feedback',
    feedback: '',
    deadline: '',
    actions: [actions[0]],
    notify: true,
    email: false,
    attach: false,
  },
  ready: false,
  confirmed: false,
});
const QA = createContext<{ enabled: boolean; button: (id: string) => ReactNode }>({
  enabled: false,
  button: () => null,
});
export const useQA = () => useContext(QA);

function Dialog({
  title,
  close,
  children,
  busy,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      className="qr qr-modal"
      aria-labelledby={titleId}
      ref={ref}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header className="qr-line">
        <h2 id={titleId}>{title}</h2>
        <button type="button" aria-label="Close" disabled={busy} onClick={close}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <fieldset disabled={busy}>{children}</fieldset>
    </dialog>
  );
}
export function QAResults({
  p,
  user,
  owner,
  view,
  preview,
  children,
}: {
  p: string;
  user: string;
  owner: boolean;
  view: string;
  preview: boolean;
  children?: ReactNode;
}) {
  const [board, setBoard] = useState<Board>(),
    [error, setError] = useState(''),
    [note, setNote] = useState(''),
    [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(''),
    [edits, setEdits] = useState<Edit[]>([]),
    [open, setOpen] = useState(view === 'quality'),
    [query, setQuery] = useState('');
  const refresh = useCallback(async () => {
    const res = await fetch(url(p, 'list'), { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok) throw Error(data.error || 'Cannot load QA results.');
    setBoard(data);
    return data as Board;
  }, [p]);
  const run = async (fn: () => Promise<void>): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    setError('');
    setNote('');
    try {
      await fn();
      await refresh();
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const change = (id: string, type: string, text = '') => api(p, 'qa.change', { id, type, text });
  useEffect(() => {
    if (preview || (!owner && view === 'settings')) return;
    let stopped = false;
    refresh()
      .then(async (b) => {
        const report = b.reports.find((r) => '#qa-' + r.id === location.hash);
        if (!stopped && report) {
          setSelected(report.id);
          if (report.recipient === user && !report.viewed && !report.superseded) {
            await api(p, 'qa.change', { id: report.id, type: 'view' });
            await refresh();
          }
        }
      })
      .catch((e) => {
        if (!stopped) setError(message(e));
      });
    return () => {
      stopped = true;
    };
  }, [refresh, user, preview, p, owner, view]);
  if (preview) return <>{children}</>;
  const warning = error ? (
    <p role="alert" className="qr-error">
      {error}
    </p>
  ) : null;
  if (!board || (!board.enabled && view !== 'settings'))
    return (
      <QA.Provider value={{ enabled: false, button: () => null }}>
        {warning}
        {children}
      </QA.Provider>
    );
  if (view === 'settings')
    return owner ? (
      <section className="qr qr-panel">
        <h2>QA results</h2>
        <p>
          Send private PDF reports for submitted tasks. Turning this off hides saved reports without
          deleting them.
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(async () => {
              await api(p, 'qa.enable', { enabled: !board.enabled });
            })
          }
        >
          {board.enabled ? 'Disable QA results' : 'Enable QA results'}
        </button>
        {warning}
      </section>
    ) : null;
  const { reports, tasks, send } = board;
  const current = reports.filter((r) => !r.superseded),
    sent = current.filter((r) => r.sent);
  const byTask = new Map(current.flatMap((r) => r.details.batches.map((b) => [b.id, r] as const)));
  const available = tasks.filter((t) => !byTask.has(t.id));
  const detail = reports.find((r) => r.id === selected);
  const close = () => {
    setSelected('');
    setEdits([]);
    setError('');
    if (location.hash.startsWith('#qa-'))
      history.replaceState(null, '', location.pathname + location.search);
  };
  const show = (r: Report) => {
    setError('');
    setNote('');
    if (!r.sent) {
      setEdits([create([], undefined, r)]);
      return;
    }
    setSelected(r.id);
    if (user === r.recipient && !r.viewed && !r.superseded)
      void run(async () => {
        await change(r.id, 'view');
      });
  };
  function button(id: string) {
    const report = byTask.get(id);
    const t = tasks.find((t) => t.id === id);
    if (!report && !t) return '—';
    return (
      <button
        type="button"
        disabled={busy}
        className="qr-action"
        onClick={() => (report ? show(report) : setEdits([create([t!])]))}
      >
        {report ? status(report) : 'Send result'}
      </button>
    );
  }
  const metrics = [
    ['Sent', sent.length],
    ['Viewed', sent.filter((r) => r.viewed).length],
    ['Acknowledged', sent.filter((r) => r.acknowledged).length],
    [
      'Awaiting acknowledgment',
      sent.filter((r) => !r.acknowledged && r.details.actions.includes(actions[0])).length,
    ],
    [
      'Corrections due',
      sent.filter((r) => r.details.actions.includes(actions[1]) && !r.corrected).length,
    ],
    ['Open appeals', sent.filter(appeal).length],
  ];
  const people = Array.from(new Set(sent.map((r) => r.recipient))).map((id) => {
    const rows = sent.filter((r) => r.recipient === id);
    return { id, name: rows[0].name, accuracy: score(rows.flatMap((r) => r.details.batches)) };
  });
  const shown = current.filter((r) =>
    (
      labels(r) +
      ' ' +
      r.name +
      ' ' +
      status(r) +
      ' ' +
      r.details.result +
      (appeal(r) ? ' appeal' : '')
    )
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  const submit = (publish: boolean) =>
    run(async () => {
      let count = 0,
        failed = 0;
      for (const item of edits) {
        const data = new FormData(),
          recipient = tasks.find((t) => t.id === item.details.batches[0]?.id)?.recipient;
        data.set(
          'data',
          JSON.stringify({
            details: item.details,
            recipient,
            draft: item.draft,
            previous: item.previous,
            send: publish,
            confirmed: item.confirmed,
          }),
        );
        if (item.file) data.set('file', item.file);
        const res = await fetch(url(p, 'save'), { method: 'POST', body: data });
        const body = await res.json();
        if (!res.ok) {
          await refresh();
          throw Error((count ? count + ' saved. ' : '') + (body.error || 'Could not save report.'));
        }
        if (body.mail === 'Failed') failed++;
        count++;
        setEdits(edits.slice(count));
      }
      setNote(
        count +
          (publish ? ' published in Workzone.' : ' saved as draft.') +
          (failed ? ' Email failed for ' + failed + '. Open the report to retry.' : ''),
      );
    });
  return (
    <QA.Provider value={{ enabled: true, button }}>
      <section className="qr qr-panel">
        <div className="qr-line">
          <h2>
            <FileText size={18} aria-hidden="true" />
            {send || owner || people.some((x) => x.id !== user) ? 'QA results' : 'My QA results'}
          </h2>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Collapse' : 'View reports (' + sent.length + ')'}
          </button>
          {send && (
            <button
              type="button"
              className="z-primary"
              onClick={() => {
                setError('');
                setEdits([create()]);
              }}
            >
              <Send size={15} aria-hidden="true" /> Send QA result
            </button>
          )}
        </div>
        {note && <p role="status">{note}</p>}
        {!detail && !edits.length && warning}
        {open && (
          <>
            <div className="qr-metrics">
              {metrics.map(([k, v]) => (
                <div key={k}>
                  <b>{v}</b>
                  <span className="qr-metric-label">{k}</span>
                </div>
              ))}
            </div>
            {people.length > 0 && (
              <details open={people.length === 1}>
                <summary>Overall accuracy by evaluator</summary>
                <p>
                  Weighted by reviewed items. Only confirmed mistakes reduce accuracy. Unscored
                  batches are excluded.
                </p>
                {people.map((x) => (
                  <div key={x.id}>
                    {x.name} · <strong>{x.accuracy}</strong>
                  </div>
                ))}
              </details>
            )}
            <div className="qr-line">
              <input
                type="search"
                aria-label="Search QA results"
                placeholder="Batch, evaluator, status or appeal"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button type="button" disabled={busy} onClick={() => run(async () => {})}>
                Refresh
              </button>
            </div>
            {shown.length === 0 && <p>No matching QA reports.</p>}
            {shown.map((r) => {
              const st = status(r);
              return (
                <button key={r.id} type="button" className="qr-report" onClick={() => show(r)}>
                  <span>
                    <strong className="qr-report-title">
                      {r.name} · {labels(r)}
                      {appeal(r) && (
                        <span className="qr-status-pill is-appeal">Open appeal</span>
                      )}
                    </strong>
                    <small>
                      {date(r.updated)} · v{r.revision} · {r.details.result}
                      {r.mail === 'Failed' ? ' · Email failed' : ''}
                    </small>
                  </span>
                  <b className="qr-report-score">{score(r.details.batches)}</b>
                  <span className={'qr-status-pill is-' + st.toLowerCase()}>{st}</span>
                </button>
              );
            })}
          </>
        )}
      </section>
      {children}
      {edits.length > 0 && (
        <Dialog
          title={edits[0].previous ? 'Revise QA result' : 'Send QA result'}
          busy={busy}
          close={close}
        >
          <Editor
            edits={edits}
            set={setEdits}
            tasks={tasks}
            available={available}
            reports={reports}
            p={p}
            save={submit}
            warning={warning}
            discard={(id) =>
              run(async () => {
                await change(id, 'discard');
                close();
              })
            }
          />
        </Dialog>
      )}
      {detail && (
        <Dialog title={'QA result · v' + detail.revision} busy={busy} close={close}>
          <ReportView
            key={detail.id}
            r={detail}
            p={p}
            reports={reports}
            user={user}
            send={send}
            show={show}
            revise={() => {
              setSelected('');
              setEdits([create([], undefined, detail)]);
            }}
            act={(type, text) =>
              run(async () => {
                await change(detail.id, type, text);
              })
            }
          />
          {warning}
        </Dialog>
      )}
    </QA.Provider>
  );
}
function Editor({
  edits,
  set,
  tasks,
  available,
  reports,
  p,
  save,
  warning,
  discard,
}: {
  edits: Edit[];
  set: React.Dispatch<React.SetStateAction<Edit[]>>;
  tasks: Candidate[];
  available: Candidate[];
  reports: Report[];
  p: string;
  save: (v: boolean) => void;
  warning: ReactNode;
  discard: (id: string) => void;
}) {
  const [problem, setProblem] = useState('');
  const [uploadVersion, setUploadVersion] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const first = edits[0],
    locked = !!(first.previous || first.draft);
  const ids = edits.flatMap((item) => item.details.batches.map((t) => t.id));
  const duplicates = new Set(ids).size !== ids.length;
  const ready =
    !duplicates && edits.every((item) => item.details.batches.length && (item.file || item.draft));
  const confirmed = ready && edits.every((item) => item.ready && item.confirmed);
  function upload(files: File[]) {
    if (!files.length) return;
    if (files.some((f) => f.size > 4194304 || !f.name.toLowerCase().endsWith('.pdf'))) {
      setProblem('Choose PDFs of 4 MB or less each.');
      return;
    }
    setUploadVersion((n) => n + 1);
    setProblem('');
    if (files.length === 1 && (locked || first.details.batches.length || edits.length === 1)) {
      const batches = first.details.batches.length
        ? first.details.batches
        : suggest(files[0].name, available).map(batch);
      set([
        {
          ...first,
          file: files[0],
          details: { ...first.details, batches },
          confirmed: false,
          ready: false,
        },
      ]);
    } else set(files.map((file) => create(suggest(file.name, available), file)));
  }
  return (
    <>
      <label className="qr-upload-label">
        {locked ? 'Replacement PDF' : 'Upload one or more PDFs'} · 4 MB each
        <input
          type="file"
          accept=".pdf,application/pdf"
          multiple={!locked && !first.details.batches.length}
          onChange={(e) => {
            upload(Array.from(e.target.files || []));
            e.target.value = '';
          }}
        />
      </label>
      {problem && (
        <p role="alert" className="qr-error">
          {problem}
        </p>
      )}
      <p>
        Check the suggested batch IDs and recipient against each PDF. A combined report must belong
        to one evaluator.
      </p>
      {edits.map((item, i) => {
        const { details: d } = item,
          draft = reports.find((r) => r.id === item.draft);
        const source = item.file || (draft ? url(p, 'pdf', draft.id) : null);
        const recipient = tasks.find((t) => t.id === d.batches[0]?.id);
        const update = (patch: Partial<Edit>) =>
          set((old) => old.map((x, n) => (n === i ? { ...x, ...patch } : x)));
        const edit = (patch: Partial<Details>) =>
          update({ details: { ...d, ...patch }, confirmed: false });
        const toggle = (label: string, checked: boolean, fn: (v: boolean) => void) => (
          <label className="qr-check" key={label}>
            <input type="checkbox" checked={checked} onChange={(e) => fn(e.target.checked)} />
            {label}
          </label>
        );
        return (
          <section
            className="qr-edit"
            key={
              uploadVersion +
              '-' +
              i +
              '-' +
              (item.file?.name || draft?.id || '') +
              '-' +
              item.file?.lastModified
            }
          >
            <div className="qr-line">
              <strong>{item.file?.name || draft?.filename || 'Choose a PDF'}</strong>
              {edits.length > 1 && (
                <button type="button" onClick={() => set(edits.filter((_, n) => n !== i))}>
                  Remove PDF
                </button>
              )}
            </div>
            {!item.previous && (
              <label>
                Add batch
                <select
                  value=""
                  onChange={(e) => {
                    const t = available.find((t) => t.id === e.target.value);
                    if (t) edit({ batches: [...d.batches, batch(t)] });
                  }}
                >
                  <option value="">Select a submitted task…</option>
                  {available
                    .filter(
                      (t) =>
                        (!recipient || recipient.recipient === t.recipient) &&
                        (!draft || draft.recipient === t.recipient) &&
                        !edits.some((x) => x.details.batches.some((b) => b.id === t.id)),
                    )
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label} · {t.name} · {t.account} · {t.date}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <h4>Recipient · {recipient?.name || 'Select a batch'}</h4>
            {d.batches.map((b) => (
              <div className="qr-batch" key={b.id}>
                <div className="qr-line">
                  <strong>
                    Batch {b.label} · {tasks.find((t) => t.id === b.id)?.account} · {score([b])}
                  </strong>
                  {!item.previous && !item.draft && (
                    <button
                      type="button"
                      onClick={() => edit({ batches: d.batches.filter((x) => x.id !== b.id) })}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="qr-grid">
                  {(['reviewed', 'mistakes', 'replay'] as const).map((field, j) => (
                    <label key={field}>
                      {['Items reviewed', 'Confirmed mistakes', 'Needs replay'][j]}
                      <input
                        type="number"
                        min={j === 0 ? 1 : 0}
                        inputMode="numeric"
                        value={b[field] ?? ''}
                        onChange={(e) =>
                          edit({
                            batches: d.batches.map((x) =>
                              x.id === b.id
                                ? {
                                    ...x,
                                    [field]: e.target.value === '' ? null : Number(e.target.value),
                                  }
                                : x,
                            ),
                          })
                        }
                      />
                    </label>
                  ))}
                </div>
              </div>
            ))}
            <label>
              Result
              <select
                value={d.result}
                onChange={(e) => edit({ result: e.target.value as Details['result'] })}
              >
                {results.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Reviewer feedback (optional)
              <textarea
                value={d.feedback}
                rows={3}
                onChange={(e) => edit({ feedback: e.target.value })}
              />
            </label>
            <h4>Required actions</h4>
            <div className="qr-grid">
              {actions.map((a) =>
                toggle(a, d.actions.includes(a), (checked) =>
                  edit({
                    actions: checked ? [...d.actions, a] : d.actions.filter((x) => x !== a),
                    deadline: !checked && a === actions[0] ? '' : d.deadline,
                  }),
                ),
              )}
            </div>
            {d.actions.includes(actions[0]) && (
              <label>
                Acknowledge by (optional, Manila time)
                <input
                  type="date"
                  value={d.deadline}
                  onChange={(e) => edit({ deadline: e.target.value })}
                />
                <small>Workzone reminds the recipient after 24 hours if still pending.</small>
              </label>
            )}
            <h4>Delivery</h4>
            <div className="qr-grid">
              {toggle('Workzone notification', d.notify, (v) => edit({ notify: v }))}
              {toggle('Email notification', d.email, (v) => edit({ email: v, attach: false }))}
              {d.email && toggle('Attach PDF to email', d.attach, (v) => edit({ attach: v }))}
            </div>
            {d.attach && (
              <p>An emailed copy stays available outside Workzone even after a revision.</p>
            )}
            {source && <Preview source={source} onReady={() => update({ ready: true })} />}
            {item.ready &&
              recipient &&
              toggle(
                'I verified this PDF and all listed batches for ' + recipient.name,
                item.confirmed,
                (v) => update({ confirmed: v }),
              )}
          </section>
        );
      })}
      {duplicates && (
        <p role="alert" className="qr-error">
          A batch appears in more than one report. Remove the duplicate before sending.
        </p>
      )}
      {warning}
      <div className="qr-line qr-footer">
        {first.draft &&
          (confirmDiscard ? (
            <span className="qr-confirm-bar" role="group" aria-label="Confirm discard draft">
              <span>Discard this private draft?</span>
              <button
                type="button"
                className="qr-danger"
                onClick={() => {
                  setConfirmDiscard(false);
                  discard(first.draft!);
                }}
              >
                Confirm discard
              </button>
              <button type="button" onClick={() => setConfirmDiscard(false)}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmDiscard(true)}>
              Discard draft
            </button>
          ))}
        <button type="button" disabled={!ready} onClick={() => save(false)}>
          Save draft
        </button>
        <button type="button" className="z-primary" disabled={!confirmed} onClick={() => save(true)}>
          {edits.length === 1 ? 'Send QA result' : 'Send ' + edits.length + ' reports'}
        </button>
      </div>
    </>
  );
}
function ReportView({
  r,
  p,
  user,
  reports,
  send,
  act,
  revise,
  show,
}: {
  r: Report;
  p: string;
  user: string;
  reports: Report[];
  send: boolean;
  act: (type: string, text?: string) => Promise<boolean>;
  revise: () => void;
  show: (r: Report) => void;
}) {
  const [text, setText] = useState('');
  const d = r.details,
    mine = r.recipient === user,
    prior = reports.find((x) => x.id === r.previous),
    next = reports.find((x) => x.previous === r.id && x.sent),
    st = status(r);
  const file = url(p, 'pdf', r.id);
  return (
    <>
      <div className="qr-line">
        <strong className="qr-report-title">
          {r.name} · {d.result}
          {appeal(r) && <span className="qr-status-pill is-appeal">Open appeal</span>}
        </strong>
        <span className={'qr-status-pill is-' + st.toLowerCase()}>{st}</span>
      </div>
      <p>
        Sent by {r.reviewer} · {date(r.sent!)} PHT
      </p>
      {d.batches.map((t) => (
        <div key={t.id} className="qr-batch">
          <strong>
            Batch {t.label} · {score([t])}
          </strong>
          {t.reviewed != null && t.reviewed > 0 && (
            <div>
              {t.reviewed} reviewed · {t.mistakes ?? '—'} confirmed mistakes · {t.replay ?? '—'}{' '}
              awaiting replay
            </div>
          )}
        </div>
      ))}
      {d.feedback && <p className="qr-text">{d.feedback}</p>}
      <strong>{d.actions.join(' · ')}</strong>
      {d.deadline && <p>Acknowledge by {d.deadline} (PHT)</p>}
      <div className="qr-line">
        <a className="qr-download-btn" href={file + '&download=1'}>
          <Download size={15} aria-hidden="true" />
          Download {r.filename}
        </a>
      </div>
      <Preview source={file} />
      <h4>Report history</h4>
      <p>
        Workzone notice · {d.notify ? 'Yes' : 'No'} · Email · {r.mail}
      </p>
      {r.viewed && <div>Viewed · {date(r.viewed)}</div>}
      {r.acknowledged && <div>Acknowledged · {date(r.acknowledged)}</div>}
      {r.corrected && <div>Corrections completed · {date(r.corrected)}</div>}
      <div className="qr-line">
        {prior && (
          <button type="button" onClick={() => show(prior)}>
            Previous version
          </button>
        )}
        {next && (
          <button type="button" onClick={() => show(next)}>
            Newer version
          </button>
        )}
        {!r.superseded && send && !mine && (
          <button type="button" onClick={revise}>
            Revise report
          </button>
        )}
        {!r.superseded && send && user === r.sender && ['Pending', 'Failed'].includes(r.mail) && (
          <button type="button" onClick={() => void act('retry')}>
            Retry email
          </button>
        )}
      </div>
      {r.events.map((e, i) => (
        <div key={i} className="qr-batch">
          <strong>
            {e.by} · {e.type}
          </strong>
          <small>{date(e.at)}</small>
          <p className="qr-text">{e.text}</p>
        </div>
      ))}
      {!r.superseded && (
        <>
          {mine && (
            <div className="qr-line">
              {!r.acknowledged && (
                <button type="button" className="z-primary" onClick={() => void act('ack')}>
                  Acknowledge receipt
                </button>
              )}
              {d.actions.includes(actions[1]) && !r.corrected && (
                <button type="button" onClick={() => void act('correct')}>
                  Mark corrections complete
                </button>
              )}
            </div>
          )}
          <label>
            {mine ? 'Finding or question' : 'Response to evaluator'}
            <textarea
              rows={3}
              value={text}
              maxLength={3000}
              onChange={(e) => setText(e.target.value)}
              placeholder={
                mine
                  ? 'Include the item ID and explain the concern.'
                  : 'Explain the decision or next steps.'
              }
            />
          </label>
          <div className="qr-line">
            {(mine ? ['question', 'appeal'] : appeal(r) ? ['reply', 'resolve'] : ['reply']).map(
              (type) => (
                <button
                  key={type}
                  type="button"
                  disabled={!text.trim()}
                  onClick={async () => {
                    const ok = await act(type, text);
                    if (ok) setText('');
                  }}
                >
                  {
                    {
                      question: 'Ask for clarification',
                      appeal: 'Submit appeal',
                      reply: 'Send response',
                      resolve: 'Resolve appeal',
                    }[type]
                  }
                </button>
              ),
            )}
          </div>
        </>
      )}
    </>
  );
}
