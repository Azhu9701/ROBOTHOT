import type {Tx} from '@aihot/backend/db';
import {audit} from '@aihot/backend/audit';
import {isFeishuHost} from './parse.ts';

export function feishuIdentity(raw:string):string|null{
  try{const u=new URL(raw);if(!/^https?:$/.test(u.protocol)||u.username||u.password||!isFeishuHost(u.hostname))return null;
    const id=u.pathname.match(/^\/[^/]+\/position\/(?:detail\/(\d+)|(\d+)\/detail)\/?$/);
    return id ? u.origin+'\\n'+(id[1]||id[2]) : null;
  }catch{return null;}
}
interface Row{url:string;first_seen:Date;last_seen:Date;baseline:boolean}
export async function reconcileFeishuAliases(tx:Tx,source:{company:string;provider:string|null},jobs:Array<{url:string;lastSeen:Date}>,actor:string){
  if(source.provider!=='feishu')return;
  const incoming=new Map<string,{url:string;lastSeen:Date}>();
  for(const job of jobs){const key=feishuIdentity(job.url);if(!key)continue;
    if(incoming.has(key)&&incoming.get(key)!.url!==job.url)throw new Error('duplicate Feishu posting identity');
    incoming.set(key,job);
  }
  if(!incoming.size)return;
  const previous=await tx<Row[]>`SELECT * FROM recruitment_jobs WHERE company=${source.company}`;
  const changes=[];
  for(const[key,job]of incoming){
    const group=previous.filter(r=>feishuIdentity(r.url)===key);if(!group.some(r=>r.url!==job.url))continue;
    if(group.some(r=>r.last_seen.getTime()>job.lastSeen.getTime()))throw new Error('stale Feishu URL migration');
    const earliest=group.reduce((a,b)=>a.first_seen<=b.first_seen?a:b);
    const keeper=group.find(r=>r.url===job.url)||earliest;
    const removed=group.filter(r=>r.url!==keeper.url).map(r=>r.url);
    await tx`UPDATE recruitment_jobs SET url=${job.url},first_seen=${earliest.first_seen},baseline=${earliest.baseline} WHERE company=${source.company} AND url=${keeper.url}`;
    if(removed.length)await tx`DELETE FROM recruitment_jobs WHERE company=${source.company} AND url=ANY(${removed}::text[])`;
    changes.push({before:group,after:{url:job.url,firstSeen:earliest.first_seen.toISOString(),baseline:earliest.baseline}});
  }
  if(changes.length)await audit(actor,'recruitment.alias','recruitment',source.company,{jobs:changes.map(c=>c.before)},{jobs:changes.map(c=>c.after)},{db:tx});
}

// Older Zhiye imports accidentally used the corporate homepage host. Only the
// exact category and immutable jobAdId may move to the verified ATS host.
type ZhiyeSource={company:string;provider:string|null;endpoint?:string|null;career_url?:string|null;evidence?:Record<string,unknown>};
export function canonicalZhiyeUrl(source:ZhiyeSource,raw:string):string|null{
  if(source.provider!=='zhiye'||!source.endpoint||!source.career_url||typeof source.evidence?.boardLink!=='string')return null;
  try{const board=new URL(source.endpoint),career=new URL(source.career_url),verified=new URL(source.evidence.boardLink),u=new URL(raw);
    if(board.protocol!=='https:'||!/^\w[\w-]*\.zhiye\.com$/.test(board.hostname)||verified.origin!==board.origin||![board.origin,career.origin].includes(u.origin)||u.username||u.password)return null;
    if(!/^\/(?:social|campus|intern)\/detail$/.test(u.pathname)||[...u.searchParams.keys()].length!==1||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(u.searchParams.get('jobAdId')||''))return null;
    return board.origin+u.pathname+u.search;
  }catch{return null;}
}
export async function reconcileZhiyeAliases(tx:Tx,source:ZhiyeSource,jobs:Array<{url:string;lastSeen:Date}>,actor:string){
  if(source.provider!=='zhiye'||!jobs.length)return;
  const incoming=new Map<string,{url:string;lastSeen:Date}>();
  for(const j of jobs){const key=canonicalZhiyeUrl(source,j.url);if(!key)continue;
    if(incoming.has(key)&&incoming.get(key)!.url!==j.url)throw new Error('duplicate Zhiye posting identity');
    incoming.set(key,j);
  }
  if(!incoming.size)return;
  const previous=await tx<Row[]>`SELECT * FROM recruitment_jobs WHERE company=${source.company}`;
  const changes=[];
  for(const[key,j]of incoming){const group=previous.filter(r=>canonicalZhiyeUrl(source,r.url)===key);
    if(j.url!==key){if(group.some(r=>r.url===key))throw new Error('stale Zhiye URL migration');continue;}
    const old=group.find(r=>r.url!==key);if(!old)continue;
    if(group.length!==1||old.last_seen.getTime()>j.lastSeen.getTime())throw new Error('ambiguous or stale Zhiye URL migration');
    await tx`UPDATE recruitment_jobs SET url=${key},details=jsonb_set(details,'{url}',to_jsonb(${key}::text)) WHERE company=${source.company} AND url=${old.url}`;
    changes.push({before:old,after:{url:key,firstSeen:old.first_seen.toISOString(),baseline:old.baseline}});
  }
  if(changes.length)await audit(actor,'recruitment.alias','recruitment',source.company,{jobs:changes.map(c=>c.before)},{jobs:changes.map(c=>c.after)},{db:tx});
}
