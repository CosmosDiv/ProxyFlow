import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/compile.mjs';
import { digestIdentity, identityVersion, stableNodeId } from '../src/identity.mjs';
import { collectTemplateRules } from '../src/references.mjs';
import { sourceResourceId } from '../src/resources.mjs';
import { resourceView } from '../src/editor/project.mjs';
import {
  assignmentError,
  diagnosePickerBatch,
  findCyclePath,
  findProtectedPathIssue,
  memberRestriction,
  groupUsage,
  lineDirectGroups,
  lineGroupEligibility,
  nodeUsage,
  pausedMembersInGroup,
  planLineGroupAssignment,
  resolveTemplateRuleSnapshot,
  templateRuleSnapshot,
} from '../src/editor/usage.mjs';
import { isEffectiveResource, isGroupMember, workspaceChanges } from '../src/editor/changes.mjs';
import { adjustMember, updateGroup } from '../src/editor/actions.mjs';

async function mkNode(name, port, source = 'Blue', extra = {}) {
  const proxy = { name, type: 'socks5', server: '192.0.2.8', port };
  const id = await stableNodeId(proxy);
  const resourceId = await sourceResourceId(id, source);
  return {
    id, resourceId, name, protocol: 'socks5', sourceId: source,
    attributes: {}, eligibility: { accepted: true }, proxy, ...extra,
  };
}

const gSpec = (include = []) => ({ mode: 'hybrid', match: { anyOf: [] }, include, exclude: [] });

async function build046bFixture(overrides = {}) {
  const f1 = await mkNode('F1', 5101, 'Blue');
  const f2 = await mkNode('F2', 5102, 'Blue');
  const landing = await mkNode('L', 5103, 'Home');
  const normal = await mkNode('N', 5104, 'Blue');
  const nodes = overrides.nodes ?? [f1, f2, landing, normal];

  const template = overrides.template ?? {
    mode: 'rule',
    'rule-providers': {
      晨光: { type: 'file', behavior: 'domain', path: './rules/morning.yaml' },
    },
    'proxy-groups': [
      { name: '汇总', type: 'select' },
      { name: '晨光', type: 'select' },
      { name: '晨光-备用', type: 'select' },
      { name: '自动普通组', type: 'select' },
      { name: '测速组', type: 'url-test', url: 'https://cp.cloudflare.com/generate_204', interval: 300 },
      { name: 'Entry', type: 'select' },
    ],
    'sub-rules': {
      晨光: [
        'DOMAIN,sub.example.invalid,汇总',
      ],
      work: [
        'DOMAIN-SUFFIX,work.example.invalid,晨光',
        'DOMAIN-SUFFIX,work.example.invalid,晨光',
      ],
    },
    rules: [
      'DOMAIN,chat.example.invalid,晨光',
      'IP-CIDR,192.0.2.0/24,晨光,no-resolve',
      'AND,((DOMAIN,combo.example.invalid),(DST-PORT,443)),汇总',
      'DOMAIN,晨光.example.invalid,汇总',
      'RULE-SET,晨光,汇总',
      'SUB-RULE,(DOMAIN,branch.example.invalid),晨光',
      'MATCH,汇总',
    ],
  };

  const policy = {
    schemaVersion: 2,
    identityVersion,
    profileId: 'b-lab',
    revision: 1,
    groups: {
      晨光: gSpec([normal.id, 'i1-jia']),
      '晨光-备用': gSpec([]),
      自动普通组: gSpec([]),
      测速组: gSpec([]),
      Entry: gSpec([f1.id, f2.id]),
    },
    workbench: {
      contract: 'explicit-members-v1',
      templateId: await digestIdentity(template),
      layout: template['proxy-groups'].map(({ name }) => ({ base: name, name })),
      memberships: {
        汇总: { fixed: ['晨光', 'DIRECT'] },
        晨光: {},
        '晨光-备用': {},
        自动普通组: { rule: { op: 'and', items: [{ field: 'name', op: 'equals', values: ['N'] }] } },
        测速组: {},
        Entry: {},
      },
      nodeRoles: { [f1.id]: 'front', [f2.id]: 'front', [landing.id]: 'landing' },
      groupRoles: ['Entry'],
      derived: {
        'i1-jia': { name: '线路甲', nodeId: landing.id, autoName: false },
        'i1-yi': { name: '线路乙', nodeId: landing.id, autoName: false },
      },
    },
    chains: {
      overrides: {
        'i1-jia': { kind: 'node', id: f1.id },
        'i1-yi': { kind: 'group', name: 'Entry' },
      },
    },
  };

  const snapshot = {
    schemaVersion: 1,
    kind: 'production',
    identityVersion,
    profileId: 'b-lab',
    admission: 'upstream',
    completeness: 'complete',
    nodes,
  };

  const project = { policy, template, snapshot, baseText: JSON.stringify(template), sources: {} };
  const evaluated = compile(project);
  const data = { ...evaluated, ...resourceView(project, evaluated) };
  return { f1, f2, landing, normal, template, policy, snapshot, project, evaluated, data };
}

