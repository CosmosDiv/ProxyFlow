// NodeForm Pure Display Formatter, Smart Tail Cleanup, Disambiguation & Reference Synchronizer
import {
  CAPABILITY_TAG_ORDER,
  REGION_ALPHA2_TO_CANONICAL,
  NETWORK_TAG_ORDER,
  ROUTE_TAG_ORDER,
  displayTag,
  escapeRegExp,
  formatPlaceName,
  regionToFlag,
  regionToZh,
} from './dictionaries.mjs';
import { cleanSource } from './schema.mjs';

const unique = values => [...new Set((values || []).filter(Boolean))];

function orderedUnion(order, ...lists) {
  const set = new Set();
  for (const list of lists) {
    for (const item of list || []) set.add(item);
  }
  return order.filter(item => set.has(item));
}

export function resolveDisplayRegion(declaredRegion, measuredInfo, regionSource) {
  const code = measuredInfo?.consensusCountry || measuredInfo?.country || '';
  const measuredCountry = REGION_ALPHA2_TO_CANONICAL[code] ?? code;
  if (regionSource === 'measured-consensus' && measuredInfo?.consensusCountry) {
    return { region: measuredCountry, origin: 'measured-consensus' };
  }
  if (regionSource === 'measured-consensus' && measuredInfo?.historyCountry &&
      (!declaredRegion || declaredRegion === 'UnknownRegion')) {
    return { region: measuredInfo.historyCountry, origin: 'history' };
  }
  if (regionSource === 'measured-fallback' && (!declaredRegion || declaredRegion === 'UnknownRegion') && measuredCountry) {
    return { region: measuredCountry, origin: 'measured-fallback' };
  }
  return { region: declaredRegion || 'UnknownRegion', origin: 'declared' };
}

export const GRADE_DOT_MAP = Object.freeze({
  clean: '🟢',
  moderate: '🔵',
  elevated: '🟠',
  high_risk: '🔴',
  unknown: '⚪',
  exempt: '🛡',
});

export function resolveGradeDot(measuredInfo, config) {
  if (!config?.gradeDot && config?.measuredTags !== 'grade-dot') return '';
  if (!measuredInfo) return '';
  if (measuredInfo.status === 'exempt' || measuredInfo.grade === 'exempt') return GRADE_DOT_MAP.exempt;
  const g = measuredInfo.grade;
  if (g && g !== 'unknown' && GRADE_DOT_MAP[g]) return GRADE_DOT_MAP[g];
  if (g === 'unknown' && (measuredInfo.status === 'ok' || measuredInfo.status === 'expired')) return GRADE_DOT_MAP.unknown;
  return '';
}

export function buildMeasuredDisplayTags(measuredInfo, preservedMeasuredTags, mode) {
  if (mode === 'none' || mode === 'grade-dot') return [];
  if (mode === 'preserve') {
    if (measuredInfo?.qualityVerdict || measuredInfo?.networkIdentity) {
      const out = [];
      if (measuredInfo.qualityVerdict) out.push(measuredInfo.qualityVerdict);
      if (measuredInfo.networkIdentity && measuredInfo.networkIdentity !== 'UnkIP') out.push(measuredInfo.networkIdentity);
      return out;
    }
    return preservedMeasuredTags || [];
  }
  if (mode === 'quality') {
    return (measuredInfo?.qualityVerdict && measuredInfo.qualityVerdict !== 'Unrated')
      ? [measuredInfo.qualityVerdict]
      : [];
  }
  if (mode === 'quality+identity') {
    const out = [];
    if (measuredInfo?.qualityVerdict && measuredInfo.qualityVerdict !== 'Unrated') {
      out.push(measuredInfo.qualityVerdict);
    }
    if (measuredInfo?.networkIdentity && measuredInfo.networkIdentity !== 'UnkIP') {
      out.push(measuredInfo.networkIdentity);
    }
    return out;
  }
  return [];
}

