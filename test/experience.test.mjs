import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { compile } from '../src/compile.mjs';
import { conditionPredicate } from '../src/conditions.mjs';
import { identityVersion, digestIdentity, stableNodeId } from '../src/identity.mjs';
import { builtinMemberRestriction, builtinResources } from '../src/outbounds.mjs';
import { adjustMember } from '../src/editor/actions.mjs';
import { workspaceChanges, changesHTML } from '../src/editor/changes.mjs';
import { diagnosticHTML, messages, nativeFailure, userFailure } from '../src/editor/feedback.mjs';
import { generationMatches, outputPreview, snapshotState } from '../src/editor/output.mjs';
import { conditionAt, filterContent, filterTree, openComplexFilter, openFilter, updateCondition } from '../src/editor/filter.mjs';
import { freshPolicy, resourceView } from '../src/editor/project.mjs';

const template = { mode: 'rule', 'proxy-groups': [{ name: '日常', type: 'select', proxies: ['REJECT', 'COMPATIBLE'] }],
  rules: ['DOMAIN,fixture.invalid,日常', 'MATCH,日常'] };

const rootLeaves = [
  ...['contains', 'not-contains', 'regex', 'not-regex', 'equals', 'not-equals']
    .map(op => ({ field: 'name', op, values: ['JP'] })),
  ...['equals', 'not-equals'].map(op => ({ field: 'source', op, values: ['Source A'] })),
];

test('advanced filters open and round-trip every root leaf without changing its type or matches', () => {
  const resources = [{ name: 'JP', sourceId: 'Source A' }, { name: 'jp HK', sourceId: 'B' }, { name: 'JP test' }];
  for (const leaf of rootLeaves) {
    for (const group of [null, 'Pool']) {
      const parent = openFilter(leaf, group, false, null);
      const draft = openComplexFilter(parent);
      assert.match(filterContent(draft, [], [], '', '', ''), /data-field="operation:0"/);
      if (leaf.field === 'source') assert.match(filterContent(draft, [], [], '', '', ''), /Source A（未出现）/);
      assert.deepEqual(filterTree(draft), leaf);
      assert.deepEqual(resources.map(conditionPredicate(filterTree(draft))), resources.map(conditionPredicate(leaf)));
      if (leaf.field === 'name') {
        updateCondition(draft.tree, 'value:0', 'HK');
        assert.deepEqual(filterTree(draft), { ...leaf, values: ['HK'] });
      } else {
        updateCondition(draft.tree, 'value:0', 'Source B');
        assert.deepEqual(filterTree(draft), { ...leaf, values: ['Source B'] });
      }
      assert.deepEqual(filterTree(parent), leaf);
    }
  }
});

test('existing combinations and literal text stay intact across editor modes and use the original limits', () => {
  const leaf = { field: 'name', op: 'regex', values: ['^JP, ', '^HK'] };
  const reordered = { op: 'and', items: [
    { field: 'name', op: 'not-contains', values: ['Sample, test'] },
    { field: 'source', op: 'equals', values: ['A'] },
  ] };
  for (const rule of [leaf, reordered, { op: 'or', items: [reordered, leaf] }]) {
    const draft = openFilter(rule, 'Pool', false, null);
    assert.deepEqual(filterTree(draft), rule);
    assert.deepEqual(filterTree(openComplexFilter(draft)), rule);
  }
  const editor = openComplexFilter(openFilter(leaf, 'Pool', false, null));
  conditionAt(editor.tree, 'root').items.push(rootLeaves[0]);
  assert.deepEqual(filterTree(editor), { op: 'and', items: [leaf, rootLeaves[0]] });
  const deep = [1, 2, 3].reduce(tree => ({ op: 'and', items: [tree] }), leaf);
  assert.doesNotThrow(() => conditionPredicate(filterTree(openComplexFilter(openFilter(deep, null, false, null)))));
  assert.throws(() => conditionPredicate({ op: 'and', items: [deep] }), /E_FILTER_LIMIT/);
});

