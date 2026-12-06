import { buildDataFromTree, renderHtml } from './gen.js';
import { deployToEdgeOne, deployToGithub } from './deploy.js';

const $ = (id) => document.getElementById(id);
let DATA = null;
let HTML = null;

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
  const cfg = await chrome.storage.local.get(['token', 'project', 'site', 'lastUrl', 'target', 'ghtoken', 'ghrepo']);
  $('token').value = cfg.token || '';
  $('project').value = cfg.project || 'bookmarks-nav';
  $('site').value = cfg.site || 'china';
  $('target').value = cfg.target || 'edgeone';
  $('ghtoken').value = cfg.ghtoken || '';
  $('ghrepo').value = cfg.ghrepo || 'TonyCandy/bookmark-nav';
  toggleFields();
  if (cfg.lastUrl) {
    $('result').style.display = 'block';
    $('result').innerHTML = `上次部署：<a href="${cfg.lastUrl}" target="_blank">${cfg.lastUrl}</a>`;
  }
  try { await generate(); } catch (e) { $('info').textContent = '读取书签失败: ' + e.message; }
})();

// ---------- 目标切换 ----------
function toggleFields() {
  const t = $('target').value;
  $('edgeone-fields').style.display = t === 'edgeone' ? 'block' : 'none';
  $('github-fields').style.display = t === 'github' ? 'block' : 'none';
  $('hint-edgeone').style.display = t === 'edgeone' ? 'block' : 'none';
  $('hint-github').style.display = t === 'github' ? 'block' : 'none';
}
$('target').addEventListener('change', (e) => {
  chrome.storage.local.set({ target: e.target.value });
  toggleFields();
});

// ---------- 保存设置 ----------
$('token').addEventListener('change', (e) => chrome.storage.local.set({ token: e.target.value.trim() }));
$('project').addEventListener('change', (e) => chrome.storage.local.set({ project: e.target.value.trim() }));
$('site').addEventListener('change', (e) => chrome.storage.local.set({ site: e.target.value }));
$('ghtoken').addEventListener('change', (e) => chrome.storage.local.set({ ghtoken: e.target.value.trim() }));
$('ghrepo').addEventListener('change', (e) => chrome.storage.local.set({ ghrepo: e.target.value.trim() }));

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
    if (target === 'github') {
      const ghtoken = $('ghtoken').value.trim();
      const ghrepo = $('ghrepo').value.trim();
      if (!ghtoken) { showErr('请先填入 GitHub Token（github.com → Settings → Developer settings → Personal access tokens）'); return; }
      if (!ghrepo || !ghrepo.includes('/')) { showErr('仓库名格式：用户名/仓库'); return; }
      const r = await deployToGithub({ token: ghtoken, repo: ghrepo, html: HTML, log });
      url = r.url;
    } else {
      const token = $('token').value.trim();
      const project = $('project').value.trim() || 'bookmarks-nav';
      const site = $('site').value;
      if (!token) { showErr('请先填入 EdgeOne Pages API Token（控制台 → EdgeOne Pages → 设置 → API Token）'); return; }
      const r = await deployToEdgeOne({ token, projectName: project, site, html: HTML, log });
      url = r.url;
      const { domainUrl, gated } = r;
      if (gated) {
        setTimeout(() => {
          $('result').style.display = 'block';
          $('result').innerHTML += `<br>↑ 立即可用的带鉴权地址（有效期有限）。裸域名 <a href="${domainUrl}" target="_blank">${domainUrl}</a>`
            + ` 因未备案会 401，长期裸域名访问需绑定已备案域名或改用国际站。`;
        }, 0);
      }
    }
    chrome.storage.local.set({ lastUrl: url });
    $('result').style.display = 'block';
    $('result').innerHTML = `部署成功：<a href="${url}" target="_blank">${url}</a>`;
  } catch (e) {
    log('部署失败 ✗');
    showErr(e.message);
  } finally {
    $('deploy').disabled = false;
  }
});
