import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyNotice, isNotice } from '../src/quality.mjs';
import { createSnapshot } from '../src/substore.mjs';
import { combinedRiskDefaults, parseIPLensConfig } from '../src/iplens/schema.mjs';
import { nodeSortKey, sortNodesForList } from '../src/editor/project.mjs';
import { ensureUnifiedDraft, filterChoicesByQuery, filterTree, inlineFilterHTML, openFilter } from '../src/editor/filter.mjs';
import { nativeWorkspace } from '../src/editor/substore.mjs';
import { runSubStorePipeline } from '../src/pipeline/substore-entry.mjs';

test('Generic subscription notice classifier catches diverse CN/EN notices without false positives on real proxy nodes', () => {
  const notices = [
    ['剩余流量：120.5 GB', 'quota'],
    ['📡 剩余流量: 28.4 GiB', 'quota'],
    ['流量剩余 1024 MB', 'quota'],
    ['流量已用完', 'quota'],
    ['🚫 流量已耗尽，请续费', 'quota'],
    ['距离下次重置剩余：12 天', 'quota'],
    ['⏳ 距离下次重置剩余2天', 'quota'],
    ['📅 套餐到期：2026-12-31', 'quota'],
    ['订阅到期时间: 2027/01/15 12:00', 'quota'],
    ['套餐已过期', 'quota'],
    ['Expire: 2026-12-31', 'quota'],
    ['Traffic Left: 45.2 GB', 'quota'],
    ['Remaining: 120 GB', 'quota'],
    ['Out of Traffic', 'quota'],
    ['Subscription Expired', 'quota'],
    ['Reset in 15 days', 'quota'],
    ['账号: demo_user', 'quota'],
    ['余额：12.50', 'quota'],
    ['⚠️ 官网：https://example.org', 'contact'],
    ['🌐 最新官网 example.net', 'contact'],
    ['永久地址请收藏', 'contact'],
    ['官网地址请收藏', 'contact'],
    ['✈️ Telegram 频道 @demo_channel', 'contact'],
    ['💬 官方售后群 t.me/demo_group', 'contact'],
    ['联系客服 support@example.com', 'contact'],
    ['Official Website: example.org', 'contact'],
    ['【公告】节点维护通知', 'advisory'],
    ['📢 公告：请及时更新订阅', 'advisory'],
    ['💡 节点异常请更新订阅', 'advisory'],
    ['Please update your subscription', 'advisory'],
    ['禁止BT下载与共享账号', 'advisory'],
    ['严禁回国使用', 'advisory'],
    ['No BT / Torrent', 'advisory'],
    ['失联请访问发布页', 'contact'],
    ['更新时间：2026-12-22 10:00', 'advisory'],
    ['Notice: scheduled maintenance', 'advisory'],
  ];
  for (const [text, expectedCategory] of notices) {
    const res = classifyNotice(text);
    assert.ok(res, `expected notice for: ${text}`);
    assert.equal(res.category, expectedCategory, `wrong category for: ${text}`);
    assert.equal(isNotice(text), true);
  }

  const realNodes = [
    '🇭🇰 HK 移动v6 率-15日重置 IPv6 1.5x',
    '🇭🇰 HK K CDN 防失联 0.8x',
    '⛅US-美国LA-[CMI][轻量]-1x',
    '日本官网专线',
    '🇺🇸 US 无限流量 0.5x',
    '德国 距离下次重置剩余 2 天',
    '🇸🇬 SG 备用线路 2x',
    '🇯🇵 JP 节点更新 1x',
    '家宽落地',
    '上海中转 01',
    'DMIT PRO 拼车节点',
    'node1.example.com',
    'HK 01',
    'TW-台北-原生IP',
    '🇺🇸 US Residential 1x',
    '英国 伦敦 BGP 0.5x',
  ];
  for (const text of realNodes) {
    assert.equal(classifyNotice(text), null, `false positive notice on real node: ${text}`);
    assert.equal(isNotice(text), false);
  }
});

test('Auto-exclude excludes only subscription notices; failed/autoDead probes stay in node pool', async () => {
  const now = new Date().toISOString();
  const proxies = [
    {
      type: 'vless', server: '198.51.100.10', port: 443, uuid: '11111111-1111-1111-1111-111111111111',
      name: '🇭🇰 HK 三网各自优化', _subName: 'SubA',
      _pw: { schemaVersion: 1, provider: 'iplens', status: 'failed', autoDead: true, accepted: true, checkedAt: now, expiresAt: new Date(Date.now() + 600000).toISOString() },
    },
    {
      type: 'vless', server: '198.51.100.11', port: 443, uuid: '22222222-2222-2222-2222-222222222222',
      name: '📡 剩余流量：98.5 GB', _subName: 'SubA',
      _pw: { schemaVersion: 1, status: 'unknown', accepted: true },
    },
  ];
  const snapshot = await createSnapshot({
    data: { result: proxies, raw: { SubA: ['proxies: []'] } },
    profileId: 'demo',
    admission: 'upstream',
    capturedAt: now,
  });
  assert.equal(snapshot.nodes[0].autoReason, undefined);
  assert.equal(snapshot.nodes[0].detection.status, 'failed');
  assert.equal(snapshot.nodes[0].eligibility.accepted, true);
  assert.equal(snapshot.nodes[1].autoReason, 'notice');

  const combined = parseIPLensConfig(combinedRiskDefaults({}));
  assert.equal(combined.riskPolicyMode, 'tag-only');
  assert.equal(combined.filterDead, false);
  assert.equal(combined.deadRecheck, false);
  const explicit = parseIPLensConfig(combinedRiskDefaults({ filterDead: true, deadRecheck: true }));
  assert.equal(explicit.filterDead, true);
  assert.equal(explicit.deadRecheck, true);
});

test('Node list sorting strips visual prefixes, groups countries naturally, and sorts Chinese by pinyin', () => {
  assert.equal(nodeSortKey('🟢 🇭🇰 HK 01'), 'HK 01');
  assert.equal(nodeSortKey('🔵 🇺🇸 US LA 1x'), 'US LA 1x');
  assert.equal(nodeSortKey('⛅JP-日本 02'), 'JP-日本 02');
  assert.equal(nodeSortKey('家宽落地'), '家宽落地');

  const nodes = [
    { key: '1', name: '🔵 🇺🇸 US 02', sourceId: 'B', attributes: { grade: 'moderate', riskScore: 45 } },
    { key: '2', name: '🟢 🇭🇰 HK 10', sourceId: 'A', attributes: { grade: 'clean', riskScore: 8 } },
    { key: '3', name: '🟠 🇭🇰 HK 2', sourceId: 'B', attributes: { grade: 'elevated', riskScore: 68 } },
    { key: '4', name: '上海中转', sourceId: 'A', attributes: { grade: 'clean', riskScore: 5 } },
    { key: '5', name: '北京入口', sourceId: 'C', attributes: { grade: 'unknown' } },
    { key: '6', name: '🟢 🇦🇺 AU 01', sourceId: 'C', attributes: { grade: 'clean', riskScore: 10 } },
  ];

  const byAlpha = sortNodesForList(nodes, 'alpha').map(n => n.key);
  // A: AU 01 (6), B: 北京入口 (5), H: HK 2 (3) < HK 10 (2), S: 上海中转 (4), U: US 02 (1)
  assert.deepEqual(byAlpha, ['6', '5', '3', '2', '4', '1']);

  const exempt = { key: '7', name: 'A', detection: { status: 'exempt' }, attributes: { grade: 'clean', riskScore: 0 } };
  const byGrade = sortNodesForList([exempt, ...nodes], 'grade').map(n => n.key);
  assert.deepEqual(byGrade, ['4', '2', '6', '1', '3', '5', '7']);

  const v3 = nodes.map(n => ({ ...n, attributes: { ...n.attributes, riskModel: 'iplens.v3' } }));
  assert.deepEqual(sortNodesForList(v3, 'grade').map(n => n.key), ['6', '2', '4', '1', '3', '5']);

  const bySource = sortNodesForList(nodes, 'source').map(n => n.key);
  assert.deepEqual(bySource, ['2', '4', '3', '1', '6', '5']);

  const byOrig = sortNodesForList(nodes, 'original').map(n => n.key);
  assert.deepEqual(byOrig, ['1', '2', '3', '4', '5', '6']);
});

test('Unified filter builder removes basic/advanced split and supports single-box searchable region combobox', () => {
  const rule = {
    op: 'and',
    items: [
      { field: 'regionCode', op: 'equals', values: ['HK'] },
      { field: 'name', op: 'contains', values: ['IPLC'] },
    ],
  };
  const draft = ensureUnifiedDraft(openFilter(rule, 'HK', false, null));
  assert.deepEqual(filterTree(draft), rule);

  const html = inlineFilterHTML({
    scope: 'group:HK',
    draft,
    sources: [['SubA', 'SubA']],
    choicesFor: [{ attributes: { regionCode: 'HK' }, sourceId: 'SubA' }],
    rows: [{ name: '🇭🇰 HK IPLC 01', source: 'SubA', reason: '' }],
    isGroup: true,
  });
  assert.ok(!html.includes('已使用进阶筛选'), 'must not lock user out behind collapsed advanced summary');
  assert.ok(!html.includes('data-choice-search'), 'must not render separate search box alongside native select');
  assert.ok(html.includes('data-combo-input="group:HK:0"'), 'must render unified single-box combobox');
  assert.ok(html.includes('data-act="f-quick-add"'), 'must render quick-add condition pills');

  const regionChoices = [
    ['HK', '🇭🇰 中国香港 · HK', 12],
    ['JP', '🇯🇵 日本 · JP', 8],
    ['US', '🇺🇸 美国 · US', 10],
  ];
  assert.deepEqual(filterChoicesByQuery(regionChoices, 'regionCode', 'xianggang').map(x => x[0]), ['HK']);
  assert.deepEqual(filterChoicesByQuery(regionChoices, 'regionCode', 'riben').map(x => x[0]), ['JP']);
  assert.deepEqual(filterChoicesByQuery(regionChoices, 'regionCode', '美国').map(x => x[0]), ['US']);
  assert.deepEqual(filterChoicesByQuery(regionChoices, 'regionCode', 'us').map(x => x[0]), ['US']);
});

