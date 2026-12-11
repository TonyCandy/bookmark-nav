# 浏览器插件：书签导航生成部署（v2.3.0）

读取浏览器书签 → 生成轻量导航页 → **一键部署到 5 个托管平台**，全自动。

## 支持的部署目标（v2.3.0）

| 目标 | 固定地址 | 国内访问 | Token 获取 |
|---|---|---|---|
| **GitHub Pages**（默认） | `用户名.github.io/仓库/` | 时通时断 | [github.com/settings/personal-access-tokens/new](https://github.com/settings/personal-access-tokens/new) |
| **EdgeOne Pages** | 项目域名（未备案需鉴权参数） | 快（腾讯云节点） | [console.cloud.tencent.com/edgeone/pages?tab=settings](https://console.cloud.tencent.com/edgeone/pages?tab=settings) |
| **Vercel** | `项目名.vercel.app` | ⚠️ 基本被墙 | [vercel.com/account/settings/tokens](https://vercel.com/account/settings/tokens) |
| **Netlify** | `站点名.netlify.app` | 一般 | [app.netlify.com/user/applications](https://app.netlify.com/user/applications) |
| **Cloudflare Pages** | `项目名.pages.dev` | 一般 | [dash.cloudflare.com/profile/api-tokens](https://dash.cloudflare.com/profile/api-tokens) |

所有 Token 都只保存在本机浏览器存储中，不上传任何第三方。

## 各目标 Token 获取教程

> 通用提醒：所有 Token 都**只在创建时显示一次**，当场复制；泄露了别人就能改你的仓库/站点，发现异常立即去平台后台吊销（Revoke）。插件只把 Token 存在你本机浏览器里（`chrome.storage.local`），不上传任何第三方，卸载扩展即清除。

### GitHub Pages（默认目标）

推荐 **Fine-grained Token**（细粒度，可限定仓库和有效期）：

1. 登录 GitHub → 右上角头像 → **Settings** → 左侧栏最底部 **Developer settings**
2. **Personal access tokens → Fine-grained tokens → Generate new token**
   （直达：<https://github.com/settings/personal-access-tokens/new>）
3. 填写：
   - **Token name**：随意，如 `bookmark-nav`
   - **Expiration**：有效期，建议 90 天以上（到期需重新生成）
   - **Repository access**：选 **Only select repositories**，勾选目标仓库（如 `你的用户名/bookmark-nav`）；还没有就去 <https://github.com/new> 建一个公开仓库
   - **Permissions → Repository permissions** 设两项：
     - **Contents** → **Read and write**
     - **Pages** → **Read and write**
4. 点 **Generate token**，复制 `github_pat_` 开头的 Token（**只显示一次**），粘贴进插件「GitHub Token」输入框
5. 插件里仓库名填 `用户名/仓库`，点「部署」：自动提交 `docs/index.htm`、自动校正 Pages 发布目录并轮询构建

**⚠️ 首次部署提醒**：创建 Pages 站点需要仓库管理权限，Token 覆盖不到。如果部署时在"确认 Pages 开启"这步报 403，请手动开启一次：

> 打开 `https://github.com/你的用户名/仓库名/settings/pages` → Build and deployment → Source 选 **Deploy from a branch** → 分支 **main**、目录 **/docs** → Save

之后插件日常部署不再需要管理权限，永久自动。固定地址：`https://用户名.github.io/仓库/`。

> 用 Classic Token 也可以：创建时勾选 **repo** 作用域即可，但权限过大不推荐；Fine-grained Token 改权限后保存即生效，Classic 必须重新生成。

### EdgeOne Pages（腾讯云）

1. 打开 EdgeOne Pages 控制台：中国站 <https://console.cloud.tencent.com/edgeone/pages>（国际站 <https://console.tencentcloud.com/edgeone/pages>）
2. 首次进入按提示**开通**（免费版 0 元，不需要买域名或服务器）
3. 控制台进入 EdgeOne Pages → **设置** → **API Token** 标签 → **创建 API Token**，复制
4. 插件里选「EdgeOne Pages」目标，粘贴 Token，项目名默认 `bookmarks-nav`，「站点」选你开通的站（中国站/国际站），点「部署」
5. 插件自动完成：校验 Token（两个端点都试）→ 查/建项目 → 获取 COS 临时凭证上传 → 触发部署 → 轮询状态，最后返回可访问地址

注意：中国站未备案的默认域名（`*.edgeone.cool`）裸访问 401，插件会给出带鉴权参数的完整地址（有效期有限）；长期裸域名访问需绑定已备案域名。

### Vercel

1. 打开 <https://vercel.com/account/settings/tokens>（没账号可直接用 GitHub 登录）
2. 右上角 **Add New → Token**：名字随意（如 `bookmark-nav`），**Expiration** 建议 90 天以上，Scope 默认 **Full Account** → **Create**
3. 复制 Token（**只显示一次**），粘贴进插件「Vercel Token」输入框
4. 项目名默认 `bookmark-nav`，点「部署」：自动创建项目并上传 `index.htm`，部署后地址 `项目名.vercel.app`

注意：Vercel 国内访问基本被墙，部署成功后打开页面可能需要代理。

### Netlify

1. 登录 <https://app.netlify.com>（可 GitHub 登录）→ 左下角头像 → **User settings** → **Applications**
2. 找到 **Personal access tokens** → **New access token**：描述随意 → **Create token**
3. 复制 Token（**只显示一次**），粘贴进插件「Netlify Token」输入框
4. 站点名默认 `bookmark-nav`；名字被占用时插件会自动加随机后缀重试，部署后地址 `站点名.netlify.app`

### Cloudflare Pages

1. 登录 <https://dash.cloudflare.com> → 右上角头像 → **My Profile** → **API Tokens**
   （直达：<https://dash.cloudflare.com/profile/api-tokens>）
2. **Create Token** → 拉到底选 **Create Custom Token** → **Get started**
3. 配置权限：
   - **Permissions**：第一项选 **Account**，第二项选 **Cloudflare Pages**，第三项选 **Edit**
   - **Account Resources**：Include → 选你的账号
4. **Continue to summary** → **Create Token** → 复制（**只显示一次**）粘贴进插件「Cloudflare Token」输入框
5. 项目名默认 `bookmark-nav`，点「部署」：自动创建 Pages 项目并直传，部署后地址 `项目名.pages.dev`

## 访问密码（可选）

弹窗里填了「访问密码」后，「保存 / 本地预览 / 部署」三个按钮生成的页面都会**整页加密**（PBKDF2-SHA256 派生密钥 + AES-256-GCM，浏览器原生 Web Crypto 实现，思路同 staticrypt）：

- 无密码者拿到的只是密文，F12 / curl 都看不到任何书签内容
- 访问页只有「密码输入框 + 确定 + 错误提示」，无动画、无 logo、无多余元素
- 密码只存在于弹窗内存，不写入存储；每次打开弹窗需重新填写
- 最少 4 位；密码强度就是锁的强度（密文可能被离线暴力尝试，建议 12 位以上）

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
