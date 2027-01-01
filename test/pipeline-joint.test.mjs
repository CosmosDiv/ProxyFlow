import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compile.mjs';
import { createMemoryCache } from '../src/iplens/cache.mjs';
import { runPipeline } from '../src/pipeline/index.mjs';
import { createSnapshot } from '../src/substore.mjs';

function makeJointFixtures(nodeCount = 24, exitIpCount = 4) {
  const proxies = [];
  const eipByServer = {};
  for (let i = 0; i < nodeCount; i++) {
    const server = `192.0.2.${(i % 200) + 10}`;
    const port = 10000 + i;
    const ipIdx = i % exitIpCount;
    const isRisky = i === nodeCount - 1;
    const exitIp = isRisky ? '198.51.100.250' : `198.51.100.${10 + ipIdx}`;
    eipByServer[`${server}:${port}`] = exitIp;
    proxies.push({
      name: i === 0 ? '官网公告 过期' : (i === 1 ? 'US Home Egress 1' : `JP-日本BGP-[美西转]-${i}-1x`),
      type: 'socks5',
      server,
      port,
      _subName: i === 1 ? 'HomeSub' : 'MainSub',
    });
  }
  return { proxies, eipByServer };
}

function makeJointRuntime(eipByServer, cache) {
  let eipCalls = 0;
  let provCalls = 0;
  const clock = { t: Date.parse('2026-12-19T12:00:00.000Z') };

  const metaController = {
    async start(nodes) {
      return { pid: 1, proxies: nodes.map(n => `mock://${n.server}:${n.port}`) };
    },
    async stop() {},
  };

  const transport = async req => {
    if (/ipify|icanhazip|ident\.me/.test(req.url)) {
      eipCalls++;
      const key = req.proxy.replace(/^mock:\/\//, '');
      if (/api6|ipv6|6\.ident/.test(req.url)) throw new Error('ENOTFOUND');
      return { status: 200, body: eipByServer[key] };
    }
    provCalls++;
    const ip = req.url.match(/(\d+\.\d+\.\d+\.\d+)/)?.[1] || '198.51.100.10';
    if (req.channel === 'scamalytics_api') {
      const risky = ip === '198.51.100.250';
      return {
        status: 200,
        body: JSON.stringify({
          scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: risky ? 95 : 8, scamalytics_risk: risky ? 'very high' : 'low', scamalytics_proxy: { is_datacenter: risky } },
          external_datasources: { x4bnet: { is_tor: risky } },
        }),
      };
    }
    if (req.channel === 'ipinfo_web') {
      return {
        status: 200,
        body: JSON.stringify({
          data: { ip, country: 'JP', asn: { asn: 'AS64510', type: 'isp' }, privacy: { hosting: false, tor: ip === '198.51.100.250' } },
        }),
      };
    }
    if (req.channel === 'ipwhois_web') {
      return {
        status: 200,
        body: JSON.stringify({
          html: Buffer.from(JSON.stringify({ ip, country_code: 'JP', connection: { asn: 64510, isp: 'ISP' } })).toString('base64'),
        }),
      };
    }
    if (req.channel === 'abuseipdb_api') {
      return {
        status: 200,
        body: JSON.stringify({
          data: { ipAddress: ip, abuseConfidenceScore: ip === '198.51.100.250' ? 90 : 0, usageType: 'Fixed Line ISP', countryCode: 'JP' },
        }),
      };
    }
    if (req.channel === 'ipqs_api') {
      return {
        status: 200,
        body: JSON.stringify({
          success: true, fraud_score: ip === '198.51.100.250' ? 95 : 5, country_code: 'JP', tor: ip === '198.51.100.250',
        }),
      };
    }
    return { status: 404, body: '{}' };
  };

  return {
    cache,
    clock,
    metaController,
    transport,
    produce: arr => arr,
    now: () => clock.t,
    getCounts: () => ({ eipCalls, provCalls }),
  };
}

test('Joint NodeForm + IPLens + ProxyFlow Compiler: end-to-end admission, shared-IP reuse, incremental add, and reformat zero-network', async () => {
  const { proxies, eipByServer } = makeJointFixtures(24, 4);
  const cache = createMemoryCache();
  const rt = makeJointRuntime(eipByServer, cache);

  const baseArgs = {
    preset: 'v21',
    queryStrategy: 'full',
    '排除': '官网|公告|过期',
    riskPolicyMode: 'balanced',
    '专用落地': 'Egress',
    exemptSources: 'HomeSub',
    channelProfile: 'custom',
    enabledChannels: 'scamalytics_api,abuseipdb_api,ipqs_api,ipinfo_web,ipwhois_web',
    scamalytics_key: 'k1', scamalytics_username: 'u1', scamalytics_node: 'api11',
    abuseipdb_key: 'k2', ipqs_key: 'k3',
    admissionMode: 'mark',
    addressFamily: 'IPv4',
  };

  // 1. Cold run: 24 input -> 1 notice retained without probing -> 1 exempt (HomeSub) -> 22 probed -> 5 unique IPs (4 clean + 1 risky)
  const cold = await runPipeline(proxies, { ...rt, args: baseArgs });
  assert.equal(cold.nodeform.summary.excludedCount, 0);
  assert.equal(cold.iplens.summary.exempt, 1);
  assert.equal(cold.iplens.summary.uniqueExitIps, 5);
  assert.equal(cold.iplens.summary.trust, 21);
  assert.equal(cold.iplens.summary.risk, 1);

  const coldCounts = rt.getCounts();
  // 5 unique IPs * 5 channels = 25 provider calls (NOT 22 * 5 = 110! -> 77% request reduction via shared-IP reuse!)
  assert.equal(coldCounts.provCalls, 25);

  // 2. Warm run with modern default preset (clean single-space name, no legacy Trust·ISPIP tags!): ZERO network calls!
  const warmReformat = await runPipeline(proxies, {
    ...rt,
    args: { ...baseArgs, preset: 'modern' },
  });
  const warmCounts = rt.getCounts();
  assert.equal(warmCounts.eipCalls, coldCounts.eipCalls);
  assert.equal(warmCounts.provCalls, coldCounts.provCalls);
  assert.equal(warmReformat.proxies[2].name, '🇯🇵 JP 美西转 2 BGP 1x');

  // 3. Incremental subscription update: add 2 new nodes (1 shares existing IP, 1 has brand new IP)
  const added1 = { name: 'JP New Shared 1x', type: 'socks5', server: '192.0.2.250', port: 20001, _subName: 'MainSub' };
  const added2 = { name: 'JP New Fresh 1x', type: 'socks5', server: '192.0.2.251', port: 20002, _subName: 'MainSub' };
  eipByServer['192.0.2.250:20001'] = '198.51.100.10'; // already cached IP!
  eipByServer['192.0.2.251:20002'] = '198.51.100.99'; // new IP!
  const incremental = await runPipeline([...proxies, added1, added2], { ...rt, args: baseArgs });
  const incCounts = rt.getCounts();
  assert.equal(incremental.iplens.summary.probedRoutes, 2); // Only the 2 new nodes probed!
  assert.equal(incCounts.provCalls - warmCounts.provCalls, 5); // Only the 1 new exit IP queried!

  // 4. Feed pipeline output directly into ProxyFlow createSnapshot + compile!
  const snapshot = await createSnapshot({
    data: { result: cold.proxies, raw: { HomeSub: ['proxies: []'], MainSub: ['proxies: []'] } },
    profileId: 'joint-demo',
    admission: 'upstream',
    capturedAt: new Date(rt.clock.t + 5000).toISOString(),
  });
  const template = {
    mode: 'rule',
    'proxy-groups': [
      { name: 'JPAuto', type: 'select', proxies: [] },
      { name: 'Default', type: 'select', proxies: ['JPAuto'] },
    ],
    rules: ['MATCH,Default'],
  };
  const policy = {
    schemaVersion: 1,
    profileId: 'joint-demo',
    identityVersion: 'native-sha256-v1',
    revision: 1,
    groups: {
      JPAuto: {
        mode: 'auto',
        match: { anyOf: [{ countryIn: ['JP'] }] },
      },
    },
  };
  const compiled = compile({ snapshot, template, policy });
  assert.equal(compiled.ok, true);
  // 21 clean JP nodes accepted; the 1 risky node (accepted=false) and 1 exempt node (unknown country) are excluded!
  assert.equal(compiled.groups.find(g => g.group === 'JPAuto').finalIds.length, 21);
});

