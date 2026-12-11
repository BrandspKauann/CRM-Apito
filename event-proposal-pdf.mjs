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
    page.drawText(data.code,{x:44,y:31,size:9,font:regular,color:muted});
    page.drawText(String(doc.getPages().length),{x:540,y:31,size:9,font:regular,color:muted});
    y=718;
  }
  function line(text,size,font,color){
    if(y<74)newPage();
    page.drawText(text,{x:44,y,size,font,color});
    y-=size*1.45;
  }
  function write(value,size=12,font=regular,color=ink){
    for(const paragraph of String(value??'').split(/\n/)){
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
  if(data.date)write(data.date,11,regular,muted);
  if(data.venue)write(data.venue,11,regular,muted);
  y-=15;write('Serviços propostos',16,bold,burgundy);
  write(data.scope);
  y-=14;write('Investimento',14,bold,burgundy);write(money(data.total),23,bold);
  if(data.conditions){y-=8;write('Condições comerciais',14,bold,burgundy);write(data.conditions);}
  if(y<175)newPage();y-=8;write('Válida até '+formatDay(data.validUntil),12,bold);
  y-=8;
  const label='Abrir proposta e responder';
  const width=bold.widthOfTextAtSize(label,12);
  const linkY=y;
  line(label,12,bold,burgundy);
  const ann=doc.context.obj({Type:'Annot',Subtype:'Link',Rect:[44,linkY-2,44+width,linkY+15],Border:[0,0,0],A:{S:'URI',URI:PDFString.of(responseUrl)}});
  page.node.set(PDFName.of('Annots'),doc.context.obj([doc.context.register(ann)]));
  return Buffer.from(await doc.save());
}
