// IPLens Pure P2 Channel-Unit Evidence Aggregator
// Channels (never underlying datasets) are counting units. Full provenance via evidenceIndices.
import { canonicalIP } from './parser.mjs';

const sorted = a => [...new Set(a)].sort();
const groupBy = (a, fn) => {
  const m = new Map();
  for (const x of a) {
    const k = fn(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const slug = x => String(x).trim().toLowerCase().replace(/[\s-]+/g, '_');
const textKey = x => String(x).trim().replace(/\s+/g, ' ').toLowerCase();

const TYPE_NAMES = new Map(Object.entries({
  hosting: 'hosting',
  'data center/web hosting/transit': 'hosting',
  dch: 'hosting',
  isp: 'isp',
  'fixed line isp': 'isp',
  business: 'business',
  commercial: 'business',
  com: 'business',
  'content delivery network': 'cdn',
  cdn: 'cdn',
  mobile: 'mobile',
  'mobile isp': 'mobile',
  mob: 'mobile',
  residential: 'residential',
  education: 'education',
  government: 'government',
  organization: 'organization',
  satellite: 'satellite',
}));

const factorState = a => (
  a.some(x => x.value === true)
    ? (a.some(x => x.value === false) ? 'mixed' : 'detected')
    : (a.some(x => x.value === false) ? 'not_detected' : 'unknown')
);

function factorGroup(rows, expected) {
  const bySource = Object.fromEntries(
    [...groupBy(rows, x => x.source)].map(([s, a]) => [
      s,
      { state: factorState(a), evidenceIndices: a.map(x => x.index) },
    ])
  );
  for (const s of expected) {
    if (!Object.prototype.hasOwnProperty.call(bySource, s)) {
      bySource[s] = { state: 'unknown', evidenceIndices: [] };
    }
  }
  const counts = { detected: 0, not_detected: 0, mixed: 0, unknown: 0 };
  for (const r of Object.values(bySource)) counts[r.state]++;
  return {
    state: factorState(rows),
    counts,
    observedSources: Object.values(bySource).filter(x => x.state !== 'unknown').length,
    bySource,
    evidenceIndices: rows.map(x => x.index),
  };
}

function categorical(rows, convert = x => x) {
  const values = groupBy(rows, x => convert(x.value));
  const bySource = Object.fromEntries(
    [...groupBy(rows, x => x.source)].map(([s, a]) => [
      s,
      { values: sorted(a.map(x => convert(x.value))), evidenceIndices: a.map(x => x.index) },
    ])
  );
  const alternatives = [...values]
    .map(([value, a]) => ({
      value,
      reportedValues: sorted(a.map(x => String(x.value))),
      sources: sorted(a.map(x => x.source)),
      evidenceIndices: a.map(x => x.index),
    }))
    .sort((a, b) => b.sources.length - a.sources.length || String(a.value).localeCompare(String(b.value)));
  return {
    state: alternatives.length === 0 ? 'unknown' : alternatives.length === 1 ? 'single_value' : 'multiple_values',
    observedSources: Object.keys(bySource).length,
    withinSourceDifference: Object.values(bySource).some(x => x.values.length > 1),
    bySource,
    alternatives,
    evidenceIndices: rows.map(x => x.index),
  };
}

const FACT_FIELDS = [
  'info.asn',
  'info.org',
  'info.asn_org',
  'info.company',
  'info.isp',
  'geo.country',
  'geo.registered_country',
  'geo.asn_country',
  'geo.company_country',
  'geo.reported_country',
  'geo.continent',
  'geo.region',
  'geo.city',
];
const TYPE_FIELDS = ['type.asn', 'type.company', 'type.connection', 'type.usage'];

function makeView(rows, contract) {
  const byField = groupBy(rows, x => x.field);
  const get = f => byField.get(f) || [];
  const factors = {};
  const facts = {};
  const types = {};
  const scores = {};
  const tags = {};
  const indicators = {};

  const addTag = (tag, indices, kind, extra = {}) => {
    const prev = tags[tag];
    tags[tag] = {
      kind,
      evidenceIndices: [...new Set([...(prev?.evidenceIndices || []), ...indices])].sort((a, b) => a - b),
      ...extra,
    };
  };

  const allFactorFields = sorted(
    Object.values(contract.providers)
      .flatMap(p => p.fields.map(f => f.field))
      .filter(f => f.startsWith('factor.'))
  );

  for (const field of allFactorFields) {
    const expected = Object.entries(contract.providers)
      .filter(([, p]) => p.fields.some(f => f.field === field))
      .map(([s]) => s);
    const r = factorGroup(get(field).filter(x => typeof x.value === 'boolean'), expected);
    factors[field.slice(7)] = r;
    addTag(`${field}.${r.state}`, r.evidenceIndices, 'factor', { observedSources: r.observedSources });
  }

  for (const f of FACT_FIELDS) {
    const r = categorical(get(f), ['geo.region', 'geo.city', 'info.org', 'info.asn_org', 'info.company', 'info.isp'].includes(f) ? textKey : x => x);
    facts[f] = r;
    if (r.state === 'single_value' && ['geo.country', 'info.asn'].includes(f)) {
      addTag(`${f}.${slug(r.alternatives[0].value)}`, r.evidenceIndices, 'reported_fact');
    } else if (r.state === 'multiple_values' && f === 'geo.country') {
      addTag('geo.country.mixed', r.evidenceIndices, 'fact_difference');
    }
  }

  for (const f of TYPE_FIELDS) {
    const a = get(f);
    const known = a.filter(x => TYPE_NAMES.has(textKey(x.value)));
    const unknown = a.filter(x => !TYPE_NAMES.has(textKey(x.value)));
    const r = categorical(known, x => TYPE_NAMES.get(textKey(x)));
    types[f] = {
      ...r,
      unmapped: unknown.map(x => ({ value: x.value, source: x.source, evidenceIndex: x.index })),
    };
    const scope = f.slice(5);
    for (const v of r.alternatives) addTag(`network.${scope}.${v.value}`, v.evidenceIndices, 'scoped_type');
  }

  if (factors.hosting) {
    addTag(`network.hosting.${factors.hosting.state}`, factors.hosting.evidenceIndices, 'hosting_factor');
  }

  for (const [s, a] of groupBy(rows.filter(x => x.field.startsWith('scores.')), x => x.source)) {
    scores[s] = {};
    for (const [f, b] of groupBy(a, x => x.field)) {
      scores[s][f.slice(7)] = b.map(x => ({ value: x.value, evidenceIndex: x.index }));
    }
  }
  // Bridge iphub_api info.block_class (0=residential/clean, 1=non-residential/proxy, 2=mixed) into scores.iphub_api.block
  const ihBlocks = get('info.block_class').filter(x => x.source === 'iphub_api' && Number.isSafeInteger(x.value));
  if (ihBlocks.length) {
    scores.iphub_api = scores.iphub_api || {};
    scores.iphub_api.block = ihBlocks.map(x => ({ value: x.value, evidenceIndex: x.index }));
  }

  const gradeMap = new Map([
    ['very low', 'very_low'], ['low', 'low'], ['medium', 'medium'],
    ['elevated', 'elevated'], ['high', 'high'], ['very high', 'very_high'],
  ]);
  for (const e of rows) {
    let grade = null;
    if (e.source === 'scamalytics_api' && e.field === 'scores.fraud_level') grade = e.value;
    else if (e.source === 'dbip_web' && e.field === 'scores.threat_level') grade = e.value;
    else if (e.source === 'ipapi_api' && ['scores.company_abuse', 'scores.asn_abuse'].includes(e.field) && isObj(e.value)) {
      grade = e.value.label;
    }
    if (typeof grade === 'string' && gradeMap.has(textKey(grade))) {
      addTag(`risk.${e.source}.${e.field.slice(7)}.${gradeMap.get(textKey(grade))}`, [e.index], 'native_grade', { source: e.source });
    }
  }

  for (const [s, field, label] of [
    ['virustotal_api', 'info.engine_malicious', 'malicious_engine_hit'],
    ['virustotal_api', 'info.engine_suspicious', 'suspicious_engine_hit'],
    ['otx_api', 'info.pulse_count', 'pulse_hit'],
    ['abuseipdb_api', 'info.report_count', 'report_exists'],
    ['abuseipdb_api', 'info.reporter_count', 'reporter_count'],
  ]) {
    const a = get(field).filter(x => x.source === s && Number.isSafeInteger(x.value) && x.value >= 0);
    if (a.length) {
      indicators[`${s}.${label}`] = a.map(x => ({ value: x.value, evidenceIndex: x.index }));
      if (label !== 'reporter_count' && a.some(x => x.value > 0)) {
        addTag(`intel.${s}.${label}`, a.filter(x => x.value > 0).map(x => x.index), 'historical_indicator', { source: s });
      }
    }
  }
  const abWhite = get('info.whitelisted').filter(x => x.source === 'abuseipdb_api' && typeof x.value === 'boolean');
  if (abWhite.length) {
    indicators['abuseipdb_api.whitelisted'] = abWhite.map(x => ({ value: x.value, evidenceIndex: x.index }));
  }

  return { factors, facts, types, scores, indicators, tags: Object.keys(tags).sort(), tagDetails: tags };
}

export function aggregateEvidenceProfile(profile, contract, { asOf, ttlHours = 168, staleGraceHours = 0, exempt = false } = {}) {
  if (exempt || Object.values(profile?.sources || {}).some(s => s.reason === 'EXEMPT')) {
    return {
      schemaVersion: '1.0.0-iplens',
      ip: null,
      family: null,
      contractVersion: contract.version,
      sources: {},
      evidence: [],
      aggregation: null,
      tags: ['status.exempt'],
      status: { exempt: true },
    };
  }
  if (!canonicalIP(profile?.ip) || !Array.isArray(profile?.evidence) || !isObj(profile.sources)) {
    throw new Error('INVALID_PROFILE');
  }
  const at = typeof asOf === 'string' ? Date.parse(asOf) : Number(asOf);
  if (!Number.isFinite(at) || !Number.isFinite(ttlHours) || ttlHours <= 0) {
    throw new Error('EXPLICIT_ASOF_AND_TTL_REQUIRED');
  }
  const ttlMs = ttlHours * 3600 * 1000;
  const staleGraceMs = Math.max(0, Number(staleGraceHours) || 0) * 3600 * 1000;
  const registry = Object.keys(contract.providers);
  const channelStates = {};
  const rows = [];
  const evidenceState = { fresh: 0, stale: 0, staleFallback: 0, invalidTime: 0, provisional: 0, conditional: 0 };

  for (const s of registry) {
    const r = profile.sources[s];
    channelStates[s] = !r ? 'not_sampled' : r.state === 'parsed' ? 'parsed' : (r.reason || r.state);
  }

  for (const [index, e] of profile.evidence.entries()) {
    if (
      !Object.prototype.hasOwnProperty.call(contract.providers, e.source) ||
      profile.sources[e.source]?.state !== 'parsed' ||
      e.state !== 'valid' ||
      !['MATCH', 'NOT_REPORTED'].includes(e.identity)
    ) continue;
    const t = Date.parse(e.observedAt);
    if (!Number.isFinite(t) || t > at) {
      evidenceState.invalidTime++;
      continue;
    }
    if (at - t >= ttlMs) {
      const allowQuotaGrace = profile.sources[e.source]?.quotaFallback === 'stale_cache' &&
        staleGraceMs > 0 && (at - t) < (ttlMs + staleGraceMs);
      if (!allowQuotaGrace) {
        evidenceState.stale++;
        continue;
      }
      evidenceState.staleFallback++;
    } else {
      evidenceState.fresh++;
    }
    if (e.provisional) evidenceState.provisional++;
    if (e.conditional) evidenceState.conditional++;
    rows.push({ ...e, index });
  }

  const baselineRows = rows.filter(e => e.identity === 'MATCH' && !e.provisional && !e.conditional);
  const baseline = makeView(baselineRows, contract);
  const observed = makeView(rows, contract);

  return {
    ...profile,
    aggregation: {
      version: '1.0.0',
      asOf: new Date(at).toISOString(),
      ttlHours,
      sourceUnit: 'acquisition_channel',
      baseline,
      observed,
      // Preserve provisional target lookups (e.g. IPQS) independently of plan-gated fields.
      decision: evidenceState.conditional ? makeView(rows.filter(e => !e.conditional), contract) : observed,
    },
    tags: baseline.tags,
    observedTags: observed.tags,
    status: {
      ...profile.status,
      exempt: false,
      channelStates,
      registeredChannels: registry.length,
      currentChannels: sorted(rows.map(e => e.source)).length,
      baselineChannels: sorted(baselineRows.map(e => e.source)).length,
      evidenceState,
      baselineEvidence: baselineRows.length,
      observedEvidence: rows.length,
    },
  };
}
