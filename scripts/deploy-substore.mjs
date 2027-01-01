#!/usr/bin/env node
/**
 * ProxyFlow Sub-Store CLI Installer, Upgrader, Verifier & Rollback Tool (Plan 3 Hybrid Mode)
 *
 * Zero external runtime dependencies (Node.js >= 22 built-in fetch/crypto/fs/util).
 *
 * Why Plan 3 Hybrid Mode?
 * - Core (`policy.js`), Entry (`entry.js`), and Workbench (`editor.html` + `host-editor.js`)
 *   stay locally installed and atomically paired inside Sub-Store, eliminating remote cache
 *   skew (HTTP 500 E_EDITOR_HOST_CONTENT / E_BUNDLE_DIGEST) and keeping daily scheduled Gist
 *   syncs 100% independent of GitHub availability.
 * - Engine operators (`proxyflow-pipeline.js` / `iplens.js` / `nodeform.js`) support BOTH
 *   local embedded mode (`--engine-mode script`) and pinned immutable GitHub Release URL mode
 *   (`--engine-mode link`).
 * - Every upgrade verifies SHA-256 and cross-file pairings BEFORE touching Sub-Store, saves a
 *   0600 pre-upgrade backup, auto-rolls back on mid-flight write failure, verifies Policy /
 *   Template / Secrets remain byte-for-byte untouched, and probes live loopback health.
 *
 * Security notes:
 * - Pass Sub-Store base URL via `SUB_STORE_BASE_URL` env var to avoid shell history exposure.
 * - Optional `GITHUB_TOKEN` env var is supported for private repositories / higher API limits.
 * - Neither `SUB_STORE_BASE_URL` nor `GITHUB_TOKEN` is ever printed to stdout/stderr or written to backups.
 */

import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { planCodeRollback } from '../src/rollback.mjs';
import { initialWorkspace } from '../src/install/initial.mjs';
import { hasValidProcessOperatorIds } from '../src/engine-operator.mjs';
import {
  ENGINE_SCRIPT_FILES,
  RELEASE_ARTIFACT_ROLES,
  WORKSPACE_CORE_ARTIFACTS,
  buildPinnedReleaseUrl,
  discoverWorkspace,
  isValidGitHubRepo,
  isValidReleaseTag,
  planFreshInstall,
  planWorkspaceUpgrade,
  sha256Hex,
  trimmedSha256Hex,
  verifyReleaseBundle,
} from '../src/release.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const BACKUP_SCHEMA_VERSION = 1;

function printHelp() {
  console.log(`ProxyFlow Sub-Store 部署 / 升级 / 核验 / 回滚工具 (Plan 3 Hybrid Mode)

用法:
  node scripts/deploy-substore.mjs <command> [options]

命令:
  upgrade   安全升级已有工作区（预校验 SHA-256 + 自动 0600 备份 + 原子更新工作台 + 失败自动回滚 + 读回探活）
  install   全新安装一套 ProxyFlow 工作区（拒绝覆盖已有同名文件）
  verify    只读核验工作区健康状态、成对哈希与当前版本（可对比本地 dist 或 GitHub Release）
  rollback  从升级前自动保存的 0600 备份 JSON 一键回滚

通用连接参数:
  --base-url <url>        Sub-Store 后端地址（推荐用环境变量 SUB_STORE_BASE_URL，避免进入命令历史）
                          示例: http://127.0.0.1:3001/你的后端路径
  --timeout-ms <ms>       单次 HTTP 请求超时（默认 30000）

产物来源（upgrade / install 必选其一；verify 可选）:
  --from-dist <dir>       从本地构建目录读取（例如 ./dist）
  --repo <owner/repo>     从 GitHub Release 拉取（支持私有仓库，读取环境变量 GITHUB_TOKEN）
  --version <tag|latest>  Release 标签名或 latest（配合 --repo，默认 latest）
  --mirror <url>          可选 GitHub 下载加速代理前缀（仍严格校验 SHA-256，防篡改）

工作区定位参数:
  --workbench-file <name> 通过工作台文件名自动发现全部关联文件（推荐，支持任意自定义命名）
  --prefix <name>         按前缀推断（<prefix>-Workbench/-Output/-Snapshot/-Core/-Collection）
  --core-file <name>      显式覆盖 Core 文件名
  --output-file <name>    显式覆盖 Output 文件名
  --snapshot-file <name>  显式覆盖 Snapshot 文件名
  --collection <name>     显式覆盖组合名称

引擎与模式选项:
  --engine-mode <mode>    upgrade 默认 preserve（保持现有）；可选 script（本地内嵌）或 link（锁定 Release URL）
                          install 默认 script
  --engine-script <name>  upgrade 默认 auto；可选 pipeline / iplens / nodeform
  --engine-url <url>      自定义引擎远程链接（配合 --engine-mode link 使用；使用 --repo 时自动生成）
  --skip-engine           upgrade 时跳过更新组合中的引擎脚本（仅更新 Core / Output / Snapshot / Workbench）

其他选项:
  --profile <id>          install 必选：工作区 profileId（如 my-proxy）
  --template <path>       install 可选：初始 YAML 模板路径（均省略时使用 YYDS Mini 适配模板）
  --policy <path>         install 可选：配套 Policy JSON 路径（仅指定其中一项时另一项沿用 examples/standard-*）
  --backup-dir <dir>      备份输出目录（默认 ~/.local/state/proxyflow-upgrades）
  --backup <path>         rollback 必选：备份 JSON 文件路径
  --dry-run               预演模式：完成拉取、SHA-256 校验与计划输出，但不向 Sub-Store 写入任何变更
  --json                  以机器可读 JSON 输出结果摘要
  -h, --help              显示此帮助

示例:
  # 1) 从 GitHub 最新 Release 一键安全升级 本机回环上的 Demo
  SUB_STORE_BASE_URL="http://127.0.0.1:3001/你的路径" \\
    node scripts/deploy-substore.mjs upgrade --workbench-file Demo-Workbench --repo OWNER/REPO --version latest

  # 2) 从本地 dist 目录预演升级（只校验不写入）
  SUB_STORE_BASE_URL="http://127.0.0.1:3001/你的路径" \\
    node scripts/deploy-substore.mjs upgrade --prefix Demo --from-dist ./dist --dry-run

  # 3) 只读核验工作区状态
  SUB_STORE_BASE_URL="http://127.0.0.1:3001/你的路径" \\
    node scripts/deploy-substore.mjs verify --workbench-file Demo-Workbench --from-dist ./dist

  # 4) 从备份一键回滚
  SUB_STORE_BASE_URL="http://127.0.0.1:3001/你的路径" \\
    node scripts/deploy-substore.mjs rollback --backup ~/.local/state/proxyflow-upgrades/pre-upgrade-xxx.json
`);
}

