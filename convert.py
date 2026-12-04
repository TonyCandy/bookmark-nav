#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
书签转导航网页（轻量版 v2）

改进点（对比旧版 bookmark_converter.py）：
  1. 不内嵌 base64 图标 —— 旧版 index.html 616KB，新版通常只有几十 KB
  2. 书签数据存为 JSON，前端 JS 动态渲染，HTML 体积大幅缩小
  3. 图标按需加载：浏览器直接请求目标站 favicon.ico，加载失败回退为
     域名首字母彩色头像（零网络请求、零体积）
  4. 进入页面直接展示二级目录：左侧一级目录切换，右侧直接铺开二级目录卡片
  5. 支持搜索、深色模式、响应式

用法：
    python convert.py [bookmarks.html] [-o index.html]
"""
import argparse
import html
import json
import os
import re
import sys
from urllib.parse import urlparse

FOLDER_RE = re.compile(r'<DT>\s*<H3[^>]*>(.*?)</H3>', re.I)
LINK_RE = re.compile(r'<DT>\s*<A\s+HREF="(.*?)"[^>]*>(.*?)</A>', re.I | re.S)


def parse_bookmarks(path):
    """逐行解析 Netscape 书签格式，按 DL 层级构建树。"""
    with open(path, 'r', encoding='utf-8', errors='ignore') as f:
        lines = f.readlines()

    root = {'t': 'f', 'n': 'root', 'c': []}
    stack = [root]  # 栈顶为当前容器
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        # 进入子层
        if re.search(r'<DL', line, re.I):
            continue  # 层级由 H3 遇到下一个 DL 前压栈来处理（见下）
        # 退出子层
        if re.search(r'</DL', line, re.I):
            if len(stack) > 1:
                stack.pop()
            continue
        m = FOLDER_RE.search(line)
        if m:
            name = html.unescape(re.sub(r'<[^>]+>', '', m.group(1))).strip()
            folder = {'t': 'f', 'n': name, 'c': []}
            stack[-1]['c'].append(folder)
            stack.append(folder)  # 后续 DL 属于它
            continue
        m = LINK_RE.search(line)
        if m:
            url = html.unescape(m.group(1)).strip()
            name = html.unescape(re.sub(r'<[^>]+>', '', m.group(2))).strip()
            if not url or url.startswith(('place:', 'javascript:')):
                continue
            stack[-1]['c'].append({'t': 'b', 'n': name or url, 'u': url})
    return root


def clean_empty(node):
    """去掉空文件夹。"""
    if node.get('t') != 'f':
        return node
    node['c'] = [clean_empty(c) for c in node['c']]
    node['c'] = [c for c in node['c'] if c.get('t') == 'b' or c['c']]
    return node


def pick_groups(root):
    """一级目录：优先用收藏夹栏（工具栏文件夹）的子节点；
    散落的顶层书签归入「未分类」。"""
    src = None
    for child in root['c']:
        if child.get('t') == 'f' and child['c']:
            src = child['c']
            if child.get('n') in ('收藏夹栏', '书签栏', 'Bookmarks bar', '书签工具栏'):
                break
    if src is None:
        src = root['c']

    groups = []
    loose = []
    for item in src:
        if item.get('t') == 'f':
            groups.append(item)
        else:
            loose.append(item)
    if loose:
        groups.append({'t': 'f', 'n': '未分类', 'c': loose})
    return groups


def count_links(node):
    if node.get('t') == 'b':
        return 1
    return sum(count_links(c) for c in node.get('c', []))


def set_counts(node):
    """递归给每个文件夹节点写入 count，前端显示数量用。"""
    if node.get('t') == 'f':
        node['count'] = sum(set_counts(c) for c in node['c'])
    return node.get('count', 1)


TEMPLATE = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>书签导航</title>
<style>
:root{
  --bg:#f4f5f7;--card:#ffffff;--txt:#1f2328;--sub:#7a828c;--line:#e6e8eb;
  --acc:#4f6ef7;--acc-soft:#eef1ff;--hov:#f6f7fb;--shadow:0 1px 3px rgba(0,0,0,.06);
}
html.dark{
  --bg:#16181d;--card:#1f2228;--txt:#e8eaed;--sub:#8b929c;--line:#2d3138;
  --acc:#7c96ff;--acc-soft:#262c3d;--hov:#262a32;--shadow:0 1px 3px rgba(0,0,0,.4);
}
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  background:var(--bg);color:var(--txt);font-size:14px}
a{color:inherit;text-decoration:none}
.layout{display:flex;max-width:1280px;margin:0 auto;min-height:100vh}
/* ---------- 侧栏 ---------- */
.sidebar{width:200px;flex-shrink:0;padding:20px 0;position:sticky;top:0;
  height:100vh;overflow-y:auto;border-right:1px solid var(--line)}
.brand{font-weight:700;font-size:17px;padding:0 18px 14px;display:flex;
  align-items:center;gap:8px}
.brand i{display:inline-block;width:10px;height:10px;border-radius:3px;
  background:linear-gradient(135deg,#4f6ef7,#9b5cf6)}
.nav-item{display:flex;justify-content:space-between;align-items:center;
  padding:9px 18px;cursor:pointer;color:var(--sub);transition:.15s;
  border-left:3px solid transparent}
.nav-item:hover{color:var(--txt);background:var(--hov)}
.nav-item.on{color:var(--acc);background:var(--acc-soft);border-left-color:var(--acc);font-weight:600}
.nav-item .ct{font-size:11px;opacity:.7}
/* ---------- 主体 ---------- */
.main{flex:1;min-width:0;padding:18px 26px 40px}
.topbar{display:flex;gap:12px;align-items:center;margin-bottom:20px}
#search{flex:1;max-width:420px;padding:9px 14px;border:1px solid var(--line);
  border-radius:8px;background:var(--card);color:var(--txt);outline:none;font-size:14px}
#search:focus{border-color:var(--acc)}
#theme{border:1px solid var(--line);background:var(--card);color:var(--txt);
  border-radius:8px;padding:8px 12px;cursor:pointer;font-size:14px}
/* 二级目录区块 */
.sec{margin-bottom:26px}
.sec-h{display:flex;align-items:baseline;gap:8px;margin-bottom:10px}
.sec-h h2{font-size:16px;font-weight:700}
.sec-h .ct{font-size:12px;color:var(--sub)}
.sec-h h3{font-size:13px;color:var(--sub);font-weight:600;margin-top:6px}
.sec .sec .sec-h h2{font-size:13px;color:var(--sub)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
.card{display:flex;align-items:center;gap:9px;padding:9px 11px;background:var(--card);
  border:1px solid var(--line);border-radius:8px;box-shadow:var(--shadow);
  transition:.15s;min-width:0}
.card:hover{border-color:var(--acc);transform:translateY(-1px)}
.card .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.card img,.av{width:18px;height:18px;border-radius:4px;flex-shrink:0;object-fit:contain}
.av{display:flex;align-items:center;justify-content:center;color:#fff;
  font-size:11px;font-weight:700;border-radius:4px}
/* 搜索结果 */
.path{font-size:11px;color:var(--sub);margin-top:1px;overflow:hidden;
  text-overflow:ellipsis;white-space:nowrap}
.empty{color:var(--sub);text-align:center;padding:60px 0}
.foot{text-align:center;color:var(--sub);font-size:12px;margin-top:30px}
/* ---------- 移动端 ---------- */
@media (max-width:760px){
  .layout{flex-direction:column}
  .sidebar{width:100%;height:auto;position:static;display:flex;overflow-x:auto;
    padding:10px;border-right:none;border-bottom:1px solid var(--line);gap:4px}
  .brand{display:none}
  .nav-item{white-space:nowrap;border-left:none;border-radius:8px;
    border:1px solid var(--line);padding:6px 12px}
  .nav-item.on{border-color:var(--acc)}
  .nav-item .ct{display:none}
  .main{padding:14px}
}
</style>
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
    <div class="foot">由书签文件自动生成 · {{COUNT}} 个书签</div>
  </main>
</div>
<script>
const DATA=__DATA__;
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hash=h=>{let x=0;for(const ch of h)x=(x*31+ch.charCodeAt(0))>>>0;
  return 'hsl('+(x%360)+',65%,52%)'};
let cur=0;
/* 渲染侧栏 */
function renderNav(){
  document.getElementById('nav').innerHTML=DATA.map((g,i)=>
    '<div class="nav-item'+(i===cur?' on':'')+'" data-i="'+i+'">'
    +'<span>'+esc(g.n)+'</span><span class="ct">'+g.count+'</span></div>').join('');
}
/* 递归渲染：二级目录为区块，更深层的折叠为小标题组 */
function renderGroup(node,path){
  let html='';
  const dirs=node.c.filter(x=>x.t==='f');
  const links=node.c.filter(x=>x.t==='b');
  if(links.length)
    html+='<div class="sec"><div class="grid">'+cards(links,path)+'</div></div>';
  for(const d of dirs){
    const p=path.concat(d.n);
    html+='<div class="sec"><div class="sec-h"><h2>'+esc(d.n)
      +'</h2><span class="ct">'+d.count+' 个</span></div>'
      +renderGroup(d,p)+'</div>';
  }
  return html;
}
function cards(list,path){
  return list.map(b=>{
    let dom='';try{dom=new URL(b.u).hostname}catch(e){}
    const col=hash(dom);
    return '<a class="card" href="'+esc(b.u)+'" target="_blank" rel="noopener">'
      +'<img alt="" loading="lazy" referrerpolicy="no-referrer" src="https://'
      +esc(dom)+'/favicon.ico" onerror="av(this,\''+esc(b.n).slice(0,1)+'\',\''+col+'\')">'
      +'<span class="nm">'+esc(b.n)+'</span></a>';
  }).join('');
}
function av(img,ch,col){
  const s=document.createElement('span');s.className='av';s.style.background=col;
  s.textContent=ch;img.replaceWith(s);
}
function render(){
  const c=document.getElementById('content');
  if(cur<0){c.innerHTML='<div class="empty">没有书签</div>';return}
  const g=DATA[cur];
  c.innerHTML=renderGroup(g,[g.n])||'<div class="empty">此目录为空</div>';
}
/* 搜索 */
document.getElementById('search').addEventListener('input',function(){
  const q=this.value.trim().toLowerCase(),c=document.getElementById('content');
  if(!q){render();return}
  const hits=[];
  (function walk(n,path){
    for(const ch of n.c){
      if(ch.t==='b'){
        if(ch.n.toLowerCase().includes(q)||ch.u.toLowerCase().includes(q))
          hits.push({b:ch,p:path});
      }else walk(ch,path.concat(ch.n));
    }
  })({c:DATA},{});
  c.innerHTML=hits.length?'<div class="sec"><div class="grid">'
    +hits.map(h=>'<div><a class="card" href="'+esc(h.b.u)+'" target="_blank" rel="noopener">'
      +'<span class="nm">'+esc(h.b.n)+'</span></a><div class="path">'+esc(h.p.join(' / '))
      +'</div></div>').join('')+'</div></div>'
    :'<div class="empty">未找到匹配的书签</div>';
});
/* 侧栏切换 */
document.getElementById('nav').addEventListener('click',e=>{
  const it=e.target.closest('.nav-item');if(!it)return;
  cur=+it.dataset.i;renderNav();render();
  document.querySelector('.main').scrollIntoView({behavior:'smooth'});
});
/* 深浅色 */
const tBtn=document.getElementById('theme');
const setTheme=d=>{document.documentElement.classList.toggle('dark',d);
  tBtn.textContent=d?'☀️':'🌙';localStorage.setItem('bm-dark',d?'1':'0')};
tBtn.onclick=()=>setTheme(!document.documentElement.classList.contains('dark'));
setTheme(localStorage.getItem('bm-dark')==='1');
renderNav();render();
</script>
</body>
</html>
"""


def main():
    ap = argparse.ArgumentParser(description='书签转导航网页（轻量版）')
    ap.add_argument('input', nargs='?', default='bookmarks.html')
    ap.add_argument('-o', '--output', default='index.htm')
    args = ap.parse_args()

    if not os.path.exists(args.input):
        print(f'错误：找不到输入文件 {args.input}')
        sys.exit(1)

    root = clean_empty(parse_bookmarks(args.input))
    groups = pick_groups(root)
    if not groups:
        print('错误：未解析到任何书签')
        sys.exit(1)

    data = []
    for g in groups:
        set_counts(g)
        data.append({'n': g['n'], 'c': g['c'], 'count': g['count']})
    total = sum(g['count'] for g in data)

    payload = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    payload = payload.replace('</', '<\\/')  # 防止 </script> 提前闭合
    out = TEMPLATE.replace('__DATA__', payload).replace('{{COUNT}}', str(total))

    with open(args.output, 'w', encoding='utf-8') as f:
        f.write(out)

    print(f'解析到 {len(data)} 个一级目录，共 {total} 个书签')
    print(f'已生成 {args.output}（{os.path.getsize(args.output)/1024:.1f} KB）')


if __name__ == '__main__':
    main()
