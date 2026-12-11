'use strict';

const APP_TYPE='moriken-sieve-test';
const APP_VERSION='0.1.2';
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
let db=null,storageMeta=null,rawCache=SieveStorage.empty(),storageReady=false,storageFault='',storageBusy=false,legacyChanged=false,markerOK=true;
let writeQueue=Promise.resolve(),pendingWrites=0,saveSequence=0;
const persistMessages={granted:'永続保存：許可済', 'not-granted':'永続保存：未許可（バックアップ推奨）',unsupported:'永続保存：端末非対応',unknown:'永続保存：確認できません'};
function storageStatus(){const b=$('storageStatus');b.textContent=storageFault?'保存停止：'+storageFault:legacyChanged?'旧版側で変更あり：確認が必要':storageReady?(markerOK?'IndexedDB：利用中':'IndexedDB：利用中（復旧目印の保存不可）'):'保存DB確認中';b.classList.toggle('storage-error',!!storageFault||legacyChanged);$('legacyMergeBtn').hidden=!legacyChanged||!!storageFault;}
function storageError(e){storageFault=e?.message||String(e);setDraftBadge('保存停止・要退避','error');storageStatus();}
function commit(changes,metaPatch={}){
  const task=async()=>{if(!storageReady||storageFault)throw Error(storageFault||'保存DB準備中');if(legacyChanged&&!Object.hasOwn(metaPatch,'legacySeen'))return false;const next=await SieveStorage.write(db,storageMeta.rev,changes,metaPatch);rawCache={...rawCache,...changes};storageMeta=next;return true;};
  pendingWrites++;const job=writeQueue.then(task);writeQueue=job.catch(e=>{storageError(e);return false;}).finally(()=>{pendingWrites--;});return job.catch(()=>false);
}
async function exclusive(fn){if(storageBusy)return;storageBusy=true;$('appContent').inert=true;$('historyDialog').inert=true;try{await writeQueue;await fn();}catch(e){alert('操作を中止しました。元データは変更していません。\n'+(e?.message||e));}finally{$('appContent').inert=false;$('historyDialog').inert=false;storageBusy=false;}}
function canWrite(){if(!storageReady||storageFault||legacyChanged){alert('保存を停止しています。全データ退避を行い、保存状況を確認してください。');return false;}return true;}
function records(key){const r=readArrayKey(key);if(!r.ok)throw Error('保存一覧を読み込めません');return r.data;}
function json(v){return JSON.stringify(v);}
function rawChanges(draft,saved,trash,backup){const o={};if(draft!==undefined)o[STORAGE_KEY]=json(draft);if(saved!==undefined)o[SAVED_KEY]=json(saved);if(trash!==undefined)o[TRASH_KEY]=json(trash);if(backup!==undefined)o[MIGRATION_BACKUP_KEY]=json(backup);return o;}
function compareRecord(a,b){const clean=x=>{const v=structuredCloneSafe(x);for(const k of ['appVersion','updatedAt','sourceDataVersion','calcVersion'])delete v[k];return v;};const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;return json(stable(clean(a)))===json(stable(clean(b)));}
function meaningful(s){return stateHasMeaningfulData(s)||s.materialType!=='M-40'||json(s.designLimits)!==json(C.presetLimits('M-40'));}
function preserveDraft(list){if(!meaningful(state)||list.some(r=>r.id===state.id&&compareRecord(r,state)))return list;const rec=structuredCloneSafe(state);rec.sourceId=rec.id;rec.id=newId();rec.safetyCopy='画面切替前退避';rec.updatedAt=nowIso();return [rec,...list];}
async function switchDraft(next,saved){if(!await commit(rawChanges(next,saved)))return false;state=next;applyState();setDraftBadge('自動保存済','saved');return true;}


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

