import {PDFDocument, StandardFonts, rgb} from 'pdf-lib';
import {categoryLabels,rateLabels,termLabels} from './public/production-pricing.js';

const wine=rgb(.45,.09,.22),ink=rgb(.16,.13,.15),mute=rgb(.38,.33,.36),tint=rgb(.975,.95,.962);
const paper=rgb(1,1,1),rule=rgb(.9,.87,.89);
const brl=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
const decimal=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:4});
const money=n=>n==null?'-':brl.format(n);
const qty=n=>n==null?'-':decimal.format(n);
const pct=n=>n==null?'-':qty(n)+'%';
const when=d=>d?new Date(d).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'}):'A definir';
const join=parts=>parts.filter(Boolean).join('  /  ');
const amount=(scenario,key)=>scenario[key==='equipment'?'equipmentFee':key];

export async function serviceOrderPdf({code,event,production,totals,issuedAt,actor,version}) {
  const doc=await PDFDocument.create();
  doc.setTitle(code+' | Ordem de serviço - Apito de Mestre');
  doc.setAuthor('Apito de Mestre');
  const regular=await doc.embedFont(StandardFonts.Helvetica);
  const bold=await doc.embedFont(StandardFonts.HelveticaBold);
  const chars=new Set(regular.getCharacterSet());
  const clean=value=>Array.from(String(value??'').normalize('NFC'),c=>chars.has(c.codePointAt(0))?c:' ').join('');
  let page,y;
  function print(value,x,top,size=10,font=regular,color=ink,right=false) {
    const text=clean(value);
    page.drawText(text,{x:right?x-font.widthOfTextAtSize(text,size):x,y:842-top-size,size,font,color});
  }
  function rect(top,height,color) {
    page.drawRectangle({x:35,y:842-top-height,width:525,height,color});
  }
  function start() {
    page=doc.addPage([595,842]);
    page.drawRectangle({x:0,y:770,width:595,height:72,color:wine});
    print('APITO DE MESTRE    /    USO INTERNO',35,16,9,bold,paper);
    print('Ordem de serviço',35,29,22,bold,paper);
    print(code,560,18,16,bold,paper,true);
    print('Versão '+version+'   /   '+when(issuedAt),560,41,9,regular,paper,true);
    rect(796,1,rule);
    print('Confidencial   /   Custos internos de produção',35,805,9,regular,mute);
    y=90;
  }
  function room(h){if(y+h>784)start();}
  function wrap(value,width,size,font) {
    const rows=[];
    for(const paragraph of String(value??'').split(/\r?\n/)){
      let line='';
      for(const word of clean(paragraph).split(/\s+/)){
        const next=line?line+' '+word:word;
        if(next.length<=width && font.widthOfTextAtSize(next,size)<=width){line=next;continue;}
        if(line)rows.push(line);
        line='';
        for(const c of word){
          if(font.widthOfTextAtSize(line+c,size)>width){rows.push(line);line='';}
          line+=c;
        }
      }
      rows.push(line);
    }
    return rows;
  }
  function paragraph(value,size=10,font=regular,color=ink) {
    for(const line of wrap(value,523,size,font)){
      room(size+5);print(line,35,y,size,font,color);y+=size+4;
    }
    y+=3;
  }
  function heading(title,space=25) {
    room(space+28);y+=8;print(title,35,y,13,bold,wine);y+=20;
  }
  // A primeira coluna quebra textos longos. Colunas numéricas ficam alinhadas à direita.
  function table(title,headers,widths,rows) {
    function header(){
      heading(title,48);rect(y,20,tint);
      let x=35;
      headers.forEach((label,i)=>{
        print(label,i?x+widths[i]-5:x+5,y+5,8,bold,wine,i>0);
        x+=widths[i];
      });
      y+=20;
    }
    header();
    for(const row of rows){
      const cells=row.map((v,i)=>wrap(v,widths[i]-10,9,regular));
      let height=Math.max(...cells.map(c=>c.length));
      if(y+Math.min(height*12+9,200)>784){start();header();}
      for(let line=0;line<height;line++){
        if(y+21>784){start();header();}
        let x=35;
        cells.forEach((cell,i)=>{
          if(cell[line])print(cell[line],i?x+widths[i]-5:x+5,y+4,9,regular,ink,i>0);
          x+=widths[i];
        });
        y+=12;
      }
      y+=8;rect(y,0.6,rule);
    }
    y+=6;
  }
  start();
  const {planned,actual}=totals;
  paragraph(event.title,18,bold);
  paragraph(join(['Evento #'+event.id,event.proposal,event.deal,'Emissão por '+actor]),9,regular,mute);
  paragraph(join([event.client,event.company,event.phone,event.email]),11,bold);
  paragraph(join([when(event.startsAt)+(event.endsAt?' até '+when(event.endsAt):''),event.guests?event.guests+' convidados':'',event.venue,event.address]));
  if(event.items?.length)table('Produtos e serviços contratados',['Item','Quantidade','Preço unitário','Total'],[237,72,102,114],
    event.items.map(i=>[i.name+(i.description?'\n'+i.description:''),qty(i.quantity),money(i.unitPrice),
      money(i.total??(i.quantity!=null && i.unitPrice!=null?Number(i.quantity)*Number(i.unitPrice):null))]));
  if(event.adjustment && event.subtotal!=null){
    room(56);
    paragraph('Subtotal '+money(event.subtotal)+'   /   Ajuste comercial '+pct(event.adjustment)+'   /   '+
      money(production.contractedPrice-event.subtotal),10,regular,mute);
  }
  room(37);rect(y,30,wine);print('Valor contratado',43,y+8,11,bold,paper);
  print(money(production.contractedPrice),552,y+6,14,bold,paper,true);y+=35;
  if(event.scope){heading('Escopo aprovado');paragraph(event.scope);}
  if(event.conditions){heading('Condições comerciais');paragraph(event.conditions);}
  if(production.notes){heading('Orientações de produção');paragraph(production.notes);}
  for(const [key,label] of Object.entries(categoryLabels)){
    const lines=[];
    planned.lines.forEach((line,i)=>{
      if(line.category!==key)return;
      const real=actual.lines[i];
      const fee=production.lines[i].feeBase;
      const detail=[line.unitPrice!=null?'Venda unit. '+money(line.unitPrice):'',
        fee?({none:'Sem taxa',equipment:'Base de equipamentos',agency:'Base de agenciamento'})[fee]:''].filter(Boolean).join(' / ');
      lines.push([line.name+(detail?'\n'+detail:''),qty(line.quantity),money(line.unitCost),money(line.total),
        qty(real.quantity),money(real.unitCost),money(real.total)]);
    });
    if(lines.length)table(label,['Item','Qtd. prev.','Unit. prev.','Previsto','Qtd. real','Unit. real','Realizado'],[143,48,70,73,48,70,73],lines);
  }
  table('Taxas e comissões',['Descrição','% previsto','Previsto','% real','Realizado'],[191,65,101,65,103],
    Object.entries(rateLabels).map(([key,label])=>[label,pct(planned.rates[key]),money(amount(planned,key)),
      pct(actual.rates[key]),money(amount(actual,key))]));
  const term=production.term;
  const rows=[['Pessoas na equipe',qty(planned.staffCount),qty(actual.staffCount)],
    ['Custos diretos',money(planned.directCost),money(actual.directCost)],
    ['Custo com comissão de vendas e imposto',money(planned.totalCost),money(actual.totalCost)],
    ['Preço sugerido / '+termLabels[term]+(term==='full'?'':' ('+pct(planned.rates[term])+')'),money(planned.suggestedPrice),money(actual.suggestedPrice)],
    ['Resultado sobre o contratado',money(planned.profit),money(actual.profit)],['Margem',pct(planned.margin),pct(actual.margin)]];
  room(222);
  table('Resultado da produção',['Indicador','Previsto',actual.complete?'Realizado':'Realizado parcial'],[247,139,139],rows);
  if(!actual.complete)paragraph('Os custos reais são parciais. O traço indica valor ainda não informado ou indisponível.',9,regular,mute);
  const pages=doc.getPages();
  pages.forEach((p,i)=>{page=p;print(code+'   /   '+(i+1)+' de '+pages.length,560,805,9,bold,wine,true);});
  return Buffer.from(await doc.save());
}
