import { buildDataFromTree, renderHtml, encryptHtml } from './gen.js';
import { deployToEdgeOne, deployToGithub, deployToVercel, deployToNetlify, deployToCloudflare } from './deploy.js';

const $ = (id) => document.getElementById(id);
let DATA = null;
let HTML = null;

// 每个目标的配置字段（元素 id -> storage 键，含默认值）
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

// 只信任 http(s) 地址，避免把 API / 存储里的字符串当作 HTML 插进弹窗
function httpUrl(u) {
  try {
    const x = new URL(u);
    return (x.protocol === 'https:' || x.protocol === 'http:') ? x.href : null;
  } catch (e) {
    return null;
  }
}
function setResult(url, prefix, extraNode) {
  const box = $('result');
  const safe = httpUrl(url);
  box.replaceChildren();
  if (!safe) { box.style.display = 'none'; return; }
  box.style.display = 'block';
  box.append(prefix);
  const a = document.createElement('a');
  a.href = safe;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = safe;
  box.append(a);
  if (extraNode) box.append(extraNode);
}

async function generate() {
  const roots = await chrome.bookmarks.getTree();
  DATA = buildDataFromTree(roots);
  const total = DATA.reduce((s, g) => s + g.count, 0);
  $('info').textContent = `已读取书签：${DATA.length} 个一级目录，共 ${total} 个书签`;
  HTML = renderHtml(DATA);
  return HTML;
}

// ---------- 生成最终输出：可选访问密码（保存/预览/部署三个按钮共用） ----------
// 每次都重新生成，保证加密状态跟随当前密码框；密码只读不存储
async function buildOutput() {
  const plain = await generate();
  const pw = $('pw').value;
  if (!pw) return plain;
  if (pw.length < 4) {
    showErr('访问密码至少 4 位');
    return null;
  }
  const locked = await encryptHtml(plain, pw);
  $('info').textContent += ' · 已加密（访问需输密码）';
  return locked;
}

// ---------- 启动 ----------
(async () => {
  const cfg = await chrome.storage.local.get(['target', 'lastUrl']);
  $('target').value = cfg.target || 'github'; // 默认 GitHub Pages
  toggleFields();
  const allKeys = Object.values(TARGETS).flatMap((t) => Object.values(t.fields).map((f) => f.key));
  const vals = await chrome.storage.local.get(allKeys);
  for (const t of Object.values(TARGETS)) {
    for (const [id, f] of Object.entries(t.fields)) {
      const el = $(id);
      el.value = vals[f.key] || f.def;
      el.addEventListener('change', (e) => chrome.storage.local.set({ [f.key]: e.target.value.trim() }));
    }
  }
  if (cfg.lastUrl) setResult(cfg.lastUrl, '上次部署：');
  try { await generate(); } catch (e) { $('info').textContent = '读取书签失败: ' + e.message; }
})();

// ---------- 目标切换 ----------
function toggleFields() {
  const t = $('target').value;
  for (const name of Object.keys(TARGETS)) {
    const box = $(name + '-fields');
    if (box) box.style.display = name === t ? 'block' : 'none';
  }
}
$('target').addEventListener('change', (e) => {
  chrome.storage.local.set({ target: e.target.value });
  toggleFields();
});

// ---------- 生成 index.htm 的两种本地保存方式 ----------
function toDataUrl(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return 'data:text/html;charset=utf-8;base64,' + btoa(bin);
}

// 存到下载文件夹（平铺文件名 index.htm——Edge 对带子目录的建议名会强制改名）
async function saveToDownloads() {
  const id = await chrome.downloads.download({
    url: toDataUrl(HTML), filename: 'index.htm', saveAs: false, conflictAction: 'overwrite',
  });
  // 轮询等下载完成，拿到真实本地路径
  for (let i = 0; i < 20; i++) {
    const [item] = await chrome.downloads.search({ id });
    if (item && item.state === 'complete') return item.filename;
    if (item && item.state === 'interrupted') throw new Error('下载被中断: ' + (item.error || ''));
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('等待下载完成超时');
}

// 另存为对话框（用户选位置）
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

// ---------- 「保存」按钮 ----------
$('save').addEventListener('click', async () => {
  hideErr();
  try {
    HTML = await buildOutput();
    if (!HTML) return;
    const where = await saveViaPicker();
    log('index.htm 已保存: ' + where);
  } catch (e) {
    if (e && e.name === 'AbortError') return; // 用户取消对话框
    try {
      const where = await saveToDownloads();
      log('index.htm 已保存: ' + where);
    } catch (e2) {
      showErr('保存失败: ' + (e2.message || e2));
    }
  }
});

// ---------- 「本地预览」：storage + preview.html（沙箱内 document.write） ----------
$('preview').addEventListener('click', async () => {
  hideErr();
  try {
    HTML = await buildOutput();
    if (!HTML) return;
    await chrome.storage.local.set({ previewHtml: HTML });
    chrome.tabs.create({ url: chrome.runtime.getURL('preview.html') });
    log('已打开预览页');
  } catch (e) {
    showErr('预览失败: ' + (e.message || e));
  }
});

// ---------- 一键部署 ----------
$('deploy').addEventListener('click', async () => {
  hideErr();
  const target = $('target').value;
  $('deploy').disabled = true;
  $('log').textContent = '';
  try {
    HTML = await buildOutput();
    if (!HTML) return;
    let url = '';
    let noteNode = null;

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
        const bare = httpUrl(r.domainUrl);
        if (bare) {
          noteNode = document.createElement('div');
          noteNode.append(document.createTextNode('↑ 立即可用的带鉴权地址（有效期有限）。裸域名 '));
          const a = document.createElement('a');
          a.href = bare;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = bare;
          noteNode.append(a, document.createTextNode(' 因未备案会 401，长期裸域名访问需绑定已备案域名。'));
        }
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

    await chrome.storage.local.set({ lastUrl: url });
    setResult(url, '部署成功：', noteNode);
    log('🎉 全部完成');
  } catch (e) {
    log('部署失败 ✗');
    showErr(e.message);
  } finally {
    $('deploy').disabled = false;
  }
});
