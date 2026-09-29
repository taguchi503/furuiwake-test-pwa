'use strict';

const APP_TYPE='moriken-sieve-test';
const APP_VERSION='0.1.0';
const DATA_VERSION=2;
const STORAGE_KEY='moriken_sieve_draft_v1';
const SAVED_KEY='moriken_sieve_saved_v1';
const TRASH_KEY='moriken_sieve_trash_v1';
const MIGRATION_BACKUP_KEY='moriken_sieve_migration_backup_v1';
const C=globalThis.SieveCalc;

const $=(id)=>document.getElementById(id);
const topFields=['projectName','testNo','location','samplingPlace','testDate','siteManager','operatorName','totalWeight','notes'];
let state=makeBlankState();
let historyMode='saved';
let toastTimer;
let waitingWorker=null;
let swRegistration=null;

function newId(){return crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random().toString(16).slice(2)}`;}
function nowIso(){return new Date().toISOString();}
function today(){return new Date().toISOString().slice(0,10);}

function makeBlankState(seed={}){
  const retained={}; C.SIEVES.forEach(s=>retained[s]='');
  const allowedTypes=['M-40','C-40','RC-40','LEVEE-B','CUSTOM'];
  const materialType=allowedTypes.includes(seed.materialType)?seed.materialType:'M-40';
  const designLimits=(seed.designLimits && typeof seed.designLimits==='object')?structuredCloneSafe(seed.designLimits):C.presetLimits(materialType);
  return {
    appType:APP_TYPE,
    dataVersion:DATA_VERSION,
    calcVersion:C.CALC_VERSION,
    appVersion:APP_VERSION,
    id:newId(),
    projectName:seed.projectName||'',
    testNo:seed.testNo||'',
    location:seed.location||'',
    samplingPlace:seed.samplingPlace||'',
    testDate:seed.testDate||today(),
    materialType,
    customMaterialName:seed.customMaterialName||'',
    designLimits,
    siteManager:seed.siteManager||'',
    operatorName:seed.operatorName||'',
    totalWeight:seed.totalWeight??'',
    retained:{...retained,...(seed.retained||{})},
    notes:seed.notes||'',
    createdAt:seed.createdAt||nowIso(),
    updatedAt:seed.updatedAt||nowIso()
  };
}

function makeNextState(prev){
  return makeBlankState({
    projectName:prev.projectName,
    samplingPlace:prev.samplingPlace,
    materialType:prev.materialType,
    customMaterialName:prev.customMaterialName,
    designLimits:structuredCloneSafe(prev.designLimits||{}),
    siteManager:prev.siteManager,
    operatorName:prev.operatorName,
    testDate:today()
  });
}

function normalizeState(obj,{copyLegacy=false}={}){
  if(!obj || typeof obj!=='object') throw new Error('データ形式が不正です。');
  if(obj.appType && obj.appType!==APP_TYPE) throw new Error('別のアプリのデータです。');
  const incomingVersion=Number(obj.dataVersion||1);
  if(!Number.isFinite(incomingVersion) || incomingVersion<1) throw new Error('dataVersion が不正です。');
  if(incomingVersion>DATA_VERSION) throw new Error(`このデータは新しい形式（v${incomingVersion}）です。アプリを最新版へ更新してください。`);
  const allowedTypes=['M-40','C-40','RC-40','LEVEE-B','CUSTOM'];
  const materialType=allowedTypes.includes(obj.materialType)?obj.materialType:'M-40';
  const base=makeBlankState({materialType});
  const retained={...base.retained};
  for(const s of C.SIEVES){
    if(obj.retained && Object.prototype.hasOwnProperty.call(obj.retained,s)) retained[s]=obj.retained[s];
    else if(obj.retained && Object.prototype.hasOwnProperty.call(obj.retained,String(s))) retained[s]=obj.retained[String(s)];
  }
  const migratedDesign=(obj.designLimits && typeof obj.designLimits==='object')?structuredCloneSafe(obj.designLimits):C.presetLimits(materialType);
  const out={
    ...base,
    ...obj,
    appType:APP_TYPE,
    dataVersion:DATA_VERSION,
    sourceDataVersion:incomingVersion,
    calcVersion:Number(obj.calcVersion||1),
    appVersion:obj.appVersion||APP_VERSION,
    materialType,
    customMaterialName:String(obj.customMaterialName||''),
    designLimits:migratedDesign,
    retained
  };
  if(copyLegacy && incomingVersion<DATA_VERSION){
    out.sourceId=obj.id||'';
    out.id=newId();
    out.createdAt=nowIso();
    out.updatedAt=nowIso();
    out.migratedFromDataVersion=incomingVersion;
  }
  return out;
}

function readTopFields(){
  topFields.forEach(k=>{if($(k)) state[k]=$(k).value;});
}

function readRetainedInputs(){
  C.SIEVES.forEach(s=>{
    const el=$(`retained-${keyOf(s)}`);
    if(el) state.retained[s]=el.value;
  });
}

function applyState(){
  topFields.forEach(k=>{if($(k)) $(k).value=state[k]??'';});
  $('materialType').value=state.materialType;
  $('customMaterialName').value=state.customMaterialName||'';
  renderDesignRows();
  renderSieveRows();
  updateAll(false);
}

function renderDesignRows(){
  const preset=C.PRESETS[state.materialType]||C.PRESETS['M-40'];
  $('designSourceNote').textContent=preset.note||'';
  $('customMaterialLabel').classList.toggle('hidden',state.materialType!=='CUSTOM');
  $('leveeReferenceNote').classList.toggle('hidden',state.materialType!=='LEVEE-B');
  $('resetDesignBtn').textContent=state.materialType==='CUSTOM'?'設計値をクリア':'プリセットに戻す';
  const root=$('designRows'); root.innerHTML='';
  for(const sieve of C.SIEVES){
    const raw=state.designLimits?.[sieve]??state.designLimits?.[String(sieve)]??['',''];
    const min=Array.isArray(raw)?raw[0]:(raw?.min??'');
    const max=Array.isArray(raw)?raw[1]:(raw?.max??'');
    const tr=document.createElement('tr');
    tr.innerHTML=`<td>${formatSieve(sieve)}</td><td><input class="design-value-input" data-side="min" type="number" inputmode="decimal" min="0" max="100" step="0.1" value="${escapeAttr(min??'')}" aria-label="${formatSieve(sieve)}mm 設計下限"></td><td><input class="design-value-input" data-side="max" type="number" inputmode="decimal" min="0" max="100" step="0.1" value="${escapeAttr(max??'')}" aria-label="${formatSieve(sieve)}mm 設計上限"></td><td class="design-target">${String(min??'')!==''&&String(max??'')!==''?'対象':'―'}</td>`;
    const inputs=tr.querySelectorAll('input');
    inputs.forEach(input=>input.addEventListener('input',()=>{
      const a=inputs[0].value,b=inputs[1].value;
      if(a===''&&b==='') delete state.designLimits[sieve]; else state.designLimits[sieve]=[a,b];
      tr.querySelector('.design-target').textContent=(a!==''&&b!=='')?'対象':'―';
      updateAll();
    }));
    root.appendChild(tr);
  }
}

function materialDisplay(s=state){return C.materialLabel(s.materialType,s.customMaterialName||'');}

function onMaterialChange(){
  state.materialType=$('materialType').value;
  state.designLimits=state.materialType==='CUSTOM'?{}:C.presetLimits(state.materialType);
  renderDesignRows();
  updateAll();
}

function resetDesignValues(){
  if(state.materialType==='CUSTOM'){
    if(!confirm('自由設定の設計値をすべて空欄にしますか？')) return;
    state.designLimits={};
  }else{
    state.designLimits=C.presetLimits(state.materialType);
  }
  renderDesignRows();
  updateAll();
  showToast(state.materialType==='CUSTOM'?'設計値をクリアしました':'プリセットの設計値に戻しました');
}

function renderSieveRows(){
  const root=$('sieveRows'); root.innerHTML='';
  for(const s of C.SIEVES){
    const row=document.createElement('div'); row.className='sieve-grid sieve-row'; row.dataset.sieve=String(s);
    row.innerHTML=`
      <span>${formatSieve(s)}</span>
      <input id="retained-${keyOf(s)}" type="number" inputmode="decimal" min="0" step="0.1" value="${escapeAttr(state.retained[s]??'')}" aria-label="${formatSieve(s)}mm ふるい残留重量">
      <span class="retained-pct">--</span>
      <span class="passing-pct">--</span>
      <span class="spec-value">--</span>
      <span class="judgement">--</span>
      <span class="allowed-value">--</span>`;
    row.querySelector('input').addEventListener('input',()=>{state.retained[s]=row.querySelector('input').value;updateAll();});
    root.appendChild(row);
  }
}

function updateAll(autosave=true){
  readTopFields(); readRetainedInputs();
  state.customMaterialName=$('customMaterialName').value;
  state.dataVersion=DATA_VERSION; state.calcVersion=C.CALC_VERSION; state.appVersion=APP_VERSION; state.updatedAt=nowIso();
  const result=C.calc(state.totalWeight,state.retained,state.materialType,state.designLimits);

  document.querySelectorAll('.sieve-row').forEach(row=>{
    row.querySelector('.retained-pct').textContent='--';
    row.querySelector('.passing-pct').textContent='--';
    row.querySelector('.spec-value').textContent='--';
    const j=row.querySelector('.judgement');j.textContent='--';j.className='judgement';
    row.querySelector('.allowed-value').textContent='--';
    row.classList.remove('invalid');
  });

  for(const r of result.rows){
    const row=document.querySelector(`.sieve-row[data-sieve="${r.sieve}"]`); if(!row) continue;
    row.querySelector('.retained-pct').textContent=fmtPct(r.retainedPct);
    row.querySelector('.passing-pct').textContent=fmtPct(r.passingPct);
    row.querySelector('.spec-value').textContent=r.specMin===null?'―':`${fmt1(r.specMin)}～${fmt1(r.specMax)}`;
    const j=row.querySelector('.judgement');
    j.className='judgement';
    if(r.judgement==='pass'){j.textContent='○';j.classList.add('pass');}
    else if(r.judgement==='fail'){j.textContent='×';j.classList.add('fail');}
    else j.textContent='―';
    row.querySelector('.allowed-value').textContent=formatAllowed(r.allowed);
    row.classList.toggle('invalid',r.judgement==='fail');
  }

  $('panWeight').textContent=result.pan===null?'--':`${fmtGram(result.pan)}`;
  $('panPercent').textContent=fmtPct(result.panPercent);
  $('materialChip').textContent=materialDisplay();
  updateOverall(result);
  updateWarnings(result);
  renderSpecTable();
  drawGradationChart($('gradationChart'),result,state.materialType,state.designLimits,false);
  syncPrintView(result);
  if(autosave) saveDraft();
  return result;
}

function updateOverall(result){
  const b=$('overallBadge'); b.className='result-badge';
  if(result.status==='pass'){b.textContent='設計内';b.classList.add('pass');}
  else if(result.status==='fail'){b.textContent='設計外';b.classList.add('fail');}
  else if(result.status==='error'){b.textContent='入力エラー';b.classList.add('error');}
  else if(result.status==='no-design'){b.textContent='設計値未設定';b.classList.add('pending');}
  else {b.textContent='未判定';b.classList.add('pending');}
}

function updateWarnings(result){
  const w=$('inputWarning');
  const msgs=[...result.errors];
  if(result.total!==null && result.total>0 && result.sumRetained!==null && result.sumRetained>result.total){
    msgs.push(`残留重量合計 ${fmtGram(result.sumRetained)} g ＞ 試料全重量 ${fmtGram(result.total)} g`);
  }
  if(msgs.length){w.textContent=[...new Set(msgs)].join(' ');w.classList.remove('hidden');}
  else w.classList.add('hidden');
}

function renderSpecTable(){
  const design=C.normalizeDesignLimits(state.materialType,state.designLimits).limits;
  let html='<table><thead><tr><th>ふるい目 mm</th><th>設計通過率 %</th></tr></thead><tbody>';
  for(const s of C.SIEVES){const lim=design[s];html+=`<tr><td>${formatSieve(s)}</td><td>${lim?`${lim[0]}～${lim[1]}`:'―'}</td></tr>`;}
  html+='</tbody></table>';
  $('specTable').innerHTML=html;
}

function saveDraft(){
  try{
    localStorage.setItem(STORAGE_KEY,JSON.stringify(state));
    setDraftBadge('自動保存済','saved');
    return true;
  }catch(e){
    setDraftBadge('自動保存失敗','error');
    return false;
  }
}

function saveCurrent(showMessage=true){
  const result=updateAll(false);
  const read=readArrayKey(SAVED_KEY);
  if(!read.ok){alert('保存データ領域を正常に読み取れないため、上書きを中止しました。既存データは変更していません。PC用データ出力で現在データを退避してください。');return false;}
  const rec=structuredCloneSafe(state);
  rec.updatedAt=nowIso(); rec.appVersion=APP_VERSION; rec.dataVersion=DATA_VERSION; rec.calcVersion=C.CALC_VERSION;
  const list=read.data;
  const i=list.findIndex(x=>x.id===rec.id);
  if(i>=0) list[i]=rec; else list.unshift(rec);
  if(!safeWriteArray(SAVED_KEY,list,'端末保存')) return false;
  state=rec;
  if(!saveDraft()){
    alert('保存履歴には保存できましたが、作業中データの保存に失敗しました。PC用データ出力も行ってください。');
  }
  if(showMessage) showToast(result.status==='incomplete'?'未判定の状態で端末に保存しました':'端末に保存しました');
  return true;
}

function saveAndNext(){
  const result=updateAll(false);
  if(result.status==='error'){alert('入力エラーがあります。重量を確認してから保存してください。');return;}
  if(result.status==='incomplete' && !confirm('未入力項目があり、総合判定は未判定です。この状態で保存して次の試験へ進みますか？')) return;
  const prev=structuredCloneSafe(state);
  if(!saveCurrent(false)) return;
  state=makeNextState(prev);
  applyState();
  if(!saveDraft()) alert('次の試験の下書き保存に失敗しました。');
  showToast('保存して次の試験を開始しました');
}

function startNew(){
  if(!confirm('現在の入力画面を新規状態にしますか？ 保存データ一覧は削除されません。')) return;
  state=makeBlankState(); applyState();
  if(!saveDraft()) alert('新規下書きの保存に失敗しました。');
  showToast('新規試験を開始しました');
}

function readArrayKey(key){
  const raw=localStorage.getItem(key);
  if(raw===null) return {ok:true,data:[]};
  try{const data=JSON.parse(raw);if(!Array.isArray(data))throw new Error('array required');return {ok:true,data};}
  catch(e){return {ok:false,data:[],error:e};}
}

function safeWriteArray(key,data,label){
  try{localStorage.setItem(key,JSON.stringify(data));return true;}
  catch(e){alert(`${label}に失敗しました。既存データは削除していません。PC用データ出力で退避してください。`);return false;}
}

function backupLegacyRaw(raw,sourceLabel){
  try{
    const read=readArrayKey(MIGRATION_BACKUP_KEY);
    const list=read.ok?read.data:[];
    const sourceId=raw?.id||'';
    const version=Number(raw?.dataVersion||1);
    const exists=list.some(x=>x.sourceId===sourceId && x.sourceDataVersion===version && x.sourceLabel===sourceLabel);
    if(!exists){
      list.unshift({backupId:newId(),sourceId,sourceDataVersion:version,sourceLabel,backedUpAt:nowIso(),raw:structuredCloneSafe(raw)});
      localStorage.setItem(MIGRATION_BACKUP_KEY,JSON.stringify(list));
    }
    return true;
  }catch(e){
    alert('旧データの安全バックアップを作成できないため、自動移行を中止しました。元データは削除していません。');
    throw e;
  }
}

function showHistory(mode='saved'){
  historyMode=mode;
  $('savedTabBtn').classList.toggle('active',mode==='saved');
  $('trashTabBtn').classList.toggle('active',mode==='trash');
  const key=mode==='saved'?SAVED_KEY:TRASH_KEY;
  const read=readArrayKey(key);
  const list=$('historyList'); list.innerHTML='';
  if(!read.ok){list.innerHTML='<div class="warning">保存領域の読み取りに失敗しました。元データは変更していません。</div>';$('historyDialog').showModal();return;}
  if(!read.data.length){list.innerHTML=`<div class="hint">${mode==='saved'?'保存データ':'ゴミ箱'}はありません。</div>`;}
  for(const raw of read.data){
    let rec; try{rec=normalizeState(raw);}catch{rec=raw;}
    const result=C.calc(rec.totalWeight,rec.retained||{},rec.materialType||'M-40',rec.designLimits);
    const item=document.createElement('div'); item.className='history-item';
    const main=document.createElement('div'); main.className='history-main';
    main.innerHTML=`<div class="history-title">${rec.safetyCopy?'【読込前退避】 ':''}${escapeHtml(rec.projectName||'名称未入力')} / ${escapeHtml(rec.location||rec.testNo||'位置未入力')} / ${escapeHtml(materialDisplay(rec))}</div><div class="history-sub">${escapeHtml(rec.testDate||'')}　判定 ${statusLabel(result.status)}　更新 ${formatDateTime(rec.updatedAt)}${Number(raw.dataVersion||1)<DATA_VERSION?'　旧形式':''}${rec.deletedAt?`　ゴミ箱 ${formatDateTime(rec.deletedAt)}`:''}</div>`;
    const acts=document.createElement('div'); acts.className='history-actions';
    if(mode==='saved'){
      const open=button('開く','btn btn-light',()=>{
        const legacy=Number(raw.dataVersion||1)<DATA_VERSION;
        state=normalizeState(raw,{copyLegacy:legacy});
        applyState();saveDraft();$('historyDialog').close();
        showToast(legacy?'旧形式をコピーして読み込みました（元データ保持）':'読み込みました');
      });
      const trash=button('ゴミ箱へ','btn btn-danger',()=>moveToTrash(raw.id));
      acts.append(open,trash);
    }else{
      const restore=button('復元','btn btn-light',()=>restoreFromTrash(raw.id));
      const purge=button('完全削除','btn btn-danger',()=>purgeTrash(raw.id,raw));
      acts.append(restore,purge);
    }
    item.append(main,acts); list.appendChild(item);
  }
  if(!$('historyDialog').open) $('historyDialog').showModal();
}

function moveToTrash(id){
  const s=readArrayKey(SAVED_KEY), t=readArrayKey(TRASH_KEY);
  if(!s.ok||!t.ok){alert('保存領域の読み取りに失敗したため操作を中止しました。');return;}
  const rec=s.data.find(x=>x.id===id); if(!rec)return;
  if(!confirm(`「${rec.projectName||'名称未入力'} / ${rec.location||rec.testNo||'位置未入力'}」をゴミ箱へ移動しますか？\n完全削除ではなく、後から復元できます。`))return;
  const trashRec={...rec,deletedAt:nowIso()};
  const newTrash=[trashRec,...t.data.filter(x=>x.id!==id)];
  if(!safeWriteArray(TRASH_KEY,newTrash,'ゴミ箱への退避'))return;
  const newSaved=s.data.filter(x=>x.id!==id);
  if(!safeWriteArray(SAVED_KEY,newSaved,'保存一覧の更新')){
    alert('ゴミ箱へのコピーは完了しましたが、保存一覧から外せませんでした。データは両方に残っているため消失していません。');
  }
  showHistory('saved'); showToast('ゴミ箱へ移動しました');
}

function restoreFromTrash(id){
  const s=readArrayKey(SAVED_KEY), t=readArrayKey(TRASH_KEY);
  if(!s.ok||!t.ok){alert('保存領域の読み取りに失敗したため操作を中止しました。');return;}
  const rec=t.data.find(x=>x.id===id); if(!rec)return;
  let restored={...rec}; delete restored.deletedAt;
  if(s.data.some(x=>x.id===restored.id)){restored={...restored,id:newId(),sourceId:rec.id,updatedAt:nowIso()};}
  if(!safeWriteArray(SAVED_KEY,[restored,...s.data],'復元'))return;
  if(!safeWriteArray(TRASH_KEY,t.data.filter(x=>x.id!==id),'ゴミ箱の更新')){
    alert('保存データへの復元は完了しましたが、ゴミ箱側にもコピーが残っています。データ消失はありません。');
  }
  showHistory('trash'); showToast('復元しました');
}

function purgeTrash(id,rec){
  const name=`${rec.projectName||'名称未入力'} / ${rec.location||rec.testNo||'位置未入力'}`;
  if(!confirm(`完全削除の確認 1/2\n対象：${name}\nこの操作後はゴミ箱から復元できません。続けますか？`))return;
  if(!confirm(`完全削除の確認 2/2\n対象は1件です。\n「${name}」を本当に完全削除しますか？`))return;
  const t=readArrayKey(TRASH_KEY); if(!t.ok){alert('ゴミ箱を読み取れないため削除を中止しました。');return;}
  if(!safeWriteArray(TRASH_KEY,t.data.filter(x=>x.id!==id),'完全削除'))return;
  showHistory('trash'); showToast('1件を完全削除しました');
}

function exportJson(){
  updateAll(false);
  const payload={
    exportType:'moriken-sieve-record',appType:APP_TYPE,dataVersion:DATA_VERSION,calcVersion:C.CALC_VERSION,appVersion:APP_VERSION,exportedAt:nowIso(),record:structuredCloneSafe(state)
  };
  download(`${safeName(state.projectName||'sieve')}_${safeName(state.testNo||state.location||'data')}.json`,JSON.stringify(payload,null,2),'application/json');
}

function importJson(file){
  const reader=new FileReader();
  reader.onload=()=>{
    try{
      const obj=JSON.parse(reader.result);
      const source=(obj && obj.exportType==='moriken-sieve-record')?obj.record:obj;
      const imported=normalizeState(source);
      imported.id=newId();
      imported.sourceId=source.id||'';
      imported.createdAt=nowIso(); imported.updatedAt=nowIso(); imported.appVersion=APP_VERSION; imported.dataVersion=DATA_VERSION; imported.calcVersion=C.CALC_VERSION;
      if(stateHasMeaningfulData(state)){
        if(!confirm('現在の入力画面を読み込んだデータへ切り替えますか？\n現在の入力は自動的に「読込前退避」として保存してから切り替えます。')) return;
        if(!preserveDraftBeforeImport()) return;
      }
      state=imported; applyState();
      if(!saveDraft()) alert('読み込みはできましたが、下書き保存に失敗しました。');
      showToast('データを読み込みました');
    }catch(e){alert(`読み込みに失敗しました。\n${e.message||'ふるい分け試験アプリから出力したJSONを選んでください。'}`);}
  };
  reader.readAsText(file);
}

function preserveDraftBeforeImport(){
  const read=readArrayKey(SAVED_KEY);
  if(!read.ok){alert('現在の入力を安全退避できないため、読込を中止しました。既存データは変更していません。');return false;}
  const rec=structuredCloneSafe(state);
  rec.sourceId=rec.id;rec.id=newId();rec.safetyCopy='データ読込前退避';rec.updatedAt=nowIso();rec.appVersion=APP_VERSION;rec.dataVersion=DATA_VERSION;rec.calcVersion=C.CALC_VERSION;
  if(!safeWriteArray(SAVED_KEY,[rec,...read.data],'読込前の安全退避'))return false;
  return true;
}

function exportExcel(){
  const result=updateAll(false);
  if(!globalThis.XlsxLite || typeof globalThis.XlsxLite.writeWorkbook!=='function'){
    alert('Excel出力機能を読み込めませんでした。アプリを再起動してもう一度試してください。');
    return;
  }
  const H=v=>({v,s:1});
  const T=v=>({v,s:2});
  const B=v=>({v,s:3});
  const N=v=>({v:Number(v),s:3,t:'n'});
  const rows=[
    [T('ふ る い 分 け 試 験')],
    [],
    [H('工事名'),B(state.projectName),H('試験番号'),B(state.testNo),H('位置・測点'),B(state.location),H('材料種類'),B(materialDisplay()),''],
    [H('試験採取地名'),B(state.samplingPlace),H('試験年月日'),B(state.testDate),H('現場代理人'),B(state.siteManager),H('測定者'),B(state.operatorName),''],
    [H('試料全重量 g'),state.totalWeight===''?B(''):N(state.totalWeight),H('総合判定'),B(statusLabel(result.status)),H('アプリ版'),B(APP_VERSION),H('計算ロジック版'),N(C.CALC_VERSION),''],
    [],
    [H('ふるい目 mm'),H('残留重量 g'),H('重量百分率 %'),H('通過率 %'),H('設計下限 %'),H('設計上限 %'),H('判定'),H('許容残留最小 g'),H('許容残留最大 g')]
  ];
  result.rows.forEach(r=>rows.push([
    N(r.sieve),
    r.retained===null?B(''):N(r.retained),
    r.retainedPct===null?B(''):N(Number(r.retainedPct.toFixed(3))),
    r.passingPct===null?B(''):N(Number(r.passingPct.toFixed(3))),
    r.specMin===null?B(''):N(r.specMin),
    r.specMax===null?B(''):N(r.specMax),
    B(r.judgement==='pass'?'設計内':r.judgement==='fail'?'設計外':''),
    r.allowed&&!r.allowed.impossible?N(Number(r.allowed.min.toFixed(3))):B(''),
    r.allowed&&!r.allowed.impossible?N(Number(r.allowed.max.toFixed(3))):B('')
  ]));
  rows.push([
    B('0.075未満'),
    result.pan===null?B(''):N(Number(result.pan.toFixed(3))),
    result.panPercent===null?B(''):N(Number(result.panPercent.toFixed(3))),
    N(0),B(''),B(''),B(''),B(''),B('')
  ]);
  rows.push([], [H('特記事項'),B(state.notes)]);
  if(state.materialType==='LEVEE-B') rows.push([H('参考条件'),B('河川土工マニュアル：半透水性部材料Bは適性範囲参考例。細粒分0.075mm以下は15%以上、一般に50%以下が望ましいため15～50%を参考初期値。最大寸法10～15cm以下は別途確認。設計図書を優先。')]);

  const curveActual=new Map(result.curve.map(x=>[Number(x.sieve),x.passingPct]));
  const lower=new Map(C.specPoints(state.materialType,'min',state.designLimits).map(x=>[Number(x.sieve),x.value]));
  const upper=new Map(C.specPoints(state.materialType,'max',state.designLimits).map(x=>[Number(x.sieve),x.value]));
  const curveRows=[
    [T('粒度曲線データ')],[],
    [H('ふるい目 mm'),H('実測通過率 %'),H('設計下限 %'),H('設計上限 %')]
  ];
  [53,37.5,19,4.75,2.36,0.425,0.075].forEach(s=>curveRows.push([
    N(s),
    curveActual.has(s)&&Number.isFinite(curveActual.get(s))?N(Number(curveActual.get(s).toFixed(3))):B(''),
    lower.has(s)?N(lower.get(s)):B(''),
    upper.has(s)?N(upper.get(s)):B('')
  ]));

  const bytes=XlsxLite.writeWorkbook([
    {name:'試験結果',rows,widths:[13,16,16,14,14,14,12,18,18],merges:['A1:I1']},
    {name:'粒度曲線データ',rows:curveRows,widths:[15,18,18,18],merges:['A1:D1']}
  ]);
  downloadBytes(`${safeName(state.projectName||'sieve')}_${safeName(state.testNo||state.location||'data')}.xlsx`,bytes,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  showToast('Excelを出力しました');
}

function exportCsv(){
  const result=updateAll(false);
  const rows=[
    ['工事名',state.projectName],['試験番号',state.testNo],['位置・測点',state.location],['試験採取地名',state.samplingPlace],['試験年月日',state.testDate],['材料種類',materialDisplay()],['現場代理人',state.siteManager],['測定者',state.operatorName],['試料全重量 g',state.totalWeight],['総合判定',statusLabel(result.status)],[],
    ['ふるい目 mm','残留重量 g','重量百分率 %','通過率 %','設計下限 %','設計上限 %','判定','許容残留最小 g','許容残留最大 g']
  ];
  result.rows.forEach(r=>rows.push([r.sieve,r.retained??'',fixedOrBlank(r.retainedPct),fixedOrBlank(r.passingPct),r.specMin??'',r.specMax??'',r.judgement==='pass'?'設計内':r.judgement==='fail'?'設計外':'',r.allowed&&!r.allowed.impossible?fmtRaw(r.allowed.min):'',r.allowed&&!r.allowed.impossible?fmtRaw(r.allowed.max):'']));
  rows.push(['0.075未満',result.pan??'',result.panPercent===null?'':result.panPercent.toFixed(3),'0','','','','','']);
  rows.push([],['特記事項',state.notes]);
  const csv='\ufeff'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n');
  download(`${safeName(state.projectName||'sieve')}_${safeName(state.testNo||state.location||'data')}.csv`,csv,'text/csv;charset=utf-8');
}

function syncPrintView(result){
  const values={...state,materialType:materialDisplay(),testDateJP:formatDateJP(state.testDate),overall:statusLabel(result.status),calcVersion:C.CALC_VERSION};
  document.querySelectorAll('[data-print]').forEach(el=>{const v=values[el.dataset.print];el.textContent=v??'';});
  const tbody=$('printTable').querySelector('tbody');tbody.innerHTML='';
  for(const r of result.rows){
    const tr=document.createElement('tr');
    tr.innerHTML=`<td>${formatSieve(r.sieve)}</td><td>${r.retained===null?'':fmtGram(r.retained)}</td><td>${r.retainedPct===null?'':r.retainedPct.toFixed(1)}</td><td>${r.passingPct===null?'':r.passingPct.toFixed(1)}</td><td>${r.specMin===null?'―':`${r.specMin}～${r.specMax}`}</td><td>${r.judgement==='pass'?'○':r.judgement==='fail'?'×':'―'}</td>`;
    tbody.appendChild(tr);
  }
  const pan=document.createElement('tr');pan.innerHTML=`<td>0.075未満</td><td>${result.pan===null?'':fmtGram(result.pan)}</td><td>${result.panPercent===null?'':result.panPercent.toFixed(1)}</td><td>0.0</td><td>―</td><td>―</td>`;tbody.appendChild(pan);
  const ref=$('printReference');
  if(ref){
    ref.textContent=state.materialType==='LEVEE-B'?'参考：河川土工マニュアル 図3.1.2（堤体材料の適性範囲参考例）。細粒分0.075mm以下は15%以上、一般に50%以下が望ましい。最大寸法10～15cm以下は別途確認。工事の設計図書を優先。':'';
  }
  drawGradationChart($('printGradationChart'),result,state.materialType,state.designLimits,true);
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

function stateHasMeaningfulData(s){
  if(s.projectName||s.testNo||s.location||s.samplingPlace||s.siteManager||s.operatorName||s.totalWeight||s.notes||s.customMaterialName)return true;
  return C.SIEVES.some(x=>String(s.retained?.[x]??'')!=='');
}

function registerServiceWorker(){
  if(!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./service-worker.js').then(reg=>{
    swRegistration=reg;
    if(reg.waiting) showUpdate(reg.waiting);
    reg.addEventListener('updatefound',()=>{
      const worker=reg.installing;if(!worker)return;
      worker.addEventListener('statechange',()=>{
        if(worker.state==='installed' && navigator.serviceWorker.controller) showUpdate(worker);
      });
    });
  }).catch(()=>{});
  navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload());
}

function showUpdate(worker){
  waitingWorker=worker;
  $('updateBar').classList.remove('hidden');
  showToast('新しい更新が見つかりました');
}
function doUpdate(){
  if(waitingWorker) waitingWorker.postMessage({type:'SKIP_WAITING'});
  else checkForUpdate();
}
async function checkForUpdate(){
  const btn=$('checkUpdateBtn');
  if(!navigator.onLine){showToast('オフラインのため最新版を確認できません');return;}
  if(!swRegistration){showToast('更新機能の準備中です。数秒後に再度お試しください');return;}
  const oldText=btn.textContent;
  btn.disabled=true;btn.textContent='確認中...';
  try{
    if(swRegistration.waiting){showUpdate(swRegistration.waiting);return;}
    await swRegistration.update();
    if(swRegistration.waiting){showUpdate(swRegistration.waiting);return;}
    if(swRegistration.installing){
      const worker=swRegistration.installing;
      showToast('更新を確認中です');
      worker.addEventListener('statechange',()=>{
        if(worker.state==='installed' && navigator.serviceWorker.controller) showUpdate(worker);
      });
      return;
    }
    showToast(`現在の TEST v${APP_VERSION} は最新です`);
  }catch(e){
    showToast('最新版の確認に失敗しました');
  }finally{
    btn.disabled=false;btn.textContent=oldText;
  }
}
function updateOnline(){const b=$('onlineBadge');b.textContent=navigator.onLine?'オンライン':'オフライン';b.classList.toggle('offline',!navigator.onLine);}
function setDraftBadge(text,kind=''){const b=$('draftBadge');b.textContent=text;b.className='status-badge';if(kind)b.classList.add(kind);}
function showToast(msg){const t=$('toast');t.textContent=msg;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2200);}
function button(text,className,onClick){const b=document.createElement('button');b.type='button';b.className=className;b.textContent=text;b.addEventListener('click',onClick);return b;}

function bind(){
  topFields.forEach(k=>{if($(k))$(k).addEventListener('input',updateAll);});
  $('materialType').addEventListener('change',onMaterialChange);
  $('customMaterialName').addEventListener('input',()=>{state.customMaterialName=$('customMaterialName').value;updateAll();});
  $('resetDesignBtn').addEventListener('click',resetDesignValues);
  $('newBtn').addEventListener('click',startNew);
  $('saveBtn').addEventListener('click',()=>saveCurrent(true));
  $('saveNextBtn').addEventListener('click',saveAndNext);
  $('historyBtn').addEventListener('click',()=>showHistory('saved'));
  $('savedTabBtn').addEventListener('click',()=>showHistory('saved'));
  $('trashTabBtn').addEventListener('click',()=>showHistory('trash'));
  $('historyCloseBtn').addEventListener('click',()=>$('historyDialog').close());
  $('exportBtn').addEventListener('click',exportJson);
  $('excelBtn').addEventListener('click',exportExcel);
  $('csvBtn').addEventListener('click',exportCsv);
  $('printBtn').addEventListener('click',()=>{updateAll(false);window.print();});
  $('importFile').addEventListener('change',e=>{const f=e.target.files?.[0];if(f)importJson(f);e.target.value='';});
  $('updateNowBtn').addEventListener('click',doUpdate);
  $('checkUpdateBtn').addEventListener('click',checkForUpdate);
  addEventListener('online',updateOnline);addEventListener('offline',updateOnline);
}

function init(){
  bind(); updateOnline(); registerServiceWorker();
  const raw=localStorage.getItem(STORAGE_KEY);
  if(raw){
    try{
      const parsed=JSON.parse(raw);
      const incomingVersion=Number(parsed.dataVersion||1);
      if(incomingVersion<DATA_VERSION) backupLegacyRaw(parsed,'下書き');
      state=normalizeState(parsed);
      setDraftBadge(incomingVersion<DATA_VERSION?'旧下書きを安全移行':'下書き復元','saved');
    }
    catch(e){state=makeBlankState();setDraftBadge('下書き読込失敗','error');setTimeout(()=>alert('前回の下書きを読み取れませんでした。元の保存領域は削除していません。'),100);}
  }else setDraftBadge('自動保存待機');
  applyState();
}

function keyOf(s){return String(s).replace('.','_');}
function fmt1(v){return Number(v).toFixed(1);}
function fmtPct(v){return v===null||!Number.isFinite(v)?'--':v.toFixed(1);}
function fmtGram(v){if(v===null||!Number.isFinite(Number(v)))return'--';const n=Number(v);return Math.abs(n-Math.round(n))<1e-9?String(Math.round(n)):n.toFixed(1);}
function fmtRaw(v){return Number(v).toFixed(6).replace(/0+$/,'').replace(/\.$/,'');}
function fixedOrBlank(v){return v===null||!Number.isFinite(v)?'':v.toFixed(3);}
function formatSieve(v){return Number(v)>=1?String(Number(v)):String(v);}
function formatAllowed(a){if(!a)return'--';if(a.impossible)return'前段階で設計外';return `${fmtGram(a.min)}～${fmtGram(a.max)}`;}
function statusLabel(s){return s==='pass'?'設計内':s==='fail'?'設計外':s==='error'?'入力エラー':s==='no-design'?'設計値未設定':'未判定';}
function formatDateJP(v){if(!v)return'';const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?`${m[1]} 年 ${Number(m[2])} 月 ${Number(m[3])} 日`:String(v);}
function formatDateTime(v){if(!v)return'';const d=new Date(v);return Number.isNaN(d.getTime())?String(v):d.toLocaleString('ja-JP');}
function safeName(v){return String(v??'').replace(/[\\/:*?"<>|]/g,'_').trim()||'data';}
function csvCell(v){const s=String(v??'');return /[",\r\n]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;}
function escapeHtml(s){return String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
function escapeAttr(s){return escapeHtml(s).replace(/'/g,'&#039;');}
function structuredCloneSafe(v){return typeof structuredClone==='function'?structuredClone(v):JSON.parse(JSON.stringify(v));}
function download(name,text,type){const blob=new Blob([text],{type});downloadBlob(name,blob);}
function downloadBytes(name,bytes,type){const blob=new Blob([bytes],{type});downloadBlob(name,blob);}
function downloadBlob(name,blob){const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}

init();
