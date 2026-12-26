// IPLens Pure P1 Parser & Canonical IP / Identity / Self-Egress Verification
// Inherited and evolved from IPQuality Next P1 (zero network, zero storage).
const own = (o, k) => o != null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const MISSING = Symbol('missing');
const getPath = (o, path) => path.reduce((v, k) => (own(v, k) ? v[k] : MISSING), o);

export function canonicalIP(s) {
  if (typeof s !== 'string' || s !== s.trim() || s.includes('%')) return null;
  const parseV4 = x => {
    const a = x.split('.');
    return a.length === 4 && a.every(t => /^(0|[1-9]\d{0,2})$/.test(t) && +t <= 255)
      ? a.map(Number)
      : null;
  };
  if (!s.includes(':')) return parseV4(s)?.join('.') ?? null;
  let t = s.toLowerCase();
  if (t.includes('.')) {
    const i = t.lastIndexOf(':');
    const a = parseV4(t.slice(i + 1));
    if (!a) return null;
    t = t.slice(0, i + 1) + ((a[0] << 8) | a[1]).toString(16) + ':' + ((a[2] << 8) | a[3]).toString(16);
  }
  const parts = t.split('::');
  if (parts.length > 2) return null;
  const sides = parts.map(p => (p ? p.split(':') : []));
  const n = sides.flat().length;
  if (parts.length === 1 ? n !== 8 : n >= 8) return null;
  if (sides.flat().some(x => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  const a = parts.length === 1 ? sides[0] : [...sides[0], ...Array(8 - n).fill('0'), ...sides[1]];
  return a.map(x => parseInt(x, 16).toString(16).padStart(4, '0')).join(':');
}

export function isPublicTargetIP(ip) {
  const c = canonicalIP(ip);
  if (!c) return false;
  if (c.includes(':')) {
    const first = parseInt(c.split(':')[0], 16);
    return first >= 0x2000 && first < 0x4000
      && !/^2001:(?:0db8|0000|0002|0010|0020):/.test(c)
      && !/^2002:/.test(c)
      && !/^3fff:/.test(c)
      && !/^2001:000[0-9a-f]:/.test(c);
  }
  const [a, b, , d] = c.split('.').map(Number);
  return a > 0 && a < 224 && a !== 10 && a !== 127
    && !(a === 100 && b >= 64 && b <= 127)
    && !(a === 169 && b === 254)
    && !(a === 172 && b >= 16 && b <= 31)
    && !(a === 192 && (b === 168 || b === 0 || (b === 88 && d === 99)))
    && !(a === 198 && (b === 18 || b === 19 || (b === 51 && d === 100)))
    && !(a === 203 && b === 0 && d === 113);
}

const decimalRe = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const restrictedRe = /^(?:premium|professional|enterprise|paid|upgrade|subscription|not available (?:on|with)|requires? (?:a |an )?(?:paid|premium|professional|enterprise))\b/i;

export function normalizeField(raw, type, field = '') {
  const res = (state, value = null) => ({ state, value });
  if (raw === MISSING) return res('missing');
  if (raw === null) return res('null');
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s || /^(?:n\/a|unknown|null|undefined|-)$/i.test(s)) return res('empty');
    if (restrictedRe.test(s)) return res('restricted');
  }
  let v = raw;
  let ok = false;
  switch (type) {
    case 'bool':
      if (typeof v === 'boolean') ok = true;
      else if (typeof v === 'string' && ['true', 'false', 'yes', 'no'].includes(v.trim().toLowerCase())) {
        v = ['true', 'yes'].includes(v.trim().toLowerCase());
        ok = true;
      }
      break;
    case 'text':
      ok = typeof v === 'string';
      if (ok) v = v.trim();
      break;
    case 'country':
      ok = typeof v === 'string' && /^[a-z]{2}$/i.test(v);
      if (ok) {
        const up = v.toUpperCase();
        v = up === 'GB' ? 'UK' : up;
      }
      break;
    case 'continent':
      ok = typeof v === 'string' && /^(AF|AN|AS|EU|NA|OC|SA)$/i.test(v);
      if (ok) v = v.toUpperCase();
      break;
    case 'number':
      ok = typeof v === 'number' && Number.isFinite(v);
      break;
    case 'decimal':
      if (typeof v === 'string' && decimalRe.test(v.trim())) v = Number(v);
      ok = typeof v === 'number' && Number.isFinite(v);
      break;
    case 'count':
      ok = Number.isSafeInteger(v) && v >= 0;
      break;
    case 'percent':
      ok = typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
      break;
    case 'asn':
    case 'asn_prefix': {
      const re = type === 'asn' ? /^(?:AS)?(\d+)$/i : /^(?:AS)?(\d+)(?:\s+.*)?$/i;
      const m = String(v).match(re);
      ok = !!m && ['string', 'number'].includes(typeof v) && Number(m[1]) > 0 && Number(m[1]) <= 4294967295;
      if (ok) v = 'AS' + Number(m[1]);
      break;
    }
    case 'ratio_label': {
      const m = typeof v === 'string' && v.match(/^(\d+(?:\.\d+)?)\s*\(([^()]+)\)$/);
      ok = !!m && +m[1] >= 0 && +m[1] <= 1;
      if (ok) v = { ratio: +m[1], label: m[2].trim() };
      break;
    }
    case 'array':
      ok = Array.isArray(v);
      break;
    default:
      throw new Error('UNKNOWN_MAPPING_TYPE:' + type);
  }
  if (ok && field === 'geo.latitude') ok = v >= -90 && v <= 90;
  if (ok && field === 'geo.longitude') ok = v >= -180 && v <= 180;
  if (ok && field === 'geo.accuracy_km') ok = v >= 0;
  return ok ? res('valid', v) : res('type_mismatch');
}

