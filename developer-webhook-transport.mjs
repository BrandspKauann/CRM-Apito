import {lookup} from 'node:dns/promises';
import {request} from 'node:https';
import {BlockList,isIPv4} from 'node:net';

const restrictedNetworks=new BlockList();
for (const [address,prefix] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],
  ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4],
]) restrictedNetworks.addSubnet(address,prefix);

export class WebhookDestinationError extends Error {
  constructor(code,message) { super(message); this.code=code; }
}

export function parseWebhookDestination(value) {
  let url;
  try { url=new URL(value); }
  catch { throw new WebhookDestinationError('invalid_destination','Informe uma URL HTTPS válida.'); }
  if (url.protocol!=='https:' || url.port || url.username || url.password || url.hash ||
      url.hostname.startsWith('[') || !url.hostname.includes('.') || url.href.length>2048) {
    throw new WebhookDestinationError('invalid_destination','Use HTTPS na porta 443 com um destino público IPv4, sem credenciais na URL.');
  }
  return url;
}

export async function resolveWebhookDestination(value,{lookupAddress=lookup}={}) {
  const url=parseWebhookDestination(value);
  const addresses=await (isIPv4(url.hostname) ? Promise.resolve([{address:url.hostname}])
    : lookupAddress(url.hostname,{family:4,all:true})).catch(()=>{
    throw new WebhookDestinationError('unresolved_destination','O destino não tem um endereço IPv4 público resolvível.');
  });
  if (!addresses.length || addresses.some(({address})=>!isIPv4(address) || restrictedNetworks.check(address))) {
    throw new WebhookDestinationError('non_public_destination','O destino precisa resolver somente para endereços IPv4 públicos.');
  }
  return {url,address:addresses[0].address};
}

export async function postWebhook(destination,raw,{signature,timestamp,deliveryId,event,authorization}) {
  const {url,address}=await resolveWebhookDestination(destination);
  const headers={
    'Content-Type':'application/json',
    'Content-Length':Buffer.byteLength(raw),
    'User-Agent':'CRM-Apito-Webhooks/1.0',
    'X-Apito-Signature':signature,
    'X-Apito-Timestamp':timestamp,
    'X-Apito-Delivery-Id':deliveryId,
    'X-Apito-Event':event,
  };
  if (authorization) headers.Authorization='Bearer '+authorization;
  return new Promise((resolve,reject)=>{
    const req=request(url,{
      method:'POST',headers,agent:false,family:4,
      signal:AbortSignal.timeout(10000),
      // Pin the validated address while retaining hostname-based TLS verification.
      lookup:(_hostname,options,callback)=>options?.all
        ? callback(null,[{address,family:4}]) : callback(null,address,4),
    },response=>{
      resolve(response.statusCode);
      response.destroy();
    });
    req.on('error',reject);
    req.end(raw);
  });
}
