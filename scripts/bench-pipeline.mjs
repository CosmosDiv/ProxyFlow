// Reproducible Performance Benchmark & Sub-Store Sandbox Bundle Verification
// Measures actual NodeForm + IPLens cold/warm/reformat/reevaluate/incremental timings & request counts,
// and executes the built dist/nodeform.js, dist/iplens.js, dist/proxyflow-pipeline.js in a Sub-Store VM sandbox.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';
import { createMemoryCache } from '../src/iplens/cache.mjs';
import { runPipeline } from '../src/pipeline/index.mjs';
import { readQuality } from '../src/quality.mjs';

async function verifyBuiltBundlesInSandbox() {
  const [nfSrc, ipSrc, pipeSrc] = await Promise.all([
    readFile(new URL('../dist/nodeform.js', import.meta.url), 'utf8'),
    readFile(new URL('../dist/iplens.js', import.meta.url), 'utf8'),
    readFile(new URL('../dist/proxyflow-pipeline.js', import.meta.url), 'utf8'),
  ]);

  const sample = [
    { name: 'JP-日本BGP-[美西转]-1x', type: 'socks5', server: '192.0.2.10', port: 1080, _subName: 'SandboxSub' },
    { name: 'US Home 1', type: 'socks5', server: '192.0.2.11', port: 1080, _subName: 'HomeRes' },
  ];

  const runBundle = async (src, args, files = {}) => {
    const cache = createMemoryCache();
    const logs = [];
    const ctx = vm.createContext({
      console,
      URL,
      Buffer,
      TextEncoder,
      TextDecoder,
      crypto: globalThis.crypto,
      setTimeout,
      clearTimeout,
      $arguments: args,
      ProxyUtils: { produce: arr => arr },
      scriptResourceCache: cache,
      produceArtifact: async ({ name }) => JSON.stringify([files[name] || '']),
      $substore: {
        info: m => logs.push(m),
        warn: m => logs.push(m),
        error: m => logs.push(m),
        wait: async () => {},
        http: {
          get: async () => ({ statusCode: 404, body: '{}' }),
          post: async () => ({ statusCode: 404, body: '{}' }),
        },
      },
    });
    vm.runInContext(src, ctx);
    const out = await vm.runInContext('operator', ctx)(structuredClone(sample));
    return { out, logs };
  };

  // 1. Standalone dist/nodeform.js with nested v2 configFile JSON merge (modern default + smartCleanTail)
  const sharedV2Config = JSON.stringify({
    schemaVersion: 2,
    nodeform: { defaultTags: '大流量' },
    iplens: { exemptSources: 'HomeRes', stage: 'Reevaluate' },
  });
  const nfRes = await runBundle(nfSrc, { configFile: 'pf-engine-config', debug: '1' }, {
    'pf-engine-config': sharedV2Config,
  });
  assert.equal(nfRes.out.length, 2);
  assert.equal(nfRes.out[0].name, '🇯🇵 JP 美西转 Bulk BGP 1x');

  // 2. Standalone dist/iplens.js reading the SAME shared v2 configFile JSON (zero network)
  const ipRes = await runBundle(ipSrc, { configFile: 'pf-engine-config' }, {
    'pf-engine-config': sharedV2Config,
  });
  assert.equal(ipRes.out.length, 2);
  assert.equal(ipRes.out[1]._pw.status, 'exempt');

  // 3. Unified dist/proxyflow-pipeline.js reading the SAME shared v2 configFile JSON
  const pipeRes = await runBundle(pipeSrc, {
    enableNodeForm: '1', enableIPLens: '1',
    configFile: 'pf-engine-config',
  }, {
    'pf-engine-config': sharedV2Config,
  });
  assert.equal(pipeRes.out.length, 2);
  assert.equal(pipeRes.out[1]._pw.status, 'exempt');
  assert.equal(pipeRes.out[0].name, '🇯🇵 JP 美西转 Bulk BGP 1x');

  // 4. Unified dist/proxyflow-pipeline.js reading ProxyFlow Policy v2 workbench.engine via policyFile
  const policyV2 = JSON.stringify({
    schemaVersion: 2,
    profileId: 'vm-test',
    identityVersion: 'native-sha256-v1',
    revision: 1,
    groups: {},
    workbench: {
      resourceIdentity: 'connection-v1',
      engine: {
        enableNodeForm: true,
        enableIPLens: true,
        nodeform: { preset: 'modern', tagSeparator: '|', defaultTags: '大流量' },
        iplens: { exemptSources: 'HomeRes' },
      },
    },
  });
  const policyPipeRes = await runBundle(pipeSrc, { policyFile: 'pf-policy', stage: 'Reevaluate' }, {
    'pf-policy': policyV2,
  });
  assert.equal(policyPipeRes.out.length, 2);
  assert.equal(policyPipeRes.out[1]._pw.status, 'exempt');
  assert.equal(policyPipeRes.out[0].name, '🇯🇵 JP | 美西转 | Bulk | BGP | 1x');

  return { sandboxOk: true };
}

