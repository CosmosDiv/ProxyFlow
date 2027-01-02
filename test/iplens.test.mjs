import assert from 'node:assert/strict';
import test from 'node:test';
import { createLayeredCache, createMemoryCache } from '../src/iplens/cache.mjs';
import { IPLENS_CONTRACT } from '../src/iplens/contract.mjs';
import { runIPLens } from '../src/iplens/engine.mjs';
import { buildEvidenceProfile, canonicalIP, parseProviderResponse } from '../src/iplens/parser.mjs';
import { evaluateProfileVerdict, simulateIPLensPolicy } from '../src/iplens/policy.mjs';
import { parseIPLensConfig, defaultIPLensConfigObject, serializeIPLensArgs } from '../src/iplens/schema.mjs';
import { createSnapshot, projectSnapshot } from '../src/substore.mjs';

function makeMockRuntime({
  eipByServer = {},
  deadServers = new Set(),
  recoverOnSecond = new Set(),
  providerResponses = {},
  statusOverride = {},
  cache = createMemoryCache(),
  clock = { t: Date.parse('2026-12-19T12:00:00.000Z') },
} = {}) {
  const calls = { metaStarts: 0, metaStops: 0, eipRequests: 0, providerRequests: [], byChannel: {} };
  const probeAttempts = new Map();

  const metaController = {
    async start(nodes) {
      calls.metaStarts++;
      return {
        pid: calls.metaStarts,
        proxies: nodes.map(n => `mock-proxy://${n.server}:${n.port}`),
      };
    },
    async stop() {
      calls.metaStops++;
    },
  };

  const transport = async req => {
    const url = req.url;
    // EIP probe endpoints
    if (/(?:ipify\.org|icanhazip\.com|ident\.me|ipinfo\.io\/ip|ip\.sb|ifconfig\.co)/.test(url)) {
      calls.eipRequests++;
      const server = req.proxy.replace(/^mock-proxy:\/\//, '').split(':')[0];
      const attempt = (probeAttempts.get(server) || 0) + 1;
      probeAttempts.set(server, attempt);

      if (deadServers.has(server)) {
        if (recoverOnSecond.has(server) && attempt > 13) {
          return { status: 200, body: eipByServer[server]?.v4 || '198.51.100.99' };
        }
        throw new Error('ETIMEDOUT');
      }

      const info = eipByServer[server] || { v4: '8.8.8.8', v6: '' };
      if (/api6\.ipify|ipv6\.icanhazip|6\.ident\.me/.test(url)) {
        if (info.v6) return { status: 200, body: info.v6 };
        throw new Error('ENOTFOUND');
      }
      if (info.v4) return { status: 200, body: info.v4 };
      throw new Error('ETIMEDOUT');
    }

    // Provider requests
    const ch = req.channel;
    calls.providerRequests.push({ channel: ch, url, proxy: req.proxy || '' });
    calls.byChannel[ch] = (calls.byChannel[ch] || 0) + 1;

    if (statusOverride[ch]) {
      return { status: statusOverride[ch], body: '{"error":"rate limited"}' };
    }

    if (ch === 'dbip_web' && url.includes('/api/core/')) {
      return { status: 200, body: '<div data-api-key="demo-dbip-secret-key"></div>' };
    }

    const server = req.proxy ? req.proxy.replace(/^mock-proxy:\/\//, '').split(':')[0] : '';
    const ipMatch = url.match(/(\d+\.\d+\.\d+\.\d+)/);
    const ip = ipMatch ? ipMatch[1] : (eipByServer[server]?.v4 || '8.8.8.8');
    const fn = providerResponses[ch];
    if (!fn) return { status: 404, body: '{}' };
    const payload = typeof fn === 'function' ? fn(ip, req) : fn;
    return { status: 200, body: typeof payload === 'string' ? payload : JSON.stringify(payload) };
  };

  return {
    cache,
    calls,
    clock,
    metaController,
    transport,
    now: () => clock.t,
    produce: arr => arr,
  };
}

const cleanProviderFixtures = {
  scamalytics_api: ip => ({
    scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 5, scamalytics_risk: 'low', scamalytics_proxy: { is_vpn: false, is_datacenter: false } },
    external_datasources: { x4bnet: { is_tor: false } },
  }),
  abuseipdb_api: ip => ({
    data: { ipAddress: ip, abuseConfidenceScore: 0, usageType: 'Fixed Line ISP', countryCode: 'JP', totalReports: 0 },
  }),
  ipqs_api: () => ({
    success: true, fraud_score: 12, country_code: 'JP', region: 'Tokyo', city: 'Tokyo',
    ISP: 'Fixture Fiber', ASN: 64500, proxy: false, vpn: false, tor: false, recent_abuse: false, bot_status: false,
  }),
  ipinfo_web: ip => ({
    data: { ip, country: 'JP', region: 'Tokyo', city: 'Tokyo', asn: { asn: 'AS64500', name: 'Fixture Fiber', type: 'isp' }, privacy: { vpn: false, proxy: false, tor: false, hosting: false } },
  }),
  ipwhois_web: ip => ({
    html: Buffer.from(JSON.stringify({ ip, country_code: 'JP', region: 'Tokyo', city: 'Tokyo', connection: { asn: 64500, org: 'Fixture Fiber', isp: 'Fixture Fiber' } })).toString('base64'),
  }),
  dbip_web: ip => ({
    ipAddress: ip, countryCode: 'JP', threatLevel: 'low', isProxy: false, isCrawler: false,
  }),
  ipok_web: ip => ({
    geo: { ip, version: 4, countryCode: 'JP', region: 'Tokyo', city: 'Tokyo', asn: 'AS64500', isp: 'Fixture Fiber', org: 'Fixture Fiber' },
    ipType: 'isp', usageType: 'isp', risk: 5,
    riskAssessment: { status: 'current', scoreAvailable: true },
    signals: [],
    blocklist: { listed: [], checked: 5, total: 5 },
  }),
  ipxal_web: ip => ({
    ip, version: 4, asn: 64500, org: 'Fixture Fiber',
    location: { country: 'JP', city: 'Tokyo' },
    native: { verdict: 'native', useCountry: 'JP', regCountry: 'JP' },
    type: { verdict: 'isp', pseudoResi: false },
    health: { score: 95, ceiling: 100, coverage: { low: false } },
    ipdb: { datacenter: null, vpn: null, tor_relay: null, crawler: null, honeypot: null },
    dnsbl: { supported: true, list: [{ name: 'SpamCop', status: 'clean' }] },
  }),
};

test('IPLens P1 parser enforces canonical IP, mismatch rejection, and self-egress authorization gate', () => {
  assert.equal(canonicalIP('2001:4860:4860::8888'), '2001:4860:4860:0000:0000:0000:0000:8888');
  assert.equal(canonicalIP('192.168.1.999'), null);

  // Ipregistry Web is permanently manual_only per P3-v06
  assert.equal(IPLENS_CONTRACT.providers.ipregistry_web.automation, 'manual_only');

  // IP mismatch rejected
  const mismatch = parseProviderResponse(IPLENS_CONTRACT, {
    source: 'ipinfo_web', target: '8.8.8.8', observedAt: '2026-12-19T12:00:00.000Z',
    http: 200, transportStatus: 'PARTIAL_FIELDS', data: { data: { ip: '1.1.1.1', country: 'US' } },
  });
  assert.equal(mismatch.state, 'rejected');
  assert.equal(mismatch.reason, 'IP_MISMATCH');

  // DB-IP self without selfEgressAuthorized is rejected
  const unauthSelf = parseProviderResponse(IPLENS_CONTRACT, {
    source: 'dbip_web', target: '8.8.8.8', observedAt: '2026-12-19T12:00:00.000Z',
    http: 200, transportStatus: 'PARTIAL_FIELDS', data: { ipAddress: '8.8.8.8', threatLevel: 'low' },
  });
  assert.equal(unauthSelf.state, 'rejected');
  assert.equal(unauthSelf.reason, 'SELF_EGRESS_UNVERIFIED');
});

test('IPLens exempt-first protection blocks all probes/queries for protected sources, IDs, and chains containing exempt hops', async () => {
  const proxies = [
    { name: 'US @HomeRes｜MyHome-01', type: 'socks5', server: '198.51.100.1', port: 1080, _subName: 'HomeRes' },
    { name: 'US @Airport｜RelayExit', type: 'socks5', server: '198.51.100.2', port: 1080, 'dialer-proxy': 'US @HomeRes｜MyHome-01', _subName: 'Airport' },
    { name: 'JP @Airport｜ProtectedByKeyword', type: 'socks5', server: '198.51.100.3', port: 1080, _subName: 'Airport' },
  ];

  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  const res = await runIPLens(proxies, {
    ...rt,
    args: {
      exemptSources: 'HomeRes',
      exemptNameKeywords: 'ProtectedByKeyword',
      detectChain: true, // Even with detectChain=1, chain whose front hop is exempt MUST be protected!
      channelProfile: 'web3',
    },
  });

  assert.equal(res.summary.exempt, 3);
  assert.equal(rt.calls.metaStarts, 0);
  assert.equal(rt.calls.eipRequests, 0);
  assert.equal(rt.calls.providerRequests.length, 0);
  assert.equal(res.proxies[0]._pw.status, 'exempt');
  assert.equal(res.proxies[1]._pw.status, 'exempt');
});

test('IPLens full pipeline: Trust/ISPIP verdict, GeoIP consensus correction, Risk filtering, shared-IP caching, rename cache stability, and Reevaluate zero-network', async () => {
  const proxies = [
    // Two nodes sharing same clean JP exit IP 198.51.100.50 (node 1 wrongly claimed US -> GeoIP corrects to JP!)
    { name: 'US @SubA｜Node-A1', type: 'socks5', server: '192.0.2.11', port: 1080, _subName: 'SubA' },
    { name: 'JP @SubA｜Node-A2', type: 'socks5', server: '192.0.2.12', port: 1080, _subName: 'SubA' },
    // One risky node (Tor detected + high score)
    { name: 'US @SubA｜Risky-Node', type: 'socks5', server: '192.0.2.13', port: 1080, _subName: 'SubA' },
  ];

  const responses = {
    ...cleanProviderFixtures,
    scamalytics_api: ip => ip === '198.51.100.66'
      ? { scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 92, scamalytics_risk: 'very high', scamalytics_proxy: { is_datacenter: true } }, external_datasources: { x4bnet: { is_tor: true } } }
      : cleanProviderFixtures.scamalytics_api(ip),
    ipinfo_web: ip => ip === '198.51.100.66'
      ? { data: { ip, country: 'US', asn: { asn: 'AS64599', type: 'hosting' }, privacy: { tor: true, hosting: true } } }
      : cleanProviderFixtures.ipinfo_web(ip),
    ipok_web: ip => ip === '198.51.100.66'
      ? { geo: { ip, countryCode: 'US', asn: 'AS64599', isp: 'BadHost' }, ipType: 'hosting', usageType: 'hosting', risk: 90, riskAssessment: { scoreAvailable: true }, signals: ['hosting', 'tor'] }
      : cleanProviderFixtures.ipok_web(ip),
    ipxal_web: ip => ip === '198.51.100.66'
      ? { ip, asn: 64599, org: 'BadHost', location: { country: 'US' }, native: { verdict: 'native', regCountry: 'US' }, type: { verdict: 'hosting' }, health: { score: 10, ceiling: 55, coverage: { low: false } }, ipdb: { datacenter: { provider: 'BadHost' }, tor_relay: { built: '2026-12-22' } }, dnsbl: { list: [] } }
      : cleanProviderFixtures.ipxal_web(ip),
  };

  const cache = createMemoryCache();
  const rt = makeMockRuntime({
    cache,
    eipByServer: {
      '192.0.2.11': { v4: '198.51.100.50' },
      '192.0.2.12': { v4: '198.51.100.50' }, // Shares exit IP with 192.0.2.11!
      '192.0.2.13': { v4: '198.51.100.66' },
    },
    providerResponses: responses,
  });

  const apiArgs = {
    queryStrategy: 'full', // Test full multi-source coverage first
    channelProfile: 'auto',
    geoMode: 'correct',
    geoMinVotes: 2,
    scamalytics_key: 'secret-sc-key-999',
    scamalytics_username: 'testuser',
    scamalytics_node: 'api11',
    abuseipdb_key: 'secret-ab-key-999',
    ipqs_key: 'secret-iq-key-999',
    admissionMode: 'mark', // Keep rejected node with _pw.accepted=false to verify ProxyFlow compatibility!
  };

  // Run 1: Cold cache
  const run1 = await runIPLens(proxies, { ...rt, args: apiArgs });
  assert.equal(run1.summary.uniqueExitIps, 2); // 3 nodes -> 2 unique exit IPs!
  // Target-mode scamalytics_api must be called ONCE per unique IP (2 times, NOT 3!)
  assert.equal(rt.calls.byChannel.scamalytics_api, 2);
  // Ipregistry Web must NEVER be called
  assert.equal(rt.calls.byChannel.ipregistry_web || 0, 0);

  const [n1, n2, n3] = run1.proxies;
  assert.equal(n1._pw.iplens.qualityVerdict, 'Trust');
  assert.equal(n1._pw.iplens.networkIdentity, 'ISPIP');
  assert.equal(n1._pw.accepted, true);
  // GeoIP corrected US -> JP!
  assert.match(n1.name, /^JP @SubA Trust·ISPIP｜Node-A1$/);
  assert.match(n2.name, /^JP @SubA Trust·ISPIP｜Node-A2$/);
  assert.equal(n3._pw.iplens.qualityVerdict, 'Risk');
  assert.equal(n3._pw.iplens.networkIdentity, 'HostIP');
  assert.equal(n3._pw.accepted, false);

  // Verify zero secret leakage in _pw or serialized args
  const pwJson = JSON.stringify(run1.proxies.map(p => p._pw));
  assert.doesNotMatch(pwJson, /secret-sc-key-999|secret-ab-key-999|secret-iq-key-999|demo-dbip-secret-key/);
  const exported = serializeIPLensArgs({ ...defaultIPLensConfigObject(), filterRisk: true, geoMinVotes: 3, providers: { abuseipdb: { api_key: 'secret' } } });
  assert.equal(exported.providers, undefined);
  assert.equal(exported.geoMinVotes, '3');

  // Verify ProxyFlow strict admission='quality' snapshot consumes IPLens _pw cleanly!
  const snapshot = await createSnapshot({
    data: { result: run1.proxies, raw: { SubA: ['proxies: []'] } },
    profileId: 'test-profile',
    admission: 'quality',
    capturedAt: new Date(rt.clock.t + 1000).toISOString(),
  });
  assert.equal(snapshot.nodes[0].eligibility.accepted, true);
  assert.equal(snapshot.nodes[0].attributes.country, 'JP');
  assert.equal(snapshot.nodes[0].attributes.ipType, 'other');
  assert.equal(snapshot.nodes[2].eligibility.accepted, false);

  // Run 2: Rename Node-A1 and re-run -> 100% cache hit, ZERO network requests!
  const beforeReqs = rt.calls.eipRequests + rt.calls.providerRequests.length;
  const renamedProxies = proxies.map((p, idx) => idx === 0 ? { ...p, name: 'US @SubA｜Renamed-A1' } : p);
  const run2 = await runIPLens(renamedProxies, { ...rt, args: apiArgs });
  const afterReqs = rt.calls.eipRequests + rt.calls.providerRequests.length;
  assert.equal(afterReqs - beforeReqs, 0);
  assert.equal(run2.summary.cacheStats.eipHit >= 3, true);
  assert.equal(run2.proxies[0]._pw.iplens.qualityVerdict, 'Trust');

  // Run 3: Change risk policy (`Reevaluate` stage) -> 0 network requests!
  const run3 = await runIPLens(proxies, {
    ...rt,
    args: { ...apiArgs, stage: 'Reevaluate', minTrustSources: 10 },
  });
  assert.equal(rt.calls.eipRequests + rt.calls.providerRequests.length, afterReqs);
  // With minTrustSources=10, clean nodes downgrade from Trust -> Normal!
  assert.equal(run3.proxies[0]._pw.iplens.qualityVerdict, 'Normal');
});

