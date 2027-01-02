import { byteSize, maxInputBytes } from '../data.mjs';
import {
  classifyEngineOperator,
  ensureOperatorIdentity,
  ensureProcessOperatorIds,
  isTruthySubStoreFlag,
} from '../engine-operator.mjs';
import { planCodeRollback } from '../rollback.mjs';
import { parsePlatformOverlay } from '../platform-overlay.mjs';
import {
  API_PROVIDER_BY_ID,
  SECRETS_SEALED_FORMAT, newSecretsKey,
  inspectNotifyStatus,
  inspectSecretsStatus,
  mergeSecretsNotify,
  mergeSecretsProviders,
  parseSecretsFileContent,
  serializeSecretsFile,
} from '../iplens/secrets.mjs';
import {
  generationFetchParameter,
  generationParameter,
  inspectionFetchParameter,
  inspectionParameter,
  platformDownloadParameter,
  notifyTestParameter,
  refreshScopeParameter,
  refreshTargetParameter,
  snapshotHeader,
  upgradeActionHeader,
  upgradeActionParameter,
  upgradeMirrorParameter,
  upgradeRepoParameter,
  upgradeTagParameter,
} from '../snapshots.mjs';
import { nativeFailure, userFailure } from './feedback.mjs';

const slug = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const localSaveQueues = new Map();
function runWithSaveLock(lockName, task) {
  if (globalThis.navigator?.locks?.request) {
    return globalThis.navigator.locks.request(lockName, () => task());
  }
  const prev = localSaveQueues.get(lockName) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  const tracked = next.finally(() => { if (localSaveQueues.get(lockName) === tracked) localSaveQueues.delete(lockName); });
  localSaveQueues.set(lockName, tracked);
  return tracked;
}
// Default body JSON limit in the supported Sub-Store HTTP-META backend.
export const nativeDefaultBytes = 1024 * 1024;
// Quoted Files bodies include the file text, JSON escaping and native metadata.
const maxFileResponseBytes = maxInputBytes * 2 + 65_536;

export function nativeFileRequestBytes(content) {
  return byteSize(JSON.stringify({ content, name: 'pw-workspace-policy', source: 'local', process: [] }));
}

async function readResponse(response, limit) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw new Error('E_ONLINE_SIZE');
    }
    text += decoder.decode(value, { stream: true });
  }
}

