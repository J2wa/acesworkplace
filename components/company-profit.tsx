'use client';
import { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { profitSummary } from '@/lib/profit-core.mjs';
import { PAY_BASES } from '@/lib/core.mjs';
import {
  NAV_PREFS_EVENT,
  getHideFinancialAmounts,
  toggleHideFinancialAmounts,
} from '@/lib/nav-preferences';
import { formatCurrencyMasked } from '@/lib/status-labels';
import HelpTip from './help-tip';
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
  const groups = profitSummary(data.profit_rows ?? [], filters);
  const totals = groups.reduce(
    (sum: Row, g: Row) => ({
      revenue: sum.revenue + g.revenue_cents,
      pay: sum.pay + g.employee_cents,
      profit: sum.profit + g.profit_cents,
      unpriced: sum.unpriced + g.unpriced,
    }),
    { revenue: 0, pay: 0, profit: 0, unpriced: 0 },
  );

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
        <article className="stat-card">
          <div className="stat-label">
            <span className="label-with-tip">
              Client revenue
              <HelpTip
                label="Client revenue"
                text="Value of approved and paid work calculated using the project's captured client rates (not payments received)."
              />
            </span>
          </div>
          <div className="stat-value money-value tabular">{fmt(totals.revenue)}</div>
          <div className="stat-foot">Approved and paid work with a client rate</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">Employee pay</div>
          <div className="stat-value money-value tabular">{fmt(totals.pay)}</div>
          <div className="stat-foot">Cost of the same work</div>
        </article>
        <article className="stat-card">
          <div className="stat-label">
            <span className="label-with-tip">
              Company gross profit
              <HelpTip
                label="Gross profit"
                text="Client revenue minus employee payroll for approved and paid priced work. Excludes overhead and other business expenses."
              />
            </span>
          </div>
          <div className="stat-value money-value tabular">{fmt(totals.profit)}</div>
          <div className="stat-foot">Client revenue minus employee pay</div>
        </article>
      </div>
      <p className="earnings-scope">
        Uses logged rates, including any client or employee rate corrections applied to unpaid work. Revenue is the value of approved work, not client payments received. Gross profit excludes other business expenses.
      </p>
      {!!totals.unpriced && (
        <div className="notice">
          {totals.unpriced} work line{totals.unpriced === 1 ? '' : 's'} without a captured client rate are excluded from these totals. A Super Admin can price unpaid work in Project management.
        </div>
      )}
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
                  <td>{data.projects.find((p: Row) => p.id === g.project_id)?.name ?? 'Project'}</td>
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

