// Failure modes: a job detail that 200s with an empty object, a detail lookup that ignores the
// 14-day source window, and company pagination that silently changes the default all-companies answer.
import assert from 'node:assert/strict';
import {test,after} from 'node:test';
import {sql,closeDb} from '@aihot/backend/db';
import {installModules} from '@aihot/backend/modules';
import {SERVER_MODULES} from '@aihot/site/modules/server';
import {buildApp} from '../../../apps/api/src/app.ts';
// The api process installs the site's modules before building the app; module routes are absent otherwise.
installModules(SERVER_MODULES);
const app=await buildApp();
after(async()=>{await app.close();await closeDb();});
const company='Jobs API Fixture';
const job={url:'https://robot.example/jobs/api-1',title:'Field Engineer',location:'Hangzhou, China',department:null,employmentType:null,postedAt:null,validThrough:null,description:'Hands-on deployment role.'};
const other={url:'https://robot.example/jobs/api-2',title:'Product Manager',location:'Remote',department:null,employmentType:null,postedAt:null,validThrough:null};
async function seed(){
  await sql`INSERT INTO recruitment_sources(company,company_url,official_url,career_url,status,last_success) VALUES(${company},'https://www.aiman.world/company/fixture','https://robot.example','https://robot.example/careers','ready',now()) ON CONFLICT (company) DO NOTHING`;
  for (const posting of [job, other]) {
    await sql`INSERT INTO recruitment_jobs(company,url,details,baseline,evidence_hash) VALUES(${company},${posting.url},${sql.json(posting)},false,${'c'.repeat(64)}) ON CONFLICT (company,url) DO NOTHING`;
  }
}
await seed();
test('job detail returns one observed posting with its source fields',async()=>{
  const r=await app.inject(`/api/v1/jobs/detail?company=${encodeURIComponent(company)}&url=${encodeURIComponent(job.url)}`);
  assert.equal(r.statusCode,200);
  assert.equal(r.headers['cache-control'],'no-store');
  const body=JSON.parse(r.body);
  assert.equal(body.company,company);
  assert.equal(body.url,job.url);
  assert.equal(body.details.title,'Field Engineer');
  assert.equal(body.details.description,'Hands-on deployment role.');
  assert.equal(body.status,'observed');
  assert.equal(body.career_url,'https://robot.example/careers');
  assert.ok(body.last_seen);
  assert.match(body.notice,/官方原文/);
});
test('unknown or out-of-window jobs are 404, never an empty success',async()=>{
  const missing=await app.inject(`/api/v1/jobs/detail?company=${encodeURIComponent(company)}&url=${encodeURIComponent('https://robot.example/jobs/none')}`);
  assert.equal(missing.statusCode,404);
  assert.deepEqual(JSON.parse(missing.body),{error:'not_found'});
  await sql`UPDATE recruitment_sources SET catalog_seen_at=now()-interval '30 days' WHERE company=${company}`;
  const staleSource=await app.inject(`/api/v1/jobs/detail?company=${encodeURIComponent(company)}&url=${encodeURIComponent(job.url)}`);
  assert.equal(staleSource.statusCode,404);
  await sql`UPDATE recruitment_sources SET catalog_seen_at=now() WHERE company=${company}`;
});
test('detail rejects missing, unknown and non-URL parameters',async()=>{
  for(const url of ['/api/v1/jobs/detail','/api/v1/jobs/detail?company=x','/api/v1/jobs/detail?company=x&url=not-a-url','/api/v1/jobs/detail?company=x&url=https%3A%2F%2Fa.example%2F1&extra=1']) {
    const r=await app.inject(url);
    assert.equal(r.statusCode,400,url);
    assert.deepEqual(JSON.parse(r.body),{error:'invalid_query'},url);
  }
});
test('company summary paginates on request and stays complete by default',async()=>{
  const full=JSON.parse((await app.inject('/api/v1/jobs')).body);
  assert.equal(full.summary.companies.length,full.summary.companiesTotal);
  assert.equal(full.summary.companiesNextOffset,null);
  const first=JSON.parse((await app.inject('/api/v1/jobs?companiesLimit=1&companiesOffset=0')).body);
  assert.equal(first.summary.companies.length,1);
  assert.equal(first.summary.companiesTotal,full.summary.companies.length);
  if(full.summary.companies.length>1) assert.equal(first.summary.companiesNextOffset,1);
  const beyond=JSON.parse((await app.inject('/api/v1/jobs?companiesLimit=1&companiesOffset=9999')).body);
  assert.equal(beyond.summary.companies.length,0);
  assert.equal(beyond.summary.companiesNextOffset,null);
  assert.equal((await app.inject('/api/v1/jobs?companiesLimit=0')).statusCode,400);
  assert.equal((await app.inject('/api/v1/jobs?companiesLimit=201')).statusCode,400);
});
