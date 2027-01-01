// Pure platform overlay engine for multi-client Mihomo outputs (e.g. OpenClash, OpenClash Smart).
// - Strict allowlist + denylist: platform/runtime parameters ONLY; NEVER allows mutating
//   proxies, proxy-groups, proxy-providers, rules, sub-rules, rule-providers, listeners, or tunnels.
// - RFC 7396 merge-patch semantics: nested objects merge recursively; `null` removes a key.
// - Optional `proxyflow-overlay` directive supports converting `url-test` groups to `smart`
//   (stripped from final Mihomo output).
// - Auto-diff extractor compares workspace main template vs a user-uploaded reference YAML
//   and emits only the minimal platform delta (zero private nodes or rules leaked).

import { isAlias, isMap, isScalar, isSeq, parse, parseDocument, stringify } from 'yaml';
import { byteSize, isRecord, maxInputBytes } from './data.mjs';

export const OVERLAY_DIRECTIVE_KEY = 'proxyflow-overlay';

export const FORBIDDEN_OVERLAY_KEYS = Object.freeze(new Set([
  'proxies',
  'proxy-groups',
  'proxy-providers',
  'rules',
  'sub-rules',
  'rule-providers',
  'listeners',
  'tunnels',
  'script',
  '__proto__',
  'constructor',
  'prototype',
]));

export const ALLOWED_OVERLAY_KEYS = Object.freeze(new Set([
  'port',
  'socks-port',
  'redir-port',
  'tproxy-port',
  'mixed-port',
  'allow-lan',
  'bind-address',
  'authentication',
  'skip-auth-prefixes',
  'lan-allowed-ips',
  'lan-disallowed-ips',
  'mode',
  'log-level',
  'ipv6',
  'unified-delay',
  'tcp-concurrent',
  'find-process-mode',
  'keep-alive-idle',
  'keep-alive-interval',
  'disable-keep-alive',
  'global-client-fingerprint',
  'global-ua',
  'etag-support',
  'external-controller',
  'external-controller-tls',
  'external-controller-unix',
  'external-controller-pipe',
  'external-ui',
  'external-ui-name',
  'external-ui-url',
  'external-doh-server',
  'secret',
  'interface-name',
  'routing-mark',
  'hosts',
  'profile',
  'geodata-mode',
  'geodata-loader',
  'geo-auto-update',
  'geo-update-interval',
  'geox-url',
  'lgbm-auto-update',
  'lgbm-update-interval',
  'lgbm-url',
  'smart-collector-size',
  'smart-prefer-asn',
  'dns',
  'tun',
  'sniffer',
  'ntp',
  'tls',
  'ebpf',
  'experimental',
  OVERLAY_DIRECTIVE_KEY,
]));

const OPENCLASH_ROUTING_KEYS = new Set(['mode', 'proxies', 'proxy-groups', 'proxy-providers', 'rules', 'sub-rules', 'rule-providers']);
const SMART_GROUP_FIELDS = ['name', 'type', 'uselightgbm', 'collectdata', 'strategy'];

export function openClashOverlay(smart = false) {
  return { [OVERLAY_DIRECTIVE_KEY]: {
    'runtime-owner': 'openclash',
    ...(smart ? { 'convert-url-test-to-smart': true } : {}),
  } };
}

const ALLOWED_SMART_STRATEGIES = new Set(['sticky-sessions', 'round-robin']);
const MAX_OVERLAY_BYTES = 128 * 1024;
const MAX_OVERLAY_DEPTH = 12;

