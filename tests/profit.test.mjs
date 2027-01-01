import test from 'node:test';
import assert from 'node:assert/strict';
import {companyProfitRows,profitSummary,profitProjection} from '../lib/profit-core.mjs';
test('profit uses the captured task/video/hour units and only approved work in totals',()=>{
 const tasks=[{id:'task',date:'2026-11-01',project_id:'p',user_id:'u',pay_basis:'TASK',rate_cents:15000,status:'APPROVED'},
 {id:'video',date:'2026-11-01',project_id:'p',user_id:'u',pay_basis:'VIDEO_HOUR',duration_seconds:1800,rate_cents:10000,status:'APPROVED'},
 {id:'pending',date:'2026-11-01',project_id:'p',user_id:'u',pay_basis:'TASK',rate_cents:10000,status:'PENDING'},
 {id:'skip',date:'2026-11-01',project_id:'p',user_id:'u',pay_basis:'TASK',rate_cents:10000,status:'SKIPPED (NO CHANGES)'}];
 const times=[{id:'time',project_id:'p',user_id:'u',start_ms:Date.parse('2026-11-01T23:30:00+08:00'),end_ms:Date.parse('2026-11-02T00:30:00+08:00'),pay_basis:'WORKING_HOUR',rate_cents:15000}];
 const sheets=[{user_id:'u',week_start:'2026-10-26',status:'APPROVED'},{user_id:'u',week_start:'2026-11-02',status:'APPROVED'}];
 const rates=[...tasks.map(t=>({kind:'task',work_id:t.id,rate_cents:20000})),{kind:'time',work_id:'time',rate_cents:20000}];
 const rows=companyProfitRows({tasks,times,sheets},rates);
 assert(!rows.some(r=>r.task_id==='skip'));
 const summary=profitSummary(rows,{from:'2026-11-01',to:'2026-11-01'});
 assert.equal(summary.reduce((s,r)=>s+r.revenue_cents,0),40000);
 assert.equal(summary.reduce((s,r)=>s+r.employee_cents,0),27500);
 assert.equal(summary.reduce((s,r)=>s+r.profit_cents,0),12500);
 assert.deepEqual(profitSummary(rows,{project:'other'}),[]);
});
test('missing historical rates are distinct from zero; losses stay negative and paid work counts once',()=>{
 const tasks=['missing','zero','paid'].map(id=>({id,date:'2026-11-01',project_id:'p',user_id:'u',pay_basis:'TASK',rate_cents:1000,status:'APPROVED',paid_invoice_id:id==='paid'?'invoice':null}));
 const rows=companyProfitRows({tasks,times:[],sheets:[]},[{kind:'task',work_id:'zero',rate_cents:0},{kind:'task',work_id:'paid',rate_cents:1500}]);
 const [summary]=profitSummary(rows);
 assert.equal(summary.unpriced,1);assert.equal(summary.revenue_cents,1500);assert.equal(summary.employee_cents,2000);assert.equal(summary.profit_cents,-500);
});

test('full approval adds pending work once, preserves losses and excludes incomplete pricing', () => {
 const base = {date:'2026-11-01', project_id:'p', user_id:'u', pay_basis:'TASK', rate_cents:1000};
 const tasks = [
  {...base, id:'approved', status:'APPROVED'},
  {...base, id:'paid', status:'PENDING', paid_invoice_id:'invoice'},
  {...base, id:'video', status:'PENDING', pay_basis:'VIDEO_HOUR', duration_seconds:1800},
  {...base, id:'zero', status:'PENDING'},
  {...base, id:'missing', status:'PENDING'},
  {...base, id:'returned', status:'RETURNED'},
  {...base, id:'skipped', status:'SKIPPED (NO CHANGES)'},
  {...base, id:'failed', status:'FAILED'},
 ];
 const rates = tasks.filter(t=>t.id!=='missing').map(t=>({
  kind:'task', work_id:t.id, rate_cents:t.id==='zero'?0:2000,
 }));
 const rows = companyProfitRows({tasks,times:[],sheets:[]}, rates);
 const result = profitProjection(rows);
 assert.deepEqual(result.groups, profitSummary(rows));
 assert.deepEqual(result.approved, {revenue:4000, pay:2000, profit:2000, unpriced:0});
 assert.deepEqual(result.pending, {count:3, revenue:1000, pay:1500, profit:-500, unpriced:1});
 assert.deepEqual(result.projected, {revenue:5000, pay:3500, profit:1500});
 const after = profitProjection(rows.map(row=>({...row,approved:true})));
 assert.deepEqual(after.projected,result.projected);
 assert.equal(after.pending.count,0);
});

