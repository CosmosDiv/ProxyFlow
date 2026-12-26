import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../src/compile.mjs';
import { conditionPredicate } from '../src/conditions.mjs';
import { digestIdentity, identityVersion, stableNodeId } from '../src/identity.mjs';
import { describePruneReference, previewConnectionMigration, pruneLine, pruneMissingReference, rebind } from '../src/resource-refs.mjs';
import { evaluateObservations, sourceResourceId } from '../src/resources.mjs';
import { generate } from '../src/substore.mjs';
import { parsePolicy } from '../src/data.mjs';
import { reconcileTemplatePolicy } from '../src/workbench.mjs';
import { resourceView } from '../src/editor/project.mjs';

const mkProxy = (name, n, source = 'Blue') => ({
  name, type: 'socks5', server: '192.0.2.7', port: 4000 + n, _subName: source,
});

async function mkNode(name, n, source = 'Blue', extra = {}) {
  const proxy = mkProxy(name, n, source);
  const { _subName, ...clean } = proxy;
  const id = await stableNodeId(clean);
  const resourceId = await sourceResourceId(id, source);
  return {
    id, resourceId, name, protocol: 'socks5', sourceId: source,
    attributes: {}, eligibility: { accepted: true }, proxy: clean, ...extra,
  };
}

const selector = (...values) => ({ field: 'name', op: 'contains', values });
const group = (include = []) => ({ mode: 'hybrid', match: { anyOf: [] }, include, exclude: [] });
const line = (name, nodeId) => ({ name, nodeId, autoName: false });
const errCodes = res => res.diagnostics.filter(d => d.severity === 'error').map(d => d.code);

async function synthetic80Fixture() {
  const exit = await mkNode('Landing-A', 0, 'Home');
  const fronts = await Promise.all(Array.from({ length: 9 }, (_, i) => mkNode('West-' + (i + 1), 1 + i, 'Blue')));
  const regular = await Promise.all(Array.from({ length: 66 }, (_, i) => mkNode((i < 11 ? 'North-' : 'Other-') + (i + 1), 10 + i, 'Blue')));
  const aliases = await Promise.all(['剩余流量：1 GB', '距离下次重置剩余：2 天', '套餐到期：2099-01-01', '德国示例-01'].map(name => mkNode(name, 76, 'Green')));
  const nodes = [exit, ...fronts, ...regular, ...aliases];
  const [oldF, oldL, old1, old2] = await Promise.all([
    mkNode('F', 91), mkNode('L', 92), mkNode('M', 93), mkNode('N', 94),
  ].map(p => p.then(n => n.id)));

  const template = {
    mode: 'rule',
    'proxy-groups': ['Proxy', 'North', 'Empty', 'AI'].map(name => ({ name, type: 'select' })),
    rules: ['DOMAIN,ai.example.invalid,AI', 'MATCH,Proxy'],
  };
  const policy = {
    schemaVersion: 2, identityVersion, profileId: 'lab', revision: 3,
    groups: {
      North: group([old1, old2]),
      AI: group(['i1-old', 'i1-fixed', regular[15].id]),
      West: group(),
      Entry: group(fronts.map(n => n.id)),
    },
    workbench: {
      contract: 'explicit-members-v1',
      templateId: await digestIdentity(template),
      layout: [...template['proxy-groups'].map(({ name }) => ({ base: name, name })), { name: 'West', type: 'select' }, { name: 'Entry', type: 'select' }],
      memberships: {
        Proxy: { fixed: ['North', 'Empty', 'DIRECT', 'West', 'Entry'] },
        North: { rule: selector('North-'), order: [old2, old1] },
        AI: {},
        West: { rule: selector('West-') },
        Entry: {},
      },
      globalRule: { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['剩余流量'] }] },
      nodeRoles: { [oldF]: 'front', [oldL]: 'landing', [exit.id]: 'landing' },
      groupRoles: ['Entry'],
      derived: {
        'i1-old': line('Line-Old', oldL),
        'i1-fixed': line('Line-Fixed', exit.id),
        'i1-group': line('Line-Group', exit.id),
      },
    },
    chains: {
      overrides: {
        'i1-old': { kind: 'node', id: oldF },
        'i1-fixed': { kind: 'node', id: fronts[0].id },
        'i1-group': { kind: 'group', name: 'Entry' },
      },
    },
  };
  const snapshot = {
    schemaVersion: 1, kind: 'production', identityVersion, profileId: 'lab',
    admission: 'upstream', completeness: 'complete', capturedAt: '2026-01-01T00:00:00.000Z', nodes,
  };
  return { snapshot, template, policy, exit, fronts, regular, aliases, oldIds: { oldF, oldL, old1, old2 } };
}

test('A01: synthetic-80 keeps real Proxy->Entry conflict, deduplicates same-source aliases per-record, and stays order-independent', async () => {
  const fx = await synthetic80Fixture();
  const orig = compile(fx);
  assert.equal(orig.ok, false);
  // Real role conflict Proxy -> Entry MUST stay blocking; stale missing IDs & same-source aliases must NOT add 7 false blockers.
  assert.deepEqual(orig.diagnostics.filter(d => d.severity === 'error'), [
    { code: 'E_ROLE_GROUP_MEMBER', path: 'proxy-groups.Proxy', detail: 'Entry', severity: 'error' },
  ]);
  assert.equal(orig.observations.length, 80);
  assert.deepEqual(orig.observations.filter(o => o.reason === 'GLOBAL_FILTER').map(o => o.name), ['剩余流量：1 GB']);
  assert.equal(orig.resources.length, 77);
  assert.equal(orig.pausedLines.length, 1);
  assert.equal(orig.pausedLines[0].id, 'i1-old');
  assert.equal(orig.pausedLines[0].reason, 'LANDING_MISSING');

  // Fix Proxy -> Entry and exclude all 3 info terms
  const pol = structuredClone(fx.policy);
  pol.workbench.memberships.Proxy.fixed = pol.workbench.memberships.Proxy.fixed.filter(m => m !== 'Entry');
  pol.workbench.globalRule.items[0].values.push('距离下次重置剩余', '套餐到期');

  const variants = [
    fx.snapshot.nodes,
    fx.snapshot.nodes.slice().reverse(),
    [fx.aliases[3], fx.aliases[0], fx.aliases[1], fx.aliases[2], ...fx.snapshot.nodes.slice(0, 76)],
    [fx.aliases[2], fx.aliases[3], fx.aliases[1], fx.aliases[0], ...fx.snapshot.nodes.slice(0, 76)],
  ];
  for (const mode of [undefined, 'connection-v1']) {
    const p = structuredClone(pol);
    if (mode) p.workbench.resourceIdentity = mode;
    for (const rows of variants) {
      const res = compile({ snapshot: { ...fx.snapshot, nodes: rows }, template: fx.template, policy: p });
      assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
      assert.equal(res.observations.filter(o => o.reason === 'GLOBAL_FILTER').length, 3);
      assert.equal(res.observations.filter(o => !o.reason).length, 77);
      assert.equal(res.resources.length, 77);
      assert.equal(res.resources.filter(r => !r.reason).length, 77);
      assert.ok(res.config.proxies.some(pr => pr.name === '德国示例-01'));
      assert.ok(!res.config.proxies.some(pr => /流量|重置|到期/.test(pr.name)));
    }
  }

  // Excluding all 4 records of that identity must NOT resurrect it
  const allFourExcluded = structuredClone(pol);
  allFourExcluded.workbench.globalRule.items[0].values.push('德国示例-01');
  const resNone = compile({ snapshot: fx.snapshot, template: fx.template, policy: allFourExcluded });
  assert.equal(resNone.ok, true);
  assert.ok(!resNone.config.proxies.some(pr => pr.name === '德国示例-01'));
  assert.equal(resNone.resources.find(r => r.id === fx.aliases[0].id).reason, 'GLOBAL_FILTER');
});

