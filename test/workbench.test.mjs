import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/compile.mjs';
import { conditionPredicate } from '../src/conditions.mjs';
import { identityVersion, stableNodeId } from '../src/identity.mjs';
import { generate, projectSnapshot } from '../src/substore.mjs';
import { rebuildForTemplate } from '../src/workbench.mjs';
import { rebind } from '../src/editor/rebind.mjs';

const node = (name, port, sourceId, accepted = true) => ({
  name, protocol: 'socks5', sourceId, eligibility: { accepted },
  proxy: { name, type: 'socks5', server: '192.0.2.10', port },
});
const fixture = async () => {
  const nodes = [node('日本 A', 1001, 'A'), node('美国 B', 1002, 'B'), node('日本 测试', 1003, 'A'), node('日本 拒绝', 1004, 'A', false)];
  for (const item of nodes) item.id = await stableNodeId(item.proxy);
  const snapshot = { profileId: 'workbench', identityVersion, schemaVersion: 1, kind: 'production',
    completeness: 'complete', admission: 'upstream', nodes };
  const template = { 'mixed-port': 7890, 'proxy-groups': [{ name: 'Daily', type: 'select' }], rules: ['MATCH,Daily'] };
  const policy = { profileId: 'workbench', identityVersion, schemaVersion: 2, revision: 1, groups: {}, workbench: {} };
  return { snapshot, template, policy };
};
const name = (op, ...values) => ({ field: 'name', op, values });
const source = (...values) => ({ field: 'source', op: 'equals', values });
const and = (...items) => ({ op: 'and', items });
const or = (...items) => ({ op: 'or', items });
const members = result => result.config?.['proxy-groups'].find(group => group.name === 'Daily').proxies;
const has = (result, code) => result.diagnostics.some(item => item.code === code);

test('same current-name and source tree for global and group rules, with stable exceptions and order', async () => {
  const inputs = await fixture();
  const { snapshot, policy } = inputs;
  const [jp, us, sample, rejected] = snapshot.nodes;
  policy.workbench.globalRule = and(or(
    and(source('A'), name('contains', '日本')),
    and(source('B'), name('regex', '^(美国|日本)')),
  ), name('not-contains', '测试'));
  policy.workbench.memberships = { Daily: { rule: and(name('contains', '日本')), order: [us.id, jp.id] } };
  policy.groups.Daily = { mode: 'hybrid', match: { anyOf: [] }, include: [sample.id, rejected.id, us.id], exclude: [] };
  const result = compile(inputs);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(members(result), ['美国 B', '日本 A']);
  assert.deepEqual(result.config.proxies.map(item => item.name), ['日本 A', '美国 B']);
  assert.deepEqual(result.groups, compile({ ...inputs, snapshot: projectSnapshot(snapshot) }).groups);
  policy.workbench.names = { [jp.id]: '误改后的名字', [us.id]: '日本 B' };
  assert.deepEqual(members(compile(inputs)), ['日本 B']);
  policy.workbench.names[jp.id] = '美国 B';
  assert.equal(has(compile(inputs), 'E_DUPLICATE_OR_INVALID_NAME'), false);
  policy.workbench.names[jp.id] = '日本 B';
  assert.equal(has(compile(inputs), 'E_DUPLICATE_OR_INVALID_NAME'), true);
});

test('workbench regular expressions are shared, bounded, and reject unsupported Mihomo syntax', () => {
  assert.equal(conditionPredicate(name('regex', '(?i)^(jp|日本)'))({ name: 'JP-01' }), true);
  assert.equal(conditionPredicate(name('not-regex', '测试'))({ name: '日本' }), true);
  assert.throws(() => conditionPredicate(name('regex', '(?=日本)')), /E_FILTER_REGEX_UNSUPPORTED/);
  assert.throws(() => conditionPredicate(name('regex', 'a`b')), /E_FILTER_REGEX_UNSUPPORTED/);
  assert.equal(conditionPredicate({ field: 'source', op: 'not-equals', values: ['a'] })({ name: '日本' }), false);
});

