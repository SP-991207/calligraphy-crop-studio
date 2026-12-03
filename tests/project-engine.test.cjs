const assert=require('node:assert/strict');
const P=require('../project-engine.js'), E=require('../export-engine.js');
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=';
const record=(id,style='隶书')=>({id,index:1,char:'君',label:'君',style,box:[1,2,30,40],reviewed:false});
const page=(name='第1页.png')=>({format:'qianzi-crop-project',version:1,source_name:name,width:100,height:200,imageData:png,records:[record('same-id')],selected_ids:['same-id'],controls:{queue:'天地',newStyle:'隶书'}});
const a=page('同名.png'),b=page('同名.png');b.records.push(record('regular','楷书'));
// Old single-page files and new styles round-trip without sharing annotations.
for(const style of P.styles)assert.doesNotThrow(()=>P.validatePage({...a,records:[record('a',style)]}));
assert.equal(P.normalize(a).pages.length,1);
const packed=P.pack([a,b],1), restored=P.normalize(JSON.parse(JSON.stringify(packed)));
assert.equal(restored.activePage,1);assert.deepEqual(restored.pages[0].selected_ids,['same-id']);
assert.equal(restored.pages[0].controls.queue,'天地');
restored.pages[0].records[0].box[0]=9;assert.equal(restored.pages[1].records[0].box[0],1);assert.equal(a.records[0].box[0],1);
assert(!('ui' in P.normalize({...a,ui:{undo:[{records:[]}]}}).pages[0]));
// Validate the entire incoming workspace before callers replace any current work.
assert.throws(()=>P.normalize({...packed,active_page:2}),/序号/);
assert.throws(()=>P.normalize({...packed,pages:[a,{...b,width:0}]}),/有效/);
assert.throws(()=>P.normalize({...packed,pages:[a,{...b,imageData:undefined}]}),/缺少原图/);
assert.throws(()=>P.pack(Array(41).fill(a),0),/40/);
assert.throws(()=>P.validatePage({...a,records:[record('dup'),record('dup')]}),/重复/);
assert.throws(()=>P.validatePage({...a,records:[{...record('bad'),box:[-1,0,2,2]}]}),/越界/);
assert.throws(()=>P.validatePage({...a,imageData:'https://example.com/remote.png'}),/有效/);
assert.throws(()=>P.validatePage({...a,imageData:'data:image/svg+xml;base64,AAAA'}),/有效/);
// Repeated IDs/names on separate pages must still export as distinct paths.
const plan=P.exportPlan([a,b],{style:'隶书',format:'both'});
assert.equal(plan.recordCount,2);assert.equal(plan.imageCount,4);assert.equal(plan.pages.length,2);
a.records[0].label='改';assert.equal(plan.pages[0].plan.records[0].label,'君');
assert.throws(()=>P.exportPlan([b],{style:'篆书'}),/没有符合/);
assert.throws(()=>P.exportPlan([b],{style:'不存在'}),/书体/);
assert.throws(()=>P.exportPlan([b],{format:'jpeg'}),/无效/);
(async()=>{
 const calls=[],progress=[];
 const files=await P.buildFiles(plan,{getPNG:async(page,r,labeled)=>{calls.push({name:page.source_name,style:r.style,box:r.box,labeled});return new Uint8Array(Buffer.from(png.split(',')[1],'base64'));},onProgress:(n,total)=>progress.push([n,total])});
 assert.equal(calls.length,4);assert(calls.every(c=>c.style==='隶书'));assert(calls.every(c=>c.box.join(',')==='1,2,30,40'));
 assert.deepEqual(progress,[[1,4],[2,4],[3,4],[4,4]]);
 assert.equal(files.filter(f=>f.name.endsWith('.png')).length,4);assert.equal(new Set(files.map(f=>f.name)).size,files.length);
 assert(files.some(f=>f.name.startsWith('001_同名/原图单字/隶书/')));assert(files.some(f=>f.name.startsWith('002_同名/原图单字/隶书/')));
 for(const f of files.filter(f=>f.name.endsWith('.json'))){const meta=JSON.parse(new TextDecoder().decode(f.data));assert.equal(meta.width,100);assert.equal(meta.records.length,1);assert.equal(meta.records[0].style,'隶书');}
 const zip=E.makeZip(files);assert.equal(new DataView(await zip.arrayBuffer()).getUint32(0,true),0x04034b50);
 console.log('PASS: legacy/multi-page round-trip, independent state, new styles, validation, snapshots, cross-page style export, unique paths and coordinates');
})().catch(e=>{console.error(e);process.exitCode=1;});
