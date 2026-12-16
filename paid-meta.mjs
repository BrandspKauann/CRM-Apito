// Optional read-only Insights connector. Aggregate by campaign; ad IDs link Kommo leads.
export async function paidMeta({start,end},{env=process.env,fetcher=fetch}={}) {
  const id=env.CRM_META_AD_ACCOUNT_ID?.replace(/^act_/,'');
  const token=env.CRM_META_ADS_TOKEN;
  if(!token||!id)return {status:'unconfigured',note:'Sem integração de investimento da Meta.',rows:[]};
  try{
    const version=env.CRM_META_API_VERSION||'v25.0';
    if(!/^\d+$/.test(id)||!/^v\d+\.\d+$/.test(version))throw Error();
    const base='https://graph.facebook.com/'+version+'/act_'+id;
    const signal=AbortSignal.timeout(12000);
    async function read(path,params){
      const r=await fetcher(base+path+'?'+new URLSearchParams(params),{
        headers:{Authorization:'Bearer '+token},redirect:'error',signal});
      if(!r.ok)throw Error();
      const result=await r.json();
      if(result.error)throw Error();
      return result;
    }
    const {currency,timezone_name:timeZone}=await read('',{fields:'currency,timezone_name'});
    if(!currency||!timeZone)throw Error();
    const params={fields:'date_start,campaign_id,campaign_name,ad_id,spend,impressions,clicks,inline_link_clicks',
      time_range:JSON.stringify({since:start,until:end}),time_increment:'1',level:'ad',limit:'1000'};
    const rows=[];
    for(let page=0;page<16;page++){
      const result=await read('/insights',params);
      for(const r of result.data){
        if (!r.campaign_id||!r.date_start||![r.spend,r.impressions,r.clicks].every(v=>v!=null&&Number.isFinite(+v)))throw Error();
        rows.push({date:r.date_start,campaignId:r.campaign_id,campaignName:r.campaign_name,adId:r.ad_id,
          channel:'META',cost:+r.spend,clicks:+r.clicks,impressions:+r.impressions,linkClicks:+r.inline_link_clicks||0});
      }
      if(!result.paging?.next)return {status:rows.length?'ok':'empty',currency,timeZone,rows};
      if(!result.paging.cursors?.after)throw Error();
      params.after=result.paging.cursors.after;
    }
    return {status:'partial',currency,timeZone,rows,note:'Relatório da Meta incompleto. Reduza o período.'};
  }catch{
    return {status:'error',note:'Não foi possível consultar o investimento da Meta.',rows:[]};
  }
}
