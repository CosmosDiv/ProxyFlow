import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustMember, updateGroup } from '../src/editor/actions.mjs';
import { compile } from '../src/compile.mjs';
import { parseTemplate } from '../src/data.mjs';
import { initialWorkspace } from '../src/install/initial.mjs';
import { buildPortableTemplate } from '../src/portable-template.mjs';
import { createLocalDraft, readLocalDraft, writeLocalDraft } from '../src/editor/local-state.mjs';
import { planTemplateImport } from '../src/editor/standard-import.mjs';
import { conflictRisks, describeMembers, importOverview, memberDecision } from '../src/editor/template-review.mjs';
import { policyForSave } from '../src/editor/persistence.mjs';
import { emptySnapshot, evaluate, freshPolicy, parseNodeObjects, resourceView } from '../src/editor/project.mjs';

test('imported fixed members, ordering, renames and structural checks work before subscribing to any nodes', async () => {
  const init = await initialWorkspace();
  const source = { policy: JSON.parse(init.policyContent), template: parseTemplate(init.templateContent), snapshot: null };
  const initialEval = evaluate(source);
  assert.equal(initialEval.ok, false);
  assert.deepEqual(initialEval.diagnostics, []);
  const initialView = resourceView(source, initialEval);
  assert.deepEqual(initialView.groups.find(g => g.name === '国内流量')?.members, ['DIRECT']);

  const input = { 'proxy-groups': [
    { name: 'Main', type: 'select', proxies: ['Backup', 'DIRECT'] },
    { name: 'Backup', type: 'select' },
  ], rules: ['MATCH,Main'] };
  const plan = await planTemplateImport(source, input, { online: true });
  const { next, pending } = plan;
  assert.match(importOverview(plan), /已从 YAML 读取 1 个策略组的成员/);
  assert.match(importOverview(plan), /1 个策略组暂无成员，可以保存/);
  const ev = evaluate(next);
  assert.equal(ev.ok, false);
  assert.deepEqual(ev.diagnostics, []);
  const view = resourceView(next, ev);
  assert.deepEqual(view.groups.map(g => g.name), ['Main', 'Backup']);
  assert.deepEqual(view.groups[0].members, ['Backup', 'DIRECT']);
  assert.deepEqual(view.groups[0].outputMembers, ['Backup', 'DIRECT']);
  assert.deepEqual(pending, []);

  // Reordering fixed members via membership.order takes effect immediately without a snapshot.
  const reordered = structuredClone(next);
  reordered.policy.workbench.memberships.Main.order = ['DIRECT', 'Backup'];
  const reorderedView = resourceView(reordered, evaluate(reordered));
  assert.deepEqual(reorderedView.groups[0].members, ['DIRECT', 'Backup']);
  assert.deepEqual(reorderedView.groups[0].outputMembers, ['DIRECT', 'Backup']);

  // Renaming a referenced child group immediately updates parent group members without a snapshot.
  const renamed = updateGroup(reordered, 'Backup', { name: 'Backup-Renamed', type: 'select', role: 'normal', hidden: false });
  const renamedView = resourceView(renamed, evaluate(renamed));
  assert.deepEqual(renamedView.groups[0].members, ['DIRECT', 'Backup-Renamed']);

  // Structural cycles are caught immediately even before fetching nodes.
  const cyclic = adjustMember(renamed, { name: 'Backup-Renamed' }, { kind: 'group', name: 'Main' }, 'add');
  assert.ok(evaluate(cyclic).diagnostics.some(d => d.code === 'E_DEPENDENCY_CYCLE'));
});

