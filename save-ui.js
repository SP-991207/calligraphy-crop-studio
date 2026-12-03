function pruneMarked(){const valid=new Set(records.map(r=>r.id));marked=new Set([...marked].filter(id=>valid.has(id)));}
function updateSaveControls(){
  pruneMarked();const pending=autoCandidates.length>0,v=visible(),n=v.filter(r=>marked.has(r.id)).length,hidden=marked.size-n;
  $('selectionCount').textContent='已勾选 '+marked.size+' 个'+(hidden?'（另有 '+hidden+' 个不在当前列表）':'');
  $('selectVisible').checked=v.length>0&&n===v.length;$('selectVisible').indeterminate=n>0&&n<v.length;$('selectVisible').disabled=!v.length||pending;
  $('clearMarked').disabled=!marked.size||pending;
  $('exportAll').disabled=pending||!(records.length||pages.some(p=>p.records.length));
}
function toggleMarked(id,checked){if(autoCandidates.length)return;if(checked)marked.add(id);else marked.delete(id);renderList();draw();}
$('selectVisible').onchange=()=>{const checked=$('selectVisible').checked;for(const r of visible())if(checked)marked.add(r.id);else marked.delete(r.id);renderList();draw();};
$('clearMarked').onclick=()=>{marked.clear();renderList();draw();};
function savePlan(){
  const scope=document.querySelector('input[name="saveScope"]:checked')?.value||'current',style=$('saveStyle').value,format=$('saveFormat').value;
  if(scope==='workspace')return GlyphProject.exportPlan(portablePages(),{style,format});
  return GlyphExport.createPlan(records.filter(r=>style==='全部'||r.style===style),{scope,currentId:selected,selectedIds:[...marked],format});
}
const planCount=p=>p.recordCount??p.records.length;
function updateSaveSummary(){
  try{
    const p=savePlan(),count=planCount(p),raw=p.format==='labeled'?0:count,labeled=p.format==='raw'?0:count;
    $('saveSummary').textContent='本次保存 '+count+' 个字框，生成 '+raw+' 张原图裁片、'+labeled+' 张带释文图片。'+(p.scope==='workspace'?'按原页序号分文件夹，各页再按书体分类。':p.kind==='zip'?'将打包为 ZIP，并附 CSV 索引和坐标 JSON。':'将保存为一张 PNG 图片。');
    $('saveConfirm').disabled=false;$('saveConfirm').textContent=p.kind==='zip'?'准备 ZIP':'准备 PNG';
  }catch(e){$('saveSummary').textContent=e.message;$('saveConfirm').disabled=true;}
}
function openSaveDialog(){
  if(autoCandidates.length){msg('请先采用或放弃候选框，再保存图片。');return;}pruneMarked();capturePage();
  $('scopeCurrent').disabled=!current();$('scopeSelected').disabled=!marked.size;$('scopeAll').disabled=!records.length;
  const total=pages.reduce((n,p)=>n+p.records.length,0);$('scopeWorkspace').disabled=!total;
  $('scopeCurrentCount').textContent=current()?current().label+' · '+current().style:'未选择';
  $('scopeSelectedCount').textContent=marked.size+' 个';$('scopeAllCount').textContent=records.length+' 个';$('scopeWorkspaceCount').textContent=pages.length+' 页 · '+total+' 个';
  const old=document.querySelector('input[name="saveScope"]:checked');
  if(!old||old.disabled)(current()?$('scopeCurrent'):marked.size?$('scopeSelected'):records.length?$('scopeAll'):$('scopeWorkspace')).checked=true;
  // Follow an explicitly chosen list filter; otherwise keep the previous export style.
  if(filter!=='全部')$('saveStyle').value=filter;
  updateSaveSummary();$('saveDialog').showModal();
}
for(const r of document.querySelectorAll('input[name="saveScope"]'))r.onchange=updateSaveSummary;
$('saveFormat').onchange=updateSaveSummary;$('saveStyle').onchange=updateSaveSummary;
$('saveCancel').onclick=()=>$('saveDialog').close();$('exportAll').onclick=openSaveDialog;
let preparedFileURL=null;
function offerSavedFile(blob,name,plan){
  if(preparedFileURL)URL.revokeObjectURL(preparedFileURL);preparedFileURL=URL.createObjectURL(blob);
  $('zipLink').href=preparedFileURL;$('zipLink').download=name;$('zipLink').textContent=plan.kind==='zip'?'下载 ZIP':'下载 PNG';
  $('readyTitle').textContent=plan.kind==='zip'?'切割图片包已备好':'单字图片已备好';
  $('zipSummary').textContent=({current:'当前单字',selected:'勾选的多个字',all:'本页全部',workspace:'所有页面'}[plan.scope])+'：'+planCount(plan)+' 个字框，'+plan.imageCount+' 张图片。'+(plan.scope==='workspace'?'已按页面和书体分文件夹。':plan.kind==='zip'?'附本次范围的 CSV 索引和坐标 JSON。':'');
  $('zipDialog').showModal();
}
$('zipClose').onclick=()=>$('zipDialog').close();
$('saveConfirm').onclick=async()=>{
  let plan;try{plan=savePlan();}catch(e){msg(e.message);return;}
  const source=sourceName,sourceWidth=image.width,sourceHeight=image.height;
  $('saveDialog').close();$('busyText').textContent='正在准备保存图片…';$('busy').style.display='flex';await new Promise(resolve=>setTimeout(resolve,0));
  try{
    if(plan.kind==='png'){
      const labeled=plan.variants[0]==='labeled',r=plan.records[0];offerSavedFile(await png(cropCanvas(r,labeled)),GlyphExport.fileName(r,labeled),plan);
    }else{
      let lastYield=performance.now(),cachedPage=null,cachedImage=null;
      const getPNG=async(r,labeled,sourceImage=image)=>{
        if(performance.now()-lastYield>35){await new Promise(resolve=>setTimeout(resolve,0));lastYield=performance.now();}
        return new Uint8Array(await (await png(cropCanvas(r,labeled,sourceImage))).arrayBuffer());
      };
      const onProgress=(n,total)=>$('busyText').textContent='正在准备图片 '+n+' / '+total;
      const files=plan.scope==='workspace'?await GlyphProject.buildFiles(plan,{onProgress,getPNG:async(page,r,labeled)=>{
        if(cachedPage!==page){cachedImage=await loadImage(page.imageData);cachedPage=page;}
        return getPNG(r,labeled,cachedImage);
      }}):await GlyphExport.buildFiles(plan,{sourceName:source,width:sourceWidth,height:sourceHeight,getPNG,onProgress});
      const name=plan.scope==='workspace'?'书法切割_'+plan.pages.length+'页_'+plan.style:clean(source.replace(/\.[^.]+$/,''))+'_'+({current:'当前单字',selected:'勾选',all:'本页全部'}[plan.scope])+planCount(plan)+'字';
      offerSavedFile(GlyphExport.makeZip(files),name+'_'+plan.format+'.zip',plan);
    }
  }catch(e){msg('保存失败：'+e.message);}finally{$('busy').style.display='none';}
};
