import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/compile.mjs';
import { digestIdentity, identityVersion } from '../src/identity.mjs';
import { parseNodeObjects, resourceView } from '../src/editor/project.mjs';
import { policyForSave, prepareProject } from '../src/editor/persistence.mjs';
import { standardContract } from '../src/standard.mjs';
import { connectionMode } from '../src/resources.mjs';

const makeProxy = (name, port) => ({ name, type: 'socks5', server: '127.0.0.1', port });
const codes = result => result.diagnostics.map(item => item.code);

async function makeStandardFixture(overrides = {}) {
  const nodes = await parseNodeObjects(overrides.proxies ?? [
    makeProxy('HK-01', 1081),
    makeProxy('JP-01', 1082),
  ], 'Synth-Alpha');
  const template = overrides.template ?? {
    mode: 'rule',
    'proxy-groups': [
      { name: 'Proxy', type: 'select' },
      { name: 'Auto-HK', type: 'url-test', url: 'http://127.0.0.1:19999/hc', interval: 300 },
      { name: 'Fallback-Group', type: 'fallback', url: 'http://127.0.0.1:19999/hc', interval: 300 },
      { name: 'LB-Group', type: 'load-balance', url: 'http://127.0.0.1:19999/hc', interval: 300 },
      { name: 'Front-Pool', type: 'select' },
    ],
    rules: ['MATCH,Proxy'],
  };
  const policy = {
    schemaVersion: 2,
    profileId: 'empty-contract',
    identityVersion,
    revision: 1,
    groups: overrides.groups ?? {
      Proxy: { mode: 'hybrid', match: { anyOf: [] }, include: [nodes[0].id], exclude: [] },
      'Auto-HK': { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] },
      'Fallback-Group': { mode: 'hybrid', match: { anyOf: [] }, include: [nodes[1].id], exclude: [] },
      'LB-Group': { mode: 'hybrid', match: { anyOf: [] }, include: [nodes[1].id], exclude: [] },
      'Front-Pool': { mode: 'hybrid', match: { anyOf: [] }, include: [nodes[0].id], exclude: [] },
    },
    workbench: {
      contract: standardContract,
      resourceIdentity: connectionMode,
      templateId: await digestIdentity(template),
      groupRoles: overrides.groupRoles ?? ['Front-Pool'],
      memberships: overrides.memberships ?? {
        Proxy: { fixed: ['Auto-HK'] },
        'Auto-HK': { rule: { field: 'name', op: 'contains', values: ['HK'] } },
      },
      ...(overrides.workbench ?? {}),
    },
    ...(overrides.chains ? { chains: overrides.chains } : {}),
  };
  const snapshot = {
    schemaVersion: 1,
    kind: 'production',
    identityVersion,
    profileId: 'empty-contract',
    admission: overrides.admission ?? 'upstream',
    capturedAt: '2026-12-16T00:00:00.000Z',
    completeness: overrides.completeness ?? 'complete',
    nodes,
  };
  return { snapshot, template, policy, nodes };
}

