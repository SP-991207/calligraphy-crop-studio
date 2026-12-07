// Recognition is opt-in. Only model/runtime downloads use the network; source pixels stay local.
let ocrLibraryPromise=null, ocrSession=null, ocrPreview=null;
function loadOCRLibrary(){
  if(window.Tesseract)return Promise.resolve(window.Tesseract);
  if(ocrLibraryPromise)return ocrLibraryPromise;
  ocrLibraryPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js';
    script.integrity='sha384-r1ru3tcf6FhnCFR4B7pIFG+BhFF9LlFtz/P1y4pblWn3AGs9y3lBx5SKLNf4+rED';script.crossOrigin='anonymous';script.dataset.ocrRuntime='true';
    const timer=setTimeout(()=>fail(),30000);
    function fail(){clearTimeout(timer);script.remove();ocrLibraryPromise=null;reject(new Error('识别组件下载失败或超时，请检查网络后重试。'));}
    script.onerror=fail;script.onload=()=>{clearTimeout(timer);if(window.Tesseract)resolve(window.Tesseract);else fail();};document.head.append(script);
  });return ocrLibraryPromise;
}
function prepareOCRImage(source,box,invert=false,whole=false){
  const [x,y,x2,y2]=box,w=x2-x,h=y2-y;
  const ratio=whole?Math.min(1,3600/Math.max(w,h),Math.sqrt(12000000/(w*h))):Math.min(4,Math.max(1,180/Math.max(w,h)),900/Math.max(w,h));
  const iw=Math.max(1,Math.round(w*ratio)),ih=Math.max(1,Math.round(h*ratio)),pad=whole?0:Math.max(12,Math.round(Math.max(iw,ih)*.12));
  const c=document.createElement('canvas');c.width=iw+pad*2;c.height=ih+pad*2;const dc=c.getContext('2d',{willReadFrequently:true});
  dc.fillStyle='#fff';dc.fillRect(0,0,c.width,c.height);dc.drawImage(source,x,y,w,h,pad,pad,iw,ih);
  const pixels=dc.getImageData(pad,pad,iw,ih);
  for(let i=0;i<pixels.data.length;i+=4){let gray=Math.round(.299*pixels.data[i]+.587*pixels.data[i+1]+.114*pixels.data[i+2]);if(invert)gray=255-gray;pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=gray;}
  dc.putImageData(pixels,pad,pad);return c;
}
function cancelOCR(){
  const session=ocrSession;if(!session)return;session.cancelled=true;
  session.abort?.(new Error('本次识别已取消，已有字框和释文未改动。'));
  if(session.worker)session.worker.terminate().catch(()=>{});
}
$('ocrStop').onclick=cancelOCR;
function ocrAwait(promise,session,ms,label){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error(label+'超时，请缩小图片或分批识别后重试。')),ms);
    session.abort=error=>{clearTimeout(timer);reject(error);};
    promise.then(value=>{clearTimeout(timer);if(session.cancelled)reject(new Error('本次识别已取消。'));else resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
}
function openOCR(){
  if(pageBusy||ocrSession)return;
  if(autoCandidates.length){msg('请先采用或放弃字界候选框，再执行 OCR。');return;}
  if(imageData===ORIGINAL&&!records.length&&!pages.length){msg('请先添加字帖图片，或在帮助中载入双页演示。');return;}
  pruneMarked();$('ocrCurrent').disabled=!current();$('ocrMarked').disabled=!marked.size;$('ocrPage').disabled=!records.length;
  const chosen=document.querySelector('input[name="ocrScope"]:checked');
  if(!chosen||chosen.disabled)(current()?$('ocrCurrent'):records.length?$('ocrPage'):$('ocrWhole')).checked=true;
  $('ocrNewStyle').value=$('newStyle').value;updateOCRScope();$('ocrDialog').showModal();
}
$('ocrBtn').onclick=openOCR;$('ocrCancel').onclick=()=>$('ocrDialog').close();
function updateOCRScope(){
  const whole=$('ocrWhole').checked;$('ocrWholeOptions').hidden=!whole;$('ocrBlankRow').hidden=whole;$('ocrCrossCheckRow').hidden=whole&&$('ocrDirection').value==='horizontal';
  $('ocrScopeNote').textContent=whole?'整页模式追加识别到的单字框；已有字框不覆盖。生成结果仍需检查字序和字界。':'已有字框逐个识别，保留原图坐标；已校对的字始终跳过。';
}
for(const radio of document.querySelectorAll('input[name="ocrScope"]'))radio.onchange=updateOCRScope;
$('ocrDirection').onchange=updateOCRScope;
$('ocrRun').onclick=async()=>{
  if(ocrSession||pageBusy)return;
  const scope=document.querySelector('input[name="ocrScope"]:checked')?.value;
  const baseLanguage=$('ocrLanguage').value,direction=$('ocrDirection').value,invert=$('ocrInvert').checked,style=$('ocrNewStyle').value,crossCheck=$('ocrCrossCheck').checked;
  if(!['chi_tra','chi_sim','eng'].includes(baseLanguage)||!['vertical','horizontal'].includes(direction)||!STYLES.includes(style))return;
  let tasks;
  try{tasks=scope==='whole'?[]:GlyphOCR.targets(records,{scope,currentId:selected,selectedIds:[...marked],onlyBlank:$('ocrBlank').checked});}
  catch(e){msg(e.message);return;}
  const language=baseLanguage,verticalPage=scope==='whole'&&direction==='vertical';
  const source=image,sourceData=imageData,sourcePage=activePage;
  const session={cancelled:false,worker:null,abort:null};ocrSession=session;pageBusy=true;renderPages();
  $('ocrDialog').close();$('ocrStop').hidden=false;$('busy').style.display='flex';$('busyText').textContent='正在下载识别组件与字库，首次使用可能需要较长时间…';
  try{
    if(verticalPage){
      $('busyText').textContent='正在从墨迹寻找竖排单字字界…';await new Promise(resolve=>setTimeout(resolve,20));
      const ratio=Math.min(1,1800/Math.max(source.width,source.height));
      const c=document.createElement('canvas');c.width=Math.max(1,Math.round(source.width*ratio));c.height=Math.max(1,Math.round(source.height*ratio));
      const dc=c.getContext('2d',{willReadFrequently:true});dc.fillStyle='#fff';dc.fillRect(0,0,c.width,c.height);dc.drawImage(source,0,0,c.width,c.height);
      let pixels=dc.getImageData(0,0,c.width,c.height);
      if(invert)for(let i=0;i<pixels.data.length;i+=4){pixels.data[i]=255-pixels.data[i];pixels.data[i+1]=255-pixels.data[i+1];pixels.data[i+2]=255-pixels.data[i+2];}
      const detected=GlyphBoundaryDetector.detect(pixels,{layout:style,rows:0,padding:4,threshold:Number($('autoThreshold').value)||110,direction:'rtl'});
      tasks=GlyphOCR.boundaryTargets(detected.boxes,{width:source.width,height:source.height,inputWidth:c.width,inputHeight:c.height,existing:records});
      if(!tasks.length)throw new Error('没有找到可追加的竖排单字框。请先用“自动找字界”或“按区域分格”校准，再选择本页字框识别。');
      if(tasks.length>500)throw new Error('竖排候选超过 500 个，请先建立字框并分批勾选识别。');
      if(tasks.length+records.length>5000)throw new Error('本页字框数量将超过 5000，请分批处理。');
    }
    const library=await ocrAwait(loadOCRLibrary(),session,35000,'识别组件下载');
    const workerPromise=library.createWorker(language,1,{
      workerPath:'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js',
      corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.1.2',
      langPath:'https://cdn.jsdelivr.net/npm/@tesseract.js-data/'+language+'/4.0.0_best_int',
      logger:m=>{if(session.cancelled||ocrSession!==session)return;if(m.status==='loading language traineddata')$('busyText').textContent='正在下载字库 '+Math.round((m.progress||0)*100)+'%（图片不会上传）';},
      errorHandler:e=>session.abort?.(new Error(String(e?.message||e||'识别组件执行失败。')))
    });
    workerPromise.then(worker=>{session.worker=worker;if(session.cancelled||ocrSession!==session)worker.terminate().catch(()=>{});},()=>{});
    const worker=await ocrAwait(workerPromise,session,120000,'字库初始化');
    const glyphPSM=baseLanguage==='eng'?'10':'13';
    await ocrAwait(worker.setParameters({tessedit_pageseg_mode:scope==='whole'&&!verticalPage?'3':glyphPSM,user_defined_dpi:'300'}),session,10000,'识别参数设置');
    let results;
    if(scope==='whole'&&!verticalPage){
      $('busyText').textContent='正在识别整页文字…';const c=prepareOCRImage(source,[0,0,source.width,source.height],invert,true);
      const {data}=await ocrAwait(worker.recognize(c,{rotateAuto:false},{text:true,blocks:true}),session,120000,'整页识别');
      results=GlyphOCR.pageSymbols(data,{width:source.width,height:source.height,inputWidth:c.width,inputHeight:c.height,direction,existing:records,language});
      if(results.length+records.length>5000)throw new Error('采用后将超过本页 5000 个字框，请缩小范围。');
    }else{
      results=[];
      for(let i=0;i<tasks.length;i++){
        if(session.cancelled)throw new Error('本次识别已取消。');
        $('busyText').textContent='正在识别字框 '+(i+1)+' / '+tasks.length+'，原有释文尚未改动';
        const c=prepareOCRImage(source,tasks[i].box,invert);
        await ocrAwait(worker.setParameters({tessedit_pageseg_mode:glyphPSM}),session,10000,'识别参数设置');
        const {data}=await ocrAwait(worker.recognize(c,{}, {text:true}),session,45000,'单字识别');
        if(crossCheck){
          await ocrAwait(worker.setParameters({tessedit_pageseg_mode:glyphPSM==='10'?'13':'10'}),session,10000,'交叉校验设置');
          const secondary=await ocrAwait(worker.recognize(c,{}, {text:true}),session,45000,'单字交叉校验');data.secondary=secondary.data;
        }
        const p=GlyphOCR.proposal(tasks[i],data,language);
        if(verticalPage){p.box=tasks[i].box;delete p.oldLabel;if(tasks[i].flags.length){p.warning+='；字界需复核';p.selected=false;}}
        results.push(p);
      }
    }
    if(session.cancelled)throw new Error('本次识别已取消。');
    if(!results.length)throw new Error('未找到可追加的单字。已有框覆盖处已跳过；请检查版式，或先建立字框后逐字识别。');
    ocrPreview={scope,style,results,sourceData,sourcePage};renderOCRResults();$('ocrPreviewDialog').showModal();
  }catch(e){msg(session.cancelled?'本次识别已取消，原有字框和释文未改动。':'OCR 未完成：'+(e.message||'请检查网络后重试。'));}
  finally{
    session.cancelled=true;if(session.worker)session.worker.terminate().catch(()=>{});
    ocrSession=null;pageBusy=false;$('ocrStop').hidden=true;$('busy').style.display='none';renderPages();
  }
};
function renderOCRResults(){
  const body=$('ocrResults');body.replaceChildren();
  for(const [i,p] of ocrPreview.results.entries()){
    const row=document.createElement('tr'),box=document.createElement('input');box.type='checkbox';box.checked=p.selected;box.disabled=!p.usable;box.dataset.ocrId=p.id;
    box.setAttribute('aria-label','采用第'+(i+1)+'项识别结果');box.onchange=updateOCRCount;
    const cell=document.createElement('td');cell.append(box);row.append(cell);const thumbnail=document.createElement('canvas');thumbnail.width=48;thumbnail.height=48;const tc=thumbnail.getContext('2d'),b=p.oldBox||p.box,w=b[2]-b[0],h=b[3]-b[1],ratio=Math.min(48/w,48/h);tc.drawImage(image,b[0],b[1],w,h,(48-w*ratio)/2,(48-h*ratio)/2,w*ratio,h*ratio);const imageCell=document.createElement('td');imageCell.append(thumbnail);row.append(imageCell);
    for(const value of [i+1,p.oldLabel||'新字框',p.text||'—',Math.round(p.confidence)+' / 100',p.warning]){const td=document.createElement('td');td.textContent=value;row.append(td);}body.append(row);
  }
  const usable=ocrPreview.results.filter(p=>p.usable).length;
  $('ocrResultNote').textContent='识别 '+ocrPreview.results.length+' 项，可采用 '+usable+' 项。评分仅为引擎参考值，不等于正确率；低于 70 分或交叉校验不一致时默认不勾选。采用后全部标为待复核。';updateOCRCount();
}
function chosenOCRIds(){return Array.from($('ocrResults').querySelectorAll('input:checked')).map(e=>e.dataset.ocrId);}
function updateOCRCount(){$('ocrApply').textContent='采用所选 '+chosenOCRIds().length+' 项';$('ocrApply').disabled=!chosenOCRIds().length;}
$('ocrSelectAll').onclick=()=>{for(const check of $('ocrResults').querySelectorAll('input:not(:disabled)'))check.checked=true;updateOCRCount();};
$('ocrSelectNone').onclick=()=>{for(const check of $('ocrResults').querySelectorAll('input'))check.checked=false;updateOCRCount();};
$('ocrDiscard').onclick=()=>{$('ocrPreviewDialog').close();ocrPreview=null;};
$('ocrPreviewDialog').addEventListener('cancel',()=>{ocrPreview=null;});
$('ocrApply').onclick=()=>{
  const preview=ocrPreview;if(!preview)return;
  if(preview.sourceData!==imageData||preview.sourcePage!==activePage){msg('图片页已改变，请重新识别。');return;}
  const ids=chosenOCRIds();if(!ids.length)return;
  let count=0,skipped=0;
  if(preview.scope==='whole'){
    const selectedSet=new Set(ids),proposals=preview.results.filter(p=>selectedSet.has(p.id)&&p.usable);
    if(records.length+proposals.length>5000){msg('本页最多 5000 个字框。');return;}
    checkpoint();const start=nextIndex(preview.style);
    for(const [i,p] of proposals.entries()){
      const r=newRecord(p.box,preview.style,start+i,p.text);r.ocr=GlyphOCR.metadata(p);r.auto_flags=['OCR释文与字界待复核'];records.push(r);count++;
    }
  }else{
    const applied=GlyphOCR.apply(records,preview.results,ids);count=applied.count;skipped=applied.skipped;
    if(count){checkpoint();records=applied.records;}
  }
  $('ocrPreviewDialog').close();ocrPreview=null;
  if(count){markDirty();refresh();}
  msg('已采用 '+count+' 项 OCR 结果，请逐字复核；可撤销。'+(skipped?'另有 '+skipped+' 项因原字框已改变而跳过。':''));
};
