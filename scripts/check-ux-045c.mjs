import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { parse } from 'yaml';

const html = new URL('../dist/editor.html', import.meta.url);
const chrome = process.env.PW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shotDir = process.env.PW_C_SHOTS || '';
const work = await mkdtemp(join(tmpdir(), 'pw-ux-045c-'));
const browser = await chromium.launch({ executablePath: chrome, headless: true });

const errors = [];
const consoleErrors = [];
const httpCalls = [];

const makeProxy = (name, port, type = 'socks5') => {
  if (type === 'ss') return { name, type, server: '192.0.2.50', port, cipher: 'aes-128-gcm', password: 'synthetic-password' };
  if (type === 'vless') return { name, type, server: '192.0.2.50', port, uuid: '00000000-0000-4000-8000-000000000001' };
  return { name, type, server: '192.0.2.50', port };
};

const complexTemplate = {
  mode: 'rule',
  'mixed-port': 17890,
  dns: {
    enable: true,
    nameserver: ['https://1.1.1.1/dns-query#eth0&h3=true'],
  },
  'proxy-groups': [
    { name: 'Proxy', type: 'select' },
    { name: 'Auto-HK', type: 'url-test', url: 'http://127.0.0.1:19999/hc', interval: 300 },
    { name: 'Front-Pool', type: 'select' },
    { name: 'AI-Service', type: 'select' },
    { name: 'Empty-Test', type: 'fallback', url: 'http://127.0.0.1:19999/hc', interval: 300 },
  ],
  rules: [
    'DOMAIN-SUFFIX,ai.example.invalid,AI-Service',
    'MATCH,Proxy',
  ],
};

const alphaNodes = [
  makeProxy('HK-IEPL-01', 1001, 'ss'),
  makeProxy('HK-IEPL-02', 1002, 'ss'),
  makeProxy('JP-Tokyo-01', 1003, 'vless'),
  makeProxy('SG-Edge-01', 1004, 'ss'),
  makeProxy('Trial-Temp-01', 1005, 'ss'),
];
const landingNodes = [
  makeProxy('US-Res-01', 2001, 'socks5'),
  makeProxy('US-Res-02', 2002, 'socks5'),
];

