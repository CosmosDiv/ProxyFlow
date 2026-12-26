// Sub-Store Native Entry Adapter for NodeForm, IPLens, and Unified Pipeline
// Supports both inline $arguments and optional Sub-Store File JSON configs (`policyFile`, `configFile`, `secretsFile`).
import { runIPLens } from '../iplens/engine.mjs';
import { extractSecretsProviders } from '../iplens/secrets.mjs';
import { runNodeForm } from '../nodeform/engine.mjs';
import { runPipeline } from './index.mjs';

async function loadSubStoreJsonFile(produceArtifact, fileName) {
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.includes('/')) return null;
  if (typeof produceArtifact !== 'function') return null;
  try {
    const raw = await produceArtifact({ type: 'file', name: fileName.trim(), produceType: 'raw' });
    const parts = JSON.parse(raw);
    if (!Array.isArray(parts) || parts.length !== 1 || typeof parts[0] !== 'string') return null;
    const parsed = JSON.parse(parts[0]);
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
  } catch {
    return null;
  }
}

function extractEngineParts(fileCfg) {
  if (fileCfg.schemaVersion === 2 && fileCfg.workbench && typeof fileCfg.workbench === 'object' && !Array.isArray(fileCfg.workbench)) {
    const eng = fileCfg.workbench.engine && typeof fileCfg.workbench.engine === 'object' && !Array.isArray(fileCfg.workbench.engine)
      ? fileCfg.workbench.engine
      : null;
    if (!eng) return { isPolicy: true, hasEngine: false, top: {}, nfPart: {}, ipPart: {} };
    const top = {};
    if (eng.enableNodeForm !== undefined) top.enableNodeForm = eng.enableNodeForm;
    if (eng.enableIPLens !== undefined) top.enableIPLens = eng.enableIPLens;
    const nfPart = eng.nodeform && typeof eng.nodeform === 'object' && !Array.isArray(eng.nodeform) ? eng.nodeform : {};
    const ipPart = eng.iplens && typeof eng.iplens === 'object' && !Array.isArray(eng.iplens) ? eng.iplens : {};
    return { isPolicy: true, hasEngine: true, top, nfPart, ipPart };
  }
  const nfPart = fileCfg.nodeform && typeof fileCfg.nodeform === 'object' && !Array.isArray(fileCfg.nodeform) ? fileCfg.nodeform : {};
  const ipPart = fileCfg.iplens && typeof fileCfg.iplens === 'object' && !Array.isArray(fileCfg.iplens) ? fileCfg.iplens : {};
  return { isPolicy: false, hasEngine: true, top: fileCfg, nfPart, ipPart };
}

function currentRequest(policyFile) {
  const context = globalThis.__pwRequestContext?.getStore();
  return context && (!policyFile || context.policyFile === policyFile) ? context : null;
}

