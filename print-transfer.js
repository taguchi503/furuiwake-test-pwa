'use strict';
(function(){
const $=id=>document.getElementById(id);
const C=globalThis.SieveCalc;
const PDF_PAGE_W_PT=841.89,PDF_PAGE_H_PT=595.28,PDF_MARGIN_X_PT=22.68,PDF_MARGIN_Y_PT=22.68;
const W=281,H=194,SCALE=8;
const fontFamily='-apple-system,BlinkMacSystemFont,"Hiragino Sans","Yu Gothic","Meiryo","Noto Sans CJK JP",sans-serif';
let preparedPdfBlob=null,preparedPdfFile=null,preparedPdfUrl='',preparedPayload=null;
function decodePrintTransfer(text){
  const bin=atob(text.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(text.length/4)*4,'='));
  const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0));return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
function getPayload(){
  const prefix='#ios-print=';
  const value=location.hash.startsWith(prefix)?location.hash.slice(prefix.length):null;
  const p=value?decodePrintTransfer(value):history.state?.sievePrintPayload;
  if(!p||p.transferVersion!==1||p.appType!=='moriken-sieve-test'||!p.record||p.record.appType!=='moriken-sieve-test'||p.record.dataVersion!==2||!['print','pdf'].includes(p.mode))throw Error('印刷データがありません。アプリからもう一度実行してください。');
  if(value){try{history.replaceState({sievePrintPayload:p},'',location.pathname+location.search);}catch(e){}}
  return p;
}
function page(){
  const canvas=document.createElement('canvas');canvas.width=W*SCALE;canvas.height=H*SCALE;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('PDF用画像を作れません。');
  ctx.scale(SCALE,SCALE);ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);ctx.lineWidth=.22;ctx.strokeStyle='#111';ctx.fillStyle='#111';return {canvas,ctx};
}
function font(ctx,pt,bold=false){ctx.font=`${bold?'700':'400'} ${pt*25.4/72}px ${fontFamily}`;ctx.textBaseline='middle';}
function text(ctx,s,x,y,pt=9,bold=false,align='left'){font(ctx,pt,bold);ctx.textAlign=align;ctx.fillStyle='#111';ctx.fillText(String(s??''),x,y);}
function wrap(ctx,s,w,pt=9,bold=false){
  font(ctx,pt,bold);const lines=[];
  for(const para of String(s??'').replace(/\r\n?/g,'\n').split('\n')){
    let line='';for(const ch of para){if(line&&ctx.measureText(line+ch).width>w){lines.push(line);line=ch;}else line+=ch;}lines.push(line);
  }return lines;
}
function box(ctx,x,y,w,h,fill){if(fill){ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);}ctx.strokeStyle='#111';ctx.strokeRect(x,y,w,h);}
function cell(ctx,x,y,w,h,lines,pt=9,bold=false,align='left',fill=null,lineH=3.9){
  box(ctx,x,y,w,h,fill);const xx=align==='center'?x+w/2:align==='right'?x+w-2:x+2;
  lines.forEach((s,i)=>text(ctx,s,xx,y+h/2+(i-(lines.length-1)/2)*lineH,pt,bold,align));
}
function title(ctx,continued=false){text(ctx,continued?'ふるい分け試験（特記事項 続き）':'ふ る い 分 け 試 験',W/2,4.5,16,true,'center');}
function meta(ctx,sheet,y){
  const meta=[...sheet.querySelectorAll('.print-meta-grid>div')].map(el=>[el.querySelector(':scope > span').textContent,el.querySelector('b').textContent]);
  const half=W/2,labelW=34;
  for(let i=0;i<meta.length;i+=2){
    const pairs=meta.slice(i,i+2).map(([k,v])=>({k:wrap(ctx,k,labelW-4,8.8,true),v:wrap(ctx,v,half-labelW-4,9)}));
    const h=Math.max(8,...pairs.map(p=>Math.max(p.k.length,p.v.length)*3.9+2.4));
    if(y+h>H-80)throw Error('基本情報が長すぎます。標準印刷をお試しください。');
    pairs.forEach((p,j)=>{const x=j*half;cell(ctx,x,y,labelW,h,p.k,8.8,true,'left','#f3f3f3');cell(ctx,x+labelW,y,half-labelW,h,p.v,9);});y+=h;
  }return y;
}
function table(ctx,sheet,y){
  const widths=[23,24,22,20,23,10],rows=[...sheet.querySelectorAll('#printTable tr')];
  for(let i=0;i<rows.length;i++){
    const row=rows[i],heads=i===0,h=heads?11:9;
    let x=0;[...row.cells].forEach((el,j)=>{
      const lines=heads?el.innerHTML.split(/<br\s*\/?>/i).map(t=>t.replace(/<[^>]*>/g,'')):wrap(ctx,el.textContent,widths[j]-3,8.5);
      if(lines.length>2)throw Error('帳票の数値が長すぎます。標準印刷をお試しください。');
      cell(ctx,x,y,widths[j],h,lines,heads?8:8.5,heads,heads||j===0||j>=4?'center':'right',heads?'#f3f3f3':null,3.6);x+=widths[j];
    });y+=h;
  }return y;
}
async function chartImage(svg){
  const clone=svg.cloneNode(true);clone.setAttribute('width','760');clone.setAttribute('height','500');clone.setAttribute('font-family',fontFamily);clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
  const blob=new Blob([new XMLSerializer().serializeToString(clone)],{type:'image/svg+xml;charset=utf-8'}),url=URL.createObjectURL(blob);
  try{return await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(Error('粒度曲線の描画に失敗しました。'));im.src=url;});}finally{URL.revokeObjectURL(url);}
}
function footer(ctx,sheet){text(ctx,sheet.querySelector('.print-footer').textContent,W, H-2.2,8,false,'right');}
function notesBox(ctx,y,lines,continued=false){const h=Math.max(12,lines.length*3.7+4);cell(ctx,0,y,28,h,[continued?'特記事項（続）':'特記事項'],8.6,true,'center','#f3f3f3');cell(ctx,28,y,W-28,h,lines,8.6,false,'left',null,3.7);return y+h;}
async function renderPages(sheet){
  let {canvas,ctx}=page();const pages=[];
  title(ctx);let y=meta(ctx,sheet,10)+4;
  const chart=await chartImage(sheet.querySelector('#printGradationChart'));
  const tableHeight=11+(sheet.querySelectorAll('#printTable tr').length-1)*9;
  const chartH=Math.min(151*500/760,H-y-22);
  if(chartH<58||y+tableHeight>H-20)throw Error('基本情報が長すぎます。標準印刷をお試しください。');
  const end=table(ctx,sheet,y);const chartW=chartH*760/500;
  ctx.drawImage(chart,126+(155-chartW)/2,y,chartW,chartH);
  y=Math.max(end,y+chartH)+3;
  const ref=sheet.querySelector('#printReference').textContent;
  const refLines=ref?wrap(ctx,ref,W-2,7.3):[];
  const refSpace=refLines.length?refLines.length*3.2+2:0;
  const lines=wrap(ctx,sheet.querySelector('[data-print="notes"]').textContent,W-32,8.6);
  let n=Math.max(0,Math.floor((H-6-y-refSpace-4)/3.7));
  if(H-6-y-refSpace>=12){const part=lines.splice(0,n);y=notesBox(ctx,y,part);}
  if(refLines.length){y+=1.5;if(y+refLines.length*3.2>H-5)throw Error('帳票の参考情報が収まりません。標準印刷をお試しください。');refLines.forEach((s,i)=>text(ctx,s,0,y+1.6+i*3.2,7.3));}
  footer(ctx,sheet);pages.push(canvas);
  while(lines.length){({canvas,ctx}=page());title(ctx,true);y=meta(ctx,sheet,10)+4;n=Math.floor((H-6-y-4)/3.7);if(n<1)throw Error('特記事項が収まりません。');notesBox(ctx,y,lines.splice(0,n),true);footer(ctx,sheet);pages.push(canvas);if(pages.length>60)throw Error('帳票が長すぎます。標準印刷をお試しください。');}
  return pages;
}
async function canvasToJpegBlob(canvas){
  if(typeof canvas.toBlob==='function')return new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PDF用画像の生成に失敗しました。')),'image/jpeg',0.95));
  const bin=atob(canvas.toDataURL('image/jpeg',0.95).split(',')[1]);return new Blob([Uint8Array.from(bin,c=>c.charCodeAt(0))],{type:'image/jpeg'});
}
function asciiBytes(text){ return new TextEncoder().encode(text); }
function concatBytes(parts){
  const total=parts.reduce((n,p)=>n+p.length,0), out=new Uint8Array(total);let pos=0;
  parts.forEach(p=>{out.set(p,pos);pos+=p.length;});return out;
}
function buildPdfFromJpegs(images){
  const objects=[];
  const pageIds=[];
  const imageIds=[];
  const contentIds=[];
  let nextId=3;
  images.forEach(()=>{pageIds.push(nextId++);imageIds.push(nextId++);contentIds.push(nextId++);});
  objects[1]=asciiBytes('<< /Type /Catalog /Pages 2 0 R >>');
  objects[2]=asciiBytes(`<< /Type /Pages /Count ${images.length} /Kids [${pageIds.map(id=>`${id} 0 R`).join(' ')}] >>`);
  const maxW=PDF_PAGE_W_PT-PDF_MARGIN_X_PT*2;
  const maxH=PDF_PAGE_H_PT-PDF_MARGIN_Y_PT*2;
  const imgAspect=images[0].width/images[0].height;
  let drawW=maxW,drawH=drawW/imgAspect;
  if(drawH>maxH){drawH=maxH;drawW=drawH*imgAspect;}
  const drawX=(PDF_PAGE_W_PT-drawW)/2;
  const drawY=(PDF_PAGE_H_PT-drawH)/2;
  images.forEach((image,i)=>{
    const jpeg=image.bytes;
    const pageId=pageIds[i], imageId=imageIds[i], contentId=contentIds[i];
    objects[pageId]=asciiBytes(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PDF_PAGE_W_PT.toFixed(2)} ${PDF_PAGE_H_PT.toFixed(2)}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    objects[imageId]=concatBytes([
      asciiBytes(`<< /Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`),
      jpeg,
      asciiBytes('\nendstream')
    ]);
    const stream=`q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm\n/Im${i} Do\nQ\n`;
    const streamBytes=asciiBytes(stream);
    objects[contentId]=concatBytes([
      asciiBytes(`<< /Length ${streamBytes.length} >>\nstream\n`),
      streamBytes,
      asciiBytes('endstream')
    ]);
  });
  const header=concatBytes([asciiBytes('%PDF-1.4\n%'),new Uint8Array([0xE2,0xE3,0xCF,0xD3,0x0A])]);
  const parts=[header], offsets=[0];
  let pos=header.length;
  for(let id=1;id<objects.length;id++){
    offsets[id]=pos;
    const head=asciiBytes(`${id} 0 obj\n`), tail=asciiBytes('\nendobj\n');
    parts.push(head,objects[id],tail);pos+=head.length+objects[id].length+tail.length;
  }
  const xrefPos=pos;
  let xref=`xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for(let id=1;id<objects.length;id++) xref+=String(offsets[id]).padStart(10,'0')+' 00000 n \n';
  xref+=`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  parts.push(asciiBytes(xref));
  return concatBytes(parts);
}
function filename(p){const r=p.record,safe=v=>String(v||'').trim().replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').slice(0,50);return ([safe(r.projectName),safe(r.testNo||r.location)].filter(Boolean).join('_')||'ふるい分け試験')+'.pdf';}
function getUrl(){if(!preparedPdfUrl)preparedPdfUrl=URL.createObjectURL(preparedPdfBlob);return preparedPdfUrl;}
function openPreparedPdf(){if(!preparedPdfBlob)return;const url=getUrl();const opened=window.open(url,'_blank');if(!opened)location.href=url;}
function downloadPreparedPdf(){if(!preparedPdfBlob)return;const a=document.createElement('a');a.href=getUrl();a.download=filename(preparedPayload);a.rel='noopener';document.body.appendChild(a);a.click();a.remove();}
function shareable(){try{return !!(preparedPdfFile&&navigator.share&&navigator.canShare&&navigator.canShare({files:[preparedPdfFile]}));}catch(e){return false;}}
async function shareOrOpenPreparedPdf(){
  if(!preparedPdfBlob)return;
  if(shareable())try{await navigator.share({files:[preparedPdfFile],title:'ふるい分け試験帳票'});return;}catch(e){if(e?.name==='AbortError')return;}
  openPreparedPdf();
}
function ready(blob,p){preparedPdfBlob=blob;preparedPayload=p;preparedPdfFile=typeof File==='function'?new File([blob],filename(p),{type:'application/pdf'}):null;
  const share=shareable();$('pdfShareBtn').textContent=share?'PDFを共有・印刷':'PDFを開く（共有非対応）';
  $('printMessage').textContent=share?'PDFの準備ができました。共有画面の「プリント」または「ファイルに保存」を選択してください。':'PDFの準備ができました。PDFを開くか保存し、ブラウザ・PDF閲覧アプリで印刷してください。';
  ['pdfShareBtn','pdfOpenBtn','pdfSaveBtn'].forEach(id=>$(id).disabled=false);document.body.dataset.pdfReady='1';document.body.dataset.pdfSize=String(blob.size);
}
function back(){if(history.length>1&&document.referrer&&new URL(document.referrer).origin===location.origin)history.back();else location.href='./';}
function fail(e){$('printMessage').textContent=e.message||'PDFの準備に失敗しました。';$('printMessage').classList.add('error');document.body.dataset.pdfReady='0';}
$('pdfShareBtn').addEventListener('click',shareOrOpenPreparedPdf);$('pdfOpenBtn').addEventListener('click',openPreparedPdf);$('pdfSaveBtn').addEventListener('click',downloadPreparedPdf);$('standardPrintBtn').addEventListener('click',()=>window.print());$('backBtn').addEventListener('click',back);
async function init(){
  try{
    const p=getPayload(),r=p.record;
    const result=C.calc(r.totalWeight,r.retained,r.materialType,r.designLimits);
    const sheet=$('printSheet');SievePrint.populate(sheet,r,result);$('standardPrintBtn').disabled=false;
    if(document.fonts?.ready)await document.fonts.ready;
    const pages=await renderPages(sheet);const images=[];
    for(const canvas of pages){const b=await canvasToJpegBlob(canvas);images.push({bytes:new Uint8Array(await b.arrayBuffer()),width:canvas.width,height:canvas.height});canvas.width=1;canvas.height=1;}
    const blob=new Blob([buildPdfFromJpegs(images)],{type:'application/pdf'});if(blob.size<1000)throw Error('PDFの生成に失敗しました。');ready(blob,p);
  }catch(e){console.error(e);fail(e);}
}
init();
})();