test('Joint v2.1: ProxyFlow Policy v2 structured conditions filter by grade/country/ipType/riskScore/lineType/vendor even with minimal "JP 01" names', async () => {
  const proxies = [
    { name: '日本东京 DMIT CN2 GIA 01', type: 'vless', server: '192.0.2.51', port: 443, uuid: 'u-1', _subName: 'SubA' },
    { name: '美国洛杉矶 搬瓦工 CMIN2 02', type: 'vless', server: '192.0.2.52', port: 443, uuid: 'u-2', _subName: 'SubA' },
    { name: 'US Home Residential 03', type: 'trojan', server: '192.0.2.53', port: 443, password: 'p-3', _subName: 'HomeRes' },
    { name: 'JP Spam Datacenter 04', type: 'socks5', server: '192.0.2.54', port: 1080, _subName: 'SubB' },
  ];
  const eipByServer = {
    '192.0.2.51:443': '198.51.100.51',
    '192.0.2.52:443': '198.51.100.52',
    '192.0.2.53:443': '198.51.100.53',
    '192.0.2.54:1080': '198.51.100.54',
  };
  const cache = createMemoryCache();
  const clock = { t: Date.parse('2026-12-19T12:00:00.000Z') };
  const rt = {
    cache,
    produce: arr => arr,
    now: () => clock.t,
    metaController: {
      async start(nodes) { return { pid: 1, proxies: nodes.map(n => `mock://${n.server}:${n.port}`) }; },
      async stop() {},
    },
    transport: async req => {
      if (/ipify|icanhazip|ident\.me/.test(req.url)) {
        if (/api6|ipv6|6\.ident/.test(req.url)) throw new Error('ENOTFOUND');
        return { status: 200, body: eipByServer[req.proxy.replace(/^mock:\/\//, '')] };
      }
      const ip = req.url.match(/(\d+\.\d+\.\d+\.\d+)/)?.[1];
      const country = ip === '198.51.100.52' ? 'US' : 'JP';
      const isSpam = ip === '198.51.100.54';
      if (req.channel === 'ipinfo_web') {
        const orgName = ip === '198.51.100.51' ? 'DMIT Cloud Services' : 'Generic ISP';
        return { status: 200, body: JSON.stringify({ data: { ip, country, asn: { asn: 'AS64511', name: orgName, type: isSpam ? 'hosting' : 'isp' }, company: { name: orgName, type: isSpam ? 'hosting' : 'isp' }, privacy: { hosting: isSpam, proxy: false } } }) };
      }
      if (req.channel === 'ipwhois_web') {
        const isp = ip === '198.51.100.51' ? 'DMIT Cloud Services' : 'Generic ISP';
        return { status: 200, body: JSON.stringify({ html: Buffer.from(JSON.stringify({ ip, country_code: country, connection: { asn: 64511, org: isp, isp } })).toString('base64') }) };
      }
      if (req.channel === 'scamalytics_api') {
        return {
          status: 200,
          body: JSON.stringify({
            scamalytics: { ip, mode: 'live', status: 'ok', scamalytics_score: isSpam ? 68 : 5, scamalytics_risk: isSpam ? 'high' : 'low', scamalytics_proxy: { is_datacenter: isSpam } },
            external_datasources: { x4bnet: { is_blacklisted_spambot: isSpam } },
          }),
        };
      }
      if (req.channel === 'abuseipdb_api') {
        return {
          status: 200,
          body: JSON.stringify({
            data: { ipAddress: ip, abuseConfidenceScore: isSpam ? 75 : 0, usageType: isSpam ? 'Data Center/Web Hosting/Transit' : 'Fixed Line ISP', countryCode: country },
          }),
        };
      }
      return { status: 404, body: '{}' };
    },
  };

  // Use 'numbered' preset (names become "🇯🇵 JP 01", "🇺🇸 US 01" — NO vendor, NO route, NO quality tags in name!)
  // AND 'tag-only' IPLens mode so ProxyFlow Policy v2 itself decides routing via structured _pw conditions!
  const out = await runPipeline(proxies, {
    ...rt,
    args: {
      preset: 'numbered',
      minTrustSources: 2,
      riskPolicyMode: 'tag-only',
      exemptSources: 'HomeRes',
      queryStrategy: 'full',
      channelProfile: 'custom',
      enabledChannels: 'scamalytics_api,abuseipdb_api,ipinfo_web,ipwhois_web',
      scamalytics_key: 'k', scamalytics_username: 'u', scamalytics_node: 'api11',
      abuseipdb_key: 'k2',
      addressFamily: 'IPv4',
    },
  });

  // Verify display names are ultra-minimal without any tags
  assert.match(out.proxies[0].name, /^🇯🇵 JP 0[12]$/);
  assert.match(out.proxies[1].name, /^🇺🇸 US 0[12]$/);

  const snapshot = await createSnapshot({
    data: { result: out.proxies, raw: { SubA: ['proxies: []'], SubB: ['proxies: []'], HomeRes: ['proxies: []'] } },
    profileId: 'structured-v2',
    admission: 'upstream',
    capturedAt: new Date(clock.t + 5000).toISOString(),
  });

  // Unified fingerprint matches between NodeForm/IPLens and ProxyFlow Snapshot!
  assert.equal(snapshot.nodes[0].id, out.proxies[0]._pw.identity.nodeId);
  assert.equal(snapshot.nodes[0].attributes.grade, 'clean');
  assert.equal(snapshot.nodes[0].attributes.vendor, 'DMIT');
  assert.ok(snapshot.nodes[0].attributes.routes.includes('CN2'));

  const template = {
    mode: 'rule',
    'proxy-groups': [
      { name: 'CleanJP', type: 'select', proxies: [] },
      { name: 'CMIN2Opt', type: 'select', proxies: [] },
      { name: 'ExemptOnly', type: 'select', proxies: [] },
      { name: 'LowRiskNoSpam', type: 'select', proxies: [] },
      { name: 'Default', type: 'select' },
    ],
    rules: ['MATCH,Default'],
  };

  const { digestIdentity } = await import('../src/identity.mjs');
  const templateId = await digestIdentity(template);

  const policy = {
    schemaVersion: 2,
    profileId: 'structured-v2',
    identityVersion: 'native-sha256-v1',
    revision: 1,
    groups: {},
    workbench: {
      contract: 'explicit-members-v1',
      resourceIdentity: 'connection-v1',
      templateId,
      memberships: {
        CleanJP: {
          rule: {
            op: 'and',
            items: [
              { field: 'country', op: 'equals', values: ['JP'] },
              { field: 'grade', op: 'equals', values: ['clean'] },
              { field: 'vendor', op: 'equals', values: ['DMIT'] },
            ],
          },
        },
        CMIN2Opt: {
          rule: { field: 'lineType', op: 'equals', values: ['CMIN2'] },
        },
        ExemptOnly: {
          rule: { field: 'grade', op: 'equals', values: ['exempt'] },
        },
        LowRiskNoSpam: {
          rule: {
            op: 'and',
            items: [
              { field: 'riskScore', op: 'lte', values: ['25'] },
              { field: 'riskFlag', op: 'not-equals', values: ['spam'] },
            ],
          },
        },
        Default: {
          fixed: ['CleanJP', 'CMIN2Opt', 'ExemptOnly', 'LowRiskNoSpam'],
        },
      },
    },
  };

  const compiled = compile({ snapshot, template, policy });
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics));
  // CleanJP matches ONLY the DMIT CN2 clean JP node (NOT the spam JP node!)
  assert.equal(compiled.groups.find(g => g.group === 'CleanJP').finalIds.length, 1);
  assert.equal(compiled.groups.find(g => g.group === 'CleanJP').finalIds[0], snapshot.nodes[0].id);
  // CMIN2Opt matches ONLY the BWH CMIN2 US node despite display name being "🇺🇸 US 01"!
  assert.equal(compiled.groups.find(g => g.group === 'CMIN2Opt').finalIds.length, 1);
  assert.equal(compiled.groups.find(g => g.group === 'CMIN2Opt').finalIds[0], snapshot.nodes[1].id);
  // ExemptOnly matches ONLY the HomeRes exempt node even in connection-v1 mode!
  assert.equal(compiled.groups.find(g => g.group === 'ExemptOnly').finalIds.length, 1);
  assert.equal(compiled.groups.find(g => g.group === 'ExemptOnly').finalIds[0], snapshot.nodes[2].id);
  // LowRiskNoSpam matches the 2 clean nodes (score 5, no spam), excluding the spam node (score 68) and exempt node (unknown score)
  assert.equal(compiled.groups.find(g => g.group === 'LowRiskNoSpam').finalIds.length, 2);
});

test('Online Sub-Store engine configFile read/save enforces binding, conflict detection, read-back, and zero-secret guardrail', async () => {
  const { nativeWorkspace } = await import('../src/editor/substore.mjs');
  const entrySource = '/* entry */';
  const files = {
    'pw-out': {
      name: 'pw-out', source: 'local', content: '',
      process: [{ type: 'Script Operator', disabled: false, args: { mode: 'script', content: entrySource, arguments: { mode: 'generate', profileId: 'demo', policyFile: 'pw-policy', templateFile: 'pw-tpl', collection: 'col', snapshotFile: 'pw-snap' } } }],
    },
    'pf-engine-config': {
      name: 'pf-engine-config', source: 'local', content: JSON.stringify({ schemaVersion: 2, nodeform: { preset: 'numbered' }, iplens: { riskPolicyMode: 'balanced' } }),
    },
  };

  let configFile = 'pf-engine-config';
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    if (u.pathname === '/api/file/pw-editor' && u.searchParams.get('pwEngine') === 'binding') {
      return Response.json({ collection: 'col', configFile });
    }
    const m = /\/api\/(wholeFile|file)\/([^/]+)$/.exec(u.pathname);
    const op = m?.[1];
    const name = decodeURIComponent(m?.[2] || '');
    if (op === 'wholeFile') {
      if (!files[name]) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify({ status: 'success', data: files[name] }), { status: 200 });
    }
    if (op === 'file' && init.method === 'PATCH') {
      const body = JSON.parse(init.body);
      files[name] = { ...files[name], content: body.content };
      return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
    }
    return new Response('bad request', { status: 400 });
  };

  try {
    const ws = nativeWorkspace(
      { protocol: 'https:', origin: 'https://sub.example.invalid', hostname: 'sub.example.invalid', pathname: '/api/file/pw-editor', search: '', hash: '' },
      { outputFile: 'pw-out', snapshotFile: 'pw-snap', engineBinding: true },
      entrySource
    );
    const active = { outputFile: 'pw-out', bundleFile: 'pw-out', snapshotFile: 'pw-snap', profileId: 'demo', policyFile: 'pw-policy', templateFile: 'pw-tpl', collection: 'col', admission: 'upstream', output: files['pw-out'] };

    const discovered = await ws.readEngineConfig(active);
    assert.equal(discovered.file.name, 'pf-engine-config');
    configFile = '';
    await assert.rejects(ws.saveEngineConfig(active, discovered.file.name, discovered.file, '{}'), /E_ENGINE_CONFIG_BINDING/);
    configFile = 'other';
    await assert.rejects(ws.saveEngineConfig(active, discovered.file.name, discovered.file, '{}'), /E_ENGINE_CONFIG_BINDING/);
    configFile = 'pf-engine-config';
    await assert.rejects(ws.saveEngineConfig(active, configFile, null, '{}'), /E_ONLINE_CONFLICT/);

    const loaded = await ws.readEngineConfig(active, 'pf-engine-config');
    assert.equal(loaded.config.nodeform.preset, 'numbered');

    // Failed reads must not replace the last successful binding.
    configFile = 'pw-policy';
    await assert.rejects(() => ws.readEngineConfig(active), /E_ENGINE_CONFIG_COLLISION/);
    configFile = 'pf-engine-config';

    // Reject any secret key written to shared configFile
    await assert.rejects(
      () => ws.saveEngineConfig(active, 'pf-engine-config', loaded.file, JSON.stringify({ iplens: { scamalytics_key: 'leaked' } })),
      /E_ENGINE_CONFIG_SECRET_FORBIDDEN/
    );

    // 4. Save clean configFile with read-back verification
    const nextJson = JSON.stringify({ schemaVersion: 2, nodeform: { preset: 'rich' }, iplens: { riskPolicyMode: 'custom', maxRiskScore: '40' } });
    const saved = await ws.saveEngineConfig(active, 'pf-engine-config', loaded.file, nextJson);
    assert.equal(saved.content, nextJson);

    // 5. Optimistic concurrency conflict detection if remote file changed externally
    files['pf-engine-config'] = { ...files['pf-engine-config'], content: '{"schemaVersion":2}' };
    await assert.rejects(
      () => ws.saveEngineConfig(active, 'pf-engine-config', saved, nextJson),
      /E_ONLINE_CONFLICT/
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('editing a bound naming preset preserves unedited exemptions, budget and other native arguments', async () => {
  const { createEngineStudioState, applyEngineConfigObject, buildEngineConfigJson, engineSaveContent } =
    await import('../src/editor/engine-studio.mjs');
  const state = createEngineStudioState();
  const original = { schemaVersion: 2, nodeform: { preset: 'rich', disableAuto: 'BGP' },
    iplens: { exemptIds: 'n1-example', maxRequestsPerIp: '2', exemptSources: 'Protect', queryStrategy: 'eco' } };
  applyEngineConfigObject(state, original);
  state.onlineConfigBaseline = { fileRecord: { content: JSON.stringify(original) }, json: buildEngineConfigJson(state) };
  state.nodeform.preset = 'numbered';
  assert.deepEqual(JSON.parse(engineSaveContent(state)), { ...original, nodeform: { ...original.nodeform, preset: 'numbered' } });

  // Toggling enableNodeForm / enableIPLens patches top-level configFile cleanly and preserves unedited fields
  state.enableIPLens = false;
  assert.deepEqual(JSON.parse(engineSaveContent(state)), {
    ...original,
    enableIPLens: false,
    nodeform: { ...original.nodeform, preset: 'numbered' },
  });
  // Turning it back on removes the top-level override (returning cleanly to default enabled)
  state.enableIPLens = true;
  assert.deepEqual(JSON.parse(engineSaveContent(state)), { ...original, nodeform: { ...original.nodeform, preset: 'numbered' } });

  // Round-trip reading enableNodeForm=false / enableIPLens=false from configFile into runSubStorePipeline
  const { runSubStorePipeline } = await import('../src/pipeline/substore-entry.mjs');
  const rawProxies = [{ name: '🇯🇵 东京 01', type: 'vless', server: '198.51.100.55', port: 443, uuid: 'u55', _subName: 'SubA' }];
  const cfgBothOff = JSON.stringify({ schemaVersion: 2, enableNodeForm: false, enableIPLens: false, nodeform: { preset: 'numbered' }, iplens: { queryStrategy: 'eco' } });
  const untouched = await runSubStorePipeline(rawProxies, {
    args: { configFile: 'pf-engine-config' },
    produceArtifact: async () => JSON.stringify([cfgBothOff]),
  });
  assert.equal(untouched[0].name, '🇯🇵 东京 01');
  assert.equal(untouched[0]._pw, undefined);
});

test('a missing or malformed bound config stops native processing before defaults can bypass exemptions', async () => {
  const { runSubStorePipeline } = await import('../src/pipeline/substore-entry.mjs');
  const { runSubStoreIPLens } = await import('../src/iplens/substore-entry.mjs');
  const { runSubStoreNodeForm } = await import('../src/nodeform/substore-entry.mjs');
  for (const run of [runSubStorePipeline, runSubStoreIPLens, runSubStoreNodeForm]) {
    for (const body of ['[]', '["oops"]', '["null"]', '["[]"]']) {
      await assert.rejects(run([], { args: { configFile: 'missing' }, produceArtifact: async () => body }), /E_ENGINE_CONFIG_FILE/);
    }
  }
});

test('One effective region, exemption before probing and reversible notice quarantine', async () => {
  const proxies = ['日本 0.5x', '剩余流量：28 GB', '日本官网专线', '日本 02'].map((name, i) => ({
    type: 'socks5', server: '192.0.2.11', port: 9000 + i, name, _subName: 'A',
    _subDisplayName: i === 1 ? '普通' : '私人【免测】',
  }));
  const out = await runPipeline(proxies, { args: { preset: 'numbered', excludeKeywords: '官网|剩余流量' } });
  assert.equal(out.proxies.length, 4);
  assert.equal(out.iplens.summary.probedRoutes, 0);
  assert.equal(out.iplens.summary.exempt, 3);
  const snapshot = await createSnapshot({ data: { result: out.proxies, raw: { A: ['ok'] } },
    admission: 'upstream', profileId: 'demo', capturedAt: new Date().toISOString() });
  assert.equal(snapshot.nodes[0].attributes.multiplier, 0.5);
  assert.equal(snapshot.nodes[0].providerName, proxies[0].name);
  assert.equal(snapshot.nodes[1].autoReason, 'notice');
  assert.equal(snapshot.nodes[2].autoReason, undefined);
  const template = { mode: 'rule', 'proxy-groups': [{ name: 'Japan', type: 'select', proxies: [] }], rules: ['MATCH,Japan'] };
  const { digestIdentity } = await import('../src/identity.mjs');
  const rule = { field: 'regionCode', op: 'equals', values: ['JP'] };
  const policy = { schemaVersion: 2, profileId: 'demo', identityVersion: snapshot.identityVersion, revision: 1,
    groups: {}, workbench: { contract: 'explicit-members-v1', resourceIdentity: 'connection-v1',
      templateId: await digestIdentity(template), memberships: { Japan: { rule } } } };
  const run = () => {
    const result = compile({ template, snapshot, policy });
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    return result;
  };
  assert.equal(run().resources[1].reason, 'AUTO_EXCLUDED');
  assert.equal(run().groups[0].finalIds.length, 3);
  policy.workbench.restored = [snapshot.nodes[1].id];
  assert.equal(run().config.proxies.length, 4);
  policy.workbench.globalRule = rule;
  assert.equal(run().resources[1].reason, 'GLOBAL_FILTER');
  snapshot.nodes[1].eligibility.accepted = false;
  assert.equal(run().resources[1].reason, 'UPSTREAM_REJECTED');
});

test('One low score cannot turn into clean in simulation or override declared region', async () => {
  const { evaluateProfileVerdict, simulateIPLensPolicy } = await import('../src/iplens/policy.mjs');
  const { parseIPLensConfig } = await import('../src/iplens/schema.mjs');
  const { conditionPredicate } = await import('../src/conditions.mjs');
  const decision = { scores: { scamalytics_api: { fraud: [{ value: 5 }] } },
    facts: { 'geo.country': { bySource: { one: { values: ['JP'] } } } } };
  const result = evaluateProfileVerdict({ aggregation: { decision } }, parseIPLensConfig({}));
  const node = { attributes: { ...result.attributes, grade: result.grade, declaredCountry: 'US', regionCode: 'US' }, detection: { status: 'ok' } };
  const sim = simulateIPLensPolicy([node]).items[0];
  assert.equal(sim.grade, result.grade);
  assert.equal(sim.geoSuggestion, null);
  assert.equal(conditionPredicate({ field: 'regionCode', op: 'equals', values: ['JP'] })(node), false);
});

test('Region history does not mix exits, paths or extend retention on replay', async () => {
  const { createLayeredCache } = await import('../src/iplens/cache.mjs');
  const { resolveDisplayRegion } = await import('../src/nodeform/formatter.mjs');
  let time = Date.now();
  const cache = createLayeredCache(createMemoryCache(), { staticTtlHours: 1, now: () => time });
  const observed = time;
  cache.geoHistory('one', '192.0.2.1', 'JP', observed);
  time += 3000000;
  assert.equal(cache.geoHistory('one', '192.0.2.1', 'JP', observed), 'JP');
  assert.equal(cache.geoHistory('two', '192.0.2.1'), null);
  assert.equal(cache.geoHistory('one', '192.0.2.2'), null);
  time += 600000;
  assert.equal(cache.geoHistory('one', '192.0.2.1'), null);
  const decide = (declared, consensusCountry) =>
    resolveDisplayRegion(declared, { consensusCountry, historyCountry: 'JP' }, 'measured-consensus').region;
  assert.equal(decide('US', 'SG'), 'SG');
  assert.equal(decide('US', null), 'US');
  assert.equal(decide('UnknownRegion', null), 'JP');
});

test('Structured choices use effective attributes; conflicting evidence and missing reports remain conservative', async () => {
  const { conditionPredicate } = await import('../src/conditions.mjs');
  const { resourceInputs } = await import('../src/resources.mjs');
  const node = { id: 'n1-' + '9'.repeat(64), sourceId: 'source', protocol: 'vless', name: 'Custom',
    detection: { status: 'ok' }, eligibility: { accepted: true }, attributes: { country: 'US', regionCode: 'JP',
      qualityProfile: { aiSuitability: 'high' }, multiplier: 0.5, asn: 64496, isp: 'Example', riskScore: 10 } };
  const matches = (field, value, op = 'equals', input = node) => conditionPredicate({ field, op, values: [value] })(input);
  for (const [key, value] of Object.entries({ protocol: 'vless', status: 'ok', aiSuitability: 'high',
    asn: '64496', isp: 'Example', country: 'US', regionCode: 'JP' })) assert.ok(matches(key, value));
  assert.ok(matches('multiplier', '0.5', 'lte'));
  assert.ok(!matches('multiplier', '1', 'gte'));
  const policy = { workbench: { resourceIdentity: 'connection-v1' } };
  const [merged] = resourceInputs([node, { ...node, sourceId: 'second',
    attributes: { ...node.attributes, riskFlags: ['tor'] } }], policy);
  assert.ok(matches('riskFlag', 'tor', 'equals', merged));
  assert.ok(!matches('riskFlag', 'tor', 'not-equals', merged));
  assert.ok(!matches('riskFlag', 'tor', 'not-equals', { ...node, attributes: { country: 'JP' } }));
  const [real] = resourceInputs([{ ...node, sourceId: 'a', name: '套餐已过期', autoReason: 'notice' }, node], policy);
  assert.equal(real.name, 'Custom');
  assert.equal(real.autoReason, undefined);
});

test('reset countdown notices skip probing without hiding a real alias on the same connection', async () => {
  const { isNotice } = await import('../src/quality.mjs');
  assert.equal(isNotice('距离下次重置剩余：12 天'), true);
  assert.equal(isNotice('距离下次重置剩余2天'), true);
  assert.equal(isNotice('德国 距离下次重置剩余 2 天'), false);
  const proxy = { type: 'socks5', server: '192.0.2.9', port: 1234, _subName: 'A' };
  const result = await runPipeline(['距离下次重置剩余：12 天', '德国 01'].map(name => ({ ...proxy, name })),
    { args: { stage: 'Reevaluate', preset: 'numbered' } });
  const snapshot = await createSnapshot({ data: { result: result.proxies, raw: { A: ['ok'] } },
    admission: 'upstream', profileId: 'demo', capturedAt: new Date().toISOString() });
  const { resourceInputs } = await import('../src/resources.mjs');
  const merged = resourceInputs(snapshot.nodes, { workbench: { resourceIdentity: 'connection-v1' } });
  assert.equal(snapshot.nodes[0].autoReason, 'notice');
  assert.equal(snapshot.nodes[0].detection.status, 'unknown');
  assert.equal(merged.length, 1);
  assert.equal(merged[0].autoReason, undefined);
  assert.equal(merged[0].attributes.regionCode, 'DE');
});

test('Unified Policy v2 workbench.engine: schema rejects secrets, pipeline reads policyFile & enforces tag-only, and Global Filter presets protect exempt & unknown', async () => {
  const { policyDiagnostics } = await import('../src/compile.mjs');
  const { runSubStorePipeline } = await import('../src/pipeline/substore-entry.mjs');
  const { GLOBAL_QUALITY_PRESETS, openFilter, filterTree, detectQualityPreset } = await import('../src/editor/filter.mjs');
  const { conditionPredicate } = await import('../src/conditions.mjs');
  const { normalizeLegacyConfigToPolicyEngine } = await import('../src/editor/engine-studio.mjs');

  const basePolicy = {
    schemaVersion: 2,
    profileId: 'unified-demo',
    identityVersion: 'native-sha256-v1',
    revision: 1,
    groups: {},
    workbench: {
      resourceIdentity: 'connection-v1',
      engine: {
        enableNodeForm: true,
        enableIPLens: false,
        nodeform: { preset: 'modern', tagSeparator: '|', gradeDot: true },
        iplens: { queryStrategy: 'smart', geoMode: 'correct', eipSuccessMinutes: 240, riskTtlHours: 168, staticTtlHours: 336 },
      },
    },
  };
  assert.deepEqual(policyDiagnostics(basePolicy), []);

  // Schema strictly rejects any secret or unknown key inside workbench.engine
  const leaked = structuredClone(basePolicy);
  leaked.workbench.engine.iplens.scamalytics_key = 'must-fail';
  assert.ok(policyDiagnostics(leaked).length > 0);
  const leakedTop = structuredClone(basePolicy);
  leakedTop.workbench.engine.secretsFile = 'private';
  assert.ok(policyDiagnostics(leakedTop).length > 0);

  // Pipeline reads policyFile directly and applies nodeform + enableIPLens=false
  const rawProxies = [{ name: '🇯🇵 JP 东京 01 CN2 1x', type: 'vless', server: '198.51.100.91', port: 443, uuid: 'u91', _subName: 'SubA' }];
  const out = await runSubStorePipeline(rawProxies, {
    args: { policyFile: 'pf-policy' },
    produceArtifact: async ({ name }) => name === 'pf-policy' ? JSON.stringify([JSON.stringify(basePolicy)]) : '[]',
  });
  assert.equal(out[0].name, '🇯🇵 JP | 东京 01 | CN2 | 1x');
  assert.equal(out[0]._pw.stages.iplens, undefined);

  // Legacy config migration strips standalone/internal fields and keeps clean user preferences
  const migrated = normalizeLegacyConfigToPolicyEngine({
    schemaVersion: 2,
    enableIPLens: true,
    nodeform: { preset: 'rich', tagSeparator: '·', protectKeywords: '自建' },
    iplens: { queryStrategy: 'full', riskPolicyMode: 'strict', stage: 'Reevaluate', exemptSources: 'HomeRes', geoMode: 'observe' },
  });
  const migratedPolicy = structuredClone(basePolicy);
  migratedPolicy.workbench.engine = migrated;
  assert.deepEqual(policyDiagnostics(migratedPolicy), []);
  assert.equal(migrated.nodeform.preset, 'rich');
  assert.equal(migrated.nodeform.tagSeparator, '·');
  assert.equal(migrated.nodeform.protectKeywords, '自建');
  assert.equal(migrated.iplens.queryStrategy, 'full');
  assert.equal(migrated.iplens.geoMode, 'observe');
  assert.equal(migrated.iplens.exemptSources, 'HomeRes');
  assert.equal(migrated.iplens.riskPolicyMode, undefined);

  // Global Filter 3 quality presets evaluate accurately across all 6 ratings + unmeasured
  const testNodes = [
    { name: 'n-clean', attributes: { grade: 'clean' }, detection: { status: 'ok' } },
    { name: 'n-mod', attributes: { grade: 'moderate' }, detection: { status: 'ok' } },
    { name: 'n-elev', attributes: { grade: 'elevated' }, detection: { status: 'ok' } },
    { name: 'n-high', attributes: { grade: 'high_risk' }, detection: { status: 'ok' } },
    { name: 'n-unk', attributes: { grade: 'unknown' }, detection: { status: 'ok' } },
    { name: 'n-unmeasured', attributes: {}, detection: { status: 'unknown' } },
    { name: 'n-exempt', attributes: {}, detection: { status: 'exempt' } },
  ];
  const exclHigh = GLOBAL_QUALITY_PRESETS.find(p => p.id === 'exclude-high-risk').clause;
  const predExclHigh = conditionPredicate(exclHigh);
  assert.deepEqual(
    testNodes.filter(predExclHigh).map(n => n.name),
    ['n-clean', 'n-mod', 'n-elev', 'n-exempt']
  );

  const cleanMod = GLOBAL_QUALITY_PRESETS.find(p => p.id === 'clean-moderate').clause;
  const predCleanMod = conditionPredicate(cleanMod);
  assert.deepEqual(
    testNodes.filter(predCleanMod).map(n => n.name),
    ['n-clean', 'n-mod', 'n-exempt']
  );

  // Round-trip through openFilter / filterTree preserves basic editing alongside quality preset
  const combinedRule = { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['测试'] }, structuredClone(exclHigh)] };
  const draft = openFilter(combinedRule);
  assert.equal(draft.tree, undefined);
  assert.equal(draft.qualityPreset, 'exclude-high-risk');
  assert.deepEqual(draft.exclude, ['测试']);
  assert.equal(detectQualityPreset(filterTree(draft)), 'exclude-high-risk');
});

test('Secrets sealed envelope, direct save to Sub-Store private file, auto-bind & collision guards', async () => {
  const {
    SECRETS_SEALED_FORMAT,
    inspectSecretsStatus,
    mergeSecretsProviders,
    parseSecretsFileContent,
    serializeSecretsFile,
  } = await import('../src/iplens/secrets.mjs');
  const { runSubStorePipeline } = await import('../src/pipeline/substore-entry.mjs');
  const { nativeWorkspace } = await import('../src/editor/substore.mjs');

  // 1. Sealed round-trip & delta merge/clear
  const { newSecretsKey } = await import('../src/iplens/secrets.mjs');
  const key = newSecretsKey();
  const sealedJson = await serializeSecretsFile({
    scamalytics: { api_key: 'sec-sc-1', username: 'alice', node: 'api11' },
    abuseipdb: { api_key: 'sec-ab-1' },
  }, key);
  assert.doesNotMatch(sealedJson, /sec-sc-1|sec-ab-1|alice/);
  await assert.rejects(parseSecretsFileContent(sealedJson, newSecretsKey()), /UNREADABLE/);
  const parsed = await parseSecretsFileContent(sealedJson, key);
  assert.equal(parsed.format, 'sealed');
  assert.equal(parsed.providers.scamalytics.api_key, 'sec-sc-1');
  assert.equal(parsed.providers.abuseipdb.api_key, 'sec-ab-1');

  const merged = mergeSecretsProviders(parsed.providers, { proxycheck: { api_key: 'sec-pc-1' } }, ['abuseipdb']);
  assert.deepEqual(inspectSecretsStatus(merged).configuredApis, ['scamalytics', 'proxycheck']);

  // 2. Pipeline sub-store entry seamlessly reads sealed secretsFile
  const out = await runSubStorePipeline(
    [{ name: '🇯🇵 JP 01', type: 'vless', server: '198.51.100.92', port: 443, uuid: 'u92', _subName: 'SubA' }],
    {
      args: { enableIPLens: 0, secretsFile: 'pf-secrets', secretsKey: key },
      produceArtifact: async ({ name }) => name === 'pf-secrets' ? JSON.stringify([sealedJson]) : '[]',
    },
  );
  assert.equal(out[0].name, '🇯🇵 JP 01');

  // 3. Direct save via nativeWorkspace: auto-creates private secrets file, binds collection operator, then delta-merges
  const entrySource = '// entry';
  const files = new Map([
    ['pw-out', { name: 'pw-out', source: 'local', content: '', process: [{ type: 'Script Operator', args: { mode: 'script', content: entrySource, arguments: { mode: 'generate', collection: 'col-1', policyFile: 'pw-policy', templateFile: 'pw-tpl', profileId: 'p1', snapshotFile: 'pw-snap' } } }] }],
    ['pw-other', { name: 'pw-other', source: 'local', content: 'proxies:\n  - name: unrelated', process: [] }],
  ]);
  const collections = new Map([
    ['col-1', {
      name: 'col-1',
      subscriptions: ['SubA'],
      process: [{ type: 'Script Operator', disabled: false, args: { mode: 'script', content: '// ProxyFlow Unified Pipeline v0.5.0-beta.4 proxyflow-secrets-aes-gcm-v1', arguments: { policyFile: 'pw-policy' } } }],
    }],
  ]);

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init = {}) => {
      const u = new URL(url);
      const method = init.method || 'GET';
      const jsonResp = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

      if (u.pathname === '/api/file/pw-editor' && u.searchParams.get('pwEngine') === 'binding') {
        const col = collections.get('col-1');
        const engineOp = col.process.find(op => op.type === 'Script Operator');
        const sName = engineOp?.args?.arguments?.secretsFile || '';
        const sRec = sName ? files.get(sName) : null;
        const st = sRec ? inspectSecretsStatus((await parseSecretsFileContent(sRec.content, engineOp.args.arguments.secretsKey)).providers) : { configuredApis: [], incompleteApis: {}, configuredApiCount: 0 };
        return jsonResp({
          collection: 'col-1', configFile: '', usesPolicyEngine: true,
          hasEngineOperator: Boolean(engineOp),
          hasSecretsFile: Boolean(sRec?.content), secretsFileBound: Boolean(sName),
          ...st,
        });
      }
      if (u.pathname.startsWith('/api/wholeFile/')) {
        const name = decodeURIComponent(u.pathname.slice('/api/wholeFile/'.length));
        if (!files.has(name)) return new Response('Not Found', { status: 404 });
        return jsonResp({ status: 'success', data: files.get(name) });
      }
      if (u.pathname === '/api/files' && method === 'POST') {
        const body = JSON.parse(init.body);
        files.set(body.name, { ...body, process: [] });
        return jsonResp({ status: 'success' }, 201);
      }
      if (u.pathname.startsWith('/api/file/') && method === 'PATCH') {
        const name = decodeURIComponent(u.pathname.slice('/api/file/'.length));
        const body = JSON.parse(init.body);
        files.set(name, { ...files.get(name), content: body.content });
        return jsonResp({ status: 'success' });
      }
      if (u.pathname === '/api/collection/col-1' && method === 'GET') {
        return jsonResp({ status: 'success', data: structuredClone(collections.get('col-1')) });
      }
      if (u.pathname === '/api/collection/col-1' && method === 'PATCH') {
        const body = JSON.parse(init.body);
        collections.set('col-1', { ...collections.get('col-1'), ...body });
        return jsonResp({ status: 'success' });
      }
      return new Response('Not Found', { status: 404 });
    };

    const ws = nativeWorkspace(
      new URL('https://sub.example.invalid/api/file/pw-editor'),
      { outputFile: 'pw-out', snapshotFile: 'pw-snap', engineBinding: true },
      entrySource,
    );
    const active = {
      outputFile: 'pw-out', bundleFile: 'pw-out', snapshotFile: 'pw-snap',
      profileId: 'p1', policyFile: 'pw-policy', templateFile: 'pw-tpl',
      collection: 'col-1', admission: 'upstream', output: files.get('pw-out'),
    };

    // Refuse colliding with workspace files or unrelated existing files
    await assert.rejects(ws.saveApiSecrets(active, { patchProviders: { abuseipdb: { api_key: 'k1' } }, targetFileName: 'pw-policy' }), /E_SECRETS_FILE_COLLISION/);
    await assert.rejects(ws.saveApiSecrets(active, { patchProviders: { abuseipdb: { api_key: 'k1' } }, targetFileName: 'pw-other' }), /E_SECRETS_FILE_EXISTS_OTHER/);

    // First save auto-creates sealed file & binds collection operator
    const res1 = await ws.saveApiSecrets(active, {
      patchProviders: { abuseipdb: { api_key: 'live-ab-key' } },
      targetFileName: 'pw-secrets',
    });
    assert.equal(res1.autoBound, true);
    assert.equal(res1.configuredApiCount, 1);
    assert.deepEqual(res1.binding.configuredApis, ['abuseipdb']);
    assert.equal(collections.get('col-1').process[0].type, 'Quick Setting Operator');
    assert.equal(collections.get('col-1').process.find(op => op.type === 'Script Operator').args.arguments.secretsFile, 'pw-secrets');
    assert.equal(JSON.parse(files.get('pw-secrets').content).format, SECRETS_SEALED_FORMAT);
    assert.doesNotMatch(files.get('pw-secrets').content, /live-ab-key/);

    // Second save delta-merges new key while preserving existing abuseipdb key
    const res2 = await ws.saveApiSecrets(active, {
      patchProviders: { proxycheck: { api_key: 'live-pc-key' } },
    });
    assert.equal(res2.autoBound, false);
    assert.equal(res2.configuredApiCount, 2);
    assert.deepEqual(res2.binding.configuredApis, ['abuseipdb', 'proxycheck']);

    const beforeView = files.get('pw-secrets').content;
    assert.deepEqual(await ws.viewApiProvider(active, 'abuseipdb'), { api_key: 'live-ab-key' });
    assert.equal(files.get('pw-secrets').content, beforeView);
    await assert.rejects(ws.viewApiProvider(active, 'ipinfo'), /E_SECRETS_UNREADABLE/);
    // Clear removes only targeted provider
    const res3 = await ws.saveApiSecrets(active, { clearIds: ['abuseipdb'], sealed: true });
    assert.equal(res3.configuredApiCount, 1);
    assert.deepEqual(res3.binding.configuredApis, ['proxycheck']);
    const restoreMissing = { providers: { abuseipdb: { api_key: 'restore-key' }, proxycheck: { api_key: 'ignored' } }, notify: {} };
    const before = await ws.readBackupSecrets(active);
    await ws.saveApiSecrets(active, { restoreMissing });
    const after = await ws.readBackupSecrets(active);
    assert.deepEqual(after.providers.proxycheck, before.providers.proxycheck);
    assert.equal(after.providers.abuseipdb.api_key, 'restore-key');
    const sealed = files.get('pw-secrets').content;
    assert.ok((await ws.saveApiSecrets(active, { restoreMissing })).skipped);
    assert.equal(files.get('pw-secrets').content, sealed);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Whole-workbench live dynamic naming projection & 17-source IP report clarity', async () => {
  const { projectLiveSnapshot, evaluate, resourceView } = await import('../src/editor/project.mjs');
  const { renderNodeQualityReportHTML } = await import('../src/editor/engine-studio.mjs');

  const checkedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 4 * 3600_000).toISOString();
  const nodeId = 'n1-' + 'a'.repeat(64);
  const snapshot = {
    schemaVersion: 1,
    kind: 'production',
    identityVersion: 'native-sha256-v1',
    profileId: 'live-demo',
    admission: 'upstream',
    capturedAt: checkedAt,
    completeness: 'complete',
    nodes: [{
      id: nodeId,
      name: '🇦🇺 AU 01',
      providerName: '澳大利亚01',
      protocol: 'vless',
      sourceId: 'SubA',
      eligibility: { accepted: true },
      detection: { status: 'ok', provider: 'iplens', checkedAt, expiresAt },
      attributes: {
        country: 'AU', declaredCountry: 'AU', regionCode: 'AU', ipType: 'datacenter',
        native: 'no', grade: 'elevated', riskScore: 68, riskFlags: ['abuse', 'bot'],
        qualityProfile: {
          city: 'Sydney', registeredCountry: 'US', confidence: 'high', sourceCount: 6,
          intelExpiresAt: new Date(Date.now() + 7 * 86400_000).toISOString(), eipExpiresAt: expiresAt,
          breakdown: [
            { source: 'SC', score: 5, level: 'Clean' },
            { source: 'AB', score: 0, level: 'Clean' },
            { source: 'IQ', score: 100, level: 'Risk' },
            { source: 'PC', score: 33, level: 'Clean' },
            { source: 'IA', score: 5, level: 'Clean' },
            { source: 'IH', score: 45, level: 'Caution' },
          ],
          indicators: { vtMalicious: 0, otxPulses: 0, abuseReports: 0 },
          signals: [{ category: 'abuse', kind: 'malicious', sources: ['IQ'] }, { category: 'bot', kind: 'malicious', sources: ['IQ'] }],
          byChannel: [
            ...['scamalytics_api', 'abuseipdb_api', 'ipqs_api', 'proxycheck_api', 'ipapi_api', 'iphub_api',
              'virustotal_api', 'otx_api', 'maxmind_api', 'ipinfo_api', 'ip2location_api', 'iplocate_api',
              'ipdata_api', 'vpnapi_api', 'abstract_api', 'ipinfo_web', 'ipwhois_web'].map((ch, idx) => ({
              source: `S${idx}`, channel: ch, state: 'parsed', country: 'AU',
            })),
          ],
        },
      },
    }],
  };
  const template = {
    'proxy-groups': [{ name: 'AllNodes', type: 'select', proxies: [] }],
  };
  const basePolicy = {
    schemaVersion: 2, profileId: 'live-demo', identityVersion: 'native-sha256-v1', revision: 1, groups: {},
    workbench: {
      resourceIdentity: 'connection-v1',
      memberships: { AllNodes: { rule: { op: 'and', items: [] } } },
      engine: { enableNodeForm: true, enableIPLens: true, nodeform: { preset: 'rich', gradeDot: true } },
    },
  };

  // Live projection computes new formatted name dynamically without mutating snapshot
  const live = projectLiveSnapshot({ policy: basePolicy, snapshot, template });
  assert.equal(live.namingPreviewChanged, true);
  assert.equal(live.snapshot.nodes[0].name, '🟠🇦🇺 AU Sydney 01');
  assert.equal(snapshot.nodes[0].name, '🇦🇺 AU 01'); // immutable!

  // Group members reflect the new live formatted name
  const evaluated = evaluate({ policy: basePolicy, snapshot, template });
  const view = resourceView({ policy: basePolicy, snapshot, template }, evaluated);
  assert.equal(view.namingPreviewChanged, true);
  assert.equal(view.nodes[0].currentName, '🟠🇦🇺 AU Sydney 01');
  assert.deepEqual(view.groups[0].members, ['🟠🇦🇺 AU Sydney 01']);

  // Disabling NodeForm reverts live display to providerName
  const disabledPolicy = structuredClone(basePolicy);
  disabledPolicy.workbench.engine.enableNodeForm = false;
  const viewOff = resourceView({ policy: disabledPolicy, snapshot, template }, evaluate({ policy: disabledPolicy, snapshot, template }));
  assert.equal(viewOff.nodes[0].currentName, '澳大利亚01');

  // Manual per-node custom name takes highest precedence over engine live name
  const manualPolicy = structuredClone(basePolicy);
  manualPolicy.workbench.names = { [nodeId]: '我的澳洲专线' };
  const viewManual = resourceView({ policy: manualPolicy, snapshot, template }, evaluate({ policy: manualPolicy, snapshot, template }));
  assert.equal(viewManual.nodes[0].currentName, '我的澳洲专线');

  // Visual IP Health Report shows 17-source 3-role summary, score rationale, and separated cache TTLs
  const html = renderNodeQualityReportHTML(snapshot.nodes[0], {});
  assert.match(html, /成功解析 17 家数据源（6 家给分 · 2 家威胁情报 · 9 家归属与特征） · 置信度高/);
  assert.match(html, /1 家报风险（IPQualityScore）；1 家提示注意（[^）]+）；4 家正常/);
  assert.match(html, /仅列出参与评分的来源，分数统一换算为 0–100/);
  assert.match(html, /情报缓存/);
  const legacy = structuredClone(snapshot.nodes[0]);
  legacy.attributes.qualityProfile.exitIp = '2001:db8::72';
  const masked = renderNodeQualityReportHTML(legacy, { hideIp: true });
  assert.match(masked, /评分出口 · IPv6/);
  assert.doesNotMatch(masked, /2001:db8/);
  delete legacy.attributes.qualityProfile.intelExpiresAt;
  delete legacy.attributes.qualityProfile.eipExpiresAt;
  legacy.detection.expiresAt = new Date(Date.now() + 3600000).toISOString();
  assert.doesNotMatch(renderNodeQualityReportHTML(legacy, {}), /情报缓存|出口映射/);
});

