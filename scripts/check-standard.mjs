import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, webkit } from 'playwright-core';
import { parseTemplate } from '../src/data.mjs';
import { emptySnapshot, freshPolicy, parseNodeObjects } from '../src/editor/project.mjs';
import { projectSnapshot } from '../src/substore.mjs';

const chrome = process.env.PW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = process.env.PW_WEBKIT ? await webkit.launch() : await chromium.launch({ executablePath: chrome, headless: true });
const html = new URL('../dist/editor.html', import.meta.url);
const proxy = (name, port) => ({ name, type: 'socks5', server: '192.0.2.12', port });
const node = proxy('JP static', 1101);
const names = proxy('Deferred A', 1102);
const payload = value => JSON.stringify(value);
const errors = [];
const requests = [];

try {
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1290, height: 850 } });
  await context.route(/^https?:/, route => route.abort());
  const open = async (url = html.href) => {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    page.on('dialog', dialog => dialog.accept());
    page.setDefaultTimeout(7000);
    await page.goto(url);
    const act = (name, id) => page.locator('button[data-act="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first();
    const click = (...args) => act(...args).click();
    const upload = (action, filename, text) => page.locator('[data-file="' + action + '"]').setInputFiles({
      name: filename, mimeType: 'text/plain', buffer: Buffer.from(text),
    });
    const download = async action => {
      const [file] = await Promise.all([page.waitForEvent('download'), click(action)]);
      return readFile(await file.path(), 'utf8');
    };
    const status = text => page.getByRole('status').getByText(text, { exact: false }).waitFor();
    const yaml = async () => {
      await click('view', 'output');
      await click('preview-mode', 'yaml');
      return parseTemplate(await page.locator('.code-preview').innerText());
    };
    const review = async () => {
      await click('changes');
      const text = await page.locator('.drawerbody').innerText();
      await click('close');
      return text;
    };
    return { page, act, click, upload, download, status, yaml, review };
  };

  const example = await open();
  const exampleBase = await readFile(new URL('../test/fixtures/standard-base.yaml', import.meta.url), 'utf8');
  const examplePolicy = JSON.parse(await readFile(new URL('../test/fixtures/standard-policy.json', import.meta.url), 'utf8'));
  examplePolicy.workbench.globalRule = { field: 'source', op: 'not-equals', values: ['Temporarily absent'] };
  const exampleBackup = { kind: 'proxy-workflow-backup', schemaVersion: 1,
    policy: examplePolicy, baseText: exampleBase,
    sources: { 'Example source': payload({ proxies: [proxy('Example JP A', 1103), proxy('Example HK B', 1104)] }) } };
  const filters = await open();
  await filters.click('view', 'settings');
  const withNotice = structuredClone(exampleBackup);
  withNotice.sources['Example source'] = payload({ proxies: [proxy('Example JP A', 1103), proxy('剩余流量 50GB', 1104)] });
  await filters.upload('backup', 'notices.json', payload(withNotice));
  await filters.status('已恢复离线项目');
  await filters.click('view', 'node');
  await filters.click('node-sub', 'auto');
  assert.match(await filters.page.locator('body').innerText(), /剩余流量 50GB/);
  await filters.click('toggle-notice');
  const restored = JSON.parse(await filters.download('save-direct'));
  assert.equal(restored.policy.workbench.restored.length, 1);
  await filters.click('view', 'node');
  await filters.click('node-sub', 'filter');
  await filters.click('f-quick-add', 'global:root:regionCode:equals');
  const comboInput = filters.page.locator('input[data-field="f-tentry:global:1"]');
  await comboInput.fill('日本');
  const menu = filters.page.locator('[data-combo-menu="global:1"]');
  assert.equal(await menu.locator('[data-opt-val="JP"]').count(), 1);
  assert.equal(await menu.locator('[data-opt-val="DE"]').count(), 0);
  assert.match(await menu.locator('[data-opt-val="JP"]').innerText(), /日本[\s\S]*1/);
  await menu.locator('[data-opt-val="JP"]').click();
  await comboInput.fill('de');
  await menu.locator('[data-opt-val="DE"]').click();
  assert.equal(await filters.page.locator('.rule-row').last().locator('.chip').count(), 2);
  await filters.page.locator('[data-field="f-field:global:1"]').selectOption('protocol');
  await filters.page.locator('[data-combo-menu="global:1"] [data-opt-val="socks5"]').click();
  await filters.click('f-apply', 'global');
  const saved = JSON.parse(await filters.download('save-direct'));
  assert.deepEqual(saved.policy.workbench.globalRule.items[1], { field: 'protocol', op: 'equals', values: ['socks5'] });
  await filters.page.close();
  console.log('Notice restoration, country search, multiple selections and attribute save passed');
  await example.click('view', 'settings');
  await example.upload('backup', 'standard-example.json', payload(exampleBackup));
  await example.status('已恢复离线项目');
  await example.click('view', 'group');
  await example.click('navgroup', 'group:Proxy Pool');
  const initialYaml = await example.yaml();

  // Check absent source preserved directly in unified global filter
  await example.click('view', 'node');
  await example.click('node-sub', 'filter');
  assert.match(await example.page.locator('.rule-row .chip').innerText(), /Temporarily absent（未出现）/);

  // Check root regex leaf round-trip & edit directly in unified group filter
  await example.click('view', 'group');
  await example.click('navgroup', 'group:Proxy Pool');
  await example.click('g-filter-toggle', 'Proxy Pool');
  assert.equal(await example.page.locator('.rule-row .chip .mono').textContent(), '^Example ');
  assert.match(await example.page.locator('.foot').innerText(), /离线工作区/);
  assert.ok(await example.act('undo').isDisabled());
  // Edit regex value -> cancel restores clean
  await example.page.locator('.rule-row .chip button').click();
  await example.page.locator('[data-field="f-tentry:group:Proxy Pool:0"]').fill('^Example JP');
  await example.page.locator('[data-field="f-tentry:group:Proxy Pool:0"]').press('Enter');
  await example.click('f-cancel', 'group:Proxy Pool');
  assert.deepEqual(await example.yaml(), initialYaml);

  // Edit and apply regex value
  await example.click('view', 'group');
  await example.click('navgroup', 'group:Proxy Pool');
  await example.page.locator('.rule-row .chip button').click();
  await example.page.locator('[data-field="f-tentry:group:Proxy Pool:0"]').fill('^Example JP');
  await example.page.locator('[data-field="f-tentry:group:Proxy Pool:0"]').press('Enter');
  await example.click('f-apply', 'group:Proxy Pool');
  const groupMembers = data => data['proxy-groups'].find(group => group.name === 'Proxy Pool').proxies;
  assert.deepEqual(groupMembers(await example.yaml()), ['Example JP A']);
  await example.click('undo');
  assert.deepEqual(await example.yaml(), initialYaml);

  await example.click('view', 'group');
  await example.click('navgroup', 'group:Proxy Pool');
  await example.page.locator('.rule-row .chip button').click();
  await example.page.locator('[data-field="f-tentry:group:Proxy Pool:0"]').fill('^Example JP');
  await example.page.locator('[data-field="f-tentry:group:Proxy Pool:0"]').press('Enter');
  await example.click('f-apply', 'group:Proxy Pool');
  const exampleSaved = await example.download('save-direct');
  const savedRule = JSON.parse(exampleSaved).policy.workbench.memberships['Proxy Pool'].rule;
  assert.deepEqual(savedRule, { field: 'name', op: 'regex', values: ['^Example JP'] });
  const exampleReopened = await open();
  await exampleReopened.click('view', 'settings');
  await exampleReopened.upload('backup', 'updated-example.json', exampleSaved);
  await exampleReopened.status('已恢复离线项目');
  assert.deepEqual(groupMembers(await exampleReopened.yaml()), ['Example JP A']);
  await exampleReopened.page.close();
  await example.page.close();

  const migrated = await open();
  await migrated.click('view', 'node');
  await migrated.click('node-sub', 'sources');
  await migrated.page.clock.install();
  await migrated.upload('nodes', 'example.yaml', Object.values(exampleBackup.sources)[0]);
  await migrated.status('已载入节点来源');
  assert.equal(await migrated.page.locator('.notice').getAttribute('data-notice-tone'), 'good');
  await migrated.page.clock.fastForward(6500);
  await migrated.page.locator('.notice').waitFor({ state: 'hidden' });
  await migrated.click('view', 'template');
  await migrated.upload('template', 'native.yaml', payload({
    'proxy-groups': [{ name: 'Converted', type: 'select', 'include-all-proxies': true, filter: 'JP', 'empty-fallback': 'REJECT' }],
    rules: ['MATCH,REJECT'],
  }));
  await migrated.click('template-apply');
  await migrated.status('已应用模板，包含');
  const importNotice = migrated.page.locator('.notice[data-notice-tone="warn"]');
  assert.equal(await importNotice.getAttribute('role'), 'status');
  const nextStep = migrated.page.getByText('可在「订阅输出」查看或导出配置。', { exact: true });
  assert.equal(await nextStep.getAttribute('role'), null, 'Next step must not announce a second import result');
  await migrated.page.clock.fastForward(11000);
  assert.ok(await importNotice.isVisible(), 'Unsaved template warning must remain until dismissed');
  await importNotice.getByRole('button', { name: '关闭提示' }).press('Enter');
  await importNotice.waitFor({ state: 'hidden' });
  assert.match(await migrated.review(), /人工修改 0 项/);
  assert.deepEqual((await migrated.yaml())['proxy-groups'][0].proxies, ['Example JP A']);
  await migrated.page.close();
  console.log('Standard and converted root filters: exact no-op, absent source display, edit, cancel, undo, save and reopen');

  const app = await open();
  const simple = payload({ 'proxy-groups': [{ name: 'Draft group', type: 'select' }], rules: ['MATCH,REJECT'] });
  await app.click('view', 'template');
  await app.upload('template', 'simple.yaml', simple);
  await app.page.getByRole('dialog', { name: '确认模板导入' }).waitFor();
  await app.click('template-apply');
  await app.page.locator('.foot').getByText('已导入，尚未正式保存', { exact: false }).waitFor();
  assert.match(await app.review(), /人工修改 0 项/);
  assert.equal(await app.page.evaluate(() => !dispatchEvent(new Event('beforeunload', { cancelable: true }))), true);
  await app.click('view', 'matrix');
  assert.equal(await app.page.locator('.pendingadd,.pendingremove').count(), 0);
  await app.click('undo');
  assert.match(await app.page.locator('.foot').innerText(), /尚未载入模板/);
  assert.equal(await app.page.evaluate(() => dispatchEvent(new Event('beforeunload', { cancelable: true }))), true);

  const rawTemplate = payload({
    proxies: [node],
    'proxy-providers': {
      Remote: { type: 'http', url: 'http://127.0.0.1:1/unread', path: 'not-read' },
      Disk: { type: 'file', path: 'not-read' },
      Inline: { type: 'inline', payload: [proxy('Ignored inline', 1120)] },
    },
    'proxy-groups': [
      { name: 'Nested 🧭', type: 'select', proxies: ['DIRECT', node.name, 'REJECT'] },
      { name: 'Deferred', type: 'select', proxies: ['Nested 🧭', names.name, 'REJECT'] },
      { name: 'Complex', type: 'select', proxies: ['Deferred'], 'include-all-proxies': true, 'exclude-filter': '(?=JP)' },
    ],
    'x-private-fixture': { keep: 'base semantic' }, rules: ['MATCH,REJECT'],
  });
  await app.click('view', 'template');
  await app.upload('template', 'raw.yaml', rawTemplate);
  await app.page.getByRole('dialog', { name: '确认模板导入' }).waitFor();
  assert.match(await app.page.locator('.drawerbody').innerText(), /移除 3 个节点 Provider/);
  await app.page.getByRole('combobox', { name: '顶层节点处理方式' }).selectOption('yes');
  await app.page.getByText('已选为独立离线来源', { exact: false }).waitFor();
  await app.click('template-apply');
  await app.status('已应用模板并提取离线来源');
  assert.match(await app.review(), /人工修改 0 项/);
  await app.click('view', 'group');
  await app.click('navgroup', 'group:Deferred');
  assert.match(await app.page.locator('.workspace-main').innerText(), /Deferred A/);
  await app.click('view', 'output');
  await app.click('preview-mode', 'yaml');
  assert.equal(await app.page.locator('[data-output-state]').first().getAttribute('data-output-state'), 'blocked');
  const draft = JSON.parse(await app.download('export-draft'));
  assert.equal(draft.kind, 'proxy-workflow-standard-draft');
  assert.deepEqual(draft.policy.workbench.pendingImport, ['Deferred', 'Complex']);
  assert.deepEqual(Object.keys(parseTemplate(Object.values(draft.sources)[0])), ['proxies']);
  assert.deepEqual(parseTemplate(draft.baseText)['x-private-fixture'], { keep: 'base semantic' });
  assert.ok(!Object.hasOwn(parseTemplate(draft.baseText), 'proxy-providers'));
  assert.deepEqual(parseTemplate(Object.values(draft.sources)[0]).proxies.map(item => item.name), [node.name]);

  const resumed = await open();
  await resumed.click('view', 'settings');
  await resumed.upload('backup', 'unfinished.json', payload(draft));
  await resumed.status('已恢复未验证草稿');
  await resumed.click('view', 'node');
  await resumed.click('node-sub', 'sources');
  await resumed.upload('nodes', 'deferred.yaml', payload({ proxies: [names], 'x-unrelated': 'discard' }));
  await resumed.status('已载入节点来源');
  assert.match(await resumed.review(), /人工修改 0 项/);
  await resumed.click('view', 'group');
  await resumed.click('navgroup', 'group:Deferred');
  await resumed.click('import-references');
  assert.match(await resumed.page.locator('.drawerbody').innerText(), /可绑定 · deferred.yaml/);
  await resumed.click('import-bind');
  assert.equal(await resumed.act('import-references').count(), 0);
  await resumed.click('navgroup', 'group:Complex');
  await resumed.click('import-resolve');
  assert.equal(await resumed.act('import-resolve').count(), 0);
  await resumed.click('undo');
  assert.equal(await resumed.act('import-resolve').count(), 1);
  await resumed.click('import-resolve');
  const finished = await resumed.yaml();
  assert.deepEqual(finished['proxy-groups'].map(group => group.proxies),
    [['DIRECT', node.name, 'REJECT'], ['Nested 🧭', names.name, 'REJECT'], ['Deferred']]);

  await resumed.click('view', 'template');
  await resumed.upload('template', 'replacement.yaml', simple);
  await resumed.page.getByRole('dialog', { name: '应用 YAML 模板' }).waitFor();
  await resumed.page.keyboard.press('Escape');
  assert.deepEqual(await resumed.yaml(), finished);
  await resumed.click('view', 'template');
  await resumed.upload('template', 'replacement.yaml', simple);
  await resumed.click('template-apply');
  await resumed.click('undo');
  assert.deepEqual(await resumed.yaml(), finished);
  const backup = JSON.parse(await resumed.download('save-direct'));
  assert.deepEqual(Object.keys(parseTemplate(backup.sources['deferred.yaml'])), ['proxies']);
  assert.match(await resumed.page.locator('.foot').innerText(), /已发起下载/);
  await resumed.click('backup-confirm');
  assert.match(await resumed.page.locator('.foot').innerText(), /离线工作区/);

  const preview = await open();
  const policy = freshPolicy();
  for (const [index, current] of [node, names].entries()) {
    await preview.click('view', 'node');
    await preview.click('node-sub', 'sources');
    const snapshot = { ...emptySnapshot(policy), capturedAt: new Date(1700000000000 + index * 1000).toISOString(),
      nodes: await parseNodeObjects([current], 'Fixture') };
    await preview.upload('snapshot', 'preview.json', payload(projectSnapshot(snapshot)));
    await preview.status('已导入脱敏快照');
    await preview.click('node-sub', 'list');
    await preview.page.getByRole('button', { name: current.name, exact: true }).first().waitFor();
    assert.match(await preview.page.locator('.foot').innerText(), /尚未载入模板/);
  }
  await preview.page.close();

  // Phase 2 browser checks: file recognition, 35-group reason summary, zero-match auto rule resolve, and mobile 390px layout
  const ux = await open();
  await ux.click('view', 'node');
  await ux.click('node-sub', 'sources');
  await ux.upload('nodes', 'ux.yaml', payload({ proxies: [node, names] }));
  await ux.status('已载入节点来源');
  await ux.click('view', 'template');
  for (const [filename, content, expected] of [
    ['nodes-only.yaml', payload({ proxies: [node] }), /纯节点 YAML/],
    ['rules-only.yaml', payload({ rules: ['MATCH,DIRECT'] }), /规则片段或规则集/],
    ['runtime-only.yaml', payload({ dns: { enable: true }, tun: { enable: false } }), /只找到了运行参数/],
    ['policy.json', JSON.stringify(freshPolicy()), /编排方案或备份文件/],
    ['alias-limit.yaml', [
      'a: &a [x, x, x, x, x, x, x, x, x, x]',
      'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
      'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]',
      'proxy-groups: []',
    ].join('\n'), /YAML 引用展开超限/],
  ]) {
    await ux.upload('template', filename, content);
    await ux.page.locator('.notice').filter({ hasText: expected }).waitFor();
    await ux.click('dismiss-notice');
  }
  const large = {
    'proxy-groups': [
      ...Array.from({ length: 30 }, (_, i) => ({ name: 'Excl-' + i, type: 'select', 'include-all': true, 'exclude-filter': 'HK', 'empty-fallback': 'REJECT' })),
      ...Array.from({ length: 5 }, (_, i) => ({ name: 'Regex-' + i, type: 'select', 'include-all': true, filter: '(?=JP)', 'empty-fallback': 'REJECT' })),
    ],
    rules: ['MATCH,Excl-0'],
  };
  await ux.upload('template', 'large35.yaml', payload(large));
  await ux.page.getByRole('dialog', { name: '确认模板导入' }).waitFor();
  const largeText = await ux.page.locator('.drawerbody').innerText();
  assert.match(largeText, /还有 35 个组需配置/);
  assert.match(largeText, /30 个组 · 原排除条件需要完整重配/);
  assert.match(largeText, /5 个组 · 名称表达式超出已验证的字面量范围/);
  assert.match(largeText, /查看全部 35 个策略组明细/);
  assert.equal(await ux.page.locator('.drawerbody > .stack-sm > .stack-sm > details.panelbox').count(), 1);
  await ux.page.setViewportSize({ width: 390, height: 800 });
  assert.ok(await ux.page.evaluate(() => document.documentElement.scrollWidth <= 390));
  assert.ok(await ux.act('template-apply').isVisible());
  await ux.click('template-apply');
  await ux.page.setViewportSize({ width: 1290, height: 850 });
  await ux.page.getByText(/还有 35 个组需配置/).first().waitFor();

  // Replacing an unconverted filter is explicit, a single action, and undoable.
  await ux.click('view', 'group');
  await ux.click('navgroup', 'group:Excl-0');
  await ux.click('g-filter-toggle', 'Excl-0');
  await ux.page.locator('[data-field="g-auto-enabled:Excl-0"]').check();
  assert.match(await ux.act('f-replace', 'group:Excl-0').innerText(), /替换原条件/);
  await ux.click('f-replace', 'group:Excl-0');
  assert.doesNotMatch(await ux.page.locator('.detail-pane').innerText(), /核对原模板成员/);
  await ux.click('undo');
  assert.match(await ux.page.locator('.detail-pane').innerText(), /核对原模板成员/);
  await ux.click('view', 'template');

  // Editing only a runtime field on the current template hides 0-added/0-removed noise
  await ux.page.locator('#template-yaml-editor').fill(
    await ux.page.locator('#template-yaml-editor').inputValue() + '\nmixed-port: 9988\n',
  );
  await ux.click('template-check');
  const editDialog = await ux.page.locator('.drawerbody').innerText();
  assert.match(editDialog, /涉及字段 · mixed-port/);
  assert.doesNotMatch(editDialog, /0 个新增组/);
  await ux.click('close');

  // A renamed hidden child remains searchable and is never eligible for duplicate selection.
  await ux.click('view', 'template');
  await ux.upload('template', 'rename.yaml', payload({
    'proxy-groups': [{ name: 'Parent', type: 'select', proxies: ['Old Auto'] },
      { name: 'Old Auto', type: 'url-test', hidden: true, proxies: ['DIRECT'] }],
    rules: ['MATCH,Parent'],
  }));
  await ux.click('template-apply');
  await ux.click('view', 'group');
  await ux.click('navgroup', 'group:Old Auto');
  await ux.click('editgroup', 'group:Old Auto');
  await ux.page.locator('.drawerbody input[data-field="name"]').fill('New Auto');
  await ux.click('group-apply');
  await ux.click('navgroup', 'group:Parent');
  assert.match(await ux.page.locator('[data-anchor="member:New Auto"]').innerText(), /原名 Old Auto.*客户端隐藏/);
  await ux.click('addmember', 'group:Parent');
  for (const query of ['Old Auto', 'New Auto']) {
    await ux.page.locator('.drawerbody input[data-field="query"]').fill(query);
    const child = ux.page.getByRole('checkbox', { name: 'New Auto', exact: true });
    assert.ok(await child.isDisabled() && await child.isChecked());
    assert.match(await ux.page.locator('.drawerbody').innerText(), /已在本组/);
  }
  await ux.click('close');
  assert.deepEqual((await ux.yaml())['proxy-groups'][0].proxies, ['New Auto']);
  await ux.click('view', 'template');

  // Blank structure groups automatically fall back to REJECT without blocking, and accept auto rules cleanly.
  const twoBlank = payload({ 'proxy-groups': [{ name: 'RuleZero', type: 'select' }, { name: 'AutoFallback', type: 'select' }], rules: ['MATCH,RuleZero'] });
  await ux.upload('template', 'blank2.yaml', twoBlank);
  await ux.page.getByText(/2 个策略组暂无成员，可以保存/).first().waitFor();
  await ux.click('template-apply');
  assert.deepEqual((await ux.yaml())['proxy-groups'].map(g => g.proxies), [['REJECT'], ['REJECT']]);
  await ux.click('view', 'group');
  await ux.click('navgroup', 'group:RuleZero');
  assert.equal(await ux.act('import-resolve').count(), 0);
  assert.equal(await ux.act('import-reject').count(), 0);
  await ux.click('g-filter-toggle', 'RuleZero');
  await ux.page.locator('input[data-field="g-auto-enabled:RuleZero"]').check();
  await ux.click('f-quick-add', 'group:RuleZero:root:source:equals');
  const op = ux.page.locator('[data-field="f-op:group:RuleZero:0"]');
  const options = ux.page.locator('[data-combo-menu="group:RuleZero:0"]');
  await options.waitFor();
  await op.focus();
  await op.selectOption('not-equals');
  assert.equal(await op.inputValue(), 'not-equals');
  assert.equal(await options.isVisible(), false);
  // Changing a <select> must NOT refocus the replaced <select>, otherwise iPadOS Safari re-opens the native menu.
  assert.equal(await ux.page.evaluate(() => document.activeElement?.tagName), 'BODY');
  await ux.page.locator('[data-field="f-field:group:RuleZero:0"]').selectOption('name');
  await ux.page.locator('[data-field="f-tentry:group:RuleZero:0"]').fill('NoSuchNode');
  await ux.page.locator('[data-field="f-tentry:group:RuleZero:0"]').press('Enter');
  await ux.click('f-apply', 'group:RuleZero');
  assert.doesNotMatch(await ux.page.locator('.detail-pane').innerText(), /请手动添加成员|核对原模板成员/);
  const resolvedYaml = await ux.yaml();
  assert.deepEqual(resolvedYaml['proxy-groups'].map(g => g.proxies), [['REJECT'], ['REJECT']]);

  // Pending url-test group must NOT offer sticky manual import-reject, and import-keep-empty
  // resolves pendingImport cleanly so derived REJECT vanishes once a real node is added.
  await ux.click('view', 'template');
  await ux.upload('template', 'pending-ut.yaml', payload({
    'proxy-providers': { Remote: { type: 'http', url: 'https://example.invalid/nodes.yaml' } },
    'proxy-groups': [{ name: 'AutoPending', type: 'url-test', use: ['Remote'], url: 'https://www.gstatic.com/generate_204', interval: 300 }],
    rules: ['MATCH,AutoPending'],
  }));
  await ux.click('template-apply');
  await ux.click('view', 'group');
  await ux.click('navgroup', 'group:AutoPending');
  assert.equal(await ux.act('import-reject').count(), 0, 'url-test must not offer sticky manual import-reject');
  assert.equal(await ux.act('import-keep-empty').count(), 1, 'pending url-test should offer import-keep-empty');
  await ux.click('import-keep-empty', 'group:AutoPending');
  assert.deepEqual((await ux.yaml())['proxy-groups'].find(g => g.name === 'AutoPending').proxies, ['REJECT']);
  await ux.click('view', 'group');
  await ux.click('navgroup', 'group:AutoPending');
  await ux.click('addmember', 'group:AutoPending');
  await ux.page.locator('.drawerbody').getByRole('checkbox', { name: node.name, exact: true }).check();
  await ux.click('picker-apply');
  assert.deepEqual((await ux.yaml())['proxy-groups'].find(g => g.name === 'AutoPending').proxies, [node.name]);

  // Deleting a strategy group referenced by Proxy automatically cleans up Proxy's reference and supports undo.
  await ux.click('view', 'template');
  await ux.upload('template', 'del-ref.yaml', payload({
    'proxy-groups': [
      { name: 'Proxy', type: 'select', proxies: ['HK', 'KR', 'DIRECT'] },
      { name: 'HK', type: 'select', proxies: ['DIRECT'] },
      { name: 'KR', type: 'select', proxies: ['DIRECT'] },
    ],
    rules: ['MATCH,Proxy'],
  }));
  await ux.click('template-apply');
  await ux.click('view', 'group');
  await ux.click('navgroup', 'group:KR');
  await ux.click('editgroup', 'group:KR');
  await ux.click('delgroup', 'KR');
  assert.match(await ux.page.locator('.drawerbody').innerText(), /将自动从 Proxy 移除对「KR」的引用/);
  await ux.click('confirm');
  await ux.click('navgroup', 'group:Proxy');
  assert.equal(await ux.page.locator('[data-anchor="member:KR"]').count(), 0);
  assert.deepEqual((await ux.yaml())['proxy-groups'].find(g => g.name === 'Proxy').proxies, ['HK', 'DIRECT']);
  await ux.click('undo');
  assert.deepEqual((await ux.yaml())['proxy-groups'].find(g => g.name === 'Proxy').proxies, ['HK', 'KR', 'DIRECT']);

  // Filtered endpoints can be composed without changing the global rule or adding exceptions.
  await ux.click('view', 'node');
  await ux.click('node-sub', 'filter');
  await ux.click('f-quick-add', 'global:root:source:equals');
  await ux.page.locator('[data-field="f-field:global:0"]').selectOption('name');
  await ux.page.locator('[data-field="f-op:global:0"]').selectOption('not-equals');
  await ux.page.locator('[data-field="f-tentry:global:0"]').fill(node.name);
  await ux.page.locator('[data-field="f-tentry:global:0"]').press('Enter');
  await ux.page.locator('[data-field="f-tentry:global:0"]').fill(names.name);
  await ux.page.locator('[data-field="f-tentry:global:0"]').press('Enter');
  await ux.click('f-apply', 'global');
  await ux.click('node-sub', 'list');
  await ux.click('togglefiltered');
  await ux.page.getByRole('button', { name: node.name, exact: true }).first().click();
  await ux.page.locator('select[data-field="inline-node-role"]').selectOption('landing');
  for (const cancel of [true, false]) {
    await ux.click('newline');
    await ux.click('choosefront');
    await ux.page.locator('.drawerbody').getByRole('radio', { name: names.name, exact: true }).check();
    await ux.click('picker-apply');
    assert.match(await ux.page.locator('[data-testid="line-paused-preview"]').innerText(), /落地和前置/);
    if (cancel) {
      await ux.click('close');
      assert.equal(await ux.page.locator('[data-testid="global-allow-banner"]').count(), 0);
    }
  }
  await ux.click('line-apply');
  await ux.click('node-sub', 'lines');
  assert.match(await ux.page.locator('.detail-pane').innerText(), /已暂停/);
  // Pre-assign the paused line directly to Proxy before filter is relaxed; resumes into Proxy automatically without second edit!
  await ux.page.locator('[data-act="line-assign"]').click();
  await ux.page.locator('input[data-assign-group="Proxy"]').check();
  await ux.click('line-assign-apply');
  assert.match(await ux.page.locator('.detail-pane').innerText(), /所在策略组\s*1/);
  await ux.click('view', 'group');
  await ux.click('navgroup', 'group:Proxy');
  assert.match(await ux.page.locator('.detail-pane').innerText(), /暂未生效（1）/);
  await ux.click('view', 'node');
  await ux.click('node-sub', 'filter');
  assert.equal(await ux.page.locator('[data-testid="global-allow-list"]').count(), 0);
  await ux.click('f-disable', 'global');
  const resumedChain = await ux.yaml();
  const resumedProxy = resumedChain.proxies.find(proxy => proxy['dialer-proxy'] === names.name);
  assert.ok(resumedProxy);
  assert.ok(resumedChain['proxy-groups'].find(g => g.name === 'Proxy').proxies.includes(resumedProxy.name));
  assert.ok(!resumedChain.proxies.some(proxy => proxy.name === node.name));
  await ux.click('view', 'issues');
  assert.equal(await ux.page.locator('.diag-stat strong').first().innerText(), '0');
  await ux.page.close();

  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log('Standard offline: direct template, first-import zero manual changes, import summary, undo, extraction, pending draft restore and reconfiguration, deferred references, file recognition, 35-group summary, mobile layout, zero-match auto resolve, same-profile snapshot replacement, and zero HTTP requests');
} finally {
  await browser.close();
}
