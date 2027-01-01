// In-Workbench Upgrade & Rollback Engine (Plan B: Local Runtime + Web One-Click Upgrade)
// Runs inside Sub-Store's policy.js runtime (WebCrypto-only, zero Node builtin imports so esbuild IIFE stays universal).
//
// Security boundaries:
// - Strictly validates GitHub repo (`owner/repo`), release tag, and optional mirror URL.
// - Downloads release-manifest.json and all required artifacts server-side (preserving strict browser CSP connect-src 'self').
// - Independently verifies every artifact's exact SHA-256, trimmed SHA-256, byte length, AND internal cross-file pairings
//   (host-editor.js <-> editor.html, entry.js <-> policy.js) BEFORE returning any upgrade payload or touching backups.
// - Never reads, includes, or modifies Policy, Template, or Secrets files.

import { classifyEngineOperator } from './engine-operator.mjs';

const REPO_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?$/;
const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const UPGRADE_BACKUP_SCHEMA = 1;
const ENGINE_FILE_BY_KIND = Object.freeze({
  pipeline: 'proxyflow-pipeline.js',
  iplens: 'iplens.js',
  nodeform: 'nodeform.js',
});
const CORE_ARTIFACTS = Object.freeze(['policy.js', 'entry.js', 'editor.html', 'host-editor.js']);

export function isValidRepoInput(repo) {
  if (typeof repo !== 'string') return false;
  const t = repo.trim();
  return REPO_RE.test(t) && !t.includes('..');
}

export function normalizeRepoInput(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
}

// Compare numeric segments without rounding long version numbers.
export function releaseOrder(target, current) {
  const parse = version => /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*))?(?:\+[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/
    .exec(String(version ?? '').trim().replace(/^v/i, ''));
  const a = parse(target), b = parse(current);
  if (!a || !b || [a, b].some(v => v[4]?.split('.').some(part => /^0\d+$/.test(part)))) return null;
  const number = (x, y) => x.length !== y.length ? Math.sign(x.length - y.length) : x === y ? 0 : x < y ? -1 : 1;
  for (let i = 1; i <= 3; i++) if (a[i] !== b[i]) return number(a[i], b[i]);
  if (!a[4] || !b[4]) return Number(!a[4]) - Number(!b[4]);
  const x = a[4].split('.'), y = b[4].split('.');
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    const nx = /^\d+$/.test(x[i]), ny = /^\d+$/.test(y[i]);
    if (nx !== ny) return nx ? -1 : 1;
    return nx ? number(x[i], y[i]) : x[i] < y[i] ? -1 : 1;
  }
  return Math.sign(x.length - y.length);
}

export function isValidTagInput(tag) {
  if (typeof tag !== 'string') return false;
  const t = tag.trim();
  return TAG_RE.test(t) && !t.includes('..');
}

export function normalizeMirrorInput(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 256 || /[\s\x00-\x1f\x7f]/.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
  } catch {
    return null;
  }
}

