(function(root,factory){
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  root.SieveCalc=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';

  const CALC_VERSION=2;
  const SIEVES=[37.5,19,4.75,2.36,0.425,0.075];
  const CURVE_SIEVES=[53,37.5,19,4.75,2.36,0.425,0.075];

  const PRESETS={
    'M-40':{
      label:'M-40',
      limits:{37.5:[95,100],19:[60,90],4.75:[30,65],2.36:[20,50],0.425:[10,30],0.075:[2,10]},
      curveAnchors:{53:[100,100]},
      note:'元Excelの設計値を初期値として表示します。工事の設計図書・材料承諾条件を優先してください。'
    },
    'C-40':{
      label:'C-40',
      limits:{37.5:[95,100],19:[50,80],4.75:[15,40],2.36:[5,25]},
      curveAnchors:{53:[100,100]},
      note:'元Excelの設計値を初期値として表示します。工事の設計図書・材料承諾条件を優先してください。'
    },
    'RC-40':{
      label:'RC-40',
      limits:{37.5:[95,100],19:[50,80],4.75:[15,40],2.36:[5,25]},
      curveAnchors:{53:[100,100]},
      note:'元Excelの設計値を初期値として表示します。工事の設計図書・材料承諾条件を優先してください。'
    },
    'LEVEE-B':{
      label:'堤体材（半透水性部材料B・参考）',
      limits:{0.075:[15,50]},
      curveAnchors:{},
      referenceOnly:true,
      note:'河川土工マニュアル 図3.1.2の半透水性部材料Bは「適性範囲参考例」です。本文では0.075mm以下の細粒分を15%以上、一般に50%以下が望ましいとしているため、本アプリでは15～50%を参考初期値にしています。最大寸法10～15cm以下も別途確認し、当該工事の設計図書・特記仕様書を優先してください。'
    },
    'CUSTOM':{
      label:'自由設定',
      limits:{},
      curveAnchors:{},
      note:'各ふるいの設計下限・上限を自由に入力してください。空欄のふるいは判定対象外です。'
    }
  };

  const SPECS=Object.fromEntries(Object.entries(PRESETS).map(([k,v])=>[k,cloneLimits(v.limits)]));

  function cloneLimits(limits){
    const out={};
    if(!limits || typeof limits!=='object') return out;
    for(const s of SIEVES){
      const raw=limits[s]??limits[String(s)];
      if(Array.isArray(raw) && raw.length>=2) out[s]=[raw[0],raw[1]];
    }
    return out;
  }

  function presetLimits(materialType){
    return cloneLimits((PRESETS[materialType]||PRESETS['M-40']).limits);
  }

  function materialLabel(materialType,customName=''){
    if(materialType==='CUSTOM') return String(customName||'').trim()||'自由設定';
    return (PRESETS[materialType]||PRESETS['M-40']).label;
  }

  function finiteNumber(v){
    if(v==='' || v===null || v===undefined) return null;
    const n=Number(v);
    return Number.isFinite(n)?n:null;
  }

  function normalizeDesignLimits(materialType,designLimits){
    const source=(designLimits && typeof designLimits==='object')?designLimits:presetLimits(materialType);
    const limits={};
    const errors=[];
    for(const s of SIEVES){
      const raw=source[s]??source[String(s)];
      if(raw===undefined || raw===null || raw==='') continue;
      let min,max;
      if(Array.isArray(raw)){min=finiteNumber(raw[0]);max=finiteNumber(raw[1]);}
      else if(typeof raw==='object'){min=finiteNumber(raw.min);max=finiteNumber(raw.max);}
      else continue;
      if(min===null && max===null) continue;
      if(min===null || max===null){errors.push(`${s}mm の設計値は下限・上限を両方入力してください。`);continue;}
      if(min<0 || max>100 || min>100 || max<0){errors.push(`${s}mm の設計値は0～100%で入力してください。`);continue;}
      if(min>max){errors.push(`${s}mm の設計下限が上限を超えています。`);continue;}
      limits[s]=[min,max];
    }
    return {limits,errors};
  }

  function calc(totalInput, retainedInput, materialType, designLimits){
    const total=finiteNumber(totalInput);
    const retained={};
    for(const s of SIEVES) retained[s]=finiteNumber(retainedInput?.[s]);
    const design=normalizeDesignLimits(materialType,designLimits);
    const spec=design.limits;
    const rows=[];
    const errors=[...design.errors];

    if(total===null || total<=0){
      return {
        calcVersion:CALC_VERSION,total:null,rows,pan:null,panPercent:null,
        sumRetained:null,complete:false,status:'incomplete',errors:['試料全重量を入力してください。',...errors],curve:[],designLimits:spec
      };
    }

    let cumulative=0;
    let allEntered=true;
    let priorComplete=true;
    let hasNegative=false;
    let judgedCount=0;
    for(const s of SIEVES){
      const r=retained[s];
      if(r===null) allEntered=false;
      if(r!==null && r<0) hasNegative=true;
      const before=cumulative;
      const canCalcPassing=priorComplete && r!==null;
      if(r!==null) cumulative+=r;
      const retainedPct=r===null?null:r/total*100;
      const passingPct=canCalcPassing?100-cumulative/total*100:null;
      const limits=spec[s]||null;
      let judgement='-';
      if(limits && passingPct!==null){
        judgedCount++;
        const eps=1e-9;
        judgement=(passingPct+eps>=limits[0] && passingPct-eps<=limits[1])?'pass':'fail';
      }
      const allowed=limits&&priorComplete?allowedRetention(total,before,limits[0],limits[1]):null;
      rows.push({
        sieve:s,retained:r,retainedPct,cumulativeRetained:canCalcPassing?cumulative:null,
        passingPct,specMin:limits?.[0]??null,specMax:limits?.[1]??null,
        judgement,allowed
      });
      if(r===null) priorComplete=false;
    }

    if(hasNegative) errors.push('残留重量にマイナス値があります。');
    const sumRetained=Object.values(retained).reduce((a,v)=>a+(v===null?0:v),0);
    const pan=allEntered?total-sumRetained:null;
    const panPercent=pan===null?null:pan/total*100;
    if(allEntered && pan< -1e-9) errors.push('各ふるいの残留重量合計が試料全重量を超えています。');

    const complete=allEntered && errors.length===0;
    let status='incomplete';
    if(errors.length) status='error';
    else if(complete){
      if(judgedCount===0) status='no-design';
      else status=rows.some(r=>r.judgement==='fail')?'fail':'pass';
    }

    const curve=[];
    if((PRESETS[materialType]||PRESETS['M-40']).curveAnchors?.[53]) curve.push({sieve:53,passingPct:100});
    for(const row of rows){
      if(row.passingPct!==null) curve.push({sieve:row.sieve,passingPct:row.passingPct});
    }

    return {calcVersion:CALC_VERSION,total,rows,pan,panPercent,sumRetained,complete,status,errors,curve,designLimits:spec,judgedCount};
  }

  function allowedRetention(total,previousCumulative,specMinPassing,specMaxPassing){
    const remaining=Math.max(0,total-previousCumulative);
    const rawMin=total*(1-specMaxPassing/100)-previousCumulative;
    const rawMax=total*(1-specMinPassing/100)-previousCumulative;
    const impossible=rawMax< -1e-9 || rawMin>remaining+1e-9;
    if(impossible) return {min:0,max:0,impossible:true,rawMin,rawMax};
    return {
      min:Math.max(0,Math.min(remaining,rawMin)),
      max:Math.max(0,Math.min(remaining,rawMax)),
      impossible:false,rawMin,rawMax
    };
  }

  function specPoints(materialType,which,designLimits){
    const design=normalizeDesignLimits(materialType,designLimits).limits;
    const points=[];
    const anchors=(PRESETS[materialType]||PRESETS['M-40']).curveAnchors||{};
    for(const [s,lim] of Object.entries(anchors)){
      const idx=which==='min'?0:1;
      points.push({sieve:Number(s),value:Number(lim[idx])});
    }
    for(const s of SIEVES){
      const lim=design[s];
      if(!lim) continue;
      points.push({sieve:s,value:which==='min'?lim[0]:lim[1]});
    }
    const seen=new Map();
    for(const p of points) seen.set(Number(p.sieve),p);
    return [...seen.values()];
  }

  return {CALC_VERSION,SIEVES,CURVE_SIEVES,PRESETS,SPECS,calc,allowedRetention,specPoints,presetLimits,normalizeDesignLimits,materialLabel};
});