async function fixture(base = template) {
  const proxy = { type: 'socks5', name: '演练 · 加入 <em>节点</em>', server: '192.0.2.30', port: 1080 };
  const id = await stableNodeId(proxy);
  const snapshot = { schemaVersion: 1, profileId: 'local', identityVersion, kind: 'production', completeness: 'complete',
    capturedAt: '2026-12-11T00:00:00Z', nodes: [{ id, name: proxy.name, protocol: proxy.type, eligibility: { accepted: true },
      proxy, attributes: {} }] };
  return { template: structuredClone(base), policy: freshPolicy(), snapshot, baseText: JSON.stringify(base), sources: {} };
}

function picture(project) {
  const compiled = compile(project);
  const view = resourceView(project, compiled);
  const resources = [...view.groups, ...view.nodes, ...view.lines, ...builtinResources];
  return { ...compiled, ...view, byKey: new Map(resources.map(item => [item.key, item])),
    byName: new Map(resources.map(item => [item.currentName ?? item.name, item])) };
}

test('release source diagnostics have feedback and raw response messages never reach markup', async () => {
  const paths = (await readdir(new URL('../src', import.meta.url), { recursive: true })).filter(name => name.endsWith('.mjs') && name !== 'editor/feedback.mjs');
  const texts = await Promise.all([...paths.map(path => new URL('../src/' + path, import.meta.url)),
    new URL('../scripts/build.mjs', import.meta.url)].map(path => readFile(path, 'utf8')));
  const technical = new Set(['E_ONLINE_', 'E_ONLINE_HTTP_', 'E_OPERATION_UNKNOWN']);
  const codes = new Set(texts.flatMap(text => text.match(/\b[EW]_[A-Z][A-Z\d_]+\b/g) ?? []));
  assert.deepEqual([...codes].filter(code => !technical.has(code) && !Object.hasOwn(messages, code)), []);
  const secret = 'https://private.invalid/sub?token=hidden&secret=sample';
  assert.equal(nativeFailure('E_ROLE_CONFLICT: ' + secret), 'E_ROLE_CONFLICT');
  assert.equal(userFailure(new Error(secret)).code, 'E_OPERATION_UNKNOWN');
  const view = diagnosticHTML([
    { code: 'E_ROLE_CONFLICT', path: 'template.' + secret, detail: 'password=private123' },
    { code: 'W_STANDARD_RULE_FALLTHROUGH', severity: 'warning' },
  ]);
  assert.match(view, /仅前置和仅落地/);
  assert.match(view, /data-severity="warning"/);
  assert.match(view, /<details class="small">/);
  assert.doesNotMatch(view, /private.invalid|private123|token=hidden|<details open/);
});

test('built-in membership remains a fixed named reference, with current constraints and legacy display', async () => {
  const project = await fixture();
  const initial = picture(project);
  const group = initial.groups[0];
  const direct = initial.byName.get('DIRECT');
  assert.equal(builtinMemberRestriction(group, direct.name), '');
  assert.match(builtinMemberRestriction({ ...group, protectedPath: true }, direct.name), /前置/);
  assert.match(builtinMemberRestriction({ ...group, type: 'fallback' }, direct.name), /手动选择/);
  assert.ok(builtinMemberRestriction(group, 'PASS'));
  const added = adjustMember(project, group, direct, 'add');
  const output = compile(added);
  assert.deepEqual(output.config['proxy-groups'][0].proxies, ['REJECT', 'COMPATIBLE', 'DIRECT']);
  assert.equal(output.config.proxies.some(item => item.name === 'DIRECT'), false);
  assert.deepEqual(compile(adjustMember(added, picture(added).groups[0], direct, 'remove')).config['proxy-groups'][0].proxies,
    ['REJECT', 'COMPATIBLE']);
  const wrong = structuredClone(project);
  wrong.template['proxy-groups'][0].proxies.push('GLOBAL');
  assert.ok(compile(wrong).diagnostics.some(item => item.code === 'E_GLOBAL_GROUP_MEMBER'));
});

