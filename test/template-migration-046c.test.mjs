import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/compile.mjs';
import { updateGroup } from '../src/editor/actions.mjs';
import { emptySnapshot, freshPolicy, parseNodeObjects } from '../src/editor/project.mjs';
import { planTemplateImport } from '../src/editor/standard-import.mjs';

const group = (name, proxies, type = 'select') => ({ name, type, ...(proxies && { proxies }) });
const template = (...groups) => ({ 'proxy-groups': groups, rules: ['MATCH,Region'] });
const auto = { name: 'Region Auto', type: 'url-test', interval: 300, url: 'http://127.0.0.1:12345/' };
const output = (project, name) => {
  const result = compile(project);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  return result.config['proxy-groups'].find(g => g.name === name).proxies;
};

async function fixture() {
  const policy = freshPolicy();
  const nodes = await parseNodeObjects(['Manual', 'Automatic', 'Landing'].map((name, i) =>
    ({ name, type: 'socks5', server: '192.0.2.4', port: 12000 + i })), 'Example');
  const snapshot = { ...emptySnapshot(policy), nodes };
  // Simulate an existing, already configured workspace (a fresh empty child now blocks).
  const base = await planTemplateImport({ policy, snapshot }, template(group('Region', [auto.name]),
    { ...auto, proxies: ['REJECT'] }));
  return base.next;
}

test('C01: removing a template child trims fixed and order for either parent type, only in the proposed policy', async () => {
  const project = await fixture();
  const original = structuredClone(project);
  for (const type of ['select', 'url-test']) {
    const plan = await planTemplateImport(project, template(group('Region', undefined, type)));
    assert.deepEqual(plan.referenceChanges, [{ parent: 'Region', child: auto.name, target: null }]);
    assert.deepEqual(plan.removedSettings, [auto.name]);
    assert.deepEqual(plan.next.policy.workbench.memberships.Region, { fixed: [], order: [] });
    assert.deepEqual(plan.next.policy.workbench.pendingImport, ['Region']);
    assert.equal(compile(plan.next).ok, false);
    assert.deepEqual(project, original);
  }
});

test('C01: child retained across a parent type change or interval edit keeps both levels of user choices', async () => {
  const project = await fixture();
  const [manual, automatic] = project.snapshot.nodes;
  project.policy.groups.Region = { mode: 'manual', members: [manual.id] };
  const { memberships } = project.policy.workbench;
  memberships.Region.order.unshift(manual.id);
  memberships[auto.name] = { rule: { field: 'name', op: 'equals', values: [automatic.name] } };
  for (const type of ['select', 'url-test']) {
    const plan = await planTemplateImport(project, template(group('Region', [auto.name], type), { ...auto, interval: 600 }),
      { intent: 'edit', members: 'keep' });
    assert.deepEqual(plan.referenceChanges, []);
    assert.deepEqual(plan.next.policy.workbench.memberships, memberships);
    assert.deepEqual(output(plan.next, 'Region'), [manual.name, auto.name]);
    assert.deepEqual(output(plan.next, auto.name), [automatic.name]);
  }
});

test('C01: multiple parents, explicit rename and removal preserve custom groups, manual IDs, order and rules', async () => {
  const project = updateGroup(await fixture(), null, group('Custom'));
  const [manual, automatic, landing] = project.snapshot.nodes;
  const { workbench } = project.policy;
  workbench.nodeRoles = { [landing.id]: 'landing' };
  workbench.derived = { 'i1-path': { name: 'Route', nodeId: landing.id } };
  project.policy.chains = { overrides: { 'i1-path': { kind: 'node', id: manual.id } } };
  project.policy.groups.Region = { mode: 'manual', members: ['i1-path', manual.id] };
  workbench.memberships.Region = {
    fixed: ['DIRECT', auto.name, 'Custom'], order: [manual.id, 'DIRECT', auto.name, 'i1-path', 'Custom'],
    rule: { field: 'name', op: 'equals', values: [automatic.name] },
  };
  workbench.memberships.Custom = { fixed: [auto.name], order: [auto.name] };
  const input = template(group('Region', ['DIRECT']), { ...auto, name: 'Next' });
  const removed = await planTemplateImport(project, input, { members: 'keep' });
  assert.deepEqual(removed.referenceChanges.map(change => change.parent), ['Region', 'Custom']);
  assert.deepEqual(removed.next.policy.workbench.memberships.Region.order, [manual.id, 'DIRECT', 'i1-path', 'Custom']);
  assert.deepEqual(compile(removed.next).groups.find(row => row.group === 'Region').finalNames,
    ['Manual', 'DIRECT', 'Route', 'Custom', 'Automatic']);
  assert.deepEqual(removed.next.policy.workbench.pendingImport, ['Custom']);
  assert.equal(compile(removed.next).ok, false);
  const mapped = await planTemplateImport(project, input, { intent: 'edit', members: 'keep', groupMappings: { [auto.name]: 'Next' } });
  assert.deepEqual(mapped.referenceChanges, ['Region', 'Custom'].map(parent => ({ parent, child: auto.name, target: 'Next' })));
  assert.deepEqual(output(mapped.next, 'Region'), ['Manual', 'DIRECT', 'Next', 'Route', 'Custom', 'Automatic']);
  assert.deepEqual(output(mapped.next, 'Custom'), ['Next']);
  assert.deepEqual(mapped.next.policy.groups, project.policy.groups);
});

