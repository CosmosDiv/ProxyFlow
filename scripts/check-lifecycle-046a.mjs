import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { digestIdentity, identityVersion, stableNodeId } from '../src/identity.mjs';
import { sourceResourceId } from '../src/resources.mjs';

if (!process.env.PW_CHROME) throw new Error('Set PW_CHROME to the verified Chromium/Chrome binary.');

const editorUrl = pathToFileURL(resolve('dist/editor.html')).href;
const work = await mkdtemp(join(tmpdir(), 'proxy-workflow-046a-browser-'));

async function buildSynthetic80Draft() {
  const mk = async (name, n, source = 'Blue') => {
    const proxy = { name, type: 'socks5', server: '192.0.2.7', port: 4000 + n };
    const id = await stableNodeId(proxy);
    const resourceId = await sourceResourceId(id, source);
    return { id, resourceId, name, protocol: 'socks5', sourceId: source, attributes: {}, eligibility: { accepted: true } };
  };
  const exit = await mk('Landing-A', 0, 'Home');
  const fronts = await Promise.all(Array.from({ length: 9 }, (_, i) => mk('West-' + (i + 1), 1 + i, 'Blue')));
  const regular = await Promise.all(Array.from({ length: 66 }, (_, i) => mk((i < 11 ? 'North-' : 'Other-') + (i + 1), 10 + i, 'Blue')));
  const aliases = await Promise.all(['剩余流量：1 GB', '距离下次重置剩余：2 天', '套餐到期：2099-01-01', '德国示例-01'].map(name => mk(name, 76, 'Green')));
  const nodes = [exit, ...fronts, ...regular, ...aliases];
  const [oldF, oldL, old1, old2] = await Promise.all([mk('F', 91), mk('L', 92), mk('M', 93), mk('N', 94)].map(p => p.then(n => n.id)));
  const template = {
    mode: 'rule',
    'proxy-groups': ['Proxy', 'North', 'Empty', 'AI'].map(name => ({ name, type: 'select' })),
    rules: ['DOMAIN,ai.example.invalid,AI', 'MATCH,Proxy'],
  };
  const group = (include = []) => ({ mode: 'hybrid', match: { anyOf: [] }, include, exclude: [] });
  const selector = (...values) => ({ field: 'name', op: 'contains', values });
  const line = (name, nodeId) => ({ name, nodeId, autoName: false });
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
    schemaVersion: 1, kind: 'preview', identityVersion, profileId: 'lab',
    admission: 'upstream', completeness: 'complete', capturedAt: '2026-01-01T00:00:00.000Z', nodes,
  };
  return {
    draft: { kind: 'proxy-workflow-standard-draft', schemaVersion: 1, policy, baseText: JSON.stringify(template), sources: {}, snapshot },
    oldIds: { oldF, oldL, old1, old2 },
    exitId: exit.id,
    mk,
  };
}