const template = (props = {}, name = 'Office') => ({
  'proxy-groups': [{ name, type: 'select', ...props }], rules: ['MATCH,' + name],
});
const all = { 'include-all': true, 'empty-fallback': 'REJECT' };
const names = project => compile(project).config['proxy-groups'][0].proxies;
async function fixture(installed = false) {
  const init = await initialWorkspace();
  const policy = installed ? JSON.parse(init.policyContent) : freshPolicy();
  const nodes = await parseNodeObjects(['Zulu', 'Alpha'].map((name, i) =>
    ({ name, type: 'socks5', server: '192.0.2.7', port: 2000 + i })), 'Lab');
  return { policy, snapshot: { ...emptySnapshot(policy), nodes },
    ...(installed ? { template: parseTemplate(init.templateContent) } : {}) };
}

test('blank groups auto-fallback to REJECT without blocking, while unresolved import intent stays pending', async () => {
  const blankPlan = await planTemplateImport(await fixture(), template({}));
  assert.equal(blankPlan.next.policy.workbench.pendingImport, undefined);
  assert.deepEqual(names(blankPlan.next), ['REJECT']);
  assert.doesNotThrow(() => policyForSave(blankPlan.next));
  // Adding a real member automatically replaces the derived REJECT fallback (no sticky manual REJECT).
  const withMember = adjustMember(blankPlan.next, { name: 'Office' }, { kind: 'builtin', name: 'DIRECT' }, 'add');
  assert.deepEqual(names(withMember), ['DIRECT']);

  for (const props of [{ proxies: ['Missing'] }, { use: ['Disk'] }]) {
    const { next, details } = await planTemplateImport(await fixture(), template(props));
    const project = { ...next, importDetails: details };
    assert.deepEqual(project.policy.workbench.pendingImport, ['Office']);
    assert.equal(evaluate(project).diagnostics.filter(d => ['E_EMPTY_GROUP', 'E_STANDARD_IMPORT_PENDING'].includes(d.code)).length, 1);
    const changed = adjustMember(project, { name: 'Office' }, { kind: 'builtin', name: 'DIRECT' }, 'add');
    assert.deepEqual(changed.policy.workbench.pendingImport, ['Office']);
    assert.deepEqual(project.policy.workbench.pendingImport, ['Office']);
  }
});

test('same-name reject-only replacement cannot inherit DIRECT or automatic nodes', async () => {
  const base = await fixture(true);
  const before = structuredClone(base);
  const input = template({ proxies: ['REJECT'] }, '国内流量');
  const review = await planTemplateImport(base, input);
  assert.throws(() => policyForSave(review.next), /E_SAVE_CHECK/);
  assert.equal(review.conflicts.length, 1);
  assert.deepEqual(review.conflicts[0].file.names, ['REJECT']);
  assert.equal(review.conflicts[0].keep.names[0], 'DIRECT');
  assert.match(review.conflicts[0].keep.names[1], /Alpha$/);
  const file = await planTemplateImport(base, input, { members: 'file' });
  assert.deepEqual(names(file.next), ['REJECT']);
  assert.doesNotThrow(() => policyForSave(file.next));
  const keep = await planTemplateImport(base, input, { members: 'keep' });
  assert.deepEqual(names(keep.next), ['DIRECT', 'Alpha', 'Zulu']);
  assert.deepEqual(base, before);
});

test('empty structure groups auto-fallback to REJECT like fixed reject and temporary empty rules, while critical empty groups still block', async () => {
  const base = await fixture();
  const installed = await fixture(true);
  const bare = await planTemplateImport(base, installed.template);
  assert.equal(bare.next.policy.workbench.pendingImport, undefined);
  assert.deepEqual(compile(bare.next).config['proxy-groups'].map(g => g.proxies), [['REJECT'], ['REJECT'], ['REJECT']]);
  assert.doesNotThrow(() => policyForSave(bare.next));
  // Critical or emptyAction:fail empty groups still fail closed.
  const guarded = structuredClone(bare.next);
  guarded.policy.groups['国外流量'] = { mode: 'manual', members: [], emptyAction: 'fail' };
  assert.throws(() => policyForSave(guarded), /E_SAVE_CHECK/);
  for (const props of [{ proxies: ['REJECT'] }, { ...all, filter: 'Absent' }]) {
    const { next } = await planTemplateImport(base, template(props));
    assert.deepEqual(names(next), ['REJECT']);
    assert.doesNotThrow(() => policyForSave(next));
  }
});

