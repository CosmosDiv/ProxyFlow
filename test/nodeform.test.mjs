import assert from 'node:assert/strict';
import test from 'node:test';
import {
  NODEFORM_CONFIG_SCHEMA,
  NODEFORM_PRESETS,
  defaultNodeFormConfigObject,
  parseTemplateToBlocks,
  serializeBlocksToTemplate,
  serializeNodeFormArgs,
} from '../src/nodeform/schema.mjs';
import { previewNodeForm, runNodeForm } from '../src/nodeform/engine.mjs';
import { readQuality } from '../src/quality.mjs';

const sampleProxies = () => [
  {
    name: '🇯🇵 JP-日本东京 BGP-[美西转]-01-1x',
    type: 'vless',
    server: '198.51.100.1',
    port: 443,
    uuid: '00000000-0000-0000-0000-000000000001',
    _subName: 'AlphaNet',
  },
  {
    name: '🇺🇸 US Fixed 1 5.08 GB NF ˣ²',
    type: 'trojan',
    server: '198.51.100.2',
    port: 443,
    password: 'pw-1',
    _subName: 'AlphaNet',
  },
  {
    name: 'Egress 1 TLS',
    type: 'ss',
    server: '198.51.100.3',
    port: 8388,
    cipher: 'aes-128-gcm',
    password: 'pw-2',
    _subName: 'RailSub',
  },
  {
    name: 'APAC 3 FRA',
    type: 'socks5',
    server: '198.51.100.4',
    port: 1080,
    _subName: 'RailSub',
  },
  {
    name: '官网公告 剩余流量 100 GB',
    type: 'socks5',
    server: '198.51.100.5',
    port: 1080,
    _subName: 'RailSub',
  },
];

test('NodeForm modern default preset cleans redundant flags/codes/tags while preserving immutable originalName', async () => {
  const result = await runNodeForm(sampleProxies(), {
    args: { excludeKeywords: '官网|公告|剩余流量' },
  });
  assert.equal(result.proxies.length, 4);
  const [jp, us, egress, apac] = result.proxies;

  // Modern default: single-space compact format (flag + region + cleaned tail + route/multiplier, no repeated tokens!)
  assert.equal(jp.name, '🇯🇵 JP 东京 美西转 01 BGP 1x');
  assert.equal(jp._pw.display.originalName, '🇯🇵 JP-日本东京 BGP-[美西转]-01-1x');
  assert.equal(us.name, '🇺🇸 US Fixed 1 5.08 GB Stream 2x');
  // TLS is never misparsed as Timor-Leste (TL)
  assert.equal(egress._pw.declared.nodeform.region, 'Unknown');
  assert.equal(apac._pw.declared.nodeform.region, 'Unknown');

  // Keep preset extracts _pw.declared without changing any display name
  const kept = await runNodeForm([sampleProxies()[0]], { args: { preset: 'keep' } });
  assert.equal(kept.proxies[0].name, sampleProxies()[0].name);
  assert.equal(kept.proxies[0]._pw.declared.country, 'JP');
});

test('NodeForm V2.1.6 compatibility preset: relay suppression, GB traffic guard, ambiguous FRA, manual Egress, and Mihomo V5.0.1 regex match', async () => {
  const result = await runNodeForm(sampleProxies(), {
    args: {
      preset: 'v21',
      '默认标签': '大流量',
      '排除': '官网|公告|剩余流量',
      '固定IP': 'Fixed',
      '家宽': 'Egress',
      '美国': 'Egress',
      '专用落地': 'Egress',
    },
  });

  assert.equal(result.summary.inputCount, 5);
  assert.equal(result.summary.excludedCount, 1);
  assert.equal(result.proxies.length, 4);

  const [jp, us, egress, apac] = result.proxies;
  assert.equal(jp.name, 'JP @AlphaNet Bulk·BGP·1x｜🇯🇵 JP-日本东京 BGP-[美西转]-01-1x');
  assert.equal(us.name, 'US @AlphaNet StaticIP·Bulk·Stream·2x｜🇺🇸 US Fixed 1 5.08 GB NF ˣ²');
  assert.equal(egress.name, 'US @RailSub ResIP·Bulk·Egress｜Egress 1 TLS');
  assert.equal(apac.name, 'Unknown @RailSub Bulk｜APAC 3 FRA');

  const filterEgress = /^US @(?!Chain-)[^ ｜]+(?=[^｜]*[ ·]Egress(?:[·｜]|$)).*$/i;
  const filterJpBulk = /^JP @[^ ｜]+(?=[^｜]*[ ·]Bulk(?:[·｜]|$))(?=[^｜]*[ ·]1x(?:[·｜]|$)).*$/i;
  assert.match(egress.name, filterEgress);
  assert.doesNotMatch(us.name, filterEgress);
  assert.match(jp.name, filterJpBulk);

  assert.equal(egress._pw.declared.country, 'US');
  assert.equal(egress._pw.declared.nodeform.egress, true);
  assert.equal(egress._pw.attributes, undefined);
  const q = readQuality(egress, Date.now());
  assert.equal(q.attributes.country, null);
  assert.equal(q.attributes.declaredCountry, 'US');
  assert.equal(q.detection.status, 'unknown');
});