test('IPLens dead-node verification (Fresh META + Control Nodes) & rate-limit circuit breaker', async () => {
  const proxies = [
    { name: 'JP @Sub｜Live-1', type: 'socks5', server: '192.0.2.21', port: 1080, _subName: 'Sub' },
    { name: 'JP @Sub｜Live-2', type: 'socks5', server: '192.0.2.22', port: 1080, _subName: 'Sub' },
    { name: 'JP @Sub｜Dead-1', type: 'socks5', server: '192.0.2.23', port: 1080, _subName: 'Sub' },
  ];

  const rt = makeMockRuntime({
    eipByServer: {
      '192.0.2.21': { v4: '198.51.100.71' },
      '192.0.2.22': { v4: '198.51.100.72' },
    },
    deadServers: new Set(['192.0.2.23']),
    statusOverride: { ipinfo_web: 429 }, // Trigger circuit breaker on ipinfo_web!
    providerResponses: cleanProviderFixtures,
  });

  const res = await runIPLens(proxies, {
    ...rt,
    args: {
      channelProfile: 'web3',
      filterDead: true,
      deadRecheck: true,
      admissionMode: 'drop',
      dataConcurrency: 1,
    },
  });

  // Dead-1 confirmed via Fresh META with 2 live control nodes and dropped!
  assert.equal(res.summary.deadConfirmed, 1);
  assert.equal(res.summary.removedDead, 1);
  assert.equal(res.proxies.length, 2);
  // ipinfo_web hit 429 on IP 1, circuit-breaker skipped IP 2 -> only 1 call!
  assert.equal(rt.calls.byChannel.ipinfo_web, 1);
  assert.ok(res.summary.cacheStats.providerCircuitSkipped >= 1);

  const metaStarts = rt.calls.metaStarts;
  const cached = async (stage, filterDead = true) => runIPLens(proxies, {
    ...rt, combined: true,
    args: { stage, filterDead, deadRecheck: true, admissionMode: 'mark', channelProfile: 'web3' },
  });
  rt.clock.t += 29 * 60000;
  for (const stage of ['Full', 'Reevaluate', 'Provider', 'EIP']) {
    const replay = await cached(stage);
    assert.equal(replay.proxies[2]._pw.autoDead, true, stage);
    assert.equal(replay.proxies[2]._pw.accepted, true, stage);
  }
  assert.equal((await cached('Reevaluate', false)).proxies[2]._pw.autoDead, false);
  assert.equal(rt.calls.metaStarts, metaStarts);
  const alternate = makeMockRuntime({ cache: rt.cache, clock: rt.clock, eipByServer: {
    '192.0.2.23': { v6: '2001:db8::73' },
  } });
  await runIPLens([proxies[2]], { ...alternate, args: {
    stage: 'EIP', addressFamily: 'IPv6', forceEipRefresh: true,
  } });
  assert.equal((await cached('Reevaluate')).proxies[2]._pw.iplens.deadState, 'alive');
  const ipv4Only = () => runIPLens(proxies, { ...rt, combined: true,
    args: { stage: 'Reevaluate', addressFamily: 'IPv4', filterDead: true, admissionMode: 'mark' } });
  assert.equal((await ipv4Only()).proxies[2]._pw.autoDead, true);
  rt.clock.t += 60000;
  assert.equal((await ipv4Only()).proxies[2]._pw.autoDead, false);
  const recovered = makeMockRuntime({ cache: rt.cache, clock: rt.clock, eipByServer: {
    '192.0.2.23': { v4: '198.51.100.73' },
  } });
  await runIPLens(proxies, { ...recovered, args: { stage: 'EIP', addressFamily: 'IPv4' } });
  assert.equal(recovered.calls.eipRequests, 3);
  assert.equal((await ipv4Only()).proxies[2]._pw.iplens.deadState, 'alive');
});

test('IPLens dry-run policy simulation for HTML Workbench runs with zero network and respects upstream rejections', () => {
  const snapshotNodes = [
    {
      id: 'n1-' + '1'.repeat(64),
      name: 'US @SubA｜Clean-1',
      sourceId: 'SubA',
      attributes: { country: 'JP', declaredCountry: 'US', regionCode: 'JP', grade: 'clean', ipType: 'residential', riskScore: 8, riskFlags: [] },
      detection: { status: 'ok', expiresAt: '2026-12-20T00:00:00.000Z' },
      eligibility: { accepted: true },
    },
    {
      id: 'n1-' + '2'.repeat(64),
      name: 'US @SubA｜VPN-1',
      sourceId: 'SubA',
      attributes: { country: 'US', declaredCountry: 'US', ipType: 'datacenter', riskScore: 30, riskFlags: ['vpn'] },
      detection: { status: 'ok', expiresAt: '2026-12-20T00:00:00.000Z' },
      eligibility: { accepted: true },
    },
    {
      id: 'n1-' + '3'.repeat(64),
      name: 'US @SubA｜AlreadyRejected',
      sourceId: 'SubA',
      attributes: { country: 'US', ipType: 'unknown', riskScore: 95, riskFlags: ['tor'] },
      detection: { status: 'ok', expiresAt: '2026-12-20T00:00:00.000Z' },
      eligibility: { accepted: false },
    },
  ];

  const now = Date.parse('2026-12-19T12:00:00.000Z');
  // 1. Default balanced mode: single neutral 'vpn' flag is NOT blocked; AlreadyRejected stays rejected!
  const simBalanced = simulateIPLensPolicy(snapshotNodes, { riskPolicyMode: 'balanced', riskFactors: 'tor,abuse,vpn' }, now);
  assert.equal(simBalanced.items[0].qualityVerdict, 'Trust');
  assert.equal(simBalanced.items[0].grade, 'clean');
  assert.equal(simBalanced.items[0].geoSuggestion.to, 'JP');
  assert.equal(simBalanced.items[1].accepted, true);
  assert.equal(simBalanced.items[2].accepted, false);
  assert.equal(simBalanced.items[2].status, 'upstream_rejected');

  // 2. Strict mode: adding 'vpn' to riskFactors immediately blocks single-source vpn!
  const simStrict = simulateIPLensPolicy(snapshotNodes, { riskPolicyMode: 'strict', riskFactors: 'tor,abuse,vpn' }, now);
  assert.equal(simStrict.items[1].qualityVerdict, 'Risk');
  assert.equal(simStrict.items[1].accepted, false);

  // 3. Tag-only mode: never blocks any newly evaluated node (only upstream_rejected remains rejected)
  const simTagOnly = simulateIPLensPolicy(snapshotNodes, { riskPolicyMode: 'tag-only', riskFactors: 'tor,abuse,vpn' }, now);
  assert.equal(simTagOnly.items[0].accepted, true);
  assert.equal(simTagOnly.items[1].accepted, true);
  assert.equal(simTagOnly.items[2].accepted, false);

  // 4. Custom mode: custom maxRiskScore threshold (<= 25) blocks score 30 even without matching factor!
  const simCustomScore = simulateIPLensPolicy(snapshotNodes, { riskPolicyMode: 'custom', riskFactors: 'tor,spam', maxRiskScore: 25, minRiskSources: 1 }, now);
  assert.equal(simCustomScore.items[0].accepted, true);
  assert.equal(simCustomScore.items[1].accepted, false);
  assert.ok(simCustomScore.items[1].blockReasons.some(r => r.includes('Score>25(30)')));

  // 5. Custom mode: minAllowedGrade = 'clean' keeps only clean nodes
  const simCustomGrade = simulateIPLensPolicy(snapshotNodes, { riskPolicyMode: 'custom', riskFactors: '', minAllowedGrade: 'clean' }, now);
  assert.equal(simCustomGrade.items[0].accepted, true);
  assert.equal(simCustomGrade.items[1].accepted, false);
});


test('IPLens v2.0 smart waterfall skips scarce Stage 2 APIs on conclusive Risk & tiered TTL separates 14d static vs 7d risk', async () => {
  const proxies = [
    // Plain non-V2 node name -> format-neutral standalone tagging works cleanly!
    { name: 'Plain Risky Exit', type: 'socks5', server: '192.0.2.88', port: 1080, _subName: 'SubZ' },
  ];

  const responses = {
    ...cleanProviderFixtures,
    scamalytics_api: ip => ({
      scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 96, scamalytics_risk: 'very high', scamalytics_proxy: { is_datacenter: true } },
      external_datasources: { x4bnet: { is_tor: true } },
    }),
    ipinfo_web: ip => ({
      data: { ip, country: 'US', asn: { asn: 'AS64599', type: 'hosting' }, privacy: { tor: true, hosting: true } },
    }),
  };

  const cache = createMemoryCache();
  const clock = { t: Date.parse('2026-12-19T12:00:00.000Z') };
  const rt = makeMockRuntime({
    cache,
    clock,
    eipByServer: { '192.0.2.88': { v4: '198.51.100.88' } },
    providerResponses: responses,
  });

  const args = {
    queryStrategy: 'smart',
    channelProfile: 'custom',
    enabledChannels: 'scamalytics_api,ipinfo_web,ipwhois_web,abuseipdb_api,ipqs_api,virustotal_api',
    scamalytics_key: 'k1', scamalytics_username: 'u1', scamalytics_node: 'api11',
    abuseipdb_key: 'k3', ipqs_key: 'k2', virustotal_key: 'k4',
    admissionMode: 'mark',
    addressFamily: 'IPv4',
  };

  const r1 = await runIPLens(proxies, { ...rt, args });
  assert.equal(r1.proxies[0]._pw.iplens.qualityVerdict, 'Risk');
  // Stage 1 (scamalytics_api + promoted abuseipdb_api) always runs; Stage 2 slow/scarce APIs (ipqs_api, virustotal_api) MUST NOT be called on early-stop!
  assert.equal(rt.calls.byChannel.scamalytics_api, 1);
  assert.equal(rt.calls.byChannel.abuseipdb_api, 1);
  assert.equal(rt.calls.byChannel.ipqs_api || 0, 0);
  assert.equal(rt.calls.byChannel.virustotal_api || 0, 0);
  assert.equal(r1.summary.cacheStats.waterfallSkipped, 2);
  // Format-neutral standalone badge appended cleanly
  assert.match(r1.proxies[0].name, /^Plain Risky Exit \[Risk · HostIP\]$/);

  // Advance clock by 8 days (> 7d riskTtlHours=168h, < 14d staticTtlHours=336h)
  clock.t += 8 * 24 * 3600 * 1000;
  const r2 = await runIPLens(proxies, { ...rt, args });
  // Risk/mixed channels (scamalytics_api, ipinfo_web) expired and refreshed (+1 call), while pure 14d static channel (ipwhois_web) STAYED CACHED!
  assert.equal(rt.calls.byChannel.scamalytics_api, 2);
  assert.equal(rt.calls.byChannel.ipinfo_web, 2);
  assert.equal(rt.calls.byChannel.ipwhois_web, 1);
  assert.equal(r2.proxies[0]._pw.iplens.qualityVerdict, 'Risk');
});

test('IPLens v2.1: same-fingerprint cross-source exemption, full IPProfile retention, and spam/custom risk rules', async () => {
  const sharedConn = { type: 'trojan', server: '198.51.100.77', port: 443, password: 'home-res-secret' };
  const proxies = [
    // Copy 1 in exempt source
    { ...sharedConn, name: 'My Residential US', _subName: 'HomeRes' },
    // Copy 2 in a DIFFERENT non-exempt source with a DIFFERENT name, but IDENTICAL connection fingerprint!
    { ...sharedConn, name: 'Renamed Mirror Node 99', _subName: 'RegularSub' },
    // Regular node with spam signal
    { name: 'Mail Spam Node', type: 'socks5', server: '198.51.100.88', port: 1080, _subName: 'RegularSub' },
  ];

  const responses = {
    ...cleanProviderFixtures,
    ipqs_api: ip => ({
      success: true, fraud_score: 62, country_code: 'US', isp: 'MailHost', ASN: 64522,
      proxy: false, vpn: false, tor: false, recent_abuse: false, bot_status: false, active_vpn: false,
      is_crawler: false, host: 'mail.example.invalid',
    }),
    scamalytics_api: ip => ({
      scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 55, scamalytics_risk: 'medium', scamalytics_proxy: { is_datacenter: true } },
      external_datasources: { x4bnet: { is_blacklisted_spambot: true } },
    }),
  };

  const eipByServer = {
    '198.51.100.77': { v4: '203.0.113.77' },
    '198.51.100.88': { v4: '203.0.113.88' },
  };
  const cache = createMemoryCache();
  const rt = makeMockRuntime({ eipByServer, providerResponses: responses, cache });

  const res = await runIPLens(proxies, {
    ...rt,
    args: {
      exemptSources: 'HomeRes',
      queryStrategy: 'full',
      riskPolicyMode: 'custom',
      riskFactors: 'spam,bot,tor',
      maxRiskScore: '70',
      minRiskSources: '1',
      admissionMode: 'mark',
      channelProfile: 'custom',
      enabledChannels: 'scamalytics_api,ipqs_api,ipinfo_web,ipwhois_web',
      scamalytics_key: 'k', scamalytics_username: 'u', scamalytics_node: 'api11',
      ipqs_key: 'k2',
      addressFamily: 'IPv4',
    },
  });

  // BOTH HomeRes copy AND RegularSub renamed mirror copy MUST be exempted by unified fingerprint!
  assert.equal(res.summary.exempt, 2);
  assert.equal(res.proxies[0]._pw.status, 'exempt');
  assert.equal(res.proxies[1]._pw.status, 'exempt');
  assert.equal(res.proxies[0]._pw.identity.nodeId, res.proxies[1]._pw.identity.nodeId);
  // Only the 1 non-exempt node was probed (NEVER 198.51.100.77!)
  assert.equal(res.summary.probedRoutes, 1);

  // Full standardized IPProfile retained on _pw.iplens.profile with all channels' normalized fields!
  const measuredNode = res.proxies[2];
  assert.equal(measuredNode._pw.riskModel, 'iplens.v3');
  assert.ok(measuredNode._pw.iplens.profile);
  assert.equal(measuredNode._pw.iplens.profile.ip, '203.0.113.88');
  assert.equal(measuredNode._pw.iplens.profile.geo.country, 'JP');
  assert.ok(measuredNode._pw.iplens.profile.network.asn > 0);
  assert.ok(measuredNode._pw.iplens.profile.reputation.breakdown.length >= 2);
  assert.ok(measuredNode._pw.iplens.profile.signals.hardMalicious.some(h => h.category === 'spam'));
  assert.equal(measuredNode._pw.iplens.profile.channelStates.ipinfo_web, 'parsed');
  // Spam was explicitly blocked in custom mode -> accepted = false!
  assert.equal(measuredNode._pw.accepted, false);
  assert.ok(measuredNode._pw.iplens.riskReasons.some(r => r.includes('spam')));
});

