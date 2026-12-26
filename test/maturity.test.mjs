import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compile.mjs';
import { identityVersion, stableNodeId } from '../src/identity.mjs';
import { describePaths } from '../src/quality-path.mjs';
import { migrateSourceIdentity, previewConnectionMigration } from '../src/resource-refs.mjs';
import { sourceResourceId, withNativePaths } from '../src/resources.mjs';
import { generate, projectSnapshot } from '../src/substore.mjs';

const template = { 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: ['REJECT'] }], rules: ['MATCH,Daily'] };
const newPolicy = () => ({ schemaVersion: 2, profileId: 'demo', identityVersion, revision: 1,
  groups: {}, workbench: { resourceIdentity: 'source-v1' } });
const native = (name, port = 1080) => ({ name, type: 'socks5', server: '192.0.2.10', port, username: 'fixture', password: 'fixture-value' });
async function resource(name, sourceId, credentials = {}) {
  const proxy = { ...native(name), ...credentials };
  const id = await stableNodeId(proxy);
  return { id, resourceId: await sourceResourceId(id, sourceId), sourceId, name, protocol: proxy.type,
    eligibility: { accepted: true }, attributes: {}, proxy };
}
const collect = nodes => ({ nodes, schemaVersion: 1, profileId: 'demo', identityVersion, kind: 'production',
  admission: 'upstream', completeness: 'complete', capturedAt: '2026-12-11T01:00:00.000Z' });
const does = (result, code) => result.diagnostics.some(item => item.code === code);
const rule = { op: 'and', items: [{ field: 'source', op: 'equals', values: ['A'] }] };
const members = result => result.config?.['proxy-groups'][0].proxies;

const connectionPolicy = () => ({ ...newPolicy(), workbench: { resourceIdentity: 'connection-v1' } });
const source = (op, ...values) => ({ field: 'source', op, values });

test('one connection keeps one setting across source changes and uses the complete admitted source set', async () => {
  const a = await resource('原 A', 'A');
  const b = await resource('原 B', 'B', { port: '1080' });
  const different = await resource('原 A', 'A', { password: 'new-credential' });
  const policy = connectionPolicy();
  policy.workbench.names = { [a.id]: '示例' };
  policy.workbench.memberships = { Daily: { rule: { op: 'and', items: [source('equals', 'A'), source('equals', 'B')] } } };
  const make = nodes => compile({ snapshot: collect(nodes), template, policy });
  for (const nodes of [[a, a, b], [b, a], [b, await resource('改名 A', 'A')]]) {
    const result = make(nodes);
    assert.equal(result.config.proxies.length, 1);
    assert.deepEqual(members(result), ['REJECT', '示例']);
    assert.deepEqual(result.resources.map(row => row.id), [a.id]);
    assert.deepEqual(result.groups, compile({ snapshot: projectSnapshot(collect(nodes)), template, policy }).groups);
  }
  assert.deepEqual(members(make([a])), ['REJECT']);
  policy.workbench.memberships.Daily.rule = { op: 'or', items: [source('equals', 'B'), source('not-equals', 'B')] };
  assert.deepEqual(members(make([a, b])), ['REJECT', '示例']);
  assert.deepEqual(members(make([a])), ['REJECT', '示例']);
  policy.workbench.memberships.Daily.rule = source('not-equals', 'B');
  assert.deepEqual(members(make([a, b])), ['REJECT']);
  const unknown = { ...b, sourceId: undefined };
  assert.deepEqual(members(make([a, unknown])), ['REJECT']);
  policy.workbench.globalRule = source('equals', 'A');
  assert.equal(make([a, b, different]).config.proxies.length, 2);
  delete policy.workbench.globalRule;
  const raw = { ...template, 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: [a.name, b.name] }] };
  assert.deepEqual(members(compile({ snapshot: collect([a, b]), template: raw, policy: connectionPolicy() })), [a.name]);
});