function normalizeBaseUrl(raw) {
  const trimmed = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('E_BASE_URL_REQUIRED: 请通过 --base-url 或环境变量 SUB_STORE_BASE_URL 指定 Sub-Store 地址');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('E_BASE_URL_INVALID: SUB_STORE_BASE_URL 不是合法的 http/https 地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('E_BASE_URL_INVALID: SUB_STORE_BASE_URL 必须是 http:// 或 https://');
  }
  return trimmed;
}

/**
 * Redact URL paths so secret Sub-Store backend paths never appear in error messages or logs.
 */
export function redactUrlHostOnly(raw) {
  try {
    const u = new URL(raw);
    return `${u.protocol}//${u.host}/***`;
  } catch {
    return '***';
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30000, fetchFn = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Sub-Store REST API adapter (zero secret leakage in errors).
 */
export function createSubStoreClient({ baseUrl, timeoutMs = 30000, fetchFn = fetch }) {
  const cleanBase = normalizeBaseUrl(baseUrl);
  const safeOrigin = redactUrlHostOnly(cleanBase);

  async function req(apiPath, { method = 'GET', body, expectJson = true } = {}) {
    const url = `${cleanBase}${apiPath}`;
    // Never echo an upstream body, query, or user-provided file name.
    const endpoint = method + ' ' + apiPath.split(/[/?]/)[2];
    let res, text;
    try {
      res = await fetchWithTimeout(url, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
        ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
      }, timeoutMs, fetchFn);
      if (res.ok) text = await res.text();
    } catch (err) {
      throw new Error(`E_SUBSTORE_NETWORK (${endpoint}): ${err?.name === 'AbortError' ? 'timeout' : 'network error'}`);
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`E_SUBSTORE_HTTP_${res.status} (${endpoint})`);
    }
    if (!expectJson) return { status: res.status, text, headers: res.headers };
    try {
      return { status: res.status, json: JSON.parse(text), text, headers: res.headers };
    } catch {
      throw new Error(`E_SUBSTORE_JSON (${endpoint}): invalid JSON response`);
    }
  }

  return {
    safeOrigin,
    async listFiles() {
      const { json } = await req('/api/files');
      if (!Array.isArray(json?.data)) throw new Error('E_SUBSTORE_JSON: invalid file listing');
      return json.data;
    },
    async listCollections() {
      const { json } = await req('/api/collections');
      return Array.isArray(json?.data) ? json.data : [];
    },
    async getWholeFile(name) {
      const { json } = await req(`/api/wholeFile/${encodeURIComponent(name)}`);
      return json?.data ?? null;
    },
    async getCollection(name) {
      const { json } = await req(`/api/collection/${encodeURIComponent(name)}`);
      return json?.data ?? null;
    },
    async createFile(payload) {
      return req('/api/files', { method: 'POST', body: payload });
    },
    async patchFile(name, payload) {
      return req(`/api/file/${encodeURIComponent(name)}`, { method: 'PATCH', body: payload });
    },
    async createCollection(payload) {
      return req('/api/collections', { method: 'POST', body: payload });
    },
    async patchCollection(name, payload) {
      return req(`/api/collection/${encodeURIComponent(name)}`, { method: 'PATCH', body: payload });
    },
    async fetchRenderedFile(name, query = '') {
      const suffix = query ? (query.startsWith('?') ? query : `?${query}`) : '';
      return req(`/api/file/${encodeURIComponent(name)}${suffix}`, { method: 'GET', expectJson: false });
    },
  };
}

/**
 * Load and strictly verify a release bundle from either:
 * - local `dist/` directory (`fromDist`), or
 * - GitHub Releases (`repo` + `version`, optional `mirror` and `githubToken`).
 */