export function assembleTagGroups({
  measuredTags,
  networkCanonical,
  capabilityCanonical,
  routeCanonical,
  customTags = [],
  multiplier,
  fieldOrder,
}) {
  const groups = {
    measured: unique(measuredTags),
    network: orderedUnion(NETWORK_TAG_ORDER, networkCanonical).map(displayTag),
    capability: orderedUnion(CAPABILITY_TAG_ORDER, capabilityCanonical).map(displayTag),
    route: unique([...orderedUnion(ROUTE_TAG_ORDER, routeCanonical).map(displayTag), ...(customTags || [])]),
    multiplier: multiplier ? [multiplier] : [],
  };
  const all = [];
  for (const key of fieldOrder) {
    if (groups[key]?.length) all.push(...groups[key]);
  }
  return { groups, all: unique(all) };
}

const MIHOMO_RESERVED_NODE_NAMES = new Set([
  'DIRECT', 'REJECT', 'REJECT-DROP', 'PASS', 'COMPATIBLE', 'GLOBAL',
  '__proto__', 'constructor', 'prototype',
]);

export function sanitizeDisplayText(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function sanitizeMihomoFormattedName(text, fallbackSuffix = '#NODE') {
  const cleaned = sanitizeDisplayText(String(text ?? '').replace(/,/g, '，'));
  let safe = cleaned.length > 256 ? cleaned.slice(0, 256).trim() : cleaned;
  if (!safe) return fallbackSuffix;
  if (MIHOMO_RESERVED_NODE_NAMES.has(safe) || MIHOMO_RESERVED_NODE_NAMES.has(safe.toUpperCase())) {
    safe = `${safe} ${fallbackSuffix}`.slice(0, 256).trim();
  }
  return safe;
}

// Smartly strips redundant flag emojis, decorative symbols, already-extracted country codes/names, and extracted
// route/multiplier tokens from the display tail so modern presets never repeat "US US IEPL IEPL 1x 1x" or leave "☁-".
export function cleanRedundantTail(originalName, record) {
  let text = String(originalName || '').trim();
  if (!text) return `#${record.stableShortId}`;

  // 1. Remove flag emojis and decorative pictographs/dingbats/symbols (e.g. ☁, ☁️, ⚡, 🚀, ✨, 🔸)
  text = text
    .replace(/[\u{1F1E6}-\u{1F1FF}]{2}/gu, ' ')
    .replace(/[\p{Extended_Pictographic}\u2600-\u27BF\u2B00-\u2BFF\u25A0-\u25FF\uFE0E\uFE0F\u200D]/gu, ' ');

  // 2. Remove already-extracted region code & Chinese country name (outside relay brackets!)
  const regionCode = displayTag(record.displayRegion);
  const regionZh = regionToZh(record.displayRegion);
  if (/^[A-Z]{2}$/.test(regionCode)) {
    const codeRe = new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(regionCode)}(?=$|[^A-Za-z0-9])`, 'g');
    text = text.replace(codeRe, '$1 ');
  }
  if (regionZh && regionZh !== '未知地区' && regionZh !== '跨地区') {
    // Only strip standalone country name when not immediately followed by 转/中转
    const zhRe = new RegExp(`${escapeRegExp(regionZh)}(?![转轉]|中[转轉])`, 'g');
    text = text.replace(zhRe, ' ');
  }

  // 3. Remove already-extracted multiplier tokens
  if (record.declared.multiplier) {
    const num = record.declared.multiplier.replace(/x$/i, '');
    const mRe = new RegExp(`(^|[^0-9A-Za-z])${escapeRegExp(num)}\\s*(?:[xX×]|倍)(?=$|[^0-9A-Za-z])`, 'g');
    text = text.replace(mRe, '$1 ');
    text = text.replace(/ˣ[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, ' ');
  }

  // 4. Remove already-extracted route/capability/network ASCII acronyms that are already in displayTags
  const stripMap = {
    IEPL: /\bIEPL\b/gi,
    IPLC: /\bIPLC\b/gi,
    '专线': /专线|專線/g,
    CN2: /\bCN2\b/gi,
    GIA: /\bGIA\b/gi,
    CMIN2: /\bCMIN2\b/gi,
    CMI: /\bCMI\b/gi,
    CU9929: /(?<![A-Za-z0-9])(?:CU9929|AS9929|CUII)(?![A-Za-z0-9])|(?<![A-Za-z0-9.])(?<![#:：]\s*)(?<!\b(?:port|no|id)[\s:：=\-#]{0,4})(?<!(?:端口|编号|編號|序号|序號)[\s:：=\-#]{0,4})9929(?![A-Za-z0-9.])/gi,
    '4837': /(?<![A-Za-z0-9])(?:AS4837|CU4837)(?![A-Za-z0-9])|联通\s*4837|(?<![A-Za-z0-9.])(?<![#:：]\s*)(?<!\b(?:port|no|id)[\s:：=\-#]{0,4})(?<!(?:端口|编号|編號|序号|序號)[\s:：=\-#]{0,4})4837(?![A-Za-z0-9.])/gi,
    '三网': /(?<!(?:非|无|無|不)\s*)三[网網](?:各自)?(?:优化|優化|直连|直連|回程|拉直|精品|优|優)/g,
    BGP: /\bBGP\b/gi,
    Anycast: /\bAnycast\b/gi,
    Relay: /(?:^|\s)(?:Relay|中转|中轉)(?=$|\s)/gi,
    Streaming: /\b(?:Netflix|NF|Streaming)\b/gi,
    Residential: /家宽|家寬|住宅|\bResidential\b/gi,
    StaticIP: /\b(?:Static|Fixed)\s*IP\b|固定\s*IP|静态\s*IP/gi,
  };
  const extractedAll = new Set([
    ...(record.declared.networkTags || []),
    ...(record.declared.routeTags || []),
    ...(record.declared.capabilityTags || []),
  ]);
  for (const [canon, re] of Object.entries(stripMap)) {
    if (extractedAll.has(canon)) text = text.replace(re, ' ');
  }
  if (record.displayVendor) {
    text = text.replace(new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(record.displayVendor)}(?=$|[^A-Za-z0-9])`, 'gi'), '$1 ');
  }

  // 5. Unwrap decorative/transit brackets and collapse orphaned/leading/trailing separators (including residue after stripped symbols like "☁-")
  text = text
    .replace(/\[\s*\]|\(\s*\)|【\s*】|（\s*）/g, ' ')
    .replace(/[\[【]([^\]】]{1,24})[\]】]/g, ' $1 ')
    .replace(/\s*[_|/·•~～]+\s*/g, ' ')
    .replace(/(?:^|\s)-+(?=\s|$)/g, ' ')
    .replace(/\s+-+/g, ' ')
    .replace(/-+\s+/g, ' ')
    .replace(/^[\s\-_|/·•:：,，~～]+|[\s\-_|/·•:：,，~～]+$/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text || record.displayCity || record.regionOrdinal || `#${record.stableShortId}`;
}

