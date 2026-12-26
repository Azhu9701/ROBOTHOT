// A descriptive projection of retained recruitment records, not a labour-market estimate.
// Only title text is classified; unknown titles remain visible in the denominator.
export const jobFunctions = ['ai_perception','control_embedded','software_data','mechanical_hardware','manufacturing_supply','deployment_service','business_operations','unknown'] as const;
export type JobFunction = typeof jobFunctions[number];
export function jobFunction(title:string):JobFunction {
  const t=title.normalize('NFKC').toLowerCase();
  // Higher specificity wins over generic terms (e.g. embedded software is control, not generic software).
  if(/机器学习|深度学习|强化学习|多模态|视觉算法|视觉感知|大模型|具身.*算法|感知算法|计算机视觉|\b(?:machine learning|deep learning|reinforcement learning|computer vision|perception|physical ai|artificial intelligence|vla|vlm|llm|slam)\b|머신러닝|인공지능|비전 알고리즘/.test(t))return 'ai_perception';
  if(/运动控制|控制算法|运控|全身控制|嵌入式|固件|驱动算法|电机控制|\b(?:motion control|robot control|whole.body control|control algorithm|embedded|firmware|motor control|controls engineer|mechatronic control)\b|제어 알고리즘|펌웨어/.test(t))return 'control_embedded';
  if(/机械|结构工程|电气|电路|硬件|电机设计|减速器|电子工程|仿真工程|\b(?:mechanical|mechanism|hardware|electrical|electronics|actuator|mechatronics|cae|cad|pcb|electromechanical)\b|기구설계|전장|회로|하드웨어|기계/.test(t))return 'mechanical_hardware';
  if(/制造|生产|装配|工艺|供应链|质量|质检|采购|物料|仓储管理|\b(?:manufacturing|production|assembly|quality|supply chain|procurement|buyer|npi|fabrication|machinist|industrial engineer)\b|생산|품질|구매|조립|자재/.test(t))return 'manufacturing_supply';
  if(/交付|现场应用|售后|技术支持|实施工程|部署|维保|运维|调试|\b(?:field service|field application|technical support|deployment|commissioning|maintenance|service engineer|application engineer|customer support)\b|기술지원|서비스 엔지니어/.test(t))return 'deployment_service';
  if(/软件|数据工程|数据平台|数据采集|数据标注|开发工程|前端|后端|算法工程|\b(?:software|data engineer|data operations|data scientist|developer|frontend|backend|full.stack|devops|algorithm|cloud engineer|platform engineer)\b|소프트웨어|SW 개발|데이터/.test(t))return 'software_data';
  if(/销售|市场|营销|运营|产品经理|商务|人力|财务|行政|人事|招聘|法务|品牌|会计|\b(?:sales|marketing|business development|account manager|product manager|operations|recruiter|human resources|finance|accounting|hrbp|legal|administrative)\b|영업|마케팅|인사|회계|경영/.test(t))return 'business_operations';
  return 'unknown';
}
// These three sources are known to include group-wide roles beyond robotics (e.g. energy,
 // vehicle delivery and other business lines). Exclude them as a sensitivity view, not
 // a proof that every other source is robotics-only. Keep the full view unchanged.
const mixedCompanies=new Set(['Hitachi','小鹏机器人','Teledyne']);
type RecordView = {company:string;url:string;details:{title:string;postedAt?:string|null};first_seen:Date;last_seen:Date;baseline:boolean;status:'observed'|'stale'|'expired'|'unconfirmed'};
const monthOf=(date:Date)=>new Date(date.getTime()+8*3600000).toISOString().slice(0,7);
function sourceMonth(value:string|null|undefined,now:Date):string|null {
  const date=value?.match(/^\d{4}-\d{2}-\d{2}(?=$|[T ])/)?.[0];
  if(!date)return null;
  const parsed=new Date(date+'T00:00:00Z');
  const today=new Date(now.getTime()+8*3600000).toISOString().slice(0,10);
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===date&&date<=today?date.slice(0,7):null;
}
export function recruitmentInsights(records:readonly RecordView[], now:Date){
  // Exact shared public detail URLs are a single observable vacancy even across catalogue aliases.
  // Prefer an observed record; use earliest real evidence for first discovery without assigning an employer.
  const unique=new Map<string,RecordView>();
  for(const r of records){
    const old=unique.get(r.url);
    if(!old){unique.set(r.url,r);continue;}
    const preferred=r.status==='observed'&&old.status!=='observed'?r:
      old.status==='observed'&&r.status!=='observed'?old:r.last_seen>old.last_seen?r:old;
    const earliest=r.first_seen<old.first_seen?r:old;
    unique.set(r.url,{...preferred,first_seen:earliest.first_seen,baseline:r.first_seen.getTime()===old.first_seen.getTime()?(r.baseline||old.baseline):earliest.baseline});
  }
  const counts=new Map<JobFunction,number>(jobFunctions.map(k=>[k,0]));
  const focusedCounts=new Map<JobFunction,number>(jobFunctions.map(k=>[k,0]));
  const mixedCounts=new Map<string,number>();
  const firstSeen=new Map<string,{month:string;baseline:number;later:number}>();
  const sourceDate=new Map<string,{month:string;observed:number;nonRecent:number}>();
  let observed=0,postedAtKnown=0,focusedObserved=0;
  for(const r of unique.values()){
    if(r.first_seen<=now){
      const month=monthOf(r.first_seen),bucket=firstSeen.get(month)||{month,baseline:0,later:0};
      bucket[r.baseline?'baseline':'later']++;firstSeen.set(month,bucket);
    }
    const publishedMonth=sourceMonth(r.details.postedAt,now);
    if(publishedMonth){const bucket=sourceDate.get(publishedMonth)||{month:publishedMonth,observed:0,nonRecent:0};bucket[r.status==='observed'?'observed':'nonRecent']++;sourceDate.set(publishedMonth,bucket);}
    if(r.status==='observed'){
      observed++;
      const key=jobFunction(r.details.title);counts.set(key,counts.get(key)!+1);
      if(mixedCompanies.has(r.company))mixedCounts.set(r.company,(mixedCounts.get(r.company)||0)+1);
      else {focusedObserved++;focusedCounts.set(key,focusedCounts.get(key)!+1);}
      if(publishedMonth)postedAtKnown++;
    }
  }
  // Keep all observed months; insert zero-record months inside the observed interval.
  const months=[...firstSeen.keys()].sort(),start=months[0],end=monthOf(now);
  const monthly=[];if(start){let m=start;while(m<=end&&monthly.length<1200){
    monthly.push(firstSeen.get(m)||{month:m,baseline:0,later:0});
    const [year,n]=m.split('-').map(Number);m=n===12?`${year+1}-01`:`${year}-${String(n+1).padStart(2,'0')}`;
  }}
  return {version:1 as const,retainedRecords:unique.size,duplicateUrls:records.length-unique.size,observed,postedAtKnown,
    functions:jobFunctions.map(key=>({key,count:counts.get(key)!})),firstSeenMonths:monthly,sourceDateMonths:[...sourceDate.values()].sort((a,b)=>a.month.localeCompare(b.month)),
    sensitivity:{observed:focusedObserved,functions:jobFunctions.map(key=>({key,count:focusedCounts.get(key)!})),excluded:[...mixedCounts].map(([company,count])=>({company,count})).sort((a,b)=>b.count-a.count)},
    firstSeenStart:unique.size?[...unique.values()].reduce((a,r)=>r.first_seen<a?r.first_seen:a,now).toISOString():null};
}