test('admission, restrictive roles and actual upstream routes are resolved before group membership', async () => {
  const a = await resource('同连接 A', 'A');
  const b = await resource('同连接 B', 'B');
  const rejected = { ...b, eligibility: { accepted: false } };
  const policy = connectionPolicy();
  policy.workbench.memberships = { Daily: { rule: source('equals', 'B') } };
  const make = nodes => compile({ snapshot: collect(nodes), template, policy });
  assert.deepEqual(members(make([a, rejected])), ['REJECT']);
  assert.equal(make([b, rejected]).config, undefined);
  assert.equal(does(make([a, { ...b, detection: { status: 'exempt' } },
    { ...a, detection: { status: 'ok' } }]), 'E_RESOURCE_MEASUREMENT_CONFLICT'), true);
  policy.workbench.sourceRoles = { A: 'front', B: 'landing' };
  assert.equal(does(make([a, b]), 'E_ROLE_CONFLICT'), true);
  delete policy.workbench.sourceRoles.B;
  assert.deepEqual(members(make([a, b])), ['REJECT']);
  delete policy.workbench.sourceRoles;

  const f1 = await resource('前置甲', 'C', { port: 9110 });
  const f2 = await resource('前置乙', 'D', { port: 9111 });
  const chainA = { ...a, dialer: f1.name };
  const chainB = { ...b, dialer: f2.name };
  assert.equal(does(make([chainA, chainB]), 'E_RESOURCE_PATH_CONFLICT'), true);
  const routes = await withNativePaths([chainA, chainB, f1, f2]);
  const result = make(routes);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.dialers, [[a.name, f1.name], [b.name, f2.name]]);
  assert.equal(result.config.proxies.length, 4);
  const single = make(await withNativePaths([chainA, { ...chainB, dialer: f1.name }, f1]));
  assert.equal(single.config.proxies.length, 2);
  assert.equal(single.config.proxies.find(proxy => proxy.name === a.name)['dialer-proxy'], f1.name);
  policy.chains = { overrides: { [routes[0].nativePathId]: { kind: 'none' } } };
  assert.equal(does(make(routes), 'E_CHAIN_REQUIRED'), true);
});

test('source-scoped migration previews conflicts and retains settings and distinct derived lines', async () => {
  const a = await resource('原 A', 'A');
  const b = await resource('原 B', 'B');
  const f1 = await resource('入口甲', 'C', { port: 9110 });
  const f2 = await resource('入口乙', 'D', { port: 9111 });
  const policy = newPolicy();
  policy.workbench.names = { [a.resourceId]: '名称甲', [b.resourceId]: '名称乙' };
  policy.groups.Daily = { mode: 'hybrid', match: { anyOf: [] }, include: [a.resourceId], exclude: [b.resourceId] };
  const snapshot = collect([a, b, f1, f2]);
  const old = JSON.stringify(policy);
  const preview = previewConnectionMigration(policy, snapshot);
  assert.deepEqual(preview.conflicts.map(item => item.code), ['E_MIGRATION_MEMBERSHIP', 'E_MIGRATION_NAMES']);
  assert.equal(preview.policy, undefined);
  assert.equal(JSON.stringify(policy), old);
  const ordered = structuredClone(policy);
  delete ordered.workbench.names;
  delete ordered.groups.Daily;
  ordered.workbench.memberships = { Daily: { order: [a.resourceId, f1.resourceId, b.resourceId] } };
  assert.equal(previewConnectionMigration(ordered, snapshot).conflicts[0].code, 'E_MIGRATION_ORDER');
  delete policy.workbench.names[b.resourceId];
  policy.groups.Daily.include = ['i1-first', 'i1-second'];
  policy.groups.Daily.exclude = [];
  policy.workbench.nodeRoles = { [a.resourceId]: 'landing', [b.resourceId]: 'landing' };
  policy.workbench.derived = { 'i1-first': { name: '甲线路', nodeId: a.resourceId }, 'i1-second': { name: '乙线路', nodeId: b.resourceId } };
  policy.workbench.memberships = { Daily: { order: ['i1-second', 'i1-first'] } };
  policy.chains = { overrides: { 'i1-first': { kind: 'node', id: f1.resourceId }, 'i1-second': { kind: 'node', id: f2.resourceId } } };
  const migrated = previewConnectionMigration(policy, snapshot);
  assert.deepEqual(migrated.conflicts, []);
  const result = compile({ snapshot, template, policy: migrated.policy });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(members(result), ['乙线路', '甲线路', 'REJECT']);
  assert.deepEqual(result.dialers, [['甲线路', '入口甲'], ['乙线路', '入口乙']]);
  assert.equal(migrated.policy.workbench.names[a.id], '名称甲');
  assert.equal(policy.workbench.resourceIdentity, 'source-v1');
  assert.equal(compile({ snapshot, template, policy }).ok, true);
});