test('pending hours use the hourly review, selected Manila dates and dashboard filters', () => {
 const task = {id:'work', project_id:'p', user_id:'u', account_id:'a', status:'APPROVED',
  hours_status:'PENDING', pay_basis:'WORKING_HOUR', date:'2026-11-01'};
 const time = {id:'t', task_id:task.id, project_id:'p', user_id:'u', pay_basis:'WORKING_HOUR',
  rate_cents:10000, start_ms:Date.parse('2026-11-01T23:30:00+08:00'), end_ms:Date.parse('2026-11-02T00:30:00+08:00')};
 const rates = [{kind:'time',work_id:'t',rate_cents:15000}];
 const rows = companyProfitRows({tasks:[task], times:[time], sheets:[]},rates);
 const filters = {from:'2026-11-02',to:'2026-11-02',project:'p',employee:'u',account:'a',status:'APPROVED'};
 const result = profitProjection(rows,filters);
 assert.deepEqual(result.groups,[]);
 assert.deepEqual(result.projected,{revenue:7500,pay:5000,profit:2500});
 assert.equal(profitProjection(rows).projected.profit,5000);
 for (const key of ['project','employee','account','status']) {
  assert.equal(profitProjection(rows,{...filters,[key]:'other'}).pending.count,0);
 }
 const sheets = [{user_id:'u',week_start:'2026-10-26',status:'RETURNED'}];
 const standalone = companyProfitRows({tasks:[],times:[{...time,task_id:null}],sheets},rates);
 assert.equal(profitProjection(standalone).pending.count,1);
 for (const change of [{status:'SKIPPED (NO CHANGES)'},{hours_status:'RETURNED'},{hours_status:'RUNNING'}]) {
  assert.equal(profitProjection(companyProfitRows({tasks:[{...task,...change}],times:[time],sheets:[]},rates)).pending.count,0);
 }
});

test('each project appears once across pay bases and reconciles with the dashboard', () => {
 const base = {date:'2027-01-02',user_id:'u',project_id:'mixed',status:'APPROVED',pay_basis:'TASK',rate_cents:1000};
 const tasks = [
  {...base,id:'paid',paid_invoice_id:'invoice'},
  {...base,id:'video',pay_basis:'VIDEO_HOUR',duration_seconds:1800},
  {...base,id:'pending',status:'PENDING'},
  {...base,id:'only',project_id:'pending-only',status:'PENDING'},
  {...base,id:'no-rate',project_id:'pending-only',status:'PENDING'},
  {...base,id:'approved',project_id:'approved-only'},
  {...base,id:'failed',project_id:'excluded',status:'FAILED'},
 ];
 const rates = tasks.filter(t=>t.id!=='no-rate').map(t=>({
  kind:'task', work_id:t.id, rate_cents:t.id==='only'?0:3000,
 }));
 const rows = companyProfitRows({tasks,times:[],sheets:[]},rates);
 const result = profitProjection(rows);
 const byId = new Map(result.projects.map(p=>[p.project_id,p]));
 assert.equal(result.projects.length,3);
 assert.equal(byId.size,3);
 assert.equal(result.groups.length,3);
 assert.deepEqual(byId.get('mixed').projected,{revenue:7500,pay:2500,profit:5000});
 assert.equal(byId.get('mixed').approved.profit,3000);
 assert.equal(byId.get('mixed').pending.profit,2000);
 assert.deepEqual(byId.get('pending-only').pending,{count:2,revenue:0,pay:1000,profit:-1000,unpriced:1});
 assert.equal(byId.get('pending-only').projected.profit,-1000);
 assert.equal(byId.get('approved-only').projected.profit,2000);
 assert.equal(byId.get('approved-only').pending.count,0);
 for (const field of ['revenue','pay','profit']) {
  assert.equal(result.projects.reduce((n,p)=>n+p.projected[field],0),result.projected[field]);
 }
 assert.equal(result.projected.profit,6000);
 for (const [project, expected] of byId) {
  const filtered = profitProjection(rows,{project});
  assert.deepEqual(filtered.projects,[expected]);
  assert.deepEqual(filtered.projected,expected.projected);
 }
 assert.deepEqual(profitProjection(rows,{from:'2027-01-03'}).projects,[]);
});

test('approving pending work moves profit to current within the same project', () => {
 const pending = {project_id:'p',pay_basis:'WORKING_HOUR',status:'PENDING',approved:false,
  units:0.5,revenue_cents:1500,cents:500,profit_cents:1000};
 const [before] = profitProjection([pending]).projects;
 const [after] = profitProjection([{...pending,approved:true,status:'APPROVED'}]).projects;
 assert.deepEqual(after.projected,before.projected);
 assert.equal(before.approved.profit,0);
 assert.equal(before.pending.profit,1000);
 assert.equal(after.approved.profit,1000);
 assert.equal(after.pending.profit,0);
});