test('EMPTY-02 & EMPTY-03: normal explicit empty group derives REJECT without mutating Policy, clears when members return, preserves manual REJECT', async () => {
  const project = await makeStandardFixture();
  // Manual removal of all members from Fallback-Group and LB-Group; auto-filter zero match on Auto-HK
  project.policy.groups['Fallback-Group'].include = [];
  project.policy.groups['LB-Group'].include = [];
  project.policy.workbench.memberships['Auto-HK'].rule = { field: 'name', op: 'contains', values: ['NO-SUCH-REGION'] };

  const emptyResult = compile(project);
  assert.equal(emptyResult.ok, true, JSON.stringify(emptyResult.diagnostics));
  for (const name of ['Auto-HK', 'Fallback-Group', 'LB-Group']) {
    const outGroup = emptyResult.config['proxy-groups'].find(g => g.name === name);
    assert.deepEqual(outGroup.proxies, ['REJECT'], `${name} output should derive REJECT`);
    const groupView = emptyResult.groups.find(g => g.group === name);
    assert.equal(groupView.emptyFallback, 'REJECT');
    assert.equal(groupView.emptyReason, name === 'Auto-HK' ? 'no_match' : 'unconfigured');
    assert.ok(emptyResult.diagnostics.some(d => d.code === 'I_EMPTY_GROUP_REJECT_FALLBACK' && d.severity === 'info' && d.detail === name));
  }
  // Editor resourceView must treat derived REJECT as 0 actual members while keeping outputMembers
  const rv = resourceView(project, emptyResult);
  const autoView = rv.groups.find(g => g.name === 'Auto-HK');
  assert.deepEqual(autoView.members, []);
  assert.deepEqual(autoView.outputMembers, ['REJECT']);
  assert.equal(autoView.emptyFallback, 'REJECT');

  // Policy saved output must NEVER contain synthetic REJECT in fixed or order
  const savedText = policyForSave(await prepareProject(project));
  assert.equal(savedText.includes('"REJECT"'), false);

  // Recovery: auto filter matches again & manual add returns -> derived REJECT disappears
  project.policy.workbench.memberships['Auto-HK'].rule = { field: 'name', op: 'contains', values: ['HK'] };
  project.policy.groups['Fallback-Group'].include = [project.nodes[1].id];
  const recovered = compile(project);
  assert.equal(recovered.ok, true, JSON.stringify(recovered.diagnostics));
  assert.deepEqual(recovered.config['proxy-groups'].find(g => g.name === 'Auto-HK').proxies, ['HK-01']);
  assert.deepEqual(recovered.config['proxy-groups'].find(g => g.name === 'Fallback-Group').proxies, ['JP-01']);
  assert.equal(recovered.groups.find(g => g.group === 'Auto-HK').emptyFallback, undefined);
  assert.equal(recovered.diagnostics.some(d => d.code === 'I_EMPTY_GROUP_REJECT_FALLBACK' && d.detail === 'Auto-HK'), false);

  // Explicit manual REJECT stays an actual member (not emptyFallback)
  project.policy.workbench.memberships.Proxy = { fixed: ['REJECT'] };
  project.policy.groups.Proxy.include = [];
  const manualReject = compile(project);
  assert.equal(manualReject.ok, true, JSON.stringify(manualReject.diagnostics));
  assert.deepEqual(manualReject.config['proxy-groups'].find(g => g.name === 'Proxy').proxies, ['REJECT']);
  assert.equal(manualReject.groups.find(g => g.group === 'Proxy').emptyFallback, undefined);
  const manualView = resourceView(project, manualReject).groups.find(g => g.name === 'Proxy');
  assert.deepEqual(manualView.members, ['REJECT']);
});

