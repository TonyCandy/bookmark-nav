import { buildDataFromTree, renderHtml } from './gen.js';
import { deployToEdgeOne, deployToGithub, deployToVercel, deployToNetlify, deployToCloudflare } from './deploy.js';

const $ = (id) => document.getElementById(id);
let DATA = null;
let HTML = null;

// 每个目标的配置字段（id 前缀 -> storage 键，含默认值）
const TARGETS = {
  github: { fields: { ghtoken: { key: 'ghtoken', def: '' }, ghrepo: { key: 'ghrepo', def: 'TonyCandy/bookmark-nav' } } },
  edgeone: { fields: { token: { key: 'token', def: '' }, project: { key: 'project', def: 'bookmarks-nav' }, site: { key: 'site', def: 'china' } } },
  vercel: { fields: { vtoken: { key: 'vtoken', def: '' }, vproject: { key: 'vproject', def: 'bookmark-nav' } } },
  netlify: { fields: { ntoken: { key: 'ntoken', def: '' }, nproject: { key: 'nproject', def: 'bookmark-nav' } } },
  cloudflare: { fields: { ctoken: { key: 'ctoken', def: '' }, cproject: { key: 'cproject', def: 'bookmark-nav' } } },
};

function log(msg) {
  const box = $('log');
  box.style.display = 'block';
  box.textContent += `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}\n`;
  box.scrollTop = box.scrollHeight;
}
function showErr(msg) {
  const e = $('err');
  e.style.display = 'block';
  e.textContent = msg;
}
function hideErr() { $('err').style.display = 'none'; }

async function generate() {
  const roots = await chrome.bookmarks.getTree();
  DATA = buildDataFromTree(roots);
  const total = DATA.reduce((s, g) => s + g.count, 0);
  $('info').textContent = `已读取书签：${DATA.length} 个一级目录，共 ${total} 个书签`;
  HTML = renderHtml(DATA);
  return HTML;
}

// ---------- 启动 ----------
(async () => {
  const cfg = await chrome.storage.local.get(['target', 'lastUrl']);
  $('target').value = cfg.target || 'github'; // 默认 GitHub Pages
  toggleFields();
  // 加载所有目标的配置
  const allKeys = Object.values(TARGETS).flatMap((t) => Object.values(t.fields).map((f) => f.key));
  const vals = await chrome.storage.local.get(allKeys);
  for (const t of Object.values(TARGETS)) {
    for (const [id, f] of Object.entries(t.fields)) {
      const el = $(id);
      if (el.tagName === 'SELECT') el.value = vals[f.key] || f.def;
      else el.value = vals[f.key] || f.def;
      el.addEventListener('change', (e) => chrome.storage.local.set({ [f.key]: e.target.value.trim() }));
    }
  }
  if (cfg.lastUrl) {
    $('result').style.display = 'block';
    $('result').innerHTML = `上次部署：<a href="${cfg.lastUrl}" target="_blank">${cfg.lastUrl}</a>`;
  }
  try { await generate(); } catch (e) { $('info').textContent = '读取书签失败: ' + e.message; }
})();

// ---------- 目标切换 ----------
function toggleFields() {
  const t = $('target').value;
  for (const name of Object.keys(TARGETS)) {
    $(name + '-fields').style.display = name === t ? 'block' : 'none';
    $('hint-' + name).style.display = name === t ? 'block' : 'none';
  }
}
$('target').addEventListener('change', (e) => {
  chrome.storage.local.set({ target: e.target.value });
  toggleFields();
});