test('A01 security boundaries: cross-source duplicates, mixed upstream rejection, and path conflicts cannot be bypassed by global filter', async () => {
  const fx = await synthetic80Fixture();
  const pol = structuredClone(fx.policy);
  pol.workbench.memberships.Proxy.fixed = pol.workbench.memberships.Proxy.fixed.filter(m => m !== 'Entry');
  pol.workbench.globalRule.items[0].values.push('距离下次重置剩余', '套餐到期');

  // 1. Cross-source duplicate connection in legacy mode emits ONE consolidated E_AMBIGUOUS_ID (not bypassed by filtering)
  const crossDup = await mkNode('剩余流量：跨源', 76, 'OtherSource');
  const crossRes = compile({ snapshot: { ...fx.snapshot, nodes: [...fx.snapshot.nodes, crossDup] }, template: fx.template, policy: pol });
  assert.equal(crossRes.ok, false);
  const ambig = crossRes.diagnostics.filter(d => d.code === 'E_AMBIGUOUS_ID');
  assert.equal(ambig.length, 1, 'should consolidate per identity');
  assert.ok(ambig[0].entities.some(e => e.name === '剩余流量：跨源'));
  assert.ok(ambig[0].entities.some(e => e.name === '德国示例-01'));

  // 2. Same-source 1 rejected + 1 accepted on same connection: filtering out rejected name must NOT resurrect connection
  const mixedNodes = fx.snapshot.nodes.map(n => n.name === '剩余流量：1 GB' ? { ...n, eligibility: { accepted: false } } : n);
  const mixedRes = compile({ snapshot: { ...fx.snapshot, nodes: mixedNodes }, template: fx.template, policy: pol });
  assert.equal(mixedRes.ok, false);
  assert.ok(!mixedRes.resources.some(r => r.id === fx.aliases[0].id && !r.reason));

  // 3. Different dialer path on same connection cannot collapse silently
  const diffPathNodes = fx.snapshot.nodes.map(n => n.name === '剩余流量：1 GB' ? { ...n, dialer: 'West-1' } : n);
  const diffPathRes = compile({ snapshot: { ...fx.snapshot, nodes: diffPathNodes }, template: fx.template, policy: pol });
  assert.equal(diffPathRes.ok, false);
  assert.ok(errCodes(diffPathRes).includes('E_AMBIGUOUS_ID'));

  // 4. Same-name DIFFERENT connection identity must NOT merge
  const sameNameDiffId = await mkNode('德国示例-01', 500, 'Green');
  const dupNameRes = compile({ snapshot: { ...fx.snapshot, nodes: [...fx.snapshot.nodes, sameNameDiffId] }, template: fx.template, policy: pol });
  assert.equal(dupNameRes.ok, false);
  assert.ok(errCodes(dupNameRes).includes('E_DUPLICATE_OR_INVALID_NAME'));
});

test('A02: fixed front loss pauses fixed line without naked landing, Entry 9->8, Line-Group stays active, and recovery restores order automatically', async () => {
  const fx = await synthetic80Fixture();
  const pol = structuredClone(fx.policy);
  pol.workbench.memberships.Proxy.fixed = pol.workbench.memberships.Proxy.fixed.filter(m => m !== 'Entry');
  pol.workbench.globalRule.items[0].values.push('距离下次重置剩余', '套餐到期');
  pol.groups.AI.include = ['i1-fixed', 'i1-group', fx.regular[15].id];
  pol.workbench.memberships.AI.order = ['i1-fixed', 'i1-group', fx.regular[15].id];
  const polBefore = JSON.stringify(pol);

  // Remove West-1 (fixed front of Line-Fixed, also 1 of 9 members of Entry)
  const withoutWest1 = { ...fx.snapshot, nodes: fx.snapshot.nodes.filter(n => n.id !== fx.fronts[0].id) };
  const rLost = compile({ snapshot: withoutWest1, template: fx.template, policy: pol });
  assert.equal(rLost.ok, true, JSON.stringify(rLost.diagnostics));
  assert.equal(rLost.groups.find(g => g.group === 'Entry').finalNames.length, 8);
  assert.deepEqual(rLost.groups.find(g => g.group === 'AI').finalNames, ['Line-Group', fx.regular[15].name]);
  assert.equal(rLost.config.proxies.some(p => p.name === 'Line-Fixed'), false);
  assert.equal(rLost.config.proxies.some(p => p.name === 'Landing-A'), false, 'must never emit naked landing');
  assert.equal(rLost.config.proxies.find(p => p.name === 'Line-Group')['dialer-proxy'], 'Entry');
  assert.ok(rLost.pausedLines.some(pl => pl.id === 'i1-fixed' && pl.reason === 'FRONT_MISSING'));

  // Filtering out West-1 behaves identically (paused, no E_CHAIN_TARGET)
  const polFiltered = structuredClone(pol);
  polFiltered.workbench.globalRule.items[0].values.push('West-1');
  const rFilt = compile({ snapshot: fx.snapshot, template: fx.template, policy: polFiltered });
  assert.equal(rFilt.ok, true, JSON.stringify(rFilt.diagnostics));
  assert.ok(rFilt.pausedLines.some(pl => pl.id === 'i1-fixed' && pl.reason === 'FRONT_FILTERED'));

  // Upstream rejecting West-1 pauses Line-Fixed without resurrecting
  const rejWest1 = { ...fx.snapshot, nodes: fx.snapshot.nodes.map(n => n.id === fx.fronts[0].id ? { ...n, eligibility: { accepted: false } } : n) };
  const rRej = compile({ snapshot: rejWest1, template: fx.template, policy: pol });
  assert.equal(rRej.ok, true, JSON.stringify(rRej.diagnostics));
  assert.ok(rRej.pausedLines.some(pl => pl.id === 'i1-fixed' && pl.reason === 'FRONT_REJECTED'));

  // Remove Landing-A -> both Line-Fixed & Line-Group pause, other groups stay intact
  const withoutLanding = { ...fx.snapshot, nodes: fx.snapshot.nodes.filter(n => n.id !== fx.exit.id) };
  const rNoLand = compile({ snapshot: withoutLanding, template: fx.template, policy: pol });
  assert.equal(rNoLand.ok, true, JSON.stringify(rNoLand.diagnostics));
  assert.deepEqual(rNoLand.groups.find(g => g.group === 'AI').finalNames, [fx.regular[15].name]);
  assert.equal(rNoLand.groups.find(g => g.group === 'Entry').finalNames.length, 9);

  // Restore original snapshot (even with Landing-A renamed -> same connection ID) -> exact order & bindings auto-restore!
  const renamedSnap = { ...fx.snapshot, nodes: fx.snapshot.nodes.map(n => n.id === fx.exit.id ? { ...n, name: 'Landing-NEW' } : n) };
  const rRestored = compile({ snapshot: renamedSnap, template: fx.template, policy: pol });
  assert.equal(rRestored.ok, true, JSON.stringify(rRestored.diagnostics));
  assert.deepEqual(rRestored.groups.find(g => g.group === 'AI').finalNames, ['Line-Fixed', 'Line-Group', fx.regular[15].name]);
  assert.equal(rRestored.config.proxies.find(p => p.name === 'Line-Fixed')['dialer-proxy'], 'West-1');
  assert.equal(JSON.stringify(pol), polBefore, 'Policy must never be mutated');

  // AI upper-group 3 outcomes when Line-Fixed is the ONLY member vs has other member vs Line-Group not in AI
  const aiOnlyFixed = structuredClone(pol);
  aiOnlyFixed.groups.AI.include = ['i1-fixed'];
  const rAiOnly = compile({ snapshot: withoutWest1, template: fx.template, policy: aiOnlyFixed });
  assert.equal(rAiOnly.ok, true);
  assert.deepEqual(rAiOnly.config['proxy-groups'].find(g => g.name === 'AI').proxies, ['REJECT']);
  assert.equal(rAiOnly.config['proxy-groups'].find(g => g.name === 'AI').proxies.includes('Line-Group'), false, 'must never auto-add unselected Line-Group to AI');
});