test('only-landing original is omitted and front-only routes cannot be used as ordinary group or rule targets', async () => {
  const inputs = await fixture();
  const { policy, snapshot, template } = inputs;
  const [front, landing] = snapshot.nodes;
  policy.workbench.nodeRoles = { [front.id]: 'front', [landing.id]: 'landing' };
  policy.workbench.derived = { 'i1-line': { name: '链式', nodeId: landing.id } };
  policy.workbench.groupRoles = ['Entry'];
  policy.groups.Daily = { mode: 'manual', members: ['i1-line', landing.id, front.id] };
  policy.groups.Entry = { mode: 'manual', members: [front.id] };
  policy.chains = { overrides: { 'i1-line': { kind: 'group', name: 'Entry' } } };
  template['proxy-groups'].push({ name: 'Entry', type: 'select', hidden: true });
  const result = compile(inputs);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(members(result), ['链式']);
  assert.equal(result.config.proxies.some(proxy => proxy.name === landing.name), false);
  assert.equal(result.config.proxies.find(proxy => proxy.name === '链式')['dialer-proxy'], 'Entry');
  const global = result.config['proxy-groups'].find(group => group.name === 'GLOBAL');
  assert.equal(global.proxies.includes(front.name), false);
  assert.equal(global.proxies.includes('Entry'), false);
  template.rules = ['MATCH,Entry'];
  assert.equal(has(compile(inputs), 'E_RULE_TARGET'), true);
  template.rules = ['MATCH,Daily'];
  template['proxy-groups'].push({ name: 'Native', type: 'select', 'include-all-proxies': true });
  assert.equal(has(compile(inputs), 'E_ROLE_NATIVE_GROUP'), true);
  template['proxy-groups'].pop();
  template['proxy-providers'] = { native: { type: 'file', path: 'test.yaml' } };
  assert.equal(has(compile(inputs), 'E_PROVIDER_WORKBENCH_BOUNDARY'), true);
  delete template['proxy-providers'];
  snapshot.nodes.shift();
  assert.equal(has(compile(inputs), 'E_ROLE_OWNER_MISSING'), true);
});

test('DNS selectors preserve external interfaces and block only known protected routes', async () => {
  const inputs = await fixture();
  const { policy, snapshot, template } = inputs;
  const [front, regular] = snapshot.nodes;
  policy.workbench.nodeRoles = { [front.id]: 'front' };
  policy.groups.Daily = { mode: 'manual', members: [regular.id] };
  template.dns = { enable: true, nameserver: [
    'https://dns.fixture.invalid/dns-query#eth0&h3=true',
    'https://dns.fixture.invalid/dns-query#日本%20测试&h3=true',
  ] };
  const allowed = compile(inputs);
  assert.equal(allowed.ok, true, JSON.stringify(allowed.diagnostics));
  assert.deepEqual(allowed.config.dns, template.dns);
  assert.equal(has(allowed, 'W_DNS_SELECTOR_UNVERIFIED'), true);

  template.dns.nameserver.push('https://dns.fixture.invalid/dns-query#日本%20A&h3=true');
  const protectedDns = compile(inputs);
  assert.equal(has(protectedDns, 'E_DNS_OUTBOUND_REFERENCE'), true);
  assert.equal(protectedDns.config, undefined);

  template.dns.nameserver.pop();
  template['sub-rules'] = { Protected: ['MATCH,日本 A'] };
  template.listeners = [{ name: 'Protected listener', type: 'http', listen: '127.0.0.1', port: 18099, rule: 'Protected' }];
  const protectedRule = compile(inputs);
  assert.equal(has(protectedRule, 'E_RULE_TARGET'), true);
  assert.equal(has(protectedRule, 'E_LISTENER_FALLBACK'), true);
});

test('template rebuild retains resource intent and never downgrades an old mandatory binding', async () => {
  const { snapshot, policy } = await fixture();
  const [a, b] = snapshot.nodes;
  policy.workbench = {
    globalRule: and(), names: { [a.id]: 'A' }, groupRoles: ['Entry'],
    memberships: { Daily: { rule: or() } },
    derived: { 'i1-local': { nodeId: b.id, name: 'A entry' }, 'i1-group': { nodeId: b.id, name: 'Group entry' } },
  };
  policy.groups.Daily = { mode: 'manual', members: [b.id] };
  policy.chains = { overrides: {
    [a.id]: { kind: 'group', name: 'Entry' },
    'i1-local': { kind: 'node', id: a.id },
    'i1-group': { kind: 'group', name: 'Entry' },
  } };
  const updated = rebuildForTemplate(policy);
  assert.deepEqual(updated.groups, {});
  assert.equal(updated.workbench.memberships, undefined);
  assert.deepEqual(updated.workbench.globalRule, and());
  assert.deepEqual(Object.keys(updated.workbench.derived), ['i1-local']);
  assert.equal(updated.chains.overrides[a.id], undefined);
  assert.equal(updated.workbench.unbound[a.id], 'Entry');
  assert.equal(policy.workbench.derived['i1-group'].name, 'Group entry');
});

