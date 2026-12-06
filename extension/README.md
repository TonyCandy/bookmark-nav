# 浏览器插件：书签导航生成部署

读取浏览器书签 → 生成轻量导航页 → 一键部署到 EdgeOne Pages，全自动。

## 安装（Edge / Chrome 通用，无需上架商店）

1. 打开浏览器地址栏输入 `edge://extensions`（Chrome 是 `chrome://extensions`）
2. 左下角打开「**开发人员模式**」开关
3. 点「**加载解压缩的扩展**」，选择本 `extension` 文件夹
4. 工具栏出现插件图标即安装成功

## 配置 EdgeOne Pages（不是账号密码，是 API Token）

1. 确保已开通腾讯云 **EdgeOne Pages 免费版**（0 元，控制台搜 EdgeOne Pages 按提示开通）
2. 打开 <https://console.cloud.tencent.com/edgeone/pages?tab=settings>
3. 找到 **API Token** → 「创建 Token」→ 复制
4. 点浏览器工具栏的插件图标，把 Token 粘贴进输入框（自动保存在本机）
5. 项目名默认 `bookmarks-nav`，站点选「中国站」

首次点「部署」插件会**自动创建**这个项目（直接上传类型），之后每次部署覆盖更新，访问地址固定不变。

## 三个按钮

| 按钮 | 作用 |
|---|---|
| 保存 index.htm | 把生成的页面存到 `下载/书签导航/index.htm`（备用，可手动传 3v.do） |
| 本地预览 | 新标签页打开生成的页面，先看效果 |
| 部署 | 读取书签 → 生成 → 上传 EdgeOne → 等构建完成 → 给出访问地址 |

## 注意事项

- Token 只存本机浏览器存储（chrome.storage.local），不上传任何第三方；泄露等于交出 EdgeOne Pages 控制权，不要发给别人
- 中国站未绑定备案自定义域名时，EdgeOne 给的默认域名访问可能需要带鉴权参数（插件日志里会显示完整地址）；如果默认地址打不开，用控制台里项目详情的地址，或绑定一个已备案域名后就是裸域名直接访问
- API 流程与官方 `edgeone-pages-mcp` 一致：Token 鉴权 → 查/建项目 → COS 临时凭证 → 上传 → 部署 → 轮询

## 部署目标二：GitHub Pages（v1.1.0 新增）

在弹窗「部署目标」里切换。固定地址 `https://你的用户名.github.io/仓库/`，适合存个链接在其他设备访问（注意：github.io 国内访问时通时断）。

配置步骤：

1. 打开 https://github.com/settings/personal-access-tokens/new 创建 Fine-grained Token
2. Repository access：选你要用的仓库（默认 `你的用户名/bookmark-nav`，首次部署会自动建 `gh-pages` 分支）
3. 权限勾选：**Contents → Read and write**、**Pages → Read and write**
4. 生成的 Token 粘贴进插件，仓库名填 `用户名/仓库`，点「部署」

流程：校验 Token → 确认仓库（不存在时自动创建）→ 提交 `docs/index.htm` 到默认分支 → 自动开启 Pages（发布目录 /docs）→ 等构建完成。之后每次部署覆盖更新，地址永远不变。

> 无需 gh-pages 分支，也无需仓库管理权限——只需 Contents 和 Pages 两种读写权限。