test('naming preview warns only about configured name conditions and never edits them', async () => {
  const { createEngineStudioState, renderEngineStudioPage } = await import('../src/editor/engine-studio.mjs');
  const workbench = { memberships: { Japan: { rule: { op: 'and', items: [{ field: 'region', op: 'equals', values: ['JP'] }] } } } };
  const render = () => renderEngineStudioPage(createEngineStudioState(), { workbench }, {});
  assert.doesNotMatch(render(), /按新名称匹配/);
  workbench.memberships['<example>'] = { rule: { op: 'or', items: [{ field: 'name', op: 'contains', values: ['东京'] }] } };
  workbench.globalRule = { field: 'name', op: 'not-contains', values: ['测试'] };
  const before = structuredClone(workbench);
  assert.match(render(), /全局筛选和策略组「&lt;example&gt;」按新名称匹配/);
  assert.deepEqual(workbench, before);
});

test('exit mode survives legacy import, policy validation and workbench save', async () => {
  const { policyDiagnostics } = await import('../src/compile.mjs');
  const { readPolicyEngineConfig, buildPolicyEnginePatch, normalizeLegacyConfigToPolicyEngine } =
    await import('../src/editor/engine-studio.mjs');
  assert.equal(readPolicyEngineConfig({}).iplens.addressFamily, 'Auto');
  const legacy = normalizeLegacyConfigToPolicyEngine({ iplens: { 主地址族: 'IPv6' } });
  assert.equal(legacy.iplens.addressFamily, 'Dual');
  assert.equal(legacy.iplens.primaryFamily, 'IPv6');
  for (const addressFamily of ['Auto', 'Dual', 'IPv4', 'IPv6']) {
    const policy = {
      schemaVersion: 2, profileId: 'demo', identityVersion: 'native-sha256-v1', revision: 1, groups: {},
      workbench: { resourceIdentity: 'connection-v1', engine: { iplens: { addressFamily } } },
    };
    assert.deepEqual(policyDiagnostics(policy), []);
    for (const engine of [buildPolicyEnginePatch(readPolicyEngineConfig(policy)),
      normalizeLegacyConfigToPolicyEngine({ iplens: { 地址族: addressFamily } })]) {
      assert.equal(readPolicyEngineConfig({ workbench: { engine } }).iplens.addressFamily, addressFamily);
    }
  }
});

