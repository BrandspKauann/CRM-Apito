import {readFile} from 'node:fs/promises';
import {PDFDocument, StandardFonts, rgb, PDFName, PDFString} from 'pdf-lib';

const currency=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
export const money=value=>currency.format(Number(value));
export const formatDay=value=>value ? String(value).slice(0,10).split('-').reverse().join('/') : '';
const burgundy=rgb(.48,.07,.22), ink=rgb(.13,.11,.13), muted=rgb(.40,.37,.39);
export async function proposalPdf(data,responseUrl) {
  const doc=await PDFDocument.create();
  doc.setTitle('Proposta '+data.code+' | Apito de Mestre');
  const [regular,bold,logo]=await Promise.all([doc.embedFont(StandardFonts.Helvetica),doc.embedFont(StandardFonts.HelveticaBold),
    readFile(new URL('./public/favicon.png',import.meta.url)).then(bytes=>doc.embedPng(bytes)).catch(()=>null)]);
  const chars=new Set(regular.getCharacterSet());
  const clean=value=>Array.from(String(value??'').normalize('NFC'),ch=>chars.has(ch.codePointAt(0))?ch:' ').join('');
  let page,y;
  function newPage(){
    page=doc.addPage([595.28,841.89]);
    page.drawRectangle({x:0,y:757,width:596,height:85,color:burgundy});
    if(logo)page.drawImage(logo,{x:44,y:779,width:36,height:36});
    page.drawText('Apito de Mestre',{x:logo?91:44,y:792,size:21,font:bold,color:rgb(1,1,1)});
    page.drawText('PROPOSTA COMERCIAL',{x:logo?92:44,y:775,size:9,font:regular,color:rgb(1,.91,.94)});
    if(data.issuedOn){
      page.drawText(data.code,{x:380,y:795,size:11,font:bold,color:rgb(1,1,1)});
      page.drawText('Emissão em '+formatDay(data.issuedOn),{x:380,y:778,size:10,font:regular,color:rgb(1,.91,.94)});
    }
    page.drawText(data.code,{x:44,y:31,size:9,font:regular,color:muted});
    page.drawText('contato@apitodemestre.com.br   |   (11) 97842-6658',{x:206,y:31,size:9,font:regular,color:muted});
    page.drawText(String(doc.getPages().length),{x:540,y:31,size:9,font:regular,color:muted});
    y=718;
  }
  function line(text,size,font,color){
    if(y<74)newPage();
    page.drawText(text,{x:44,y,size,font,color});
    y-=size*1.45;
  }
  function write(value,size=12,font=regular,color=ink){
    for(const paragraph of String(value??'').replace(/\n{3,}/g,'\n\n').split(/\n/)){
      let buffer='';
      for(const word of clean(paragraph).split(/\s+/)){
        const next=buffer?buffer+' '+word:word;
        if(font.widthOfTextAtSize(next,size)<=500){buffer=next;continue;}
        if(buffer)line(buffer,size,font,color);
        buffer='';
        for(const char of word){
          if(font.widthOfTextAtSize(buffer+char,size)>500){line(buffer,size,font,color);buffer='';}
          buffer+=char;
        }
      }
      line(buffer,size,font,color);
    }
  }
  newPage();
  write(data.title,25,bold);
  write('Preparada para '+data.client+(data.company?' · '+data.company:''),13);
  if(data.email||data.phone)write([data.email,data.phone].filter(Boolean).join(' · '),11,regular,muted);
  if(data.date)write(data.date,11,regular,muted);
  if(data.venue)write(data.venue,11,regular,muted);
  if(data.guests)write(data.guests+' participantes',11,regular,muted);
  y-=15;write('Serviços propostos',16,bold,burgundy);
  if(data.scope)write(data.scope);
  for(const [index,item] of (data.items||[]).entries()){
    if(y<160)newPage();
    y-=10;
    page.drawLine({start:{x:44,y},end:{x:545,y},thickness:0.7,color:rgb(.88,.84,.85)});
    y-=20;
    write(String(index+1).padStart(2,'0')+'   '+item.name,13,bold);
    write(item.quantity.toLocaleString('pt-BR')+' × '+money(item.unitPrice)+'     /     '+money(item.total),11,bold,burgundy);
    if(item.description)write(item.description,10.5,regular,muted);
  }
  if(y<185)newPage();
  if(data.adjustment){
    y-=12;write('Subtotal '+money(data.subtotal)+'   ·   Ajuste comercial '+data.adjustment.toLocaleString('pt-BR')+'%   ·   '+money(data.total-data.subtotal),11,regular,muted);
  }
  y-=14;write('Investimento',14,bold,burgundy);write(money(data.total),23,bold);
  if(data.conditions){y-=8;write('Condições comerciais',14,bold,burgundy);write(data.conditions);}
  if(y<175)newPage();y-=8;write('Válida até '+formatDay(data.validUntil),12,bold);
  y-=8;
  const label=data.items?'Aceitar, pedir ajustes ou recusar':'Abrir proposta e responder';
  const width=bold.widthOfTextAtSize(label,12);
  const linkY=y;
  page.drawRectangle({x:44,y:linkY-10,width:width+34,height:32,color:burgundy});
  page.drawText(label,{x:61,y:linkY,size:12,font:bold,color:rgb(1,1,1)});
  const ann=doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[44,linkY-10,78+width,linkY+22],Border:[0,0,0],A:{S:'URI',URI:PDFString.of(responseUrl)}});
  page.node.set(PDFName.of('Annots'),doc.context.obj([doc.context.register(ann)]));
  return Buffer.from(await doc.save());
}
