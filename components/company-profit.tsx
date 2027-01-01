'use client';
import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { profitProjection } from '@/lib/profit-core.mjs';
import { PAY_BASES } from '@/lib/core.mjs';
import {
  NAV_PREFS_EVENT,
  getHideFinancialAmounts,
  toggleHideFinancialAmounts,
} from '@/lib/nav-preferences';
import { formatCurrencyMasked } from '@/lib/status-labels';
import HelpTip from './help-tip';
import styles from './company-profit.module.css';
import type { Row } from '@/lib/workspace-row';

export default function CompanyProfit({ data, filters }: { data: Row; filters: Row }) {
  const [hideAmounts, setHideAmounts] = useState(false);

  useEffect(() => {
    const sync = () => setHideAmounts(getHideFinancialAmounts());
    const raf = requestAnimationFrame(sync);
    window.addEventListener(NAV_PREFS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener(NAV_PREFS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const fmt = (cents: number) => formatCurrencyMasked(cents, hideAmounts);
  const { groups, projects, approved: totals, pending, projected } = profitProjection(data.profit_rows ?? [], filters);
  const projectNames = new Map<string, string>((data.projects ?? []).map((p: Row) => [p.id, p.name] as const));
  const projectionMetrics = [
    ['Projected client revenue', projected.revenue, pending.revenue],
    ['Projected employee pay', projected.pay, pending.pay],
    ['Projected gross profit', projected.profit, pending.profit],
  ] as const;

  return (
    <>
      <div className="section-heading profit-privacy-bar">
        <span className="muted">Financial privacy applies across Overview, Payroll, and Company Profit.</span>
        <button
          type="button"
          className="button privacy-toggle-btn"
          aria-pressed={hideAmounts}
          onClick={() => setHideAmounts(toggleHideFinancialAmounts())}
        >
          {hideAmounts ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
          {hideAmounts ? 'Show amounts' : 'Hide amounts'}
        </button>
      </div>
      <div className="stats-grid profit-stats">
        <article className="stat-card min-w-0">
          <div className="stat-label">
            <span className="label-with-tip">
              Client revenue
              <HelpTip
                label="Client revenue"
                text="Value of approved and paid work calculated using the project's captured client rates (not payments received)."
              />
            </span>
          </div>
          <div className="stat-value money-value tabular wrap-anywhere">{fmt(totals.revenue)}</div>
          <div className="stat-foot">Approved and paid work with a client rate</div>
        </article>
        <article className="stat-card min-w-0">
          <div className="stat-label">Employee pay</div>
          <div className="stat-value money-value tabular wrap-anywhere">{fmt(totals.pay)}</div>
          <div className="stat-foot">Cost of the same work</div>
        </article>
        <article className="stat-card min-w-0">
          <div className="stat-label">
            <span className="label-with-tip">
              Company gross profit
              <HelpTip
                label="Gross profit"
                text="Client revenue minus employee payroll for approved and paid priced work. Excludes overhead and other business expenses."
              />
            </span>
          </div>
          <div className="stat-value money-value tabular wrap-anywhere">{fmt(totals.profit)}</div>
          <div className="stat-foot">Client revenue minus employee pay</div>
        </article>
      </div>
      <section aria-labelledby="projected-income">
        <div className="section-heading">
          <div>
            <h2 id="projected-income">Projected income</h2>
            <p>
              {pending.count
                ? `Assumes approval of ${pending.count === 1 ? 'the pending work line' : `all ${pending.count} pending work lines`} in this selection.`
                : 'No pending work in this selection. Projections match approved totals.'}
            </p>
          </div>
        </div>
        <div className="stats-grid profit-stats">
          {projectionMetrics.map(([label, amount, change]) => (
            <article className="stat-card min-w-0" key={label}>
              <div className="stat-label">{label}</div>
              <div className="stat-value money-value tabular wrap-anywhere">{fmt(amount)}</div>
              <div className="stat-foot"><span className="whitespace-normal wrap-anywhere">{fmt(change)} from pending work</span></div>
            </article>
          ))}
        </div>
      </section>
      {(totals.unpriced > 0 || pending.unpriced > 0) && (
        <div className="notice">
          Totals and projections exclude work without client rates ({totals.unpriced} approved or paid, {pending.unpriced} pending).
          A Super Admin can price unpaid work in Project management.
        </div>
      )}
      <p className="earnings-scope">
        Figures use logged rates and any corrections to unpaid work. Revenue measures work value, not cash received. Gross profit excludes overhead and other business expenses.
      </p>
      <section aria-labelledby="project-breakdown">
        <div className="section-heading">
          <div>
            <h2 id="project-breakdown">Projected income by project</h2>
            <p>Projected gross profit combines current gross profit and profit from pending work.</p>
          </div>
        </div>
        <div className="card">
          {projects.length ? (
            <div className="table-scroll">
              <table className={styles.breakdown} aria-labelledby="project-breakdown">
                <thead>
                  <tr>
                    <th scope="col">Project</th>
                    <th scope="col">Projected gross profit</th>
                    <th scope="col">Current gross profit</th>
                    <th scope="col">Profit from pending</th>
                    <th scope="col">Projected revenue</th>
                    <th scope="col">Projected employee pay</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((project: Row) => {
                    const { project_id, approved, pending, projected } = project;
                    const unpriced = approved.unpriced + pending.unpriced;
                    return (
                      <tr key={project_id}>
                        <td>
                          <strong>{projectNames.get(project_id) ?? 'Project'}</strong>
                          <div className={styles.detail}>
                            {pending.count} pending{unpriced > 0 && ` · ${unpriced} excluded without client rates`}
                          </div>
                        </td>
                        <td data-label="Projected gross profit"><strong>{fmt(projected.profit)}</strong></td>
                        <td data-label="Current gross profit">{fmt(approved.profit)}</td>
                        <td data-label="Profit from pending">{fmt(pending.profit)}</td>
                        <td data-label="Projected revenue">{fmt(projected.revenue)}</td>
                        <td data-label="Projected employee pay">{fmt(projected.pay)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="empty"><p>No approved, paid or pending work in this selection.</p></div>
          )}
        </div>
      </section>
      <div className="section-heading"><h2>Approved and paid work by project</h2></div>
      <section className="card">
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Project</th>
                <th>Pay basis</th>
                <th>Priced units</th>
                <th>Client revenue</th>
                <th>Employee pay</th>
                <th>Gross profit</th>
                <th>Unpriced lines</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g: Row) => (
                <tr key={g.project_id + g.pay_basis}>
                  <td>{projectNames.get(g.project_id) ?? 'Project'}</td>
                  <td>{PAY_BASES[g.pay_basis as keyof typeof PAY_BASES]}</td>
                  <td className="tabular">{g.units.toLocaleString('en-PH', { maximumFractionDigits: 4 })}</td>
                  <td className="tabular">{fmt(g.revenue_cents)}</td>
                  <td className="tabular">{fmt(g.employee_cents)}</td>
                  <td className="tabular">{fmt(g.profit_cents)}</td>
                  <td className="tabular">{g.unpriced || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!groups.length && (
          <div className="empty">
            <p>No approved or paid work in this selection.</p>
          </div>
        )}
      </section>
    </>
  );
}