test('v1 and unscoped v2 migrate their original connection IDs and still run as rollback policies', async () => {
  const a = await resource('原 A', 'A');
  const b = await resource('原 B', 'B');
  const snapshot = collect([a]);
  const original = { schemaVersion: 1, profileId: 'demo', identityVersion, revision: 1,
    groups: { Daily: { mode: 'manual', members: [a.id] } } };
  for (const policy of [original, { ...original, schemaVersion: 2, workbench: {} }]) {
    const old = compile({ snapshot, template, policy });
    const migrated = previewConnectionMigration(policy, collect([a, b]));
    assert.deepEqual(migrated.conflicts, []);
    assert.deepEqual(compile({ snapshot: collect([a, b]), template, policy: migrated.policy }).config, old.config);
    assert.deepEqual(compile({ snapshot, template, policy }).config, old.config);
  }
});

test('connection vectors remain backwards compatible and source scope is separate from routing identity', async () => {
  const a = native('显示名 A');
  const b = { password: a.password, port: '1080', server: '192.0.2.10', username: a.username, type: a.type, name: '重命名' };
  assert.equal(await stableNodeId(a), await stableNodeId(b));
  assert.notEqual(await stableNodeId(a), await stableNodeId({ ...b, password: 'credential-rotated' }));
  const vless = { type: 'vless', server: 'VLESS.example.invalid', port: 443, uuid: '00000000-0000-0000-0000-000000000001',
    tls: true, 'servername': 'sni.example.invalid', network:'ws', 'ws-opts': { path:'/example' } };
  assert.equal(await stableNodeId(vless), await stableNodeId({ ...vless, server: vless.server.toLowerCase() }));
  for (const change of [{ tls: false }, { servername: 'different.example.invalid' }, { network: 'grpc' },
    { 'reality-opts': { 'public-key': 'fixture-public-key' } }]) {
    assert.notEqual(await stableNodeId(vless), await stableNodeId({ ...vless, ...change }));
  }
  const first = await resource('同连接 1', 'A');
  const second = await resource('同连接 2', 'B');
  assert.equal(first.id, second.id);
  assert.notEqual(first.resourceId, second.resourceId);
  assert.equal((await resource('新显示名', 'A')).resourceId, first.resourceId);
  const front = native('前置', 2080);
  const proxies = [first.proxy, second.proxy, front, { ...second.proxy, name: '经前置', 'dialer-proxy': front.name }];
  const paths = await Promise.all(describePaths(proxies, await Promise.all(proxies.map(stableNodeId))));
  assert.equal(paths[0].id, paths[1].id);
  assert.notEqual(paths[0].id, paths[3].id);
});