test('Online workspace treats Cloudflare 524/522/520 alongside 502/503/504 as interrupted processing', async () => {
  const entry = 'entry-source';
  const baseFile = {
    name: 'out', source: 'local', content: '',
    process: [{ type: 'Script Operator', args: { mode: 'script', content: entry, arguments: {
      profileId: 'demo', policyFile: 'pol', templateFile: 'tpl', collection: 'col', snapshotFile: 'snap',
    } } }],
  };
  const polFile = { name: 'pol', source: 'local', content: '{"revision":1}', process: [] };
  const tplFile = { name: 'tpl', source: 'local', content: 'mode: rule\n', process: [] };

  const origFetch = globalThis.fetch;
  try {
    for (const status of [524, 522, 520, 504, 500]) {
      globalThis.fetch = async url => {
        const href = String(url);
        if (href.includes('/wholeFile/out')) return new Response(JSON.stringify({ data: baseFile }), { status: 200 });
        if (href.includes('/wholeFile/pol')) return new Response(JSON.stringify({ data: polFile }), { status: 200 });
        if (href.includes('/wholeFile/tpl')) return new Response(JSON.stringify({ data: tplFile }), { status: 200 });
        if (href.includes('/file/out')) return new Response('gateway timeout', { status });
        return new Response('{}', { status: 404 });
      };
      const ws = nativeWorkspace(
        { protocol: 'https:', hostname: 'example.com', origin: 'https://example.com', pathname: '/api/file/wb', search: '', hash: '' },
        { outputFile: 'out', snapshotFile: 'snap' },
        entry,
      );
      const active = {
        outputFile: 'out', bundleFile: 'out', snapshotFile: 'snap',
        profileId: 'demo', policyFile: 'pol', templateFile: 'tpl', collection: 'col', admission: 'upstream', output: baseFile,
      };
      const expected = status === 500 ? 'E_ONLINE_HTTP_500' : 'E_ONLINE_PROCESSING_INTERRUPTED';
      await assert.rejects(() => ws.generate(active, polFile, tplFile.content), { message: expected }, `generate HTTP ${status}`);
      await assert.rejects(() => ws.inspect(active, polFile, tplFile.content), { message: expected }, `inspect HTTP ${status}`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Sub-Store pipeline single-flight coalesces concurrent identical runs and returns isolated clones', async () => {
  let activeCalls = 0;
  let totalPolicyReads = 0;
  const proxies = [
    { type: 'socks5', server: '192.0.2.99', port: 1080, name: '日本 01', _subName: 'S1', _subDisplayName: '私人【免测】' },
  ];
  const produceArtifact = async ({ name }) => {
    totalPolicyReads++;
    assert.equal(name, 'Demo-Policy');
    return JSON.stringify([JSON.stringify({
      schemaVersion: 2,
      workbench: { engine: { enableNodeForm: true, enableIPLens: true, nodeform: { preset: 'numbered' } } },
    })]);
  };
  const slowProduce = async arr => {
    activeCalls++;
    await new Promise(r => setTimeout(r, 40));
    return arr;
  };
  const logs = [];
  const runtime = {
    args: { policyFile: 'Demo-Policy' },
    produceArtifact,
    produce: slowProduce,
    $: { info: msg => logs.push(msg) },
  };
  const [r1, r2] = await Promise.all([
    runSubStorePipeline(proxies, runtime),
    runSubStorePipeline(proxies, runtime),
  ]);
  assert.equal(totalPolicyReads, 2);
  assert.equal(r1.length, 1);
  assert.equal(r2.length, 1);
  assert.notEqual(r1[0], r2[0], 'shared result must be deep-cloned per caller');
  assert.equal(r1[0].name, r2[0].name);
  assert.ok(logs.some(l => l.includes('[ProxyFlow] START')), 'should emit structured [ProxyFlow] START log');
  assert.ok(logs.some(l => l.includes('[ProxyFlow] DONE')), 'should emit structured [ProxyFlow] DONE log');
  assert.ok(logs.some(l => l.includes('复用在途结果')), 'should log single-flight coalescing');

  // After completion, a subsequent sequential run executes fresh
  const before = activeCalls;
  const r3 = await runSubStorePipeline(proxies, runtime);
  assert.equal(r3.length, 1);
  assert.ok(activeCalls > before, 'lock must be released after completion');
});

test('saveApiSecrets prepends Quick Setting Operator when absent so Sub-Store frontend edits never wipe Script Operator', async () => {
  const entry = 'entry-source';
  const outFile = {
    name: 'out', source: 'local', content: '',
    process: [{ type: 'Script Operator', args: { mode: 'script', content: entry, arguments: {
      profileId: 'demo', policyFile: 'pol', templateFile: 'tpl', collection: 'col', snapshotFile: 'snap',
    } } }],
  };
  let colProcess = [{
    type: 'Script Operator',
    args: { mode: 'script', content: '// ProxyFlow Unified Pipeline v0.5.0-beta.4\n// proxyflow-secrets-aes-gcm-v1\n', arguments: { policyFile: 'pol' } },
  }];
  let savedSecrets = null;
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init = {}) => {
      const href = String(url);
      if (href.includes('/wholeFile/out')) return new Response(JSON.stringify({ data: outFile }), { status: 200 });
      if (href.includes('/collection/col') && (!init.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ data: { name: 'col', process: colProcess } }), { status: 200 });
      }
      if (href.includes('/collection/col') && init.method === 'PATCH') {
        colProcess = JSON.parse(init.body).process;
        return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
      }
      if (href.includes('/wholeFile/Demo-Secrets')) {
        if (!savedSecrets) return new Response(JSON.stringify({ error: { code: 'FILE_NOT_FOUND', details: 404 } }), { status: 500 });
        return new Response(JSON.stringify({ data: { name: 'Demo-Secrets', source: 'local', content: savedSecrets, process: [] } }), { status: 200 });
      }
      if (href.endsWith('/api/files') && init.method === 'POST') {
        savedSecrets = JSON.parse(init.body).content;
        return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
      }
      if (href.includes('pwEngine=binding')) {
        return new Response(JSON.stringify({
          collection: 'col', configFile: '', hasEngineOperator: true, usesPolicyEngine: true,
          hasSecretsFile: true, secretsFileBound: true, configuredApiCount: 1, configuredApis: ['abuseipdb'], incompleteApis: {},
        }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };
    const ws = nativeWorkspace(
      { protocol: 'https:', hostname: 'example.com', origin: 'https://example.com', pathname: '/api/file/wb', search: '', hash: '' },
      { outputFile: 'out', snapshotFile: 'snap', engineBinding: true },
      entry,
    );
    const active = {
      outputFile: 'out', bundleFile: 'out', snapshotFile: 'snap',
      profileId: 'demo', policyFile: 'pol', templateFile: 'tpl', collection: 'col', admission: 'upstream', output: outFile,
    };
    await ws.saveApiSecrets(active, { patchProviders: { abuseipdb: { api_key: 'demo-key-123' } }, targetFileName: 'Demo-Secrets' });
    assert.equal(colProcess.length, 2);
    assert.equal(colProcess[0].type, 'Quick Setting Operator');
    assert.equal(colProcess[1].type, 'Script Operator');
    assert.equal(colProcess[1].args.arguments.secretsFile, 'Demo-Secrets');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('NodeForm preserves subscription notices instead of renaming them to Unknown', async () => {
  const { runNodeForm } = await import('../src/nodeform/engine.mjs');
  const proxies = [
    { name: '剩余流量：450 GB', type: 'vless', server: '198.51.100.1', port: 443, uuid: 'u1', _subName: 'SubA' },
    { name: '套餐到期：2027-01-01', type: 'vless', server: '198.51.100.1', port: 443, uuid: 'u1', _subName: 'SubA' },
    { name: '官网：https://example.invalid', type: 'vless', server: '198.51.100.1', port: 443, uuid: 'u1', _subName: 'SubA' },
    { name: '香港 01', type: 'vless', server: '198.51.100.2', port: 443, uuid: 'u2', _subName: 'SubA' },
    { name: '日本 02', type: 'vless', server: '198.51.100.3', port: 443, uuid: 'u3', _subName: 'SubA' },
  ];
  const res = await runNodeForm(proxies, { args: { preset: 'modern' } });
  assert.equal(res.proxies[0].name, '剩余流量：450 GB');
  assert.equal(res.proxies[1].name, '套餐到期：2027-01-01');
  assert.equal(res.proxies[2].name, '官网：https://example.invalid');
  assert.doesNotMatch(res.proxies[0].name, /Unknown/);
  assert.match(res.proxies[3].name, /HK/);
  assert.match(res.proxies[4].name, /JP/);
});

test('VT/OTX threat signal sources survive snapshot qualityProfile projection', async () => {
  const { evaluateProfileVerdict } = await import('../src/iplens/policy.mjs');
  const { parseIPLensConfig } = await import('../src/iplens/schema.mjs');
  const { readQuality } = await import('../src/quality.mjs');
  const agg = {
    aggregation: {
      decision: {
        facts: {},
        types: {},
        factors: {},
        scores: {},
        indicators: {
          'virustotal_api.malicious_engine_hit': [{ value: 3 }],
          'otx_api.pulse_hit': [{ value: 3 }],
        },
      },
    },
    evidence: [],
    status: { channelStates: { virustotal_api: 'parsed', otx_api: 'parsed' } },
  };
  const verdict = evaluateProfileVerdict(agg, parseIPLensConfig({}));
  const threatSig = verdict.profile.signals.hardMalicious.find(s => s.category === 'threat');
  assert.deepEqual(threatSig.sources, ['VT', 'OTX']);

  const nowMs = Date.parse('2026-12-22T09:00:00Z');
  const projected = readQuality({
    _pw: {
      schemaVersion: 1,
      status: 'ok',
      provider: 'iplens',
      path: 'direct',
      pathId: 'a'.repeat(64),
      checkedAt: '2026-12-22T08:00:00Z',
      expiresAt: '2026-12-23T08:00:00Z',
      attributes: {},
      iplens: { profile: verdict.profile },
    },
  }, nowMs);
  const projectedThreat = projected.attributes.qualityProfile.signals.find(s => s.category === 'threat');
  assert.deepEqual(projectedThreat.sources, ['VT', 'OTX']);
});

test('Global filter allowlist (workbench.globalAllow) admits allowlisted nodes while guarding upstream/notice boundaries', async () => {
  const { compile, policyDiagnostics } = await import('../src/compile.mjs');
  const { parseTemplate } = await import('../src/data.mjs');
  const { evaluateObservations } = await import('../src/resources.mjs');
  const { workbenchRule } = await import('../src/workbench.mjs');

  const tpl = parseTemplate(`
proxies: []
proxy-groups:
  - name: Proxy
    type: select
    proxies: [DIRECT]
rules:
  - MATCH,Proxy
`);
  const idClean = 'n1-' + '1'.repeat(64);
  const idElev = 'n1-' + '2'.repeat(64);
  const idRej = 'n1-' + '3'.repeat(64);
  const idNotice = 'n1-' + '4'.repeat(64);
  const snapshot = {
    schemaVersion: 1, kind: 'production', identityVersion: 'native-sha256-v1',
    profileId: 'allow-test', admission: 'upstream', capturedAt: '2026-12-22T09:00:00Z',
    completeness: 'complete',
    nodes: [
      { id: idClean, name: 'HK Clean', protocol: 'vless', sourceId: 'SubA', eligibility: { accepted: true }, detection: { status: 'ok' }, attributes: { grade: 'clean', riskScore: 8 }, proxy: { name: 'HK Clean', type: 'vless', server: '198.51.100.1', port: 443, uuid: 'u1' } },
      { id: idElev, name: 'US Elevated', protocol: 'vless', sourceId: 'SubA', eligibility: { accepted: true }, detection: { status: 'ok' }, attributes: { grade: 'elevated', riskScore: 66 }, proxy: { name: 'US Elevated', type: 'vless', server: '198.51.100.2', port: 443, uuid: 'u2' } },
      { id: idRej, name: 'Bad Upstream', protocol: 'vless', sourceId: 'SubA', eligibility: { accepted: false }, detection: { status: 'ok' }, attributes: { grade: 'clean', riskScore: 5 }, proxy: { name: 'Bad Upstream', type: 'vless', server: '198.51.100.3', port: 443, uuid: 'u3' } },
      { id: idNotice, name: '套餐到期：2027-01-01', protocol: 'vless', sourceId: 'SubA', autoReason: 'notice', eligibility: { accepted: true }, detection: { status: 'unknown' }, attributes: {}, proxy: { name: '套餐到期：2027-01-01', type: 'vless', server: '198.51.100.4', port: 443, uuid: 'u4' } },
      // Merged notice sharing physical connection with idClean
      { id: idClean, name: '官网：https://example.invalid', protocol: 'vless', sourceId: 'SubA', autoReason: 'notice', eligibility: { accepted: true }, detection: { status: 'unknown' }, attributes: {}, proxy: { name: '官网：https://example.invalid', type: 'vless', server: '198.51.100.1', port: 443, uuid: 'u1' } },
    ],
  };
  const globalRule = {
    op: 'and',
    items: [{ op: 'or', items: [{ field: 'grade', op: 'equals', values: ['clean', 'moderate'] }, { field: 'status', op: 'equals', values: ['exempt'] }] }],
  };
  const policyWithoutAllow = {
    schemaVersion: 2, profileId: 'allow-test', identityVersion: 'native-sha256-v1', revision: 1,
    groups: {},
    workbench: { resourceIdentity: 'connection-v1', globalRule },
  };
  const resBefore = compile({ snapshot, template: tpl, policy: policyWithoutAllow });
  assert.equal(resBefore.resources.find(r => r.id === idElev).reason, 'GLOBAL_FILTER');
  // Merged notice observation must be AUTO_EXCLUDED, never GLOBAL_FILTER
  const obsBefore = evaluateObservations(snapshot.nodes, resBefore.resources, policyWithoutAllow, workbenchRule(globalRule, () => {}, 'workbench.globalRule'));
  assert.equal(obsBefore[4].reason, 'AUTO_EXCLUDED');

  const policyWithAllow = {
    ...policyWithoutAllow,
    workbench: {
      ...policyWithoutAllow.workbench,
      globalAllow: [idElev, idRej, idNotice],
    },
  };
  assert.deepEqual(policyDiagnostics(policyWithAllow), [], 'policy with globalAllow must pass v2 schema validation');
  const resAfter = compile({ snapshot, template: tpl, policy: policyWithAllow });
  const elevRes = resAfter.resources.find(r => r.id === idElev);
  assert.equal(elevRes.reason, undefined, 'allowlisted elevated node must bypass globalRule');
  assert.equal(elevRes.globalAllowed, true);
  assert.equal(resAfter.resources.find(r => r.id === idRej).reason, 'UPSTREAM_REJECTED', 'globalAllow must NEVER resurrect upstream-rejected nodes');
  assert.equal(resAfter.resources.find(r => r.id === idNotice).reason, 'AUTO_EXCLUDED', 'globalAllow must NEVER bypass AUTO_EXCLUDED notices');
  const obsAfter = evaluateObservations(snapshot.nodes, resAfter.resources, policyWithAllow, workbenchRule(globalRule, () => {}, 'workbench.globalRule'));
  assert.equal(obsAfter[1].reason, undefined);
  assert.equal(obsAfter[1].globalAllowed, true);
});

test('Targeted on-demand refresh re-probes ONLY targeted nodeId, preserves exempt protection, and cleans up one-shot directives', async () => {
  const { runIPLens } = await import('../src/iplens/engine.mjs');
  const { createMemoryCache } = await import('../src/iplens/cache.mjs');
  const { stableNodeId } = await import('../src/identity.mjs');
  const { generate } = await import('../src/substore.mjs');

  const p1 = { name: 'JP 01', type: 'vless', server: '198.51.100.11', port: 443, uuid: 'u11', _subName: 'SubA' };
  const p2 = { name: 'US 01', type: 'vless', server: '198.51.100.22', port: 443, uuid: 'u22', _subName: 'SubA' };
  const pExempt = { name: 'Home ISP', type: 'vless', server: '198.51.100.33', port: 443, uuid: 'u33', _subName: 'ExemptSub' };
  const id1 = await stableNodeId(p1);
  const idExempt = await stableNodeId(pExempt);
  const { refreshTargetPattern } = await import('../src/snapshots.mjs');
  assert.ok(refreshTargetPattern.test([id1, idExempt].join(',')));
  assert.ok(refreshTargetPattern.test(Array(50).fill(id1).join(',')));
  assert.ok(!refreshTargetPattern.test(Array(51).fill(id1).join(',')));
  assert.ok(!refreshTargetPattern.test(id1 + ',invalid'));

  const cache = createMemoryCache();
  let eipProbes = [];
  let providerCalls = [];
  const transport = async req => {
    const url = req.url;
    const server = String(req.proxy || '').replace(/^mock-proxy:\/\//, '').split(':')[0];
    if (/(?:ipify\.org|icanhazip\.com|ident\.me|ipinfo\.io\/ip|ip\.sb|ifconfig\.co)/.test(url)) {
      eipProbes.push(server);
      const ip = server === '198.51.100.11' ? '203.0.113.11' : '203.0.113.22';
      return { status: 200, body: ip };
    }
    providerCalls.push(url);
    if (url.includes('ipinfo.io')) {
      const ip = url.includes('203.0.113.11') ? '203.0.113.11' : '203.0.113.22';
      return { status: 200, body: JSON.stringify({ data: { ip, country: 'JP', city: 'Tokyo', org: 'AS64500 Example' } }) };
    }
    if (url.includes('db-ip.com')) {
      const ip = server === '198.51.100.11' ? '203.0.113.11' : '203.0.113.22';
      return { status: 200, body: JSON.stringify({ ipAddress: ip, countryCode: 'JP', threatLevel: 'low' }) };
    }
    if (url.includes('ipwho.is')) {
      const ip = url.includes('203.0.113.11') ? '203.0.113.11' : '203.0.113.22';
      return { status: 200, body: JSON.stringify({ ip, success: true, country_code: 'JP', city: 'Tokyo', security: {} }) };
    }
    return { status: 404, body: '' };
  };
  const metaController = {
    async start(nodes) {
      return { pid: 1, proxies: nodes.map(n => `mock-proxy://${n.server}:${n.port}`) };
    },
    async stop() {},
  };
  const produce = arr => arr;
  const baseArgs = { channelProfile: 'web3', exemptSources: 'ExemptSub', eipSuccessMinutes: 240, riskTtlHours: 168 };

  // Cold run: probes both p1 & p2, skips pExempt
  const progress = [];
  await runIPLens([p1, p2, pExempt], { args: baseArgs, cache, transport, produce, metaController, onProgress: p => progress.push(p) });
  assert.deepEqual(progress.filter(p => p.phase === 'self').map(p => [p.done, p.total]), [[0, 2], [1, 2], [2, 2]]);
  assert.ok(eipProbes.includes('198.51.100.11') && eipProbes.includes('198.51.100.22'));
  assert.ok(!eipProbes.includes('198.51.100.33'), 'exempt node must never be probed');

  // Warm run: 0 probes, 0 provider calls
  eipProbes = [];
  providerCalls = [];
  await runIPLens([p1, p2, pExempt], { args: baseArgs, cache, transport, produce, metaController });
  assert.equal(eipProbes.length, 0);
  assert.equal(providerCalls.length, 0);

  // Targeted single-node refresh on p1 + pExempt: ONLY p1 re-probes; p2 stays cached; pExempt stays protected!
  eipProbes = [];
  providerCalls = [];
  await runIPLens([p1, p2, pExempt], { args: { ...baseArgs, refreshTargetNodeIds: [id1, idExempt] }, cache, transport, produce, metaController });
  assert.ok(eipProbes.includes('198.51.100.11'), 'targeted node p1 must re-probe');
  assert.ok(!eipProbes.includes('198.51.100.22'), 'non-targeted node p2 must stay cached');
  assert.ok(!eipProbes.includes('198.51.100.33'), 'exempt node must NEVER be probed even if targeted');
  assert.ok(providerCalls.length > 0 && providerCalls.every(u => !u.includes('203.0.113.22')), 'only targeted IP provider evidence refreshes');

  // Even AFTER non-targeted node p2's logical EIP TTL has expired (+5 hours), single-node refresh on p1 MUST NOT re-probe p2!
  const futureClock = Date.now() + 5 * 3600 * 1000;
  eipProbes = [];
  providerCalls = [];
  const staleRes = await runIPLens([p1, p2, pExempt], {
    args: { ...baseArgs, refreshTargetNodeIds: [id1] },
    cache, transport, produce, metaController,
    now: () => futureClock,
  });
  assert.ok(eipProbes.includes('198.51.100.11'), 'targeted node p1 must re-probe after TTL expiry');
  assert.ok(!eipProbes.includes('198.51.100.22'), 'non-targeted expired node p2 must NEVER trigger a full sweep during single-node refresh');
  assert.ok(providerCalls.every(u => !u.includes('203.0.113.22')), 'non-targeted expired IP must NOT incur live provider requests');
  const { readQuality } = await import('../src/quality.mjs');
  assert.equal(staleRes.proxies[1]._pw.status, 'ok', 'non-targeted node keeps its last-known cached status during single-node refresh');
  assert.equal(readQuality(staleRes.proxies[1], futureClock).detection.status, 'ok', 'readQuality must keep non-targeted node ok during single-node refresh grace');

  // Verify generate(mode=inspect, refreshScope=node) sets directive & inspectState during produceArtifact and cleans up in finally
  let observedDirective = null;
  let observedRunning = null;
  await generate({
    args: {
      profileId: 'p1', collection: 'ColA', policyFile: 'PolA', templateFile: 'TplA',
      mode: 'inspect', refreshScope: 'node', refreshTarget: id1,
    },
    fileName: 'OutA',
    produceArtifact: async () => {
      observedDirective = globalThis.__pwRequestContext.getStore()?.activeRefresh ?? null;
      observedRunning = globalThis.__pwInspectState?.get('ColA')?.running ?? null;
      return {
        raw: { SubA: ['proxies: []'] },
        result: [{ name: 'JP 01', type: 'vless', server: '198.51.100.11', port: 443, uuid: 'u11', _subName: 'SubA' }],
      };
    },
  });
  assert.equal(observedDirective?.scope, 'node');
  assert.equal(observedDirective?.targetNodeId, id1);
  assert.equal(observedRunning, true, 'inspectState must report running=true during inspect');
  assert.equal(globalThis.__pwInspectState?.get('ColA')?.running, false, 'inspectState must report running=false after inspect');
  assert.equal(globalThis.__pwInspectState?.get('ColA')?.ok, true);
  assert.equal(globalThis.__pwRequestContext.getStore(), undefined, 'one-shot directive must be cleared after inspect');
});

test('ux059: NodeForm extracts 三网/4837/专线/CUII, keeps preview gradeDot+city after 2h EIP TTL, separates shared-connection notices, and emits IPLens progress logs', async () => {
  const { previewNodeForm } = await import('../src/nodeform/engine.mjs');
  const { resourceInputs } = await import('../src/resources.mjs');
  const { runIPLens } = await import('../src/iplens/engine.mjs');
  const { parseIPLensConfig } = await import('../src/iplens/schema.mjs');
  const { createMemoryCache } = await import('../src/iplens/cache.mjs');

  // 1. Default eipFailMinutes is 30
  assert.equal(parseIPLensConfig({}).eipFailMinutes, 30);

  // 2. NodeForm route extraction (aligned with NodeSeek terminology) + preview retention after 2h EIP expiry
  const nowMs = Date.parse('2026-12-22T13:15:00.000Z');
  const nodes = [
    {
      id: 'n1-' + '1'.repeat(64),
      name: '香港三网优化',
      detection: { status: 'ok', expiresAt: '2026-12-22T11:00:00.000Z' }, // 2h EIP expired, 7d intel still valid!
      attributes: {
        country: 'HK', regionCode: 'HK', grade: 'elevated',
        qualityProfile: { city: 'hong kong', intelExpiresAt: '2026-12-29T09:00:00.000Z' },
      },
      eligibility: { accepted: true },
    },
    {
      id: 'n1-' + '2'.repeat(64),
      name: '美国AS4837-01',
      detection: { status: 'ok', expiresAt: '2026-12-22T11:00:00.000Z' },
      attributes: {
        country: 'US', regionCode: 'US', grade: 'moderate',
        qualityProfile: { city: 'los angeles', intelExpiresAt: '2026-12-29T09:00:00.000Z' },
      },
      eligibility: { accepted: true },
    },
    {
      id: 'n1-' + '3'.repeat(64),
      name: '日本专线 01',
      detection: { status: 'ok' },
      attributes: { country: 'JP', regionCode: 'JP', grade: 'clean', qualityProfile: { city: 'tokyo' } },
      eligibility: { accepted: true },
    },
    {
      id: 'n1-' + '4'.repeat(64),
      name: '日本IEPL专线 02',
      detection: { status: 'ok' },
      attributes: { country: 'JP', regionCode: 'JP', grade: 'clean', qualityProfile: { city: 'tokyo' } },
      eligibility: { accepted: true },
    },
    {
      id: 'n1-' + '5'.repeat(64),
      name: '德国CUII精品',
      detection: { status: 'ok' },
      attributes: { country: 'DE', regionCode: 'DE', grade: 'moderate', qualityProfile: { city: 'frankfurt' } },
      eligibility: { accepted: true },
    },
  ];
  const prev = previewNodeForm(nodes, { preset: 'rich', tagSeparator: '·', gradeDot: true, keepOriginal: false }, nowMs);
  assert.match(prev.proxies[0].name, /^🟠🇭🇰 HK · Hong Kong · 三网 · 01$/, 'must keep gradeDot, Title-Cased city, and 三网 even after 2h EIP expiresAt');
  assert.match(prev.proxies[1].name, /^🔵🇺🇸 US · Los Angeles · 4837 · 01$/);
  assert.match(prev.proxies[2].name, /^🟢🇯🇵 JP · Tokyo · 专线 · /);
  assert.ok(prev.proxies[3].name.includes('IEPL') && !prev.proxies[3].name.includes('专线'), 'IEPL must not duplicate 专线');
  assert.ok(prev.proxies[4].name.includes('CU9929'), 'CUII alias must map to CU9929');

  // 3. Shared-connection notices must NOT pollute real node providerNames
  const sharedId = 'n1-' + 'a'.repeat(64);
  const collapsed = resourceInputs([
    { id: sharedId, name: '剩余流量：142 GB', providerName: '剩余流量：142 GB', autoReason: 'notice', sourceId: 'SubA', protocol: 'vless', attributes: {}, eligibility: { accepted: true } },
    { id: sharedId, name: '套餐到期：2027-10-17', providerName: '套餐到期：2027-10-17', autoReason: 'notice', sourceId: 'SubA', protocol: 'vless', attributes: {}, eligibility: { accepted: true } },
    { id: sharedId, name: '🇩🇪 DE · CU9929 · 01', providerName: '德国阿里云9929', sourceId: 'SubA', protocol: 'vless', attributes: {}, eligibility: { accepted: true } },
  ], { schemaVersion: 2, workbench: { resourceIdentity: 'connection-v1' } }, () => {});
  assert.equal(collapsed.length, 1);
  assert.deepEqual(collapsed[0].providerNames, ['德国阿里云9929']);
  assert.deepEqual(collapsed[0].sharedNoticeNames, ['剩余流量：142 GB', '套餐到期：2027-10-17']);

  // 4. IPLens progress callback & throttled PROGRESS log for slow runs (silent on fast runs)
  let clockMs = Date.parse('2026-12-22T12:00:00.000Z');
  const progressEvents = [];
  const logs = [];
  const p = { name: 'JP 01', type: 'vless', server: '198.51.100.77', port: 443, uuid: 'u77', _subName: 'SubA' };
  await runIPLens([p], {
    args: { channelProfile: 'custom', enabledChannels: 'ipinfo_web' },
    cache: createMemoryCache(),
    now: () => clockMs,
    produce: arr => arr,
    metaController: { async start(ns) { return { pid: 1, proxies: ns.map(n => `mock://${n.server}:${n.port}`) }; }, async stop() {} },
    transport: async req => {
      clockMs += 21_000; // simulate slow network past 15s start + 20s throttle window
      if (/(?:ipify|icanhazip|ident)/.test(req.url)) return { status: 200, body: '203.0.113.77' };
      return { status: 200, body: JSON.stringify({ data: { ip: '203.0.113.77', country: 'JP', city: 'Tokyo' } }) };
    },
    onProgress: ev => progressEvents.push(ev),
    log: (_lvl, msg) => logs.push(msg),
  });
  assert.ok(progressEvents.some(e => e.phase === 'eip' && e.done === 1 && e.total === 1));
  assert.ok(progressEvents.some(e => e.phase === 'intel' && e.done === 1 && e.total === 1));
  assert.ok(logs.some(line => line.startsWith('PROGRESS | stage=eip')), 'slow EIP run must emit PROGRESS log');
  assert.ok(logs.some(line => line.startsWith('PROGRESS | stage=intel')), 'slow intel run must emit PROGRESS log');
});

test('ux060: strict global filter allowFailed opt-in, probe errorReason projection + context-aware IP report, and declarative group autoOrder', async () => {
  const { openFilter, applyQualityPresetToDraft, filterTree, detectQualityPreset, detectQualityAllowFailed, describeRule } = await import('../src/editor/filter.mjs');
  const { conditionPredicate } = await import('../src/conditions.mjs');
  const { runIPLens } = await import('../src/iplens/engine.mjs');
  const { createMemoryCache } = await import('../src/iplens/cache.mjs');
  const { readQuality } = await import('../src/quality.mjs');
  const { renderNodeQualityReportHTML } = await import('../src/editor/engine-studio.mjs');
  const { compile } = await import('../src/compile.mjs');
  const { digestIdentity } = await import('../src/identity.mjs');

  // 1. Strict preset defaults to excluding failed probes; opt-in allowFailed retains failed while still rejecting elevated/unknown
  const draft = openFilter(null, null, false, null);
  applyQualityPresetToDraft(draft, 'clean-moderate');
  const strictRule = filterTree(draft);
  assert.equal(detectQualityPreset(strictRule), 'clean-moderate');
  assert.equal(detectQualityAllowFailed(strictRule), false);
  assert.match(describeRule(strictRule), /IP 质量：只保留纯净和正常（含免测）/);
  const strictCheck = conditionPredicate(strictRule);
  assert.equal(strictCheck({ attributes: { grade: 'clean' }, detection: { status: 'ok' } }), true);
  assert.equal(strictCheck({ attributes: { grade: 'unknown' }, detection: { status: 'failed' } }), false);
  assert.equal(strictCheck({ attributes: { grade: 'elevated' }, detection: { status: 'ok' } }), false);

  applyQualityPresetToDraft(draft, 'clean-moderate', { allowFailed: true });
  const strictAllowFailedRule = filterTree(draft);
  assert.equal(detectQualityPreset(strictAllowFailedRule), 'custom');
  assert.equal(detectQualityAllowFailed(strictAllowFailedRule), true);
  assert.match(describeRule(strictAllowFailedRule), /IP 质量：只保留纯净和正常（含免测与探测未通）/);
  const reopened = openFilter(strictAllowFailedRule, null, false, null);
  assert.equal(reopened.qualityPreset, 'clean-moderate');
  assert.equal(reopened.qualityAllowFailed, true);
  const lenientCheck = conditionPredicate(strictAllowFailedRule);
  assert.equal(lenientCheck({ attributes: { grade: 'unknown' }, detection: { status: 'failed' } }), true);
  assert.equal(lenientCheck({ attributes: { grade: 'unknown' }, detection: { status: 'unknown' } }), false);
  assert.equal(lenientCheck({ attributes: { grade: 'elevated' }, detection: { status: 'ok' } }), false);

  // 2. IPLens emits sanitized errorReason -> readQuality projects it -> IP report renders cause & context-aware global exclusion copy
  const failRes = await runIPLens(
    [{ name: '香港三网各自优化', type: 'vless', server: '198.51.100.88', port: 443, uuid: 'u88', _subName: 'SubA' }],
    {
      args: { channelProfile: 'custom', enabledChannels: 'ipinfo_web', filterDead: false, deadRecheck: false },
      cache: createMemoryCache(),
      produce: arr => arr,
      metaController: { async start(ns) { return { pid: 1, proxies: ns.map(n => `mock://${n.server}:${n.port}`) }; }, async stop() {} },
      transport: async ({ url }) => {
        if (/api6\.ipify|ipv6\.icanhazip|6\.ident\.me/.test(url)) throw new Error('TLS handshake failed');
        throw new Error('ETIMEDOUT while connecting to proxy');
      },
    },
  );
  const rq = readQuality(failRes.proxies[0], Date.now());
  assert.equal(rq.detection.status, 'failed');
  assert.equal(rq.detection.errorReason, 'timeout');
  const reportExcluded = renderNodeQualityReportHTML({
    reason: 'GLOBAL_FILTER',
    detection: rq.detection,
    attributes: rq.attributes,
  });
  assert.match(reportExcluded, /失败归类/);
  assert.match(reportExcluded, /IPv4 出口检测 连接超时.*IPv6 出口检测 TLS 握手失败/);
  assert.match(reportExcluded, /已被全局筛选排除/);
  assert.doesNotMatch(reportExcluded, /此状态不会自动排除节点/);

  // 3. Declarative group autoOrder (alpha / grade / source) keeps fixed groups pinned before nodes and auto-places new nodes
  const idA = 'n1-' + '1'.repeat(64);
  const idB = 'n1-' + '2'.repeat(64);
  const idC = 'n1-' + '3'.repeat(64);
  const tpl = {
    mode: 'rule',
    'proxy-groups': [
      { name: 'Proxy', type: 'select' },
      { name: 'HK', type: 'select' },
    ],
    rules: ['MATCH,Proxy'],
  };
  const snap = {
    schemaVersion: 1, kind: 'preview', identityVersion: 'native-sha256-v1', profileId: 'p1',
    admission: 'upstream', completeness: 'complete', capturedAt: '2026-12-22T12:00:00.000Z',
    nodes: [
      { id: idA, name: '🟢 🇺🇸 US 02', protocol: 'vless', sourceId: 'SubM', attributes: { grade: 'clean', riskScore: 8 }, detection: { status: 'ok' }, eligibility: { accepted: true } },
      { id: idB, name: '🟠 🇦🇺 AU 01', protocol: 'vless', sourceId: 'SubZ', attributes: { grade: 'elevated', riskScore: 65 }, detection: { status: 'ok' }, eligibility: { accepted: true } },
      { id: idC, name: '🔵 🇭🇰 HK 01', protocol: 'vless', sourceId: 'SubA', attributes: { grade: 'moderate', riskScore: 30 }, detection: { status: 'ok' }, eligibility: { accepted: true } },
    ],
  };
  const templateId = await digestIdentity(tpl);
  const basePolicy = autoOrder => ({
    schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: 'p1', revision: 1, groups: {},
    workbench: {
      contract: 'explicit-members-v1',
      resourceIdentity: 'connection-v1',
      templateId,
      memberships: {
        Proxy: { fixed: ['HK', 'DIRECT'], rule: { op: 'and', items: [] }, autoOrder },
        HK: { rule: { op: 'and', items: [] }, autoOrder: 'alpha' },
      },
    },
  });
  const byAlpha = compile({ template: tpl, snapshot: snap, policy: basePolicy('alpha') });
  assert.deepEqual(
    byAlpha.groups.find(g => g.group === 'Proxy').finalNames,
    ['HK', 'DIRECT', '🟠 🇦🇺 AU 01', '🔵 🇭🇰 HK 01', '🟢 🇺🇸 US 02'],
    'alpha autoOrder must keep fixed groups/builtins pinned before alphabetically sorted nodes',
  );
  const byGrade = compile({ template: tpl, snapshot: snap, policy: basePolicy('grade') });
  assert.deepEqual(
    byGrade.groups.find(g => g.group === 'Proxy').finalNames,
    ['HK', 'DIRECT', '🟢 🇺🇸 US 02', '🔵 🇭🇰 HK 01', '🟠 🇦🇺 AU 01'],
    'grade autoOrder must sort clean -> moderate -> elevated after pinned groups',
  );
  const exemptSnap = structuredClone(snap);
  exemptSnap.nodes[0].detection.status = 'exempt';
  exemptSnap.nodes[0].attributes.grade = 'exempt';
  const gradePolicy = basePolicy('grade');
  const members = () => compile({ template: tpl, snapshot: exemptSnap, policy: gradePolicy }).groups[0].finalNames;
  assert.deepEqual(members(), ['HK', 'DIRECT', snap.nodes[2].name, snap.nodes[1].name, snap.nodes[0].name]);
  gradePolicy.workbench.memberships.Proxy.pinned = [idA];
  assert.equal(members()[2], snap.nodes[0].name);
  const bySource = compile({ template: tpl, snapshot: snap, policy: basePolicy('source') });
  assert.deepEqual(
    bySource.groups.find(g => g.group === 'Proxy').finalNames,
    ['HK', 'DIRECT', '🔵 🇭🇰 HK 01', '🟢 🇺🇸 US 02', '🟠 🇦🇺 AU 01'],
    'source autoOrder must sort SubA -> SubM -> SubZ after pinned groups',
  );
  // Explicit custom order can interleave a node before strategy groups
  const customPol = basePolicy('alpha');
  customPol.workbench.memberships.Proxy.order = [idA, 'HK', 'DIRECT', idB, idC];
  const byCustom = compile({ template: tpl, snapshot: snap, policy: customPol });
  assert.deepEqual(
    byCustom.groups.find(g => g.group === 'Proxy').finalNames,
    ['🟢 🇺🇸 US 02', 'HK', 'DIRECT', '🟠 🇦🇺 AU 01', '🔵 🇭🇰 HK 01'],
  );
});

test('ux061: encrypted Bark notify storage preserves API keys, builds human-friendly tiered alerts, and dispatches safely during generate', async () => {
  const {
    newSecretsKey,
    serializeSecretsFile,
    parseSecretsFileContent,
    mergeSecretsNotify,
    mergeSecretsProviders,
    inspectNotifyStatus,
  } = await import('../src/iplens/secrets.mjs');
  const {
    buildGenerationNotification,
    buildTestNotification,
    isValidBarkUrl,
    normalizeBarkUrl,
    sendBarkNotification,
  } = await import('../src/notify.mjs');
  const { generate } = await import('../src/substore.mjs');
  const { digestIdentity } = await import('../src/identity.mjs');

  // 1. URL validation & encrypted round-trip alongside API provider secrets
  assert.equal(isValidBarkUrl('https://bark.example.invalid/FAKE_KEY_123/'), true);
  assert.equal(normalizeBarkUrl('https://bark.example.invalid/FAKE_KEY_123/'), 'https://bark.example.invalid/FAKE_KEY_123');
  assert.equal(isValidBarkUrl('https://bark.example.invalid/'), false, 'must require a device key path');
  assert.equal(isValidBarkUrl('ftp://bark.example.invalid/FAKE_KEY_123'), false);

  const key = newSecretsKey();
  const providers = mergeSecretsProviders({}, { abuseipdb: { api_key: 'FAKE_ABUSE_KEY' } });
  const notify = mergeSecretsNotify({}, { url: 'https://bark.example.invalid/FAKE_KEY_123/', mode: 'alerts' });
  const sealed = await serializeSecretsFile(providers, key, notify);
  assert.doesNotMatch(sealed, /FAKE_KEY_123/, 'Bark key must be AES-GCM encrypted, never plaintext');
  assert.doesNotMatch(sealed, /FAKE_ABUSE_KEY/, 'API key must remain encrypted');
  const decoded = await parseSecretsFileContent(sealed, key);
  assert.equal(decoded.providers.abuseipdb.api_key, 'FAKE_ABUSE_KEY');
  assert.equal(decoded.notify.bark.url, 'https://bark.example.invalid/FAKE_KEY_123');
  assert.equal(decoded.notify.bark.mode, 'alerts');
  assert.deepEqual(inspectNotifyStatus(decoded.notify), {
    barkConfigured: true,
    barkMode: 'alerts',
    barkHost: 'bark.example.invalid',
  });

  // 2. Human-friendly notification tiers: error -> timeSensitive, warn -> active, clean -> passive
  const errNote = buildGenerationNotification({
    ok: false,
    fileName: 'Demo-Output',
    errorCode: 'E_COLLECTION_READ',
    mode: 'alerts',
  });
  assert.equal(errNote.shouldSend, true);
  assert.equal(errNote.payload.level, 'timeSensitive');
  assert.match(errNote.payload.title, /订阅生成失败/);
  assert.match(errNote.payload.body, /请核对客户端是否仍在使用旧配置/);
  assert.match(errNote.payload.body, /E_COLLECTION_READ[\s\S]*逐个预览订阅/);
  assert.doesNotMatch(errNote.payload.subtitle + errNote.payload.body, /仍正常运行|日常使用不受影响/);

  const warnNote = buildGenerationNotification({
    ok: true,
    fileName: 'Demo-Output',
    revision: 5,
    durationMs: 4200,
    snapshot: { nodes: [{ eligibility: { accepted: true }, attributes: { grade: 'clean' } }] },
    previousSnapshot: { nodes: Array.from({ length: 10 }, () => ({ eligibility: { accepted: true } })) },
    compiled: {
      resources: [{ id: '1' }],
      groups: [{ group: 'Proxy' }],
      pausedLines: [{ id: 'L1', name: 'JP 家宽专线', reason: 'FRONT_FILTERED' }],
    },
    mode: 'alerts',
  });
  assert.equal(warnNote.shouldSend, true);
  assert.equal(warnNote.payload.level, 'active');
  assert.match(warnNote.payload.title, /订阅已生成（需关注）/);
  assert.match(warnNote.payload.body, /JP 家宽专线/);
  assert.match(warnNote.payload.body, /可用节点大幅减少/);

  const quietNormal = buildGenerationNotification({
    ok: true,
    fileName: 'Demo-Output',
    revision: 6,
    durationMs: 1200,
    snapshot: { nodes: [{ eligibility: { accepted: true }, attributes: { grade: 'clean' } }] },
    compiled: {
      resources: [{ id: '1' }],
      groups: [
        { group: 'Proxy' },
        { group: 'KR Auto', emptyFallback: 'REJECT', emptyReason: 'unconfigured' },
        { group: 'Mine', emptyFallback: 'REJECT', emptyReason: 'unconfigured' },
      ],
      pausedLines: [],
    },
    mode: 'alerts',
  });
  assert.equal(quietNormal.shouldSend, false, 'alerts mode stays silent on intentionally unconfigured blank groups');
  assert.equal(quietNormal.severity, 'info');

  const unexpectedEmptyAlert = buildGenerationNotification({
    ok: true,
    fileName: 'Demo-Output',
    revision: 6,
    durationMs: 1200,
    snapshot: { nodes: [{ eligibility: { accepted: true }, attributes: { grade: 'clean' } }] },
    compiled: {
      resources: [{ id: '1' }],
      groups: [
        { group: 'Proxy' },
        { group: 'KR Auto', emptyFallback: 'REJECT', emptyReason: 'unconfigured' },
        { group: 'TW Auto', emptyFallback: 'REJECT', emptyReason: 'no_match' },
        { group: 'US Front Auto', emptyFallback: 'REJECT', emptyReason: 'unconfigured', frontEmptyFallback: true },
      ],
      pausedLines: [],
    },
    mode: 'alerts',
  });
  assert.equal(unexpectedEmptyAlert.shouldSend, true, 'alerts mode fires on configured zero-match or empty front groups');
  assert.equal(unexpectedEmptyAlert.payload.level, 'active');
  assert.match(unexpectedEmptyAlert.payload.body, /TW Auto/);
  assert.match(unexpectedEmptyAlert.payload.body, /US Front Auto/);
  assert.doesNotMatch(unexpectedEmptyAlert.payload.body, /KR Auto/);
  const alwaysNormal = buildGenerationNotification({
    ok: true,
    fileName: 'Demo-Output',
    revision: 6,
    durationMs: 1200,
    snapshot: { nodes: [{ eligibility: { accepted: true }, attributes: { grade: 'clean' } }] },
    compiled: { resources: [{ id: '1' }], groups: [{ group: 'Proxy' }], pausedLines: [] },
    mode: 'always',
  });
  assert.equal(alwaysNormal.shouldSend, true);
  assert.equal(alwaysNormal.payload.level, 'passive', 'always mode sends normal updates silently via passive');

  // 3. sendBarkNotification posts JSON cleanly & generate() triggers failure alert without hiding original error
  const sentRequests = [];
  const mockFetch = async (url, init) => {
    sentRequests.push({ url, method: init.method, body: JSON.parse(init.body) });
    return { ok: true, status: 200 };
  };
  const testRes = await sendBarkNotification(
    'https://bark.example.invalid/FAKE_KEY_123',
    buildTestNotification({ fileName: 'Demo-Output' }),
    { fetchFn: mockFetch },
  );
  assert.equal(testRes.ok, true);
  assert.equal(sentRequests.length, 1);
  assert.equal(sentRequests[0].method, 'POST');
  assert.match(sentRequests[0].body.title, /Bark 推送已接通/);

  const tpl = { mode: 'rule', 'proxy-groups': [{ name: 'Proxy', type: 'select' }], rules: ['MATCH,Proxy'] };
  const tplId = await digestIdentity(tpl);
  const pol = {
    schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: 'p1', revision: 1, groups: {},
    workbench: { contract: 'explicit-members-v1', resourceIdentity: 'connection-v1', templateId: tplId, memberships: { Proxy: {} } },
  };
  await assert.rejects(() => generate({
    args: { profileId: 'p1', collection: 'ColFail', policyFile: 'Pol', templateFile: 'Tpl' },
    fileName: 'Demo-Output',
    notifyConfig: { bark: { url: 'https://bark.example.invalid/FAKE_KEY_123', mode: 'alerts' } },
    notifyFetch: mockFetch,
    produceArtifact: async ({ type, name }) => {
      if (type === 'file' && name === 'Tpl') return JSON.stringify([JSON.stringify(tpl)]);
      if (type === 'file' && name === 'Pol') return JSON.stringify([JSON.stringify(pol)]);
      throw new Error('upstream airport timeout');
    },
  }), /E_COLLECTION_READ/);
  assert.equal(sentRequests.length, 2, 'generate failure must dispatch Bark alert before rethrowing');
  assert.equal(sentRequests[1].body.level, 'timeSensitive');
  assert.match(sentRequests[1].body.body, /E_COLLECTION_READ/);
});

test('ux064: renderDisplayNameHtml deduplicates leading grade dot, renders zero-CDN SVG flags, and NodeForm showFlag toggle works', async () => {
  const { stripLeadingGradeDot, renderDisplayNameHtml } = await import('../src/editor/draw.mjs');
  const { previewNodeForm } = await import('../src/nodeform/engine.mjs');

  // 1. Leading grade dot stripping & SVG flag conversion (with XSS escaping)
  assert.equal(stripLeadingGradeDot('🔵 🇹🇼 TW · taipei · 03'), '🇹🇼 TW · taipei · 03');
  assert.equal(stripLeadingGradeDot('🟢🇺🇸 US LA'), '🇺🇸 US LA');
  assert.equal(stripLeadingGradeDot('🛡 🇯🇵 JP Home'), '🇯🇵 JP Home');
  const htmlStripped = renderDisplayNameHtml('🔵 🇹🇼 TW <script>x</script>', { stripDot: true });
  assert.doesNotMatch(htmlStripped, /🔵/);
  assert.match(htmlStripped, /class="pf-flag"/);
  assert.match(htmlStripped, /<svg viewBox="0 0 18 13"/);
  assert.match(htmlStripped, /class="pf-flag-sr">🇹🇼<\/span>/);
  assert.doesNotMatch(htmlStripped, /<script>/);
  assert.match(htmlStripped, /&lt;script&gt;/);

  const htmlKept = renderDisplayNameHtml('🔵 🇹🇼 TW', { stripDot: false });
  assert.match(htmlKept, /class="pf-grade-dot grade-moderate"/);
  assert.match(htmlKept, /class="pf-flag-sr">🔵<\/span>/);
  assert.match(htmlKept, /class="pf-flag"/);

  const htmlCleanGlued = renderDisplayNameHtml('🟢🇻🇳 VN 1x [豆]', { stripDot: false });
  assert.match(htmlCleanGlued, /class="pf-grade-dot grade-clean"/);
  assert.match(htmlCleanGlued, /class="pf-flag-sr">🟢<\/span>/);
  assert.match(htmlCleanGlued, /aria-label="VN"/);

  const htmlShield = renderDisplayNameHtml('🛡 🇯🇵 JP Home', { stripDot: false });
  assert.match(htmlShield, /class="pf-grade-shield"/);
  assert.match(htmlShield, /class="pf-flag-sr">🛡<\/span>/);

  // 2. NodeForm showFlag: default keeps flag emoji, showFlag: false omits it cleanly
  const sample = [{ name: 'TW-台北-01 1x', type: 'vless', server: '198.51.100.2', port: 443, _subName: 'SubA' }];
  const withFlag = previewNodeForm(sample, { template: 'standard', showFlag: true });
  assert.match(withFlag.proxies[0].name, /🇹🇼/);
  const noFlag = previewNodeForm(sample, { template: 'standard', showFlag: false });
  assert.doesNotMatch(noFlag.proxies[0].name, /🇹🇼/);
  assert.match(noFlag.proxies[0].name, /^TW /);
});

test('ux076: strategy group optional icon URL inherits, overrides, clears cleanly across schema, compile, portable/provider templates, and change summary', async () => {
  const { default: validatePolicyV2 } = await import('../node_modules/.cache/proxy-workflow/validate-policy-v2.cjs');
  const { compile } = await import('../src/compile.mjs');
  const { updateGroup } = await import('../src/editor/actions.mjs');
  const { workspaceChanges } = await import('../src/editor/changes.mjs');
  const { evaluate, resourceView } = await import('../src/editor/project.mjs');
  const { buildPortableTemplate, buildProviderTemplate } = await import('../src/portable-template.mjs');
  const { digestIdentity } = await import('../src/identity.mjs');

  const baseIcon = 'https://cdn.example.invalid/icons/hk.svg';
  const customIcon = 'https://cdn.example.invalid/icons/hk-custom.svg';
  const newGroupIcon = 'https://cdn.example.invalid/icons/ai.svg';
  const template = {
    mode: 'rule',
    'proxy-groups': [
      { name: 'Proxy', type: 'select' },
      { name: 'HK', type: 'select', icon: baseIcon },
    ],
    rules: ['MATCH,Proxy'],
  };
  const templateId = await digestIdentity(template);
  const nodeId = 'n1-' + 'a'.repeat(64);
  const snapshot = {
    schemaVersion: 1,
    kind: 'production',
    identityVersion: 'native-sha256-v1',
    profileId: 'ux076',
    admission: 'upstream',
    completeness: 'complete',
    capturedAt: '2026-12-25T10:00:00.000Z',
    nodes: [{
      id: nodeId,
      name: '🇭🇰 HK 01',
      protocol: 'vless',
      sourceId: 'SubA',
      attributes: { country: 'HK' },
      eligibility: { accepted: true },
      proxy: { name: '🇭🇰 HK 01', type: 'vless', server: '198.51.100.1', port: 443, uuid: 'u1' },
    }],
  };
  const baseProject = {
    template,
    baseText: JSON.stringify(template),
    sources: {},
    snapshot,
    policy: {
      schemaVersion: 2,
      identityVersion: 'native-sha256-v1',
      profileId: 'ux076',
      revision: 1,
      groups: { HK: { mode: 'manual', members: [nodeId] } },
      workbench: {
        contract: 'explicit-members-v1',
        resourceIdentity: 'connection-v1',
        templateId,
        memberships: { Proxy: { fixed: ['HK'] }, HK: {} },
      },
    },
  };

  // 1. Untouched rename inherits template icon without writing icon onto layout
  const renamed = updateGroup(baseProject, 'HK', { name: 'HK-Core', type: 'select', role: 'normal', hidden: false, icon: baseIcon });
  const hkRenamedLayout = renamed.policy.workbench.layout.find(g => g.name === 'HK-Core');
  assert.equal(hkRenamedLayout.icon, undefined, 'matching base icon must stay omitted in policy layout');
  assert.equal(validatePolicyV2(renamed.policy), true);
  assert.equal(compile(renamed).config['proxy-groups'].find(g => g.name === 'HK-Core').icon, baseIcon);

  // 2. Override icon -> validates, compiles, propagates to portable & provider templates, survives inline hidden toggle, shows in change summary
  const overridden = updateGroup(baseProject, 'HK', { name: 'HK', type: 'select', role: 'normal', hidden: false, icon: customIcon });
  assert.equal(validatePolicyV2(overridden.policy), true);
  assert.equal(overridden.policy.workbench.layout.find(g => g.name === 'HK').icon, customIcon);
  assert.equal(compile(overridden).config['proxy-groups'].find(g => g.name === 'HK').icon, customIcon);
  assert.equal(buildPortableTemplate(overridden).config['proxy-groups'].find(g => g.name === 'HK').icon, customIcon);
  assert.equal(buildProviderTemplate(overridden).config['proxy-groups'].find(g => g.name === 'HK').icon, customIcon);
  const afterHidden = updateGroup(overridden, 'HK', { name: 'HK', type: 'select', role: 'normal', hidden: true });
  assert.equal(afterHidden.policy.workbench.layout.find(g => g.name === 'HK').icon, customIcon, 'inline toggle omitting icon must preserve custom icon');
  const leftView = resourceView(baseProject, evaluate(baseProject));
  const rightView = resourceView(overridden, evaluate(overridden));
  const toMap = v => ({ ...v, byKey: new Map([...v.groups, ...v.nodes, ...v.lines].map(x => [x.key, x])), byName: new Map([...v.groups, ...v.nodes, ...v.lines].map(x => [x.name, x])), dialers: [] });
  const diff = workspaceChanges(baseProject, overridden, toMap(leftView), toMap(rightView));
  assert.ok(diff.some(c => c.action === 'change-group' && c.subject.name === 'HK'), 'icon edit must appear in workspaceChanges');

  // 3. Clearing template icon writes "" and strips icon from compiled & exported YAML (no zombie base icon!)
  const cleared = updateGroup(overridden, 'HK', { name: 'HK', type: 'select', role: 'normal', hidden: false, icon: '' });
  assert.equal(validatePolicyV2(cleared.policy), true);
  assert.equal(cleared.policy.workbench.layout.find(g => g.name === 'HK').icon, '');
  assert.equal(Object.hasOwn(compile(cleared).config['proxy-groups'].find(g => g.name === 'HK'), 'icon'), false);
  assert.equal(Object.hasOwn(buildPortableTemplate(cleared).config['proxy-groups'].find(g => g.name === 'HK'), 'icon'), false);
  assert.equal(resourceView(cleared, evaluate(cleared)).groups.find(g => g.name === 'HK').icon, undefined);

  // 4. Restoring template icon removes layout override cleanly
  const restored = updateGroup(cleared, 'HK', { name: 'HK', type: 'select', role: 'normal', hidden: false, icon: baseIcon });
  assert.equal(restored.policy.workbench.layout.find(g => g.name === 'HK').icon, undefined);
  assert.equal(compile(restored).config['proxy-groups'].find(g => g.name === 'HK').icon, baseIcon);

  // 5. New group with custom icon vs blank icon + schema rejects unsafe schemes
  const added = updateGroup(baseProject, null, { name: 'AI', type: 'select', role: 'normal', hidden: false, icon: newGroupIcon });
  assert.equal(validatePolicyV2(added.policy), true);
  assert.equal(compile(added).config['proxy-groups'].find(g => g.name === 'AI').icon, newGroupIcon);
  const badPolicy = structuredClone(added.policy);
  badPolicy.workbench.layout.find(g => g.name === 'AI').icon = 'javascript:alert(1)';
  assert.equal(validatePolicyV2(badPolicy), false, 'schema must reject javascript: icon URL');
  badPolicy.workbench.layout.find(g => g.name === 'AI').icon = 'https://cdn.example.invalid/bad space.svg';
  assert.equal(validatePolicyV2(badPolicy), false, 'schema must reject whitespace in icon URL');
});

test('ux077: policyForExport allows exporting schema-valid policy even with blocking graph errors while policyForSave remains fail-closed', async () => {
  const { policyForExport, policyForSave } = await import('../src/editor/persistence.mjs');
  const { digestIdentity } = await import('../src/identity.mjs');

  const template = {
    mode: 'rule',
    'proxy-groups': [{ name: 'Proxy', type: 'select' }],
    rules: ['MATCH,MissingGroup'],
  };
  const project = {
    template,
    baseText: JSON.stringify(template),
    sources: {},
    snapshot: {
      schemaVersion: 1,
      kind: 'preview',
      identityVersion: 'native-sha256-v1',
      profileId: 'ux077',
      admission: 'upstream',
      completeness: 'complete',
      capturedAt: '2026-12-25T10:00:00.000Z',
      nodes: [],
    },
    policy: {
      schemaVersion: 2,
      identityVersion: 'native-sha256-v1',
      profileId: 'ux077',
      revision: 3,
      groups: {},
      workbench: {
        contract: 'explicit-members-v1',
        resourceIdentity: 'connection-v1',
        templateId: await digestIdentity(template),
        memberships: { Proxy: {} },
      },
    },
  };

  // Blocked graph: policyForSave MUST still fail closed with E_SAVE_CHECK
  assert.throws(() => policyForSave(project), /E_SAVE_CHECK/);
  // policyForExport succeeds for schema-valid policy so user can archive/re-import without separate draft split
  const exported = policyForExport(project);
  assert.equal(JSON.parse(exported).profileId, 'ux077');
  assert.equal(JSON.parse(exported).revision, 3);

  // Schema-invalid policy (e.g. secret injection) MUST still be rejected by policyForExport
  const bad = structuredClone(project);
  bad.policy.workbench.engine = { iplens: { apiKey: 'leak' } };
  assert.throws(() => policyForExport(bad), /E_POLICY_SCHEMA/);
});

test('ux079: Sub-Store official frontend actionsToPorcess.wa() save contract preserves all Script Operator args & stringified inlineOverlay flags', async () => {
  const {
    defaultQuickSettingOperator,
    discoverWorkspace,
    planFreshInstall,
    planWorkspaceUpgrade,
  } = await import('../src/release.mjs');
  const {
    ensureProcessOperatorIds,
    hasValidProcessOperatorIds,
    isTruthySubStoreFlag,
  } = await import('../src/engine-operator.mjs');

  // Exact reproduction of Sub-Store official frontend `actionsToPorcess.wa(process, actions, ['Quick Setting Operator'])`
  const simulateSubStoreFrontendSave = processList => {
    const quickOnly = ['Quick Setting Operator'];
    const actions = processList
      .filter(op => !quickOnly.includes(op.type))
      .map(op => ({ type: op.type, id: op.id, customName: op.customName, enabled: !op.disabled }));
    const findById = id => processList.find(op => op.id === id);
    const out = processList.filter(op => quickOnly.includes(op.type));
    for (const act of actions) {
      const matched = findById(act.id);
      out.push({
        type: act.type,
        args: matched.args,
        customName: matched.customName,
        id: act.id,
        disabled: !act.enabled,
      });
    }
    return out;
  };

  // 1. Reproduce the exact historical bug when Script Operator lacks `id`
  const buggyProcess = [
    defaultQuickSettingOperator(),
    { type: 'Script Operator', disabled: false, args: { mode: 'script', content: '// ProxyFlow Unified Pipeline v2.0', arguments: { policyFile: 'P', secretsFile: 'S', secretsKey: 'K' } } },
  ];
  assert.equal(hasValidProcessOperatorIds(buggyProcess), false);
  const corruptedByFrontend = simulateSubStoreFrontendSave(buggyProcess);
  assert.equal(corruptedByFrontend[1].args.content, undefined, 'reproduces Sub-Store frontend overwriting Script Operator args when op.id is missing');

  // 2. planFreshInstall assigns unique string ids & customName on every file and collection operator
  const mockFiles = {
    'policy.js': '// Proxy Workflow 0.5.0-beta.4 file bundle\nexport const ok = 1;',
    'entry.js': '// entry script',
    'editor.html': '<!doctype html><html></html>',
    'host-editor.js': '// host script',
    'proxyflow-pipeline.js': '// ProxyFlow Unified Pipeline v2.3.8\nasync function operator(p){return p;}',
  };
  const fresh = planFreshInstall({
    prefix: 'Demo',
    profileId: 'demo-id',
    collectionName: 'Demo-Col',
    templateContent: 'mode: rule\nproxy-groups: [{name: Proxy, type: select}]\nrules: [MATCH,Proxy]\n',
    policyContent: '{"schemaVersion":2}',
    files: mockFiles,
  });
  for (const step of fresh.steps) {
    if (!step.payload?.process) continue;
    assert.equal(hasValidProcessOperatorIds(step.payload.process), true, `fresh ${step.role} must have valid operator ids`);
    const saved = simulateSubStoreFrontendSave(step.payload.process);
    const scriptOp = saved.find(op => op.type === 'Script Operator');
    if (scriptOp) {
      assert.ok(typeof scriptOp.args.content === 'string' && scriptOp.args.content.length > 0, `fresh ${step.role} script must survive Sub-Store frontend save`);
      assert.ok(typeof scriptOp.customName === 'string' && scriptOp.customName.includes('ProxyFlow'));
    }
  }

  // 3. planWorkspaceUpgrade repairs legacy id-less operators across Output/Snapshot/Workbench/ExtraOutputs/Collection
  //    AND preserves secretsFile/secretsKey/policyFile + custom user operators through Sub-Store frontend save!
  const legacyFiles = [
    { name: 'Demo-Core', content: mockFiles['policy.js'] },
    { name: 'Demo-Policy', content: '{"schemaVersion":2}' },
    { name: 'Demo-Template', content: 'mode: rule\n' },
    { name: 'Demo-Secrets', content: '{"sealed":true}' },
    { name: 'Demo-Output', process: [{ type: 'Script Operator', args: { mode: 'script', content: 'old', arguments: { profileId: 'demo-id', collection: 'Demo-Col', bundleFile: 'Demo-Core', templateFile: 'Demo-Template', policyFile: 'Demo-Policy', snapshotFile: 'Demo-Snapshot' } } }] },
    { name: 'Demo-Snapshot', process: [{ type: 'Script Operator', args: { mode: 'script', content: 'old', arguments: { profileId: 'demo-id', mode: 'snapshot', outputFile: 'Demo-Output', bundleFile: 'Demo-Core' } } }] },
    { name: 'Demo-Workbench', content: 'old-html', process: [{ type: 'Script Operator', args: { mode: 'script', content: 'old', arguments: { outputFile: 'Demo-Output', snapshotFile: 'Demo-Snapshot' } } }] },
    // Simulate Sub-Store frontend having stringified `inlineOverlay: 'true'` on a companion file!
    { name: 'Demo-OpenClash', content: 'tun: null\n', process: [{ type: 'Script Operator', args: { mode: 'script', content: 'old', arguments: { profileId: 'demo-id', collection: 'Demo-Col', bundleFile: 'Demo-Core', templateFile: 'Demo-Template', policyFile: 'Demo-Policy', mode: 'generate', inlineOverlay: 'true' } } }] },
  ];
  const legacyCols = [{
    name: 'Demo-Col',
    subscriptions: ['SubA', 'SubB'],
    process: [
      defaultQuickSettingOperator(),
      { type: 'Script Operator', disabled: false, args: { mode: 'script', content: '// ProxyFlow Unified Pipeline v2.3.7\n', arguments: { policyFile: 'Demo-Policy', secretsFile: 'Demo-Secrets', secretsKey: 'secret-k' } } },
      { type: 'Regex Filter', args: { keep: true, regex: ['HK'] } },
    ],
  }];
  const ws = discoverWorkspace({ files: legacyFiles, collections: legacyCols, workbenchFile: 'Demo-Workbench' });
  assert.equal(ws.extraOutputs.length, 1);
  assert.equal(ws.extraOutputs[0].inlineOverlay, true, 'discoverWorkspace must recognize stringified inlineOverlay="true"');
  assert.equal(isTruthySubStoreFlag('true'), true);
  assert.equal(isTruthySubStoreFlag(true), true);
  assert.equal(isTruthySubStoreFlag('false'), false);

  const plan = planWorkspaceUpgrade({ workspace: ws, files: mockFiles });
  const colStep = plan.steps.find(s => s.kind === 'collection');
  assert.equal(hasValidProcessOperatorIds(colStep.payload.process), true);
  const colSaved = simulateSubStoreFrontendSave(colStep.payload.process);
  const engAfterSave = colSaved.find(op => op.type === 'Script Operator');
  assert.equal(engAfterSave.args.content, mockFiles['proxyflow-pipeline.js']);
  assert.deepEqual(engAfterSave.args.arguments, { policyFile: 'Demo-Policy', secretsFile: 'Demo-Secrets', secretsKey: 'secret-k' });
  assert.equal(colSaved.find(op => op.type === 'Regex Filter')?.args?.keep, true, 'user-added native operator must also survive Sub-Store frontend save');

  // Verify duplicate ids are de-duplicated cleanly
  const deduped = ensureProcessOperatorIds([
    defaultQuickSettingOperator(),
    { id: 'dup', type: 'Script Operator', args: {} },
    { id: 'dup', type: 'Regex Filter', args: {} },
  ]);
  assert.equal(hasValidProcessOperatorIds(deduped), true);
  assert.notEqual(deduped[1].id, deduped[2].id);
});

test('ux082: inspect-fetch zero-re-run RAM handoff and unified .pf-name flex alignment markup', async () => {
  const { generate } = await import('../src/substore.mjs');
  const { renderDisplayNameHtml } = await import('../src/editor/draw.mjs');
  const reqId = '11111111-2222-4333-8444-555555555555';
  let collectionReads = 0;
  let clock = 1_798_210_000_000;
  const produceArtifact = async () => {
    collectionReads++;
    return {
      result: [{ name: '🔵 🇦🇺 AU 1x [豆]', type: 'vless', server: '198.51.100.10', port: 443, uuid: 'u1', _subName: 'SubA' }],
      raw: { SubA: ['vless://u1@198.51.100.10:443#AU'] },
    };
  };
  const baseArgs = {
    profileId: 'demo-ux082',
    collection: 'Demo-Col',
    templateFile: 'Demo-Template',
    policyFile: 'Demo-Policy',
    snapshotFile: 'Demo-Snapshot',
    mode: 'inspect',
  };
  const inspected = await generate({
    args: baseArgs,
    fileName: 'Demo-Output',
    produceArtifact,
    now: () => clock,
    requestId: reqId,
  });
  assert.equal(collectionReads, 1);
  assert.match(inspected, /AU 1x \[豆\]/);

  await generate({
    args: baseArgs, fileName: 'Demo-Output', produceArtifact, now: () => clock + 1000,
    requestId: 'bbbbbbbb-2222-4333-8444-555555555555',
  });
  // Fetching completed inspect result with matching requestId MUST NOT re-invoke produceArtifact
  const fetched = await generate({
    args: { ...baseArgs, mode: 'inspect-fetch' },
    fileName: 'Demo-Output',
    produceArtifact,
    now: () => clock + 30_000,
    requestId: reqId,
  });
  assert.equal(collectionReads, 2, 'inspect-fetch must return RAM cached result with zero re-run');
  assert.equal(fetched, inspected);

  // Wrong requestId or expired (>10m) must fail closed with E_INSPECT_FETCH_EXPIRED
  await assert.rejects(
    generate({
      args: { ...baseArgs, mode: 'inspect-fetch' },
      fileName: 'Demo-Output',
      produceArtifact,
      now: () => clock + 30_000,
      requestId: '99999999-2222-4333-8444-555555555555',
    }),
    /E_INSPECT_FETCH_EXPIRED/,
  );
  await assert.rejects(
    generate({
      args: { ...baseArgs, mode: 'inspect-fetch' },
      fileName: 'Demo-Output',
      produceArtifact,
      now: () => clock + 11 * 60 * 1000,
      requestId: reqId,
    }),
    /E_INSPECT_FETCH_EXPIRED/,
  );

  // Unified .pf-name markup locks leading grade dot + SVG flag into .pf-name-lead beside .pf-name-text
  const unified = renderDisplayNameHtml('🔵 🇦🇺 AU 1x [豆]', { gradeKey: 'moderate' });
  assert.match(unified, /^<span class="pf-name"><span class="pf-name-lead">/);
  assert.match(unified, /class="pf-grade-dot grade-moderate"/);
  assert.match(unified, /class="pf-flag"[^>]*aria-label="AU"/);
  assert.match(unified, /<span class="pf-name-text">AU 1x \[豆\]<\/span><\/span>$/);
  // Must deduplicate: only ONE grade dot even when both emoji and gradeKey are provided
  assert.equal((unified.match(/class="pf-grade-dot/g) || []).length, 1);

  // Explicit gradeKey works even when YAML name has no dot emoji (gradeDot: false)
  const withoutEmojiDot = renderDisplayNameHtml('🇹🇼 TW 1x [豆]', { gradeKey: 'clean' });
  assert.match(withoutEmojiDot, /class="pf-grade-dot grade-clean"/);
  assert.match(withoutEmojiDot, /aria-label="TW"/);
  assert.match(withoutEmojiDot, /<span class="pf-name-text">TW 1x \[豆\]<\/span>/);

  // Fallback icon when node has no grade yet
  const unscored = renderDisplayNameHtml('🇯🇵 JP 1x', { gradeKey: '', fallbackIcon: 'node' });
  assert.match(unscored, /class="pf-lead-icon"/);
  assert.match(unscored, /aria-label="JP"/);
});

test('ux083: host.js auto-snapshots healthy engine operator and repairs wiped/disabled Collection operator while preserving subscriptions', async () => {
  const { readFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const hostSrcRaw = await readFile(new URL('../src/editor/host.js', import.meta.url), 'utf8');
  const html = '<!doctype html><script id="online-config">null</script>';
  const digest = createHash('sha256').update(html).digest('hex');
  const hostSrc = hostSrcRaw
    .replace('__EDITOR_DIGEST__', digest)
    .replace('__EDITOR_SCRIPT_DIGESTS__', "'self'");

  const backing = new Map();
  const intactOp = {
    id: 'pw-op-engine-pipeline',
    type: 'Script Operator',
    customName: 'ProxyFlow 命名与检测引擎',
    disabled: false,
    args: {
      mode: 'script',
      content: '// ProxyFlow Unified Pipeline v2.3.8\nasync function operator(p){return p;}',
      arguments: { policyFile: 'Demo-Policy', secretsFile: 'Demo-Secrets', secretsKey: 'secret-base64-key-never-leaked' },
    },
  };
  backing.set('files', [
    { name: 'Demo-Output', process: [{ type: 'Script Operator', args: { arguments: { collection: 'Demo-Col', policyFile: 'Demo-Policy', profileId: 'test' } } }] },
  ]);
  backing.set('collections', [
    {
      name: 'Demo-Col',
      subscriptions: ['SubA', 'SubB', 'SubC'],
      process: [{ type: 'Quick Setting Operator', args: {} }, intactOp],
    },
  ]);
  const $substore = {
    read: k => backing.get(k),
    write: (v, k) => { backing.set(k, v); return true; },
  };
  const runHost = (query = {}, headers = {}) => {
    const $options = { _req: { method: 'GET', params: { name: 'Demo-WB' }, path: '/api/file/Demo-WB', query, headers } };
    const fn = new Function('$file', '$arguments', '$options', '$content', '$substore', 'process',
      `${hostSrc}\nreturn { content: $content, res: $options._res };`);
    return fn(
      { name: 'Demo-WB' },
      { outputFile: 'Demo-Output', snapshotFile: 'Demo-Snapshot' },
      $options,
      html,
      $substore,
      process,
    );
  };

  // 1. Healthy binding read auto-snapshots operator to $substore without leaking secretsKey or script body
  const r1 = JSON.parse(runHost({ pwEngine: 'binding' }).content);
  assert.equal(r1.hasEngineOperator, true);
  assert.equal(Boolean(r1.canRepairEngine), false);
  assert.doesNotMatch(JSON.stringify(r1), /secret-base64-key-never-leaked|Unified Pipeline/);
  assert.ok(backing.get('pw.engine-op-backup.v1:Demo-Col')?.operator?.args?.content);

  const { generate } = await import('../src/substore.mjs');
  const firstRequest = 'aaaaaaaa-1111-4222-8333-444444444444';
  for (const requestId of [firstRequest, 'bbbbbbbb-1111-4222-8333-444444444444']) {
    await generate({
      requestId, fileName: 'Demo-Output', args: { profileId: 'test', collection: 'Demo-Col', mode: 'inspect' },
      produceArtifact: async () => ({ result: [{ type: 'socks5', name: 'A', server: '192.0.2.1', port: 1080 }], raw: { S: ['ok'] } }),
    });
  }
  const progress = JSON.parse(runHost({ pwEngine: 'binding' }, { 'x-proxyflow-request-id': firstRequest }).content);
  assert.equal(progress.runState.requestId, firstRequest);
  assert.equal(progress.runState.ok, true);

  const status = requestId => JSON.parse(runHost({ pwEngine: 'status' }, { 'x-proxyflow-request-id': requestId }).content);
  const completed = status(firstRequest);
  assert.equal(completed.runState.requestId, firstRequest);
  assert.equal(completed.resultReady, true);
  assert.ok(completed.uptimeMs >= 0);
  assert.doesNotMatch(JSON.stringify(completed), /secret-base64|configuredApis|192\.0\.2\.1/);
  const instance = 'cccccccc-1111-4222-8333-444444444444';
  const args = backing.get('files')[0].process[0].args.arguments;
  args.snapshotId = instance;
  const runId = 'dddddddd-1111-4222-8333-444444444444';
  const messages = [];
  const inspect = (requestId, produceArtifact) => generate({
    requestId, fileName: 'Demo-Output', store: $substore, info: text => messages.push(text),
    args: { ...args, snapshotFile: 'Demo-Snapshot', mode: 'inspect' }, produceArtifact,
  });
  let release;
  const slow = inspect(firstRequest, () => new Promise(resolve => { release = resolve; }));
  await inspect(runId, async () => ({ result: [{ type: 'socks5', name: 'private-source', server: '192.0.2.1', port: 1080 }], raw: { S: ['ok'] } }));
  release({ result: [{ type: 'socks5', name: 'earlier', server: '192.0.2.2', port: 1080 }], raw: { S: ['ok'] } });
  await slow;
  const key = 'pw.run.v1:' + instance + ':Demo-Output:inspect';
  assert.equal(backing.get(key).requestId, runId);
  assert.equal(backing.get(key).nodeCount, 1);
  assert.doesNotMatch(JSON.stringify([backing.get(key), messages]), /private-source|192\.0\.2\.1|secret-base64/);
  assert.ok(messages.some(text => text.includes(runId) && text.includes('result=completed')));
  globalThis.__pwRunsByRequest.delete(JSON.stringify(['Demo-Col', 'Demo-Output', runId]));
  globalThis.__pwLastInspectResult.delete('test:Demo-Output:' + runId);
  assert.equal(status(runId).runState.ok, true);
  assert.equal(status(runId).resultReady, false);
  delete args.snapshotId;
  assert.equal(status(runId).runState, null);
  const missing = status('cccccccc-1111-4222-8333-444444444444');
  assert.equal(missing.runState, null);
  assert.equal(missing.resultReady, false);
  assert.throws(() => status('invalid'), /E_EDITOR_HOST_ROUTE/);

  // 2. Simulate stale Sub-Store frontend removing SubC (leaving 2 subs) AND wiping Script Operator to empty
  backing.set('collections', [
    {
      name: 'Demo-Col',
      subscriptions: ['SubA', 'SubB'],
      process: [
        { type: 'Quick Setting Operator', args: {} },
        { type: 'Script Operator', disabled: false, args: { arguments: {} } },
        { id: 'user-filter', type: 'Regex Filter', args: { keep: true, regex: ['HK'] } },
      ],
    },
  ]);
  const r2 = JSON.parse(runHost({ pwEngine: 'binding' }).content);
  assert.equal(r2.hasEngineOperator, false);
  assert.equal(r2.canRepairEngine, true);
  assert.equal(r2.repairReason, 'backup');

  // 3. CSRF guard: repair without x-proxyflow-action: repair header MUST fail closed
  assert.throws(() => runHost({ pwEngine: 'repair' }, {}), /E_EDITOR_HOST_ROUTE/);

  const repair = () => runHost({ pwEngine: 'repair' }, { 'x-proxyflow-action': 'repair' });
  const binding = backing.get('files')[0].process[0].args.arguments;
  binding.policyFile = 'New-Policy';
  assert.throws(repair, /E_ENGINE_REPAIR_UNAVAILABLE/);
  binding.policyFile = 'Demo-Policy';
  const backup = backing.get('pw.engine-op-backup.v1:Demo-Col');
  const digestBefore = backup.digest;
  backup.digest = 'incorrect';
  assert.throws(repair, /E_ENGINE_REPAIR_UNAVAILABLE/);
  backup.digest = digestBefore;

  // 4. Authorized repair restores intact operator + secretsKey + Quick Setting first + user filter + keeps updated 2 subs (TAG NOT resurrected!)
  const rep = JSON.parse(runHost({ pwEngine: 'repair' }, { 'x-proxyflow-action': 'repair' }).content);
  assert.equal(rep.ok, true);
  assert.equal(rep.repaired, true);
  assert.equal(rep.mode, 'restored-backup');
  assert.equal(rep.subscriptionsCount, 2);
  const colAfter = backing.get('collections')[0];
  assert.deepEqual(colAfter.subscriptions, ['SubA', 'SubB'], 'repair must preserve user subscription edits');
  assert.equal(colAfter.process[0].type, 'Quick Setting Operator');
  assert.equal(colAfter.process[1].id, 'pw-op-engine-pipeline');
  assert.equal(colAfter.process[1].args.arguments.secretsKey, 'secret-base64-key-never-leaked');
  assert.equal(colAfter.process.find(op => op.type === 'Regex Filter')?.id, 'user-filter');
  assert.equal(colAfter.process.filter(op => op.type === 'Script Operator').length, 1, 'wiped empty Script Operator must be removed');

  // 5. Disabled operator -> repairReason === 'disabled' -> re-enables cleanly in place
  colAfter.process[1].disabled = true;
  colAfter.process.shift();
  const r3 = JSON.parse(runHost({ pwEngine: 'binding' }).content);
  assert.equal(r3.hasEngineOperator, false);
  assert.equal(r3.canRepairEngine, true);
  assert.equal(r3.repairReason, 'disabled');
  const rep2 = JSON.parse(runHost({ pwEngine: 'repair' }, { 'x-proxyflow-action': 'repair' }).content);
  assert.equal(rep2.mode, 're-enabled');
  assert.equal(backing.get('collections')[0].process[0].type, 'Quick Setting Operator');
  assert.equal(backing.get('collections')[0].process[1].disabled, false);

  const collection = backing.get('collections')[0];
  const [quick, engine, filter] = collection.process;
  collection.process = [quick, filter, engine];
  runHost({ pwEngine: 'binding' });
  collection.process = [quick, filter];
  assert.equal(JSON.parse(repair().content).mode, 'restored-backup');
  assert.deepEqual(backing.get('collections')[0].process, [quick, filter, engine]);
  const conflict = { ...filter, id: 'different-user-action' };
  backing.get('collections')[0].process = [quick, conflict];
  assert.throws(repair, /E_ENGINE_REPAIR_UNAVAILABLE/);
  assert.deepEqual(backing.get('collections')[0].process, [quick, conflict]);
});

test('pipeline concurrent requests never reuse a different credential or upstream verdict', async () => {
  const run = (password, accepted) => runSubStorePipeline([{
    name: 'JP', type: 'socks5', server: '192.0.2.1', port: 1080, password, _pw: { accepted },
  }], { args: { enableIPLens: false, enableNodeForm: false } });
  const [, b, c] = await Promise.all([run('a', true), run('b', true), run('a', false)]);
  assert.equal(b[0].password, 'b');
  assert.equal(c[0]._pw.accepted, false);
  const runList = path => runSubStorePipeline(Array.from({ length: 101 }, (_, i) => ({
    type: 'vmess', server: '192.0.2.1', port: 443, name: String(i),
    'ws-opts': { path: i === 50 ? path : '/' },
  })), { args: { enableIPLens: false, enableNodeForm: false } });
  const pair = await Promise.all([runList('/a'), runList('/b')]);
  assert.deepEqual(pair, [await runList('/a'), await runList('/b')]);
});

test('overlapping inspection directives and progress stay inside the originating request', async () => {
  const { generate } = await import('../src/substore.mjs');
  const logs = [[], [], []];
  const node = { name: 'JP', type: 'socks5', server: '192.0.2.1', port: 1080 };
  const run = i => runSubStorePipeline([node], {
    args: { enableIPLens: false, policyFile: i === 2 ? 'Other' : 'P' },
    produceArtifact: async () => '["{}"]', $: { info: msg => logs[i].push(msg) },
  });
  let resume;
  const wait = new Promise(resolve => { resume = resolve; });
  const inspect = (i, refreshScope) => generate({
    args: { profileId: 'p', collection: 'Col', mode: 'inspect', policyFile: 'P', refreshScope },
    produceArtifact: async () => {
      if (!i) await wait;
      return { result: await run(i), raw: { S: ['fixture'] } };
    },
  });
  const a = inspect(0, 'full');
  await run(2);
  await inspect(1, 'eip');
  resume();
  await a;
  assert.match(logs[0].join(' '), /refresh=full/);
  assert.match(logs[1].join(' '), /refresh=eip/);
  assert.doesNotMatch(logs[2].join(' '), /refresh=/);
});

test('New installs only report quality until a preset is chosen, retaining custom filters and legacy policies', async () => {
  const { initialWorkspace } = await import('../src/install/initial.mjs');
  const { compile } = await import('../src/compile.mjs');
  const { parseTemplate } = await import('../src/data.mjs');
  const { policyContent, templateContent } = await initialWorkspace();
  const policy = JSON.parse(policyContent);
  const template = parseTemplate(templateContent);
  const nodes = ['clean', 'moderate', 'elevated', 'high_risk', 'failed', 'unknown', 'exempt', 'expired'].map((name, i) => ({
    id: 'n1-' + String(i).repeat(64), protocol: 'ss', name, eligibility: { accepted: true },
    attributes: i < 4 ? { grade: name } : {}, detection: { status: i < 4 ? 'ok' : name },
  }));
  const snapshot = { schemaVersion: 1, kind: 'preview', completeness: 'complete', nodes,
    identityVersion: policy.identityVersion, profileId: policy.profileId };
  const retained = () => {
    const result = compile({ snapshot, policy, template });
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    return result.resources.filter(n => !n.reason).map(n => n.name).sort();
  };
  assert.equal(retained().length, 8);
  assert.equal(policy.workbench.engine.enableIPLens, false);
  assert.equal(policy.workbench.engine.iplens.queryStrategy, 'eco');
  assert.equal(policy.workbench.globalRule, undefined);
  policy.workbench.engine.enableIPLens = true;
  assert.equal(retained().length, 8);
  const { applyQualityPresetToDraft, updateCondition, detectQualityPreset } = await import('../src/editor/filter.mjs');
  const custom = { field: 'name', op: 'not-contains', values: ['clean'] };
  const draft = ensureUnifiedDraft(openFilter({ op: 'and', items: [custom] }));
  const select = id => {
    applyQualityPresetToDraft(draft, id);
    policy.workbench.globalRule = structuredClone(filterTree(draft));
    assert.equal(detectQualityPreset(filterTree(openFilter(policy.workbench.globalRule))), id);
    assert.deepEqual(policy.workbench.globalRule.items[0], custom);
    return retained();
  };
  assert.deepEqual(select('known-risk'), ['elevated', 'exempt', 'expired', 'failed', 'moderate', 'unknown']);
  assert.deepEqual(select('exclude-high-risk'), ['elevated', 'exempt', 'moderate']);
  assert.deepEqual(select('clean-moderate'), ['exempt', 'moderate']);
  assert.equal(select('none').length, 7);
  assert.deepEqual(policy.workbench.globalRule.items, [custom]);
  select('exclude-high-risk');
  policy.workbench.engine.enableIPLens = false;
  assert.equal(retained().length, 7);
  const legacy = { op: 'and', items: [{ op: 'or', items: [
    { field: 'grade', op: 'not-equals', values: ['high_risk'] },
    { field: 'grade', op: 'equals', values: ['unknown'] },
  ] }] };
  policy.workbench.globalRule.items.push({ field: 'name', op: 'contains', values: ['clean'] });
  updateCondition(policy.workbench.globalRule, 'logic:root', 'or', true);
  assert.equal(retained().length, 8);
  policy.workbench.engine.enableIPLens = true;
  assert.equal(retained().length, 4);
  assert.deepEqual(filterTree(openFilter(legacy)), legacy);
  policy.workbench.engine.enableIPLens = true;
  policy.workbench.globalRule = legacy;
  assert.equal(retained().length, 7);
  delete policy.workbench.globalRule;
  assert.equal(retained().length, 8);
  const fd = ensureUnifiedDraft(openFilter());
  for (const mode of ['none', 'exclude-high-risk', 'clean-moderate']) {
    for (const allowFailed of [true, false]) for (const allowUnknown of [true, false]) for (const allowExempt of [true, false]) {
      applyQualityPresetToDraft(fd, mode, { allowFailed, allowUnknown, allowExempt });
      const rule = structuredClone(filterTree(fd));
      policy.workbench.globalRule = rule;
      assert.deepEqual(filterTree(openFilter(rule)), rule);
      const keep = retained();
      assert.equal(keep.includes('failed'), allowFailed);
      assert.equal(keep.includes('unknown'), allowUnknown);
      assert.equal(keep.includes('expired'), allowUnknown);
      assert.equal(keep.includes('exempt'), allowExempt);
      assert.equal(keep.includes('high_risk'), mode === 'none');
      assert.equal(keep.includes('elevated'), mode !== 'clean-moderate');
    }
  }
});

test('The first opt-in skips stored API keys until the user chooses enhanced detection', async () => {
  const { initialWorkspace } = await import('../src/install/initial.mjs');
  const { applyEngineFieldToPolicy, applyEngineActionToPolicy, summarizeSnapshotQuality } = await import('../src/editor/engine-studio.mjs');
  const { selectActiveChannels } = await import('../src/iplens/adapters.mjs');
  const { IPLENS_CONTRACT } = await import('../src/iplens/contract.mjs');
  const policy = JSON.parse((await initialWorkspace()).policyContent);
  const channels = () => selectActiveChannels(IPLENS_CONTRACT,
    parseIPLensConfig({ ...policy.workbench.engine?.iplens, abuseipdb_key: 'fixture-only' }));
  policy.workbench.engine = applyEngineFieldToPolicy(policy, {}, 'eng-enable-iplens', '', true).nextEngine;
  const free = channels();
  assert.equal(free.length, 5);
  assert.ok(free.every(k => k.endsWith('_web')));
  policy.workbench.engine = applyEngineActionToPolicy(policy, {}, 'engine-ip-strategy', 'smart').nextEngine;
  assert.deepEqual(channels().sort(), [...free, 'abuseipdb_api'].sort());
  policy.workbench.engine = applyEngineActionToPolicy(policy, {}, 'engine-ip-strategy', 'eco').nextEngine;
  assert.deepEqual(channels(), free);
  const { counts } = summarizeSnapshotQuality(['unknown', 'expired', 'failed', 'exempt'].map(status => ({ detection: { status } })));
  assert.equal(counts.unknown, 2);
  assert.equal(counts.failed, 1);
  assert.equal(counts.exempt, 1);
});

test('A quality-filtered chain keeps its assignment and resumes only with eligible endpoints', async () => {
  const { initialWorkspace } = await import('../src/install/initial.mjs');
  const { compile } = await import('../src/compile.mjs');
  const { parseTemplate } = await import('../src/data.mjs');
  const { qualityClause } = await import('../src/quality-filter.mjs');
  const { policyContent, templateContent } = await initialWorkspace();
  const policy = JSON.parse(policyContent);
  const template = parseTemplate(templateContent);
  const snapshot = await createSnapshot({ profileId: policy.profileId, admission: 'upstream', capturedAt: new Date().toISOString(),
    data: { raw: { S: ['fixture'] }, result: ['Entry', 'Landing', 'Other'].map((name, i) =>
      ({ name, type: 'socks5', server: '192.0.2.1', port: 1100 + i, _subName: 'S' })) } });
  const [entry, landing, other] = snapshot.nodes;
  const wb = policy.workbench;
  wb.nodeRoles = { [entry.id]: 'front', [landing.id]: 'landing' };
  wb.derived = { 'i1-test': { nodeId: landing.id, name: 'Line', autoName: false } };
  policy.chains = { overrides: { 'i1-test': { kind: 'node', id: entry.id } } };
  policy.groups['国外流量'] = { ...policy.groups['国外流量'], mode: 'hybrid', include: ['i1-test'] };
  const check = reason => {
    const result = compile({ template, policy, snapshot });
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    assert.deepEqual(result.pausedLines.map(line => line.reason), reason ? [reason] : []);
    assert.ok(!result.config.proxies.some(p => p.name === 'Landing'));
    assert.equal(result.config.proxies.find(p => p.name === 'Line')?.['dialer-proxy'], reason ? undefined : 'Entry');
    assert.equal(result.config['proxy-groups'].find(g => g.name === '国外流量').proxies.includes('Line'), !reason);
  };
  check();
  wb.engine.enableIPLens = true;
  entry.detection = { status: 'failed' };
  check();
  wb.globalRule = qualityClause('exclude-high-risk');
  other.attributes.grade = 'clean';
  other.detection = { status: 'ok' };
  check('LANDING_FILTERED');
  // Front-only transit hop (`role === 'front'`) is never an exit IP: exit quality preset does NOT pause it,
  // while keeping Entry strictly out of ordinary exit groups!
  landing.detection = { status: 'exempt' };
  check();
  assert.equal(compile({ template, policy, snapshot }).config['proxy-groups'].find(g => g.name === '国外流量').proxies.includes('Entry'), false);
  entry.detection = { status: 'ok' };
  entry.attributes.grade = 'high_risk';
  check();
  // An ordinary node (`role === 'normal'`) used as fixed front IS still filtered by quality preset until clean or promoted to `front`.
  delete wb.nodeRoles[entry.id];
  check('FRONT_FILTERED');
  wb.nodeRoles[entry.id] = 'front';
  check();
  // Custom non-quality global rules (e.g. source/name exclusion) still apply to `front` hops.
  wb.globalRule = { op: 'and', items: [qualityClause('exclude-high-risk'), { field: 'name', op: 'not-equals', values: ['Entry'] }] };
  check('FRONT_FILTERED');
  wb.globalRule = qualityClause('exclude-high-risk');
  check();
  entry.eligibility.accepted = false;
  check('FRONT_REJECTED');
  assert.equal(wb.globalAllow, undefined);
});

test('Online pre-snapshot save allows valid configuration before first node fetch while blocking structural errors', async () => {
  const { initialWorkspace } = await import('../src/install/initial.mjs');
  const { parseTemplate } = await import('../src/data.mjs');
  const { canSaveOnlineBeforeSnapshot, policyForSave } = await import('../src/editor/persistence.mjs');
  const { policyContent, templateContent } = await initialWorkspace();
  const policy = JSON.parse(policyContent);
  policy.workbench.engine.enableIPLens = true;
  const template = parseTemplate(templateContent);
  const project = { policy, template, snapshot: null };
  assert.equal(canSaveOnlineBeforeSnapshot(project), true);
  assert.throws(() => policyForSave(project), /E_SAVE_CHECK/, 'offline backup save without allowPreSnapshot stays fail-closed');
  assert.deepEqual(JSON.parse(policyForSave(project, undefined, { allowPreSnapshot: true })), policy);
  // Structural errors (such as pending unresolved import or broken rule target) MUST still block pre-snapshot online save
  const pendingProj = structuredClone(project);
  pendingProj.policy.workbench.pendingImport = ['国外流量'];
  assert.equal(canSaveOnlineBeforeSnapshot(pendingProj), false);
  assert.throws(() => policyForSave(pendingProj, undefined, { allowPreSnapshot: true }), /E_SAVE_CHECK/);
  const brokenRuleProj = { ...project, template: { ...template, rules: ['MATCH,MissingGroup'] } };
  assert.equal(canSaveOnlineBeforeSnapshot(brokenRuleProj), false);
  assert.throws(() => policyForSave(brokenRuleProj, undefined, { allowPreSnapshot: true }), /E_SAVE_CHECK/);
});

test('Existing strict presets can start detection without weakening generation or unrelated filters', async () => {
  const { initialWorkspace } = await import('../src/install/initial.mjs');
  const { parseTemplate } = await import('../src/data.mjs');
  const { evaluate } = await import('../src/editor/project.mjs');
  const { policyForSave } = await import('../src/editor/persistence.mjs');
  const { isUnmeasuredSnapshot } = await import('../src/quality-filter.mjs');
  const { writePairJournal, readPairJournal } = await import('../src/editor/local-state.mjs');
  const { policyContent, templateContent } = await initialWorkspace();
  const previous = JSON.parse(policyContent);
  const { qualityClause } = await import('../src/quality-filter.mjs');
  previous.workbench.globalRule = { op: 'and', items: [qualityClause('exclude-high-risk')] };
  const policy = structuredClone(previous);
  policy.workbench.engine.enableIPLens = true;
  const node = { id: 'n1-' + 'a'.repeat(64), protocol: 'ss', name: 'A', eligibility: { accepted: true },
    attributes: {}, detection: { status: 'unknown' } };
  const exemptLanding = { id: 'n1-' + 'b'.repeat(64), protocol: 'ss', name: 'Exempt-Landing', eligibility: { accepted: true },
    attributes: {}, detection: { status: 'exempt' } };
  const project = { policy, template: parseTemplate(templateContent), snapshot: { schemaVersion: 1, kind: 'preview',
    completeness: 'complete', identityVersion: policy.identityVersion, profileId: policy.profileId, nodes: [node] } };
  assert.equal(isUnmeasuredSnapshot(project.snapshot), true);
  assert.equal(evaluate(project).ok, false);
  assert.throws(() => policyForSave(project), /E_SAVE_CHECK/);
  assert.deepEqual(JSON.parse(policyForSave(project, previous)), policy);
  // Even when an exempt landing-only node coexists with unmeasured measurable nodes, first detection can still be saved.
  const withExempt = structuredClone(project);
  withExempt.snapshot.nodes.push(exemptLanding);
  withExempt.policy.workbench.nodeRoles = { [exemptLanding.id]: 'landing' };
  assert.equal(isUnmeasuredSnapshot(withExempt.snapshot), true);
  assert.deepEqual(JSON.parse(policyForSave(withExempt, previous)), withExempt.policy);

  assert.equal(evaluate(project).ok, false);
  assert.throws(() => policyForSave(project, policy), /E_SAVE_CHECK/);
  node.detection.status = 'failed';
  assert.equal(isUnmeasuredSnapshot(project.snapshot), false);
  assert.throws(() => policyForSave(project, previous), /E_SAVE_CHECK/);
  node.detection.status = 'unknown';
  policy.workbench.globalRule.items.push({ field: 'name', op: 'equals', values: ['other'] });
  assert.throws(() => policyForSave(project, previous), /E_SAVE_CHECK/);

  // Pair journal stores optional inline before/after snapshots when within size budget and degrades gracefully when oversized.
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k) };
  const h = '0'.repeat(64);
  const baseJournal = {
    stage: 'template-written', startedAt: '2026-12-29T00:00:00Z', profileId: 'pf',
    policyFile: 'P', templateFile: 'T',
    baselinePolicyDigest: h, baselineTemplateDigest: h, targetPolicyDigest: h, targetTemplateDigest: h,
    targetPolicyContent: policyContent,
    previousTemplateContent: templateContent, previousPolicyContent: policyContent, targetTemplateContent: templateContent,
  };
  writePairJournal(storage, 'k1', baseJournal);
  const restored = readPairJournal(storage, 'k1');
  assert.equal(restored.previousTemplateContent, templateContent);
  assert.equal(restored.targetTemplateContent, templateContent);
  writePairJournal(storage, 'k2', { ...baseJournal, previousTemplateContent: 'x'.repeat(600 * 1024) });
  const compact = readPairJournal(storage, 'k2');
  assert.equal(compact.previousTemplateContent, undefined);
  assert.equal(compact.stage, 'template-written');
});

test('UK preview labels use the same country alias as generation while filtering stays ISO', async () => {
  const { resolveDisplayRegion } = await import('../src/nodeform/formatter.mjs');
  const { extractStructuredTokens } = await import('../src/conditions.mjs');
  assert.equal(resolveDisplayRegion('UK', { consensusCountry: 'GB' }, 'measured-consensus').region, 'UK');
  assert.equal(resolveDisplayRegion('UK', { consensusCountry: 'UK' }, 'measured-consensus').region, 'UK');
  assert.deepEqual(extractStructuredTokens({ attributes: { regionCode: 'UK' } }, 'regionCode'), ['GB']);
});

test('API checks require explicit saved provider, return safe summaries and share the existing daily counter', async () => {
  const { apiDiagnostics } = await import('../src/iplens/api-check.mjs');
  const { createMemoryCache } = await import('../src/iplens/cache.mjs');
  const store = createMemoryCache();
  const sent = [];
  const opts = { store, configured: ['ipinfo'], credential: { access_token: 'fixture-not-a-real-key' },
    transport: async req => {
      sent.push(req);
      return { status: 200, body: JSON.stringify({ ip: '1.1.1.1', country_code: 'AU', asn: 'AS13335' }) };
    } };
  const status = await apiDiagnostics(opts);
  assert.equal(status.apiUsage.ipinfo.used, 0);
  await apiDiagnostics({ ...opts, testId: 'unexpected' });
  assert.equal(sent.length, 0);
  const ok = await apiDiagnostics({ ...opts, testId: 'ipinfo' });
  assert.equal(sent.length, 1);
  assert.equal(ok.testResult, 'parsed');
  assert.equal(ok.apiUsage.ipinfo.used, 1);
  assert.equal(JSON.stringify(ok).includes('fixture-not-a-real-key'), false);
  const rejected = await apiDiagnostics({ ...opts, testId: 'ipinfo', transport: async () => ({ status: 401, body: 'fixture-not-a-real-key' }) });
  assert.equal(rejected.testResult, 'denied');
  assert.equal(JSON.stringify(rejected).includes('fixture-not-a-real-key'), false);
  const day = new Date().toISOString().slice(0, 10);
  store.set('pw:iplens:v2:default:quota:' + day + ':ipinfo_api', { day, count: ok.apiUsage.ipinfo.cap });
  assert.equal((await apiDiagnostics({ ...opts, testId: 'ipinfo' })).testResult, 'limit');
  assert.equal(sent.length, 1);
  const separate = { ...opts, settings: { scope: ' secondary ' } };
  assert.equal((await apiDiagnostics({ ...separate, testId: 'ipinfo' })).testResult, 'parsed');
  assert.equal(store.get('pw:iplens:v2:secondary:quota:' + day + ':ipinfo_api').count, 1);
  assert.equal((await apiDiagnostics(opts)).apiUsage.ipinfo.used, ok.apiUsage.ipinfo.cap);
  assert.deepEqual((await apiDiagnostics({ ...opts, settings: { dailyQuotaGuard: 'off' } })).apiUsage, {});
});

test('review-051: releaseOrder, downgrade prevention, repair detection, and unknown-version safety', async () => {
  const { createHash } = await import('node:crypto');
  const { releaseOrder, checkForWorkbenchUpgrade, fetchVerifiedWorkbenchUpgrade } = await import('../src/upgrade.mjs');
  const { renderOpsTabSection } = await import('../src/editor/ops-center.mjs');

  assert.equal(releaseOrder('0.5.10', '0.5.9'), 1);
  assert.equal(releaseOrder('0.5.1', '0.5.1'), 0);
  assert.equal(releaseOrder('v0.5.0', '0.5.1'), -1);
  assert.equal(releaseOrder('0.5.1', '0.5.1-rc.2'), 1);
  assert.equal(releaseOrder('0.5.1-rc.2', '0.5.1-rc.1'), 1);
  assert.equal(releaseOrder('invalid', '0.5.1'), null);
  assert.equal(releaseOrder('0.5.1-rc.01', '0.5.1-rc.1'), null);

  const sha = text => createHash('sha256').update(text).digest('hex');
  const makeBundle = ver => {
    const policy = `// Proxy Workflow ${ver} file bundle\nconst core = 1;\n`;
    const coreTrimSha = sha(policy.trim());
    const entry = `// entry ${coreTrimSha}\n`;
    const html = `<html><body>wb ${ver}</body></html>\n`;
    const htmlTrimSha = sha(html.trim());
    const host = `// host ${htmlTrimSha}\n`;
    const pipe = `// ProxyFlow Unified Pipeline v${ver}\n`;
    const files = { 'policy.js': policy, 'entry.js': entry, 'editor.html': html, 'host-editor.js': host, 'proxyflow-pipeline.js': pipe };
    const artifacts = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, {
      bytes: Buffer.byteLength(v), sha256: sha(v), trimmedSha256: sha(v.trim()),
    }]));
    return { files, manifest: { schemaVersion: 1, version: ver, artifacts } };
  };

  const b050 = makeBundle('0.5.0');
  const b051 = makeBundle('0.5.1');
  const makeStore = (ver, coreOverride) => {
    const b = ver === '0.5.0' ? b050 : b051;
    const mem = new Map([
      ['files', [
        { name: 'PF-Core', content: coreOverride ?? b.files['policy.js'], process: [] },
        { name: 'PF-Output', content: '', process: [{ type: 'Script Operator', args: { mode: 'script', content: b.files['entry.js'], arguments: { bundleFile: 'PF-Core', policyFile: 'PF-Policy' } } }] },
        { name: 'PF-Snapshot', content: '', process: [{ type: 'Script Operator', args: { mode: 'script', content: b.files['entry.js'], arguments: { mode: 'snapshot', bundleFile: 'PF-Core', outputFile: 'PF-Output' } } }] },
        { name: 'PF-Workbench', content: b.files['editor.html'], process: [{ type: 'Script Operator', args: { mode: 'script', content: b.files['host-editor.js'], arguments: { outputFile: 'PF-Output', snapshotFile: 'PF-Snapshot' } } }] },
      ]],
      ['collections', [
        { name: 'PF-Col', process: [{ type: 'Script Operator', args: { mode: 'script', content: b.files['proxyflow-pipeline.js'], arguments: { policyFile: 'PF-Policy' } } }] },
      ]],
      ['pw:upgrade:backup:v1:pf:PF-Output', { schemaVersion: 1, fromVersion: '0.4.9', toVersion: '0.5.1', savedAt: '2026-12-30T00:00:00Z' }],
    ]);
    return {
      mem,
      read: k => mem.get(k),
      write: (v, k) => { mem.set(k, v); return true; },
    };
  };

  const mockFetch = (tag, bundle) => async url => {
    const s = String(url);
    if (s.endsWith('/releases/latest')) return new Response(JSON.stringify({ tag_name: tag, name: `ProxyFlow ${tag}` }), { status: 200 });
    if (s.endsWith('/release-manifest.json')) return new Response(JSON.stringify(bundle.manifest), { status: 200 });
    const name = s.split('/').pop();
    if (bundle.files[name]) return new Response(bundle.files[name], { status: 200 });
    return new Response('not found', { status: 404 });
  };

  const baseArgs = store => ({
    repo: 'example/ProxyFlow', store, profileId: 'pf',
    outputFile: 'PF-Output', snapshotFile: 'PF-Snapshot', bundleFile: 'PF-Core', collection: 'PF-Col', policyFile: 'PF-Policy',
  });

  // 1. Installed 0.5.1 vs remote 0.5.0 -> never flagged as an update, fetch refuses downgrade without touching rollback backup
  const store051 = makeStore('0.5.1');
  const incomplete = structuredClone(b051);
  delete incomplete.manifest.artifacts['entry.js'];
  const incompleteCheck = await checkForWorkbenchUpgrade({ ...baseArgs(store051), fetchFn: mockFetch('v0.5.1', incomplete) });
  assert.equal(incompleteCheck.ok, false);
  const downgradeCheck = await checkForWorkbenchUpgrade({ ...baseArgs(store051), fetchFn: mockFetch('v0.5.0', b050) });
  assert.equal(downgradeCheck.ok, true);
  assert.equal(downgradeCheck.hasUpdate, false);
  assert.equal(downgradeCheck.currentNewer, true);
  assert.equal(downgradeCheck.repair, false);
  assert.match(renderOpsTabSection('upgrade', { upgradeRepo: 'example/ProxyFlow', upgradeResult: downgradeCheck }, {}, { online: true }).content, /比发布版 v0\.5\.0 更新/);

  const downgradeFetch = await fetchVerifiedWorkbenchUpgrade({ ...baseArgs(store051), tag: 'v0.5.0', fetchFn: mockFetch('v0.5.0', b050) });
  assert.equal(downgradeFetch.ok, false);
  assert.match(downgradeFetch.error, /较旧/);
  assert.equal(store051.mem.get('pw:upgrade:backup:v1:pf:PF-Output').fromVersion, '0.4.9', 'existing rollback backup must remain untouched');

  // 2. Same version 0.5.1 with modified local bytes -> repair mode
  const storeModified = makeStore('0.5.1', b051.files['policy.js'] + '\n');
  const repairCheck = await checkForWorkbenchUpgrade({ ...baseArgs(storeModified), fetchFn: mockFetch('v0.5.1', b051) });
  assert.equal(repairCheck.ok, true);
  assert.equal(repairCheck.hasUpdate, false);
  assert.equal(repairCheck.repair, true);
  assert.match(renderOpsTabSection('upgrade', { upgradeRepo: 'example/ProxyFlow', upgradeResult: repairCheck }, {}, { online: true }).content, /安装内容与发布版不同，可修复/);

  // 3. Tag / manifest mismatch -> rejected
  const mismatchCheck = await checkForWorkbenchUpgrade({ ...baseArgs(store051), fetchFn: mockFetch('v0.5.2', b051) });
  assert.equal(mismatchCheck.ok, false);
  assert.match(mismatchCheck.error, /不一致/);

  // 4. Unrecognized installed version -> shows diff only, hasUpdate=false, fetch refuses blind apply
  const storeUnver = makeStore('0.5.1', '// custom unversioned core\n');
  const unknownCheck = await checkForWorkbenchUpgrade({ ...baseArgs(storeUnver), fetchFn: mockFetch('v0.5.1', b051) });
  assert.equal(unknownCheck.ok, true);
  assert.equal(unknownCheck.unknownOrder, true);
  assert.equal(unknownCheck.hasUpdate, false);
});

test('review-051: provider companion template lookahead isolation, manual allowlist safety, and unified privacy copy', async () => {
  const { buildPortableTemplate, buildProviderTemplate } = await import('../src/portable-template.mjs');
  const { TEMPLATE_EXPORT_PRIVACY_NOTE, describeTemplateExportNotice, describeFooterSaveState } = await import('../src/editor/output.mjs');

  const n1 = 'n1-' + 'a'.repeat(64);
  const template = {
    mode: 'rule',
    secret: 'user-local-secret',
    authentication: ['user:pass'],
    'proxy-groups': [
      { name: 'TwoTags', type: 'select' },
      { name: 'SameText', type: 'select' },
      { name: 'ExactWithPart', type: 'select' },
      { name: 'RegexAltAndTag', type: 'select' },
      { name: 'ManualOnly', type: 'select' },
      { name: 'UnsupportedOnly', type: 'select' },
    ],
    rules: ['MATCH,TwoTags'],
  };
  const policy = {
    schemaVersion: 2, profileId: 'p', identityVersion: 'native-sha256-v1', revision: 1,
    groups: { ManualOnly: { include: [n1] } },
    workbench: {
      memberships: {
        TwoTags: { rule: { op: 'and', items: [{ field: 'regionCode', op: 'equals', values: ['JP'] }, { field: 'lineType', op: 'equals', values: ['BGP'] }] } },
        SameText: { rule: { op: 'and', items: [{ field: 'regionCode', op: 'equals', values: ['JP'] }, { field: 'name', op: 'contains', values: ['JP'] }] } },
        ExactWithPart: { rule: { op: 'and', items: [{ field: 'name', op: 'equals', values: ['JP BGP'] }, { field: 'name', op: 'contains', values: ['BGP'] }] } },
        RegexAltAndTag: { rule: { op: 'and', items: [{ field: 'name', op: 'regex', values: ['HK|JP'] }, { field: 'lineType', op: 'equals', values: ['BGP'] }] } },
        ManualOnly: {},
        UnsupportedOnly: { rule: { op: 'and', items: [{ field: 'ipType', op: 'equals', values: ['residential'] }] } },
      },
    },
  };

  const built = buildProviderTemplate({ template, policy });
  const portable = buildPortableTemplate({ template, policy });
  const byName = Object.fromEntries(built.config['proxy-groups'].map(g => [g.name, g]));

  // Conjunctions with shared separator, overlapping text, exact+part, and regex alternation match '🔵 JP BGP' and reject 'Other Node'
  for (const gName of ['TwoTags', 'SameText', 'ExactWithPart', 'RegexAltAndTag']) {
    const rawFilter = byName[gName].filter;
    assert.ok(rawFilter.startsWith('(?i)'), gName);
    const jsRe = new RegExp(rawFilter.slice(4), 'i');
    const sampleHit = gName === 'ExactWithPart' ? 'JP BGP' : '🔵 JP BGP';
    assert.equal(jsRe.test(sampleHit), true, `${gName} must match ${sampleHit} (${rawFilter})`);
    assert.equal(jsRe.test('Other Node'), false, `${gName} must not match Other Node`);
    assert.equal(jsRe.test('🔵 US IPLC'), false, `${gName} must not match US IPLC`);
  }

  // ManualOnly must NEVER silently widen to `use: [proxy1]` (all provider nodes)
  assert.equal(byName.ManualOnly.use, undefined);
  assert.deepEqual(byName.ManualOnly.proxies, ['REJECT']);
  assert.ok(built.downgrades.some(d => d.group === 'ManualOnly'));

  // UnsupportedOnly must disable dynamic provider instead of pulling unfiltered nodes
  assert.equal(byName.UnsupportedOnly.use, undefined);
  assert.deepEqual(byName.UnsupportedOnly.proxies, ['REJECT']);
  assert.ok(built.downgrades.some(d => d.group === 'UnsupportedOnly'));

  // Privacy notice unified across headers and all 3 export notices; user runtime fields preserved
  assert.equal(built.config.secret, 'user-local-secret');
  assert.ok(built.yaml.includes(TEMPLATE_EXPORT_PRIVACY_NOTE));
  assert.ok(portable.yaml.includes(TEMPLATE_EXPORT_PRIVACY_NOTE));
  for (const kind of ['portable', 'provider', 'overlaid-template']) {
    const msg = describeTemplateExportNotice(kind, { groupCount: 6, keyCount: 2 });
    assert.ok(msg.includes(TEMPLATE_EXPORT_PRIVACY_NOTE), kind);
    assert.equal(msg.includes('零隐私泄露'), false, kind);
  }

  // Footer save state never reports green "正式方案已保存" on cold start, connection error, or unconfirmed offline download
  const cold = describeFooterSaveState({ current: null, online: null, hasTemplate: false });
  assert.equal(cold.mainText, '尚未载入模板');
  assert.notEqual(cold.mainClass, 'good-text');

  const connErr = describeFooterSaveState({ current: null, online: {}, connectionStatus: '连接待核对', hasTemplate: false });
  assert.equal(connErr.mainText, '连接待核对');
  assert.equal(connErr.mainClass, 'error');

  const pendingDl = describeFooterSaveState({ current: null, online: null, hasTemplate: true, awaitingBackup: true, hasPendingChanges: true, canPersistSave: true });
  assert.equal(pendingDl.label, '重新下载');
  assert.equal(pendingDl.mainText, '已发起下载，请检查备份文件');
  assert.equal(pendingDl.mainClass, 'pendingtext');
});

test('review-051: large 900-node snapshot parity, forward-compatible detail fields, and concurrent save serialization', async () => {
  const { readSnapshot } = await import('../src/editor/project.mjs');
  const { persistentSnapshots } = await import('../src/snapshots.mjs');
  const { nativeWorkspace } = await import('../src/editor/substore.mjs');
  const { diagnosticHTML, feedbackText } = await import('../src/editor/feedback.mjs');

  const active = {
    profileId: 'lab', outputFile: 'Lab-Output', snapshotFile: 'Lab-Snapshot',
    bundleFile: 'Lab-Core', collection: 'Lab-Collection', policyFile: 'Lab-Policy', templateFile: 'Lab-Template',
    admission: 'upstream',
  };
  const makeNode = (i, extraDetails = false) => ({
    id: 'n1-' + i.toString(16).padStart(64, '0'),
    name: `🔵 🇯🇵 JP ${i}`,
    protocol: 'socks5',
    sourceId: 'SubA',
    detection: {
      status: 'ok', provider: 'iplens', checkedAt: '2026-12-31T00:00:00.000Z',
    },
    eligibility: { accepted: true },
    attributes: {
      country: 'JP', regionCode: 'JP', grade: 'moderate', ipType: 'datacenter', riskScore: 22, riskModel: 'iplens-v3',
      qualityProfile: {
        confidence: 'high', sourceCount: 8,
        ...(extraDetails ? { futureModelNote: 'v3.1-extra' } : {}),
        breakdown: [
          { source: 'SC', score: 12, level: 'Clean', ...(extraDetails ? { rawWeight: 1 } : {}) },
          { source: 'AB', score: 0, level: 'Clean' },
          { source: 'IQ', score: 15, level: 'Clean' },
          { source: 'OK', score: 35, level: 'Clean' },
        ],
        signals: [{ category: 'datacenter', kind: 'trait', sources: ['IPInfo', 'IPOK'], ...(extraDetails ? { note: 'dc' } : {}) }],
        indicators: { abuseReports: 0, vtMalicious: 0, ...(extraDetails ? { futureCount: 0 } : {}) },
        byChannel: [
          { source: 'SC', channel: 'scamalytics_api', state: 'ok', country: 'JP', score: '12', flags: ['dc'], ...(extraDetails ? { latencyMs: 80 } : {}) },
          { source: 'AB', channel: 'abuseipdb_api', state: 'ok', country: 'JP', score: '0', flags: [] },
          { source: 'IQ', channel: 'ipqs_api', state: 'ok', country: 'JP', score: '15', flags: [] },
          { source: 'II', channel: 'ipinfo_web', state: 'ok', country: 'JP', flags: ['hosting'] },
          { source: 'IW', channel: 'ipwhois_web', state: 'ok', country: 'JP', flags: [] },
          { source: 'OK', channel: 'ipok_web', state: 'ok', country: 'JP', score: '35', flags: [] },
          { source: 'IX', channel: 'ipxal_web', state: 'ok', country: 'JP', flags: [] },
          { source: 'DB', channel: 'dbip_web', state: 'ok', country: 'JP', flags: [] },
        ],
      },
    },
  });

  // 1. 900 nodes with 8-source details (>160k JSON entries, ~1.4-1.8 MB) succeeds in BOTH backend store and workbench readSnapshot
  const bigSnapshot = {
    kind: 'preview', schemaVersion: 1, profileId: 'lab', identityVersion: 'native-sha256-v1',
    admission: 'upstream', completeness: 'complete', capturedAt: '2026-12-31T00:00:00.000Z', revision: 1,
    generation: {
      fileName: 'Lab-Output', collection: 'Lab-Collection', policyFile: 'Lab-Policy', templateFile: 'Lab-Template',
    },
    nodes: Array.from({ length: 900 }, (_, i) => makeNode(i, true)),
  };
  const bigText = JSON.stringify(bigSnapshot);
  assert.ok(Buffer.byteLength(bigText) > 900_000 && Buffer.byteLength(bigText) < 1_900_000);

  const backing = new Map([
    ['files', [
      { name: 'Lab-Output', process: [{ type: 'Script Operator', args: { mode: 'script', arguments: {
        profileId: 'lab', templateFile: 'Lab-Template', policyFile: 'Lab-Policy',
        collection: 'Lab-Collection', bundleFile: 'Lab-Core', snapshotFile: 'Lab-Snapshot', admission: 'upstream',
      } } }] },
      { name: 'Lab-Template', content: 'proxy-groups: []' },
      { name: 'Lab-Policy', content: '{"revision":1}' },
    ]],
  ]);
  const ps = persistentSnapshots({ read: k => backing.get(k), write: (v, k) => { backing.set(k, v); return true; } }, 'snap-key');
  assert.equal(ps.remember(bigSnapshot, 100, backing.get('files')[0].process[0].args.arguments, 'proxy-groups: []', '{"revision":1}'), true);

  const parsedBig = readSnapshot(bigText, active);
  assert.equal(parsedBig.nodes.length, 900);
  assert.throws(() => readSnapshot('{', active), /E_ONLINE_SNAPSHOT_FORMAT/);

  // Strict identity fields still reject unknown properties
  assert.throws(() => readSnapshot(JSON.stringify({ ...bigSnapshot, nodes: [makeNode(1)], unexpectedTopField: 1 }), active), /E_ONLINE_SNAPSHOT_FORMAT/);
  assert.throws(() => readSnapshot(JSON.stringify({ ...bigSnapshot, generation: { ...bigSnapshot.generation, unexpectedBinding: 'x' }, nodes: [makeNode(1)] }), active), /E_ONLINE_SNAPSHOT_FORMAT/);
  assert.throws(() => readSnapshot(JSON.stringify({ ...bigSnapshot, nodes: [{ ...makeNode(1), unexpectedNodeRoot: true }] }), active), /E_ONLINE_SNAPSHOT_FORMAT/);

  // Conflict & snapshot-newer feedback offer actionable recovery controls
  const conflictHtml = diagnosticHTML([{ code: 'E_ONLINE_CONFLICT', severity: 'error' }]);
  assert.match(conflictHtml, /下载我的修改/);
  assert.match(conflictHtml, /重新读取/);
  assert.match(feedbackText({ code: 'E_SNAPSHOT_TOO_LARGE' }), /方案和模板已正常载入/);
  assert.match(feedbackText({ code: 'E_SNAPSHOT_NEWER' }), /节点数据比当前方案更新/);

  // 2. Concurrent saves from two workspace clients serialize before baseline read so the second rejects with E_ONLINE_CONFLICT
  const entrySrc = 'const entry = 1;';
  const serverFiles = new Map([
    ['Lab-Output', { name: 'Lab-Output', source: 'local', content: '', process: [{ type: 'Script Operator', args: { mode: 'script', content: entrySrc, arguments: {
      profileId: 'lab', policyFile: 'Lab-Policy', templateFile: 'Lab-Template', collection: 'Lab-Collection', bundleFile: 'Lab-Core', snapshotFile: 'Lab-Snapshot',
    } } }] }],
    ['Lab-Snapshot', { name: 'Lab-Snapshot', source: 'local', content: '', process: [{ type: 'Script Operator', args: { mode: 'script', content: entrySrc, arguments: {
      mode: 'snapshot', profileId: 'lab', bundleFile: 'Lab-Core', outputFile: 'Lab-Output',
    } } }] }],
    ['Lab-Policy', { name: 'Lab-Policy', source: 'local', content: '{"revision":1,"tag":"base"}', process: [] }],
    ['Lab-Template', { name: 'Lab-Template', source: 'local', content: 'proxy-groups: []\n', process: [] }],
  ]);
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(String(url));
    if (u.pathname.startsWith('/api/wholeFile/')) {
      const name = decodeURIComponent(u.pathname.slice('/api/wholeFile/'.length));
      return Response.json({ data: structuredClone(serverFiles.get(name)) });
    }
    if (u.pathname === '/api/file/Lab-Snapshot') return Response.json({ code: 'E_NO_SNAPSHOT' });
    if (u.pathname === '/api/file/Lab-Policy' && opts.method === 'PATCH') {
      await new Promise(r => setTimeout(r, 25));
      const patch = JSON.parse(opts.body);
      serverFiles.set('Lab-Policy', { ...serverFiles.get('Lab-Policy'), content: patch.content });
      return Response.json({ status: 'success' });
    }
    throw new Error('unexpected url ' + u.pathname);
  };
  try {
    const loc = new URL('http://127.0.0.1:3000/api/file/Lab-Workbench');
    const cfg = { outputFile: 'Lab-Output', snapshotFile: 'Lab-Snapshot' };
    const clientA = nativeWorkspace(loc, cfg, entrySrc);
    const clientB = nativeWorkspace(loc, cfg, entrySrc);
    const [loadedA, loadedB] = await Promise.all([clientA.load(), clientB.load()]);

    const [resA, resB] = await Promise.allSettled([
      clientA.save(loadedA.active, loadedA.policyFile, loadedA.templateFile.content, '{"revision":2,"tag":"A"}'),
      clientB.save(loadedB.active, loadedB.policyFile, loadedB.templateFile.content, '{"revision":2,"tag":"B"}'),
    ]);
    const fulfilled = [resA, resB].filter(r => r.status === 'fulfilled');
    const rejected = [resA, resB].filter(r => r.status === 'rejected');
    assert.equal(fulfilled.length, 1, 'exactly one concurrent writer may succeed');
    assert.equal(rejected.length, 1, 'stale concurrent writer must be rejected');
    assert.match(String(rejected[0].reason?.detail || rejected[0].reason?.message), /E_ONLINE_CONFLICT/);
    assert.equal(JSON.parse(serverFiles.get('Lab-Policy').content).tag, 'A');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('review-051: severe aggregator flag source attribution, unrated explanation, and minTrustSources warning', async () => {
  const { renderNodeQualityReportHTML } = await import('../src/editor/engine-studio.mjs');
  const { runIPLens } = await import('../src/iplens/engine.mjs');
  const { createMemoryCache } = await import('../src/iplens/cache.mjs');
  const { RISK_MODEL } = await import('../src/iplens/schema.mjs');
  const { readQuality } = await import('../src/quality.mjs');

  const severeHtml = renderNodeQualityReportHTML({
    detection: { status: 'ok' },
    attributes: {
      grade: 'high_risk', riskScore: 80, riskModel: RISK_MODEL,
      qualityProfile: {
        sourceCount: 1, confidence: 'low',
        breakdown: [{ source: 'OK', score: 85, level: 'Risk' }],
        signals: [{ category: 'tor', kind: 'malicious', sources: ['IPOK'] }],
      },
    },
  });
  assert.match(severeHtml, /汇总站的分数只作参考；检测到 Tor 或攻击源标记（来源：IPOK），直接判为高风险/);

  const unratedHtml = renderNodeQualityReportHTML({
    detection: { status: 'ok' },
    attributes: {
      grade: 'unknown', riskScore: null, riskModel: RISK_MODEL,
      qualityProfile: {
        sourceCount: 1, confidence: 'low',
        breakdown: [{ source: 'OK', score: 35, level: 'Clean' }],
        signals: [],
      },
    },
  });
  assert.match(unratedHtml, /已有地区和网络信息，缺少核心信誉数据/);

  const warnLogs = [];
  const res = await runIPLens(
    [{ name: 'JP Clean', type: 'socks5', server: '192.0.2.55', port: 1080, _subName: 'Sub' }],
    {
      args: {
        channelProfile: 'custom',
        enabledChannels: 'scamalytics_api,abuseipdb_api,dbip_web',
        scamalytics_key: 'k', scamalytics_username: 'u', scamalytics_node: 'api11', abuseipdb_key: 'k2',
        minTrustSources: 4,
      },
      cache: createMemoryCache(),
      produce: arr => arr,
      metaController: { async start() { return { pid: 1, proxies: ['mock://192.0.2.55:1080'] }; }, async stop() {} },
      transport: async req => {
        if (/ipify|icanhazip|ident/.test(req.url)) return { status: 200, body: '198.51.100.55' };
        if (req.channel === 'scamalytics_api') return { status: 200, body: JSON.stringify({ scamalytics: { ip: '198.51.100.55', mode: 'live', status: 'ok', scamalytics_score: 2, scamalytics_risk: 'low' } }) };
        if (req.channel === 'abuseipdb_api') return { status: 200, body: JSON.stringify({ data: { ipAddress: '198.51.100.55', abuseConfidenceScore: 0, countryCode: 'JP' } }) };
        if (req.channel === 'dbip_web') return { status: 200, body: JSON.stringify({ demoInfo: { ipAddress: '198.51.100.55', countryCode: 'JP', threatLevel: 'low' } }) };
        return { status: 404, body: '{}' };
      },
      log: (lvl, msg) => { if (lvl === 'warn') warnLogs.push(msg); },
    },
  );
  assert.equal(readQuality(res.proxies[0], Date.now()).attributes.grade, 'moderate', 'minTrustSources=4 must not silently relax to clean with only 3 core groups');
  assert.ok(warnLogs.some(m => m.includes('判为纯净所需的核心证据组数当前设为 4') && m.includes('最多 3 组')));
});