test('IPLens v2.2: native vs broadcast IP, dual-ISP precision, ipapi.is ASN calibration, iCloud Private Relay separation, and sanitized qualityProfile snapshot', async () => {
  const proxies = [
    { name: 'JP Native DualISP', type: 'socks5', server: '198.51.100.91', port: 1080, _subName: 'SubA' },
    { name: 'SG Broadcast HighAbuseASN', type: 'socks5', server: '198.51.100.92', port: 1080, _subName: 'SubA' },
  ];
  const eipByServer = {
    '198.51.100.91': { v4: '203.0.113.91' },
    '198.51.100.92': { v4: '203.0.113.92' },
  };
  const responses = {
    ipinfo_web: ip => ip === '203.0.113.91'
      ? { data: { ip, country: 'JP', city: 'Tokyo', asn: { asn: 'AS64510', type: 'isp', name: 'KDDI' }, company: { name: 'KDDI Fiber', type: 'isp' }, privacy: { hosting: false, vpn: false, relay: false } } }
      : { data: { ip, country: 'SG', city: 'Singapore', asn: { asn: 'AS64599', type: 'hosting', name: 'CloudHost' }, company: { name: 'CloudHost', type: 'hosting' }, privacy: { hosting: true, vpn: false } } },
    ipwhois_web: ip => ({
      html: Buffer.from(JSON.stringify(
        ip === '203.0.113.91'
          ? { ip, country_code: 'JP', city: 'Tokyo', connection: { asn: 64510, isp: 'KDDI' } }
          : { ip, country_code: 'SG', city: 'Singapore', connection: { asn: 64599, isp: 'CloudHost' } }
      )).toString('base64'),
    }),
    ipapi_api: ip => ip === '203.0.113.91'
      ? { ip, is_bogon: false, is_datacenter: false, is_vpn: false, is_proxy: false, is_tor: false, is_abuser: false, location: { country_code: 'JP', city: 'Tokyo' }, company: { name: 'KDDI', type: 'isp', abuser_score: '0.0001 (Very Low)' }, asn: { asn: 64510, country: 'JP', type: 'isp', org: 'KDDI', abuser_score: '0.0001 (Very Low)' } }
      : { ip, is_bogon: false, is_datacenter: true, is_vpn: false, is_proxy: false, is_tor: false, is_abuser: false, location: { country_code: 'SG', city: 'Singapore' }, company: { name: 'CloudHost', type: 'hosting', abuser_score: '0.025 (High)' }, asn: { asn: 64599, country: 'GB', type: 'hosting', org: 'CloudHost', abuser_score: '0.025 (High)' } },
    scamalytics_api: ip => ({
      scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: ip === '203.0.113.91' ? 5 : 40, scamalytics_risk: ip === '203.0.113.91' ? 'low' : 'medium', scamalytics_proxy: { is_datacenter: ip !== '203.0.113.91', is_apple_icloud_private_relay: ip === '203.0.113.91' } },
    }),
  };

  const cache = createMemoryCache();
  const rt = makeMockRuntime({ eipByServer, providerResponses: responses, cache });
  const res = await runIPLens(proxies, {
    ...rt,
    args: {
      queryStrategy: 'full',
      riskPolicyMode: 'tag-only',
      channelProfile: 'custom',
      minTrustSources: 2,
      enabledChannels: 'ipinfo_web,ipwhois_web,ipapi_api,scamalytics_api',
      scamalytics_key: 'k1', scamalytics_username: 'u1', scamalytics_node: 'api11',
      ipapi_key: 'k2',
      addressFamily: 'IPv4',
    },
  });

  const [nativeJp, broadcastSg] = res.proxies;
  // 1. Native JP Dual-ISP + iCloud Private Relay separated from VPN risk!
  assert.equal(nativeJp._pw.attributes.native, 'yes');
  assert.equal(nativeJp._pw.attributes.dualIsp, 'yes');
  assert.equal(nativeJp._pw.iplens.profile.network.privacyRelay, true);
  assert.ok(!(nativeJp._pw.attributes.riskFlags || []).includes('vpn'));
  assert.equal(nativeJp._pw.iplens.profile.advisory.aiSuitability, 'standard');

  // 2. Keep subnet information visible but exclude it from per-IP ratings.
  assert.equal(broadcastSg._pw.attributes.native, 'no');
  assert.equal(broadcastSg._pw.attributes.dualIsp, 'no');
  const iaRating = broadcastSg._pw.iplens.profile.reputation.breakdown.find(b => b.source === 'IA');
  assert.equal(iaRating, undefined);
  assert.match(broadcastSg._pw.iplens.profile.byChannel.find(r => r.source === 'IA').score, /Network: high/i);
  assert.equal(broadcastSg._pw.attributes.riskScore, 40);

  // 3. Private snapshot projects qualityProfile (including exitIp for authenticated Workbench copy) without pathId,
  // and stripSnapshotExitIps strips exitIp cleanly for export/backup!
  const snap = await createSnapshot({
    data: { result: res.proxies, raw: { SubA: ['proxies: []'] } },
    profileId: 'beta-inspect',
    admission: 'upstream',
    capturedAt: new Date(rt.clock.t + 1000).toISOString(),
  });
  const jpSnap = snap.nodes[0];
  assert.equal(jpSnap.attributes.native, 'yes');
  assert.equal(jpSnap.attributes.dualIsp, 'yes');
  assert.equal(jpSnap.attributes.qualityProfile.exitIp, '203.0.113.91');
  assert.match(jpSnap.attributes.qualityProfile.city, /^tokyo$/i);
  assert.equal(jpSnap.attributes.qualityProfile.aiSuitability, 'standard');
  assert.equal(jpSnap.attributes.qualityProfile.breakdown.length, 1);
  assert.equal(jpSnap.attributes.riskModel, 'iplens.v3');
  const { readSnapshot } = await import('../src/editor/project.mjs');
  const preview = projectSnapshot(snap);
  assert.equal(readSnapshot(JSON.stringify(preview)).nodes[0].attributes.grade, 'moderate');
  assert.equal(simulateIPLensPolicy(snap.nodes, {}, rt.now()).items[0].grade, 'moderate');
  const old = structuredClone(preview);
  old.nodes[0].attributes.riskModel = 'iplens.v2';
  old.nodes[0].attributes.grade = 'clean';
  assert.equal(simulateIPLensPolicy(readSnapshot(JSON.stringify(old)).nodes, {}, rt.now()).items[0].grade, 'clean');
  assert.doesNotMatch(JSON.stringify(jpSnap.attributes), /pathId/);
  const { stripSnapshotExitIps } = await import('../src/editor/persistence.mjs');
  assert.doesNotMatch(JSON.stringify(stripSnapshotExitIps(snap).nodes[0].attributes), /203\.0\.113\.91|pathId/);
  assert.ok(!Object.values(jpSnap.attributes.qualityProfile.channelStates || {}).includes('not_sampled'));
});

test('IPLens v2.2: persisted circuit-breaker cooldown skips HTTP-META startup on warm runs when dbip_web quota is exhausted', async () => {
  const proxies = [
    { name: 'US Node 01', type: 'socks5', server: '198.51.100.77', port: 1080, _subName: 'SubA' },
    { name: 'US Node 02', type: 'socks5', server: '198.51.100.78', port: 1080, _subName: 'SubA' },
  ];
  const eipByServer = {
    '198.51.100.77': { v4: '203.0.113.77' },
    '198.51.100.78': { v4: '203.0.113.78' },
  };
  let dbipQuotaExhausted = true;
  const responses = {
    ipinfo_web: ip => ({ data: { ip, country: 'US', city: 'Los Angeles', asn: { asn: 'AS64520', type: 'hosting', name: 'DemoHost' }, company: { name: 'DemoHost', type: 'hosting' }, privacy: { hosting: true } } }),
    ipwhois_web: ip => ({ html: Buffer.from(JSON.stringify({ ip, country_code: 'US', city: 'Los Angeles', connection: { asn: 64520, isp: 'DemoHost' } })).toString('base64') }),
    dbip_web: ip => dbipQuotaExhausted
      ? { errorCode: 'OVER_QUERY_LIMIT', error: 'quota exceeded' }
      : { ipAddress: ip, countryCode: 'US', city: 'Los Angeles', threatLevel: 'low', isProxy: false },
  };

  const cache = createMemoryCache();
  const rt = makeMockRuntime({ eipByServer, providerResponses: responses, cache });

  // Run 1 (cold): launches HTTP-META for EIP + dbip_web; Node 01 hits OVER_QUERY_LIMIT -> persists circuit cooldown; Node 02 is circuit-skipped without writing negative evidence
  const run1 = await runIPLens(proxies, {
    ...rt,
    args: { queryStrategy: 'eco', channelProfile: 'web3', addressFamily: 'IPv4', providerConcurrency: 1 },
  });
  assert.equal(rt.calls.metaStarts, 1);
  assert.equal(run1.proxies[0]._pw.iplens.profile.channelStates.dbip_web, 'DAILY_QUOTA_EXCEEDED');
  assert.equal(run1.proxies[1]._pw.iplens.profile.channelStates.dbip_web, 'not_sampled');

  // Run 2 (warm, 5 min later): EIP cached AND dbip_web circuit-breaker persisted -> ZERO HTTP-META startups even for Node 02 (which had no cached dbip_web evidence)!
  rt.clock.t += 5 * 60 * 1000;
  const dbipCallsBeforeRun2 = rt.calls.byChannel.dbip_web || 0;
  const run2 = await runIPLens(proxies, {
    ...rt,
    args: { queryStrategy: 'eco', channelProfile: 'web3', addressFamily: 'IPv4', providerConcurrency: 1 },
  });
  assert.equal(rt.calls.metaStarts, 1, 'Warm run must NOT re-launch HTTP-META while dbip_web is in persisted cooldown');
  assert.equal(rt.calls.byChannel.dbip_web, dbipCallsBeforeRun2, 'Warm run must NOT re-query dbip_web during persisted cooldown');
  assert.equal(run2.proxies[1]._pw.iplens.profile.channelStates.dbip_web, 'not_sampled');

  // Run 3 (after 4h+ negative TTL & 2h circuit cooldown expire, EIP still valid in 6h eco TTL): dbip_web recovers cleanly
  dbipQuotaExhausted = false;
  rt.clock.t += 4 * 60 * 60 * 1000 + 60 * 1000;
  const run3 = await runIPLens(proxies, {
    ...rt,
    args: { queryStrategy: 'eco', channelProfile: 'web3', addressFamily: 'IPv4', providerConcurrency: 1 },
  });
  assert.equal(rt.calls.metaStarts, 2, 'After cooldown & negative TTL expire, HTTP-META should run for dbip_web recovery');
  assert.equal(run3.proxies[0]._pw.iplens.profile.channelStates.dbip_web, 'parsed');
  assert.equal(run3.proxies[1]._pw.iplens.profile.channelStates.dbip_web, 'parsed');
});

test('trial-only risk fields stay observable but cannot change admission, including warm cache', async () => {
  const ip = '203.0.113.36';
  const proxy = { name: 'Demo', type: 'socks5', server: '198.51.100.36', port: 1080, _subName: 'Demo' };
  const args = { channelProfile: 'custom', enabledChannels: 'ipdata_api,scamalytics_api', queryStrategy: 'full',
    ipdata_key: 'demo', scamalytics_key: 'demo', scamalytics_username: 'demo', scamalytics_node: 'api11',
    riskPolicyMode: 'strict', riskFactors: 'tor,residential_proxy', addressFamily: 'IPv4', admissionMode: 'mark' };
  async function check(trial) {
    const rt = makeMockRuntime({ eipByServer: { [proxy.server]: { v4: ip } }, providerResponses: {
      ipdata_api: () => ({ ip, country_code: 'JP', ...(trial && { threat: { is_tor: true } }) }),
      scamalytics_api: () => ({ scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 5,
        ...(trial && { scamalytics_proxy: { is_resproxy: true }, scamalytics_isp: 'Trial ISP' }) } }),
    } });
    const run = async () => (await runIPLens([{ ...proxy }], { ...rt, args })).proxies[0]._pw;
    const cold = await run();
    const warm = await run();
    assert.equal(rt.calls.providerRequests.length, 2);
    assert.deepEqual(warm.attributes, cold.attributes);
    assert.equal(warm.accepted, true);
    assert.equal(cold.accepted, true);
    return cold.attributes;
  }
  assert.deepEqual(await check(true), await check(false));
});

test('IPLens v2.3.2 full-15 calibration: iphub block_class, unique-source MultiSourceMalicious, outlier dampening, super-majority HostIP, MaxMind native priority, OTX>=3, and rate pacing', async () => {
  const proxies = [
    { name: 'AU SingleOutlierIPQS', type: 'socks5', server: '198.51.100.111', port: 1080, _subName: 'SubA' },
    { name: 'SG ArinBroadcast', type: 'socks5', server: '198.51.100.112', port: 1080, _subName: 'SubA' },
  ];
  const eipByServer = {
    '198.51.100.111': { v4: '203.0.113.111' },
    '198.51.100.112': { v4: '203.0.113.112' },
  };
  const sleepCalls = [];
  const responses = {
    scamalytics_api: ip => ({
      scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 5, scamalytics_risk: 'low', scamalytics_proxy: { is_datacenter: true } },
    }),
    proxycheck_api: ip => ({
      status: 'ok',
      [ip]: { network: { asn: 'AS64550', organisation: 'CloudVPS', type: 'Hosting' }, location: { country_code: ip.endsWith('.111') ? 'AU' : 'SG' }, detections: { risk: 33, proxy: false, vpn: false, tor: false, hosting: true } },
    }),
    abuseipdb_api: ip => ({
      data: { ipAddress: ip, abuseConfidenceScore: 0, usageType: 'Commercial', countryCode: ip.endsWith('.111') ? 'AU' : 'SG', totalReports: 0 },
    }),
    ipapi_api: ip => ({
      ip, is_datacenter: true, is_vpn: false, is_proxy: false, is_tor: false, is_abuser: false,
      location: { country_code: ip.endsWith('.111') ? 'AU' : 'SG' },
      company: { name: 'CloudVPS', type: 'isp', abuser_score: '0.0001 (Very Low)' },
      asn: { asn: 64550, country: ip.endsWith('.111') ? 'AU' : 'SG', type: 'hosting', org: 'CloudVPS', abuser_score: '0.0001 (Very Low)' },
    }),
    iphub_api: ip => ({
      ip, countryCode: ip.endsWith('.111') ? 'AU' : 'SG', asn: 64550, isp: 'CloudVPS', block: ip.endsWith('.111') ? 1 : 0,
    }),
    maxmind_api: ip => ({
      traits: { ip_address: ip, autonomous_system_number: 64550, autonomous_system_organization: 'CloudVPS' },
      country: { iso_code: ip.endsWith('.111') ? 'AU' : 'SG' },
      registered_country: { iso_code: ip.endsWith('.111') ? 'AU' : 'US' },
    }),
    ipqs_api: ip => ({
      success: true, fraud_score: ip.endsWith('.111') ? 100 : 10,
      country_code: ip.endsWith('.111') ? 'AU' : 'SG', ISP: 'CloudVPS', ASN: 64550,
      proxy: ip.endsWith('.111'), vpn: ip.endsWith('.111'), tor: false,
      recent_abuse: ip.endsWith('.111'), bot_status: ip.endsWith('.111'),
    }),
    otx_api: ip => ({
      indicator: ip, country_code: ip.endsWith('.111') ? 'AU' : 'SG', asn: 'AS64550',
      reputation: 0, pulse_info: { count: ip.endsWith('.111') ? 1 : 3 },
    }),
    abstract_api: ip => ({
      ip_address: ip, location: { country_code: ip.endsWith('.111') ? 'AU' : 'SG' },
      asn: { asn: 64550, name: 'CloudVPS', type: 'hosting' },
      company: { name: 'CloudVPS', type: 'hosting' },
      security: { is_vpn: false, is_proxy: false, is_tor: false, is_hosting: true, is_abuse: false },
    }),
    ipinfo_web: ip => ({
      data: { ip, country: ip.endsWith('.111') ? 'AU' : 'SG', asn: { asn: 'AS64550', type: 'hosting', name: 'CloudVPS' }, privacy: { hosting: true } },
    }),
    ipwhois_web: ip => ({
      html: Buffer.from(JSON.stringify({ ip, country_code: ip.endsWith('.111') ? 'AU' : 'SG', connection: { asn: 64550, isp: 'CloudVPS' } })).toString('base64'),
    }),
  };

  const cache = createMemoryCache();
  const rt = makeMockRuntime({ eipByServer, providerResponses: responses, cache });
  const res = await runIPLens(proxies, {
    ...rt,
    sleep: async ms => { sleepCalls.push(ms); rt.clock.t += ms; },
    args: {
      queryStrategy: 'full',
      riskPolicyMode: 'balanced',
      admissionMode: 'mark',
      channelProfile: 'custom',
      enabledChannels: 'scamalytics_api,proxycheck_api,abuseipdb_api,ipapi_api,iphub_api,maxmind_api,ipqs_api,otx_api,abstract_api,ipinfo_web,ipwhois_web',
      scamalytics_key: 'k', scamalytics_username: 'u', scamalytics_node: 'api11',
      proxycheck_key: 'k', abuseipdb_key: 'k', ipapi_key: 'k', iphub_key: 'k',
      maxmind_account_id: '12345', maxmind_license_key: 'k', ipqs_key: 'k', otx_key: 'k',
      abstract_key: 'k', abstract_product: 'ip_intelligence',
      addressFamily: 'IPv4',
      dataConcurrency: 2,
    },
  });

  const [auNode, sgNode] = res.proxies;
  // 1. IPHub block classes are informational only.
  const auIh = auNode._pw.iplens.profile.reputation.breakdown.find(b => b.source === 'IH');
  const sgIh = sgNode._pw.iplens.profile.reputation.breakdown.find(b => b.source === 'IH');
  assert.equal(auIh, undefined);
  assert.equal(sgIh, undefined);
  assert.equal(auNode._pw.iplens.profile.byChannel.find(r => r.source === 'IH').score, 'Block: 1');
  assert.equal(sgNode._pw.iplens.profile.byChannel.find(r => r.source === 'IH').score, 'Block: 0');

  // 2. Single-source IPQS (recent_abuse + bot + score 100) vs 5 Clean sources -> elevated (NOT high_risk/MultiSourceMalicious!), accepted in balanced!
  assert.equal(auNode._pw.iplens.grade, 'elevated');
  assert.equal(auNode._pw.accepted, true);
  assert.ok(!auNode._pw.iplens.blockReasons.includes('MultiSourceMalicious'));
  // OTX pulse_count=1 does NOT falsely trigger threat
  assert.ok(!(auNode._pw.attributes.riskFlags || []).includes('threat'));

  // 3. Super-majority hosting (5+ Hosting vs 1 ISP/Business) -> datacenter (not unknown!)
  assert.equal(auNode._pw.attributes.ipType, 'datacenter');

  // 4. MaxMind RIR registered_country=US overrides ipapi asn_country=SG -> native='no' (broadcast!)
  assert.equal(sgNode._pw.attributes.native, 'no');
  assert.equal(auNode._pw.attributes.native, 'yes');
  // OTX pulse_count=3 DOES trigger threat signal -> elevated!
  assert.ok((sgNode._pw.attributes.riskFlags || []).includes('threat'));
  assert.equal(sgNode._pw.iplens.grade, 'elevated');

  // 5. abstract_api (minIntervalMs=1500) invoked rate pacer between the 2 IPs!
  assert.ok(sleepCalls.some(ms => ms >= 1000 && ms <= 1500), `Expected abstract_api pacing sleep, got ${JSON.stringify(sleepCalls)}`);
});

