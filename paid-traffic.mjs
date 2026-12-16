import {paidGoogle,paidGoogleDetail} from './paid-google.mjs';
import {paidAliases} from './paid-aliases.mjs';
import {paidMeta} from './paid-meta.mjs';
import {acquisitions,commercialSql,kommoSql,tag,normalize,identify} from './paid-commercial.mjs';

const todayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
const shift=(day,n)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
const valid=d=>/^(?:20\d\d)-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&shift(d,0)===d;
export function trafficDates(params,now=new Date()){
  const today=todayFormat.format(now);
  const end=params.get('end')??shift(today,-1);
  const start=params.get('start')??end;
  if(!valid(start)||!valid(end)||end<start||end>today||Date.parse(end)-Date.parse(start)>179*86400000)return null;
  const days=(Date.parse(end)-Date.parse(start))/86400000+1;
  const previous={start:shift(start,-days),end:shift(start,-1)};
  const trendStart=days===1?shift(end,-6):start;
  return {today,start,end,previous,trendStart,from:previous.start<trendStart?previous.start:trendStart};
}
function source(r) {
  return {status:r.status,note:r.note||'',currency:r.currency||null,timeZone:r.timeZone||null};
}
const inPeriod=(day,d)=>day>=d.start && day<=d.end;
const title={google:'Google Ads',meta:'Meta Ads',microsoft:'Microsoft Ads',other:'Outras mídias'};
const perf=['impressions','clicks','cost','interactions','conversions','conversionValue','allConversions','allConversionValue','linkClicks'];
const settings=['status','budget','budgetPeriod','totalBudget','budgetShared','biddingStrategy','channel','subchannel'];
export function combineTraffic(d,{ads,ga4,meta,aliases,crm,kommo},now=new Date()){
  const src={google:source(ads),meta:source(meta),ga4:source(ga4),crm:source(crm),kommo:source(kommo)};
  const sources=[['google',ads],['meta',meta]];
  for(const [platform,report] of sources){
    if(report.currency && report.currency!=='BRL'){
      src[platform].status='currency';
      src[platform].note='Investimento em '+report.currency+' separado dos valores em reais.';
    }
  }
  const campaigns=new Map(),names=new Map(),ids=new Map(),labels=new Map(),adIds=new Map();
  function index(platform,name,id){
    const value=normalize(name);
    if(!value||!id)return;
    const k=platform+':'+value;
    if(!names.has(k))names.set(k,new Set());
    names.get(k).add(id);
  }
  function register(platform,id,name){
    if(!id)return;
    const key=platform+':'+id;
    ids.set(key,id);
    if(name)labels.set(key,name);
    index(platform,name,id);
  }
  for(const a of aliases.rows){
    register('google',a.id,a.name);
    if(aliases.complete)for(const name of a.tags)index('google',name,a.id);
  }
  for(const [platform,report] of sources){
    for (const r of report.rows){
      register(platform,r.campaignId,r.campaignName);
      if(r.adId)adIds.set(String(r.adId),r.campaignId);
    }
  }
  const accountOK=r=>!r.customerId || (ads.account?.id && r.customerId===ads.account.id);
  for(const r of ga4.rows) {
    if(!accountOK(r)||!r.campaignId||!ids.has('google:'+r.campaignId))continue;
    index('google',r.manualCampaignName,r.campaignId);
    index('google',r.campaignName,r.campaignId);
  }
  function resolve({platform,campaign,id,adId}){
    const direct=id || adIds.get(adId) || (/^\d+$/.test(campaign)?campaign:'');
    if(direct)return ids.get(platform+':'+direct);
    const matches=names.get(platform+':'+normalize(campaign));
    return matches?.size===1 ? matches.values().next().value : undefined;
  }
  function get(platform,id,label=''){
    const key=platform+':'+(id||'unlinked:'+normalize(label));
    if(!campaigns.has(key)){
      const name=labels.get(key)||tag(label)||'Sem campanha identificada';
      campaigns.set(key,{key,platform,id:id||null,name,source:title[platform],days:new Map(),tags:new Set(),deals:[]});
    }
    return campaigns.get(key);
  }
  function at(c,date){
    if(!c.days.has(date))c.days.set(date,{date});
    return c.days.get(date);
  }
  function add(row,field,amount=1){row[field]=(row[field]||0)+amount}
  for(const [platform,report] of sources){
    for (const r of report.rows){
      const c=get(platform,r.campaignId,r.campaignName);
      for(const field of settings) if(r[field]!=null)c[field]=r[field];
      const day=at(c,r.date);
      for (const field of perf) if(Number.isFinite(r[field]) && !(field==='cost' && report.currency!=='BRL'))add(day,field,r[field]);
      for(const field of ['searchImpressionShare','searchBudgetLostImpressionShare','searchRankLostImpressionShare']){
        if(r[field]!=null)day[field]=r[field];
      }
    }
  }
  for (const r of ga4.rows){
    const platform=r.campaignId&&accountOK(r)?'google':identify({utm_source:r.source,utm_medium:r.medium})||'other';
    const campaign=tag(r.manualCampaignName)||tag(r.campaignName);
    const match=accountOK(r)?resolve({platform,campaign,id:r.campaignId}):null;
    const c=get(platform,match,campaign),day=at(c,r.date);
    add(day,'sessions',r.sessions);
    add(day,'keyEvents',r.keyEvents);
  }
  const {leads}=acquisitions(crm.rows,kommo.rows);
  for(const l of leads){
    const {ref}=l;
    const id=resolve(ref);
    const acquired=l.day>=d.from && l.day<=d.end;
    const closed=inPeriod(l.wonDay,d);
    if(!acquired && !closed && !l.collected)continue;
    const c=get(ref.platform,id,ref.campaign||ref.id);
    if(ref.campaign)c.tags.add(ref.campaign);
    if(closed){
      c.closed=(c.closed||0)+1;
      c.closedSales=(c.closedSales||0)+l.price;
    }
    c.collected=(c.collected||0)+l.collected;
    if(!acquired) continue;
    const day=at(c,l.day);
    add(day,'leads');
    if(l.pending)add(day,'pending');
    if(l.opp)add(day,'opps');
    if(l.proposal)add(day,'proposals');
    if(l.lost)add(day,'lost');
    if(l.won){
      add(day,'won');add(day,'sales',l.price);
      if(!l.price)add(day,'unpriced');
    }
    if(l.open){
      add(day,'open');add(day,'pipeline',l.price);
      if(l.due && l.due<d.today)add(day,'overdue');
    }
    if(l.received)add(day,'received',l.received);
    if(l.deal && inPeriod(l.day,d))c.deals.push({id:l.deal,day:l.day,due:l.open?l.due:null,stage:l.stage,amount:l.price});
  }
  return {dates:d,generatedAt:now.toISOString(),sources:src,aliasesComplete:aliases.complete,
    campaigns:[...campaigns.values()].map(c=>({...c,tags:[...c.tags],days:[...c.days.values()].sort((a,b)=>a.date.localeCompare(b.date))}))};
}