test('B01: collectTemplateRules & groupUsage count exact direct references without false positives and report unverifiable scope', async () => {
  const { project, data } = await build046bFixture();
  assert.equal(data.ok, true, JSON.stringify(data.diagnostics));

  // 晨光: 2 top-level rules (DOMAIN + IP-CIDR no-resolve) + 2 duplicate sub-rules in work + 1 parent group (汇总) = 5.
  // Must NOT count: DOMAIN,晨光.example.invalid,汇总 (payload), RULE-SET,晨光,汇总 (provider name),
  // SUB-RULE,...,晨光 (sub-rule branch name), or 晨光-备用 (prefix)!
  const morning = groupUsage(project, data, '晨光');
  assert.equal(morning.rules.length, 4);
  assert.deepEqual(morning.rules.map(r => r.id), ['rules:0', 'rules:1', 'sub-rules:work:0', 'sub-rules:work:1']);
  assert.deepEqual(morning.parentGroups.map(g => g.name), ['汇总']);
  assert.equal(morning.frontLines.length, 0);
  assert.equal(morning.total, 5);
  assert.equal(morning.unverifiable.length, 0);

  // 汇总: AND rule + DOMAIN payload rule + RULE-SET rule + MATCH + sub-rules.晨光[0] = 5 rules, 0 parents, 0 front lines
  const summary = groupUsage(project, data, '汇总');
  assert.equal(summary.rules.length, 5);
  assert.ok(summary.rules.some(r => r.kind === 'AND' && r.id === 'rules:2'));
  assert.ok(summary.rules.some(r => r.kind === 'MATCH' && r.id === 'rules:6'));

  // Entry: 0 rules, 0 parent groups, 1 front line (线路乙)
  const entry = groupUsage(project, data, 'Entry');
  assert.equal(entry.rules.length, 0);
  assert.equal(entry.parentGroups.length, 0);
  assert.deepEqual(entry.frontLines.map(item => item.line.id), ['i1-yi']);
  assert.equal(entry.total, 1);

  // 晨光-备用: zero direct references allowed without error/warning
  const backup = groupUsage(project, data, '晨光-备用');
  assert.equal(backup.total, 0);

  // Unverifiable rule type is reported honestly instead of being silently treated as 0
  const withUnknown = collectTemplateRules({
    rules: ['UNKNOWN-RULE-TYPE,foo,晨光', 'MATCH,汇总'],
  });
  assert.equal(withUnknown.unverifiable.length, 1);
  assert.equal(withUnknown.unverifiable[0].id, 'rules:0');
  assert.equal(withUnknown.entries.filter(e => e.target === '晨光').length, 0);
});

test('B02 & B03: zero-to-many, many-to-many, auto-group preservation, empty REJECT fallback, and node front-line usage', async () => {
  const fx = await build046bFixture();
  const yi = fx.data.lines.find(l => l.id === 'i1-yi');

  // B02: node usage includes BOTH landing lines and front-used lines
  const f1Usage = nodeUsage(fx.project, fx.data, fx.f1);
  assert.deepEqual(f1Usage.frontLines.map(l => l.id), ['i1-jia']);
  assert.equal(f1Usage.landingLines.length, 0);
  const landUsage = nodeUsage(fx.project, fx.data, fx.landing);
  assert.deepEqual(landUsage.landingLines.map(l => l.id), ['i1-jia', 'i1-yi']);

  // B03: 线路乙 initially belongs to 0 groups
  assert.equal(lineDirectGroups(fx.project, fx.data, yi).length, 0);

  // Assign 线路乙 to 3 groups (晨光 + 晨光-备用 + 自动普通组 + 测速组) in ONE batch
  const assignPlan = planLineGroupAssignment(fx.project, fx.data, 'i1-yi', ['晨光', '晨光-备用', '自动普通组', '测速组']);
  assert.equal(assignPlan.ok, true, assignPlan.error);
  assert.equal(assignPlan.changed, true);
  assert.deepEqual(assignPlan.addedGroups, ['晨光', '晨光-备用', '自动普通组', '测速组']);
  assert.deepEqual(assignPlan.healthCheckGroups, ['测速组']);

  // Verify compiled result: 晨光 has BOTH 甲 & 乙 (many-to-many), 自动普通组 still has N AND 乙, Entry & chains untouched!
  const afterAssign = compile(assignPlan.next);
  assert.equal(afterAssign.ok, true, JSON.stringify(afterAssign.diagnostics));
  assert.deepEqual(afterAssign.config['proxy-groups'].find(g => g.name === '晨光').proxies, ['N', '线路甲', '线路乙']);
  assert.deepEqual(afterAssign.config['proxy-groups'].find(g => g.name === '晨光-备用').proxies, ['线路乙']);
  assert.deepEqual(afterAssign.config['proxy-groups'].find(g => g.name === '自动普通组').proxies, ['N', '线路乙']);
  assert.deepEqual(afterAssign.config['proxy-groups'].find(g => g.name === 'Entry').proxies, ['F1', 'F2']);
  assert.deepEqual(assignPlan.next.policy.chains.overrides['i1-yi'], { kind: 'group', name: 'Entry' });

  // No-op re-apply reports changed=false
  const dataAfter = { ...afterAssign, ...resourceView(assignPlan.next, afterAssign) };
  const noopPlan = planLineGroupAssignment(assignPlan.next, dataAfter, 'i1-yi', ['晨光', '晨光-备用', '自动普通组', '测速组']);
  assert.equal(noopPlan.ok, true);
  assert.equal(noopPlan.changed, false);

  // Remove 线路乙 from ALL groups -> 线路乙 remains in derived & chains, NO exclude written,
  // 自动普通组 keeps automatic N & rule intact, 晨光-备用 & 测速组 derive REJECT fallback!
  const clearPlan = planLineGroupAssignment(assignPlan.next, dataAfter, 'i1-yi', []);
  assert.equal(clearPlan.ok, true, clearPlan.error);
  assert.deepEqual(clearPlan.emptiedGroups.map(g => g.name), ['晨光-备用', '测速组']);
  assert.equal(clearPlan.next.policy.workbench.derived['i1-yi'].name, '线路乙');
  assert.deepEqual(clearPlan.next.policy.chains.overrides['i1-yi'], { kind: 'group', name: 'Entry' });
  for (const name of ['晨光', '晨光-备用', '自动普通组', '测速组']) {
    assert.equal(clearPlan.next.policy.groups[name].exclude.includes('i1-yi'), false, `${name} must not write exclude for manual line`);
  }
  const afterClear = compile(clearPlan.next);
  assert.equal(afterClear.ok, true, JSON.stringify(afterClear.diagnostics));
  assert.deepEqual(afterClear.config['proxy-groups'].find(g => g.name === '自动普通组').proxies, ['N']);
  assert.deepEqual(afterClear.config['proxy-groups'].find(g => g.name === '晨光').proxies, ['N', '线路甲']);
  assert.deepEqual(afterClear.config['proxy-groups'].find(g => g.name === '晨光-备用').proxies, ['REJECT']);
});

