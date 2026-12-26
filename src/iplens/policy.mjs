// IPLens v2.1 Pure Full-Profile Builder, Weighted Two-Component Risk Model & 4-Tier Policy Engine
// Preserves ALL normalized multi-source evidence in a canonical IPProfile (zero field discard).
// Supports 3 built-in policy tiers (tag-only / balanced / strict) + 4th fully customizable tier (custom).
import { IPLENS_VERSION, parseIPLensConfig } from './schema.mjs';

const unique = values => [...new Set((values || []).filter(Boolean))];
const clamp100 = n => Math.max(0, Math.min(100, Math.round(n)));

const FACTOR_TO_RISK_CATEGORY = Object.freeze({
  tor: ['tor', 'tor_exit', 'active_tor'],
  abuse: ['abuse', 'recent_abuse', 'external_blacklist', 'blacklist_ipsum', 'compromised'],
  spam: ['spambot', 'blacklist_drop'],
  bot: ['bot', 'operamini_bot', 'semrush_bot'],
  attacker: ['attacker'],
  threat: ['threat'],
  proxy: ['proxy', 'public_proxy'],
  // Industry best practice: keep Apple iCloud Private Relay out of VPN/anonymizer risk!
  vpn: ['vpn', 'active_vpn', 'relay'],
  residential_proxy: ['residential_proxy'],
  hosting: ['hosting', 'aws', 'google_cloud'],
  crawler: ['crawler', 'scraper', 'googlebot'],
});

const HARD_MALICIOUS_CATEGORIES = new Set(['tor', 'abuse', 'spam', 'bot', 'attacker', 'threat']);
// Only verified directory/active-attack signals justify single-source auto-drop in `balanced`;
// `bot` (e.g. ipqs.bot_status on shared proxy/IDC IPs) stays hard-malicious (elevated / strict / multi-source balanced).
const SEVERE_SINGLE_SOURCE_CATEGORIES = new Set(['tor', 'attacker']);
const AI_RESTRICTED_COUNTRIES = new Set(['CN', 'HK', 'MO', 'RU', 'BY', 'IR', 'KP', 'SY', 'CU', 'VE']);

const SOURCE_WEIGHTS = Object.freeze({
  scamalytics_api: 1.2,
  // IPQS does not echo target IP (provisional) and applies a +75 baseline to proxy/VPN IPs
  ipqs_api: 0.9,
  abuseipdb_api: 1.1,
  proxycheck_api: 1.1,
  dbip_web: 0.9,
  iphub_api: 0.8,
  // ipapi.is abuser_score measures subnet/ASN-wide abuse proportion (not single-IP telemetry)
  ipapi_api: 0.75,
  // Free keyless Web APIs (IPOK is a meta-aggregator; ipx.al uses ceiling-normalized health score + open ipdb)
  ipok_web: 0.75,
  ipxal_web: 0.85,
});

const IPAPI_LABEL_SCORE = Object.freeze({
  'very low': 5,
  low: 15,
  elevated: 50,
  high: 78,
  'very high': 92,
});

const SOURCE_SHORT = Object.freeze({
  scamalytics_api: 'SC',
  abuseipdb_api: 'AB',
  ip2location_api: 'I2',
  ipqs_api: 'IQ',
  proxycheck_api: 'PC',
  ipapi_api: 'IA',
  dbip_web: 'DB',
  ipinfo_api: 'II_API',
  ipinfo_web: 'II',
  ipdata_api: 'ID',
  iphub_api: 'IH',
  iplocate_api: 'IL',
  vpnapi_api: 'VA',
  abstract_api: 'ABS',
  virustotal_api: 'VT',
  otx_api: 'OTX',
  maxmind_api: 'MM',
  ipwhois_web: 'IW',
  ipok_web: 'OK',
  ipxal_web: 'IX',
  ipregistry_web: 'IR',
});

const GRADE_RANK = Object.freeze({
  clean: 4,
  moderate: 3,
  elevated: 2,
  high_risk: 1,
  unknown: 0,
  exempt: 5,
});

export function exemptSubscription(node) {
  return [node._subName, node._subDisplayName, node.sourceId].some(name =>
    typeof name === 'string' && name.includes('免测'));
}

function sourceCode(source) {
  return SOURCE_SHORT[source] || source.toUpperCase();
}

function readFirstScore(scoresMap, source, field) {
  const arr = scoresMap?.[source]?.[field];
  return Array.isArray(arr) && arr.length ? arr[0].value : null;
}

