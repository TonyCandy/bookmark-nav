# 浏览器插件：书签导航生成部署（v2.2.1）

读取浏览器书签 → 生成轻量导航页 → **一键部署到 5 个托管平台**，全自动。

## 支持的部署目标（v2.2.1）

| 目标 | 固定地址 | 国内访问 | Token 获取 |
|---|---|---|---|
| **GitHub Pages**（默认） | `用户名.github.io/仓库/` | 时通时断 | [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new) |
| **EdgeOne Pages** | 项目域名（未备案需鉴权参数） | 快（腾讯云节点） | [console.cloud.tencent.com/edgeone/pages?tab=settings](https://console.cloud.tencent.com/edgeone/pages?tab=settings) |
| **Vercel** | `项目名.vercel.app` | ⚠️ 基本被墙 | [vercel.com/account/settings/tokens](https://vercel.com/account/settings/tokens) |
| **Netlify** | `站点名.netlify.app` | 一般 | [app.netlify.com/user/applications](https://app.netlify.com/user/applications) |
| **Cloudflare Pages** | `项目名.pages.dev` | 一般 | [dash.cloudflare.com/profile/api-tokens](https://dash.cloudflare.com/profile/api-tokens) |

所有 Token 都只保存在本机浏览器存储中，不上传任何第三方。

## 各目标 Token 配置方法

### GitHub Pages（默认目标）

1. 打开 <https://github.com/settings/personal-access-tokens/new> 创建 **Fine-grained Token**
2. Repository access：选目标仓库（如 `你的用户名/bookmark-nav`）或 All repositories
3. Permissions 勾选：
   - **Contents → Read and write**
   - **Pages → Read and write**
4. Token 粘贴进插件，仓库名填 `用户名/仓库`，点「部署」

**⚠️ 首次部署提醒**：创建 Pages 站点需要仓库管理权限，Token 覆盖不到。如果部署时在"确认 Pages 开启"这步报 403，请手动开启一次：

> 打开 `https://github.com/你的用户名/仓库名/settings/pages` → Build and deployment → Source 选 **Deploy from a branch** → 分支 **main**、目录 **/docs** → Save

之后插件日常部署不再需要管理权限，永久自动。固定地址：`https://用户名.github.io/仓库/`。

### EdgeOne Pages

1. 开通腾讯云 EdgeOne Pages 免费版（0 元）
2. 控制台 → EdgeOne Pages → 设置 → API Token → 创建
3. 插件里填 Token + 项目名，点「部署」自动创建项目

注意：中国站未备案的默认域名（`*.edgeone.cool`）裸访问 401，插件会给出带鉴权参数的完整地址（有效期有限）；长期裸域名访问需绑定已备案域名。

### Vercel

1. 打开 <https://vercel.com/account/settings/tokens> → Add Token（有效期选长些）
2. Token + 项目名填入插件，部署后自动绑定 `项目名.vercel.app`

### Netlify

1. 打开 <https://app.netlify.com/user/applications> → New access token
2. Token + 站点名填入插件，部署后自动创建站点并绑定 `站点名.netlify.app`

### Cloudflare Pages

1. 打开 <https://dash.cloudflare.com/profile/api-tokens> → Create Token → **自定义 Token**
2. 权限：**Account → Cloudflare Pages → Edit**；账号资源选你的账号
3. Token + 项目名填入插件，部署后自动创建项目并绑定 `项目名.pages.dev`

## 安装（Edge / Chrome 通用，无需上架商店）

1. `edge://extensions`（Chrome 是 `chrome://extensions`）
2. 开启「**开发人员模式**」
3. 「**加载解压缩的扩展**」→ 选本 `extension` 文件夹

## 其他按钮

- **本地预览**：弹窗把 HTML 存入扩展存储 → 新标签页打开 `preview.html` → 它通过 `postMessage` 把 HTML 转给沙箱页 → 沙箱页用 `document.write` 渲染。沙箱页豁免扩展 CSP，所以生成的页面内联脚本能正常执行，效果与线上一致。
- **保存 index.htm**：把生成的页面存到本地（弹出另存为对话框），可手动传到任意空间（如 3v.do）
- **实时搜索 / 深色模式**：生成的页面自带

> 为什么不在沙箱里用 `URL.createObjectURL`？沙箱页是不透明源（opaque origin），在其中创建的 Blob 按 null origin 分区，任何 iframe 都加载不了，早期版本因此出现「预览空白」。现在改用 `postMessage` + `document.write`，不依赖 Blob。MV3 下扩展页面直接创建的 Blob URL 又会继承扩展 CSP（`script-src 'self'`），同样会拦掉内联脚本。

## 技术说明

- 各平台 API 流程均为官方实现：EdgeOne 与 `edgeone-pages-mcp` 一致；GitHub 走 Contents/Pages REST API；Vercel 一次 POST 内联文件；Netlify 摘要上传（SHA-1 去重）；Cloudflare Pages 直传（SHA-256 内容键 + upload-token JWT）
- 所有签名/哈希用 Web Crypto 原生实现，零第三方依赖