test('new file resets local selection only by choice, same visible members can have different futures', async () => {
  const base = (await planTemplateImport(await fixture(), template({ proxies: ['Alpha', 'Zulu'] }))).next;
  const review = await planTemplateImport(base, template(all));
  assert.equal(review.conflicts.length, 1);
  const keep = (await planTemplateImport(base, template(all), { members: 'keep' })).next;
  const file = (await planTemplateImport(base, template(all), { members: 'file' })).next;
  const extra = await parseNodeObjects([{ name: 'Next', type: 'socks5', server: '192.0.2.7', port: 2222 }], 'Lab');
  const snapshot = { ...base.snapshot, nodes: [...base.snapshot.nodes, ...extra] };
  assert.deepEqual(names({ ...file, snapshot }), ['Alpha', 'Next', 'Zulu']);
  assert.deepEqual(names({ ...keep, snapshot }), ['Alpha', 'Zulu']);
  assert.equal((await planTemplateImport(file, template(all))).conflicts.length, 0);
});

test('editing DNS preserves order and identity pins, importing a new group rule cannot silently resort', async () => {
  const base = (await planTemplateImport(await fixture(), template(all))).next;
  base.policy.workbench.memberships.Office.autoOrder = 'original';
  base.policy.workbench.nativeBindings = { Zulu: base.snapshot.nodes[0].id };
  const edited = { ...base.template, 'mixed-port': 8400, rules: ['MATCH,Zulu'], dns: { enable: true } };
  const edit = await planTemplateImport(base, edited, { intent: 'edit' });
  assert.deepEqual(names(edit.next), ['Zulu', 'Alpha']);
  assert.deepEqual(edit.next.policy.workbench.nativeBindings, base.policy.workbench.nativeBindings);
  assert.equal(edit.conflicts.length, 0);
  assert.equal((await planTemplateImport(base, template(all))).conflicts.length, 1);
  assert.deepEqual(names((await planTemplateImport(base, template(all), { members: 'keep' })).next), ['Zulu', 'Alpha']);
});

test('new file cannot weaken critical, fail-empty or front restrictions and chain references need rebinding', async () => {
  const base = (await planTemplateImport(await fixture(), template(all))).next;
  const [first, other] = base.snapshot.nodes;
  Object.assign(base.policy.groups.Office, { critical: true, emptyAction: 'fail' });
  base.policy.workbench.groupRoles = ['Office'];
  base.policy.workbench.nodeRoles = { [other.id]: 'landing' };
  base.policy.workbench.derived = { 'i1-path': { name: 'route', nodeId: other.id } };
  base.policy.chains = { overrides: { 'i1-path': { kind: 'group', name: 'Office' } } };
  const { next } = await planTemplateImport(base, template({ proxies: [first.name] }), { members: 'file' });
  assert.equal(next.policy.groups.Office.critical, true);
  assert.equal(next.policy.groups.Office.emptyAction, 'fail');
  assert.deepEqual(next.policy.workbench.groupRoles, ['Office']);
  assert.deepEqual(next.policy.workbench.unbound, { 'i1-path': 'Office' });
  assert.ok(compile(next).diagnostics.some(d => d.code === 'E_CHAIN_REBIND_REQUIRED'));
});