function classifySourceRatings(view, thresholds) {
  const scores = view?.scores || {};
  const results = [];

  const scScore = readFirstScore(scores, 'scamalytics_api', 'fraud');
  if (typeof scScore === 'number' && Number.isFinite(scScore)) {
    const level = scScore >= thresholds.scamalyticsRisk ? 'Risk' : scScore >= thresholds.scamalyticsCaution ? 'Caution' : 'Clean';
    results.push({ source: 'scamalytics_api', weight: SOURCE_WEIGHTS.scamalytics_api, level, score: clamp100(scScore), reason: `SC:${clamp100(scScore)}` });
  }

  const abScore = readFirstScore(scores, 'abuseipdb_api', 'abuse_confidence');
  if (typeof abScore === 'number' && Number.isFinite(abScore)) {
    const abWhitelisted = view?.indicators?.['abuseipdb_api.whitelisted']?.[0]?.value === true;
    const abReports = view?.indicators?.['abuseipdb_api.report_exists']?.[0]?.value;
    const abReporters = view?.indicators?.['abuseipdb_api.reporter_count']?.[0]?.value;
    if (abWhitelisted) {
      results.push({ source: 'abuseipdb_api', weight: SOURCE_WEIGHTS.abuseipdb_api, level: 'Clean', score: 0, reason: 'AB:Whitelisted' });
    } else if (abScore >= thresholds.abuseipdbRisk &&
        Number.isSafeInteger(abReports) && abReports < 3 &&
        Number.isSafeInteger(abReporters) && abReporters < 2) {
      const capped = Math.min(clamp100(abScore), 30);
      results.push({ source: 'abuseipdb_api', weight: SOURCE_WEIGHTS.abuseipdb_api, level: 'Caution', score: capped, reason: `AB:LowReports(${capped})` });
    } else {
      const level = abScore >= thresholds.abuseipdbRisk ? 'Risk' : 'Clean';
      results.push({ source: 'abuseipdb_api', weight: SOURCE_WEIGHTS.abuseipdb_api, level, score: clamp100(abScore), reason: `AB:${clamp100(abScore)}` });
    }
  }

  const iqScore = readFirstScore(scores, 'ipqs_api', 'fraud');
  if (typeof iqScore === 'number' && Number.isFinite(iqScore)) {
    const level = iqScore >= thresholds.ipqsRisk ? 'Risk' : iqScore >= thresholds.ipqsCaution ? 'Caution' : 'Clean';
    results.push({ source: 'ipqs_api', weight: SOURCE_WEIGHTS.ipqs_api, level, score: clamp100(iqScore), reason: `IQ:${clamp100(iqScore)}` });
  }

  const pcScore = readFirstScore(scores, 'proxycheck_api', 'risk');
  if (typeof pcScore === 'number' && Number.isFinite(pcScore)) {
    const level = pcScore >= thresholds.proxycheckRisk ? 'Risk' : pcScore >= thresholds.proxycheckCaution ? 'Caution' : 'Clean';
    results.push({ source: 'proxycheck_api', weight: SOURCE_WEIGHTS.proxycheck_api, level, score: clamp100(pcScore), reason: `PC:${clamp100(pcScore)}` });
  }

  const iaObj = readFirstScore(scores, 'ipapi_api', 'company_abuse') ?? readFirstScore(scores, 'ipapi_api', 'asn_abuse');
  if (iaObj && typeof iaObj === 'object' && typeof iaObj.label === 'string') {
    const lbl = iaObj.label.trim().toLowerCase();
    // Calibrate ipapi.is ASN/company abuser_score by its official qualitative band (ratio is subnet %, e.g. 0.025 = High!)
    const numeric = IPAPI_LABEL_SCORE[lbl] ?? (typeof iaObj.ratio === 'number' ? clamp100(iaObj.ratio * 1000) : 25);
    if (lbl === 'very low' || lbl === 'low') {
      results.push({ source: 'ipapi_api', weight: SOURCE_WEIGHTS.ipapi_api, level: 'Clean', score: numeric, reason: `IA:${iaObj.label}` });
    } else if (lbl === 'elevated') {
      results.push({ source: 'ipapi_api', weight: SOURCE_WEIGHTS.ipapi_api, level: 'Caution', score: numeric, reason: 'IA:Elevated' });
    } else if (lbl === 'high' || lbl === 'very high') {
      results.push({ source: 'ipapi_api', weight: SOURCE_WEIGHTS.ipapi_api, level: 'Risk', score: numeric, reason: `IA:${iaObj.label.replace(/\s+/g, '')}` });
    }
  }

  const dbLevel = readFirstScore(scores, 'dbip_web', 'threat_level');
  if (typeof dbLevel === 'string') {
    const low = dbLevel.trim().toLowerCase();
    if (low === 'low') results.push({ source: 'dbip_web', weight: SOURCE_WEIGHTS.dbip_web, level: 'Clean', score: 10, reason: 'DB:Low' });
    else if (low === 'medium') results.push({ source: 'dbip_web', weight: SOURCE_WEIGHTS.dbip_web, level: 'Caution', score: 50, reason: 'DB:Medium' });
    else if (low === 'high') results.push({ source: 'dbip_web', weight: SOURCE_WEIGHTS.dbip_web, level: 'Risk', score: 90, reason: 'DB:High' });
  }

  const ihBlock = readFirstScore(scores, 'iphub_api', 'block');
  if (typeof ihBlock === 'number') {
    if (ihBlock === 0) results.push({ source: 'iphub_api', weight: SOURCE_WEIGHTS.iphub_api, level: 'Clean', score: 5, reason: 'IH:Block0' });
    else if (ihBlock === 1 || ihBlock === 2) {
      results.push({ source: 'iphub_api', weight: SOURCE_WEIGHTS.iphub_api, level: 'Caution', score: 45, reason: `IH:Block${ihBlock}` });
    }
  }

  const okScore = readFirstScore(scores, 'ipok_web', 'risk');
  if (typeof okScore === 'number' && Number.isFinite(okScore)) {
    const sc = clamp100(okScore);
    const level = sc >= 70 ? 'Risk' : sc >= 35 ? 'Caution' : 'Clean';
    results.push({ source: 'ipok_web', weight: SOURCE_WEIGHTS.ipok_web, level, score: sc, reason: `OK:${sc}` });
  }

  const ixScore = readFirstScore(scores, 'ipxal_web', 'risk');
  if (typeof ixScore === 'number' && Number.isFinite(ixScore)) {
    const sc = clamp100(ixScore);
    const level = sc >= 65 ? 'Risk' : sc >= 35 ? 'Caution' : 'Clean';
    results.push({ source: 'ipxal_web', weight: SOURCE_WEIGHTS.ipxal_web, level, score: sc, reason: `IX:${sc}` });
  }

  return results;
}

function collectAllSignals(view) {
  const factors = view?.factors || {};
  const byCategory = {};
  const allDetectedFlags = [];
  const hardMalicious = [];
  const traits = [];

  for (const [category, factorKeys] of Object.entries(FACTOR_TO_RISK_CATEGORY)) {
    const sources = new Set();
    for (const fKey of factorKeys) {
      const f = factors[fKey];
      if (!f || !f.bySource) continue;
      for (const [src, entry] of Object.entries(f.bySource)) {
        if (entry.state === 'detected' || entry.state === 'mixed') sources.add(src);
      }
    }
    if (sources.size) {
      const srcList = [...sources].sort();
      byCategory[category] = srcList;
      allDetectedFlags.push(category);
      const entry = { category, sources: srcList.map(sourceCode), rawSources: srcList, count: srcList.length };
      if (HARD_MALICIOUS_CATEGORIES.has(category)) hardMalicious.push(entry);
      else traits.push(entry);
    }
  }

  // VirusTotal malicious engine hit (>=2) or AlienVault OTX multi-pulse (>=3) -> threat signal
  const pushThreatSource = (rawSrc, label) => {
    if (!byCategory.threat) byCategory.threat = [];
    if (!byCategory.threat.includes(rawSrc)) byCategory.threat.push(rawSrc);
    if (!allDetectedFlags.includes('threat')) allDetectedFlags.push('threat');
    const existing = hardMalicious.find(h => h.category === 'threat');
    if (existing) {
      existing.sources = unique([...existing.sources, label]);
      existing.rawSources = unique([...existing.rawSources, rawSrc]);
      existing.count = existing.rawSources.length;
    } else {
      hardMalicious.push({ category: 'threat', sources: [label], rawSources: [rawSrc], count: 1 });
    }
  };

  const vtMal = view?.indicators?.['virustotal_api.malicious_engine_hit'];
  if (Array.isArray(vtMal) && vtMal.some(x => x.value >= 2)) {
    pushThreatSource('virustotal_api', sourceCode('virustotal_api'));
  }
  const otxPulse = view?.indicators?.['otx_api.pulse_hit'];
  if (Array.isArray(otxPulse) && otxPulse.some(x => x.value >= 3)) {
    pushThreatSource('otx_api', sourceCode('otx_api'));
  }

  return {
    byCategory,
    allDetectedFlags: unique(allDetectedFlags),
    hardMalicious,
    traits,
  };
}