const successStatuses = new Set(['DATA_OK', 'DATA_AUTH_UNVERIFIED', 'LIVE_OK', 'CORE_FIELDS_PASS', 'PARTIAL_FIELDS']);

export function parseProviderResponse(contract, envelope, options = {}) {
  const base = {
    source: envelope?.source ?? null,
    target: envelope?.target ?? null,
    observedAt: envelope?.observedAt ?? null,
    observedAtPrecision: envelope?.observedAtPrecision ?? 'local_receive_time',
    transportStatus: envelope?.transportStatus ?? null,
    http: envelope?.http ?? null,
    auth: envelope?.auth ?? 'UNVERIFIED',
    identity: 'UNVERIFIED',
    state: 'rejected',
    reason: null,
    evidence: [],
    fieldChecks: [],
  };
  const stop = reason => ({ ...base, reason });

  if (options.exempt === true || envelope?.exempt === true) return stop('EXEMPT');
  if (!own(contract.providers, envelope?.source)) return stop('UNKNOWN_SOURCE');
  const p = contract.providers[envelope.source];
  const target = canonicalIP(envelope.target);
  if (!target) return stop('INVALID_TARGET');
  if (envelope.http !== 200 || !successStatuses.has(envelope.transportStatus)) return stop('TRANSPORT_NOT_SUCCESS');
  const d = envelope.data;
  if (!isObj(d)) return stop('INVALID_RESPONSE');

  if (
    d.success === false ||
    d.error ||
    d.status === 'error' ||
    d.status === 'denied' ||
    (envelope.source === 'ipregistry_web' && d.code) ||
    (isObj(d.errors) && Object.keys(d.errors).length)
  ) {
    return stop('API_ERROR');
  }
  if (envelope.source === 'scamalytics_api' && (d.scamalytics?.mode !== 'live' || d.scamalytics?.status !== 'ok')) {
    return stop('NOT_LIVE_SUCCESS');
  }

  let key = envelope.target;
  if (p.identityPath?.length === 1 && p.identityPath[0] === '{ip}') {
    const candidates = Object.keys(d).filter(k => canonicalIP(k) === target);
    if (candidates.length !== 1) return stop(candidates.length ? 'AMBIGUOUS_IDENTITY' : 'IP_MISMATCH_OR_MISSING');
    key = candidates[0];
    if (!isObj(d[key])) return stop('INVALID_TARGET_OBJECT');
  } else if (p.identityPath) {
    const reported = getPath(d, p.identityPath);
    if (reported === MISSING || reported === null || reported === '') return stop('IDENTITY_MISSING');
    if (canonicalIP(reported) !== target) {
      base.identity = 'MISMATCH';
      return stop('IP_MISMATCH');
    }
  }

  base.identity = p.identityPath ? 'MATCH' : 'NOT_REPORTED';

  if (p.lookupMode === 'self' && !(options.selfEgressAuthorized === true && canonicalIP(options.verifiedEgress) === target)) {
    return stop('SELF_EGRESS_UNVERIFIED');
  }
  if (typeof envelope.observedAt !== 'string' || !Number.isFinite(Date.parse(envelope.observedAt))) {
    return stop('MISSING_OBSERVATION_TIME');
  }

  const provisional = base.identity !== 'MATCH' || envelope.transportStatus === 'DATA_AUTH_UNVERIFIED';
  for (const f of p.fields) {
    const path = f.path.map(k => (k === '{ip}' ? key : k));
    const raw = getPath(d, path);
    const n = normalizeField(raw, f.type, f.field);
    const entry = {
      field: f.field,
      source: envelope.source,
      provider: p.provider,
      channel: p.channel,
      dataset: f.dataset,
      path,
      observedAt: envelope.observedAt,
      observedAtPrecision: base.observedAtPrecision,
      auth: base.auth,
      identity: base.identity,
      access: f.access,
      contractVersion: contract.version,
      state: n.state,
    };
    base.fieldChecks.push({ ...entry });
    if (n.state === 'valid') {
      base.evidence.push({
        ...entry,
        value: n.value,
        rawValue: raw,
        provisional,
        conditional: f.access === 'conditional',
      });
    }
  }

  base.state = base.evidence.length ? 'parsed' : 'no_fields';
  base.reason = null;
  return base;
}