test('A02 new-identity controls with OLD bindings retained: ordinary entry vs sourceRoles landing-only vs exclusion vs original ID restoration', async () => {
  const fx = await synthetic80Fixture();
  const pol = structuredClone(fx.policy);
  pol.workbench.memberships.Proxy.fixed = pol.workbench.memberships.Proxy.fixed.filter(m => m !== 'Entry');
  pol.workbench.globalRule.items[0].values.push('距离下次重置剩余', '套餐到期');
  pol.groups.AI.include = ['i1-fixed', 'i1-group'];
  pol.workbench.memberships.West.rule = selector('West-', 'Landing-');

  const newLanding = await mkNode('Landing-A', 300, 'Home');
  assert.notEqual(newLanding.id, fx.exit.id);
  const replacedSnap = { ...fx.snapshot, nodes: [...fx.snapshot.nodes.filter(n => n.id !== fx.exit.id), newLanding] };

  // 1. No explicit source restriction -> new ID enters West independently; old lines stay paused (NEVER rebound to new ID)
  const r1 = compile({ snapshot: replacedSnap, template: fx.template, policy: pol });
  assert.equal(r1.ok, true, JSON.stringify(r1.diagnostics));
  assert.ok(r1.groups.find(g => g.group === 'West').finalNames.includes('Landing-A'));
  assert.deepEqual(r1.config['proxy-groups'].find(g => g.name === 'AI').proxies, ['REJECT']);
  assert.ok(r1.pausedLines.some(pl => pl.id === 'i1-fixed'));
  assert.ok(r1.pausedLines.some(pl => pl.id === 'i1-group'));

  // 2. Source Home explicitly set to landing -> new ID blocked from West in BOTH legacy and connection-v1
  for (const mode of [undefined, 'connection-v1']) {
    const restricted = structuredClone(pol);
    if (mode) restricted.workbench.resourceIdentity = mode;
    restricted.workbench.sourceRoles = { Home: 'landing' };
    const r2 = compile({ snapshot: replacedSnap, template: fx.template, policy: restricted });
    assert.equal(r2.ok, true, JSON.stringify(r2.diagnostics));
    assert.equal(r2.groups.find(g => g.group === 'West').finalNames.includes('Landing-A'), false);
  }

  // 3. Rule miss / explicit exclude / upstream reject -> new ID does NOT enter West
  const missRule = structuredClone(pol);
  missRule.workbench.memberships.West.rule = selector('West-');
  assert.equal(compile({ snapshot: replacedSnap, template: fx.template, policy: missRule }).groups.find(g => g.group === 'West').finalNames.includes('Landing-A'), false);

  const exclNew = structuredClone(pol);
  exclNew.groups.West.exclude = [newLanding.id];
  assert.equal(compile({ snapshot: replacedSnap, template: fx.template, policy: exclNew }).groups.find(g => g.group === 'West').finalNames.includes('Landing-A'), false);

  const rejNewSnap = { ...replacedSnap, nodes: replacedSnap.nodes.map(n => n.id === newLanding.id ? { ...n, eligibility: { accepted: false } } : n) };
  assert.equal(compile({ snapshot: rejNewSnap, template: fx.template, policy: pol }).groups.find(g => g.group === 'West').finalNames.includes('Landing-A'), false);

  // 4. Original ID returns -> old lines auto-restore; new ID (with different name) does NOT inherit landing role
  const newDiffName = await mkNode('Landing-New-2', 300, 'Home');
  const bothSnap = { ...fx.snapshot, nodes: [...fx.snapshot.nodes, newDiffName] };
  const rBoth = compile({ snapshot: bothSnap, template: fx.template, policy: pol });
  assert.equal(rBoth.ok, true, JSON.stringify(rBoth.diagnostics));
  assert.deepEqual(rBoth.groups.find(g => g.group === 'AI').finalNames, ['Line-Fixed', 'Line-Group']);
  assert.ok(rBoth.groups.find(g => g.group === 'West').finalNames.includes('Landing-New-2'));
  assert.equal(rBoth.groups.find(g => g.group === 'West').finalNames.includes('Landing-A'), false);
});