test('NodeForm preserves _pw.accepted=false and _pw.attributes without resurrecting rejected nodes', async () => {
  const input = [
    {
      name: 'US Home 01',
      type: 'socks5',
      server: '198.51.100.10',
      port: 1080,
      _subName: 'SubA',
      _pw: {
        schemaVersion: 1,
        status: 'ok',
        provider: 'iplens',
        path: 'direct',
        pathId: 'a'.repeat(64),
        checkedAt: '2026-12-19T00:00:00.000Z',
        expiresAt: '2026-12-20T00:00:00.000Z',
        simulated: false,
        accepted: false,
        attributes: { country: 'DE', ipType: 'datacenter', riskScore: 95 },
        iplens: { qualityVerdict: 'Risk', networkIdentity: 'HostIP', geoConsensus: { country: 'DE', votes: 3, valid: 4 } },
      },
    },
  ];

  const out = await runNodeForm(input, {
    args: { preset: 'v21', regionSource: 'measured-consensus', measuredTags: 'quality+identity' },
    now: Date.parse('2026-12-19T12:00:00.000Z'),
  });

  assert.equal(out.proxies[0]._pw.accepted, false);
  assert.equal(out.proxies[0]._pw.attributes.country, 'DE');
  assert.equal(out.proxies[0]._pw.declared.country, 'US');
  assert.match(out.proxies[0].name, /^DE @SubA Risk·HostIP｜US Home 01$/);
});

