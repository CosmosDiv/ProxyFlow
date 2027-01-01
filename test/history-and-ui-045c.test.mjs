import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory, HISTORY_LIMIT, pushHistory, restoreToStep, undoLast } from '../src/editor/history.mjs';
import { filterTree, hasIncompleteTree, openFilter, toggleAdvancedFilter } from '../src/editor/filter.mjs';
import { categorizeDiagnostics, diagnosticHTML, userFailure } from '../src/editor/feedback.mjs';
import { UI_TERMS } from '../src/editor/terms.mjs';
import { emptySnapshot, evaluate, freshPolicy, parseNodeObjects } from '../src/editor/project.mjs';
import { writeConfig } from '../src/data.mjs';
import { withNativePaths } from '../src/resources.mjs';
import { addNodeSource, planTemplateImport } from '../src/editor/standard-import.mjs';
import { backupForSave, restoreProject } from '../src/editor/persistence.mjs';

function makeProject(rev = 1, nodeName = 'Node-A', extraRole = 'normal') {
  const policy = freshPolicy('hist-test');
  policy.revision = rev;
  policy.workbench.nodeRoles = { 'n1-aaa': extraRole };
  const snapshot = {
    ...emptySnapshot(policy),
    capturedAt: `2026-12-16T00:00:0${rev % 10}.000Z`,
    nodes: [{ id: 'n1-aaa', name: nodeName, protocol: 'socks5', eligibility: { accepted: true }, attributes: {} }],
  };
  return { policy, snapshot, template: { mode: 'rule', 'proxy-groups': [], rules: ['MATCH,REJECT'] }, baseText: 'mode: rule\n', sources: {} };
}

test('CORE-10: 30-step session history enforces limit, updates earliest baseline, skips no-ops, and never resurrects stale snapshots', () => {
  const initial = makeProject(1, 'Initial-Node', 'normal');
  const store = createHistory(initial, '初始基线');
  let current = initial;

  // No-op edit (identical authoring state, even if snapshot differs) should not record a history step
  const snapshotOnlyUpdate = { ...current, snapshot: makeProject(1, 'Refreshed-Node', 'normal').snapshot };
  assert.equal(pushHistory(store, current, snapshotOnlyUpdate, { title: '刷新节点' }), false);
  assert.equal(store.entries.length, 0);

  // Push 35 effective edits
  for (let i = 1; i <= 35; i++) {
    const next = structuredClone(current);
    next.policy.workbench.names = { 'n1-aaa': `Step-${i}` };
    const recorded = pushHistory(store, current, next, { title: `重命名 #${i}`, target: `Step-${i}` });
    assert.equal(recorded, true);
    current = next;
  }

  assert.equal(store.entries.length, HISTORY_LIMIT);
  assert.equal(store.dropped, 5);
  // Earliest retained baseline must equal the post-state of the 5th evicted edit (Step-5), NOT Initial-Node
  assert.equal(store.baseline.policy.workbench.names['n1-aaa'], 'Step-5');

  // Simulate refreshing nodes to a newer snapshot BEFORE rolling back
  const refreshedSnapshot = makeProject(9, 'Brand-New-Snapshot-Node', 'normal').snapshot;
  current = { ...current, snapshot: refreshedSnapshot };

  // Quick undo steps back from Step-35 to Step-34 while keeping refreshedSnapshot!
  const undone = undoLast(store, current);
  assert.ok(undone);
  assert.equal(undone.project.policy.workbench.names['n1-aaa'], 'Step-34');
  assert.equal(undone.project.snapshot, refreshedSnapshot);
  assert.equal(store.entries.length, 29);

  // Jump back to index 9 (which corresponds to Step-15 since 5 were dropped -> entry[0] is Step-6, entry[9] is Step-15)
  const jumped = restoreToStep(store, undone.project, 9);
  assert.ok(jumped);
  assert.equal(jumped.revertedCount, 19);
  assert.equal(jumped.project.policy.workbench.names['n1-aaa'], 'Step-15');
  assert.equal(jumped.project.snapshot, refreshedSnapshot);
  assert.equal(store.entries.length, 10);

  // Jump back to earliest retained baseline (-1 -> Step-5)
  const toBase = restoreToStep(store, jumped.project, -1);
  assert.ok(toBase);
  assert.equal(toBase.revertedCount, 10);
  assert.equal(toBase.project.policy.workbench.names['n1-aaa'], 'Step-5');
  assert.equal(toBase.project.snapshot, refreshedSnapshot);
  assert.equal(store.entries.length, 0);
});

