// Only keep the campaign tag. Never expose full ad URLs or query strings.
const clean = s => typeof s === 'string' ? s.trim().slice(0,180) : '';
export function destinationTags({campaign,adGroup,adGroupAd}) {
  const ad=adGroupAd?.ad;
  const levels=[campaign,adGroup,ad].filter(Boolean);
  const params=new Map(levels.flatMap(x=>(x.urlCustomParameters||[]).map(p=>[p.key,p.value])));
  const values = new Set();
  const urls = levels.flatMap(x=>[x.finalUrlSuffix,x.trackingUrlTemplate,...(x.finalUrls||[]),...(x.finalMobileUrls||[])]);
  for (const url of urls) {
    if (!url) continue;
    const query = url.includes('?') ? url.slice(url.indexOf('?')+1) : url;
    const tag=new URLSearchParams(query.split('#')[0]).get('utm_campaign');
    if (!tag) continue;
    const value=clean(tag.replace(/\{_([\w]+)\}/g, (m,k)=>params.get(k)||m).replace(/\{campaignid\}/ig,campaign.id));
    if (value && !/[{}<>@]|https?:/i.test(value)) values.add(value);
  }
  return [...values];
}

export async function paidAliases(post,{start,end}) {
  const maps=new Map();
  const shared='campaign.id, campaign.name, campaign.final_url_suffix, campaign.tracking_url_template, campaign.url_custom_parameters';
  const queries=[
    'SELECT '+shared+' FROM campaign',
    'SELECT '+shared+', ad_group.url_custom_parameters, ad_group.final_url_suffix, ad_group.tracking_url_template, ad_group_ad.ad.url_custom_parameters, ad_group_ad.ad.final_urls, ad_group_ad.ad.final_mobile_urls, ad_group_ad.ad.final_url_suffix, ad_group_ad.ad.tracking_url_template FROM ad_group_ad WHERE segments.date BETWEEN \''+start+'\' AND \''+end+'\' AND metrics.impressions > 0'
  ];
  const results=await Promise.allSettled(queries.map(async query=>{
    let pageToken;
    for(let i=0;i<6;i++){
      const report=await post({query,...(pageToken?{pageToken}:{})});
      for(const row of report.results||[]){
        const {id,name}=row.campaign;
        if(!maps.has(id)) maps.set(id,{id,name,tags:new Set()});
        for (const tag of destinationTags(row)) maps.get(id).tags.add(tag);
      }
      pageToken=report.nextPageToken;
      if(!pageToken)return;
    }
    throw Error('Paginação de destinos incompleta.');
  }));
  return {complete:results.every(x=>x.status==='fulfilled'),rows:[...maps.values()].map(x=>({...x,tags:[...x.tags]}))};
}
