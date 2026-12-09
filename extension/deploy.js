// deploy.js —— 多平台一键部署（EdgeOne Pages / GitHub Pages / Vercel / Netlify / Cloudflare Pages）
// EdgeOne 流程：API Token 鉴权 -> 查项目（无则创建）-> COS 临时凭证 -> 上传 index.htm -> 触发部署 -> 轮询结果
// 其余平台：各平台 REST API 鉴权 -> 上传 index.htm -> 触发部署 -> 轮询结果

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


// ============ Vercel ============
async function deployToVercel({ token, project, html, log }) {
  project = project || 'bookmark-nav';
  log(`创建 Vercel 部署（项目 ${project}）…`);
  const res = await fetch('https://api.vercel.com/v13/deployments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: project,
      files: [{ path: 'index.htm', data: toBase64(html), encoding: 'base64' }],
      target: 'production',
      projectSettings: { framework: null },
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`Vercel 部署失败 (${res.status}): ${json?.error?.message || JSON.stringify(json).slice(0, 200)}`);
  const id = json.id;
  log(`部署 ID: ${id}，等待构建…`);
  let alias = [];
  for (let i = 0; i < 18; i++) {
    await sleep(5000);
    const d = await (await fetch(`https://api.vercel.com/v13/deployments/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
    })).json();
    log(`状态: ${d.readyState}`);
    if (d.readyState === 'ERROR') throw new Error('Vercel 构建失败: ' + (d.errorMessage || ''));
    if (d.readyState === 'READY') { alias = d.alias || []; break; }
  }
  let url = alias.find((a) => a.endsWith('.vercel.app') && !/-[a-z0-9]{6,}\.vercel\.app$/i.test(a)) || alias[0];
  url = url ? `https://${url.replace(/^https?:\/\//, '')}` : `https://${project}.vercel.app`;
  log(`部署成功 ✓ ${url}`);
  return { url, authUrl: url, gated: false, project };
}

// ============ Netlify ============
async function deployToNetlify({ token, project, html, log }) {
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  project = project || 'bookmark-nav';
  log('校验 Netlify Token…');
  const me = await (await fetch('https://api.netlify.com/api/v1/user', { headers: { Authorization: `Bearer ${token}` } })).json();
  log(`登录账号: ${me.email || me.full_name || 'OK'}`);

  let site = null;
  let name = project;
  for (let i = 0; i < 3; i++) {
    log(`创建/复用站点 ${name}…`);
    const r = await fetch('https://api.netlify.com/api/v1/sites', { method: 'POST', headers: H, body: JSON.stringify({ name }) });
    if (r.ok) { site = await r.json(); break; }
    const err = await r.json().catch(() => ({}));
    if (i === 2 || !/name|taken|exists/i.test(JSON.stringify(err))) {
      throw new Error(`创建 Netlify 站点失败: ${JSON.stringify(err).slice(0, 200)}`);
    }
    name = `${project}-${Math.random().toString(36).slice(2, 7)}`;
  }
  log(`站点地址: ${site.ssl_url}`);

  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(html));
  const sha1 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  log('创建部署…');
  const dep = await (await fetch(`https://api.netlify.com/api/v1/sites/${site.id}/deploys`, {
    method: 'POST', headers: H, body: JSON.stringify({ files: { '/index.htm': sha1 } }),
  })).json();
  const required = dep.required || [];
  log(`上传缺失文件（${required.length} 个）…`);
  for (const f of required) {
    const rel = f.replace(/^\//, '');
    await fetch(`https://api.netlify.com/api/v1/deploys/${dep.id}/files/${rel}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' },
      body: html,
    });
  }
  log('等待构建…');
  let state = '';
  for (let i = 0; i < 12; i++) {
    await sleep(5000);
    const d = await (await fetch(`https://api.netlify.com/api/v1/deploys/${dep.id}`, { headers: { Authorization: `Bearer ${token}` } })).json();
    state = d.state;
    log(`状态: ${state}`);
    if (state === 'ready') break;
    if (state === 'error') throw new Error('Netlify 构建失败');
  }
  if (state !== 'ready') throw new Error('Netlify 构建超时，稍后可到 Netlify 后台查看结果');
  const url = site.ssl_url || `https://${site.name}.netlify.app`;
  log(`部署成功 ✓ ${url}`);
  return { url, authUrl: url, gated: false, project: site.name };
}

// ============ Cloudflare Pages ============
async function sha256Hex(str) {
  const sig = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function deployToCloudflare({ token, project, html, log }) {
  const V4 = 'https://api.cloudflare.com/client/v4';
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const unwrap = async (r, label) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.success) throw new Error(`Cloudflare 接口错误 [${label}]: ${JSON.stringify(j.errors || j).slice(0, 200)}`);
    return j.result;
  };
  project = project || 'bookmark-nav';

  log('获取 Cloudflare 账号…');
  const accs = (await unwrap(await fetch(`${V4}/accounts`, { headers: H }), 'accounts')) || [];
  if (!accs.length) throw new Error('Token 未关联任何 Cloudflare 账号（创建 Token 时需选择账号资源范围）');
  const accountId = accs[0].id;
  log(`账号: ${accs[0].name}`);

  let proj = null;
  try {
    proj = await unwrap(await fetch(`${V4}/accounts/${accountId}/pages/projects/${project}`, { headers: H }), 'project');
    log(`项目 ${project} 已存在`);
  } catch (e) {
    log(`创建 Pages 项目 ${project}…`);
    proj = await unwrap(await fetch(`${V4}/accounts/${accountId}/pages/projects`, {
      method: 'POST', headers: H, body: JSON.stringify({ name: project }),
    }), 'create project');
  }

  log('获取上传凭证…');
  const jwt = (await unwrap(await fetch(`${V4}/accounts/${accountId}/pages/projects/${project}/upload-token`, { headers: H }), 'upload-token')).jwt;
  const hash = (await sha256Hex(html)).slice(0, 32);
  const missing = await unwrap(await fetch(`${V4}/pages/assets/check-missing`, {
    method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ hashes: [hash] }),
  }), 'check-missing');
  if (Array.isArray(missing) && missing.includes(hash)) {
    log('上传 index.htm…');
    await unwrap(await fetch(`${V4}/pages/assets/upload`, {
      method: 'POST', headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ key: hash, value: toBase64(html), metadata: { contentType: 'text/html' }, base64: true }]),
    }), 'assets upload');
  }

  log('触发部署…');
  const fd = new FormData();
  fd.append('manifest', JSON.stringify({ 'index.htm': { hash, size: new TextEncoder().encode(html).length } }));
  fd.append('branch', 'main');
  fd.append('commit_message', 'sync: 书签导航页更新');
  const dep = await unwrap(await fetch(`${V4}/accounts/${accountId}/pages/projects/${project}/deployments`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd,
  }), 'create deployment');
  log(`部署 ID: ${dep.id}，等待构建…`);

  let ok = false;
  for (let i = 0; i < 18; i++) {
    await sleep(5000);
    const d = await unwrap(await fetch(`${V4}/accounts/${accountId}/pages/projects/${project}/deployments/${dep.id}`, { headers: H }), 'deployment');
    log(`状态: ${d.latest_stage}`);
    if (d.latest_stage === 'Success') { ok = true; break; }
    if (d.latest_stage === 'Failure') throw new Error('Cloudflare Pages 构建失败');
  }
  if (!ok) throw new Error('Cloudflare 构建超时，稍后可到 Cloudflare 后台查看结果');
  const url = (proj.domains && proj.domains[0]) ? `https://${proj.domains[0]}` : `https://${project}.pages.dev`;
  log(`部署成功 ✓ ${url}`);
  return { url, authUrl: url, gated: false, project };
}
export { deployToGithub, deployToVercel, deployToNetlify, deployToCloudflare };