test('IPLens v2.3.3: official APIs use direct-first with transport-only proxy fallback, and snapshot projects indicators + byChannel without leaking IPs/secrets', async () => {
  const proxies = [
    { name: 'JP DirectFallbackTest', type: 'socks5', server: '198.51.100.120', port: 1080, _subName: 'SubA' },
  ];
  const eipByServer = { '198.51.100.120': { v4: '203.0.113.120' } };
  const attempts = [];
  const baseRt = makeMockRuntime({
    eipByServer,
    providerResponses: {
      ipapi_api: ip => ({
        ip, is_datacenter: true, is_vpn: false, is_proxy: false, is_tor: false, is_abuser: false,
        location: { country_code: 'JP', city: 'Tokyo' },
        company: { name: 'DemoNet', type: 'hosting', abuser_score: '0.0001 (Very Low)' },
        asn: { asn: 64560, country: 'US', type: 'hosting', org: 'DemoNet', abuser_score: '0.0001 (Very Low)' },
      }),
      maxmind_api: ip => ({
        traits: { ip_address: ip, autonomous_system_number: 64560, autonomous_system_organization: 'DemoNet' },
        country: { iso_code: 'JP' }, registered_country: { iso_code: 'US' },
      }),
      virustotal_api: ip => ({
        data: { id: ip, attributes: { asn: 64560, as_owner: 'DemoNet', country: 'JP', reputation: 0, last_analysis_stats: { malicious: 1, suspicious: 2, undetected: 60, harmless: 25, timeout: 0 } } },
      }),
      otx_api: ip => ({
        indicator: ip, country_code: 'JP', asn: 'AS64560', reputation: 0, pulse_info: { count: 2 },
      }),
      abuseipdb_api: ip => ({
        data: { ipAddress: ip, abuseConfidenceScore: 0, usageType: 'Data Center/Web Hosting/Transit', countryCode: 'JP', totalReports: 4 },
      }),
      ipinfo_web: ip => ({
        data: { ip, country: 'JP', city: 'Tokyo', asn: { asn: 'AS64560', type: 'hosting', name: 'DemoNet' }, privacy: { hosting: true } },
      }),
    },
  });

  // Wrap transport: simulate direct transport timeout ONLY for maxmind_api so it must fall back to localProxy!
  const wrappedTransport = async req => {
    if (req.channel) attempts.push({ ch: req.channel, usedProxy: Boolean(req.proxy) });
    if (req.channel === 'maxmind_api' && !req.proxy) {
      throw new Error('ETIMEDOUT');
    }
    return baseRt.transport(req);
  };

  const res = await runIPLens(proxies, {
    ...baseRt,
    transport: wrappedTransport,
    sleep: async () => {},
    args: {
      queryStrategy: 'full',
      riskPolicyMode: 'tag-only',
      channelProfile: 'custom',
      enabledChannels: 'ipapi_api,maxmind_api,virustotal_api,otx_api,abuseipdb_api,ipinfo_web',
      ipapi_key: 'secret-ipapi-123456',
      maxmind_account_id: '123456', maxmind_license_key: 'secret-maxmind-123456',
      virustotal_key: 'secret-vt-123456', otx_key: 'secret-otx-123456', abuseipdb_key: 'secret-ab-123456',
      addressFamily: 'IPv4',
    },
  });

  // 1. Official APIs (ipapi_api) went direct-first (usedProxy=false) even while localProxy was live!
  assert.deepEqual(attempts.filter(a => a.ch === 'ipapi_api'), [{ ch: 'ipapi_api', usedProxy: false }]);
  // 2. maxmind_api tried direct first, hit ETIMEDOUT, then seamlessly fell back to localProxy!
  assert.deepEqual(attempts.filter(a => a.ch === 'maxmind_api'), [
    { ch: 'maxmind_api', usedProxy: false },
    { ch: 'maxmind_api', usedProxy: true },
  ]);
  // 3. Keyless Web demo (ipinfo_web) still used proxy-first!
  assert.deepEqual(attempts.filter(a => a.ch === 'ipinfo_web'), [{ ch: 'ipinfo_web', usedProxy: true }]);

  // 4. Snapshot projects Layer-2 indicators & Layer-3 byChannel table strictly validated & zero raw IP/secret leaks!
  const snap = await createSnapshot({
    data: { result: res.proxies, raw: { SubA: ['proxies: []'] } },
    profileId: 'inspector-layer3',
    admission: 'upstream',
    capturedAt: new Date(baseRt.clock.t + 1000).toISOString(),
  });
  const qp = snap.nodes[0].attributes.qualityProfile;
  assert.deepEqual(qp.indicators, { vtMalicious: 1, vtSuspicious: 2, otxPulses: 2, abuseReports: 4 });
  assert.ok(Array.isArray(qp.byChannel) && qp.byChannel.length === 6);
  const mmRow = qp.byChannel.find(r => r.channel === 'maxmind_api');
  const vtRow = qp.byChannel.find(r => r.channel === 'virustotal_api');
  const otxRow = qp.byChannel.find(r => r.channel === 'otx_api');
  assert.equal(mmRow?.country, 'JP');
  assert.equal(mmRow?.regCountry, 'US');
  assert.equal(vtRow?.score, 'Mal:1 Susp:2');
  assert.equal(otxRow?.score, 'Pulse:2');
  assert.equal(qp.exitIp, '203.0.113.120');
  const snapJson = JSON.stringify(snap);
  assert.doesNotMatch(snapJson, /secret-ipapi|secret-maxmind|secret-vt/);
  const { stripSnapshotExitIps } = await import('../src/editor/persistence.mjs');
  const exported = stripSnapshotExitIps({ ...snap, nodes: snap.nodes.map(({ proxy: _p, ...n }) => n) });
  assert.doesNotMatch(JSON.stringify(exported), /203\.0\.113\.120|198\.51\.100\.120|secret-ipapi|secret-maxmind|secret-vt/);
});

test('IPLens v2.3.4: smart Stage 1 runs AbuseIPDB & OTX unconditionally, and early-stop free-merges already-cached Stage 2 evidence', async () => {
  const proxies = [
    { name: 'Cached Full Audit Node', type: 'vless', server: '192.0.2.134', port: 443, uuid: 'u134', _subName: 'SubA' },
  ];
  const cache = createMemoryCache();
  const clock = { t: Date.parse('2026-12-20T16:00:00.000Z') };
  const rt = makeMockRuntime({
    cache,
    clock,
    eipByServer: { '192.0.2.134': { v4: '203.0.113.134' } },
    providerResponses: {
      scamalytics_api: ip => ({
        scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 90, scamalytics_risk: 'very high', scamalytics_proxy: { is_tor: true } },
        external_datasources: { x4bnet: { is_tor: true } },
      }),
      abuseipdb_api: ip => ({
        data: { ipAddress: ip, abuseConfidenceScore: 30, totalReports: 7, countryCode: 'US', usageType: 'Data Center/Web Hosting/Transit' },
      }),
      otx_api: ip => ({ indicator: ip, country_code: 'US', pulse_info: { count: 4 } }),
      virustotal_api: () => ({
        data: { id: '203.0.113.134', attributes: { country: 'US', last_analysis_stats: { malicious: 2, suspicious: 1, harmless: 65 } } },
      }),
      ipqs_api: () => ({ success: true, fraud_score: 88, country_code: 'US', tor: true, recent_abuse: true }),
      abstract_api: () => ({ ip_address: '203.0.113.134', security: { is_abuse: false, is_tor: true }, location: { country_code: 'US' } }),
    },
  });

  const baseArgs = {
    channelProfile: 'custom',
    enabledChannels: 'scamalytics_api,abuseipdb_api,otx_api,virustotal_api,ipqs_api,abstract_api',
    scamalytics_key: 'k1', scamalytics_username: 'u1', scamalytics_node: 'api11',
    abuseipdb_key: 'k2', otx_key: 'k3', virustotal_key: 'k4', ipqs_key: 'k5', abstract_key: 'k6',
    riskPolicyMode: 'tag-only',
    addressFamily: 'IPv4',
  };

  // Run 1: full populates virustotal_api (Stage 2) into cache; ipqs_api & abstract_api left uncached
  await runIPLens(proxies, {
    ...rt,
    sleep: async () => {},
    args: { ...baseArgs, queryStrategy: 'full', enabledChannels: 'virustotal_api' },
  });
  assert.equal(rt.calls.byChannel.virustotal_api, 1);

  // Run 2: smart runs all Stage 1 (scamalytics + abuseipdb + otx), FREE-MERGES cached virustotal_api (0 extra VT calls!),
  // and ONLY early-stops uncached ipqs_api + abstract_api (waterfallSkipped = 2)!
  const rSmart = await runIPLens(proxies, {
    ...rt,
    sleep: async () => {},
    args: { ...baseArgs, queryStrategy: 'smart' },
  });
  assert.equal(rt.calls.byChannel.scamalytics_api, 1);
  assert.equal(rt.calls.byChannel.abuseipdb_api, 1);
  assert.equal(rt.calls.byChannel.otx_api, 1);
  assert.equal(rt.calls.byChannel.virustotal_api, 1); // 0 new VT call — served from cache!
  assert.equal(rt.calls.byChannel.ipqs_api || 0, 0);
  assert.equal(rt.calls.byChannel.abstract_api || 0, 0);
  assert.equal(rSmart.summary.cacheStats.waterfallSkipped, 2);

  // Verify the free-merged VT evidence is present in profile indicators & byChannel!
  const profile = rSmart.proxies[0]._pw.iplens.profile;
  assert.equal(profile.indicatorSummary.vtMalicious, 2);
  assert.equal(profile.indicatorSummary.otxPulses, 4);
  assert.equal(profile.indicatorSummary.abuseReports, 7);
  assert.equal(profile.byChannel.find(r => r.channel === 'virustotal_api')?.state, 'parsed');
  assert.equal(profile.byChannel.find(r => r.channel === 'ipqs_api')?.state, 'WATERFALL_EARLY_STOP');
});

test('IPLens auto profile free-merges already-cached official API evidence without credentials (0 network calls)', async () => {
  const proxies = [
    { name: 'JP Cached Keyless Node', type: 'vless', server: '192.0.2.155', port: 443, uuid: 'u155', _subName: 'SubA' },
  ];
  const cache = createMemoryCache();
  const clock = { t: Date.parse('2026-12-20T12:00:00.000Z') };
  const ip = '203.0.113.155';

  // Run 1: populate cache with official API credentials
  const rt1 = makeMockRuntime({
    cache, clock,
    eipByServer: { '192.0.2.155': { v4: ip } },
    providerResponses: {
      scamalytics_api: () => ({ scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: 8, scamalytics_risk: 'low' } }),
      abuseipdb_api: () => ({ data: { ipAddress: ip, abuseConfidenceScore: 0, totalReports: 0, countryCode: 'JP', usageType: 'Fixed Line ISP' } }),
      maxmind_api: () => ({ traits: { ip_address: ip }, country: { iso_code: 'JP' }, registered_country: { iso_code: 'JP' }, city: { names: { en: 'Tokyo' } } }),
      ipinfo_web: () => ({ data: { ip, country: 'JP', city: 'Tokyo', asn: { asn: 'AS2516', name: 'KDDI', type: 'isp' }, company: { name: 'KDDI', type: 'isp' } } }),
      ipwhois_web: () => ({ html: Buffer.from(JSON.stringify({ ip, country_code: 'JP', city: 'Tokyo', connection: { asn: 2516, isp: 'KDDI' } })).toString('base64') }),
    },
  });
  await runIPLens(proxies, {
    ...rt1,
    args: {
      queryStrategy: 'smart', addressFamily: 'IPv4',
      providers: {
        scamalytics: { api_key: 'k', username: 'u', node: 'api11' },
        abuseipdb: { api_key: 'k2' },
        maxmind: { account_id: '12345', license_key: 'k3' },
      },
    },
  });

  // Run 2: ZERO credentials mounted under smart/auto -> merges cached Scamalytics/AbuseIPDB/MaxMind with 0 external requests!
  let netCalls = 0;
  const rt2 = makeMockRuntime({
    cache, clock,
    eipByServer: { '192.0.2.155': { v4: ip } },
    providerResponses: {},
  });
  const origTransport = rt2.transport;
  rt2.transport = async req => { netCalls++; return origTransport(req); };
  const outSmart = await runIPLens(proxies, { ...rt2, args: { queryStrategy: 'smart', addressFamily: 'IPv4' } });
  assert.equal(netCalls, 0);
  assert.equal(outSmart.proxies[0]._pw.attributes.native, 'yes');
  assert.ok(Number.isFinite(outSmart.proxies[0]._pw.attributes.riskScore));
  assert.equal(outSmart.proxies[0]._pw.iplens.profile.byChannel.some(r => r.channel === 'scamalytics_api'), true);
  assert.equal(outSmart.proxies[0]._pw.iplens.profile.byChannel.some(r => r.channel === 'maxmind_api'), true);

  // Run 3: explicit eco/web3 respects web3-only boundary (does NOT pull official API cache)
  const outEco = await runIPLens(proxies, { ...rt2, args: { queryStrategy: 'eco', addressFamily: 'IPv4' } });
  assert.equal(outEco.proxies[0]._pw.iplens.profile.byChannel.some(r => r.channel === 'scamalytics_api'), false);
});

test('provider cache keeps scoring evidence and field totals without duplicate field diagnostics', () => {
  const target = '8.8.8.8';
  const parsed = parseProviderResponse(IPLENS_CONTRACT, {
    source: 'ipinfo_web', target, observedAt: new Date().toISOString(), http: 200,
    transportStatus: 'PARTIAL_FIELDS', data: { data: { ip: target, country: 'US', city: 'Example' } },
  });
  assert.equal(parsed.state, 'parsed');
  const store = createMemoryCache();
  const cache = createLayeredCache(store);
  const args = [parsed.source, 'target', target, 'node', 'path'];
  cache.writeEvidence(...args, parsed);
  const read = () => cache.readEvidence(...args).parsed;
  assert.ok(parsed.fieldChecks.length > 0);
  assert.equal(read().fieldChecks, undefined);
  const profile = value => buildEvidenceProfile(target, [value], IPLENS_CONTRACT);
  assert.deepEqual(profile(read()), profile({ ...parsed, cached: true }));
  store.set(cache.evidenceKey(...args), { ok: true, ts: Date.now(), parsed }, 60000);
  assert.deepEqual(profile(read()), profile({ ...parsed, cached: true }));
});

test('native get/set cache writes once per entry and preserves both exit families across restart', () => {
  const entries = new Map();
  let writes = 0;
  const native = { get: k => entries.get(k), set(k, v) { writes++; entries.set(k, structuredClone(v)); } };
  const c = createLayeredCache(native);
  c.writeEipResults('n', 'p', [
    { family: 4, res: { ok: true, ip: '192.0.2.1' } },
    { family: 6, res: { ok: false, reason: 'Timeout' } },
  ]);
  assert.equal(writes, 1);
  const restored = createLayeredCache(native);
  assert.equal(restored.readEipFamily('n', 'p', 4).ip, '192.0.2.1');
  assert.equal(restored.readEipFamily('n', 'p', 6).reason, 'Timeout');
});

test('a paced fallback respects spacing, counts both attempts, and yields to unrelated queries', async () => {
  const nodes = [1, 2, 3].map(n => ({ name: 'Test ' + n, server: '192.0.2.' + n, type: 'socks5', port: 1080 }));
  const rt = makeMockRuntime({ eipByServer: Object.fromEntries(nodes.map((n, i) => [n.server, { v4: '198.51.100.' + (i + 1) }])) });
  const times = [];
  let active = 0, peak = 0, others = 0, duringWait = false;
  const args = { addressFamily: 'IPv4', dataConcurrency: 1, channelProfile: 'custom', queryStrategy: 'smart',
    enabledChannels: 'abuseipdb_api,virustotal_api', abuseipdb_key: 'dummy', virustotal_key: 'dummy' };
  const out = await runIPLens(nodes, {
    ...rt, args,
    sleep: async ms => {
      const before = others;
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));
      duringWait ||= others > before;
      rt.clock.t += ms;
    },
    transport: async req => {
      if (!req.channel) return rt.transport(req);
      peak = Math.max(peak, ++active);
      try {
        await new Promise(resolve => setImmediate(resolve));
        if (req.channel === 'virustotal_api') {
          times.push(rt.now());
          if (times.length === 1) throw new Error('ETIMEDOUT');
        } else others++;
        return { status: 200, body: '{}' };
      } finally { active--; }
    },
  });
  assert.equal(peak, 1);
  assert.equal(times.length, 4);
  assert.equal(others, 3);
  assert.ok(times.slice(1).every((t, i) => t - times[i] >= 15500));
  assert.ok(duringWait);
  assert.equal(out.summary.providerRequests, 7);
});