test('B03 boundaries: blocks own front group, multi-hop dependency cycles, dynamic groups, paused lines, and stale batch commits', async () => {
  const fx = await build046bFixture();
  const yi = fx.data.lines.find(l => l.id === 'i1-yi');
  const entryGrp = fx.data.groups.find(g => g.name === 'Entry');

  // 1) Cannot assign 线路乙 to its own front group (Entry)
  assert.ok(lineGroupEligibility(fx.project, fx.data, yi, entryGrp).length > 0);
  const directCycle = planLineGroupAssignment(fx.project, fx.data, 'i1-yi', ['Entry']);
  assert.equal(directCycle.ok, false);

  // 2) Multi-hop cycle via shared Core: make Entry include another front group Entry-Inner,
  //    or make a non-front group cycle through another group -> Core rejects E_DEPENDENCY_CYCLE!
  //    Here: add front group Entry-Sub and make Entry reference Entry-Sub; 线路乙 uses Entry -> cannot join Entry-Sub either.
  const nestedFront = updateGroup(fx.project, '', { name: 'Entry-Sub', type: 'select', role: 'front', hidden: false });
  const nestedWithRef = adjustMember(nestedFront, { name: 'Entry', fixed: [] }, { kind: 'group', name: 'Entry-Sub' }, 'add');
  const nestedEval = compile(nestedWithRef);
  const nestedData = { ...nestedEval, ...resourceView(nestedWithRef, nestedEval) };
  const nestedYi = nestedData.lines.find(l => l.id === 'i1-yi');
  const entrySubGrp = nestedData.groups.find(g => g.name === 'Entry-Sub');
  assert.ok(lineGroupEligibility(nestedWithRef, nestedData, nestedYi, entrySubGrp).length > 0);

  // 3) Dynamic read-only group blocked
  const dynTemplate = structuredClone(fx.template);
  dynTemplate['proxy-groups'].push({ name: '原生动态组', type: 'select', 'include-all': true });
  const dynFx = await build046bFixture({ template: dynTemplate });
  const dynGrp = dynFx.data.groups.find(g => g.name === '原生动态组');
  const dynYi = dynFx.data.lines.find(l => l.id === 'i1-yi');
  assert.match(lineGroupEligibility(dynFx.project, dynFx.data, dynYi, dynGrp), /只读/);
  assert.equal(planLineGroupAssignment(dynFx.project, dynFx.data, 'i1-yi', ['原生动态组']).ok, false);

  // 4) Stale/mixed batch (1 valid group + 1 invalid/deleted group): ENTIRE batch rejected, zero partial writes!
  const staleBatch = planLineGroupAssignment(fx.project, fx.data, 'i1-yi', ['晨光-备用', '已删除的组']);
  assert.equal(staleBatch.ok, false);
  assert.equal(fx.project.policy.groups['晨光-备用'].include.length, 0);
});

