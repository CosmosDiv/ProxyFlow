import { runPhaseText } from './run-progress.mjs';
import { compile, compileProvider, policyDiagnostics } from './compile.mjs';
import { diagnosticField, isRecord, parsePolicy, parseTemplate, writeConfig } from './data.mjs';
import { cleanNative, digestIdentity, identityVersion, stableNodeId } from './identity.mjs';
import { validateWithMihomo } from './mihomo.mjs';
import { isNotice, readQuality } from './quality.mjs';
import { describePaths } from './quality-path.mjs';
import { sourceResourceId } from './resources.mjs';
import {
  generationIdPattern,
  persistentSnapshots,
  refreshScopePattern,
  refreshTargetPattern,
} from './snapshots.mjs';
export {
  generationParameter,
  inspectionParameter,
  refreshScopeParameter,
  refreshTargetParameter,
  snapshotHeader,
} from './snapshots.mjs';
import { checkStandardInputs, isStandard, verifyTemplate } from './standard.mjs';
import { applyPlatformOverlay, openClashOverlay, parsePlatformOverlay } from './platform-overlay.mjs';
import { classifyEngineOperator, isTruthySubStoreFlag } from './engine-operator.mjs';
import { parseSecretsFileContent } from './iplens/secrets.mjs';
import {
  buildGenerationNotification,
  buildTestNotification,
  parseErrorCode,
  sendBarkNotification,
  shouldThrottleNotification,
} from './notify.mjs';
import {
  checkForWorkbenchUpgrade,
  fetchVerifiedWorkbenchUpgrade,
} from './upgrade.mjs';

const profilePattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const ttl = 24 * 60 * 60 * 1000;
function metadata(node, admission, capturedAt, expectedPath) {
  const { attributes, detection, strict, accepted } = readQuality(node, Date.parse(capturedAt), expectedPath);
  if (admission === 'quality' &&
      (accepted !== false && (accepted !== true || !strict))) {
    throw new Error('E_QUALITY_EVIDENCE');
  }
  return { attributes, detection, eligibility: { accepted: accepted !== false } };
}

export async function createSnapshot({ data, profileId, admission, capturedAt }) {
  if (!Array.isArray(data?.result) || data.result.length === 0 || !isRecord(data.raw) || data.result.length > 5000) {
    throw new Error('E_COLLECTION_OUTPUT');
  }
  // includeRaw reports failed remote parts as empty strings and suppressed children as empty arrays.
  const sourceNames = Object.keys(data.raw);
  if (!sourceNames.length || sourceNames.some(name => {
    const parts = data.raw[name];
    return !Array.isArray(parts) || parts.length === 0 ||
      parts.some(part => typeof part !== 'string' || !part.trim() || /^\s*<(?:!doctype|html)\b/i.test(part));
  })) throw new Error('E_COLLECTION_INCOMPLETE');
  if (data.result.some(node => !isRecord(node) || typeof node.name !== 'string' || !node.name.trim() || typeof node.type !== 'string' || !node.type.trim())) {
    throw new Error('E_COLLECTION_OUTPUT');
  }

  const proxies = data.result.map(node => cleanNative(node));
  const ids = await Promise.all(proxies.map(stableNodeId));
  const paths = data.result.some(node => node['dialer-proxy'] || node._pw?.schemaVersion === 1 && node._pw.status === 'ok')
    ? await Promise.all(describePaths(proxies, ids)) : [];
  const nodes = await Promise.all(data.result.map(async (node, index) => {
    const proxy = proxies[index];
    const { attributes, detection, eligibility } = metadata(node, admission, capturedAt, paths[index]);
    // The producer reports the native collection member in _subName.
    const sourceId = typeof node._subName === 'string' && Object.hasOwn(data.raw, node._subName) ? node._subName : undefined;
    const resourceId = await sourceResourceId(ids[index], sourceId);
    const original = node._pw?.display?.originalName;
    const providerName = typeof original === 'string' && original.trim() ? original.slice(0, 256) : undefined;
    return {
      id: ids[index],
      name: proxy.name,
      ...(providerName ? { providerName } : {}),
      ...(isNotice(providerName ?? proxy.name) ? { autoReason: 'notice' } : {}),
      protocol: proxy.type,
      ...(sourceId !== undefined ? { sourceId } : {}),
      ...(resourceId ? { resourceId } : {}),
      ...(paths[index]?.kind === 'chain' ? { nativePathId: 'n1-' + paths[index].id } : {}),
      ...(typeof proxy['dialer-proxy'] === 'string' ? { dialer: proxy['dialer-proxy'] } : {}),
      attributes, detection, eligibility, proxy,
    };
  }));
  return { schemaVersion: 1, kind: 'production', identityVersion, profileId, admission,
    completeness: 'complete', capturedAt, nodes };
}