test('C01: aliases belong to their base, incoming parent and child names resolve to the effective layout', async () => {
  const alias = updateGroup(await fixture(), auto.name, group('Fast', undefined, 'url-test'));
  const project = updateGroup(alias, 'Region', group('Chosen'));
  const input = { 'proxy-groups': [group('Region', ['Next']), group('Next')], rules: ['MATCH,Chosen'] };
  const mapped = await planTemplateImport(project, input, { intent: 'edit', members: 'keep', groupMappings: { [auto.name]: 'Next' } });
  assert.deepEqual(mapped.referenceChanges, [{ parent: 'Chosen', child: 'Fast', target: 'Fast' }]);
  assert.deepEqual(mapped.next.policy.workbench.memberships, { Chosen: { fixed: ['Fast'], order: ['Fast'] }, Fast: { fixed: ['REJECT'], order: ['REJECT'] } });
  assert.deepEqual(output(mapped.next, 'Chosen'), ['Fast']);
  const removed = await planTemplateImport(project, { ...input, 'proxy-groups': [group('Region')] });
  assert.deepEqual(removed.removedGroups, [auto.name]);
  assert.deepEqual(removed.referenceChanges, [{ parent: 'Chosen', child: 'Fast', target: null }]);
  assert.deepEqual(removed.next.policy.workbench.pendingImport, ['Chosen']);
  assert.equal(compile(removed.next).ok, false);
  for (const collision of [alias, updateGroup(await fixture(), null, group('Fast'))]) {
    await assert.rejects(planTemplateImport(collision, template(group('Region'), auto, group('Fast'))), /E_TEMPLATE_GROUP_MAP_CONFLICT/);
  }
});

test('C01: unknown fixed references and ambiguous rank keys are retained with diagnostics, never rebound by name', async () => {
  const project = await fixture();
  const { memberships } = project.policy.workbench;
  memberships.Region.fixed.push('Ghost');
  memberships.Region.order.push('Ghost');
  const unknown = await planTemplateImport(project, template(group('Region')));
  assert.deepEqual(unknown.next.policy.workbench.memberships.Region, { fixed: ['Ghost'], order: ['Ghost'] });
  assert.ok(unknown.referenceWarnings.some(warning => warning.includes('Ghost')));
  assert.ok(compile(unknown.next).diagnostics.some(d => d.code === 'E_STANDARD_FIXED_REFERENCE'));
  await assert.rejects(planTemplateImport(project, template(group('Region'), group('Ghost'))), /E_TEMPLATE_GROUP_MAP_CONFLICT/);

  for (const key of [project.snapshot.nodes[0].id, 'i1-path']) {
    const collision = await fixture();
    collision.template['proxy-groups'][1].name = key;
    const specs = collision.policy.workbench.memberships;
    specs[key] = specs[auto.name];
    delete specs[auto.name];
    collision.policy.workbench.memberships.Region = { fixed: [key], order: [key] };
    collision.policy.groups.Region = { mode: 'manual', members: [key] };
    const result = await planTemplateImport(collision, template(group('Region')));
    assert.deepEqual(result.next.policy.groups.Region.members, [key]);
    assert.deepEqual(result.next.policy.workbench.memberships.Region, { fixed: [], order: [key] });
    assert.ok(result.referenceWarnings.length);
  }
});

test('C01: malformed replacement references, missing rule targets and deleted front groups retain their own gates', async () => {
  const project = await fixture();
  const stale = await planTemplateImport(project, template(group('Region', [auto.name])));
  assert.deepEqual(stale.next.policy.workbench.pendingImport, ['Region']);
  assert.ok(compile(stale.next).diagnostics.some(d => d.code === 'E_STANDARD_IMPORT_PENDING'));
  const [manual, , landing] = project.snapshot.nodes;
  project.policy.workbench.nodeRoles = { [landing.id]: 'landing' };
  project.policy.workbench.derived = { 'i1-path': { name: 'Route', nodeId: landing.id } };
  project.policy.groups[auto.name] = { mode: 'manual', members: [manual.id] };
  project.policy.chains = { overrides: { 'i1-path': { kind: 'group', name: auto.name } } };
  const broken = await planTemplateImport(project, { ...template(group('Region')), rules: ['MATCH,' + auto.name] });
  assert.deepEqual(broken.unbound, [auto.name]);
  const errors = compile(broken.next).diagnostics.map(d => d.code);
  assert.ok(errors.includes('E_CHAIN_REBIND_REQUIRED') && errors.includes('E_RULE_TARGET'), JSON.stringify(errors));
});

