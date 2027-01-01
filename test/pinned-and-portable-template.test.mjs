import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/compile.mjs';
import { parseTemplate } from '../src/data.mjs';
import { digestIdentity, identityVersion, stableNodeId } from '../src/identity.mjs';
import { buildPortableTemplate } from '../src/portable-template.mjs';
import { pruneLine, pruneMissingReference, rebind } from '../src/resource-refs.mjs';
import { standardContract } from '../src/standard.mjs';
import { planTemplateImport } from '../src/editor/standard-import.mjs';

async function mkNode(name, port, { grade = 'moderate', riskScore = 35, sourceId = 'SubA', secret = 's3cr3t' } = {}) {
  const proxy = { name, type: 'socks5', server: '192.0.2.42', port, password: secret };
  const id = await stableNodeId(proxy);
  return {
    id,
    name,
    protocol: 'socks5',
    sourceId,
    attributes: { country: 'HK', grade, riskScore },
    detection: { status: 'ok', provider: 'iplens', path: 'direct' },
    eligibility: { accepted: true },
    proxy,
  };
}

test('ux066: pinned nodes stay prioritized after fixed groups while unpinned & newly added nodes keep dynamic autoOrder', async () => {
  const nElevated = await mkNode('HK-Fav-Elevated', 6101, { grade: 'elevated', riskScore: 68 });
  const nModerate = await mkNode('HK-B-Moderate', 6102, { grade: 'moderate', riskScore: 30 });
  const nCleanA = await mkNode('HK-C-Clean', 6103, { grade: 'clean', riskScore: 10 });
  const nCleanNew = await mkNode('HK-A-NewClean', 6104, { grade: 'clean', riskScore: 5 });

  const template = {
    mode: 'rule',
    'proxy-groups': [
      { name: 'HK', type: 'select' },
      { name: 'HK Auto', type: 'url-test', url: 'https://cp.cloudflare.com/generate_204', interval: 300 },
    ],
    rules: ['MATCH,HK'],
  };
  const templateId = await digestIdentity(template);
  const policy = {
    schemaVersion: 2,
    identityVersion,
    profileId: 'pin-test',
    revision: 1,
    groups: {
      HK: { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] },
      'HK Auto': { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] },
    },
    workbench: {
      contract: standardContract,
      resourceIdentity: 'connection-v1',
      templateId,
      memberships: {
        HK: {
          fixed: ['HK Auto'],
          rule: { op: 'and', items: [{ field: 'country', op: 'equals', values: ['HK'] }] },
          autoOrder: 'grade',
          pinned: [nElevated.id],
        },
        'HK Auto': {
          rule: { op: 'and', items: [{ field: 'country', op: 'equals', values: ['HK'] }] },
          autoOrder: 'grade',
        },
      },
    },
  };

  const badPinned = structuredClone(policy);
  badPinned.workbench.memberships.HK.pinned = 'not-an-array';
  const rBadSchema = compile({ snapshot: { schemaVersion: 1, kind: 'production', identityVersion, profileId: 'pin-test', admission: 'upstream', completeness: 'complete', nodes: [nElevated] }, template, policy: badPinned });
  assert.equal(rBadSchema.ok, false);
  assert.ok(rBadSchema.diagnostics.some(d => d.code === 'E_POLICY_SCHEMA'));

  const makeSnap = nodes => ({
    schemaVersion: 1,
    kind: 'production',
    identityVersion,
    profileId: 'pin-test',
    admission: 'upstream',
    completeness: 'complete',
    nodes,
  });

  // 1) Fixed group first -> pinned elevated node second -> remaining sorted by IP grade (clean before moderate)
  const r1 = compile({ snapshot: makeSnap([nElevated, nModerate, nCleanA]), template, policy });
  assert.equal(r1.ok, true, JSON.stringify(r1.diagnostics));
  assert.deepEqual(
    r1.config['proxy-groups'].find(g => g.name === 'HK').proxies,
    ['HK Auto', 'HK-Fav-Elevated', 'HK-C-Clean', 'HK-B-Moderate'],
  );

  // 2) Newly arriving cleaner node automatically inserts right behind pinned node, ahead of existing clean/moderate!
  const r2 = compile({ snapshot: makeSnap([nElevated, nModerate, nCleanA, nCleanNew]), template, policy });
  assert.equal(r2.ok, true, JSON.stringify(r2.diagnostics));
  assert.deepEqual(
    r2.config['proxy-groups'].find(g => g.name === 'HK').proxies,
    ['HK Auto', 'HK-Fav-Elevated', 'HK-A-NewClean', 'HK-C-Clean', 'HK-B-Moderate'],
  );

  // 3) Pinned node temporarily absent -> compiles cleanly without error; returns renamed -> snaps back to pinned slot!
  const rAbsent = compile({ snapshot: makeSnap([nModerate, nCleanA]), template, policy });
  assert.equal(rAbsent.ok, true, JSON.stringify(rAbsent.diagnostics));
  assert.deepEqual(
    rAbsent.config['proxy-groups'].find(g => g.name === 'HK').proxies,
    ['HK Auto', 'HK-C-Clean', 'HK-B-Moderate'],
  );

  const nElevatedRenamed = { ...nElevated, name: 'HK-Fav-Renamed', proxy: { ...nElevated.proxy, name: 'HK-Fav-Renamed' } };
  const rReturned = compile({ snapshot: makeSnap([nModerate, nCleanA, nElevatedRenamed]), template, policy });
  assert.equal(rReturned.ok, true, JSON.stringify(rReturned.diagnostics));
  assert.deepEqual(
    rReturned.config['proxy-groups'].find(g => g.name === 'HK').proxies,
    ['HK Auto', 'HK-Fav-Renamed', 'HK-C-Clean', 'HK-B-Moderate'],
  );

  // 4) Reference lifecycle: rebind / pruneMissingReference / pruneLine keep pinned clean
  const nReplacement = await mkNode('HK-Replacement', 6199, { grade: 'moderate', riskScore: 40 });
  const rebound = rebind(policy, makeSnap([nModerate, nCleanA, nReplacement]), nElevated.id, nReplacement.id);
  assert.deepEqual(rebound.workbench.memberships.HK.pinned, [nReplacement.id]);

  const prunedNode = pruneMissingReference(policy, nElevated.id);
  assert.equal(prunedNode.workbench.memberships.HK.pinned, undefined);

  const withLine = structuredClone(policy);
  withLine.workbench.derived = { 'i1-fav': { name: 'FavLine', nodeId: nCleanA.id, autoName: false } };
  withLine.chains = { overrides: { 'i1-fav': { kind: 'node', id: nModerate.id } } };
  withLine.workbench.memberships.HK.pinned = ['i1-fav', nElevated.id];
  const prunedLine = pruneLine(withLine, 'i1-fav');
  assert.deepEqual(prunedLine.workbench.memberships.HK.pinned, [nElevated.id]);
});

