import assert from 'node:assert/strict';
import test from 'node:test';
import { openFilter, openComplexFilter, filterTree, updateCondition } from '../src/editor/filter.mjs';
import { emptySnapshot, evaluate, freshPolicy, parseNodeObjects, readInspectionSnapshot, readSnapshot } from '../src/editor/project.mjs';
import { generationMatches } from '../src/editor/output.mjs';
import { digestIdentity } from '../src/identity.mjs';
import { adjustMember } from '../src/editor/actions.mjs';
import { persistentSnapshots } from '../src/snapshots.mjs';
import { backupForSave, policyForSave, prepareProject, restoreProject } from '../src/editor/persistence.mjs';
import { byteSize, maxBackupBytes, maxInputBytes, parseBackup, parsePolicy } from '../src/data.mjs';
import { nativeWorkspace } from '../src/editor/substore.mjs';
import { generate } from '../src/substore.mjs';
import { conditionPredicate } from '../src/conditions.mjs';
import { parse } from 'yaml';

const regex = (op, ...values) => ({ field: 'name', op, values });
const names = ['JP One', 'JPN', 'HK Two', 'SG Three', 'aa'];
async function fixture(type = 'socks5') {
  const policy = freshPolicy('reliability');
  const template = { 'proxy-groups': [{ name: 'Pool', type: 'select' }], rules: ['MATCH,REJECT'],
    dns: { enable: false }, 'mixed-port': 7890 };
  const nodes = await parseNodeObjects(names.map((name, i) => ({ name, type, server: '192.0.2.1', port: 1080 + i })), 'A');
  return { policy, template, snapshot: { ...emptySnapshot(policy), nodes } };
}
const members = async rule => {
  const project = await fixture();
  project.policy.workbench.memberships = { Pool: { rule } };
  return evaluate(project).config['proxy-groups'][0].proxies;
};

test('D01: editing sources preserves untouched positive and negative regexes and their actual members', async () => {
  const rule = { op: 'and', items: [regex('regex', '^JP '), regex('not-regex', 'One ')] };
  const draft = openFilter(rule);
  assert.deepEqual(filterTree(draft), rule);
  draft.sourceMode = 'selected';
  draft.sources = ['A'];
  const changed = filterTree(draft);
  assert.deepEqual(changed.items.filter(leaf => leaf.field === 'name'), rule.items);
  assert.deepEqual(await members(changed), ['JP One']);
});

test('D02: editing an alternative preserves the root leaf, literal commas and quantifiers', async () => {
  const root = regex('regex', '^JP ', '^HK(,| )', '^a{1,3}$');
  const advanced = openComplexFilter(openFilter(root));
  assert.deepEqual(filterTree(advanced), root);
  updateCondition(advanced.tree, 'value:0:1', '^SG ');
  const changed = filterTree(advanced);
  assert.deepEqual(changed, regex('regex', '^JP ', '^SG ', '^a{1,3}$'));
  assert.deepEqual(await members(changed), ['JP One', 'SG Three', 'aa']);
  const nested = openComplexFilter(openFilter({ op: 'or', items: [
    { op: 'and', items: [regex('not-regex', '^JP ', '^HK(,| )')] },
  ] }));
  updateCondition(nested.tree, 'value:0.0:1', '^SG ');
  assert.deepEqual(await members(filterTree(nested)), ['JPN', 'HK Two', 'aa']);
});

test('D05: an automatic node without an ID cannot acquire an exclusion or guessed fixed binding', async () => {
  const project = await fixture('http');
  project.policy.workbench.memberships = { Pool: { rule: { op: 'and', items: [] } } };
  const group = { name: 'Pool', fixed: [] };
  const resource = { kind: 'node', name: 'JP One', id: null };
  assert.equal(adjustMember(project, group, resource, 'remove'), project);
  assert.equal(adjustMember(project, group, resource, 'add'), project);
  assert.deepEqual(evaluate(project).config['proxy-groups'][0].proxies, names);
});