async function runPerformanceBenchmark() {
  const N = 200;
  const EXIT_IPS = 15;
  const proxies = [];
  const eipByKey = {};
  for (let i = 0; i < N; i++) {
    const server = `192.0.2.${(i % 200) + 1}`;
    const port = 20000 + i;
    const isExempt = i < 5;
    const isRisky = i >= N - 5;
    const ip = isRisky ? '198.51.100.250' : `198.51.100.${10 + (i % EXIT_IPS)}`;
    eipByKey[`${server}:${port}`] = ip;
    proxies.push({
      name: isExempt ? `US Home Exempt ${i}` : `JP-东京BGP-[香港转]-${i}-1x`,
      type: 'socks5',
      server,
      port,
      _subName: isExempt ? 'HomeRes' : 'ScaleSub',
    });
  }

  let eipReqs = 0;
  let provReqs = 0, ipqsRequests = 0;
  const cache = createMemoryCache();
  const clock = { t: Date.parse('2026-12-19T12:00:00.000Z') };

  const runtime = {
    cache,
    now: () => clock.t,
    produce: arr => arr,
    metaController: {
      async start(nodes) { return { pid: 1, proxies: nodes.map(n => `mock://${n.server}:${n.port}`) }; },
      async stop() {},
    },
    transport: async req => {
      if (/ipify|icanhazip|ident/.test(req.url)) {
        eipReqs++;
        if (/api6|ipv6|6\.ident/.test(req.url)) throw new Error('ENOTFOUND');
        return { status: 200, body: eipByKey[req.proxy.replace(/^mock:\/\//, '')] };
      }
      provReqs++;
      if (req.channel === 'ipqs_api') ipqsRequests++;
      const ip = req.url.match(/(\d+\.\d+\.\d+\.\d+)/)?.[1] || '198.51.100.10';
      const risky = ip === '198.51.100.250';
      if (req.channel === 'scamalytics_api') {
        return { status: 200, body: JSON.stringify({ scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: risky ? 94 : 4, scamalytics_risk: risky ? 'very high' : 'low' }, external_datasources: { x4bnet: { is_tor: risky } } }) };
      }
      if (req.channel === 'abuseipdb_api') {
        return { status: 200, body: JSON.stringify({ data: { ipAddress: ip, abuseConfidenceScore: risky ? 80 : 0, usageType: 'Fixed Line ISP', countryCode: 'JP' } }) };
      }
      if (req.channel === 'ipqs_api') {
        return { status: 200, body: JSON.stringify({ success: true, fraud_score: risky ? 92 : 8, country_code: 'JP', tor: risky }) };
      }
      if (req.channel === 'ipinfo_web') {
        return { status: 200, body: JSON.stringify({ data: { ip, country: 'JP', asn: { asn: 'AS64510', type: 'isp' }, privacy: { tor: risky } } }) };
      }
      return { status: 404, body: '{}' };
    },
  };

  const baseArgs = {
    queryStrategy: 'smart',
    exemptSources: 'HomeRes',
    channelProfile: 'custom',
    enabledChannels: 'scamalytics_api,abuseipdb_api,ipqs_api,ipinfo_web',
    scamalytics_key: 'k1', scamalytics_username: 'u1', scamalytics_node: 'api11',
    abuseipdb_key: 'k2', ipqs_key: 'k3',
    admissionMode: 'drop',
  };

  const measure = async (label, list, args) => {
    const e0 = eipReqs;
    const p0 = provReqs;
    const t0 = performance.now();
    const res = await runPipeline(list, { ...runtime, args });
    const ms = Number((performance.now() - t0).toFixed(2));
    return {
      label,
      input: list.length,
      output: res.proxies.length,
      eipRequests: eipReqs - e0,
      providerRequests: provReqs - p0,
      ms,
    };
  };

  const rCold = await measure('1. Cold Run (200 nodes, 5 exempt, 16 IPs, smart waterfall)', proxies, baseArgs);
  const rWarm = await measure('2. Warm Cache Refresh (identical 200 nodes)', proxies, baseArgs);
  const rReformat = await measure('3. Naming Format Change (modern -> compact)', proxies, { ...baseArgs, preset: 'compact' });
  const rPolicy = await measure('4. Risk Policy Change (stage=Reevaluate)', proxies, { ...baseArgs, stage: 'Reevaluate', minTrustSources: 5 });

  // Incremental update: add 10 nodes (5 share existing cached IP, 5 have new IPs)
  const extra = [];
  for (let k = 0; k < 10; k++) {
    const server = `192.0.2.${210 + k}`;
    const port = 30000 + k;
    eipByKey[`${server}:${port}`] = k < 5 ? '198.51.100.10' : `198.51.100.${100 + k}`;
    extra.push({ name: `JP-Incremental-${k}`, type: 'socks5', server, port, _subName: 'ScaleSub' });
  }
  const rInc = await measure('5. Incremental Update (+10 nodes: 5 shared IP + 5 new IP)', [...proxies, ...extra], baseArgs);

  // v3 supplements only a single inconclusive risk group. Clean and severe exits stop early.
  assert.equal(ipqsRequests, 0);
  assert.equal(rCold.providerRequests, 16 * 3);
  assert.equal(rWarm.eipRequests, 0);
  assert.equal(rWarm.providerRequests, 0);
  assert.equal(rReformat.eipRequests, 0);
  assert.equal(rReformat.providerRequests, 0);
  assert.equal(rPolicy.eipRequests, 0);
  assert.equal(rPolicy.providerRequests, 0);
  assert.equal(rInc.providerRequests, 5 * 3);

  return [rCold, rWarm, rReformat, rPolicy, rInc];
}

async function verifySmartWaterfallBoundaries() {
  // Explicitly verify v3 smart waterfall positive (1 inconclusive core risk group -> queries IPQS)
  // and negative boundaries (clean, 2-group high_risk, severe Tor, and quota-exhausted IPQS -> 0 IPQS).
  const runCase = async (ip, responder, cache = createMemoryCache()) => {
    const called = [];
    const res = await runPipeline(
      [{ name: 'JP Test', type: 'socks5', server: '192.0.2.99', port: 1080, _subName: 'Sub' }],
      {
        cache,
        now: () => Date.parse('2026-12-19T12:00:00.000Z'),
        produce: arr => arr,
        metaController: { async start() { return { pid: 1, proxies: ['mock://192.0.2.99:1080'] }; }, async stop() {} },
        transport: async req => {
          if (/ipify|icanhazip|ident/.test(req.url)) {
            if (/api6|ipv6|6\.ident/.test(req.url)) throw new Error('ENOTFOUND');
            return { status: 200, body: ip };
          }
          called.push(req.channel);
          return responder(req);
        },
        args: {
          queryStrategy: 'smart',
          channelProfile: 'custom',
          enabledChannels: 'scamalytics_api,abuseipdb_api,ipqs_api,ipinfo_web',
          scamalytics_key: 'k1', scamalytics_username: 'u1', scamalytics_node: 'api11',
          abuseipdb_key: 'k2', ipqs_key: 'k3',
          admissionMode: 'mark',
        },
      },
    );
    return { called, grade: readQuality(res.proxies[0], Date.parse('2026-12-19T12:00:00.000Z')).attributes.grade };
  };

  // Positive: single inconclusive core risk group (Scamalytics 94 alone, no Tor, AbuseIPDB clean) MUST supplement IPQS
  const singleRisk = await runCase('198.51.100.201', req => {
    if (req.channel === 'scamalytics_api') return { status: 200, body: JSON.stringify({ scamalytics: { ip: '198.51.100.201', mode: 'live', status: 'ok', scamalytics_score: 94, scamalytics_risk: 'very high' } }) };
    if (req.channel === 'abuseipdb_api') return { status: 200, body: JSON.stringify({ data: { ipAddress: '198.51.100.201', abuseConfidenceScore: 0, countryCode: 'JP' } }) };
    if (req.channel === 'ipinfo_web') return { status: 200, body: JSON.stringify({ data: { ip: '198.51.100.201', country: 'JP', asn: { asn: 'AS64510', type: 'isp' } } }) };
    if (req.channel === 'ipqs_api') return { status: 200, body: JSON.stringify({ success: true, fraud_score: 12, country_code: 'JP' }) };
    return { status: 404, body: '{}' };
  });
  assert.ok(singleRisk.called.includes('ipqs_api'), 'single inconclusive core risk group must trigger IPQS supplement');
  assert.equal(singleRisk.grade, 'elevated');

  // Negative 1: clean exit -> does NOT query IPQS
  const cleanExit = await runCase('198.51.100.202', req => {
    if (req.channel === 'scamalytics_api') return { status: 200, body: JSON.stringify({ scamalytics: { ip: '198.51.100.202', mode: 'live', status: 'ok', scamalytics_score: 4, scamalytics_risk: 'low' } }) };
    if (req.channel === 'abuseipdb_api') return { status: 200, body: JSON.stringify({ data: { ipAddress: '198.51.100.202', abuseConfidenceScore: 0, countryCode: 'JP' } }) };
    if (req.channel === 'ipinfo_web') return { status: 200, body: JSON.stringify({ data: { ip: '198.51.100.202', country: 'JP', asn: { asn: 'AS64510', type: 'isp' } } }) };
    return { status: 500, body: '{}' };
  });
  assert.equal(cleanExit.called.includes('ipqs_api'), false, 'clean exit must not query IPQS');
  assert.equal(cleanExit.grade, 'clean');

  // Negative 2: two core risk groups already high_risk -> does NOT query IPQS
  const dualRisk = await runCase('198.51.100.203', req => {
    if (req.channel === 'scamalytics_api') return { status: 200, body: JSON.stringify({ scamalytics: { ip: '198.51.100.203', mode: 'live', status: 'ok', scamalytics_score: 94, scamalytics_risk: 'very high' } }) };
    if (req.channel === 'abuseipdb_api') return { status: 200, body: JSON.stringify({ data: { ipAddress: '198.51.100.203', abuseConfidenceScore: 85, countryCode: 'JP' } }) };
    if (req.channel === 'ipinfo_web') return { status: 200, body: JSON.stringify({ data: { ip: '198.51.100.203', country: 'JP', asn: { asn: 'AS64510', type: 'isp' } } }) };
    return { status: 500, body: '{}' };
  });
  assert.equal(dualRisk.called.includes('ipqs_api'), false, 'already confirmed 2-group high_risk must not query IPQS');
  assert.equal(dualRisk.grade, 'high_risk');

  // Negative 3: once IPQS reports quota exhaustion, subsequent single-risk exits skip IPQS during cooldown
  const sharedCache = createMemoryCache();
  const firstExhausted = await runCase('198.51.100.204', req => {
    if (req.channel === 'scamalytics_api') return { status: 200, body: JSON.stringify({ scamalytics: { ip: '198.51.100.204', mode: 'live', status: 'ok', scamalytics_score: 95, scamalytics_risk: 'very high' } }) };
    if (req.channel === 'abuseipdb_api') return { status: 200, body: JSON.stringify({ data: { ipAddress: '198.51.100.204', abuseConfidenceScore: 0, countryCode: 'JP' } }) };
    if (req.channel === 'ipinfo_web') return { status: 200, body: JSON.stringify({ data: { ip: '198.51.100.204', country: 'JP', asn: { asn: 'AS64510', type: 'isp' } } }) };
    if (req.channel === 'ipqs_api') return { status: 200, body: JSON.stringify({ success: false, message: 'You have exceeded your request quota of 1000 per month.' }) };
    return { status: 404, body: '{}' };
  }, sharedCache);
  assert.equal(firstExhausted.called.filter(c => c === 'ipqs_api').length, 1);
  const secondSkipped = await runCase('198.51.100.205', req => {
    if (req.channel === 'scamalytics_api') return { status: 200, body: JSON.stringify({ scamalytics: { ip: '198.51.100.205', mode: 'live', status: 'ok', scamalytics_score: 95, scamalytics_risk: 'very high' } }) };
    if (req.channel === 'abuseipdb_api') return { status: 200, body: JSON.stringify({ data: { ipAddress: '198.51.100.205', abuseConfidenceScore: 0, countryCode: 'JP' } }) };
    if (req.channel === 'ipinfo_web') return { status: 200, body: JSON.stringify({ data: { ip: '198.51.100.205', country: 'JP', asn: { asn: 'AS64510', type: 'isp' } } }) };
    return { status: 500, body: '{}' };
  }, sharedCache);
  assert.equal(secondSkipped.called.includes('ipqs_api'), false, 'paused IPQS after quota exhaustion must not be called again');
}

await verifyBuiltBundlesInSandbox();
await verifySmartWaterfallBoundaries();
const rows = await runPerformanceBenchmark();
console.log('PASS Sub-Store VM Sandbox verification (dist/nodeform.js, dist/iplens.js, dist/proxyflow-pipeline.js)');
console.table(rows);
