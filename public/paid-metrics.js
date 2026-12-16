export const platforms={google:'Google Ads',meta:'Meta Ads',microsoft:'Microsoft Ads',other:'Outras mídias'};
export const shift=(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
export const ratio=(a,b,k=1)=>Number.isFinite(a)&&b>0?a/b*k:null;
export const complete=source=>['ok','empty'].includes(source?.status);
const time=(day,range)=>day>=range.start && day<=range.end;
const totals=['cost','clicks','impressions','interactions','conversions','conversionValue','allConversions','allConversionValue','linkClicks'];
const crm=['leads','opps','proposals','won','lost','open','pipeline','sales','pending','overdue','unpriced','received'];
const web=['sessions','keyEvents'];
export function summarize(rows,sources,range,scope='all'){
  const hasGoogle=complete(sources.google) && (scope==='all'||scope==='google');
  const hasMeta=complete(sources.meta) && (scope==='all'||scope==='meta');
  const hasCrm=complete(sources.crm)||complete(sources.kommo);
  const hasCost=(hasGoogle||hasMeta) && (!rows.length || rows.some(c=>c.id && complete(sources[c.platform])));
  const available=hasCost&&complete(sources.crm)&&complete(sources.kommo);
  const t=Object.fromEntries([...totals,...crm,...web].map(f=>[f,0]));
  Object.assign(t,{matched:0,paidLeads:0,paidOpps:0,paidWon:0,paidSales:0,paidReceived:0,missingPrice:0,closedSales:0,closed:0,collected:0});
  for(const c of rows){
    const paid=!!c.id && complete(sources[c.platform]);
    for(const x of c.days){
      if(!time(x.date,range))continue;
      for(const f of [...crm,...web])t[f]+=x[f]||0;
      if(c.id)t.matched+=x.leads||0;
      if(!paid)continue;
      for(const f of totals)t[f]+=x[f]||0;
      t.paidLeads+=x.leads||0;t.paidOpps+=x.opps||0;t.paidWon+=x.won||0;
      t.paidSales+=x.sales||0;t.paidReceived+=x.received||0;t.missingPrice+=x.unpriced||0;
    }
    for(const k of ['closedSales','closed','collected'])t[k]+=c[k]||0;
  }
  if(!hasCost)for(const k of totals)t[k]=null;
  if(!hasGoogle || rows.length&&!rows.some(c=>c.id && c.platform==='google'))
    for(const k of ['interactions','conversions','conversionValue','allConversions','allConversionValue'])t[k]=null;
  if(!hasMeta)t.linkClicks=null;
  if(!hasCrm)for(const k of [...crm,'matched','closedSales','closed'])t[k]=null;
  if(!complete(sources.crm))t.received=t.collected=null;
  if(!complete(sources.ga4) && sources.ga4.status!=='partial')for(const k of web)t[k]=null;
  t.ctr=ratio(t.clicks,t.impressions,100);
  t.cpc=ratio(t.cost,t.clicks);
  t.cpm=ratio(t.cost,t.impressions,1000);
  t.cpl=available?ratio(t.cost,t.paidLeads):null;
  t.cpo=available?ratio(t.cost,t.paidOpps):null;
  t.cac=available?ratio(t.cost,t.paidWon):null;
  t.roas=available && t.paidLeads && !t.missingPrice?ratio(t.paidSales,t.cost):null;
  t.cashRoas=available && t.paidLeads?ratio(t.paidReceived,t.cost):null;
  t.winRate=ratio(t.won,t.leads,100);
  t.coverage=ratio(t.matched,t.leads,100);
  t.cpa=hasMeta && rows.some(c=>c.platform==='meta'&&c.id)?null:ratio(t.cost,t.conversions);
  t.conversionRate=ratio(t.conversions,t.interactions,100);
  return t;
}
export function series(rows,sources,d,scope){
  const out=[];
  for(let date=d.trendStart;date<=d.end;date=shift(date,1)){
    out.push({date,...summarize(rows,sources,{start:date,end:date},scope)});
  }
  return out;
}
export function format(value,key){
  if(!Number.isFinite(value))return '—';
  const currency=['cost','budget','totalBudget','sales','received','cpc','cpa','cpo','cpl','cac','cpm','pipeline','closedSales','collected','amount'].includes(key);
  const percent=['ctr','coverage','winRate','conversionRate','share'].includes(key);
  const roas=['roas','cashRoas'].includes(key);
  return value.toLocaleString('pt-BR',{maximumFractionDigits:2,...(currency?{style:'currency',currency:'BRL'}:{minimumFractionDigits:roas?2:0})})+
    (percent?'%':roas?'×':'');
}
export function csvText(columns,rows){
  const field=v=>{
    const s=typeof v==='number'?String(v).replace('.',','):String(v??'').replace(/^\s*[=+\-@\t\r]/,m=>"'"+m);
    return '"'+s.replaceAll('"','""')+'"';
  };
  return '\uFEFF'+[columns,...rows].map(row=>row.map(field).join(';')).join('\r\n');
}
