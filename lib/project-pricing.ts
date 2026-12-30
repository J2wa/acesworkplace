import { employeeRateField, withEmployeeRate } from './employee-rates';
import { z } from 'zod';
import type { Transaction } from '@libsql/client';
import { audit, fail, sha, stmt } from './auth';
import { guard, superAdmin, transaction, uid, type Actor } from './wz-access';
import { day } from './core.mjs';
import { companyProfitRows, profitSummary } from './profit-core.mjs';
import { enrichTaskHours } from './workspace-aggregation';
import type { Row } from './workspace-row';

const scope = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('future') }).strict(),
  z.object({ mode: z.literal('unpaid') }).strict(),
  z.object({ mode: z.literal('from'), from: z.string().date().refine(d => d <= day(), 'Choose today or an earlier date.') }).strict(),
]);
const cents=z.number().int().min(0).max(10000000);
const employeeScope=scope.default({mode:'future'});
const request = z.object({
  id: uid, rate: cents.nullable(), employeeRate:cents.optional(), employeeScope,
  basis: z.enum(['TASK','VIDEO_HOUR','WORKING_HOUR']), scope,
}).strict();
type Request = z.infer<typeof request>;
const revision = z.string().regex(/^[a-f0-9]{64}$/);
export const confirmation = z.object({scope, employeeScope, revision}).strict();

async function authorize(tx: Transaction, actor: Actor) {
  guard(await superAdmin(actor, tx), 'Only a Super Admin can reprice existing work.');
}

async function project(tx: Transaction, id: string) {
  const row = (await tx.execute(stmt(`SELECT p.pay_basis, p.rate_cents AS employee, c.rate_cents FROM projects p
    LEFT JOIN project_client_rates c ON c.project_id=p.id WHERE p.id=?
    AND NOT EXISTS(SELECT 1 FROM deleted_records WHERE entity='projects' AND entity_id=p.id)`,id))).rows[0];
  if (!row) fail('Project unavailable.',404);
  return row;
}

