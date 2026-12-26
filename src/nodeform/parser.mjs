// NodeForm Pure Parser & Declared Attribute Extractor
// Strictly separates declared/name-inferred attributes from measured network facts.
import {
  AMBIGUOUS_ALPHA3_LOCATION,
  CAPABILITY_TAGS,
  NETWORK_TAGS,
  REGION_ALIAS_MATCHERS,
  REGION_ALPHA2_COMMON_STRONG,
  REGION_ALPHA2_RESERVED_PROXY_TOKENS,
  REGION_ALPHA2_TO_CANONICAL,
  REGION_ALPHA3_RESERVED_PROXY_TOKENS,
  REGION_ALPHA3_TO_CANONICAL,
  REGION_TAGS,
  ROUTE_TAGS,
  canonicalFromDisplay,
  escapeRegExp,
  isIPLensManagedTag,
} from './dictionaries.mjs';
import {
  normalizeMultiplier,
  normalizeMultiplierTag,
} from './schema.mjs';

const unique = values => [...new Set((values || []).filter(Boolean))];

export function buildUserKeywordRegex(keyword, global = false) {
  let raw = String(keyword == null ? '' : keyword).trim();
  if (!raw) return null;
  raw = raw.normalize ? raw.normalize('NFKC') : raw;
  const flags = global ? 'gi' : 'i';

  if (/^[A-Za-z0-9._-]+$/.test(raw)) {
    const escaped = escapeRegExp(raw);
    return new RegExp(`(^|[^A-Za-z0-9])(?:${escaped})(?=$|[^A-Za-z0-9])`, flags);
  }
  if (/^[A-Za-z0-9._-]+(?:\s+[A-Za-z0-9._-]+)+$/.test(raw)) {
    const phrase = raw.split(/\s+/).map(escapeRegExp).join('\\s+');
    return new RegExp(`(^|[^A-Za-z0-9])(?:${phrase})(?=$|[^A-Za-z0-9])`, flags);
  }
  const phrase = raw.split(/\s+/).filter(Boolean).map(escapeRegExp).join('\\s*');
  return new RegExp(`()(${phrase})`, flags);
}

export function userKeywordMatches(name, keyword) {
  const re = buildUserKeywordRegex(keyword, false);
  return re ? re.test(String(name || '')) : false;
}

export function applyIgnoreKeywords(name, keywords) {
  let text = String(name || '');
  if (!Array.isArray(keywords) || !keywords.length) return text;
  for (const keyword of keywords) {
    const re = buildUserKeywordRegex(keyword, true);
    if (re) text = text.replace(re, (_m, prefix = '') => `${prefix || ''} `);
  }
  return text.replace(/\s+/g, ' ').trim();
}

export function flagEmojiToAlpha2(flag) {
  const points = [...String(flag || '')].map(ch => ch.codePointAt(0));
  if (points.length !== 2) return '';
  if (points.some(cp => cp < 0x1F1E6 || cp > 0x1F1FF)) return '';
  return String.fromCharCode(points[0] - 0x1F1E6 + 65, points[1] - 0x1F1E6 + 65);
}

function isLikelyNonRegionCodeContext(text, start, _end, token) {
  if (token === 'GB') {
    const before = String(text || '').slice(Math.max(0, start - 16), start);
    if (/\d(?:\.\d+)?\s*$/.test(before)) return true;
  }
  return false;
}

