import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {keywordPages} from '../src/data/keywordMaster';
import {indexableStaticRoutes,noindexStaticRoutes} from '../src/data/siteNavigation';

const base='https://generadordenombres.net';
const out=process.argv[2]||'out';
const errors:string[]=[];
const read=(path:string)=>{const file=join(out,path);if(!existsSync(file)){errors.push('Missing export: '+path);return '';}return readFileSync(file,'utf8');};
const htmlFor=(path:string)=>path==='/'?read('index.html'):existsSync(join(out,path.slice(1)+'.html'))?read(path.slice(1)+'.html'):read(path.slice(1)+'/index.html');
const decode=(s:string)=>s.replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&#x([a-f0-9]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)));
const attrs=(tag:string)=>Object.fromEntries(Array.from(tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),m=>[m[1].toLowerCase(),decode(m[2]??m[3])]));
const normalize=(s:string)=>decode(s.replace(/<[^>]+>/g,'')).replace(/\s+/g,' ').trim();
const routes=[...keywordPages.filter(p=>p.indexable&&p.status==='VERIFIED').map(p=>p.path),...indexableStaticRoutes];
const expected=new Set(routes.map(p=>base+p));
const sitemap=read('sitemap.xml');
const urls=Array.from(sitemap.matchAll(/<loc>(.*?)<\/loc>/g),m=>decode(m[1].trim()));
if(urls.length!==new Set(urls).size)errors.push('Duplicate sitemap URL');
for(const url of expected)if(!urls.includes(url))errors.push('Missing sitemap URL: '+url);
for(const url of urls)if(!expected.has(url))errors.push('Unexpected sitemap URL: '+url);
const robots=read('robots.txt');
if(!/^Sitemap:\s*https:\/\/generadordenombres\.net\/sitemap\.xml\s*$/im.test(robots))errors.push('Missing production sitemap in robots.txt');
if(/^Disallow:\s*\/\s*$/im.test(robots))errors.push('Root crawl disallow detected in export');
for(const bot of ['Googlebot','Bingbot','OAI-SearchBot','Claude-SearchBot','PerplexityBot']){
  if(!robots.toLowerCase().includes('user-agent: '+bot.toLowerCase()))errors.push('Missing explicit search crawler policy: '+bot);
}
const llms=read('llms.txt');
for(const page of keywordPages.filter(p=>p.indexable&&p.status==='VERIFIED')){
  if(!llms.includes('('+base+page.path+')'))errors.push('Missing llms.txt canonical: '+page.path);
}
const titles=new Map<string,string>();
const headings=new Map<string,string>();
for(const path of [...routes,...noindexStaticRoutes]){
  const raw=htmlFor(path);
  if(!raw)continue;
  const html=raw.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<!--[\s\S]*?-->/g,'');
  const head=html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1]||'';
  const links=Array.from(head.matchAll(/<link\b[^>]*>/gi),m=>attrs(m[0]));
  const canonical=links.filter(a=>a.rel==='canonical');
  // Next.js can serialize the root origin without a slash; both are the same HTTP URL.
  const canonicalHref=canonical[0]?.href;
  if(canonical.length!==1||(canonicalHref!==base+path&&!(path==='/'&&canonicalHref===base)))errors.push('Canonical mismatch: '+path+' -> '+String(canonicalHref));
  const meta=Array.from(head.matchAll(/<meta\b[^>]*>/gi),m=>attrs(m[0]));
  const directives=meta.filter(a=>['robots','googlebot','bingbot'].includes(a.name?.toLowerCase())).map(a=>a.content||'').join(',');
  const shouldIndex=expected.has(base+path);
  if(shouldIndex&&/\b(noindex|none|nosnippet)\b/i.test(directives))errors.push('Index or snippet blocked: '+path);
  if(!shouldIndex&&!/\bnoindex\b/i.test(directives))errors.push('Missing noindex: '+path);
  if(!meta.some(a=>a.name==='description'&&a.content?.trim()))errors.push('Missing description: '+path);
  const title=normalize(head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]||'');
  if(!title)errors.push('Missing title: '+path);
  if(shouldIndex&&title){if(titles.has(title))errors.push('Duplicate title: '+titles.get(title)+' and '+path);titles.set(title,path);}
  const h1=Array.from(html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi),m=>normalize(m[1]));
  if(h1.length!==1||!h1[0])errors.push('Expected one nonempty H1: '+path);
  if(shouldIndex&&h1[0]){if(headings.has(h1[0]))errors.push('Duplicate H1: '+headings.get(h1[0])+' and '+path);headings.set(h1[0],path);}
  const topic=keywordPages.find(p=>p.path===path&&path!=='/');
  if(topic){
    if(h1[0]!==normalize(topic.h1))errors.push('Exported H1 differs from keyword master: '+path);
    if(!/<section\b[^>]*\bdata-geo-answer="true"/i.test(html))errors.push('Missing server-rendered GEO answer: '+path);
    if(!html.includes('id="respuesta"'))errors.push('Missing answer anchor: '+path);
  }
  const graphs=Array.from(raw.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)).filter(m=>attrs(m[1]).type==='application/ld+json');
  for(const graph of graphs){try{JSON.parse(graph[2]);}catch{errors.push('Invalid JSON-LD: '+path);}}
  if(topic&&!graphs.some(g=>g[2].includes(base+path+'#webpage')))errors.push('Missing page entity: '+path);
}
if(errors.length){console.error('[SEO Export] FAILED\n'+errors.map(e=>' - '+e).join('\n'));process.exit(1);}
console.log('[SEO Export] PASS — '+routes.length+' indexable exports, '+noindexStaticRoutes.length+' private-route directives, sitemap, crawler policy and static GEO answers.');