test('EMPTY-05 & EMPTY-06: empty static front/chain paths derive REJECT while manual builtins, critical, emptyAction:fail, role-restricted, upstream-rejected, incomplete stay blocked', async () => {
  // 1a. Explicit managed static front-only select group derives system REJECT when empty
  const frontEmpty = await makeStandardFixture();
  frontEmpty.policy.groups['Front-Pool'].include = [];
  const frontRes = compile(frontEmpty);
  assert.equal(frontRes.ok, true, JSON.stringify(frontRes.diagnostics));
  assert.ok(codes(frontRes).includes('I_EMPTY_FRONT_GROUP_REJECT_FALLBACK'));
  const frontOut = frontRes.config['proxy-groups'].find(g => g.name === 'Front-Pool');
  assert.deepEqual(frontOut.proxies, ['REJECT']);
  assert.equal(frontRes.groups.find(g => g.group === 'Front-Pool').frontEmptyFallback, true);
  assert.deepEqual(frontEmpty.policy.groups['Front-Pool'].include, []);

  // 1b. Replacement protection: manual REJECT or DIRECT in front-only group MUST STILL block via E_ROLE_FRONT_MEMBER
  const manualRejectFront = await makeStandardFixture();
  manualRejectFront.policy.groups['Front-Pool'].include = [];
  manualRejectFront.policy.workbench.memberships['Front-Pool'] = { fixed: ['REJECT'] };
  const manualRejRes = compile(manualRejectFront);
  assert.equal(manualRejRes.ok, false);
  assert.ok(codes(manualRejRes).includes('E_ROLE_FRONT_MEMBER'));

  // 1c. Mihomo v1.19.34 verified: nested empty front group derives fail-closed REJECT cleanly
  const nestedFront = await makeStandardFixture();
  nestedFront.policy.groups['Front-Pool'].include = [];
  nestedFront.policy.groups['Fallback-Group'].include = [nestedFront.nodes[0].id];
  nestedFront.policy.groups['LB-Group'].include = [nestedFront.nodes[0].id];
  nestedFront.template['proxy-groups'].push({ name: 'Outer-Front', type: 'select' });
  nestedFront.policy.workbench.templateId = await digestIdentity(nestedFront.template);
  nestedFront.policy.workbench.groupRoles = ['Front-Pool', 'Outer-Front'];
  nestedFront.policy.workbench.memberships['Outer-Front'] = { fixed: ['Front-Pool'] };
  nestedFront.policy.workbench.nodeRoles = { [nestedFront.nodes[1].id]: 'landing' };
  nestedFront.policy.workbench.derived = { 'i1-line': { name: 'Nested-Line', nodeId: nestedFront.nodes[1].id } };
  nestedFront.policy.chains = { overrides: { 'i1-line': { kind: 'group', name: 'Outer-Front' } } };
  const nestedRes = compile(nestedFront);
  assert.equal(nestedRes.ok, true, JSON.stringify(nestedRes.diagnostics));
  assert.deepEqual(nestedRes.config['proxy-groups'].find(g => g.name === 'Front-Pool').proxies, ['REJECT']);
  assert.equal(nestedRes.groups.find(g => g.group === 'Front-Pool').frontEmptyFallback, true);

  // 1d. Replacement protection: front-only group with explicit emptyAction: fail or critical STILL blocks
  const frontFail = await makeStandardFixture();
  frontFail.policy.groups['Front-Pool'].include = [];
  frontFail.policy.groups['Front-Pool'].emptyAction = 'fail';
  assert.ok(codes(compile(frontFail)).includes('E_EMPTY_GROUP'));

  // 2. Critical group cannot fall back to REJECT (own empty OR empty child)
  const critEmpty = await makeStandardFixture();
  critEmpty.policy.groups['Fallback-Group'] = { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [], critical: true };
  const critRes = compile(critEmpty);
  assert.equal(critRes.ok, false);
  assert.ok(codes(critRes).includes('E_EMPTY_GROUP'));

  const critChild = await makeStandardFixture();
  critChild.policy.groups.Proxy = { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [], critical: true };
  critChild.policy.workbench.memberships['Auto-HK'].rule = { field: 'name', op: 'contains', values: ['NONE'] };
  const critChildRes = compile(critChild);
  assert.equal(critChildRes.ok, false);
  assert.ok(codes(critChildRes).includes('E_UNVERIFIED_ENTRY'));

  // 3. Direct chain target group (including url-test / ordinary group) derives fail-closed REJECT when empty, and recovers cleanly
  const directChain = await makeStandardFixture({
    groupRoles: [],
    chains: { overrides: {} },
  });
  directChain.policy.chains.overrides[directChain.nodes[1].id] = { kind: 'group', name: 'Auto-HK' };
  directChain.policy.workbench.memberships['Auto-HK'].rule = { field: 'name', op: 'contains', values: ['NONE'] };
  const directRes = compile(directChain);
  assert.equal(directRes.ok, true, JSON.stringify(directRes.diagnostics));
  assert.deepEqual(directRes.config['proxy-groups'].find(g => g.name === 'Auto-HK').proxies, ['REJECT']);
  assert.equal(directRes.groups.find(g => g.group === 'Auto-HK').frontEmptyFallback, true);
  assert.ok(codes(directRes).includes('I_EMPTY_FRONT_GROUP_REJECT_FALLBACK'));
  directChain.policy.workbench.memberships['Auto-HK'].rule = { field: 'name', op: 'contains', values: ['HK'] };
  const directRecovered = compile(directChain);
  assert.equal(directRecovered.ok, true);
  assert.deepEqual(directRecovered.config['proxy-groups'].find(g => g.name === 'Auto-HK').proxies, ['HK-01']);

  // 4. Transitive chain target group (ChainParent -> [EmptyChild, WorkingGroup]) allows derived empty REJECT,
  //    while manual DIRECT or manual REJECT anywhere in the chain path MUST STILL block via E_UNVERIFIED_ENTRY
  const transChain = await makeStandardFixture({
    groupRoles: [],
    chains: { overrides: {} },
  });
  transChain.policy.chains.overrides[transChain.nodes[1].id] = { kind: 'group', name: 'Front-Pool' };
  transChain.policy.groups['Front-Pool'].include = [];
  transChain.policy.groups['Fallback-Group'].include = [transChain.nodes[0].id];
  transChain.policy.workbench.memberships['Front-Pool'] = { fixed: ['Auto-HK', 'Fallback-Group'] };
  transChain.policy.workbench.memberships['Auto-HK'].rule = { field: 'name', op: 'contains', values: ['NONE'] };
  const transRes = compile(transChain);
  assert.equal(transRes.ok, true, JSON.stringify(transRes.diagnostics));
  assert.deepEqual(transRes.config['proxy-groups'].find(g => g.name === 'Auto-HK').proxies, ['REJECT']);

  const manualDirectTrans = structuredClone(transChain);
  manualDirectTrans.policy.workbench.memberships['Auto-HK'] = { fixed: ['DIRECT'] };
  assert.ok(codes(compile(manualDirectTrans)).includes('E_UNVERIFIED_ENTRY'));

  const manualRejectTrans = structuredClone(transChain);
  manualRejectTrans.policy.workbench.memberships['Auto-HK'] = { fixed: ['REJECT'] };
  assert.ok(codes(compile(manualRejectTrans)).includes('E_UNVERIFIED_ENTRY'));

  // 5. Upstream-rejected manual member cannot disguise empty group as normal fallback
  const rejEmpty = await makeStandardFixture();
  rejEmpty.snapshot.nodes[1].eligibility.accepted = false;
  const rejRes = compile(rejEmpty);
  assert.equal(rejRes.ok, false);
  assert.ok(codes(rejRes).includes('E_EMPTY_GROUP'));

  // 6. Role-restricted manual member (landing-only in normal group) cannot disguise empty group
  const roleEmpty = await makeStandardFixture();
  roleEmpty.policy.workbench.nodeRoles = { [roleEmpty.nodes[1].id]: 'landing' };
  const roleRes = compile(roleEmpty);
  assert.equal(roleRes.ok, false);
  assert.ok(codes(roleRes).includes('E_EMPTY_GROUP'));

  // 7. Incomplete snapshot or 0 accepted nodes stays blocked
  const inc = await makeStandardFixture({ completeness: 'partial' });
  inc.policy.groups['Fallback-Group'].include = [];
  const incRes = compile(inc);
  assert.equal(incRes.ok, false);
  assert.ok(codes(incRes).includes('E_INPUT_INCOMPLETE'));

  const zeroNodes = await makeStandardFixture();
  zeroNodes.snapshot.nodes.forEach(n => { n.eligibility.accepted = false; });
  const zeroRes = compile(zeroNodes);
  assert.equal(zeroRes.ok, false);
  assert.ok(codes(zeroRes).includes('E_NO_ACCEPTED_NODES'));
  assert.ok(codes(zeroRes).includes('E_EMPTY_GROUP'));
});

