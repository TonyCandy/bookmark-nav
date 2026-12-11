// gen.js —— 书签树转数据 + 生成导航页 HTML（popup 与 background 共用）

const TOOLBAR_NAMES = ['收藏夹栏', '书签栏', 'Bookmarks bar', 'Favorites bar', '收藏夹'];
const OTHER_NAMES = ['其他收藏夹', '其他书签', 'Other bookmarks', 'Mobile bookmarks', '移动设备收藏夹'];

// chrome.bookmarks 树 -> 导航页数据结构
function buildDataFromTree(roots) {
  const top = roots[0].children || [];

  let toolbar = null;
  for (const f of top) {
    if (!f.url && f.children && f.children.length) {
      toolbar = f;
      if (TOOLBAR_NAMES.includes(f.title)) break;
    }
  }

  const groups = [];
  const loose = [];
  if (toolbar) {
    for (const it of toolbar.children) {
      if (it.url) loose.push(it);
      else groups.push(it);
    }
  }
  if (loose.length) groups.push({ title: '未分类', children: loose });

  // 其他书签/移动端书签也收进来
  const others = [];
  for (const f of top) {
    if (f === toolbar || f.url) continue;
    if (OTHER_NAMES.includes(f.title) && f.children) others.push(...f.children);
    else if (!toolbar && f.children) others.push(...f.children);
  }
  if (others.length) groups.push({ title: '其他书签', children: others });

  const toNode = (node) => {
    if (node.url) {
      return { t: 'b', n: (node.title || node.url).trim(), u: node.url };
    }
    const c = (node.children || []).map(toNode).filter(Boolean);
    return { t: 'f', n: node.title.trim(), c };
  };

  let data = groups.map(toNode);
  const stripEmpty = (n) => {
    if (n.t === 'b') return n;
    n.c = n.c.map(stripEmpty).filter((x) => x.t === 'b' || x.c.length);
    return n;
  };
  data = data.map(stripEmpty).filter((g) => g.c.length);

  const setCount = (n) => {
    if (n.t === 'f') n.count = n.c.reduce((s, x) => s + setCount(x), 0);
    return n.t === 'b' ? 1 : n.count;
  };
  data.forEach(setCount);
  return data;
}

// ---------- 页面模板（与 convert.py 同款） ----------
function pageScript(DATA) {
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hash = (h) => {
    let x = 0;
    for (const ch of h) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
    return 'hsl(' + (x % 360) + ',65%,52%)';
  };
  let cur = 0;
  function renderNav() {
    document.getElementById('nav').innerHTML = DATA.map((g, i) =>
      '<div class="nav-item' + (i === cur ? ' on' : '') + '" data-i="' + i + '">'
      + '<span>' + esc(g.n) + '</span><span class="ct">' + g.count + '</span></div>').join('');
  }
  function cards(list) {
    return list.map((b) => {
      let dom = '';
      try { dom = new URL(b.u).hostname; } catch (e) {}
      const col = hash(dom);
      const ch = esc(b.n).slice(0, 1);
      return '<a class="card" href="' + esc(b.u) + '" target="_blank" rel="noopener">'
        + '<img alt="" loading="lazy" referrerpolicy="no-referrer" src="https://' + esc(dom) + '/favicon.ico"'
        + ' onerror="av(this,\'' + ch + '\',\'' + col + '\')">'
        + '<span class="nm">' + esc(b.n) + '</span></a>';
    }).join('');
  }
  function renderGroup(node) {
    let html = '';
    const dirs = node.c.filter((x) => x.t === 'f');
    const links = node.c.filter((x) => x.t === 'b');
    if (links.length) html += '<div class="sec"><div class="grid">' + cards(links) + '</div></div>';
    for (const d of dirs) {
      html += '<div class="sec"><div class="sec-h"><h2>' + esc(d.n)
        + '</h2><span class="ct">' + d.count + ' 个</span></div>'
        + renderGroup(d) + '</div>';
    }
    return html;
  }
  function av(img, ch, col) {
    const s = document.createElement('span');
    s.className = 'av';
    s.style.background = col;
    s.textContent = ch;
    img.replaceWith(s);
  }
  function render() {
    const c = document.getElementById('content');
    if (cur < 0) { c.innerHTML = '<div class="empty">没有书签</div>'; return; }
    const g = DATA[cur];
    c.innerHTML = renderGroup(g) || '<div class="empty">此目录为空</div>';
  }
  document.getElementById('search').addEventListener('input', function () {
    const q = this.value.trim().toLowerCase(), c = document.getElementById('content');
    if (!q) { render(); return; }
    const hits = [];
    (function walk(n, path) {
      for (const ch of n.c) {
        if (ch.t === 'b') {
          if (ch.n.toLowerCase().includes(q) || ch.u.toLowerCase().includes(q)) hits.push({ b: ch, p: path });
        } else walk(ch, path.concat(ch.n));
      }
    })({ c: DATA }, []);
    c.innerHTML = hits.length ? '<div class="sec"><div class="grid">'
      + hits.map((h) => '<div><a class="card" href="' + esc(h.b.u) + '" target="_blank" rel="noopener">'
        + '<span class="nm">' + esc(h.b.n) + '</span></a><div class="path">' + esc(h.p.join(' / '))
        + '</div></div>').join('') + '</div></div>'
      : '<div class="empty">未找到匹配的书签</div>';
  });
  document.getElementById('nav').addEventListener('click', (e) => {
    const it = e.target.closest('.nav-item');
    if (!it) return;
    cur = +it.dataset.i;
    renderNav();
    render();
    document.querySelector('.main').scrollIntoView({ behavior: 'smooth' });
  });
  const tBtn = document.getElementById('theme');
  const setTheme = (d) => {
    document.documentElement.classList.toggle('dark', d);
    tBtn.textContent = d ? '☀️' : '🌙';
    try { localStorage.setItem('bm-dark', d ? '1' : '0'); } catch (e) {}
  };
  tBtn.onclick = () => setTheme(!document.documentElement.classList.contains('dark'));
  try { setTheme(localStorage.getItem('bm-dark') === '1'); } catch (e) { setTheme(false); }
  renderNav();
  render();
}