async function resolveMergedArgs(rawArgs, produceArtifact) {
  const args = (rawArgs && typeof rawArgs === 'object') ? { ...rawArgs } : {};
  let merged = {};
  let fromPolicy = false;

  if (args.policyFile) {
    const policyCfg = await loadSubStoreJsonFile(produceArtifact, args.policyFile);
    if (!policyCfg) throw new Error('E_ENGINE_CONFIG_FILE');
    const parts = extractEngineParts(policyCfg);
    fromPolicy = parts.isPolicy;
    if (parts.hasEngine) {
      merged = { ...merged, ...parts.top, ...parts.nfPart, ...parts.ipPart };
    } else if (args.configFile) {
      const legacyCfg = await loadSubStoreJsonFile(produceArtifact, args.configFile);
      if (!legacyCfg) throw new Error('E_ENGINE_CONFIG_FILE');
      const legacyParts = extractEngineParts(legacyCfg);
      merged = { ...merged, ...legacyParts.top, ...legacyParts.nfPart, ...legacyParts.ipPart };
    }
  } else if (args.configFile) {
    const fileCfg = await loadSubStoreJsonFile(produceArtifact, args.configFile);
    if (!fileCfg) throw new Error('E_ENGINE_CONFIG_FILE');
    const parts = extractEngineParts(fileCfg);
    fromPolicy = parts.isPolicy;
    merged = { ...merged, ...parts.top, ...parts.nfPart, ...parts.ipPart };
  }

  if (fromPolicy) {
    // In ProxyFlow unified mode, IPLens scores and tags only; ProxyFlow Global Filter decides exclusion.
    merged = {
      ...merged,
      riskPolicyMode: 'tag-only',
      filterRisk: false,
      admissionMode: 'mark',
    };
  }
  if (args.secretsFile) {
    // Private API credentials loaded at runtime only (supports plain JSON and sealed envelope); never logged or serialized.
    const secrets = await loadSubStoreJsonFile(produceArtifact, args.secretsFile);
    if (secrets) {
      const providers = await extractSecretsProviders(secrets, args.secretsKey);
      merged = {
        ...merged,
        providers: {
          ...(merged.providers && typeof merged.providers === 'object' ? merged.providers : {}),
          ...providers,
        },
      };
    }
  }
  const combined = { ...merged, ...args };
  const dir = currentRequest(combined.policyFile)?.activeRefresh;
  if (dir) {
    if (dir.scope === 'node' && dir.targetNodeId) {
      combined.refreshTargetNodeIds = [dir.targetNodeId];
      combined._refreshMode = 'node';
    } else if (dir.scope === 'eip') {
      combined.forceEipRefresh = true;
      combined._refreshMode = 'eip';
    } else if (dir.scope === 'full') {
      combined.forceRefresh = true;
      combined.forceEipRefresh = true;
      combined.forceProviderRefresh = true;
      combined._refreshMode = 'full';
    }
  }
  return combined;
}

export async function runSubStoreNodeForm(proxies, { args, produce, produceArtifact, $ }) {
  const merged = await resolveMergedArgs(args, produceArtifact);
  const res = await runNodeForm(proxies, { args: merged, produce });
  if ($ && typeof $.info === 'function' && merged.debug) {
    $.info(`[NodeForm] in=${res.summary.inputCount} out=${res.summary.outputCount} changed=${res.summary.changedCount} excluded=${res.summary.excludedCount}`);
  }
  return res.proxies;
}

const inflightRuns = (globalThis.__pwPipelineInflight ??= new Map());

function buildSingleFlightKey(kind, proxies, merged) {
  // Hash the full JSON input, including nested options and connection credentials.
  // Only the digest lives in the shared map. Never coalesce on a partial key.
  const createHash = globalThis.process?.getBuiltinModule?.('node:crypto')?.createHash;
  if (!createHash) return Symbol();
  return createHash('sha256').update(JSON.stringify([kind, proxies, merged])).digest('hex');
}

const cloneResult = list => list.map(item => JSON.parse(JSON.stringify(item)));

async function runSingleFlight(key, $, runner) {
  const existing = inflightRuns.get(key);
  if (existing) {
    if ($ && typeof $.info === 'function') $.info('[ProxyFlow] 检测到相同处理任务仍在后台运行，已复用在途结果，避免重复探测与内存峰值。');
    const shared = await existing;
    return cloneResult(shared);
  }
  const promise = Promise.resolve().then(runner);
  inflightRuns.set(key, promise);
  try {
    const result = await promise;
    return cloneResult(result);
  } finally {
    if (inflightRuns.get(key) === promise) inflightRuns.delete(key);
  }
}

export async function runSubStoreIPLens(proxies, { args, cache, produce, produceArtifact, $ }) {
  const merged = await resolveMergedArgs(args, produceArtifact);
  const key = buildSingleFlightKey('iplens', proxies, merged);
  return runSingleFlight(key, $, async () => {
    const res = await runIPLens(proxies, { args: merged, cache, produce, $ });
    return res.proxies;
  });
}