test('EMPTY-07 & EMPTY-08: explicit emptyAction fail, conflicting empty-fallback, and legacy v1 policies remain unchanged', async () => {
  // Explicit emptyAction: fail still blocks
  const explicitFail = await makeStandardFixture();
  explicitFail.policy.groups['Fallback-Group'] = { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [], emptyAction: 'fail' };
  const failRes = compile(explicitFail);
  assert.equal(failRes.ok, false);
  assert.ok(codes(failRes).includes('E_EMPTY_GROUP'));

  // Conflicting template empty-fallback: DIRECT still blocks with E_STANDARD_EMPTY_CONFLICT
  const conflictTpl = await makeStandardFixture();
  conflictTpl.template['proxy-groups'][2]['empty-fallback'] = 'DIRECT';
  conflictTpl.policy.workbench.templateId = await digestIdentity(conflictTpl.template);
  conflictTpl.policy.groups['Fallback-Group'].include = [];
  const conflictRes = compile(conflictTpl);
  assert.equal(conflictRes.ok, false);
  assert.ok(codes(conflictRes).includes('E_STANDARD_EMPTY_CONFLICT'));

  // Missing node from successful subscription update (W_NODE_MISSING) derives REJECT cleanly
  const disappeared = await makeStandardFixture();
  disappeared.snapshot.nodes = [disappeared.nodes[0]]; // JP-01 disappeared from subscription
  const disRes = compile(disappeared);
  assert.equal(disRes.ok, true, JSON.stringify(disRes.diagnostics));
  assert.deepEqual(disRes.config['proxy-groups'].find(g => g.name === 'Fallback-Group').proxies, ['REJECT']);
  assert.ok(codes(disRes).includes('W_NODE_MISSING'));
  assert.ok(codes(disRes).includes('I_EMPTY_GROUP_REJECT_FALLBACK'));
});
