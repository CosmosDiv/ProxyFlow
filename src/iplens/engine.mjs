// IPLens Sub-Store & Testable Runtime Engine
// Combines Exempt-First Protection, Stable Path Identity, Layered Caching, Dual-Stack EIP + Dead Recheck,
// Multi-Source API15/Web3 Adapters, P1/P2 Evidence Aggregation, Verdict Policy, GeoIP Consensus & Ref Sync.
import { isNotice } from '../quality.mjs';
import { describePaths, qualityInputs } from '../quality-path.mjs';
import { isIPLensManagedTag } from '../nodeform/dictionaries.mjs';
import { parseV2Name } from '../nodeform/parser.mjs';
import {
  EIP_ENDPOINTS,
  classifyTransportError,
  createSecretScrubber,
  createSubStoreTransport,
  extractPlainIp,
  fetchChannelJson,
  httpCircuitReason,
  selectActiveChannels,
} from './adapters.mjs';
import { aggregateEvidenceProfile } from './aggregate.mjs';
import { EVIDENCE_STALE_GRACE_HOURS, createLayeredCache } from './cache.mjs';
import { IPLENS_CONTRACT } from './contract.mjs';
import { buildEvidenceProfile, canonicalIP, parseProviderResponse } from './parser.mjs';
import { evaluateProfileVerdict, exemptSubscription } from './policy.mjs';
import { CHANNEL_QUOTA_PROFILES, IPLENS_VERSION, RISK_MODEL, parseIPLensConfig } from './schema.mjs';

const DEAD_ENV_MIN_LIVE = 8;
const DEAD_ENV_HEALTHY_RATE = 0.75;
const DEAD_CONTROL_COUNT = 3;
const DEAD_CONTROL_MIN = 2;
const DEAD_MIN_ENDPOINTS = 3;
const DEAD_TRANSPORT_REASONS = new Set(['Timeout', 'Connect']);
const DEFAULT_META_BATCH_SIZE = 50;
const DEFAULT_SOURCE_CIRCUIT_MIN_NODES = 12;
const DEFAULT_SOURCE_CIRCUIT_SAMPLE_SIZE = 12;
const DEFAULT_SOURCE_UNREACHABLE_FAIL_MINUTES = 360;

function selectStridedSampleIndices(length, sampleCount) {
  const count = Math.min(length, Math.max(1, sampleCount));
  const picked = new Set();
  for (let k = 0; k < count; k++) {
    picked.add(Math.floor((k * length) / count));
  }
  for (let i = 0; picked.size < count && i < length; i++) picked.add(i);
  return picked;
}

function normalizeProbeErrorReason(rawReason) {
  const r = String(rawReason || '').trim();
  if (!r) return undefined;
  if (r === 'Timeout' || r === 'SourceUnreachable') return 'timeout';
  if (r === 'Connect') return 'connect';
  if (r === 'TLS') return 'tls';
  if (r === 'DNS') return 'dns';
  if (/^HTTP\d+$/i.test(r)) return 'http';
  if (r === 'InvalidBody' || r === 'WrongFamily') return 'invalid_response';
  return 'probe_failed';
}
const CIRCUIT_BREAKING_CODES = new Set(['RATE_LIMIT', 'DAILY_QUOTA_EXCEEDED', 'CREDITS_EXHAUSTED', 'INVALID_KEY']);
// Transient quota/rate-limit/cooldown blocks eligible for bounded historical cache fallback.
// INVALID_KEY and IP_MISMATCH are deliberately excluded so real auth or routing faults are never masked.
const QUOTA_FALLBACK_CODES = new Set([
  'DAILY_SOFT_CAP',
  'DAILY_QUOTA_EXCEEDED',
  'RATE_LIMIT',
  'CREDITS_EXHAUSTED',
  'CIRCUIT_OPEN',
  'QUOTA_READ_FAILED',
]);

async function runConcurrent(tasks, concurrency) {
  let cursor = 0;
  const count = Math.max(1, Math.min(concurrency, tasks.length || 1));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= tasks.length) return;
        await tasks[idx]();
      }
    })
  );
}

function requestSlots(available) {
  const waiting = [];
  return async task => {
    if (available) available--;
    else await new Promise(resolve => waiting.push(resolve));
    try {
      return await task();
    } finally {
      if (waiting.length) waiting.shift()();
      else available++;
    }
  };
}

function isTransportDeadEvidence(details) {
  const rows = (Array.isArray(details) ? details : []).filter(d => d?.source);
  const distinct = new Set(rows.map(d => String(d.source)));
  if (distinct.size < DEAD_MIN_ENDPOINTS) return false;
  if (rows.some(d => d?.ok)) return false;
  return rows.every(d => DEAD_TRANSPORT_REASONS.has(String(d?.reason || '')));
}

async function probeExitBatch(transport, localProxy, family, endpoints, timeoutMs) {
  const results = await Promise.all(
    endpoints.map(async ([source, url]) => {
      try {
        const r = await transport({
          method: 'GET',
          url,
          proxy: localProxy,
          headers: { Accept: 'text/plain,application/json,*/*', 'User-Agent': 'curl/8.5.0' },
          timeoutMs,
        });
        const status = Number(r?.status ?? r?.statusCode ?? 0);
        if (status >= 400) return { ok: false, ip: '', reason: `HTTP${status}`, source };
        const ip = extractPlainIp(r?.body);
        const valid = ip && (family === 6 ? ip.includes(':') : !ip.includes(':'));
        if (valid) return { ok: true, ip, reason: '', source };
        return { ok: false, ip: '', reason: ip ? 'WrongFamily' : 'InvalidBody', source };
      } catch (err) {
        return { ok: false, ip: '', reason: classifyTransportError(err), source };
      }
    })
  );
  const hit = results.find(r => r.ok);
  const details = results.map(r => ({ source: r.source, ok: r.ok, reason: r.reason }));
  if (hit) return { ...hit, details };
  const reason = results.find(r => DEAD_TRANSPORT_REASONS.has(r.reason))?.reason || results[0]?.reason || 'ProbeFail';
  return { ok: false, ip: '', reason, source: results.map(r => r.source).join('+'), details };
}

async function probeExitFamily(transport, localProxy, family, fastTimeout, recoveryTimeout) {
  const set = EIP_ENDPOINTS[family];
  if (!set) return { ok: false, ip: '', reason: 'BadFamily', source: '', details: [] };
  const fast = await probeExitBatch(transport, localProxy, family, set.fast, fastTimeout);
  if (fast.ok) return fast;

  let details = [...fast.details];
  let last = fast;
  for (const list of [set.recovery, set.recoveryHttps]) {
    if (!list?.length) continue;
    const r = await probeExitBatch(transport, localProxy, family, list, recoveryTimeout);
    details = [...details, ...r.details];
    if (r.ok) return { ...r, details };
    last = { ...r, details };
  }
  return last;
}

function selectPrimaryIp(item, familyMode, primaryPreference) {
  if (familyMode.want4 && familyMode.want6) {
    if (primaryPreference === 6) {
      if (item.eip6) return { ip: item.eip6, family: 6 };
      if (item.eip4) return { ip: item.eip4, family: 4 };
    } else {
      if (item.eip4) return { ip: item.eip4, family: 4 };
      if (item.eip6) return { ip: item.eip6, family: 6 };
    }
  } else if (familyMode.want4 && item.eip4) {
    return { ip: item.eip4, family: 4 };
  } else if (familyMode.want6 && item.eip6) {
    return { ip: item.eip6, family: 6 };
  }
  return { ip: '', family: 0 };
}

function applyTagsToAnyName(name, newTags, newRegion = null) {
  const parsed = parseV2Name(name);
  if (parsed) {
    const kept = parsed.displayTags.filter(t => !isIPLensManagedTag(t));
    const tags = [...newTags.filter(Boolean), ...kept];
    const region = newRegion || parsed.displayRegion;
    const hasFlagPrefix = /^([\u{1F1E6}-\u{1F1FF}]{2}|🌐|🌍)\s+/u.exec(String(name || '').trim());
    const prefix = hasFlagPrefix ? `${hasFlagPrefix[1]} ` : '';
    return `${prefix}${region} @${parsed.source}${tags.length ? ` ${tags.join('·')}` : ''}｜${parsed.tail}`;
  }
  // Format-neutral fallback when IPLens runs standalone without V2.1.6 naming:
  // replace any prior `[Trust|Normal|Risk|Unrated ...]` suffix cleanly.
  const base = String(name || '').replace(/\s*\[(?:Trust|Normal|Risk|Unrated)(?:\s*·\s*(?:ISPIP|HostIP|UnkIP))?(?:\s*·\s*Geo-[A-Z]{2}-\d+of\d+)?\]\s*$/i, '').trim();
  const cleanTags = newTags.filter(t => t && t !== 'UnkIP');
  return cleanTags.length ? `${base} [${cleanTags.join(' · ')}]` : base;
}

function applyV2TagsToName(name, newTags, newRegion = null) {
  return applyTagsToAnyName(name, newTags, newRegion);
}

function replaceV2Region(name, newRegion) {
  const parsed = parseV2Name(name);
  if (!parsed || !newRegion) return name;
  const hasFlagPrefix = /^([\u{1F1E6}-\u{1F1FF}]{2}|🌐|🌍)\s+/u.exec(String(name || '').trim());
  const prefix = hasFlagPrefix ? `${hasFlagPrefix[1]} ` : '';
  const tags = parsed.displayTags;
  return `${prefix}${newRegion} @${parsed.source}${tags.length ? ` ${tags.join('·')}` : ''}｜${parsed.tail}`;
}