function hasPrototypeKey(value, depth = 0) {
  if (depth > MAX_OVERLAY_DEPTH) throw new Error('E_OVERLAY_FORMAT');
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasPrototypeKey(item, depth + 1)) return true;
    }
    return false;
  }
  if (!isRecord(value)) return false;
  for (const [k, v] of Object.entries(value)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') return true;
    if (hasPrototypeKey(v, depth + 1)) return true;
  }
  return false;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isRecord(a) && isRecord(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.hasOwn(b, k) || !deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

const ports = new Set(['port', 'socks-port', 'redir-port', 'tproxy-port', 'mixed-port']);
const flags = new Set(['allow-lan', 'ipv6', 'unified-delay', 'tcp-concurrent', 'disable-keep-alive',
  'etag-support', 'geodata-mode', 'geo-auto-update', 'lgbm-auto-update', 'smart-prefer-asn']);
const sections = new Set(['hosts', 'profile', 'geox-url', 'dns', 'tun', 'sniffer', 'ntp', 'tls', 'ebpf', 'experimental']);
const lists = new Set(['authentication', 'skip-auth-prefixes', 'lan-allowed-ips', 'lan-disallowed-ips']);
const integers = new Set(['keep-alive-idle', 'keep-alive-interval', 'routing-mark', 'geo-update-interval',
  'lgbm-update-interval', 'smart-collector-size']);

function validateRuntimeValue(key, value) {
  if (key === 'mode' && (typeof value !== 'string' || value.toLowerCase() !== 'rule')) throw new Error('E_OVERLAY_FORBIDDEN_KEY');
  if (value === null || key === OVERLAY_DIRECTIVE_KEY) return;
  let valid;
  if (ports.has(key)) valid = Number.isInteger(value) && value >= 0 && value <= 65535;
  else if (flags.has(key)) valid = typeof value === 'boolean';
  else if (sections.has(key)) valid = isRecord(value) && (key === 'hosts' || value.enable == null || typeof value.enable === 'boolean');
  else if (lists.has(key)) valid = Array.isArray(value) && value.every(v => typeof v === 'string');
  else if (integers.has(key)) valid = Number.isSafeInteger(value) && value >= 0;
  else valid = typeof value === 'string';
  if (!valid) throw new Error('E_OVERLAY_FORMAT');
}

function validateDirective(directive) {
  if (directive === undefined || directive === null) return;
  if (!isRecord(directive)) throw new Error('E_OVERLAY_FORMAT');
  for (const key of Object.keys(directive)) {
    if (!['convert-url-test-to-smart', 'smart-options', 'smart-groups', 'runtime-owner'].includes(key)) {
      throw new Error('E_OVERLAY_UNKNOWN_KEY');
    }
  }
  if (directive['convert-url-test-to-smart'] !== undefined &&
      typeof directive['convert-url-test-to-smart'] !== 'boolean') {
    throw new Error('E_OVERLAY_FORMAT');
  }
  if (Object.hasOwn(directive, 'runtime-owner') && directive['runtime-owner'] !== 'openclash') {
    throw new Error('E_OVERLAY_FORMAT');
  }
  const names = directive['smart-groups'];
  if (names !== undefined && (directive['convert-url-test-to-smart'] !== true ||
      directive['runtime-owner'] || !Array.isArray(names) || !names.length ||
      names.some(name => typeof name !== 'string' || !name.trim()) || new Set(names).size !== names.length)) {
    throw new Error('E_OVERLAY_FORMAT');
  }
  const opts = directive['smart-options'];
  if (opts !== undefined) {
    if (!isRecord(opts)) throw new Error('E_OVERLAY_FORMAT');
    for (const [k, v] of Object.entries(opts)) {
      if (k === 'uselightgbm' || k === 'collectdata') {
        if (typeof v !== 'boolean') throw new Error('E_OVERLAY_FORMAT');
      } else if (k === 'strategy') {
        if (typeof v !== 'string' || !ALLOWED_SMART_STRATEGIES.has(v)) throw new Error('E_OVERLAY_FORMAT');
      } else if (k === 'policy-priority') {
        if (typeof v !== 'string' || v.length > 512) throw new Error('E_OVERLAY_FORMAT');
      } else {
        throw new Error('E_OVERLAY_UNKNOWN_KEY');
      }
    }
  }
}

/**
 * Parse and strictly validate a platform overlay YAML string or plain object.
 * Fails closed with structured error codes:
 * - E_OVERLAY_FORMAT
 * - E_OVERLAY_FORBIDDEN_KEY
 * - E_OVERLAY_UNKNOWN_KEY
 */
export function parsePlatformOverlay(input) {
  let obj;
  if (typeof input === 'string') {
    if (byteSize(input) > MAX_OVERLAY_BYTES) throw new Error('E_OVERLAY_FORMAT');
    const trimmed = input.trim();
    if (!trimmed) return {};
    try {
      obj = parse(trimmed, { maxAliasCount: 25, uniqueKeys: true });
    } catch {
      throw new Error('E_OVERLAY_FORMAT');
    }
    if (obj === null || obj === undefined) return {};
  } else if (isRecord(input)) {
    obj = input;
  } else {
    throw new Error('E_OVERLAY_FORMAT');
  }

  if (!isRecord(obj)) throw new Error('E_OVERLAY_FORMAT');
  if (hasPrototypeKey(obj)) throw new Error('E_OVERLAY_FORBIDDEN_KEY');

  const forbidden = [];
  const unknown = [];
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_OVERLAY_KEYS.has(key)) forbidden.push(key);
    else if (!ALLOWED_OVERLAY_KEYS.has(key)) unknown.push(key);
  }
  if (forbidden.length) {
    const err = new Error(`E_OVERLAY_FORBIDDEN_KEY: ${forbidden.join(', ')}`);
    err.code = 'E_OVERLAY_FORBIDDEN_KEY';
    err.keys = forbidden;
    throw err;
  }
  if (unknown.length) {
    const err = new Error(`E_OVERLAY_UNKNOWN_KEY: ${unknown.join(', ')}`);
    err.code = 'E_OVERLAY_UNKNOWN_KEY';
    err.keys = unknown;
    throw err;
  }
  for (const [key, value] of Object.entries(obj)) validateRuntimeValue(key, value);
  validateDirective(obj[OVERLAY_DIRECTIVE_KEY]);
  if (obj[OVERLAY_DIRECTIVE_KEY]?.['runtime-owner'] && Object.keys(obj).length !== 1) {
    throw new Error('E_OVERLAY_FORBIDDEN_KEY');
  }
  return structuredClone(obj);
}