test('B02/B03 lifecycle: F1 loss pauses 甲, F1+F2 loss emits Entry REJECT, L loss pauses both while preserving readable assignments, recovery restores automatically', async () => {
  const fx = await build046bFixture();
  // Assign 乙 to 晨光-备用 first
  const assigned = planLineGroupAssignment(fx.project, fx.data, 'i1-yi', ['晨光-备用']).next;

  // 1) F1 disappears (absent node = FRONT_MISSING) -> 甲 pauses & freezes historical assignment;
  //    whereas when F1 is present and only excluded by Global Filter (FRONT_FILTERED), 甲 CAN be freely pre-assigned!
  const noF1 = { ...assigned, snapshot: { ...assigned.snapshot, nodes: [fx.f2, fx.landing, fx.normal] } };
  const evalNoF1 = compile(noF1);
  assert.equal(evalNoF1.ok, true, JSON.stringify(evalNoF1.diagnostics));
  const dataNoF1 = { ...evalNoF1, ...resourceView(noF1, evalNoF1) };
  assert.equal(dataNoF1.lines.find(l => l.id === 'i1-jia').paused, true);
  assert.equal(dataNoF1.lines.find(l => l.id === 'i1-yi').active, true);
  assert.deepEqual(pausedMembersInGroup(noF1, dataNoF1, dataNoF1.groups.find(g => g.name === '晨光')).map(l => l.id), ['i1-jia']);
  assert.deepEqual(lineDirectGroups(noF1, dataNoF1, dataNoF1.lines.find(l => l.id === 'i1-jia')).map(x => x.group.name), ['晨光']);
  assert.equal(planLineGroupAssignment(noF1, dataNoF1, 'i1-jia', ['晨光', '晨光-备用']).ok, false, 'missing physical identity freezes new assignment');

  const filteredF1 = structuredClone(assigned);
  filteredF1.policy.workbench.globalRule = { field: 'name', op: 'not-equals', values: ['F1'] };
  const evalFiltF1 = compile(filteredF1);
  const dataFiltF1 = { ...evalFiltF1, ...resourceView(filteredF1, evalFiltF1) };
  assert.equal(dataFiltF1.lines.find(l => l.id === 'i1-jia').pauseReason, 'FRONT_FILTERED');
  const preAssignJia = planLineGroupAssignment(filteredF1, dataFiltF1, 'i1-jia', ['晨光', '晨光-备用']);
  assert.equal(preAssignJia.ok, true, preAssignJia.error);
  assert.deepEqual(preAssignJia.addedGroups, ['晨光-备用']);
  assert.equal(planLineGroupAssignment(filteredF1, dataFiltF1, 'i1-jia', ['Entry']).ok, false, 'front-only Entry must still block paused line');
  delete preAssignJia.next.policy.workbench.globalRule;
  const jiaRecovered = compile(preAssignJia.next);
  assert.equal(jiaRecovered.ok, true);
  assert.deepEqual(jiaRecovered.config['proxy-groups'].find(g => g.name === '晨光-备用').proxies, ['线路乙', '线路甲']);

  // 2) Both F1 & F2 disappear -> Entry derives ['REJECT'], 乙 keeps dialer-proxy: Entry & frontEmptyRejected=true
  const noFronts = { ...assigned, snapshot: { ...assigned.snapshot, nodes: [fx.landing, fx.normal] } };
  const evalNoFronts = compile(noFronts);
  assert.equal(evalNoFronts.ok, true, JSON.stringify(evalNoFronts.diagnostics));
  assert.deepEqual(evalNoFronts.config['proxy-groups'].find(g => g.name === 'Entry').proxies, ['REJECT']);
  assert.equal(evalNoFronts.config.proxies.find(p => p.name === '线路乙')['dialer-proxy'], 'Entry');
  const dataNoFronts = { ...evalNoFronts, ...resourceView(noFronts, evalNoFronts) };
  const addWhileEmptyFront = planLineGroupAssignment(noFronts, dataNoFronts, 'i1-yi', ['晨光-备用', '晨光']);
  assert.equal(addWhileEmptyFront.ok, true);
  assert.equal(addWhileEmptyFront.frontEmptyRejected, true);

  // 3) L disappears (LANDING_MISSING) -> freezes historical assignment;
  //    when L is present and filtered by Global Filter (LANDING_FILTERED), pre-assignment works while cycle to Entry still blocks!
  const noLand = { ...assigned, snapshot: { ...assigned.snapshot, nodes: [fx.f1, fx.f2, fx.normal] } };
  const evalNoLand = compile(noLand);
  assert.equal(evalNoLand.ok, true, JSON.stringify(evalNoLand.diagnostics));
  const dataNoLand = { ...evalNoLand, ...resourceView(noLand, evalNoLand) };
  assert.equal(dataNoLand.lines.find(l => l.id === 'i1-jia').paused, true);
  assert.equal(dataNoLand.lines.find(l => l.id === 'i1-yi').paused, true);
  assert.deepEqual(lineDirectGroups(noLand, dataNoLand, dataNoLand.lines.find(l => l.id === 'i1-yi')).map(x => x.group.name), ['晨光-备用']);
  assert.equal(planLineGroupAssignment(noLand, dataNoLand, 'i1-yi', ['晨光']).ok, false);

  const filtLand = structuredClone(assigned);
  delete filtLand.policy.workbench.groupRoles;
  filtLand.policy.workbench.globalRule = { field: 'name', op: 'not-equals', values: ['L'] };
  const evalFiltLand = compile(filtLand);
  const dataFiltLand = { ...evalFiltLand, ...resourceView(filtLand, evalFiltLand) };
  assert.equal(dataFiltLand.lines.find(l => l.id === 'i1-yi').pauseReason, 'LANDING_FILTERED');
  assert.equal(planLineGroupAssignment(filtLand, dataFiltLand, 'i1-yi', ['晨光']).ok, true);
  assert.match(lineGroupEligibility(filtLand, dataFiltLand, dataFiltLand.lines.find(l => l.id === 'i1-yi'), dataFiltLand.groups.find(g => g.name === 'Entry')), /循环/);
  assert.equal(planLineGroupAssignment(filtLand, dataFiltLand, 'i1-yi', ['Entry']).ok, false);
  assert.match(memberRestriction(dataFiltLand, dataFiltLand.groups.find(g => g.name === 'Entry'), dataFiltLand.groups.find(g => g.name === '晨光-备用')), /循环/);

  // 4) Original identities return -> both active & restored automatically without touching Policy
  const recovered = compile(assigned);
  assert.equal(recovered.ok, true, JSON.stringify(recovered.diagnostics));
  assert.deepEqual(recovered.config['proxy-groups'].find(g => g.name === '晨光').proxies, ['N', '线路甲']);
  assert.deepEqual(recovered.config['proxy-groups'].find(g => g.name === '晨光-备用').proxies, ['线路乙']);

  // 5) Same-name NEW physical ID for L must NOT inherit old landing role or lines
  const fakeL = await mkNode('L', 5999, 'Home');
  const evalNewL = compile({ ...assigned, snapshot: { ...assigned.snapshot, nodes: [fx.f1, fx.f2, fakeL, fx.normal] } });
  assert.equal(evalNewL.ok, true, JSON.stringify(evalNewL.diagnostics));
  assert.equal(evalNewL.config.proxies.some(p => p.name === '线路甲' || p.name === '线路乙'), false);
  assert.equal(evalNewL.resources.find(r => r.id === fakeL.id).role, 'normal');

  // 6) Deleting Entry still blocks with E_CHAIN_TARGET
  const deletedEntry = structuredClone(assigned);
  deletedEntry.policy.workbench.layout = deletedEntry.policy.workbench.layout.filter(g => g.name !== 'Entry');
  delete deletedEntry.policy.groups.Entry;
  delete deletedEntry.policy.workbench.memberships.Entry;
  deletedEntry.policy.workbench.groupRoles = [];
  const evalDeletedEntry = compile(deletedEntry);
  assert.equal(evalDeletedEntry.ok, false);
  assert.ok(evalDeletedEntry.diagnostics.some(d => d.code === 'E_CHAIN_TARGET'));
});