function resolveSegmentSeparator(config) {
  const raw = config.tagSeparator ?? ' ';
  if (config.preset === 'v21') return raw;
  const trimmed = String(raw).trim();
  if (!trimmed) return ' ';
  if (trimmed === '·') return ' · ';
  if (trimmed === '|') return ' | ';
  if (trimmed === '-') return ' - ';
  return raw;
}

export function formatNodeName(record, config, tailOverride = null) {
  if (record.protectedOriginal || config.preset === 'keep') return record.oldName;

  const regionDisp = displayTag(record.displayRegion);
  const flag = config.showFlag === false ? '' : regionToFlag(record.displayRegion);
  const regionZh = regionToZh(record.displayRegion);
  const gradeDot = resolveGradeDot(record.measured, config);
  const safeSource = cleanSource(record.source) || 'UnknownSource';
  const hasExplicitDisplaySource = Object.hasOwn(record, 'displaySource');
  const displaySource = sanitizeDisplayText(
    hasExplicitDisplaySource
      ? record.displaySource
      : (record.source !== 'UnknownSource' ? record.source : '')
  );
  const sourcePlain = displaySource || safeSource;
  const sourceAt = `@${displaySource || safeSource}`;
  const formatSourceBadge = label => {
    if (!label) return '';
    if (config.sourceStyle === 'at') return `@${label}`;
    if (config.sourceStyle === 'plain') return label;
    return `[${label}]`;
  };
  const segSep = resolveSegmentSeparator(config);
  const sep = config.preset === 'v21' ? (config.tagSeparator ?? ' · ') : segSep;
  const allTags = record.displayTags || [];
  const tagsJoined = allTags.join(sep);
  const measuredJoined = (record.tagGroups?.measured || []).join(sep);
  const declaredOnly = [
    ...(record.tagGroups?.network || []),
    ...(record.tagGroups?.capability || []),
    ...(record.tagGroups?.route || []),
    ...(record.tagGroups?.multiplier || []),
  ].join(sep);

  const shortId = `#${record.stableShortId}`;
  const rawTail = String(record.baseTail ?? shortId).trim() || shortId;
  const originalSourceTail = String(record.originalName || record.oldName || '').trim();
  const explicitOriginalTail = config.preset === 'custom' && originalSourceTail && !/^#[0-9A-F]{6,8}/i.test(originalSourceTail)
    ? (config.smartCleanTail !== false ? cleanRedundantTail(originalSourceTail, record) : originalSourceTail)
    : '';
  const effectiveTail = tailOverride !== null
    ? String(tailOverride).trim()
    : (explicitOriginalTail || (config.smartCleanTail && config.keepOriginal && !/^#[0-9A-F]{6,8}/i.test(rawTail)
      ? cleanRedundantTail(rawTail, record)
      : rawTail));

  const city = formatPlaceName(record.displayCity || '');
  const vendor = record.displayVendor || '';
  const ordinal = record.regionOrdinal || '01';
  const sourceBadge = formatSourceBadge(displaySource);
  const tailVal = effectiveTail || ordinal;

  const tokens = {
    '{gradeDot}': gradeDot,
    '{flag}': flag,
    '{region}': regionDisp,
    '{regionSep}': regionDisp ? `${segSep}${regionDisp}` : '',
    '{regionZh}': regionZh,
    '{regionZhSep}': regionZh ? `${segSep}${regionZh}` : '',
    '{sep}': segSep,
    '{city}': city,
    '{citySep}': city ? `${segSep}${city}` : '',
    '{cityDot}': city ? ` · ${city}` : '',
    '{vendor}': vendor,
    '{vendorSep}': vendor ? `${segSep}${vendor}` : '',
    '{vendorDot}': vendor ? ` · ${vendor}` : '',
    '{source}': sourcePlain,
    '{sourceBadge}': sourceBadge,
    '{sourceSep}': sourceBadge ? `${segSep}${sourceBadge}` : '',
    '{sourceAt}': sourceAt,
    '{measured}': measuredJoined,
    '{tags}': declaredOnly,
    '{allTags}': tagsJoined,
    '{tagsSpace}': tagsJoined ? ` ${tagsJoined}` : '',
    '{tagsSep}': tagsJoined ? `${segSep}${tagsJoined}` : '',
    '{tagsDot}': tagsJoined ? ` · ${tagsJoined}` : '',
    '{tagsPipe}': tagsJoined ? ` | ${tagsJoined}` : '',
    '{multiplier}': record.declared.multiplier || '',
    '{index}': ordinal,
    '{indexSep}': ordinal ? `${segSep}${ordinal}` : '',
    '{tail}': tailVal,
    '{tailSep}': tailVal ? `${segSep}${tailVal}` : '',
    '{rawTail}': rawTail,
    '{shortId}': shortId,
    '{shortIdSep}': shortId ? `${segSep}${shortId}` : '',
  };

  let out = config.template;
  const templateUsesSource = /\{source(?:At|Sep|Badge)?\}/.test(out);
  for (const [token, val] of Object.entries(tokens)) {
    out = out.split(token).join(val);
  }
  out = out
    .replace(/\|\s*\|/g, '|')
    .replace(/·\s*·/g, '·')
    .replace(/\s+｜/g, '｜')
    .replace(/^\s*[·|\-]\s*/, '')
    .replace(/^((?:[🟢🔵🟠🔴⚪🛡]|[\u{1F1E6}-\u{1F1FF}]{2})+\s*)[·|\-]\s+/u, '$1')
    .replace(/\s*[·|\-]\s*$/g, '');
  let finalText = sanitizeDisplayText(out) || `${gradeDot}${flag} ${regionDisp} ${shortId}`;

  // Append or prepend the airport/subscription source badge when showSource is enabled
  // and the preset/template does not already embed a source token.
  if (config.showSource && sourceBadge && !templateUsesSource && config.preset !== 'v21') {
    if (config.sourcePosition === 'prefix') {
      if (gradeDot && finalText.startsWith(gradeDot)) {
        const rest = finalText.slice(gradeDot.length).trimStart();
        finalText = `${gradeDot}${sourceBadge} ${rest}`;
      } else {
        finalText = `${sourceBadge} ${finalText}`;
      }
    } else {
      finalText = `${finalText}${segSep}${sourceBadge}`;
    }
  }
  return sanitizeMihomoFormattedName(finalText, shortId);
}