export async function loadReleaseBundle({
  fromDist = '',
  repo = '',
  version = 'latest',
  mirror = '',
  githubToken = '',
  githubApiBase = 'https://api.github.com',
  requiredArtifacts = Object.keys(RELEASE_ARTIFACT_ROLES),
  timeoutMs = 30000,
  fetchFn = fetch,
} = {}) {
  if (fromDist && repo) {
    throw new Error('E_SOURCE_CONFLICT: --from-dist 与 --repo 不能同时指定');
  }
  if (!fromDist && !repo) {
    throw new Error('E_SOURCE_REQUIRED: 请指定 --from-dist <dir> 或 --repo <owner/repo>');
  }

  if (fromDist) {
    const dir = resolve(fromDist);
    let manifest;
    try {
      manifest = JSON.parse(await readFile(join(dir, 'release-manifest.json'), 'utf8'));
    } catch {
      throw new Error(`E_MANIFEST_READ: 无法读取 ${join(dir, 'release-manifest.json')}，请先运行 npm run build`);
    }
    const files = {};
    for (const name of requiredArtifacts) {
      try {
        files[name] = await readFile(join(dir, name), 'utf8');
      } catch {
        throw new Error(`E_ARTIFACT_READ: 缺少本地构建产物 ${join(dir, name)}`);
      }
    }
    const check = verifyReleaseBundle(manifest, files, { requiredArtifacts });
    if (!check.ok) {
      throw new Error(`E_BUNDLE_VERIFY_FAILED:\n  - ${check.errors.join('\n  - ')}`);
    }
    return {
      sourceKind: 'local',
      sourceLabel: dir,
      repo: '',
      tag: `v${manifest.version}`,
      manifest,
      files,
    };
  }

  // GitHub Release mode
  if (!isValidGitHubRepo(repo)) {
    throw new Error(`E_INVALID_REPO: 无效的 GitHub 仓库名 "${repo}"（期望格式 owner/repo）`);
  }
  const cleanApiBase = String(githubApiBase).replace(/\/+$/, '');
  const apiHeaders = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ProxyFlow-Deployer/1',
    ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
  };

  let resolvedTag = String(version || 'latest').trim();
  let releaseMeta = null;

  if (resolvedTag === 'latest') {
    const url = `${cleanApiBase}/repos/${repo}/releases/latest`;
    let res = await fetchWithTimeout(url, { headers: apiHeaders }, timeoutMs, fetchFn);
    if (res.status === 404) {
      // Fall back to newest release (including prereleases such as v0.5.0-beta.4) if no stable release exists yet.
      const listRes = await fetchWithTimeout(`${cleanApiBase}/repos/${repo}/releases?per_page=10`, { headers: apiHeaders }, timeoutMs, fetchFn);
      if (!listRes.ok) {
        throw new Error(`E_GITHUB_RELEASE_LIST (${listRes.status}): 无法查询 ${repo} 的 Release 列表`);
      }
      const releases = await listRes.json();
      if (!Array.isArray(releases) || releases.length === 0) {
        throw new Error(`E_GITHUB_NO_RELEASES: 仓库 ${repo} 尚未发布任何 Release`);
      }
      releaseMeta = releases.find(r => !r.draft && Array.isArray(r.assets) && r.assets.some(a => a.name === 'release-manifest.json'))
        || releases.find(r => !r.draft)
        || releases[0];
    } else if (!res.ok) {
      throw new Error(`E_GITHUB_RELEASE_LOOKUP (${res.status}): 无法查询 ${repo} 最新 Release`);
    } else {
      releaseMeta = await res.json();
    }
    resolvedTag = String(releaseMeta?.tag_name || '').trim();
  } else {
    if (!isValidReleaseTag(resolvedTag)) {
      throw new Error(`E_INVALID_RELEASE_TAG: 无效的版本标签 "${resolvedTag}"`);
    }
    const res = await fetchWithTimeout(
      `${cleanApiBase}/repos/${repo}/releases/tags/${encodeURIComponent(resolvedTag)}`,
      { headers: apiHeaders },
      timeoutMs,
      fetchFn,
    );
    if (res.ok) {
      releaseMeta = await res.json();
    } else if (res.status === 404 && githubToken) {
      throw new Error(`E_GITHUB_RELEASE_NOT_FOUND: 未找到 ${repo} 的标签 ${resolvedTag}`);
    }
    // If unauthenticated API lookup hit rate limit (403) or mirror-only mode, continue with direct pinned download URLs.
  }

  if (!isValidReleaseTag(resolvedTag)) {
    throw new Error('E_GITHUB_TAG_UNRESOLVED: 无法确定目标 Release 标签');
  }

  const assetUrlMap = new Map();
  if (Array.isArray(releaseMeta?.assets)) {
    for (const asset of releaseMeta.assets) {
      if (asset?.name) {
        assetUrlMap.set(asset.name, {
          apiUrl: asset.url,
          browserUrl: asset.browser_download_url,
        });
      }
    }
  }

  async function downloadAsset(fileName) {
    const meta = assetUrlMap.get(fileName);
    let url;
    let headers = { 'User-Agent': 'ProxyFlow-Deployer/1' };
    if (githubToken && meta?.apiUrl && !mirror) {
      // Private repo asset download via GitHub API binary media type
      url = meta.apiUrl;
      headers = { ...headers, Accept: 'application/octet-stream', Authorization: `Bearer ${githubToken}` };
    } else {
      url = buildPinnedReleaseUrl({ repo, tag: resolvedTag, file: fileName, mirror });
      if (githubToken && !mirror) headers.Authorization = `Bearer ${githubToken}`;
    }
    const res = await fetchWithTimeout(url, { headers, redirect: 'follow' }, timeoutMs, fetchFn);
    if (!res.ok) {
      throw new Error(`E_GITHUB_ASSET_DOWNLOAD (${res.status}): 下载 ${fileName} 失败`);
    }
    return res.text();
  }

  const manifestText = await downloadAsset('release-manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    throw new Error('E_MANIFEST_JSON: 远端 release-manifest.json 不是有效 JSON');
  }

  const files = {};
  for (const name of requiredArtifacts) {
    files[name] = await downloadAsset(name);
  }

  const check = verifyReleaseBundle(manifest, files, { requiredArtifacts });
  if (!check.ok) {
    throw new Error(`E_BUNDLE_VERIFY_FAILED:\n  - ${check.errors.join('\n  - ')}`);
  }

  return {
    sourceKind: 'github',
    sourceLabel: `${repo}@${resolvedTag}`,
    repo,
    tag: resolvedTag,
    mirror,
    manifest,
    files,
  };
}