test('TLS-only evidence never confirms a dead node even when two controls work', async () => {
  const nodes = [1, 2, 3].map(n => ({ name: 'Test ' + n, server: '192.0.2.' + n, type: 'socks5', port: 1080 }));
  const rt = makeMockRuntime();
  const out = await runIPLens(nodes, {
    ...rt, combined: true, args: { addressFamily: 'IPv4', filterDead: true, admissionMode: 'mark', deadRecheck: true },
    transport: async req => {
      if (!req.channel && req.proxy.includes('192.0.2.3:')) throw new Error('TLS handshake failed');
      return rt.transport(req);
    },
  });
  assert.equal(out.proxies[2]._pw.status, 'failed');
  assert.equal(out.proxies[2]._pw.autoDead, false);
  assert.equal(out.summary.deadConfirmed, 0);
});

test('dual-stack uses bounded request slots without skipping endpoints or renewing cached IPv4', async () => {
  const rt = makeMockRuntime();
  const nodes = [1, 2, 3, 4].map(n => ({ name: 'Test ' + n, server: '192.0.2.' + n, type: 'socks5', port: 1080 }));
  let active = 0, peak = 0;
  const run = (addressFamily, proxies = nodes) => runIPLens(proxies, {
    ...rt, args: { addressFamily, exitConcurrency: 2, channelProfile: 'custom', enabledChannels: 'ipinfo_web' },
    transport: async req => {
      if (req.channel) return { status: 200, body: JSON.stringify({ data: { ip: '8.8.8.8', country: 'JP' } }) };
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      return rt.transport(req);
    },
  });
  const initial = await run('IPv4', nodes.slice(0, 1));
  rt.clock.t += 60000;
  const result = await run('Dual');
  assert.equal(rt.calls.eipRequests, 24);
  assert.equal(peak, 6);
  assert.equal(result.proxies[0]._pw.checkedAt, initial.proxies[0]._pw.checkedAt);
  assert.equal(result.proxies[0]._pw.expiresAt, initial.proxies[0]._pw.expiresAt);
});

test('a skipped source does not consume the per-IP budget for the next provider', async () => {
  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  const cache = createLayeredCache(rt.cache, { now: rt.now });
  cache.tripChannel('scamalytics_api', 'RATE_LIMIT');
  await runIPLens([{ name: 'Test', type: 'socks5', port: 1080, server: '192.0.2.1' }], {
    ...rt, args: { channelProfile: 'custom', enabledChannels: 'scamalytics_api,abuseipdb_api',
      scamalytics_key: 'dummy', scamalytics_username: 'example', scamalytics_node: 'api11', abuseipdb_key: 'dummy',
      maxRequestsPerIp: 1, addressFamily: 'IPv4' },
  });
  assert.equal(rt.calls.byChannel.abuseipdb_api, 1);
  assert.equal(rt.calls.byChannel.scamalytics_api, undefined);
});

test('queued requests respect a newly opened provider circuit without charging quota or losing other sources', async () => {
  const nodes = Array.from({ length: 36 }, (_, i) => ({
    name: 'Node ' + i, server: '192.0.2.' + (i + 1), type: 'socks5', port: 1080,
  }));
  const rt = makeMockRuntime({
    eipByServer: Object.fromEntries(nodes.map(n => [n.server, { v4: n.server }])),
    providerResponses: { ...cleanProviderFixtures, otx_api: ip => ({ indicator: ip, country_code: 'JP' }) },
    statusOverride: { virustotal_api: 429 },
  });
  const args = { addressFamily: 'IPv4', dataConcurrency: 2, channelProfile: 'custom', queryStrategy: 'full',
    enabledChannels: 'abuseipdb_api,virustotal_api,otx_api', abuseipdb_key: 'dummy', virustotal_key: 'dummy', otx_key: 'dummy' };
  const out = await runIPLens(nodes, { ...rt, args, sleep: async ms => { rt.clock.t += ms; } });
  assert.equal(rt.calls.byChannel.virustotal_api, 1);
  assert.equal(rt.calls.byChannel.abuseipdb_api, nodes.length);
  assert.equal(rt.calls.byChannel.otx_api, nodes.length);
  assert.equal(out.summary.cacheStats.providerCircuitSkipped, nodes.length - 1);
  const day = new Date(rt.now()).toISOString().slice(0, 10);
  assert.equal(rt.cache.get('pw:iplens:v2:default:quota:' + day + ':virustotal_api').count, 1);
});

test('fresh self-route evidence is counted on the first run, even after slow HTTP responses', async () => {
  const nodes = [{ name: 'Test', type: 'socks5', server: '192.0.2.7', port: 1080 }];
  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  const runtime = { ...rt, args: { addressFamily: 'IPv4', channelProfile: 'web3' }, transport: async req => {
    if (req.channel === 'dbip_web') rt.clock.t += 1000;
    return rt.transport(req);
  } };
  const live = (await runIPLens(nodes, runtime)).proxies[0]._pw;
  const before = rt.calls.providerRequests.length;
  const warm = (await runIPLens(nodes, runtime)).proxies[0]._pw;
  assert.equal(rt.calls.providerRequests.length, before);
  assert.equal(live.iplens.channelSummary.dbip_web.state, 'parsed');
  assert.equal(warm.iplens.profile.reputation.sourceCount, 3);
  assert.equal(live.iplens.profile.reputation.sourceCount, warm.iplens.profile.reputation.sourceCount);
  assert.equal(live.stages.iplens.riskScore, warm.stages.iplens.riskScore);
  assert.equal(live.iplens.grade, warm.iplens.grade);
});

test('automatic exit probing stops at IPv4, even with missing intelligence or expired IPv6 failures', async () => {
  const nodes = [{ name: 'Example', server: '192.0.2.1', type: 'socks5', port: 1080 }];
  const rt = makeMockRuntime();
  const run = (args = {}) => runIPLens(nodes, { ...rt, args: {
    channelProfile: 'custom', enabledChannels: 'ipinfo_web', ...args,
  } });
  const first = await run();
  assert.equal(first.proxies[0]._pw.status, 'unknown');
  assert.equal(first.summary.cacheStats.eipMiss, 1);
  assert.equal(rt.calls.eipRequests, 3);
  await run({ addressFamily: 'Dual' });
  assert.equal(rt.calls.eipRequests, 6);
  rt.clock.t += 31 * 60000;
  const starts = rt.calls.metaStarts;
  await run();
  assert.equal(rt.calls.metaStarts, starts);
  assert.equal(rt.calls.eipRequests, 6);
  await run({ addressFamily: 'Dual' });
  assert.equal(rt.calls.eipRequests, 9);
});

test('automatic fallback waits for IPv4 recovery, reuses IPv6 and switches back when IPv4 recovers', async () => {
  const server = '192.0.2.2';
  const nodes = [{ name: 'Example', server, type: 'socks5', port: 1080 }];
  const info = { v6: '2001:db8::7' };
  const rt = makeMockRuntime({ eipByServer: { [server]: info } });
  const order = [];
  const run = (args = {}) => runIPLens(nodes, { ...rt, args: {
    channelProfile: 'custom', enabledChannels: 'ipinfo_web', ...args,
  }, transport: async req => {
    if (req.channel) {
      const ip = decodeURIComponent(req.url).includes(':0db8:') ? info.v6 : info.v4;
      return { status: 200, body: JSON.stringify({ data: { ip, country: ip === info.v6 ? 'JP' : 'US' } }) };
    }
    order.push(/api6\.ipify|ipv6\.icanhazip|6\.ident\.me/.test(req.url) ? 6 : 4);
    return rt.transport(req);
  } });
  const first = await run();
  assert.deepEqual(order, [...Array(13).fill(4), 6, 6, 6]);
  assert.equal(first.proxies[0]._pw.attributes.country, 'JP');
  assert.equal(first.summary.deadConfirmed, 0);
  await run();
  assert.equal(order.length, 16);
  info.v4 = '198.51.100.77';
  rt.clock.t += 31 * 60000;
  const next = await run();
  assert.deepEqual(order.slice(16), [4, 4, 4]);
  assert.equal(next.proxies[0]._pw.attributes.country, 'US');
  const dual = await run({ addressFamily: 'Dual', primaryFamily: 'IPv6' });
  assert.equal(dual.proxies[0]._pw.attributes.country, 'JP');
  assert.equal(order.length, 19);
});

test('automatic fallback can fill a missing IPv6 slot after cached IPv4 failure, with no probes in reevaluation', async () => {
  const nodes = [{ name: 'Example', server: '192.0.2.3', type: 'socks5', port: 1080 }];
  const rt = makeMockRuntime({ eipByServer: { '192.0.2.3': { v6: '2001:db8::9' } } });
  await runIPLens(nodes, { ...rt, args: { stage: 'EIP', addressFamily: 'IPv4' } });
  assert.equal(rt.calls.eipRequests, 13);
  await runIPLens(nodes, { ...rt, args: { stage: 'Reevaluate' } });
  assert.equal(rt.calls.eipRequests, 13);
  await runIPLens(nodes, { ...rt, args: { stage: 'EIP' } });
  assert.equal(rt.calls.eipRequests, 16);
  const cached = await runIPLens(nodes, { ...rt, args: { stage: 'Reevaluate' } });
  assert.equal(cached.summary.uniqueExitIps, 1);
  assert.equal(rt.calls.eipRequests, 16);
});

test('DB-IP limits live routes, shares only identical paths and keeps evidence on the correct node', async () => {
  const nodes = [1, 2, 3, 4].map(n => ({ name: 'Node ' + n, server: '192.0.2.' + n, type: 'socks5', port: 1080 }));
  nodes.push({ ...nodes[1], name: 'Duplicate' });
  for (const dataConcurrency of [1, 2, 6]) {
    const rt = makeMockRuntime();
    let active = 0, peak = 0;
    const calls = [];
    const args = { dataConcurrency, channelProfile: 'custom', enabledChannels: 'dbip_web' };
    const run = () => runIPLens(nodes, { ...rt, args, transport: async req => {
      if (!req.channel) return rt.transport(req);
      calls.push([req.proxy, req.method]);
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      if (req.method === 'GET') return rt.transport(req);
      const second = req.proxy.includes('192.0.2.2:');
      const mismatch = req.proxy.includes('192.0.2.3:');
      const ipAddress = mismatch ? '1.1.1.1' : '8.8.8.8';
      return { status: 200, body: JSON.stringify({ ipAddress, countryCode: second ? 'JP' : 'US', threatLevel: 'low' }) };
    } });
    const live = await run();
    assert.equal(peak, Math.min(2, dataConcurrency));
    assert.equal(calls.length, 8);
    assert.equal(live.summary.providerRequests, calls.length);
    for (const n of nodes) {
      assert.deepEqual(calls.filter(([p]) => p === 'mock-proxy://' + n.server + ':1080').map(([, m]) => m), ['GET', 'POST']);
    }
    assert.deepEqual(live.proxies.map(p => p._pw.attributes.country), ['US', 'JP', null, 'US', 'JP']);
    assert.equal(live.proxies[2]._pw.iplens.channelSummary.dbip_web.reason, 'IP_MISMATCH');
    const warm = await run();
    assert.equal(calls.length, 8);
    assert.deepEqual(warm.proxies.map(p => p._pw.attributes), live.proxies.map(p => p._pw.attributes));
  }
});

test('IPv6-only exits do not open a new proxy session for unsupported DB-IP lookups', async () => {
  const nodes = [{ name: 'Test', server: '192.0.2.1', type: 'socks5', port: 1080 }];
  const rt = makeMockRuntime({ eipByServer: { '192.0.2.1': { v6: '2001:db8::5' } } });
  const args = { addressFamily: 'IPv6', channelProfile: 'custom', enabledChannels: 'dbip_web' };
  await runIPLens(nodes, { ...rt, args: { ...args, stage: 'EIP' } });
  await runIPLens(nodes, { ...rt, args });
  assert.equal(rt.calls.metaStarts, 1);
  assert.equal(rt.calls.providerRequests.length, 0);
});

test('DB-IP cooldown stops queued routes and a pending second step without caching a false failure', async () => {
  const nodes = [1, 2, 3, 4].map(n => ({ name: 'Node ' + n, server: '192.0.2.' + n, type: 'socks5', port: 1080 }));
  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  const calls = [];
  const args = { channelProfile: 'custom', enabledChannels: 'dbip_web' };
  const out = await runIPLens(nodes, { ...rt, args, transport: async req => {
    if (!req.channel) return rt.transport(req);
    const n = nodes.findIndex(node => req.proxy.includes(node.server + ':')) + 1;
    calls.push([n, req.method]);
    if (n === 2) return { status: 429 };
    if (n === 3 && req.method === 'GET') return { status: 200, body: '<div data-api-key="example-key"></div>' };
    return rt.transport(req);
  } });
  assert.deepEqual(calls, [[1, 'GET'], [1, 'POST'], [2, 'GET'], [3, 'GET']]);
  assert.deepEqual(out.proxies.map(p => p._pw.iplens.profile.channelStates.dbip_web),
    ['parsed', 'RATE_LIMIT', 'not_sampled', 'not_sampled']);
  rt.clock.t += 31 * 60000;
  const next = await runIPLens(nodes, { ...rt, args });
  assert.deepEqual(next.proxies.map(p => p._pw.iplens.profile.channelStates.dbip_web),
    ['parsed', 'RATE_LIMIT', 'parsed', 'parsed']);
});

test('DB-IP daily guard counts one two-step lookup per route and never treats skipped paths as safe', async () => {
  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  const key = 'pw:iplens:v2:default:quota:' + new Date(rt.now()).toISOString().slice(0, 10) + ':dbip_web';
  rt.cache.set(key, { count: 119 }, 86400000);
  const nodes = [1, 2].map(n => ({ name: 'Node ' + n, server: '192.0.2.' + n, type: 'socks5', port: 1080 }));
  const args = { channelProfile: 'custom', enabledChannels: 'dbip_web' };
  const out = await runIPLens(nodes, { ...rt, args });
  assert.equal(rt.calls.byChannel.dbip_web, 2);
  assert.equal(rt.cache.get(key).count, 120);
  assert.equal(out.proxies[1]._pw.iplens.grade, 'unknown');
  assert.equal(out.proxies[1]._pw.iplens.channelSummary.dbip_web.reason, 'DAILY_SOFT_CAP');
  assert.equal(out.summary.cacheStats.quotaCapSkipped, 1);
  await runIPLens(nodes, { ...rt, args });
  assert.equal(rt.calls.metaStarts, 1);
  assert.equal(rt.calls.byChannel.dbip_web, 2);
});

test('daily quota remains bounded during a run if persistent storage fails or is unavailable', () => {
  for (const mode of ['unavailable', 'write-fails']) {
    let time = Date.parse('2026-12-19T23:59:00Z');
    const backing = mode === 'unavailable' ? null : {
      get() { return { count: 119 }; },
      set() { throw new Error('write failed'); },
    };
    const cache = createLayeredCache(backing, { now: () => time });
    const cap = 120;
    const start = mode === 'write-fails' ? 119 : 0;
    assert.equal(cache.checkAndConsumeDailyQuota('dbip_web', { checkOnly: true }).used, start);
    for (let i = start; i < cap; i++) assert.equal(cache.checkAndConsumeDailyQuota('dbip_web').allowed, true);
    assert.equal(cache.checkAndConsumeDailyQuota('dbip_web').allowed, false);
    time += 120000;
    if (mode !== 'write-fails') assert.equal(cache.checkAndConsumeDailyQuota('dbip_web').allowed, true);
  }
});

test('without persistent cache, DB-IP stops at the per-run cap without marking skipped nodes safe', async () => {
  const nodes = Array.from({ length: 121 }, (_, i) => ({ name: 'Node ' + i, server: '192.0.2.' + (i + 1), type: 'socks5', port: 1080 }));
  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  const result = await runIPLens(nodes, { ...rt, cache: null,
    args: { channelProfile: 'custom', enabledChannels: 'dbip_web' } });
  assert.equal(rt.calls.byChannel.dbip_web, 240);
  assert.equal(result.summary.providerRequests, 240);
  assert.equal(result.summary.cacheStats.quotaCapSkipped, 1);
  assert.equal(result.proxies[120]._pw.iplens.channelSummary.dbip_web.reason, 'DAILY_SOFT_CAP');
  assert.equal(result.proxies[120]._pw.iplens.grade, 'unknown');
});

test('a transient quota read failure never overwrites historical usage and resumes when storage recovers', () => {
  let broken = true;
  let value = { count: 119 };
  const cache = createLayeredCache({
    get() { if (broken) throw new Error('storage error'); return value; },
    set(key, data) { value = data; },
  });
  assert.deepEqual(cache.checkAndConsumeDailyQuota('dbip_web'), { allowed: false, reason: 'QUOTA_READ_FAILED' });
  assert.equal(value.count, 119);
  broken = false;
  assert.equal(cache.checkAndConsumeDailyQuota('dbip_web').used, 120);
  assert.equal(cache.checkAndConsumeDailyQuota('dbip_web').allowed, false);
});