async function saveDraft(){
  if(!storageReady||storageFault||legacyChanged)return false;
  const seq=++saveSequence;const snapshot=structuredCloneSafe(state);setDraftBadge('保存中');
  const ok=await commit(rawChanges(snapshot));if(ok&&seq===saveSequence&&!storageFault)setDraftBadge('自動保存済','saved');return ok;
}
async function saveCurrent(showMessage=true){
  if(!canWrite())return false;
  const result=updateAll(false);const rec=structuredCloneSafe(state);rec.updatedAt=nowIso();rec.appVersion=APP_VERSION;rec.dataVersion=DATA_VERSION;rec.calcVersion=C.CALC_VERSION;
  const list=records(SAVED_KEY);const i=list.findIndex(x=>x.id===rec.id);if(i>=0)list[i]=rec;else list.unshift(rec);
  if(!await commit(rawChanges(rec,list)))return false;state=rec;setDraftBadge('自動保存済','saved');if(showMessage)showToast(result.status==='incomplete'?'未判定の状態で端末に保存しました':'端末に保存しました');return true;
}
async function saveAndNext(){
  if(!canWrite())return;
  const result=updateAll(false);if(result.status==='error'){alert('入力エラーがあります。重量を確認してから保存してください。');return;}
  if(result.status==='incomplete'&&!confirm('未入力項目があります。この状態で保存して次の試験へ進みますか？'))return;
  const rec=structuredCloneSafe(state),list=records(SAVED_KEY);const i=list.findIndex(x=>x.id===rec.id);if(i>=0)list[i]=rec;else list.unshift(rec);
  if(await switchDraft(makeNextState(rec),list))showToast('保存して次の試験を開始しました');
}
async function startNew(){
  if(!canWrite()||!confirm('新規試験を開始しますか？ 未保存の入力は安全退避して残します。'))return;
  if(await switchDraft(makeBlankState(),preserveDraft(records(SAVED_KEY))))showToast('新規試験を開始しました');
}
function readArrayKey(key){try{const raw=rawCache[key];const data=raw===null?[]:JSON.parse(raw);if(!Array.isArray(data))throw Error('array required');return {ok:true,data};}catch(e){return {ok:false,data:[],error:e};}}
function showHistory(mode='saved'){
  if(!storageReady){alert('保存DBを読み込めていません。全データ退避を行ってください。');return;}
  historyMode=mode;
  $('savedTabBtn').classList.toggle('active',mode==='saved');
  $('trashTabBtn').classList.toggle('active',mode==='trash');
  const key=mode==='saved'?SAVED_KEY:TRASH_KEY;
  const read=readArrayKey(key);
  const list=$('historyList'); list.innerHTML='';
  if(!read.ok){list.innerHTML='<div class="warning">保存領域の読み取りに失敗しました。元データは変更していません。</div>';if(!$('historyDialog').open)$('historyDialog').showModal();return;}
  if(!read.data.length){list.innerHTML=`<div class="hint">${mode==='saved'?'保存データ':'ゴミ箱'}はありません。</div>`;}
  for(const raw of read.data){
    let rec; try{rec=normalizeState(raw);}catch{rec=raw;}
    const result=C.calc(rec.totalWeight,rec.retained||{},rec.materialType||'M-40',rec.designLimits);
    const item=document.createElement('div'); item.className='history-item';
    const main=document.createElement('div'); main.className='history-main';
    main.innerHTML=`<div class="history-title">${rec.safetyCopy?'【読込前退避】 ':''}${escapeHtml(rec.projectName||'名称未入力')} / ${escapeHtml(rec.location||rec.testNo||'位置未入力')} / ${escapeHtml(materialDisplay(rec))}</div><div class="history-sub">${escapeHtml(rec.testDate||'')}　判定 ${statusLabel(result.status)}　更新 ${formatDateTime(rec.updatedAt)}${Number(raw.dataVersion||1)<DATA_VERSION?'　旧形式':''}${rec.deletedAt?`　ゴミ箱 ${formatDateTime(rec.deletedAt)}`:''}</div>`;
    const acts=document.createElement('div'); acts.className='history-actions';
    if(mode==='saved'){
      const open=button('開く','btn btn-light',()=>exclusive(async()=>{
        if(!canWrite())return;
        const legacy=Number(raw.dataVersion||1)<DATA_VERSION;
        const next=normalizeState(raw,{copyLegacy:legacy});
        if(await switchDraft(next,preserveDraft(records(SAVED_KEY)))){$('historyDialog').close();showToast(legacy?'旧形式をコピーして読み込みました（元データ保持）':'読み込みました');}
      }));
      const trash=button('ゴミ箱へ','btn btn-danger',()=>exclusive(()=>moveToTrash(raw.id)));
      acts.append(open,trash);
    }else{
      const restore=button('復元','btn btn-light',()=>exclusive(()=>restoreFromTrash(raw.id)));
      const purge=button('完全削除','btn btn-danger',()=>exclusive(()=>purgeTrash(raw.id,raw)));
      acts.append(restore,purge);
    }
    item.append(main,acts); list.appendChild(item);
  }
  if(!$('historyDialog').open) $('historyDialog').showModal();
}

