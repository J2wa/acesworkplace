import { payrollRows, weekStart } from './core.mjs';

// Revenue is earned work value, not a record of money collected from clients.
export function companyProfitRows(data, rates) {
 const captured=new Map(rates.map(r=>[r.kind+':'+r.work_id,r.rate_cents]));
 // Unlinked time on a returned sheet is still marked PENDING by payrollRows.
 const returnedWeeks=new Set((data.sheets??[]).filter(s=>s.status==='RETURNED').map(s=>s.user_id+':'+s.week_start));
 return payrollRows(data).map(line=>{
  const key=line.time_entry_id?'time:'+line.time_entry_id:'task:'+line.task_id;
  const rate=captured.get(key), priced=typeof rate==='number';
  const revenue=priced?Math.round(line.units*rate):null;
  const task=data.tasks.find(t=>t.id===line.task_id);
  const returnedTime=!task&&line.time_entry_id&&returnedWeeks.has(line.user_id+':'+weekStart(line.date));
  return {...line,status:returnedTime?'RETURNED':line.status,account_id:task?.account_id??null,task_status:task?.status??line.status,client_rate_cents:priced?rate:null,revenue_cents:revenue,profit_cents:priced?revenue-line.cents:null,approved:!!line.paid_invoice_id||line.status==='APPROVED'};
 });
}
function matchesProfitFilters(row, filters) {
 return (!filters.from || row.date >= filters.from) && (!filters.to || row.date <= filters.to)
  && (!filters.project || row.project_id === filters.project)
  && (!filters.employee || row.user_id === filters.employee)
  && (!filters.account || row.account_id === filters.account)
  && (!filters.status || row.task_status === filters.status);
}

export function profitSummary(rows,filters={}) {
 const selected=rows.filter(row=>row.approved && matchesProfitFilters(row,filters));
 const groups=new Map();
 for(const row of selected) {
  const key=row.project_id+':'+row.pay_basis;
  if(!groups.has(key))groups.set(key,{project_id:row.project_id,pay_basis:row.pay_basis,units:0,revenue_cents:0,employee_cents:0,profit_cents:0,unpriced:0});
  const group=groups.get(key);
  if(row.revenue_cents===null){group.unpriced++;continue;}
  group.units+=row.units;group.revenue_cents+=row.revenue_cents;group.employee_cents+=row.cents;group.profit_cents+=row.profit_cents;
 }
 return [...groups.values()];
}

// Keep the approved-only breakdown and exports separate from the full-approval scenario.
export function profitProjection(rows, filters = {}) {
 const groups = profitSummary(rows, filters);
 const approved = { revenue: 0, pay: 0, profit: 0, unpriced: 0 };
 for (const group of groups) {
  approved.revenue += group.revenue_cents;
  approved.pay += group.employee_cents;
  approved.profit += group.profit_cents;
  approved.unpriced += group.unpriced;
 }
 const pending = { count: 0, revenue: 0, pay: 0, profit: 0, unpriced: 0 };
 for (const row of rows) {
  if (row.approved || row.status !== 'PENDING' || row.task_status === 'SKIPPED (NO CHANGES)'
      || !matchesProfitFilters(row, filters)) continue;
  pending.count++;
  if (row.revenue_cents == null) {
   pending.unpriced++;
   continue;
  }
  pending.revenue += row.revenue_cents;
  pending.pay += row.cents;
  pending.profit += row.profit_cents;
 }
 const projected = {
  revenue: approved.revenue + pending.revenue,
  pay: approved.pay + pending.pay,
  profit: approved.profit + pending.profit,
 };
 return { groups, approved, pending, projected };
}
