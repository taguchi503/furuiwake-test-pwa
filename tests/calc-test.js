const assert=require('assert');
const C=require('../calc-core.js');

function near(a,b,tol=1e-8){ assert.ok(Math.abs(a-b)<=tol, `${a} != ${b}`); }

// 元Excel 1件目：プリセット初期値との照合
{
  const r=C.calc(3249,{37.5:0,19:641,4.75:705,2.36:783,0.425:480,0.075:425},'M-40');
  assert.equal(r.status,'pass');
  const by=s=>r.rows.find(x=>x.sieve===s);
  near(by(19).passingPct,80.27085257002155);
  near(by(4.75).passingPct,58.57186826715913);
  near(by(2.36).passingPct,34.47214527546937);
  near(by(0.425).passingPct,19.698368728839644);
  near(by(0.075).passingPct,6.617420744844568);
  near(r.pan,215);
}

// 37.5mm残留を100%固定にしない
{
  const r=C.calc(1000,{37.5:30,19:0,4.75:0,2.36:0,0.425:0,0.075:0},'M-40');
  near(r.rows[0].passingPct,97);
  assert.equal(r.rows[0].judgement,'pass');
}

// 設計外
{
  const r=C.calc(1000,{37.5:100,19:0,4.75:0,2.36:0,0.425:0,0.075:0},'M-40');
  assert.equal(r.rows[0].passingPct,90);
  assert.equal(r.status,'fail');
}

// 合計重量超過
{
  const r=C.calc(100,{37.5:50,19:50,4.75:10,2.36:0,0.425:0,0.075:0},'M-40');
  assert.equal(r.status,'error');
  assert.ok(r.pan<0);
}

// C-40/RC-40の設計プリセット分岐
{
  const c=C.calc(1000,{37.5:0,19:300,4.75:400,2.36:100,0.425:50,0.075:50},'C-40');
  assert.deepEqual(c.rows.find(x=>x.sieve===19).specMin,50);
  assert.deepEqual(c.rows.find(x=>x.sieve===19).specMax,80);
  assert.equal(c.rows.find(x=>x.sieve===0.425).judgement,'-');
}

// 自由設定：設定したふるいだけ判定対象
{
  const limits={37.5:[90,100],19:[50,90]};
  const r=C.calc(1000,{37.5:0,19:200,4.75:200,2.36:200,0.425:100,0.075:100},'CUSTOM',limits);
  assert.equal(r.status,'pass');
  assert.equal(r.rows.find(x=>x.sieve===19).judgement,'pass');
  assert.equal(r.rows.find(x=>x.sieve===4.75).judgement,'-');
}

// 自由設定：設計値が全て空欄なら設計値未設定
{
  const r=C.calc(1000,{37.5:0,19:200,4.75:200,2.36:200,0.425:100,0.075:100},'CUSTOM',{});
  assert.equal(r.status,'no-design');
}

// 堤体材：河川土工マニュアル本文の細粒分15～50%を初期値として判定
{
  const preset=C.presetLimits('LEVEE-B');
  assert.deepEqual(preset[0.075],[15,50]);
  const ok=C.calc(1000,{37.5:0,19:100,4.75:200,2.36:100,0.425:200,0.075:200},'LEVEE-B'); // pan=200 -> 20%
  assert.equal(ok.rows.find(x=>x.sieve===0.075).passingPct,20);
  assert.equal(ok.status,'pass');
  const ng=C.calc(1000,{37.5:0,19:100,4.75:200,2.36:100,0.425:250,0.075:300},'LEVEE-B'); // pan=50 -> 5%
  assert.equal(ng.status,'fail');
  assert.ok(!ok.curve.some(x=>x.sieve===53),'堤体材では未測定の53mm=100%を仮定しない');
}

// 設計値入力の異常を検知
{
  const r=C.calc(1000,{37.5:0,19:0,4.75:0,2.36:0,0.425:0,0.075:0},'CUSTOM',{19:[90,50]});
  assert.equal(r.status,'error');
  assert.ok(r.errors.some(x=>x.includes('設計下限')));
}

// 許容残留重量のマイナス表示を0へ補正
{
  const a=C.allowedRetention(1000,400,20,50);
  assert.equal(a.min,100);
  assert.equal(a.max,400);
  const b=C.allowedRetention(1000,900,20,50);
  assert.equal(b.impossible,true);
  assert.equal(b.min,0);
  assert.equal(b.max,0);
}

console.log('calc tests: OK');