export function buildEvidenceProfile(target, parsedResults, contract) {
  const ip = canonicalIP(target);
  if (!ip) throw new Error('INVALID_TARGET');
  const matches = parsedResults.filter(r => canonicalIP(r.target) === ip);
  if (new Set(matches.map(r => r.source)).size !== matches.length) {
    throw new Error('DUPLICATE_SOURCE_SNAPSHOT');
  }
  const sources = Object.fromEntries(
    matches.map(r => [
      r.source,
      {
        state: r.state,
        identity: r.identity,
        reason: r.reason,
        observedAt: r.observedAt ?? null,
        transportStatus: r.transportStatus ?? null,
        http: r.http ?? null,
        auth: r.auth ?? 'UNVERIFIED',
        cached: Boolean(r.cached),
        ...(r.quotaFallback ? { quotaFallback: r.quotaFallback, fallbackReason: r.fallbackReason ?? null } : {}),
        fields: r.fieldChecks?.length ?? r.fieldCount ?? 0,
        valid: r.evidence?.length || 0,
      },
    ])
  );
  const evidence = matches.flatMap(r => r.evidence || []);
  const profile = {
    schemaVersion: '1.0.0-iplens',
    ip: target,
    canonicalIp: ip,
    family: ip.includes(':') ? 6 : 4,
    contractVersion: contract.version,
    info: {},
    type: {},
    scores: {},
    factors: {},
    geo: {},
    sources,
    evidence,
    status: {
      expectedChannels: Object.keys(contract.providers).length,
      observedChannels: Object.keys(sources).length,
    },
  };

  for (const [i, e] of evidence.entries()) {
    const [section, ...rest] = e.field.split('.');
    const k = section === 'factor' ? 'factors' : section;
    const map = profile[k];
    if (map && isObj(map)) {
      const field = rest.join('.');
      (map[field] ??= []).push({ value: e.value, source: e.source, evidenceIndex: i });
    }
  }
  return profile;
}