export function validatePlatformOverlay(input) {
  try {
    const overlay = parsePlatformOverlay(input);
    const keys = Object.keys(overlay);
    return { ok: true, overlay, keys };
  } catch (err) {
    const raw = String(err?.message ?? 'E_OVERLAY_FORMAT');
    const code = err?.code || raw.split(':')[0].trim() || 'E_OVERLAY_FORMAT';
    return {
      ok: false,
      code,
      keys: Array.isArray(err?.keys) ? err.keys : [],
      message: raw,
    };
  }
}

function mergePatch(base, patch) {
  if (patch === null) return undefined;
  if (!isRecord(patch)) return structuredClone(patch);
  const out = isRecord(base) ? structuredClone(base) : {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === null) {
      delete out[k];
    } else if (isRecord(v) && isRecord(out[k])) {
      out[k] = mergePatch(out[k], v);
    } else {
      out[k] = structuredClone(v);
    }
  }
  return out;
}

/**
 * Apply a validated platform overlay onto a compiled Mihomo config.
 * Returns a fresh cloned config object; NEVER mutates input config or touches
 * proxies / proxy-groups members / rules.
 */
export function applyPlatformOverlay(compiledConfig, overlayInput) {
  if (!isRecord(compiledConfig)) throw new Error('E_OVERLAY_FORMAT');
  const overlay = parsePlatformOverlay(overlayInput);
  if (overlay.mode && String(compiledConfig.mode ?? 'rule').toLowerCase() !== 'rule') throw new Error('E_OVERLAY_FORBIDDEN_KEY');
  const result = structuredClone(compiledConfig);
  const directive = isRecord(overlay[OVERLAY_DIRECTIVE_KEY]) ? overlay[OVERLAY_DIRECTIVE_KEY] : null;

  if (directive?.['runtime-owner'] === 'openclash') {
    if (['listeners', 'tunnels', 'script'].some(key => Object.hasOwn(result, key) &&
        result[key] != null && (!Array.isArray(result[key]) || result[key].length))) {
      throw new Error('E_OVERLAY_OPENCLASH_DEPENDENCY');
    }
    for (const key of Object.keys(result)) {
      if (!OPENCLASH_ROUTING_KEYS.has(key)) delete result[key];
    }
  }

  for (const [key, val] of Object.entries(overlay)) {
    if (key === OVERLAY_DIRECTIVE_KEY) continue;
    if (val === null) {
      delete result[key];
    } else if (isRecord(val) && isRecord(result[key])) {
      result[key] = mergePatch(result[key], val);
    } else {
      result[key] = structuredClone(val);
    }
  }

  if (directive?.['convert-url-test-to-smart'] === true && Array.isArray(result['proxy-groups'])) {
    const selected = directive['smart-groups'] ? new Set(directive['smart-groups']) : null;
    const smartOpts = isRecord(directive['smart-options']) ? directive['smart-options'] : {};
    result['proxy-groups'] = result['proxy-groups'].map(group => {
      if (!isRecord(group) || group.type !== 'url-test' || (selected && !selected.has(group.name))) return group;
      const next = { ...group, type: 'smart' };
      delete next.tolerance;
      for (const [optKey, optVal] of Object.entries(smartOpts)) {
        if (next[optKey] === undefined) next[optKey] = optVal;
      }
      return next;
    });
  }

  // Defensive guarantee: overlay directive never leaks into final Mihomo YAML.
  delete result[OVERLAY_DIRECTIVE_KEY];
  return result;
}