export async function runSubStorePipeline(proxies, { args, cache, produce, produceArtifact, $ }) {
  const merged = await resolveMergedArgs(args, produceArtifact);
  const key = buildSingleFlightKey('pipeline', proxies, merged);
  return runSingleFlight(key, $, async () => {
    const info = msg => { if ($ && typeof $.info === 'function') $.info(msg); };
    const count = Array.isArray(proxies) ? proxies.length : 0;
    const strategy = String(merged.queryStrategy || 'smart');
    const refreshTag = merged._refreshMode ? ` refresh=${merged._refreshMode}` : '';
    info(`[ProxyFlow] START | nodes=${count} nf=${merged.enableNodeForm === false ? 0 : 1} ip=${merged.enableIPLens === false ? 0 : 1} strategy=${strategy}${refreshTag}`);
    const activeRunState = currentRequest(merged.policyFile)?.runState;
    const pushLog = text => {
      if (!activeRunState || !activeRunState.running || !text) return;
      if (!Array.isArray(activeRunState.logs)) activeRunState.logs = [];
      const clean = String(text).slice(0, 160);
      const last = activeRunState.logs[activeRunState.logs.length - 1];
      if (last && last.text === clean) return;
      activeRunState.logs.push({ t: Date.now(), text: clean });
      if (activeRunState.logs.length > 25) activeRunState.logs.splice(0, activeRunState.logs.length - 25);
    };
    pushLog(`引擎已接收 ${count} 个原始节点，开始命名与 IP 质量分析`);
    let lastLoggedPhase = '';
    let lastLoggedBucket = -1;
    const onProgress = (evt) => {
      if (!activeRunState || !activeRunState.running) return;
      const { phase, done, total } = evt || {};
      const p = String(phase || activeRunState.phase || '');
      if (p === 'source_circuit') {
        const src = String(evt.source || '未知来源').slice(0, 48);
        pushLog(`来源「${src}」跨区抽样 ${evt.sampled}/${evt.sampled} 全部超时，已快速跳过其余 ${evt.skipped} 个节点（可前往节点管理设为免测保护）`);
        activeRunState.updatedAt = Date.now();
        return;
      }
      if (p === 'eip_done') {
        const skipPart = evt.skipped > 0 ? `（含快速跳过 ${evt.skipped}）` : '';
        pushLog(`出口统计：${evt.ok} 个有效（${evt.uniqueIps} 个唯一 IP），${evt.failed} 个探测未通${skipPart}，缓存命中 ${evt.cachedHits} / 实测 ${evt.probedRoutes}`);
        activeRunState.updatedAt = Date.now();
        return;
      }
      activeRunState.phase = p;
      if (Number.isInteger(done)) activeRunState.done = done;
      if (Number.isInteger(total)) activeRunState.total = total;
      activeRunState.updatedAt = Date.now();
      const bucket = Number.isInteger(total) && total > 0 && Number.isInteger(done)
        ? (done >= total ? 4 : Math.floor((done / total) * 4))
        : 0;
      if (p !== lastLoggedPhase || bucket > lastLoggedBucket) {
        lastLoggedPhase = p;
        lastLoggedBucket = bucket;
        if (p === 'eip') {
          pushLog(total > 0 ? `出口 IP 探测进度：${done}/${total}` : '正在探测节点出口 IP');
        } else if (p === 'intel') {
          pushLog(total > 0 ? `IP 情报分析进度：${done}/${total} 个出口` : '正在分析出口 IP 风险与归属');
        }
      }
    };
    const res = await runPipeline(proxies, { args: merged, cache, produce, $, onProgress });
    const nfOut = res.nodeform?.summary?.outputCount ?? res.proxies.length;
    pushLog(`引擎处理完成（输入 ${count} → 输出 ${nfOut} 个节点）`);
    info(`[ProxyFlow] DONE | in=${count} out=${nfOut}`);
    return res.proxies;
  });
}