export async function sha256Text(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export async function trimmedSha256Text(text) {
  return sha256Text(String(text ?? '').trim());
}

function utf8Bytes(text) {
  return new TextEncoder().encode(String(text ?? '')).byteLength;
}

export function buildReleaseAssetUrl({ repo, tag, file, mirror = '' }) {
  const direct = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`;
  return mirror ? `${mirror}${direct}` : direct;
}

export function upgradeBackupStoreKey(profileId, outputFile) {
  return `pw.upgrade.backup.v1:${profileId}:${outputFile}`;
}

export function readUpgradeBackupSummary(store, profileId, outputFile) {
  try {
    const rec = store?.read?.(upgradeBackupStoreKey(profileId, outputFile));
    if (!rec || rec.schemaVersion !== UPGRADE_BACKUP_SCHEMA || !rec.records) {
      return { available: false, version: '', savedAt: '' };
    }
    return {
      available: true,
      version: typeof rec.fromVersion === 'string' ? rec.fromVersion : '',
      savedAt: typeof rec.savedAt === 'string' ? rec.savedAt : '',
    };
  } catch {
    return { available: false, version: '', savedAt: '' };
  }
}

async function fetchTextWithTimeout(url, options = {}, timeoutMs = 20000, fetchFn = fetch) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetchFn(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function resolveInstalledRecords(store, { outputFile, snapshotFile, bundleFile, collection, policyFile }) {
  const allFiles = Array.isArray(store?.read?.('files')) ? store.read('files') : [];
  const allCols = Array.isArray(store?.read?.('collections')) ? store.read('collections') : [];
  const byFile = name => (name ? allFiles.find(f => f?.name === name) ?? null : null);

  const outRec = byFile(outputFile);
  const coreName = bundleFile || outRec?.process?.[0]?.args?.arguments?.bundleFile || outputFile;
  const coreRec = byFile(coreName);
  const snapName = snapshotFile || outRec?.process?.[0]?.args?.arguments?.snapshotFile || '';
  const snapRec = byFile(snapName);
  const wbRec = allFiles.find(f =>
    f?.name && f.process?.[0]?.type === 'Script Operator' &&
    f.process?.[0]?.args?.arguments?.outputFile === outputFile &&
    (!snapName || f.process?.[0]?.args?.arguments?.snapshotFile === snapName)
  ) ?? null;
  const colRec = collection ? allCols.find(c => c?.name === collection) ?? null : null;

  const coreBanner = typeof coreRec?.content === 'string'
    ? coreRec.content.match(/^\/\/ Proxy Workflow ([^\n]+) file bundle\n/)?.[1] || ''
    : '';
  const engineOps = (Array.isArray(colRec?.process) ? colRec.process : [])
    .map((op, index) => ({ index, op, info: classifyEngineOperator(op, { activePolicyFile: policyFile || '' }) }))
    .filter(item => item.info.matched);

  const reserved = new Set([outputFile, snapName, coreName, wbRec?.name, policyFile].filter(Boolean));
  const extraOutputs = allFiles
    .filter(f => {
      if (!f?.name || reserved.has(f.name)) return false;
      const op = f.process?.[0];
      const opArgs = op?.args?.arguments;
      if (op?.type !== 'Script Operator' || op.args?.mode !== 'script' || !opArgs) return false;
      if (opArgs.bundleFile !== coreName) return false;
      if (policyFile && opArgs.policyFile !== policyFile) return false;
      return ['provider', 'generate'].includes(opArgs.mode ?? 'generate');
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    coreName,
    snapName,
    workbenchName: wbRec?.name || '',
    coreRec,
    outRec,
    snapRec,
    wbRec,
    colRec,
    extraOutputs,
    installedVersion: coreBanner,
    engineOps,
  };
}

/**
 * Independently verify manifest schema, every artifact SHA-256 / byte length,
 * and cross-file pairing invariants (host-editor.js <-> editor.html, entry.js <-> policy.js).
 */
export async function verifyUpgradeBundleAsync(manifest, files, requiredArtifacts) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, errors: ['发行清单不是有效的 JSON 对象'] };
  }
  if (manifest.schemaVersion !== 1 || typeof manifest.version !== 'string' || !manifest.version.trim()) {
    errors.push('发行清单版本不受支持或缺少版本号');
  }
  if (!manifest.artifacts || typeof manifest.artifacts !== 'object') {
    return { ok: false, errors: [...errors, '发行清单缺少 artifacts 定义'] };
  }
  for (const name of requiredArtifacts) {
    const spec = manifest.artifacts[name];
    const content = files?.[name];
    if (!spec || typeof content !== 'string' || !content.length) {
      errors.push(`缺少必需文件：${name}`);
      continue;
    }
    const [actualSha, actualTrimmed] = await Promise.all([sha256Text(content), trimmedSha256Text(content)]);
    const actualBytes = utf8Bytes(content);
    if (typeof spec.bytes === 'number' && actualBytes !== spec.bytes) {
      errors.push(`${name} 体积校验失败`);
    }
    if (typeof spec.sha256 !== 'string' || actualSha !== spec.sha256) {
      errors.push(`${name} SHA-256 校验失败`);
    }
    if (typeof spec.trimmedSha256 === 'string' && actualTrimmed !== spec.trimmedSha256) {
      errors.push(`${name} 标准化摘要校验失败`);
    }
  }
  if (typeof files?.['editor.html'] === 'string' && typeof files?.['host-editor.js'] === 'string') {
    const htmlDigest = await trimmedSha256Text(files['editor.html']);
    if (!files['host-editor.js'].includes(htmlDigest)) {
      errors.push('host-editor.js 与 editor.html 成对摘要不匹配');
    }
  }
  if (typeof files?.['policy.js'] === 'string' && typeof files?.['entry.js'] === 'string') {
    const coreDigest = await trimmedSha256Text(files['policy.js']);
    const expectedMarker = `// Proxy Workflow ${manifest.version} file bundle\n`;
    if (!files['policy.js'].startsWith(expectedMarker)) {
      errors.push('policy.js 版本标识不匹配');
    }
    if (!files['entry.js'].includes(coreDigest)) {
      errors.push('entry.js 与 policy.js 成对摘要不匹配');
    }
  }
  return { ok: errors.length === 0, errors };
}

