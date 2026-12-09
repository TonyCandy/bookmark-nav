// 预览外壳：读取扩展存储里的 HTML，转发给沙箱 iframe 渲染。
// 握手防竞态：监听器同步挂载 + 沙箱每 300ms 重播 ready + 双方就绪才发送，
// 任何一边慢都只会晚收到，不会丢。
const frame = document.getElementById('frame');
let ready = false;
let html = null;
let loaded = false;

window.addEventListener('message', (e) => {
  if (e.data === 'ready') {
    ready = true;
    trySend();
  }
});

chrome.storage.local.get(['previewHtml']).then((r) => {
  html = r.previewHtml || null;
  loaded = true;
  trySend();
});

function trySend() {
  if (!ready || !loaded) return;
  frame.contentWindow.postMessage({
    html: html || '<h2 style="padding:40px;font-family:sans-serif">没有预览数据。请先在插件弹窗点击「本地预览」。</h2>'
  }, '*');
}

// 3 秒诊断：沙箱页未响应时给出提示（正常情况下不会出现）
setTimeout(() => {
  if (!ready) {
    const d = document.createElement('div');
    d.style.cssText = 'position:fixed;top:0;left:0;right:0;background:#fdecec;color:#c0392b;'
      + 'padding:12px;font:13px sans-serif;z-index:9999';
    d.textContent = '诊断：沙箱页 sandbox.html 未响应。请确认插件已刷新（edge://extensions 点刷新按钮），'
      + '并把 F12 控制台的报错发给开发者。';
    document.body.appendChild(d);
  }
}, 3000);