test('D03: final save checks order limits without filling defaults or dropping absent IDs', async () => {
  const project = await fixture();
  const { nodes } = project.snapshot;
  const missing = Array.from({ length: 4999 }, (_, i) => 'n1-' + i.toString(16).padStart(64, '0'));
  const returning = nodes[2];
  project.policy.workbench.memberships = { Pool: { rule: { op: 'and', items: [] }, order: missing } };
  const absent = { ...project, snapshot: { ...project.snapshot, nodes: nodes.filter(node => node !== returning) } };
  const limits = absent.policy.workbench.memberships.Pool.order;
  assert.equal(JSON.parse(policyForSave(await prepareProject(absent))).workbench.memberships.Pool.order.length, 4999);
  limits.unshift(returning.id);
  const next = await prepareProject(absent, 2);
  const readBack = parsePolicy(policyForSave(next));
  assert.deepEqual(readBack.workbench.memberships.Pool.order, limits);
  assert.equal(readBack.workbench.memberships.Pool.order.length, 5000);
  assert.equal(absent.policy.revision, 1);
  assert.equal(absent.policy.workbench.templateId, undefined);
  assert.deepEqual(evaluate({ ...absent, policy: readBack }).config, evaluate(absent).config);
  assert.deepEqual(evaluate({ ...project, policy: readBack }).config['proxy-groups'][0].proxies,
    ['HK Two', 'JP One', 'JPN', 'SG Three', 'aa']);
  const over = structuredClone(next);
  over.policy.workbench.memberships.Pool.order.push(nodes[0].id);
  assert.throws(() => policyForSave(over), /E_POLICY_SCHEMA/);
  assert.throws(() => policyForSave({ ...next, template: { ...next.template, rules: ['MATCH,Missing'] } }), /E_SAVE_CHECK/);
});

test('D04: exact UTF-8 limits differ between complete backups and ordinary inputs', async () => {
  const padded = (value, size) => {
    const empty = JSON.stringify({ ...value, text: '' });
    const remaining = size - byteSize(empty);
    return JSON.stringify({ ...value, text: '中'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3) });
  };
  for (const limit of [maxInputBytes - 1, maxInputBytes]) {
    const text = padded({}, limit);
    assert.equal(byteSize(text), limit);
    assert.ok(parseBackup(text).text);
  }
  assert.throws(() => parseBackup(padded({}, maxInputBytes + 1)), /E_IMPORT_SIZE/);
  for (const limit of [maxBackupBytes - 1, maxBackupBytes]) {
    const text = padded({ kind: 'proxy-workflow-backup' }, limit);
    assert.equal(byteSize(text), limit);
    assert.ok(parseBackup(text).text);
  }
  assert.throws(() => parseBackup(padded({kind: 'proxy-workflow-backup'}, maxBackupBytes + 1)), /E_BACKUP_SIZE/);
  assert.throws(() => parseBackup(padded({kind: 'proxy-workflow-standard-draft'}, maxInputBytes + 1)), /E_IMPORT_SIZE/);
  assert.throws(() => parseBackup(JSON.stringify({ kind: 'proxy-workflow-backup', array: Array(100_000).fill('x') })), /E_INPUT_LIMIT/);
  assert.throws(() => parseBackup('{"kind":"proxy-workflow-backup","__proto__":{}}'), /E_INPUT_KEY/);
  const project = await fixture();
  project.policy.workbench.memberships = { Pool: { rule: { op: 'and', items: [] } } };
  const innerBackup = size => JSON.stringify({ kind: 'proxy-workflow-backup', schemaVersion: 1, policy: project.policy,
    baseText: padded(project.template, size), sources: { A: JSON.stringify({ proxies: project.snapshot.nodes.map(node => node.proxy) }) } });
  await assert.rejects(restoreProject(innerBackup(maxInputBytes + 1)), /E_TEMPLATE_INPUT/);
  await assert.doesNotReject(restoreProject(innerBackup(maxInputBytes)));
});

test('D04: unverified standard drafts round-trip without claiming compilability', async () => {
  const project = await fixture();
  project.baseText = JSON.stringify(project.template);
  project.sources = { A: JSON.stringify({ proxies: project.snapshot.nodes.map(node => node.proxy) }) };
  project.policy.workbench.contract = 'explicit-members-v1';
  project.policy.workbench.pendingImport = ['Pool'];
  const next = await prepareProject(project);
  await assert.rejects(backupForSave(next), /E_SAVE_CHECK/);
  const restored = await restoreProject(await backupForSave(next, true));
  assert.equal(restored.draft, true);
  assert.deepEqual(restored.project.policy, next.policy);
  assert.equal(evaluate(restored.project).ok, false);
});