test('A03: empty front-only select derives REJECT and recovers automatically; deleted front group and manual REJECT stay blocked', async () => {
  const fx = await synthetic80Fixture();
  const pol = structuredClone(fx.policy);
  pol.workbench.memberships.Proxy.fixed = pol.workbench.memberships.Proxy.fixed.filter(m => m !== 'Entry');
  pol.workbench.globalRule.items[0].values.push('距离下次重置剩余', '套餐到期');
  delete pol.workbench.derived['i1-fixed'];
  delete pol.chains.overrides['i1-fixed'];
  pol.groups.AI.include = ['i1-group'];

  const frontIds = new Set(fx.fronts.map(f => f.id));
  const noFrontsSnap = { ...fx.snapshot, nodes: fx.snapshot.nodes.filter(n => !frontIds.has(n.id)) };
  const rEmpty = compile({ snapshot: noFrontsSnap, template: fx.template, policy: pol });
  assert.equal(rEmpty.ok, true, JSON.stringify(rEmpty.diagnostics));
  assert.deepEqual(rEmpty.config['proxy-groups'].find(g => g.name === 'Entry').proxies, ['REJECT']);
  assert.equal(rEmpty.config.proxies.find(p => p.name === 'Line-Group')['dialer-proxy'], 'Entry');
  assert.equal(rEmpty.groups.find(g => g.group === 'Entry').frontEmptyFallback, true);
  assert.equal(pol.groups.Entry.include.length, 9, 'user front members in Policy remain intact');

  // Fronts return -> derived REJECT disappears automatically
  const rRec = compile({ snapshot: fx.snapshot, template: fx.template, policy: pol });
  assert.equal(rRec.ok, true);
  assert.equal(rRec.config['proxy-groups'].find(g => g.name === 'Entry').proxies.includes('REJECT'), false);
  assert.equal(rRec.config['proxy-groups'].find(g => g.name === 'Entry').proxies.length, 9);

  // Deleted front group MUST still block with E_CHAIN_TARGET
  const deletedGroup = structuredClone(pol);
  deletedGroup.chains.overrides['i1-group'].name = 'Deleted-Entry';
  assert.ok(errCodes(compile({ snapshot: fx.snapshot, template: fx.template, policy: deletedGroup })).includes('E_CHAIN_TARGET'));

  // Collection failure still blocks with E_COLLECTION_READ and preserves last successful snapshot
  let stored = { startedAt: 1000, snapshot: { schemaVersion: 1, kind: 'preview', nodes: [] } };
  await assert.rejects(generate({
    args: { profileId: 'lab', collection: 'lab', templateFile: 'T', policyFile: 'P', snapshotFile: 'S' },
    fileName: 'Out',
    produceArtifact: async ({ type, name }) => {
      if (type === 'file') return JSON.stringify([name === 'T' ? JSON.stringify(fx.template) : JSON.stringify(pol)]);
      throw new Error('FAKE_DOWN');
    },
    store: { read: () => stored, write: v => { stored = v; } },
  }), /E_COLLECTION_READ/);
  assert.equal(stored.startedAt, 1000);
});

test('A04: pruneMissingReference, pruneLine, previewConnectionMigration, and resourceView separate active vs paused cleanly', async () => {
  const fx = await synthetic80Fixture();
  const res = compile(fx);
  const view = resourceView({ policy: fx.policy, template: fx.template, snapshot: fx.snapshot }, res);
  assert.equal(view.lines.find(l => l.id === 'i1-old').paused, true);
  assert.equal(view.lines.find(l => l.id === 'i1-old').active, false);
  assert.equal(view.lines.find(l => l.id === 'i1-fixed').active, true);

  // Prune oldL removes Line-Old & oldL role/AI ref without touching Line-Fixed or Line-Group
  const impact = describePruneReference(fx.policy, fx.oldIds.oldL);
  assert.deepEqual(impact.lines.map(l => l.id), ['i1-old']);
  const pruned = pruneMissingReference(fx.policy, fx.oldIds.oldL);
  assert.equal(pruned.workbench.derived['i1-old'], undefined);
  assert.equal(pruned.chains.overrides['i1-old'], undefined);
  assert.equal(pruned.workbench.nodeRoles[fx.oldIds.oldL], undefined);
  assert.equal(pruned.groups.AI.include.includes('i1-old'), false);
  assert.ok(pruned.workbench.derived['i1-fixed']);
  assert.ok(pruned.workbench.derived['i1-group']);

  // Prune single line removes only that line
  const prunedLine = pruneLine(fx.policy, 'i1-fixed');
  assert.equal(prunedLine.workbench.derived['i1-fixed'], undefined);
  assert.ok(prunedLine.workbench.derived['i1-group']);
  assert.equal(prunedLine.workbench.nodeRoles[fx.exit.id], 'landing');

  // Legacy -> connection-v1 migration is NOT deadlocked by 4 absent historical IDs
  const mig = previewConnectionMigration(fx.policy, fx.snapshot);
  assert.deepEqual(mig.conflicts, []);
  assert.equal(mig.retainedMissing.length, 4);
  assert.equal(mig.policy.workbench.resourceIdentity, 'connection-v1');

  // Rebind old1 -> an existing admitted node succeeds independently even while Proxy -> Entry conflict still exists
  const rebound = rebind(fx.policy, { ...fx.snapshot, nodes: view.nodes }, fx.oldIds.old1, fx.regular[0].id);
  assert.ok(rebound.groups.North.include.includes(fx.regular[0].id));
  assert.equal(rebound.groups.North.include.includes(fx.oldIds.old1), false);
});