export function nativeWorkspace(location, config, entrySource) {
  const secure = location.protocol === 'https:' ||
    (location.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname));
  const route = /^(.*)\/api\/file\/[^/]+$/.exec(location.pathname);
  if (!secure || !route || location.search || location.hash || !config) return null;
  const { outputFile, snapshotFile } = config;
  // The host may be waiting on paced IPLens requests. Keep ordinary file reads short.
  const processingTimeout = config.engineBinding === true ? 30 * 60000 : 120000;
  const nameOK = name => typeof name === 'string' && slug.test(name);
  if (Object.keys(config).some(key => !['outputFile', 'snapshotFile', 'engineBinding', 'runStatus'].includes(key)) ||
      (Object.hasOwn(config, 'engineBinding') && config.engineBinding !== true) ||
      (Object.hasOwn(config, 'runStatus') && (config.runStatus !== true || config.engineBinding !== true)) || ![outputFile, snapshotFile].every(nameOK) || outputFile === snapshotFile) return null;
  const base = new URL(location.origin);
  base.pathname = route[1] + '/api/';
  const fileUrl = (operation, name = '') => new URL(name ? operation + '/' + encodeURIComponent(name) : operation, base);
  async function request(operation, name, body, timeout = 25000, requestId, query = {}, method, extraHeaders = {}, maxBytesOverride) {
    let response;
    let text;
    try {
      const url = fileUrl(operation, name);
      if (requestId) url.searchParams.set(generationParameter, requestId);
      for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
      const headers = {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      };
      // Safari / WebKit serializes "Origin: null" for same-origin PATCH/POST under
      // referrerPolicy "no-referrer", which Sub-Store's SUB_STORE_CORS_ALLOWED_ORIGINS
      // rejects with HTTP 403 ("CORS origin not allowed"). Using "strict-origin" for
      // mutations sends the real same-origin Origin while still stripping the secret
      // backend path from Referer (and mode:"same-origin" + CSP connect-src:'self'
      // prevent any cross-origin request).
      const isMutation = body !== undefined ||
        (method && !['GET', 'HEAD'].includes(String(method).toUpperCase())) ||
        Object.keys(extraHeaders).length > 0;
      response = await fetch(url, {
        mode: 'same-origin', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
        referrerPolicy: isMutation ? 'strict-origin' : 'no-referrer', signal: AbortSignal.timeout(timeout),
        ...(body === undefined ? (Object.keys(headers).length ? { headers } : {}) : {
          method: method || 'PATCH', headers, body,
        }),
      });
      if (body !== undefined && response.status === 413) {
        void response.body?.cancel().catch(() => {});
        throw new Error('E_ONLINE_HTTP_413');
      }
      const limit = maxBytesOverride ?? (operation === 'wholeFile' || operation === 'collection' || body !== undefined ? maxFileResponseBytes : maxInputBytes);
      text = await readResponse(response, limit);
    } catch (error) {
      if (['E_ONLINE_SIZE', 'E_ONLINE_HTTP_413'].includes(error.message)) throw error;
      if (requestId || query[inspectionParameter]) throw new Error('E_ONLINE_PROCESSING_INTERRUPTED');
      throw new Error(error.name === 'TimeoutError' ? 'E_ONLINE_TIMEOUT' : 'E_ONLINE_NETWORK');
    }
    if (!response.ok) {
      if (operation === 'wholeFile' && response.status === 500) {
        let failure;
        try { failure = JSON.parse(text)?.error; } catch {}
        if (failure?.code === 'FILE_NOT_FOUND' && failure.details === 404) throw new Error('E_ONLINE_HTTP_404');
      }
      if (operation === 'file' && name === snapshotFile && /\bE_NO_SNAPSHOT\b/.test(text)) throw new Error('E_NO_SNAPSHOT');
      if (operation === 'file') {
        const code = nativeFailure(text);
        if (code) throw new Error(code);
      }
      // A gateway (including Cloudflare 524 100s timeout) can disconnect while the backend keeps processing.
      if ((requestId || query[inspectionParameter]) && [502, 503, 504, 520, 522, 524].includes(response.status)) {
        throw new Error('E_ONLINE_PROCESSING_INTERRUPTED');
      }
      const httpErr = new Error('E_ONLINE_HTTP_' + response.status);
      if (response.status === 403) {
        if (text.trim() === 'CORS origin not allowed') httpErr.detail = 'substore-cors-origin';
        else if (/cloudflareaccess|cf-access/i.test(text)) httpErr.detail = 'cloudflare-access';
        else if (response.headers?.get?.('cf-mitigated') || /attention required|cf-ray|cloudflare/i.test(text)) {
          httpErr.detail = 'cloudflare-waf';
        }
      }
      throw httpErr;
    }
    return requestId
      ? { yaml: text, receipt: response.headers.get(snapshotHeader), requestId }
      : query[generationFetchParameter]
        ? { yaml: text, receipt: response.headers.get(snapshotHeader), requestId: query[generationFetchParameter] }
        : text;
  }
  function responseJSON(text) {
    try { return JSON.parse(text); }
    catch { throw new Error('E_ONLINE_RESPONSE'); }
  }
  async function rawFile(name, context) {
    let record;
    try {
      record = responseJSON(await request('wholeFile', name))?.data;
      if (typeof record?.content === 'string' && byteSize(record.content) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
    }
    catch (error) {
      if (context) error.context = context;
      throw error;
    }
    if (record?.name !== name || record.source !== 'local' || typeof record.content !== 'string' ||
        ['localFirst', 'remoteFirst'].includes(record.mergeSources) ||
        ['mihomoConfig', 'mihomoProfile'].includes(record.type)) throw new Error('E_ONLINE_FILE');
    return record;
  }
  function shortcut(file) {
    const [operator] = Array.isArray(file.process) ? file.process : [];
    const args = operator?.args;
    if (file.process?.length !== 1 || operator?.type !== 'Script Operator' || operator.disabled ||
        args?.mode !== 'script' || args?.content?.trim() !== entrySource.trim()) throw new Error('E_ONLINE_BINDING');
    return args.arguments;
  }
  async function binding() {
    const output = await rawFile(outputFile);
    const args = shortcut(output);
    if (!args || (args.mode ?? 'generate') !== 'generate' || ![args.policyFile, args.templateFile, args.collection].every(nameOK) ||
        typeof args.profileId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(args.profileId) ||
        new Set([outputFile, snapshotFile, args.policyFile, args.templateFile]).size !== 4 ||
        (args.bundleFile !== undefined && (!nameOK(args.bundleFile) ||
          [outputFile, snapshotFile, args.policyFile, args.templateFile].includes(args.bundleFile)))) {
      throw new Error('E_ONLINE_BINDING');
    }
    const bundleFile = args.bundleFile ?? outputFile;
    if (args.snapshotFile !== undefined && args.snapshotFile !== snapshotFile) throw new Error('E_ONLINE_SNAPSHOT_BINDING');
    return { outputFile, bundleFile, snapshotFile, profileId: args.profileId, policyFile: args.policyFile,
      templateFile: args.templateFile, collection: args.collection, admission: args.admission ?? 'upstream', output };
  }
  async function upgradeRecord(kind, name) {
    if (kind === 'file') return rawFile(name);
    const record = responseJSON(await request('collection', name))?.data;
    if (record?.name !== name || !Array.isArray(record.process)) throw new Error('无法核对组合，请检查后重试。');
    return record;
  }

  function validateUpgradeNames(active, names) {
    const host = decodeURIComponent(location.pathname.split('/').pop());
    const extra = names?.extraOutputs ?? [];
    if (names?.core !== active.bundleFile || names.output !== active.outputFile ||
        names.snapshot !== active.snapshotFile || names.workbench !== host || names.collection !== active.collection ||
        !Array.isArray(extra) || new Set(extra).size !== extra.length ||
        extra.some(name => !nameOK(name) || [host, ...boundFileNames(active)].includes(name))) {
      throw new Error('备份与当前工作区不匹配，已停止写入。');
    }
  }

  // Sub-Store has no transaction across Files. Include the in-flight write when a reply is lost.
  async function writeUpgradeSteps(steps, onStage) {
    const attempted = [];
    const matches = (record, fields) => Object.keys(fields).every(key =>
      JSON.stringify(record[key]) === JSON.stringify(fields[key]));
    const write = async ({ kind, name }, fields) => {
      await request(kind, name, JSON.stringify(fields), 30000, undefined, {}, 'PATCH');
      if (!matches(await upgradeRecord(kind, name), fields)) throw new Error('写后校验失败');
    };
    try {
      for (const step of steps) {
        const { kind, name, payload, before } = step;
        const previous = Object.fromEntries(Object.keys(payload).map(key => [key, before[key]]));
        if (!matches(await upgradeRecord(kind, name), previous)) throw new Error('文件已发生变化');
        if (matches(before, payload)) continue;
        attempted.push({ ...step, previous });
        await write(step, payload);
      }
    } catch (error) {
      onStage('写入未完成，正在核对并恢复已修改的文件…');
      const unresolved = [];
      for (const step of attempted.reverse()) {
        try {
          const current = await upgradeRecord(step.kind, step.name);
          if (matches(current, step.previous)) continue;
          if (!matches(current, step.payload)) throw new Error('并发变更');
          await write(step, step.previous);
        } catch { unresolved.push(step.name); }
      }
      if (unresolved.length) throw new Error('未能确认恢复 ' + unresolved.join('、') + '。请暂停同步，使用升级前备份核对这些文件，勿重复升级。');
      throw new Error('操作未完成，已确认本次写入没有保留。' + error.message);
    }
  }

  async function snapshot(current, { allowEmpty = false } = {}) {
    const args = shortcut(await rawFile(snapshotFile));
    const output = shortcut(current.output);
    if (args?.mode !== 'snapshot' || args.snapshotId !== output.snapshotId || args.profileId !== current.profileId || args.bundleFile !== current.bundleFile ||
        (output.snapshotFile === snapshotFile ? args.outputFile !== outputFile : args.outputFile !== undefined)) {
      throw new Error('E_ONLINE_SNAPSHOT_BINDING');
    }
    const snapshotText = await request('file', snapshotFile);
    let result;
    try { result = JSON.parse(snapshotText); }
    catch { throw new Error('E_ONLINE_SNAPSHOT_FORMAT'); }
    if (result?.code === 'E_NO_SNAPSHOT') {
      // Saving a migration may be necessary before the first valid generation.
      if (allowEmpty && output.snapshotFile === snapshotFile && Object.keys(result).length === 1) return null;
      throw new Error('E_NO_SNAPSHOT');
    }
    return snapshotText;
  }
  async function companionFileName(baseName, another, reserved, existsError) {
    const listing = responseJSON(await request('files', '', undefined, 25000, undefined, {}, undefined, {}, maxFileResponseBytes))?.data;
    if (!Array.isArray(listing)) throw new Error('E_ONLINE_FILE');
    const taken = new Set([...reserved, ...listing.map(file => file?.name)]);
    if (!another) {
      if (taken.has(baseName)) throw new Error(existsError);
      return baseName;
    }
    for (let i = 2; i <= taken.size + 2; i++) {
      const suffix = '-' + i;
      const candidate = baseName.slice(0, 64 - suffix.length) + suffix;
      if (!taken.has(candidate)) return candidate;
    }
    throw new Error(existsError);
  }
  const boundFileNames = active => [active.outputFile, active.snapshotFile, active.bundleFile, active.policyFile, active.templateFile];

  async function verifyBinding(expected) {
    if (JSON.stringify(await binding()) !== JSON.stringify(expected)) throw new Error('E_ONLINE_BINDING');
  }
  // A removed binding must not silently turn a previously bound save into a manual one.
  let boundAtRead;
  async function resolveEngineFile(active, requested, saving = false) {
    const host = location.pathname.split('/').pop();
    let bound = '';
    if (config.engineBinding) {
      const result = responseJSON(await request('file', host, undefined, 25000, undefined, { pwEngine: 'binding' }));
      if (result?.collection !== active.collection || typeof result.configFile !== 'string' ||
          (result.configFile && requested !== undefined && requested !== result.configFile)) {
        throw new Error('E_ENGINE_CONFIG_BINDING');
      }
      bound = result.configFile;
      if (saving && boundAtRead !== bound) throw new Error('E_ENGINE_CONFIG_BINDING');
    }
    const name = requested ?? bound;
    if (requested === undefined && !name) return null;
    if (!nameOK(name)) throw new Error('E_ENGINE_CONFIG_NAME');
    if ([host, active.outputFile, active.bundleFile, active.snapshotFile, active.policyFile, active.templateFile].includes(name)) {
      throw new Error('E_ENGINE_CONFIG_COLLISION');
    }
    return { name, bound };
  }
  async function verifyInputs(active, expected, expectedTemplate) {
    const [current, baseFile] = await Promise.all([
      rawFile(active.policyFile, '读取配置方案'), rawFile(active.templateFile, '读取 YAML 模板'),
    ]);
    if (JSON.stringify(current) !== JSON.stringify(expected) || baseFile.content !== expectedTemplate) {
      throw new Error('E_ONLINE_CONFLICT');
    }
  }
  async function readPair(active) {
    const [policyFile, templateFile] = await Promise.all([
      rawFile(active.policyFile, '读取配置方案'), rawFile(active.templateFile, '读取 YAML 模板'),
    ]);
    return { policyFile, templateFile };
  }
  async function privateApiFile(active, targetFileName) {
    await verifyBinding(active);
    const host = location.pathname.split('/').pop();
    const colRecord = responseJSON(await request('collection', active.collection))?.data;
    if (!colRecord || colRecord.name !== active.collection || !Array.isArray(colRecord.process)) {
      throw new Error('E_SECRETS_NO_OPERATOR');
    }
    const isEngineOp = op => {
      const info = classifyEngineOperator(op, { activePolicyFile: active.policyFile });
      return info.matched && info.supportsSecrets;
    };
    const engineOps = colRecord.process.filter(isEngineOp);
    if (!engineOps.length) throw new Error('E_SECRETS_NO_OPERATOR');

    // Local inline scripts can be verified directly for sealed-envelope support;
    // remote `mode: 'link'` operators store a URL in `content` and are verified via release version.
    if (!config.engineBinding || engineOps.some(op =>
      op.args?.mode === 'script' && !op.args.content.includes(SECRETS_SEALED_FORMAT))) {
      throw new Error('E_SECRETS_UPGRADE');
    }
    const boundNames = [...new Set(engineOps.map(op => op.args?.arguments?.secretsFile?.trim?.()).filter(Boolean))];
    if (boundNames.length > 1) throw new Error('E_SECRETS_BINDING_CONFLICT');
    const existingBound = boundNames[0] || '';

    const fallbackPrefix = String(active.policyFile || active.collection || 'ProxyFlow')
      .replace(/[-_.]?Policy$/i, '')
      .replace(/[^A-Za-z0-9_.-]/g, '') || 'ProxyFlow';
    const defaultName = `${fallbackPrefix.slice(0, 55)}-Secrets`;
    const fileName = existingBound || String(targetFileName || '').trim() || defaultName;
    if (!nameOK(fileName)) throw new Error('E_SECRETS_FILE_NAME');

    const opConfigFiles = engineOps.map(op => op.args?.arguments?.configFile?.trim?.()).filter(Boolean);
    const reserved = new Set([
      host, active.outputFile, active.bundleFile, active.snapshotFile,
      active.policyFile, active.templateFile, ...opConfigFiles,
    ]);
    if (reserved.has(fileName)) throw new Error('E_SECRETS_FILE_COLLISION');

    const keys = [...new Set(engineOps.map(op => op.args.arguments?.secretsKey).filter(Boolean))];
    if (keys.length > 1) throw new Error('E_SECRETS_BINDING_CONFLICT');
    const readPrivate = async () => {
      const rec = responseJSON(await request('wholeFile', fileName))?.data;
      if (rec?.name !== fileName || rec.source !== 'local' || rec.process?.length ||
          ['mihomoConfig', 'mihomoProfile'].includes(rec.type)) throw new Error('E_SECRETS_FILE_EXISTS_OTHER');
      return rec.content;
    };
    return { colRecord, isEngineOp, existingBound, fileName, key: keys[0], readPrivate };
  }

  const workspace = {
    generateUrl: fileUrl('file', outputFile).href,
    async generate(active, expected, expectedTemplate, externalRequestId, platform) {
      await verifyBinding(active);
      await verifyInputs(active, expected, expectedTemplate);
      return request('file', outputFile, undefined, processingTimeout, externalRequestId || crypto.randomUUID(),
        platform ? { [platformDownloadParameter]: platform } : {});
    },
    async fetchCompletedGeneration(active, requestId) {
      await verifyBinding(active);
      return request('file', outputFile, undefined, 25000, undefined, { [generationFetchParameter]: requestId });
    },
    async fetchCompletedInspection(active, expected, expectedTemplate, requestId) {
      await verifyBinding(active);
      await verifyInputs(active, expected, expectedTemplate);
      const text = await request('file', outputFile, undefined, 25000, undefined, { [inspectionFetchParameter]: requestId });
      await verifyBinding(active);
      await verifyInputs(active, expected, expectedTemplate);
      return text;
    },
    async inspect(active, expected, expectedTemplate, refreshOpts = {}) {
      await verifyBinding(active);
      await verifyInputs(active, expected, expectedTemplate);
      const reqId = (typeof refreshOpts?.requestId === 'string' && refreshOpts.requestId)
        ? refreshOpts.requestId
        : crypto.randomUUID();
      const query = { [inspectionParameter]: reqId };
      if (refreshOpts?.scope && ['node', 'eip', 'full'].includes(refreshOpts.scope)) {
        query[refreshScopeParameter] = refreshOpts.scope;
        if (refreshOpts.scope === 'node' && typeof refreshOpts.targetNodeId === 'string' && refreshOpts.targetNodeId) {
          query[refreshTargetParameter] = refreshOpts.targetNodeId;
        }
      }
      const text = await request('file', outputFile, undefined, processingTimeout, undefined, query);
      await verifyBinding(active);
      await verifyInputs(active, expected, expectedTemplate);
      return text;
    },
    async refreshTemplate(active) {
      await verifyBinding(active);
      const pair = await readPair(active);
      await verifyBinding(active);
      return pair;
    },
    async load() {
      const active = await binding();
      const [policyFile, templateFile, nodeData] = await Promise.all([
        rawFile(active.policyFile, '读取配置方案'),
        rawFile(active.templateFile, '读取 YAML 模板'),
        snapshot(active).then(snapshotText => ({ snapshotText }),
          error => ({ snapshotError: userFailure(error) })),
      ]);
      return { active, policyFile, templateFile, ...nodeData };
    },
    async latest(expected, expectedPolicy, expectedTemplate) {
      await verifyBinding(expected);
      await verifyInputs(expected, expectedPolicy, expectedTemplate);
      return snapshot(expected);
    },
    async confirmGeneration(active, expected, expectedTemplate) {
      await verifyBinding(active);
      await verifyInputs(active, expected, expectedTemplate);
      return snapshot(active);
    },
    async save(active, expected, expectedTemplate, content) {
      const body = JSON.stringify({ content });
      if (byteSize(content) > maxInputBytes) throw new Error('E_POLICY_INPUT');
      await verifyBinding(active);
      // The short native entry verifies the bundle before returning this small
      // response. Checking it here prevents saving against substituted code.
      await snapshot(active, { allowEmpty: true });
      await verifyInputs(active, expected, expectedTemplate);
      let patchReturned = false;
      try {
        await request('file', active.policyFile, body);
        patchReturned = true;
        const verified = await rawFile(active.policyFile);
        const wanted = { ...expected, content };
        if (JSON.stringify(verified) !== JSON.stringify(wanted)) {
          const mismatch = new Error('E_ONLINE_READBACK');
          mismatch.detail = 'readback-mismatch';
          throw mismatch;
        }
        await verifyBinding(active);
        await snapshot(active, { allowEmpty: true });
        return verified;
      } catch (error) {
        if (!patchReturned && /^E_ONLINE_HTTP_(?:400|401|403|404|405|413|429)$/.test(error?.message || '')) {
          throw error;
        }
        const err = new Error('E_ONLINE_READBACK', { cause: error });
        const causeCode = error?.detail
          || (error?.name === 'TimeoutError' ? 'E_ONLINE_TIMEOUT' : error?.message)
          || '';
        if (causeCode && causeCode !== 'E_ONLINE_READBACK') err.detail = causeCode;
        throw err;
      }
    },
    async updatePair(active, expectedPolicy, expectedTemplate, templateContent, policyContent, onStage = () => {}) {
      if (typeof templateContent !== 'string' || typeof policyContent !== 'string' ||
          byteSize(templateContent) > maxInputBytes || byteSize(policyContent) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
      const targetPolicy = { ...expectedPolicy, content: policyContent };
      const targetTemplate = { ...expectedTemplate, content: templateContent };
      await verifyBinding(active);
      await verifyInputs(active, expectedPolicy, expectedTemplate.content);
      await onStage('template-writing');
      try {
        await request('file', active.templateFile, JSON.stringify({ content: templateContent }));
        const writtenTemplate = await rawFile(active.templateFile);
        if (JSON.stringify(writtenTemplate) !== JSON.stringify(targetTemplate)) throw new Error('E_ONLINE_READBACK');
        await onStage('template-written');

        await verifyBinding(active);
        const beforePolicy = await rawFile(active.policyFile);
        const currentTemplate = await rawFile(active.templateFile);
        if (JSON.stringify(beforePolicy) !== JSON.stringify(expectedPolicy) ||
            JSON.stringify(currentTemplate) !== JSON.stringify(targetTemplate)) throw new Error('E_ONLINE_CONFLICT');
        await onStage('policy-writing');
        await request('file', active.policyFile, JSON.stringify({ content: policyContent }));

        const [policyFile, templateFile] = await Promise.all([
          rawFile(active.policyFile), rawFile(active.templateFile),
        ]);
        await verifyBinding(active);
        if (JSON.stringify(policyFile) !== JSON.stringify(targetPolicy) ||
            JSON.stringify(templateFile) !== JSON.stringify(targetTemplate)) throw new Error('E_ONLINE_READBACK');
        await onStage('complete');
        return { policyFile, templateFile };
      } catch (error) {
        try {
          if (JSON.stringify(await binding()) !== JSON.stringify(active)) throw new Error('E_ONLINE_CONFLICT');
          const { policyFile, templateFile } = await readPair(active);
          const oldPair = JSON.stringify(policyFile) === JSON.stringify(expectedPolicy) &&
            JSON.stringify(templateFile) === JSON.stringify(expectedTemplate);
          const completePair = JSON.stringify(policyFile) === JSON.stringify(targetPolicy) &&
            JSON.stringify(templateFile) === JSON.stringify(targetTemplate);
          if (oldPair) {
            await onStage('aborted');
            throw error;
          }
          if (completePair) {
            await onStage('complete');
            return { policyFile, templateFile };
          }
          if (JSON.stringify(policyFile) === JSON.stringify(expectedPolicy) &&
              JSON.stringify(templateFile) === JSON.stringify(targetTemplate)) {
            await verifyBinding(active);
            const [stillPolicy, stillTemplate] = await Promise.all([
              rawFile(active.policyFile), rawFile(active.templateFile),
            ]);
            if (JSON.stringify(stillPolicy) !== JSON.stringify(expectedPolicy) ||
                JSON.stringify(stillTemplate) !== JSON.stringify(targetTemplate)) throw new Error('E_ONLINE_CONFLICT');
            await request('file', active.templateFile, JSON.stringify({ content: expectedTemplate.content }));
            const restored = await rawFile(active.templateFile);
            if (JSON.stringify(restored) !== JSON.stringify(expectedTemplate)) throw new Error('E_ONLINE_READBACK');
            await onStage('rolled-back');
            throw error;
          }
        } catch (recoveryError) {
          if (recoveryError === error) throw error;
          throw new Error('E_TEMPLATE_PAIR_UNKNOWN', { cause: recoveryError });
        }
        throw new Error('E_TEMPLATE_PAIR_UNKNOWN', { cause: error });
      }
    },
    async resumePair(active, expectedPolicy, expectedTemplate, policyContent) {
      if (typeof policyContent !== 'string' || byteSize(policyContent) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
      const targetPolicy = { ...expectedPolicy, content: policyContent };
      await verifyBinding(active);
      await verifyInputs(active, expectedPolicy, expectedTemplate.content);
      try {
        await request('file', active.policyFile, JSON.stringify({ content: policyContent }));
      } catch (error) {
        try {
          const [policyFile, templateFile] = await Promise.all([
            rawFile(active.policyFile), rawFile(active.templateFile),
          ]);
          if (JSON.stringify(policyFile) === JSON.stringify(targetPolicy) &&
              JSON.stringify(templateFile) === JSON.stringify(expectedTemplate)) {
            await verifyBinding(active);
            return { policyFile, templateFile };
          }
          if (JSON.stringify(policyFile) === JSON.stringify(expectedPolicy) &&
              JSON.stringify(templateFile) === JSON.stringify(expectedTemplate)) throw error;
          throw new Error('E_TEMPLATE_PAIR_UNKNOWN');
        } catch (readError) {
          if (readError === error) throw error;
          throw new Error('E_TEMPLATE_PAIR_UNKNOWN', { cause: readError });
        }
      }
      const [policyFile, templateFile] = await Promise.all([
        rawFile(active.policyFile), rawFile(active.templateFile),
      ]);
      await verifyBinding(active);
      if (JSON.stringify(policyFile) !== JSON.stringify(targetPolicy) ||
          JSON.stringify(templateFile) !== JSON.stringify(expectedTemplate)) throw new Error('E_TEMPLATE_PAIR_UNKNOWN');
      return { policyFile, templateFile };
    },
    async readRunStatus(active, requestId) {
      if (!config.runStatus) return this.readEngineBinding(active, requestId);
      const host = location.pathname.split('/').pop();
      const result = responseJSON(await request('file', host, undefined, 10000, undefined, { pwEngine: 'status' },
        undefined, { 'x-proxyflow-request-id': requestId }));
      if (result?.collection !== active.collection || result.outputFile !== active.outputFile) throw new Error('E_ENGINE_CONFIG_BINDING');
      return result;
    },
    async readEngineBinding(active, requestId, testId) {
      if (!config.engineBinding) {
        return {
          collection: active.collection, configFile: '', hasEngineOperator: null,
          engineMode: 'none', engineLinkPinned: null, usesPolicyEngine: false,
          hasSecretsFile: false, secretsFileBound: false,
          configuredApiCount: 0, configuredApis: [], incompleteApis: {},
        };
      }
      const host = location.pathname.split('/').pop();
      if (testId && !Object.hasOwn(API_PROVIDER_BY_ID, testId)) throw new Error('E_ENGINE_CONFIG_BINDING');
      const result = responseJSON(await request('file', host, undefined, 25000, undefined, { pwEngine: testId ? 'test-api' : 'binding' },
        undefined, testId ? { 'x-proxyflow-action': 'test-api', 'x-proxyflow-provider': testId }
          : requestId ? { 'x-proxyflow-request-id': requestId } : {}));
      if (result?.collection !== active.collection) throw new Error('E_ENGINE_CONFIG_BINDING');
      const configuredApis = Array.isArray(result.configuredApis)
        ? result.configuredApis.filter(id => typeof id === 'string' && API_PROVIDER_BY_ID[id])
        : [];
      const incompleteApis = result.incompleteApis && typeof result.incompleteApis === 'object' && !Array.isArray(result.incompleteApis)
        ? Object.fromEntries(Object.entries(result.incompleteApis).filter(([k, v]) =>
          API_PROVIDER_BY_ID[k] && Array.isArray(v) && v.every(f => typeof f === 'string')))
        : {};
      const runState = result.runState && typeof result.runState === 'object'
        ? {
          running: Boolean(result.runState.running),
          kind: typeof result.runState.kind === 'string' ? result.runState.kind : '',
          phase: typeof result.runState.phase === 'string' ? result.runState.phase : '',
          done: Number.isInteger(result.runState.done) ? result.runState.done : 0,
          total: Number.isInteger(result.runState.total) ? result.runState.total : 0,
          startedAt: Number.isFinite(result.runState.startedAt) ? result.runState.startedAt : null,
          updatedAt: Number.isFinite(result.runState.updatedAt) ? result.runState.updatedAt : null,
          finishedAt: Number.isFinite(result.runState.finishedAt) ? result.runState.finishedAt : null,
          ok: typeof result.runState.ok === 'boolean' ? result.runState.ok : null,
          requestId: typeof result.runState.requestId === 'string' ? result.runState.requestId : '',
          errorCode: typeof result.runState.errorCode === 'string' ? result.runState.errorCode : '',
          logs: Array.isArray(result.runState.logs)
            ? result.runState.logs.filter(l => l && typeof l.text === 'string').map(l => ({
              t: Number.isFinite(l.t) ? l.t : 0,
              text: l.text,
            }))
            : [],
        }
        : null;
      const inspectState = result.inspectState && typeof result.inspectState === 'object'
        ? {
          running: Boolean(result.inspectState.running),
          startedAt: Number.isFinite(result.inspectState.startedAt) ? result.inspectState.startedAt : null,
          finishedAt: Number.isFinite(result.inspectState.finishedAt) ? result.inspectState.finishedAt : null,
          ok: typeof result.inspectState.ok === 'boolean' ? result.inspectState.ok : null,
        }
        : null;
      const notify = result.notify && typeof result.notify === 'object'
        ? {
          barkConfigured: Boolean(result.notify.barkConfigured),
          barkMode: ['alerts', 'always', 'errors', 'off'].includes(result.notify.barkMode) ? result.notify.barkMode : 'alerts',
          barkHost: typeof result.notify.barkHost === 'string' ? result.notify.barkHost : '',
        }
        : { barkConfigured: false, barkMode: 'alerts', barkHost: '' };
      const engineMode = ['script', 'link', 'mixed', 'none'].includes(result.engineMode)
        ? result.engineMode : (result.hasEngineOperator ? 'script' : 'none');
      const engineLinkPinned = typeof result.engineLinkPinned === 'boolean' ? result.engineLinkPinned : null;
      return {
        collection: result.collection,
        configFile: typeof result.configFile === 'string' ? result.configFile : '',
        hasEngineOperator: typeof result.hasEngineOperator === 'boolean' ? result.hasEngineOperator : null,
        canRepairEngine: Boolean(result.canRepairEngine),
        repairReason: typeof result.repairReason === 'string' ? result.repairReason : '',
        engineMode,
        engineLinkPinned,
        usesPolicyEngine: Boolean(result.usesPolicyEngine),
        hasSecretsFile: Boolean(result.hasSecretsFile),
        secretsFileBound: Boolean(result.secretsFileBound),
        configuredApiCount: Number.isInteger(result.configuredApiCount) ? result.configuredApiCount : configuredApis.length,
        configuredApis,
        ...(result.ipqsCreditsExhausted === true ? { ipqsCreditsExhausted: true } : {}),
        apiUsage: Object.fromEntries(configuredApis.flatMap(id => {
          const u = result.apiUsage?.[id];
          return Number.isSafeInteger(u?.used) && u.used >= 0 && Number.isSafeInteger(u.cap) && u.cap > 0
            ? [[id, { used: u.used, cap: u.cap }]] : [];
        })),
        ...(testId ? { testResult: result.testResult } : {}),
        incompleteApis,
        notify,
        ...(runState ? { runState } : {}),
        ...(inspectState ? { inspectState } : {}),
      };
    },
    async repairEngineOperator(active) {
      if (!config.engineBinding) throw new Error('E_ENGINE_REPAIR_UNAVAILABLE');
      await verifyBinding(active);
      const host = location.pathname.split('/').pop();
      const result = responseJSON(await request(
        'file', host, undefined, 25000, undefined,
        { pwEngine: 'repair' }, undefined, { 'x-proxyflow-action': 'repair' },
      ));
      if (!result?.ok || result.collection !== active.collection) throw new Error('E_ENGINE_REPAIR_UNAVAILABLE');
      return result;
    },
    async viewApiProvider(active, id) {
      if (!Object.hasOwn(API_PROVIDER_BY_ID, id)) throw new Error('E_SECRETS_UNREADABLE');
      const { existingBound, key, readPrivate } = await privateApiFile(active, '');
      if (!existingBound) throw new Error('E_SECRETS_UNREADABLE');
      const { providers } = await parseSecretsFileContent(await readPrivate(), key);
      if (!providers[id]) throw new Error('E_SECRETS_UNREADABLE');
      return Object.fromEntries(API_PROVIDER_BY_ID[id].fields
        .filter(f => !f.hidden && providers[id][f.key])
        .map(f => [f.key, providers[id][f.key]]));
    },
    async viewBarkUrl(active) {
      const { existingBound, key, readPrivate } = await privateApiFile(active, '');
      if (!existingBound) throw new Error('E_SECRETS_UNREADABLE');
      const { notify } = await parseSecretsFileContent(await readPrivate(), key);
      if (!notify?.bark?.url) throw new Error('E_SECRETS_UNREADABLE');
      return notify.bark.url;
    },
    async readBackupSecrets(active) {
      const { existingBound, key, readPrivate } = await privateApiFile(active, '');
      if (!existingBound) return {};
      const { providers, notify } = await parseSecretsFileContent(await readPrivate(), key);
      return { providers, notify };
    },
    async saveApiSecrets(active, { restoreMissing, patchProviders = {}, clearIds = [], targetFileName = '' } = {}, { onStage } = {}) {
      onStage?.('正在读取组合绑定与现有密钥文件…');
      const { colRecord, isEngineOp, existingBound, fileName, key = newSecretsKey(), readPrivate } =
        await privateApiFile(active, targetFileName);
      let previous;
      try { previous = await readPrivate(); }
      catch (err) {
        if (err.message !== 'E_ONLINE_HTTP_404') throw err;
      }
      if (previous !== undefined && !existingBound) throw new Error('E_SECRETS_FILE_EXISTS_OTHER');
      onStage?.('正在本地加密密钥（AES-GCM）…');
      const parsedPrev = previous ? await parseSecretsFileContent(previous, key) : { providers: {}, notify: {} };
      if (restoreMissing) {
        patchProviders = Object.fromEntries(Object.entries(restoreMissing.providers)
          .filter(([id]) => !Object.hasOwn(parsedPrev.providers, id)));
        const addBark = !parsedPrev.notify?.bark && restoreMissing.notify?.bark;
        if (!Object.keys(patchProviders).length && !addBark) return { skipped: true };
        if (addBark) parsedPrev.notify = restoreMissing.notify;
      }
      const nextProviders = mergeSecretsProviders(parsedPrev.providers, patchProviders, clearIds);
      const expectedStatus = inspectSecretsStatus(nextProviders);
      if (Object.keys(patchProviders).some(id => !expectedStatus.configuredApis.includes(id))) {
        throw new Error('E_SECRETS_INCOMPLETE');
      }
      const nextContent = await serializeSecretsFile(nextProviders, key, parsedPrev.notify);
      if (byteSize(nextContent) > maxInputBytes) throw new Error('E_ONLINE_SIZE');

      // Bind before storing ciphertext. An interrupted first save can safely be retried.
      // Preserve or prepend Sub-Store's Quick Setting Operator at process[0] so future
      // edits in Sub-Store's official frontend never shift indices and overwrite Script Operator args.
      const autoBound = !existingBound;
      const mappedProcess = colRecord.process.map(op => !isEngineOp(op) ? op : ensureOperatorIdentity({
        ...op, args: { ...op.args, arguments: { ...op.args.arguments, secretsFile: fileName, secretsKey: key } },
      }, { fallbackId: 'pw-op-engine-pipeline', defaultName: 'ProxyFlow 命名与检测引擎' }));
      const hasQuickSetting = mappedProcess.some(op => op?.type === 'Quick Setting Operator');
      const updatedProcess = ensureProcessOperatorIds(hasQuickSetting ? mappedProcess : [
        {
          type: 'Quick Setting Operator',
          args: {
            useless: 'DISABLED', udp: 'DEFAULT', scert: 'DEFAULT', tfo: 'DEFAULT',
            'vmess aead': 'DEFAULT', reuse: 'DEFAULT', 'block-quic': 'DEFAULT',
            ecn: 'DEFAULT', 'ip-version': 'DEFAULT', arguments: {},
          },
        },
        ...mappedProcess,
      ], { prefix: 'pw-op-col' });
      const readProcess = async () => responseJSON(await request('collection', active.collection))?.data?.process;
      if (JSON.stringify(await readProcess()) !== JSON.stringify(colRecord.process)) throw new Error('E_SECRETS_BINDING_CONFLICT');
      if (JSON.stringify(updatedProcess) !== JSON.stringify(colRecord.process)) {
        onStage?.('正在绑定组合脚本参数并核对…');
        await request('collection', active.collection, JSON.stringify({ process: updatedProcess }), 25000, undefined, {}, 'PATCH');
        if (JSON.stringify(await readProcess()) !== JSON.stringify(updatedProcess)) throw new Error('E_ONLINE_READBACK');
      }
      onStage?.('正在写入 Sub-Store 私有密钥文件…');
      if (previous !== undefined) {
        if (await readPrivate() !== previous) throw new Error('E_SECRETS_BINDING_CONFLICT');
        await request('file', fileName, JSON.stringify({ content: nextContent }), 25000, undefined, {}, 'PATCH');
      } else {
        await request('files', '', JSON.stringify({ name: fileName, source: 'local', content: nextContent }), 25000, undefined, {}, 'POST');
      }
      onStage?.('正在读回核验写入结果…');
      if (await readPrivate() !== nextContent) throw new Error('E_ONLINE_READBACK');
      const bindingAfter = await this.readEngineBinding(active);
      if (config.engineBinding && (!bindingAfter.secretsFileBound ||
          JSON.stringify([...bindingAfter.configuredApis].sort()) !== JSON.stringify([...expectedStatus.configuredApis].sort()))) {
        throw new Error('E_ONLINE_READBACK');
      }
      return {
        binding: bindingAfter,
        configuredApiCount: expectedStatus.configuredApiCount,
        autoBound,
        sealed: true,
      };
    },
    async saveNotifyConfig(active, { url = '', mode = 'alerts', clearBark = false, targetFileName = '' } = {}) {
      const { colRecord, isEngineOp, existingBound, fileName, key = newSecretsKey(), readPrivate } =
        await privateApiFile(active, targetFileName);
      let previous;
      try { previous = await readPrivate(); }
      catch (err) {
        if (err.message !== 'E_ONLINE_HTTP_404') throw err;
      }
      if (previous !== undefined && !existingBound) throw new Error('E_SECRETS_FILE_EXISTS_OTHER');
      const parsedPrev = previous ? await parseSecretsFileContent(previous, key) : { providers: {}, notify: {} };
      const nextNotify = mergeSecretsNotify(parsedPrev.notify, { url, mode, clearBark });
      const expectedNotify = inspectNotifyStatus(nextNotify);
      const nextContent = await serializeSecretsFile(parsedPrev.providers, key, nextNotify);
      if (byteSize(nextContent) > maxInputBytes) throw new Error('E_ONLINE_SIZE');

      const autoBound = !existingBound;
      const mappedProcess = colRecord.process.map(op => !isEngineOp(op) ? op : ensureOperatorIdentity({
        ...op, args: { ...op.args, arguments: { ...op.args.arguments, secretsFile: fileName, secretsKey: key } },
      }, { fallbackId: 'pw-op-engine-pipeline', defaultName: 'ProxyFlow 命名与检测引擎' }));
      const hasQuickSetting = mappedProcess.some(op => op?.type === 'Quick Setting Operator');
      const updatedProcess = ensureProcessOperatorIds(hasQuickSetting ? mappedProcess : [
        {
          type: 'Quick Setting Operator',
          args: {
            useless: 'DISABLED', udp: 'DEFAULT', scert: 'DEFAULT', tfo: 'DEFAULT',
            'vmess aead': 'DEFAULT', reuse: 'DEFAULT', 'block-quic': 'DEFAULT',
            ecn: 'DEFAULT', 'ip-version': 'DEFAULT', arguments: {},
          },
        },
        ...mappedProcess,
      ], { prefix: 'pw-op-col' });
      const readProcess = async () => responseJSON(await request('collection', active.collection))?.data?.process;
      if (JSON.stringify(await readProcess()) !== JSON.stringify(colRecord.process)) throw new Error('E_SECRETS_BINDING_CONFLICT');
      if (JSON.stringify(updatedProcess) !== JSON.stringify(colRecord.process)) {
        await request('collection', active.collection, JSON.stringify({ process: updatedProcess }), 25000, undefined, {}, 'PATCH');
        if (JSON.stringify(await readProcess()) !== JSON.stringify(updatedProcess)) throw new Error('E_ONLINE_READBACK');
      }
      if (previous !== undefined) {
        if (await readPrivate() !== previous) throw new Error('E_SECRETS_BINDING_CONFLICT');
        await request('file', fileName, JSON.stringify({ content: nextContent }), 25000, undefined, {}, 'PATCH');
      } else {
        await request('files', '', JSON.stringify({ name: fileName, source: 'local', content: nextContent }), 25000, undefined, {}, 'POST');
      }
      if (await readPrivate() !== nextContent) throw new Error('E_ONLINE_READBACK');
      const bindingAfter = await this.readEngineBinding(active);
      if (config.engineBinding && (!bindingAfter.secretsFileBound ||
          bindingAfter.notify?.barkConfigured !== expectedNotify.barkConfigured ||
          bindingAfter.notify?.barkMode !== expectedNotify.barkMode)) {
        throw new Error('E_ONLINE_READBACK');
      }
      return { binding: bindingAfter, notify: expectedNotify, autoBound, sealed: true };
    },
    async testBarkNotify(active) {
      const targetOutput = active?.outputFile || config.outputFile;
      if (!targetOutput) throw new Error('E_ONLINE_BINDING');
      const nonce = crypto.randomUUID();
      const response = await request('file', targetOutput, undefined, 15000, undefined, { [notifyTestParameter]: nonce });
      const parsed = responseJSON(response);
      if (!parsed || typeof parsed !== 'object') throw new Error('E_ONLINE_RESPONSE');
      return parsed;
    },
    async upgradeStatus(active) {
      const targetOutput = active?.outputFile || config.outputFile;
      if (!targetOutput) throw new Error('E_ONLINE_BINDING');
      const response = await request('file', targetOutput, undefined, 15000, undefined, {
        [upgradeActionParameter]: 'status',
      });
      const parsed = responseJSON(response);
      if (!parsed || typeof parsed !== 'object') throw new Error('E_ONLINE_RESPONSE');
      return parsed;
    },
    async checkUpgrade(active, { repo = '', mirror = '' } = {}) {
      const targetOutput = active?.outputFile || config.outputFile;
      if (!targetOutput) throw new Error('E_ONLINE_BINDING');
      const query = { [upgradeActionParameter]: 'check', [upgradeRepoParameter]: String(repo || '').trim() };
      if (mirror && String(mirror).trim()) query[upgradeMirrorParameter] = String(mirror).trim();
      const response = await request('file', targetOutput, undefined, 30000, undefined, query);
      const parsed = responseJSON(response);
      if (!parsed || typeof parsed !== 'object') throw new Error('E_ONLINE_RESPONSE');
      return parsed;
    },
    async applyUpgrade(active, { repo = '', tag = '', mirror = '', onStage = () => {} } = {}) {
      await verifyBinding(active);
      const targetOutput = active.outputFile;
      const hostName = decodeURIComponent(location.pathname.split('/').pop() || '');
      onStage('正在由服务器从 GitHub 拉取并校验全部文件 SHA-256…');
      const query = {
        [upgradeActionParameter]: 'fetch',
        [upgradeRepoParameter]: String(repo || '').trim(),
        [upgradeTagParameter]: String(tag || '').trim(),
      };
      if (mirror && String(mirror).trim()) query[upgradeMirrorParameter] = String(mirror).trim();
      const raw = await request('file', targetOutput, undefined, 90000, undefined, query, undefined,
        { [upgradeActionHeader]: 'upgrade' }, maxFileResponseBytes * 2);
      const bundle = responseJSON(raw);
      if (!bundle?.ok || !bundle.files) {
        throw new Error(bundle?.error || '远端校验失败，已取消升级。');
      }
      if (bundle.backupSaved !== true || !bundle.rollback?.available) throw new Error('未确认旧版备份，已停止升级。');
      validateUpgradeNames(active, bundle.names);
      const files = bundle.files;
      onStage('校验通过，正在读取当前工作区记录并准备安全写入…');
      const extraNames = Array.isArray(bundle.names?.extraOutputs) ? bundle.names.extraOutputs : [];
      const [coreRec, outRec, snapRec, wbRec, colRec, ...extraRecs] = await Promise.all([
        rawFile(active.bundleFile, '读取 Core 文件'),
        rawFile(active.outputFile, '读取 Output 文件'),
        rawFile(active.snapshotFile, '读取 Snapshot 文件'),
        rawFile(hostName, '读取工作台文件'),
        upgradeRecord('collection', active.collection),
        ...extraNames.map(name => rawFile(name, `读取附属输出 ${name}`)),
      ]);
      const steps = [];
      const addStep = (kind, name, payload, before) => steps.push({ kind, name, payload, before });
      addStep('file', active.bundleFile, { content: files['policy.js'] }, coreRec);
      addStep('file', active.outputFile, {
        process: ensureProcessOperatorIds([
          ensureOperatorIdentity({ ...outRec.process[0], args: { ...outRec.process[0].args, mode: 'script', content: files['entry.js'] } }, { fallbackId: 'pw-op-output', defaultName: 'ProxyFlow 订阅生成' }),
          ...outRec.process.slice(1),
        ], { prefix: 'pw-op-output' }),
      }, outRec);
      addStep('file', active.snapshotFile, {
        process: ensureProcessOperatorIds([
          ensureOperatorIdentity({ ...snapRec.process[0], args: { ...snapRec.process[0].args, mode: 'script', content: files['entry.js'] } }, { fallbackId: 'pw-op-snapshot', defaultName: 'ProxyFlow 节点快照' }),
          ...snapRec.process.slice(1),
        ], { prefix: 'pw-op-snapshot' }),
      }, snapRec);
      for (let i = 0; i < extraNames.length; i++) {
        const eName = extraNames[i];
        const eRec = extraRecs[i];
        if (!eRec?.process?.[0]) throw new Error('无法核对附属输出，已停止升级。');
        const isProv = eRec.process[0]?.args?.arguments?.mode === 'provider';
        addStep('file', eName, {
          process: ensureProcessOperatorIds([
            ensureOperatorIdentity({ ...eRec.process[0], args: { ...eRec.process[0].args, mode: 'script', content: files['entry.js'] } }, {
              fallbackId: isProv ? 'pw-op-provider' : 'pw-op-overlay',
              defaultName: isProv ? 'ProxyFlow 纯节点输出' : 'ProxyFlow 平台差异输出',
            }),
            ...eRec.process.slice(1),
          ], { prefix: isProv ? 'pw-op-provider' : 'pw-op-overlay' }),
        }, eRec);
      }
      // Single atomic PATCH updates HTML + host script together (zero E_EDITOR_HOST_CONTENT 500 window).
      addStep('file', hostName, {
        content: files['editor.html'],
        process: ensureProcessOperatorIds([
          ensureOperatorIdentity({ ...wbRec.process[0], args: { ...wbRec.process[0].args, mode: 'script', content: files['host-editor.js'] } }, { fallbackId: 'pw-op-workbench', defaultName: 'ProxyFlow 工作台' }),
          ...wbRec.process.slice(1),
        ], { prefix: 'pw-op-workbench' }),
      }, wbRec);
      if (colRec && Array.isArray(colRec.process)) {
        const engineByKind = { pipeline: 'proxyflow-pipeline.js', iplens: 'iplens.js', nodeform: 'nodeform.js' };
        let touched = false;
        const mappedColProcess = colRec.process.map(op => {
          const info = classifyEngineOperator(op, { activePolicyFile: active.policyFile });
          if (!info.matched || info.mode !== 'script') return op;
          const fileName = engineByKind[info.kind];
          if (!fileName || !files[fileName]) throw new Error('缺少组合引擎脚本，已停止升级。');
          touched = true;
          return ensureOperatorIdentity({ ...op, args: { ...op.args, mode: 'script', content: files[fileName] } }, {
            fallbackId: `pw-op-engine-${info.kind}`,
            defaultName: 'ProxyFlow 命名与检测引擎',
          });
        });
        if (touched) {
          const nextProcess = ensureProcessOperatorIds(mappedColProcess, { prefix: 'pw-op-col' });
          addStep('collection', active.collection, { process: nextProcess }, colRec);
        }
      }
      onStage('正在逐项更新并读回核对工作区…');
      await writeUpgradeSteps(steps, onStage);
      return {
        ok: true,
        version: bundle.version,
        tag: bundle.tag,
        backupSaved: bundle.backupSaved,
        rollback: bundle.rollback,
      };
    },
    async rollbackUpgrade(active, { onStage = () => {} } = {}) {
      await verifyBinding(active);
      const targetOutput = active.outputFile;
      onStage('正在读取旧版本备份记录…');
      const raw = await request('file', targetOutput, undefined, 30000, undefined,
        { [upgradeActionParameter]: 'backup' }, undefined,
        { [upgradeActionHeader]: 'upgrade' }, maxFileResponseBytes * 2);
      const backup = responseJSON(raw);
      if (!backup?.ok || !backup.records || !backup.names) {
        throw new Error(backup?.error || '未能读取旧版本备份。');
      }
      const { names, records } = backup;
      validateUpgradeNames(active, names);
      onStage('正在检查当前组合操作、密钥绑定和全部附属订阅…');
      if (!records.collection?.process) throw new Error('组合备份不完整，已停止回退。');
      const listing = responseJSON(await request('files', '', undefined, 25000, undefined, {}, undefined, {}, maxFileResponseBytes))?.data;
      const steps = await planCodeRollback(names, records, listing, upgradeRecord);
      onStage('正在恢复旧版程序，保留当前配置并读回核对…');
      await writeUpgradeSteps(steps, onStage);
      return { ok: true, restoredVersion: backup.fromVersion, savedAt: backup.savedAt };
    },
    async listCompanionOutputs(active) {
      await verifyBinding(active);
      const list = responseJSON(await request('files', '', undefined, 25000, undefined, {}, undefined, {}, maxFileResponseBytes))?.data;
      if (!Array.isArray(list)) return [];
      const reserved = new Set([active.outputFile, active.snapshotFile, active.bundleFile, active.policyFile, active.templateFile]);
      const found = [];
      for (const f of list) {
        if (!f?.name || reserved.has(f.name)) continue;
        const op = f.process?.[0];
        const opArgs = op?.args?.arguments;
        if (op?.type !== 'Script Operator' || op.args?.mode !== 'script' || !opArgs) continue;
        if (opArgs.bundleFile !== active.bundleFile || opArgs.policyFile !== active.policyFile) continue;
        const opMode = opArgs.mode ?? 'generate';
        if (!['provider', 'generate'].includes(opMode)) continue;
        let opContent = op.args?.content;
        if (typeof opContent !== 'string') {
          try { opContent = (await rawFile(f.name, `读取附属输出 ${f.name}`))?.process?.[0]?.args?.content; } catch {}
        }
        found.push({
          name: f.name,
          mode: opMode,
          providerSort: opArgs.providerSort ?? 'grade',
          overlayFile: typeof opArgs.overlayFile === 'string' && opArgs.overlayFile.trim() ? opArgs.overlayFile.trim() : null,
          inlineOverlay: isTruthySubStoreFlag(opArgs.inlineOverlay),
          paired: typeof opContent === 'string' && typeof entrySource === 'string' && opContent.trim() === entrySource.trim(),
          url: fileUrl('file', f.name).href,
        });
      }
      return found.sort((a, b) => a.name.localeCompare(b.name));
    },
    async createInlineOverlayOutput(active, { name, overlayContent, another = false } = {}) {
      await verifyBinding(active);
      if (typeof entrySource !== 'string' || !entrySource.trim()) throw new Error('E_ONLINE_BINDING');
      const baseName = String(name || '').trim();
      const reserved = boundFileNames(active);
      if (!nameOK(baseName) || reserved.includes(baseName)) throw new Error('E_OVERLAY_NAME_INVALID');
      const content = String(overlayContent ?? '');
      if (byteSize(content) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
      parsePlatformOverlay(content);
      const cleanName = await companionFileName(baseName, another, reserved, 'E_OVERLAY_FILE_EXISTS');
      const payload = {
        name: cleanName,
        displayName: cleanName,
        source: 'local',
        content,
        process: [{
          id: 'pw-op-overlay',
          customName: 'ProxyFlow 平台差异输出',
          type: 'Script Operator',
          args: {
            mode: 'script',
            content: entrySource,
            arguments: {
              bundleFile: active.bundleFile,
              profileId: active.profileId,
              collection: active.collection,
              templateFile: active.templateFile,
              policyFile: active.policyFile,
              admission: active.admission,
              validation: shortcut(active.output).validation,
              mode: 'generate',
              inlineOverlay: true,
            },
          },
        }],
      };
      await request('files', '', JSON.stringify(payload), 25000, undefined, {}, 'POST');
      const created = await rawFile(cleanName, '核对新建平台差异订阅文件');
      return {
        name: created.name,
        mode: 'generate',
        overlayFile: null,
        inlineOverlay: true,
        paired: true,
        url: fileUrl('file', created.name).href,
      };
    },
    async readOverlayFile(active, overlayName) {
      await verifyBinding(active);
      const cleanName = String(overlayName || '').trim();
      if (!nameOK(cleanName)) throw new Error('E_OVERLAY_NAME_INVALID');
      const file = await rawFile(cleanName, '读取平台覆写文件');
      return { file, content: typeof file.content === 'string' ? file.content : '' };
    },
    async saveOverlayFile(active, overlayName, expectedFile, overlayContent) {
      await verifyBinding(active);
      const cleanName = String(overlayName || '').trim();
      if (!nameOK(cleanName)) throw new Error('E_OVERLAY_NAME_INVALID');
      if (!expectedFile || expectedFile.name !== cleanName) throw new Error('E_ONLINE_CONFLICT');
      const content = String(overlayContent ?? '');
      if (byteSize(content) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
      parsePlatformOverlay(content);
      const currentFile = await rawFile(cleanName, '核对平台覆写文件');
      if (JSON.stringify(currentFile) !== JSON.stringify(expectedFile)) {
        throw new Error('E_ONLINE_CONFLICT');
      }
      await request('file', cleanName, JSON.stringify({ content }), 25000, undefined, {}, 'PATCH');
      const verified = await rawFile(cleanName, '回读平台覆写文件');
      const wanted = { ...currentFile, content };
      if (JSON.stringify(verified) !== JSON.stringify(wanted)) throw new Error('E_ONLINE_READBACK');
      return verified;
    },
    async createOverlayOutput(active, { outputName, overlayName, overlayContent } = {}) {
      await verifyBinding(active);
      if (typeof entrySource !== 'string' || !entrySource.trim()) throw new Error('E_ONLINE_BINDING');
      const cleanOut = String(outputName || '').trim();
      const cleanOverlay = String(overlayName || '').trim();
      const reserved = new Set([active.outputFile, active.snapshotFile, active.bundleFile, active.policyFile, active.templateFile]);
      if (!nameOK(cleanOut) || !nameOK(cleanOverlay) || cleanOut === cleanOverlay ||
          reserved.has(cleanOut) || reserved.has(cleanOverlay)) {
        throw new Error('E_OVERLAY_NAME_INVALID');
      }
      const content = String(overlayContent ?? '');
      if (byteSize(content) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
      parsePlatformOverlay(content);
      const existing = responseJSON(await request('files', '', undefined, 25000, undefined, {}, undefined, {}, maxFileResponseBytes))?.data;
      if (Array.isArray(existing) && existing.some(f => f?.name === cleanOut || f?.name === cleanOverlay)) {
        throw new Error('E_OVERLAY_FILE_EXISTS');
      }
      const overlayPayload = {
        name: cleanOverlay,
        displayName: cleanOverlay,
        source: 'local',
        content,
      };
      await request('files', '', JSON.stringify(overlayPayload), 25000, undefined, {}, 'POST');
      await rawFile(cleanOverlay, '核对新建平台覆写文件');
      const outputPayload = {
        name: cleanOut,
        displayName: cleanOut,
        source: 'local',
        content: 'overlay-output',
        process: [{
          id: 'pw-op-overlay',
          customName: 'ProxyFlow 平台差异输出',
          type: 'Script Operator',
          args: {
            mode: 'script',
            content: entrySource,
            arguments: {
              bundleFile: active.bundleFile,
              profileId: active.profileId,
              collection: active.collection,
              templateFile: active.templateFile,
              policyFile: active.policyFile,
              admission: active.admission,
              validation: shortcut(active.output).validation,
              mode: 'generate',
              overlayFile: cleanOverlay,
            },
          },
        }],
      };
      await request('files', '', JSON.stringify(outputPayload), 25000, undefined, {}, 'POST');
      const created = await rawFile(cleanOut, '核对新建平台覆写输出文件');
      return {
        name: created.name,
        mode: 'generate',
        overlayFile: cleanOverlay,
        paired: true,
        url: fileUrl('file', created.name).href,
      };
    },
    async createProviderOutput(active, { name, sort = 'grade', another = false } = {}) {
      await verifyBinding(active);
      if (typeof entrySource !== 'string' || !entrySource.trim()) throw new Error('E_ONLINE_BINDING');
      const baseName = String(name || '').trim();
      if (!nameOK(baseName)) throw new Error('E_PROVIDER_NAME_INVALID');
      const cleanSort = ['grade', 'alpha', 'source', 'original'].includes(sort) ? sort : 'grade';
      const cleanName = await companionFileName(baseName, another, boundFileNames(active), 'E_PROVIDER_FILE_EXISTS');
      const payload = {
        name: cleanName,
        displayName: cleanName,
        source: 'local',
        content: 'provider',
        process: [{
          id: 'pw-op-provider',
          customName: 'ProxyFlow 纯节点输出',
          type: 'Script Operator',
          args: {
            mode: 'script',
            content: entrySource,
            arguments: {
              bundleFile: active.bundleFile,
              profileId: active.profileId,
              collection: active.collection,
              templateFile: active.templateFile,
              policyFile: active.policyFile,
              admission: active.admission,
              mode: 'provider',
              providerSort: cleanSort,
            },
          },
        }],
      };
      await request('files', '', JSON.stringify(payload), 25000, undefined, {}, 'POST');
      const created = await rawFile(cleanName, '核对新建 Provider 文件');
      return {
        name: created.name,
        mode: 'provider',
        providerSort: cleanSort,
        paired: true,
        url: fileUrl('file', created.name).href,
      };
    },
    async readEngineConfig(active, configFileName) {
      const auto = configFileName === undefined;
      const resolved = await resolveEngineFile(active, configFileName);
      if (!resolved) return null;
      configFileName = resolved.name;
      await verifyBinding(active);
      const file = await rawFile(configFileName, '读取引擎配置');
      let parsed = {};
      if (file.content.trim()) {
        try { parsed = JSON.parse(file.content); }
        catch { throw new Error('E_ENGINE_CONFIG_JSON'); }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('E_ENGINE_CONFIG_JSON');
      }
      if (file.process?.length || (auto && parsed.schemaVersion !== 2) ||
          ['nodeform', 'iplens'].some(k => Object.hasOwn(parsed, k) &&
            (!parsed[k] || typeof parsed[k] !== 'object' || Array.isArray(parsed[k]))) ||
          (Object.keys(parsed).length && !parsed.nodeform && !parsed.iplens &&
            !Object.hasOwn(parsed, 'preset') && !Object.hasOwn(parsed, 'queryStrategy') &&
            !Object.hasOwn(parsed, 'enableNodeForm') && !Object.hasOwn(parsed, 'enableIPLens'))) {
        throw new Error('E_ENGINE_CONFIG_JSON');
      }
      boundAtRead = resolved.bound;
      return { file, config: parsed };
    },
    async saveEngineConfig(active, configFileName, expectedFile, content) {
      await resolveEngineFile(active, configFileName, true);
      if (!expectedFile || expectedFile.name !== configFileName) throw new Error('E_ONLINE_CONFLICT');
      if (typeof content !== 'string' || byteSize(content) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
      let parsed;
      try { parsed = JSON.parse(content); }
      catch { throw new Error('E_ENGINE_CONFIG_JSON'); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('E_ENGINE_CONFIG_JSON');
      const flatKeys = [
        ...Object.keys(parsed),
        ...(parsed.nodeform && typeof parsed.nodeform === 'object' ? Object.keys(parsed.nodeform) : []),
        ...(parsed.iplens && typeof parsed.iplens === 'object' ? Object.keys(parsed.iplens) : []),
      ];
      if (flatKeys.some(k => /(?:_key|_token|_secret|license|password|secretsfile|^providers$|^apiKey$)/i.test(k))) {
        throw new Error('E_ENGINE_CONFIG_SECRET_FORBIDDEN');
      }
      await verifyBinding(active);
      const currentFile = await rawFile(configFileName, '核对引擎配置');
      if (JSON.stringify(currentFile) !== JSON.stringify(expectedFile)) {
        throw new Error('E_ONLINE_CONFLICT');
      }
      let patchReturned = false;
      try {
        await request('file', configFileName, JSON.stringify({ content }));
        patchReturned = true;
        const verified = await rawFile(configFileName, '回读引擎配置');
        const wanted = { ...currentFile, content };
        if (JSON.stringify(verified) !== JSON.stringify(wanted)) throw new Error('E_ONLINE_READBACK');
        await verifyBinding(active);
        await resolveEngineFile(active, configFileName, true);
        return verified;
      } catch (error) {
        if (!patchReturned && error.message === 'E_ONLINE_HTTP_413') throw error;
        throw new Error('E_ONLINE_READBACK', { cause: error });
      }
    },
  };
  // Acquire before the baseline read so a waiting tab or client sees the earlier write.
  const lockName = `proxyflow:save:${base.href}:${outputFile}`;
  for (const method of ['save', 'updatePair', 'resumePair']) {
    const write = workspace[method];
    workspace[method] = (...args) => runWithSaveLock(lockName, () => write(...args));
  }
  return workspace;
}