function buildPicture(project) {
  const evaluated = compile(project);
  const view = resourceView(project, evaluated);
  const resources = [...view.nodes, ...view.lines, ...view.groups];
  const byName = new Map();
  const activeByName = new Map();
  for (const r of view.lines) if (!isEffectiveResource(r)) byName.set(r.currentName ?? r.name, r);
  for (const r of view.nodes) if (!isEffectiveResource(r)) byName.set(r.currentName ?? r.name, r);
  for (const r of resources) {
    if (!isEffectiveResource(r)) continue;
    const label = r.currentName ?? r.name;
    byName.set(label, r);
    activeByName.set(label, r);
  }
  return {
    ...evaluated,
    ...view,
    resources,
    byKey: new Map(resources.map(r => [r.key, r])),
    byName,
    activeByName,
  };
}

test('B-R1: paused line sharing display name with active normal node never hijacks membership, removal, auto-match, or change summary', async () => {
  const fx = await build046bFixture();
  const sameNameNormal = await mkNode('线路甲', 5104, 'Blue');
  assert.equal(sameNameNormal.id, fx.normal.id, 'Same connection retains stable physical node ID');

  // 1) same-name: normal node ONLY in 晨光, paused i1-jia ONLY in 晨光-备用
  const sameNamePolicy = structuredClone(fx.policy);
  sameNamePolicy.groups.晨光.include = [sameNameNormal.id];
  sameNamePolicy.groups['晨光-备用'].include = ['i1-jia'];
  const sameNameProject = {
    ...fx.project,
    policy: sameNamePolicy,
    snapshot: { ...fx.snapshot, nodes: [fx.f1, fx.f2, sameNameNormal] },
  };
  const sameData = buildPicture(sameNameProject);
  assert.equal(sameData.ok, true, JSON.stringify(sameData.diagnostics));
  const pausedJia = sameData.lines.find(l => l.id === 'i1-jia');
  const activeNorm = sameData.nodes.find(n => n.id === sameNameNormal.id);
  const morning = sameData.groups.find(g => g.name === '晨光');
  const backup = sameData.groups.find(g => g.name === '晨光-备用');

  assert.equal(pausedJia.paused, true);
  assert.equal(pausedJia.active, false);
  assert.equal(sameData.activeByName.get('线路甲')?.key, activeNorm.key);
  assert.equal(isGroupMember(morning, activeNorm), true);
  assert.equal(isGroupMember(morning, pausedJia), false);
  assert.equal(isGroupMember(backup, pausedJia), false);
  assert.deepEqual(lineDirectGroups(sameNameProject, sameData, pausedJia).map(x => ({ g: x.group.name, effective: x.effective, paused: x.paused })), [
    { g: '晨光-备用', effective: false, paused: true },
  ]);
  assert.deepEqual(nodeUsage(sameNameProject, sameData, activeNorm).directGroups.map(g => g.name), ['晨光']);
  assert.deepEqual(pausedMembersInGroup(sameNameProject, sameData, backup).map(l => l.id), ['i1-jia']);

  // 2) overlap: BOTH normal node and paused i1-jia declared in 晨光, plus i1-jia in 晨光-备用
  const overlapPolicy = structuredClone(fx.policy);
  overlapPolicy.groups.晨光.include = [sameNameNormal.id, 'i1-jia'];
  overlapPolicy.groups['晨光-备用'].include = ['i1-jia'];
  const overlapProject = {
    ...fx.project,
    policy: overlapPolicy,
    snapshot: { ...fx.snapshot, nodes: [fx.f1, fx.f2, sameNameNormal] },
  };
  const overlapData = buildPicture(overlapProject);
  assert.equal(overlapData.ok, true, JSON.stringify(overlapData.diagnostics));
  const overlapMorning = overlapData.groups.find(g => g.name === '晨光');
  const activeTarget = overlapData.activeByName.get('线路甲');
  assert.equal(activeTarget.kind, 'node');
  assert.equal(activeTarget.id, sameNameNormal.id);

  // Removing active member "线路甲" removes ONLY normal node ID, preserving paused i1-jia!
  const afterRemove = adjustMember(overlapProject, overlapMorning, activeTarget, 'restore');
  assert.deepEqual(afterRemove.policy.groups.晨光.include, ['i1-jia']);
  assert.deepEqual(afterRemove.policy.groups['晨光-备用'].include, ['i1-jia']);
  assert.deepEqual(afterRemove.policy.chains.overrides['i1-jia'], { kind: 'node', id: fx.f1.id });
  const afterRemoveData = buildPicture(afterRemove);
  assert.equal(afterRemoveData.ok, true);
  assert.deepEqual(afterRemoveData.config['proxy-groups'].find(g => g.name === '晨光').proxies, ['REJECT']);
  const diff = workspaceChanges(overlapProject, afterRemove, overlapData, afterRemoveData);
  const leaveEvent = diff.find(d => d.action === 'leave');
  assert.equal(leaveEvent?.subject.kind, 'node');
  assert.equal(leaveEvent?.subject.key, sameNameNormal.id);

  // When L & N recover, 晨光 automatically restores derived 线路甲 with dialer-proxy: F1!
  const recovered = compile({ ...afterRemove, snapshot: fx.snapshot });
  assert.equal(recovered.ok, true, JSON.stringify(recovered.diagnostics));
  assert.deepEqual(recovered.config['proxy-groups'].find(g => g.name === '晨光').proxies, ['线路甲']);
  assert.equal(recovered.config.proxies.find(p => p.name === '线路甲')['dialer-proxy'], 'F1');

  // 3) Auto-matching same-named normal node control: 晨光 auto-matches normal node named "线路甲" while paused i1-jia is in 晨光-备用
  const autoPolicy = structuredClone(fx.policy);
  autoPolicy.groups.晨光.include = ['i1-jia'];
  autoPolicy.groups['晨光-备用'].include = ['i1-jia'];
  autoPolicy.workbench.memberships.晨光 = {
    rule: { op: 'and', items: [{ field: 'name', op: 'equals', values: ['线路甲'] }] },
  };
  const autoProject = {
    ...fx.project,
    policy: autoPolicy,
    snapshot: { ...fx.snapshot, nodes: [fx.f1, fx.f2, sameNameNormal] },
  };
  const autoData = buildPicture(autoProject);
  assert.equal(autoData.ok, true, JSON.stringify(autoData.diagnostics));
  const autoMorning = autoData.groups.find(g => g.name === '晨光');
  const autoTarget = autoData.activeByName.get('线路甲');
  assert.equal(autoTarget.kind, 'node');
  assert.equal(autoTarget.id, sameNameNormal.id);
  assert.equal(autoMorning.automatic.includes(sameNameNormal.id), true);
  assert.equal(isGroupMember(autoMorning, autoTarget), true);
  assert.equal(isGroupMember(autoMorning, autoData.lines.find(l => l.id === 'i1-jia')), false);

  // Excluding auto-matched member excludes ONLY normal node ID, keeping paused i1-jia intact!
  const afterExclude = adjustMember(autoProject, autoMorning, autoTarget, 'remove');
  assert.deepEqual(afterExclude.policy.groups.晨光.include, ['i1-jia']);
  assert.deepEqual(afterExclude.policy.groups.晨光.exclude, [sameNameNormal.id]);
});