test('R1: connection-v1 cross-source mixed records cannot bypass globalRule (name/source/AND/OR/rename/manual-include)', async () => {
  const mkClean = async (rows, globalRule, extraPolicy = {}) => {
    const fx = await synthetic80Fixture();
    fx.policy.workbench.memberships.Proxy.fixed = fx.policy.workbench.memberships.Proxy.fixed.filter(n => n !== 'Entry');
    delete fx.policy.workbench.derived['i1-old'];
    delete fx.policy.chains.overrides['i1-old'];
    delete fx.policy.workbench.nodeRoles[fx.oldIds.oldF];
    delete fx.policy.workbench.nodeRoles[fx.oldIds.oldL];
    delete fx.policy.workbench.memberships.North.order;
    fx.policy.groups.North.include = [];
    fx.policy.workbench.resourceIdentity = 'connection-v1';
    fx.policy.workbench.globalRule = globalRule;
    Object.assign(fx.policy.workbench, extraPolicy.workbench ?? {});
    if (extraPolicy.includeInNorth) fx.policy.groups.North.include.push(...extraPolicy.includeInNorth);
    fx.snapshot.nodes = [...fx.snapshot.nodes, ...rows];
    return fx;
  };

  const bA = await mkNode('Blocked-A', 80, 'Blue');
  const bB = await mkNode('Blocked-B', 80, 'Blue');
  const bC = await mkNode('Blocked-C', 80, 'Green');
  const gB = await mkNode('Good-B', 80, 'Blue');
  const gD = await mkNode('Blocked-D', 80, 'Green');

  // 1+1, 2+1 (forward & reverse), 2+2 across name not-contains, source not-equals, source equals, and AND/OR
  const sets = [
    [bB, bC],
    [bA, bB, bC],
    [bC, bB, bA],
    [bA, bB, bC, gD],
  ];
  const rules = [
    { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['Blocked'] }] },
    { op: 'and', items: [{ field: 'source', op: 'not-equals', values: ['Green'] }] },
    { op: 'and', items: [{ field: 'source', op: 'equals', values: ['Home'] }] },
    {
      op: 'and',
      items: [
        { field: 'source', op: 'equals', values: ['Blue'] },
        { field: 'name', op: 'not-contains', values: ['Blocked'] },
      ],
    },
    {
      op: 'or',
      items: [
        { field: 'source', op: 'equals', values: ['Home'] },
        { field: 'name', op: 'contains', values: ['Good'] },
      ],
    },
  ];
  for (const rule of rules) {
    for (const rows of sets) {
      const fx = await mkClean(rows, rule, { includeInNorth: [bA.id] });
      const res = compile(fx);
      assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
      const names = res.config.proxies.map(p => p.name);
      for (const row of rows) assert.equal(names.includes(row.name), false, `leaked ${row.name}`);
      // Manual include in North must NOT resurrect globally filtered cross-source connection
      const north = res.config['proxy-groups'].find(g => g.name === 'North').proxies;
      for (const row of rows) assert.equal(north.includes(row.name), false);
      assert.equal(res.resources.find(r => r.id === bA.id).reason, 'GLOBAL_FILTER');
      // Preview observation evaluation agrees with compile()
      const pred = conditionPredicate(rule);
      const obs = evaluateObservations(fx.snapshot.nodes, res.resources, fx.policy, pred)
        .filter(o => o.id === bA.id);
      assert.ok(obs.length === rows.length && obs.every(o => o.reason === 'GLOBAL_FILTER'));
    }
  }

  // Partial survival: [Blocked-A, Good-B (Blue)] + [Blocked-C (Green)] under name not-contains: Blocked -> Good-B survives
  const partialFx = await mkClean([bA, gB, bC], {
    op: 'and',
    items: [{ field: 'name', op: 'not-contains', values: ['Blocked'] }],
  });
  const partialRes = compile(partialFx);
  assert.equal(partialRes.ok, true, JSON.stringify(partialRes.diagnostics));
  assert.equal(partialRes.config.proxies.some(p => p.name === 'Good-B'), true);
  assert.equal(partialRes.config.proxies.some(p => p.name === 'Blocked-A' || p.name === 'Blocked-C'), false);

  // Custom rename into a blocked name must still be filtered by globalRule
  const renameFx = await mkClean([bA, gB, bC], {
    op: 'and',
    items: [{ field: 'name', op: 'not-contains', values: ['Blocked'] }],
  }, { workbench: { names: { [bA.id]: 'Blocked-Custom' } } });
  const renameRes = compile(renameFx);
  assert.equal(renameRes.ok, true, JSON.stringify(renameRes.diagnostics));
  assert.equal(renameRes.config.proxies.some(p => p.name === 'Blocked-Custom' || p.name === 'Good-B'), false);
  assert.equal(renameRes.resources.find(r => r.id === bA.id).reason, 'GLOBAL_FILTER');

  // source not-equals: Green excludes Blue+Green merged connection even if Blue alias is named Good-B
  const crossSrcFx = await mkClean([gB, bC], {
    op: 'and',
    items: [{ field: 'source', op: 'not-equals', values: ['Green'] }],
  });
  const crossSrcRes = compile(crossSrcFx);
  assert.equal(crossSrcRes.ok, true, JSON.stringify(crossSrcRes.diagnostics));
  assert.equal(crossSrcRes.config.proxies.some(p => p.name === 'Good-B' || p.name === 'Blocked-C'), false);
  const crossObs = evaluateObservations(crossSrcFx.snapshot.nodes, crossSrcRes.resources, crossSrcFx.policy,
    conditionPredicate(crossSrcFx.policy.workbench.globalRule)).filter(o => o.id === bA.id);
  assert.equal(crossObs.every(o => o.reason === 'GLOBAL_FILTER'), true);
  assert.equal(crossObs.find(o => o.name === 'Good-B').connectionFiltered, true);
});

test('R2: deleted front group always blocks even while landing is missing/filtered/rejected, and paused line names cannot corrupt fixed refs', async () => {
  const baseFx = await synthetic80Fixture();
  baseFx.policy.workbench.memberships.Proxy.fixed = baseFx.policy.workbench.memberships.Proxy.fixed.filter(n => n !== 'Entry');
  delete baseFx.policy.workbench.derived['i1-old'];
  delete baseFx.policy.chains.overrides['i1-old'];
  delete baseFx.policy.workbench.nodeRoles[baseFx.oldIds.oldF];
  delete baseFx.policy.workbench.nodeRoles[baseFx.oldIds.oldL];
  delete baseFx.policy.workbench.memberships.North.order;
  baseFx.policy.groups.North.include = [];

  // Part A: delete Entry while landing is present / missing / globally filtered / upstream rejected / returned
  const removeEntry = policy => {
    const p = structuredClone(policy);
    p.workbench.layout = p.workbench.layout.filter(g => g.name !== 'Entry');
    delete p.groups.Entry;
    delete p.workbench.memberships.Entry;
    p.workbench.groupRoles = [];
    return p;
  };
  const scenarios = [
    ['present', structuredClone(baseFx.snapshot.nodes), baseFx.policy.workbench.globalRule],
    ['missing', baseFx.snapshot.nodes.filter(n => n.id !== baseFx.exit.id), baseFx.policy.workbench.globalRule],
    ['filtered', structuredClone(baseFx.snapshot.nodes), { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['Landing-A'] }] }],
    ['rejected', baseFx.snapshot.nodes.map(n => n.id === baseFx.exit.id ? { ...n, eligibility: { accepted: false } } : n), baseFx.policy.workbench.globalRule],
    ['returned', structuredClone(baseFx.snapshot.nodes), baseFx.policy.workbench.globalRule],
  ];
  for (const [label, nodes, globalRule] of scenarios) {
    const policy = removeEntry(baseFx.policy);
    policy.workbench.globalRule = globalRule;
    const res = compile({ ...baseFx, policy, snapshot: { ...baseFx.snapshot, nodes } });
    assert.equal(res.ok, false, `${label} must block on deleted front group Entry`);
    assert.ok(errCodes(res).includes('E_CHAIN_TARGET'), `${label} expected E_CHAIN_TARGET, got ${JSON.stringify(res.diagnostics)}`);
  }

  // Present-but-empty static front-only select group Entry STILL derives ['REJECT'] (do not break 0.4.5-A/A02 contract)
  const emptyFrontNodes = baseFx.snapshot.nodes.filter(n => !baseFx.fronts.some(f => f.id === n.id));
  const emptyFrontRes = compile({ ...baseFx, snapshot: { ...baseFx.snapshot, nodes: emptyFrontNodes } });
  assert.equal(emptyFrontRes.ok, true, JSON.stringify(emptyFrontRes.diagnostics));
  assert.deepEqual(emptyFrontRes.config['proxy-groups'].find(g => g.name === 'Entry').proxies, ['REJECT']);

  // Part B: paused derived line named after existing group ('North') or builtin ('REJECT') MUST explicitly block
  // AND Proxy.fixed must NEVER lose 'North' or 'REJECT'
  for (const collide of ['North', 'REJECT']) {
    const policy = structuredClone(baseFx.policy);
    if (collide === 'REJECT') policy.workbench.memberships.Proxy.fixed.push('REJECT');
    policy.workbench.derived['i1-fixed'].name = collide;
    const nodesWithoutFixed = baseFx.snapshot.nodes.filter(n => n.id !== baseFx.fronts[0].id);
    const res = compile({ ...baseFx, policy, snapshot: { ...baseFx.snapshot, nodes: nodesWithoutFixed } });
    assert.equal(res.ok, false, `paused collision with ${collide} must block`);
    assert.ok(errCodes(res).includes('E_DUPLICATE_OR_INVALID_NAME'), JSON.stringify(res.diagnostics));
    const proxyMembers = res.groups.find(g => g.group === 'Proxy').finalNames;
    assert.ok(proxyMembers.includes(collide), `Proxy.fixed must NOT lose ${collide}: ${JSON.stringify(proxyMembers)}`);
  }
});