test('chain warnings, quality admission and Provider protection retain distinct outcomes', async () => {
  const project = await fixture();
  project.policy.workbench.nodeRoles = { [project.snapshot.nodes[0].id]: 'all' };
  const front = { type: 'socks5', name: '固定前置', server: '192.0.2.30', port: 2080 };
  const frontId = await stableNodeId(front);
  project.snapshot.nodes.push({ id: frontId, name: front.name, protocol: front.type, eligibility: { accepted: true }, proxy: front, attributes: {} });
  project.policy.workbench.derived = { 'i1-fixture': { name: '变更路径的线路', nodeId: project.snapshot.nodes[0].id } };
  project.policy.chains = { overrides: { 'i1-fixture': { kind: 'node', id: frontId } } };
  const normal = compile(project);
  assert.equal(normal.ok, true);
  assert.ok(normal.diagnostics.some(item => item.code === 'W_CHAIN_PATH_UNVERIFIED' && item.severity === 'warning'));
  assert.deepEqual(normal.config.rules, template.rules);
  project.template.rules.push('MATCH,DIRECT');
  assert.deepEqual(compile(project).config.rules, project.template.rules);
  const quality = compile({ ...project, snapshot: { ...project.snapshot, admission: 'quality' } });
  assert.ok(quality.diagnostics.some(item => item.code === 'E_QUALITY_PATH'));
  assert.equal(quality.config, undefined);
  project.template['proxy-providers'] = { One: { type: 'inline', payload: [front] } };
  project.policy.workbench.nodeRoles[frontId] = 'front';
  assert.ok(compile(project).diagnostics.some(item => item.code === 'E_PROVIDER_WORKBENCH_BOUNDARY'));
});

test('structured membership changes use stable names and separate diagnostic text from actions', async () => {
  const project = await fixture();
  const view = picture(project);
  const after = adjustMember(project, view.groups[0], view.nodes[0], 'add');
  const changes = workspaceChanges(project, after, view, picture(after));
  const joined = changes.find(item => item.action === 'join');
  assert.equal(joined.subject.key, view.nodes[0].key);
  assert.equal(joined.related.name, '日常');
  assert.equal(joined.relation, 'member');
  assert.match(changesHTML(changes), /&lt;em&gt;节点&lt;\/em&gt;/);
  assert.doesNotMatch(changesHTML(changes), /<em>/);
  const renamed = structuredClone(after);
  renamed.policy.workbench.names = { [joined.subject.key]: '改名 · 移出 ' + '长'.repeat(150) };
  assert.deepEqual(workspaceChanges(after, renamed, picture(after), picture(renamed)).map(item => item.action), ['change-node']);
});

test('YAML preview distinguishes incomplete, blocked, redacted, current, draft and stale inputs', async () => {
  const project = await fixture();
  const data = compile(project);
  const generated = { state: 'verified', yaml: 'verified' };
  const preview = overrides => outputPreview({ data, project, ...overrides });
  assert.equal(preview({ project: { ...project, template: null } }).state, 'no-template');
  assert.equal(preview({ project: { ...project, snapshot: null } }).state, 'no-nodes');
  assert.equal(preview({ data: { ok: false }, online: true, generated }).state, 'blocked');
  assert.equal(preview().state, 'offline');
  assert.equal(preview({ data: { ok: true } }).state, 'redacted');
  assert.equal(preview({ online: true, dirty: true, generated }).state, 'draft');
  assert.deepEqual(preview({ online: true, generated }), { state: 'generated', yaml: 'verified' });
  assert.equal(preview({ online: true, generated: { state: 'stale' } }).yaml, undefined);
  assert.equal(preview({ online: true, generated: { state: 'unverified' } }).yaml, undefined);
  const saved = { revision: 2, digest: 'test' };
  const snapshot = { ...project.snapshot, revision: 2,
    generation: { configDigest: 'test', outputDigest: await digestIdentity('canonical') } };
  assert.equal(await generationMatches('canonical\n', snapshot, saved), true);
  assert.equal(await generationMatches('older', snapshot, saved), false);
  assert.equal(await generationMatches('canonical', snapshot, { ...saved, revision: 3 }), false);
  assert.equal(snapshotState(snapshot, saved, Date.parse(snapshot.capturedAt)).state, 'available');
  assert.equal(snapshotState(snapshot, { ...saved, digest: 'changed' }).state, 'different-inputs');
  assert.equal(snapshotState(snapshot, saved, Date.parse(snapshot.capturedAt) + 86_400_000).state, 'aged');
});