function diffPatch(base, target, depth = 0) {
  if (depth >= 8) return deepEqual(base, target) ? undefined : structuredClone(target);
  if (deepEqual(base, target)) return undefined;
  if (!isRecord(base) || !isRecord(target)) {
    return target === undefined ? null : structuredClone(target);
  }
  const patch = {};
  let changed = false;
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(base, key)) {
      patch[key] = structuredClone(target[key]);
      changed = true;
    } else {
      const sub = diffPatch(base[key], target[key], depth + 1);
      if (sub !== undefined) {
        patch[key] = sub;
        changed = true;
      }
    }
  }
  for (const key of Object.keys(base)) {
    if (!Object.hasOwn(target, key)) {
      patch[key] = null;
      changed = true;
    }
  }
  return changed ? patch : undefined;
}

function readReferenceYaml(text) {
  if (!text.trim() || byteSize(text) > maxInputBytes) throw new Error('E_OVERLAY_FORMAT');
  const doc = parseDocument(text);
  if (doc.errors.length || !isMap(doc.contents)) throw new Error('E_OVERLAY_FORMAT');
  const ref = Object.create(null);
  const resolve = node => isAlias(node) ? node.resolve(doc) : node;
  // Merge keys in group definitions often point to shared type/options alongside
  // long member arrays. Follow only the small set of fields extraction needs.
  function groupFields(node, budget) {
    if (--budget.remaining < 0) throw new Error('E_OVERLAY_ALIAS_LIMIT');
    const map = resolve(node);
    if (!isMap(map)) return {};
    const fields = {};
    const merge = resolve(map.get('<<', true));
    for (const item of isSeq(merge) ? merge.items : merge ? [merge] : []) {
      for (const [key, value] of Object.entries(groupFields(item, budget))) {
        if (!Object.hasOwn(fields, key)) fields[key] = value;
      }
    }
    for (const key of SMART_GROUP_FIELDS) {
      const value = resolve(map.get(key, true));
      if (isScalar(value)) fields[key] = value.value;
    }
    return fields;
  }
  for (const pair of doc.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string') throw new Error('E_OVERLAY_FORMAT');
    const key = pair.key.value;
    if (key === 'proxy-groups') {
      const groups = resolve(pair.value);
      ref[key] = isSeq(groups) ? groups.items.map(group => groupFields(group, { remaining: 50 })) : null;
    } else if (ALLOWED_OVERLAY_KEYS.has(key) && key !== OVERLAY_DIRECTIVE_KEY) {
      try {
        ref[key] = pair.value?.toJS(doc, { maxAliasCount: 50 }) ?? null;
      } catch (error) {
        throw new Error(/excessive alias count/i.test(error?.message) ? 'E_OVERLAY_ALIAS_LIMIT' : 'E_OVERLAY_FORMAT');
      }
    } else {
      ref[key] = undefined;
    }
  }
  return ref;
}