test('R3: template migration unbound + pruneLine/pruneMissingReference clear E_CHAIN_REBIND_REQUIRED while preserving other unbound & physical protections', async () => {
  const fx = await synthetic80Fixture();
  fx.policy.workbench.memberships.Proxy.fixed = fx.policy.workbench.memberships.Proxy.fixed.filter(n => n !== 'Entry');

  // Real template migration path (reconcileTemplatePolicy) removes a template-backed front group -> sets workbench.unbound
  const templateWithEntry = {
    ...fx.template,
    'proxy-groups': [...fx.template['proxy-groups'], { name: 'West', type: 'select' }, { name: 'Entry', type: 'select' }],
  };
  const policyBacked = structuredClone(fx.policy);
  policyBacked.workbench.layout = policyBacked.workbench.layout.map(g =>
    ['West', 'Entry'].includes(g.name) ? { base: g.name, name: g.name } : g);
  policyBacked.workbench.templateId = await digestIdentity(templateWithEntry);
  const templateWithoutEntry = {
    ...fx.template,
    'proxy-groups': [...fx.template['proxy-groups'], { name: 'West', type: 'select' }],
  };
  const migrated = reconcileTemplatePolicy(policyBacked, templateWithEntry, templateWithoutEntry, {});
  migrated.policy.workbench.templateId = await digestIdentity(templateWithoutEntry);
  assert.equal(migrated.policy.workbench.unbound?.['i1-group'], 'Entry');
  assert.equal(migrated.policy.chains.overrides['i1-group'], undefined);
  const blockedRes = compile({ ...fx, template: templateWithoutEntry, policy: migrated.policy });
  assert.equal(blockedRes.ok, false);
  assert.ok(errCodes(blockedRes).includes('E_CHAIN_REBIND_REQUIRED'));

  // Add a second unrelated unbound entry to verify pruning i1-group does NOT clobber unrelated unbound records
  const withTwoUnbound = structuredClone(migrated.policy);
  withTwoUnbound.workbench.unbound['i1-old'] = 'Former-Entry';
  delete withTwoUnbound.chains.overrides['i1-old'];

  // 1) pruneLine('i1-group') removes i1-group and its unbound, leaving i1-old untouched
  const afterPruneGroup = pruneLine(withTwoUnbound, 'i1-group');
  assert.equal(afterPruneGroup.workbench.derived['i1-group'], undefined);
  assert.equal(afterPruneGroup.workbench.unbound?.['i1-group'], undefined);
  assert.equal(afterPruneGroup.workbench.unbound?.['i1-old'], 'Former-Entry');
  assert.ok(parsePolicy(JSON.stringify(afterPruneGroup)));

  // 2) pruneLine('i1-old') removes the last unbound and clears E_CHAIN_REBIND_REQUIRED completely
  const afterPruneOld = pruneLine(afterPruneGroup, 'i1-old');
  assert.equal(afterPruneOld.workbench.derived['i1-old'], undefined);
  assert.equal(afterPruneOld.workbench.unbound, undefined);
  assert.ok(parsePolicy(JSON.stringify(afterPruneOld)));
  const cleanAfterLines = compile({ ...fx, template: templateWithoutEntry, policy: afterPruneOld });
  assert.equal(errCodes(cleanAfterLines).includes('E_CHAIN_REBIND_REQUIRED'), false);
  assert.equal(cleanAfterLines.ok, true, JSON.stringify(cleanAfterLines.diagnostics));

  // 3) pruneMissingReference(oldL) clears dependent i1-old AND its workbench.unbound['i1-old']
  const impact = describePruneReference(withTwoUnbound, fx.oldIds.oldL);
  assert.equal(impact.hasUnbound, true);
  const afterPruneRef = pruneMissingReference(withTwoUnbound, fx.oldIds.oldL);
  assert.equal(afterPruneRef.workbench.derived['i1-old'], undefined);
  assert.equal(afterPruneRef.workbench.unbound?.['i1-old'], undefined);
  assert.equal(afterPruneRef.workbench.unbound?.['i1-group'], 'Entry');
  assert.ok(parsePolicy(JSON.stringify(afterPruneRef)));

  // 4) Safety: pruneLine rejects physical node IDs and rejects deleting a line targeted by another override
  assert.throws(() => pruneLine(fx.policy, fx.exit.id), /E_REBIND_REFERENCE/);
  const targeted = structuredClone(fx.policy);
  targeted.chains.overrides[fx.regular[0].id] = { kind: 'node', id: 'i1-fixed' };
  assert.throws(() => pruneLine(targeted, 'i1-fixed'), /E_REBIND_CONFLICT/);

  // 5) Safety: pruneMissingReference NEVER strips an active physical node's direct front override
  const directFront = structuredClone(fx.policy);
  directFront.chains.overrides[fx.regular[0].id] = { kind: 'node', id: fx.oldIds.oldF };
  const afterPruneDirect = pruneMissingReference(directFront, fx.oldIds.oldF);
  assert.deepEqual(afterPruneDirect.chains.overrides[fx.regular[0].id], { kind: 'node', id: fx.oldIds.oldF });
});

