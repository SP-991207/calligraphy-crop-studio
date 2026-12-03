// Each page owns its image, annotations, selection, input queue and undo history.
let pages = [], activePage = -1, pageBusy = false;
const pageControls = ['queue','newStyle','gridCols','gridRows','gridStyle','gridOrder','gridText','gridPadding',
  'autoLayout','autoRows','autoStartIndex','autoDirection','autoText','autoPrinted','autoThreshold','autoPadding','autoMerge'];
function readPageControls() {
  return Object.fromEntries(pageControls.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value]));
}
const initialPageControls = readPageControls();
function capturePage() {
  if (activePage < 0) return;
  pages[activePage] = {...project(true), ui: {selected, controls: readPageControls(), undo, redo,
    filter, search: $('search').value, onlyIssues: $('onlyIssues').checked}};
}
function currentPages() { capturePage(); return pages; }
function portablePages() {
  return currentPages().map(({ui, ...page}) => ({...page, controls: ui?.controls || page.controls || initialPageControls}));
}
function renderPages() {
  const picker = $('pageSelect'); picker.replaceChildren();
  if (!pages.length) picker.add(new Option('尚未添加图片', '-1'));
  for (let i=0;i<pages.length;i++) {
    const count=i===activePage?records.length:pages[i].records.length;
    picker.add(new Option(String(i+1).padStart(2,'0')+' · '+pages[i].source_name+' · '+count+' 字',String(i)));
  }
  picker.value=String(activePage); picker.disabled=!pages.length||pageBusy||!!autoCandidates.length;
  $('prevPage').disabled=activePage<=0||pageBusy||!!autoCandidates.length;
  $('nextPage').disabled=activePage<0||activePage>=pages.length-1||pageBusy||!!autoCandidates.length;
  $('removePage').disabled=activePage<0||pageBusy||!!autoCandidates.length;
  $('pageCount').textContent=pages.length?(activePage+1)+' / '+pages.length+' 页':'0 页';
  const total=pages.reduce((n,p,i)=>n+(i===activePage?records.length:p.records.length),0);
  $('workspaceStats').textContent=pages.length?'共 '+pages.length+' 页 · '+total+' 个字框；切页保留标注，离开前请保存项目。':'可一次添加多张；切换页面保留字框和标注。';
}
async function activatePage(index, decoded, capture=true) {
  if (!Number.isInteger(index)||index<0||index>=pages.length) return;
  const target=pages[index], im=decoded||await loadImage(target.imageData);
  if (im.width!==target.width||im.height!==target.height) throw new Error('项目原图尺寸与坐标不一致。');
  if(capture) capturePage();
  const wasDirty=dirty;
  await load(target.imageData,target,target.source_name,im);
  activePage=index; dirty=wasDirty;
  const saved=target.ui, controls={...initialPageControls,...target.controls,...saved?.controls};
  for(const id of pageControls) if($(id).type==='checkbox') $(id).checked=!!controls[id]; else $(id).value=controls[id];
  selected=records.some(r=>r.id===saved?.selected)?saved.selected:records[0]?.id||null;
  undo=saved?.undo||[];redo=saved?.redo||[];
  filter=saved?.filter||'全部';$('search').value=saved?.search||'';$('onlyIssues').checked=!!saved?.onlyIssues;
  for(const b of $('filters').children)b.classList.toggle('active',b.dataset.style===filter);
  $('saveState').textContent=dirty?'有改动 · 请保存项目':'';
  refresh();renderPages();
}
async function withPageBusy(text,action) {
  if(pageBusy)return;
  pageBusy=true;$('busyText').textContent=text;$('busy').style.display='flex';renderPages();
  try { await action(); } catch(e) {msg(e.message||'页面处理失败。');}
  finally {pageBusy=false;$('busy').style.display='none';renderPages();}
}
async function switchPage(index) {
  if(pageBusy||index===activePage)return;
  if(autoCandidates.length){msg('请先采用或放弃当前页的候选框，再切换页面。');renderPages();return;}
  await withPageBusy('正在打开图片页…',()=>activatePage(index));
}
$('pageSelect').onchange=e=>switchPage(Number(e.target.value));
$('prevPage').onclick=()=>switchPage(activePage-1);
$('nextPage').onclick=()=>switchPage(activePage+1);
$('imageFile').onchange=async e=>{
  const files=Array.from(e.target.files).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));e.target.value='';
  if(!files.length||pageBusy)return;
  if(autoCandidates.length){msg('请先采用或放弃当前页的候选框，再添加图片。');return;}
  if(files.length+pages.length>GlyphProject.limits.pages){msg('每个项目最多 40 页，请分批添加。');return;}
  if(files.reduce((n,f)=>n+f.size,0)+pages.reduce((n,p)=>n+GlyphProject.imageBytes(p.imageData),0)>GlyphProject.limits.imageBytes){msg('原图文件总量超过 200 MB，请拆成多个项目。');return;}
  await withPageBusy('正在添加图片…',async()=>{
    const added=[],errors=[];
    for(let i=0;i<files.length;i++){
      $('busyText').textContent='正在读取图片 '+(i+1)+' / '+files.length;
      try {
        const f=files[i],data=await readData(f),im=await loadImage(data);
        const p={format:'qianzi-crop-project',version:1,source_name:f.name,width:im.width,height:im.height,imageData:data,records:[],selected_ids:[]};
        GlyphProject.validatePage(p);added.push(p);
      } catch(err){errors.push(files[i].name+'：'+err.message);}
    }
    if(!added.length)throw new Error(errors[0]||'未添加图片。');
    GlyphProject.validatePages([...portablePages(),...added]);
    const first=pages.length;pages.push(...added);await activatePage(first);markDirty();
    msg('已添加 '+added.length+' 页，可切换后继续整理。'+(errors.length?'另有 '+errors.length+' 张未添加：'+errors[0]:''));
  });
};
function savedWorkspace() {
  const all=portablePages();
  // Keep the single-page format readable by version 0.1.
  return all.length===1?{...all[0],version:1}:GlyphProject.pack(all,activePage);
}
function saveProject() {
  if(autoCandidates.length){msg('请先采用或放弃候选框，再保存项目。');return;}
  try {
    const out=pages.length?savedWorkspace():project(true);
    download(new Blob([JSON.stringify(out,null,2)],{type:'application/json'}),clean(pages.length>1?'书法切割_'+pages.length+'页':sourceName.replace(/\.[^.]+$/,''))+'_切割项目.json');
    dirty=false;$('saveState').textContent='项目已导出';msg('项目已导出，包含全部页面的原图、字框和勾选。');
  } catch(e){msg(e.message);}
}
$('saveProject').onclick=saveProject;
$('projectFile').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file||pageBusy)return;
  if(autoCandidates.length){msg('请先采用或放弃候选框，再导入项目。');return;}
  try {
    if(file.size>300*1024*1024)throw new Error('项目文件过大，请拆成多个项目。');
    const parsed=GlyphProject.normalize(JSON.parse(await file.text()));
    // Older coordinate-only exports can still attach to the currently open source image.
    for(const page of parsed.pages)if(!page.imageData){
      if(parsed.pages.length===1&&page.width===image.width&&page.height===image.height&&page.source_name===sourceName)page.imageData=imageData;
      else throw new Error('JSON 未附原图。请先打开同名、同尺寸原图，再导入单页坐标。');
    }
    GlyphProject.validatePages(parsed.pages);
    await withPageBusy('正在核对项目中的原图…',async()=>{
      for(const page of parsed.pages){const im=await loadImage(page.imageData);if(im.width!==page.width||im.height!==page.height)throw new Error('项目原图尺寸与坐标不一致：'+page.source_name);}
      // Leave existing work untouched until every incoming image has been verified.
      $('busy').style.display='none';
      if(!await confirmReplace('导入项目将替换当前所有页面。未导出的改动会丢失。'))return;
      pages=parsed.pages;activePage=-1;dirty=false;await activatePage(parsed.activePage,undefined,false);msg('已恢复 '+pages.length+' 页项目。');
    });
  } catch(err){msg(err.message||'项目导入失败。');}
};
$('removePage').onclick=async()=>{
  if(activePage<0||pageBusy||autoCandidates.length)return;
  const oldDirty=dirty;dirty=true;
  const yes=await confirmReplace('移除“'+sourceName+'”将丢弃此页的图片和标注。可先保存全部项目作为备份。');
  dirty=oldDirty;if(!yes)return;
  await withPageBusy('正在移除图片页…',async()=>{
    pages.splice(activePage,1);const next=Math.min(activePage,pages.length-1);activePage=-1;
    if(next>=0)await activatePage(next,undefined,false);else await load(ORIGINAL,PRESET,PRESET.source_name);
    markDirty();renderPages();
  });
};
$('presetBtn').onclick=async()=>{
  if(pageBusy||autoCandidates.length){msg('请先采用或放弃候选框。');return;}
  if(!await confirmReplace('重置将清空所有页面。未导出的改动会丢失。'))return;
  await withPageBusy('正在重置工作台…',async()=>{pages=[];activePage=-1;await load(ORIGINAL,PRESET,PRESET.source_name);renderPages();});
};
$('loadDemo').onclick=async()=>{
  if(autoCandidates.length){msg('请先采用或放弃候选框。');return;}
  $('helpDialog').close();
  if(!await confirmReplace('演示项目将替换当前页面。未导出的改动会丢失。'))return;
  await withPageBusy('正在载入双页演示…',async()=>{
    const demo=[];
    for(let i=0;i<2;i++){
      const c=document.createElement('canvas');c.width=600;c.height=800;const dc=c.getContext('2d');
      dc.fillStyle=i?'#f3e8d2':'#fff8e9';dc.fillRect(0,0,c.width,c.height);dc.fillStyle='#302c25';
      dc.font='18px system-ui';dc.fillText('双页操作演示 · 模拟字块，非字帖范本',30,42);
      const text=i?'日月盈昃辰宿列張':'天地玄黃宇宙洪荒',rs=[];
      dc.font='70px serif';dc.textAlign='center';dc.textBaseline='middle';
      for(let k=0;k<8;k++){const x=k<4?400:180,y=150+(k%4)*155;dc.fillText(text[k],x,y);rs.push({id:'demo-'+k,index:k+1,char:text[k],label:text[k],style:k===7?'楷书':'隶书',box:[x-55,y-55,x+55,y+55],reviewed:false,note:'操作演示字块；不作为书法范本。'});}
      demo.push({format:'qianzi-crop-project',version:1,source_name:'演示页'+(i+1)+'.png',width:600,height:800,imageData:c.toDataURL('image/png'),records:rs,controls:{...initialPageControls,newStyle:'隶书',autoLayout:'隶书'}});
    }
    pages=demo;activePage=-1;dirty=false;await activatePage(0,undefined,false);msg('双页演示已载入：试试切换页面、调整字框和只导出隶书。');
  });
};
