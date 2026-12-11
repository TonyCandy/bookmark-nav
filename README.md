# bookmark-nav —— 书签导航生成工具

把浏览器书签变成一个**单文件、超轻量**的导航网站（约 58KB，秒开）。

两个工具：

| | 说明 |
|---|---|
| `convert.py` | Python 脚本：解析书签导出文件 `bookmarks.html`，生成 `index.htm` |
| `extension/` | Edge/Chrome 浏览器扩展（已上架 [Edge 加载项商店](https://microsoftedge.microsoft.com/addons/detail/nehmhamahinllbinkjgbmnonfhfjncpk)）：直接读浏览器书签，一键部署到 **5 个平台**（GitHub Pages / EdgeOne Pages / Vercel / Netlify / Cloudflare Pages），无需导出文件 |

## 页面特性

- **二级目录直达**：左侧一级目录切换，右侧直接铺开二级目录卡片网格，无需逐层展开
- **超轻量**：数据存 JSON + 前端渲染，图标按需加载（失败回退彩色字母头像），单文件约 58KB
- **搜索 / 深色模式 / 移动端适配**
- **可选访问密码**：整页 AES-256 加密（Web Crypto，思路同 staticrypt），无密码无法看到任何书签内容
- 纯静态，任何静态空间可托管（3v.do / EdgeOne Pages / GitHub Pages 等）

## 使用 Python 脚本

```bash
# Edge 导出书签（收藏夹 → 更多 → 导出收藏夹）得到 bookmarks.html
python convert.py bookmarks.html -o index.htm
# 把 index.htm 上传到任意静态空间即可
```

无需第三方依赖，纯标准库。

## 使用浏览器扩展（推荐）

1. `edge://extensions` → 开发人员模式 → 加载解压缩的扩展 → 选 `extension` 文件夹
2. 获取 [EdgeOne Pages API Token](https://console.cloud.tencent.com/edgeone/pages?tab=settings)（免费版 0 元）
3. 点插件图标 → 粘贴 Token → 「部署」

详见 [extension/README.md](extension/README.md)，内含五平台（GitHub Pages / EdgeOne / Vercel / Netlify / Cloudflare）**API Token 详细获取教程**。

部署 API 流程与官方 `edgeone-pages-mcp` 一致（Token 鉴权 → 查/建项目 → COS 临时凭证上传 → 触发部署 → 轮询），COS 签名用 Web Crypto 原生实现，零依赖。

## 下载

[Releases](../../releases) 里有打包好的扩展 zip。

## 许可

[MIT](LICENSE)