// Invoice items survive archival. A paid time entry also locks its parent task
// and siblings, even if the corresponding payment_tasks link is absent.
async function plan(tx: Transaction, actor: Actor, input: Request) {
  await authorize(tx,actor);
  const {id, basis, rate, scope, employeeRate, employeeScope} = input;
  if (scope.mode==='future' && employeeScope.mode==='future') fail('Select unpaid work to preview.');
  if (scope.mode!=='future' && rate==null) fail('Enter a client rate.');
  if (employeeScope.mode!=='future' && employeeRate==null) fail('Enter an employee rate.');
  const current = await project(tx,id);
  if (current.pay_basis !== basis) fail('Save the new pay basis separately before repricing matching entries.',409);
  const [tasks,times,reviews,sheets] = (await tx.batch([
    stmt(`WITH locked_tasks AS (
      SELECT task_id FROM payment_tasks UNION SELECT task_id FROM payment_invoice_items
      UNION SELECT task_id FROM time_entries WHERE id IN (
        SELECT time_entry_id FROM payment_times UNION SELECT time_entry_id FROM payment_invoice_items
      )
    ) SELECT t.id,t.project_id,t.user_id,t.date,t.status,t.pay_basis,t.rate_cents,t.duration_seconds,
      ${employeeRateField('task')}, c.rate_cents AS client, t.id IN (SELECT task_id FROM locked_tasks WHERE task_id IS NOT NULL) AS locked
      FROM task_entries t LEFT JOIN work_client_rates c ON c.kind='task' AND c.work_id=t.id
      WHERE t.project_id=? AND t.status!='FAILED' ORDER BY t.id`,id),
    stmt(`SELECT t.id,t.project_id,t.user_id,t.task_id,t.start_ms,t.end_ms,t.pay_basis,t.rate_cents,
      ${employeeRateField('time')}, c.rate_cents AS client, t.id IN (SELECT time_entry_id FROM payment_times UNION
        SELECT time_entry_id FROM payment_invoice_items WHERE time_entry_id IS NOT NULL) AS locked
      FROM time_entries t LEFT JOIN work_client_rates c ON c.kind='time' AND c.work_id=t.id
      WHERE t.project_id=? ORDER BY t.id`,id),
    stmt('SELECT task_id,signature,status FROM task_hour_reviews WHERE task_id IN (SELECT id FROM task_entries WHERE project_id=?)',id),
    stmt('SELECT user_id,week_start,status FROM timesheets WHERE user_id IN (SELECT user_id FROM time_entries WHERE project_id=?)',id)
  ])).map(result=>result.rows as Row[]);
  const byTask = new Map(tasks.map(t=>[t.id,t]));
  const linked = times.filter(t=>!t.task_id || byTask.has(t.task_id));
  type Change={kind:string; work_id:string; rate_cents:number|null};
  const changes:Change[]=[], payChanges:Change[]=[];
  const affected=new Map<string,{client:boolean;employee:boolean}>();
  const eligible=(choice:Request['scope'],date:string)=>choice.mode==='unpaid' ||
    (choice.mode==='from' && date>=choice.from);
  let locked=0, taskCount=0;
  function consider(kind:string,row:Row,date:string,parent?:Row) {
    if (row.pay_basis!==basis) return;
    const bill=eligible(scope,date), pay=eligible(employeeScope,date);
    if (!bill && !pay) return;
    if (row.locked || parent?.locked) { locked++; return; }
    const priorPay=row.adjusted_rate_cents??row.rate_cents;
    const client=bill && row.client!==rate, employee=pay && priorPay!==employeeRate;
    if (!client && !employee) return;
    if (client) changes.push({kind,work_id:row.id,rate_cents:row.client});
    if (employee) payChanges.push({kind,work_id:row.id,rate_cents:priorPay});
    affected.set(kind+':'+row.id,{client,employee});
    if (kind==='task') taskCount++;
  }
  for (const t of tasks) consider('task',t,t.date);
  for (const t of linked) consider('time',t,day(t.start_ms),byTask.get(t.task_id));
  const data={tasks:enrichTaskHours(tasks,linked,reviews,sheets).map(withEmployeeRate),
    times:linked.map(withEmployeeRate),sheets};
  const captured=(kind:string,rows:Row[])=>rows.map(t=>({kind,work_id:t.id,rate_cents:t.client}));
  const key=(r:Row)=>r.time_entry_id?'time:'+r.time_entry_id:'task:'+r.task_id;
  const lines=companyProfitRows(data,[...captured('task',tasks),...captured('time',linked)])
    .filter((r:Row)=>affected.has(key(r)));
  // Payroll includes work without client pricing. Profit excludes those same lines.
  const totals=(rows:Row[])=>({
    ...(profitSummary(rows)[0] ?? {revenue_cents:0,profit_cents:0,unpriced:0}),
    pay_cents:rows.reduce((sum,r)=>sum+(r.approved?r.cents:0),0),
    pending_cents:rows.reduce((sum,r)=>sum+(r.approved?0:r.cents),0),
  });
  const after=lines.map((line:Row)=>{
    const targets=affected.get(key(line))!;
    const cents=targets.employee?Math.round(line.units*employeeRate!):line.cents;
    const revenue_cents=targets.client?Math.round(line.units*rate!):line.revenue_cents;
    return {...line,cents,revenue_cents,profit_cents:revenue_cents==null?null:revenue_cents-cents};
  });
  const summary={
    scope, basis, rate, previous:current.rate_cents, employeeScope, employeeRate,
    previousEmployee:current.employee, locked, taskCount, timeCount:affected.size-taskCount,
    clientCount:changes.length,employeeCount:payChanges.length,
    clientRates:[...new Set(changes.map(c=>c.rate_cents))],
    employeeRates:[...new Set(payChanges.map(c=>c.rate_cents))],
    approved:lines.filter((r:Row)=>r.approved).length, pending:lines.filter((r:Row)=>!r.approved).length,
    before:totals(lines),after:totals(after),
  };
  return {summary,changes,payChanges,revision:await sha(JSON.stringify([actor.id,id,summary,changes,payChanges,lines]))};
}

