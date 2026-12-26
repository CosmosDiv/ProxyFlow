// NodeForm Core Engine (Pure Functions, Zero Network I/O)
// Shared identically by Sub-Store dist/nodeform.js, unified pipeline, and ProxyFlow HTML Workbench.
import { cleanNative, stableNodeId } from '../identity.mjs';
import { isNotice, readQuality } from '../quality.mjs';
import { displayTag } from './dictionaries.mjs';
import {
  assembleTagGroups,
  buildMeasuredDisplayTags,
  ensureUniqueFormattedNames,
  formatNodeName,
  resolveDisplayRegion,
  synchronizeProxyReferences,
} from './formatter.mjs';
import {
  applyIgnoreKeywords,
  classifyCanonical,
  collectManualAttributes,
  detectAutoAttributes,
  normalizeMeasuredVendor,
  resolveExclusive,
  restoreOriginalName,
  userKeywordMatches,
} from './parser.mjs';
import {
  NODEFORM_VERSION,
  cleanSource,
  parseNodeFormConfig,
} from './schema.mjs';

const unique = values => [...new Set((values || []).filter(Boolean))];

function fnv1aHex8(text) {
  let hash = 0x811c9dc5;
  const str = String(text || '');
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

function stableConnectionHashSync(proxy) {
  // Prefer existing ProxyFlow native-sha256-v1 ID if present (e.g., Workbench snapshot nodes).
  if (typeof proxy?.id === 'string' && /^n1-[a-f0-9]{16,}$/i.test(proxy.id)) {
    return proxy.id.slice(3, 11).toUpperCase();
  }
  const clean = cleanNative(proxy || {});
  delete clean.name;
  delete clean['dialer-proxy'];
  delete clean['underlying-proxy'];
  const serialized = JSON.stringify(
    Object.fromEntries(Object.keys(clean).sort().map(k => [k, clean[k]]))
  );
  return fnv1aHex8(serialized);
}

async function resolveStableHashes(proxies, produce) {
  return Promise.all(proxies.map(async proxy => {
    if (typeof proxy?.id === 'string' && /^n1-[a-f0-9]{16,}$/i.test(proxy.id)) {
      return { nodeId: proxy.id, hash8: proxy.id.slice(3, 11).toUpperCase() };
    }
    try {
      let target = proxy;
      if (typeof produce === 'function' && proxy?.type) {
        const produced = produce([structuredClone(proxy)], 'mihomo', 'internal')?.[0];
        if (produced) target = produced;
      }
      const id = target?.type && target?.server && target?.port !== undefined
        ? await stableNodeId(target)
        : null;
      if (id) return { nodeId: id, hash8: id.slice(3, 11).toUpperCase() };
    } catch {
      // Unsupported protocol or preview-only node falls back to deterministic clean hash.
    }
    return { nodeId: null, hash8: stableConnectionHashSync(proxy) };
  }));
}

function readMeasuredSummary(proxy, now) {
  const pw = proxy?._pw && typeof proxy._pw === 'object' ? proxy._pw : null;
  if (!pw && !proxy?.attributes && !proxy?.detection) return null;

  // Support both raw Sub-Store nodes (`_pw`) and Workbench projected snapshot nodes (`attributes`, `detection`).
  if (pw) {
    const q = readQuality(proxy, now);
    const iplens = pw.iplens && typeof pw.iplens === 'object' ? pw.iplens : null;
    const measuredOrg = q.fresh ? iplens?.profile?.network?.org || q.attributes.isp : null;
    return {
      country: q.fresh ? q.attributes.country : null,
      city: q.fresh ? iplens?.profile?.geo?.city : null,
      vendor: measuredOrg ? normalizeMeasuredVendor(measuredOrg) : null,
      consensusCountry: q.fresh ? iplens?.geoConsensus?.country : null,
      historyCountry: q.fresh ? iplens?.regionHint : null,
      grade: q.detection.status === 'exempt' ? 'exempt' : (q.fresh ? (iplens?.grade ?? q.attributes.grade ?? null) : null),
      qualityVerdict: q.fresh ? iplens?.qualityVerdict : null,
      networkIdentity: q.fresh ? iplens?.networkIdentity : null,
      ipType: q.fresh ? q.attributes.ipType : 'unknown',
      riskScore: q.fresh ? q.attributes.riskScore : null,
      status: q.detection.status,
      accepted: q.accepted,
    };
  }
  // Captured Workbench preview snapshots were already freshness-checked by createSnapshot().
  // Do not wipe grade dots / measured cities just because the 2-4h EIP TTL passed while the
  // 7-day IP intelligence (`intelExpiresAt`) is still valid and displayed in the sidebar/IP report.
  const intelExp = proxy.attributes?.qualityProfile?.intelExpiresAt;
  const fresh = proxy.detection?.status === 'ok' && (!intelExp || Date.parse(intelExp) > now);
  return {
    country: fresh ? (proxy.attributes?.country || null) : null,
    city: fresh ? proxy.attributes?.qualityProfile?.city || proxy.attributes?.city : null,
    vendor: fresh ? (proxy.attributes?.vendor || (proxy.attributes?.isp ? normalizeMeasuredVendor(proxy.attributes.isp) : null)) : null,
    consensusCountry: fresh ? proxy.attributes?.regionCode ?? proxy.iplens?.geoConsensus?.country : null,
    grade: proxy.detection?.status === 'exempt' ? 'exempt' : (fresh ? (proxy.attributes?.grade ?? proxy.iplens?.grade ?? null) : null),
    qualityVerdict: fresh ? proxy.attributes?.qualityProfile?.legacyQuality ?? proxy.iplens?.qualityVerdict : null,
    networkIdentity: fresh ? proxy.attributes?.qualityProfile?.identity ?? proxy.iplens?.networkIdentity : null,
    ipType: fresh ? (proxy.attributes?.ipType || 'unknown') : 'unknown',
    riskScore: fresh ? (proxy.attributes?.riskScore ?? null) : null,
    status: proxy.detection?.status || 'unknown',
    accepted: proxy.eligibility?.accepted,
  };
}

function normalizeExistingGeneratedTail(value) {
  const text = String(value || '').trim();
  const v2 = text.match(/^#([0-9A-F]{6,8})(?:-(\d+))?$/i);
  if (v2) return `#${v2[1].toUpperCase()}${v2[2] ? `-${v2[2]}` : ''}`;
  const v1 = text.match(/^Node-([0-9A-F]{8})(?:-(\d+))?$/i);
  if (v1) return `#${v1[1].slice(0, 6).toUpperCase()}${v1[2] ? `-${v1[2]}` : ''}`;
  return '';
}

function buildCoreRecords(proxies, hashes, config, now, diagnostics) {
  // Step 1: Exclude filter with all-empty safety guard (preserving V2.1.6 contract)
  let working = proxies.map((proxy, index) => ({ proxy, index, hash: hashes[index] }));
  const excludedNames = new Set();
  let excludedCount = 0;

  if (config.excludeKeywords.length) {
    const kept = [];
    for (const entry of working) {
      const currentName = String(entry.proxy?.name || '');
      const restored = restoreOriginalName(entry.proxy, currentName);
      const hit = config.excludeKeywords.some(kw => userKeywordMatches(restored.originalName, kw));
      if (hit) excludedNames.add(currentName);
      else kept.push(entry);
    }
    if (kept.length === 0 && working.length > 0) {
      diagnostics.push({
        severity: 'warning',
        code: 'W_NODEFORM_EXCLUDE_ALL_CANCELLED',
        message: '排除规则会删除全部节点，已自动取消本次排除并保留全部节点。',
      });
      excludedNames.clear();
    } else {
      excludedCount = working.length - kept.length;
      working = kept;
    }
  }

  // Warn if surviving nodes reference excluded nodes
  if (excludedNames.size) {
    for (const { proxy } of working) {
      for (const field of ['underlying-proxy', 'dialer-proxy', 'detour', 'prev_hop']) {
        if (typeof proxy?.[field] === 'string' && excludedNames.has(proxy[field])) {
          diagnostics.push({
            severity: 'warning',
            code: 'W_NODEFORM_EXCLUDED_REF',
            message: `节点“${proxy.name}”的 ${field} 引用了已被排除的节点“${proxy[field]}”。`,
          });
        }
      }
    }
  }

  const defaultClassified = classifyCanonical(config.defaultTags, config.defaultMultiplier);
  const records = [];

  for (const { proxy, index, hash } of working) {
    const oldName = String(proxy?.name || '').trim() || `Unnamed-${index + 1}`;
    const restored = restoreOriginalName(proxy, oldName);
    const originalName = restored.originalName || oldName;

    const protectedOriginal = isNotice(originalName) || config.protectKeywords.some(kw => userKeywordMatches(originalName, kw));
    const rawSubName = typeof proxy?._subName === 'string' && proxy._subName.trim()
      ? proxy._subName.trim()
      : (typeof proxy?.sourceId === 'string' && proxy.sourceId.trim() ? proxy.sourceId.trim() : '');
    const source = config.source
      || cleanSource(rawSubName)
      || cleanSource(restored.managedSource)
      || 'UnknownSource';
    const aliasMap = config.sourceAliases && typeof config.sourceAliases === 'object' ? config.sourceAliases : {};
    const aliasRaw = (rawSubName && Object.hasOwn(aliasMap, rawSubName))
      ? aliasMap[rawSubName]
      : (source && Object.hasOwn(aliasMap, source) ? aliasMap[source] : undefined);
    // Explicit "-" hides the source badge for this specific subscription; otherwise fall back to original Sub-Store subscription name.
    const displaySource = aliasRaw === '-'
      ? ''
      : (aliasRaw || config.source || rawSubName || (source !== 'UnknownSource' ? source : ''));

    const existingManaged = restored.managed
      ? classifyCanonical(restored.managedTags, null)
      : { regions: [], network: [], route: [], capability: [], multipliers: [] };
    if (restored.managedRegion && !existingManaged.regions.includes(restored.managedRegion)) {
      existingManaged.regions.unshift(restored.managedRegion);
    }

    const cleanedForAuto = applyIgnoreKeywords(originalName, config.ignoreKeywords);
    let auto;
    if (restored.format === 'v2' || restored.format === 'v2+pw') {
      auto = { ...existingManaged, city: null, regionEvidence: [] };
    } else if (restored.format === 'v1') {
      const fresh = restored.generatedId
        ? { regions: [], city: null, regionEvidence: [], network: [], route: [], capability: [], multipliers: [] }
        : detectAutoAttributes(cleanedForAuto, config.disabledAuto);
      auto = {
        regions: fresh.regions.length ? fresh.regions : existingManaged.regions,
        city: fresh.city,
        regionEvidence: fresh.regionEvidence,
        multipliers: fresh.multipliers.length ? fresh.multipliers : existingManaged.multipliers,
        network: unique([...existingManaged.network, ...fresh.network]),
        route: unique([...existingManaged.route, ...fresh.route]),
        capability: unique([...existingManaged.capability, ...fresh.capability]),
      };
    } else {
      auto = detectAutoAttributes(cleanedForAuto, config.disabledAuto);
    }

    const manual = (restored.format === 'v2' || restored.generatedId)
      ? { regions: [], network: [], route: [], capability: [], multipliers: [], customTags: [] }
      : collectManualAttributes(originalName, config.manualMappings);

    const declaredRegion = resolveExclusive(
      [
        ['人工映射', manual.regions],
        ['默认标签', defaultClassified.regions],
        ['自动识别', auto.regions],
      ],
      'UnknownRegion',
      (label, values) => {
        if (config.debug) {
          diagnostics.push({
            severity: 'info',
            code: 'I_NODEFORM_REGION_TIE',
            message: `地区冲突：${originalName}；${label}同时得到 ${values.join(', ')}，保持 Unknown。`,
          });
        }
      }
    );

    const declaredMultiplier = resolveExclusive(
      [
        ['人工映射', manual.multipliers],
        ['默认标签', defaultClassified.multipliers],
        ['自动识别', auto.multipliers],
      ],
      null,
      (label, values) => {
        if (config.debug) {
          diagnostics.push({
            severity: 'info',
            code: 'I_NODEFORM_MULTI_TIE',
            message: `倍率冲突：${originalName}；${label}同时得到 ${values.join(', ')}，忽略倍率。`,
          });
        }
      }
    );

    const networkCanonical = unique([...auto.network, ...defaultClassified.network, ...manual.network]);
    const routeCanonical = unique([...auto.route, ...defaultClassified.route, ...manual.route]);
    const capabilityCanonical = unique([...auto.capability, ...defaultClassified.capability, ...manual.capability]);
    const customTags = unique(manual.customTags || []);

    const measuredInfo = readMeasuredSummary(proxy, now);
    const regionResolved = resolveDisplayRegion(declaredRegion, measuredInfo, config.regionSource);
    const measuredDisplayTags = buildMeasuredDisplayTags(
      measuredInfo,
      restored.preservedMeasuredTags,
      config.measuredTags
    );

    const { groups: tagGroups, all: displayTags } = assembleTagGroups({
      measuredTags: measuredDisplayTags,
      networkCanonical,
      capabilityCanonical,
      routeCanonical,
      customTags,
      multiplier: declaredMultiplier,
      fieldOrder: config.fieldOrder,
    });

    const stableHash8 = hash.hash8;
    const stableShortId = stableHash8.slice(0, 6);
    const existingGeneratedTail = restored.generatedId ? normalizeExistingGeneratedTail(originalName) : '';
    const baseTail = config.keepOriginal
      ? (existingGeneratedTail || originalName)
      : (existingGeneratedTail || `#${stableShortId}`);

    const declaredCountry = /^[A-Z]{2}$/.test(declaredRegion) ? declaredRegion : null;
    const primaryLineType = routeCanonical[0] || customTags[0] || null;

    const record = {
      index,
      nodeId: hash.nodeId,
      proxy,
      oldName,
      originalName,
      protectedOriginal,
      source,
      displaySource,
      stableHash8,
      stableShortId,
      baseTail,
      displayRegion: regionResolved.region,
      displayCity: measuredInfo?.city || auto.city || null,
      // Vendor comes strictly from IPLens-measured ASN/ISP (never guessed from raw airport names!)
      displayVendor: measuredInfo?.vendor || null,
      regionOrdinal: '01',
      regionOrigin: regionResolved.origin,
      tagGroups,
      displayTags,
      measured: measuredInfo,
      declared: {
        nodeformVersion: NODEFORM_VERSION,
        country: declaredCountry,
        region: displayTag(declaredRegion),
        city: auto.city || null,
        lineType: primaryLineType,
        source,
        networkTags: networkCanonical,
        routeTags: routeCanonical,
        capabilityTags: capabilityCanonical,
        customTags,
        multiplier: declaredMultiplier,
        egress: capabilityCanonical.includes('Egress'),
      },
      newName: '',
    };

    records.push(record);
  }

  // Assign deterministic per-region ordinals (01, 02, ...) ordered by stable connection hash
  // so numbered/minimal fallbacks stay stable even if upstream list order changes.
  const byRegion = new Map();
  for (const r of records) {
    if (r.protectedOriginal) continue;
    const key = displayTag(r.displayRegion);
    if (!byRegion.has(key)) byRegion.set(key, []);
    byRegion.get(key).push(r);
  }
  for (const listInRegion of byRegion.values()) {
    const ordered = listInRegion.slice().sort((a, b) => a.stableHash8.localeCompare(b.stableHash8) || a.index - b.index);
    const pad = ordered.length >= 100 ? 3 : 2;
    ordered.forEach((r, idx) => {
      r.regionOrdinal = String(idx + 1).padStart(pad, '0');
    });
  }

  for (const record of records) {
    // In `parse-only` phase (used as Stage 1 of Data-First unified pipeline before IPLens),
    // keep display name untouched so we never rename twice!
    record.newName = config.phase === 'parse-only' ? record.oldName : formatNodeName(record, config);
  }

  if (config.phase !== 'parse-only') {
    ensureUniqueFormattedNames(records, config);
  }

  const outputProxies = records.map(record => {
    const prevPw = record.proxy?._pw && typeof record.proxy._pw === 'object' && !Array.isArray(record.proxy._pw)
      ? record.proxy._pw
      : {};
    // Preserve _pw.accepted, _pw.attributes, _pw.iplens, and all native fields untouched!
    const nextPw = {
      schemaVersion: 1,
      status: 'unknown',
      ...prevPw,
      ...(record.nodeId ? { identity: { version: 'native-sha256-v1', nodeId: record.nodeId } } : {}),
      declared: {
        ...(prevPw.declared && typeof prevPw.declared === 'object' ? prevPw.declared : {}),
        ...(record.declared.country ? { country: record.declared.country } : {}),
        ...(record.declared.lineType ? { lineType: record.declared.lineType } : {}),
        nodeform: record.declared,
      },
      display: {
        ...(prevPw.display && typeof prevPw.display === 'object' ? prevPw.display : {}),
        originalName: record.originalName,
        formattedName: record.newName,
        regionCode: record.displayRegion,
        regionOrigin: record.regionOrigin,
        shortId: `#${record.stableShortId}`,
        preset: config.preset,
      },
      stages: {
        ...(prevPw.stages && typeof prevPw.stages === 'object' ? prevPw.stages : {}),
        nodeform: { version: NODEFORM_VERSION, phase: config.phase, preset: config.preset },
      },
    };
    return {
      ...record.proxy,
      name: record.newName,
      _pw: nextPw,
    };
  });

  const rewrittenReferences = config.phase === 'parse-only'
    ? 0
    : synchronizeProxyReferences(outputProxies, records, diagnostics);

  const summary = {
    inputCount: proxies.length,
    outputCount: outputProxies.length,
    excludedCount,
    changedCount: records.filter(r => r.oldName !== r.newName).length,
    protectedCount: records.filter(r => r.protectedOriginal).length,
    unknownRegionCount: records.filter(r => r.displayRegion === 'UnknownRegion').length,
    measuredRegionUsedCount: records.filter(r => r.regionOrigin !== 'declared').length,
    rewrittenReferences,
  };

  return { proxies: outputProxies, records, summary, diagnostics, config };
}

export async function runNodeForm(proxies = [], options = {}) {
  const list = Array.isArray(proxies) ? proxies : [];
  const diagnostics = [];
  const config = parseNodeFormConfig(options.args || options.config || {}, diagnostics);
  const now = typeof options.now === 'function' ? options.now() : (options.now ?? Date.now());
  const hashes = await resolveStableHashes(list, options.produce);
  return buildCoreRecords(list, hashes, config, now, diagnostics);
}

// Synchronous instant preview for HTML Workbench (zero network, uses snapshot node.id directly).
export function previewNodeForm(nodes = [], rawConfig = {}, now = Date.now()) {
  const list = Array.isArray(nodes) ? nodes : [];
  const diagnostics = [];
  const config = parseNodeFormConfig(rawConfig, diagnostics);
  const hashes = list.map(node => ({
    nodeId: typeof node?.id === 'string' ? node.id : null,
    hash8: stableConnectionHashSync(node),
  }));
  return buildCoreRecords(list, hashes, config, now, diagnostics);
}