function synchronizeReferences(inputProxies, outputProxies, keptProxies) {
  const origCounts = new Map();
  for (const p of inputProxies) origCounts.set(p.name, (origCounts.get(p.name) || 0) + 1);
  const finalCounts = new Map();
  for (const p of keptProxies) finalCounts.set(p.name, (finalCounts.get(p.name) || 0) + 1);

  const indexMap = new Map(outputProxies.map((p, idx) => [p, idx]));
  const renameMap = new Map();
  for (const p of keptProxies) {
    const idx = indexMap.get(p);
    const oldName = String(inputProxies[idx]?.name || '');
    const newName = String(p.name || '');
    if (oldName && newName && oldName !== newName && origCounts.get(oldName) === 1 && finalCounts.get(newName) === 1) {
      renameMap.set(oldName, newName);
    }
  }
  if (!renameMap.size) return 0;
  let rewritten = 0;
  for (const p of keptProxies) {
    for (const field of ['underlying-proxy', 'dialer-proxy', 'detour', 'prev_hop']) {
      if (typeof p[field] === 'string' && renameMap.has(p[field])) {
        p[field] = renameMap.get(p[field]);
        rewritten++;
      }
    }
    if (typeof p.chain === 'string' && renameMap.has(p.chain)) {
      p.chain = renameMap.get(p.chain);
      rewritten++;
    } else if (Array.isArray(p.chain)) {
      p.chain = p.chain.map(v => (typeof v === 'string' && renameMap.has(v) ? (rewritten++, renameMap.get(v)) : v));
    }
  }
  return rewritten;
}

function createSubStoreMetaController($, httpMeta) {
  const api = `${httpMeta.protocol}://${httpMeta.host}:${httpMeta.port}`;
  return {
    async start(nodes) {
      if (!nodes.length) throw new Error('HTTP META start called with empty nodes');
      const totalTimeout = httpMeta.startDelayMs + nodes.length * httpMeta.perProxyTimeoutMs;
      const res = await $.http.post({
        url: `${api}/start`,
        headers: { 'Content-Type': 'application/json', Authorization: httpMeta.authorization },
        body: JSON.stringify({ proxies: nodes, timeout: totalTimeout }),
        timeout: 30000,
      });
      const body = JSON.parse(String(res?.body || '{}'));
      if (!body?.pid || !Array.isArray(body?.ports) || body.ports.length !== nodes.length) {
        throw new Error('HTTP META start invalid');
      }
      if (httpMeta.startDelayMs && typeof $.wait === 'function') await $.wait(httpMeta.startDelayMs);
      return {
        pid: body.pid,
        proxies: body.ports.map(port => `http://${httpMeta.host}:${Number(port)}`),
      };
    },
    async stop(session) {
      if (!session?.pid) return;
      try {
        await $.http.post({
          url: `${api}/stop`,
          headers: { 'Content-Type': 'application/json', Authorization: httpMeta.authorization },
          body: JSON.stringify({ pid: [session.pid] }),
          timeout: 5000,
        });
      } catch {}
    },
  };
}