function resolveOverlappingRegionEvidence(items) {
  const sorted = (items || []).slice().sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    const lenA = a.end - a.start;
    const lenB = b.end - b.start;
    if (lenA !== lenB) return lenB - lenA;
    return String(a.region).localeCompare(String(b.region));
  });

  const kept = [];
  for (const item of sorted) {
    const overlaps = kept.filter(k => item.start < k.end && item.end > k.start);
    if (!overlaps.length) {
      kept.push(item);
      continue;
    }
    const itemLen = item.end - item.start;
    const maxOverlapLen = Math.max(...overlaps.map(k => k.end - k.start));
    if (itemLen > maxOverlapLen) {
      for (let i = kept.length - 1; i >= 0; i--) {
        const k = kept[i];
        if (item.start < k.end && item.end > k.start) kept.splice(i, 1);
      }
      kept.push(item);
    } else if (itemLen === maxOverlapLen) {
      const exactSameRegion = overlaps.some(
        k => k.start === item.start && k.end === item.end && k.region === item.region
      );
      if (!exactSameRegion) kept.push(item);
    }
  }
  return kept.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function collectRegionEvidence(name) {
  const text = String(name || '');
  const evidence = [];

  const flagRe = /([\u{1F1E6}-\u{1F1FF}]{2})/gu;
  let fm;
  while ((fm = flagRe.exec(text)) !== null) {
    const rawCode = flagEmojiToAlpha2(fm[1]);
    const region = REGION_ALPHA2_TO_CANONICAL[rawCode];
    if (region) {
      evidence.push({ region, start: fm.index, end: fm.index + fm[0].length, kind: 'flag', strength: 'strong' });
    }
  }

  const code3Re = /(^|[^A-Za-z0-9])([A-Z]{3})(?=$|[^A-Za-z0-9])/g;
  let m3;
  while ((m3 = code3Re.exec(text)) !== null) {
    const token = m3[2];
    if (REGION_ALPHA3_RESERVED_PROXY_TOKENS.has(token)) continue;
    const countryRegion = REGION_ALPHA3_TO_CANONICAL[token];
    if (!countryRegion) continue;
    const start = m3.index + m3[1].length;
    const end = start + token.length;
    const locationRegion = AMBIGUOUS_ALPHA3_LOCATION[token];
    if (locationRegion && locationRegion !== countryRegion) {
      evidence.push({ region: countryRegion, start, end, kind: 'alpha3-ambiguous-country', strength: 'fallback' });
      evidence.push({ region: locationRegion, start, end, kind: 'alpha3-ambiguous-location', strength: 'fallback', alias: token });
    } else {
      evidence.push({ region: countryRegion, start, end, kind: 'alpha3', strength: 'strong' });
    }
  }

  const code2Re = /(^|[^A-Za-z0-9])([A-Z]{2})(?=$|[^A-Za-z0-9])/g;
  let m2;
  while ((m2 = code2Re.exec(text)) !== null) {
    const token = m2[2];
    if (REGION_ALPHA2_RESERVED_PROXY_TOKENS.has(token)) continue;
    const region = REGION_ALPHA2_TO_CANONICAL[token];
    if (!region) continue;
    const start = m2.index + m2[1].length;
    const end = start + token.length;
    if (isLikelyNonRegionCodeContext(text, start, end, token)) continue;
    const isCommon = REGION_ALPHA2_COMMON_STRONG.has(token);
    evidence.push({
      region,
      start,
      end,
      kind: isCommon ? 'alpha2' : 'alpha2-uncommon',
      strength: isCommon ? 'strong' : 'fallback',
    });
  }

  for (const matcher of REGION_ALIAS_MATCHERS) {
    const { region, alias, kind, re } = matcher;
    re.lastIndex = 0;
    let am;
    while ((am = re.exec(text)) !== null) {
      const matched = am[2] != null ? am[2] : am[0];
      const prefix = am[1] || '';
      const start = am.index + prefix.length;
      evidence.push({
        region,
        start,
        end: start + matched.length,
        kind,
        alias,
        strength: kind === 'location' ? 'fallback' : 'strong',
      });
      if (re.lastIndex === am.index) re.lastIndex++;
    }
  }

  return resolveOverlappingRegionEvidence(evidence);
}

export function isRegionEvidenceInRelayContext(name, evidence) {
  const text = String(name || '');
  const after = text.slice(evidence.end, evidence.end + 24);
  if (/^[\s\-_/.:|]*?(?:中转|中轉|转发|轉發|Relay)(?=$|[\s\-_/.:|\[\](){}0-9])/i.test(after)) return true;
  if (/^[\s\-_/.:|]*?[转轉](?=$|[\s\-_/.:|\[\](){}0-9])/i.test(after)) return true;

  const bracketPairs = [['[', ']'], ['【', '】'], ['(', ')'], ['（', '）']];
  for (const [leftChar, rightChar] of bracketPairs) {
    const left = text.lastIndexOf(leftChar, evidence.start);
    if (left < 0) continue;
    const lastRightBefore = text.lastIndexOf(rightChar, evidence.start);
    if (lastRightBefore > left) continue;
    const right = text.indexOf(rightChar, evidence.end);
    if (right < 0) continue;
    const segment = text.slice(left, right + rightChar.length);
    if (/(?:中转|中轉|转发|轉發|Relay|[转轉](?=[\]】)）\s\-_/.:|0-9]|$))/i.test(segment)) return true;
  }
  return false;
}