async function resolveLatestReleaseMeta(repo, { fetchFn = fetch, apiBase = 'https://api.github.com' } = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'ProxyFlow-Workbench/1' };
  const cleanApi = apiBase.replace(/\/+$/, '');
  const latestRes = await fetchTextWithTimeout(`${cleanApi}/repos/${repo}/releases/latest`, { headers }, 15000, fetchFn);
  if (latestRes.ok) {
    try { return { ok: true, release: JSON.parse(latestRes.text) }; }
    catch { return { ok: false, error: 'GitHub 返回了无法解析的发布信息。' }; }
  }
  if (latestRes.status === 404) {
    const listRes = await fetchTextWithTimeout(`${cleanApi}/repos/${repo}/releases?per_page=10`, { headers }, 15000, fetchFn);
    if (!listRes.ok) {
      return { ok: false, error: `无法访问仓库 ${repo} 的 Release（HTTP ${listRes.status}），请确认仓库为公开仓库或地址正确。` };
    }
    try {
      const list = JSON.parse(listRes.text);
      if (!Array.isArray(list) || !list.length) {
        return { ok: false, error: `仓库 ${repo} 尚未发布任何 Release，请先推送版本标签触发发布。` };
      }
      const picked = list.find(r => !r.draft && Array.isArray(r.assets) && r.assets.some(a => a.name === 'release-manifest.json'))
        || list.find(r => !r.draft)
        || list[0];
      return { ok: true, release: picked };
    } catch {
      return { ok: false, error: 'GitHub 返回了无法解析的 Release 列表。' };
    }
  }
  return { ok: false, error: `查询 GitHub 新版本失败（HTTP ${latestRes.status}），请稍后重试或配置加速镜像。` };
}

function summarizeReleaseNotes(body) {
  if (typeof body !== 'string') return '';
  return body.replace(/\r\n?/g, '\n').trim().slice(0, 800);
}

/**
 * Read-only check against GitHub Releases + installed local files.
 */