export async function runIPLens(proxies = [], runtime = {}) {
  const list = Array.isArray(proxies) ? proxies : [];
  const config = parseIPLensConfig(runtime.args || runtime.config || {});
  const now = typeof runtime.now === 'function' ? runtime.now : (() => Date.now());
  const contract = runtime.contract || IPLENS_CONTRACT;
  const startedAt = now();

  const log = typeof runtime.log === 'function'
    ? runtime.log
    : (level, msg) => {
      if (!config.logEnabled) return;
      const line = `[IPLens] ${msg}`;
      if (runtime.$ && typeof runtime.$[level] === 'function') runtime.$[level](line);
    };
  const reportProgress = typeof runtime.onProgress === 'function' ? runtime.onProgress : () => {};
  const PROGRESS_LOG_INTERVAL_MS = 20_000;
  const PROGRESS_LOG_MIN_ELAPSED_MS = 15_000;
  let lastProgressLogAt = 0;
  const emitProgressLog = (stage, detail, force = false) => {
    const t = now();
    const elapsedMs = t - startedAt;
    if (elapsedMs < PROGRESS_LOG_MIN_ELAPSED_MS) return;
    if (!force && (t - lastProgressLogAt) < PROGRESS_LOG_INTERVAL_MS) return;
    lastProgressLogAt = t;
    log('info', `PROGRESS | stage=${stage} ${detail} elapsed=${Math.round(elapsedMs / 1000)}s`);
  };

  const cache = createLayeredCache(runtime.cache, {
    // Reinstalling clears node evidence without resetting the provider's daily limit.
    scope: /^[a-f0-9-]{36}$/i.test(runtime.args?.snapshotId) ? config.scope + ':' + runtime.args.snapshotId : config.scope,
    quotaScope: config.scope,
    now,
    eipSuccessMinutes: config.eipSuccessMinutes,
    eipFailMinutes: config.eipFailMinutes,
    riskTtlHours: config.riskTtlHours,
    staticTtlHours: config.staticTtlHours,
    providerFailHours: config.providerFailHours,
    dailyQuotaGuard: config.dailyQuotaGuard,
  });

  const transport = runtime.transport || (runtime.$ ? createSubStoreTransport(runtime.$) : null);
  // One fast probe batch per active route. IPv6 and recovery share this
  // ceiling with IPv4. Queueing happens before the HTTP timeout starts.
  const exitSlot = requestSlots(config.exitConcurrency * EIP_ENDPOINTS[4].fast.length);
  const exitTransport = req => exitSlot(() => transport(req));
  const metaController = runtime.metaController || (runtime.$ ? createSubStoreMetaController(runtime.$, config.httpMeta) : null);
  const metaBatchSize = Math.max(1, Number.isInteger(runtime.metaBatchSize) ? runtime.metaBatchSize : DEFAULT_META_BATCH_SIZE);
  const sourceCircuitMinNodes = Math.max(2, Number.isInteger(runtime.sourceCircuitMinNodes) ? runtime.sourceCircuitMinNodes : DEFAULT_SOURCE_CIRCUIT_MIN_NODES);
  const sourceCircuitSampleSize = Math.max(2, Number.isInteger(runtime.sourceCircuitSampleSize) ? runtime.sourceCircuitSampleSize : DEFAULT_SOURCE_CIRCUIT_SAMPLE_SIZE);
  const sourceUnreachableFailMinutes = Math.max(
    config.eipFailMinutes,
    Number.isInteger(runtime.sourceUnreachableFailMinutes) ? runtime.sourceUnreachableFailMinutes : DEFAULT_SOURCE_UNREACHABLE_FAIL_MINUTES,
  );
  const produce = runtime.produce || ((arr) => arr);
  const scrubber = createSecretScrubber(config.providers);

  // Step 1: Resolve stable physical identities and hop-by-hop paths
  const inputs = await qualityInputs(list, produce);
  const ids = inputs.map(x => x.id);
  const nativeNodes = inputs.map(x => x.native);
  const paths = await Promise.all(describePaths(nativeNodes, ids));

  // Step 2: Exempt-First Protection Gate (BEFORE cache, HTTP-META, or ANY network access!)
  // Same-fingerprint protection: if ANY entry matches exemption (by source, ID, or keyword),
  // protect its stable connection fingerprint across the entire batch + any chain containing it!
  const exemptSources = new Set(config.exemptSources);
  const exemptIds = new Set(config.exemptIds);
  const directExemptSet = new Set();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const id = ids[i];
    const source = String(p?._subName || p?.sourceId || '');
    const name = String(p?.name || '');
    const hit = exemptSubscription(p) || exemptSources.has(source)
      || (id && exemptIds.has(id))
      || config.exemptNameKeywords.some(kw => kw && name.toLowerCase().includes(kw.toLowerCase()));
    if (hit) {
      directExemptSet.add(i);
      if (id) exemptIds.add(id);
    }
  }
  // Propagate by verified physical fingerprint (never by name!) so duplicate copies across subscriptions stay protected.
  for (let i = 0; i < list.length; i++) {
    if (ids[i] && exemptIds.has(ids[i])) directExemptSet.add(i);
  }

  const output = list.map(p => ({ ...p }));
  const items = [];
  const summary = {
    input: list.length,
    output: 0,
    exempt: 0,
    chainBypass: 0,
    unsupported: 0,
    probedRoutes: 0,
    eipOk: 0,
    eipFailed: 0,
    sourceCircuitSkipped: 0,
    sourceCircuitTripped: [],
    uniqueExitIps: 0,
    providerRequests: 0,
    trust: 0,
    normal: 0,
    risk: 0,
    unrated: 0,
    ispip: 0,
    hostip: 0,
    unkip: 0,
    deadConfirmed: 0,
    deadRecovered: 0,
    geoCorrected: 0,
    geoWouldCorrect: 0,
    removedRisk: 0,
    removedDead: 0,
    cacheStats: cache.stats,
    durationMs: 0,
  };

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const priorPw = (p?._pw && typeof p._pw === 'object' && !Array.isArray(p._pw)) ? p._pw : {};
    const priorRejected = priorPw.accepted === false;
    const path = paths[i];
    const isChain = path?.kind === 'chain' || /@Chain-/i.test(String(p?.name || ''));
    const hopExempt = path ? path.indices.some(hopIdx => directExemptSet.has(hopIdx)) : directExemptSet.has(i);

    if (hopExempt) {
      summary.exempt++;
      output[i]._pw = {
        ...priorPw,
        schemaVersion: 1,
        provider: 'iplens',
        simulated: false,
        status: 'exempt',
        ...(ids[i] ? { identity: { version: 'native-sha256-v1', nodeId: ids[i], pathId: path?.id || null } } : {}),
        ...(priorRejected ? { accepted: false } : {}),
        iplens: {
          version: IPLENS_VERSION,
          grade: 'exempt',
          qualityVerdict: 'Exempt',
          networkIdentity: 'UnkIP',
          policyAction: priorRejected ? 'keep_rejected' : 'exempt',
        },
        stages: {
          ...(priorPw.stages && typeof priorPw.stages === 'object' ? priorPw.stages : {}),
          iplens: { version: IPLENS_VERSION, strategy: config.queryStrategy, riskPolicyMode: config.riskPolicyMode, exempt: true },
        },
      };
      continue;
    }

    if (runtime.combined && isNotice(priorPw.display?.originalName ?? p.name)) {
      output[i]._pw = { ...priorPw, schemaVersion: 1, status: 'unknown' };
      continue;
    }

    if (isChain && !config.detectChain) {
      summary.chainBypass++;
      continue;
    }

    if (!ids[i] || !path) {
      summary.unsupported++;
      output[i]._pw = {
        ...priorPw,
        schemaVersion: 1,
        provider: 'iplens',
        simulated: false,
        status: 'unknown',
        ...(priorRejected ? { accepted: false } : {}),
      };
      if (config.writeNameTags && config.stage !== 'EIP') {
        output[i].name = applyV2TagsToName(output[i].name, ['Unrated', 'UnkIP']);
      }
      continue;
    }

    items.push({
      index: i,
      proxy: p,
      native: nativeNodes[i],
      originalName: String(p?.name || ''),
      nodeId: ids[i],
      path,
      routeKey: `${ids[i]}:${path.id}`,
      isChain,
      priorPw,
      priorRejected,
      localProxy: '',
      eip4: '',
      eip6: '',
      eip4Reason: '',
      eip6Reason: '',
      eip4Details: [],
      eip6Details: [],
      eip4Live: false,
      eip4ExpiresAt: 0,
      eip6ExpiresAt: 0,
      eipCheckedAt: 0,
      eip6CheckedAt: 0,
      primaryIp: '',
      primaryFamily: 0,
      deadState: '',
      verdict: null,
    });
  }

  const activeChannels = selectActiveChannels(contract, config);
  const autoFamily = config.addressFamily === 'Auto';
  const canProbe = config.stage !== 'Provider' && config.stage !== 'Reevaluate' && Boolean(transport && metaController);
  const needsIPv6Now = item => config.family.want6 &&
    (!autoFamily || (!item.eip4 && (!canProbe || Boolean(item.eip4Reason))));
  const sessions = [];
  const riskIndices = new Set();
  const deadIndices = new Set();
  const geoProposals = new Map();

  const refreshTargets = new Set(config.refreshTargetNodeIds || []);
  const targetedOnly = refreshTargets.size > 0 && !config.forceEipRefresh && !config.forceProviderRefresh;
  const targeted = item => refreshTargets.has(item.path.kind === 'chain' ? 'n1-' + item.path.id : item.nodeId);
  const forceEipFor = item => config.forceEipRefresh || targeted(item);
  const forceProviderForItem = item => config.forceProviderRefresh || targeted(item);
  const allowStaleForItem = item => targetedOnly && !targeted(item);

  try {
    // Step 3: EIP Cache Lookup + Deduplicated Live Probe
    function readIPv6(item) {
      const hit6 = cache.readEipFamily(item.nodeId, item.path.id, 6, forceEipFor(item), allowStaleForItem(item));
      if (!hit6.hit) return cache.recordMiss('eip');
      item.eip6 = hit6.ip;
      item.eip6Reason = hit6.reason;
      item.eip6ExpiresAt = hit6.expiresAt;
      item.eip6CheckedAt = hit6.checkedAt;
      item.eip6Stale = Boolean(hit6.stale);
    }

    for (const item of items) {
      if (config.family.want4) {
        const hit4 = cache.readEipFamily(item.nodeId, item.path.id, 4, forceEipFor(item), allowStaleForItem(item));
        if (hit4.hit) {
          item.eip4 = hit4.ip;
          item.eip4Reason = hit4.reason;
          if (hit4.deadConfirmed && DEAD_TRANSPORT_REASONS.has(hit4.reason) && config.deadRecheck) item.deadState = 'confirmed';
          item.eip4ExpiresAt = hit4.expiresAt;
          item.eipCheckedAt = hit4.checkedAt;
          item.eip4Stale = Boolean(hit4.stale);
        } else if (!allowStaleForItem(item)) {
          cache.recordMiss('eip');
        }
      }
      // Delay the fallback lookup until IPv4 fails, so an unused IPv6 slot counts as neither hit nor miss.
      if (needsIPv6Now(item)) readIPv6(item);
    }

    if (canProbe) {
      const probeGroupsMap = new Map();
      for (const item of items) {
        if (allowStaleForItem(item)) continue;
        const need4 = config.family.want4 && !item.eip4 && !item.eip4Reason;
        const need6 = needsIPv6Now(item) && !item.eip6 && !item.eip6Reason;
        if (!need4 && !need6) continue;
        const existing = probeGroupsMap.get(item.routeKey);
        if (existing) {
          existing.members.push(item);
          existing.need4 ||= need4;
          existing.need6 ||= need6;
        } else {
          probeGroupsMap.set(item.routeKey, { rep: item, members: [item], need4, need6 });
        }
      }

      const probeGroups = [...probeGroupsMap.values()];
      const sourceCircuitTrippedMap = new Map();
      if (probeGroups.length) {
        let eipDone = 0;
        let eipOk = 0;
        let eipFail = 0;
        let actualProbedRoutes = 0;
        reportProgress({ phase: 'eip', done: 0, total: probeGroups.length });

        const runEipBatch = async (batch, keepSession) => {
          const session = await metaController.start(batch.map(g => g.rep.native));
          if (keepSession) sessions.push(session);
          try {
            for (let i = 0; i < batch.length; i++) {
              batch[i].rep.localProxy = session.proxies[i];
            }
            const tasks = batch.map(group => async () => {
              const rep = group.rep;
              await cache.coalesce(`eip:${rep.routeKey}`, 'eip', async () => {
                actualProbedRoutes++;
                const probe = async family => ({
                  family,
                  res: await probeExitFamily(exitTransport, rep.localProxy, family, config.exitTimeoutMs, config.exitRecoveryTimeoutMs),
                });
                const jobs = [];
                if (group.need4) jobs.push(probe(4));
                if (group.need6 && !(autoFamily && group.need4)) jobs.push(probe(6));
                const results = await Promise.all(jobs);
                if (autoFamily && group.need4 && !results[0].res.ok) {
                  group.members.forEach(readIPv6);
                  if (!rep.eip6 && !rep.eip6Reason) results.push(await probe(6));
                }
                const checkedAt = now();
                cache.writeEipResults(rep.nodeId, rep.path.id, results, checkedAt);
                const anyOk = results.some(r => r.res.ok);
                group._probeOk = anyOk;
                group._probeTransportFail = !anyOk && results.every(r => !r.res.ok && DEAD_TRANSPORT_REASONS.has(String(r.res.reason || '')));
                eipDone++;
                if (anyOk) eipOk++;
                else eipFail++;
                reportProgress({ phase: 'eip', done: eipDone, total: probeGroups.length });
                emitProgressLog('eip', `${eipDone}/${probeGroups.length} ok=${eipOk} fail=${eipFail}`);
                for (const { family, res } of results) {
                  const exp = checkedAt + (res.ok ? config.eipSuccessMinutes : config.eipFailMinutes) * 60 * 1000;
                  for (const m of group.members) {
                    if (family === 6) {
                      m.eip6 = res.ok ? res.ip : '';
                      m.eip6Reason = res.ok ? '' : res.reason;
                      m.eip6Details = res.details || [];
                      m.eip6ExpiresAt = exp;
                      m.eip6CheckedAt = checkedAt;
                    } else {
                      m.eip4 = res.ok ? res.ip : '';
                      m.eip4Reason = res.ok ? '' : res.reason;
                      m.eip4Details = res.details || [];
                      m.eip4Live = true;
                      m.eip4ExpiresAt = exp;
                      m.eipCheckedAt = checkedAt;
                    }
                  }
                }
              });
            });
            await runConcurrent(tasks, config.exitConcurrency);
          } finally {
            if (!keepSession) {
              for (const g of batch) g.rep.localProxy = '';
              await metaController.stop(session);
            }
          }
        };

        const runChunkedEip = async (groups, allowKeepSession) => {
          if (!groups.length) return;
          if (allowKeepSession && groups.length <= metaBatchSize) {
            await runEipBatch(groups, true);
          } else {
            // Bounded HTTP-META batching for large subscriptions (e.g. 200+ nodes):
            // caps peak listener ports & memory without increasing network concurrency.
            for (let start = 0; start < groups.length; start += metaBatchSize) {
              await runEipBatch(groups.slice(start, start + metaBatchSize), false);
            }
          }
        };

        // Partition large sources into strided cross-region Phase 1 samples + deferred Phase 2
        // so a 100% transport-unreachable source (e.g. mainland-only entry from overseas host)
        // trips a source-level circuit breaker in ~35s instead of burning 20 minutes across 200+ nodes.
        const bySource = new Map();
        for (const g of probeGroups) {
          const src = String(g.rep.proxy?._subName || g.rep.proxy?.sourceId || '').trim();
          if (!bySource.has(src)) bySource.set(src, []);
          bySource.get(src).push(g);
        }
        const phase1 = [];
        const phase1BySource = new Map();
        const deferredBySource = new Map();
        for (const [src, listForSrc] of bySource.entries()) {
          if (!targetedOnly && src && listForSrc.length >= sourceCircuitMinNodes && listForSrc.length > sourceCircuitSampleSize) {
            const sampleSet = selectStridedSampleIndices(listForSrc.length, sourceCircuitSampleSize);
            const sampled = [];
            const deferred = [];
            for (let idx = 0; idx < listForSrc.length; idx++) {
              if (sampleSet.has(idx)) sampled.push(listForSrc[idx]);
              else deferred.push(listForSrc[idx]);
            }
            phase1.push(...sampled);
            phase1BySource.set(src, sampled);
            deferredBySource.set(src, deferred);
          } else {
            phase1.push(...listForSrc);
            phase1BySource.set(src, listForSrc);
          }
        }

        const hasDeferred = deferredBySource.size > 0;
        await runChunkedEip(phase1, !hasDeferred && probeGroups.length <= metaBatchSize);

        const phase2 = [];
        if (hasDeferred) {
          const anyPhase1Ok = phase1.some(g => g._probeOk);
          const otherSourcesPresent = bySource.size > deferredBySource.size || [...deferredBySource.keys()].length > 1;
          const hostLooksOffline = otherSourcesPresent && !anyPhase1Ok;
          for (const [src, deferred] of deferredBySource.entries()) {
            const sampled = phase1BySource.get(src) || [];
            const sampleOk = sampled.filter(g => g._probeOk).length;
            const sampleTransportFail = sampled.filter(g => g._probeTransportFail).length;
            const tripped = sampled.length >= sourceCircuitSampleSize && sampleOk === 0 && sampleTransportFail === sampled.length;
            if (!tripped) {
              phase2.push(...deferred);
              continue;
            }
            const failTtlMin = hostLooksOffline ? config.eipFailMinutes : sourceUnreachableFailMinutes;
            const checkedAt = now();
            const exp = checkedAt + failTtlMin * 60 * 1000;
            sourceCircuitTrippedMap.set(src, { sampled: sampled.length, skipped: deferred.length, failTtlMinutes: failTtlMin });
            summary.sourceCircuitSkipped += deferred.length;
            summary.sourceCircuitTripped.push({ source: src, sampled: sampled.length, skipped: deferred.length });
            // Extend backoff TTL on the sampled timeout nodes of the same tripped source too
            if (failTtlMin > config.eipFailMinutes) {
              for (const g of sampled) {
                const rep = g.rep;
                const updateEntries = [];
                if (g.need4) updateEntries.push({ family: 4, res: { ok: false, ip: '', reason: rep.eip4Reason || 'Timeout', source: 'source-circuit', failTtlMinutes: failTtlMin } });
                if (g.need6 && !rep.eip6) updateEntries.push({ family: 6, res: { ok: false, ip: '', reason: rep.eip6Reason || 'Timeout', source: 'source-circuit', failTtlMinutes: failTtlMin } });
                if (updateEntries.length) cache.writeEipResults(rep.nodeId, rep.path.id, updateEntries, checkedAt);
                for (const m of g.members) {
                  if (g.need4) m.eip4ExpiresAt = exp;
                  if (g.need6 && !m.eip6) m.eip6ExpiresAt = exp;
                }
              }
            }
            // Mark deferred routes as SourceUnreachable (never fake clean/pass) with backoff fail cache
            for (const g of deferred) {
              const rep = g.rep;
              const failRes = { ok: false, ip: '', reason: 'SourceUnreachable', source: 'source-circuit', failTtlMinutes: failTtlMin };
              const entries = [];
              if (g.need4) entries.push({ family: 4, res: failRes });
              if (g.need6 && !(autoFamily && g.need4)) entries.push({ family: 6, res: failRes });
              if (entries.length) cache.writeEipResults(rep.nodeId, rep.path.id, entries, checkedAt);
              for (const m of g.members) {
                if (g.need4) {
                  m.eip4 = '';
                  m.eip4Reason = 'SourceUnreachable';
                  m.eip4Details = [];
                  m.eip4Live = false;
                  m.eip4ExpiresAt = exp;
                  m.eipCheckedAt = checkedAt;
                }
                if (g.need6 && !(autoFamily && g.need4)) {
                  m.eip6 = '';
                  m.eip6Reason = 'SourceUnreachable';
                  m.eip6Details = [];
                  m.eip6ExpiresAt = exp;
                  m.eip6CheckedAt = checkedAt;
                }
              }
              eipDone++;
              eipFail++;
            }
            log('info', `SOURCE_CIRCUIT | source=${src} sampled=${sampled.length} skipped=${deferred.length} backoffMin=${failTtlMin}`);
            reportProgress({ phase: 'source_circuit', source: src, sampled: sampled.length, skipped: deferred.length });
            reportProgress({ phase: 'eip', done: eipDone, total: probeGroups.length });
          }
          if (phase2.length) {
            await runChunkedEip(phase2, false);
          }
        }

        summary.probedRoutes = actualProbedRoutes;
        emitProgressLog('eip', `${eipDone}/${probeGroups.length} ok=${eipOk} fail=${eipFail} probed=${actualProbedRoutes} skipped=${summary.sourceCircuitSkipped} done`, true);
      }
      // Step 4 candidate cap per source-circuit-tripped source (handled below)
      items._sourceCircuitTripped = sourceCircuitTrippedMap;
    }

    for (const item of items) {
      const primary = selectPrimaryIp(item, config.family, config.primaryFamily);
      item.primaryIp = primary.ip;
      item.primaryFamily = primary.family;
      if (primary.family === 6 || !item.eipCheckedAt) item.eipCheckedAt = item.eip6CheckedAt;
      // A usable alternate family takes precedence over a cached IPv4 failure.
      if (item.deadState === 'confirmed') {
        if (primary.ip) item.deadState = '';
        else deadIndices.add(item.index);
      }
    }

    // Step 4: High-Confidence Dead Node Verification (Fresh META + Control Nodes)
    if (canProbe && config.family.want4 && config.deadRecheck) {
      const trippedSources = items._sourceCircuitTripped instanceof Map ? items._sourceCircuitTripped : new Map();
      const trippedRecheckCount = new Map();
      const candidateMap = new Map();
      for (const item of items) {
        if (!item.eip4Live || item.eip4 || item.primaryIp) continue;
        if (!isTransportDeadEvidence(item.eip4Details)) continue;
        const src = String(item.proxy?._subName || item.proxy?.sourceId || '').trim();
        if (src && trippedSources.has(src)) {
          // For an already source-circuit-tripped source, cap deadRecheck to 3 representatives
          // so we don't waste another full pass re-timing out every sampled node.
          if (!candidateMap.has(item.routeKey)) {
            const seenCount = trippedRecheckCount.get(src) || 0;
            if (seenCount >= 3) continue;
            trippedRecheckCount.set(src, seenCount + 1);
          }
        }
        item.deadState = 'candidate';
        const g = candidateMap.get(item.routeKey);
        if (g) g.members.push(item);
        else candidateMap.set(item.routeKey, { rep: item, members: [item] });
      }
      const candidates = [...candidateMap.values()];
      if (candidates.length) {
        const candKeys = new Set(candidates.map(c => c.rep.routeKey));
        const otherLive = [];
        const seen = new Set();
        for (const item of items) {
          if (seen.has(item.routeKey) || candKeys.has(item.routeKey) || !item.eip4Live) continue;
          seen.add(item.routeKey);
          otherLive.push(item);
        }
        const okOther = otherLive.filter(x => Boolean(x.eip4)).length;
        const envAllows = otherLive.length < DEAD_ENV_MIN_LIVE || (okOther / otherLive.length) >= DEAD_ENV_HEALTHY_RATE;
        const controls = items
          .filter(x => x.eip4 && !candKeys.has(x.routeKey))
          .filter((x, idx, arr) => arr.findIndex(y => y.routeKey === x.routeKey) === idx)
          .slice(0, DEAD_CONTROL_COUNT);

        if (envAllows && controls.length >= DEAD_CONTROL_MIN) {
          const firstCandCap = Math.max(1, metaBatchSize - controls.length);
          const firstCands = candidates.slice(0, firstCandCap);
          const restCands = candidates.slice(firstCandCap);
          const runCandidateRecheck = async (candBatch, proxyMap) => {
            await runConcurrent(candBatch.map(group => async () => {
              const rep = group.rep;
              const r = await probeExitFamily(exitTransport, proxyMap.get(rep.routeKey), 4, config.exitTimeoutMs, config.exitRecoveryTimeoutMs);
              const deadConfirmed = !r.ok && isTransportDeadEvidence(r.details);
              const checkedAt = now();
              const repSrc = String(rep.proxy?._subName || rep.proxy?.sourceId || '').trim();
              const trippedInfo = repSrc ? trippedSources.get(repSrc) : null;
              const failTtlMinutes = !r.ok && trippedInfo?.failTtlMinutes ? trippedInfo.failTtlMinutes : undefined;
              cache.writeEipFamily(rep.nodeId, rep.path.id, 4, { ...r, deadConfirmed, ...(failTtlMinutes ? { failTtlMinutes } : {}) }, checkedAt);
              for (const m of group.members) {
                m.eipCheckedAt = checkedAt;
                m.eip4ExpiresAt = checkedAt + (r.ok ? config.eipSuccessMinutes : (failTtlMinutes ?? config.eipFailMinutes)) * 60000;
              }
              if (r.ok) {
                summary.deadRecovered += group.members.length;
                for (const m of group.members) {
                  m.eip4 = r.ip;
                  m.eip4Reason = '';
                  m.deadState = 'recovered';
                  const p = selectPrimaryIp(m, config.family, config.primaryFamily);
                  m.primaryIp = p.ip;
                  m.primaryFamily = p.family;
                }
              } else if (deadConfirmed) {
                summary.deadConfirmed += group.members.length;
                for (const m of group.members) {
                  m.deadState = 'confirmed';
                  deadIndices.add(m.index);
                }
              }
            }), config.exitConcurrency);
          };

          const freshItems = [...controls, ...firstCands.map(c => c.rep)];
          let freshSession = null;
          let controlHealthy = false;
          try {
            freshSession = await metaController.start(freshItems.map(x => x.native));
            const proxyMap = new Map(freshItems.map((x, idx) => [x.routeKey, freshSession.proxies[idx]]));
            let ctrlPass = 0;
            await runConcurrent(controls.map(ctrl => async () => {
              const r = await probeExitFamily(exitTransport, proxyMap.get(ctrl.routeKey), 4, config.exitTimeoutMs, config.exitRecoveryTimeoutMs);
              if (r.ok) ctrlPass++;
            }), Math.min(config.exitConcurrency, controls.length));

            if (ctrlPass >= Math.min(DEAD_CONTROL_MIN, controls.length)) {
              controlHealthy = true;
              await runCandidateRecheck(firstCands, proxyMap);
            }
          } finally {
            if (freshSession) await metaController.stop(freshSession);
          }

          if (controlHealthy && restCands.length) {
            for (let start = 0; start < restCands.length; start += metaBatchSize) {
              const batch = restCands.slice(start, start + metaBatchSize);
              let batchSession = null;
              try {
                batchSession = await metaController.start(batch.map(c => c.rep.native));
                const batchProxyMap = new Map(batch.map((c, idx) => [c.rep.routeKey, batchSession.proxies[idx]]));
                await runCandidateRecheck(batch, batchProxyMap);
              } finally {
                if (batchSession) await metaController.stop(batchSession);
              }
            }
          }
        }
      }
    }

    if (config.stage === 'EIP') {
      const kept = (config.filterDead && config.admissionMode === 'drop')
        ? output.filter((_, idx) => !deadIndices.has(idx))
        : output;
      if (config.filterDead && config.admissionMode === 'mark') {
        for (const idx of deadIndices) {
          output[idx]._pw = { ...(output[idx]._pw || {}), schemaVersion: 1, status: 'failed', accepted: runtime.combined && list[idx]._pw?.accepted !== false, autoDead: Boolean(runtime.combined) };
        }
      }
      summary.output = kept.length;
      summary.removedDead = config.filterDead ? deadIndices.size : 0;
      summary.durationMs = now() - startedAt;
      return { proxies: kept, summary };
    }

    // Step 5: Multi-Source IP Evidence Query (Target-IP Shared + Self-Route Isolated)
    const uniqueIps = [...new Set(items.map(x => x.primaryIp).filter(Boolean))];
    summary.uniqueExitIps = uniqueIps.length;
    summary.eipOk = items.filter(x => Boolean(x.primaryIp)).length;
    summary.eipFailed = items.length - summary.eipOk;
    reportProgress({
      phase: 'eip_done',
      ok: summary.eipOk,
      failed: summary.eipFailed,
      uniqueIps: uniqueIps.length,
      cachedHits: (cache.stats.eipHit || 0) + (cache.stats.eipFailHit || 0),
      probedRoutes: summary.probedRoutes,
      skipped: summary.sourceCircuitSkipped,
    });

    // Pick one representative per unique IP (preferring one that already has a live localProxy)
    const repByIp = new Map();
    for (const item of items) {
      if (!item.primaryIp) continue;
      const cur = repByIp.get(item.primaryIp);
      if (!cur || (!cur.localProxy && item.localProxy)) repByIp.set(item.primaryIp, item);
    }

    // A self lookup belongs to a physical route and its verified exit, never just the IP.
    const selfChannels = activeChannels.filter(c => contract.providers[c]?.lookupMode === 'self');
    const selfRoutes = new Map();
    const skippedSelf = (item, ch, reason) => ({ source: ch, target: item.primaryIp, state: 'skipped', reason, evidence: [] });
    const tryQuotaFallback = (ch, lookupMode, ip, nodeId, pathId, reason) => {
      if (!QUOTA_FALLBACK_CODES.has(reason)) return null;
      const fb = cache.readQuotaFallbackEvidence(ch, lookupMode, ip, nodeId, pathId);
      if (!fb.hit) return null;
      return {
        ...fb.parsed,
        cached: true,
        quotaFallback: fb.stale ? 'stale_cache' : 'fresh_cache',
        fallbackReason: reason,
      };
    };
    if (selfChannels.length) {
      for (const item of items) {
        if (!item.primaryIp) continue;
        const key = item.routeKey + ':' + item.primaryIp;
        if (!selfRoutes.has(key)) selfRoutes.set(key, { item, evidence: [], pending: [] });
        item.selfEvidence = selfRoutes.get(key).evidence;
      }
    }
    const needSelfProxyRoutes = [];
    for (const entry of selfRoutes.values()) {
      const { item, evidence, pending } = entry;
      for (const ch of selfChannels) {
        if (ch === 'dbip_web' && item.primaryFamily === 6) {
          evidence.push(skippedSelf(item, ch, 'SELF_IPV6_SKIPPED'));
          continue;
        }
        const cached = cache.readEvidence(ch, 'self', item.primaryIp, item.nodeId, item.path.id, forceProviderForItem(item), allowStaleForItem(item));
        if (cached.hit) {
          evidence.push(cached.parsed);
          continue;
        }
        if (allowStaleForItem(item)) continue;
        cache.recordMiss('provider');
        if (config.stage === 'Reevaluate' || !transport) continue;
        const tripped = cache.isChannelTripped(ch);
        if (tripped) {
          cache.recordCircuitSkip();
          const fb = tryQuotaFallback(ch, 'self', item.primaryIp, item.nodeId, item.path.id, tripped);
          if (fb) evidence.push(fb);
        } else {
          const quota = item.localProxy ? { allowed: true } : cache.checkAndConsumeDailyQuota(ch, { checkOnly: true });
          if (quota.allowed) pending.push(ch);
          else {
            const reason = quota.reason || 'DAILY_SOFT_CAP';
            evidence.push(tryQuotaFallback(ch, 'self', item.primaryIp, item.nodeId, item.path.id, reason) || skippedSelf(item, ch, reason));
          }
        }
      }
      if (pending.length && !item.localProxy && metaController) needSelfProxyRoutes.push(entry);
    }

    // Query target-mode channels ONCE per unique canonical IP!
    // Under `queryStrategy === 'smart'`, run Stage 1 generous base channels first;
    // early-stop before Stage 2 scarce APIs once a conclusive Risk or Trust+Geo verdict is reached!
    const targetEvidenceByIp = new Map();
    const targetChannels = activeChannels.filter(c => contract.providers[c]?.lookupMode === 'target');
    const stage1Channels = config.queryStrategy === 'smart'
      ? targetChannels.filter(c => (CHANNEL_QUOTA_PROFILES[c]?.stage ?? 1) === 1)
      : targetChannels;
    const stage2Channels = config.queryStrategy === 'smart'
      ? targetChannels.filter(c => (CHANNEL_QUOTA_PROFILES[c]?.stage ?? 1) >= 2)
      : [];

    // Pace actual HTTP attempts (including fallback). A sleeping channel
    // does not occupy a network slot. Each IP still walks channels in order.
    const sleep = runtime.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    const tails = new Map();
    const nextStart = new Map();
    const providerSlot = requestSlots(config.dataConcurrency);
    const sendProviderRequest = async req => {
      summary.providerRequests++;
      const response = await transport(req);
      // Stop siblings before the adapter processes a second step or the slot is released.
      const reason = httpCircuitReason(Number(response?.status ?? response?.statusCode), req.channel, response?.body);
      if (reason) cache.tripChannel(req.channel, reason);
      return response;
    };
    const targetTransport = async req => {
      const ch = req.channel;
      const interval = CHANNEL_QUOTA_PROFILES[ch]?.minIntervalMs || 0;
      const dispatch = async () => {
        const wait = (nextStart.get(ch) || 0) - now();
        if (wait > 0 && !cache.isChannelTripped(ch)) await sleep(wait);
        return providerSlot(async () => {
          const tripped = cache.isChannelTripped(ch);
          if (tripped) cache.recordCircuitSkip();
          const quota = tripped ? null : cache.checkAndConsumeDailyQuota(ch);
          if (tripped || !quota.allowed) {
            throw Object.assign(new Error('CHANNEL_SKIPPED'), { safeCode: 'CHANNEL_SKIPPED', reason: tripped || quota.reason || 'DAILY_SOFT_CAP' });
          }
          if (interval) nextStart.set(ch, now() + interval);
          return sendProviderRequest(req);
        });
      };
      if (!interval && ch !== 'ipqs_api') return dispatch();
      const next = (tails.get(ch) || Promise.resolve()).then(dispatch);
      tails.set(ch, next.catch(() => {}));
      return next;
    };

    // Keep the initial pass narrow so the first IP reaches slow sources
    // promptly. In full mode the first paced source can occur in stage 1.
    const initialSlot = requestSlots(config.dataConcurrency);
    const paced = ch => CHANNEL_QUOTA_PROFILES[ch]?.minIntervalMs > 0;
    const firstPaced = stage1Channels.findIndex(paced);
    const initial = firstPaced < 0 ? stage1Channels : stage1Channels.slice(0, firstPaced);
    const remaining = stage1Channels.slice(initial.length);
    const forcedTargetIps = new Set(items.filter(it => it.primaryIp && targeted(it)).map(it => it.primaryIp));
    let intelDone = 0;
    if (uniqueIps.length) reportProgress({ phase: 'intel', done: 0, total: uniqueIps.length });
    const ipQueryTasks = uniqueIps.map(ip => async () => {
      const rep = repByIp.get(ip);
      const forceProviderForIp = config.forceProviderRefresh || forcedTargetIps.has(ip);
      const allowStaleIp = targetedOnly && !forcedTargetIps.has(ip);
      const budget = { used: 0, max: config.maxRequestsPerIp };
      const parsedList = [];

      const queryOneChannel = async ch => {
        const cached = cache.readEvidence(ch, 'target', ip, rep.nodeId, rep.path.id, forceProviderForIp, allowStaleIp);
        if (cached.hit) {
          parsedList.push(cached.parsed);
          return;
        }
        if (allowStaleIp) {
          parsedList.push({
            source: ch, target: ip, observedAt: null, http: null,
            transportStatus: 'CACHE_MISS', auth: 'UNVERIFIED', identity: 'UNVERIFIED',
            state: 'skipped', reason: 'CACHE_MISS', evidence: [], fieldChecks: [],
          });
          return;
        }
        cache.recordMiss('provider');

        if (config.stage === 'Reevaluate' || !transport) {
          parsedList.push({
            source: ch, target: ip, observedAt: null, http: null,
            transportStatus: 'CACHE_MISS', auth: 'UNVERIFIED', identity: 'UNVERIFIED',
            state: 'skipped', reason: 'CACHE_MISS', evidence: [], fieldChecks: [],
          });
          return;
        }

        const parsed = await cache.coalesce(`ev:${ch}:${ip}`, 'provider', async () => {
          try {
            const res = await fetchChannelJson({
              channelKey: ch,
              contract,
              ip,
              providersConfig: config.providers,
              transport: targetTransport,
              localProxy: rep.localProxy || '',
              allowDirectFallback: config.allowDirectFallback,
              timeoutMs: config.dataTimeoutMs,
              scrubber,
              budget,
            });
            const env = {
              source: ch,
              target: ip,
              observedAt: new Date(now()).toISOString(),
              http: res.http,
              transportStatus: ch === 'otx_api' ? 'DATA_AUTH_UNVERIFIED' : (contract.providers[ch].channel === 'api' ? 'DATA_OK' : 'PARTIAL_FIELDS'),
              auth: contract.providers[ch].channel === 'api' ? 'KEY_SENT_NOT_INDEPENDENTLY_VERIFIED' : 'WEB_ACCESS_UNVERIFIED',
              data: res.data,
            };
            const p = parseProviderResponse(contract, env);
            p.evidence = p.evidence.map(e => ({ ...e, value: scrubber.clean(e.value), rawValue: scrubber.clean(e.rawValue) }));
            p.fieldCount = p.fieldChecks.length;
            delete p.fieldChecks;
            cache.writeEvidence(ch, 'target', ip, rep.nodeId, rep.path.id, p);
            return p;
          } catch (err) {
            const code = err?.safeCode || classifyTransportError(err);
            // sendRaw reserves budget before dispatch. A cooldown or quota
            // skip never reached transport, so the next source may use it.
            if (code === 'CHANNEL_SKIPPED') budget.used--;
            if (code === 'CHANNEL_SKIPPED' || code === 'RUN_BUDGET_EXHAUSTED') {
              const reason = err.reason || code;
              const fb = tryQuotaFallback(ch, 'target', ip, rep.nodeId, rep.path.id, reason);
              if (fb) return fb;
              return { source: ch, target: ip, observedAt: null, http: null,
                transportStatus: reason, auth: 'UNVERIFIED', identity: 'UNVERIFIED',
                state: 'skipped', reason, evidence: [], fieldChecks: [] };
            }
            if (CIRCUIT_BREAKING_CODES.has(code)) cache.tripChannel(ch, code);
            const fb = tryQuotaFallback(ch, 'target', ip, rep.nodeId, rep.path.id, code);
            if (fb) return fb;
            const failed = {
              source: ch, target: ip, observedAt: new Date(now()).toISOString(),
              http: err?.http ?? null, transportStatus: code, auth: 'UNVERIFIED',
              identity: 'UNVERIFIED', state: 'rejected', reason: code, evidence: [], fieldChecks: [],
            };
            if (code !== 'CREDITS_EXHAUSTED') cache.writeEvidence(ch, 'target', ip, rep.nodeId, rep.path.id, failed);
            return failed;
          }
        });
        parsedList.push(parsed);
      };

      await initialSlot(async () => {
        for (const ch of initial) await queryOneChannel(ch);
      });
      for (const ch of remaining) await queryOneChannel(ch);

      // Waterfall Early-Stop Check:
      // 1. Always merge already-cached Stage 2 evidence for free (0 network requests, 0 quota cost).
      // 2. Skip uncached slow/scarce Stage 2 network calls (IPQS/Abstract/VT) once Stage 1 already reached a conclusive verdict!
      if (stage2Channels.length) {
        const uncachedStage2 = [];
        for (const ch of stage2Channels) {
          const cached = cache.readEvidence(ch, 'target', ip, rep.nodeId, rep.path.id, forceProviderForIp, allowStaleIp);
          if (cached.hit) parsedList.push(cached.parsed);
          else if (!allowStaleIp) uncachedStage2.push(ch);
        }

        if (uncachedStage2.length) {
          let shouldSkipStage2 = false;
          let needIpqs = false;
          if (parsedList.some(r => r.state === 'parsed')) {
            const midAgg = aggregateEvidenceProfile(buildEvidenceProfile(ip, parsedList, contract), contract, {
              asOf: now(),
              ttlHours: Math.max(1, config.staticTtlHours, config.riskTtlHours),
              staleGraceHours: EVIDENCE_STALE_GRACE_HOURS,
            });
            const midVerdict = evaluateProfileVerdict(midAgg, config, null);
            const geoSatisfied = config.geoMode === 'off' || Boolean(midVerdict.geoConsensus?.country);
            shouldSkipStage2 = midVerdict.grade === 'high_risk' || (midVerdict.grade === 'clean' && geoSatisfied);
            needIpqs = midVerdict.riskGroups === 1;
          }
          for (const ch of uncachedStage2) {
            if (shouldSkipStage2 || (ch === 'ipqs_api' && !needIpqs)) {
              cache.recordWaterfallSkip();
              parsedList.push({
                source: ch, target: ip, observedAt: null, http: null,
                transportStatus: 'WATERFALL_EARLY_STOP', auth: 'UNVERIFIED', identity: 'UNVERIFIED',
                state: 'skipped', reason: 'WATERFALL_EARLY_STOP', evidence: [], fieldChecks: [],
              });
            } else {
              await queryOneChannel(ch);
            }
          }
        }
      }

      // Cache-Only Free Merge (`auto` profile): reuse already-cached valid target API evidence
      // even when credentials are not mounted in this run (0 network requests, 0 quota cost).
      if (config.channelProfile === 'auto' && !forceProviderForIp) {
        const queriedSet = new Set(targetChannels);
        for (const [ch, spec] of Object.entries(contract.providers)) {
          if (queriedSet.has(ch) || spec.automation !== 'automated' || spec.lookupMode !== 'target') continue;
          const cached = cache.readEvidence(ch, 'target', ip, rep.nodeId, rep.path.id, false, allowStaleIp);
          if (cached.hit && cached.parsed?.state === 'parsed') {
            parsedList.push(cached.parsed);
          }
        }
      }

      targetEvidenceByIp.set(ip, parsedList);
      intelDone++;
      reportProgress({ phase: 'intel', done: intelDone, total: uniqueIps.length });
      emitProgressLog(
        'intel',
        `${intelDone}/${uniqueIps.length} req=${summary.providerRequests}` +
        `${cache.stats.quotaCapSkipped ? ` cap=${cache.stats.quotaCapSkipped}` : ''}` +
        `${cache.stats.quotaFallbackHit ? ` fb=${cache.stats.quotaFallbackHit}` : ''}`
      );
    });

    // Bound waiting IP contexts separately from the actual HTTP limit.
    // The 53-IP latency replay plateaued at 24–32 contexts.
    const windowSize = transport && config.stage !== 'Reevaluate' && targetChannels.some(paced)
      ? 32 : config.dataConcurrency;
    await runConcurrent(ipQueryTasks, windowSize);

    // Step 6: Finish the first uncached route before scheduling more, so an
    // exhausted source can stop the entire queue. Keep both HTTP steps on the same proxy.
    let selfDone = 0;
    const selfProgress = () => reportProgress({ phase: 'self', done: selfDone, total: selfTotal });
    const buildSelfTask = ({ item, evidence, pending }) => async () => {
      for (const ch of pending) {
        const tripped = cache.isChannelTripped(ch);
        if (tripped) {
          cache.recordCircuitSkip();
          const fb = tryQuotaFallback(ch, 'self', item.primaryIp, item.nodeId, item.path.id, tripped);
          if (fb) evidence.push(fb);
          continue;
        }
        // One route lookup uses one local quota unit, but both HTTP attempts count in telemetry.
        const quota = cache.checkAndConsumeDailyQuota(ch);
        if (!quota.allowed) {
          const reason = quota.reason || 'DAILY_SOFT_CAP';
          evidence.push(tryQuotaFallback(ch, 'self', item.primaryIp, item.nodeId, item.path.id, reason) || skippedSelf(item, ch, reason));
          continue;
        }
        try {
          const budget = { used: 0, max: 3 };
          const res = await fetchChannelJson({
            channelKey: ch,
            contract,
            ip: item.primaryIp,
            providersConfig: config.providers,
            transport: async req => {
              // A sibling route may have opened the circuit between the page and the lookup.
              if (cache.isChannelTripped(ch)) throw Object.assign(new Error('CHANNEL_SKIPPED'), { safeCode: 'CHANNEL_SKIPPED' });
              return sendProviderRequest(req);
            },
            localProxy: item.localProxy,
            allowDirectFallback: false, // STRICTLY FORBIDDEN for self channels!
            timeoutMs: config.dataTimeoutMs,
            scrubber,
            budget,
          });
          const env = {
            source: ch,
            target: item.primaryIp,
            observedAt: new Date(now()).toISOString(),
            http: res.http,
            transportStatus: 'PARTIAL_FIELDS',
            auth: 'WEB_ACCESS_UNVERIFIED',
            data: res.data,
          };
          const parsed = parseProviderResponse(contract, env, {
            selfEgressAuthorized: true,
            verifiedEgress: item.primaryIp,
          });
          parsed.evidence = parsed.evidence.map(e => ({ ...e, value: scrubber.clean(e.value), rawValue: scrubber.clean(e.rawValue) }));
          parsed.fieldCount = parsed.fieldChecks.length;
          delete parsed.fieldChecks;
          cache.writeEvidence(ch, 'self', item.primaryIp, item.nodeId, item.path.id, parsed);
          evidence.push(parsed);
        } catch (err) {
          const code = err?.safeCode || classifyTransportError(err);
          if (code === 'CHANNEL_SKIPPED') {
            cache.recordCircuitSkip();
            const fb = tryQuotaFallback(ch, 'self', item.primaryIp, item.nodeId, item.path.id, cache.isChannelTripped(ch) || 'CIRCUIT_OPEN');
            if (fb) evidence.push(fb);
            continue;
          }
          if (CIRCUIT_BREAKING_CODES.has(code)) cache.tripChannel(ch, code);
          const fb = tryQuotaFallback(ch, 'self', item.primaryIp, item.nodeId, item.path.id, code);
          if (fb) {
            evidence.push(fb);
            continue;
          }
          const failed = {
            source: ch, target: item.primaryIp, observedAt: new Date(now()).toISOString(),
            http: err?.http ?? null, transportStatus: code, auth: 'UNVERIFIED',
            identity: 'UNVERIFIED', state: 'rejected', reason: code, evidence: [], fieldChecks: [],
          };
          cache.writeEvidence(ch, 'self', item.primaryIp, item.nodeId, item.path.id, failed);
          evidence.push(failed);
        }
      }
      selfDone++;
      selfProgress();
    };

    const readySelfTasks = [];
    for (const entry of selfRoutes.values()) {
      if (entry.pending.length && entry.item.localProxy) readySelfTasks.push(buildSelfTask(entry));
    }
    const selfTotal = readySelfTasks.length + needSelfProxyRoutes.length;
    if (selfTotal) selfProgress();
    if (readySelfTasks.length) {
      await readySelfTasks[0]();
      await runConcurrent(readySelfTasks.slice(1), Math.min(2, config.dataConcurrency));
    }
    if (needSelfProxyRoutes.length) {
      for (let start = 0; start < needSelfProxyRoutes.length; start += metaBatchSize) {
        const batch = needSelfProxyRoutes.slice(start, start + metaBatchSize);
        const runnable = [];
        for (const entry of batch) {
          const stillOpen = [];
          for (const ch of entry.pending) {
            const tripped = cache.isChannelTripped(ch);
            if (tripped) {
              cache.recordCircuitSkip();
              const fb = tryQuotaFallback(ch, 'self', entry.item.primaryIp, entry.item.nodeId, entry.item.path.id, tripped);
              if (fb) entry.evidence.push(fb);
              continue;
            }
            const quota = cache.checkAndConsumeDailyQuota(ch, { checkOnly: true });
            if (!quota.allowed) {
              const reason = quota.reason || 'DAILY_SOFT_CAP';
              entry.evidence.push(tryQuotaFallback(ch, 'self', entry.item.primaryIp, entry.item.nodeId, entry.item.path.id, reason) || skippedSelf(entry.item, ch, reason));
              continue;
            }
            stillOpen.push(ch);
          }
          if (stillOpen.length) runnable.push({ ...entry, pending: stillOpen });
        }
        if (runnable.length < batch.length) {
          selfDone += batch.length - runnable.length;
          selfProgress();
        }
        if (!runnable.length) continue;
        let batchSession = null;
        try {
          batchSession = await metaController.start(runnable.map(r => r.item.native));
          runnable.forEach((r, idx) => { r.item.localProxy = batchSession.proxies[idx]; });
          const tasks = runnable.map(buildSelfTask);
          await tasks[0]();
          await runConcurrent(tasks.slice(1), Math.min(2, config.dataConcurrency));
        } finally {
          for (const r of runnable) r.item.localProxy = '';
          if (batchSession) await metaController.stop(batchSession);
        }
      }
    }

    // Evaluate in input order, independently of which route finished first.
    for (const item of items) {
      if (!item.primaryIp) {
        const checkedAt = item.eipCheckedAt || now();
        const failed = deadIndices.has(item.index);
        const autoDead = failed && config.filterDead && Boolean(runtime.combined);
        const accepted = !item.priorRejected && (autoDead || !(failed && config.filterDead));
        const errorReason = normalizeProbeErrorReason(item.eip4Reason || item.eip6Reason);
        const familyError = reason => reason === 'SourceUnreachable' ? 'deferred' : normalizeProbeErrorReason(reason);
        output[item.index]._pw = {
          ...item.priorPw,
          schemaVersion: 1,
          provider: 'iplens',
          path: item.path.kind,
          pathId: item.path.id,
          simulated: false,
          status: 'failed',
          ...(errorReason ? { errorReason } : {}),
          ipv4Error: familyError(item.eip4Reason),
          ipv6Error: familyError(item.eip6Reason),
          autoDead,
          checkedAt: new Date(checkedAt).toISOString(),
          expiresAt: new Date(checkedAt + Math.max(1, config.eipFailMinutes) * 60 * 1000).toISOString(),
          accepted,
          iplens: {
            version: IPLENS_VERSION,
            qualityVerdict: 'Unrated',
            networkIdentity: 'UnkIP',
            deadState: item.deadState || 'no_eip',
            riskReasons: [],
            cautionReasons: [],
            policyAction: accepted ? 'accept' : 'reject_dead',
          },
        };
        summary.unrated++;
        summary.unkip++;
        if (config.writeNameTags) {
          output[item.index].name = applyV2TagsToName(output[item.index].name, ['Unrated', 'UnkIP']);
        }
        continue;
      }

      const combinedParsed = [...(targetEvidenceByIp.get(item.primaryIp) || []), ...(item.selfEvidence || [])];
      // Include this route’s newly observed evidence without admitting future timestamps.
      const evalTime = now();
      const rawProfile = buildEvidenceProfile(item.primaryIp, combinedParsed, contract);
      const aggregated = aggregateEvidenceProfile(rawProfile, contract, {
        asOf: evalTime,
        ttlHours: Math.max(1, config.staticTtlHours || 336, config.riskTtlHours || 168),
        staleGraceHours: EVIDENCE_STALE_GRACE_HOURS,
      });

      const verdict = evaluateProfileVerdict(aggregated, config, item.priorPw?.declared?.nodeform || null);
      const geo = verdict.geoConsensus;
      const observations = aggregated.aggregation.decision.facts['geo.country']?.evidenceIndices ?? [];
      const observedAt = Math.max(0, ...observations.map(i => Date.parse(rawProfile.evidence[i].observedAt) || 0));
      const previous = cache.geoHistory(item.path.id, item.primaryIp, geo.country, observedAt);
      // History can break a current tie, never overturn a majority or count as a measurement.
      const supportedHistory = previous && geo.sources.some(([, code]) => code === previous);
      const regionHint = !geo.country && supportedHistory && geo.valid >= config.geoMinVotes &&
        geo.sources.filter(([, code]) => code === previous).length === geo.votes ? previous : null;
      item.verdict = verdict;

      if (verdict.qualityVerdict === 'Trust') summary.trust++;
      else if (verdict.qualityVerdict === 'Normal') summary.normal++;
      else if (verdict.qualityVerdict === 'Risk') summary.risk++;
      else summary.unrated++;

      if (verdict.networkIdentity === 'ISPIP') summary.ispip++;
      else if (verdict.networkIdentity === 'HostIP') summary.hostip++;
      else summary.unkip++;

      const isRiskRejected = !verdict.accepted && !item.isChain;
      if (isRiskRejected) riskIndices.add(item.index);

      // Upstream rejection can NEVER be undone!
      const accepted = item.priorRejected ? false : !isRiskRejected;

      const checkedAtMs = item.eipCheckedAt || evalTime;
      const eipExp = item.primaryFamily === 6 ? item.eip6ExpiresAt : item.eip4ExpiresAt;
      const parsedObservedTimes = combinedParsed
        .filter(r => r.state === 'parsed' && r.observedAt && r.quotaFallback !== 'stale_cache')
        .map(r => Date.parse(r.observedAt))
        .filter(Number.isFinite);
      const anyObservedTimes = parsedObservedTimes.length
        ? parsedObservedTimes
        : combinedParsed
          .filter(r => r.state === 'parsed' && r.observedAt)
          .map(r => Date.parse(r.observedAt))
          .filter(Number.isFinite);
      const intelAnchorMs = anyObservedTimes.length ? Math.min(...anyObservedTimes) : evalTime;
      const riskTtlMs = Math.max(1, config.riskTtlHours || 168) * 3600 * 1000;
      const provExp = Math.max(evalTime + 60_000, intelAnchorMs + riskTtlMs);
      const staleEipGrace = allowStaleForItem(item) && (item.primaryFamily === 6 ? item.eip6Stale : item.eip4Stale);
      const baseExpiresAtMs = Math.max(checkedAtMs + 60_000, Math.min(eipExp || provExp, provExp));
      const expiresAtMs = staleEipGrace && provExp > evalTime
        ? Math.max(baseExpiresAtMs, evalTime + 60_000)
        : baseExpiresAtMs;

      const enrichedProfile = verdict.profile ? {
        ...verdict.profile,
        ...(parsedObservedTimes.length ? { intelExpiresAt: new Date(intelAnchorMs + riskTtlMs).toISOString() } : {}),
        ...(Number.isFinite(eipExp) && eipExp > checkedAtMs ? { eipExpiresAt: new Date(eipExp).toISOString() } : {}),
      } : null;

      const hasAnyParsed = (aggregated.status.evidenceState.fresh + (aggregated.status.evidenceState.staleFallback || 0)) >
        aggregated.status.evidenceState.conditional;
      const priorNodeId = item.priorPw?.identity?.nodeId || null;
      const identityDrift = Boolean(priorNodeId && priorNodeId !== item.nodeId);

      output[item.index]._pw = {
        ...item.priorPw,
        schemaVersion: 1,
        provider: 'iplens',
        path: item.path.kind,
        pathId: item.path.id,
        simulated: false,
        status: hasAnyParsed ? 'ok' : 'unknown',
        checkedAt: new Date(checkedAtMs).toISOString(),
        expiresAt: new Date(expiresAtMs).toISOString(),
        riskModel: RISK_MODEL,
        identity: { version: 'native-sha256-v1', nodeId: item.nodeId, pathId: item.path.id, identityDrift },
        attributes: verdict.attributes,
        accepted,
        iplens: {
          version: IPLENS_VERSION,
          grade: verdict.grade,
          confidence: verdict.confidence,
          qualityVerdict: verdict.qualityVerdict,
          networkIdentity: verdict.networkIdentity,
          riskReasons: verdict.riskReasons,
          blockReasons: verdict.blockReasons,
          cautionReasons: verdict.cautionReasons,
          ratingValidCount: verdict.ratingValidCount,
          cleanCount: verdict.cleanSources.length,
          geoConsensus: verdict.geoConsensus,
          regionHint,
          deadState: item.deadState || 'alive',
          policyAction: item.priorRejected ? 'keep_rejected' : verdict.policyAction,
          profile: enrichedProfile,
          channelSummary: Object.fromEntries(
            combinedParsed.map(r => [r.source, {
              state: r.state,
              reason: r.reason,
              cached: Boolean(r.cached),
              ...(r.quotaFallback ? { quotaFallback: r.quotaFallback, fallbackReason: r.fallbackReason } : {}),
            }])
          ),
        },
        stages: {
          ...(item.priorPw.stages && typeof item.priorPw.stages === 'object' ? item.priorPw.stages : {}),
          iplens: {
            version: IPLENS_VERSION,
            strategy: config.queryStrategy,
            riskPolicyMode: config.riskPolicyMode,
            grade: verdict.grade,
            riskScore: verdict.riskScore,
            confidence: verdict.confidence,
            identityDrift,
          },
        },
      };

      const tagsToWrite = [verdict.qualityVerdict, verdict.networkIdentity];
      if (config.geoNameTags && verdict.geoConsensus?.country) {
        tagsToWrite.push(`Geo-${verdict.geoConsensus.country}-${verdict.geoConsensus.votes}of${verdict.geoConsensus.valid}`);
      }
      if (config.writeNameTags) {
        output[item.index].name = applyV2TagsToName(output[item.index].name, tagsToWrite);
      }

      if (config.geoMode !== 'off' && !item.isChain && verdict.geoConsensus?.country) {
        geoProposals.set(item.index, verdict.geoConsensus);
      }
    }
  } finally {
    for (const s of sessions) {
      if (metaController) await metaController.stop(s);
    }
  }

  // Filter rejected nodes only in `drop` mode; in `mark` mode they remain with `_pw.accepted=false`
  const droppedIndices = new Set();
  if (config.admissionMode === 'drop') {
    if (config.filterRisk) for (const idx of riskIndices) droppedIndices.add(idx);
    if (config.filterDead) for (const idx of deadIndices) droppedIndices.add(idx);
  }
  const kept = output.filter((_, idx) => !droppedIndices.has(idx));

  // Collision-safe GeoIP region correction on surviving nodes
  if (config.geoMode !== 'off' && geoProposals.size) {
    const outIdxMap = new Map(output.map((p, idx) => [p, idx]));
    const origCounts = new Map();
    for (const p of list) origCounts.set(p.name, (origCounts.get(p.name) || 0) + 1);

    const entries = kept.map(node => {
      const idx = outIdxMap.get(node);
      const geo = geoProposals.get(idx);
      const parsed = parseV2Name(node.name);
      const claimed = parsed?.displayRegion || '';
      const canPropose = Boolean(
        geo?.country && parsed && claimed !== geo.country && origCounts.get(list[idx]?.name) === 1
      );
      const proposed = canPropose ? replaceV2Region(node.name, geo.country) : '';
      return { node, oldName: node.name, proposed, nextName: proposed || node.name, collision: false };
    });

    if (config.geoMode === 'correct') {
      for (let pass = 0; pass < entries.length; pass++) {
        const groups = new Map();
        for (const e of entries) {
          if (!groups.has(e.nextName)) groups.set(e.nextName, []);
          groups.get(e.nextName).push(e);
        }
        let reverted = false;
        for (const grp of groups.values()) {
          if (grp.length < 2) continue;
          for (const e of grp) {
            if (e.proposed && e.nextName !== e.oldName) {
              e.nextName = e.oldName;
              e.collision = true;
              reverted = true;
            }
          }
        }
        if (!reverted) break;
      }
      for (const e of entries) {
        if (e.nextName !== e.oldName) {
          e.node.name = e.nextName;
          summary.geoCorrected++;
        }
      }
    } else if (config.geoMode === 'observe') {
      summary.geoWouldCorrect = entries.filter(e => Boolean(e.proposed)).length;
    }
  }

  synchronizeReferences(list, output, kept);

  summary.output = kept.length;
  summary.removedRisk = config.admissionMode === 'drop' && config.filterRisk ? riskIndices.size : 0;
  summary.removedDead = config.admissionMode === 'drop' && config.filterDead ? deadIndices.size : 0;
  summary.durationMs = now() - startedAt;

  if (config.minTrustSources > 3) {
    log('warn', `判为纯净所需的核心证据组数当前设为 ${config.minTrustSources}，可支持纯净评级的证据最多 3 组。已保留设置，节点将无法评为纯净。`);
  }
  if (cache.stats.readErrors || cache.stats.writeErrors) {
    log('warn', `检测缓存读取失败 ${cache.stats.readErrors} 次，写入失败 ${cache.stats.writeErrors} 次。下次检测可能重复查询。`);
  }
  const probeFailed = items.filter(it => !it.primaryIp).length;
  log(
    'info',
    `DONE | in=${summary.input} out=${summary.output} exempt=${summary.exempt} ` +
    `Trust=${summary.trust} Normal=${summary.normal} Risk=${summary.risk} Unrated=${summary.unrated} ` +
    `failed=${probeFailed} ` +
    `EIP(hit=${cache.stats.eipHit}/miss=${cache.stats.eipMiss}) ` +
    `Prov(hit=${cache.stats.providerHit}/miss=${cache.stats.providerMiss}/req=${summary.providerRequests}` +
    `${cache.stats.providerCircuitSkipped ? `/circuit=${cache.stats.providerCircuitSkipped}` : ''}` +
    `${cache.stats.quotaCapSkipped ? `/cap=${cache.stats.quotaCapSkipped}` : ''}` +
    `${cache.stats.quotaFallbackHit ? `/fb=${cache.stats.quotaFallbackHit}` : ''}) ` +
    `duration=${summary.durationMs}ms`
  );

  return { proxies: kept, summary };
}