function countRegionVotes(items) {
  const votes = new Map();
  for (const item of items || []) votes.set(item.region, (votes.get(item.region) || 0) + 1);
  return votes;
}

function topVotedRegions(votes) {
  if (!votes || !votes.size) return [];
  const maxVotes = Math.max(...votes.values());
  return [...votes.entries()]
    .filter(([, count]) => count === maxVotes)
    .map(([region]) => region)
    .sort();
}

export function detectRegionsWithEvidence(name) {
  const text = String(name || '');
  if (/(?:cross[-\s]?region|multi[-\s]?region|跨地区|跨區域|跨区域)/i.test(text)) {
    return { regions: ['MultiRegion'], city: null, evidence: [{ region: 'MultiRegion', kind: 'multi', strength: 'strong' }] };
  }

  const allEvidence = collectRegionEvidence(text);
  if (!allEvidence.length) return { regions: [], city: null, evidence: [] };

  const nonRelayEvidence = allEvidence.filter(item => !isRegionEvidenceInRelayContext(text, item));
  const relayFiltered = nonRelayEvidence.length ? nonRelayEvidence : allEvidence;

  const strongEvidence = relayFiltered.filter(item => item.strength === 'strong');
  const fallbackEvidence = relayFiltered.filter(item => item.strength !== 'strong');

  const pickCity = targetRegion => {
    const loc = fallbackEvidence.find(item => item.kind === 'location' && (!targetRegion || item.region === targetRegion));
    return loc?.alias || null;
  };

  if (strongEvidence.length) {
    const strongVotes = countRegionVotes(strongEvidence);
    const topStrong = topVotedRegions(strongVotes);
    if (topStrong.length === 1) {
      return { regions: topStrong, city: pickCity(topStrong[0]), evidence: relayFiltered };
    }
    const tied = new Set(topStrong);
    const tieBreakVotes = countRegionVotes(fallbackEvidence.filter(item => tied.has(item.region)));
    if (tieBreakVotes.size) {
      const maxTie = Math.max(...tieBreakVotes.values());
      const best = topStrong.filter(region => (tieBreakVotes.get(region) || 0) === maxTie);
      if (best.length === 1) {
        return { regions: best, city: pickCity(best[0]), evidence: relayFiltered };
      }
    }
    return { regions: topStrong.sort(), city: null, evidence: relayFiltered };
  }

  const byRegion = new Map();
  for (const item of fallbackEvidence) {
    if (!byRegion.has(item.region)) byRegion.set(item.region, []);
    byRegion.get(item.region).push(item);
  }

  const eligible = [];
  for (const [, items] of byRegion) {
    const nonWeakCode = items.filter(item => item.kind !== 'alpha2-uncommon');
    const weakCodes = items.filter(item => item.kind === 'alpha2-uncommon');
    if (nonWeakCode.length || weakCodes.length >= 2) eligible.push(...items);
  }
  if (!eligible.length) return { regions: [], city: null, evidence: relayFiltered };
  const winners = topVotedRegions(countRegionVotes(eligible));
  return {
    regions: winners,
    city: winners.length === 1 ? pickCity(winners[0]) : null,
    evidence: eligible,
  };
}

function matchTagRules(name, rules) {
  const out = [];
  for (const [tag, re] of rules) {
    if (re.test(name)) out.push(tag);
  }
  return unique(out);
}