test('B-R3: templateRuleSnapshot restores exact duplicate-text rule occurrence and rejects stale/changed rule or branch', async () => {
  const fx = await build046bFixture();
  const snap = templateRuleSnapshot(fx.template, 'sub-rules:work:1');
  assert.deepEqual(snap, {
    id: 'sub-rules:work:1',
    section: 'sub-rules',
    branch: 'work',
    text: 'DOMAIN-SUFFIX,work.example.invalid,晨光',
    branchCount: 2,
  });
  assert.equal(resolveTemplateRuleSnapshot(fx.template, snap), 'sub-rules:work:1');

  // Changing rule text at that index must NOT restore highlight
  const modifiedText = structuredClone(fx.template);
  modifiedText['sub-rules'].work[1] = 'DOMAIN-SUFFIX,other.example.invalid,晨光';
  assert.equal(resolveTemplateRuleSnapshot(modifiedText, snap), '');

  // Inserting another duplicate rule shifts branchCount -> must NOT mis-point
  const shiftedBranch = structuredClone(fx.template);
  shiftedBranch['sub-rules'].work.unshift('DOMAIN-SUFFIX,work.example.invalid,晨光');
  assert.equal(resolveTemplateRuleSnapshot(shiftedBranch, snap), '');

  // Removing the branch must NOT restore highlight
  const removedBranch = structuredClone(fx.template);
  delete removedBranch['sub-rules'].work;
  assert.equal(resolveTemplateRuleSnapshot(removedBranch, snap), '');
});