test('workbench hides exit controls and keeps advanced script preferences during unrelated edits', async () => {
  const { createEngineStudioState, renderEngineStudioPage, applyEngineActionToPolicy, applyEngineFieldToPolicy } =
    await import('../src/editor/engine-studio.mjs');
  const state = createEngineStudioState();
  const advanced = { addressFamily: 'Dual', primaryFamily: 'IPv6' };
  const policy = { workbench: { engine: { iplens: { ...advanced } } } };
  assert.doesNotMatch(renderEngineStudioPage(state, policy, {}), /eng-ip-(addressFamily|primaryFamily)|出口探测方式|两个出口都可用时/);
  const renamed = applyEngineActionToPolicy(policy, state, 'engine-nf-preset', 'numbered');
  assert.deepEqual(renamed.nextEngine.iplens, advanced);
  const cached = applyEngineFieldToPolicy(policy, state, 'eng-ip-eipHours', '3');
  assert.deepEqual(cached.nextEngine.iplens, { ...advanced, eipSuccessMinutes: 180 });
  const automatic = applyEngineFieldToPolicy({}, state, 'eng-ip-eipHours', '3');
  assert.deepEqual(automatic.nextEngine.iplens, { eipSuccessMinutes: 180 });
});

test('node report explains an unreadable quota record', async () => {
  const { renderNodeQualityReportHTML } = await import('../src/editor/engine-studio.mjs');
  const html = renderNodeQualityReportHTML({ name: 'Example', detection: { status: 'unknown' }, attributes: {
    qualityProfile: { byChannel: [{ source: 'DB', channel: 'dbip_web', state: 'QUOTA_READ_FAILED' }] },
  } }, {});
  assert.match(html, /额度记录不可读，已跳过/);
});

test('merged notices remain visible without changing the accepted connection', async () => {
  const { mergedNoticeObservations } = await import('../src/editor/project.mjs');
  const snapshot = { nodes: [
    { name: '套餐已过期', sourceId: 'A', autoReason: 'notice' },
    { name: '实际节点', sourceId: 'A' },
    { name: '流量已用完', sourceId: 'B', autoReason: 'notice' },
    { name: '订阅已过期', sourceId: 'C', autoReason: 'notice' },
  ] };
  const nodes = [{ id: 'same', name: '实际节点', currentName: '重命名节点' },
    { id: 'other', name: '订阅已过期', autoReason: 'notice', reason: 'AUTO_EXCLUDED' }];
  const observations = [
    { index: 0, effectiveId: 'same', accepted: true },
    { index: 1, effectiveId: 'same', accepted: true },
    { index: 2, effectiveId: 'same', accepted: false, reason: 'UPSTREAM_REJECTED' },
    { index: 3, effectiveId: 'other', accepted: true, reason: 'AUTO_EXCLUDED' },
  ];
  assert.deepEqual(mergedNoticeObservations(snapshot, observations, nodes), [
    { name: '套餐已过期', sourceId: 'A', representativeName: '重命名节点' },
  ]);
});