async function moveToTrash(id){
  if(!canWrite())return;const s=records(SAVED_KEY),t=records(TRASH_KEY),rec=s.find(x=>x.id===id);if(!rec)return;
  if(!confirm(`「${rec.projectName||'名称未入力'} / ${rec.location||rec.testNo||'位置未入力'}」をゴミ箱へ移動しますか？`))return;
  let draft;let trashId=id;if(t.some(x=>x.id===id)){trashId=newId();}
  const nextTrash=[{...rec,id:trashId,...(trashId!==id?{sourceId:id}:{}),deletedAt:nowIso()},...t];
  if(state.id===id){draft=structuredCloneSafe(state);draft.sourceId=id;draft.id=newId();}
  if(!await commit(rawChanges(draft,s.filter(x=>x.id!==id),nextTrash)))return;
  if(draft){state=draft;applyState();setDraftBadge('自動保存済','saved');}showHistory('saved');showToast('ゴミ箱へ移動しました');
}
async function restoreFromTrash(id){
  if(!canWrite())return;const s=records(SAVED_KEY),t=records(TRASH_KEY),rec=t.find(x=>x.id===id);if(!rec)return;
  let restored={...rec};delete restored.deletedAt;if(s.some(x=>x.id===id)){restored={...restored,id:newId(),sourceId:id,updatedAt:nowIso()};}
  if(await commit(rawChanges(undefined,[restored,...s],t.filter(x=>x.id!==id)))){showHistory('trash');showToast('復元しました');}
}
async function purgeTrash(id,rec){
  if(!canWrite())return;const name=`${rec.projectName||'名称未入力'} / ${rec.location||rec.testNo||'位置未入力'}`;
  if(!confirm(`完全削除 1/2：${name}\n現行DBから削除します。旧版の退避データや外部バックアップは残ることがあります。`))return;
  if(!confirm(`完全削除 2/2：${name}\n本当に1件を削除しますか？`))return;
  const t=records(TRASH_KEY);if(await commit(rawChanges(undefined,undefined,t.filter(x=>x.id!==id)))){showHistory('trash');showToast('現行DBから1件を削除しました');}
}
function exportJson(){
  updateAll(false);
  const payload={
    exportType:'moriken-sieve-record',appType:APP_TYPE,dataVersion:DATA_VERSION,calcVersion:C.CALC_VERSION,appVersion:APP_VERSION,exportedAt:nowIso(),record:structuredCloneSafe(state)
  };
  download(`${safeName(state.projectName||'sieve')}_${safeName(state.testNo||state.location||'data')}.json`,JSON.stringify(payload,null,2),'application/json');
}