export function evaluateNetworkIdentity(view, declaredNodeForm = null) {
  const votes = [];
  const pushVote = (source, kind, detail) => {
    if (!votes.some(v => v.source === source)) votes.push({ source, kind, detail });
  };

  const netTags = new Set(declaredNodeForm?.networkTags || []);
  const hasManualConsumer = ['Residential', 'Mobile', 'Satellite'].some(t => netTags.has(t));
  const hasManualIsp = netTags.has('ISP');
  const hasManualHost = netTags.has('DedicatedServer');
  if (hasManualConsumer && hasManualHost) pushVote('M', 'X', 'C-H');
  else if (hasManualHost) pushVote('M', 'H', 'DediSrv');
  else if (hasManualConsumer) pushVote('M', 'C', 'DeclaredRes');
  else if (hasManualIsp) pushVote('M', 'I', 'DeclaredISP');

  const perSource = new Map();
  const ensure = s => {
    if (!perSource.has(s)) perSource.set(s, { C: false, M: false, L: false, I: false, B: false, H: false });
    return perSource.get(s);
  };

  const types = view?.types || {};
  for (const field of ['type.usage', 'type.connection', 'type.company', 'type.asn']) {
    const bySource = types[field]?.bySource || {};
    for (const [src, entry] of Object.entries(bySource)) {
      const st = ensure(src);
      for (const val of entry.values || []) {
        if (val === 'mobile') { st.C = true; st.M = true; }
        else if (val === 'residential' || val === 'satellite') st.C = true;
        else if (val === 'isp') st.I = true;
        else if (val === 'business') st.B = true;
        else if (val === 'hosting' || val === 'cdn') st.H = true;
      }
    }
  }

  const factors = view?.factors || {};
  for (const [fKey, bucket] of [
    ['hosting', 'H'],
    ['cloud_provider', 'H'],
    ['mobile', 'M'],
    ['satellite', 'C'],
  ]) {
    const bySource = factors[fKey]?.bySource || {};
    for (const [src, entry] of Object.entries(bySource)) {
      if (entry.state === 'detected') {
        ensure(src)[bucket] = true;
        if (bucket === 'M') ensure(src).C = true;
      }
    }
  }

  let mobileVotes = 0;
  for (const [src, st] of perSource.entries()) {
    if (st.M) mobileVotes++;
    const ispSide = st.C || st.L || st.I || st.B;
    if (st.C && st.H) pushVote(sourceCode(src), 'X', 'C-H');
    else if (st.H && !ispSide) pushVote(sourceCode(src), 'H', 'Hosting');
    else if (st.C) pushVote(sourceCode(src), 'C', 'Consumer');
    else if (st.I) pushVote(sourceCode(src), 'I', 'ISP');
    else if (st.B) pushVote(sourceCode(src), 'B', 'Business');
    else if (st.H) pushVote(sourceCode(src), 'X', 'Conflict');
  }

  const counts = { C: 0, L: 0, I: 0, B: 0, H: 0, X: 0 };
  for (const v of votes) counts[v.kind]++;
  const ispVotes = counts.C + counts.L + counts.I + counts.B;
  const hostVotes = counts.H;

  let verdict = 'UnkIP';
  let reason = 'LowEvidence';
  let ipType = 'unknown';

  if (!perSource.size) return { verdict, ipType, reason, counts, votes };
  if (hostVotes >= 3 && hostVotes >= ispVotes * 2) {
    // Super-majority hosting consensus (e.g. 7 hosting vs 2 business/ISP ASN labels)
    verdict = 'HostIP';
    reason = 'H-Maj';
    ipType = 'datacenter';
  } else if (ispVotes >= 2) {
    if (hostVotes >= 1) {
      verdict = 'UnkIP';
      reason = 'ConflictIH';
    } else {
      verdict = 'ISPIP';
      reason = `ISP${ispVotes}`;
      ipType = mobileVotes >= 1 ? 'mobile' : (counts.C >= 1 ? 'residential' : 'other');
    }
  } else if (hostVotes >= 2) {
    verdict = 'HostIP';
    reason = 'H2';
    ipType = 'datacenter';
  } else if (hostVotes === 1) {
    if (ispVotes >= 1) {
      verdict = 'UnkIP';
      reason = 'ConflictIH';
    } else {
      verdict = 'HostIP';
      reason = 'H1';
      ipType = 'datacenter';
    }
  }

  return { verdict, ipType, reason, counts, votes };
}