let browser;
try {
  const { draft, oldIds, exitId, mk } = await buildSynthetic80Draft();
  const draftPath = join(work, 'synthetic-80.json');
  await writeFile(draftPath, JSON.stringify(draft, null, 2));

  browser = await chromium.launch({ executablePath: resolve(process.env.PW_CHROME), headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const page = await context.newPage();
  const requests = [];
  const errors = [];
  page.on('request', req => { if (!req.url().startsWith('file:')) requests.push(req.url()); });
  page.on('pageerror', err => errors.push(err.message));
  page.on('dialog', d => d.accept());

  await page.goto(editorUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('.shell').waitFor();

  // 1. Import synthetic-80.json in Settings
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(draftPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  // 2. A01 Global Filter Preview: 79 / 80, ONLY 1 excluded (剩余流量：1 GB), 4 distinct raw names shown
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="filter"]').click();
  const previewHead = await page.locator('.filter-layout .card-head h3').innerText();
  assert.match(previewHead, /79\s*\/\s*80/, `Expected 79 / 80 raw observations, got: ${previewHead}`);
  await page.locator('select[data-field="f-show:global"]').selectOption('unmatched');
  const excludedRows = await page.locator('.preview-list .preview-row').allInnerTexts();
  assert.equal(excludedRows.length, 1, `Expected ONLY 1 excluded observation, got: ${JSON.stringify(excludedRows)}`);
  assert.match(excludedRows[0], /剩余流量：1 GB/);

  // Add 距离下次重置剩余 & 套餐到期 -> 77 / 80, keeping 德国示例-01
  const excludeInput = page.locator('input[data-field="f-tentry:global:0"]');
  await excludeInput.fill('距离下次重置剩余');
  await excludeInput.press('Enter');
  await excludeInput.fill('套餐到期');
  await excludeInput.press('Enter');
  assert.match(await page.locator('.filter-layout .card-head h3').innerText(), /77\s*\/\s*80/);
  await page.locator('select[data-field="f-show:global"]').selectOption('matched');
  assert.match(await page.locator('.preview-list').innerText(), /德国示例-01/);
  await page.locator('[data-act="f-apply"][data-id="global"]').click();
  await page.locator('.notice').waitFor();

  // 3. A04 Issues page: ONLY 1 blocking error (Proxy -> Entry), stale section collapsed by default!
  await page.locator('[data-act="view"][data-id="issues"]').click();
  const diagStats = await page.locator('.diag-stat strong').allInnerTexts();
  assert.equal(diagStats[0], '1', `Expected 1 blocking error (Proxy -> Entry), got: ${JSON.stringify(diagStats)}`);
  assert.match(await page.locator('.workspace-main').innerText(), /普通策略组「Proxy」直接引用了前置专用成员「Entry」/);

  const staleDetails = page.locator('details[data-stale-panel]');
  assert.equal(await staleDetails.evaluate(el => el.open), false, 'Stale configs section must be collapsed by default');
  await staleDetails.locator('summary').first().click();
  assert.equal(await staleDetails.evaluate(el => el.open), true);
  assert.match(await staleDetails.innerText(), /Line-Old/);
  assert.match(await staleDetails.innerText(), /落地节点未出现/);

  // 4. A04 Step-by-step Rebind WHILE Proxy -> Entry error still exists (no deadlock!)
  await page.locator(`[data-act="rebind"][data-id="${oldIds.old1}"]`).click();
  const rebindSelect = page.locator('select[data-field="target"]');
  const firstCandidate = await rebindSelect.locator('option').nth(1).getAttribute('value');
  await rebindSelect.selectOption(firstCandidate);
  assert.equal(await page.locator('[data-act="rebind-apply"]').isDisabled(), false, 'Rebind must NOT be deadlocked by unrelated Proxy->Entry conflict');
  await page.locator('[data-act="rebind-apply"]').click();
  await page.locator('.notice').waitFor();

  // 5. A04 Preview & Prune stale identity oldL -> removes Line-Old only, undoable!
  await page.locator(`[data-act="prune-ref"][data-id="${oldIds.oldL}"]`).click();
  assert.match(await page.locator('.drawerbody').innerText(), /Line-Old/);
  await page.locator('[data-act="confirm"]').click();
  assert.equal(await page.locator(`[data-act="prune-ref"][data-id="${oldIds.oldL}"]`).count(), 0);
  // Undo restores oldL & Line-Old
  await page.locator('[data-act="undo"]').click();
  assert.equal(await page.locator(`[data-act="prune-ref"][data-id="${oldIds.oldL}"]`).count(), 1);

  // 6. A04 Step-by-step Connection Migration WHILE Proxy -> Entry error & 4 absent IDs still exist!
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="sources"]').first().click();
  await page.locator('[data-act="migrate-resources"]').click();
  assert.match(await page.locator('.drawerbody').innerText(), /已保留/);
  assert.equal(await page.locator('[data-act="migrate-apply"]').isDisabled(), false, 'Migration must NOT be deadlocked by unrelated Proxy->Entry or absent legacy IDs');
  await page.locator('[data-act="migrate-apply"]').click();
  await page.locator('.notice').getByText('已应用迁移', { exact: false }).waitFor();

  // 7. A05 Resolve Proxy -> Entry conflict via one-click confirm action -> 0 blocking errors, Entry & Line-Group intact!
  await page.locator('[data-act="view"][data-id="issues"]').click();
  await page.locator('[data-act="resolve-role-conflict"]').click();
  assert.match(await page.locator('.drawerbody').innerText(), /从普通策略组「Proxy」的固定成员中移出「Entry」/);
  await page.locator('[data-act="confirm"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '0', 'All blocking errors should be resolved after fixing Proxy->Entry');

  // 8. A05 Pre-switch guard when switching a normal group (North, referenced by Proxy) to front-only!
  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: 'North' }).first().click();
  await page.locator('select[data-field="inline-group-role"]').selectOption('front');
  assert.match(await page.locator('.drawerhead').innerText(), /将「North」改为前置专用/);
  assert.match(await page.locator('.drawerbody').innerText(), /Proxy/);
  // Cancel leaves North normal
  await page.locator('.drawerfoot [data-act="close"]').click();
  assert.equal(await page.locator('select[data-field="inline-group-role"]').inputValue(), 'normal');
  // Confirm removes North from Proxy and switches North to front-only cleanly (0 blocking errors!)
  await page.locator('select[data-field="inline-group-role"]').selectOption('front');
  await page.locator('[data-act="confirm"]').click();
  assert.equal(await page.locator('select[data-field="inline-group-role"]').inputValue(), 'front');
  await page.locator('[data-act="view"][data-id="issues"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '0');

  // 9. R4 Overview Matrix: paused Line-Old hidden in default available scope, disabled & badged in all/line scopes
  await page.locator('[data-act="view"][data-id="matrix"]').click();
  await page.locator('[data-act="mxedit"]').click();
  assert.equal(await page.locator('input[data-cell*="i1-old"]').count(), 0, 'Default matrix scope must hide paused Line-Old');
  assert.ok(await page.locator('input[data-cell*="i1-fixed"]:not([disabled])').count() > 0, 'Active Line-Fixed must remain assignable');
  await page.locator('select[data-field="matrixScope"]').selectOption('all');
  const staleCellsAll = page.locator('input[data-cell*="i1-old"]');
  assert.ok(await staleCellsAll.count() > 0, 'All scope should show paused Line-Old');
  assert.equal(await page.locator('input[data-cell*="i1-old"]:not([disabled])').count(), 0, 'All paused Line-Old matrix checkboxes must be disabled');
  assert.match(await page.locator('tbody tr', { hasText: 'Line-Old' }).first().innerText(), /未生效/);
  await page.locator('select[data-field="matrixScope"]').selectOption('line');
  assert.equal(await page.locator('input[data-cell*="i1-old"]:not([disabled])').count(), 0, 'Line scope paused Line-Old checkboxes must be disabled');
  await page.locator('[data-act="mxcancel"]').click();

  // 10. R3 Template-migration unbound cleanup via prune-line, prune-ref, and delline (with cancel & undo)
  const unboundDraft = structuredClone(draft);
  unboundDraft.policy.workbench.memberships.Proxy.fixed = unboundDraft.policy.workbench.memberships.Proxy.fixed.filter(n => n !== 'Entry');
  unboundDraft.policy.workbench.unbound = { 'i1-old': 'Former-Entry' };
  delete unboundDraft.policy.chains.overrides['i1-old'];
  const unboundPath = join(work, 'r3-unbound.json');
  await writeFile(unboundPath, JSON.stringify(unboundDraft, null, 2));

  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(unboundPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="issues"]').click();
  assert.ok(Number(await page.locator('.diag-stat strong').first().innerText()) >= 1);
  assert.match(await page.locator('.workspace-main').textContent(), /E_CHAIN_REBIND_REQUIRED/);
  assert.match(await page.locator('.workspace-main').textContent(), /E_CHAIN_REBIND_REQUIRED/);

  // 10a. prune-line clears E_CHAIN_REBIND_REQUIRED and undo restores it
  const openStale = async () => {
    const details = page.locator('details[data-stale-panel]');
    if (!(await details.evaluate(el => el.open))) await details.locator('summary').first().click();
  };
  await openStale();
  await page.locator('[data-act="prune-line"][data-id="i1-old"]').click();
  await page.locator('[data-act="confirm"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '0', 'prune-line must clear E_CHAIN_REBIND_REQUIRED');
  await page.locator('[data-act="undo"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '1', 'undo must restore unbound state');

  // 10b. prune-ref cancel changes nothing, confirm clears E_CHAIN_REBIND_REQUIRED, undo restores
  await openStale();
  await page.locator(`[data-act="prune-ref"][data-id="${oldIds.oldL}"]`).click();
  assert.match(await page.locator('.drawerbody').innerText(), /待重新选定前置记录/);
  await page.locator('.drawerfoot [data-act="close"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '1', 'cancel prune-ref must change nothing');
  await page.locator(`[data-act="prune-ref"][data-id="${oldIds.oldL}"]`).click();
  await page.locator('[data-act="confirm"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '0', 'prune-ref must clear E_CHAIN_REBIND_REQUIRED');
  await page.locator('[data-act="undo"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '1');

  // 10c. delline from node detail (for an active-landing line whose front was unbound by template migration) clears E_CHAIN_REBIND_REQUIRED
  const dellineDraft = structuredClone(draft);
  dellineDraft.policy.workbench.memberships.Proxy.fixed = dellineDraft.policy.workbench.memberships.Proxy.fixed.filter(n => n !== 'Entry');
  dellineDraft.policy.workbench.unbound = { 'i1-group': 'Former-Entry' };
  delete dellineDraft.policy.chains.overrides['i1-group'];
  const dellinePath = join(work, 'r3-delline.json');
  await writeFile(dellinePath, JSON.stringify(dellineDraft, null, 2));
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(dellinePath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();
  await page.locator('[data-act="view"][data-id="issues"]').click();
  assert.ok(Number(await page.locator('.diag-stat strong').first().innerText()) >= 1);
  assert.match(await page.locator('.workspace-main').textContent(), /E_CHAIN_REBIND_REQUIRED/);
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="list"]').first().click();
  await page.locator('.sidelist button', { hasText: 'Landing-A' }).first().click();
  await page.locator('[data-act="delline"][data-id="i1-group"]').click();
  await page.locator('[data-act="confirm"]').click();
  await page.locator('[data-act="view"][data-id="issues"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '0', 'delline must clear E_CHAIN_REBIND_REQUIRED');

  // 11. R2 Deleting front group Entry while Landing-A is absent MUST still show E_CHAIN_TARGET and allow immediate edit
  const r2Draft = structuredClone(draft);
  r2Draft.policy.workbench.memberships.Proxy.fixed = r2Draft.policy.workbench.memberships.Proxy.fixed.filter(n => n !== 'Entry');
  r2Draft.snapshot.nodes = r2Draft.snapshot.nodes.filter(n => n.id !== exitId);
  const r2Path = join(work, 'r2-absent-landing.json');
  await writeFile(r2Path, JSON.stringify(r2Draft, null, 2));

  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(r2Path);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: 'Entry' }).first().click();
  await page.locator('[data-act="editgroup"][data-id="group:Entry"]').click();
  await page.locator('[data-act="delgroup"][data-id="Entry"]').click();
  await page.locator('[data-act="confirm"]').click();

  await page.locator('[data-act="view"][data-id="issues"]').click();
  assert.equal(await page.locator('.diag-stat strong').first().innerText(), '1', 'Deleting Entry with absent landing MUST report 1 blocking error');
  assert.match(await page.locator('.workspace-main').textContent(), /E_CHAIN_TARGET/);
  await openStale();
  await page.locator('[data-act="editline"][data-id="i1-group"]').click();
  assert.match(await page.locator('.drawerbody').innerText(), /暂未出现的落地节点/);
  await page.locator('.drawerfoot [data-act="close"]').click();

  // 12. R1 connection-v1 cross-source mixed records (2 Blue + 1 Green) under globalRule in filter preview
  const r1Draft = structuredClone(draft);
  r1Draft.policy.workbench.memberships.Proxy.fixed = r1Draft.policy.workbench.memberships.Proxy.fixed.filter(n => n !== 'Entry');
  r1Draft.policy.workbench.resourceIdentity = 'connection-v1';
  r1Draft.policy.workbench.globalRule = { op: 'and', items: [{ field: 'source', op: 'not-equals', values: ['Green'] }] };
  const [bA, bB, bC] = await Promise.all([
    mk('Cross-Blue-A', 88, 'Blue'),
    mk('Cross-Blue-B', 88, 'Blue'),
    mk('Cross-Green-C', 88, 'Green'),
  ]);
  r1Draft.snapshot.nodes.push(bA, bB, bC);
  const r1Path = join(work, 'r1-cross-source.json');
  await writeFile(r1Path, JSON.stringify(r1Draft, null, 2));

  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(r1Path);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="filter"]').click();
  await page.locator('select[data-field="f-show:global"]').selectOption('unmatched');
  const r1Unmatched = await page.locator('.preview-list').innerText();
  assert.match(r1Unmatched, /Cross-Blue-A/);
  assert.match(r1Unmatched, /Cross-Blue-B/);
  assert.match(r1Unmatched, /Cross-Green-C/);
  assert.match(r1Unmatched, /同连接受全局筛选排除/);

  // 13. R5 keep-custom in real Chrome: connection-v1 custom rename kept in preview, North group & output;
  // reverse rename excludes it, undo restores it, export-draft + re-import round-trips identically
  const r5Orig = await mk('Original-A', 500, 'Blue');
  const r5West = await mk('West-1', 1, 'Blue');
  const r5Template = {
    mode: 'rule',
    'proxy-groups': ['Proxy', 'North', 'Empty', 'AI'].map(name => ({ name, type: 'select' })),
    rules: ['DOMAIN,ai.example.invalid,AI', 'MATCH,Proxy'],
  };
  const r5Draft = {
    kind: 'proxy-workflow-standard-draft',
    schemaVersion: 1,
    policy: {
      schemaVersion: 2, identityVersion, profileId: 'lab', revision: 3,
      groups: { North: { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] } },
      workbench: {
        contract: 'explicit-members-v1',
        templateId: await digestIdentity(r5Template),
        layout: [...r5Template['proxy-groups'].map(({ name }) => ({ base: name, name })), { name: 'West', type: 'select' }, { name: 'Entry', type: 'select' }],
        memberships: {
          North: { rule: { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Original', 'Custom', 'Other'] }] } },
        },
        globalRule: { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Custom', 'West-'] }] },
        nodeRoles: {}, groupRoles: [], derived: {},
        resourceIdentity: 'connection-v1',
        names: { [r5Orig.id]: 'Custom-A' },
      },
      chains: { overrides: {} },
    },
    baseText: JSON.stringify(r5Template),
    sources: {},
    snapshot: {
      schemaVersion: 1, kind: 'preview', identityVersion, profileId: 'lab',
      admission: 'upstream', completeness: 'complete', capturedAt: '2026-01-01T00:00:00.000Z',
      nodes: [r5Orig, r5West],
    },
  };
  const r5Path = join(work, 'r5-keep-custom.json');
  await writeFile(r5Path, JSON.stringify(r5Draft, null, 2));

  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(r5Path);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="filter"]').click();
  assert.match(await page.locator('.filter-layout .card-head h3').innerText(), /2\s*\/\s*2/);
  const r5PreviewText = await page.locator('.preview-list').innerText();
  assert.match(r5PreviewText, /^Custom-A\s*（原始名称：Original-A）/m);
  assert.match(r5PreviewText, /West-1/);

  await page.locator('[data-act="view"][data-id="group"]').click();
  await page.locator('.sidelist button', { hasText: 'North' }).first().click();
  assert.match(await page.locator('.detail-pane').innerText(), /Custom-A/);

  await page.locator('[data-act="view"][data-id="output"]').click();
  const r5Output = await page.locator('.workspace-main').textContent();
  assert.match(r5Output, /North\s*·\s*1 项实际成员/);
  assert.match(r5Output, /Custom-A/);

  // Rename Custom-A -> Renamed-Out (fails globalRule contains Custom|West-), verify excluded, then Undo restores Custom-A
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="list"]').first().click();
  await page.locator('.sidelist button', { hasText: 'Custom-A' }).first().click();
  await page.locator('[data-act="editnode"]').click();
  await page.locator('input[data-field="name"]').fill('Renamed-Out');
  await page.locator('[data-act="node-apply"]').click();
  await page.locator('[data-act="confirm"]').click();
  await page.locator('[data-act="view"][data-id="output"]').click();
  assert.match(await page.locator('.workspace-main').textContent(), /North\s*·\s*0 项实际成员/);
  await page.locator('[data-act="undo"]').click();
  assert.match(await page.locator('.workspace-main').textContent(), /North\s*·\s*1 项实际成员/);
  assert.match(await page.locator('.workspace-main').textContent(), /Custom-A/);

  // Export draft & re-import round-trip preserves Custom-A and North membership
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-act="export-draft"]').click()]);
  const exportedPath = join(work, 'r5-exported.json');
  await dl.saveAs(exportedPath);
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(exportedPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();
  await page.locator('[data-act="view"][data-id="output"]').click();
  assert.match(await page.locator('.workspace-main').textContent(), /North\s*·\s*1 项实际成员/);
  assert.match(await page.locator('.workspace-main').textContent(), /Custom-A/);

  // 14. R6 two-sources in real Chrome: positive cross-source AND(Blue, Green) AND (Green AND Original)
  const r6Other = await mk('Other-B', 500, 'Green');
  const r6Draft = structuredClone(r5Draft);
  delete r6Draft.policy.workbench.names;
  r6Draft.policy.workbench.globalRule = {
    op: 'and',
    items: [
      { field: 'source', op: 'equals', values: ['Blue'] },
      { field: 'source', op: 'equals', values: ['Green'] },
    ],
  };
  r6Draft.snapshot.nodes = [r5Orig, r6Other, r5West];
  const r6Path = join(work, 'r6-two-sources.json');
  await writeFile(r6Path, JSON.stringify(r6Draft, null, 2));

  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(r6Path);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();

  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="filter"]').click();
  assert.match(await page.locator('.filter-layout .card-head h3').innerText(), /2\s*\/\s*3/);
  const r6Preview = await page.locator('.preview-list').innerText();
  assert.match(r6Preview, /Original-A/);
  assert.match(r6Preview, /Other-B/);
  assert.match(r6Preview, /代表名：Original-A/);
  assert.match(r6Preview, /保留（合并来源命中）/);
  await page.locator('[data-act="view"][data-id="output"]').click();
  assert.match(await page.locator('.workspace-main').textContent(), /North\s*·\s*1 项实际成员/);
  assert.match(await page.locator('.workspace-main').textContent(), /Original-A/);

  // Second R6 case: source=Green AND name contains Original -> 1/3 kept (Original-A · Blue with merged source match)
  const r6bDraft = structuredClone(r6Draft);
  r6bDraft.policy.workbench.globalRule = {
    op: 'and',
    items: [
      { field: 'source', op: 'equals', values: ['Green'] },
      { field: 'name', op: 'contains', values: ['Original'] },
    ],
  };
  const r6bPath = join(work, 'r6-green-original.json');
  await writeFile(r6bPath, JSON.stringify(r6bDraft, null, 2));
  await page.locator('[data-act="view"][data-id="settings"]').click();
  await page.locator('input[data-file="backup"]').setInputFiles(r6bPath);
  await page.locator('.notice').getByText('未验证草稿', { exact: false }).waitFor();
  await page.locator('[data-act="view"][data-id="node"]').click();
  await page.locator('[data-act="node-sub"][data-id="filter"]').click();
  assert.match(await page.locator('.filter-layout .card-head h3').innerText(), /1\s*\/\s*3/);
  const r6bPreview = await page.locator('.preview-list').innerText();
  assert.match(r6bPreview, /Original-A/);
  assert.match(r6bPreview, /保留（合并来源命中）/);

  // 15. Verify zero external requests & zero page errors
  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log('CHECK_LIFECYCLE_046A_BROWSER_PASS');
} finally {
  if (browser) await browser.close();
  await rm(work, { recursive: true, force: true });
}
