import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { PROVIDER_CHAIN_TAG, PROVIDER_FRONT_TAG, compile, compileProvider } from '../src/compile.mjs';
import { writeConfig } from '../src/data.mjs';
import { digestIdentity, identityVersion, stableNodeId } from '../src/identity.mjs';
import {
  applyPlatformOverlay,
  extractPlatformOverlay,
  openClashOverlay,
  parsePlatformOverlay,
  validatePlatformOverlay,
} from '../src/platform-overlay.mjs';
import { buildProviderTemplate } from '../src/portable-template.mjs';
import { describePaths } from '../src/quality-path.mjs';
import { buildReleaseManifest, discoverWorkspace, planWorkspaceUpgrade, sha256Hex, trimmedSha256Hex } from '../src/release.mjs';
import { standardContract } from '../src/standard.mjs';
import { generate } from '../src/substore.mjs';
import { checkForWorkbenchUpgrade, fetchVerifiedWorkbenchUpgrade } from '../src/upgrade.mjs';

async function mkNode(name, port, { country = 'HK', grade = 'moderate', riskScore = 30, sourceId = 'SubA', routes = [], native, extra = {} } = {}) {
  const proxy = { name, type: 'socks5', server: '192.0.2.77', port, password: `pw-${port}` };
  const id = await stableNodeId(proxy);
  return {
    id,
    name,
    protocol: 'socks5',
    sourceId,
    attributes: { country, regionCode: country, grade, riskScore, routes, ...(native ? { native } : {}) },
    detection: { status: grade === 'exempt' ? 'exempt' : 'ok', provider: 'iplens', path: 'direct' },
    eligibility: { accepted: true },
    proxy,
    ...extra,
  };
}

async function buildFixture() {
  const nMod = await mkNode('🔵🇭🇰 HK · 1x · [Lab] · 01', 8101, { country: 'HK', grade: 'moderate', riskScore: 30, sourceId: '示例源' });
  const nClean = await mkNode('🟢🇭🇰 HK · IEPL · [Lab] · 02', 8102, { country: 'HK', grade: 'clean', riskScore: 8, sourceId: '示例源', routes: ['IEPL'] });
  const nExempt = await mkNode('🛡🇺🇸 US · 01', 8103, { country: 'US', grade: 'exempt', riskScore: null, sourceId: 'Home', native: 'yes' });
  const nHighRisk = await mkNode('🔴🇺🇸 US · Risk · 02', 8104, { country: 'US', grade: 'high_risk', riskScore: 95, sourceId: '示例源' });
  const nFrontOnly = await mkNode('🔵🇭🇰 HK-Entry', 8105, { country: 'HK', grade: 'moderate', riskScore: 20, sourceId: '示例源' });
  const nLanding = await mkNode('🟢🇺🇸 US-Residential', 8106, { country: 'US', grade: 'clean', riskScore: 5, sourceId: 'Home' });
  const nNotice = await mkNode('📡 剩余流量：120 GB', 8107, { country: null, grade: 'unknown', riskScore: null, sourceId: '示例源', extra: { autoReason: 'notice' } });

  const template = {
    mode: 'rule',
    dns: { enable: true, nameserver: ['https://1.1.1.1/dns-query'] },
    'proxy-groups': [
      { name: 'Proxy', type: 'select' },
      { name: 'Front Proxy', type: 'select' },
      { name: 'Front Only', type: 'select' },
      { name: 'Chain', type: 'select' },
      { name: 'HK', type: 'select' },
      { name: 'US', type: 'select' },
      { name: 'All Nodes', type: 'select' },
    ],
    rules: ['MATCH,Proxy'],
  };
  const templateId = await digestIdentity(template);

  const policy = {
    schemaVersion: 2,
    identityVersion,
    profileId: 'prov-lab',
    revision: 1,
    groups: {
      'Front Only': { mode: 'hybrid', match: { anyOf: [] }, include: [nFrontOnly.id], exclude: [] },
      Chain: { mode: 'hybrid', match: { anyOf: [] }, include: ['i1-via-group', 'i1-via-node'], exclude: [] },
      HK: { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [nMod.id] },
    },
    workbench: {
      contract: standardContract,
      resourceIdentity: 'connection-v1',
      templateId,
      engine: {
        nodeform: {
          gradeDot: true,
          showSource: true,
          sourceStyle: 'brackets',
          sourceAliases: { 示例源: 'Lab' },
        },
      },
      globalRule: { op: 'and', items: [{ field: 'grade', op: 'not-equals', values: ['high_risk'] }] },
      groupRoles: ['Front Only'],
      nodeRoles: { [nFrontOnly.id]: 'front', [nLanding.id]: 'landing' },
      derived: {
        'i1-via-group': { name: '🇺🇸 US-Home-Group', nodeId: nLanding.id, autoName: false },
        'i1-via-node': { name: '🇺🇸 US-Home-Fixed', nodeId: nLanding.id, autoName: false },
      },
      memberships: {
        Proxy: { fixed: ['HK', 'US', 'All Nodes'] },
        'Front Proxy': { fixed: ['HK'] },
        'Front Only': {},
        Chain: {},
        HK: {
          rule: {
            op: 'and',
            items: [
              { field: 'regionCode', op: 'equals', values: ['HK'] },
              { field: 'grade', op: 'equals', values: ['clean', 'moderate'] },
            ],
          },
          pinned: [nClean.id],
        },
        US: {
          rule: {
            op: 'and',
            items: [
              { field: 'regionCode', op: 'equals', values: ['US'] },
              { field: 'native', op: 'equals', values: ['yes'] },
            ],
          },
        },
        'All Nodes': { rule: { op: 'and', items: [] } },
      },
    },
    chains: {
      overrides: {
        'i1-via-group': { kind: 'group', name: 'Front Proxy' },
        'i1-via-node': { kind: 'node', id: nFrontOnly.id },
      },
    },
  };

  const snapshot = {
    schemaVersion: 1,
    kind: 'production',
    identityVersion,
    profileId: 'prov-lab',
    admission: 'upstream',
    completeness: 'complete',
    nodes: [nMod, nClean, nExempt, nHighRisk, nFrontOnly, nLanding, nNotice],
  };

  return { nMod, nClean, nExempt, nHighRisk, nFrontOnly, nLanding, nNotice, template, policy, snapshot };
}

test('Phase1: compileProvider sorts by IP quality, tags [前]/[链], rewrites fixed-node dialer-proxy, never exposes landing naked, and fails closed', async () => {
  const fx = await buildFixture();
  const res = compileProvider({ snapshot: fx.snapshot, template: fx.template, policy: fx.policy, sort: 'grade' });
  assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
  assert.equal(res.summary.normalCount, 3);
  assert.equal(res.summary.frontCount, 1);
  assert.equal(res.summary.chainCount, 2);

  const names = res.proxies.map(p => p.name);
  // Tier order: normal (sorted clean -> moderate -> exempt), then front ([前]), then chain ([链])
  assert.deepEqual(names, [
    '🟢🇭🇰 HK · IEPL · [Lab] · 02',
    '🔵🇭🇰 HK · 1x · [Lab] · 01',
    '🛡🇺🇸 US · 01',
    `🔵🇭🇰 HK-Entry ${PROVIDER_FRONT_TAG}`,
    `🇺🇸 US-Home-Fixed ${PROVIDER_CHAIN_TAG}`,
    `🇺🇸 US-Home-Group ${PROVIDER_CHAIN_TAG}`,
  ]);

  // High-risk, notice, and naked landing physical node MUST NEVER appear
  assert.ok(!names.some(n => n.includes('Risk')));
  assert.ok(!names.some(n => n.includes('剩余流量')));
  assert.ok(!names.some(n => n === '🟢🇺🇸 US-Residential'));

  // Group dialer stays verbatim; fixed-node dialer is synchronized to tagged [前] name!
  const byGroup = res.proxies.find(p => p.name.includes('US-Home-Group'));
  const byNode = res.proxies.find(p => p.name.includes('US-Home-Fixed'));
  assert.equal(byGroup['dialer-proxy'], 'Front Proxy');
  assert.equal(byNode['dialer-proxy'], `🔵🇭🇰 HK-Entry ${PROVIDER_FRONT_TAG}`);

  // Fail closed on compile error
  const brokenPolicy = structuredClone(fx.policy);
  brokenPolicy.chains.overrides['i1-via-group'] = { kind: 'group', name: 'DeletedGroup' };
  const brokenRes = compileProvider({ snapshot: fx.snapshot, template: fx.template, policy: brokenPolicy });
  assert.equal(brokenRes.ok, false);
});

