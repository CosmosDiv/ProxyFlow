import { digestIdentity } from './identity.mjs';
import { describePaths, qualityInputs } from './quality-path.mjs';

const field = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}$/;
const identity = /^n1-[a-f0-9]{64}$/;
const stamp = time => new Date(time).toISOString();
const limit = (value, fallback, min, max) => Number.isFinite(Number(value)) ?
  Math.max(min, Math.min(max, Number(value))) : fallback;
const stringList = value => typeof value === 'string' ? value.split(',').map(item => item.trim()).filter(Boolean) : [];

// Replace probe/query in an isolated compatibility test or independent detector.
// They are never called for protected sources, protected IDs, or unsupported paths.
export async function runReference(proxies, {
  args = {}, cache, produce, probe, query, now = Date.now, report = () => {},
}) {
  const scope = args.scope ?? 'practice';
  if (!field.test(scope)) throw new Error('E_DETECTOR_SCOPE');
  if (proxies.length > 500) throw new Error('E_DETECTOR_SAMPLE_LIMIT');
  const excludedSources = new Set(stringList(args.exemptSources));
  const excludedIds = new Set(stringList(args.exemptIds));
  if ([...excludedIds].some(id => !identity.test(id))) throw new Error('E_DETECTOR_EXEMPT_IDS');
  const eligible = proxies.map(node => excludedSources.has(node._subName) ? {} : node);
  const inputs = await qualityInputs(eligible, produce);
  const paths = await Promise.all(describePaths(inputs.map(({ native }) => native), inputs.map(({ id }) => excludedIds.has(id) ? null : id)));
  const measurementTtl = limit(args.measurementTtlMs, 300_000, 1_000, 86_400_000);
  const attributeTtl = limit(args.attributeTtlMs, 900_000, 1_000, 86_400_000);
  const failureTtl = limit(args.failureTtlMs, 10_000, 1_000, 60_000);
  const provider = 'practice-fixture';
  const prefix = `pw:q:v1:${scope}:${provider}:v1:`;
  const pending = new Map();
  const stats = { probes: 0, queries: 0, measurementHits: 0, attributeHits: 0, failures: 0, exempt: 0 };
  const timed = async (operation, input) => {
    // Production adapters should cancel I/O with their platform's timeout/AbortSignal.
    // This reference itself invokes only deterministic fixtures.
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(() => operation(input)),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('E_FIXTURE_TIMEOUT')), 2000); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
  function read(key, ttl, hit, task) {
    if (pending.has(key)) {
      stats[hit]++;
      return pending.get(key);
    }
    const value = cache.get(key);
    if (value && value.expiresAt > now()) {
      stats[hit]++;
      return Promise.resolve(value);
    }
    const work = (async () => {
      let result;
      try {
        result = await task();
      } catch {
        stats.failures++;
      }
      const checkedAt = now();
      const lifetime = result ? ttl : failureTtl;
      const record = { value: result ?? null, checkedAt, expiresAt: checkedAt + lifetime };
      cache.set(key, record, lifetime);
      return record;
    })();
    pending.set(key, work);
    return work;
  }

  const started = now();
  const outcome = await Promise.all(proxies.map(async (node, index) => {
    const { id } = inputs[index];
    const path = paths[index];
    const prior = node._pw;
    const legacyLine = prior?.schemaVersion === undefined ? prior?.attributes?.lineType : undefined;
    const declared = prior?.declared ?? (legacyLine === undefined ? undefined : { lineType: legacyLine });
    const base = { schemaVersion: 1, provider, simulated: true,
      ...(declared ? { declared } : {}),
      ...(prior?.display ? { display: prior.display } : {}),
    };
    function withEvidence(properties) {
      // Existing rejections stay effective through every outcome, including refresh, failure and exemption.
      return { ...node, _pw: { ...base, ...properties, ...(prior?.accepted === false ? { accepted: false } : {}) } };
    }
    if (excludedSources.has(node._subName) || excludedIds.has(id)) {
      stats.exempt++;
      return withEvidence({ status: 'exempt' });
    }
    if (!id || !path) return withEvidence({ status: 'unknown' });
    const measured = await read(prefix + `m:${id}:${path.id}`, measurementTtl, 'measurementHits', async () => {
      stats.probes++;
      const egress = await timed(probe, { node, id, path, hops: path.indices.map(index => inputs[index].native) });
      if (typeof egress !== 'string' || !/^203\.0\.113\.(?:10|11|12)$/.test(egress)) throw new Error('E_FIXTURE_EGRESS');
      return egress;
    });
    const provenance = { path: path.kind, pathId: path.id, checkedAt: stamp(measured.checkedAt),
      expiresAt: stamp(measured.expiresAt) };
    if (!measured.value) return withEvidence({ ...provenance, status: 'failed' });
    const ipKey = await digestIdentity([provider, 'fixture-endpoint', 'attributes-v1', measured.value]);
    const attributes = await read(prefix + `a:${ipKey}`, attributeTtl, 'attributeHits', async () => {
      stats.queries++;
      return timed(query, { egress: measured.value });
    });
    if (!attributes.value) return withEvidence({
      ...provenance, status: 'failed', checkedAt: stamp(attributes.checkedAt), expiresAt: stamp(attributes.expiresAt),
    });
    return withEvidence({ ...provenance, status: 'ok',
      expiresAt: stamp(Math.min(measured.expiresAt, attributes.expiresAt)),
      attributes: attributes.value, riskModel: 'practice.v1',
      accepted: attributes.value.riskScore <= 50,
    });
  }));
  report({ ...stats, durationMs: now() - started });
  return outcome;
}

export function referenceProbe({ node, path }) {
  // No sockets. Only documentation addresses are eligible for fixture observations.
  if (!/^(?:192\.0\.2\.(?:11|12|13)|198\.51\.100\.\d{1,3})$/.test(node.server)) throw new Error('E_NOT_FIXTURE');
  if (node.server === '192.0.2.12') return '203.0.113.11';
  return path.kind === 'chain' || node.server === '192.0.2.13' ? '203.0.113.12' : '203.0.113.10';
}

export function referenceQuery({ egress }) {
  const values = {
    '203.0.113.10': { country: 'JP', region: 'Fixture-East', asn: 64496, isp: 'Fixture ISP', ipType: 'datacenter', riskScore: 12 },
    '203.0.113.11': { country: 'JP', region: 'Fixture-East', asn: 64496, isp: 'Fixture ISP', ipType: 'datacenter', riskScore: 90 },
    '203.0.113.12': { country: 'US', region: 'Fixture-West', asn: 64497, isp: 'Fixture Transit', ipType: 'other', riskScore: 35 },
  };
  return values[egress];
}