test('NodeForm idempotency, stable short ID across renames, and IPLens tag preservation', async () => {
  const baseNode = {
    name: '香港 IEPL 01',
    type: 'trojan',
    server: '198.51.100.20',
    port: 443,
    password: 'secret-token',
    _subName: 'CloudSub',
  };

  const run1 = await runNodeForm([baseNode], { args: { preset: 'v21', keepOriginal: 0 } });
  const shortId1 = run1.proxies[0]._pw.display.shortId;
  assert.match(shortId1, /^#[0-9A-F]{6}$/);

  const renamedInput = { ...baseNode, name: 'HK-NewDisplayName-99' };
  const runRenamed = await runNodeForm([renamedInput], { args: { preset: 'v21', keepOriginal: 0 } });
  assert.equal(runRenamed.proxies[0]._pw.display.shortId, shortId1);

  const afterIplens = {
    ...run1.proxies[0],
    name: run1.proxies[0].name.replace('IEPL', 'Trust·ISPIP·IEPL'),
  };
  const run2 = await runNodeForm([afterIplens], { args: { preset: 'v21', keepOriginal: 0 } });
  assert.equal(run2.proxies[0].name, afterIplens.name);
  assert.equal(run2.proxies[0]._pw.display.originalName, '香港 IEPL 01');
});

test('NodeForm presets (minimal, compact, custom), protectKeywords, exclude-all safety, reference rewriting, and TLS guard', async () => {
  const proxies = [
    { name: 'HK Front 1', type: 'socks5', server: '198.51.100.31', port: 1080, _subName: 'NetA' },
    { name: 'US Exit 1', type: 'socks5', server: '198.51.100.32', port: 1080, 'dialer-proxy': 'HK Front 1', _subName: 'NetA' },
    { name: 'KeepMe-Special-01', type: 'socks5', server: '198.51.100.33', port: 1080, _subName: 'NetA' },
  ];

  const excludedAll = await runNodeForm(proxies, { args: { excludeKeywords: 'HK|US|KeepMe' } });
  assert.equal(excludedAll.proxies.length, 3);
  assert.ok(excludedAll.diagnostics.some(d => d.code === 'W_NODEFORM_EXCLUDE_ALL_CANCELLED'));

  const minimal = await runNodeForm(proxies, {
    args: { preset: 'minimal', protectKeywords: 'KeepMe' },
  });
  assert.equal(minimal.proxies[0].name, '🇭🇰 HK Front 1');
  assert.equal(minimal.proxies[1].name, '🇺🇸 US Exit 1');
  assert.equal(minimal.proxies[1]['dialer-proxy'], '🇭🇰 HK Front 1');
  assert.equal(minimal.proxies[2].name, 'KeepMe-Special-01');
  assert.equal(minimal.summary.rewrittenReferences, 1);

  const preview = previewNodeForm(
    [{ id: 'n1-' + 'abcdef1234567890'.repeat(4), name: 'JP Tokyo BGP 1x', sourceId: 'DemoSub' }],
    { preset: 'custom', template: '{flag} {regionZh} [{source}] {allTags} {shortId}', tagSeparator: '/' }
  );
  assert.equal(preview.proxies[0].name, '🇯🇵 日本 [DemoSub] BGP/1x #ABCDEF');

  const tlsCheck = await runNodeForm([
    { name: 'Node 01 TLS', type: 'socks5', server: '198.51.100.40', port: 1080, _subName: 'NetA' },
    { name: '🇹🇱 东帝汶 01', type: 'socks5', server: '198.51.100.41', port: 1080, _subName: 'NetA' },
  ]);
  assert.equal(tlsCheck.proxies[0]._pw.declared.nodeform.region, 'Unknown');
  assert.equal(tlsCheck.proxies[1]._pw.declared.nodeform.region, 'TL');

  assert.ok(NODEFORM_CONFIG_SCHEMA.length >= 10);
  assert.ok(NODEFORM_PRESETS.modern && NODEFORM_PRESETS.v21 && NODEFORM_PRESETS.numbered && NODEFORM_PRESETS.rich);
  const serialized = serializeNodeFormArgs(
    { ...defaultNodeFormConfigObject(), preset: 'v21', keepOriginal: false, manualMappings: [{ key: '专用落地', keywords: 'Egress|Home' }] },
    { chineseKeys: true }
  );
  assert.equal(serialized['保留原名'], '0');
  assert.equal(serialized['专用落地'], 'Egress|Home');
});

test('NodeForm disciplined extraction: objective acronyms + multiplier + user custom tags, no raw-name vendor/marketing guessing', async () => {
  const nodes = [
    { name: '日本东京 DMIT CN2 GIA 01', type: 'vless', server: '198.51.100.61', port: 443, uuid: 'u1', _subName: 'SubX' },
    { name: '美国洛杉矶 搬瓦工 CMIN2 三网优化', type: 'vless', server: '198.51.100.62', port: 443, uuid: 'u2', _subName: 'SubX' },
    { name: '🇯🇵 日本', type: 'socks5', server: '198.51.100.63', port: 1080, _subName: 'SubX' },
    { name: '德国法兰克福 9929 节点', type: 'socks5', server: '198.51.100.64', port: 1080, _subName: 'SubX' },
  ];

  // Built-in auto extraction keeps ONLY objective acronyms (CN2/GIA/CMIN2/CU9929), NEVER guesses vendor or subjective marketing phrases from node names!
  const rich = await runNodeForm(nodes, { args: { preset: 'rich' } });
  assert.equal(rich.proxies[0]._pw.declared.nodeform.vendor, undefined);
  assert.ok(rich.proxies[0]._pw.declared.nodeform.routeTags.includes('CN2'));
  assert.ok(rich.proxies[0]._pw.declared.nodeform.routeTags.includes('GIA'));
  assert.match(rich.proxies[0].name, /^🇯🇵 JP 东京 CN2 GIA 0[12]$/);

  assert.ok(rich.proxies[1]._pw.declared.nodeform.routeTags.includes('CMIN2'));
  assert.ok(!rich.proxies[1]._pw.declared.nodeform.routeTags.includes('TriOpt'));

  // Redundant-only name ("🇯🇵 日本") falls back cleanly to regional ordinal (01 or 02)
  assert.match(rich.proxies[2].name, /^🇯🇵 JP 0[12]$/);
  assert.ok(rich.proxies[3]._pw.declared.nodeform.routeTags.includes('CU9929'));

  // Numbered preset produces ultra-clean "🇯🇵 JP 01", "🇯🇵 JP 02" deterministically regardless of input order
  const numFwd = await runNodeForm(nodes, { args: { preset: 'numbered' } });
  const numRev = await runNodeForm([...nodes].reverse(), { args: { preset: 'numbered' } });
  const mapFwd = new Map(numFwd.proxies.map(p => [p._pw.identity.nodeId, p.name]));
  const mapRev = new Map(numRev.proxies.map(p => [p._pw.identity.nodeId, p.name]));
  assert.deepEqual([...mapFwd.entries()].sort(), [...mapRev.entries()].sort());
  assert.match(numFwd.proxies[0].name, /^🇯🇵 JP 0[12]$/);
  assert.equal(numFwd.proxies[1].name, '🇺🇸 US 01');
  assert.equal(numFwd.proxies[3].name, '🇩🇪 DE 01');

  // Unified fingerprint & stage lineage populated
  assert.match(numFwd.proxies[0]._pw.identity.nodeId, /^n1-[a-f0-9]{64}$/);
  assert.equal(numFwd.proxies[0]._pw.stages.nodeform.phase, 'full');
  assert.equal(numFwd.proxies[0]._pw.stages.nodeform.preset, 'numbered');

  // User-defined custom tag mapping (`tag:FrontOpt=三网优|三网各自优化`) empowers long-tail airport jargon without bloating engine!
  const customTagged = await runNodeForm([
    { name: '美国LA-[CMI][三网优]-2x', type: 'vless', server: '198.51.100.72', port: 443, uuid: 'v2', _subName: 'SubY' },
    { name: '香港三网各自优化-1.5倍率', type: 'vless', server: '198.51.100.73', port: 443, uuid: 'v3', _subName: 'SubY' },
    { name: '香港移动v6-[原生]-2倍计算', type: 'anytls', server: '198.51.100.74', port: 443, password: 'p4', _subName: 'SubY' },
  ], { args: { preset: 'modern', 'tag:FrontOpt': '三网优|三网各自优化' } });

  assert.ok(customTagged.proxies[0]._pw.declared.nodeform.routeTags.includes('CMI'));
  assert.ok(customTagged.proxies[0]._pw.declared.nodeform.customTags.includes('FrontOpt'));
  assert.ok(customTagged.proxies[1]._pw.declared.nodeform.customTags.includes('FrontOpt'));
  assert.equal(customTagged.proxies[1]._pw.declared.nodeform.multiplier, '1.5x');
  assert.match(customTagged.proxies[1].name, /FrontOpt/);
  assert.ok(customTagged.proxies[2]._pw.declared.nodeform.networkTags.includes('IPv6'));
  assert.ok(customTagged.proxies[2]._pw.declared.nodeform.networkTags.includes('NativeIP'));
  assert.equal(customTagged.proxies[2]._pw.declared.nodeform.multiplier, '2x');
  assert.match(customTagged.proxies[2]._pw.identity.nodeId, /^n1-[a-f0-9]{64}$/);
});

test('NodeForm v2.3: single-space defaults, switchable separators, decorative emoji cleanup, no legacy Normal/HostIP, optional gradeDot', async () => {
  const nodes = [
    {
      name: '🇯🇵 JP 东京 01 CN2 1x',
      type: 'vless', server: '198.51.100.81', port: 443, uuid: 'u81', _subName: 'S',
      _pw: {
        schemaVersion: 1, status: 'ok', provider: 'iplens', path: 'direct', pathId: 'a'.repeat(64),
        checkedAt: '2026-12-20T00:00:00.000Z', expiresAt: '2026-12-27T00:00:00.000Z', simulated: false, accepted: true,
        attributes: { country: 'JP', ipType: 'datacenter', riskScore: 12 },
        iplens: { grade: 'clean', qualityVerdict: 'Trust', networkIdentity: 'HostIP', geoConsensus: { country: 'JP', votes: 3, valid: 3 } },
      },
    },
    {
      name: '🇧🇷 巴西 圣保罗 ☁-01 中转',
      type: 'vless', server: '198.51.100.82', port: 443, uuid: 'u82', _subName: 'S',
      _pw: {
        schemaVersion: 1, status: 'ok', provider: 'iplens', path: 'direct', pathId: 'b'.repeat(64),
        checkedAt: '2026-12-20T00:00:00.000Z', expiresAt: '2026-12-27T00:00:00.000Z', simulated: false, accepted: true,
        attributes: { country: 'BR', ipType: 'datacenter', riskScore: 28 },
        iplens: { grade: 'moderate', qualityVerdict: 'Normal', networkIdentity: 'HostIP', geoConsensus: { country: 'BR', votes: 3, valid: 3 } },
      },
    },
    {
      name: 'US Home 01',
      type: 'trojan', server: '198.51.100.83', port: 443, password: 'p83', _subName: 'Home',
      _pw: { schemaVersion: 1, status: 'exempt', provider: 'iplens', iplens: { grade: 'exempt' } },
    },
  ];
  const now = Date.parse('2026-12-20T12:00:00.000Z');

  // Default: single space, no Normal/HostIP/Trust, decorative ☁- stripped cleanly
  const def = await runNodeForm(nodes, { args: {}, now });
  assert.equal(def.proxies[0].name, '🇯🇵 JP 东京 01 CN2 1x');
  assert.equal(def.proxies[1].name, '🇧🇷 BR 圣保罗 01 Relay');
  assert.doesNotMatch(def.proxies[1].name, /Normal|HostIP|☁/);

  // Switchable separators: ·, |, -
  assert.equal((await runNodeForm(nodes, { args: { tagSeparator: '·' }, now })).proxies[0].name, '🇯🇵 JP · 东京 01 · CN2 · 1x');
  assert.equal((await runNodeForm(nodes, { args: { tagSeparator: '|' }, now })).proxies[0].name, '🇯🇵 JP | 东京 01 | CN2 | 1x');
  assert.equal((await runNodeForm(nodes, { args: { tagSeparator: '-' }, now })).proxies[0].name, '🇯🇵 JP - 东京 01 - CN2 - 1x');

  // Optional gradeDot prepends unified rating dot before flag
  const dotted = await runNodeForm(nodes, { args: { gradeDot: true }, now });
  assert.equal(dotted.proxies[0].name, '🟢🇯🇵 JP 东京 01 CN2 1x');
  assert.equal(dotted.proxies[1].name, '🔵🇧🇷 BR 圣保罗 01 Relay');
  assert.equal(dotted.proxies[2].name, '🛡🇺🇸 US Home 01');

  // Repeated non-core country names (e.g. NG 尼日利亚) and bracket/hyphen seams clean up cleanly
  const noisy = [
    { name: '尼日利亚-[法国转]-1x', type: 'vless', server: '198.51.100.84', port: 443, uuid: 'u84', _subName: 'SubA' },
    { name: '加拿大 3-[美西转]-1x', type: 'vless', server: '198.51.100.85', port: 443, uuid: 'u85', _subName: 'SubA' },
    { name: '台湾 [直连]-1x', type: 'vless', server: '198.51.100.86', port: 443, uuid: 'u86', _subName: 'SubA' },
  ];
  const cleaned = await runNodeForm(noisy, { args: {}, now });
  assert.equal(cleaned.proxies[0].name, '🇳🇬 NG 法国转 1x');
  assert.equal(cleaned.proxies[1].name, '🇨🇦 CA 3 美西转 1x');
  assert.equal(cleaned.proxies[2].name, '🇹🇼 TW 直连 1x');
});

test('ux067: visual custom block serializer honors sourceStyle ([简称]/简称/@简称), per-sub "-" hide, and clean separator spacing', () => {
  // Parse legacy custom template with raw {source} cleanly into visual blocks
  const parsed = parseTemplateToBlocks('{gradeDot}{flag} {region}{vendorSep}{tagsSep} {source} {index}');
  assert.deepEqual(parsed, ['gradeDot', 'flag', 'region', 'vendor', 'tags', 'source', 'index']);
  // Arbitrary literal template stays in raw mode (returns null, never clobbered)
  assert.equal(parseTemplateToBlocks('{flag} {regionZh} [{source}] | custom'), null);

  const tpl = serializeBlocksToTemplate(parsed);
  assert.equal(tpl, '{gradeDot}{flag} {region}{vendorSep}{tagsSep}{sourceSep}{indexSep}');

  const sample = [
    {
      id: 'n1-' + '11'.repeat(32),
      name: 'DE-德国2-[常规]-1x',
      sourceId: '示例源',
      attributes: { country: 'DE', grade: 'moderate', vendor: 'OVH', riskScore: 25 },
      detection: { status: 'ok', provider: 'iplens', path: 'direct' },
    },
    {
      id: 'n1-' + '22'.repeat(32),
      name: 'DE-德国-[常规]-1x',
      sourceId: '隐藏订阅',
      attributes: { country: 'DE', grade: 'moderate', riskScore: 25 },
      detection: { status: 'ok', provider: 'iplens', path: 'direct' },
    },
  ];

  // 1) brackets style + '·' separator -> clean ' · ' spacing, NEVER '·OVH ·1x'
  const rBrackets = previewNodeForm(sample, {
    preset: 'custom',
    template: tpl,
    tagSeparator: '·',
    gradeDot: true,
    showSource: true,
    sourceStyle: 'brackets',
    sourceAliases: { 示例源: 'Lab', 隐藏订阅: '-' },
  });
  assert.equal(rBrackets.proxies[0].name, '🔵🇩🇪 DE · OVH · 1x · [Lab] · 01');
  // Hidden subscription collapses cleanly without double '· ·' or trailing separator
  assert.equal(rBrackets.proxies[1].name, '🔵🇩🇪 DE · 1x · 02');

  // 2) at style (@Lab)
  const rAt = previewNodeForm(sample, {
    preset: 'custom',
    template: tpl,
    tagSeparator: '·',
    gradeDot: true,
    showSource: true,
    sourceStyle: 'at',
    sourceAliases: { 示例源: 'Lab', 隐藏订阅: '-' },
  });
  assert.equal(rAt.proxies[0].name, '🔵🇩🇪 DE · OVH · 1x · @Lab · 01');

  // 3) plain style (Lab)
  const rPlain = previewNodeForm(sample, {
    preset: 'custom',
    template: tpl,
    tagSeparator: '·',
    gradeDot: true,
    showSource: true,
    sourceStyle: 'plain',
    sourceAliases: { 示例源: 'Lab', 隐藏订阅: '-' },
  });
  assert.equal(rPlain.proxies[0].name, '🔵🇩🇪 DE · OVH · 1x · Lab · 01');

  // 4) Moving source to first content slot when hidden by "-" produces ZERO stray leading '·'
  const leadingSrcTpl = serializeBlocksToTemplate(['gradeDot', 'flag', 'source', 'region', 'index']);
  const rLeadHidden = previewNodeForm(sample, {
    preset: 'custom',
    template: leadingSrcTpl,
    tagSeparator: '·',
    gradeDot: true,
    showSource: true,
    sourceStyle: 'brackets',
    sourceAliases: { 示例源: 'Lab', 隐藏订阅: '-' },
  });
  assert.equal(rLeadHidden.proxies[0].name, '🔵🇩🇪 [Lab] · DE · 01');
  assert.equal(rLeadHidden.proxies[1].name, '🔵🇩🇪 DE · 02');

  // 5) In custom mode with keepOriginal=false, {tail} (精简原名) MUST still show cleaned original tail,
  // NEVER collapsing into identical #shortId as {shortId} (稳定短ID)!
  const tailVsIdTpl = serializeBlocksToTemplate(['flag', 'region', 'tail', 'shortId']);
  const rTailVsId = previewNodeForm([
    {
      name: '⛅HK-香港K-[常规]-0.8x',
      type: 'vless', server: '198.51.100.99', port: 443, uuid: 'u99', _subName: '示例源',
      _pw: {
        schemaVersion: 1, status: 'ok', provider: 'iplens', path: 'direct', pathId: 'e'.repeat(64),
        checkedAt: '2026-12-20T00:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z', accepted: true,
        attributes: { country: 'HK', ipType: 'datacenter', riskScore: 20, grade: 'moderate' },
      },
    },
  ], {
    preset: 'custom',
    template: tailVsIdTpl,
    tagSeparator: '·',
    keepOriginal: false,
    smartCleanTail: true,
  });
  const shortIdToken = rTailVsId.proxies[0]._pw.display.shortId;
  assert.match(shortIdToken, /^#[0-9A-F]{6}$/);
  assert.ok(rTailVsId.proxies[0].name.includes(shortIdToken), 'shortId must appear');
  // Must NOT repeat the shortId twice (meaning tail rendered cleaned original name, not #shortId!)
  assert.equal(rTailVsId.proxies[0].name.split(shortIdToken).length, 2, `tail and shortId must be distinct: ${rTailVsId.proxies[0].name}`);
  assert.match(rTailVsId.proxies[0].name, /K/, `cleaned original tail should keep distinctive token K: ${rTailVsId.proxies[0].name}`);

  // 6) ux074: Mihomo-safe formatted name exit gate — ASCII commas become full-width '，',
  // control chars are stripped, and Mihomo reserved builtins (DIRECT/REJECT) are auto-disambiguated.
  const rComma = previewNodeForm([
    { name: 'US, LA\t01', type: 'vless', server: '198.51.100.77', port: 443, uuid: 'u77', _subName: 'Sub,A' },
  ], {
    preset: 'custom',
    template: '{region}, {sourceBadge}',
    showSource: true,
    sourceStyle: 'brackets',
    sourceAliases: { 'Sub,A': 'Fast,VIP' },
  });
  assert.doesNotMatch(rComma.proxies[0].name, /,/, 'formatted node name must never emit ASCII comma');
  assert.match(rComma.proxies[0].name, /Fast，VIP/);

  const rReserved = previewNodeForm([
    { name: 'Node-1', type: 'vless', server: '198.51.100.78', port: 443, uuid: 'u78', _subName: 'DIRECT' },
  ], {
    preset: 'custom',
    template: '{source}',
    showSource: false,
  });
  assert.notEqual(rReserved.proxies[0].name.toUpperCase(), 'DIRECT', 'must never emit bare Mihomo builtin DIRECT');
  assert.match(rReserved.proxies[0].name, /^DIRECT #[0-9A-F]{6}$/);

  // 7) ux075: City / region Title Case normalization (handles lowercase, particles like "am/an der", and accented Unicode)
  const okDet = { status: 'ok', provider: 'iplens', path: 'direct' };
  const rCities = previewNodeForm([
    {
      name: 'DE-01', type: 'vless', server: '198.51.100.81', port: 443, uuid: 'u81', detection: okDet,
      attributes: { country: 'DE', grade: 'moderate', qualityProfile: { city: 'frankfurt am main' } },
    },
    {
      name: 'DE-02', type: 'vless', server: '198.51.100.82', port: 443, uuid: 'u82', detection: okDet,
      attributes: { country: 'DE', grade: 'moderate', qualityProfile: { city: 'limburg an der lahn' } },
    },
    {
      name: 'BR-01', type: 'vless', server: '198.51.100.83', port: 443, uuid: 'u83', detection: okDet,
      attributes: { country: 'BR', grade: 'moderate', qualityProfile: { city: 'são paulo' } },
    },
    {
      name: 'US-01', type: 'vless', server: '198.51.100.84', port: 443, uuid: 'u84', detection: okDet,
      attributes: { country: 'US', grade: 'clean', qualityProfile: { city: 'los angeles' } },
    },
  ], {
    preset: 'rich',
    tagSeparator: '·',
    gradeDot: false,
    showFlag: false,
  });
  assert.match(rCities.proxies[0].name, /Frankfurt am Main/);
  assert.match(rCities.proxies[1].name, /Limburg an der Lahn/);
  assert.match(rCities.proxies[2].name, /São Paulo/);
  assert.match(rCities.proxies[3].name, /Los Angeles/);
});

test('ux076: tightened NodeForm route/marketing rules prevent false positives without losing objective signals', async () => {
  // 1) 三网: require explicit optimization/route qualifier and exclude negated forms (非三网 / 无三网 / 普通三网)
  const triRes = await runNodeForm([
    { name: '香港三网优化 01', type: 'vless', server: '198.51.100.101', port: 443, uuid: 't1', _subName: 'S' },
    { name: '美国三网各自优化 02', type: 'vless', server: '198.51.100.102', port: 443, uuid: 't2', _subName: 'S' },
    { name: '美国LA-[三网优]-2x', type: 'vless', server: '198.51.100.103', port: 443, uuid: 't3', _subName: 'S' },
    { name: '日本三网回程 01', type: 'vless', server: '198.51.100.104', port: 443, uuid: 't4', _subName: 'S' },
    { name: '香港非三网优化 01', type: 'vless', server: '198.51.100.105', port: 443, uuid: 't5', _subName: 'S' },
    { name: '香港非三网 02', type: 'vless', server: '198.51.100.106', port: 443, uuid: 't6', _subName: 'S' },
    { name: '香港无三网优化 03', type: 'vless', server: '198.51.100.107', port: 443, uuid: 't7', _subName: 'S' },
    { name: '香港普通三网 04', type: 'vless', server: '198.51.100.108', port: 443, uuid: 't8', _subName: 'S' },
    { name: '美国三网绕路 05', type: 'vless', server: '198.51.100.109', port: 443, uuid: 't9', _subName: 'S' },
  ]);
  for (let i = 0; i < 4; i++) {
    assert.ok(triRes.proxies[i]._pw.declared.nodeform.routeTags.includes('三网'), `case ${i} must match 三网`);
  }
  for (let i = 4; i < 9; i++) {
    assert.ok(!triRes.proxies[i]._pw.declared.nodeform.routeTags.includes('三网'), `case ${i} must NOT match 三网`);
  }

  // 2) 4837 / 9929: guard index/port contexts (#, :, Port, No., ID) while preserving valid route tokens & words ending in port/id
  const numRes = await runNodeForm([
    { name: '德国阿里云9929', type: 'vless', server: '198.51.100.111', port: 443, uuid: 'n1', _subName: 'S' },
    { name: '德国9929-04', type: 'vless', server: '198.51.100.112', port: 443, uuid: 'n2', _subName: 'S' },
    { name: 'Madrid 9929', type: 'vless', server: '198.51.100.113', port: 443, uuid: 'n3', _subName: 'S' },
    { name: 'Airport 4837', type: 'vless', server: '198.51.100.114', port: 443, uuid: 'n4', _subName: 'S' },
    { name: '联通 4837', type: 'vless', server: '198.51.100.115', port: 443, uuid: 'n5', _subName: 'S' },
    { name: '德国节点 #9929', type: 'vless', server: '198.51.100.116', port: 443, uuid: 'n6', _subName: 'S' },
    { name: '美国节点 # 4837', type: 'vless', server: '198.51.100.117', port: 443, uuid: 'n7', _subName: 'S' },
    { name: 'US 198.51.100.1:4837', type: 'vless', server: '198.51.100.118', port: 443, uuid: 'n8', _subName: 'S' },
    { name: 'JP:9929', type: 'vless', server: '198.51.100.119', port: 443, uuid: 'n9', _subName: 'S' },
    { name: 'US Port 4837', type: 'vless', server: '198.51.100.120', port: 443, uuid: 'n10', _subName: 'S' },
    { name: 'DE No.9929', type: 'vless', server: '198.51.100.121', port: 443, uuid: 'n11', _subName: 'S' },
    { name: 'SG ID-4837', type: 'vless', server: '198.51.100.122', port: 443, uuid: 'n12', _subName: 'S' },
    { name: 'HK 端口：9929', type: 'vless', server: '198.51.100.123', port: 443, uuid: 'n13', _subName: 'S' },
  ]);
  assert.ok(numRes.proxies[0]._pw.declared.nodeform.routeTags.includes('CU9929'));
  assert.ok(numRes.proxies[1]._pw.declared.nodeform.routeTags.includes('CU9929'));
  assert.ok(numRes.proxies[2]._pw.declared.nodeform.routeTags.includes('CU9929'), 'Madrid 9929 must not be blocked by "id" suffix');
  assert.ok(numRes.proxies[3]._pw.declared.nodeform.routeTags.includes('4837'), 'Airport 4837 must not be blocked by "port" suffix');
  assert.ok(numRes.proxies[4]._pw.declared.nodeform.routeTags.includes('4837'));
  for (let i = 5; i < 13; i++) {
    const routes = numRes.proxies[i]._pw.declared.nodeform.routeTags;
    assert.ok(!routes.includes('CU9929') && !routes.includes('4837'), `guarded case ${i} must NOT extract 9929/4837: ${JSON.stringify(routes)}`);
  }

  // 3) Single-char 转 suppresses transit region without auto-tagging Relay; explicit 中转/转发/Relay still tags Relay
  const relayRes = await runNodeForm([
    { name: '⛅AU-澳大利亚-[美西转]-1x', type: 'vless', server: '198.51.100.131', port: 443, uuid: 'r1', _subName: 'S' },
    { name: '🇭🇰 香港 中转 01', type: 'vless', server: '198.51.100.132', port: 443, uuid: 'r2', _subName: 'S' },
    { name: '🇯🇵 JP Relay 01', type: 'vless', server: '198.51.100.133', port: 443, uuid: 'r3', _subName: 'S' },
    { name: '🇸🇬 新加坡转发 01', type: 'vless', server: '198.51.100.134', port: 443, uuid: 'r4', _subName: 'S' },
  ]);
  assert.equal(relayRes.proxies[0]._pw.declared.country, 'AU', '美西转 must still suppress US transit region');
  assert.ok(!relayRes.proxies[0]._pw.declared.nodeform.routeTags.includes('Relay'), 'single-char 美西转 must NOT auto-tag Relay');
  assert.ok(relayRes.proxies[1]._pw.declared.nodeform.routeTags.includes('Relay'));
  assert.ok(relayRes.proxies[2]._pw.declared.nodeform.routeTags.includes('Relay'));
  assert.ok(relayRes.proxies[3]._pw.declared.nodeform.routeTags.includes('Relay'));

  // 4) Fast / Stable marketing words no longer auto-tag; manual V2.1 mapping still works
  const capRes = await runNodeForm([
    { name: 'FastCloud HK 01', type: 'vless', server: '198.51.100.141', port: 443, uuid: 'c1', _subName: 'S' },
    { name: 'Fast US 02', type: 'vless', server: '198.51.100.142', port: 443, uuid: 'c2', _subName: 'S' },
    { name: 'StableNet JP 03', type: 'vless', server: '198.51.100.143', port: 443, uuid: 'c3', _subName: 'S' },
    { name: 'SG Stable 04', type: 'vless', server: '198.51.100.144', port: 443, uuid: 'c4', _subName: 'S' },
  ]);
  for (const p of capRes.proxies) {
    assert.deepEqual(p._pw.declared.nodeform.capabilityTags, [], `${p._pw.display.originalName} must not auto-tag Fast/Stable`);
  }
  const manualCap = await runNodeForm(
    [{ name: 'JP Turbo 01', type: 'vless', server: '198.51.100.145', port: 443, uuid: 'c5', _subName: 'S' }],
    { args: { preset: 'v21', '高速': 'Turbo' } },
  );
  assert.ok(manualCap.proxies[0]._pw.declared.nodeform.capabilityTags.includes('Fast'), 'explicit manual mapping for 高速 still works');
});