test('Phase1: substore generate(mode=provider) outputs pure proxies YAML without touching Snapshot and suppresses routine success Bark while alerting on error', async () => {
  const fx = await buildFixture();
  const proxiesList = fx.snapshot.nodes.map(n => n.proxy);
  const idsList = fx.snapshot.nodes.map(n => n.id);
  const pathsList = await Promise.all(describePaths(proxiesList, idsList));
  const rawResult = fx.snapshot.nodes.map((n, idx) => ({
    ...n.proxy,
    _subName: n.sourceId,
    _pw: {
      schemaVersion: 1,
      status: n.detection.status,
      provider: 'iplens',
      riskModel: 'iplens-v2',
      checkedAt: '2026-12-24T00:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z',
      path: pathsList[idx].kind,
      pathId: pathsList[idx].id,
      attributes: {
        country: n.attributes.country,
        grade: n.attributes.grade,
        riskScore: n.attributes.riskScore,
        ...(n.attributes.native ? { native: n.attributes.native } : {}),
      },
      declared: { country: n.attributes.country, nodeform: { routeTags: n.attributes.routes ?? [] } },
      display: { regionCode: n.attributes.country, regionOrigin: 'measured-consensus' },
      accepted: true,
    },
  }));
  const files = [
    { name: 'T', content: writeConfig(fx.template) },
    { name: 'P', content: JSON.stringify(fx.policy) },
  ];
  const saved = new Map([['files', files]]);
  const store = { read: key => saved.get(key), write: (val, key) => saved.set(key, val) };
  const barkCalls = [];
  const notifyFetch = async (url, init) => { barkCalls.push(JSON.parse(init.body)); return { ok: true, status: 200 }; };
  const produceArtifact = async ({ type, name }) => {
    if (type === 'collection') return { result: rawResult, raw: { 示例源: ['ok'], Home: ['ok'] } };
    return JSON.stringify([files.find(f => f.name === name).content]);
  };

  const yamlText = await generate({
    args: { profileId: fx.policy.profileId, collection: 'Col', templateFile: 'T', policyFile: 'P', mode: 'provider', providerSort: 'grade' },
    fileName: 'ProvOut',
    store,
    produceArtifact,
    notifyConfig: { bark: { url: 'https://api.day.app/demo-token', mode: 'all' } },
    notifyFetch,
  });
  const parsed = parse(yamlText);
  assert.equal(parsed.proxies?.length, 6, JSON.stringify(parsed));
  assert.equal(parsed['proxy-groups'], undefined);
  assert.equal(saved.size, 1, 'mode=provider must NOT write snapshot keys');
  assert.equal(barkCalls.length, 0, 'mode=provider must NOT spam routine success Bark notifications');

  // On failure, mode=provider MUST still send urgent timeSensitive Bark alert
  await assert.rejects(
    () => generate({
      args: { profileId: fx.policy.profileId, collection: 'Col', templateFile: 'MissingT', policyFile: 'P', mode: 'provider' },
      fileName: 'ProvOut',
      store,
      produceArtifact,
      notifyConfig: { bark: { url: 'https://api.day.app/demo-token', mode: 'alerts' } },
      notifyFetch,
    }),
    /E_SOURCE_FILE/,
  );
  assert.equal(barkCalls.length, 1);
  assert.equal(barkCalls[0].level, 'timeSensitive');
});

test('Phase1: buildProviderTemplate translates rules to RE2 filter/exclude-filter, isolates [链]/[前], reports downgrades, and leaks zero private nodes', async () => {
  const fx = await buildFixture();
  const built = buildProviderTemplate({ template: fx.template, policy: fx.policy });
  assert.doesNotMatch(built.yaml, /192\.0\.2\.77/);
  assert.doesNotMatch(built.yaml, /pw-810/);
  assert.doesNotMatch(built.yaml, /US-Residential/);

  const doc = parse(built.yaml);
  assert.ok(doc['proxy-providers']?.proxy1?.url);
  assert.equal(doc.proxies, undefined);

  const byName = new Map(doc['proxy-groups'].map(g => [g.name, g]));
  // Pure composite groups have NO use:
  assert.equal(byName.get('Proxy').use, undefined);
  assert.deepEqual(byName.get('Proxy').proxies, ['HK', 'US', 'All Nodes']);
  assert.equal(byName.get('Front Proxy').use, undefined);

  // Chain group matches tail-anchored 【链】$
  assert.deepEqual(byName.get('Chain').use, ['proxy1']);
  assert.equal(byName.get('Chain').filter, '【链】$');

  // Front-only group matches tail-anchored 【前】$ and excludes 【链】$
  assert.deepEqual(byName.get('Front Only').use, ['proxy1']);
  assert.equal(byName.get('Front Only').filter, '【前】$');
  assert.equal(byName.get('Front Only')['exclude-filter'], '【链】$');

  // HK translates region + gradeDot and excludes 【链】$/【前】$
  assert.deepEqual(byName.get('HK').use, ['proxy1']);
  assert.match(byName.get('HK').filter, /HK/);
  assert.match(byName.get('HK').filter, /🟢/);
  assert.match(byName.get('HK')['exclude-filter'], /【\(\?:链\|前\)】\$/);

  assert.ok(built.downgrades.some(d => d.group === 'Chain' && d.reason.includes('全部链式线路')));
  assert.ok(built.downgrades.some(d => d.group === 'Front Only' && d.reason.includes('全部前置专用节点')));
  // Transparent downgrade list includes US native=yes + HK pinned + HK manual exclude
  assert.ok(built.downgrades.some(d => d.group === 'US' && d.reason.includes('原生')));
  assert.ok(built.downgrades.some(d => d.group === 'HK' && d.reason.includes('置顶')));
  assert.ok(built.downgrades.some(d => d.group === 'HK' && d.reason.includes('排除')));
  assert.match(built.yaml, /原生\/广播 IP/);
});

