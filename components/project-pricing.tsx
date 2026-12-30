'use client';

import { useState } from 'react';
import { day, PAY_BASES } from '@/lib/core.mjs';
import type { Row } from '@/lib/workspace-row';

type Scope = {mode:'future'|'unpaid'|'from';from?:string};
export type PricingChoice = {
  employee:Scope;
  client:Scope;
  preview?: {key:string;revision:string;summary:Row};
};
export const futureOnly:PricingChoice={employee:{mode:'future'},client:{mode:'future'}};
export const needsPreview=(choice:PricingChoice)=>choice.client.mode!=='future'||choice.employee.mode!=='future';
const labels={future:'Future entries only',unpaid:'All existing unpaid entries',from:'Unpaid entries from a date'};
const money=(n:number|null)=>n==null?'Unpriced':(n/100).toLocaleString('en-PH',{style:'currency',currency:'PHP'});
const cents=(value:unknown)=>value===''||value==null?null:Math.round(Number(value)*100);
const describe=(s:Scope)=>labels[s.mode]+(s.from?' · '+s.from:'');
const prior=(rates:(number|null)[]|undefined,fallback:number|null)=>
  !rates?.length?money(fallback):rates.length>3?'Multiple rates':rates.map(money).join(', ');

export function pricingRequest(form:Row,choice:PricingChoice) {
  return {id:form.id,basis:form.pay_basis,rate:cents(form.client_rate),scope:choice.client,
    employeeRate:choice.employee.mode==='future'?undefined:cents(form.rate),employeeScope:choice.employee};
}
export function validPreview(form:Row,choice:PricingChoice) {
  return choice.preview?.key===JSON.stringify(pricingRequest(form,choice)) ? choice.preview : undefined;
}

function RateSummary({row}:{row:Row}) {
  const employee=row.employeeScope && (row.employeeScope.mode!=='future'||(row.employeeRate!=null&&row.employeeRate!==row.previousEmployee));
  const client=row.scope && (row.scope.mode!=='future'||row.rate!==row.previous);
  return <>
    {employee&&<div><strong>Employee · {describe(row.employeeScope)}</strong>
      <div>{prior(row.employeeRates,row.previousEmployee)} → {money(row.employeeRate)}</div></div>}
    {client&&<div><strong>Client · {describe(row.scope)}</strong>
      <div>{prior(row.clientRates,row.previous)} → {money(row.rate)}</div></div>}
    {row.before&&<>
      {row.before.pay_cents!=null&&<span>Approved pay {money(row.before.pay_cents)} → {money(row.after.pay_cents)}</span>}
      {!!row.pending&&row.before.pending_cents!=null&&<span>Pending pay {money(row.before.pending_cents)} → {money(row.after.pending_cents)}</span>}
      <span>Revenue {money(row.before.revenue_cents)} → {money(row.after.revenue_cents)}</span>
      <span>Gross profit {money(row.before.profit_cents)} → {money(row.after.profit_cents)}</span>
    </>}
  </>;
}

export default function ProjectPricing({form,choice,onChange,busy}:{
  form:Row;choice:PricingChoice;onChange:(choice:PricingChoice)=>void;busy:boolean;
}) {
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const [history,setHistory]=useState<Row[]>();
  const input=pricingRequest(form,choice);
  const summary=validPreview(form,choice)?.summary;
  async function load(action:'preview'|'history') {
    setLoading(true);
    setError('');
    try {
      const response=await fetch('/api/projects/pricing',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(action==='preview'?{action,...input}:{action,id:form.id})});
      const result=await response.json();
      if(!response.ok) throw new Error(result.error || 'Could not load pricing.');
      if(action==='preview') onChange({...choice,preview:{key:JSON.stringify(input),...result}});
      else setHistory(result.history);
    } catch(e) { setError(e instanceof Error?e.message:'Try again.'); }
    finally { setLoading(false); }
  }
  const scopes=['employee','client'] as const;
  const invalid=scopes.some(k=>choice[k].mode==='from'&&!choice[k].from ||
    choice[k].mode!=='future'&&(k==='employee'?input.employeeRate:input.rate)==null);
  return <fieldset disabled={busy||loading} className="client-pricing">
    <legend>Rate changes</legend>
    <div className="form-grid">
      {scopes.map(k=>{
        const selected=choice[k];
        function update(value:Scope) {
          setError('');
          onChange({...choice,[k]:value,preview:undefined});
        }
        return <div key={k}>
          <label className="field">Apply {k} rate to
            <select value={selected.mode} onChange={e=>update({mode:e.target.value as Scope['mode']})}>
              {Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          {selected.mode==='from'&&<label className="field">{k==='employee'?'Employee':'Client'} start date (Manila)
            <input type="date" required max={day()} value={selected.from??''} onChange={e=>update({mode:'from',from:e.target.value})}/>
          </label>}
        </div>;
      })}
    </div>
    <small>Invoiced work stays locked. New tasks use the saved rates. Linked hours inherit their task’s rates.</small>
    {scopes.some(k=>choice[k].mode==='from')&&<small>Includes the selected date. Uses task dates and time entry start dates, even for overnight shifts.</small>}
    {needsPreview(choice)&&<>
      <small>Applies across the project to matching pay units, including pending work. Dashboard filters do not limit this change.</small>
      <button type="button" className="button" onClick={()=>load('preview')} disabled={invalid}>Preview recalculation</button>
      {summary&&<div role="status" className="pricing-result">
        <strong>{PAY_BASES[summary.basis as keyof typeof PAY_BASES]} · {summary.taskCount} tasks and {summary.timeCount} time entries affected</strong>
        <span>{summary.employeeCount} employee rates and {summary.clientCount} client rates will change. {summary.locked} invoice-linked records protected.</span>
        <RateSummary row={summary}/>
        <small>{summary.approved} approved lines and {summary.pending} pending lines. Revenue and profit include only approved, priced work. Pay includes work without client pricing.</small>
      </div>}
    </>}
    <button type="button" className="button" onClick={()=>history?setHistory(undefined):load('history')}>{history?'Hide pricing history':'View pricing history'}</button>
    {loading&&<small role="status">Loading pricing…</small>}
    {error&&<div className="error-inline" role="alert">{error}</div>}
    {history&&<div className="pricing-result">
      {!history.length&&<small>No pricing changes recorded yet.</small>}
      {history.map((r,i)=><div key={i} style={{display:'grid',gap:4}}>
        <strong>{PAY_BASES[r.basis as keyof typeof PAY_BASES]}{r.before&&` · ${r.taskCount} tasks · ${r.timeCount} time entries`}</strong>
        <RateSummary row={r}/>
        <small>{r.actor} · {new Date(r.at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} Manila</small>
      </div>)}
    </div>}
  </fieldset>;
}