function timestampSlug(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function writePrivateBackup(backupDir, workspaceName, backupObj) {
  await mkdir(backupDir, { recursive: true });
  const safeWs = String(workspaceName || 'workspace').replace(/[^A-Za-z0-9_.-]/g, '_');
  const filePath = join(backupDir, `pre-upgrade-${safeWs}-${timestampSlug()}-${randomUUID()}.json`);
  await writeFile(filePath, JSON.stringify(backupObj, null, 2) + '\n', { mode: 0o600 });
  await chmod(filePath, 0o600);
  return filePath;
}

async function readStep(client, step) {
  return step.kind === 'file' ? client.getWholeFile(step.name) : client.getCollection(step.name);
}

function matchesPayload(record, payload) {
  return Object.entries(payload).every(([field, value]) => isDeepStrictEqual(record?.[field], value));
}

async function restoreStep(client, step) {
  const { kind, name, payload } = step;
  if (kind === 'file') await client.patchFile(name, payload);
  else await client.patchCollection(name, payload);
  if (!matchesPayload(await readStep(client, step), payload)) throw new Error(`E_ROLLBACK_READBACK: ${name}`);
}

async function rollbackSteps(client, completedSteps) {
  const failed = [];
  for (const step of [...completedSteps].reverse()) {
    try {
      const payload = Object.fromEntries(Object.keys(step.payload).map(key => [key, step.before[key]]));
      const current = await readStep(client, step);
      if (matchesPayload(current, payload)) continue;
      // Never overwrite an intervening user edit with the old record.
      if (!matchesPayload(current, step.payload)) throw new Error('E_ROLLBACK_CONFLICT');
      await restoreStep(client, { ...step, payload });
    } catch {
      failed.push(step.name);
    }
  }
  return failed;
}

async function verifyWorkspaceLiveProbes(client, workspace, { allowNoSnapshot = false } = {}) {
  const probes = {};
  const wbRes = await client.fetchRenderedFile(workspace.workbench.name);
  probes.workbenchHttp = wbRes.status;
  probes.workbenchBytes = Buffer.byteLength(wbRes.text, 'utf8');
  if (!wbRes.text.includes('id="online-config"')) {
    throw new Error('E_VERIFY_WORKBENCH_HTML: 工作台未返回预期在线配置标记');
  }

  const bindRes = await client.fetchRenderedFile(workspace.workbench.name, 'pwEngine=binding');
  let binding;
  try {
    binding = JSON.parse(bindRes.text);
  } catch {
    throw new Error('E_VERIFY_BINDING_JSON: ?pwEngine=binding 未返回有效 JSON');
  }
  probes.binding = binding;

  const snapRes = await client.fetchRenderedFile(workspace.snapshot.name);
  let snapJson;
  try {
    snapJson = JSON.parse(snapRes.text);
  } catch {
    throw new Error('E_VERIFY_SNAPSHOT_JSON: Snapshot 入口未返回有效 JSON');
  }
  if (snapJson?.code === 'E_NO_SNAPSHOT') {
    if (!allowNoSnapshot) {
      probes.snapshotState = 'empty';
    } else {
      probes.snapshotState = 'empty_initial';
    }
  } else {
    probes.snapshotState = 'ready';
    probes.snapshotNodes = Array.isArray(snapJson?.nodes) ? snapJson.nodes.length : null;
  }
  return probes;
}

/**
 * Hydrate full file & collection records via `GET /api/wholeFile/:name` and `GET /api/collection/:name`.
 * Real Sub-Store `GET /api/files` omits file `content` for list performance, so backups,
 * digest checks, and pairing verification MUST always read full records via `wholeFile`.
 */
async function discoverHydratedWorkspace(client, opts) {
  const [allFiles, allCollections] = await Promise.all([
    client.listFiles(),
    client.listCollections(),
  ]);
  const initial = discoverWorkspace({
    files: allFiles,
    collections: allCollections,
    ...opts,
  });

  const fileNamesToHydrate = [...new Set([
    initial.workbench.name,
    initial.output.name,
    initial.snapshot.name,
    initial.core.name,
    initial.policyFile,
    initial.templateFile,
    ...initial.secretFileNames,
    ...(initial.extraOutputs ?? []).map(e => e.name),
    ...(initial.extraOutputs ?? []).map(e => e.overlayFile),
  ].filter(Boolean))];

  const hydratedFilesMap = new Map(allFiles.filter(f => f?.name).map(f => [f.name, f]));
  await Promise.all(fileNamesToHydrate.map(async name => {
    try {
      const full = await client.getWholeFile(name);
      if (full && full.name === name) hydratedFilesMap.set(name, full);
    } catch {
      // Missing file will be reported cleanly by discoverWorkspace / plan checks
    }
  }));

  const hydratedColsMap = new Map(allCollections.filter(c => c?.name).map(c => [c.name, c]));
  if (initial.collection.name) {
    try {
      const fullCol = await client.getCollection(initial.collection.name);
      if (fullCol && fullCol.name === initial.collection.name) {
        hydratedColsMap.set(initial.collection.name, fullCol);
      }
    } catch {
      // Missing collection handled downstream
    }
  }

  return discoverWorkspace({
    files: [...hydratedFilesMap.values()],
    collections: [...hydratedColsMap.values()],
    ...opts,
  });
}

/**
 * Execute safe upgrade of an existing Sub-Store workspace.
 */
export async function executeUpgrade({
  client,
  bundle,
  prefix = '',
  workbenchFile = '',
  outputFile = '',
  snapshotFile = '',
  coreFile = '',
  collectionName = '',
  engineMode = 'preserve',
  engineScript = 'auto',
  engineUrl = '',
  skipEngine = false,
  dryRun = false,
  backupDir = join(homedir(), '.local', 'state', 'proxyflow-upgrades'),
} = {}) {
  const workspace = await discoverHydratedWorkspace(client, {
    prefix,
    workbenchFile,
    outputFile,
    snapshotFile,
    coreFile,
    collectionName,
  });

  const releaseUrlForEngine = artifactFile => {
    if (engineUrl) return engineUrl;
    if (bundle.repo && bundle.tag) {
      return buildPinnedReleaseUrl({
        repo: bundle.repo,
        tag: bundle.tag,
        file: artifactFile,
        mirror: bundle.mirror || '',
      });
    }
    return '';
  };

  const plan = planWorkspaceUpgrade({
    workspace,
    files: bundle.files,
    engineMode,
    engineScript,
    releaseUrlForEngine,
    skipEngine,
  });

  const summary = {
    action: 'upgrade',
    dryRun: Boolean(dryRun),
    targetVersion: bundle.manifest.version,
    source: bundle.sourceLabel,
    workspace: {
      workbench: workspace.workbench.name,
      output: workspace.output.name,
      snapshot: workspace.snapshot.name,
      core: workspace.core.name,
      collection: workspace.collection.name,
      policyFile: workspace.policyFile,
      templateFile: workspace.templateFile,
      secretFileNames: workspace.secretFileNames,
      extraOutputs: (workspace.extraOutputs ?? []).map(e => ({
        name: e.name,
        mode: e.mode,
        ...(e.overlayFile ? { overlayFile: e.overlayFile } : {}),
      })),
    },
    engine: plan.engineSummary,
    protectedFiles: plan.protectedFileNames,
    steps: plan.steps.map(s => ({ kind: s.kind, role: s.role, name: s.name, method: s.method })),
  };

  if (dryRun) {
    return { ok: true, ...summary };
  }

  // Save 0600 backup BEFORE mutating a single byte in Sub-Store
  const backupObj = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    kind: 'proxyflow-substore-upgrade-backup',
    createdAt: new Date().toISOString(),
    targetVersion: bundle.manifest.version,
    workspace: summary.workspace,
    protectedDigests: plan.protectedDigests,
    records: {
      extraOutputs: Object.fromEntries(workspace.extraOutputs.map(extra => [extra.name, { process: extra.record.process }])),
      core: workspace.core.record,
      output: workspace.output.record,
      snapshot: workspace.snapshot.record,
      workbench: workspace.workbench.record,
      ...(skipEngine ? {} : { collection: workspace.collection.record }),
    },
  };
  const backupPath = await writePrivateBackup(backupDir, workspace.workbench.name || prefix, backupObj);

  const attempted = [];
  let probes;
  try {
    for (const step of plan.steps) {
      attempted.push(step);
      if (step.kind === 'file') await client.patchFile(step.name, step.payload);
      else await client.patchCollection(step.name, step.payload);
    }
    for (const step of plan.steps) {
      const actual = await readStep(client, step);
      if (!matchesPayload(actual, step.payload) ||
          (step.kind === 'collection' && actual.process?.[0]?.type !== 'Quick Setting Operator')) {
        throw new Error(`E_READBACK_MISMATCH: ${step.name}`);
      }
    }
    for (const [name, digest] of Object.entries(plan.protectedDigests)) {
      const actual = await client.getWholeFile(name);
      if (sha256Hex(actual?.content ?? '') !== digest) throw new Error(`E_PROTECTED_FILE_CHANGED: ${name}`);
    }
    probes = await verifyWorkspaceLiveProbes(client, workspace);
    if (!skipEngine && probes.binding?.hasEngineOperator !== true) throw new Error('E_VERIFY_ENGINE_UNBOUND');
  } catch (err) {
    const failed = await rollbackSteps(client, attempted);
    const status = failed.length ? 'PARTIAL ' + failed.join(', ') : 'OK';
    throw new Error(`E_UPGRADE_WRITE_FAILED (${err.message}); auto-rollback=${status}; backup=${backupPath}`);
  }

  return {
    ok: true,
    ...summary,
    backupPath,
    probes,
  };
}