test('C-02: a pre-existing cycle cannot hide a second cycle, and removing an edge first unlocks the new assignment', async () => {
  const { project, policy, normal } = await build046bFixture();
  const settings = policy.workbench;
  delete settings.groupRoles;
  settings.nodeRoles = { [settings.derived['i1-yi'].nodeId]: 'landing' };
  settings.memberships.晨光.fixed = ['汇总']; // first, independent cycle
  settings.memberships.Entry.fixed = ['晨光-备用'];
  policy.groups['晨光-备用'].include = [normal.id];
  const before = buildPicture(project);
  const sub = before.byKey.get('group:晨光-备用');
  const line = before.byKey.get('i1-yi');
  const candidate = adjustMember(project, sub, line, 'add');
  const after = buildPicture(candidate);
  const firstCycle = data => data.diagnostics.find(issue => issue.code === 'E_DEPENDENCY_CYCLE').detail;
  assert.deepEqual(firstCycle(after), firstCycle(before));
  assert.match(lineGroupEligibility(project, before, line, sub), /循环/);
  assert.equal(planLineGroupAssignment(project, before, line.id, ['测速组', sub.name]).ok, false);
  assert.deepEqual(policy.groups.测速组.include, []);
  assert.deepEqual(policy.groups[sub.name].include, [normal.id]);
  assert.match(assignmentError(before, after), /循环/);
  assert.match(memberRestriction(before, sub, before.byKey.get('group:Entry')), /循环/);

  const detached = adjustMember(project, before.byKey.get('group:Entry'), sub, 'restore');
  const legal = adjustMember(detached, sub, line, 'add');
  assert.equal(assignmentError(before, buildPicture(legal)), '');
  assert.equal(assignmentError(after, before), '');
  assert.equal(planLineGroupAssignment(detached, buildPicture(detached), line.id, [sub.name]).ok, true);
  // Fixing just the first cycle unmasks an existing error and must remain possible.
  const partial = adjustMember(candidate, after.byKey.get('group:晨光'), after.byKey.get('group:汇总'), 'restore');
  assert.notDeepEqual(firstCycle(buildPicture(partial)), firstCycle(after));
  assert.equal(assignmentError(after, buildPicture(partial)), '');
});

test('C-02: final candidate rejects combined edges, detects physical dialers and allows repair of a legacy role violation', async () => {
  const { project, policy, normal } = await build046bFixture();
  policy.groups.Entry.include.push('i1-jia');
  const invalid = buildPicture(project);
  const repaired = planLineGroupAssignment(project, invalid, 'i1-jia', ['晨光']);
  assert.ok(repaired.ok && compile(repaired.next).ok);
  assert.deepEqual(repaired.next.policy.chains, policy.chains);
  assert.deepEqual(repaired.next.policy.groups.Entry.exclude, []);
  const a = invalid.byKey.get('group:晨光-备用');
  const b = invalid.byKey.get('group:测速组');
  const mixed = adjustMember(adjustMember(project, a, b, 'add'), b, a, 'add');
  assert.match(assignmentError(invalid, compile(mixed)), /循环/);
  assert.match(memberRestriction(invalid, invalid.byKey.get('group:Entry'), invalid.byKey.get('i1-jia')), /前置专用/);
  policy.chains.overrides[normal.id] = { kind: 'group', name: a.name };
  const physical = buildPicture(project);
  assert.match(memberRestriction(physical, a, physical.byKey.get(normal.id)), /循环/);
});

test('C-02: pre-existing source/owner conflicts block new assignments even when the diagnostic would not change', async () => {
  const { project, normal } = await build046bFixture();
  project.policy.workbench.sourceRoles = { Blue: 'front' };
  project.policy.workbench.nodeRoles[normal.id] = 'landing';
  const view = buildPicture(project);
  const item = view.byKey.get(normal.id);
  assert.equal(item.role, 'blocked');
  assert.match(memberRestriction(view, view.byKey.get('group:Entry'), item), /用途冲突/);
});