// ---------- 保存 index.htm 到本地 ----------
// Edge 对 downloads API 的子目录建议文件名支持不稳（会退化成"下载.htm"），
// 所以优先用系统另存为对话框（File System Access API），默认名 index.htm
async function saveViaPicker() {
  const handle = await window.showSaveFilePicker({
    suggestedName: 'index.htm',
    types: [{ description: '网页文件', accept: { 'text/html': ['.htm', '.html'] } }],
  });
  const writable = await handle.createWritable();
  await writable.write(new Blob([HTML], { type: 'text/html' }));
  await writable.close();
  return handle.name;
}
async function saveViaDownloads() {
  const bytes = new TextEncoder().encode(HTML);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  const dataUrl = 'data:text/html;charset=utf-8;base64,' + btoa(bin);
  await chrome.downloads.download({
    url: dataUrl, filename: '书签导航/index.htm', saveAs: false, conflictAction: 'overwrite',
  });
  return '下载\\书签导航\\index.htm';
}
$('save').addEventListener('click', async () => {
  hideErr();
  try {
    if (!HTML) await generate();
    const where = await saveViaPicker();
    log('index.htm 已保存: ' + where);
  } catch (e) {
    if (e && e.name === 'AbortError') return; // 用户取消对话框
    try {
      const where = await saveViaDownloads();
      log('index.htm 已保存: ' + where);
    } catch (e2) {
      showErr('保存失败: ' + (e2.message || e2));
    }
  }
});

// ---------- 本地预览 ----------
$('preview').addEventListener('click', async () => {
  hideErr();
  if (!HTML) await generate();
  await chrome.storage.local.set({ previewHtml: HTML });
  chrome.tabs.create({ url: 'viewer.html' });
});

// ---------- 一键部署 ----------
$('deploy').addEventListener('click', async () => {
  hideErr();
  const target = $('target').value;
  $('deploy').disabled = true;
  $('log').textContent = '';
  try {
    if (!HTML) await generate();
    let url = '';
    let note = '';

    if (target === 'github') {
      const ghtoken = $('ghtoken').value.trim();
      const ghrepo = $('ghrepo').value.trim();
      if (!ghtoken) { showErr('请先填入 GitHub Token（github.com → Settings → Developer settings → Personal access tokens）'); return; }
      if (!ghrepo || !ghrepo.includes('/')) { showErr('仓库名格式：用户名/仓库'); return; }
      const r = await deployToGithub({ token: ghtoken, repo: ghrepo, html: HTML, log });
      url = r.url;
    } else if (target === 'edgeone') {
      const token = $('token').value.trim();
      const project = $('project').value.trim() || 'bookmarks-nav';
      const site = $('site').value;
      if (!token) { showErr('请先填入 EdgeOne Pages API Token（控制台 → EdgeOne Pages → 设置 → API Token）'); return; }
      const r = await deployToEdgeOne({ token, projectName: project, site, html: HTML, log });
      url = r.url;
      if (r.gated) {
        note = `<br>↑ 立即可用的带鉴权地址（有效期有限）。裸域名 <a href="${r.domainUrl}" target="_blank">${r.domainUrl}</a>`
          + ` 因未备案会 401，长期裸域名访问需绑定已备案域名。`;
      }
    } else if (target === 'vercel') {
      const vtoken = $('vtoken').value.trim();
      const vproject = $('vproject').value.trim() || 'bookmark-nav';
      if (!vtoken) { showErr('请先填入 Vercel Token（vercel.com → Account Settings → Tokens）'); return; }
      const r = await deployToVercel({ token: vtoken, project: vproject, html: HTML, log });
      url = r.url;
    } else if (target === 'netlify') {
      const ntoken = $('ntoken').value.trim();
      const nproject = $('nproject').value.trim() || 'bookmark-nav';
      if (!ntoken) { showErr('请先填入 Netlify Token（app.netlify.com → User settings → Applications）'); return; }
      const r = await deployToNetlify({ token: ntoken, project: nproject, html: HTML, log });
      url = r.url;
    } else if (target === 'cloudflare') {
      const ctoken = $('ctoken').value.trim();
      const cproject = $('cproject').value.trim() || 'bookmark-nav';
      if (!ctoken) { showErr('请先填入 Cloudflare API Token（dash.cloudflare.com → My Profile → API Tokens）'); return; }
      const r = await deployToCloudflare({ token: ctoken, project: cproject, html: HTML, log });
      url = r.url;
    }

    chrome.storage.local.set({ lastUrl: url });
    $('result').style.display = 'block';
    $('result').innerHTML = `部署成功：<a href="${url}" target="_blank">${url}</a>` + note;
    log('🎉 全部完成');
  } catch (e) {
    log('部署失败 ✗');
    showErr(e.message);
  } finally {
    $('deploy').disabled = false;
  }
});