test('UX-03: unified filter toggles losslessly between basic chips and advanced condition tree without dropping complex rules', () => {
  // Basic -> Advanced -> Basic roundtrip
  const basicRule = {
    op: 'and',
    items: [
      { field: 'source', op: 'equals', values: ['Alpha', 'Beta'] },
      { field: 'name', op: 'contains', values: ['HK', 'SG'] },
      { field: 'name', op: 'not-regex', values: ['^Expire\\s+'] },
    ],
  };
  const draft = openFilter(basicRule, null, false, null);
  assert.equal(draft.tree, undefined);
  assert.deepEqual(draft.sources, ['Alpha', 'Beta']);
  assert.equal(draft.excludeMode, 'regex');
  toggleAdvancedFilter(draft);
  assert.equal(draft.advanced, true);
  assert.deepEqual(filterTree(draft), basicRule);
  toggleAdvancedFilter(draft);
  assert.equal(draft.advanced, false);
  assert.equal(draft.tree, undefined);
  assert.deepEqual(filterTree(draft), basicRule);

  // Complex OR rule stays preserved on collapse
  const complexRule = {
    op: 'or',
    items: [
      { field: 'name', op: 'equals', values: ['Exact Node'] },
      { field: 'source', op: 'not-equals', values: ['Blocked'] },
    ],
  };
  const cDraft = openFilter(complexRule, 'Pool', false, null);
  toggleAdvancedFilter(cDraft);
  assert.equal(cDraft.advanced, true);
  assert.deepEqual(filterTree(cDraft), complexRule);
  toggleAdvancedFilter(cDraft);
  assert.equal(cDraft.advanced, false);
  assert.deepEqual(cDraft.tree, complexRule);
  assert.deepEqual(filterTree(cDraft), complexRule);

  // Incomplete leaves and empty nested groups detected
  assert.equal(hasIncompleteTree({ op: 'and', items: [{ field: 'name', op: 'contains', values: [] }] }), true);
  assert.equal(hasIncompleteTree({ op: 'and', items: [{ op: 'or', items: [] }] }), true);
  assert.equal(hasIncompleteTree({ op: 'and', items: [] }), false);
});

test('UX-09: diagnostics categorize blocking errors, actionable warnings, empty-group infos, and quiet preserved technical notes', () => {
  const diags = [
    { code: 'E_EMPTY_GROUP', path: 'groups.Front', severity: 'error' },
    { code: 'W_DEFAULT_SELECTED_MISSING', path: 'proxy-groups.Proxy', detail: 'Old', severity: 'warning' },
    { code: 'I_EMPTY_GROUP_REJECT_FALLBACK', path: 'groups.Auto', detail: 'Auto', severity: 'info' },
    { code: 'W_DNS_SELECTOR_UNVERIFIED', path: 'dns.nameserver[0]', detail: 'eth0', severity: 'warning' },
    { code: 'W_STANDARD_PROTECTED_GLOBAL', path: 'proxy-groups.GLOBAL', severity: 'warning' },
  ];
  const cats = categorizeDiagnostics(diags);
  assert.equal(cats.errors.length, 1);
  assert.equal(cats.warnings.length, 1);
  assert.equal(cats.infos.length, 1);
  assert.equal(cats.notes.length, 2);
  assert.equal(cats.visible.length, 3);
  const html = diagnosticHTML(cats.infos);
  assert.match(html, /REJECT/);
  assert.match(html, /data-severity="info"/);
});