export async function checkForWorkbenchUpgrade({
  repo: rawRepo,
  mirror: rawMirror = '',
  store,
  profileId,
  outputFile,
  snapshotFile,
  bundleFile,
  collection,
  policyFile,
  fetchFn = fetch,
  apiBase = 'https://api.github.com',
} = {}) {
  const repo = normalizeRepoInput(rawRepo);
  if (!isValidRepoInput(repo)) {
    return { ok: false, error: '请输入正确的 GitHub 仓库地址（格式：用户名/仓库名，例如 owner/ProxyFlow）。' };
  }
  const mirror = normalizeMirrorInput(rawMirror);
  if (mirror === null) {
    return { ok: false, error: '加速镜像地址格式无效，请填写 http:// 或 https:// 开头的前缀地址（或留空直连）。' };
  }

  const lookup = await resolveLatestReleaseMeta(repo, { fetchFn, apiBase });
  if (!lookup.ok) return lookup;

  const rel = lookup.release;
  const tag = String(rel?.tag_name || '').trim();
  if (!isValidTagInput(tag)) {
    return { ok: false, error: '未能从 GitHub Release 中读取有效的版本标签。' };
  }

  const manifestUrl = buildReleaseAssetUrl({ repo, tag, file: 'release-manifest.json', mirror });
  const manifestRes = await fetchTextWithTimeout(manifestUrl, { headers: { 'User-Agent': 'ProxyFlow-Workbench/1' } }, 15000, fetchFn);
  if (!manifestRes.ok) {
    return {
      ok: false,
      error: `该 Release（${tag}）未包含 ProxyFlow 发行清单（release-manifest.json，HTTP ${manifestRes.status}），请确认已通过新版 Release 工作流发布。`,
    };
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestRes.text);
  } catch {
    return { ok: false, error: '远端 release-manifest.json 格式无效。' };
  }
  if (manifest?.schemaVersion !== 1 || !manifest?.artifacts) {
    return { ok: false, error: '远端 release-manifest.json 版本不兼容。' };
  }

  const installed = resolveInstalledRecords(store, { outputFile, snapshotFile, bundleFile, collection, policyFile });
  if (tag.replace(/^v/i, '') !== manifest.version) return { ok: false, error: '发行标签与清单版本不一致。' };
  if (releaseOrder(manifest.version, manifest.version) === null) {
    return { ok: false, error: '远端发行清单的版本号格式无效。' };
  }
  const order = releaseOrder(manifest.version, installed.installedVersion);
  if (CORE_ARTIFACTS.some(key => !/^[a-f0-9]{64}$/.test(manifest.artifacts[key]?.sha256))) {
    return { ok: false, error: '发行清单缺少有效的程序文件校验值，无法核对版本。' };
  }
  const outdated = [];
  const checkHash = async (label, localText, artifactKey) => {
    const expected = manifest.artifacts?.[artifactKey]?.sha256;
    if (!expected) return;
    const actual = await sha256Text(localText ?? '');
    if (actual !== expected) outdated.push(label);
  };
  await checkHash('核心引擎 (Core)', installed.coreRec?.content, 'policy.js');
  await checkHash('输出入口 (Output)', installed.outRec?.process?.[0]?.args?.content, 'entry.js');
  await checkHash('快照入口 (Snapshot)', installed.snapRec?.process?.[0]?.args?.content, 'entry.js');
  for (const extra of installed.extraOutputs ?? []) {
    await checkHash(`附属输出 (${extra.name})`, extra.process?.[0]?.args?.content, 'entry.js');
  }
  await checkHash('工作台页面 (Workbench)', installed.wbRec?.content, 'editor.html');
  await checkHash('工作台宿主 (Host)', installed.wbRec?.process?.[0]?.args?.content, 'host-editor.js');
  const scriptEngine = installed.engineOps.find(e => e.info.mode === 'script');
  if (scriptEngine) {
    const fileKey = ENGINE_FILE_BY_KIND[scriptEngine.info.kind];
    if (fileKey) await checkHash('资源引擎脚本', scriptEngine.op?.args?.content, fileKey);
  }

  return {
    ok: true,
    repo,
    currentVersion: installed.installedVersion || 'unknown',
    latestVersion: manifest.version || tag.replace(/^v/i, ''),
    latestTag: tag,
    releaseName: String(rel?.name || `ProxyFlow ${tag}`).slice(0, 120),
    publishedAt: typeof rel?.published_at === 'string' ? rel.published_at : '',
    notes: summarizeReleaseNotes(rel?.body),
    hasUpdate: order !== null && order > 0,
    currentNewer: order !== null && order < 0,
    unknownOrder: order === null,
    repair: order === 0 && outdated.length > 0,
    outdatedLabels: outdated,
    rollback: readUpgradeBackupSummary(store, profileId, outputFile),
  };
}

/**
 * Download all required release files server-side, verify SHA-256 + internal pairings,
 * save a clean pre-upgrade rollback snapshot into `$substore`, and return the verified bundle
 * so the Workbench can apply it through official Sub-Store REST PATCH endpoints.
 */