export async function paidReport(d,{query,google=paidGoogle,meta=paidMeta,aliases=paidAliases}){
  const range={start:d.from,end:d.end};
  const empty={complete:false,rows:[]};
  let mapping=Promise.resolve(empty);
  // Filter cash by the selected calendar. Kommo also supplies the comparison and trend.
  const db=(sql,from)=>Promise.resolve().then(()=>query(sql,[from,d.end]))
    .then(r=>({status:'ok',rows:r.rows}),()=>({status:'error',rows:[]}));
  const [g,m,crm,kommo]=await Promise.all([
    google(range,{onAdsOpen(post){mapping=aliases(post,range).catch(()=>empty)}}),
    meta(range),db(commercialSql,d.start),db(kommoSql,d.from)]);
  return combineTraffic(d,{...g,meta:m,crm,kommo,aliases:await mapping});
}

// Bounded single-flight cache keyed by the effective date window of this single-company CRM.
const cache=new Map();
async function cached(key,force,run) {
  const now=Date.now();
  const old=cache.get(key);
  if(old&&(old.busy||now-old.at<(force?30000:300000)))return old.value;
  const item={at:now,busy:true};
  cache.delete(key);
  if(cache.size>=20)cache.delete(cache.keys().next().value);
  item.value=Promise.resolve().then(run).finally(()=>{item.busy=false});
  cache.set(key,item);
  try{return await item.value}
  catch(error){cache.delete(key);throw error}
}
export async function handleTraffic(req,res,{query,json,now=new Date(),report=paidReport,detail=paidGoogleDetail}) {
  const url=new URL(req.url,'http://crm.local');
  const drill=url.pathname==='/api/paid-traffic/detail';
  if(!drill && url.pathname!=='/api/paid-traffic')return false;
  const params=url.searchParams;
  const dates=trafficDates(params,now);
  const campaignId=params.get('id');
  if(req.method!=='GET')json(res,405,{error:'Método inválido.'});
  else if(!dates||[...params.keys()].some(k=>params.getAll(k).length>1||!['start','end','refresh',...(drill?['id']:[])].includes(k))||
    drill&&(!/^[1-9]\d{0,18}$/.test(campaignId)||BigInt(campaignId)>9223372036854775807n)){
    json(res,400,{error:'Confira a campanha e as datas. Escolha até 180 dias, sem incluir datas futuras.'});
  }else{
    try{
      const {start,end}=dates;
      const body=await cached([dates.today,start,end,campaignId].join(':'),params.get('refresh')==='1',
        ()=>drill?detail({start,end,campaignId}):report(dates,{query}));
      json(res,200,body);
    }catch{json(res,502,{error:'Não foi possível atualizar os resultados de tráfego pago.'})}
  }
  return true;
}