/**
 * Execute fresh workspace installation into Sub-Store.
 */
export async function executeInstall({
  client,
  bundle,
  prefix,
  profileId,
  collectionName,
  templatePath,
  policyPath,
  engineMode = 'script',
  engineScript = 'pipeline',
  engineUrl = '',
  dryRun = false,
} = {}) {
  const defaults = !templatePath && !policyPath ? await initialWorkspace() : null;
  const [allFiles, allCollections, rawTemplate, rawPolicy] = await Promise.all([
    client.listFiles(),
    client.listCollections(),
    defaults?.templateContent ?? readFile(resolve(templatePath ?? join(REPO_ROOT, 'examples/standard-base.yaml')), 'utf8'),
    defaults?.policyContent ?? readFile(resolve(policyPath ?? join(REPO_ROOT, 'examples/standard-policy.json')), 'utf8'),
  ]);

  let policyContent = rawPolicy;
  try {
    const parsed = JSON.parse(rawPolicy);
    if (parsed && typeof parsed === 'object' && profileId && parsed.profileId !== profileId) {
      parsed.profileId = profileId;
      policyContent = JSON.stringify(parsed, null, 2) + '\n';
    }
  } catch {
    throw new Error(`E_POLICY_JSON: 初始策略文件不是有效 JSON (${policyPath})`);
  }

  const existingCollection = allCollections.find(c => c?.name === collectionName) ?? null;
  const releaseUrlForEngine = artifactFile => {
    if (engineUrl) return engineUrl;
    if (bundle.repo && bundle.tag) {
      return buildPinnedReleaseUrl({
        repo: bundle.repo,
        tag: bundle.tag,
        file: artifactFile,
        mirror: bundle.mirror || '',
      });
    }
    return '';
  };

  const plan = planFreshInstall({
    prefix,
    profileId,
    collectionName,
    templateContent: rawTemplate,
    policyContent,
    files: bundle.files,
    engineMode,
    engineScript,
    releaseUrlForEngine,
    existingFileNames: allFiles.map(f => f?.name).filter(Boolean),
    existingCollection,
  });

  const summary = {
    action: 'install',
    dryRun: Boolean(dryRun),
    targetVersion: bundle.manifest.version,
    source: bundle.sourceLabel,
    names: plan.names,
    collectionName,
    profileId,
    engineMode: plan.engineMode,
    engineScript: plan.engineScript,
    steps: plan.steps.map(s => ({ kind: s.kind, role: s.role, name: s.name, method: s.method })),
  };

  if (dryRun) {
    return { ok: true, ...summary };
  }

  for (const step of plan.steps) {
    if (step.kind === 'file') {
      await client.createFile(step.payload);
    } else if (step.kind === 'collection') {
      if (step.method === 'POST') await client.createCollection(step.payload);
      else await client.patchCollection(step.name, step.payload);
    }
  }

  const workspace = {
    workbench: { name: plan.names.workbench },
    snapshot: { name: plan.names.snapshot },
  };
  const probes = await verifyWorkspaceLiveProbes(client, workspace, { allowNoSnapshot: true });
  return { ok: true, ...summary, probes };
}

/**
 * Pure read-only verification of an installed Sub-Store workspace (optionally compared against a release bundle).
 */