export function evaluateGeoConsensus(view, minVotes = 2) {
  const geoCountry = view?.facts?.['geo.country'];
  const bySource = geoCountry?.bySource || {};
  const tally = new Map();
  const sources = [];

  for (const [src, entry] of Object.entries(bySource)) {
    const val = Array.isArray(entry.values) && entry.values.length === 1 ? entry.values[0] : '';
    const code = val === 'GB' ? 'UK' : String(val || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(code) || ['EU', 'ZZ', 'XX', 'AP', 'UN'].includes(code)) continue;
    sources.push([sourceCode(src), code]);
    tally.set(code, (tally.get(code) || 0) + 1);
  }

  const sorted = [...tally.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [candidate, votes] = sorted[0] || ['', 0];
  const valid = sources.length;
  const consensus = votes >= minVotes && votes > valid / 2;

  return {
    country: consensus ? candidate : '',
    candidate,
    votes,
    valid,
    sources,
    reason: !valid ? 'NoGeoEvidence' : consensus ? 'Consensus' : 'LowConsensus',
  };
}

const PLACE_LOWER_PARTICLES = new Set([
  'am', 'an', 'der', 'des', 'den', 'dem', 'de', 'da', 'do', 'dos', 'das', 'du',
  'del', 'della', 'di', 'la', 'le', 'les', 'of', 'on', 'in', 'the', 'and',
  'van', 'von', 'sur', 'sous', 'aux', 'au', 'et', 'en', 'im', 'bei', 'zu',
]);
const PLACE_UPPER_ACRONYMS = new Set([
  'NYC', 'LA', 'DC', 'D.C.', 'UK', 'US', 'USA', 'HK', 'SG', 'TW', 'JP', 'KR', 'DE', 'FR', 'NL', 'AU', 'CA',
  'SLC', 'LAX', 'SJC', 'DFW', 'SEA', 'ORD', 'IAD', 'EWR', 'JFK', 'MIA', 'ATL', 'FRA', 'AMS', 'LHR', 'CDG',
  'NRT', 'HND', 'KIX', 'SIN', 'HKG', 'TPE', 'ICN', 'SYD', 'MEL', 'GRU', 'BOM', 'DEL', 'DXB', 'IST',
]);

function formatPlaceName(value) {
  const raw = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!raw) return '';
  const hasLower = /\p{Ll}/u.test(raw);
  const hasUpper = /\p{Lu}/u.test(raw);
  if (hasLower && hasUpper) return raw;
  return raw.split(' ').map((word, idx) => {
    const cleanUpper = word.toUpperCase();
    if (PLACE_UPPER_ACRONYMS.has(cleanUpper)) return cleanUpper;
    const lower = word.toLowerCase();
    if (idx > 0 && PLACE_LOWER_PARTICLES.has(lower)) return lower;
    return word.split(/([-/'’])/).map((seg, sIdx) => {
      if (sIdx % 2 === 1 || !seg) return seg;
      const segUpper = seg.toUpperCase();
      if (PLACE_UPPER_ACRONYMS.has(segUpper)) return segUpper;
      const segLower = seg.toLowerCase();
      if ((idx > 0 || sIdx > 0) && PLACE_LOWER_PARTICLES.has(segLower)) return segLower;
      const chars = Array.from(segLower);
      return chars.length ? chars[0].toLocaleUpperCase('en-US') + chars.slice(1).join('') : '';
    }).join('');
  }).join(' ');
}

function pickTopFact(view, field) {
  const alt = view?.facts?.[field]?.alternatives;
  return Array.isArray(alt) && alt.length ? alt[0].value : null;
}

function pickTopDisplayFact(view, field, titleCasePlace = false) {
  const alt = view?.facts?.[field]?.alternatives;
  if (!Array.isArray(alt) || !alt.length) return null;
  const top = alt[0];
  const reported = Array.isArray(top.reportedValues) ? top.reportedValues.map(v => String(v || '').trim()).filter(Boolean) : [];
  // Prefer an original provider spelling that preserves natural mixed casing over lowercased textKey.
  const mixed = reported.find(v => /\p{Ll}/u.test(v) && /\p{Lu}/u.test(v));
  const chosen = mixed || reported[0] || top.value;
  if (typeof chosen !== 'string') return chosen ?? null;
  return titleCasePlace ? formatPlaceName(chosen) : chosen;
}

function pickTopType(view, field) {
  const alt = view?.types?.[field]?.alternatives;
  return Array.isArray(alt) && alt.length ? alt[0].value : null;
}

function parseAsnNumber(asnStr) {
  const m = String(asnStr || '').match(/^AS(\d+)$/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n > 0 && n <= 4294967295 ? n : null;
}

function buildCompactIndicators(view) {
  const ind = view?.indicators || {};
  const firstInt = key => {
    const arr = ind[key];
    return Array.isArray(arr) && arr.length && Number.isSafeInteger(arr[0]?.value) && arr[0].value >= 0
      ? arr[0].value
      : null;
  };
  const out = {};
  const vtMal = firstInt('virustotal_api.malicious_engine_hit');
  const vtSusp = firstInt('virustotal_api.suspicious_engine_hit');
  const otxPulses = firstInt('otx_api.pulse_hit');
  const abuseReports = firstInt('abuseipdb_api.report_exists');
  if (vtMal !== null) out.vtMalicious = vtMal;
  if (vtSusp !== null) out.vtSuspicious = vtSusp;
  if (otxPulses !== null) out.otxPulses = otxPulses;
  if (abuseReports !== null) out.abuseReports = abuseReports;
  return out;
}

function buildByChannelSummary(aggregatedProfile, view, ratings) {
  const channelStates = aggregatedProfile?.status?.channelStates || {};
  const ratingBySource = new Map((ratings || []).map(r => [r.source, r]));
  const rows = [];

  // Pre-group non-conditional valid evidence by channel for deterministic, PII-free per-source inspection
  const evByChannel = new Map();
  for (const e of aggregatedProfile?.evidence || []) {
    if (!e || e.state !== 'valid' || e.conditional) continue;
    if (!['MATCH', 'NOT_REPORTED'].includes(e.identity)) continue;
    if (!evByChannel.has(e.source)) evByChannel.set(e.source, []);
    evByChannel.get(e.source).push(e);
  }

  const pickVal = (list, field) => list.find(e => e.field === field)?.value ?? null;
  const normCC = v => {
    const up = String(v || '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(up) ? up : null;
  };

  const sourcesMeta = aggregatedProfile?.sources || {};
  for (const [ch, st] of Object.entries(channelStates)) {
    if (!st || st === 'not_sampled') continue;
    const qfMode = sourcesMeta[ch]?.quotaFallback;
    const displayState = st === 'parsed'
      ? (qfMode === 'stale_cache' ? 'stale_quota' : qfMode === 'fresh_cache' ? 'cached_quota' : 'parsed')
      : String(st).slice(0, 32);
    const item = {
      source: sourceCode(ch),
      channel: ch,
      state: displayState,
    };
    const list = evByChannel.get(ch) || [];
    if (st === 'parsed' && list.length) {
      const cc = normCC(pickVal(list, 'geo.country')) || normCC(pickVal(list, 'geo.reported_country'));
      if (cc) item.country = cc;
      const regC = normCC(pickVal(list, 'geo.registered_country')) || normCC(pickVal(list, 'geo.asn_country'));
      if (regC) item.regCountry = regC;

      const rawType = pickVal(list, 'type.asn') || pickVal(list, 'type.company') ||
        pickVal(list, 'type.usage') || pickVal(list, 'type.connection');
      if (typeof rawType === 'string' && rawType.trim()) {
        item.type = rawType.trim().toLowerCase().replace(/[^a-z0-9/_ -]/g, '').slice(0, 32);
      }

      const rating = ratingBySource.get(ch);
      if (rating) {
        item.score = `${rating.score} (${rating.level})`;
      } else if (ch === 'virustotal_api') {
        const mal = pickVal(list, 'info.engine_malicious');
        const susp = pickVal(list, 'info.engine_suspicious');
        if (Number.isSafeInteger(mal)) item.score = susp > 0 ? `Mal:${mal} Susp:${susp}` : `Mal:${mal}`;
      } else if (ch === 'otx_api') {
        const p = pickVal(list, 'info.pulse_count');
        if (Number.isSafeInteger(p)) item.score = `Pulse:${p}`;
      }

      const detectedFlags = [];
      for (const e of list) {
        if (e.field.startsWith('factor.') && e.value === true) {
          const fname = e.field.slice(7);
          if (fname && !detectedFlags.includes(fname)) detectedFlags.push(fname);
          if (detectedFlags.length >= 8) break;
        }
      }
      if (detectedFlags.length) item.flags = detectedFlags;
    }
    rows.push(item);
    if (rows.length >= 20) break;
  }

  // Sort: parsed (including quota-fallback cache) + rated first, then parsed unrated, then skipped/rejected
  const isParsedState = s => s === 'parsed' || s === 'cached_quota' || s === 'stale_quota';
  rows.sort((a, b) => {
    const rank = r => (isParsedState(r.state) ? (ratingBySource.has(r.channel) ? 0 : 1) : 2);
    return rank(a) - rank(b) || a.source.localeCompare(b.source);
  });
  return rows;
}

function buildQuotaFallbackSummary(aggregatedProfile) {
  const sources = aggregatedProfile?.sources || {};
  const list = [];
  for (const [ch, meta] of Object.entries(sources)) {
    if (!meta || (meta.quotaFallback !== 'fresh_cache' && meta.quotaFallback !== 'stale_cache')) continue;
    list.push({
      source: sourceCode(ch),
      mode: meta.quotaFallback,
      reason: String(meta.fallbackReason || 'DAILY_SOFT_CAP').slice(0, 32),
      ...(typeof meta.observedAt === 'string' ? { observedAt: meta.observedAt } : {}),
    });
  }
  list.sort((a, b) => a.source.localeCompare(b.source));
  return list.slice(0, 20);
}

// Evaluate admission decision under the 4-tier Risk Policy (tag-only / balanced / strict / custom)
function evaluateRiskPolicyDecision({
  config,
  grade,
  riskScore,
  ratings,
  signals,
}) {
  const activeFactorSet = new Set(config.riskFactors || []);
  const triggeredFactorEntries = [];
  const triggeringSources = new Set();

  for (const [cat, rawSources] of Object.entries(signals.byCategory || {})) {
    if (!activeFactorSet.has(cat)) continue;
    for (const s of rawSources) {
      triggeringSources.add(s);
      triggeredFactorEntries.push(`${sourceCode(s)}:${cat}`);
    }
  }

  const ratingRisk = ratings.filter(r => r.level === 'Risk');
  for (const r of ratingRisk) triggeringSources.add(r.source);

  const riskReasons = unique([...ratingRisk.map(r => r.reason), ...triggeredFactorEntries]);
  const riskSourceCount = triggeringSources.size;

  const hasSevereSingle = signals.hardMalicious.some(h => SEVERE_SINGLE_SOURCE_CATEGORIES.has(h.category));
  const uniqueHardSources = new Set(signals.hardMalicious.flatMap(h => h.rawSources || []));
  const hasMultiHardMalicious = uniqueHardSources.size >= 2;

  if (!config.filterRisk || config.riskPolicyMode === 'tag-only') {
    return { blocked: false, riskReasons, riskSourceCount, policyAction: 'accept', blockReasons: [] };
  }

  if (config.riskPolicyMode === 'strict') {
    const blocked = riskReasons.length >= 1;
    return {
      blocked,
      riskReasons,
      riskSourceCount,
      policyAction: blocked ? 'reject_risk' : 'accept',
      blockReasons: blocked ? riskReasons : [],
    };
  }

  if (config.riskPolicyMode === 'balanced') {
    const blockReasons = [];
    if (hasSevereSingle) {
      blockReasons.push(...signals.hardMalicious.filter(h => SEVERE_SINGLE_SOURCE_CATEGORIES.has(h.category)).map(h => `Severe:${h.category}`));
    }
    if (hasMultiHardMalicious) blockReasons.push('MultiSourceMalicious');
    if (riskSourceCount >= 2) blockReasons.push(`RiskConsensus(${riskSourceCount})`);
    if (typeof riskScore === 'number' && riskScore >= 80 && riskSourceCount >= 1) {
      blockReasons.push(`HighScore(${riskScore})`);
    }
    const blocked = blockReasons.length > 0;
    return {
      blocked,
      riskReasons,
      riskSourceCount,
      policyAction: blocked ? 'reject_risk' : 'accept',
      blockReasons: unique(blockReasons),
    };
  }

  // `custom` mode: user-controlled maxRiskScore + blocked factors + minRiskSources + minAllowedGrade!
  const blockReasons = [];
  if (typeof riskScore === 'number' && typeof config.maxRiskScore === 'number' && config.maxRiskScore < 100 && riskScore > config.maxRiskScore) {
    blockReasons.push(`Score>${config.maxRiskScore}(${riskScore})`);
  }
  if (riskReasons.length > 0 && riskSourceCount >= config.minRiskSources) {
    blockReasons.push(...riskReasons);
  }
  if (config.minAllowedGrade && config.minAllowedGrade !== 'any' && grade !== 'unknown') {
    if ((GRADE_RANK[grade] ?? 0) < (GRADE_RANK[config.minAllowedGrade] ?? 0)) {
      blockReasons.push(`Grade<${config.minAllowedGrade}(${grade})`);
    }
  }
  const blocked = blockReasons.length > 0;
  return {
    blocked,
    riskReasons,
    riskSourceCount,
    policyAction: blocked ? 'reject_risk' : 'accept',
    blockReasons: unique(blockReasons),
  };
}

function rateQuality(score, ratings, hard, minTrustSources) {
  const uniqueHardSources = new Set((hard || []).flatMap(h => h.rawSources || []));
  if (hard.some(h => SEVERE_SINGLE_SOURCE_CATEGORIES.has(h.category)) || score >= 80 ||
      uniqueHardSources.size >= 2) return 'high_risk';
  if (hard.length || score >= 56) return 'elevated';
  if (!ratings.length || score == null) return 'unknown';
  if (score <= 25 && ratings.every(r => r.level === 'Clean') && ratings.length >= minTrustSources) return 'clean';
  return 'moderate';
}

function legacyQuality(grade, policy) {
  if (grade === 'high_risk' || policy.blocked || policy.riskReasons.length) return 'Risk';
  return grade === 'clean' ? 'Trust' : grade === 'unknown' ? 'Unrated' : 'Normal';
}

export function evaluateProfileVerdict(aggregatedProfile, config, declaredNodeForm = null) {
  const view = aggregatedProfile?.aggregation?.decision || aggregatedProfile?.aggregation?.baseline;
  if (!view) {
    return {
      version: IPLENS_VERSION,
      grade: 'unknown',
      qualityVerdict: 'Unrated',
      networkIdentity: 'UnkIP',
      ipType: 'unknown',
      riskScore: null,
      confidence: 'none',
      riskFlags: [],
      riskReasons: [],
      blockReasons: [],
      cautionReasons: [],
      cleanSources: [],
      ratingValidCount: 0,
      geoConsensus: { country: '', candidate: '', votes: 0, valid: 0, sources: [], reason: 'NoGeoEvidence' },
      networkDetail: { verdict: 'UnkIP', ipType: 'unknown', reason: 'NoEvidence', counts: {}, votes: [] },
      attributes: { country: null, ipType: 'unknown', riskScore: null },
      profile: null,
      accepted: true,
      policyAction: 'accept',
    };
  }

  const ratings = classifySourceRatings(view, config.scoreThresholds);
  const signals = collectAllSignals(view);
  const compactInd = buildCompactIndicators(view);
  const caution = ratings.filter(r => r.level === 'Caution');
  const clean = ratings.filter(r => r.level === 'Clean');
  const cautionReasons = unique(caution.map(r => r.reason));

  // Weighted Two-Component Risk Score (`iplens.v2` calibrated across all 15 official APIs + free Web APIs):
  // Preserves high sensitivity when >=2 sources corroborate risk, while dampening an uncorroborated
  // single-source outlier (e.g. IPQS +75 proxy baseline or lone Scamalytics spike against >=2 Clean sources).
  const weightedSum = ratings.reduce((acc, r) => acc + r.score * r.weight, 0);
  const weightTotal = ratings.reduce((acc, r) => acc + r.weight, 0);
  const sortedScores = ratings.map(r => r.score).sort((a, b) => b - a);
  const maxScore = sortedScores.length ? sortedScores[0] : null;
  const secondScore = sortedScores.length >= 2 ? sortedScores[1] : null;
  const uniqueHardSources = new Set(signals.hardMalicious.flatMap(h => h.rawSources || []));
  const hasSevere = signals.hardMalicious.some(h => SEVERE_SINGLE_SOURCE_CATEGORIES.has(h.category));
  const hasMultiHard = uniqueHardSources.size >= 2;
  const hasHardMalicious = signals.hardMalicious.length > 0;

  let riskScore = null;
  let scoreBasis = 'weighted';
  if (ratings.length > 0 && weightTotal > 0) {
    const weightedMean = weightedSum / weightTotal;
    if (ratings.length === 1) {
      riskScore = clamp100(maxScore);
    } else if (ratings.length >= 3 && secondScore < 45) {
      riskScore = clamp100(0.55 * weightedMean + 0.25 * maxScore + 0.20 * secondScore);
      scoreBasis = 'outlier_damped';
    } else {
      riskScore = clamp100(0.45 * weightedMean + 0.55 * maxScore);
    }
  }
  if (hasSevere) {
    if ((riskScore ?? 0) < 88) scoreBasis = 'severe_floor';
    riskScore = Math.max(riskScore ?? 0, 88);
  } else if (hasMultiHard) {
    if ((riskScore ?? 0) < 88) scoreBasis = 'multi_hard_floor';
    riskScore = Math.max(riskScore ?? 0, 88);
  } else if (hasHardMalicious) {
    if ((riskScore ?? 0) < 62) scoreBasis = 'single_hard_floor';
    riskScore = Math.max(riskScore ?? 0, 62);
  }

  const confidence = ratings.length >= 3 ? 'high' : ratings.length === 2 ? 'medium' : ratings.length === 1 ? 'low' : 'none';

  const grade = rateQuality(riskScore, ratings, signals.hardMalicious, config.minTrustSources);

  const policyRes = evaluateRiskPolicyDecision({ config, grade, riskScore, ratings, signals });

  const qualityVerdict = legacyQuality(grade, policyRes);

  const networkDetail = evaluateNetworkIdentity(view, declaredNodeForm);
  const geoConsensus = evaluateGeoConsensus(view, config.geoMinVotes);

  const asn = parseAsnNumber(pickTopFact(view, 'info.asn'));
  const org = pickTopDisplayFact(view, 'info.company') || pickTopDisplayFact(view, 'info.asn_org') || pickTopDisplayFact(view, 'info.isp');
  const region = pickTopDisplayFact(view, 'geo.region', true);
  const city = pickTopDisplayFact(view, 'geo.city', true);
  const continent = pickTopFact(view, 'geo.continent');
  const registeredCountry = pickTopFact(view, 'geo.registered_country');
  const asnCountry = pickTopFact(view, 'geo.asn_country');
  const measuredCountry = geoConsensus.country || (
    geoConsensus.valid === 1 && geoConsensus.candidate ? geoConsensus.candidate : null
  );

  const normIso = code => {
    const up = String(code || '').trim().toUpperCase();
    return up === 'UK' ? 'GB' : (/^[A-Z]{2}$/.test(up) ? up : '');
  };
  const asnType = pickTopType(view, 'type.asn');
  const companyType = pickTopType(view, 'type.company');
  const usageType = pickTopType(view, 'type.usage');
  const connectionType = pickTopType(view, 'type.connection');

  // Native vs Broadcast IP cross-check: prioritize authoritative RIR registered_country (MaxMind)
  // when available; fall back to ASN registration country (ipapi/iplocate) otherwise.
  const normMeasured = normIso(measuredCountry);
  const normReg = normIso(registeredCountry);
  const normAsn = normIso(asnCountry);
  let nativeStatus = 'unknown';
  if (normMeasured) {
    if (normReg) nativeStatus = normReg === normMeasured ? 'yes' : 'no';
    else if (normAsn) nativeStatus = normAsn === normMeasured ? 'yes' : 'no';
  }

  // Dual-ISP precision check: both ASN & company/usage are ISP/residential with zero hosting conflict,
  // or strong multi-source consumer/ISP consensus without hosting conflict.
  const isIspLike = t => t === 'isp' || t === 'residential' || t === 'mobile';
  const hasHostingType = asnType === 'hosting' || companyType === 'hosting' || usageType === 'hosting';
  const hasDualTypeAlignment = isIspLike(asnType) && (isIspLike(companyType) || isIspLike(usageType));
  const dualIsp = !hasHostingType && networkDetail.verdict === 'ISPIP' &&
    (hasDualTypeAlignment || networkDetail.counts.C >= 2 || networkDetail.counts.I >= 2)
    ? 'yes'
    : (networkDetail.verdict === 'HostIP' || hasHostingType)
      ? 'no'
      : 'unknown';

  // Separate benign Apple iCloud Private Relay trait (never treated as VPN/malicious risk).
  const privacyRelay = Boolean(view?.factors?.icloud_relay?.bySource &&
    Object.values(view.factors.icloud_relay.bySource).some(e => e.state === 'detected'));

  // Profile-inferred AI suitability advisory (zero active AI probing; purely derived from cached IP intelligence).
  const hasResProxy = signals.allDetectedFlags.includes('residential_proxy');
  // Pseudo-residential signal: ipx.al pseudo-resi/residential_proxy flag OR mixed consumer-vs-hosting conflict where majority is hosting.
  const pseudoResidential = Boolean(hasResProxy ||
    (networkDetail.verdict === 'HostIP' && networkDetail.counts.H >= 2 && (networkDetail.counts.C >= 1 || networkDetail.counts.I >= 1)));
  let aiSuitability = 'unknown';
  if (normMeasured && AI_RESTRICTED_COUNTRIES.has(normMeasured)) {
    aiSuitability = 'restricted';
  } else if (grade === 'high_risk') {
    aiSuitability = 'restricted';
  } else if (grade === 'clean' && nativeStatus !== 'no' && !hasResProxy &&
      (dualIsp === 'yes' || networkDetail.ipType === 'residential' || networkDetail.ipType === 'mobile')) {
    aiSuitability = 'high';
  } else if (grade === 'elevated' || nativeStatus === 'no' || hasResProxy) {
    aiSuitability = 'caution';
  } else if (grade === 'clean' || grade === 'moderate') {
    aiSuitability = 'standard';
  }

  // Measured vendor extracted strictly from IPLens-measured ASN/ISP (never guessed from node name)
  const measuredVendor = typeof org === 'string' ? (
    /\bDMIT\b/i.test(org) ? 'DMIT'
      : /\bCloudflare\b/i.test(org) ? 'Cloudflare'
        : /\b(?:Amazon|AWS)\b/i.test(org) ? 'AWS'
          : /\bGoogle\b/i.test(org) ? 'GCP'
            : /\bMicrosoft\b/i.test(org) ? 'Azure'
              : /\bOracle\b/i.test(org) ? 'Oracle'
                : /\bAlibaba\b/i.test(org) ? 'Alibaba'
                  : /\bTencent\b/i.test(org) ? 'Tencent'
                    : /\bKDDI\b/i.test(org) ? 'KDDI'
                      : /\bNTT\b/i.test(org) ? 'NTT'
                        : /\bSoftBank\b/i.test(org) ? 'SoftBank'
                          : /\b(?:HiNet|Chunghwa)\b/i.test(org) ? 'Hinet'
                            : /\b(?:HKT|PCCW)\b/i.test(org) ? 'HKT'
                              : /\bHetzner\b/i.test(org) ? 'Hetzner'
                                : /\bOVH/i.test(org) ? 'OVH'
                                  : /\bVultr|Choopa\b/i.test(org) ? 'Vultr'
                                    : /\bDigitalOcean\b/i.test(org) ? 'DigitalOcean'
                                      : null
  ) : null;

  const attributes = {
    country: measuredCountry && /^[A-Z]{2}$/.test(measuredCountry) ? measuredCountry : null,
    ipType: networkDetail.ipType,
    riskScore,
    ...(signals.allDetectedFlags.length ? { riskFlags: signals.allDetectedFlags.slice(0, 50) } : {}),
    ...(asn ? { asn } : {}),
    ...(typeof org === 'string' && org.trim() ? { isp: org.trim().slice(0, 100) } : {}),
    ...(measuredVendor ? { vendor: measuredVendor } : {}),
    ...(typeof region === 'string' && region.trim() ? { region: region.trim().slice(0, 100) } : {}),
    native: nativeStatus,
    dualIsp,
  };

  const quotaFallback = buildQuotaFallbackSummary(aggregatedProfile);
  // Complete Standardized Canonical IPProfile (preserves all normalized fields across channels!)
  const profile = {
    schemaVersion: 2,
    ip: aggregatedProfile?.ip || null,
    geo: {
      country: attributes.country,
      consensus: geoConsensus,
      continent: continent || null,
      region: attributes.region || null,
      city: typeof city === 'string' ? city.slice(0, 100) : null,
      registeredCountry: registeredCountry || null,
      asnCountry: asnCountry || null,
    },
    network: {
      asn: asn || null,
      org: attributes.isp || null,
      ipType: networkDetail.ipType,
      identity: networkDetail.verdict,
      native: nativeStatus,
      dualIsp,
      privacyRelay,
      pseudoResidential,
      asnType,
      companyType,
      usageType,
      connectionType,
    },
    reputation: {
      riskScore,
      riskModel: 'iplens.v2',
      scoreBasis,
      grade,
      legacyQuality: qualityVerdict,
      confidence,
      sourceCount: ratings.length,
      breakdown: ratings.map(r => ({ source: sourceCode(r.source), score: r.score, level: r.level })),
    },
    advisory: {
      aiSuitability,
      basis: 'profile-inferred',
    },
    signals: {
      hardMalicious: signals.hardMalicious,
      traits: signals.traits,
    },
    indicators: view.indicators || {},
    indicatorSummary: compactInd,
    byChannel: buildByChannelSummary(aggregatedProfile, view, ratings),
    channelStates: aggregatedProfile?.status?.channelStates || {},
    ...(quotaFallback.length ? { quotaFallback } : {}),
  };

  return {
    version: IPLENS_VERSION,
    grade,
    qualityVerdict,
    networkIdentity: networkDetail.verdict,
    ipType: networkDetail.ipType,
    riskScore,
    confidence,
    riskFlags: signals.allDetectedFlags,
    riskReasons: policyRes.riskReasons,
    blockReasons: policyRes.blockReasons,
    cautionReasons,
    cleanSources: clean.map(r => r.source),
    ratingValidCount: ratings.length,
    geoConsensus,
    networkDetail,
    attributes,
    profile,
    accepted: !policyRes.blocked,
    policyAction: policyRes.policyAction,
  };
}

// Pure Zero-Network Dry-Run Policy Simulator for ProxyFlow HTML Workbench (all 4 tiers!)
export function simulateIPLensPolicy(nodes = [], rawConfig = {}, now = Date.now()) {
  const config = parseIPLensConfig(rawConfig);
  const exemptSources = new Set(config.exemptSources);
  const exemptIds = new Set(config.exemptIds);

  // Same-fingerprint exemption propagation: if any copy matches exemption, protect all copies with same ID!
  const protectedIds = new Set(exemptIds);
  for (const node of nodes) {
    const src = node.sourceId || node._subName || '';
    const nm = String(node.name || '');
    const hit = exemptSubscription(node) || node.detection?.status === 'exempt' || exemptSources.has(src)
      || (node.id && exemptIds.has(node.id))
      || config.exemptNameKeywords.some(kw => kw && nm.toLowerCase().includes(kw.toLowerCase()));
    if (hit && node.id) protectedIds.add(node.id);
  }

  const items = [];
  const counts = {
    total: nodes.length,
    exempt: 0,
    accepted: 0,
    rejectedRisk: 0,
    rejectedUpstream: 0,
    clean: 0,
    moderate: 0,
    elevated: 0,
    high_risk: 0,
    unknown: 0,
    geoWouldCorrect: 0,
  };

  for (const node of nodes) {
    const source = node.sourceId || node._subName || '';
    const name = String(node.name || '');
    const id = node.id || '';
    const priorRejected = node.eligibility?.accepted === false || node._pw?.accepted === false;

    const isExempt = exemptSubscription(node) || node.detection?.status === 'exempt' || exemptSources.has(source)
      || (id && protectedIds.has(id))
      || config.exemptNameKeywords.some(kw => kw && name.toLowerCase().includes(kw.toLowerCase()))
      || (!config.detectChain && (Boolean(node.dialer) || /@Chain-/i.test(name)));

    if (priorRejected) {
      counts.rejectedUpstream++;
      items.push({
        id, name, source,
        status: 'upstream_rejected',
        grade: 'high_risk',
        qualityVerdict: node._pw?.iplens?.qualityVerdict || 'Risk',
        networkIdentity: node._pw?.iplens?.networkIdentity || 'UnkIP',
        riskScore: node.attributes?.riskScore ?? null,
        riskReasons: node._pw?.iplens?.riskReasons || ['UpstreamRejected'],
        blockReasons: ['UpstreamRejected'],
        accepted: false,
        action: 'keep_rejected',
        geoSuggestion: null,
        evidenceMode: 'historical',
      });
      continue;
    }

    if (isExempt) {
      counts.exempt++;
      counts.accepted++;
      items.push({
        id, name, source,
        status: 'exempt',
        grade: 'exempt',
        qualityVerdict: 'Exempt',
        networkIdentity: 'UnkIP',
        riskScore: null,
        riskReasons: [],
        blockReasons: [],
        accepted: true,
        action: 'exempt_protected',
        geoSuggestion: null,
        evidenceMode: 'exempt',
      });
      continue;
    }

    const attrs = node.attributes || node._pw?.attributes || {};
    const det = node.detection || {};
    const fresh = det.status === 'ok' && (!det.expiresAt || Date.parse(det.expiresAt) > now);
    const flags = fresh && Array.isArray(attrs.riskFlags) ? attrs.riskFlags.map(f => String(f).toLowerCase()) : [];
    const score = fresh && typeof attrs.riskScore === 'number' ? attrs.riskScore : null;

    const byCategory = {};
    const hardMalicious = [];
    const profile = fresh ? attrs.qualityProfile : null;
    for (const f of flags) {
      const sources = profile?.signals?.find(signal => signal.category === f)?.sources;
      byCategory[f] = sources?.length ? sources : ['snapshot'];
      if (HARD_MALICIOUS_CATEGORIES.has(f)) hardMalicious.push({ category: f, count: byCategory[f].length });
    }
    const ratings = profile?.breakdown?.length
      ? profile.breakdown.map(r => ({ ...r, reason: r.source + ':' + r.score }))
      : score !== null ? [{ source: 'snapshot', score, level: score >= 80 ? 'Risk' : 'Unverified', reason: 'Score:' + score }] : [];
    // Older snapshots without individual ratings cannot prove a new trust threshold.
    const grade = fresh && !profile?.breakdown?.length && attrs.grade
      ? attrs.grade : rateQuality(score, ratings, hardMalicious, config.minTrustSources);

    const policyRes = evaluateRiskPolicyDecision({
      config,
      grade,
      riskScore: score,
      ratings,
      signals: { byCategory, hardMalicious, traits: [] },
    });

    counts[grade] = (counts[grade] || 0) + 1;
    if (policyRes.blocked) counts.rejectedRisk++;
    else counts.accepted++;

    const claimed = attrs.declaredCountry || '';
    const geoWouldCorrect = fresh && config.geoMode !== 'off' && attrs.regionCode && claimed && attrs.regionCode !== claimed;
    if (geoWouldCorrect) counts.geoWouldCorrect++;

    const qualityVerdict = legacyQuality(grade, policyRes);

    items.push({
      id, name, source,
      status: fresh ? 'projected_simulation' : (det.status || 'unknown'),
      grade,
      qualityVerdict,
      networkIdentity: attrs.ipType === 'residential' || attrs.ipType === 'mobile' ? 'ISPIP' : attrs.ipType === 'datacenter' ? 'HostIP' : 'UnkIP',
      riskScore: score,
      riskFlags: flags,
      riskReasons: policyRes.riskReasons,
      blockReasons: policyRes.blockReasons,
      accepted: !policyRes.blocked,
      action: policyRes.policyAction,
      geoSuggestion: geoWouldCorrect ? { from: claimed, to: attrs.regionCode, votes: 'snapshot' } : null,
      evidenceMode: fresh ? 'snapshot_projection' : 'no_fresh_evidence',
    });
  }

  return { config, counts, items };
}