export function detectNetworkTags(name) {
  return matchTagRules(name, [
    ['Residential', /家宽|家寬|住宅|(?:^|[^A-Za-z0-9])Residential(?=$|[^A-Za-z0-9])/i],
    ['StaticIP', /(?:^|[^A-Za-z0-9])(?:Static\s*IP|Fixed\s*IP)(?=$|[^A-Za-z0-9])|固定\s*IP|静态\s*IP|靜態\s*IP/i],
    ['DynamicIP', /(?:^|[^A-Za-z0-9])Dynamic\s*IP(?=$|[^A-Za-z0-9])|动态\s*IP|動態\s*IP/i],
    ['DedicatedIP', /(?:^|[^A-Za-z0-9])Dedicated\s*IP(?=$|[^A-Za-z0-9])|独享\s*IP|獨享\s*IP/i],
    ['NativeIP', /(?:^|[^A-Za-z0-9])Native\s*IP(?=$|[^A-Za-z0-9])|原生\s*IP|[\[【(（]\s*原生\s*[\]】)）]/i],
    ['ISP', /(?:^|[^A-Za-z0-9])ISP(?=$|[^A-Za-z0-9])|运营商\s*IP|運營商\s*IP/i],
    ['Mobile', /蜂窝(?:网络|網絡|5G|4G)?|蜂窩(?:网络|網絡|5G|4G)?|(?:^|[^A-Za-z0-9])Cellular(?:\s*(?:Network|5G|4G))?(?=$|[^A-Za-z0-9])|5G网络|5G網絡|4G网络|4G網絡|(?:^|[^A-Za-z0-9])LTE(?=$|[^A-Za-z0-9])|(?:^|[^A-Za-z0-9])Mobile(?:\s*(?:Network|IP))?(?=$|[^A-Za-z0-9])/i],
    ['Satellite', /(?:^|[^A-Za-z0-9])Starlink(?=$|[^A-Za-z0-9])|星链|星鏈|卫星网络|衛星網絡/i],
    ['IPv6', /(?:^|[^A-Za-z0-9])(?:IPv6|v6)(?=$|[^A-Za-z0-9])/i],
    ['DedicatedServer', /(?:^|[^A-Za-z0-9])(?:Bare\s*Metal|Baremetal|Dedicated\s*Server)(?=$|[^A-Za-z0-9])|独立服务器|獨立服務器|独服|獨服/i],
  ]);
}

function containsRelaySignal(name) {
  const text = String(name || '');
  return /(?:中转|中轉|转发|轉發|(?:^|[^A-Za-z0-9])Relay(?=$|[^A-Za-z0-9]))/i.test(text);
}