test('built-in workspace aligns with upstream Mini order and different-name replacement inherits nothing', async () => {
  const installed = await fixture(true);
  const compiled = compile(installed);
  assert.ok(compiled.ok);
  assert.deepEqual(compiled.config['proxy-groups'].find(g => g.name === '国外流量').proxies, ['Alpha', 'Zulu']);
  assert.deepEqual(compiled.config['proxy-groups'].find(g => g.name === '国内流量').proxies, ['DIRECT', 'Alpha', 'Zulu']);

  const upstream = {
    'proxy-groups': [
      { name: '国外流量', type: 'select', 'include-all': true, 'empty-fallback': 'REJECT' },
      { name: '国内流量', type: 'select', 'include-all': true, proxies: ['DIRECT'] },
      { name: '漏网之鱼', type: 'select', 'include-all': true, 'empty-fallback': 'REJECT' },
    ],
    rules: ['MATCH,漏网之鱼'],
  };
  const same = await planTemplateImport(installed, upstream);
  assert.equal(same.conflicts.length, 0);
  assert.equal(same.pending.length, 0);

  const custom = await planTemplateImport(installed, template({ proxies: ['REJECT'] }, 'CustomGroup'));
  assert.equal(custom.conflicts.length, 0);
  assert.deepEqual(names(custom.next), ['REJECT']);
});

test('keeping old policy still marks a parent pending when its only child group is removed', async () => {
  const base = await fixture();
  const initial = {
    'proxy-groups': [
      { name: 'Parent', type: 'select', proxies: ['Child'] },
      { name: 'Child', type: 'select', proxies: ['REJECT'] },
    ],
    rules: ['MATCH,Parent'],
  };
  const loaded = (await planTemplateImport(base, initial)).next;
  loaded.policy.groups.Parent = { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [loaded.snapshot.nodes[0].id] };
  const replacement = { 'proxy-groups': [{ name: 'Parent', type: 'select', proxies: ['DIRECT'] }], rules: ['MATCH,Parent'] };
  const kept = await planTemplateImport(loaded, replacement, { members: 'keep' });
  assert.deepEqual(kept.next.policy.workbench.pendingImport, ['Parent']);
  assert.throws(() => policyForSave(kept.next), /E_SAVE_CHECK/);
});

test('conflict review prioritizes higher-risk flips and describes all sort modes, rules and no-node states accurately', async () => {
  const base = await fixture();
  const initial = {
    'proxy-groups': [
      { name: 'OrderOnly', type: 'select', ...all },
      { name: 'FixedToAuto', type: 'select', proxies: ['Alpha'] },
      { name: 'DirectFlip', type: 'select', proxies: ['DIRECT', 'Alpha'] },
    ],
    rules: ['MATCH,DirectFlip'],
  };
  const loaded = (await planTemplateImport(base, initial)).next;
  loaded.policy.workbench.memberships.OrderOnly.autoOrder = 'grade';
  const incoming = {
    'proxy-groups': [
      { name: 'OrderOnly', type: 'select', ...all },
      { name: 'FixedToAuto', type: 'select', ...all },
      { name: 'DirectFlip', type: 'select', proxies: ['REJECT'] },
    ],
    rules: ['MATCH,DirectFlip'],
  };
  const review = await planTemplateImport(loaded, incoming);
  assert.deepEqual(review.conflicts.map(c => c.owner), ['DirectFlip', 'FixedToAuto', 'OrderOnly']);
  assert.match(conflictRisks(review.conflicts[0]).join(' '), /保留原编排将继续允许直连/);
  assert.match(conflictRisks(review.conflicts[1]).join(' '), /固定名单变为自动加入/);
  assert.match(conflictRisks(review.conflicts[2]).join(' '), /按 IP 质量排序 → 按名称排序/);

  assert.match(describeMembers({ names: [], total: 0, automatic: true, order: 'alpha', rule: { field: 'name', op: 'regex', values: ['JP'] }, hasNodes: false }),
    /尚未获取节点.*名称 正则匹配 「JP」.*按首字母 \/ 拼音排序/);
  assert.match(describeMembers({ names: ['Alpha'], total: 1, automatic: true, order: 'source', rule: { op: 'and', items: [] }, hasNodes: true }),
    /按订阅来源排序/);
  assert.match(memberDecision(review, false), /已恢复本机草稿中的编排设置/);
  assert.match(memberDecision(review, true), /请为以上组选择一套成员设置/);

  const unrefreshed = await planTemplateImport({ policy: freshPolicy(), snapshot: emptySnapshot(freshPolicy()) },
    template({ ...all, filter: 'JP' }));
  assert.match(unrefreshed.details[0].reason, /尚未获取节点/);
  assert.match(importOverview(unrefreshed), /1 个组 · 当前尚未获取节点/);
});