export async function executeVerify({
  client,
  bundle = null,
  prefix = '',
  workbenchFile = '',
  outputFile = '',
  snapshotFile = '',
  coreFile = '',
  collectionName = '',
} = {}) {
  const workspace = await discoverHydratedWorkspace(client, {
    prefix,
    workbenchFile,
    outputFile,
    snapshotFile,
    coreFile,
    collectionName,
  });

  const issues = [];
  if (!workspace.core.record) issues.push(`missing Core file: ${workspace.core.name}`);
  if (!workspace.output.record) issues.push(`missing Output file: ${workspace.output.name}`);
  if (!workspace.snapshot.record) issues.push(`missing Snapshot file: ${workspace.snapshot.name}`);
  if (!workspace.workbench.record) issues.push(`missing Workbench file: ${workspace.workbench.name}`);
  if (!workspace.collection.record) issues.push(`missing Collection: ${workspace.collection.name}`);

  const coreText = workspace.core.record?.content ?? '';
  const outScript = workspace.output.record?.process?.[0]?.args?.content ?? '';
  const snapScript = workspace.snapshot.record?.process?.[0]?.args?.content ?? '';
  const wbHtml = workspace.workbench.record?.content ?? '';
  const wbHost = workspace.workbench.record?.process?.[0]?.args?.content ?? '';

  const coreBannerMatch = coreText.match(/^\/\/ Proxy Workflow ([^\n]+) file bundle\n/);
  const installedVersion = coreBannerMatch ? coreBannerMatch[1] : 'unknown';

  const coreTrimmedSha = coreText ? trimmedSha256Hex(coreText) : '';
  const wbHtmlTrimmedSha = wbHtml ? trimmedSha256Hex(wbHtml) : '';

  const pairings = {
    workbenchPaired: Boolean(wbHtmlTrimmedSha && wbHost.includes(wbHtmlTrimmedSha)),
    outputPairedWithCore: Boolean(coreTrimmedSha && outScript.includes(coreTrimmedSha)),
    snapshotPairedWithCore: Boolean(coreTrimmedSha && snapScript.includes(coreTrimmedSha)),
    extraOutputsPairedWithCore: (workspace.extraOutputs ?? []).every(extra => {
      const script = extra.record?.process?.[0]?.args?.content ?? '';
      return Boolean(coreTrimmedSha && script.includes(coreTrimmedSha));
    }),
    quickSettingFirst: workspace.collection.record?.process?.[0]?.type === 'Quick Setting Operator',
    operatorIdsValid: [
      workspace.collection.record?.process,
      workspace.output.record?.process,
      workspace.snapshot.record?.process,
      workspace.workbench.record?.process,
      ...(workspace.extraOutputs ?? []).map(extra => extra.record?.process),
    ].every(proc => hasValidProcessOperatorIds(proc)),
  };
  if (!pairings.workbenchPaired) issues.push('Workbench HTML and host-editor.js digest mismatch');
  if (!pairings.outputPairedWithCore) issues.push('Output entry.js and Core policy.js digest mismatch');
  if (!pairings.snapshotPairedWithCore) issues.push('Snapshot entry.js and Core policy.js digest mismatch');
  if (!pairings.extraOutputsPairedWithCore) issues.push('Companion output entry.js and Core policy.js digest mismatch');
  if (!pairings.operatorIdsValid) issues.push('One or more Sub-Store Script Operators are missing a unique string id (Sub-Store frontend save hazard)');

  let comparison = null;
  if (bundle) {
    const diffs = [];
    if (sha256Hex(coreText) !== bundle.manifest.artifacts['policy.js'].sha256) diffs.push('policy.js');
    if (sha256Hex(outScript) !== bundle.manifest.artifacts['entry.js'].sha256) diffs.push('output:entry.js');
    if (sha256Hex(snapScript) !== bundle.manifest.artifacts['entry.js'].sha256) diffs.push('snapshot:entry.js');
    for (const extra of workspace.extraOutputs ?? []) {
      const script = extra.record?.process?.[0]?.args?.content ?? '';
      if (sha256Hex(script) !== bundle.manifest.artifacts['entry.js'].sha256) {
        diffs.push(`extra:${extra.name}:entry.js`);
      }
    }
    if (sha256Hex(wbHtml) !== bundle.manifest.artifacts['editor.html'].sha256) diffs.push('editor.html');
    if (sha256Hex(wbHost) !== bundle.manifest.artifacts['host-editor.js'].sha256) diffs.push('host-editor.js');
    const scriptEngineOp = workspace.engineOps.find(e => e.info.mode === 'script');
    if (scriptEngineOp) {
      const artifact = ENGINE_SCRIPT_FILES[scriptEngineOp.info.kind];
      if (artifact && bundle.manifest.artifacts[artifact] &&
          sha256Hex(scriptEngineOp.op.args.content) !== bundle.manifest.artifacts[artifact].sha256) {
        diffs.push(`collection:${artifact}`);
      }
    }
    comparison = {
      targetVersion: bundle.manifest.version,
      upToDate: diffs.length === 0,
      outdatedArtifacts: diffs,
    };
  }

  let probes = null;
  if (workspace.workbench.record && workspace.snapshot.record) {
    try {
      probes = await verifyWorkspaceLiveProbes(client, workspace, { allowNoSnapshot: true });
    } catch (err) {
      issues.push(err.message);
    }
  }

  return {
    ok: issues.length === 0,
    action: 'verify',
    installedVersion,
    workspace: {
      workbench: workspace.workbench.name,
      output: workspace.output.name,
      snapshot: workspace.snapshot.name,
      core: workspace.core.name,
      collection: workspace.collection.name,
      policyFile: workspace.policyFile,
      templateFile: workspace.templateFile,
      secretFileNames: workspace.secretFileNames,
      extraOutputs: (workspace.extraOutputs ?? []).map(e => ({
        name: e.name,
        mode: e.mode,
        ...(e.overlayFile ? { overlayFile: e.overlayFile } : {}),
      })),
    },
    engineOperators: workspace.engineOps.map(e => ({
      index: e.index,
      kind: e.info.kind,
      mode: e.info.mode,
      pinned: e.info.pinned,
    })),
    pairings,
    comparison,
    probes,
    issues,
  };
}

/**
 * Restore a workspace from a saved 0600 pre-upgrade backup JSON.
 * Never touches Policy, Template, or Secrets files.
 */
