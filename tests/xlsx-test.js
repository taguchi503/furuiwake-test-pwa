const assert=require('assert');
const X=require('../xlsx-lite.js');
const bytes=X.writeWorkbook([
  {name:'Test',rows:[[{v:'Title',s:2}],[],[{v:'A',s:1},{v:'B',s:1}],[{v:'hello',s:3},{v:123.45,s:3,t:'n'}]],widths:[20,15],merges:['A1:B1']},
  {name:'Data',rows:[[{v:'x',s:1},{v:'y',s:1}],[{v:1,s:3,t:'n'},{v:2,s:3,t:'n'}]]}
]);
assert.ok(bytes instanceof Uint8Array);
assert.ok(bytes.length>1000);
assert.equal(bytes[0],0x50);
assert.equal(bytes[1],0x4b);
console.log('xlsx generator tests: OK');
