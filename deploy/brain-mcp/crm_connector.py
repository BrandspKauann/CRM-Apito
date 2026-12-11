"""Restricted CRM adapter. Credentials remain on the broker host."""
import hashlib
import json
import shlex
import sys
import uuid
from pathlib import Path
from urllib import request, parse, error

CONFIG = Path('/var/lib/vps-mcp/broker/crm.json')
BASE = 'https://crm-apito.vercel.app/api/v1/'
WRITE = {'contacts','companies','opportunities','tasks','leads','whatsapp'}
READ = WRITE | {'pipelines','stages'}


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def call(params, config, operation=None):
    resource = params['resource']
    idx = params.get('record_id')
    if resource not in READ or (idx is not None and (type(idx) is not int or not 0 < idx <= 2147483647)):
        raise ValueError('Recurso ou identificador inválido')
    url = BASE + resource + (str('/%d' % idx) if idx else '')
    headers = {'Authorization':'Bearer ' + config['key'], 'Accept':'application/json'}
    body = None
    method = 'GET'
    if operation:
        if resource not in WRITE or (resource == 'leads' and idx) or (resource == 'whatsapp' and not idx):
            raise ValueError('Operação indisponível')
        method = 'PATCH' if idx and resource != 'whatsapp' else 'POST'
        headers.update({'Idempotency-Key':operation, 'Content-Type':'application/json'})
        body = json.dumps(params['data']).encode()
    else:
        options = params.get('options') or {}
        if not isinstance(options, dict) or set(options)-{'limit','cursor','q','pipeline_id','stage','company_id','contact_id','status','opportunity_id'}:
            raise ValueError('Filtro inválido')
        options = dict(options)
        options['limit'] = min(20,max(1,int(options.get('limit',10))))
        url += '?' + parse.urlencode(options)
    try:
        req = request.Request(url, data=body, headers=headers, method=method)
        with request.build_opener(NoRedirect).open(req,timeout=30) as resp:
            data = json.load(resp)
        if len(json.dumps(data,ensure_ascii=False).encode()) > 800000:
            raise ValueError('Reduza o limite da página')
        return data
    except error.HTTPError as exc:
        raise ValueError('CRM HTTP %d. Confira o ID, os campos e as permissões.' % exc.code) from None
    except (OSError, error.URLError):
        raise ValueError('CRM temporariamente indisponível. Confira o resultado antes de repetir.') from None


def dispatch(broker, actor, action, params):
    config = json.loads(CONFIG.read_text())
    if hashlib.sha256(actor.encode()).hexdigest() != config['actor']:
        raise ValueError('Identidade sem permissão para a API do CRM')
    resource = params.get('resource')
    if resource not in READ:
        raise ValueError('Recurso não autorizado')
    broker.audit(actor,action,resource=resource)
    if action == 'crm_read':
        return call(params,config)
    idx = params.get('record_id')
    data = params.get('data')
    if resource not in WRITE or (idx is not None and (type(idx) is not int or not 0 < idx <= 2147483647)):
        raise ValueError('Operação inválida')
    if not isinstance(data,dict) or not data or (resource=='leads' and idx):
        raise ValueError('Dados inválidos')
    target = ''
    if resource == 'whatsapp':
        if not idx or set(data)!={'text'} or not isinstance(data['text'],str) or not 0<len(data['text'].strip())<=4000:
            raise ValueError('Informe a conversa e o texto')
        chat = call({'resource':resource,'record_id':idx,'options':{'limit':1}},config)['conversation']
        if not chat['can_send']:
            raise ValueError('Conversa indisponível para envio')
        target = ' Destino: ' + json.dumps([chat['name'],chat['phone']])[:350]
    payload = json.dumps({'resource':resource,'record_id':idx,'data':data},ensure_ascii=False,allow_nan=False)
    # Only a fixed executable receives the reviewed payload, as one quoted literal.
    script = '/usr/bin/python3 -I /opt/vps-mcp/crm_connector.py '+shlex.quote(payload)+' '+str(uuid.uuid4())
    return broker.propose(actor,{'description':'CRM Apito: '+resource+' '+str(idx or 'criar')+target,
        'script':script,'cwd':'/opt/vps-mcp','run_as':'root'})


if __name__ == '__main__':
    try:
        result = call(json.loads(sys.argv[1]),json.loads(CONFIG.read_text()),str(uuid.UUID(sys.argv[2])))
        print(json.dumps({'id':result.get('id'),'status':result.get('status','registrado')}))
    except ValueError as exc:
        sys.exit(str(exc))