test('R5: connection-v1 custom effective name restores current-name global filtering without weakening safety boundaries', async () => {
  const mkPair = async (nodes, { globalRule, names = {}, resourceIdentity = 'connection-v1', nodeRoles = {}, include = [] } = {}) => {
    const template = {
      mode: 'rule',
      'proxy-groups': ['Proxy', 'North', 'Empty', 'AI'].map(name => ({ name, type: 'select' })),
      rules: ['DOMAIN,ai.example.invalid,AI', 'MATCH,Proxy'],
    };
    const policy = {
      schemaVersion: 2, identityVersion, profileId: 'lab', revision: 3,
      groups: { North: group(include) },
      workbench: {
        contract: 'explicit-members-v1',
        templateId: await digestIdentity(template),
        layout: [...template['proxy-groups'].map(({ name }) => ({ base: name, name }))],
        memberships: {
          North: { rule: { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Original', 'Custom', 'Other'] }] } },
        },
        globalRule,
        nodeRoles,
        groupRoles: [],
        derived: {},
        ...(resourceIdentity ? { resourceIdentity } : {}),
        ...(Object.keys(names).length ? { names } : {}),
      },
      chains: { overrides: {} },
    };
    const snapshot = {
      schemaVersion: 1, kind: 'production', identityVersion, profileId: 'lab',
      admission: 'upstream', completeness: 'complete', nodes,
    };
    return { template, policy, snapshot };
  };

  const origA = await mkNode('Original-A', 500, 'Blue');
  const west1 = await mkNode('West-1', 1, 'Blue');
  const keepRule = { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Custom', 'West-'] }] };

  // 1) Core R5 case (forward & reverse input order): Original-A renamed to Custom-A -> North=['Custom-A']
  for (const order of [[origA, west1], [west1, origA]]) {
    const res = compile(await mkPair(order, { globalRule: keepRule, names: { [origA.id]: 'Custom-A' } }));
    assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
    assert.deepEqual(res.config['proxy-groups'].find(g => g.name === 'North').proxies, ['Custom-A']);
    const obsA = res.observations.find(o => o.name === 'Original-A');
    assert.equal(obsA.reason, undefined);
    assert.equal(obsA.customName, 'Custom-A');
    assert.equal(obsA.currentName, 'Custom-A');
  }

  // 2) Removing/undoing custom rename -> Original-A excluded -> North=['REJECT']
  const unrenamed = compile(await mkPair([origA, west1], { globalRule: keepRule }));
  assert.equal(unrenamed.ok, true, JSON.stringify(unrenamed.diagnostics));
  assert.deepEqual(unrenamed.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);
  assert.equal(unrenamed.observations.find(o => o.name === 'Original-A').reason, 'GLOBAL_FILTER');

  // 3) Reverse rename & NOT "raw OR custom":
  // (a) renaming Original-A -> Blocked-Custom under not-contains Blocked MUST exclude (even with manual include!)
  const revRes = compile(await mkPair([origA, west1], {
    globalRule: { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['Blocked'] }] },
    names: { [origA.id]: 'Blocked-Custom' },
    include: [origA.id],
  }));
  assert.equal(revRes.ok, true, JSON.stringify(revRes.diagnostics));
  assert.deepEqual(revRes.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);
  assert.equal(revRes.observations.find(o => o.name === 'Original-A').reason, 'GLOBAL_FILTER');
  assert.equal(revRes.observations.find(o => o.name === 'Original-A').customNameFiltered, true);

  // (b) renaming Original-A -> Custom-A under contains Original MUST exclude (NOT raw OR custom!)
  const notRawOrCustom = compile(await mkPair([origA, west1], {
    globalRule: { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Original', 'West-'] }] },
    names: { [origA.id]: 'Custom-A' },
  }));
  assert.equal(notRawOrCustom.ok, true, JSON.stringify(notRawOrCustom.diagnostics));
  assert.deepEqual(notRawOrCustom.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);
  assert.equal(notRawOrCustom.observations.find(o => o.name === 'Original-A').customNameFiltered, true);

  // 4) Safety boundaries: custom rename CANNOT bypass upstream rejection, source restrictions, unknown source, or role restrictions
  const rejectedA = await mkNode('Original-A', 500, 'Blue', { eligibility: { accepted: false } });
  const rejRes = compile(await mkPair([rejectedA, west1], { globalRule: keepRule, names: { [rejectedA.id]: 'Custom-A' } }));
  assert.equal(rejRes.ok, true, JSON.stringify(rejRes.diagnostics));
  assert.deepEqual(rejRes.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);
  assert.equal(rejRes.observations.find(o => o.name === 'Original-A').reason, 'UPSTREAM_REJECTED');

  const greenAlias = await mkNode('Other-B', 500, 'Green');
  const srcBlocked = compile(await mkPair([origA, greenAlias, west1], {
    globalRule: { op: 'and', items: [{ field: 'source', op: 'not-equals', values: ['Green'] }, { field: 'name', op: 'contains', values: ['Custom', 'West-'] }] },
    names: { [origA.id]: 'Custom-A' },
  }));
  assert.equal(srcBlocked.ok, true, JSON.stringify(srcBlocked.diagnostics));
  assert.deepEqual(srcBlocked.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);

  const unknownSourceA = await mkNode('Original-A', 500, 'Blue', { sourceId: undefined });
  const unknownBlocked = compile(await mkPair([origA, unknownSourceA, west1], {
    globalRule: { op: 'and', items: [{ field: 'source', op: 'not-equals', values: ['Green'] }] },
    names: { [origA.id]: 'Custom-A' },
  }));
  assert.equal(unknownBlocked.ok, true, JSON.stringify(unknownBlocked.diagnostics));
  assert.deepEqual(unknownBlocked.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);

  const landingBlocked = compile(await mkPair([origA, west1], {
    globalRule: keepRule,
    names: { [origA.id]: 'Custom-A' },
    nodeRoles: { [origA.id]: 'landing' },
  }));
  assert.equal(landingBlocked.ok, true, JSON.stringify(landingBlocked.diagnostics));
  assert.deepEqual(landingBlocked.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);

  // 5) Same raw name on a DIFFERENT physical ID must NEVER inherit Custom-A
  const newSameName = await mkNode('Original-A', 599, 'Blue');
  const newIdRes = compile(await mkPair([newSameName, west1], { globalRule: keepRule, names: { [origA.id]: 'Custom-A' } }));
  assert.equal(newIdRes.ok, true, JSON.stringify(newIdRes.diagnostics));
  assert.deepEqual(newIdRes.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);

  // 6) Same-source equivalent duplicates + custom rename in BOTH connection-v1 and legacy modes
  const dupBlue1 = await mkNode('剩余流量：1 GB', 500, 'Blue');
  const dupBlue2 = await mkNode('德国示例-01', 500, 'Blue');
  for (const mode of ['connection-v1', undefined]) {
    const dupRenamed = compile(await mkPair([dupBlue1, dupBlue2, west1], {
      resourceIdentity: mode,
      globalRule: keepRule,
      names: { [dupBlue1.id]: 'Custom-A' },
    }));
    assert.equal(dupRenamed.ok, true, JSON.stringify(dupRenamed.diagnostics));
    assert.deepEqual(dupRenamed.config['proxy-groups'].find(g => g.name === 'North').proxies, ['Custom-A']);
    // Without custom rename, per-record raw filter keeps 德国示例-01 when excluding 剩余流量
    const dupUnrenamed = compile(await mkPair([dupBlue1, dupBlue2, west1], {
      resourceIdentity: mode,
      globalRule: { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['剩余流量'] }] },
    }));
    assert.equal(dupUnrenamed.ok, true, JSON.stringify(dupUnrenamed.diagnostics));
    assert.equal(dupUnrenamed.config.proxies.some(p => p.name === '德国示例-01'), true);
    assert.equal(dupUnrenamed.config.proxies.some(p => p.name.includes('剩余流量')), false);
  }

  // 7) source-v1 keeps per-source independent custom rename semantics
  const sv1Res = compile(await mkPair([origA, west1], {
    resourceIdentity: 'source-v1',
    globalRule: keepRule,
    names: { [origA.resourceId]: 'Custom-A' },
  }));
  assert.equal(sv1Res.ok, true, JSON.stringify(sv1Res.diagnostics));
  assert.deepEqual(sv1Res.config['proxy-groups'].find(g => g.name === 'North').proxies, ['Custom-A']);
  assert.equal(sv1Res.observations.find(o => o.name === 'Original-A').reason, undefined);
});

