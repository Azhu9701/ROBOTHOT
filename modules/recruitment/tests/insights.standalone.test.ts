import assert from 'node:assert/strict';
import {test} from 'node:test';
import {jobFunction,recruitmentInsights} from '../backend/insights.ts';
test('specific titles, generic and unknown remain distinct',()=>{
 assert.equal(jobFunction('Embedded Software Engineer'),'control_embedded');
 assert.equal(jobFunction('机器人强化学习算法专家'),'ai_perception');
 assert.equal(jobFunction('Mechanical Engineer'),'mechanical_hardware');
 assert.equal(jobFunction('CAE工程师'),'mechanical_hardware');
 assert.equal(jobFunction('Manufacturing Technician'),'manufacturing_supply');
 assert.equal(jobFunction('现场应用工程师'),'deployment_service');
 assert.equal(jobFunction('Full-Stack Engineer'),'software_data');
 assert.equal(jobFunction('销售工程师'),'business_operations');
 assert.equal(jobFunction('Senior Engineer'),'unknown');
});
test('history separates baseline and later, uses Beijing calendar, no retroactive opening count, exact URL aliases counted once',()=>{
 const make=(url:string,title:string,first:string,baseline:boolean,status:'observed'|'expired'|'stale'='observed',company='A')=>({company,url,details:{title,postedAt:null},first_seen:new Date(first),last_seen:new Date('2026-12-26T00:00Z'),baseline,status});
 const records=[make('a','机械工程师','2026-10-31T16:30Z',true,'expired'),make('b','机器人强化学习算法专家','2026-10-29T00:00Z',true),make('b','机器人强化学习算法专家','2026-12-26T00:00Z',true,'observed','A alias'),make('c','Software Engineer','2026-12-10T00:00Z',false),make('d','Unclassified senior','2026-12-12T00:00Z',false)];
 const s=recruitmentInsights(records,new Date('2026-12-26T00:00Z'));
 assert.equal(s.duplicateUrls,1);assert.equal(s.retainedRecords,4);assert.equal(s.observed,3);assert.equal(s.postedAtKnown,0);
 assert.deepEqual(s.firstSeenMonths,[{month:'2026-10',baseline:1,later:0},{month:'2026-11',baseline:1,later:0},{month:'2026-12',baseline:0,later:2}]);
 assert.equal(s.functions.reduce((a,r)=>a+r.count,0),3);
 assert.equal(s.functions.find(r=>r.key==='unknown')?.count,1);
});
test('known mixed group coverage is a sensitivity view, not silent removal',()=>{
 const row=(company:string,url:string)=>({company,url,details:{title:'Software Engineer'},first_seen:new Date('2026-12-01Z'),last_seen:new Date('2026-12-25Z'),baseline:true,status:'observed' as const});
 const x=recruitmentInsights([row('Hitachi','x'),row('小鹏机器人','y'),row('Example Robotics','z')],new Date('2026-12-26Z'));
 assert.equal(x.observed,3);assert.equal(x.sensitivity.observed,1);assert.equal(x.sensitivity.functions.find(r=>r.key==='software_data')?.count,1);assert.equal(x.sensitivity.excluded.reduce((n,r)=>n+r.count,0),2);
});
test('original publication months are separate from first observation; missing, invalid or future dates are not guessed',()=>{
 const row=(id:string,postedAt:string|null,status:'observed'|'expired'='observed')=>({company:'A',url:id,details:{title:'Software Engineer',postedAt},first_seen:new Date('2026-12-26Z'),last_seen:new Date('2026-12-26Z'),baseline:true,status});
 const x=recruitmentInsights([row('a','2024-08-01','expired'),row('b','2026-12-25T11:00:00Z'),row('c','2026-12-31'),row('d',null),row('e','2026-02-30')],new Date('2026-12-26Z'));
 assert.deepEqual(x.sourceDateMonths,[{month:'2024-08',observed:0,nonRecent:1},{month:'2026-12',observed:1,nonRecent:0}]);assert.equal(x.postedAtKnown,1);
 assert.deepEqual(x.firstSeenMonths,[{month:'2026-12',baseline:5,later:0}]);
});