const PAGE_CSS = `:root{--bg:#f4f5f7;--card:#ffffff;--txt:#1f2328;--sub:#7a828c;--line:#e6e8eb;--acc:#4f6ef7;--acc-soft:#eef1ff;--hov:#f6f7fb;--shadow:0 1px 3px rgba(0,0,0,.06)}
html.dark{--bg:#16181d;--card:#1f2228;--txt:#e8eaed;--sub:#8b929c;--line:#2d3138;--acc:#7c96ff;--acc-soft:#262c3d;--hov:#262a32;--shadow:0 1px 3px rgba(0,0,0,.4)}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--txt);font-size:14px}
a{color:inherit;text-decoration:none}
.layout{display:flex;max-width:1280px;margin:0 auto;min-height:100vh}
.sidebar{width:200px;flex-shrink:0;padding:20px 0;position:sticky;top:0;height:100vh;overflow-y:auto;border-right:1px solid var(--line)}
.brand{font-weight:700;font-size:17px;padding:0 18px 14px;display:flex;align-items:center;gap:8px}
.brand i{display:inline-block;width:10px;height:10px;border-radius:3px;background:linear-gradient(135deg,#4f6ef7,#9b5cf6)}
.nav-item{display:flex;justify-content:space-between;align-items:center;padding:9px 18px;cursor:pointer;color:var(--sub);transition:.15s;border-left:3px solid transparent}
.nav-item:hover{color:var(--txt);background:var(--hov)}
.nav-item.on{color:var(--acc);background:var(--acc-soft);border-left-color:var(--acc);font-weight:600}
.nav-item .ct{font-size:11px;opacity:.7}
.main{flex:1;min-width:0;padding:18px 26px 40px}
.topbar{display:flex;gap:12px;align-items:center;margin-bottom:20px}
#search{flex:1;max-width:420px;padding:9px 14px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--txt);outline:none;font-size:14px}
#search:focus{border-color:var(--acc)}
#theme{border:1px solid var(--line);background:var(--card);color:var(--txt);border-radius:8px;padding:8px 12px;cursor:pointer;font-size:14px}
.sec{margin-bottom:26px}
.sec-h{display:flex;align-items:baseline;gap:8px;margin-bottom:10px}
.sec-h h2{font-size:16px;font-weight:700}
.sec-h .ct{font-size:12px;color:var(--sub)}
.sec .sec .sec-h h2{font-size:13px;color:var(--sub)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
.card{display:flex;align-items:center;gap:9px;padding:9px 11px;background:var(--card);border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);transition:.15s;min-width:0}
.card:hover{border-color:var(--acc);transform:translateY(-1px)}
.card .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.card img,.av{width:18px;height:18px;border-radius:4px;flex-shrink:0;object-fit:contain}
.av{display:flex;align-items:center;justify-content:center;color:#fff;font-size:11px;font-weight:700;border-radius:4px}
.path{font-size:11px;color:var(--sub);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.empty{color:var(--sub);text-align:center;padding:60px 0}
.foot{text-align:center;color:var(--sub);font-size:12px;margin-top:30px}
@media (max-width:760px){
.layout{flex-direction:column}
.sidebar{width:100%;height:auto;position:static;display:flex;overflow-x:auto;padding:10px;border-right:none;border-bottom:1px solid var(--line);gap:4px}
.brand{display:none}
.nav-item{white-space:nowrap;border-left:none;border-radius:8px;border:1px solid var(--line);padding:6px 12px}
.nav-item.on{border-color:var(--acc)}
.nav-item .ct{display:none}
.main{padding:14px}
}`;