test('malformed persisted quota is not overwritten or treated as zero', () => {
  const saved = { count: 'unreadable' };
  let writes = 0;
  const cache = createLayeredCache({ get: () => saved, set: () => writes++ });
  assert.deepEqual(cache.checkAndConsumeDailyQuota('dbip_web'), { allowed: false, reason: 'QUOTA_READ_FAILED' });
  assert.equal(writes, 0);
});

test('quota storage read failure skips only the affected channel and later retries without stale failure evidence', async () => {
  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  let broken = true;
  const base = rt.cache;
  const cache = {
    get(k) { if (broken && k.includes(':quota:') && k.endsWith(':dbip_web')) throw new Error('unavailable'); return base.get(k); },
    set: (...args) => base.set(...args),
    delete: (...args) => base.delete(...args),
  };
  const nodes = [{ name: 'Example', type: 'socks5', server: '192.0.2.7', port: 1080 }];
  const args = { channelProfile: 'custom', enabledChannels: 'dbip_web,ipinfo_web' };
  const first = await runIPLens(nodes, { ...rt, cache, args });
  assert.equal(rt.calls.byChannel.dbip_web, undefined);
  assert.equal(rt.calls.byChannel.ipinfo_web, 1);
  assert.equal(first.proxies[0]._pw.iplens.channelSummary.dbip_web.reason, 'QUOTA_READ_FAILED');
  broken = false;
  const second = await runIPLens(nodes, { ...rt, cache, args });
  assert.equal(rt.calls.byChannel.dbip_web, 2);
  assert.equal(rt.calls.byChannel.ipinfo_web, 1);
  assert.equal(second.proxies[0]._pw.iplens.channelSummary.dbip_web.state, 'parsed');
});

test('target-IP channel skips safely on quota read failure, then retries', async () => {
  const rt = makeMockRuntime({ providerResponses: cleanProviderFixtures });
  let broken = true;
  const base = rt.cache;
  const cache = { get(k) { if (broken && k.includes(':quota:') && k.endsWith(':abuseipdb_api')) throw new Error('unavailable'); return base.get(k); },
    set: (...v) => base.set(...v), delete: (...v) => base.delete(...v) };
  const nodes = [{ name: 'Example', type: 'socks5', server: '192.0.2.8', port: 1080 }];
  const args = { channelProfile: 'custom', enabledChannels: 'abuseipdb_api,ipinfo_web', abuseipdb_key: 'dummy' };
  const first = await runIPLens(nodes, { ...rt, cache, args });
  assert.equal(rt.calls.byChannel.abuseipdb_api, undefined);
  assert.equal(first.proxies[0]._pw.iplens.channelSummary.abuseipdb_api.reason, 'QUOTA_READ_FAILED');
  assert.equal(rt.calls.byChannel.ipinfo_web, 1);
  broken = false;
  const recovered = await runIPLens(nodes, { ...rt, cache, args });
  assert.equal(rt.calls.byChannel.abuseipdb_api, 1);
  assert.equal(rt.calls.byChannel.ipinfo_web, 1);
  assert.equal(recovered.proxies[0]._pw.iplens.channelSummary.abuseipdb_api.state, 'parsed');
});

test('ipok_web and ipxal_web free keyless adapters normalize scores, ceilings, signals, and provide supporting keyless ratings', async () => {
  const { normalizeIpokResponse, normalizeIpxalResponse } = await import('../src/iplens/adapters.mjs');

  // 1. ipok_web: respects scoreAvailable=false, maps signals & DNSBL, verifies IP identity
  const ipokUnavailable = normalizeIpokResponse({
    geo: { ip: '203.0.113.50', countryCode: 'US', city: 'Los Angeles', asn: 'AS64510', isp: 'DemoHost' },
    ipType: 'hosting', usageType: 'hosting', risk: 99,
    riskAssessment: { scoreAvailable: false },
    signals: ['hosting', 'proxy'],
    blocklist: { listed: ['SpamCop', 'PSBL'] },
  });
  assert.equal(ipokUnavailable.risk, null, 'must ignore ipok risk when scoreAvailable !== true and no contributors exist');
  assert.equal(ipokUnavailable.is_hosting, true);
  assert.equal(ipokUnavailable.is_proxy, true);
  assert.equal(ipokUnavailable.is_spam, true);

  // Real-world ipok.io response with stale sub-source sets scoreAvailable=false while still returning risk + 9 contributors
  const ipokWithStaleContributors = normalizeIpokResponse({
    geo: { ip: '203.0.113.51', countryCode: 'DE', city: 'Frankfurt', asn: 'AS64511', isp: 'ExitHost' },
    ipType: 'hosting', usageType: 'hosting', risk: 90,
    riskAssessment: { scoreAvailable: false, staleSources: ['vpnapi.io'], currentSources: ['AbuseIPDB', 'proxycheck'] },
    riskBreakdown: { contributors: [{ source: 'AbuseIPDB', risk: 100 }, { source: 'proxycheck', risk: 100 }], final: 90 },
    signals: ['tor', 'proxy', 'vpn', 'hosting', 'abuser', 'bot'],
    blocklist: { listed: ['S5H'] },
  });
  assert.equal(ipokWithStaleContributors.risk, 90, 'must preserve ipok risk when real contributors back the score');
  assert.equal(ipokWithStaleContributors.is_abuse, true);
  assert.equal(ipokWithStaleContributors.is_bot, true);
  assert.equal(ipokWithStaleContributors.is_tor, true);

  const ipokParsed = parseProviderResponse(IPLENS_CONTRACT, {
    source: 'ipok_web', target: '203.0.113.50', observedAt: '2026-12-22T10:00:00Z',
    http: 200, transportStatus: 'PARTIAL_FIELDS', auth: 'WEB_ACCESS_UNVERIFIED',
    data: normalizeIpokResponse({
      geo: { ip: '203.0.113.50', countryCode: 'US', city: 'Los Angeles', asn: 'AS64510', isp: 'DemoHost' },
      ipType: 'hosting', usageType: 'dual_isp', risk: 12,
      riskAssessment: { scoreAvailable: true },
      signals: ['hosting'],
    }),
  });
  assert.equal(ipokParsed.state, 'parsed');
  assert.equal(ipokParsed.identity, 'MATCH');
  assert.equal(ipokParsed.evidence.find(e => e.field === 'scores.risk')?.value, 12);

  // 2. ipxal_web: ceiling-normalized health score prevents clean hosting IPs from getting fake risk=45!
  const cleanHosting = normalizeIpxalResponse({
    ip: '203.0.113.60', asn: 15169, org: 'GOOGLE - Google LLC',
    location: { country: 'US', city: 'Ashburn' },
    native: { verdict: 'native', regCountry: 'US' },
    type: { verdict: 'hosting', pseudoResi: false },
    health: { score: 55, ceiling: 55, coverage: { low: false } },
    ipdb: { datacenter: { provider: 'Google' }, vpn: { provider: 'iCloud Private Relay', cat: 2 }, tor_relay: null, honeypot: null },
    dnsbl: { list: [{ name: 'SpamCop', status: 'clean' }] },
  });
  assert.equal(cleanHosting.risk, 0, 'clean hosting IP with score===ceiling(55) must normalize to risk=0');
  assert.equal(cleanHosting.is_vpn, false, 'iCloud Private Relay (cat=2) must NOT be flagged as VPN risk');
  assert.equal(cleanHosting.is_hosting, true);
  assert.equal(cleanHosting.regCountry, 'US');

  const riskyHosting = normalizeIpxalResponse({
    ip: '203.0.113.61', asn: 64599, org: 'BadHost',
    location: { country: 'DE', city: 'Frankfurt' },
    native: { verdict: 'broadcast', regCountry: 'NL' },
    type: { verdict: 'pseudo', pseudoResi: true },
    health: { score: 15, ceiling: 55, coverage: { low: false } },
    ipdb: { datacenter: null, vpn: { provider: 'CommercialVPN', cat: 1 }, tor_relay: null, honeypot: { days: 5 } },
    dnsbl: { list: [{ name: 'SpamCop', status: 'listed' }, { name: 'DroneBL', status: 'listed' }] },
  });
  assert.equal(riskyHosting.risk, 73, '(55-15)/55*100 rounds to 73');
  assert.equal(riskyHosting.is_vpn, true);
  assert.equal(riskyHosting.is_attacker, true, 'ipx.al honeypot maps to attacker');
  assert.equal(riskyHosting.is_residential_proxy, true, 'pseudo-resi maps to residential_proxy');
  assert.equal(riskyHosting.is_spam, true, '>=2 DNSBL listings maps to spam');

  const lowCov = normalizeIpxalResponse({
    ip: '203.0.113.62', health: { score: 10, ceiling: 100, coverage: { low: true } },
  });
  assert.equal(lowCov.risk, null, 'low coverage ipx.al report with zero backing items/dnsbl must NOT emit a score');

  const lowCovWithEvidence = normalizeIpxalResponse({
    ip: '203.0.113.63',
    health: {
      score: 47, ceiling: 55,
      coverage: { low: true, intel: 1 },
      items: [{ code: 'greynoise_malicious', pts: -8 }, { code: 'dnsbl_listed', pts: 0 }],
    },
    ipdb: { corp_proxy: { provider: 'CorpProxy' }, scanner: { src: 'GreyNoise' } },
    dnsbl: { list: [{ name: 'SpamCop', status: 'clean' }] },
  });
  assert.equal(lowCovWithEvidence.risk, 15, 'ipx.al low-coverage report with real health items/dnsbl preserves normalized score');
  assert.equal(lowCovWithEvidence.is_proxy, true, 'ipx.al corp_proxy maps to proxy');
  assert.equal(lowCovWithEvidence.is_crawler, true, 'ipx.al scanner maps to crawler');

  // Verify ipwhois_web & ipinfo_web extract rich geo/ASN/mobile/satellite fields cleanly
  const iwParsed = parseProviderResponse(IPLENS_CONTRACT, {
    source: 'ipwhois_web', target: '203.0.113.70', observedAt: '2026-12-22T10:00:00Z',
    http: 200, transportStatus: 'PARTIAL_FIELDS', auth: 'WEB_ACCESS_UNVERIFIED',
    data: {
      ip: '203.0.113.70', country_code: 'JP', region: 'Tokyo', city: 'Shibuya',
      connection: { asn: 13335, org: 'Cloudflare', isp: 'Cloudflare', type: 'hosting' },
      security: { proxy: false, vpn: false, tor: false, hosting: true },
    },
  });
  assert.equal(iwParsed.evidence.find(e => e.field === 'geo.city')?.value, 'Shibuya');
  assert.equal(iwParsed.evidence.find(e => e.field === 'network.asn')?.value, 'AS13335');
  assert.equal(iwParsed.evidence.find(e => e.field === 'type.company')?.value, 'hosting');

  const iiParsed = parseProviderResponse(IPLENS_CONTRACT, {
    source: 'ipinfo_web', target: '203.0.113.71', observedAt: '2026-12-22T10:00:00Z',
    http: 200, transportStatus: 'PARTIAL_FIELDS', auth: 'WEB_ACCESS_UNVERIFIED',
    data: {
      data: {
        ip: '203.0.113.71', country: 'US', region: 'California', city: 'Los Angeles',
        is_mobile: true, is_satellite: false,
        privacy: { proxy: false, vpn: false, tor: false, hosting: false, relay: false },
      },
    },
  });
  assert.equal(iiParsed.evidence.find(e => e.field === 'geo.region')?.value, 'California');
  assert.equal(iiParsed.evidence.find(e => e.field === 'factor.mobile')?.value, true);

  // 3. Keyless web3 provides one core group (DB) plus two supporting sources (OK + IX).
  const rt = makeMockRuntime({
    eipByServer: { '198.51.100.88': { v4: '203.0.113.88' } },
    providerResponses: cleanProviderFixtures,
  });
  const res = await runIPLens(
    [{ name: 'JP Clean 01', type: 'socks5', server: '198.51.100.88', port: 1080, _subName: 'FreeSub' }],
    { ...rt, args: { queryStrategy: 'eco', channelProfile: 'web3', addressFamily: 'IPv4' } },
  );
  const ipokReq = rt.calls.providerRequests.find(r => r.channel === 'ipok_web');
  assert.equal(ipokReq?.url, 'https://ipok.io/api/ip', 'proxied ipok_web should use self-IP route to avoid third-party quota');
  const ipl = res.proxies[0]._pw.iplens;
  assert.equal(ipl.grade, 'moderate');
  assert.equal(ipl.confidence, 'low');
  assert.equal(ipl.channelSummary.ipok_web.state, 'parsed');
  assert.equal(ipl.channelSummary.ipxal_web.state, 'parsed');
  assert.ok(ipl.profile.reputation.breakdown.some(b => b.source === 'OK'));
  assert.ok(ipl.profile.reputation.breakdown.some(b => b.source === 'IX'));
});

test('Scoring calibration: AbuseIPDB whitelist/dual-threshold, vendor-neutral single-hard vs multi-hard, strict contract, pseudo-residential & scoreBasis attribution', async () => {
  const { evaluateProfileVerdict } = await import('../src/iplens/policy.mjs');
  const { parseIPLensConfig } = await import('../src/iplens/schema.mjs');
  const { readQuality } = await import('../src/quality.mjs');
  const { renderNodeQualityReportHTML } = await import('../src/editor/engine-studio.mjs');

  const cfg = parseIPLensConfig({});

  // 1. AbuseIPDB whitelisted suppresses self-noise; single-reporter high confidence caps at Caution; corroborated reports stay Risk
  const mkAbView = (score, extraInd = {}) => ({
    aggregation: {
      decision: {
        facts: {}, types: {}, factors: {},
        scores: { abuseipdb_api: { abuse_confidence: [{ value: score }] } },
        indicators: extraInd,
      },
    },
    evidence: [],
    status: { channelStates: { abuseipdb_api: 'parsed' } },
  });
  const abWhite = evaluateProfileVerdict(mkAbView(80, { 'abuseipdb_api.whitelisted': [{ value: true }] }), cfg);
  assert.equal(abWhite.riskScore, 0);
  assert.equal(abWhite.profile.reputation.breakdown[0].level, 'Clean');

  const abSingle = evaluateProfileVerdict(mkAbView(65, {
    'abuseipdb_api.report_exists': [{ value: 1 }],
    'abuseipdb_api.reporter_count': [{ value: 1 }],
  }), cfg);
  assert.equal(abSingle.profile.reputation.breakdown[0].level, 'Caution');
  assert.equal(abSingle.riskScore, 65);

  const abMulti = evaluateProfileVerdict(mkAbView(65, {
    'abuseipdb_api.report_exists': [{ value: 5 }],
    'abuseipdb_api.reporter_count': [{ value: 3 }],
  }), cfg);
  assert.equal(abMulti.profile.reputation.breakdown[0].level, 'Risk');
  assert.equal(abMulti.riskScore, 65);

  // 2. Vendor-neutral single-source hardMalicious (5 Clean + lone IPQS recent_abuse+bot, 0 VT/OTX/Abuse):
  // stays honestly `elevated` (floor 62) with clear rule attribution; strict mode rejects it; balanced mode accepts it.
  const singleHardAgg = {
    ip: '198.51.100.17',
    aggregation: {
      decision: {
        facts: {},
        types: { 'type.usage': { bySource: { ipinfo_web: { values: ['hosting'] }, ipapi_api: { values: ['hosting'] }, ipxal_web: { values: ['isp'] } }, alternatives: [{ value: 'hosting' }] } },
        factors: {
          recent_abuse: { bySource: { ipqs_api: { state: 'detected' } } },
          bot: { bySource: { ipqs_api: { state: 'detected' } } },
          hosting: { bySource: { ipapi_api: { state: 'detected' }, ipinfo_web: { state: 'detected' } } },
        },
        scores: {
          scamalytics_api: { fraud: [{ value: 6 }] },
          abuseipdb_api: { abuse_confidence: [{ value: 0 }] },
          ipapi_api: { company_abuse: [{ value: { ratio: 0.001, label: 'Very Low' } }] },
          dbip_web: { threat_level: [{ value: 'low' }] },
          iphub_api: { block: [{ value: 0 }] },
          ipqs_api: { fraud: [{ value: 100 }] },
        },
        indicators: {
          'virustotal_api.malicious_engine_hit': [{ value: 0 }],
          'otx_api.pulse_hit': [{ value: 0 }],
          'abuseipdb_api.report_exists': [{ value: 0 }],
        },
      },
    },
    evidence: [],
    status: { channelStates: { scamalytics_api: 'parsed', abuseipdb_api: 'parsed', ipqs_api: 'parsed' } },
  };
  const singleVerdict = evaluateProfileVerdict(singleHardAgg, parseIPLensConfig({ riskPolicyMode: 'balanced', filterRisk: true }));
  assert.equal(singleVerdict.profile.reputation.scoreBasis, 'single_hard_floor');
  assert.equal(singleVerdict.grade, 'elevated', 'single-source hard malicious must stay honestly elevated (not disguised as moderate)');
  assert.equal(singleVerdict.riskScore, 62);
  assert.equal(singleVerdict.accepted, true, 'balanced mode accepts single-source non-severe elevated');
  assert.equal(singleVerdict.profile.network.pseudoResidential, true, 'mixed ISP vs majority hosting flags pseudoResidential');

  const strictVerdict = evaluateProfileVerdict(singleHardAgg, parseIPLensConfig({ riskPolicyMode: 'strict', filterRisk: true }));
  assert.equal(strictVerdict.accepted, false, 'strict mode must ALWAYS reject single-source hard malicious without vendor bypass');

  // 3. Multi-source hardMalicious (add VT malicious=3 corroborating IPQS) -> triggers multi_hard_floor 88 high_risk!
  const multiHardAgg = structuredClone(singleHardAgg);
  multiHardAgg.aggregation.decision.indicators['virustotal_api.malicious_engine_hit'] = [{ value: 3 }];
  const multiVerdict = evaluateProfileVerdict(multiHardAgg, parseIPLensConfig({ riskPolicyMode: 'balanced', filterRisk: true }));
  assert.equal(multiVerdict.profile.reputation.scoreBasis, 'multi_hard_floor');
  assert.equal(multiVerdict.grade, 'high_risk');
  assert.equal(multiVerdict.riskScore, 88);
  assert.equal(multiVerdict.accepted, false, 'balanced mode rejects multi-source hard malicious');

  // 4. Projection through readQuality & UI rendering shows pseudo-residential chip + single-source rule attribution with allowlist hint
  const nowMs = Date.parse('2026-12-22T10:00:00Z');
  const projected = readQuality({
    _pw: {
      schemaVersion: 1, status: 'ok', provider: 'iplens', path: 'direct', pathId: 'b'.repeat(64),
      checkedAt: '2026-12-22T09:00:00Z', expiresAt: '2026-12-23T09:00:00Z',
      attributes: { grade: singleVerdict.grade, riskScore: singleVerdict.riskScore, ipType: 'datacenter' },
      iplens: { grade: singleVerdict.grade, profile: singleVerdict.profile },
    },
  }, nowMs);
  assert.equal(projected.attributes.qualityProfile.scoreBasis, 'single_hard_floor');
  assert.equal(projected.attributes.qualityProfile.pseudoResidential, true);
  const html = renderNodeQualityReportHTML({ detection: projected.detection, attributes: projected.attributes });
  assert.match(html, /疑似伪家宽/);
  assert.match(html, /仅一家来源报告风险/);
  assert.match(html, /跳过全局筛选/);
});