test('different sources with the same connection retain separate renames, source conditions, exclusions and order', async () => {
  const a = await resource('原 A', 'A');
  const b = await resource('原 B', 'B');
  const policy = newPolicy();
  policy.groups.Daily = { mode: 'hybrid', match: { anyOf: [] }, include: [b.resourceId], exclude: [] };
  policy.workbench.names = { [a.resourceId]: '工作台 A' };
  policy.workbench.memberships = { Daily: { rule, order: [b.resourceId, a.resourceId] } };
  const make = nodes => compile({ snapshot: collect(nodes), template, policy });
  assert.deepEqual(members(make([a, b])), ['原 B', '工作台 A', 'REJECT']);
  assert.deepEqual(members(make([b, a])), members(make([a, b])));
  assert.deepEqual(members(make([a])), ['工作台 A', 'REJECT']);
  assert.deepEqual(members(make([a, await resource('重新添加 B', 'B')])), ['重新添加 B', '工作台 A', 'REJECT']);
  policy.groups.Daily.include = [];
  policy.groups.Daily.exclude = [a.resourceId];
  assert.deepEqual(members(make([a, b])), ['REJECT']);
  policy.workbench.globalRule = rule;
  assert.deepEqual(make([a, b]).config.proxies.map(proxy => proxy.name), ['工作台 A']);
  assert.deepEqual(make([a, b]).groups, compile({ snapshot: projectSnapshot(collect([a, b])), template, policy }).groups);
});

test('same-source identical observations can coalesce while separate names remain unbound and fail when protected', async () => {
  const a = await resource('甲', 'A');
  const b = await resource('乙', 'A');
  const policy = newPolicy();
  policy.workbench.memberships = { Daily: { rule } };
  const make = nodes => compile({ snapshot: collect(nodes), template, policy });
  assert.equal(make([a, structuredClone(a)]).config.proxies.length, 1);
  const ambiguous = make([a, b]);
  assert.equal(ambiguous.ok, true, JSON.stringify(ambiguous.diagnostics));
  assert.deepEqual(ambiguous.resources.map(node => node.id), [null, null]);
  assert.equal(does(ambiguous, 'W_RESOURCE_READ_ONLY'), true);
  assert.equal(make([a, { ...b, eligibility: { accepted: false } }]).ok, false);
  policy.workbench.nodeRoles = { [a.resourceId]: 'landing' };
  assert.equal(does(make([a, b]), 'E_RESOURCE_BINDING_AMBIGUOUS'), true);
  assert.equal(does(make([await resource('甲', 'A', { password: 'changed' })]), 'E_ROLE_OWNER_MISSING'), true);
  delete policy.workbench.nodeRoles;
  policy.workbench.sourceRoles = { A: 'landing' };
  assert.equal(does(make([await resource('甲', 'renamed-source')]), 'E_SOURCE_ROLE_MISSING'), true);
});

test('same native name can be disambiguated for auto resources without guessing raw references', async () => {
  const a = await resource('同名', 'A');
  const b = await resource('同名', 'A', { port: 2080 });
  const policy = newPolicy();
  policy.workbench.memberships = { Daily: { rule } };
  const make = (nodes, base = template) => compile({ snapshot: collect(nodes), template: base, policy });
  const names = config => config.proxies.map(proxy => proxy.name).sort();
  assert.equal(names(make([a, b]).config).length, 2);
  assert.deepEqual(names(make([b, a]).config), names(make([a, b]).config));
  const explicit = { ...template, 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: ['同名'] }] };
  assert.equal(does(make([a, b], explicit), 'E_RESOURCE_REFERENCE_AMBIGUOUS'), true);
  const landing = await resource('依赖重名', 'B', { port: 3080 });
  landing.dialer = '同名';
  assert.equal(does(make([a, b, landing]), 'E_RESOURCE_REFERENCE_AMBIGUOUS'), true);
});