export function ensureUniqueFormattedNames(records, config) {
  if (!records.length || config.preset === 'keep') return;

  const groupByName = () => {
    const map = new Map();
    for (const r of records) {
      if (!map.has(r.newName)) map.set(r.newName, []);
      map.get(r.newName).push(r);
    }
    return map;
  };

  let groups = groupByName();
  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    for (const r of group) {
      if (r.protectedOriginal) continue;
      if (/^#[0-9A-F]{6}$/i.test(r.baseTail)) {
        r.baseTail = `#${r.stableHash8}`;
        r.newName = formatNodeName(r, config, r.baseTail);
      }
    }
  }

  groups = groupByName();
  for (const group of groups.values()) {
    if (group.length <= 1) continue;
    const hashCounts = new Map();
    for (const r of group) hashCounts.set(r.stableHash8, (hashCounts.get(r.stableHash8) || 0) + 1);
    const seenHash = new Map();
    for (const r of group) {
      if (r.protectedOriginal) continue;
      const base = config.smartCleanTail && config.keepOriginal && !/^#[0-9A-F]{6,8}/i.test(r.baseTail)
        ? cleanRedundantTail(r.baseTail, r)
        : r.baseTail;
      let tail = /^#[0-9A-F]{6,8}$/i.test(base)
        ? `#${r.stableHash8}`
        : `${base} #${r.stableShortId}`;
      if ((hashCounts.get(r.stableHash8) || 0) > 1) {
        const n = (seenHash.get(r.stableHash8) || 0) + 1;
        seenHash.set(r.stableHash8, n);
        if (n > 1) tail += `-${n}`;
      }
      r.newName = formatNodeName(r, config, tail);
    }
  }

  const used = new Set();
  for (const r of records) {
    let candidate = r.newName;
    let n = 2;
    while (used.has(candidate)) {
      candidate = `${r.newName}-${n++}`;
    }
    used.add(candidate);
    r.newName = candidate;
  }
}