test('IPLens quota/cooldown cache-preservation fallback keeps scores stable with honest attribution and strict staleness/auth boundaries', async () => {
  const { readQuality } = await import('../src/quality.mjs');
  const { renderNodeQualityReportHTML } = await import('../src/editor/engine-studio.mjs');

  const baseResponses = {
    ...cleanProviderFixtures,
    ipqs_api: () => ({
      success: true,
      fraud_score: 100,
      recent_abuse: true,
      bot_status: true,
      proxy: true,
      vpn: true,
      country_code: 'US',
      ISP: 'Example Cloud',
    }),
  };
  const rt = makeMockRuntime({ providerResponses: baseResponses });
  const nodes = [{ name: 'DMIT-Front', server: '192.0.2.55', type: 'socks5', port: 1080 }];
  const args = {
    queryStrategy: 'full',
    channelProfile: 'custom',
    enabledChannels: 'scamalytics_api,abuseipdb_api,ipqs_api,dbip_web',
    scamalytics_key: 'sk',
    scamalytics_username: 'su',
    scamalytics_node: 'api11',
    abuseipdb_key: 'ak',
    ipqs_key: 'iqk',
  };

  // 1. Cold run populates cache with clean SC/AB/DB + risky IPQS (fraud=100, recent_abuse+bot -> elevated, score 62)
  const cold = await runIPLens(nodes, { ...rt, args });
  const coldNode = cold.proxies[0]._pw;
  assert.equal(coldNode.iplens.grade, 'elevated');
  assert.equal(coldNode.attributes.riskScore, 62);
  assert.equal(coldNode.iplens.profile.quotaFallback, undefined);

  // 2. Simulate IPQS hitting DAILY_SOFT_CAP & DB-IP hitting DAILY_QUOTA_EXCEEDED during a forced single-node refresh
  const day = new Date(rt.now()).toISOString().slice(0, 10);
  rt.cache.set(`pw:iplens:v2:default:quota:${day}:ipqs_api`, { count: 9999 }, 86400000);
  const dbip429Transport = async req => {
    if (req.channel === 'dbip_web') return { status: 429, body: JSON.stringify({ error: 'daily quota exceeded' }) };
    return rt.transport(req);
  };
  const forced = await runIPLens(nodes, {
    ...rt,
    transport: dbip429Transport,
    args: { ...args, forceProviderRefresh: true },
  });
  const forcedNode = forced.proxies[0]._pw;
  assert.equal(forcedNode.iplens.grade, 'elevated', 'score must NOT collapse to moderate just because IPQS hit DAILY_SOFT_CAP');
  assert.equal(forcedNode.attributes.riskScore, 62);
  assert.equal(forcedNode.iplens.channelSummary.ipqs_api.quotaFallback, 'fresh_cache');
  assert.equal(forcedNode.iplens.channelSummary.ipqs_api.fallbackReason, 'DAILY_SOFT_CAP');
  assert.equal(forcedNode.iplens.channelSummary.dbip_web.quotaFallback, 'fresh_cache');
  assert.equal(forcedNode.iplens.channelSummary.dbip_web.fallbackReason, 'RATE_LIMIT');
  assert.equal(forcedNode.iplens.profile.byChannel.find(r => r.channel === 'ipqs_api')?.state, 'cached_quota');
  assert.equal(forcedNode.iplens.profile.byChannel.find(r => r.channel === 'dbip_web')?.state, 'cached_quota');
  assert.ok(forcedNode.iplens.profile.quotaFallback.some(f => f.source === 'IQ' && f.mode === 'fresh_cache'));
  assert.ok(forcedNode.iplens.profile.quotaFallback.some(f => f.source === 'DB' && f.mode === 'fresh_cache'));

  // Verify snapshot projection & UI attribution for fresh_cache fallback
  const projFresh = readQuality({ _pw: forcedNode }, rt.now());
  assert.equal(projFresh.attributes.qualityProfile.quotaFallback.length, 2);
  const htmlFresh = renderNodeQualityReportHTML({ detection: projFresh.detection, attributes: projFresh.attributes });
  assert.match(htmlFresh, /本次评分使用了有效缓存/);
  assert.match(htmlFresh, /沿用缓存（额度上限）/);

  // 3. Advance clock by 8 days (past 7-day logical risk TTL, within 7-day grace window) + exhaust IPQS daily cap
  rt.clock.t += 8 * 24 * 3600 * 1000;
  const day8 = new Date(rt.now()).toISOString().slice(0, 10);
  rt.cache.set(`pw:iplens:v2:default:quota:${day8}:ipqs_api`, { count: 9999 }, 86400000);
  const staleRes = await runIPLens(nodes, { ...rt, args });
  const staleNode = staleRes.proxies[0]._pw;
  assert.equal(staleNode.iplens.grade, 'elevated', 'within bounded 7d grace window, quota-blocked channel falls back to recent history');
  assert.equal(staleNode.attributes.riskScore, 62);
  assert.equal(staleNode.iplens.channelSummary.ipqs_api.quotaFallback, 'stale_cache');
  assert.equal(staleNode.iplens.profile.byChannel.find(r => r.channel === 'ipqs_api')?.state, 'stale_quota');
  const projStale = readQuality({ _pw: staleNode }, rt.now());
  const htmlStale = renderNodeQualityReportHTML({ detection: projStale.detection, attributes: projStale.attributes });
  assert.match(htmlStale, /本次评分包含过期数据/);
  assert.match(htmlStale, /历史缓存（超期沿用）/);

  // 4. Advance clock another 7 days (total 15 days > 7d TTL + 7d grace): MUST NOT resurrect expired ancient data
  rt.clock.t += 7 * 24 * 3600 * 1000;
  const day15 = new Date(rt.now()).toISOString().slice(0, 10);
  rt.cache.set(`pw:iplens:v2:default:quota:${day15}:ipqs_api`, { count: 9999 }, 86400000);
  const expiredRes = await runIPLens(nodes, { ...rt, args });
  assert.equal(expiredRes.proxies[0]._pw.iplens.channelSummary.ipqs_api.state, 'skipped');
  assert.equal(expiredRes.proxies[0]._pw.iplens.channelSummary.ipqs_api.reason, 'DAILY_SOFT_CAP');
  assert.equal(expiredRes.proxies[0]._pw.iplens.channelSummary.ipqs_api.quotaFallback, undefined);

  // 5. INVALID_KEY must NEVER be masked by quota fallback even if fresh cache exists
  const rtAuth = makeMockRuntime({ providerResponses: baseResponses });
  await runIPLens(nodes, { ...rtAuth, args: { queryStrategy: 'full', channelProfile: 'custom', enabledChannels: 'ipqs_api', ipqs_key: 'iqk' } });
  const badKeyRes = await runIPLens(nodes, {
    ...rtAuth,
    transport: async req => req.channel === 'ipqs_api' ? { status: 401, body: '{}' } : rtAuth.transport(req),
    args: { queryStrategy: 'full', channelProfile: 'custom', enabledChannels: 'ipqs_api', ipqs_key: 'iqk', forceProviderRefresh: true },
  });
  assert.equal(badKeyRes.proxies[0]._pw.iplens.channelSummary.ipqs_api.state, 'rejected');
  assert.equal(badKeyRes.proxies[0]._pw.iplens.channelSummary.ipqs_api.reason, 'INVALID_KEY');
  assert.equal(badKeyRes.proxies[0]._pw.iplens.channelSummary.ipqs_api.quotaFallback, undefined);
});

test('IPLens ux078: bounded HTTP-META batching caps concurrent session size and stops each batch before starting the next (default concurrency 4 & 4h EIP TTL preserved)', async () => {
  const { parseIPLensConfig } = await import('../src/iplens/schema.mjs');
  const defaults = parseIPLensConfig({});
  assert.equal(defaults.exitConcurrency, 4, 'default exitConcurrency must stay at low-load 4');
  assert.equal(defaults.eipSuccessMinutes, 240, 'default eipSuccessMinutes must stay at 240m (4h)');

  const proxies = Array.from({ length: 7 }, (_, i) => ({
    name: `Batch Node ${i + 1}`,
    type: 'vless',
    server: `192.0.2.${50 + i}`,
    port: 443,
    uuid: `u-batch-${i}`,
    _subName: 'BigSub',
  }));
  const eipByServer = Object.fromEntries(proxies.map((p, i) => [p.server, { v4: `198.51.100.${50 + i}` }]));
  const rt = makeMockRuntime({
    eipByServer,
    providerResponses: {
      ipinfo_web: ip => ({ data: { ip, country: 'SG', asn: { asn: 'AS13335', name: 'Cloudflare', type: 'hosting' }, privacy: { vpn: false, proxy: false, tor: false, hosting: true } } }),
      dbip_web: ip => ({ ipAddress: ip, countryCode: 'SG', threatLevel: 'low', isCrawler: false, isProxy: false }),
    },
  });

  const activeSessions = new Set();
  const batchSizes = [];
  let maxConcurrentSessions = 0;
  let nextPid = 100;
  const wrappedMeta = {
    async start(nodes) {
      batchSizes.push(nodes.length);
      const pid = nextPid++;
      activeSessions.add(pid);
      maxConcurrentSessions = Math.max(maxConcurrentSessions, activeSessions.size);
      const res = await rt.metaController.start(nodes);
      return { ...res, pid };
    },
    async stop(session) {
      activeSessions.delete(session.pid);
      return rt.metaController.stop(session);
    },
  };

  const out = await runIPLens(proxies, {
    ...rt,
    metaController: wrappedMeta,
    metaBatchSize: 3,
    args: {
      channelProfile: 'custom',
      enabledChannels: 'ipinfo_web,dbip_web',
      riskPolicyMode: 'tag-only',
      addressFamily: 'IPv4',
    },
  });

  assert.equal(out.summary.probedRoutes, 7);
  assert.equal(out.summary.uniqueExitIps, 7);
  assert.equal(activeSessions.size, 0, 'all HTTP-META sessions must be stopped cleanly');
  assert.equal(maxConcurrentSessions, 1, 'each bounded batch must stop before the next starts');
  assert.ok(batchSizes.every(sz => sz <= 3), `every HTTP-META start must respect metaBatchSize=3, got ${batchSizes.join(',')}`);
  assert.deepEqual(batchSizes.slice(0, 3), [3, 3, 1], 'EIP probe must chunk 7 routes into [3, 3, 1]');
  assert.deepEqual(batchSizes.slice(3), [3, 3, 1], 'self-route dbip_web probe must also chunk 7 routes into [3, 3, 1]');
  for (const p of out.proxies) {
    assert.equal(p._pw.status, 'ok');
    assert.equal(p._pw.iplens.channelSummary.dbip_web.state, 'parsed');
    assert.equal(p._pw.iplens.channelSummary.ipinfo_web.state, 'parsed');
  }
});

test('IPLens ux081: strided source-level circuit breaker skips unreachable large source in Phase 1, applies 6h backoff, and never trips if any strided sample succeeds', async () => {
  const deadNodes = Array.from({ length: 20 }, (_, i) => ({
    name: `CNTransit-${String(i + 1).padStart(2, '0')}`,
    type: 'ss',
    server: `192.0.2.${100 + i}`,
    port: 443,
    cipher: 'aes-128-gcm',
    password: `pw-${i}`,
    _subName: 'DeadAirport',
  }));
  const liveNodes = Array.from({ length: 4 }, (_, i) => ({
    name: `Healthy-${i + 1}`,
    type: 'vless',
    server: `198.51.100.${10 + i}`,
    port: 443,
    uuid: `u-ok-${i}`,
    _subName: 'GoodAirport',
  }));
  const deadServers = new Set(deadNodes.map(n => n.server));
  const eipByServer = Object.fromEntries(liveNodes.map((n, i) => [n.server, { v4: `203.0.113.${10 + i}` }]));
  const cache = createMemoryCache();
  const clock = { t: Date.parse('2026-12-25T13:00:00.000Z') };
  const rt = makeMockRuntime({
    cache,
    clock,
    deadServers,
    eipByServer,
    providerResponses: {
      ipinfo_web: ip => ({ data: { ip, country: 'JP', asn: { asn: 'AS2497', name: 'IIJ', type: 'isp' }, privacy: { vpn: false, proxy: false, tor: false, hosting: false } } }),
    },
  });

  const progressEvents = [];
  const res1 = await runIPLens([...liveNodes, ...deadNodes], {
    ...rt,
    sourceCircuitMinNodes: 8,
    sourceCircuitSampleSize: 4,
    sourceUnreachableFailMinutes: 360,
    onProgress: evt => progressEvents.push(evt),
    args: {
      channelProfile: 'custom',
      enabledChannels: 'ipinfo_web',
      riskPolicyMode: 'tag-only',
      addressFamily: 'IPv4',
      filterDead: false,
      deadRecheck: true,
    },
  });

  // 1. Only 4 live + 4 strided dead samples were actually probed in Step 3 (16 remaining dead nodes skipped immediately!)
  assert.equal(res1.summary.probedRoutes, 8, 'Phase 1 probes 4 live + 4 strided dead samples only');
  assert.equal(res1.summary.sourceCircuitSkipped, 16, 'remaining 16 routes of DeadAirport skipped via source circuit breaker');
  assert.equal(res1.summary.deadConfirmed, 3, 'Step 4 deadRecheck caps tripped source to 3 representative checks');
  assert.equal(res1.summary.sourceCircuitTripped.length, 1);
  assert.equal(res1.summary.sourceCircuitTripped[0].source, 'DeadAirport');
  assert.ok(progressEvents.some(e => e.phase === 'source_circuit' && e.source === 'DeadAirport' && e.skipped === 16));
  assert.ok(progressEvents.some(e => e.phase === 'eip_done' && e.ok === 4 && e.failed === 20 && e.skipped === 16));

  // All 20 DeadAirport nodes stay honestly failed (never faked clean/pass!) with errorReason='timeout'
  const deadOut = res1.proxies.filter(p => p._subName === 'DeadAirport');
  assert.equal(deadOut.length, 20);
  for (const p of deadOut) {
    assert.equal(p._pw.status, 'failed');
    assert.equal(p._pw.errorReason, 'timeout');
  }

  // 2. Advance clock by 2 hours (> 30m normal eipFailMinutes, < 6h sourceUnreachableFailMinutes):
  //    DeadAirport MUST still hit 6h backoff fail cache (0 new probes)!
  clock.t += 120 * 60 * 1000;
  const res2 = await runIPLens([...liveNodes, ...deadNodes], {
    ...rt,
    sourceCircuitMinNodes: 8,
    sourceCircuitSampleSize: 4,
    sourceUnreachableFailMinutes: 360,
    args: {
      channelProfile: 'custom',
      enabledChannels: 'ipinfo_web',
      riskPolicyMode: 'tag-only',
      addressFamily: 'IPv4',
    },
  });
  assert.equal(res2.summary.probedRoutes, 0, '2h later, 6h source-unreachable backoff cache avoids re-probing DeadAirport');

  // 3. Advance clock to 7 hours (> 6h backoff): make index 15 (picked by strided sample of 20 with sampleSize=4: indices 0, 5, 10, 15)
  //    alive -> circuit MUST NOT trip and all 20 nodes are probed cleanly!
  clock.t += 5 * 3600 * 1000;
  const recoveredEip = {
    ...eipByServer,
    ...Object.fromEntries(deadNodes.map((n, i) => [n.server, { v4: `203.0.113.${50 + i}` }])),
  };
  const partialDead = new Set(deadNodes.map(n => n.server));
  partialDead.delete(deadNodes[15].server);
  const rtPartial = makeMockRuntime({
    cache,
    clock,
    deadServers: partialDead,
    eipByServer: recoveredEip,
    providerResponses: {
      ipinfo_web: ip => ({ data: { ip, country: 'JP', asn: { asn: 'AS2497', name: 'IIJ', type: 'isp' }, privacy: { vpn: false, proxy: false, tor: false, hosting: false } } }),
    },
  });
  const res3 = await runIPLens([...liveNodes, ...deadNodes], {
    ...rtPartial,
    sourceCircuitMinNodes: 8,
    sourceCircuitSampleSize: 4,
    sourceUnreachableFailMinutes: 360,
    args: {
      channelProfile: 'custom',
      enabledChannels: 'ipinfo_web',
      riskPolicyMode: 'tag-only',
      addressFamily: 'IPv4',
    },
  });
  assert.equal(res3.summary.sourceCircuitSkipped, 0, 'if even 1 strided sample succeeds, circuit breaker MUST NOT trip and all nodes are probed');
  assert.equal(res3.summary.probedRoutes, 24, 'all 4 live + 20 partial nodes probed when strided sample finds 1 live node');
  assert.equal(res3.summary.eipOk, 5);
});

