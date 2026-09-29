'use strict';

(function(root,factory){
  const api=factory();
  if(typeof module==='object' && module.exports) module.exports=api;
  root.XlsxLite=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const enc=new TextEncoder();
  const crcTable=(()=>{
    const t=new Uint32Array(256);
    for(let n=0;n<256;n++){
      let c=n;
      for(let k=0;k<8;k++) c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);
      t[n]=c>>>0;
    }
    return t;
  })();

  function crc32(bytes){
    let c=0xffffffff;
    for(const b of bytes) c=crcTable[(c^b)&0xff]^(c>>>8);
    return (c^0xffffffff)>>>0;
  }
  function u16(n){const b=new Uint8Array(2);new DataView(b.buffer).setUint16(0,n,true);return b;}
  function u32(n){const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n>>>0,true);return b;}
  function concat(parts){
    const len=parts.reduce((a,b)=>a+b.length,0), out=new Uint8Array(len);let p=0;
    for(const b of parts){out.set(b,p);p+=b.length;}return out;
  }
  function dosDateTime(d=new Date()){
    const year=Math.max(1980,d.getFullYear());
    const date=((year-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate();
    const time=(d.getHours()<<11)|(d.getMinutes()<<5)|(d.getSeconds()>>1);
    return {date,time};
  }
  function zip(entries){
    const locals=[], centrals=[];let offset=0;
    const dt=dosDateTime();
    for(const entry of entries){
      const name=enc.encode(entry.name), data=typeof entry.data==='string'?enc.encode(entry.data):entry.data;
      const crc=crc32(data);
      const local=concat([
        u32(0x04034b50),u16(20),u16(0x0800),u16(0),u16(dt.time),u16(dt.date),u32(crc),u32(data.length),u32(data.length),u16(name.length),u16(0),name,data
      ]);
      const central=concat([
        u32(0x02014b50),u16(20),u16(20),u16(0x0800),u16(0),u16(dt.time),u16(dt.date),u32(crc),u32(data.length),u32(data.length),u16(name.length),u16(0),u16(0),u16(0),u16(0),u32(0),u32(offset),name
      ]);
      locals.push(local);centrals.push(central);offset+=local.length;
    }
    const centralDir=concat(centrals);
    const end=concat([u32(0x06054b50),u16(0),u16(0),u16(entries.length),u16(entries.length),u32(centralDir.length),u32(offset),u16(0)]);
    return concat([...locals,centralDir,end]);
  }

  function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));}
  function colName(n){let s='';while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;}
  function cellXml(cell,row,col){
    const ref=colName(col)+row;
    let v=cell, s=0, t='';
    if(cell && typeof cell==='object' && !Array.isArray(cell) && Object.prototype.hasOwnProperty.call(cell,'v')){v=cell.v;s=Number(cell.s||0);t=cell.t||'';}
    if(v===null || v===undefined || v==='') return `<c r="${ref}" s="${s}"/>`;
    if(t==='n' || (t!== 's' && typeof v==='number' && Number.isFinite(v))) return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
    return `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }
  function sheetXml(sheet){
    const rows=sheet.rows||[];
    const widths=sheet.widths||[];
    const cols=widths.length?`<cols>${widths.map((w,i)=>`<col min="${i+1}" max="${i+1}" width="${Number(w)||12}" customWidth="1"/>`).join('')}</cols>`:'';
    const sheetData=rows.map((r,ri)=>`<row r="${ri+1}">${(r||[]).map((c,ci)=>cellXml(c,ri+1,ci+1)).join('')}</row>`).join('');
    const merges=(sheet.merges||[]).length?`<mergeCells count="${sheet.merges.length}">${sheet.merges.map(m=>`<mergeCell ref="${esc(m)}"/>`).join('')}</mergeCells>`:'';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${cols}<sheetData>${sheetData}</sheetData>${merges}</worksheet>`;
  }
  function stylesXml(){
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="11"/><name val="Yu Gothic"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Yu Gothic"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD9EAF7"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0B5CAB"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFB7C6D4"/></left><right style="thin"><color rgb="FFB7C6D4"/></right><top style="thin"><color rgb="FFB7C6D4"/></top><bottom style="thin"><color rgb="FFB7C6D4"/></bottom><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
  function workbookXml(sheets){
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${esc(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`;
  }
  function workbookRels(sheets){
    const sheetRels=sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels}<Relationship Id="rId${sheets.length+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  }
  function contentTypes(sheets){
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  }
  function rootRels(){return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;}

  function writeWorkbook(sheets){
    if(!Array.isArray(sheets) || !sheets.length) throw new Error('At least one sheet is required.');
    const entries=[
      {name:'[Content_Types].xml',data:contentTypes(sheets)},
      {name:'_rels/.rels',data:rootRels()},
      {name:'xl/workbook.xml',data:workbookXml(sheets)},
      {name:'xl/_rels/workbook.xml.rels',data:workbookRels(sheets)},
      {name:'xl/styles.xml',data:stylesXml()}
    ];
    sheets.forEach((s,i)=>entries.push({name:`xl/worksheets/sheet${i+1}.xml`,data:sheetXml(s)}));
    return zip(entries);
  }
  return {writeWorkbook};
});