test('Phase1: multi-output discovery, CLI upgrade plan, and in-workbench upgrade/backup automatically cover companion Provider files', async () => {
  const coreV1 = '// Proxy Workflow 0.5.0-beta.4 file bundle\n// v1';
  const entryV1 = `// entry v1 ${trimmedSha256Hex(coreV1)} "// Proxy Workflow 0.5.0-beta.4 file bundle\\n"`;
  const htmlV1 = '<html>v1</html>';
  const hostV1 = `// host v1 ${trimmedSha256Hex(htmlV1)}`;
  const pipeV1 = '// ProxyFlow Unified Pipeline v0.5.0-beta.4';

  const coreV2 = '// Proxy Workflow 0.5.1 file bundle\n// v2';
  const entryV2 = `// entry v2 ${trimmedSha256Hex(coreV2)} "// Proxy Workflow 0.5.1 file bundle\\n"`;
  const htmlV2 = '<html>v2</html>';
  const hostV2 = `// host v2 ${trimmedSha256Hex(htmlV2)}`;
  const pipeV2 = '// ProxyFlow Unified Pipeline v0.5.1';

  const files = [
    { name: 'Lab-Core', content: coreV1 },
    { name: 'Lab-Output', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', collection: 'Lab-Col', templateFile: 'Lab-T', policyFile: 'Lab-P', snapshotFile: 'Lab-Snap', mode: 'generate' } } }] },
    { name: 'Lab-Snap', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', outputFile: 'Lab-Output', mode: 'snapshot' } } }] },
    { name: 'Lab-Provider', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', collection: 'Lab-Col', templateFile: 'Lab-T', policyFile: 'Lab-P', mode: 'provider', providerSort: 'grade' } } }] },
    { name: 'Lab-WB', content: htmlV1, process: [{ type: 'Script Operator', args: { mode: 'script', content: hostV1, arguments: { outputFile: 'Lab-Output', snapshotFile: 'Lab-Snap' } } }] },
    { name: 'Lab-T', content: 'mode: rule' },
    { name: 'Lab-P', content: '{}' },
  ];
  const collections = [
    { name: 'Lab-Col', process: [{ type: 'Quick Setting Operator' }, { type: 'Script Operator', args: { mode: 'script', content: pipeV1, arguments: { policyFile: 'Lab-P' } } }] },
  ];

  const ws = discoverWorkspace({ files, collections, workbenchFile: 'Lab-WB' });
  assert.equal(ws.extraOutputs.length, 1);
  assert.equal(ws.extraOutputs[0].name, 'Lab-Provider');
  assert.equal(ws.extraOutputs[0].mode, 'provider');

  const plan = planWorkspaceUpgrade({
    workspace: ws,
    files: { 'policy.js': coreV2, 'entry.js': entryV2, 'editor.html': htmlV2, 'host-editor.js': hostV2, 'proxyflow-pipeline.js': pipeV2 },
  });
  const providerStep = plan.steps.find(s => s.name === 'Lab-Provider');
  assert.ok(providerStep, 'upgrade plan must include companion Provider output');
  assert.equal(providerStep.role, 'extra-output');
  assert.equal(providerStep.payload.process[0].args.content, entryV2);
  assert.equal(providerStep.payload.process[0].args.arguments.mode, 'provider');
  assert.equal(providerStep.payload.process[0].args.arguments.providerSort, 'grade');

  // Verify in-workbench upgrade check & backup also discover and back up Lab-Provider
  const v2Files = {
    'policy.js': coreV2,
    'entry.js': entryV2,
    'editor.html': htmlV2,
    'host-editor.js': hostV2,
    'proxyflow-pipeline.js': pipeV2,
    'iplens.js': '// IPLens v2.3.8',
    'nodeform.js': '// NodeForm v2.3.0',
    'THIRD-PARTY-NOTICES.txt': 'MIT',
  };
  const manifest = buildReleaseManifest({ version: '0.5.1', nodeformVersion: '2.3.0', iplensVersion: '2.3.8', files: v2Files });
  const saved = new Map([['files', files], ['collections', collections]]);
  const store = { read: k => saved.get(k), write: (v, k) => saved.set(k, v) };
  const mockFetch = async url => {
    if (url.includes('/releases/latest')) return { ok: true, status: 200, text: async () => JSON.stringify({ tag_name: 'v0.5.1', name: 'v0.5.1', body: 'test' }) };
    if (url.endsWith('release-manifest.json')) return { ok: true, status: 200, text: async () => JSON.stringify(manifest) };
    const key = url.split('/').pop();
    return { ok: true, status: 200, text: async () => v2Files[key] };
  };

  const check = await checkForWorkbenchUpgrade({
    repo: 'example/proxyflow', store, profileId: 'lab', outputFile: 'Lab-Output',
    snapshotFile: 'Lab-Snap', bundleFile: 'Lab-Core', collection: 'Lab-Col', policyFile: 'Lab-P', fetchFn: mockFetch,
  });
  assert.equal(check.ok, true);
  assert.ok(check.outdatedLabels.some(l => l.includes('Lab-Provider')));

  const fetched = await fetchVerifiedWorkbenchUpgrade({
    repo: 'example/proxyflow', tag: 'v0.5.1', store, profileId: 'lab', outputFile: 'Lab-Output',
    snapshotFile: 'Lab-Snap', bundleFile: 'Lab-Core', collection: 'Lab-Col', policyFile: 'Lab-P', fetchFn: mockFetch,
  });
  assert.equal(fetched.ok, true);
  assert.deepEqual(fetched.names.extraOutputs, ['Lab-Provider']);
  assert.equal(sha256Hex(fetched.files['entry.js']), sha256Hex(entryV2));
});

test('Phase2: platform overlay enforces strict security allowlist/denylist, RFC 7396 deep merge/deletion, and url-test -> smart conversion', () => {
  // Forbidden keys MUST fail closed
  for (const badYaml of [
    'proxies:\n  - name: leak',
    'proxy-groups:\n  - name: Proxy',
    'rules:\n  - MATCH,DIRECT',
    'proxy-providers:\n  p1:\n    type: http',
    'listeners:\n  - name: l1',
  ]) {
    const check = validatePlatformOverlay(badYaml);
    assert.equal(check.ok, false, badYaml);
    assert.equal(check.code, 'E_OVERLAY_FORBIDDEN_KEY');
    assert.throws(() => parsePlatformOverlay(badYaml), /E_OVERLAY_FORBIDDEN_KEY/);
  }
  const unknownCheck = validatePlatformOverlay('totally-random-key: 123');
  assert.equal(unknownCheck.ok, false);
  assert.equal(unknownCheck.code, 'E_OVERLAY_UNKNOWN_KEY');

  const compiled = {
    'mixed-port': 7890,
    mode: 'rule',
    tun: { enable: true, stack: 'system' },
    dns: { enable: true, listen: '0.0.0.0:1053', 'enhanced-mode': 'fake-ip', nameserver: ['1.1.1.1'] },
    proxies: [{ name: 'HK-01', type: 'socks5', server: '192.0.2.1', port: 443 }],
    'proxy-groups': [
      { name: 'Proxy', type: 'select', proxies: ['Auto-HK', 'HK-01'] },
      { name: 'Auto-HK', type: 'url-test', url: 'https://cp.cloudflare.com', interval: 300, tolerance: 50, proxies: ['HK-01'] },
      { name: 'Fallback', type: 'fallback', url: 'https://cp.cloudflare.com', interval: 300, proxies: ['HK-01'] },
    ],
    rules: ['MATCH,Proxy'],
  };

  const overlayYaml = `
redir-port: 7892
tproxy-port: 7895
tun: null
dns:
  listen: 0.0.0.0:7874
proxyflow-overlay:
  convert-url-test-to-smart: true
  smart-options:
    uselightgbm: true
    collectdata: false
`;
  const applied = applyPlatformOverlay(compiled, overlayYaml);
  assert.equal(applied['redir-port'], 7892);
  assert.equal(applied['tproxy-port'], 7895);
  assert.equal(applied['mixed-port'], 7890);
  assert.equal(applied.tun, undefined, 'null must delete top-level tun');
  assert.equal(applied.dns.listen, '0.0.0.0:7874');
  assert.equal(applied.dns['enhanced-mode'], 'fake-ip', 'RFC 7396 deep merge keeps untouched dns keys');
  assert.equal(applied['proxyflow-overlay'], undefined, 'overlay directive must be stripped from Mihomo output');

  const byName = new Map(applied['proxy-groups'].map(g => [g.name, g]));
  assert.equal(byName.get('Proxy').type, 'select');
  assert.equal(byName.get('Fallback').type, 'fallback');
  assert.equal(byName.get('Auto-HK').type, 'smart');
  assert.equal(byName.get('Auto-HK').tolerance, undefined);
  assert.equal(byName.get('Auto-HK').uselightgbm, true);
  assert.equal(byName.get('Auto-HK').collectdata, false);
  assert.deepEqual(byName.get('Auto-HK').proxies, ['HK-01']);
  assert.deepEqual(applied.rules, ['MATCH,Proxy']);
});

test('Phase2: extractPlatformOverlay computes minimal platform diff from reference YAML, auto-detects smart, and leaks zero private nodes or rules', () => {
  const baseTemplate = {
    'mixed-port': 7890,
    'allow-lan': false,
    mode: 'rule',
    tun: { enable: true, stack: 'mixed' },
    dns: { enable: true, listen: '0.0.0.0:1053', 'enhanced-mode': 'fake-ip', nameserver: ['1.1.1.1'] },
    'proxy-groups': [
      { name: 'Proxy', type: 'select' },
      { name: 'Auto-HK', type: 'url-test', url: 'https://cp.cloudflare.com', interval: 300, tolerance: 50 },
    ],
    rules: ['MATCH,Proxy'],
  };

  const refOpenClashSmartYaml = `
mixed-port: 7890
redir-port: 7892
tproxy-port: 7895
allow-lan: true
mode: rule
lgbm-auto-update: true
dns:
  enable: true
  listen: 0.0.0.0:7874
  enhanced-mode: fake-ip
  nameserver:
    - 1.1.1.1
proxies:
  - name: SECRET-PRIVATE-NODE
    type: vless
    server: 198.51.100.99
    port: 443
    uuid: 11111111-2222-3333-4444-555555555555
proxy-groups:
  - name: Proxy
    type: select
    proxies: [Auto-HK, SECRET-PRIVATE-NODE]
  - name: Auto-HK
    type: smart
    uselightgbm: true
    collectdata: false
    proxies: [SECRET-PRIVATE-NODE]
rules:
  - DOMAIN-SUFFIX,example.org,Proxy
  - MATCH,Proxy
`;

  const extracted = extractPlatformOverlay(baseTemplate, refOpenClashSmartYaml);
  assert.doesNotMatch(extracted.yaml, /SECRET-PRIVATE-NODE/);
  assert.doesNotMatch(extracted.yaml, /198\.51\.100\.99/);
  assert.doesNotMatch(extracted.yaml, /example\.org/);

  assert.equal(extracted.overlay['redir-port'], 7892);
  assert.equal(extracted.overlay['tproxy-port'], 7895);
  assert.equal(extracted.overlay['allow-lan'], true);
  assert.equal(extracted.overlay.tun, null);
  assert.deepEqual(extracted.overlay.dns, { listen: '0.0.0.0:7874' });
  assert.equal(extracted.overlay['mixed-port'], undefined, 'unchanged fields must not bloat overlay');
  assert.equal(extracted.summary.smartConverted, true);
  assert.equal(extracted.summary.smartConvertedCount, 1);
  assert.deepEqual(extracted.summary.smartOptions, { uselightgbm: true, collectdata: false });
  assert.ok(extracted.summary.ignoredKeys.some(i => i.key === 'proxies'));
  assert.ok(extracted.summary.ignoredKeys.some(i => i.key === 'rules'));
});

test('Phase2: substore generate(overlayFile) applies overlay, protects overlayFile in discovery/upgrade, suppresses routine Bark, and fails closed on forbidden overlay', async () => {
  const fx = await buildFixture();
  fx.template['mixed-port'] = 7890;
  fx.template.tun = { enable: true };
  fx.template['proxy-groups'].push({ name: 'Auto-HK', type: 'url-test', url: 'https://cp.cloudflare.com', interval: 300, tolerance: 50 });
  fx.policy.workbench.templateId = await digestIdentity(fx.template);
  fx.policy.workbench.memberships['Auto-HK'] = { rule: { op: 'and', items: [{ field: 'regionCode', op: 'equals', values: ['HK'] }] } };

  const proxiesList = fx.snapshot.nodes.map(n => n.proxy);
  const idsList = fx.snapshot.nodes.map(n => n.id);
  const pathsList = await Promise.all(describePaths(proxiesList, idsList));
  const rawResult = fx.snapshot.nodes.map((n, idx) => ({
    ...n.proxy,
    _subName: n.sourceId,
    _pw: {
      schemaVersion: 1,
      status: n.detection.status,
      provider: 'iplens',
      riskModel: 'iplens-v2',
      checkedAt: '2026-12-24T00:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z',
      path: pathsList[idx].kind,
      pathId: pathsList[idx].id,
      attributes: {
        country: n.attributes.country,
        grade: n.attributes.grade,
        riskScore: n.attributes.riskScore,
        ...(n.attributes.native ? { native: n.attributes.native } : {}),
      },
      declared: { country: n.attributes.country, nodeform: { routeTags: n.attributes.routes ?? [] } },
      display: { regionCode: n.attributes.country, regionOrigin: 'measured-consensus' },
      accepted: true,
    },
  }));

  const overlayContent = 'redir-port: 7892\ntun: null\nproxyflow-overlay:\n  convert-url-test-to-smart: true\n  smart-options:\n    uselightgbm: true\n';
  const badOverlayContent = 'rules:\n  - MATCH,DIRECT\n';
  const files = [
    { name: 'T', content: writeConfig(fx.template) },
    { name: 'P', content: JSON.stringify(fx.policy) },
    { name: 'OC-Overlay', content: overlayContent },
    { name: 'Bad-Overlay', content: badOverlayContent },
  ];
  const saved = new Map([['files', files]]);
  const store = { read: key => saved.get(key), write: (val, key) => saved.set(key, val) };
  const barkCalls = [];
  const notifyFetch = async (url, init) => { barkCalls.push(JSON.parse(init.body)); return { ok: true, status: 200 }; };
  let collectionReads = 0;
  const produceArtifact = async ({ type, name }) => {
    if (type === 'collection') {
      collectionReads++;
      return { result: rawResult, raw: { 示例源: ['ok'], Home: ['ok'] } };
    }
    return JSON.stringify([files.find(f => f.name === name).content]);
  };

  const yamlText = await generate({
    args: {
      profileId: fx.policy.profileId,
      collection: 'Col',
      templateFile: 'T',
      policyFile: 'P',
      mode: 'generate',
      overlayFile: 'OC-Overlay',
    },
    fileName: 'OC-Output',
    store,
    produceArtifact,
    notifyConfig: { bark: { url: 'https://api.day.app/demo-token', mode: 'all' } },
    notifyFetch,
  });
  const doc = parse(yamlText);
  assert.equal(doc['redir-port'], 7892);
  assert.equal(doc.tun, undefined);
  assert.equal(doc['proxyflow-overlay'], undefined);
  assert.equal(doc['proxy-groups'].find(g => g.name === 'Auto-HK').type, 'smart');
  assert.equal(doc['proxy-groups'].find(g => g.name === 'Auto-HK').uselightgbm, true);
  assert.equal(saved.size, 1, 'secondary overlay output must NOT write snapshot');
  assert.equal(barkCalls.length, 0, 'secondary overlay output must NOT spam routine success Bark');

  // Tampered overlay MUST fail closed BEFORE reading collection and MUST alert via Bark
  const readsBefore = collectionReads;
  await assert.rejects(
    () => generate({
      args: {
        profileId: fx.policy.profileId,
        collection: 'Col',
        templateFile: 'T',
        policyFile: 'P',
        mode: 'generate',
        overlayFile: 'Bad-Overlay',
      },
      fileName: 'OC-Output',
      store,
      produceArtifact,
      notifyConfig: { bark: { url: 'https://api.day.app/demo-token', mode: 'alerts' } },
      notifyFetch,
    }),
    /E_OVERLAY_FORBIDDEN_KEY/,
  );
  assert.equal(collectionReads, readsBefore, 'forbidden overlay must fail fast before collection probe');
  assert.equal(barkCalls.length, 1);
  assert.equal(barkCalls[0].level, 'timeSensitive');

  // Verify discoverWorkspace protects overlayFile and upgrades companion output script preserving overlayFile arg
  const coreV1 = '// Proxy Workflow 0.5.0-beta.4 file bundle\n// v1';
  const entryV1 = `// entry v1 ${trimmedSha256Hex(coreV1)}`;
  const coreV2 = '// Proxy Workflow 0.5.1 file bundle\n// v2';
  const entryV2 = `// entry v2 ${trimmedSha256Hex(coreV2)}`;
  const htmlV2 = '<html>v2</html>';
  const hostV2 = `// host v2 ${trimmedSha256Hex(htmlV2)}`;
  const wsFiles = [
    { name: 'Lab-Core', content: coreV1 },
    { name: 'Lab-Output', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', collection: 'Lab-Col', templateFile: 'Lab-T', policyFile: 'Lab-P', snapshotFile: 'Lab-Snap', mode: 'generate' } } }] },
    { name: 'Lab-Snap', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', outputFile: 'Lab-Output', mode: 'snapshot' } } }] },
    { name: 'Lab-OpenClash', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', collection: 'Lab-Col', templateFile: 'Lab-T', policyFile: 'Lab-P', mode: 'generate', overlayFile: 'Lab-OC-Overlay' } } }] },
    { name: 'Lab-OC-Overlay', content: overlayContent },
    { name: 'Lab-WB', content: '<html>v1</html>', process: [{ type: 'Script Operator', args: { mode: 'script', content: '// host v1', arguments: { outputFile: 'Lab-Output', snapshotFile: 'Lab-Snap' } } }] },
    { name: 'Lab-T', content: 'mode: rule' },
    { name: 'Lab-P', content: '{}' },
  ];
  const ws = discoverWorkspace({ files: wsFiles, collections: [{ name: 'Lab-Col', process: [] }], workbenchFile: 'Lab-WB' });
  assert.equal(ws.extraOutputs.length, 1);
  assert.equal(ws.extraOutputs[0].overlayFile, 'Lab-OC-Overlay');
  assert.ok(ws.protectedFileNames.includes('Lab-OC-Overlay'));
  assert.equal(ws.protectedDigests['Lab-OC-Overlay'], sha256Hex(overlayContent));

  const plan = planWorkspaceUpgrade({
    workspace: ws,
    files: { 'policy.js': coreV2, 'entry.js': entryV2, 'editor.html': htmlV2, 'host-editor.js': hostV2, 'proxyflow-pipeline.js': '// p' },
  });
  const ocStep = plan.steps.find(s => s.name === 'Lab-OpenClash');
  assert.ok(ocStep);
  assert.equal(ocStep.payload.process[0].args.content, entryV2);
  assert.equal(ocStep.payload.process[0].args.arguments.overlayFile, 'Lab-OC-Overlay');
  assert.ok(!plan.steps.some(s => s.name === 'Lab-OC-Overlay'), 'upgrade MUST NEVER modify user overlayFile');
});

test('ux070: native smart group type and auto-selecting front-only groups work while preserving safety boundaries', async () => {
  const fx = await buildFixture();
  fx.template['proxy-groups'] = fx.template['proxy-groups'].map(g => {
    if (g.name === 'Front Only') return { ...g, type: 'smart', url: 'https://cp.cloudflare.com', interval: 300, uselightgbm: true };
    if (g.name === 'HK') return { ...g, type: 'smart', url: 'https://cp.cloudflare.com', interval: 300, collectdata: false };
    return g;
  });
  fx.policy.workbench.templateId = await digestIdentity(fx.template);
  fx.policy.workbench.layout = [
    ...fx.template['proxy-groups'].map(g => ({ base: g.name, name: g.name })),
    { name: 'Smart-Extra', type: 'smart' },
  ];
  fx.policy.workbench.memberships['Smart-Extra'] = { rule: { op: 'and', items: [{ field: 'regionCode', op: 'equals', values: ['HK'] }] } };

  const res = compile({ snapshot: fx.snapshot, template: fx.template, policy: fx.policy });
  assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
  const byName = new Map(res.config['proxy-groups'].map(g => [g.name, g]));
  assert.equal(byName.get('Front Only').type, 'smart');
  assert.equal(byName.get('Front Only').uselightgbm, true);
  assert.equal(byName.get('HK').type, 'smart');
  assert.equal(byName.get('HK').collectdata, false);
  assert.equal(byName.get('Smart-Extra').type, 'smart');
  assert.ok(byName.get('Smart-Extra').proxies.length >= 1);

  // Safety boundary still holds: front-only node NEVER leaks into ordinary smart group,
  // and referencing Front Only group in an ordinary smart group fails closed with E_ROLE_GROUP_MEMBER.
  const badNodePolicy = structuredClone(fx.policy);
  badNodePolicy.groups['Smart-Extra'] = { mode: 'hybrid', match: { anyOf: [] }, include: [fx.nFrontOnly.id], exclude: [] };
  const badNodeRes = compile({ snapshot: fx.snapshot, template: fx.template, policy: badNodePolicy });
  assert.ok(!badNodeRes.config?.['proxy-groups']?.find(g => g.name === 'Smart-Extra')?.proxies?.includes(fx.nFrontOnly.name));

  const badGroupPolicy = structuredClone(fx.policy);
  badGroupPolicy.workbench.memberships['Smart-Extra'] = { fixed: ['Front Only'] };
  const badGroupRes = compile({ snapshot: fx.snapshot, template: fx.template, policy: badGroupPolicy });
  assert.equal(badGroupRes.ok, false);
  assert.ok(badGroupRes.diagnostics.some(d => d.code === 'E_ROLE_GROUP_MEMBER'));

  // Changing a template-origin select group to smart auto-supplies Mihomo health-check url/interval;
  // changing a smart group back to select strips health-check keys cleanly.
  const switchPolicy = structuredClone(fx.policy);
  delete switchPolicy.workbench.memberships['Smart-Extra'];
  switchPolicy.workbench.layout = fx.template['proxy-groups'].map(g => {
    if (g.name === 'Proxy') return { base: 'Proxy', name: 'Proxy', type: 'smart' };
    if (g.name === 'HK') return { base: 'HK', name: 'HK', type: 'select' };
    return { base: g.name, name: g.name };
  });
  const switchRes = compile({ snapshot: fx.snapshot, template: fx.template, policy: switchPolicy });
  assert.equal(switchRes.ok, true, JSON.stringify(switchRes.diagnostics));
  const swByName = new Map(switchRes.config['proxy-groups'].map(g => [g.name, g]));
  assert.equal(swByName.get('Proxy').type, 'smart');
  assert.equal(swByName.get('Proxy').url, 'https://www.gstatic.com/generate_204');
  assert.equal(swByName.get('Proxy').interval, 300);
  assert.equal(swByName.get('HK').type, 'select');
  assert.equal(swByName.get('HK').url, undefined);
  assert.equal(swByName.get('HK').interval, undefined);
  assert.equal(swByName.get('HK').collectdata, undefined);
});

test('ux070: single-file inlineOverlay applies file own content, suppresses routine Bark, and preserves content on upgrade', async () => {
  const fx = await buildFixture();
  fx.template.tun = { enable: true };
  fx.template['proxy-groups'].push({ name: 'Auto-HK', type: 'url-test', url: 'https://cp.cloudflare.com', interval: 300, tolerance: 50 });
  fx.policy.workbench.templateId = await digestIdentity(fx.template);
  fx.policy.workbench.memberships['Auto-HK'] = { rule: { op: 'and', items: [{ field: 'regionCode', op: 'equals', values: ['HK'] }] } };

  const proxiesList = fx.snapshot.nodes.map(n => n.proxy);
  const idsList = fx.snapshot.nodes.map(n => n.id);
  const pathsList = await Promise.all(describePaths(proxiesList, idsList));
  const rawResult = fx.snapshot.nodes.map((n, idx) => ({
    ...n.proxy,
    _subName: n.sourceId,
    _pw: {
      schemaVersion: 1,
      status: n.detection.status,
      provider: 'iplens',
      riskModel: 'iplens-v2',
      checkedAt: '2026-12-24T00:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z',
      path: pathsList[idx].kind,
      pathId: pathsList[idx].id,
      attributes: {
        country: n.attributes.country,
        grade: n.attributes.grade,
        riskScore: n.attributes.riskScore,
        ...(n.attributes.native ? { native: n.attributes.native } : {}),
      },
      declared: { country: n.attributes.country, nodeform: { routeTags: n.attributes.routes ?? [] } },
      display: { regionCode: n.attributes.country, regionOrigin: 'measured-consensus' },
      accepted: true,
    },
  }));

  const inlineYaml = 'redir-port: 7892\ntun: null\nproxyflow-overlay:\n  convert-url-test-to-smart: true\n';
  const files = [
    { name: 'T', content: writeConfig(fx.template) },
    { name: 'P', content: JSON.stringify(fx.policy) },
  ];
  const saved = new Map([['files', files]]);
  const store = { read: key => saved.get(key), write: (val, key) => saved.set(key, val) };
  const barkCalls = [];
  const notifyFetch = async (url, init) => { barkCalls.push(JSON.parse(init.body)); return { ok: true, status: 200 }; };
  const produceArtifact = async ({ type, name }) => {
    if (type === 'collection') return { result: rawResult, raw: { 示例源: ['ok'], Home: ['ok'] } };
    return JSON.stringify([files.find(f => f.name === name).content]);
  };

  const yamlText = await generate({
    args: {
      profileId: fx.policy.profileId,
      collection: 'Col',
      templateFile: 'T',
      policyFile: 'P',
      mode: 'generate',
      inlineOverlay: true,
    },
    fileName: 'Single-OpenClash',
    inlineContent: inlineYaml,
    store,
    produceArtifact,
    notifyConfig: { bark: { url: 'https://api.day.app/demo-token', mode: 'all' } },
    notifyFetch,
  });
  const doc = parse(yamlText);
  assert.equal(doc['redir-port'], 7892);
  assert.equal(doc.tun, undefined);
  assert.equal(doc['proxy-groups'].find(g => g.name === 'Auto-HK').type, 'smart');
  assert.equal(barkCalls.length, 0, 'inlineOverlay secondary output must suppress routine success Bark');

  // Verify upgrade plan ONLY patches `process` and NEVER overwrites `content` of inlineOverlay output
  const coreV1 = '// Proxy Workflow 0.5.0-beta.4 file bundle\n// v1';
  const entryV1 = `// entry v1 ${trimmedSha256Hex(coreV1)}`;
  const coreV2 = '// Proxy Workflow 0.5.1 file bundle\n// v2';
  const entryV2 = `// entry v2 ${trimmedSha256Hex(coreV2)}`;
  const htmlV2 = '<html>v2</html>';
  const hostV2 = `// host v2 ${trimmedSha256Hex(htmlV2)}`;
  const ws = discoverWorkspace({
    files: [
      { name: 'Lab-Core', content: coreV1 },
      { name: 'Lab-Output', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', collection: 'Lab-Col', templateFile: 'Lab-T', policyFile: 'Lab-P', snapshotFile: 'Lab-Snap', mode: 'generate' } } }] },
      { name: 'Lab-Snap', process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', outputFile: 'Lab-Output', mode: 'snapshot' } } }] },
      { name: 'Lab-OpenClash', content: inlineYaml, process: [{ type: 'Script Operator', args: { mode: 'script', content: entryV1, arguments: { bundleFile: 'Lab-Core', profileId: 'lab', collection: 'Lab-Col', templateFile: 'Lab-T', policyFile: 'Lab-P', mode: 'generate', inlineOverlay: true } } }] },
      { name: 'Lab-WB', content: '<html>v1</html>', process: [{ type: 'Script Operator', args: { mode: 'script', content: '// host v1', arguments: { outputFile: 'Lab-Output', snapshotFile: 'Lab-Snap' } } }] },
      { name: 'Lab-T', content: 'mode: rule' },
      { name: 'Lab-P', content: '{}' },
    ],
    collections: [{ name: 'Lab-Col', process: [] }],
    workbenchFile: 'Lab-WB',
  });
  assert.equal(ws.extraOutputs.length, 1);
  assert.equal(ws.extraOutputs[0].inlineOverlay, true);
  const plan = planWorkspaceUpgrade({
    workspace: ws,
    files: { 'policy.js': coreV2, 'entry.js': entryV2, 'editor.html': htmlV2, 'host-editor.js': hostV2, 'proxyflow-pipeline.js': '// p' },
  });
  const step = plan.steps.find(s => s.name === 'Lab-OpenClash');
  assert.ok(step);
  assert.equal(step.payload.content, undefined, 'upgrade MUST NOT touch inlineOverlay file content');
  assert.equal(step.payload.process[0].args.arguments.inlineOverlay, true);
});

test('ux070: substore records sanitized milestone runState.logs and mode=gen-fetch retrieves completed YAML with zero re-run', async () => {
  const fx = await buildFixture();
  const proxiesList = fx.snapshot.nodes.map(n => n.proxy);
  const idsList = fx.snapshot.nodes.map(n => n.id);
  const pathsList = await Promise.all(describePaths(proxiesList, idsList));
  const rawResult = fx.snapshot.nodes.map((n, idx) => ({
    ...n.proxy,
    _subName: n.sourceId,
    _pw: {
      schemaVersion: 1,
      status: n.detection.status,
      provider: 'iplens',
      riskModel: 'iplens-v2',
      checkedAt: '2026-12-24T00:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z',
      path: pathsList[idx].kind,
      pathId: pathsList[idx].id,
      attributes: {
        country: n.attributes.country,
        grade: n.attributes.grade,
        riskScore: n.attributes.riskScore,
        ...(n.attributes.native ? { native: n.attributes.native } : {}),
      },
      declared: { country: n.attributes.country, nodeform: { routeTags: n.attributes.routes ?? [] } },
      display: { regionCode: n.attributes.country, regionOrigin: 'measured-consensus' },
      accepted: true,
    },
  }));

  const reqId = '11111111-2222-4333-8444-555555555555';
  const files = [
    { name: 'T', content: writeConfig(fx.template) },
    { name: 'P', content: JSON.stringify(fx.policy) },
    {
      name: 'Main-Out',
      process: [{
        type: 'Script Operator',
        args: {
          mode: 'script',
          arguments: {
            profileId: fx.policy.profileId,
            collection: 'Col-Logs',
            templateFile: 'T',
            policyFile: 'P',
            snapshotFile: 'Main-Snap',
            mode: 'generate',
          },
        },
      }],
    },
  ];
  const saved = new Map([['files', files]]);
  const store = { read: key => saved.get(key), write: (val, key) => saved.set(key, val) };
  let colCalls = 0;
  const produceArtifact = async ({ type, name }) => {
    if (type === 'collection') {
      colCalls++;
      return { result: rawResult, raw: { 示例源: ['ok'], Home: ['ok'] } };
    }
    return JSON.stringify([files.find(f => f.name === name).content]);
  };

  let origReceipt = '';
  const yaml1 = await generate({
    args: {
      profileId: fx.policy.profileId,
      collection: 'Col-Logs',
      templateFile: 'T',
      policyFile: 'P',
      snapshotFile: 'Main-Snap',
      mode: 'generate',
    },
    fileName: 'Main-Out',
    requestId: reqId,
    store,
    produceArtifact,
    reportSnapshot: r => { origReceipt = r; },
  });
  assert.equal(colCalls, 1);
  assert.ok(origReceipt.startsWith(`advanced:${reqId}:`));

  const rs = globalThis.__pwRunState?.get('Col-Logs');
  assert.equal(rs?.ok, true);
  assert.equal(rs?.requestId, reqId);
  assert.ok(Array.isArray(rs?.logs) && rs.logs.length >= 3);

  // Now fetch via mode='gen-fetch' -> MUST return identical YAML & receipt with ZERO collection re-run!
  let fetchedReceipt = '';
  const yaml2 = await generate({
    args: {
      profileId: fx.policy.profileId,
      collection: 'Col-Logs',
      templateFile: 'T',
      policyFile: 'P',
      snapshotFile: 'Main-Snap',
      mode: 'gen-fetch',
    },
    fileName: 'Main-Out',
    requestId: reqId,
    store,
    produceArtifact,
    reportSnapshot: r => { fetchedReceipt = r; },
  });
  assert.equal(colCalls, 1, 'gen-fetch MUST NOT re-run collection');
  assert.equal(yaml2, yaml1);
  assert.equal(fetchedReceipt, origReceipt);

  // Wrong requestId MUST fail closed
  await assert.rejects(
    () => generate({
      args: {
        profileId: fx.policy.profileId,
        collection: 'Col-Logs',
        templateFile: 'T',
        policyFile: 'P',
        snapshotFile: 'Main-Snap',
        mode: 'gen-fetch',
      },
      fileName: 'Main-Out',
      requestId: '99999999-2222-4333-8444-555555555555',
      store,
      produceArtifact,
    }),
    /E_GEN_FETCH_EXPIRED/,
  );
});

test('ux073: nativeWorkspace uses strict-origin on PATCH/POST (Safari WebKit CORS fix) and classifies HTTP 403 causes safely', async () => {
  const { nativeWorkspace } = await import('../src/editor/substore.mjs');
  const { feedbackText, userFailure } = await import('../src/editor/feedback.mjs');
  const entry = '// mock entry';
  const outRec = {
    name: 'Out-073',
    source: 'local',
    content: '',
    process: [{
      type: 'Script Operator',
      args: {
        mode: 'script',
        content: entry,
        arguments: {
          profileId: 'ux073',
          collection: 'Col-073',
          templateFile: 'Tpl-073',
          policyFile: 'Pol-073',
          snapshotFile: 'Snap-073',
        },
      },
    }],
  };
  const snapRec = {
    name: 'Snap-073',
    source: 'local',
    content: '',
    process: [{
      type: 'Script Operator',
      args: { mode: 'script', content: entry, arguments: { mode: 'snapshot', profileId: 'ux073', bundleFile: 'Out-073', outputFile: 'Out-073' } },
    }],
  };
  const polRec = { name: 'Pol-073', source: 'local', content: '{"version":2}', process: [] };
  const tplRec = { name: 'Tpl-073', source: 'local', content: 'mode: rule\n', process: [] };

  const calls = [];
  let next403 = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method || 'GET').toUpperCase();
    calls.push({ path: u.pathname, method, referrerPolicy: init.referrerPolicy });
    if ((method === 'PATCH' || method === 'POST') && next403) {
      const cfg = next403;
      next403 = null;
      return new Response(cfg.body, { status: 403, headers: cfg.headers || {} });
    }
    if (u.pathname.endsWith('/api/wholeFile/Out-073')) return new Response(JSON.stringify({ data: outRec }), { status: 200 });
    if (u.pathname.endsWith('/api/wholeFile/Snap-073')) return new Response(JSON.stringify({ data: snapRec }), { status: 200 });
    if (u.pathname.endsWith('/api/wholeFile/Pol-073')) return new Response(JSON.stringify({ data: polRec }), { status: 200 });
    if (u.pathname.endsWith('/api/wholeFile/Tpl-073')) return new Response(JSON.stringify({ data: tplRec }), { status: 200 });
    if (u.pathname.endsWith('/api/file/Snap-073')) return new Response(JSON.stringify({ code: 'E_NO_SNAPSHOT' }), { status: 200 });
    if (u.pathname.endsWith('/api/files') && method === 'GET') {
      return new Response(JSON.stringify({ data: [outRec, snapRec, polRec, tplRec] }), { status: 200 });
    }
    if (u.pathname.endsWith('/api/file/Pol-073') && method === 'PATCH') {
      const parsed = JSON.parse(String(init.body || '{}'));
      polRec.content = parsed.content;
      return new Response(JSON.stringify({ data: polRec }), { status: 200 });
    }
    if (u.pathname.endsWith('/api/files') && method === 'POST') {
      const rec = JSON.parse(String(init.body || '{}'));
      return new Response(JSON.stringify({ data: rec }), { status: 201 });
    }
    if (u.pathname.endsWith('/api/wholeFile/Out-073-Nodes')) {
      return new Response(JSON.stringify({ data: { name: 'Out-073-Nodes', source: 'local', content: 'provider', process: [] } }), { status: 200 });
    }
    return new Response('Not found', { status: 404 });
  };

  try {
    const ws = nativeWorkspace(new URL('https://substore.example.invalid/secret/api/file/WB-073'), {
      outputFile: 'Out-073',
      snapshotFile: 'Snap-073',
    }, entry);
    const loaded = await ws.load();
    assert.ok(calls.filter(c => c.method === 'GET').every(c => c.referrerPolicy === 'no-referrer'), 'plain GET must keep no-referrer');

    await ws.save(loaded.active, loaded.policyFile, loaded.templateFile.content, '{"version":2,"ok":true}');
    const patchCall = calls.find(c => c.method === 'PATCH');
    assert.equal(patchCall?.referrerPolicy, 'strict-origin', 'PATCH must use strict-origin so Safari/WebKit sends real Origin instead of Origin: null');

    await ws.createProviderOutput(loaded.active, { name: 'Out-073-Nodes', sort: 'grade' });
    const postCall = calls.find(c => c.method === 'POST');
    assert.equal(postCall?.referrerPolicy, 'strict-origin', 'POST must use strict-origin so Safari/WebKit sends real Origin instead of Origin: null');

    // Classify Sub-Store CORS 403 explicitly without echoing raw text
    next403 = { body: 'CORS origin not allowed' };
    await assert.rejects(
      () => ws.save(loaded.active, { ...loaded.policyFile, content: '{"version":2,"ok":true}' }, loaded.templateFile.content, '{"version":2,"step":2}'),
      err => {
        assert.equal(err.message, 'E_ONLINE_HTTP_403');
        assert.equal(err.detail, 'substore-cors-origin');
        const fb = userFailure(err);
        assert.match(feedbackText(fb), /SUB_STORE_CORS_ALLOWED_ORIGINS/);
        return true;
      },
    );

    // Classify Cloudflare WAF 403 explicitly without echoing raw HTML
    next403 = { body: '<html>Attention Required! | Cloudflare</html>', headers: { 'cf-mitigated': 'challenge' } };
    await assert.rejects(
      () => ws.createProviderOutput(loaded.active, { name: 'Out-073-Nodes2', sort: 'grade' }),
      err => {
        assert.equal(err.message, 'E_ONLINE_HTTP_403');
        assert.equal(err.detail, 'cloudflare-waf');
        const fb = userFailure(err);
        assert.match(feedbackText(fb), /Cloudflare WAF/);
        return true;
      },
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('ux074: unified naming collision defense — [前]/[链] source aliases stay orthogonal, literal 【链】/【前】 neutralized, dedup stays before tail tag, and provider template audits semantic overlaps', async () => {
  const fx = await buildFixture();
  // Normal node whose source alias is literally "[前]" AND another normal node manually renamed with literal "【链】"
  fx.nClean.name = '🟢🇭🇰 HK-01 [前]';
  fx.nClean.proxy.name = '🟢🇭🇰 HK-01 [前]';
  fx.policy.workbench.names = { [fx.nMod.id]: '美国主力 【链】' };
  // Also make a chain line's user-defined name contain literal "【前】" to verify neutralization + tail tag
  fx.policy.workbench.derived['i1-via-node'].name = 'US-Home-Fixed 【前】';
  // Also configure semantic overlaps: plain sourceAliases='HK' (collides with HK region regex) & manualMappings key='US'
  fx.policy.workbench.engine = {
    enableNodeForm: true,
    nodeform: {
      gradeDot: true,
      showSource: true,
      sourceStyle: 'plain',
      sourceAliases: { 'sub-a': 'HK', 'sub-b': '前' },
      manualMappings: [{ key: 'US', keywords: '美西专线' }],
    },
  };

  const prov = compileProvider({ snapshot: fx.snapshot, template: fx.template, policy: fx.policy });
  assert.equal(prov.ok, true, JSON.stringify(prov.diagnostics));

  const names = prov.proxies.map(p => p.name);
  const chainRe = new RegExp('【链】$');
  const frontRe = new RegExp('【前】$');
  const eitherRe = new RegExp('【(?:链|前)】$');

  // 1. Normal node with source alias "[前]" is NOT treated as front/chain and NOT matched by 【前】$ / 【链】$
  assert.ok(names.includes('🟢🇭🇰 HK-01 [前]'), 'ASCII [前] source alias stays verbatim on normal node');
  assert.equal(eitherRe.test('🟢🇭🇰 HK-01 [前]'), false, '[前] must NEVER collide with 【(?:链|前)】$');

  // 2. Normal node manually renamed with literal "【链】" is neutralized to "(链)" and NEVER matched by 【链】$
  assert.ok(names.includes('美国主力 (链)'), `expected neutralized normal node, got: ${JSON.stringify(names)}`);
  assert.equal(chainRe.test('美国主力 (链)'), false);

  // 3. Only real chain lines match 【链】$ (with any accidental 【前】 neutralized to (前)) and only real front-only nodes match 【前】$
  const chainMatched = names.filter(n => chainRe.test(n));
  const frontMatched = names.filter(n => frontRe.test(n));
  assert.deepEqual(chainMatched, ['US-Home-Fixed (前) 【链】', '🇺🇸 US-Home-Group 【链】']);
  assert.deepEqual(frontMatched, ['🔵🇭🇰 HK-Entry 【前】']);

  // 4. Provider template audits semantic overlap (source alias 'HK' in HK group, keyword tag 'US' in US group, manual rename notice)
  const built = buildProviderTemplate({ template: fx.template, policy: fx.policy });
  assert.ok(built.downgrades.some(d => d.group === 'HK' && d.reason.includes('来源简称「HK」')));
  assert.ok(built.downgrades.some(d => d.group === 'US' && d.reason.includes('自定义标签「US」')));
  assert.ok(built.downgrades.some(d => d.group === '全局命名' && d.reason.includes('1 个单节点手工改名')));
  assert.match(built.yaml, /来源简称「HK」/);
});

test('provider shells reject empty matches including front and chain groups, and keep unconfigured blank groups REJECT-only', async () => {
  const fx = await buildFixture();
  fx.policy.groups.HK.emptyAction = 'fail';
  fx.template['proxy-groups'].push(
    { name: 'Mine', type: 'select' },
    { name: 'KR Auto', type: 'url-test', url: 'https://www.gstatic.com/generate_204', interval: 300 },
  );
  fx.policy.workbench.templateId = await digestIdentity(fx.template);
  const built = buildProviderTemplate(fx);
  const groups = built.config['proxy-groups'];
  for (const name of ['HK', 'US', 'Front Only', 'Chain']) {
    assert.equal(groups.find(g => g.name === name)['empty-fallback'], 'REJECT');
  }
  assert.ok(built.downgrades.some(d => d.group === 'HK' && d.reason.includes('REJECT')));
  assert.equal(groups.find(g => g.name === 'Proxy')['empty-fallback'], undefined);
  for (const blankName of ['Mine', 'KR Auto']) {
    const blankGroup = groups.find(g => g.name === blankName);
    assert.deepEqual(blankGroup.proxies, ['REJECT'], `${blankName} must stay REJECT-only instead of pulling all provider nodes`);
    assert.equal(blankGroup.use, undefined);
    assert.equal(blankGroup.filter, undefined);
    assert.equal(blankGroup['empty-fallback'], undefined);
  }
});

test('overlay validates runtime values, keeps routing under main policy and preserves user authentication', () => {
  for (const yaml of ['port: -1', 'mixed-port: invalid', 'tproxy-port: 65536', 'allow-lan: 1', 'dns: []',
    'tun: {enable: wrong}', 'mode: direct', 'mode: global', 'mode: [rule]', 'mode: null']) {
    assert.equal(validatePlatformOverlay(yaml).ok, false, yaml);
  }
  const base = { mode: 'rule', secret: 'local', authentication: ['test:user'] };
  const delta = extractPlatformOverlay(base, { 'mixed-port': 7890, mode: 'direct' });
  assert.deepEqual(applyPlatformOverlay(base, delta.overlay), { ...base, 'mixed-port': 7890 });
  assert.ok(delta.summary.ignoredKeys.some(x => x.key === 'mode'));
  assert.equal(parsePlatformOverlay('secret: own').secret, 'own');
});


test('OpenClash managed output removes runtime options and retains routing dependencies', () => {
  const base = {
    mode: 'rule', dns: { enable: true }, tun: { enable: true }, 'mixed-port': 7890,
    secret: 'fixture', authentication: ['user:fixture'], 'custom-runtime-field': true,
    proxies: [{ name: 'Demo' }], 'proxy-groups': [{ name: 'Auto', type: 'url-test', tolerance: 50, proxies: ['Demo'] }],
    'rule-providers': { Local: { type: 'inline', payload: ['DOMAIN,example.invalid'] } },
    rules: ['RULE-SET,Local,Auto', 'MATCH,Auto'],
  };
  const overlay = openClashOverlay(true);
  const output = applyPlatformOverlay(base, JSON.stringify(overlay));
  assert.deepEqual(Object.keys(output), ['mode', 'proxies', 'proxy-groups', 'rule-providers', 'rules']);
  assert.deepEqual(output.rules, base.rules);
  assert.equal(output['proxy-groups'][0].type, 'smart');
  assert.deepEqual(output['proxy-groups'][0].proxies, ['Demo']);
  assert.equal(base.dns.enable, true);
  assert.throws(() => applyPlatformOverlay({ ...base, listeners: [{ name: 'Inbound' }] }, overlay), /E_OVERLAY_OPENCLASH_DEPENDENCY/);
  assert.equal(validatePlatformOverlay({ ...overlay, dns: {} }).ok, false);
});

test('reference import reads group metadata through ordinary anchors without expanding the members', () => {
  const ref = [
    'x-members: &members [A, B, C]',
    'x-smart: &smart { type: smart, uselightgbm: true, proxies: *members }',
    'proxy-groups:',
    ...Array.from({ length: 70 }, (_, i) => `  - { name: Group${i}, <<: *smart }`),
    'rules: [MATCH,REJECT]',
  ].join('\n');
  const result = extractPlatformOverlay({ dns: { enable: true }, 'proxy-groups': [{ name: 'Group0', type: 'url-test' }] }, ref);
  assert.equal(result.summary.noRuntimeFields, true);
  assert.equal(result.summary.smartConverted, true);
  assert.deepEqual(result.summary.removedKeys, []);
  assert.doesNotMatch(result.yaml, /x-members|proxies:|rules:/);
});

test('Smart import converts only matching url-test groups and retains legacy explicit global conversion', () => {
  const base = { 'proxy-groups': ['HK', 'JP', 'KR'].map(name => ({ name, type: 'url-test', tolerance: 30 })) };
  const ref = structuredClone(base);
  ref['proxy-groups'].unshift({ name: 'Unrelated', type: 'smart', collectdata: true });
  assert.equal(extractPlatformOverlay(base, ref).summary.smartConverted, false);
  ref['proxy-groups'][1].type = 'smart';
  const { yaml, summary } = extractPlatformOverlay(base, ref);
  assert.equal(summary.smartConvertedCount, 1);
  const applied = applyPlatformOverlay(base, yaml);
  assert.deepEqual(applied['proxy-groups'], [{ name: 'HK', type: 'smart' }, ...base['proxy-groups'].slice(1)]);
  assert.equal(applied['proxyflow-overlay'], undefined);
  // Even when every original group matches, future groups must keep their own type.
  const initial = { 'proxy-groups': base['proxy-groups'].slice(0, 1) };
  const imported = extractPlatformOverlay(initial, ref);
  assert.deepEqual(applyPlatformOverlay(base, imported.yaml), applied);
  for (const names of [[], ['HK', 'HK'], [''], [true], 'HK']) {
    assert.throws(() => parsePlatformOverlay({ 'proxyflow-overlay': {
      'convert-url-test-to-smart': true, 'smart-groups': names,
    } }), /E_OVERLAY_FORMAT/);
  }
  const all = applyPlatformOverlay(base, { 'proxyflow-overlay': { 'convert-url-test-to-smart': true } });
  assert.ok(all['proxy-groups'].every(g => g.type === 'smart'));
});