/**
 * Automatically extract the minimal safe platform overlay by diffing a user's second
 * reference YAML (e.g. openclash_pro.yaml / openclash_pro_smart.yaml) against the
 * workspace's main template YAML.
 * - Never includes proxies, proxy-groups members, proxy-providers, or rules.
 * - Automatically detects `url-test -> smart` conversion and smart options.
 * - Returns minimal readable YAML + structured change & ignored-field report.
 */
export function extractPlatformOverlay(baseTemplate, referenceInput) {
  if (!isRecord(baseTemplate)) throw new Error('E_OVERLAY_FORMAT');
  let refDoc;
  if (typeof referenceInput === 'string') {
    refDoc = readReferenceYaml(referenceInput);
  } else if (isRecord(referenceInput)) {
    refDoc = referenceInput;
  } else {
    throw new Error('E_OVERLAY_FORMAT');
  }
  if (!isRecord(refDoc)) throw new Error('E_OVERLAY_FORMAT');

  const overlay = {};
  const addedKeys = [];
  const modifiedKeys = [];
  const removedKeys = [];
  const ignoredKeys = [];

  for (const key of Object.keys(refDoc)) {
    if (key === OVERLAY_DIRECTIVE_KEY) continue;
    if (key === 'mode' && String(refDoc.mode).toLowerCase() === String(baseTemplate.mode ?? 'rule').toLowerCase()) continue;
    if (key === 'mode' || FORBIDDEN_OVERLAY_KEYS.has(key)) {
      ignoredKeys.push({ key, reason: '由主模板与工作台统一维护（已安全跳过，避免多份重复维护）' });
      continue;
    }
    if (!ALLOWED_OVERLAY_KEYS.has(key)) {
      ignoredKeys.push({ key, reason: '非标准平台级参数（已跳过）' });
      continue;
    }
    if (!Object.hasOwn(baseTemplate, key)) {
      overlay[key] = structuredClone(refDoc[key]);
      addedKeys.push(key);
    } else {
      const delta = diffPatch(baseTemplate[key], refDoc[key]);
      if (delta !== undefined) {
        overlay[key] = delta;
        modifiedKeys.push(key);
      }
    }
  }

  const noRuntimeFields = !Object.keys(refDoc).some(key => ALLOWED_OVERLAY_KEYS.has(key) && key !== 'mode' && key !== OVERLAY_DIRECTIVE_KEY);
  for (const key of noRuntimeFields ? [] : Object.keys(baseTemplate)) {
    if (key === OVERLAY_DIRECTIVE_KEY || FORBIDDEN_OVERLAY_KEYS.has(key) || !ALLOWED_OVERLAY_KEYS.has(key)) {
      continue;
    }
    // A partial reference must not implicitly clear authentication on a listening service.
    if (key === 'mode' || key === 'secret' || key === 'authentication') continue;
    if (!Object.hasOwn(refDoc, key)) {
      overlay[key] = null;
      removedKeys.push(key);
    }
  }

  // A partial or unrelated reference must never opt all groups into Smart.
  let smartConvertedCount = 0;
  let smartOptions = {};
  if (Array.isArray(baseTemplate['proxy-groups']) && Array.isArray(refDoc['proxy-groups'])) {
    const baseTypeByName = new Map(
      baseTemplate['proxy-groups']
        .filter(g => isRecord(g) && typeof g.name === 'string')
        .map(g => [g.name, g.type]),
    );
    const matches = new Map(refDoc['proxy-groups']
      .filter(g => isRecord(g) && g.type === 'smart' && baseTypeByName.get(g.name) === 'url-test')
      .map(g => [g.name, g]));
    smartConvertedCount = matches.size;
    if (smartConvertedCount) {
      const sample = matches.values().next().value;
      const opts = {};
      if (typeof sample.uselightgbm === 'boolean') opts.uselightgbm = sample.uselightgbm;
      if (typeof sample.collectdata === 'boolean') opts.collectdata = sample.collectdata;
      if (typeof sample.strategy === 'string' && ALLOWED_SMART_STRATEGIES.has(sample.strategy)) {
        opts.strategy = sample.strategy;
      }
      smartOptions = opts;
      overlay[OVERLAY_DIRECTIVE_KEY] = {
        'convert-url-test-to-smart': true,
        'smart-groups': [...matches.keys()],
        ...(Object.keys(opts).length ? { 'smart-options': opts } : {}),
      };
    }
  }

  // Validate our own output to guarantee 100% round-trip contract safety.
  const validated = parsePlatformOverlay(overlay);
  const headerLines = [
    '# ProxyFlow 平台覆写片段（仅包含与主模板不同的平台级运行参数）',
    '# 节点筛选、策略组成员、链式前置与分流规则全部继续自动跟随主工作台同步。',
    '# 设为 null 的字段表示在该端移除主模板对应顶层项。',
  ];
  const bodyYaml = Object.keys(validated).length
    ? stringify(validated, { aliasDuplicateObjects: false, lineWidth: 0 })
    : '{}\n';

  return {
    overlay: validated,
    yaml: `${headerLines.join('\n')}\n\n${bodyYaml}`,
    summary: {
      addedKeys,
      modifiedKeys,
      removedKeys,
      smartConverted: Boolean(validated[OVERLAY_DIRECTIVE_KEY]?.['convert-url-test-to-smart']),
      smartConvertedCount,
      smartOptions,
      ignoredKeys,
      noRuntimeFields,
      empty: Object.keys(validated).length === 0,
    },
  };
}

export const PLATFORM_OVERLAY_PRESETS = Object.freeze({
  openclash: {
    label: 'OpenClash 常规覆写',
    description: '移除桌面端 TUN（交由 OpenClash 接管），补充透明代理端口与路由控制端口。',
    yaml: `# ProxyFlow 平台覆写示例：OpenClash 常规版
# 可按你的路由器实际端口自由增删，节点与分流规则自动跟随主工作台
redir-port: 7892
tproxy-port: 7895
allow-lan: true
external-controller: 0.0.0.0:9090
tun: null
`,
  },
  openclashSmart: {
    label: 'OpenClash Smart 内核覆写',
    description: '在 OpenClash 常规端口覆写基础上，自动将主模板中的自动优选 (url-test) 组转为 Mihomo Smart 组。',
    yaml: `# ProxyFlow 平台覆写示例：OpenClash Smart 版
# 自动把所有 url-test 策略组转换为 smart（保留成员与排序不变）
redir-port: 7892
tproxy-port: 7895
allow-lan: true
external-controller: 0.0.0.0:9090
tun: null
lgbm-auto-update: true
proxyflow-overlay:
  convert-url-test-to-smart: true
  smart-options:
    uselightgbm: true
    collectdata: false
`,
  },
});