test('structure template auto-fallbacks blank groups to REJECT and local draft preserves real pendingImport across reload', async () => {
  const installed = await fixture(true);
  const portable = buildPortableTemplate({ template: installed.template, policy: installed.policy });
  assert.match(portable.yaml, /ProxyFlow 结构模板 YAML/);
  assert.doesNotMatch(portable.yaml, /便携纯净模板/);
  const parsed = parseTemplate(portable.yaml);
  const imported = await planTemplateImport(await fixture(), parsed);
  assert.equal(imported.next.policy.workbench.pendingImport, undefined);
  assert.doesNotThrow(() => policyForSave(imported.next));
  assert.deepEqual(compile(imported.next).config['proxy-groups'].map(g => [g.name, g.proxies]), [
    ['国外流量', ['REJECT']],
    ['国内流量', ['DIRECT']],
    ['漏网之鱼', ['REJECT']],
  ]);

  // Real unresolved import intent (unconverted selector) stays pending across local draft save/reload.
  const unresolved = await planTemplateImport(await fixture(), template({ use: ['MissingProvider'] }, '国外流量'));
  assert.deepEqual(unresolved.next.policy.workbench.pendingImport, ['国外流量']);
  assert.throws(() => policyForSave(unresolved.next), /E_SAVE_CHECK/);

  const workspace = {
    origin: 'https://substore.example', profileId: unresolved.next.policy.profileId,
    outputFile: 'out', bundleFile: 'out', policyFile: 'plan', templateFile: 'base',
    collection: 'sources', snapshotFile: 'checkpoint', admission: 'upstream',
  };
  const record = await createLocalDraft({
    policy: unresolved.next.policy, workspace, template: installed.template,
    baselinePolicyContent: JSON.stringify(installed.policy), templateCandidate: unresolved.next.template,
  });
  const data = new Map();
  const storage = { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
  writeLocalDraft(storage, 'k', record);
  const restored = readLocalDraft(storage, 'k');
  assert.deepEqual(restored.policy.workbench.pendingImport, ['国外流量']);
  assert.throws(() => policyForSave({ ...unresolved.next, policy: restored.policy }), /E_SAVE_CHECK/);
});

test('review copy distinguishes untouched built-in example and structure-only re-imports cleanly', async () => {
  const installed = await fixture(true);
  const conflict = await planTemplateImport(installed, template({ proxies: ['REJECT'] }, '国内流量'));
  assert.equal(conflict.fromDefaultExample, true);
  const defaultHtml = memberDecision(conflict, true);
  assert.match(defaultHtml, /保留内置示例编排/);
  assert.match(defaultHtml, /内置示例　/);

  const edited = structuredClone(installed);
  edited.policy.revision = 2;
  const userConflict = await planTemplateImport(edited, template({ proxies: ['REJECT'] }, '国内流量'));
  assert.equal(userConflict.fromDefaultExample, false);
  assert.match(memberDecision(userConflict, true), /保留我的编排/);

  const structureUpdate = { ...installed.template, 'mixed-port': 8899 };
  const structureReview = await planTemplateImport(edited, structureUpdate);
  assert.equal(structureReview.conflicts.length, 3);
  assert.ok(structureReview.conflicts.every(c => c.undeclared));
  const structureHtml = memberDecision(structureReview, true);
  assert.match(structureHtml, /纯结构模板/);
  assert.match(structureHtml, /按新结构重新配置/);
  assert.match(structureHtml, /未声明成员/);
  assert.match(conflictRisks(structureReview.conflicts[0]).join(' '), /清空该组现有编排/);
});