function v3Verdict({ sc, iq, ok, ix, ab, reporters, vt, otx, pc, ih = 1, flags = {} } = {}, args = {}) {
  const scores = {};
  for (const [source, field, value] of [
    ['scamalytics_api', 'fraud', sc], ['ipqs_api', 'fraud', iq], ['ipok_web', 'risk', ok],
    ['ipxal_web', 'risk', ix], ['abuseipdb_api', 'abuse_confidence', ab], ['proxycheck_api', 'risk', pc],
    ['ipapi_api', 'asn_abuse', { label: 'very high' }], ['iphub_api', 'block', ih],
  ]) if (value !== undefined) scores[source] = { [field]: [{ value }] };
  const indicators = {
    'virustotal_api.malicious_engine_hit': [{ value: vt }],
    'otx_api.pulse_hit': [{ value: otx }],
    'abuseipdb_api.reporter_count': [{ value: reporters }],
  };
  const factors = Object.fromEntries(Object.entries(flags).map(([key, source]) =>
    [key, { bySource: { [source]: { state: 'detected' } } }]));
  return evaluateProfileVerdict({ aggregation: { decision: { scores, indicators, factors } } }, parseIPLensConfig(args));
}

test('v3 grades independent evidence groups, not scores, duplicate reports or network identity', () => {
  for (const [input, grade] of [
    [{ pc: 66, ok: 35, ix: 0 }, 'unknown'],
    [{ sc: 59, ab: 24, ok: 35, pc: 66, flags: { hosting: 'iphub_api', vpn: 'ipqs_api' } }, 'clean'],
    [{ sc: 60, ab: 0 }, 'moderate'], [{ sc: 89 }, 'moderate'], [{ sc: 90 }, 'elevated'],
    [{ sc: 20, iq: 1 }, 'moderate'], [{ sc: 94, iq: 99, ok: 99, ix: 99, flags: { bot: 'ipqs_api' } }, 'elevated'],
    [{ sc: 1, ab: 0, ok: 50 }, 'moderate'], [{ sc: 1, ok: 70 }, 'elevated'],
    [{ iq: 84, ab: 0 }, 'clean'], [{ iq: 85, ab: 0 }, 'moderate'], [{ iq: 90, ab: 80 }, 'high_risk'],
    [{ sc: 90, ab: 50, reporters: 2 }, 'elevated'], [{ sc: 90, ab: 50, reporters: 3 }, 'high_risk'],
    [{ ab: 79 }, 'moderate'], [{ ab: 80 }, 'elevated'], [{ ab: 80, pc: 67 }, 'high_risk'],
    [{ vt: 0, otx: 0 }, 'moderate'], [{ vt: 0, ab: 0 }, 'clean'], [{ vt: 1, ab: 0 }, 'moderate'],
    [{ vt: 2, otx: 2 }, 'moderate'], [{ vt: 3, otx: 3 }, 'elevated'], [{ vt: 3, sc: 90 }, 'high_risk'],
    [{ flags: { tor: 'ipinfo_web' } }, 'high_risk'], [{ flags: { attacker: 'ipdata_api' } }, 'high_risk'],
  ]) {
    const v = v3Verdict(input);
    assert.equal(v.grade, grade, JSON.stringify(input));
    assert.equal(v.accepted, grade !== 'high_risk');
    assert.equal(v.profile.reputation.riskModel, 'iplens.v3');
  }
  assert.equal(v3Verdict({ sc: 99 }, { riskPolicyMode: 'strict' }).accepted, false);
  assert.equal(v3Verdict({ sc: 99 }, { riskPolicyMode: 'custom', maxRiskScore: 80 }).accepted, false);
  assert.equal(v3Verdict({ sc: 99, ab: 80 }, { riskPolicyMode: 'tag-only' }).accepted, true);
});

test('smart checks IPQS only at one risk group, shares explicit quota exhaustion and recovers after manual testing', async () => {
  const { apiDiagnostics } = await import('../src/iplens/api-check.mjs');
  const proxies = [1, 2, 3].map(i => ({ name: 'IP ' + i, type: 'socks5', server: '192.0.2.' + i, port: 1080 }));
  const eipByServer = Object.fromEntries(proxies.map((p, i) => [p.server, { v4: '203.0.113.' + (i + 1) }]));
  const args = { channelProfile: 'custom', enabledChannels: 'abuseipdb_api,ipqs_api',
    queryStrategy: 'smart', addressFamily: 'IPv4', abuseipdb_key: 'mock', ipqs_key: 'mock', riskPolicyMode: 'tag-only' };
  const clock = { t: Date.now() };
  let score = 0;
  let response = { success: false, message: 'You have insufficient credits to make this query. PRIVATE' };
  const rt = makeMockRuntime({ clock, eipByServer, providerResponses: {
    abuseipdb_api: ip => ({ data: { ipAddress: ip, abuseConfidenceScore: score, totalReports: 1 } }),
    ipqs_api: () => response,
  } });
  await runIPLens(proxies, { ...rt, args });
  assert.equal(rt.calls.byChannel.ipqs_api || 0, 0);
  score = 95;
  const risky = { ...args, scope: 'quota' };
  const run = await runIPLens(proxies, { ...rt, args: risky });
  assert.equal(rt.calls.byChannel.ipqs_api, 1);
  assert.ok(run.proxies.every(p => p._pw.iplens.grade === 'elevated'));
  assert.doesNotMatch(JSON.stringify(run), /PRIVATE/);
  await runIPLens(proxies, { ...rt, args: risky });
  assert.equal(rt.calls.byChannel.ipqs_api, 1);
  const opts = { store: rt.cache, configured: ['ipqs'], settings: risky, transport: rt.transport,
    credential: { api_key: 'mock' } };
  const paused = await apiDiagnostics(opts);
  assert.equal(paused.ipqsCreditsExhausted, true);
  const { createApiSecretsDraft, renderApiSecretsModal } = await import('../src/editor/engine-studio.mjs');
  const binding = { ...paused, configuredApis: ['ipqs'], secretsFileBound: true };
  const [, html] = renderApiSecretsModal(createApiSecretsDraft(binding), binding, { online: true });
  assert.match(html, /<summary[^>]*>.*IPQS 额度已用完.*<\/summary>/);
  assert.match(html, /自动查询暂停 24 小时/);
  const afterHours = h => createLayeredCache(rt.cache, { scope: 'quota', now: () => clock.t + h * 3600000 });
  assert.equal(afterHours(23).isChannelTripped('ipqs_api'), 'CREDITS_EXHAUSTED');
  assert.equal(afterHours(24).isChannelTripped('ipqs_api'), null);
  response = cleanProviderFixtures.ipqs_api();
  assert.equal((await apiDiagnostics({ ...opts, testId: 'ipqs' })).testResult, 'parsed');
  assert.ok(!(await apiDiagnostics(opts)).ipqsCreditsExhausted);
  await runIPLens(proxies, { ...rt, args: risky });
  assert.equal(rt.calls.byChannel.ipqs_api, 5);
  response = { success: false, message: 'Invalid IPv4 address.' };
  const other = await apiDiagnostics({ ...opts, testId: 'ipqs' });
  assert.equal(other.testResult, 'invalid');
  assert.ok(!other.ipqsCreditsExhausted);
});

test('v3 reports agree with projected grades, including threat evidence without a numeric score', async () => {
  const { readQuality } = await import('../src/quality.mjs');
  const { renderNodeQualityReportHTML } = await import('../src/editor/engine-studio.mjs');
  const now = Date.parse('2026-12-22T10:00:00Z');
  for (const [input, rationale] of [
    [{ sc: 99, iq: 94, ok: 72 }, /1 组提示风险（欺诈评分）/],
    [{ vt: 2 }, /提示注意/],
    [{ vt: 3, otx: 5 }, /1 组提示风险（威胁情报）/],
    [{ ok: 8, pc: 33 }, /缺少核心信誉数据/],
  ]) {
    const v = v3Verdict(input);
    const raw = {
      schemaVersion: 1, status: 'ok', provider: 'iplens', path: 'direct', pathId: 'a'.repeat(64),
      checkedAt: '2026-12-22T09:00:00Z', expiresAt: '2026-12-22T11:00:00Z',
      riskModel: v.profile.reputation.riskModel, attributes: v.attributes, iplens: v,
    };
    const projected = readQuality({ _pw: raw }, now);
    assert.equal(projected.attributes.riskModel, 'iplens.v3');
    assert.equal(simulateIPLensPolicy([projected], {}, now).items[0].grade, v.grade);
    assert.match(renderNodeQualityReportHTML(projected), rationale);
    assert.equal(readQuality({ _pw: raw }, now + 7200000).attributes.riskModel, undefined);
  }
});

// Anonymized replay. Only rating inputs are retained, with identical combinations counted once.
test('v3 reproduces the 67 cached exit ratings without retaining IPs or node metadata', () => {
  // Count, grade, SC, AB, PC, OK, IX, IH, VT, OTX, distinct reporters, detected flags.
  const cases = [
    [2, 'clean', 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [3, 'clean', 0, 0, 0, 3, 0, 0, 0, 0, 0],
    [1, 'clean', 0, 0, 0, 35, 0, 0, 0, 0, 0],
    [1, 'clean', 0, 0, 0, 35, 0, 0, 0, 0, 3],
    [1, 'clean', 0, 0, 0, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 0, 0, 0, 6, 0, 0, 0, 0, 0],
    [1, 'clean', 0, 0, 33, 0, 0, 0, 0, 0, 1],
    [1, 'clean', 0, 0, 33, 0, 0, 1, 0, 0, 0],
    [1, 'clean', 0, 0, 33, 3, 0, 0, 0, 0, 0],
    [3, 'clean', 0, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 0, 0, 50, 0, 0, 0, 0, 0, 0],
    [1, 'clean', 0, 0, 50, 0, 0, 1, 0, 0, 1],
    [3, 'clean', 0, 0, 50, 35, 0, 0, 0, 0, 0],
    [4, 'clean', 0, 0, 50, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 0, 1, 50, 35, 0, 0, 0, 0, 1],
    [1, 'clean', 1, 0, 33, 22, 0, 0, 0, 0, 0],
    [1, 'clean', 15, 0, 33, 3, 0, 1, 0, 0, 0],
    [2, 'clean', 15, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 2, 0, 0, 0, 0, 0, 0, 0, 0],
    [1, 'clean', 2, 0, 33, 0, 0, 0, 0, 0, 0],
    [2, 'clean', 2, 0, 33, 3, 0, 0, 0, 0, 0],
    [1, 'clean', 20, 0, 33, 3, 0, 1, 0, 0, 0],
    [1, 'clean', 20, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 20, 0, 33, 35, 0, 1, 0, 0, 1],
    [1, 'clean', 22, 0, 0, 35, 0, 0, 0, 0, 0],
    [2, 'clean', 24, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 39, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 4, 0, 33, 35, 0, 1, 0, 0, 0],
    [2, 'clean', 42, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 45, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 5, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'clean', 50, 0, 33, 0, 0, 1, 0, 0, 0],
    [1, 'clean', 6, 0, 0, 3, 0, 0, 0, 0, 0],
    [1, 'clean', 7, 0, 50, 35, 0, 0, 0, 0, 0],
    [1, 'elevated', 0, 0, 0, 0, 0, 0, 3, 1, 0],
    [1, 'elevated', 0, 0, 0, 3, 6, 0, 0, 0, 0, {'abuse': 'ipapi_api'}],
    [1, 'elevated', 0, 0, 33, 70, 9, 0, 0, 0, 0, {'abuse': 'ipapi_api'}],
    [1, 'elevated', 0, 6, 0, 70, 14, 0, 1, 1, 2, {'spam': 'ipxal_web'}],
    [1, 'elevated', 100, 0, 33, 3, 0, 1, 1, 0, 0],
    [2, 'elevated', 100, 0, 33, 35, 0, 1, 0, 0, 0],
    [1, 'elevated', 100, 0, 33, 35, 4, 0, 0, 0, 0],
    [1, 'elevated', 100, 0, 33, 70, 13, 0, 0, 0, 0],
    [1, 'elevated', 94, 0, 33, 35, 0, 0, 0, 0, 0],
    [1, 'moderate', 0, 0, 0, 0, 0, 0, 2, 2, 0],
    [1, 'moderate', 0, 0, 0, 35, 0, 0, 1, 0, 0],
    [1, 'moderate', 0, 0, 0, 35, 0, 0, 2, 0, 0],
    [1, 'moderate', 0, 0, 33, 22, 0, 0, 1, 0, 0],
    [1, 'moderate', 0, 0, 33, 65, 0, 1, 0, 0, 1],
    [1, 'moderate', 1, 0, 33, 22, 0, 0, 2, 0, 0],
    [2, 'moderate', 24, 0, 33, 35, 0, 1, 1, 0, 0],
    [1, 'moderate', 35, 0, 50, 35, 0, 1, 0, 1, 0],
  ];
  const counts = {};
  for (const [n, expected, sc, ab, pc, ok, ix, ih, vt, otx, reporters, flags] of cases) {
    const result = v3Verdict({ sc, ab, pc, ok, ix, ih, vt, otx, reporters, flags });
    assert.equal(result.grade, expected);
    assert.equal(result.accepted, true);
    counts[result.grade] = (counts[result.grade] || 0) + n;
  }
  assert.deepEqual(counts, { clean: 48, moderate: 9, elevated: 10 });
});

test('reinstall separates exit observations while preserving daily provider usage', () => {
  const backing = createMemoryCache();
  const first = createLayeredCache(backing, { scope: 'lab:first', quotaScope: 'lab' });
  const next = createLayeredCache(backing, { scope: 'lab:next', quotaScope: 'lab' });
  first.writeEipFamily('node', 'direct', 4, { ok: true, ip: '192.0.2.1' });
  assert.equal(first.readEipFamily('node', 'direct', 4).hit, true);
  assert.equal(next.readEipFamily('node', 'direct', 4).hit, false);
  first.checkAndConsumeDailyQuota('dbip_web');
  assert.equal(next.checkAndConsumeDailyQuota('dbip_web', { checkOnly: true }).used, 1);
});
