'use strict';
(function(){
const C=globalThis.SieveCalc;
function fmtGram(v){if(v===null||!Number.isFinite(Number(v)))return'--';const n=Number(v);return Math.abs(n-Math.round(n))<1e-9?String(Math.round(n)):n.toFixed(1);}
function formatSieve(v){return Number(v)>=1?String(Number(v)):String(v);}
function statusLabel(s){return s==='pass'?'設計内':s==='fail'?'設計外':s==='error'?'入力エラー':s==='no-design'?'設計値未設定':'未判定';}
function formatDateJP(v){if(!v)return'';const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?`${m[1]} 年 ${Number(m[2])} 月 ${Number(m[3])} 日`:String(v);}
function populate(sheet,state,result){
  const values={...state,materialType:C.materialLabel(state.materialType,state.customMaterialName||''),testDateJP:formatDateJP(state.testDate),overall:statusLabel(result.status),calcVersion:C.CALC_VERSION};
  sheet.querySelectorAll('[data-print]').forEach(el=>{const v=values[el.dataset.print];el.textContent=v??'';});
  const tbody=sheet.querySelector('#printTable').querySelector('tbody');tbody.innerHTML='';
  for(const r of result.rows){
    const tr=document.createElement('tr');
    tr.innerHTML=`<td>${formatSieve(r.sieve)}</td><td>${r.retained===null?'':fmtGram(r.retained)}</td><td>${r.retainedPct===null?'':r.retainedPct.toFixed(1)}</td><td>${r.passingPct===null?'':r.passingPct.toFixed(1)}</td><td>${r.specMin===null?'―':`${r.specMin}～${r.specMax}`}</td><td>${r.judgement==='pass'?'○':r.judgement==='fail'?'×':'―'}</td>`;
    tbody.appendChild(tr);
  }
  const pan=document.createElement('tr');pan.innerHTML=`<td>0.075未満</td><td>${result.pan===null?'':fmtGram(result.pan)}</td><td>${result.panPercent===null?'':result.panPercent.toFixed(1)}</td><td>0.0</td><td>―</td><td>―</td>`;tbody.appendChild(pan);
  const ref=sheet.querySelector('#printReference');
  if(ref){
    ref.textContent=state.materialType==='LEVEE-B'?'参考：河川土工マニュアル 図3.1.2（堤体材料の適性範囲参考例）。細粒分0.075mm以下は15%以上、一般に50%以下が望ましい。最大寸法10～15cm以下は別途確認。工事の設計図書を優先。':'';
  }
  drawGradationChart(sheet.querySelector('#printGradationChart'),result,state.materialType,state.designLimits,true);
}

function drawGradationChart(svg,result,materialType,designLimits,printMode){
  const W=760,H=500,L=75,R=24,T=36,B=70,plotW=W-L-R,plotH=H-T-B;
  const xmin=Math.log10(0.075),xmax=Math.log10(53);
  const xOf=(x)=>L+(Math.log10(x)-xmin)/(xmax-xmin)*plotW;
  const yOf=(y)=>T+(100-y)/100*plotH;
  const xTicks=[0.075,0.425,2.36,4.75,19,37.5,53];
  const ink=printMode?'#000':'#18324a',grid=printMode?'#c6c6c6':'#dce5ed';
  let out=`<rect x="0" y="0" width="${W}" height="${H}" fill="white"/>`;
  for(let y=0;y<=100;y+=10){const py=yOf(y);out+=`<line x1="${L}" y1="${py}" x2="${L+plotW}" y2="${py}" stroke="${grid}" stroke-width="${y%20===0?1.1:.7}"/>`;out+=`<text x="${L-10}" y="${py+4}" text-anchor="end" font-size="12" fill="${ink}">${y}</text>`;}
  for(const x of xTicks){const px=xOf(x);out+=`<line x1="${px}" y1="${T}" x2="${px}" y2="${T+plotH}" stroke="${grid}" stroke-width="1"/>`;out+=`<text x="${px}" y="${T+plotH+23}" text-anchor="middle" font-size="12" fill="${ink}">${formatSieve(x)}</text>`;}
  out+=`<rect x="${L}" y="${T}" width="${plotW}" height="${plotH}" fill="none" stroke="${ink}" stroke-width="1.4"/>`;
  out+=`<text x="${L+plotW/2}" y="${H-14}" text-anchor="middle" font-size="13" font-weight="700" fill="${ink}">ふるい目 [mm]（対数目盛）</text>`;
  out+=`<text transform="translate(18 ${T+plotH/2}) rotate(-90)" text-anchor="middle" font-size="13" font-weight="700" fill="${ink}">通過率 [%]</text>`;

  const lower=C.specPoints(materialType,'min',designLimits).sort((a,b)=>a.sieve-b.sieve);
  const upper=C.specPoints(materialType,'max',designLimits).sort((a,b)=>a.sieve-b.sieve);
  out+=pathOrPoint(lower.map(p=>({x:p.sieve,y:p.value})),xOf,yOf,printMode?'#555':'#c86b16',2,printMode?'5 4':'7 5');
  out+=pathOrPoint(upper.map(p=>({x:p.sieve,y:p.value})),xOf,yOf,printMode?'#000':'#b42318',2,printMode?'2 3':'4 4');

  const actual=result.curve.filter(p=>Number.isFinite(p.passingPct)).map(p=>({x:p.sieve,y:p.passingPct})).sort((a,b)=>a.x-b.x);
  if(actual.length>1) out+=pathFor(actual,xOf,yOf,printMode?'#000':'#0b5cab',3,'');
  actual.forEach(p=>{out+=`<circle cx="${xOf(p.x)}" cy="${yOf(Math.max(0,Math.min(100,p.y)))}" r="4.4" fill="${printMode?'#000':'#0a7f82'}" stroke="white" stroke-width="1.5"/>`;});
  if(actual.length<=1) out+=`<text x="${L+plotW/2}" y="${T+plotH/2}" text-anchor="middle" font-size="16" fill="#7a8a98">残留重量を入力すると粒度曲線を表示します</text>`;
  svg.innerHTML=out;
}

function pathFor(points,xOf,yOf,color,width,dash){
  if(points.length<2)return'';
  const d=points.map((p,i)=>`${i?'L':'M'} ${xOf(p.x)} ${yOf(Math.max(0,Math.min(100,p.y)))}`).join(' ');
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" ${dash?`stroke-dasharray="${dash}"`:''} stroke-linejoin="round" stroke-linecap="round"/>`;
}
function pathOrPoint(points,xOf,yOf,color,width,dash){
  if(points.length>=2) return pathFor(points,xOf,yOf,color,width,dash);
  if(points.length===1){const p=points[0];return `<circle cx="${xOf(p.x)}" cy="${yOf(Math.max(0,Math.min(100,p.y)))}" r="4" fill="white" stroke="${color}" stroke-width="${width}"/>`;}
  return '';
}


globalThis.SievePrint={populate,drawGradationChart};
})();