test('ux065: protectedPath memberRestriction surfaces exact transitive DIRECT / empty REJECT / cycle paths and diagnosePickerBatch preserves valid selections', async () => {
  const { project, policy, template, normal, f1, f2 } = await build046bFixture();
  // Make Entry an ordinary group used as chain front (like Front Proxy -> Proxy with DIRECT)
  delete policy.workbench.groupRoles;
  delete policy.workbench.nodeRoles[f1.id];
  delete policy.workbench.nodeRoles[f2.id];
  // 晨光-备用 has normal; 自动普通组 has normal; 测速组 is empty (emptyFallback: REJECT); 汇总 has ['晨光', 'DIRECT']
  policy.groups['晨光-备用'].include = [normal.id];
  policy.workbench.memberships.汇总.fixed = ['晨光', 'DIRECT'];
  // Add a clean group pointing to empty 测速组 and another pointing to manual REJECT
  template['proxy-groups'].push({ name: '空子组外层', type: 'select' }, { name: '手动拒绝组', type: 'select' });
  policy.workbench.templateId = await digestIdentity(template);
  policy.workbench.layout.push(
    { base: '空子组外层', name: '空子组外层' },
    { base: '手动拒绝组', name: '手动拒绝组' },
  );
  policy.workbench.memberships['空子组外层'] = { fixed: ['测速组'] };
  policy.workbench.memberships['手动拒绝组'] = { fixed: ['REJECT'] };
  project.baseText = JSON.stringify(template);

  const view = buildPicture(project);
  const entry = view.byKey.get('group:Entry');
  const proxyWithDirect = view.byKey.get('group:汇总');
  const outerEmpty = view.byKey.get('group:空子组外层');
  const manualRejectGrp = view.byKey.get('group:手动拒绝组');
  const cleanA = view.byKey.get('group:晨光-备用');
  const cleanB = view.byKey.get('group:自动普通组');
  const cleanC = view.byKey.get('group:晨光');

  // 1) Transitive DIRECT & manual REJECT remain strictly blocked pre-selection with exact path
  const directReason = memberRestriction(view, entry, proxyWithDirect);
  assert.match(directReason, /前置路径/);
  assert.match(directReason, /内置出站「DIRECT」/);
  assert.match(directReason, /汇总 → DIRECT/);
  assert.equal(findProtectedPathIssue(view, proxyWithDirect), directReason);

  const manualRejectReason = memberRestriction(view, entry, manualRejectGrp);
  assert.match(manualRejectReason, /前置路径/);
  assert.match(manualRejectReason, /内置出站「REJECT」/);
  assert.match(manualRejectReason, /手动拒绝组 → REJECT/);

  // 2) System-derived empty-group REJECT fallback is allowed on non-critical dialer fronts,
  //    but remains blocked when guarded by a critical group (allowDerivedReject: false).
  assert.equal(memberRestriction(view, entry, outerEmpty), '');
  const criticalEmptyReason = findProtectedPathIssue(view, outerEmpty, { allowDerivedReject: false });
  assert.match(criticalEmptyReason, /受保护路径/);
  assert.match(criticalEmptyReason, /空组兜底「REJECT」/);
  assert.match(criticalEmptyReason, /空子组外层 → 测速组 → REJECT/);

  // 3) Clean proxy groups (no DIRECT, no empty REJECT, no cycle) are allowed into ordinary front group
  assert.equal(memberRestriction(view, entry, cleanA), '');
  assert.equal(memberRestriction(view, entry, cleanB), '');
  assert.equal(memberRestriction(view, entry, cleanC), '');

  // 4) Cycle path includes exact hop chain
  const cyclePath = findCyclePath(view.dependencies, 'Entry', '线路乙');
  assert.deepEqual(cyclePath, ['Entry', '线路乙', 'Entry']);
  assert.match(memberRestriction(view, entry, view.byKey.get('i1-yi')), /Entry → 线路乙 → Entry/);

  // 5) Selecting 4 groups (3 valid + 1 bad 汇总) keeps atomic rejection (整批未写入),
  //    pinpoints 汇总 + path in error, AND preserves the 3 valid keys for immediate retry!
  const mixed = diagnosePickerBatch(project, view, entry, [cleanA, cleanB, cleanC, proxyWithDirect]);
  assert.equal(mixed.ok, false);
  assert.match(mixed.error, /「汇总」/);
  assert.match(mixed.error, /汇总 → DIRECT/);
  assert.match(mixed.error, /整批未写入/);
  assert.match(mixed.error, /其余 3 项/);
  assert.deepEqual(mixed.validKeys, [cleanA.key, cleanB.key, cleanC.key]);
  assert.equal(mixed.failed.length, 1);

  // Re-submitting with preserved validKeys succeeds cleanly
  const retryPicked = mixed.validKeys.map(k => view.byKey.get(k));
  const retry = diagnosePickerBatch(project, view, entry, retryPicked);
  assert.equal(retry.ok, true);
  assert.equal(compile(retry.next).ok, true);
  assert.deepEqual(retry.next.policy.workbench.memberships.Entry.fixed, ['晨光-备用', '自动普通组', '晨光']);

  // 6) Selecting ONLY the bad group returns validKeys: [] and 请重新选择
  const allBad = diagnosePickerBatch(project, view, entry, [proxyWithDirect]);
  assert.equal(allBad.ok, false);
  assert.deepEqual(allBad.validKeys, []);
  assert.match(allBad.error, /请重新选择/);

  // 7) assignmentError also surfaces DIRECT detail if evaluated directly
  const directEval = compile(adjustMember(project, entry, proxyWithDirect, 'add'));
  assert.match(assignmentError(view, directEval), /DIRECT/);
});
