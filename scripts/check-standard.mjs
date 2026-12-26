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
  const exampleBase = await readFile(new URL('../examples/standard-base.yaml', import.meta.url), 'utf8');
  const examplePolicy = JSON.parse(await readFile(new URL('../examples/standard-policy.json', import.meta.url), 'utf8'));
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
  assert.match(await example.page.locator('.foot').innerText(), /正式方案已保存/);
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
  await migrated.upload('nodes', 'example.yaml', Object.values(exampleBackup.sources)[0]);
  await migrated.status('已载入节点来源');
  await migrated.click('view', 'template');
  await migrated.upload('template', 'native.yaml', payload({
    'proxy-groups': [{ name: 'Converted', type: 'select', 'include-all-proxies': true, filter: 'JP', 'empty-fallback': 'REJECT' }],
    rules: ['MATCH,REJECT'],
  }));
  await migrated.click('template-apply');
  await migrated.status('已应用基础 YAML');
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
  assert.match(await app.page.locator('.foot').innerText(), /正式方案已保存/);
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
  await app.status('已应用基础 YAML');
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
  await resumed.page.getByRole('dialog', { name: '应用 YAML 模板候选' }).waitFor();
  await resumed.page.keyboard.press('Escape');
  assert.deepEqual(await resumed.yaml(), finished);
  await resumed.click('view', 'template');
  await resumed.upload('template', 'replacement.yaml', simple);
  await resumed.click('template-apply');
  await resumed.click('undo');
  assert.deepEqual(await resumed.yaml(), finished);
  const backup = JSON.parse(await resumed.download('save-direct'));
  assert.deepEqual(Object.keys(parseTemplate(backup.sources['deferred.yaml'])), ['proxies']);
  assert.match(await resumed.page.locator('.foot').innerText(), /正式方案已保存/);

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
    assert.match(await preview.page.locator('.foot').innerText(), /正式方案已保存/);
  }

  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log('Standard offline: direct template, first-import zero manual changes, import summary, undo, extraction, pending draft restore and reconfiguration, deferred references, same-profile snapshot replacement, and zero HTTP requests');
} finally {
  await browser.close();
}