test('N03: native default capacity does not block preflight; the workbench file limit still applies', async () => {
  const online = nativeWorkspace(new URL('http://127.0.0.1/api/file/editor'),
    { outputFile: 'out', snapshotFile: 'checkpoint' }, '');
  const originalFetch = globalThis.fetch;
  const methods = [];
  globalThis.fetch = async (_url, options) => {
    methods.push(options.method ?? 'GET');
    throw new Error('unexpected request');
  };
  try {
    const atLimit = '中'.repeat(Math.floor(maxInputBytes / 3)) + 'x'.repeat(maxInputBytes % 3);
    await assert.rejects(online.save({}, {}, '', atLimit + 'x'), /E_POLICY_INPUT/);
    assert.deepEqual(methods, []);
    await assert.rejects(online.save({}, {}, '', atLimit), /E_ONLINE_NETWORK/);
    assert.deepEqual(methods, ['GET']);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('node inspection follows native cache strategy without forced noCache and never reads or writes the success snapshot', async () => {
  const entrySource = 'fixed ProxyFlow entry';
  const args = { mode: 'generate', profileId: 'inspect-scope', collection: 'sources', policyFile: 'plan', templateFile: 'base' };
  const files = {
    out: { name: 'out', source: 'local', content: 'generate', process: [{ type: 'Script Operator', args: {
      mode: 'script', content: entrySource, arguments: args,
    } }] },
    plan: { name: 'plan', source: 'local', content: '{"profileId":"inspect-scope"}', process: [] },
    base: { name: 'base', source: 'local', content: '{"proxy-groups":[]}', process: [] },
  };
  const preview = { kind: 'preview', schemaVersion: 1, profileId: 'inspect-scope', identityVersion: 'native-sha256-v1',
    admission: 'upstream', completeness: 'complete', capturedAt: '2026-12-15T00:00:00.000Z',
    nodes: [{ id: null, name: 'Fixture node', protocol: 'socks5', attributes: {}, eligibility: { accepted: true } }] };
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input);
    requests.push({ url, method: options.method ?? 'GET' });
    const whole = /^\/api\/wholeFile\/(.+)$/.exec(url.pathname);
    if (whole) return new Response(JSON.stringify({ data: files[decodeURIComponent(whole[1])] }));
    if (url.pathname === '/api/file/out') return new Response(JSON.stringify(preview));
    assert.fail(`unexpected native request ${options.method ?? 'GET'} ${url.pathname}`);
  };
  try {
    const online = nativeWorkspace(new URL('http://127.0.0.1/api/file/editor'),
      { outputFile: 'out', snapshotFile: 'checkpoint' }, entrySource);
    const active = { outputFile: 'out', bundleFile: 'out', snapshotFile: 'checkpoint', profileId: 'inspect-scope',
      policyFile: 'plan', templateFile: 'base', collection: 'sources', admission: 'upstream', output: files.out };
    const text = await online.inspect(active, files.plan, files.base.content);
    assert.deepEqual(readInspectionSnapshot(text, active), preview);
    const inspection = requests.find(request => request.url.pathname === '/api/file/out');
    assert.equal(inspection.method, 'GET');
    assert.match(inspection.url.searchParams.get('pwInspect'), /^[a-f0-9-]{36}$/);
    assert.equal(inspection.url.searchParams.has('noCache'), false);
    assert.equal(requests.some(request => request.method === 'PATCH' || request.url.pathname.includes('checkpoint')), false);
    const generation = { fileName: 'out', collection: 'sources', policyFile: 'plan', templateFile: 'base' };
    assert.throws(() => readInspectionSnapshot(JSON.stringify({ ...preview, generation }), active), /E_ONLINE_INSPECT_BINDING/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('R04: equal and older starts never report success or replace the durable checkpoint', () => {
  const args = { profileId: 'x', templateFile: 'base', policyFile: 'plan' };
  const records = new Map([['files', [
    { name: 'output', process: [{ type: 'Script Operator', args: { mode: 'script', arguments: args } }] },
    { name: 'base', content: '{}' }, { name: 'plan', content: '{}' },
  ]]]);
  const store = { read: key => records.get(key), write: (value, key) => records.set(key, value) };
  const checkpoint = revision => ({ revision, generation: { fileName: 'output' } });
  const remember = (revision, startedAt) =>
    persistentSnapshots(store, 'test').remember(checkpoint(revision), startedAt, args, '{}', '{}');
  assert.equal(remember(2, 200), true);
  assert.equal(remember(1, 100), false);
  assert.equal(remember(3, 200), false);
  assert.deepEqual(persistentSnapshots(store, 'test').read(), checkpoint(2));
  const fresh = persistentSnapshots(store, 'test', 'new-install');
  assert.equal(fresh.read(), undefined);
  const installed = { ...args, snapshotId: 'new-install' };
  records.get('files')[0].process[0].args.arguments = installed;
  assert.equal(remember(3, 300), false);
  assert.equal(fresh.remember(checkpoint(1), 301, installed, '{}', '{}'), true);
  assert.deepEqual(fresh.read(), checkpoint(1));
  assert.equal(persistentSnapshots(store, 'test').read(), undefined);
});

test('snapshot validation separates invalid probe data from workspace mismatches', () => {
  const preview = { ...emptySnapshot(freshPolicy('test')), kind: 'preview', nodes: [
    { id: null, name: 'Fail', protocol: 'ss', attributes: {}, eligibility: { accepted: false },
      detection: { status: 'failed', ipv4Error: 'deferred', ipv6Error: 'tls' } },
  ] };
  const active = { profileId: 'test' };
  const read = () => readInspectionSnapshot(JSON.stringify(preview), active);
  assert.deepEqual(read(), preview);
  assert.throws(() => readInspectionSnapshot(JSON.stringify(preview), { profileId: 'other' }), /E_ONLINE_INSPECT_BINDING/);
  for (const invalid of [{ ipv4Error: 'raw exception' }, { ipv6Error: 1 }, { unexpected: 'tls' }]) {
    preview.nodes[0].detection = { status: 'failed', ...invalid };
    assert.throws(read, /E_ONLINE_SNAPSHOT_FORMAT/);
    assert.throws(() => readSnapshot(JSON.stringify(preview), active), /E_ONLINE_SNAPSHOT_FORMAT/);
  }
});

test('R04: generator reports write outcomes and returns the same YAML through skips and failures', async () => {
  const project = await fixture();
  project.policy.workbench.memberships = { Pool: { rule: regex('regex', '^JP ') } };
  const args = { profileId: 'reliability', collection: 'fixtures', templateFile: 'base', policyFile: 'plan', snapshotFile: 'checkpoint' };
  const proxies = project.snapshot.nodes.map(node => ({ ...node.proxy }));
  proxies.at(-1)._pw = { schemaVersion: 1, status: 'failed', ipv4Error: 'timeout', ipv6Error: 'tls' };
  const records = new Map([['files', [
    { name: 'out', process: [{ type: 'Script Operator', args: { mode: 'script', arguments: args } }] },
    { name: 'base', content: JSON.stringify(project.template) }, { name: 'plan', content: JSON.stringify(project.policy) },
  ]]]);
  const read = key => records.get(key);
  const warnings = [];
  const receipts = [];
  const run = (time, store) => generate({ args, fileName: 'out', now: () => time, store,
    warn: warning => warnings.push(warning), reportSnapshot: receipt => receipts.push(receipt),
    parseProxies: text => JSON.parse(text).proxies,
    produceArtifact: async ({ type, name }) => type === 'file' ?
      JSON.stringify([read('files').find(file => file.name === name).content]) : { raw: { A: [JSON.stringify({ proxies })] }, result: proxies },
  });
  const write = (value, key) => records.set(key, value);
  const yaml = await run(200, { read, write });
  const saved = records.get('pw.snapshot.v3:reliability:out:checkpoint');
  const active = { ...args, outputFile: 'out' };
  const text = await generate({ args: { ...args, mode: 'snapshot', outputFile: 'out' }, fileName: 'checkpoint', store: { read, write } });
  const snapshot = readSnapshot(text, active);
  assert.deepEqual(snapshot.nodes.at(-1).detection, { status: 'failed', ipv4Error: 'timeout', ipv6Error: 'tls' });
  assert.equal(receipts.at(-1), 'advanced:' + await digestIdentity(snapshot));
  assert.ok(await generationMatches(yaml, snapshot, { revision: project.policy.revision, digest: await digestIdentity([project.template, project.policy]) }));
  assert.throws(() => readSnapshot(text, { ...active, outputFile: 'other' }), /E_ONLINE_SNAPSHOT_BINDING/);
  assert.deepEqual(parse(yaml), evaluate(project).config);
  assert.match(receipts.at(-1), /^advanced:[a-f0-9]{64}$/);
  assert.equal(await run(200, { read, write }), yaml);
  assert.equal(await run(100, { read, write }), yaml);
  assert.deepEqual(receipts.slice(-2), ['skipped', 'skipped']);
  assert.equal(await run(300, { read, write: () => false }), yaml);
  assert.equal(await run(300, { read, write: () => { throw new Error('synthetic write failure'); } }), yaml);
  assert.deepEqual(receipts.slice(-2), ['failed', 'failed']);
  assert.equal(await run(300), yaml);
  assert.equal(receipts.at(-1), 'unconfirmed');
  assert.equal(records.get('pw.snapshot.v3:reliability:out:checkpoint'), saved);
  assert.deepEqual(warnings, ['W_SNAPSHOT_NOT_ADVANCED', 'W_SNAPSHOT_NOT_ADVANCED', 'W_SNAPSHOT_CACHE_WRITE', 'W_SNAPSHOT_CACHE_WRITE']);
});

test('N01: editing the second value does not rebuild an untouched exact name', () => {
  const rule = { field: 'name', op: 'equals', values: ['JP，One', 'HK Two'] };
  const draft = openComplexFilter(openFilter(rule));
  updateCondition(draft.tree, 'value:0:1', 'SG Three');
  assert.deepEqual(filterTree(draft), { ...rule, values: ['JP，One', 'SG Three'] });
});

test('N01: values, sources and standard RE2JS expressions keep their exact text', () => {
  const tree = { op: 'and', items: [
    { field: 'name', op: 'contains', values: ['  JP，', 'HK\nTwo'] },
    { field: 'source', op: 'not-equals', values: ['One，A', 'Two B'] },
  ] };
  const basic = openFilter({ op: 'and', items: [tree.items[0]] });
  basic.include[1] = 'SG ';
  assert.deepEqual(filterTree(basic).items[0].values, ['  JP，', 'SG ']);
  const draft = openComplexFilter(openFilter(tree));
  updateCondition(draft.tree, 'value:1:1', 'Other B');
  assert.deepEqual(filterTree(draft).items[1].values, ['One，A', 'Other B']);
  assert.deepEqual(filterTree(draft).items[0], tree.items[0]);
  const predicate = conditionPredicate(regex('regex', '^（JP｜日本）$'));
  assert.ok(predicate({ name: '（JP｜日本）' }));
  assert.equal(predicate({ name: '日本' }), false);
  for (const unsupported of ['(?=日本)', '(?<=日本)', '(日本)\\1']) {
    assert.throws(() => conditionPredicate(regex('regex', unsupported)), /E_FILTER_REGEX_UNSUPPORTED/);
  }
});

test('a bound first-run workspace can save a migration before its first successful generation', async () => {
  const entry = 'verified entry';
  const operator = args => [{ type: 'Script Operator', args: { mode: 'script', content: entry, arguments: args } }];
  const files = {
    out: { process: operator({ profileId: 'demo', bundleFile: 'core', policyFile: 'plan', templateFile: 'base',
      collection: 'sources', snapshotFile: 'snap' }) },
    snap: { process: operator({ mode: 'snapshot', profileId: 'demo', bundleFile: 'core', outputFile: 'out' }) },
    plan: { content: 'old' }, base: { content: 'template' },
  };
  const originalFetch = globalThis.fetch;
  let status = 200;
  let writes = 0;
  globalThis.fetch = async (url, options) => {
    const [, , op, name] = url.pathname.split('/');
    if (op === 'wholeFile') return Response.json({ data: { name, content: '', source: 'local', ...files[name] } });
    if (name === 'snap') return Response.json({ code: 'E_NO_SNAPSHOT' }, { status });
    assert.equal(name, 'plan');
    assert.equal(options.method, 'PATCH');
    writes++;
    files.plan.content = JSON.parse(options.body).content;
    return Response.json({ status: 'success' });
  };
  try {
    const online = nativeWorkspace(new URL('https://example.invalid/api/file/editor'),
      { outputFile: 'out', snapshotFile: 'snap' }, entry);
    const { active, policyFile } = await online.load();
    const save = () => online.save(active, policyFile, 'template', 'migrated');
    status = 500;
    await assert.rejects(save(), /E_NO_SNAPSHOT/);
    status = 200;
    files.snap.process[0].args.arguments.outputFile = 'other';
    await assert.rejects(save(), /E_ONLINE_SNAPSHOT_BINDING/);
    assert.equal(writes, 0);
    files.snap.process[0].args.arguments.outputFile = 'out';
    assert.equal((await save()).content, 'migrated');
    assert.equal(writes, 1);
    await assert.rejects(online.confirmGeneration(active, { ...policyFile, content: 'migrated' }, 'template'), /E_NO_SNAPSHOT/);
  } finally { globalThis.fetch = originalFetch; }
});

test('only engine host processing gets a longer deadline and an interruption never retries', async t => {
  const entry = 'verified entry';
  const args = { profileId: 'demo', bundleFile: 'core', policyFile: 'plan', templateFile: 'base',
    collection: 'sources', snapshotFile: 'snap' };
  const output = { process: [{ type: 'Script Operator', args: { mode: 'script', content: entry, arguments: args } }] };
  const snap = { process: [{ type: 'Script Operator', args: { mode: 'script', content: entry,
    arguments: { profileId: 'demo', bundleFile: 'core', mode: 'snapshot', outputFile: 'out' } } }] };
  const timeouts = [];
  t.mock.method(AbortSignal, 'timeout', ms => { timeouts.push(ms); return new AbortController().signal; });
  const processing = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const [, , operation, name] = url.pathname.split('/');
    if (operation === 'wholeFile') return Response.json({ data: { name, source: 'local', content: '',
      ...({ out: output, snap })[name] } });
    if (name === 'snap') return Response.json({ code: 'E_NO_SNAPSHOT' });
    assert.equal(name, 'out');
    processing.push(timeouts.at(-1));
    throw new DOMException('timeout', 'TimeoutError');
  });
  for (const extra of [{}, { engineBinding: true }]) {
    const online = nativeWorkspace(new URL('https://example.invalid/api/file/editor'),
      { outputFile: 'out', snapshotFile: 'snap', ...extra }, entry);
    const { active, policyFile } = await online.load();
    for (const action of ['generate', 'inspect']) {
      await assert.rejects(online[action](active, policyFile, ''), /E_ONLINE_PROCESSING_INTERRUPTED/);
    }
  }
  assert.deepEqual(processing, [120000, 120000, 1800000, 1800000]);
  assert.equal(timeouts.filter(ms => ms !== 25000).length, 4);
});


test('gateway failure during processing warns that work may continue, without retrying', async t => {
  const entry = 'verified entry';
  const args = { profileId: 'demo', bundleFile: 'core', policyFile: 'plan', templateFile: 'base', collection: 'sources', snapshotFile: 'snap' };
  const output = { process: [{ type: 'Script Operator', args: { mode: 'script', content: entry, arguments: args } }] };
  const snap = { process: [{ type: 'Script Operator', args: { mode: 'script', content: entry,
    arguments: { profileId: 'demo', bundleFile: 'core', mode: 'snapshot', outputFile: 'out' } } }] };
  let status = 502, count = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    const [, , operation, name] = url.pathname.split('/');
    if (operation === 'wholeFile') return Response.json({ data: { name, source: 'local', content: '', ...({ out: output, snap })[name] } });
    if (name === 'snap') return Response.json({ code: 'E_NO_SNAPSHOT' });
    count++;
    return new Response('gateway unavailable', { status });
  });
  const online = nativeWorkspace(new URL('https://example.invalid/api/file/editor'),
    { outputFile: 'out', snapshotFile: 'snap', engineBinding: true }, entry);
  const { active, policyFile } = await online.load();
  for (status of [502, 503, 504]) {
    for (const action of ['generate', 'inspect']) {
      await assert.rejects(online[action](active, policyFile, ''), /E_ONLINE_PROCESSING_INTERRUPTED/);
    }
  }
  assert.equal(count, 6);
  status = 500;
  await assert.rejects(online.generate(active, policyFile, ''), /E_ONLINE_HTTP_500/);
  assert.equal(count, 7);
});
