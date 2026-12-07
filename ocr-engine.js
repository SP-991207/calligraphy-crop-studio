// OCR result handling is independent of the recognizer and never changes source pixels.
const GlyphOCR = (() => {
  'use strict';
  const copy = v => JSON.parse(JSON.stringify(v));
  const text = value => Array.from(String(value || '').normalize('NFC')).filter(c => /[\p{L}\p{N}]/u.test(c)).join('');
  const confidence = value => Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Number(value))) : 0;
  const blank = r => !r.label?.trim() || ['待定', '未识别', '□', '?', '？'].includes(r.label.trim());
  function targets(records, {scope, currentId, selectedIds = [], onlyBlank = true}) {
    if (!['current', 'selected', 'page'].includes(scope)) throw new Error('识别范围无效。');
    const ids = new Set(selectedIds);
    const out = records.filter(r => (scope === 'page' || (scope === 'current' ? r.id === currentId : ids.has(r.id))) && !r.reviewed && (!onlyBlank || blank(r)));
    if (!out.length) throw new Error('没有可识别的字框：请先建立或选择字框；已校对的字会保留，已有释文需取消“仅识别待定字”。');
    if (out.length > 500) throw new Error('一次最多识别 500 个字框，请勾选后分批识别。');
    return copy(out);
  }
  function proposal(record, result, language) {
    const recognized = text(result?.text), usable = Array.from(recognized).length === 1;
    const alternative = result?.secondary ? text(result.secondary.text) : '', disagreement = !!result?.secondary && alternative !== recognized;
    return {id: record.id, oldLabel: record.label, oldChar: record.char, oldBox: [...record.box],
      text: recognized, alternative, confidence: confidence(result?.confidence), language, usable,
      selected: usable && !disagreement && confidence(result?.confidence) >= 70,
      warning: !recognized ? '未识别到文字' : !usable ? '识别到多个字，请检查切框' : disagreement ? '交叉校验不同：'+(alternative||'未识别')+'；需复核' : confidence(result?.confidence) < 70 ? '置信度偏低，需复核' : '仍需人工校对'};
  }
  const intersects = (a, b) => {
    const area = Math.max(0, Math.min(a[2],b[2])-Math.max(a[0],b[0])) * Math.max(0, Math.min(a[3],b[3])-Math.max(a[1],b[1]));
    return area / Math.max(1, Math.min((a[2]-a[0])*(a[3]-a[1]), (b[2]-b[0])*(b[3]-b[1]))) > .45;
  };
  function boundaryTargets(boxes,{width,height,inputWidth,inputHeight,existing=[]}){
    if(![width,height,inputWidth,inputHeight].every(v=>Number.isFinite(v)&&v>0))throw new Error('OCR 图片尺寸无效。');
    return boxes.map((item,i)=>{
      const b=item.box;
      if(!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite))return null;
      const box=[Math.max(0,Math.floor(b[0]*width/inputWidth)),Math.max(0,Math.floor(b[1]*height/inputHeight)),Math.min(width,Math.ceil(b[2]*width/inputWidth)),Math.min(height,Math.ceil(b[3]*height/inputHeight))];
      return box[2]>box[0]&&box[3]>box[1]&&!existing.some(r=>intersects(r.box,box))?{id:'ocr-new-'+i,box,label:'待定',char:'待定',flags:item.flags||[]}:null;
    }).filter(Boolean);
  }
  function pageSymbols(data, {width, height, inputWidth, inputHeight, direction = 'vertical', existing = [], language}) {
    if (![width,height,inputWidth,inputHeight].every(v => Number.isFinite(v) && v > 0)) throw new Error('OCR 图片尺寸无效。');
    const items = [];
    for (const b of data?.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) for (const s of w.symbols || []) {
      const recognized = text(s.text), box = s.bbox;
      if (Array.from(recognized).length !== 1 || !box || ![box.x0,box.y0,box.x1,box.y1].every(Number.isFinite) || box.x1 <= box.x0 || box.y1 <= box.y0) continue;
      const mapped = [Math.max(0,Math.floor(box.x0*width/inputWidth)-3), Math.max(0,Math.floor(box.y0*height/inputHeight)-3),
        Math.min(width,Math.ceil(box.x1*width/inputWidth)+3), Math.min(height,Math.ceil(box.y1*height/inputHeight)+3)];
      if (mapped[2]<=mapped[0] || mapped[3]<=mapped[1] || existing.some(r=>intersects(r.box,mapped)) || items.some(r=>intersects(r.box,mapped))) continue;
      const score=Math.min(confidence(s.confidence),confidence(w.confidence??s.confidence));
      items.push({id:'ocr-'+items.length, text:recognized, box:mapped, confidence:score, language, usable:true,
        selected:score>=70, warning:score<70?'置信度偏低，需复核':'仍需人工校对'});
    }
    if (items.length > 1500) throw new Error('整页识别结果过多，请缩小图片范围，或先分格后识别。');
    // Cluster columns/rows by character centers, then order within each group.
    const vertical = direction === 'vertical';
    const axis = r => vertical ? (r.box[0]+r.box[2])/2 : (r.box[1]+r.box[3])/2;
    const extents = items.map(r=>vertical?r.box[2]-r.box[0]:r.box[3]-r.box[1]).sort((a,b)=>a-b);
    const tolerance = Math.max(4,(extents[Math.floor(extents.length/2)]||10)*.55), groups=[];
    items.sort((a,b)=>vertical?axis(b)-axis(a):axis(a)-axis(b));
    for (const item of items) {
      let group = groups.find(g=>Math.abs(g.axis-axis(item))<=tolerance);
      if(!group){group={axis:axis(item),items:[]};groups.push(group);}group.items.push(item);
    }
    return groups.flatMap(g=>g.items.sort((a,b)=>vertical?a.box[1]-b.box[1]:a.box[0]-b.box[0]));
  }
  function metadata(p) { return {engine:'Tesseract.js 6.0.1', language:p.language, text:p.text, alternative:p.alternative||'', confidence:p.confidence}; }
  function apply(records, proposals, selectedIds) {
    const ids = new Set(selectedIds), out = copy(records); let count=0, skipped=0;
    for(const p of proposals) {
      if(!ids.has(p.id)||!p.usable||Array.from(text(p.text)).length!==1)continue;
      const r=out.find(r=>r.id===p.id);
      if(!r||r.reviewed||r.label!==p.oldLabel||r.char!==p.oldChar||r.box.join(',')!==p.oldBox.join(',')){skipped++;continue;}
      r.label=p.text;r.char=p.text;r.reviewed=false;r.ocr=metadata(p);
      r.auto_flags=[...new Set([...(r.auto_flags||[]),'OCR释文待复核'])];count++;
    }
    return {records:out,count,skipped};
  }
  return {text,confidence,blank,targets,proposal,pageSymbols,boundaryTargets,apply,metadata};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=GlyphOCR;