function renderHtml(data) {
  const total = data.reduce((s, g) => s + g.count, 0);
  const payload = JSON.stringify(data).replace(/<\//g, '<\\/');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>书签导航</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<div class="layout">
  <aside class="sidebar">
    <div class="brand"><i></i>书签导航</div>
    <nav id="nav"></nav>
  </aside>
  <main class="main">
    <div class="topbar">
      <input id="search" type="search" placeholder="搜索书签…">
      <button id="theme" title="切换深浅色">🌙</button>
    </div>
    <div id="content"></div>
    <div class="foot">由浏览器书签自动生成 · ${total} 个书签</div>
  </main>
</div>
<script>(${pageScript.toString()})(${payload});<\/script>
</body>
</html>`;
}

// ---------- 可选访问密码：整页加密（思路同 staticrypt：密码只是解密钥匙，无密码拿到的只是密文） ----------
const PBKDF2_ITERATIONS = 150000;

function bytesToB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function deriveKey(password, salt, usage) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

// 整页 AES-256-GCM 加密，输出自包含的加密 HTML（访问页只有密码框 + 确定 + 错误提示）
async function encryptHtml(html, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, 'encrypt');
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(html)));
  const packed = new Uint8Array(28 + ct.length);
  packed.set(salt, 0);
  packed.set(iv, 16);
  packed.set(ct, 28);
  return renderLockedPage(bytesToB64(packed));
}

// 解密脚本（经 toString() 内嵌进加密页，必须自包含：不能引用外层任何变量）
function unlockScript(payload) {
  const err = document.getElementById('err');
  const showErr = (msg) => { err.textContent = msg; err.style.display = 'block'; };
  async function unlock(pw) {
    const bin = atob(payload);
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
    const salt = raw.slice(0, 16);
    const iv = raw.slice(16, 28);
    const ct = raw.slice(28);
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: 150000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
    document.open();
    document.write(new TextDecoder().decode(plain));
    document.close();
  }
  const run = () => {
    err.style.display = 'none';
    if (!window.crypto || !crypto.subtle) {
      showErr('当前环境不支持解密，请通过 https 或本地文件打开');
      return;
    }
    const pw = document.getElementById('pw').value;
    if (!pw) { showErr('请输入密码'); return; }
    unlock(pw).catch(() => showErr('密码错误'));
  };
  document.getElementById('go').addEventListener('click', run);
  document.getElementById('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') run(); });
  document.getElementById('pw').focus();
}

function renderLockedPage(payloadB64) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>书签导航</title>
<style>
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;background:#f4f5f7}
.box{background:#fff;border:1px solid #e6e8eb;border-radius:8px;padding:22px;width:240px}
#pw{width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid #e6e8eb;border-radius:7px;font-size:14px;outline:none}
#pw:focus{border-color:#4f6ef7}
#go{width:100%;margin-top:10px;padding:9px 0;border:none;border-radius:7px;background:#4f6ef7;color:#fff;font-size:14px;cursor:pointer}
#err{color:#c0392b;font-size:12px;margin-top:8px;display:none}
</style>
</head>
<body>
<div class="box">
  <input id="pw" type="password" placeholder="请输入访问密码" autocomplete="off">
  <button id="go">确定</button>
  <div id="err"></div>
</div>
<script>(${unlockScript.toString()})("${payloadB64}");<\/script>
</body>
</html>`;
}

export { buildDataFromTree, renderHtml, encryptHtml };