test('C-REV-01: offline source add/replace/delete stay outside edit history and keep sources, snapshot, and backup restore strictly aligned', async () => {
  const makeProxy = (name, port) => ({
    name, type: 'ss', server: '192.0.2.77', port, cipher: 'aes-128-gcm', password: 'synthetic-password',
  });
  const rawTemplate = {
    mode: 'rule',
    'proxy-groups': [{ name: 'Main', type: 'select', proxies: ['REJECT'] }],
    rules: ['MATCH,Main'],
  };
  const basePolicy = freshPolicy('crev01-unit');
  let project = { policy: basePolicy, snapshot: emptySnapshot(basePolicy), template: null, baseText: '', sources: {} };
  project = (await planTemplateImport(project, rawTemplate, { label: 'base.yaml', text: writeConfig(rawTemplate) })).next;

  // 1. Offline source first import must NOT create an edit history step
  const store = createHistory(project, '模板基线');
  const afterSrcA = await addNodeSource(project, 'Source-A', await parseNodeObjects([makeProxy('HK-A1', 1001)], 'Source-A'));
  assert.equal(pushHistory(store, project, afterSrcA, { title: '载入节点来源' }), false);
  assert.equal(store.entries.length, 0);
  project = afterSrcA;

  // 2. Authoring edit #1 before resource replacement
  const nodeA1Id = project.snapshot.nodes[0].id;
  const edit1 = structuredClone(project);
  edit1.policy.workbench.names = { [nodeA1Id]: 'HK-Renamed-1' };
  assert.equal(pushHistory(store, project, edit1, { title: '重命名 #1' }), true);
  project = edit1;

  // 3. Same-name source replacement (Source-A now has HK-A1 on new port + HK-A2) must NOT push history
  const replaced = await addNodeSource(
    project,
    'Source-A',
    await parseNodeObjects([makeProxy('HK-A1', 1001), makeProxy('HK-A2', 1002)], 'Source-A'),
  );
  assert.equal(pushHistory(store, project, replaced, { title: '替换来源' }), false);
  assert.equal(store.entries.length, 1);
  project = replaced;

  // 4. Authoring edit #2 after resource replacement
  const edit2 = structuredClone(project);
  edit2.policy.workbench.globalRule = { op: 'and', items: [{ field: 'name', op: 'contains', values: ['HK'] }] };
  assert.equal(pushHistory(store, project, edit2, { title: '全局筛选' }), true);
  project = edit2;

  // 5. Add Source-B and then delete Source-B (neither enters history)
  const withB = await addNodeSource(project, 'Source-B', await parseNodeObjects([makeProxy('SG-B1', 2001)], 'Source-B'));
  assert.equal(pushHistory(store, project, withB, { title: '新增 Source-B' }), false);
  const sourcesWithoutB = { ...withB.sources };
  delete sourcesWithoutB['Source-B'];
  const deletedB = {
    ...withB,
    sources: sourcesWithoutB,
    snapshot: {
      ...withB.snapshot,
      capturedAt: new Date().toISOString(),
      nodes: await withNativePaths(withB.snapshot.nodes.filter(n => n.sourceId !== 'Source-B')),
    },
  };
  assert.equal(pushHistory(store, withB, deletedB, { title: '删除 Source-B' }), false);
  assert.equal(store.entries.length, 2);
  project = deletedB;

  // 6. Quick undo reverts edit #2 while preserving latest Source-A (HK-A1 + HK-A2) and keeping Source-B deleted
  const afterUndo = undoLast(store, project);
  assert.ok(afterUndo);
  assert.equal(afterUndo.project.policy.workbench.globalRule, undefined);
  assert.equal(afterUndo.project.policy.workbench.names[nodeA1Id], 'HK-Renamed-1');
  assert.deepEqual(Object.keys(afterUndo.project.sources), ['Source-A']);
  assert.deepEqual(afterUndo.project.snapshot.nodes.map(n => n.name), ['HK-A1', 'HK-A2']);

  // 7. Jump rollback to baseline (-1) reverts edit #1 while STILL keeping latest Source-A & Source-B deletion
  const afterBaseline = restoreToStep(store, afterUndo.project, -1);
  assert.ok(afterBaseline);
  assert.deepEqual(afterBaseline.project.policy.workbench.names, undefined);
  assert.deepEqual(Object.keys(afterBaseline.project.sources), ['Source-A']);
  assert.deepEqual(afterBaseline.project.snapshot.nodes.map(n => n.name), ['HK-A1', 'HK-A2']);

  // 8. Export backup & restoreProject() MUST produce identical nodes and compiled YAML
  const backupJson = await backupForSave(afterBaseline.project);
  const { project: restored, draft } = await restoreProject(backupJson);
  assert.equal(draft, false);
  assert.deepEqual(
    restored.snapshot.nodes.map(n => [n.sourceId, n.name, n.id]),
    afterBaseline.project.snapshot.nodes.map(n => [n.sourceId, n.name, n.id]),
  );
  assert.equal(evaluate(restored).yaml, evaluate(afterBaseline.project).yaml);

  // 9. importBaseline stays synchronized with latest sources/snapshot across undo
  const withBaseline = {
    ...afterBaseline.project,
    importBaseline: {
      policy: afterBaseline.project.policy,
      template: afterBaseline.project.template,
      baseText: afterBaseline.project.baseText,
      sources: afterBaseline.project.sources,
      snapshot: afterBaseline.project.snapshot,
      templateLabel: 'base.yaml',
    },
  };
  const bStore = createHistory(withBaseline, '导入基线');
  const bEdit = structuredClone(withBaseline);
  bEdit.policy.workbench.names = { [nodeA1Id]: 'Temp-Name' };
  assert.equal(pushHistory(bStore, withBaseline, bEdit, { title: '临时改名' }), true);
  const bWithC = await addNodeSource(bEdit, 'Source-C', await parseNodeObjects([makeProxy('JP-C1', 3001)], 'Source-C'));
  const bUndone = undoLast(bStore, bWithC).project;
  assert.deepEqual(Object.keys(bUndone.sources), ['Source-A', 'Source-C']);
  assert.deepEqual(Object.keys(bUndone.importBaseline.sources), ['Source-A', 'Source-C']);
  assert.equal(bUndone.importBaseline.snapshot, bWithC.snapshot);
});

test('0.4.5-D: refresh-nodes failure copy is context-aware, never leaks upstream text, and keeps formal generate distinct', () => {
  const refreshErr = Object.assign(new Error('E_COLLECTION_READ'), { operation: 'refresh-nodes' });
  const refreshHtml = diagnosticHTML([userFailure(refreshErr)]);
  assert.match(refreshHtml, /无法获取订阅节点/);
  assert.match(refreshHtml, /请在 Sub-Store 中检查组合订阅及其来源，或稍后重试/);
  assert.match(refreshHtml, /已保留当前节点和未保存的修改/);
  assert.match(refreshHtml, /E_COLLECTION_READ/);

  const generateHtml = diagnosticHTML([userFailure(new Error('E_COLLECTION_READ'))]);
  assert.match(generateHtml, /Sub-Store 无法读取组合订阅/);
  assert.match(generateHtml, /请逐个预览订阅来源，确认链接有效且服务器可以访问，再重试/);
  assert.doesNotMatch(generateHtml, /已保留当前节点|刷新/);

  assert.equal(UI_TERMS.nodeRefresh.help, '按照 Sub-Store 的缓存设置获取节点，可能使用已有缓存。');
});
