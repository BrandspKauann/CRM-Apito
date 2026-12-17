import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {PDFDocument, StandardFonts, rgb, PDFName, PDFString} from 'pdf-lib';
import portfolio from './templates/apito-v9.json' with {type:'json'};

const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
export const money=value=>currency.format(Number(value));
export const formatDay=value=>value ? String(value).slice(0,10).split('-').reverse().join('/') : '';
const red=rgb(196/255,21/255,26/255),black=rgb(.125,.125,.125),gray=rgb(.38,.38,.38);
const paper=rgb(1,1,1),rule=rgb(.86,.86,.86);
const join=parts=>parts.filter(Boolean).join(' · ');

// A parte estável vem diretamente do HTML aprovado. A assinatura e as posições
// são gravadas por scripts/build-v9-portfolio.py, sem navegador no servidor.
let template;
async function loadTemplate(){
  if(template)return template;
  const data=await readFile(new URL('./templates/apito-v9.pdf',import.meta.url));
  if(createHash('sha256').update(data).digest('hex')!==portfolio.sha256)
    throw Error('A base da proposta V9 e suas coordenadas precisam da mesma versão.');
  template=data;
  return data;
}

export async function proposalPdf(data,responseUrl){
  const doc=await PDFDocument.load(await loadTemplate());
  doc.setTitle('Proposta '+data.code+' | Apito de Mestre');
  doc.setAuthor('Apito de Mestre');
  doc.setCreationDate(new Date());
  const normal=await doc.embedFont(StandardFonts.Helvetica);
  const bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const supported=new Set(normal.getCharacterSet());
  const clean=value=>Array.from(String(value??'').normalize('NFC'),c=>supported.has(c.codePointAt(0))?c:' ').join('').trim();
  const pages=doc.getPages(),cover=pages[0];
  const {width,height}=cover.getSize();
  const left=31,right=width-left,bodyWidth=right-left;
  function wrap(value,font,size,max){
    const lines=[];
    for(const paragraph of String(value??'').split(/\r?\n/)){
      let line='';
      for(const word of clean(paragraph).split(/\s+/)){
        const combined=line?line+' '+word:word;
        if(font.widthOfTextAtSize(combined,size)<=max){line=combined;continue;}
        if(line)lines.push(line);
        line='';
        for(const c of word){
          if(font.widthOfTextAtSize(line+c,size)>max){lines.push(line);line='';}
          line+=c;
        }
      }
      if(line)lines.push(line);
    }
    return lines;
  }
  function write(page,text,x,top,size=10,font=normal,color=black,alignRight=false){
    const value=clean(text);
    if(!value)return;
    page.drawText(value,{x:x-(alignRight?font.widthOfTextAtSize(value,size):0),y:height-top-size,font,size,color});
  }
  // Textos extensos seguem por inteiro na seção comercial.
  const additional=[];
  function fact(key,title,value,font=bold,point=10){
    const [x,top,w,h]=portfolio.boxes[key];
    if(!value)value='A confirmar';
    let lines;
    for(;point>=7.5;point-=.5){
      lines=wrap(value,font,point,w);
      if(lines.length*point*1.2<=h)break;
    }
    if(point<7.5){
      additional.push(title+' · '+value);
      point=9;
      lines=['Ver detalhes na página 5'];
    }
    lines.forEach((line,i)=>write(cover,line,x,top+i*point*1.2,point,font));
  }
  const [hx,hy,hw]=portfolio.boxes.header;
  write(cover,'PROPOSTA COMERCIAL',hx+hw,hy,10,bold,black,true);
  write(cover,'Nº '+data.code,hx+hw,hy+13,9.5,normal,black,true);
  if(data.issuedOn)write(cover,'Emissão em '+formatDay(data.issuedOn),hx+hw,hy+26,8.5,normal,gray,true);
  write(cover,'Validade até '+formatDay(data.validUntil),hx+hw,hy+38,8.5,normal,gray,true);
  const first=clean(data.client).split(/\s+/)[0];
  const intro=first&&first.length<35?first+', conheça':'Conheça';
  fact('intro','Apresentação',intro+' a proposta que preparamos para o seu evento. Confira as experiências, os serviços e o investimento.',normal,10);
  fact('client','Cliente',join([data.client,data.company]));
  fact('event','Evento',data.title);
  fact('guests','Participantes',data.guests?.toLocaleString('pt-BR'));
  fact('venue','Local',data.venue);
  fact('date','Data e horário',data.date,normal,9);
  fact('seller','Atendimento','Ana Rosa · Apito de Mestre');

  let page=pages[4],top=50;
  const end=height-150;
  // A última folha contém a assinatura V9. Páginas extras recebem a mesma
  // identidade visual sem replicar arquivos de imagem.
  const lastBackground=await doc.embedPage(page);
  await lastBackground.embed();
  function ensure(space){
    if(top+space<=end)return;
    page=doc.addPage([width,height]);
    page.drawPage(lastBackground);
    top=50;
  }
  function heading(title){
    ensure(58);
    write(page,title,left,top,15,bold);top+=25;
  }
  function paragraph(value,font=normal,size=10,color=black){
    if(!value)return;
    for(const line of wrap(value,font,size,bodyWidth)){
      ensure(size*1.4);
      write(page,line,left,top,size,font,color);
      top+=size*1.4;
    }
    top+=7;
  }
  function row(title,value,emphasis=false){
    ensure(21);
    write(page,title,left,top,10,emphasis?bold:normal);
    write(page,value,right,top,10,bold,emphasis?red:black,true);
    top+=19;
  }

  heading('Soluções para seu evento');
  paragraph(join([data.email,data.phone]),normal,9,gray);
  for(const detail of additional)paragraph(detail);
  paragraph(data.scope);
  for(const [index,item] of (data.items||[]).entries()){
    ensure(60);
    page.drawLine({start:{x:left,y:height-top},end:{x:right,y:height-top},color:rule,thickness:.7});
    top+=8;
    paragraph(String(index+1).padStart(2,'0')+'   '+item.name,bold,11);
    row(item.quantity.toLocaleString('pt-BR')+' × '+money(item.unitPrice),money(item.total),true);
    paragraph(item.description,normal,9.5,gray);
    top+=4;
  }
  ensure(125);
  heading('Investimento e pagamento');
  if(data.adjustment){
    row('Subtotal',money(data.subtotal));
    row('Ajuste comercial ('+data.adjustment.toLocaleString('pt-BR')+'%)',money(data.total-data.subtotal));
  }
  page.drawRectangle({x:left,y:height-top-49,width:bodyWidth,height:49,color:black});
  write(page,'Investimento total',left+13,top+15,11,bold,paper);
  write(page,money(data.total),right-13,top+10,19,bold,paper,true);
  top+=61;
  paragraph(data.conditions);
  ensure(87);
  paragraph('Proposta válida até '+formatDay(data.validUntil)+'.',bold,10);
  const label='Aceitar, pedir ajustes ou recusar',w=bold.widthOfTextAtSize(label,11)+28;
  const bottom=height-top-32;
  page.drawRectangle({x:left,y:bottom,width:w,height:32,color:red});
  write(page,label,left+14,top+9,11,bold,paper);
  const target=doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[left,bottom,left+w,bottom+32],Border:[0,0,0],
    A:{S:'URI',URI:PDFString.of(responseUrl)}});
  // O CRM relê o primeiro link da última página para conferir seu hash.
  const annotations=page.node.Annots()||doc.context.obj([]);
  annotations.insert(0,doc.context.register(target));
  page.node.set(PDFName.of('Annots'),annotations);
  write(page,'O botão abre a proposta para você conferir e registrar sua resposta.',left,top+40,9,normal,gray);
  const [x,y,wPage]=portfolio.boxes.page;
  const all=doc.getPages(),n=all.length;
  all.slice(1).forEach((sheet,i)=>write(sheet,'Proposta '+data.code+'    /    '+String(i+2).padStart(2,'0')+
    ' de '+String(n).padStart(2,'0'),x+wPage,y,8,normal,gray,true));
  return Buffer.from(await doc.save());
}