export function synchronizeProxyReferences(proxies, records, diagnostics) {
  const oldNameCounts = new Map();
  for (const r of records) {
    oldNameCounts.set(r.oldName, (oldNameCounts.get(r.oldName) || 0) + 1);
  }
  const renameMap = new Map();
  const ambiguousOldNames = new Set();
  for (const r of records) {
    if (oldNameCounts.get(r.oldName) === 1) {
      if (r.oldName !== r.newName) renameMap.set(r.oldName, r.newName);
    } else {
      ambiguousOldNames.add(r.oldName);
    }
  }

  const refFields = ['underlying-proxy', 'dialer-proxy', 'detour', 'prev_hop'];
  let rewritten = 0;
  for (const proxy of proxies) {
    for (const field of refFields) {
      const ref = proxy?.[field];
      if (typeof ref !== 'string') continue;
      if (ambiguousOldNames.has(ref)) {
        diagnostics.push({
          severity: 'warning',
          code: 'W_NODEFORM_AMBIGUOUS_REF',
          message: `节点“${proxy.name}”的 ${field} 引用了重名节点“${ref}”，已保持原值以避免错绑。`,
        });
      } else if (renameMap.has(ref)) {
        proxy[field] = renameMap.get(ref);
        rewritten++;
      }
    }
    if (typeof proxy?.chain === 'string' && renameMap.has(proxy.chain)) {
      proxy.chain = renameMap.get(proxy.chain);
      rewritten++;
    } else if (Array.isArray(proxy?.chain)) {
      proxy.chain = proxy.chain.map(v => {
        if (typeof v === 'string' && renameMap.has(v)) {
          rewritten++;
          return renameMap.get(v);
        }
        return v;
      });
    }
  }
  return rewritten;
}
