'use client';

import { useState } from 'react';
import { day, PAY_BASES } from '@/lib/core.mjs';
import type { Row } from '@/lib/workspace-row';

export type PricingChoice = {
  mode: 'future'|'unpaid'|'from';
  from?: string;
  preview?: {key:string;revision:string;summary:Row};
};
const labels={future:'Future entries only',unpaid:'All existing unpaid entries',from:'Unpaid entries from a date'};
const money=(n:number|null)=>n==null?'Unpriced':(n/100).toLocaleString('en-PH',{style:'currency',currency:'PHP'});

export function pricingRequest(form:Row,choice:PricingChoice) {
  const scope=choice.mode==='from'?{mode:choice.mode,from:choice.from}:{mode:choice.mode};
  return {id:form.id,basis:form.pay_basis,rate:form.client_rate===''?null:Math.round(Number(form.client_rate)*100),scope};
}
export function validPreview(form:Row,choice:PricingChoice) {
  return choice.preview?.key===JSON.stringify(pricingRequest(form,choice)) ? choice.preview : undefined;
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
  return <fieldset disabled={busy||loading} className="client-pricing">
    <legend>Client pricing</legend>
    <label className="field">Apply client rate to
      <select value={choice.mode} onChange={e=>{setError('');onChange({mode:e.target.value as PricingChoice['mode']});}}>
        {Object.entries(labels).map(([k,label])=><option key={k} value={k}>{label}</option>)}
      </select>
    </label>
    <small>Employee pay and invoiced work stay unchanged. New tasks use the saved rate. Linked hours inherit their task’s rate.</small>
    {choice.mode==='from'&&<label className="field">From date (inclusive, Manila)
      <input type="date" required max={day()} value={choice.from??''} onChange={e=>onChange({mode:'from',from:e.target.value})}/>
      <small>Uses the task date and each time entry’s start date, including overnight shifts.</small>
    </label>}
    {choice.mode!=='future'&&<>
      <small>Applies across the project to matching pay units, including pending work. Dashboard filters do not limit this change.</small>
      <button type="button" className="button" onClick={()=>load('preview')}
        disabled={input.rate==null || (choice.mode==='from'&&!choice.from)}>Preview recalculation</button>
      {summary&&<div role="status" className="pricing-result">
        <strong>{money(summary.rate)} · {PAY_BASES[summary.basis as keyof typeof PAY_BASES]}</strong>
        <span>{summary.taskCount} task rates and {summary.timeCount} time rates will change. {summary.locked} invoice-linked records protected.</span>
        <strong>Approved work affected</strong>
        <span>Revenue {money(summary.before.revenue_cents)} → {money(summary.after.revenue_cents)}</span>
        <span>Gross profit {money(summary.before.profit_cents)} → {money(summary.after.profit_cents)}</span>
        <small>{summary.approved} approved lines, including {summary.before.unpriced} previously unpriced. {summary.pending} pending lines excluded from these totals.</small>
      </div>}
    </>}
    <button type="button" className="button" onClick={()=>history?setHistory(undefined):load('history')}>{history?'Hide pricing history':'View pricing history'}</button>
    {loading&&<small role="status">Loading pricing…</small>}
    {error&&<div className="error-inline" role="alert">{error}</div>}
    {history&&<div className="pricing-result">
      {!history.length&&<small>No pricing changes recorded yet.</small>}
      {history.map((r,i)=><div key={i}>
        <strong>{labels[r.scope.mode as keyof typeof labels]} {r.scope.from}</strong>
        <div>{money(r.previous)} → {money(r.rate)} · {PAY_BASES[r.basis as keyof typeof PAY_BASES]}</div>
        {r.before&&<div>{r.taskCount} tasks · {r.timeCount} time entries · Gross profit {money(r.before.profit_cents)} → {money(r.after.profit_cents)}</div>}
        <small>{r.actor} · {new Date(r.at).toLocaleString('en-PH',{timeZone:'Asia/Manila'})} Manila</small>
      </div>)}
    </div>}
  </fieldset>;
}