export function detectRouteTags(name) {
  // Strictly objective, widely-adopted network/routing terms (aligned with NodeSeek / CN proxy consensus).
  const out = matchTagRules(name, [
    ['IEPL', /(?:^|[^A-Za-z0-9])IEPL(?=$|[^A-Za-z0-9])/i],
    ['IPLC', /(?:^|[^A-Za-z0-9])IPLC(?=$|[^A-Za-z0-9])/i],
    ['CN2', /(?:^|[^A-Za-z0-9])CN2(?=$|[^A-Za-z0-9])/i],
    ['GIA', /(?:^|[^A-Za-z0-9])GIA(?=$|[^A-Za-z0-9])/i],
    ['CMIN2', /(?:^|[^A-Za-z0-9])CMIN2(?=$|[^A-Za-z0-9])/i],
    ['CMI', /(?:^|[^A-Za-z0-9])CMI(?=$|[^A-Za-z0-9])/i],
    ['CU9929', /(?:^|[^A-Za-z0-9])(?:CU9929|AS9929|CUII)(?=$|[^A-Za-z0-9])|(?<![A-Za-z0-9.])(?<![#:：]\s*)(?<!\b(?:port|no|id)[\s:：=\-#]{0,4})(?<!(?:端口|编号|編號|序号|序號)[\s:：=\-#]{0,4})9929(?=$|[^A-Za-z0-9.])/i],
    ['4837', /(?:^|[^A-Za-z0-9])(?:AS4837|CU4837)(?=$|[^A-Za-z0-9])|联通\s*4837|(?<![A-Za-z0-9.])(?<![#:：]\s*)(?<!\b(?:port|no|id)[\s:：=\-#]{0,4})(?<!(?:端口|编号|編號|序号|序號)[\s:：=\-#]{0,4})4837(?=$|[^A-Za-z0-9.])/i],
    ['三网', /(?<!(?:非|无|無|不)\s*)三[网網](?:各自)?(?:优化|優化|直连|直連|回程|拉直|精品|优|優)/],
    ['BGP', /(?:^|[^A-Za-z0-9])BGP(?=$|[^A-Za-z0-9])/i],
    ['Anycast', /(?:^|[^A-Za-z0-9])Anycast(?=$|[^A-Za-z0-9])/i],
    ['DirectRoute', /直连线路|直連線路|(?:^|[^A-Za-z0-9])(?:Direct\s*Route|DirectRoute)(?=$|[^A-Za-z0-9])/i],
  ]);
  if (!out.includes('IEPL') && !out.includes('IPLC') && /专线|專線/.test(String(name || ''))) {
    out.push('专线');
  }
  if (containsRelaySignal(name)) out.push('Relay');
  return unique(out);
}

// Used ONLY on IPLens-measured ASN/ISP organization strings (NEVER guessed from raw airport node names).
const MEASURED_ORG_PATTERNS = Object.freeze([
  ['DMIT', /\bDMIT\b/i],
  ['BWH', /\b(?:Bandwagon|BandwagonHost|IT7)\b/i],
  ['Misaka', /\bMisaka\b/i],
  ['Cloudflare', /\bCloudflare\b/i],
  ['AWS', /\b(?:Amazon|AWS)\b/i],
  ['GCP', /\bGoogle(?:\s+Cloud|\s+LLC)?\b/i],
  ['Azure', /\bMicrosoft\b/i],
  ['Oracle', /\bOracle\b/i],
  ['Alibaba', /\bAlibaba\b/i],
  ['Tencent', /\bTencent\b/i],
  ['Vultr', /\b(?:Vultr|Choopa|Constant)\b/i],
  ['Linode', /\b(?:Linode|Akamai)\b/i],
  ['DigitalOcean', /\bDigitalOcean\b/i],
  ['Hetzner', /\bHetzner\b/i],
  ['OVH', /\bOVH/i],
  ['Equinix', /\bEquinix\b/i],
  ['NTT', /\bNTT\b/i],
  ['KDDI', /\bKDDI\b/i],
  ['SoftBank', /\bSoftBank\b/i],
  ['IIJ', /\b(?:IIJ|Internet Initiative Japan)\b/i],
  ['Hinet', /\b(?:HiNet|Chunghwa)\b/i],
  ['HKT', /\b(?:HKT|PCCW)\b/i],
]);

export function normalizeMeasuredVendor(ispOrOrg) {
  const s = String(ispOrOrg || '').trim();
  if (!s) return null;
  for (const [vendor, re] of MEASURED_ORG_PATTERNS) {
    if (re.test(s)) return vendor;
  }
  return null;
}

export function detectCapabilityTags(name) {
  return matchTagRules(name, [
    ['HighBandwidth', /(?:^|[^A-Za-z0-9])(?:High\s*Bandwidth|HighBandwidth)(?=$|[^A-Za-z0-9])|高带宽|高帶寬/i],
    ['BulkTraffic', /(?:^|[^A-Za-z0-9])(?:BulkTraffic|Bulk\s*Traffic)(?=$|[^A-Za-z0-9])|大流量/i],
    ['Streaming', /(?:^|[^A-Za-z0-9])(?:Streaming|Netflix|NF)(?=$|[^A-Za-z0-9])|流媒体|流媒體|奈飞|奈飛/i],
    ['Gaming', /(?:^|[^A-Za-z0-9])(?:Gaming|Game\s*Optimized)(?=$|[^A-Za-z0-9])|游戏(?:优化|優化)?|遊戲(?:优化|優化)?/i],
  ]);
}

function superscriptToAscii(value) {
  const table = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
  return [...String(value || '')].map(ch => table[ch] || '').join('');
}

export function detectMultipliers(name) {
  const out = [];
  const text = String(name || '');
  const patterns = [
    /(?:^|[^0-9A-Za-z])(\d+(?:\.\d+)?)\s*(?:[xX×]|倍)(?=$|[^0-9A-Za-z])/g,
    /倍率\s*[:：=]?\s*(?:[xX×]\s*)?(\d+(?:\.\d+)?)/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      const normalized = normalizeMultiplier(m[1]);
      if (normalized) out.push(normalized);
    }
  }
  const superscriptRe = /ˣ([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g;
  let sm;
  while ((sm = superscriptRe.exec(text)) !== null) {
    const normalized = normalizeMultiplier(superscriptToAscii(sm[1]));
    if (normalized) out.push(normalized);
  }
  return unique(out);
}

export function parseV2Name(text) {
  const value = String(text || '').trim();
  const boundary = value.indexOf('｜');
  if (boundary <= 0) return null;

  const metadata = value.slice(0, boundary).trim();
  const tail = value.slice(boundary + 1).trim();
  // Accept optional leading flag emoji before region code (for flag preset round-trip!).
  const match = metadata.match(/^(?:[\u{1F1E6}-\u{1F1FF}]{2}\s+|🌐\s+|🌍\s+)?(\S+)\s+@([^\s｜]+)(?:\s+(.+))?$/u);
  if (!match) return null;

  const displayRegion = match[1];
  const source = match[2];
  const displayTags = match[3] ? match[3].split('·').map(v => v.trim()).filter(Boolean) : [];
  const canonicalRegion = canonicalFromDisplay(displayRegion);
  if (!canonicalRegion || !REGION_TAGS.has(canonicalRegion)) return null;

  const canonicalTags = [];
  const preservedMeasuredTags = [];
  for (const display of displayTags) {
    if (isIPLensManagedTag(display)) {
      preservedMeasuredTags.push(display);
      continue;
    }
    const multiplier = normalizeMultiplierTag(display);
    if (multiplier) {
      canonicalTags.push(multiplier);
      continue;
    }
    if (display === 'Std') {
      canonicalTags.push('Standard');
      continue;
    }
    const canonical = canonicalFromDisplay(display);
    if (!canonical || REGION_TAGS.has(canonical)) return null;
    canonicalTags.push(canonical);
  }

  return {
    displayRegion,
    canonicalRegion,
    source,
    displayTags,
    canonicalTags,
    preservedMeasuredTags,
    tail,
  };
}

export function restoreOriginalName(proxy, currentName) {
  // 1. Prefer structured _pw.display.originalName (survives serialization!)
  const pwOriginal = proxy?._pw?.display?.originalName;
  const v2 = parseV2Name(currentName);

  if (typeof pwOriginal === 'string' && pwOriginal.trim()) {
    return {
      originalName: pwOriginal.trim(),
      managed: Boolean(v2 || proxy?._pw?.declared?.nodeformVersion),
      managedTags: v2 ? v2.canonicalTags : [],
      managedRegion: v2 ? v2.canonicalRegion : '',
      managedSource: v2 ? v2.source : (proxy?._pw?.declared?.source || ''),
      preservedMeasuredTags: v2 ? v2.preservedMeasuredTags : [],
      generatedId: v2 ? /^#[0-9A-F]{6,8}(?:-\d+)?$/i.test(v2.tail) : false,
      format: v2 ? 'v2+pw' : 'pw',
    };
  }

  if (proxy && typeof proxy.__nodeStandardizerOriginalName === 'string') {
    return {
      originalName: proxy.__nodeStandardizerOriginalName,
      managed: true,
      managedTags: v2 ? v2.canonicalTags : [],
      managedRegion: v2 ? v2.canonicalRegion : '',
      managedSource: v2 ? v2.source : '',
      preservedMeasuredTags: v2 ? v2.preservedMeasuredTags : [],
      generatedId: false,
      format: 'memory',
    };
  }

  if (v2) {
    return {
      originalName: v2.tail,
      managed: true,
      managedTags: v2.canonicalTags,
      managedRegion: v2.canonicalRegion,
      managedSource: v2.source,
      preservedMeasuredTags: v2.preservedMeasuredTags,
      generatedId: /^#[0-9A-F]{6,8}(?:-\d+)?$/i.test(v2.tail),
      format: 'v2',
    };
  }

  // Legacy V1.x: [Tag][Source:xxx] Original
  const text = String(currentName || '').trim();
  let pos = 0;
  let foundSource = false;
  let managedSource = '';
  const managedTags = [];
  while (text[pos] === '[') {
    const end = text.indexOf(']', pos + 1);
    if (end === -1) break;
    const token = text.slice(pos + 1, end);
    pos = end + 1;
    if (token.startsWith('Source:')) {
      foundSource = true;
      managedSource = token.slice('Source:'.length);
      break;
    }
    managedTags.push(token);
  }
  if (foundSource) {
    while (/\s/.test(text[pos] || '')) pos++;
    let originalName = text.slice(pos).trim();
    originalName = originalName.replace(/\s+·NS-[0-9A-F]{8}(?:-\d+)?$/i, '').trim();
    return {
      originalName,
      managed: true,
      managedTags,
      managedRegion: '',
      managedSource,
      preservedMeasuredTags: [],
      generatedId: /^Node-[0-9A-F]{8}(?:-\d+)?$/i.test(originalName),
      format: 'v1',
    };
  }

  return {
    originalName: text,
    managed: false,
    managedTags: [],
    managedRegion: '',
    managedSource: '',
    preservedMeasuredTags: [],
    generatedId: false,
    format: 'raw',
  };
}

export function classifyCanonical(tags, multiplier) {
  const result = { regions: [], network: [], route: [], capability: [], multipliers: [] };
  for (const rawTag of tags || []) {
    const tag = rawTag === 'Netflix' ? 'Streaming' : rawTag;
    if (REGION_TAGS.has(tag)) result.regions.push(tag);
    else if (NETWORK_TAGS.has(tag)) result.network.push(tag);
    else if (ROUTE_TAGS.has(tag)) result.route.push(tag);
    else if (CAPABILITY_TAGS.has(tag)) result.capability.push(tag);
    else if (/^\d+(?:\.\d+)?x$/i.test(tag)) {
      const m = normalizeMultiplierTag(tag);
      if (m) result.multipliers.push(m);
    }
  }
  if (multiplier) result.multipliers.push(multiplier);
  return {
    regions: unique(result.regions),
    network: unique(result.network),
    route: unique(result.route),
    capability: unique(result.capability),
    multipliers: unique(result.multipliers),
  };
}

export function detectAutoAttributes(name, disabledAuto) {
  const isDisabled = cat => disabledAuto.has('全部') || disabledAuto.has(cat);
  const regionInfo = isDisabled('地区')
    ? { regions: [], city: null, evidence: [] }
    : detectRegionsWithEvidence(name);
  return {
    regions: regionInfo.regions,
    city: regionInfo.city,
    regionEvidence: regionInfo.evidence,
    network: isDisabled('网络') ? [] : detectNetworkTags(name),
    route: isDisabled('线路') ? [] : detectRouteTags(name),
    capability: isDisabled('能力') ? [] : detectCapabilityTags(name),
    multipliers: isDisabled('倍率') ? [] : detectMultipliers(name),
  };
}

export function collectManualAttributes(originalName, mappings) {
  const result = { regions: [], network: [], route: [], capability: [], multipliers: [], customTags: [] };
  for (const mapping of mappings || []) {
    if (!mapping.keywords.some(kw => userKeywordMatches(originalName, kw))) continue;
    if (mapping.multiplier) {
      result.multipliers.push(mapping.multiplier);
      continue;
    }
    if (mapping.customTag) {
      result.customTags.push(mapping.customTag);
      continue;
    }
    const c = classifyCanonical(mapping.canonical ? [mapping.canonical] : [], null);
    result.regions.push(...c.regions);
    result.network.push(...c.network);
    result.route.push(...c.route);
    result.capability.push(...c.capability);
  }
  return {
    regions: unique(result.regions),
    network: unique(result.network),
    route: unique(result.route),
    capability: unique(result.capability),
    multipliers: unique(result.multipliers),
    customTags: unique(result.customTags),
  };
}

export function resolveExclusive(levels, fallback, conflictCallback) {
  for (const [label, values] of levels) {
    const uniq = unique(values);
    if (!uniq.length) continue;
    if (uniq.length === 1) return uniq[0];
    if (typeof conflictCallback === 'function') conflictCallback(label, uniq);
    return fallback;
  }
  return fallback;
}