async function importJson(file){
  if(!canWrite())return;
  try{const obj=JSON.parse(await file.text());const source=obj?.exportType==='moriken-sieve-record'?obj.record:obj;const imported=normalizeState(source);
    imported.id=newId();imported.sourceId=source.id||'';imported.createdAt=nowIso();imported.updatedAt=nowIso();imported.appVersion=APP_VERSION;imported.dataVersion=DATA_VERSION;imported.calcVersion=C.CALC_VERSION;
    if(meaningful(state)&&!confirm('現在の入力を安全退避して、読み込んだデータに切り替えますか？'))return;
    if(await switchDraft(imported,preserveDraft(records(SAVED_KEY))))showToast('データを読み込みました');
  }catch(e){alert('読み込みに失敗しました。元データは保持しています。\n'+e.message);}
}
function mergeList(existing,incoming){const out=structuredCloneSafe(existing);for(const rec of incoming){if(!rec||typeof rec!=='object'||Array.isArray(rec))throw Error('一覧のレコード形式が不正です。');const sameCopy=(x,y)=>{const a=structuredCloneSafe(x),b=structuredCloneSafe(y);for(const k of ['id','sourceId']){delete a[k];delete b[k];}return compareRecord(a,b);};if(out.some(x=>json(x)===json(rec)||((x.sourceId||x.id)===(rec.sourceId||rec.id)&&sameCopy(x,rec))))continue;let r=structuredCloneSafe(rec);if(!r.id||out.some(x=>x.id===r.id)){r.sourceId=r.id||'';r.id=newId();}out.push(r);}return out;}
function mergeArchive(existing,incoming){const out=structuredCloneSafe(existing);for(const r of incoming)if(!out.some(x=>json(x)===json(r)))out.push(structuredCloneSafe(r));return out;}
function parseRaw(raw,key){return raw[key]===null?null:JSON.parse(raw[key]);}
async function mergeLegacy(){
  if(storageFault||!storageReady||!legacyChanged)return;
  if(!confirm('旧版側の変更を現行DBに追加します。既存の記録は上書きせず、同じIDで内容が異なるものは別記録として保存します。'))return;
  const latest=SieveStorage.validate(SieveStorage.legacy()),previous=storageMeta.legacySeen;
  const changed=(key)=>{const a=parseRaw(latest,key)||[],b=parseRaw(previous,key)||[];return a.filter(r=>!b.some(x=>json(x)===json(r)));};
  let incoming=changed(SAVED_KEY),d=parseRaw(latest,STORAGE_KEY);if(d&&latest[STORAGE_KEY]!==previous[STORAGE_KEY])incoming=[...incoming,d];
  const nextSaved=mergeList(records(SAVED_KEY),incoming),nextTrash=mergeList(records(TRASH_KEY),changed(TRASH_KEY)),nextBackup=mergeArchive(records(MIGRATION_BACKUP_KEY),changed(MIGRATION_BACKUP_KEY));
  if(await commit(rawChanges(state,nextSaved,nextTrash,nextBackup),{legacySeen:latest})){legacyChanged=false;storageStatus();setDraftBadge('下書き復元','saved');showToast('旧版変更を追加しました');}
}
async function exportBackup(){
  await writeQueue;let latest=null,old=null;try{if(db)latest=(await SieveStorage.read(db)).data;else{const d=await SieveStorage.open();try{latest=(await SieveStorage.read(d)).data;}finally{d.close();}}}catch(e){}
  try{old=SieveStorage.legacy();}catch(e){}
  const payload={exportType:'moriken-sieve-full-backup',appType:APP_TYPE,backupVersion:1,dataVersion:DATA_VERSION,appVersion:APP_VERSION,exportedAt:nowIso(),data:latest||rawCache,legacy:old,workingDraft:structuredCloneSafe(state),storageWarning:storageFault||(legacyChanged?'旧版側で変更あり':(!latest?'DB読込不可':''))};
  download('粒度試験_全データ_'+nowIso().replace(/[:.]/g,'-')+'.json',JSON.stringify(payload,null,2),'application/json');showToast('全データの退避ファイルを出力しました');
}
async function restoreBackup(file){
  const b=JSON.parse(await file.text());if(b?.exportType!=='moriken-sieve-full-backup'||b.appType!==APP_TYPE||b.backupVersion!==1||b.dataVersion>DATA_VERSION)throw Error('対応していないバックアップです。');
  const raw=SieveStorage.validate(b.data);const hasWorking=b.workingDraft&&typeof b.workingDraft==='object';
  let inputSaved=parseRaw(raw,SAVED_KEY)||[],inputTrash=parseRaw(raw,TRASH_KEY)||[],inputArchive=parseRaw(raw,MIGRATION_BACKUP_KEY)||[];
  const d=parseRaw(raw,STORAGE_KEY);if(d)inputSaved=[...inputSaved,d];if(hasWorking&&meaningful(b.workingDraft))inputSaved=[...inputSaved,b.workingDraft];
  // If current DB was unavailable, retain the raw legacy snapshot for recovery.
  if(b.storageWarning&&b.legacy){const old=SieveStorage.validate(b.legacy);inputSaved=[...inputSaved,...(parseRaw(old,SAVED_KEY)||[])];if(parseRaw(old,STORAGE_KEY))inputSaved.push(parseRaw(old,STORAGE_KEY));inputTrash=[...inputTrash,...(parseRaw(old,TRASH_KEY)||[])];inputArchive=[...inputArchive,...(parseRaw(old,MIGRATION_BACKUP_KEY)||[])];}
  // Recovery only when the DB is provably empty. Never overwrite an unreadable DB.
  if(!storageReady){
    const recovery=await SieveStorage.open();try{
      const snap=await SieveStorage.read(recovery);if(snap.meta||SieveStorage.KEYS.some(k=>snap.data[k]!==null))throw Error('既存DBが空ではありません。上書き復元を中止しました。');
      let old=SieveStorage.empty();try{old=SieveStorage.legacy();}catch(e){throw Error('旧保存領域が読み込めないため復元を中止しました。');}
      if(!confirm('保存DBが空のためバックアップから復旧します。旧版データは消去しません。続けますか？'))return;
      let legacySaved=[],legacyTrash=[],legacyArchive=[];try{SieveStorage.validate(old);legacySaved=parseRaw(old,SAVED_KEY)||[];if(parseRaw(old,STORAGE_KEY))legacySaved.push(parseRaw(old,STORAGE_KEY));legacyTrash=parseRaw(old,TRASH_KEY)||[];legacyArchive=parseRaw(old,MIGRATION_BACKUP_KEY)||[];}catch(e){legacyArchive.push({backupId:newId(),sourceLabel:'復旧時の旧保存領域（原文）',raw:old,backedUpAt:nowIso()});}
      const next=normalizeState(hasWorking&&meaningful(b.workingDraft)?b.workingDraft:(d||makeBlankState()));
      const changes=rawChanges(next,mergeList(legacySaved,inputSaved),mergeList(legacyTrash,inputTrash),mergeArchive(legacyArchive,inputArchive));
      await SieveStorage.write(recovery,null,changes,{legacySeen:old,migratedAt:nowIso()});const verified=await SieveStorage.read(recovery);if(!verified.meta||!SieveStorage.same(changes,verified.data))throw Error('復旧後の照合ができません。元バックアップは保持してください。');
      try{localStorage.setItem(SieveStorage.MARK,'1');}catch(e){}alert('復旧データの保存・照合が完了しました。画面を再読み込みします。');location.reload();return;
    }finally{recovery.close();}
  }
  if(!confirm('バックアップの内容を追加復元します。現在のデータを上書きせず、下書きは保存一覧に追加します。'))return;
  if(!canWrite())return;
  const saved=mergeList(records(SAVED_KEY),inputSaved),trash=mergeList(records(TRASH_KEY),inputTrash),archive=mergeArchive(records(MIGRATION_BACKUP_KEY),inputArchive);
  const draft=rawCache[STORAGE_KEY]===null&&!meaningful(state)&&d?normalizeState(d):undefined;
  if(await commit(rawChanges(draft,saved,trash,archive))){if(draft){state=draft;applyState();setDraftBadge('下書き復元','saved');}showToast('追加復元しました');if($('historyDialog').open)showHistory(historyMode);}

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

function syncPrintView(result){ SievePrint.populate($('printSheet'),state,result); }
function drawGradationChart(...args){ return SievePrint.drawGradationChart(...args); }

function isIOSDevice(){
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
}
function encodePrintTransfer(data){
  const bytes=new TextEncoder().encode(JSON.stringify(data)); let binary='';
  for(let i=0;i<bytes.length;i+=0x4000) binary+=String.fromCharCode(...bytes.subarray(i,i+0x4000));
  return btoa(binary).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
async function openPrintTransfer(mode){
  updateAll(false);
  // Only a read-only snapshot is transferred. Existing storage is untouched.
  const record={};
  for(const k of ['appType','dataVersion','calcVersion','appVersion','projectName','testNo','location','samplingPlace','testDate','materialType','customMaterialName','designLimits','siteManager','operatorName','totalWeight','retained','notes']) record[k]=state[k];
  const url=new URL('./print.html',location.href);
  url.hash='ios-print='+encodePrintTransfer({transferVersion:1,appType:APP_TYPE,mode,record});
  if(url.href.length>60000){alert('印刷データが長すぎます。特記事項等を確認してください。入力データは変更していません。');return;}
  // Preserve the working draft before navigating; never discard an unsaved record.
  if(!await saveDraft()){alert('下書きの保存に失敗したため画面移動を中止しました。PC用データ出力で退避してください。');return;}
  location.href=url.href;
}
async function printCurrentRecord(){
  if(isIOSDevice()){await openPrintTransfer('print');return;}
  updateAll(false);window.print();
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
  navigator.serviceWorker.addEventListener('controllerchange',async()=>{await writeQueue;if(!storageFault&&!legacyChanged)location.reload();else alert('更新前の保存を確認できません。全データ退避後に再読み込みしてください。');});
}

function showUpdate(worker){
  waitingWorker=worker;
  $('updateBar').classList.remove('hidden');
  showToast('新しい更新が見つかりました');
}
async function doUpdate(){
  if(!canWrite())return;
  if(!await saveDraft()){alert('更新前の保存に失敗しました。更新を中止します。');return;}
  if(waitingWorker) waitingWorker.postMessage({type:'SKIP_WAITING'});
  else await checkForUpdate();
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
  $('newBtn').addEventListener('click',()=>exclusive(startNew));
  $('saveBtn').addEventListener('click',()=>exclusive(()=>saveCurrent(true)));
  $('saveNextBtn').addEventListener('click',()=>exclusive(saveAndNext));
  $('historyBtn').addEventListener('click',()=>showHistory('saved'));
  $('savedTabBtn').addEventListener('click',()=>showHistory('saved'));
  $('trashTabBtn').addEventListener('click',()=>showHistory('trash'));
  $('historyCloseBtn').addEventListener('click',()=>$('historyDialog').close());
  $('exportBtn').addEventListener('click',exportJson);
  $('excelBtn').addEventListener('click',exportExcel);
  $('csvBtn').addEventListener('click',exportCsv);
  $('printBtn').addEventListener('click',()=>isIOSDevice()?exclusive(printCurrentRecord):printCurrentRecord());
  $('pdfBtn').addEventListener('click',()=>exclusive(()=>openPrintTransfer('pdf')));
  $('importFile').addEventListener('change',e=>{const f=e.target.files?.[0];if(f)exclusive(()=>importJson(f));e.target.value='';});
  $('updateNowBtn').addEventListener('click',()=>exclusive(doUpdate));
  $('backupBtn').addEventListener('click',()=>exclusive(exportBackup));
  $('restoreAllFile').addEventListener('change',e=>{const f=e.target.files?.[0];e.target.value='';if(f)exclusive(()=>restoreBackup(f));});
  $('persistBtn').addEventListener('click',()=>refreshPersistence());
  $('legacyMergeBtn').addEventListener('click',()=>exclusive(mergeLegacy));
  $('checkUpdateBtn').addEventListener('click',checkForUpdate);
  addEventListener('online',updateOnline);addEventListener('offline',updateOnline);
  addEventListener('storage',e=>{if((e.key===null||SieveStorage.KEYS.includes(e.key))&&storageReady&&!storageFault){try{legacyChanged=!SieveStorage.same(SieveStorage.legacy(),storageMeta.legacySeen);if(legacyChanged)setDraftBadge('旧版変更あり','error');storageStatus();}catch(e){storageError(e);}}});
  addEventListener('beforeunload',e=>{if(pendingWrites||storageFault&&meaningful(state)||legacyChanged&&meaningful(state)){e.preventDefault();e.returnValue='';}});
}

async function refreshPersistence(){const value=await SieveStorage.persistence();$('persistStatus').textContent=persistMessages[value];$('persistStatus').classList.toggle('storage-error',value!=='granted');return value;}
async function init(){
  $('appContent').inert=true;bind();updateOnline();
  try{const x=await SieveStorage.initialize();db=x.db;rawCache=x.data;storageMeta=x.meta;legacyChanged=x.legacyChanged;markerOK=x.marker;storageReady=true;db.onversionchange=()=>{db.close();storageError(Error('保存DBが別の画面で更新されました。'));};
    if(rawCache[STORAGE_KEY]!==null){state=normalizeState(JSON.parse(rawCache[STORAGE_KEY]));setDraftBadge('下書き復元','saved');}else setDraftBadge('自動保存待機');
    if(legacyChanged)setDraftBadge('旧版変更あり','error');
  }catch(e){storageError(e);if(!storageReady)try{const l=SieveStorage.legacy();rawCache=l;if(l[STORAGE_KEY]!==null)state=normalizeState(JSON.parse(l[STORAGE_KEY]));}catch(_){} }
  try{applyState();}catch(e){storageError(e);}
  storageStatus();$('appContent').inert=false;refreshPersistence();registerServiceWorker();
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