async function apply(tx:Transaction, actor:Actor, input:Request, expected:string, savedOnly:boolean) {
  const {summary,changes,payChanges,revision}=await plan(tx,actor,input);
  const staleClient=input.scope.mode!=='future' && summary.previous!==input.rate;
  const stalePay=input.employeeScope.mode!=='future' && summary.previousEmployee!==input.employeeRate;
  if (revision!==expected || (savedOnly && (staleClient || stalePay)))
    fail('Pricing, approvals or work changed. Refresh and preview again.',409);
  if (!changes.length && !payChanges.length && savedOnly) return {message:'All eligible entries already use these rates.'};
  // Eligibility, both adjustments, project settings and audit share the writer lock.
  for (const [table,entries,value] of [
    ['work_client_rates',changes,input.rate],['work_employee_rates',payChanges,input.employeeRate]
  ] as const) {
    for (let i=0;i<entries.length;i+=500) {
      await tx.execute(stmt(`INSERT INTO ${table}(kind,work_id,rate_cents)
        SELECT json_extract(value,'$.kind'),json_extract(value,'$.work_id'),? FROM json_each(?) WHERE 1
        ON CONFLICT(kind,work_id) DO UPDATE SET rate_cents=excluded.rate_cents`,value,JSON.stringify(entries.slice(i,i+500))));
    }
  }
  await tx.execute(audit(actor,'project_pricing',input.id,'repriced',{changes,payChanges},summary));
  return {message:`Updated ${payChanges.length} employee rates and ${changes.length} client rates. Invoices unchanged.`};
}

export async function pricingAction(actor:Actor, body:unknown) {
  const input=z.discriminatedUnion('action',[
    request.extend({action:z.literal('preview')}),
    request.extend({action:z.literal('apply'),revision}),
    z.object({action:z.literal('history'),id:uid}).strict(),
  ]).parse(body);
  return transaction(input.action==='apply',async tx=>{
    if (input.action==='history') {
      await authorize(tx,actor);
      const rows=(await tx.execute(stmt(`SELECT a.created_at,u.name,a.after_json FROM audit_log a
        LEFT JOIN users u ON u.id=a.actor_id WHERE a.entity='project_pricing' AND a.entity_id=?
        ORDER BY a.created_at DESC LIMIT 20`,input.id))).rows;
      return {history:rows.map(r=>({at:r.created_at,actor:r.name,...JSON.parse(String(r.after_json))}))};
    }
    if (input.action==='apply') return apply(tx,actor,input,input.revision,true);
    const {summary,revision}=await plan(tx,actor,input);
    return {summary,revision};
  });
}

export async function savePricing(tx:Transaction,actor:Actor,id:string,basis:string,rate:number|null|undefined,employeeRate:number,choice:unknown) {
  const current=await project(tx,id);
  const previous=current.rate_cents, previousEmployee=current.employee;
  const clientRate=rate===undefined?previous:rate;
  if (choice!==undefined) {
    const confirmed=confirmation.parse(choice);
    const input=request.parse({id,basis,rate:clientRate,scope:confirmed.scope,
      employeeScope:confirmed.employeeScope,employeeRate:confirmed.employeeScope.mode==='future'?undefined:employeeRate});
    const result=await apply(tx,actor,input,confirmed.revision,false);
    if (confirmed.employeeScope.mode==='future' && previousEmployee!==employeeRate)
      await tx.execute(audit(actor,'project_pricing',id,'future_only',{previousEmployee},
        {employeeScope:{mode:'future'},basis,previousEmployee,employeeRate}));
    return result;
  }
  if (previous!==clientRate || previousEmployee!==employeeRate)
    await tx.execute(audit(actor,'project_pricing',id,'future_only',{previous,previousEmployee},
      {scope:{mode:'future'},basis,previous,rate:clientRate,employeeScope:{mode:'future'},previousEmployee,employeeRate}));
}