export function projectSnapshot({ nodes, ...snapshot }) {
  return { ...snapshot, kind: 'preview', nodes: nodes.map(({ proxy, ...node }) => node) };
}

export async function generate({ args, fileName, inlineContent, produceArtifact, cache, store,
  now = Date.now, info = () => {}, warn = () => {}, reportSnapshot = () => {}, requestId, notifyConfig, notifyFetch, upgradeFetch, upgradeApiBase }) {
  const { profileId, templateFile, policyFile, collection, admission = 'upstream', mode = 'generate', validation, providerSort } = args;
  const overlayFile = typeof args.overlayFile === 'string' && args.overlayFile.trim() ? args.overlayFile.trim() : '';
  const inlineOverlay = isTruthySubStoreFlag(args.inlineOverlay);
  if (typeof profileId !== 'string' || !profilePattern.test(profileId)) throw new Error('E_PROFILE_ID');
  if (!['generate', 'gen-fetch', 'provider', 'snapshot', 'inspect', 'inspect-fetch', 'test-bark', 'upgrade-check', 'upgrade-fetch'].includes(mode)) throw new Error('E_MODE');
  const namedSnapshot = mode === 'provider'
    ? false
    : (mode === 'snapshot' ? args.outputFile !== undefined : args.snapshotFile !== undefined);
  const output = mode === 'snapshot' ? args.outputFile : fileName;
  const snapshotName = mode === 'snapshot' ? fileName : args.snapshotFile;
  const workspaceName = name => typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(name);
  if (namedSnapshot && (!workspaceName(output) || !workspaceName(snapshotName) || output === snapshotName)) {
    throw new Error('E_SNAPSHOT_BINDING');
  }
  const platformDownload = args.platformDownload;
  if (platformDownload !== undefined && (mode !== 'generate' || !namedSnapshot || inlineOverlay || overlayFile ||
      !['openclash', 'openclash-smart'].includes(platformDownload) || typeof requestId !== 'string' || !generationIdPattern.test(requestId))) {
    throw new Error('E_OVERLAY_FORMAT');
  }
  const cacheKey = namedSnapshot ? `proxy-workflow:v2:${profileId}:${output}:${snapshotName}` : `proxy-workflow:v1:${profileId}`;
  const retained = namedSnapshot ? persistentSnapshots(store, `pw.snapshot.v3:${profileId}:${output}:${snapshotName}`, args.snapshotId) : undefined;
  if (mode === 'snapshot') {
    const snapshot = retained ? retained.read() : cache?.get(cacheKey);
    if (!snapshot && namedSnapshot) return JSON.stringify({ code: 'E_NO_SNAPSHOT' });
    if (!snapshot) throw new Error('E_NO_SNAPSHOT: 请先生成一次正式配置');
    return JSON.stringify(snapshot);
  }
  if (mode === 'gen-fetch') {
    if (typeof requestId !== 'string' || !generationIdPattern.test(requestId)) {
      throw new Error('E_GEN_FETCH_EXPIRED');
    }
    const results = globalThis.__pwLastGenResult instanceof Map ? globalThis.__pwLastGenResult : null;
    const key = `${profileId}:${output}:${requestId}`;
    const entry = results?.get(key);
    const MAX_RESULT_TTL = 10 * 60 * 1000;
    if (!entry || entry.requestId !== requestId || (now() - entry.finishedAt) > MAX_RESULT_TTL) {
      throw new Error('E_GEN_FETCH_EXPIRED');
    }
    if (namedSnapshot && entry.receipt) reportSnapshot(entry.receipt);
    return entry.yaml;
  }
  if (mode === 'inspect-fetch') {
    if (typeof requestId !== 'string' || !generationIdPattern.test(requestId)) {
      throw new Error('E_INSPECT_FETCH_EXPIRED');
    }
    const results = globalThis.__pwLastInspectResult instanceof Map ? globalThis.__pwLastInspectResult : null;
    const key = `${profileId}:${output || fileName || ''}:${requestId}`;
    const entry = results?.get(key);
    const MAX_RESULT_TTL = 10 * 60 * 1000;
    if (!entry || entry.requestId !== requestId || (now() - entry.finishedAt) > MAX_RESULT_TTL) {
      throw new Error('E_INSPECT_FETCH_EXPIRED');
    }
    return entry.payload;
  }
  if (admission !== 'upstream' && admission !== 'quality') throw new Error('E_ADMISSION');
  if (validation !== undefined && validation !== 'mihomo') throw new Error('E_VALIDATION_MODE');
  const validName = name => typeof name === 'string' && name.trim() && !name.includes('/');
  if (!validName(collection)) throw new Error('E_RESOURCE_NAMES');
  const readSnapshot = async runState => {
    const refreshScope = mode === 'inspect' && typeof args.refreshScope === 'string' && refreshScopePattern.test(args.refreshScope)
      ? args.refreshScope : '';
    const refreshTarget = refreshScope === 'node' && typeof args.refreshTarget === 'string' && refreshTargetPattern.test(args.refreshTarget)
      ? args.refreshTarget : '';
    const activeRefresh = refreshScope && (refreshScope !== 'node' || refreshTarget)
      ? { scope: refreshScope, targetNodeId: refreshTarget, createdAt: now() } : null;
    // Sub-Store executes the collection operator in the same Node async call chain.
    const AsyncLocalStorage = globalThis.process?.getBuiltinModule?.('node:async_hooks')?.AsyncLocalStorage;
    const context = AsyncLocalStorage && (globalThis.__pwRequestContext ??= new AsyncLocalStorage());
    if (activeRefresh && !context) throw new Error('E_REFRESH_CONTEXT');
    const produce = () => produceArtifact({
      type: 'collection', name: collection, platform: 'mihomo', produceType: 'internal',
      includeRaw: true, ignoreFailedRemoteSub: 'disabled', noCache: args.noCache === true,
    });
    let artifact;
    try {
      artifact = await (context ? context.run({ policyFile, activeRefresh, runState }, produce) : produce());
    } catch (error) {
      // Only relay names confirmed against the current collection. Native errors can contain credentials.
      const message = String(error?.message ?? '');
      const start = '组合订阅 ' + collection + ' 的子订阅 ';
      const end = ' 发生错误, 请查看日志';
      if (message.startsWith(start) && message.endsWith(end)) {
        const groups = store?.read?.('collections');
        const members = Array.isArray(groups) && groups.find(group => group?.name === collection)?.subscriptions;
        const failed = message.slice(start.length, -end.length).split(', ');
        if (Array.isArray(members) && failed.every(name => members.includes(name))) {
          runState.failedSources = failed.slice(0, 6).map(name => diagnosticField(name).slice(0, 64));
          pushRunLog(runState, '出错的订阅来源：' + runState.failedSources.join('、'));
        }
      }
      warn(`[ProxyFlow] ERROR | mode=${mode} code=E_COLLECTION_READ`);
      throw new Error('E_COLLECTION_READ');
    }
    return createSnapshot({ data: artifact, profileId, admission, capturedAt: new Date(now()).toISOString() });
  };
  const pushRunLog = (state, text) => {
    if (!state || !text) return;
    if (!Array.isArray(state.logs)) state.logs = [];
    const clean = String(text).slice(0, 160);
    const last = state.logs[state.logs.length - 1];
    if (last && last.text === clean) return;
    state.logs.push({ t: now(), text: clean });
    if (state.logs.length > 25) state.logs.splice(0, state.logs.length - 25);
  };
  const rememberGenerated = (yaml, receipt) => {
    if (!namedSnapshot || typeof requestId !== 'string' || !generationIdPattern.test(requestId)) return;
    const results = (globalThis.__pwLastGenResult ??= new Map());
    results.set(`${profileId}:${output}:${requestId}`, { requestId, yaml, receipt, finishedAt: now() });
    if (results.size > 8) results.delete(results.keys().next().value);
  };
  // Keep only the most recently started workbench task of each kind. No URLs, raw logs or YAML.
  const saveRunSummary = state => {
    if (!namedSnapshot || platformDownload || inlineOverlay || overlayFile ||
        !generationIdPattern.test(state.requestId) || !generationIdPattern.test(args.snapshotId)) return;
    try {
      const key = `pw.run.v1:${args.snapshotId}:${output}:${state.kind}`;
      const previous = store?.read?.(key);
      if (!state.running && previous && previous.requestId !== state.requestId) return;
      const { requestId, kind, startedAt, finishedAt, ok, nodeCount, revision, snapshotStatus } = state;
      const errorCode = /^E_[A-Z0-9_]{1,60}$/.test(state.errorCode) ? state.errorCode : '';
      if (store?.write?.({ requestId, kind, startedAt, finishedAt, ok, nodeCount, revision, snapshotStatus, errorCode }, key) === false)
        warn('W_RUN_SUMMARY_WRITE');
    } catch { warn('W_RUN_SUMMARY_WRITE'); }
  };
  const logRun = state => {
    const id = generationIdPattern.test(state.requestId) ? state.requestId : 'direct';
    const action = platformDownload || (mode === 'provider' ? 'provider' : overlayFile || inlineOverlay ? 'overlay' : state.kind);
    const result = state.running ? 'started' : state.ok ? 'completed' : 'failed';
    const detail = state.running ? '' : ` durationMs=${Math.max(0, state.finishedAt - state.startedAt)} nodes=${state.nodeCount ?? '-'} snapshot=${state.snapshotStatus ?? '-'} code=${state.errorCode || '-'}`;
    try { info(`[ProxyFlow] RUN | action=${action} requestId=${id} startedAt=${state.startedAt} result=${result}${detail}`); }
    catch { /* Logging must not prevent generation. */ }
  };
  const startRunState = (kind, startedAt, reqId = '') => {
    const runStates = (globalThis.__pwRunState ??= new Map());
    const state = {
      running: true,
      kind,
      phase: 'reading_subs',
      done: 0,
      total: 0,
      startedAt,
      updatedAt: startedAt,
      finishedAt: null,
      ok: null,
      requestId: typeof reqId === 'string' ? reqId : '',
      errorCode: '',
      logs: [{ t: startedAt, text: kind === 'inspect' ? '开始同步订阅节点与检测状态' : '开始读取订阅来源、主模板与编排方案' }],
    };
    runStates.set(collection, state);
    saveRunSummary(state);
    logRun(state);
    if (generationIdPattern.test(state.requestId)) {
      const recent = (globalThis.__pwRunsByRequest ??= new Map());
      recent.set(JSON.stringify([collection, fileName, state.requestId]), state);
      if (recent.size > 32) recent.delete(recent.keys().next().value);
    }
    return state;
  };
  const finishRunState = (state, ok, errorCode = '') => {
    if (!state) return;
    const finishedAt = now();
    state.running = false;
    state.finishedAt = finishedAt;
    state.updatedAt = finishedAt;
    state.ok = ok;
    state.phase = ok ? 'done' : 'failed';
    if (!ok && errorCode) state.errorCode = String(errorCode).slice(0, 64);
    saveRunSummary(state);
    logRun(state);
  };
  // Explicit recovery reads current inputs without advancing the last successful snapshot.
  if (mode === 'inspect') {
    const inspectStates = (globalThis.__pwInspectState ??= new Map());
    const startedAt = now();
    const runState = startRunState('inspect', startedAt, requestId);
    inspectStates.set(collection, { running: true, startedAt, finishedAt: null, ok: null });
    let ok = false;
    let errCode = '';
    try {
      const snap = await readSnapshot(runState);
      runState.nodeCount = snap.nodes.length;
      pushRunLog(runState, `节点读取完成（共 ${snap.nodes.length} 条记录）`);
      const out = JSON.stringify(projectSnapshot(snap));
      if (typeof requestId === 'string' && generationIdPattern.test(requestId)) {
        const results = (globalThis.__pwLastInspectResult ??= new Map());
        results.set(`${profileId}:${output || fileName || ''}:${requestId}`, { requestId, payload: out, finishedAt: now() });
        if (results.size > 8) {
          const oldestKey = results.keys().next().value;
          if (oldestKey) results.delete(oldestKey);
        }
      }
      ok = true;
      return out;
    } catch (err) {
      errCode = parseErrorCode(err).code;
      pushRunLog(runState, `节点刷新中止（${errCode}）`);
      throw err;
    } finally {
      finishRunState(runState, ok, errCode);
      if (globalThis.__pwRunState.get(collection) === runState) {
        inspectStates.set(collection, { running: false, startedAt, finishedAt: now(), ok });
      }
    }
  }
  if (![templateFile, policyFile].every(validName) || templateFile === policyFile || [templateFile, policyFile].includes(fileName)) {
    throw new Error('E_RESOURCE_NAMES');
  }
  async function readSource(name, role) {
    try {
      const parts = JSON.parse(await produceArtifact({ type: 'file', name, produceType: 'raw' }));
      if (Array.isArray(parts) && parts.length === 1 && typeof parts[0] === 'string' && parts[0].trim()) return parts[0];
    } catch {
      // Upstream errors can contain private URLs or file locations.
    }
    throw new Error(`E_SOURCE_FILE: ${role}`);
  }
  const readBoundBarkConfig = async () => {
    if (notifyConfig !== undefined) return notifyConfig?.bark ?? null;
    try {
      const collections = store?.read?.('collections');
      const group = Array.isArray(collections) ? collections.find(item => item?.name === collection) : null;
      const engineOps = (group?.process ?? []).filter(op =>
        classifyEngineOperator(op, { activePolicyFile: policyFile }).matched);
      const boundOp = engineOps.find(op => typeof op.args?.arguments?.secretsFile === 'string' && op.args.arguments.secretsFile.trim());
      if (!boundOp) return null;
      const secretFileName = boundOp.args.arguments.secretsFile.trim();
      const secretKey = boundOp.args.arguments.secretsKey;
      const allFiles = store?.read?.('files');
      const fileRec = Array.isArray(allFiles) ? allFiles.find(f => f?.name === secretFileName) : null;
      if (!fileRec || typeof fileRec.content !== 'string' || !fileRec.content.trim()) return null;
      const { notify } = await parseSecretsFileContent(fileRec.content, secretKey);
      return notify?.bark ?? null;
    } catch {
      return null;
    }
  };
  if (mode === 'test-bark') {
    const bark = await readBoundBarkConfig();
    if (!bark?.url) {
      return JSON.stringify({ ok: false, status: 0, host: '', error: '尚未保存 Bark 推送地址，请先填写并保存后再测试。' });
    }
    const res = await sendBarkNotification(bark.url, buildTestNotification({ fileName: fileName || profileId }), { fetchFn: notifyFetch });
    return JSON.stringify(res);
  }
  if (mode === 'upgrade-check') {
    const res = await checkForWorkbenchUpgrade({
      store,
      profileId,
      outputFile: fileName || '',
      snapshotFile: args.snapshotFile,
      bundleFile: args.bundleFile,
      collection,
      policyFile,
      fetchFn: upgradeFetch,
      ...(upgradeApiBase ? { apiBase: upgradeApiBase } : {}),
    });
    return JSON.stringify(res);
  }
  if (mode === 'upgrade-fetch') {
    const res = await fetchVerifiedWorkbenchUpgrade({
      tag: args.upgradeTag,
      store,
      profileId,
      outputFile: fileName || '',
      snapshotFile: args.snapshotFile,
      bundleFile: args.bundleFile,
      collection,
      policyFile,
      fetchFn: upgradeFetch,
      now,
    });
    return JSON.stringify(res);
  }
  const dispatchBark = async opts => {
    try {
      const bark = await readBoundBarkConfig();
      if (!bark?.url || bark.mode === 'off') return;
      const built = buildGenerationNotification({ ...opts, fileName: fileName || profileId, mode: bark.mode });
      if (!built.shouldSend) return;
      if (!opts.ok) {
        const throttleKey = `${fileName || profileId}:${opts.errorCode || 'other'}`;
        if (shouldThrottleNotification(throttleKey, now())) return;
      }
      const res = await sendBarkNotification(bark.url, built.payload, { fetchFn: notifyFetch });
      warn(`[ProxyFlow] NOTIFY | bark=${res.ok ? 'ok' : 'fail'} level=${built.payload.level} status=${res.status}`);
    } catch {
      // Never allow notification failures to break subscription generation.
    }
  };
  const previousSnapshot = retained ? retained.read() : (typeof cache?.get === 'function' ? cache.get(cacheKey) : null);
  const startedAt = now();
  const runState = startRunState('generate', startedAt, requestId);
  let genOk = false;
  let genErrorCode = '';
  try {
    if (mode === 'generate' && overlayFile) {
      if (!validName(overlayFile) || [templateFile, policyFile, fileName].includes(overlayFile)) {
        throw new Error('E_OVERLAY_FILE');
      }
    }
    const [templateText, policyText, externalOverlayText] = await Promise.all([
      readSource(templateFile, 'templateFile'),
      readSource(policyFile, 'policyFile'),
      mode === 'generate' && overlayFile ? readSource(overlayFile, 'overlayFile') : Promise.resolve(null),
    ]);
    const template = parseTemplate(templateText);
    const policy = parsePolicy(policyText);
    if (Number.isSafeInteger(policy.revision)) runState.revision = policy.revision;
    const overlayText = externalOverlayText !== null
      ? externalOverlayText
      : (mode === 'generate' && inlineOverlay ? String(inlineContent ?? '') : null);
    const overlay = platformDownload ? openClashOverlay(platformDownload === 'openclash-smart')
      : overlayText !== null ? parsePlatformOverlay(overlayText) : null;
    if (policy?.profileId !== profileId || policy?.identityVersion !== identityVersion) {
      throw new Error('E_POLICY_PROFILE');
    }
    if (policyDiagnostics(policy).length) throw new Error('E_POLICY_SCHEMA');
    await verifyTemplate(policy, template);
    if (isStandard(policy)) {
      if (!Array.isArray(template['proxy-groups']) || (template.proxies !== undefined && !Array.isArray(template.proxies))) {
        throw new Error('E_TEMPLATE_STRUCTURE');
      }
      checkStandardInputs(template, policy, (code, path) => { throw new Error(`${code}: ${diagnosticField(path)}`); });
    }
    const snapshot = await readSnapshot(runState);
    runState.nodeCount = snapshot.nodes.length;
    runState.phase = 'compiling';
    runState.updatedAt = now();
    pushRunLog(runState, `已获取 ${snapshot.nodes.length} 个节点，${runPhaseText('compiling')}`);
    const compiled = mode === 'provider'
      ? compileProvider({ snapshot, template, policy, sort: providerSort })
      : compile({ snapshot, template, policy });
    if (!compiled.ok) {
      const first = compiled.diagnostics.find(item => item.severity === 'error');
      throw new Error(`${first.code}: ${diagnosticField(first.path)}`);
    }
    const finalConfig = overlay ? applyPlatformOverlay(compiled.config, overlay) : compiled.config;
    const text = writeConfig(finalConfig);
    if (!text.trim()) throw new Error('E_EMPTY_OUTPUT');
    if (mode !== 'provider' && validation === 'mihomo') await validateWithMihomo(text);
    pushRunLog(runState, mode === 'provider'
      ? `纯节点池编译完成（共 ${finalConfig.proxies?.length ?? 0} 个节点）`
      : `配置编译完成（${finalConfig.proxies?.length ?? 0} 个节点、${finalConfig['proxy-groups']?.length ?? 0} 个策略组）`);
    if (mode === 'provider') {
      genOk = true;
      return text;
    }
    if (platformDownload) {
      const receipt = `platform:${requestId}:${platformDownload}:${await digestIdentity(text.trim())}`;
      rememberGenerated(text, receipt);
      reportSnapshot(receipt);
      pushRunLog(runState, 'OpenClash YAML 已生成');
      genOk = true;
      return text;
    }
    let receipt = 'unconfirmed';
    try {
      const evidence = retained ? { configDigest: await digestIdentity([template, policy]),
        outputDigest: await digestIdentity(text.trim()) } : {};
      const checkpoint = {
        ...projectSnapshot(snapshot), revision: policy.revision,
        ...(validName(fileName) ? { generation: { fileName, collection, policyFile, templateFile, ...evidence } } : {}),
      };
      if (retained) {
        const digest = await digestIdentity(checkpoint);
        if (retained.remember(checkpoint, startedAt, args, templateText, policyText)) {
          const correlation = typeof requestId === 'string' && generationIdPattern.test(requestId) ? requestId + ':' : '';
          receipt = 'advanced:' + correlation + digest;
        }
        else {
          receipt = 'skipped';
          warn('W_SNAPSHOT_NOT_ADVANCED');
        }
      } else cache?.set(cacheKey, checkpoint, ttl);
    } catch {
      receipt = 'failed';
      warn('W_SNAPSHOT_CACHE_WRITE');
    }
    runState.snapshotStatus = receipt.startsWith('advanced:') ? 'advanced' : receipt;
    if (namedSnapshot) reportSnapshot(receipt);
    // Keep the just-built YAML in short-lived RAM (10 min TTL, never written to disk) so if a gateway
    // like Cloudflare 524 dropped the browser socket, the workbench can fetch it instantly with zero re-run.
    rememberGenerated(text, receipt);
    pushRunLog(runState, receipt === 'skipped' || receipt === 'failed'
      ? 'YAML 已生成，最近成功节点数据未更新' : '生成完成，完整订阅 YAML 已就绪');
    genOk = true;
    // Only primary output (or single-output legacy mode without snapshotFile/overlay split) sends routine success Bark notifications.
    if (namedSnapshot || (!args.snapshotFile && !overlayFile && !inlineOverlay)) {
      await dispatchBark({
        ok: true,
        revision: policy.revision,
        durationMs: Math.max(0, now() - startedAt),
        snapshot,
        previousSnapshot,
        compiled,
      });
    }
    return text;
  } catch (err) {
    const { code, detail } = parseErrorCode(err);
    genErrorCode = code;
    pushRunLog(runState, `生成中止（${code}）`);
    await dispatchBark({
      ok: false,
      errorCode: code,
      errorDetail: detail,
      durationMs: Math.max(0, now() - startedAt),
    });
    throw err;
  } finally {
    finishRunState(runState, genOk, genErrorCode);
  }
}
