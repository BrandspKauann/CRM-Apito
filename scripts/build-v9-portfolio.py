"""Gera a base V9 para o CRM sem levar Chromium ao ambiente serverless.

Rodar localmente com Playwright após alteração do modelo ou das fotos oficiais.
Não lê dados de propostas, não permite tráfego de rede.
"""
import hashlib
import json
from pathlib import Path
import re
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
source = root / 'deploy' / 'apitinho'
template = (source / 'v9.html').read_text(encoding='utf8')
assets = json.loads((source / 'v9-assets.json').read_text(encoding='utf8'))
for key, image in assets.items():
    if not image.startswith('data:image/jpeg;base64,'):
        raise ValueError(key)
    template = template.replace('{{' + key + '}}', image)

# Os campos variáveis serão sobrepostos como texto selecionável pelo servidor.
template = re.sub(r'<div style="text-align:right"><b>PROPOSTA COMERCIAL</b>.*?</div>',
                  '<div data-field="header" style="width:430px;height:95px"></div>', template)
template = template.replace('<p>{{intro}}</p>', '<p data-field="intro" style="height:76px"></p>')
template = template.replace('{{facts}}', ''.join(
    f'<div class="fact"><small>{title}</small><div data-field="{field}" style="height:54px"></div></div>'
    for field, title in [('client','Cliente'), ('event','Evento'), ('guests','Participantes'),
                         ('venue','Local e endereço'), ('date','Data e horário'), ('seller','Atendimento')]))
template = template.replace('{{service}}', 'Apito de Mestre')
template = template.replace('Proposta {{id}}', 'Proposta comercial')
template = re.sub(r'<span>Proposta comercial &nbsp; / &nbsp; \d+ de 05</span>',
                  '<span data-field="page" style="width:510px;height:19px"></span>', template)
template = re.sub(r'<section id="solucoes">.*?<footer>',
                  '<section id="solucoes" style="flex:1;border:none"></section><footer>', template, flags=re.S)
if '{{' in template:
    raise ValueError('Há campos variáveis fora das áreas reservadas')

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 794, 'height': 1123}, offline=True)
    page.route('**/*', lambda route: route.abort())
    page.emulate_media(media='print')
    page.set_content(template)
    boxes = page.evaluate("""() => {
      const result={};
      for (const field of document.querySelectorAll('[data-field]')){
        const parent=field.closest('.sheet').getBoundingClientRect(), box=field.getBoundingClientRect();
        if(parent.height>1122)throw Error('Conteúdo maior que uma página');
        result[field.dataset.field]=[box.left,box.top-parent.top,box.width,box.height].map(v=>Math.round(v*75)/100);
      }
      if([...document.images].some(img=>!img.naturalWidth))throw Error('Imagem ausente');
      return result
    }""")
    pdf = page.pdf(print_background=True, prefer_css_page_size=True, tagged=False)
    browser.close()
if len(pdf)>1_750_000 or len(re.findall(rb'/Type\s*/Page\b',pdf))!=5:
    raise ValueError('Confira a paginação ou o tamanho do portfólio V9')
base = root / 'templates'
base.mkdir(exist_ok=True)
(base / 'apito-v9.pdf').write_bytes(pdf)
(base / 'apito-v9.json').write_text(json.dumps({'sha256': hashlib.sha256(pdf).hexdigest(), 'boxes':boxes},
                                               ensure_ascii=False,indent=2)+'\n',encoding='utf8')
print('Portfólio V9 sem dados comerciais, cinco páginas,',len(pdf),'bytes')
