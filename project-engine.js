// Portable project validation and multi-page export. No DOM or network dependency.
const GlyphProject = (() => {
  'use strict';
  const E = typeof module !== 'undefined' && module.exports ? require('./export-engine.js') : GlyphExport;
  const styles = Object.freeze(['楷书', '草书', '隶书', '行书', '篆书', '释文', '其他']);
  const limits = Object.freeze({pages: 40, pixels: 80000000, records: 5000, imageBytes: 200 * 1024 * 1024});
  const copy = value => JSON.parse(JSON.stringify(value));
  const safeName = value => String(value || '未命名').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 60);
  const imagePattern = /^data:image\/(?:jpeg|png|webp|bmp);base64,[A-Za-z0-9+/=\r\n]+$/i;
  const imageBytes = data => typeof data === 'string' ? Math.ceil((data.length - data.indexOf(',') - 1) * .75) : 0;
  function validatePage(p) {
    if (!p || p.format !== 'qianzi-crop-project' || !Array.isArray(p.records) || p.records.length > limits.records ||
        !Number.isInteger(p.width) || !Number.isInteger(p.height) || p.width < 1 || p.height < 1 || p.width * p.height > limits.pixels ||
        typeof p.source_name !== 'string' || (p.imageData !== undefined && (typeof p.imageData !== 'string' || !imagePattern.test(p.imageData)))) {
      throw new Error('不是有效的单字切割项目，或图片尺寸超出限制。');
    }
    const seen = new Set();
    for (const r of p.records) {
      if (!r || typeof r.id !== 'string' || !r.id || seen.has(r.id) || !styles.includes(r.style) ||
          typeof r.char !== 'string' || typeof r.label !== 'string' || !Number.isInteger(r.index) || r.index < 1 || r.index > 99999 ||
          !Array.isArray(r.box) || r.box.length !== 4 || r.box.some(v => !Number.isInteger(v)) || r.box[0] < 0 || r.box[1] < 0 ||
          r.box[2] > p.width || r.box[3] > p.height || r.box[2] <= r.box[0] || r.box[3] <= r.box[1]) {
        throw new Error('项目含无效、越界或重复字框。');
      }
      seen.add(r.id);
    }
    return p;
  }
  function validatePages(pages, requireImages = true) {
    if (!Array.isArray(pages) || !pages.length || pages.length > limits.pages) throw new Error('一个多页项目需要 1–40 张图片。');
    let bytes = 0;
    for (const p of pages) {
      validatePage(p);
      if (requireImages && !p.imageData) throw new Error('多页项目缺少原图，请使用“保存项目”生成的完整 JSON。');
      bytes += imageBytes(p.imageData);
    }
    if (bytes > limits.imageBytes) throw new Error('原图文件总量超过 200 MB，请拆成多个项目。');
    return pages;
  }
  function normalize(input) {
    // Runtime UI/history is never accepted from untrusted project files.
    const portable = page => { const {ui, ...data} = page; return copy(data); };
    if (input?.format === 'qianzi-crop-project') return {pages: [portable(validatePage(input))], activePage: 0};
    if (input?.format !== 'qianzi-crop-workspace' || input.version !== 2) throw new Error('不支持的项目格式。');
    validatePages(input.pages);
    if (!Number.isInteger(input.active_page) || input.active_page < 0 || input.active_page >= input.pages.length) throw new Error('当前页序号无效。');
    return {pages: input.pages.map(portable), activePage: input.active_page};
  }
  function pack(pages, activePage) {
    validatePages(pages);
    if (!Number.isInteger(activePage) || activePage < 0 || activePage >= pages.length) throw new Error('当前页序号无效。');
    return {format: 'qianzi-crop-workspace', version: 2, active_page: activePage, pages: copy(pages)};
  }
  function exportPlan(pages, {style = '全部', format = 'raw'} = {}) {
    validatePages(pages);
    if (style !== '全部' && !styles.includes(style)) throw new Error('书体选项无效。');
    if (!['raw', 'labeled', 'both'].includes(format)) throw new Error('保存选项无效。');
    const selected = pages.map((page, index) => {
      const records = page.records.filter(r => style === '全部' || r.style === style);
      return records.length ? {page, index, plan: E.createPlan(records, {scope: 'all', format})} : null;
    }).filter(Boolean);
    const count = selected.reduce((n, p) => n + p.plan.records.length, 0);
    if (!count) throw new Error('所有页面中没有符合书体条件的字框。');
    const imageCount = selected.reduce((n, p) => n + p.plan.imageCount, 0);
    if (imageCount > 10000) throw new Error('一次最多导出 10000 张图片，请按页或书体分批保存。');
    return {scope: 'workspace', format, style, pages: copy(selected), records: [], recordCount: count,
      imageCount, kind: 'zip'};
  }
  async function buildFiles(plan, {getPNG, onProgress = () => {}}) {
    const files = [], enc = new TextEncoder(); let done = 0, bytes = 0;
    for (const entry of plan.pages) {
      const {page, index} = entry;
      const folder = String(index + 1).padStart(3, '0') + '_' + safeName(page.source_name.replace(/\.[^.]+$/, '')) + '/';
      const pageFiles = await E.buildFiles(entry.plan, {sourceName: page.source_name, width: page.width, height: page.height,
        getPNG: (r, labeled) => getPNG(page, r, labeled), onProgress: () => onProgress(++done, plan.imageCount)});
      bytes += pageFiles.reduce((n, f) => n + f.data.byteLength, 0);
      if (bytes > 512 * 1024 * 1024) throw new Error('导出包超过 512 MB，请按页或书体分批保存。');
      files.push(...pageFiles.map(f => ({name: folder + f.name, data: f.data})));
    }
    files.push({name: '多页导出说明.txt', data: enc.encode('按原页序号分文件夹，各页内再按书体分文件夹。\n书体范围：' + plan.style + '\n共 ' + plan.recordCount + ' 个字框、' + plan.imageCount + ' 张 PNG。\n各页附 CSV 与原图坐标；完整原图和全部标注请另行“保存项目”。\n')});
    return files;
  }
  return {styles, limits, imageBytes, validatePage, validatePages, normalize, pack, exportPlan, buildFiles};
})();
if (typeof module !== 'undefined' && module.exports) module.exports = GlyphProject;