export async function executeRollback({ client, backupPath }) {
  if (!backupPath) throw new Error('E_BACKUP_PATH_REQUIRED: 请通过 --backup <path> 指定备份文件');
  let backup;
  try {
    backup = JSON.parse(await readFile(resolve(backupPath), 'utf8'));
  } catch {
    throw new Error(`E_BACKUP_READ: 无法读取备份文件 ${backupPath}`);
  }
  if (backup?.kind !== 'proxyflow-substore-upgrade-backup' || backup?.schemaVersion !== BACKUP_SCHEMA_VERSION || !backup?.records) {
    throw new Error('E_BACKUP_INVALID: 备份文件格式无效');
  }
  const ws = backup.workspace || {};
  const rec = backup.records;
  const restored = [];

  const extras = ws.extraOutputs ?? [];
  if (!ws.core || !ws.workbench || !ws.output || !ws.snapshot ||
      typeof rec.core?.content !== 'string' || typeof rec.workbench?.content !== 'string' ||
      ![rec.output, rec.snapshot, rec.workbench].every(record => Array.isArray(record?.process) && record.process.length) ||
      (rec.collection && (!ws.collection || !Array.isArray(rec.collection.process)))) {
    throw new Error('E_BACKUP_INCOMPLETE: 主工作区备份不完整，未执行回滚');
  }
  if (!Array.isArray(extras) || extras.some(extra => !extra?.name ||
      !Array.isArray(rec.extraOutputs?.[extra.name]?.process) || !rec.extraOutputs[extra.name].process.length)) {
    throw new Error('E_BACKUP_INCOMPLETE: 旧备份缺少附属输出入口，未执行回滚');
  }
  const steps = await planCodeRollback({ ...ws, extraOutputs: extras.map(extra => extra.name) },
    rec, await client.listFiles(), (kind, name) => readStep(client, { kind, name }));
  const attempted = [];
  let probes;
  try {
    for (const step of steps) {
      const fields = Object.fromEntries(Object.keys(step.payload).map(key => [key, step.before[key]]));
      if (!matchesPayload(await readStep(client, step), fields)) throw new Error('E_ROLLBACK_CONFLICT');
      if (!matchesPayload(step.before, step.payload)) {
        attempted.push(step);
        await restoreStep(client, step);
      }
      restored.push({ role: step.role, name: step.name });
    }
    probes = await verifyWorkspaceLiveProbes(client, { workbench: { name: ws.workbench }, snapshot: { name: ws.snapshot } },
      { allowNoSnapshot: true });
  } catch (err) {
    const failed = await rollbackSteps(client, attempted);
    throw new Error(`E_ROLLBACK_FAILED (${err.message}); auto-restore=${failed.length ? failed.join(', ') : 'OK'}`);
  }

  return {
    ok: true,
    action: 'rollback',
    backupPath: resolve(backupPath),
    restored,
    probes,
  };
}

export async function runDeployCli(argv = process.argv.slice(2), env = process.env) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h', default: false },
      'base-url': { type: 'string' },
      'timeout-ms': { type: 'string', default: '30000' },
      'from-dist': { type: 'string' },
      repo: { type: 'string' },
      version: { type: 'string', default: 'latest' },
      mirror: { type: 'string' },
      'github-api-base': { type: 'string', default: 'https://api.github.com' },
      prefix: { type: 'string' },
      'workbench-file': { type: 'string' },
      'core-file': { type: 'string' },
      'output-file': { type: 'string' },
      'snapshot-file': { type: 'string' },
      collection: { type: 'string' },
      profile: { type: 'string' },
      template: { type: 'string' },
      policy: { type: 'string' },
      'engine-mode': { type: 'string' },
      'engine-script': { type: 'string' },
      'engine-url': { type: 'string' },
      'skip-engine': { type: 'boolean', default: false },
      'backup-dir': { type: 'string' },
      backup: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
  });

  const command = positionals[0] || '';
  if (values.help || !command || command === 'help') {
    printHelp();
    return { ok: true, help: true };
  }

  const baseUrl = values['base-url'] || env.SUB_STORE_BASE_URL || '';
  const timeoutMs = Number(values['timeout-ms'] || 30000);
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) {
    throw new Error('E_INVALID_TIMEOUT: --timeout-ms 必须 >= 1000');
  }
  const client = createSubStoreClient({ baseUrl, timeoutMs });
  const githubToken = env.GITHUB_TOKEN || '';

  let result;
  if (command === 'rollback') {
    result = await executeRollback({ client, backupPath: values.backup });
  } else if (command === 'verify') {
    let bundle = null;
    if (values['from-dist'] || values.repo) {
      bundle = await loadReleaseBundle({
        fromDist: values['from-dist'] || '',
        repo: values.repo || '',
        version: values.version || 'latest',
        mirror: values.mirror || '',
        githubToken,
        githubApiBase: values['github-api-base'],
        timeoutMs,
      });
    }
    result = await executeVerify({
      client,
      bundle,
      prefix: values.prefix || '',
      workbenchFile: values['workbench-file'] || '',
      outputFile: values['output-file'] || '',
      snapshotFile: values['snapshot-file'] || '',
      coreFile: values['core-file'] || '',
      collectionName: values.collection || '',
    });
  } else if (command === 'upgrade') {
    const engineMode = values['engine-mode'] || 'preserve';
    const engineScript = values['engine-script'] || 'auto';
    const requiredArtifacts = [...WORKSPACE_CORE_ARTIFACTS];
    if (!values['skip-engine'] && engineMode !== 'link') {
      if (engineScript === 'auto') requiredArtifacts.push('proxyflow-pipeline.js', 'iplens.js', 'nodeform.js');
      else if (ENGINE_SCRIPT_FILES[engineScript]) requiredArtifacts.push(ENGINE_SCRIPT_FILES[engineScript]);
    }
    const bundle = await loadReleaseBundle({
      fromDist: values['from-dist'] || '',
      repo: values.repo || '',
      version: values.version || 'latest',
      mirror: values.mirror || '',
      githubToken,
      githubApiBase: values['github-api-base'],
      requiredArtifacts,
      timeoutMs,
    });
    result = await executeUpgrade({
      client,
      bundle,
      prefix: values.prefix || '',
      workbenchFile: values['workbench-file'] || '',
      outputFile: values['output-file'] || '',
      snapshotFile: values['snapshot-file'] || '',
      coreFile: values['core-file'] || '',
      collectionName: values.collection || '',
      engineMode,
      engineScript,
      engineUrl: values['engine-url'] || '',
      skipEngine: values['skip-engine'],
      dryRun: values['dry-run'],
      ...(values['backup-dir'] ? { backupDir: values['backup-dir'] } : {}),
    });
  } else if (command === 'install') {
    const engineMode = values['engine-mode'] || 'script';
    const engineScript = values['engine-script'] || 'pipeline';
    const requiredArtifacts = [...WORKSPACE_CORE_ARTIFACTS];
    if (engineMode !== 'link' && ENGINE_SCRIPT_FILES[engineScript]) {
      requiredArtifacts.push(ENGINE_SCRIPT_FILES[engineScript]);
    }
    const bundle = await loadReleaseBundle({
      fromDist: values['from-dist'] || '',
      repo: values.repo || '',
      version: values.version || 'latest',
      mirror: values.mirror || '',
      githubToken,
      githubApiBase: values['github-api-base'],
      requiredArtifacts,
      timeoutMs,
    });
    result = await executeInstall({
      client,
      bundle,
      prefix: values.prefix || '',
      profileId: values.profile || '',
      collectionName: values.collection || '',
      ...(values.template ? { templatePath: values.template } : {}),
      ...(values.policy ? { policyPath: values.policy } : {}),
      engineMode,
      engineScript,
      engineUrl: values['engine-url'] || '',
      dryRun: values['dry-run'],
    });
  } else {
    throw new Error(`E_UNKNOWN_COMMAND: 未知子命令 "${command}"（支持 upgrade / install / verify / rollback）`);
  }

  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printHumanResult(result);
  }
  return result;
}

