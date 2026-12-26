import { createHash } from "node:crypto";
import { load } from "cheerio";
import type { Posting } from "../types.ts";
import {countryCode} from "./geography.ts";
import type { Place } from "./geography.ts";

export const hash = (text: string) => createHash("sha256").update(text).digest("hex");
// Official custom Feishu domains, verified through each company's linked career page.
export const isFeishuHost = (host:string) => /^[\w-]+\.jobs\.feishu\.cn$/.test(host) || ['career.limxdynamics.com','careers.kinetixai.cn'].includes(host);
/** A Feishu board's completeness is limited to one public portal, not the tenant. */
export function feishuScope(raw:string):string|null {
  try { const u=new URL(raw); const portal=u.pathname.split('/').filter(Boolean)[0]||'index';
    return /^[\w-]+$/.test(portal)?u.origin+'/'+portal+'/position/':null;
  } catch { return null; }
}
const text = (x: unknown): string | null => typeof x === "string" && x.trim() ? x.trim().slice(0, 500) : null;
const MAX_DESCRIPTION = 20_000;
const decodeHtml = (value: string): string => load(`<div id="__od_text">${value}</div>`)("#__od_text").text();
/** Converts provider HTML or plain text into display-safe plain text without dropping paragraphs. */
export function plainText(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  let text = value;
  // Greenhouse's detail API double-encodes its HTML content.
  for (let pass = 0; pass < 2 && /&(?:lt|gt|amp|quot|#\d+);/i.test(text); pass++) text = decodeHtml(text);
  if (/<[a-z][\s\S]*>/i.test(text)) {
    const $ = load(`<div id="__od_body">${text}</div>`);
    const root = $("#__od_body");
    root.find("br").replaceWith("\n");
    root.find("p,div,li,h1,h2,h3,h4,h5,h6,tr,section,article").each((_i, element) => { $(element).append("\n"); });
    text = root.text();
  }
  text = text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").split("\n").map(line => line.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return text ? text.slice(0, MAX_DESCRIPTION) : null;
}
function descriptionOf(value: Record<string, any>): string | null {
  const body = plainText(value.descriptionPlain ?? value.descriptionText ?? value.descriptionHtml ?? value.content ?? value.description ?? value.jobDescription ?? value.roleDescription);
  const requirement = plainText(value.requirement ?? value.require ?? value.requirements ?? value.qualifications);
  if (!body) return requirement;
  if (!requirement || body.includes(requirement)) return body;
  return `${body}\n\n任职要求\n${requirement}`;
}
export function publicUrl(raw: unknown, base?: string): string | null {
  try {
    if (typeof raw !== "string") return null;
    const u = new URL(raw, base);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    // Moka's public role identifier lives in the fragment, unlike tracking anchors.
    if(!(u.hostname==='app.mokahr.com' && /^#\/job\/[\w-]+$/.test(u.hash)))u.hash = "";
    for (const key of [...u.searchParams.keys()]) if (/^(utm_|gh_src$|source$|ref$)/i.test(key)) u.searchParams.delete(key);
    return u.href;
  } catch { return null; }
}
export function careerLinks(html: string, base: string): string[] {
  const $ = load(html);
  return [...new Set($("a[href]").toArray().flatMap((el) => {
    const href = $(el).attr("href")!;
    if (!href || href.startsWith("#") || /(?:^|\.)framer\.com$/i.test(new URL(publicUrl(href,base)||base).hostname)) return [];
    const label = $(el).text().replace(/\s+/g, " ").trim();
    const matched = /careers?|join\s*(?:us|our team)|open (?:roles|positions)|we['’]re hiring|招聘|招贤纳士|加入我们|人才招聘|诚聘英才|採用|채용|stellenangebote|karriere/i.test(label)
      || /\/(?:careers?|jobs|join[-_]?us|recruit(?:ment)?|zhaopin)(?:[/?#]|$)/i.test(href);
    const url = matched ? publicUrl(href, base) : null;
    return url ? [url] : [];
  }))].slice(0, 5);
}
export function board(raw: string): { provider: string; endpoint: string } | null {
  try {
    const u = new URL(raw); const slug = u.pathname.split("/").filter(Boolean)[0];
    if (["boards.greenhouse.io", "job-boards.greenhouse.io"].includes(u.hostname)) {
      const token = u.searchParams.get("for") || (slug !== "embed" ? slug : null);
      if (token && /^[\w-]+$/.test(token)) return { provider: "greenhouse", endpoint: `https://boards-api.greenhouse.io/v1/boards/${token}/jobs` };
    }
    if (["jobs.lever.co", "jobs.eu.lever.co"].includes(u.hostname) && slug && /^[\w-]+$/.test(slug))
      return { provider: "lever", endpoint: `https://${u.hostname === "jobs.eu.lever.co" ? "api.eu.lever.co" : "api.lever.co"}/v0/postings/${slug}` };
    if(u.hostname==='app.mokahr.com' && /^\/(?:social|campus)-recruitment\/[\w-]+\/\d+\/?$/.test(u.pathname))
      return {provider:'moka',endpoint:u.href};
    if(/^[\w-]+\.zhiye\.com$/.test(u.hostname))
      return {provider:'zhiye',endpoint:`${u.origin}/api/Jobad/GetJobAdPageList`};
    if (u.hostname === "jobs.ashbyhq.com" && slug && /^[\w-]+$/.test(slug))
      return { provider: "ashby", endpoint: `https://api.ashbyhq.com/posting-api/job-board/${slug}` };
    if(isFeishuHost(u.hostname)){
      const detail=u.pathname.match(/^(\/[^/]+)\/position\/(?:\d+\/detail|detail\/\d+)\/?$/);
      if(detail)u.pathname=detail[1]+'/position/list';
      return {provider:'feishu',endpoint:u.href};
    }
    if (/^[a-z0-9-]+\.wd[0-9]+\.myworkdayjobs\.com$/.test(u.hostname)) {
      const parts=u.pathname.split('/').filter(Boolean);if(/^[a-z]{2}-[A-Z]{2}$/.test(parts[0]||''))parts.shift();
      const site=parts[0];const tenant=u.hostname.split('.')[0];
      if(site && /^[\w-]+$/.test(site))return {provider:'workday',endpoint:`${u.origin}/wday/cxs/${tenant}/${site}/jobs`};
    }
  } catch { /* Not an ATS URL. */ }
  return null;
}
export function embeddedBoard(html: string, base: string) {
  const $ = load(html);
  for (const el of $("a[href],iframe[src],script[src],link[rel=preload][href]").toArray()) {
    const url = publicUrl($(el).attr("href") || $(el).attr("src"), base);
    const found = url && board(url);
    if (found) return { ...found, link: url };
  }
  // Agility embeds the public API address in inline script rather than an iframe.
  const api = /https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/([\w-]+)\/(?:departments|jobs)/.exec(html);
  if (api) return { provider: "greenhouse", endpoint: `https://boards-api.greenhouse.io/v1/boards/${api[1]}/jobs`, link: api[0] };
  return null;
}
function date(value: unknown): string | null {
  // A date without an offset stays a calendar date; never guess the source timezone.
  const s = text(value);
  if (!s || !Number.isFinite(Date.parse(s))) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(s).toISOString().slice(0,10) === s ? s : null;
  return /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(s) ? s : null;
}
function posting(value: Record<string, any>, base: string): Posting | null {
  const title = text(value.title || value.text || value.name);
  const url = publicUrl(value.url || value.absolute_url || value.hostedUrl || value.jobUrl, base);
  if (!title || !url) return null;
  const locations = [value, ...(Array.isArray(value.secondaryLocations) ? value.secondaryLocations : [])].map(v => {
    const address = v.address?.postalAddress || v.jobLocation?.address || {};
    return {raw:text(v.location?.name ?? v.location ?? v.categories?.location)?.replace(/[、·]/g,' / ')||null,country:text(address.addressCountry?.name ?? address.addressCountry),region:text(address.addressRegion),city:text(address.addressLocality)};
  });
  const description = descriptionOf(value);
  const job: Posting = { title, url, locations, remote:typeof value.isRemote === "boolean" ? value.isRemote : null, location: text(value.location?.name ?? value.location ?? value.categories?.location),
    department: text(value.departments?.[0]?.name ?? value.department ?? value.categories?.team),
    employmentType: text(value.employmentType ?? value.categories?.commitment),
    postedAt: date(value.datePosted ?? value.publishedAt), validThrough: date(value.validThrough) };
  return description ? { ...job, description } : job;
}
// Beisen (zhiye.com) portals write locations as 省·市·区 chains or country names.
// Only tokens observed in real portals are translated; anything else keeps its original text.
const ZHIYE_PROVINCES:Record<string,string>={'江苏':'江苏省','江苏省':'江苏省','广东':'广东省','广东省':'广东省','浙江':'浙江省','浙江省':'浙江省','上海':'上海市','上海市':'上海市','北京':'北京市','北京市':'北京市','guangdong':'广东省','jiangsu':'江苏省','zhejiang':'浙江省','shanghai':'上海市','beijing':'北京市'};
const ZHIYE_CITIES:Record<string,string>={'苏州':'江苏省','苏州市':'江苏省','南京':'江苏省','南京市':'江苏省','深圳':'广东省','深圳市':'广东省','杭州':'浙江省','杭州市':'浙江省','suzhou':'江苏省','nanjing':'江苏省','shenzhen':'广东省','hangzhou':'浙江省'};
const ZHIYE_COUNTRIES:Record<string,string>={'china':'CN','usa':'US','united states':'US','germany':'DE','denmark':'DK','sweden':'SE','poland':'PL'};
function zhiyePlace(part:string):Place|null{
  const segments=part.split('·').map(s=>s.trim()).filter(Boolean);
  if(!segments.length)return null;
  const place:Place={raw:part.trim(),country:null,region:null,city:null};
  // 全国 is the source's own country-wide scope, not an omitted location.
  if(segments.length===1&&segments[0]==='全国'){place.country='CN';return place;}
  for(const segment of segments){
    const key=segment.toLowerCase();
    const country=ZHIYE_COUNTRIES[key];
    if(country){place.country=country;place.region=null;place.city=null;continue;}
    const province=ZHIYE_PROVINCES[segment]??ZHIYE_PROVINCES[key];
    if(province){place.country='CN';place.region=province;continue;}
    const city=ZHIYE_CITIES[segment]??ZHIYE_CITIES[key];
    if(city){place.country='CN';place.city=segment;place.region??=city;continue;}
    if(/区$/.test(segment)){place.country??='CN';place.city=segment;continue;}
  }
  return place;
}
function zhiyePlaces(item:string):Place[]{return item.split(/[,，]/).map(zhiyePlace).filter((p):p is Place=>!!p);}
export function parseApi(provider: string, data: any, base: string): Posting[] {
  if(provider==='feishu') {
    if(data?.code!==0||!Array.isArray(data.data?.job_post_list)||!Number.isInteger(data.data.count)||data.data.count<0)throw new Error('invalid public Feishu job list');
    const jobs=data.data.job_post_list.map((v:any)=>{
      if(typeof v.id!=='string'||!/^\d+$/.test(v.id))throw new Error('invalid job identifier');
      const addresses=v.job_post_info?.address_list||[];
      // Feishu's CN_6 is the United States, not an ISO country prefix.
      const locations=addresses.map((p:any)=>{
        const country=countryCode(p.country?.name)||countryCode(p.country?.en_name)||(p.country?.country_code==='CN_1'?'CN':countryCode(p.country?.country_code));
        return {raw:text(p.city?.name||p.name),country,region:text(country==='US'?(p.state?.en_name||p.state?.name):p.state?.name),city:text(p.city?.name)};
      });
      const scope=feishuScope(base);if(!scope)throw new Error('invalid Feishu portal');
      const job=posting({title:v.title,url:scope+v.id+'/detail',location:(v.city_list||[]).map((p:any)=>p.name).filter(Boolean).join(' / '),employmentType:v.recruit_type?.name,datePosted:typeof v.publish_time==='number'?new Date(v.publish_time).toISOString():null,description:v.description,requirement:v.requirement},base);
      return job&&{...job,...(locations.length?{locations}: {})};
    });
    if(jobs.some((j:Posting|null)=>!j))throw new Error('invalid public Feishu job');return unique(jobs as Posting[]);
  }
  if(provider==='workday') {
    if(!Array.isArray(data?.jobPostings)||!Number.isInteger(data.total)||data.total<0)throw new Error('invalid Workday response');
    const jobs=data.jobPostings.map((v:any)=>{
      if(typeof v.externalPath!=='string'||!v.externalPath.startsWith('/job/'))throw new Error('invalid Workday original URL');
      return posting({title:v.title,url:base+v.externalPath,location:v.locationsText},base);
    });
    if(jobs.some((j:Posting|null)=>!j))throw new Error('invalid Workday job');
    return unique(jobs as Posting[]);
  }
  if(provider==='zhiye') {
    // Detail routes live under each category's own portal path.
    const paths:Record<string,string>={'1':'social','2':'campus','3':'intern'};
    if(data?.Code!==200||!Number.isInteger(data?.Count)||data.Count<0)throw new Error('invalid zhiye job list');
    if(!Array.isArray(data?.Data))throw new Error('invalid zhiye job list');
    const jobs=data.Data.map((v:any)=>{
      if(typeof v?.Id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.Id)||typeof v?.JobAdName!=='string')throw new Error('invalid zhiye job identifier');
      const path=paths[String(v?.CategoryId)];
      if(!path)throw new Error('unknown zhiye category '+String(v?.CategoryId));
      const location=(Array.isArray(v.LocNames)?v.LocNames:[]).filter((s:unknown):s is string=>typeof s==='string'&&s.trim()!=='').join(' / ')||null;
      const job=posting({
        title:v.JobAdName,
        url:new URL(`/${path}/detail?jobAdId=${v.Id}`,base).href,
        location,employmentType:text(v.Kind),
        // The portal displays a calendar date; the timestamp itself carries no source timezone.
        datePosted:typeof v.PostDate==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v.PostDate)?v.PostDate.slice(0,10):null,
        description:v.Duty,requirement:v.Require,
      },base);
      const locations=(Array.isArray(v.LocNames)?v.LocNames:[]).flatMap((item:unknown)=>typeof item==='string'?zhiyePlaces(item):[]);
      return job&&{...job,...(locations.length?{locations}:{})};
    });
    if(jobs.some((j:Posting|null)=>!j))throw new Error('invalid zhiye job');
    return unique(jobs as Posting[]);
  }
  const values = provider === "lever" ? data : data?.jobs;
  if (!Array.isArray(values)) throw new Error("invalid job board response");
  const listed = values.filter(v => v && typeof v === "object" && v.isListed !== false);
  const jobs = listed.map(v => posting(v, base));
  if (jobs.some(j => !j)) throw new Error("job board item missing title or original URL");
  if (provider === "greenhouse" && data.meta?.total !== undefined && data.meta.total !== values.length) throw new Error("incomplete job board response");
  return unique(jobs as Posting[]);
}
// Only verified employer layouts; navigation links are never treated as job cards.
const HTML_CARDS:Record<string,[string,string,string,string]>={
  'weaverobotics.com':['a[href^="/careers/"]','.type-h2','.type-meta',''],
  'roboparty.com':['a[href^="/join-us/"][class*="jobLink"]','h3','[class*="jobMeta"]','[class*="jobContent"] p'],
  'lightwheel.ai':['a[href^="/careers/"]','h4','p',''],
  'xingchidongli.com':['a[href^="/zh-CN/careers/"]','h3','small','span'],
  'visionone.tech':['a[href^="/careers/"]','h2,h3','',''],
  'droidup.com':['a[href^="/jiaruwomen/"]','h3','',''],
};
export function parseHtml(html: string, base: string): { jobs: Posting[]; complete: boolean; supported: boolean } {
  const $ = load(html);
  if (new URL(base).hostname.replace(/^www\./, "") === "unitree.com") {
    const jobs: Posting[] = [];
    for (const el of $('a[href*="/position/"]').toArray()) {
      if (!/\/position\/\d+\/?$/.test($(el).attr("href") || "")) continue;
      const title = $(el).find(".title").clone().children().remove().end().text().trim();
      const parts = $(el).find(".base-info").text().split("|").map(s => s.trim());
      const job = posting({ title, url: $(el).attr("href"), location: parts[0], department: parts[2] }, base);
      if (!job) throw new Error("Unitree job layout changed");
      jobs.push(job);
    }
    // The custom HTML list does not promise complete pagination. Absence is never a closure signal.
    if (jobs.length) return { jobs: unique(jobs), complete: false, supported: true };
  }
  const jobs: Posting[] = [];
  const host=new URL(base).hostname.replace(/^www\./,'');
  const cards=HTML_CARDS[host];
  if(cards)for(const el of $(cards[0]).toArray()){
    const field=(selector:string)=>selector ? text($(el).find(selector).first().text().replace(/\s+/g,' ')) : null;
    const meta=host==='droidup.com' ? $(el).find('.x-p').text().split('|').map(s=>s.trim()) : [];
    const job=posting({title:field(cards[1]),url:$(el).attr('href'),location:field(cards[2]),department:meta[1]||field(cards[3]),datePosted:meta[2]?.replaceAll('/','-')},base);
    if(!job)throw new Error('official job card layout changed');
    jobs.push(job);
  }
  if(host==='app.mokahr.com')for(const el of $('a[href^="#/job/"]').toArray()){
    // Sidebar recommendations do not contain the full metadata card.
    if(!$(el).find('[class*="card-content-"]').length)continue;
    const labels=[...new Set($(el).find('[class*="info-"] .no-adaptive-tooltip').toArray().map(e=>$(e).clone().children().remove().end().text().trim()).filter(Boolean))];
    const job=posting({title:$(el).find('[class*="title-"]').first().text(),url:$(el).attr('href'),
      location:labels.filter(s=>/[省市]$|·/.test(s)||s==='全国').join(' / ')||null,
      department:labels.find(s=>/事业部$|中心$|部门$/.test(s)),
      employmentType:labels.find(s=>/^(全职|实习|兼职|劳务|合同制|Full-time|Part-time|Internship)$/.test(s)),
      datePosted:$(el).find('[class*="published-at-"]').text().match(/\d{4}-\d\d-\d\d/)?.[0]},base);
    if(!job)throw new Error('Moka job card layout changed');
    jobs.push(job);
  }
  function visit(v: any) {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { v.forEach(visit); return; }
    const types = Array.isArray(v["@type"]) ? v["@type"] : [v["@type"]];
    if (types.includes("JobPosting")) {
      const address = v.jobLocation?.address;
      const job = posting({ ...v, title: v.title, location: [address?.addressLocality, address?.addressRegion, address?.addressCountry].filter(Boolean).join(", ") || (v.jobLocationType === "TELECOMMUTE" ? "Remote" : null) }, base);
      if (job) jobs.push(job);
    }
    if (v["@graph"]) visit(v["@graph"]);
    if (v.itemListElement) visit(v.itemListElement);
    if (v.item) visit(v.item);
  }
  $('script[type="application/ld+json"]').each((_i, e) => { try { visit(JSON.parse($(e).text())); } catch { /* Other schema blocks need not be JSON. */ } });
  return { jobs: unique(jobs), complete: false, supported: jobs.length > 0 };
}
export function unique(jobs: Posting[]): Posting[] { return [...new Map(jobs.map(j => [j.url, j])).values()]; }