export async function fetchVerifiedWorkbenchUpgrade({
  repo: rawRepo,
  tag: rawTag,
  mirror: rawMirror = '',
  store,
  profileId,
  outputFile,
  snapshotFile,
  bundleFile,
  collection,
  policyFile,
  fetchFn = fetch,
  now = Date.now,
} = {}) {
  const repo = normalizeRepoInput(rawRepo);
  if (!isValidRepoInput(repo)) return { ok: false, error: 'GitHub 仓库名无效。' };
  const tag = String(rawTag || '').trim();
  if (!isValidTagInput(tag)) return { ok: false, error: '目标 Release 标签无效。' };
  const mirror = normalizeMirrorInput(rawMirror);
  if (mirror === null) return { ok: false, error: '加速镜像地址无效。' };

  const installed = resolveInstalledRecords(store, { outputFile, snapshotFile, bundleFile, collection, policyFile });
  if (!installed.coreRec || !installed.outRec || !installed.snapRec || !installed.wbRec) {
    return { ok: false, error: '未能在 Sub-Store 中定位完整的工作区文件，已中止升级。' };
  }

  const requiredArtifacts = [...CORE_ARTIFACTS];
  const scriptKinds = [...new Set(installed.engineOps.filter(e => e.info.mode === 'script').map(e => e.info.kind))];
  for (const kind of scriptKinds) {
    if (ENGINE_FILE_BY_KIND[kind] && !requiredArtifacts.includes(ENGINE_FILE_BY_KIND[kind])) {
      requiredArtifacts.push(ENGINE_FILE_BY_KIND[kind]);
    }
  }
  if (!scriptKinds.length && installed.engineOps.length === 0) {
    requiredArtifacts.push('proxyflow-pipeline.js');
  }

  const manifestUrl = buildReleaseAssetUrl({ repo, tag, file: 'release-manifest.json', mirror });
  const manifestRes = await fetchTextWithTimeout(manifestUrl, { headers: { 'User-Agent': 'ProxyFlow-Workbench/1' } }, 20000, fetchFn);
  if (!manifestRes.ok) {
    return { ok: false, error: `下载 release-manifest.json 失败（HTTP ${manifestRes.status}）。` };
  }
  let manifest;
  try { manifest = JSON.parse(manifestRes.text); }
  catch { return { ok: false, error: '远端 release-manifest.json 格式无效。' }; }

  if (tag.replace(/^v/i, '') !== manifest?.version) {
    return { ok: false, error: '发行标签与清单版本不一致，已停止升级。' };
  }
  const order = releaseOrder(manifest.version, installed.installedVersion);
  if (order === null || order < 0) return { ok: false, error: '目标版本较旧或版本无法识别，已停止升级。需要恢复旧版时请使用回退功能。' };
  const downloaded = {};
  for (const name of requiredArtifacts) {
    const url = buildReleaseAssetUrl({ repo, tag, file: name, mirror });
    const res = await fetchTextWithTimeout(url, { headers: { 'User-Agent': 'ProxyFlow-Workbench/1' } }, 30000, fetchFn);
    if (!res.ok) {
      return { ok: false, error: `下载 ${name} 失败（HTTP ${res.status}），已取消升级，现有配置未受影响。` };
    }
    downloaded[name] = res.text;
  }

  const check = await verifyUpgradeBundleAsync(manifest, downloaded, requiredArtifacts);
  if (!check.ok) {
    return {
      ok: false,
      error: `完整性校验未通过，已中止升级（${check.errors.slice(0, 3).join('；')}）。`,
    };
  }

  // Save pre-upgrade rollback snapshot (ONLY code/process records; NEVER Policy, Template, or Secrets).
  const savedAt = new Date(now()).toISOString();
  const extraNames = (installed.extraOutputs ?? []).map(f => f.name);
  const extraRecords = Object.fromEntries((installed.extraOutputs ?? []).map(f => [f.name, { process: f.process }]));
  const backupObj = {
    schemaVersion: UPGRADE_BACKUP_SCHEMA,
    fromVersion: installed.installedVersion || 'unknown',
    toVersion: manifest.version,
    savedAt,
    names: {
      core: installed.coreName,
      output: outputFile,
      snapshot: installed.snapName,
      workbench: installed.workbenchName,
      collection: collection || '',
      ...(extraNames.length ? { extraOutputs: extraNames } : {}),
    },
    records: {
      core: { content: installed.coreRec.content },
      output: { process: installed.outRec.process },
      snapshot: { process: installed.snapRec.process },
      workbench: { content: installed.wbRec.content, process: installed.wbRec.process },
      ...(installed.colRec ? { collection: { process: installed.colRec.process } } : {}),
      ...(extraNames.length ? { extraOutputs: extraRecords } : {}),
    },
  };
  const key = upgradeBackupStoreKey(profileId, outputFile);
  const expected = JSON.stringify(backupObj);
  try {
    if (store.write(backupObj, key) === false || JSON.stringify(store.read(key)) !== expected) {
      return { ok: false, error: '旧版本备份未通过读回校验，已停止升级。' };
    }
  } catch {
    return { ok: false, error: '旧版本备份保存或读取失败，已停止升级。' };
  }

  return {
    ok: true,
    version: manifest.version,
    tag,
    repo,
    backupSaved: true,
    rollback: { available: true, version: backupObj.fromVersion, savedAt },
    names: backupObj.names,
    files: downloaded,
  };
}

/**
 * Read saved pre-upgrade rollback backup for one-click restore via Sub-Store REST API.
 */
export function readWorkbenchUpgradeBackup({ store, profileId, outputFile }) {
  try {
    const rec = store?.read?.(upgradeBackupStoreKey(profileId, outputFile));
    if (!rec || rec.schemaVersion !== UPGRADE_BACKUP_SCHEMA || !rec.records || !rec.names) {
      return { ok: false, error: '当前没有可回退的旧版本备份。' };
    }
    return {
      ok: true,
      fromVersion: rec.fromVersion || 'unknown',
      savedAt: rec.savedAt || '',
      names: rec.names,
      records: rec.records,
    };
  } catch {
    return { ok: false, error: '读取旧版本备份失败。' };
  }
}