function printHumanResult(res) {
  if (res.action === 'upgrade') {
    console.log(`\n[ProxyFlow] ${res.dryRun ? '升级预演完成（未写入）' : '升级完成并已通过回环核验'}`);
    console.log(`  目标版本: v${res.targetVersion} (${res.source})`);
    console.log(`  工作区:   Workbench=${res.workspace.workbench} | Output=${res.workspace.output} | Core=${res.workspace.core} | Collection=${res.workspace.collection}`);
    console.log(`  引擎模式: ${res.engine.skipped ? '已跳过' : `${res.engine.script} (${res.engine.mode})`}`);
    console.log(`  受保护文件（零改动）: ${res.protectedFiles.join(', ') || '(无)'}`);
    if (res.backupPath) console.log(`  升级前备份 (0600): ${res.backupPath}`);
    if (res.probes) {
      console.log(`  回环探活: Workbench HTTP ${res.probes.workbenchHttp} (${res.probes.workbenchBytes} B) | hasEngine=${res.probes.binding?.hasEngineOperator} | engineMode=${res.probes.binding?.engineMode} | Snapshot=${res.probes.snapshotState}`);
    }
    if (res.backupPath) {
      console.log(`  如需回滚: SUB_STORE_BASE_URL="..." node scripts/deploy-substore.mjs rollback --backup "${res.backupPath}"`);
    }
  } else if (res.action === 'install') {
    console.log(`\n[ProxyFlow] ${res.dryRun ? '全新安装预演完成（未写入）' : '全新安装完成并已通过回环核验'}`);
    console.log(`  版本:     v${res.targetVersion} (${res.source})`);
    console.log(`  已创建:   ${Object.values(res.names).join(', ')}`);
    console.log(`  组合:     ${res.collectionName} (引擎: ${res.engineScript} / ${res.engineMode})`);
    if (res.probes) {
      console.log(`  回环探活: Workbench HTTP ${res.probes.workbenchHttp} | hasEngine=${res.probes.binding?.hasEngineOperator}`);
    }
  } else if (res.action === 'verify') {
    console.log(`\n[ProxyFlow] 工作区核验结果: ${res.ok ? 'PASS' : '发现异常'}`);
    console.log(`  当前版本: v${res.installedVersion}`);
    console.log(`  工作区:   Workbench=${res.workspace.workbench} | Output=${res.workspace.output} | Core=${res.workspace.core} | Collection=${res.workspace.collection}`);
    console.log(`  成对校验: Workbench=${res.pairings.workbenchPaired} | Output=${res.pairings.outputPairedWithCore} | Snapshot=${res.pairings.snapshotPairedWithCore} | QuickSetting首位=${res.pairings.quickSettingFirst} | OperatorId有效=${res.pairings.operatorIdsValid}`);
    console.log(`  引擎操作: ${res.engineOperators.map(e => `${e.kind}(${e.mode}${e.mode === 'link' ? (e.pinned === true ? ',pinned' : e.pinned === false ? ',mutable!' : ',custom') : ''})`).join(', ') || '(未挂载)'}`);
    if (res.comparison) {
      console.log(`  版本对比: 目标 v${res.comparison.targetVersion} → ${res.comparison.upToDate ? '已是最新' : `有差异 (${res.comparison.outdatedArtifacts.join(', ')})`}`);
    }
    if (res.issues.length) {
      console.log('  异常项:');
      for (const issue of res.issues) console.log(`    - ${issue}`);
    }
  } else if (res.action === 'rollback') {
    console.log(`\n[ProxyFlow] 回滚完成`);
    console.log(`  备份来源: ${res.backupPath}`);
    console.log(`  已恢复:   ${res.restored.map(r => `${r.role}(${r.name})`).join(', ')}`);
    if (res.probes) {
      console.log(`  回环探活: Workbench HTTP ${res.probes.workbenchHttp} | hasEngine=${res.probes.binding?.hasEngineOperator}`);
    }
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  runDeployCli().then(res => {
    if (res && res.ok === false) process.exitCode = 1;
  }).catch(err => {
    console.error(`[ProxyFlow] ERROR: ${err.message}`);
    process.exitCode = 1;
  });
}