test('a source default cannot be weakened by a role override and automatic line names follow current names', async () => {
  const inputs = await fixture();
  const [front, landing] = inputs.snapshot.nodes;
  const { policy } = inputs;
  policy.workbench.sourceRoles = { A: 'front' };
  policy.workbench.nodeRoles = { [front.id]: 'all', [landing.id]: 'landing' };
  policy.workbench.derived = { 'i1-auto': { name: 'saved label', autoName: true, nodeId: landing.id } };
  policy.chains = { overrides: { 'i1-auto': { kind: 'node', id: front.id } } };
  policy.groups.Daily = { mode: 'manual', members: ['i1-auto', front.id] };
  assert.deepEqual(members(compile(inputs)), ['美国 B · 链式（日本 A）']);
  policy.workbench.names = { [front.id]: '固定前置' };
  const result = compile(inputs);
  assert.deepEqual(members(result), ['美国 B · 链式（固定前置）']);
  assert.equal(result.config.proxies.find(proxy => proxy.name.includes('· 链式'))['dialer-proxy'], '固定前置');
});

test('a changed protected identity requires one explicit replacement before output', async () => {
  const inputs = await fixture();
  const [original, entry] = inputs.snapshot.nodes;
  const { policy, snapshot } = inputs;
  policy.workbench.nodeRoles = { [original.id]: 'landing' };
  policy.workbench.names = { [original.id]: '固定落地' };
  policy.workbench.derived = { 'i1-migrate': { name: '链式落地', nodeId: original.id } };
  policy.workbench.memberships = { Daily: { order: ['i1-migrate', entry.id] } };
  policy.chains = { overrides: { 'i1-migrate': { kind: 'node', id: entry.id } } };
  policy.groups.Daily = { mode: 'manual', members: ['i1-migrate', entry.id] };
  const replacement = node(original.name, 1999, original.sourceId);
  replacement.id = await stableNodeId(replacement.proxy);
  snapshot.nodes[0] = replacement;
  assert.equal(compile(inputs).ok, false);
  const transferred = rebind(policy, snapshot, original.id, replacement.id);
  const result = compile({ ...inputs, policy: transferred });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.config.proxies.some(item => item.name === '固定落地' || item.name === original.name), false);
  assert.deepEqual(members(result), ['链式落地', entry.name]);
  assert.equal(result.config.proxies.find(item => item.name === '链式落地')['dialer-proxy'], entry.name);
});

test('native adapter namespaces retained snapshots by the actual output and reports a miss without reading sources', async () => {
  const { snapshot, policy } = await fixture();
  const payload = { proxies: snapshot.nodes.slice(0, 2).map(entry => entry.proxy) };
  const stored = new Map();
  const cache = { get: key => stored.get(key), set: (key, value) => stored.set(key, value) };
  const profileId = policy.profileId;
  let reads = 0;
  const produceArtifact = async ({ type, name }) => {
    reads++;
    if (type === 'collection') return {
      result: payload.proxies,
      raw: { A: [JSON.stringify(payload)] },
    };
    return JSON.stringify([JSON.stringify(name === 'policy' ? policy :
      { 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: ['日本 A'] }], rules: ['MATCH,Daily'] })]);
  };
  const invoke = (fileName, args) => generate({ fileName, args: { profileId, ...args }, cache,
    produceArtifact, parseProxies: text => JSON.parse(text).proxies });
  const snapshotArgs = { mode: 'snapshot', outputFile: 'output' };
  assert.deepEqual(JSON.parse(await invoke('snapshot', snapshotArgs)), { code: 'E_NO_SNAPSHOT' });
  assert.equal(reads, 0);
  await invoke('output', { collection: 'sources', policyFile: 'policy', templateFile: 'base', snapshotFile: 'snapshot' });
  const last = await invoke('snapshot', snapshotArgs);
  assert.equal(JSON.parse(last).generation.fileName, 'output');
  assert.equal(JSON.parse(last).nodes[0].proxy, undefined);
  assert.deepEqual(JSON.parse(await invoke('snapshot', { ...snapshotArgs, outputFile: 'another' })), { code: 'E_NO_SNAPSHOT' });
  assert.equal(await invoke('snapshot', snapshotArgs), last);
  assert.equal(reads, 3);
  stored.clear();
  assert.deepEqual(JSON.parse(await invoke('snapshot', snapshotArgs)), { code: 'E_NO_SNAPSHOT' });
  assert.equal(reads, 3);
});