test('ux066: buildPortableTemplate bakes layout/renames/fixed groups, rewrites rules, strips all private nodes/secrets, and round-trips cleanly', async () => {
  const nSecret = await mkNode('Private-Node-Secret', 7101, { secret: 'SUPER-SECRET-TOKEN-999' });
  const template = {
    mode: 'rule',
    dns: { enable: true, nameserver: ['https://1.1.1.1/dns-query'] },
    proxies: [nSecret.proxy],
    'rule-providers': {
      custom: { type: 'http', behavior: 'domain', url: 'https://example.invalid/rules.yaml', proxy: 'Proxy' },
    },
    'proxy-groups': [
      { name: 'Proxy', type: 'select', proxies: ['HK', 'OldGroup', 'Private-Node-Secret', 'DIRECT'], 'default-selected': 'Private-Node-Secret' },
      { name: 'HK', type: 'select', proxies: ['Private-Node-Secret'] },
      { name: 'OldGroup', type: 'select', proxies: ['DIRECT'] },
    ],
    listeners: [{ name: 'mix', type: 'mixed', port: 7890, proxy: 'Proxy' }],
    tunnels: ['tcp,127.0.0.1:6553,192.0.2.9:443,Proxy'],
    'sub-rules': {
      work: ['DOMAIN-SUFFIX,work.invalid,Proxy'],
    },
    rules: [
      'DOMAIN,api.invalid,Proxy',
      'AND,((DOMAIN,combo.invalid),(DST-PORT,443)),Proxy',
      'MATCH,Proxy',
    ],
  };

  const policy = {
    schemaVersion: 2,
    identityVersion,
    profileId: 'portable-test',
    revision: 1,
    groups: {},
    workbench: {
      contract: standardContract,
      templateId: await digestIdentity(template),
      layout: [
        { base: 'Proxy', name: 'MainProxy', type: 'select', hidden: false },
        { base: 'HK', name: 'HK', type: 'url-test', hidden: true },
        { name: 'Chain', type: 'select' },
      ],
      memberships: {
        MainProxy: { fixed: ['Chain', 'HK'], order: ['HK', 'Chain'] },
        HK: { fixed: [] },
        Chain: { fixed: [] },
      },
    },
  };

  const baked = buildPortableTemplate({ template, policy });
  assert.equal(baked.summary.groupCount, 3);
  assert.equal(baked.summary.renamedCount, 1);
  assert.equal(baked.summary.hadStaticProxies, true);

  // Zero private node or credential leakage
  assert.doesNotMatch(baked.yaml, /Private-Node-Secret/);
  assert.doesNotMatch(baked.yaml, /SUPER-SECRET-TOKEN-999/);
  assert.doesNotMatch(baked.yaml, /192\.0\.2\.42/);
  assert.doesNotMatch(baked.yaml, /OldGroup/);

  // Must parse cleanly via ProxyFlow parseTemplate & planTemplateImport
  const reparsed = parseTemplate(baked.yaml);
  assert.equal(reparsed.proxies, undefined);
  assert.deepEqual(reparsed.dns, template.dns);
  assert.deepEqual(reparsed['proxy-groups'].map(g => g.name), ['MainProxy', 'HK', 'Chain']);

  const mainGroup = reparsed['proxy-groups'].find(g => g.name === 'MainProxy');
  // Respects custom order of structural refs ['HK', 'Chain'], strips DIRECT (removed in fixed) & node refs & dangling default-selected
  assert.deepEqual(mainGroup.proxies, ['HK', 'Chain']);
  assert.equal(mainGroup['default-selected'], undefined);
  assert.equal(mainGroup.hidden, undefined);

  const hkGroup = reparsed['proxy-groups'].find(g => g.name === 'HK');
  assert.equal(hkGroup.type, 'url-test');
  assert.equal(hkGroup.hidden, true);
  assert.equal(hkGroup.proxies, undefined);

  // Renamed group references rewritten cleanly everywhere
  assert.deepEqual(reparsed.rules, [
    'DOMAIN,api.invalid,MainProxy',
    'AND,((DOMAIN,combo.invalid),(DST-PORT,443)),MainProxy',
    'MATCH,MainProxy',
  ]);
  assert.deepEqual(reparsed['sub-rules'].work, ['DOMAIN-SUFFIX,work.invalid,MainProxy']);
  assert.equal(reparsed.listeners[0].proxy, 'MainProxy');
  assert.equal(reparsed.tunnels[0], 'tcp,127.0.0.1:6553,192.0.2.9:443,MainProxy');
  assert.equal(reparsed['rule-providers'].custom.proxy, 'MainProxy');

  // Re-import into ProxyFlow standard workflow succeeds with zero conflicts
  const imported = await planTemplateImport(
    { policy: { schemaVersion: 2, identityVersion, profileId: 'fresh', revision: 1, groups: {}, workbench: {} }, sources: {} },
    reparsed,
    { text: baked.yaml },
  );
  assert.equal(imported.next.template['proxy-groups'].length, 3);
  assert.deepEqual(imported.next.policy.workbench.memberships.MainProxy.fixed, ['HK', 'Chain']);
});

test('portable template removes nodes and warns about retained user-supplied authentication', () => {
  const template = { secret: 'fixture-control', authentication: ['fixture-user:test-only'],
    proxies: [{ name: 'Private', type: 'socks5', server: '192.0.2.42', port: 1080 }],
    'proxy-groups': [{ name: 'Group', type: 'select', proxies: ['DIRECT'] }], rules: ['MATCH,Group'] };
  const { yaml } = buildPortableTemplate({ template, policy: { groups: {} } });
  assert.match(yaml, /分享前请检查/);
  assert.match(yaml, /fixture-control/);
  assert.match(yaml, /fixture-user:test-only/);
  assert.doesNotMatch(yaml, /192\.0\.2\.42|不含任何私人节点、凭据/);
});
