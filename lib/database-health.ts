import { z } from 'zod';
import { getClient } from './database';

const usageValue = z.number().nonnegative().finite();
const tursoUsage = z.object({organization:z.object({usage:z.object({
    storage_bytes:usageValue,
    rows_read:usageValue,
    rows_written:usageValue,
})})});
const tursoOrganization = z.object({organization:z.object({
    plan_id:z.string().optional(),
    blocked_reads:z.boolean().optional(),
    blocked_writes:z.boolean().optional(),
})});
const tursoPlans = z.object({plans:z.array(z.object({name:z.string(),quotas:z.object({
    storage:usageValue.nullish(),
    rowsRead:usageValue.nullish(),
    rowsWritten:usageValue.nullish(),
})}))});
const charge = z.object({
    ChargeCategory:z.string(),
    ChargeDescription:z.string().nullish(),
    ServiceName:z.string().nullish(),
    ConsumedQuantity:z.union([z.number(),z.string()]).nullish(),
    ConsumedUnit:z.string().nullish(),
});

type Capacity = {used:number|null;limit:number|null;remaining:number|null;percentage:number|null};
type Status = 'Healthy' | 'At risk' | 'Critical' | 'Unknown';
function capacity(used: number | null, quota?: number | null): Capacity {
    const limit = quota && quota > 0 ? quota : null;
    return {
        used,
        limit,
        remaining: used !== null && limit !== null ? Math.max(0,limit-used) : null,
        percentage: used !== null && limit !== null ? used / limit * 100 : null,
    };
}

function providerRequest(url: URL, token: string) {
    return fetch(url, {headers:{Authorization:'Bearer '+token},cache:'no-store',signal:AbortSignal.timeout(5000)})
        .then(response => {
            if (!response.ok) throw new Error('Provider usage request unavailable.');
            return response;
        });
}

async function databaseConnection() {
    const db = getClient();
    await db.execute('SELECT 1');
    try {
        const [pageCount, pageSize] = await db.batch(['PRAGMA page_count', 'PRAGMA page_size'], 'read');
        return {connected:true, bytes:usageValue.parse(Number(pageCount.rows[0]?.page_count)*Number(pageSize.rows[0]?.page_size))};
    } catch {
        return {connected:true,bytes:null};
    }
}

async function tursoCapacity() {
    const token = process.env.TURSO_PLATFORM_API_TOKEN;
    const org = process.env.TURSO_ORGANIZATION_SLUG;
    if (!token || !org) return null;

    const url = 'https://api.turso.tech/v1/organizations/'+encodeURIComponent(org);
    const [usage, organization, plans] = await Promise.allSettled([
        providerRequest(new URL(url+'/usage'),token).then(r=>r.json()).then(body=>tursoUsage.parse(body).organization.usage),
        providerRequest(new URL(url),token).then(r=>r.json()).then(body=>tursoOrganization.parse(body).organization),
        providerRequest(new URL(url+'/plans'),token).then(r=>r.json()).then(body=>tursoPlans.parse(body).plans),
    ]);
    const current = usage.status === 'fulfilled' ? usage.value : null;
    const details = organization.status === 'fulfilled' ? organization.value : null;
    const quotas = plans.status === 'fulfilled' ? plans.value.find(plan=>plan.name===details?.plan_id)?.quotas : null;
    return {
        plan:details?.plan_id ?? null,
        blockedReads:details?.blocked_reads ?? null,
        blockedWrites:details?.blocked_writes ?? null,
        storage:capacity(current?.storage_bytes ?? null, quotas?.storage),
        reads:capacity(current?.rows_read ?? null, quotas?.rowsRead),
        writes:capacity(current?.rows_written ?? null, quotas?.rowsWritten),
    };
}

function vercelMonthStart(now: Date) {
    const zone = 'America/Los_Angeles';
    const parts = new Intl.DateTimeFormat('en-US',{year:'numeric',month:'numeric',timeZone:zone}).formatToParts(now);
    const year = Number(parts.find(p=>p.type==='year')?.value);
    const month = Number(parts.find(p=>p.type==='month')?.value);
    const firstDay = new Date(Date.UTC(year,month-1,1,12));
    const hour = new Intl.DateTimeFormat('en-US',{hour:'numeric',hourCycle:'h23',timeZone:zone}).format(firstDay);
    return new Date(firstDay.getTime()-Number(hour)*3600000).toISOString();
}

async function vercelCapacity(now: Date) {
    const token = process.env.VERCEL_USAGE_TOKEN;
    const teamId = process.env.VERCEL_USAGE_TEAM_ID;
    const configured = Number(process.env.VERCEL_FUNCTION_INVOCATION_BUDGET);
    const budget = Number.isSafeInteger(configured) && configured > 0 ? configured : null;
    if (!token || !teamId) return {connected:false,invocations:capacity(null,budget)};

    try {
        const url = new URL('https://api.vercel.com/v1/billing/charges');
        url.search = new URLSearchParams({teamId,from:vercelMonthStart(now),to:now.toISOString()}).toString();
        const report = await (await providerRequest(url,token)).text();
        let invocations: number | null = null;
        const invocationMetric = /^(?:(?:vercel|serverless) )?(?:function )?invocations$/i;
        for (const line of report.split('\n')) {
            if (!line.trim()) continue;
            const metric = charge.parse(JSON.parse(line));
            if (metric.ChargeCategory !== 'Usage' || ![metric.ServiceName,metric.ChargeDescription].some(value=>invocationMetric.test(value?.trim() ?? ''))) continue;
            if (metric.ConsumedQuantity == null || !metric.ConsumedUnit) throw new Error('Invocation quantity unavailable.');
            const quantity = usageValue.parse(Number(metric.ConsumedQuantity));
            const unit = metric.ConsumedUnit.trim().toLowerCase();
            const scale = /^(?:invocations?|count|units?)$/.test(unit) ? 1 : /^(?:1m|million|millions of|1,?000,?000)(?: invocations?)?$/.test(unit) ? 1000000 : null;
            if (scale === null) throw new Error('Invocation unit unavailable.');
            invocations = (invocations ?? 0)+quantity*scale;
        }
        return {connected:true,invocations:capacity(invocations,budget)};
    } catch {
        return {connected:true,invocations:capacity(null,budget)};
    }
}

export async function databaseHealth() {
    const now = new Date();
    const [database,turso,vercel] = await Promise.all([
        databaseConnection().catch(()=>({connected:false,bytes:null})),
        tursoCapacity(),
        vercelCapacity(now),
    ]);
    const metrics = [turso?.storage,turso?.reads,turso?.writes,vercel.invocations];
    let status: Status = 'Healthy';
    if (!database.connected || turso?.blockedReads || turso?.blockedWrites) status = 'Critical';
    else if (metrics.some(metric=>(metric?.percentage ?? 0)>=80)) status = 'At risk';
    else if (metrics.some(metric=>metric?.percentage == null) || turso?.blockedReads == null || turso?.blockedWrites == null) status = 'Unknown';
    return {status,checkedAt:now.toISOString(),database,turso,vercel};
}
