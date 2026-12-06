// deploy.js —— EdgeOne Pages 全自动部署（复刻官方 edgeone-pages-mcp 的 API 流程）
// 流程：API Token 鉴权 -> 查项目（无则创建）-> COS 临时凭证 -> 上传 index.htm -> 触发部署 -> 轮询结果

const API_CN = 'https://pages-api.cloud.tencent.com/v1'; // 中国站
const API_GLOBAL = 'https://pages-api.edgeone.ai/v1';    // 国际站

let BASE_API = '';
let TOKEN = '';

const authHeaders = () => ({
  Authorization: `Bearer ${TOKEN}`,
  'Content-Type': 'application/json',
});

async function apiCall(action, extra = {}) {
  const res = await fetch(BASE_API, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ Action: action, ...extra }),
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch (e) {
    throw new Error(`接口返回异常 (${res.status}): ${text.slice(0, 200)}`);
  }
  if (!res.ok) {
    throw new Error(`接口错误 (${res.status}): ${json.Message || text.slice(0, 200)}`);
  }
  if (json.Code !== undefined && String(json.Code) !== '0') {
    throw new Error(`接口报错 [${action}]: ${json.Message || text.slice(0, 200)}`);
  }
  return json;
}

// 试探哪个 API 端点能通过当前 Token 鉴权
async function resolveEndpoint(token, site) {
  TOKEN = token;
  const order = site === 'global' ? [API_GLOBAL, API_CN] : [API_CN, API_GLOBAL];
  for (const url of order) {
    BASE_API = url;
    try {
      const json = await apiCall('DescribePagesProjects', { Filters: [], Offset: 0, Limit: 10, OrderBy: 'CreatedOn' });
      if (json.Code === 0) return url;
    } catch (e) { /* 试下一个 */ }
  }
  throw new Error('API Token 校验失败：两个端点都无法鉴权。请检查 Token 是否正确、是否已开通 EdgeOne Pages（免费版即可）。');
}

async function describeProjects(filters) {
  const json = await apiCall('DescribePagesProjects', {
    Filters: filters || [],
    Offset: 0,
    Limit: 10,
    OrderBy: 'CreatedOn',
  });
  return json?.Data?.Response || {};
}

async function getOrCreateProject(name, site) {
  // 官方 CLI/源码确认：项目名过滤字段是 Name，Area 中国站为 china
  const found = await describeProjects([{ Name: 'Name', Values: [name] }]);
  if (found.Projects && found.Projects.length) {
    return found.Projects[0];
  }
  // 项目不存在，自动创建（直接上传类型）
  const res = await apiCall('CreatePagesProject', {
    Name: name,
    Provider: 'Upload',
    Source: 'mcp',
    Channel: 'Custom',
    Area: site === 'global' ? 'global' : 'china',
  });
  if (res?.Data?.Response?.Error) {
    throw new Error(`创建项目失败: ${res.Data.Response.Error.Message || JSON.stringify(res.Data.Response.Error)}`);
  }
  const after = await describeProjects([{ Name: 'Name', Values: [name] }]);
  if (!after.Projects || !after.Projects.length) {
    throw new Error(`项目 "${name}" 创建后查不到，请到控制台手动创建一个「直接上传」类型的项目后重试。`);
  }
  return after.Projects[0];
}

// ---------- COS 上传（Web Crypto 实现 COS XML API 签名，无需 SDK） ----------
async function hmacSha1Hex(keyStr, msgStr) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(keyStr),
    { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(msgStr));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha1Hex(msgStr) {
  const sig = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(msgStr));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 与官方 cos-nodejs-sdk-v5 的 camSafeUrlEncode 一致
const cosEncode = (s) => encodeURIComponent(String(s))
  .replace(/!/g, '%21').replace(/'/g, '%27')
  .replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\*/g, '%2A');