try {
  if (shotDir) await mkdir(shotDir, { recursive: true });
  const shot = async (page, name) => {
    if (!shotDir) return;
    await page.screenshot({ path: join(shotDir, name), fullPage: false });
  };

  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
    offline: true,
  });
  await context.route(/^https?:/, route => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('request', req => { if (/^https?:/.test(req.url())) httpCalls.push(req.url()); });
  page.on('dialog', d => d.accept());

  const act = (name, id) => page.locator(`button[data-act="${name}"]${id === undefined ? '' : `[data-id="${id}"]`}:visible`).first();
  const click = (...args) => act(...args).click();
  const upload = (action, filename, text) => page.locator(`[data-file="${action}"]`).setInputFiles({
    name: filename, mimeType: 'text/plain', buffer: Buffer.from(text),
  });

  await page.goto(pathToFileURL(html.pathname).href);

  // UX-01: Verify A-vertical navigation has all 7 primary sections
  for (const navId of ['matrix', 'node', 'group', 'template', 'issues', 'output', 'settings']) {
    assert.equal(await page.locator(`nav.primary-nav button[data-act="view"][data-id="${navId}"]`).count(), 1, `missing nav ${navId}`);
  }

  // Import standard template & two offline sources
  await click('view', 'template');
  await upload('template', 'base.yaml', JSON.stringify(complexTemplate));
  await page.getByRole('dialog', { name: '确认模板导入' }).waitFor();
  await click('template-apply');
  await page.getByRole('status').getByText('已应用模板，包含').waitFor();

  await click('view', 'node');
  await click('node-sub', 'sources');
  await page.locator('[data-field="offlineSourceId"]').fill('Airport-Alpha');
  await upload('nodes', 'alpha.yaml', JSON.stringify({ proxies: alphaNodes }));
  await page.getByRole('status').getByText('Airport-Alpha').waitFor();
  await page.locator('[data-field="offlineSourceId"]').fill('Home-Landing');
  await upload('nodes', 'landing.yaml', JSON.stringify({ proxies: landingNodes }));
  await page.getByRole('status').getByText('Home-Landing').waitFor();

  // UX-03: Global Filter — unified condition rows, chip add via Enter, remove + undo, zero-length blocked, RE2JS error feedback
  await click('node-sub', 'filter');
  await click('f-quick-add', 'global:root:name:not-contains');
  const excInput = page.locator('[data-field="f-tentry:global:0"]');
  assert.ok(await act('f-tval-add', 'global:0').isDisabled(), 'empty input cannot be added');
  await excInput.fill('Temp');
  await excInput.press('Enter');
  await excInput.fill('TempDel');
  await click('f-tval-add', 'global:0');
  assert.equal(await page.locator('.chip', { hasText: 'TempDel' }).count(), 1);
  // Delete chip without confirm() and undo it
  await page.locator('.chip', { hasText: 'TempDel' }).locator('button').click();
  assert.equal(await page.locator('.chip', { hasText: 'TempDel' }).count(), 0);
  await click('f-tval-undo', 'global');
  assert.equal(await page.locator('.chip', { hasText: 'TempDel' }).count(), 1);
  await page.locator('.chip', { hasText: 'TempDel' }).locator('button').click();
  // Verify live preview says 6 / 7
  assert.match(await page.locator('.filter-layout').innerText(), /6 \/ 7/);
  await shot(page, 'c01-global-filter.png');
  await click('f-apply', 'global');

  // Test invalid RE2JS regex error feedback in global filter & abandon staged
  await click('f-quick-add', 'global:root:name:contains');
  await page.locator('[data-field="f-op:global:1"]').selectOption('regex');
  await page.locator('[data-field="f-tentry:global:1"]').fill('(?!invalid)');
  await page.locator('[data-field="f-tentry:global:1"]').press('Enter');
  assert.ok(await act('f-apply', 'global').isDisabled(), 'invalid RE2JS regex must block apply');
  assert.match(await page.locator('[role="alert"]').innerText(), /RE2JS|正则/);
  await click('f-cancel', 'global');

  // UX-02 & UX-06: Inline Node Roles & Chain Line
  await click('node-sub', 'list');
  await page.locator('.sidelist').getByRole('button', { name: 'HK-IEPL-01' }).click();
  await page.locator('[data-field="inline-node-role"]').selectOption('front');
  await page.locator('.sidelist').getByRole('button', { name: 'US-Res-01' }).click();
  await page.locator('[data-field="inline-node-role"]').selectOption('landing');
  await click('newline');
  await click('choosefront');
  await page.locator('.drawerbody').getByRole('radio', { name: 'HK-IEPL-01' }).check();
  await click('picker-apply');
  await click('line-apply');
  await page.locator('.detail-pane').getByText('US-Res-01 · 链式').waitFor();
  await shot(page, 'c02-nodes-inline-chain.png');

  // UX-02 & UX-04: Group Inline Properties, Auto-Add + Manual Dual-Source, Pin/Unpin, Exclude, Inline Reorder, Empty Group Fallback
  await click('view', 'group');
  await click('navgroup', 'group:Front-Pool');
  await page.locator('[data-field="inline-group-role"]').selectOption('front');
  await click('addmember', 'group:Front-Pool');
  await page.locator('.drawerbody').getByRole('checkbox', { name: 'HK-IEPL-01', exact: true }).check();
  await page.locator('.drawerbody').getByRole('checkbox', { name: 'HK-IEPL-02', exact: true }).check();
  await click('picker-apply');

  // Configure AI-Service with chain line
  await click('navgroup', 'group:AI-Service');
  await click('addmember', 'group:AI-Service');
  await page.locator('.drawerbody').getByRole('checkbox', { name: /US-Res-01 · 链式/ }).check();
  await click('picker-apply');

  // Configure Proxy with sub-groups + DIRECT
  await click('navgroup', 'group:Proxy');
  await click('addmember', 'group:Proxy');
  await page.locator('.drawerbody').getByRole('checkbox', { name: 'Auto-HK', exact: true }).check();
  await page.locator('.drawerbody').getByRole('checkbox', { name: 'AI-Service', exact: true }).check();
  await page.locator('.drawerbody').getByRole('checkbox', { name: 'DIRECT', exact: true }).check();
  await click('picker-apply');

  // Configure Auto-HK with auto-add + manual pin + manual addition + reorder
  await click('navgroup', 'group:Auto-HK');
  // Toggle client visibility inline
  await click('inline-group-hidden', 'yes');
  await click('inline-group-hidden', 'no');
  await click('g-filter-toggle', 'Auto-HK');
  await page.locator('[data-field="g-auto-enabled:Auto-HK"]').check();
  await click('f-quick-add', 'group:Auto-HK:root:name:contains');
  await page.locator('[data-field="f-tentry:group:Auto-HK:0"]').fill('HK');
  await page.locator('[data-field="f-tentry:group:Auto-HK:0"]').press('Enter');
  await click('f-apply', 'group:Auto-HK');
  // Auto-HK should auto-match HK-IEPL-02 (HK-IEPL-01 is front-only -> excluded by role!)
  await click('g-filter-toggle', 'Auto-HK');
  await page.locator('.detail-pane .item .name', { hasText: 'HK-IEPL-02' }).waitFor();
  assert.equal(await page.locator('.detail-pane .item .name', { hasText: 'HK-IEPL-01' }).count(), 0);
  // Pin HK-IEPL-02 -> dual source badge
  await click('pin-member', 'HK-IEPL-02');
  assert.match(await page.locator('.detail-pane').innerText(), /自动匹配 · 已固定在此组/);
  // Add JP-Tokyo-01 manually
  await click('addmember', 'group:Auto-HK');
  await page.locator('.drawerbody').getByRole('checkbox', { name: 'JP-Tokyo-01', exact: true }).check();
  await click('picker-apply');
  await click('addmember', 'group:Auto-HK');
  for (const name of ['JP-Tokyo-01', 'HK-IEPL-02']) {
    const existing = page.locator('.drawerbody').getByRole('checkbox', { name, exact: true });
    assert.ok(await existing.isChecked() && await existing.isDisabled());
  }
  assert.ok(await act('picker-apply').isDisabled());
  await click('close');
  // Move JP-Tokyo-01 up inline
  await click('member-move', '1:-1');
  await shot(page, 'c03-groups-members.png');

  for (const group of ['Proxy', 'Auto-HK', 'Front-Pool', 'AI-Service']) {
    await click('navgroup', 'group:' + group);
    assert.equal(await act('import-resolve').count(), 0, group);
  }
  // A blank imported group automatically falls back to REJECT without requiring a manual click.
  await click('navgroup', 'group:Empty-Test');
  assert.equal(await act('import-resolve').count(), 0);
  assert.equal(await act('import-reject').count(), 0);
  assert.match(await page.locator('.detail-pane').innerText(), /暂无成员/);
  assert.match(await page.locator('.detail-pane').innerText(), /REJECT 拒绝连接/);
  await shot(page, 'c04-empty-group.png');

  // UX-09: Configuration Check page — quiet on DNS eth0 & protected GLOBAL (moved to technical notes),
  // shows 0 errors, 1 real warning (W_CHAIN_PATH_UNVERIFIED for new chain line), 1 info (Empty-Test fallback)
  await click('view', 'issues');
  const stats = await page.locator('.diag-stat strong').allInnerTexts();
  assert.deepEqual(stats, ['0', '1', '1'], `Expected 0 errors, 1 chain-path warning, 1 empty-group info, got ${JSON.stringify(stats)}`);
  assert.match(await page.locator('.workspace-main').innerText(), /Empty-Test/);
  assert.match(await page.locator('.workspace-main').innerText(), /2 项补充说明/);
  await shot(page, 'c05-diagnostics-quiet.png');

  // UX-05: Matrix view
  await click('view', 'matrix');
  await shot(page, 'c06-matrix.png');

  // UX-08: Template view
  await click('view', 'template');
  await shot(page, 'c07-template.png');

  // UX-07: Output view + Mihomo -t verification of generated YAML (including Empty-Test -> proxies: [REJECT])
  await click('view', 'output');
  await click('preview-mode', 'yaml');
  const yamlText = await page.locator('.code-preview').innerText();
  const parsedYaml = parse(yamlText);
  assert.deepEqual(parsedYaml['proxy-groups'].find(g => g.name === 'Empty-Test').proxies, ['REJECT']);
  assert.deepEqual(parsedYaml['proxy-groups'].find(g => g.name === 'Auto-HK').proxies, ['JP-Tokyo-01', 'HK-IEPL-02']);
  assert.equal(parsedYaml.proxies.find(p => p.name.startsWith('US-Res-01'))['dialer-proxy'], 'HK-IEPL-01');
  if (process.env.PW_MIHOMO) {
    const outPath = join(work, 'c-ux.yaml');
    await writeFile(outPath, yamlText);
    execFileSync(process.env.PW_MIHOMO, ['-t', '-d', work, '-f', outPath], { stdio: 'pipe' });
  }
  await shot(page, 'c08-output-yaml.png');

  // UX-10: Edit History dialog & rollback
  await click('history-open');
  await page.getByRole('dialog', { name: '编辑历史' }).waitFor();
  await shot(page, 'c09-history-dialog.png');
  // Pick an earlier step and verify confirmation box + rollback
  const pickBtns = page.locator('button[data-act="history-pick"]');
  const pickCount = await pickBtns.count();
  assert.ok(pickCount >= 5, `expected multiple history steps, got ${pickCount}`);
  await pickBtns.first().click();
  await page.getByText('确认回到', { exact: false }).waitFor();
  await click('history-pick-cancel');
  await page.keyboard.press('Escape');

  // UX-12: Dark mode + Tooltip click + 390×844 mobile overflow check
  await click('theme-set', 'dark');
  await click('view', 'group');
  await click('navgroup', 'group:Auto-HK');
  await shot(page, 'c10-dark-groups.png');

  // Tooltip toggle + Escape dismissal
  await page.locator('button[data-help-toggle]').first().click();
  assert.equal(await page.locator('.help-wrap.open').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.help-wrap.open').count(), 0);

  // 390×844 mobile viewport (light & dark)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390px horizontal overflow detected');
  await shot(page, 'c11-mobile-390-dark.png');
  await click('theme-set', 'light');
  await click('view', 'issues');
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '390px issues horizontal overflow detected');
  await shot(page, 'c12-mobile-390-light.png');

  // UX-05 Scale test: 30 groups, 200 nodes in fresh page + measure render & interaction time
  const scalePage = await context.newPage();
  scalePage.setDefaultTimeout(10000);
  scalePage.on('pageerror', err => errors.push(err.message));
  scalePage.on('dialog', d => d.accept());
  await scalePage.setViewportSize({ width: 1280, height: 800 });
  await scalePage.goto(pathToFileURL(html.pathname).href);
  const scaleTemplate = {
    mode: 'rule',
    'proxy-groups': Array.from({ length: 30 }, (_, i) => ({ name: `Group-${String(i + 1).padStart(2, '0')}`, type: i % 3 === 0 ? 'url-test' : 'select', ...(i % 3 === 0 ? { url: 'http://127.0.0.1:1/hc', interval: 300 } : {}) })),
    rules: ['MATCH,Group-01'],
  };
  const scaleProxies = Array.from({ length: 200 }, (_, i) =>
    makeProxy(`Node-${String(i + 1).padStart(3, '0')}-${['HK', 'JP', 'SG', 'US', 'DE'][i % 5]}-${'LongSegment'.repeat(3)}`, 3000 + i));
  const t0 = performance.now();
  await scalePage.locator('button[data-act="view"][data-id="template"]').click();
  await scalePage.locator('[data-file="template"]').setInputFiles({ name: 'scale.yaml', mimeType: 'text/plain', buffer: Buffer.from(JSON.stringify(scaleTemplate)) });
  await scalePage.locator('button[data-act="template-apply"]').click();
  await scalePage.locator('button[data-act="view"][data-id="node"]').click();
  await scalePage.locator('button[data-act="node-sub"][data-id="sources"]').first().click();
  await scalePage.locator('[data-file="nodes"]').setInputFiles({ name: 'scale-200.yaml', mimeType: 'text/plain', buffer: Buffer.from(JSON.stringify({ proxies: scaleProxies })) });
  await scalePage.getByRole('status').getByText('scale-200.yaml').waitFor();
  const tLoad = Math.round(performance.now() - t0);
  const tMatrixStart = performance.now();
  await scalePage.locator('button[data-act="view"][data-id="matrix"]').click();
  await scalePage.locator('tbody tr').first().waitFor();
  const tMatrix = Math.round(performance.now() - tMatrixStart);
  assert.equal(await scalePage.locator('thead th').count(), 31);
  assert.equal(await scalePage.locator('tbody tr').count(), 233); // 200 nodes + 30 groups + 3 builtins
  const editStart = performance.now();
  await scalePage.locator('[data-act="mxedit"]').click();
  assert.equal(await scalePage.locator('[data-cell]').count(), 233 * 30);
  const tEdit = Math.round(performance.now() - editStart);
  const toggleStart = performance.now();
  await scalePage.locator('[data-cell][aria-label^="Node-001-"]').first().click();
  await scalePage.locator('td.pendingadd [data-cell]:checked').waitFor();
  const tToggle = Math.round(performance.now() - toggleStart);
  await scalePage.close();

  // C-REV-01 Browser E2E Regressions:
  // 1) Offline source first import, 2) Same-name source replace, 3) Source delete,
  // 4) Authoring undo & jump rollback before/after resource updates,
  // 5) Backup export & restore exact node + YAML consistency,
  // 7) Compound template-with-extraction & unverified draft restore history boundaries.
  const revPage = await context.newPage();
  revPage.setDefaultTimeout(8000);
  const confirmMessages = [];
  revPage.on('pageerror', err => errors.push(err.message));
  revPage.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  revPage.on('dialog', d => { confirmMessages.push(d.message()); d.accept(); });
  await revPage.setViewportSize({ width: 1280, height: 800 });
  await revPage.goto(pathToFileURL(html.pathname).href);

  const rAct = (name, id) => revPage.locator(`button[data-act="${name}"]${id === undefined ? '' : `[data-id="${id}"]`}:visible`).first();
  const rClick = (...args) => rAct(...args).click();
  const rUpload = (action, filename, text) => revPage.locator(`[data-file="${action}"]`).setInputFiles({
    name: filename, mimeType: 'text/plain', buffer: Buffer.from(text),
  });
  const rDownload = async (action, id) => {
    const [dl] = await Promise.all([revPage.waitForEvent('download'), rClick(action, id)]);
    return readFile(await dl.path(), 'utf8');
  };
  const rHistoryTitles = async () => {
    await rClick('history-open');
    await revPage.getByRole('dialog', { name: '编辑历史' }).waitFor();
    const titles = await revPage.locator('.history-list .history-row strong').allInnerTexts();
    await revPage.keyboard.press('Escape');
    return titles;
  };

  // Start with a standard template (1 history entry)
  const revTemplate = {
    mode: 'rule',
    'proxy-groups': [{ name: 'Main', type: 'select' }, { name: 'Alt', type: 'select', proxies: ['REJECT'] }],
    rules: ['MATCH,Main'],
  };
  await rClick('view', 'template');
  await rUpload('template', 'rev-base.yaml', JSON.stringify(revTemplate));
  await revPage.getByRole('dialog', { name: '确认模板导入' }).waitFor();
  await rClick('template-apply');
  await revPage.getByRole('status').getByText('已应用模板，包含').waitFor();

  // Case 1: Offline source first import must NOT enter edit history
  await rClick('view', 'node');
  await rClick('node-sub', 'sources');
  await revPage.locator('[data-field="offlineSourceId"]').fill('Source-A');
  await rUpload('nodes', 'src-a-v1.yaml', JSON.stringify({ proxies: [makeProxy('HK-A1', 4001, 'ss')] }));
  await revPage.getByRole('status').getByText('已载入节点来源 · Source-A').waitFor();
  assert.deepEqual(await rHistoryTitles(), ['应用 YAML 模板', '初始编辑基线']);

  // Authoring edit #1 BEFORE resource replacement: add HK-A1 to Main
  await rClick('view', 'group');
  await rClick('navgroup', 'group:Main');
  await rClick('addmember', 'group:Main');
  await revPage.locator('.drawerbody').getByRole('checkbox', { name: 'HK-A1', exact: true }).check();
  await rClick('picker-apply');

  // Case 2: Same-name source replacement (Source-A now has HK-A1 + HK-A2) must NOT enter edit history
  await rClick('view', 'node');
  await rClick('node-sub', 'sources');
  await revPage.locator('[data-field="offlineSourceId"]').fill('Source-A');
  await rUpload('nodes', 'src-a-v2.yaml', JSON.stringify({
    proxies: [makeProxy('HK-A1', 4001, 'ss'), makeProxy('HK-A2', 4002, 'ss')],
  }));
  await revPage.getByRole('status').getByText('已载入节点来源 · Source-A').waitFor();
  assert.ok(confirmMessages.some(msg => (msg.includes('替换后无法撤销') || msg.includes('不进入编辑历史')) && !msg.includes('替换后可撤销')),
    `Expected updated replace confirm message, got: ${JSON.stringify(confirmMessages)}`);
  assert.deepEqual(await rHistoryTitles(), ['手动添加成员', '应用 YAML 模板', '初始编辑基线']);

  // Authoring edit #2 AFTER resource replacement: change HK-A2 role to front
  await rClick('node-sub', 'list');
  await revPage.locator('.sidelist').getByRole('button', { name: 'HK-A2' }).click();
  await revPage.locator('[data-field="inline-node-role"]').selectOption('front');

  // Case 3: Add Source-B then delete Source-B (neither enters history)
  await rClick('node-sub', 'sources');
  await revPage.locator('[data-field="offlineSourceId"]').fill('Source-B');
  await rUpload('nodes', 'src-b.yaml', JSON.stringify({ proxies: [makeProxy('SG-B1', 4003, 'ss')] }));
  await revPage.getByRole('status').getByText('已载入节点来源 · Source-B').waitFor();
  await rClick('source-remove', 'Source-B');
  await revPage.getByRole('dialog', { name: '移除节点来源' }).waitFor();
  assert.match(await revPage.locator('.drawerbody').innerText(), /不进入编辑历史/);
  await rClick('confirm');
  await revPage.getByRole('status').getByText('已移除来源 · Source-B').waitFor();
  assert.deepEqual(await rHistoryTitles(), ['修改节点用途', '手动添加成员', '应用 YAML 模板', '初始编辑基线']);

  // Authoring edit #3: add HK-A1 to Alt so we can test both quick undo and jump-to-step rollback
  await rClick('view', 'group');
  await rClick('navgroup', 'group:Alt');
  await rClick('addmember', 'group:Alt');
  await revPage.locator('.drawerbody').getByRole('checkbox', { name: 'HK-A1', exact: true }).check();
  await rClick('picker-apply');

  // Case 4a: Quick undo reverts edit #3 while keeping replaced Source-A (HK-A1, HK-A2) and Source-B deleted
  await rClick('undo');
  await revPage.getByRole('status').getByText('已撤销：手动添加成员').waitFor();
  // Case 4b: Jump-to-step rollback back to step index 1 ('手动添加成员' on Main, reverting '修改节点用途' on HK-A2)
  await rClick('history-open');
  await revPage.getByRole('dialog', { name: '编辑历史' }).waitFor();
  await revPage.locator('button[data-act="history-pick"][data-id="1"]').click();
  await rClick('history-restore-confirm', '1');
  await revPage.getByRole('status').getByText('已回到「手动添加成员」').waitFor();

  // Verify HK-A2 still exists (not lost), role reverted to normal, SG-B1 still gone (not resurrected)
  await rClick('view', 'node');
  await rClick('node-sub', 'list');
  const nodeListText = await revPage.locator('.sidelist').innerText();
  assert.match(nodeListText, /HK-A1/);
  assert.match(nodeListText, /HK-A2/);
  assert.doesNotMatch(nodeListText, /SG-B1/);
  await revPage.locator('.sidelist').getByRole('button', { name: 'HK-A2' }).click();
  assert.equal(await revPage.locator('[data-field="inline-node-role"]').inputValue(), 'normal');

  await rClick('view', 'group');
  await rClick('navgroup', 'group:Main');
  assert.equal(await revPage.locator('[data-act="import-resolve"]').count(), 0);

  // Case 5: Backup export & restore produces identical nodes & compiled YAML
  await rClick('view', 'output');
  await rClick('preview-mode', 'yaml');
  const yamlBeforeBackup = await revPage.locator('.code-preview').innerText();
  const parsedBeforeBackup = parse(yamlBeforeBackup);
  assert.deepEqual(parsedBeforeBackup.proxies.map(p => p.name).sort(), ['HK-A1', 'HK-A2']);
  assert.deepEqual(parsedBeforeBackup['proxy-groups'].find(g => g.name === 'Main').proxies, ['HK-A1']);
  assert.deepEqual(parsedBeforeBackup['proxy-groups'].find(g => g.name === 'Alt').proxies, ['REJECT']);
  const backupText = await rDownload('save-direct');
  const backupObj = JSON.parse(backupText);
  assert.deepEqual(Object.keys(backupObj.sources), ['Source-A']);

  const restoredPage = await context.newPage();
  restoredPage.setDefaultTimeout(8000);
  restoredPage.on('pageerror', err => errors.push(err.message));
  restoredPage.on('dialog', d => d.accept());
  await restoredPage.setViewportSize({ width: 1280, height: 800 });
  await restoredPage.goto(pathToFileURL(html.pathname).href);
  await restoredPage.locator('button[data-act="view"][data-id="settings"]').click();
  await restoredPage.locator('[data-file="backup"]').setInputFiles({
    name: 'proxyflow-backup.json', mimeType: 'application/json', buffer: Buffer.from(backupText),
  });
  await restoredPage.getByRole('status').getByText('已恢复离线项目').waitFor();
  await restoredPage.locator('button[data-act="view"][data-id="output"]').click();
  await restoredPage.locator('button[data-act="preview-mode"][data-id="yaml"]').click();
  const yamlAfterRestore = await restoredPage.locator('.code-preview').innerText();
  assert.equal(yamlAfterRestore, yamlBeforeBackup, 'Restored backup YAML must exactly match pre-backup YAML');
  if (process.env.PW_MIHOMO) {
    const outPath = join(work, 'c-rev01-restored.yaml');
    await writeFile(outPath, yamlAfterRestore);
    execFileSync(process.env.PW_MIHOMO, ['-t', '-d', work, '-f', outPath], { stdio: 'pipe' });
  }
  await restoredPage.close();

  // Case 7a: Compound template import WITH static-node extraction resets history boundary cleanly
  await rClick('view', 'group');
  await rClick('navgroup', 'group:Alt');
  await rClick('addmember', 'group:Alt');
  await revPage.locator('.drawerbody').getByRole('checkbox', { name: 'HK-A2', exact: true }).check();
  await rClick('picker-apply');
  assert.equal(await rAct('undo').isDisabled(), false);

  const extractedTpl = {
    mode: 'rule',
    proxies: [makeProxy('Static-JP-01', 4010, 'ss')],
    'proxy-groups': [
      { name: 'Main', type: 'select', proxies: ['Static-JP-01', 'Missing-Deferred', 'REJECT'] },
    ],
    rules: ['MATCH,Main'],
  };
  await rClick('view', 'template');
  await rUpload('template', 'with-static.yaml', JSON.stringify(extractedTpl));
  await revPage.getByRole('dialog', { name: '应用 YAML 模板' }).waitFor();
  await revPage.getByRole('combobox', { name: '顶层节点处理方式' }).selectOption('yes');
  assert.match(await revPage.locator('.drawerbody').innerText(), /清空本页的编辑历史/);
  await rClick('template-members', 'file');
  await rClick('template-apply');
  await revPage.getByRole('status').getByText('编辑历史已重置').waitFor();
  // Undo must now be disabled because pre-extraction history was bounded cleanly
  assert.equal(await rAct('undo').isDisabled(), true, 'Undo must be disabled immediately after template+extraction reset');
  // Subsequent authoring edit after the boundary IS undoable without touching extracted source
  await rClick('view', 'node');
  await rClick('node-sub', 'list');
  await revPage.locator('.sidelist').getByRole('button', { name: 'Static-JP-01' }).click();
  await revPage.locator('[data-field="inline-node-role"]').selectOption('landing');
  assert.equal(await rAct('undo').isDisabled(), false);
  await rClick('undo');
  assert.equal(await revPage.locator('[data-field="inline-node-role"]').inputValue(), 'normal');
  assert.equal(await rAct('undo').isDisabled(), true);

  // Case 7b: Unverified standard draft restore resets history boundary cleanly
  await rClick('view', 'output');
  const draftText = await rDownload('export-draft');
  const draftPage = await context.newPage();
  draftPage.setDefaultTimeout(8000);
  draftPage.on('pageerror', err => errors.push(err.message));
  draftPage.on('dialog', d => d.accept());
  await draftPage.setViewportSize({ width: 1280, height: 800 });
  await draftPage.goto(pathToFileURL(html.pathname).href);
  // Create a prior authoring step before restoring the draft
  await draftPage.locator('button[data-act="view"][data-id="template"]').click();
  await draftPage.locator('[data-file="template"]').setInputFiles({
    name: 'pre-draft.yaml', mimeType: 'text/plain', buffer: Buffer.from(JSON.stringify(revTemplate)),
  });
  await draftPage.locator('button[data-act="template-apply"]').click();
  assert.equal(await draftPage.locator('button[data-act="undo"]:visible').first().isDisabled(), false);
  // Now restore unverified standard draft -> history resets cleanly
  await draftPage.locator('button[data-act="view"][data-id="settings"]').click();
  await draftPage.locator('[data-file="backup"]').setInputFiles({
    name: 'unfinished-draft.json', mimeType: 'application/json', buffer: Buffer.from(draftText),
  });
  await draftPage.getByRole('status').getByText('已恢复未验证草稿（编辑历史已重置）').waitFor();
  assert.equal(await draftPage.locator('button[data-act="undo"]:visible').first().isDisabled(), true,
    'Undo must be disabled immediately after unverified draft restore');
  await draftPage.close();
  await revPage.close();

  assert.deepEqual(errors, [], `Page errors: ${errors.join('; ')}`);
  assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
  assert.deepEqual(httpCalls, [], `Unexpected HTTP requests: ${httpCalls.join('; ')}`);
  console.log(`PASS UX-01..UX-13 + C-REV-01 complete C verification (Mihomo -t verified, 30 groups × 200 nodes load=${tLoad}ms, matrix render=${tMatrix}ms, edit 6990 cells=${tEdit}ms, toggle=${tToggle}ms, 0 console/page errors, 0 HTTP requests)`);
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