test('C01: conflicts cannot absorb an orphan setting, overwrite a rank ID or treat a deleted child as a node', async () => {
  const project = await fixture();
  const [manual] = project.snapshot.nodes;
  const unknown = structuredClone(project);
  unknown.policy.groups.Ghost = { mode: 'manual', members: [manual.id] };
  await assert.rejects(planTemplateImport(unknown, template(group('Region'), group('Ghost'))), /E_TEMPLATE_GROUP_MAP_CONFLICT/);

  project.policy.workbench.memberships.Region.order.unshift(manual.id);
  await assert.rejects(planTemplateImport(project, template(group('Region'), group(manual.id)),
    { groupMappings: { [auto.name]: manual.id } }), /E_TEMPLATE_GROUP_MAP_CONFLICT/);

  manual.name = auto.name;
  manual.proxy.name = auto.name;
  const stale = await planTemplateImport(project, template(group('Region', [auto.name])));
  assert.deepEqual(stale.next.policy.workbench.pendingImport, ['Region']);
  assert.equal(stale.next.policy.groups.Region, undefined);
});

test('C01: explicit imports cannot discard manual exclusions or replace an independent automatic rule', async () => {
  const project = await fixture();
  const [manual, automatic, other] = project.snapshot.nodes;
  const rule = { field: 'name', op: 'equals', values: [automatic.name] };
  project.policy.groups.Region = { mode: 'hybrid', match: { anyOf: [] }, include: [manual.id], exclude: [other.id] };
  project.policy.workbench.memberships.Region.rule = rule;
  const input = template(group('Region', [automatic.name, other.name]));
  const plan = await planTemplateImport(project, input);
  assert.deepEqual(plan.next.policy.groups.Region.include, [manual.id]);
  assert.deepEqual(plan.next.policy.groups.Region.exclude, [other.id]);
  assert.deepEqual(plan.next.policy.workbench.memberships.Region.rule, rule);
  assert.equal(plan.conflicts[0].keep.excluded, 1);
  assert.equal(compile(plan.next).ok, false);
  const keep = await planTemplateImport(project, input, { members: 'keep' });
  assert.deepEqual(output(keep.next, 'Region'), ['Automatic', 'Manual']);
  const file = await planTemplateImport(project, input, { members: 'file' });
  assert.deepEqual(output(file.next, 'Region'), ['Automatic', 'Landing']);
  assert.equal(file.next.policy.workbench.memberships.Region.rule, undefined);

  const dynamic = await planTemplateImport(project, template({
    ...group('Region'), 'include-all-proxies': true, filter: 'Manual', 'empty-fallback': 'REJECT',
  }));
  assert.deepEqual(dynamic.next.policy.workbench.memberships.Region.rule, rule);
  assert.deepEqual(dynamic.next.policy.workbench.pendingImport, ['Region']);
});

test('C01: importing normalized YAML again cannot silently acknowledge unresolved references', async () => {
  const first = await planTemplateImport(await fixture(), template(group('Region', [auto.name])));
  const second = await planTemplateImport(first.next, first.next.template);
  assert.deepEqual(second.next.policy.workbench.pendingImport, ['Region']);
  assert.ok(compile(second.next).diagnostics.some(d => d.code === 'E_STANDARD_IMPORT_PENDING'));
});

test('C01: a deleted child alias cannot become a same-named physical node on reimport', async () => {
  const project = updateGroup(await fixture(), auto.name, group('Fast'));
  const [node] = project.snapshot.nodes;
  node.name = node.proxy.name = 'Fast';
  const result = await planTemplateImport(project, template(group('Region', ['Fast'])));
  assert.deepEqual(result.next.policy.workbench.pendingImport, ['Region']);
  assert.equal(result.next.policy.groups.Region, undefined);
});

test('C01: editing visibility must not pin the old template type when a parent changes to url-test', async () => {
  const project = updateGroup(await fixture(), 'Region', { ...group('Region'), hidden: true });
  const parent = { ...auto, name: 'Region', proxies: [auto.name] };
  const { next } = await planTemplateImport(project, template(parent, auto), { intent: 'edit' });
  assert.deepEqual(compile(next).config['proxy-groups'][0], { ...parent, hidden: true });
});
