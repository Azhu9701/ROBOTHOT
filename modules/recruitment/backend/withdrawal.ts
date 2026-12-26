import {sql} from '@aihot/backend/db';
import {audit} from '@aihot/backend/audit';
import type {WithdrawalEvidence,Source} from '../types.ts';
import {canonicalZhiyeUrl,reconcileZhiyeAliases} from './identity.ts';
import {isFeishuHost} from './parse.ts';

interface VerifiedWithdrawal {company:string;url:string;id:string;endpoint:string;status:number;code:number;channel:number;sourceHash:string;at:string;lastSeen:string;missingSince:string}

/** Accept only matched public detail observations; never update the positive observation timestamp. */
export async function recordVerifiedWithdrawals(records:VerifiedWithdrawal[]) {
  return sql.begin(async tx=>{
    const [lock]=await tx`SELECT pg_try_advisory_xact_lock(727001927) AS acquired`;
    if(!lock.acquired)throw new Error('recruitment already running');
    let applied=0,skipped=0;
    for(const r of records){
      const u=new URL(r.url), endpoint=new URL(r.endpoint);
      const checked=Date.parse(r.at), last=Date.parse(r.lastSeen), missing=Date.parse(r.missingSince);
      if(r.status!==200||r.code!==0||r.channel!==0||!/^\d+$/.test(r.id)||!isFeishuHost(u.hostname)||u.protocol!=='https:'||endpoint.origin!==u.origin||
        !u.pathname.endsWith('/position/'+r.id+'/detail')||endpoint.pathname!=='/api/v1/job/posts/'+r.id||
        !/^[a-f0-9]{64}$/.test(r.sourceHash)||![checked,last,missing].every(Number.isFinite)||checked<Math.max(last,missing)||checked>Date.now())throw new Error('invalid public withdrawal evidence');
      const evidence:WithdrawalEvidence={provider:'feishu',observedAt:new Date(checked).toISOString(),sourceUrl:r.url,responseHash:r.sourceHash,channelOnlineStatus:0};
      const updated=await tx`UPDATE recruitment_jobs j SET details=jsonb_set(j.details,'{withdrawal}',${tx.json(evidence as never)})
        FROM recruitment_sources s WHERE j.company=s.company AND s.provider='feishu' AND s.status='ready'
        AND s.endpoint LIKE ${u.origin+'/%'} AND j.company=${r.company} AND j.url=${r.url} AND date_trunc('milliseconds',j.last_seen)=${new Date(last)} AND date_trunc('milliseconds',j.missing_since)=${new Date(missing)}
        AND (j.details->'withdrawal'->>'observedAt') IS NULL RETURNING j.url`;
      if(!updated.length){skipped++;continue;}
      await audit('system:recruitment','recruitment.withdrawal',r.company+' '+r.url,'Official public detail explicitly marked offline',null,evidence,{db:tx});
      applied++;
    }
    return {applied,skipped};
  });
}

interface VerifiedZhiyeWithdrawal {company:string;oldUrl:string;url:string;id:string;endpoint:string;status:number;code:number;jobStatus:number;category:string;sourceHash:string;at:string;lastSeen:string;missingSince:string}

/** The public Beisen detail returns Status=2 and its page explicitly says recruitment stopped. */
export async function recordZhiyeWithdrawals(records:VerifiedZhiyeWithdrawal[]) {
  return sql.begin(async tx=>{
    const [lock]=await tx`SELECT pg_try_advisory_xact_lock(727001927) AS acquired`;
    if(!lock.acquired)throw new Error('recruitment already running');
    let applied=0,skipped=0,correctedLinks=0;
    for(const r of records){
      const [source]=await tx<Source[]>`SELECT * FROM recruitment_sources WHERE company=${r.company} AND provider='zhiye' AND status='ready'`;
      const u=new URL(r.url),endpoint=new URL(r.endpoint),checked=Date.parse(r.at),last=Date.parse(r.lastSeen),missing=Date.parse(r.missingSince);
      const route=u.pathname.match(/^\/(social|campus|intern)\/detail$/)?.[1];
      const category={social:'1',campus:'2',intern:'3'}[route as 'social'|'campus'|'intern'];
      if(!source||canonicalZhiyeUrl(source,r.oldUrl)!==r.url||canonicalZhiyeUrl(source,r.url)!==r.url||
        r.status!==200||r.code!==200||r.jobStatus!==2||!category||r.category!==category||u.searchParams.get('jobAdId')!==r.id||
        endpoint.origin!==u.origin||endpoint.pathname.toLowerCase()!=='/api/jobad/getjobadinfo'||endpoint.searchParams.get('jobAdId')!==r.id||
        !/^[a-f0-9]{64}$/.test(r.sourceHash)||![checked,last,missing].every(Number.isFinite)||checked<Math.max(last,missing)||checked>Date.now())throw new Error('invalid public Beisen withdrawal evidence');
      const [row]=await tx`SELECT last_seen,missing_since,details FROM recruitment_jobs WHERE company=${r.company} AND url=${r.oldUrl}`;
      if(!row||row.last_seen.getTime()!==last||row.missing_since?.getTime()!==missing||row.details.withdrawal){skipped++;continue;}
      await reconcileZhiyeAliases(tx,source,[{url:r.url,lastSeen:new Date(last)}],'system:recruitment');
      const evidence:WithdrawalEvidence={provider:'zhiye',observedAt:new Date(checked).toISOString(),sourceUrl:r.url,responseHash:r.sourceHash,jobAdStatus:2};
      const updated=await tx`UPDATE recruitment_jobs SET details=jsonb_set(details,'{withdrawal}',${tx.json(evidence as never)})
        WHERE company=${r.company} AND url=${r.url} AND (details->'withdrawal') IS NULL RETURNING url`;
      if(!updated.length){skipped++;continue;}
      await audit('system:recruitment','recruitment.withdrawal',r.company+' '+r.url,'Official public Beisen detail explicitly marked stopped',null,evidence,{db:tx});
      if(r.oldUrl!==r.url)correctedLinks++;
      applied++;
    }
    return {applied,skipped,correctedLinks};
  });
}
