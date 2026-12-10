'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import LoadingStatus from './loading-status';
import type { databaseHealth } from '@/lib/database-health';

type Health = Awaited<ReturnType<typeof databaseHealth>>;
type Capacity = Health['vercel']['invocations'];
const count = new Intl.NumberFormat('en-PH',{maximumFractionDigits:0});
const date = new Intl.DateTimeFormat('en-PH',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Manila'});
const bytes = (value: number) => value >= 1e9 ? (value/1e9).toFixed(2)+' GB'
    : value >= 1e6 ? (value/1e6).toFixed(2)+' MB' : count.format(value/1e3)+' KB';
const tones = {Healthy:'approved','At risk':'pending',Critical:'returned',Unknown:'draft'};

function Usage({label,metric,format=count.format}: {label:string;metric?:Capacity;format?:(value:number)=>string}) {
    const percentage = metric?.percentage;
    return <div className="capacity-metric">
        <div className="setting-line"><b>{label}</b><span>{percentage == null ? '—' : count.format(percentage)+'%'}</span></div>
        {percentage != null && <progress className={percentage>=80 ? 'capacity-risk' : undefined} aria-label={label} max={100} value={Math.min(100,percentage)}/>}
        <small>{metric?.used == null ? 'Usage unavailable' : format(metric.used)+' used'}{metric?.limit == null ? ' · Limit unavailable' : ' of '+format(metric.limit)}{metric?.remaining != null && ' · '+format(metric.remaining)+' left'}</small>
    </div>;
}

export default function DatabaseHealth() {
    const [refresh, setRefresh] = useState(0);
    const [health, setHealth] = useState<Health | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    useEffect(() => {
        const request = new AbortController();
        void (async () => {
            try {
                const response = await fetch('/api/admin/database-health',{signal:request.signal});
                if (!response.ok) throw new Error('Could not check Workspace health.');
                const result = await response.json();
                if (!request.signal.aborted) setHealth(result);
            } catch (error) {
                if (!request.signal.aborted) setError((error as Error).message);
            } finally {
                if (!request.signal.aborted) setLoading(false);
            }
        })();
        return () => request.abort();
    }, [refresh]);

    return <>
        <section className="card settings-card database-health-summary">
            <div className="heading-actions">
                <span className={'badge '+tones[error || !health ? 'Unknown' : health.status]}><span/>{error || !health ? 'Unknown' : health.status}</span>
                <button type="button" className="button" disabled={loading} onClick={() => {setLoading(true);setError('');setRefresh(n=>n+1);}}><RefreshCw size={15}/>Refresh health</button>
            </div>
            {loading && <LoadingStatus>Checking Workspace health…</LoadingStatus>}
            {error && <p role="alert">{error}</p>}
            {health && !error && <>
                <p>{health.status === 'Critical' ? 'Database connectivity, reads, or writes are blocked.'
                    : health.status === 'At risk' ? 'At least one resource is at 80% or more of its allowance.'
                    : health.status === 'Unknown' ? 'Some usage or allowance data is unavailable.'
                    : 'The database is reachable and monitored usage is below 80% of each allowance.'}</p>
                <small>Checked {date.format(new Date(health.checkedAt))} Manila time</small>
            </>}
        </section>
        {health && !error && <div className="settings-grid">
            <section className="card settings-card"><h2>Workspace database</h2>
                <div className="setting-line"><span>Connection</span><b>{health.database.connected ? 'Reachable' : 'Unavailable'}</b></div>
                <div className="setting-line"><span>Database size</span><b>{health.database.bytes == null ? 'Unavailable' : bytes(health.database.bytes)}</b></div>
                <div className="setting-line"><span>Turso reads / writes</span><b>{health.turso?.blockedReads || health.turso?.blockedWrites ? 'Blocked' : health.turso?.blockedReads === false && health.turso?.blockedWrites === false ? 'Available' : 'Unknown'}</b></div>
            </section>
            <section className="card settings-card"><h2>Turso organization</h2>
                <p>Shared usage for the current billing cycle{health.turso?.plan ? ' · '+health.turso.plan : ''}</p>
                <Usage label="Total storage" metric={health.turso?.storage} format={bytes}/>
                <Usage label="Rows read" metric={health.turso?.reads}/>
                <Usage label="Rows written" metric={health.turso?.writes}/>
                {!health.turso && <small>Turso usage connection required.</small>}
            </section>
            <section className="card settings-card"><h2>Vercel Functions</h2>
                <p>Team-wide calendar month to date (Pacific time). Provider totals can lag.</p>
                <Usage label="Function invocations" metric={health.vercel.invocations}/>
                {!health.vercel.connected && <small>Vercel billing connection required.</small>}
                {health.vercel.connected && health.vercel.invocations.limit == null && <small>Set a monthly invocation budget to calculate how many are left.</small>}
            </section>
        </div>}
    </>;
}