async function cosPutObject(creds, bucket, region, key, body) {
  const host = `${bucket}.cos.${region}.myqcloud.com`;
  const path = `/${key}`;
  // 只签 host 和 content-type，值要 URL 编码（对照官方 SDK util.js）
  const headers = {
    'content-type': 'text/html',
    host,
  };
  const now = Math.floor(Date.now() / 1000);
  const keyTime = `${now - 60};${now + 1200}`;

  const names = Object.keys(headers).sort(); // 已是小写 key
  const pairs = names.map((k) => `${k}=${cosEncode(headers[k])}`).join('&');

  // 步骤二：FormatString = method\npathname\nparams\nheaders\n
  const formatString = ['put', path, '', pairs, ''].join('\n');
  // 步骤三：StringToSign = sha1\nKeyTime\nsha1(FormatString)\n
  const stringToSign = `sha1\n${keyTime}\n${await sha1Hex(formatString)}\n`;
  // 步骤一：SignKey = HMAC-SHA1(SecretKey, KeyTime)
  const signKey = await hmacSha1Hex(creds.TmpSecretKey, keyTime);
  // 步骤四：Signature = HMAC-SHA1(SignKey, StringToSign)
  const signature = await hmacSha1Hex(signKey, stringToSign);

  const authorization = 'q-sign-algorithm=sha1'
    + `&q-ak=${creds.TmpSecretId}`
    + `&q-sign-time=${keyTime}`
    + `&q-key-time=${keyTime}`
    + `&q-header-list=${names.join(';')}`   // 注意：分号连接
    + '&q-url-param-list='
    + `&q-signature=${signature}`;

  const res = await fetch(`https://${host}${path}`, {
    method: 'PUT',
    headers: {
      ...headers,
      Authorization: authorization,
      'x-cos-security-token': creds.Token,
    },
    body,
  });
  if (!res.ok) {
    throw new Error(`COS 上传失败 (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
}

// ---------- 部署主流程 ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function deployToEdgeOne({ token, projectName, site, html, log }) {
  log(`校验 API Token（${site === 'global' ? '国际站优先' : '中国站优先'}）…`);
  await resolveEndpoint(token, site);
  log(`API 端点: ${BASE_API}`);

  log(`查找/创建项目「${projectName}」…`);
  const project = await getOrCreateProject(projectName, site);
  const projectId = project.ProjectId;
  log(`项目 ID: ${projectId}`);

  log(`获取 COS 临时上传凭证…`);
  const tokenRes = await apiCall('DescribePagesCosTempToken', { ProjectName: projectName });
  if (String(tokenRes.Code) !== '0' || !tokenRes?.Data?.Response?.Credentials) {
    throw new Error('获取 COS 临时凭证失败: ' + JSON.stringify(tokenRes).slice(0, 200));
  }
  const resp = tokenRes.Data.Response;
  const creds = resp.Credentials;
  const targetPath = resp.TargetPath.replace(/^\/+/, '');
  log(`上传 index.htm 到 COS（${resp.Bucket} @ ${resp.Region}）…`);
  await cosPutObject(creds, resp.Bucket, resp.Region, `${targetPath}/index.htm`, html);
  log('上传完成');

  log('触发部署…');
  const depRes = await apiCall('CreatePagesDeployment', {
    ProjectId: projectId,
    ViaMeta: 'Upload',
    Provider: 'Upload',
    Env: 'Production',
    DistType: 'Folder',
    TempBucketPath: targetPath,
  });
  const deploymentId = depRes?.Data?.Response?.DeploymentId;
  if (!deploymentId) {
    throw new Error('创建部署失败: ' + JSON.stringify(depRes).slice(0, 300));
  }
  log(`部署 ID: ${deploymentId}，等待构建…`);
  await sleep(5000);

  let deployment = null;
  for (let i = 0; i < 24; i++) {
    const deps = await apiCall('DescribePagesDeployments', {
      ProjectId: projectId, Offset: 0, Limit: 50, OrderBy: 'CreatedOn', Order: 'Desc',
    });
    deployment = deps?.Data?.Response?.Deployments?.find((d) => d.DeploymentId === deploymentId);
    if (!deployment) throw new Error('查不到部署记录');
    log(`状态: ${deployment.Status}`);
    if (deployment.Status !== 'Process') break;
    await sleep(5000);
  }
  if (deployment.Status !== 'Success') {
    throw new Error(`部署未成功，最终状态: ${deployment.Status}`);
  }

  const after = await describeProjects([{ Name: 'ProjectId', Values: [projectId] }]);
  const proj = after.Projects?.[0] || project;
  const domain = (proj.PresetDomain || (deployment.PreviewUrl || '').replace(/^https?:\/\//, '')).trim();
  let url = domain ? `https://${domain}` : '';
  // 中国站未备案的默认域名（*.edgeone.cool）裸访问会 401，需带 eo_token 鉴权参数
  let authUrl = url;
  if (domain) {
    try {
      const enc = await apiCall('DescribePagesEncipherToken', { Text: domain });
      const { Token, Timestamp } = enc?.Data?.Response || {};
      if (Token && Timestamp) authUrl = `https://${domain}?eo_token=${Token}&eo_time=${Timestamp}`;
    } catch (e) { /* 拿不到鉴权参数就用原始地址 */ }
  }
  log(`部署成功 ✓ ${authUrl}`);
  return { url: authUrl, domainUrl: url, gated: authUrl !== url, projectId, projectName: proj.Name || projectName };
}

export { deployToEdgeOne };

// ============ GitHub Pages 部署目标 ============
// 流程：校验 Token -> 确认仓库 -> 提交 docs/index.htm 到默认分支 -> 开启/校正 Pages（发布目录 /docs）-> 轮询构建
// 不创建 gh-pages 分支（那需要额外管理权限），只需 Contents + Pages 两种权限
const GH_API = 'https://api.github.com';

async function ghApi(method, path, body, token) {
  const res = await fetch(`${GH_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { /* 非 JSON 响应 */ }
  if (!res.ok) {
    const msg = json?.message || text.slice(0, 200);
    throw new Error(`GitHub 接口错误 ${res.status}（${path}）: ${msg}`);
  }
  return json;
}

function toBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function deployToGithub({ token, repo, html, log }) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error(`仓库名格式应为 用户名/仓库（如 ${repo}）`);
  }
  log('校验 GitHub Token…');
  const me = await ghApi('GET', '/user', null, token);
  const owner = me.login;
  log(`登录账号: ${owner}`);

  log(`确认仓库 ${repo} 存在…`);
  const [ownerName, repoName] = repo.split('/');
  let repoInfo;
  try {
    repoInfo = await ghApi('GET', `/repos/${owner}/${repoName}`, null, token);
  } catch (e) {
    if (owner !== ownerName) throw new Error(`仓库 ${repo} 不存在（Token 属于 ${owner}，无法在 ${ownerName} 名下自动创建，请先手动建仓库或改用自己名下的仓库名）`);
    log('仓库不存在，尝试自动创建…');
    try {
      await ghApi('POST', '/user/repos', { name: repoName, private: false, auto_init: false, description: '书签导航页（由 书签导航生成部署 扩展自动维护）' }, token);
    } catch (e2) {
      throw new Error(`自动创建仓库失败（Token 可能缺少 Administration 权限）。请到 github.com/new 手动建一个名为 ${repoName} 的仓库后重试。`);
    }
    repoInfo = await ghApi('GET', `/repos/${owner}/${repoName}`, null, token);
  }

  // 提交 docs/index.htm 到默认分支（Pages 发布目录设为 /docs，无需建分支的额外权限）
  const branch = repoInfo.default_branch || 'main';
  log(`提交 docs/index.htm 到 ${branch} 分支…`);
  let sha = null;
  try {
    const cur = await ghApi('GET', `/repos/${owner}/${repoName}/contents/docs/index.htm?ref=${branch}`, null, token);
    sha = cur.sha;
  } catch (e) { /* 文件不存在，首次提交 */ }
  try {
    await ghApi('PUT', `/repos/${owner}/${repoName}/contents/docs/index.htm`, {
      message: `sync: 书签导航页更新 ${new Date().toLocaleString('zh-CN', { hour12: false })}`,
      content: toBase64(html),
      branch,
      ...(sha ? { sha } : {}),
    }, token);
  } catch (e) {
    if (String(e.message).includes('403')) {
      throw new Error('GitHub Token 缺少写权限。修复方法：到 github.com/settings/personal-access-tokens 编辑当前 Token——'
        + '① Repository access 必须包含 ' + owner + '/' + repoName + '（或选 All repositories）；'
        + '② Permissions → Contents 设为 Read and write；③ Pages 设为 Read and write。'
        + 'Fine-grained Token 改完保存即生效，无需重新生成；Classic Token 必须勾选 repo 作用域重新生成。');
    }
    throw e;
  }

  // 确认 Pages 已开启，发布源 = 默认分支的 /docs 目录
  log('确认 GitHub Pages 开启（发布目录 /docs）…');
  let pagesUrl;
  try {
    const pages = await ghApi('GET', `/repos/${owner}/${repoName}/pages`, null, token);
    try {
      await ghApi('PATCH', `/repos/${owner}/${repoName}/pages`, {
        source: { branch, path: '/docs' },
      }, token);
    } catch (e) { /* 已配置对就忽略 */ }
    pagesUrl = pages.html_url;
  } catch (e) {
    if (String(e.message).includes('403')) {
      // 首次创建 Pages 站点需要仓库管理权限，Fine-grained Token 的 Pages 权限不够
      throw new Error('首次开启 GitHub Pages 需要手动做一次（Token 权限不够管理接口）：'
        + '打开仓库 Settings → Pages，Source 选 Deploy from a branch，'
        + '分支选 ' + branch + '、目录选 /docs，点 Save。'
        + '保存后回到插件再点一次「部署」即可，以后无需再手动操作。');
    }
    await ghApi('POST', `/repos/${owner}/${repoName}/pages`, {
      source: { branch, path: '/docs' },
    }, token);
    pagesUrl = `https://${owner}.github.io/${repoName}/`;
  }

  // 轮询构建状态（最多约 1 分钟）
  const url = `https://${owner}.github.io/${repoName}/`;
  for (let i = 0; i < 6; i++) {
    await sleep(10000);
    try {
      const build = await ghApi('GET', `/repos/${owner}/${repoName}/pages/builds/latest`, null, token);
      log(`Pages 构建: ${build.status}`);
      if (build.status === 'built') break;
    } catch (e) { /* Pages 刚开启时可能还查不到，忽略 */ }
  }
  log(`部署成功 ✓ ${url}（若打开是旧版，等 1 分钟刷新）`);
  return { url, authUrl: url, gated: false, repo: `${owner}/${repoName}` };
}

export { deployToGithub };