test('R6: cross-source positive/nested/negative/unknown/rejected observation preview matches compile() and output', async () => {
  const mkSuite = async (nodes, globalRule, resourceIdentity = 'connection-v1') => {
    const template = {
      mode: 'rule',
      'proxy-groups': ['Proxy', 'North', 'Empty', 'AI'].map(name => ({ name, type: 'select' })),
      rules: ['DOMAIN,ai.example.invalid,AI', 'MATCH,Proxy'],
    };
    const policy = {
      schemaVersion: 2, identityVersion, profileId: 'lab', revision: 3,
      groups: { North: group() },
      workbench: {
        contract: 'explicit-members-v1',
        templateId: await digestIdentity(template),
        layout: [...template['proxy-groups'].map(({ name }) => ({ base: name, name }))],
        memberships: {
          North: { rule: { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Original', 'Custom', 'Other'] }] } },
        },
        globalRule,
        nodeRoles: {},
        groupRoles: [],
        derived: {},
        ...(resourceIdentity ? { resourceIdentity } : {}),
      },
      chains: { overrides: {} },
    };
    const snapshot = {
      schemaVersion: 1, kind: 'production', identityVersion, profileId: 'lab',
      admission: 'upstream', completeness: 'complete', nodes,
    };
    return { template, policy, snapshot };
  };

  const origA = await mkNode('Original-A', 500, 'Blue');
  const otherB = await mkNode('Other-B', 500, 'Green');
  const west1 = await mkNode('West-1', 1, 'Blue');

  // 1) R6 Case 1: source equals Blue AND source equals Green (forward & reverse order)
  const bothSources = {
    op: 'and',
    items: [
      { field: 'source', op: 'equals', values: ['Blue'] },
      { field: 'source', op: 'equals', values: ['Green'] },
    ],
  };
  for (const order of [[origA, otherB, west1], [otherB, origA, west1]]) {
    const res = compile(await mkSuite(order, bothSources));
    assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
    assert.deepEqual(res.config['proxy-groups'].find(g => g.name === 'North').proxies, ['Original-A']);
    const keptObs = res.observations.filter(o => !o.reason);
    assert.equal(keptObs.length, 2);
    assert.equal(keptObs.every(o => o.mergedSourceMatch === true && o.representativeName === 'Original-A'), true);
    assert.equal(res.observations.find(o => o.name === 'West-1').reason, 'GLOBAL_FILTER');
  }

  // 2) R6 Case 2: source equals Green AND name contains Original (forward & reverse order)
  const greenAndOrig = {
    op: 'and',
    items: [
      { field: 'source', op: 'equals', values: ['Green'] },
      { field: 'name', op: 'contains', values: ['Original'] },
    ],
  };
  for (const order of [[origA, otherB, west1], [otherB, origA, west1]]) {
    const res = compile(await mkSuite(order, greenAndOrig));
    assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
    assert.deepEqual(res.config['proxy-groups'].find(g => g.name === 'North').proxies, ['Original-A']);
    const keptObs = res.observations.filter(o => !o.reason);
    assert.equal(keptObs.length, 1);
    assert.equal(keptObs[0].name, 'Original-A');
    assert.equal(keptObs[0].sourceId, 'Blue');
    assert.equal(keptObs[0].mergedSourceMatch, true);
    assert.equal(res.observations.find(o => o.name === 'Other-B').reason, 'GLOBAL_FILTER');
  }

  // 3) Nested OR/AND: (source=Blue AND source=Green) OR (name contains West-)
  const nestedRule = {
    op: 'or',
    items: [bothSources, { field: 'name', op: 'contains', values: ['West-'] }],
  };
  const nestedRes = compile(await mkSuite([origA, otherB, west1], nestedRule));
  assert.equal(nestedRes.ok, true, JSON.stringify(nestedRes.diagnostics));
  assert.deepEqual(nestedRes.config['proxy-groups'].find(g => g.name === 'North').proxies, ['Original-A']);
  assert.equal(nestedRes.observations.filter(o => !o.reason).length, 3);
  assert.equal(nestedRes.observations.find(o => o.name === 'West-1').mergedSourceMatch, undefined);
  assert.equal(nestedRes.observations.find(o => o.name === 'Original-A').mergedSourceMatch, true);

  // 4) Same-source upstream rejection in Green must prevent Green from satisfying source equals Green
  const rejGreen = await mkNode('Other-B', 500, 'Green', { eligibility: { accepted: false } });
  const peerGreen = await mkNode('Peer-Green', 500, 'Green', { eligibility: { accepted: true } });
  const keepBlue = await mkNode('Keep-BG', 501, 'Blue');
  const keepGreen = await mkNode('Keep-BG-G', 501, 'Green');
  const rejSrcRes = compile(await mkSuite([origA, rejGreen, peerGreen, keepBlue, keepGreen, west1], bothSources));
  assert.equal(rejSrcRes.ok, true, JSON.stringify(rejSrcRes.diagnostics));
  assert.deepEqual(rejSrcRes.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);
  assert.equal(rejSrcRes.observations.find(o => o.name === 'Original-A').reason, 'GLOBAL_FILTER');
  assert.equal(rejSrcRes.observations.find(o => o.name === 'Peer-Green').reason, 'UPSTREAM_REJECTED');
  assert.equal(rejSrcRes.observations.filter(o => !o.reason).length, 2); // Keep-BG + Keep-BG-G only

  // 5) Unknown source provenance + negative source rule blocks BOTH compile() and preview
  const unkA = await mkNode('Other-Unknown', 500, 'Blue', { sourceId: undefined });
  const negRule = { op: 'and', items: [{ field: 'source', op: 'not-equals', values: ['Green'] }] };
  const unkRes = compile(await mkSuite([origA, unkA, west1], negRule));
  assert.equal(unkRes.ok, true, JSON.stringify(unkRes.diagnostics));
  assert.deepEqual(unkRes.config['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT']);
  const origObs = unkRes.observations.find(o => o.name === 'Original-A');
  assert.equal(origObs.reason, 'GLOBAL_FILTER');
  assert.equal(origObs.connectionFiltered, true);

  // 6) source-v1 does NOT merge sources across Blue and Green (0 nodes pass Blue AND Green -> E_NO_ACCEPTED_NODES)
  const sv1Res = compile(await mkSuite([origA, otherB, west1], bothSources, 'source-v1'));
  assert.equal(sv1Res.ok, false);
  assert.ok(errCodes(sv1Res).includes('E_NO_ACCEPTED_NODES'));
  assert.equal(sv1Res.observations.filter(o => !o.reason).length, 0);
});