test('explicit migration moves unique legacy v2 references including order and two independent derived paths', async () => {
  const landing = await resource('落地', 'A');
  const first = await resource('前置甲', 'B', { port: 2080 });
  const second = await resource('前置乙', 'C', { port: 3080 });
  const policy = newPolicy();
  delete policy.workbench.resourceIdentity;
  policy.groups.Daily = { mode: 'manual', members: ['i1-first', 'i1-second', first.id, second.id] };
  policy.workbench.nodeRoles = { [landing.id]: 'landing' };
  policy.workbench.names = { [first.id]: '甲' };
  policy.workbench.memberships = { Daily: { order: [first.id, second.id] } };
  policy.workbench.derived = { 'i1-first': { name: '落地一', nodeId: landing.id }, 'i1-second': { name: '落地二', nodeId: landing.id } };
  policy.chains = { overrides: { 'i1-first': { kind: 'node', id: first.id }, 'i1-second': { kind: 'node', id: second.id } } };
  const snapshot = collect([landing, first, second]);
  const migrated = migrateSourceIdentity(policy, snapshot);
  assert.equal(policy.workbench.resourceIdentity, undefined);
  assert.deepEqual(migrated.workbench.memberships.Daily.order, [first.resourceId, second.resourceId]);
  const result = compile({ snapshot, template, policy: migrated });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.equal(result.config.proxies.find(item => item.name === '落地一')['dialer-proxy'], '甲');
  assert.equal(result.config.proxies.find(item => item.name === '落地二')['dialer-proxy'], '前置乙');
  assert.throws(() => migrateSourceIdentity(policy, collect([landing, first, second, { ...first, sourceId: 'A' }])),
    /E_RESOURCE_MIGRATION_AMBIGUOUS/);
  assert.throws(() => migrateSourceIdentity(policy, collect([landing, second])), /E_RESOURCE_MIGRATION_AMBIGUOUS/);
});

test('durable snapshots keep the newer successful run and ignore unsaved or obsolete native inputs', async () => {
  const args = { profileId: 'demo', templateFile: 'base', policyFile: 'plan', collection: 'sources',
    bundleFile: 'bundle', snapshotFile: 'snapshot' };
  let policy = newPolicy();
  let activeTemplate = JSON.stringify(template);
  const operation = { type: 'Script Operator', args: { mode: 'script', arguments: args } };
  const actual = new Map();
  const store = {
    read: key => key === 'files' ? [{ name: 'base', content: activeTemplate },
      { name: 'plan', content: JSON.stringify(policy) }, { name: 'output', process: [operation] }] : actual.get(key),
    write: (value, key) => actual.set(key, value),
  };
  let next;
  let gate;
  let started;
  const slow = new Promise(resolve => { gate = resolve; });
  const observed = new Promise(resolve => { started = resolve; });
  let clocks = [1000, 2000, 3000, 4000, 5000, 6000];
  const produceArtifact = async ({ type, name }) => {
    if (type === 'file') return JSON.stringify([name === 'base' ? activeTemplate : JSON.stringify(policy)]);
    const version = next;
    if (version === '迟到') { started(); await slow; }
    if (version === '失败') throw new Error('E_TEST_UPSTREAM');
    const proxy = { ...native(version), _subName: 'A' };
    return { result: [proxy], raw: { A: [JSON.stringify({ proxies: [proxy] })] } };
  };
  const run = overrides => generate({ args: { ...args, ...overrides }, fileName: overrides?.mode === 'snapshot' ? 'snapshot' : 'output',
    produceArtifact, parseProxies: file => JSON.parse(file).proxies, store, now: () => clocks.shift() ?? 8000 });
  next = '迟到';
  const older = run();
  await observed;
  next = '最近';
  await run();
  const baseline = await run({ mode: 'snapshot', outputFile: 'output' });
  gate();
  await older;
  assert.equal(await run({ mode: 'snapshot', outputFile: 'output' }), baseline);
  next = '失败';
  await assert.rejects(run(), { message: 'E_COLLECTION_READ' });
  assert.equal(await run({ mode: 'snapshot', outputFile: 'output' }), baseline);
  next = '预览';
  await run({ collection: 'alternate' });
  assert.equal(await run({ mode: 'snapshot', outputFile: 'output' }), baseline);
  assert.equal(JSON.parse(await run({ mode: 'snapshot', outputFile: 'other-output' })).code, 'E_NO_SNAPSHOT');
  assert.equal(JSON.parse(baseline).nodes[0].proxy, undefined);
});
