import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { parse } from 'yaml';
import { stableNodeId } from '../src/identity.mjs';
import { sourceResourceId } from '../src/resources.mjs';

const root = new URL('../', import.meta.url);
const html = fileURLToPath(new URL('dist/editor.html', root));
const chrome = process.env.PW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = process.env.PW_WEBKIT ? await webkit.launch() : await chromium.launch({ executablePath: chrome, headless: true });
const work = await mkdtemp(join(tmpdir(), 'workbench-browser-'));
const errors = [];
const calls = [];
const base = 'mixed-port: 17899\nproxy-groups:\n  - {name: Daily, type: select, proxies: [REJECT]}\n  - {name: Entry, type: select, proxies: [REJECT]}\nrules: ["MATCH,Daily", "MATCH,REJECT"]\n';
const proxy = (name, port) => ({ name, type: 'socks5', server: '192.0.2.10', port });
const nodeText = JSON.stringify({ proxies: [proxy('日本 Alpha', 1001), proxy('美国 Bravo', 1002),
  proxy('测试 JP', 1003), ...Array.from({ length: 105 }, (_, index) =>
    proxy('欧洲 ' + String(index + 1).padStart(3, '0') + ' 长节点名称'.repeat(15), 1200 + index))],
  dns: { enable: true }, 'proxy-groups': [{ name: 'Ignored', type: 'select' }] });

try {
  const context = await browser.newContext({ acceptDownloads: true, offline: !process.env.PW_WEBKIT,
    viewport: { width: 1280, height: 850 } });
  await context.route(/^https?:/, route => route.abort());
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url())) calls.push(request.url()); });
  page.on('dialog', dialog => dialog.accept());
  page.setDefaultTimeout(6000);
  const action = (name, id) => page.locator(`button[data-act="${name}"]${id === undefined ? '' : `[data-id="${id}"]`}:visible`).first();
  const click = (...args) => action(...args).click();
  const field = name => page.locator(`[data-field="${name}"]:visible`).first();
  const body = () => page.locator('.drawerbody');
  const main = () => page.locator('.workspace-main');
  const contains = async (locator, text) => {
    await locator.filter({ hasText: new RegExp(text) }).waitFor();
    assert.match(await locator.innerText(), new RegExp(text));
  };
  const upload = (key, name, text) => page.locator(`[data-file="${key}"]`).setInputFiles({
    name, mimeType: 'text/plain', buffer: Buffer.from(text),
  });
  const getDownload = async name => {
    const [download] = await Promise.all([page.waitForEvent('download'), click(name)]);
    return readFile(await download.path(), 'utf8');
  };

  await page.goto(pathToFileURL(html).href);
  await click('view', 'template');
  await upload('template', 'base.yaml', base);
  await click('template-apply');
  await click('view', 'group');
  await contains(main(), 'Daily');
  await click('view', 'node');
  await click('node-sub', 'sources');
  await upload('nodes', 'example.yaml', nodeText);
  await contains(main(), '108 个去重节点');
  await click('view', 'group');
  assert.equal(await action('navgroup', 'group:Ignored').count(), 0);
  console.log('PASS independent offline node YAML and template, representative 108-node fixture');

  await click('view', 'node');
  await click('node-sub', 'filter');
  await click('f-quick-add', 'global:root:source:equals');
  assert.ok(await action('f-apply', 'global').isDisabled());
  await page.locator('[data-combo-menu="global:0"] [data-opt-val="example.yaml"]').click();
  assert.ok(await action('f-apply', 'global').isEnabled());
  await click('f-cond-remove', 'global:0');
  await click('f-quick-add', 'global:root:name:not-contains');
  await field('f-tentry:global:0').fill('测试');
  await field('f-tentry:global:0').press('Enter');
  await contains(main(), '107 / 108');
  await click('f-apply', 'global');

  await click('view', 'group');
  await click('g-filter-toggle', 'Daily');
  await field('g-auto-enabled:Daily').check();
  await click('f-quick-add', 'group:Daily:root:name:contains');
  await field('f-tentry:group:Daily:0').fill('日本');
  await field('f-tentry:group:Daily:0').press('Enter');
  await contains(main(), '1 / 108');
  await click('f-cond-group', 'group:Daily:root');
  await field('f-tentry:group:Daily:1.0').fill('美国');
  await field('f-tentry:group:Daily:1.0').press('Enter');
  await click('f-cond-add', 'group:Daily:1');
  await field('f-tentry:group:Daily:1.1').fill('日本');
  await field('f-tentry:group:Daily:1.1').press('Enter');
  await field('f-logic:group:Daily:root').selectOption('or');
  await click('f-apply', 'group:Daily');
  await click('g-filter-toggle', 'Daily');
  await contains(main(), '美国 Bravo');
  console.log('PASS independent input, current-name conditions, source scope and nested AND/OR apply');

  await click('removemember', '美国 Bravo');
  assert.equal(await action('removemember', '美国 Bravo').count(), 0);
  await click('g-filter-toggle', 'Daily');
  await field('f-show:group:Daily').selectOption('unmatched');
  await contains(main(), '已人工排除');
  await click('g-filter-toggle', 'Daily');
  await click('addmember', 'group:Daily');
  await body().getByRole('checkbox', { name: '美国 Bravo' }).check();
  await click('picker-apply');
  await click('membersort', 'group:Daily');
  await click('down', '0');
  await click('sort-apply');
  await click('view', 'matrix');
  assert.equal(await page.locator('thead th').count(), 3);
  assert.ok(await page.locator('.pendingadd').count() >= 2);
  await click('mxedit');
  await click('mxreview');
  await click('mxapply');
  console.log('PASS stable manual exclusion, picker, order and direct assignment overview');

  await click('view', 'node');
  await click('node-sub', 'list');
  await page.locator('.sidelist').getByRole('button', { name: '美国 Bravo', exact: true }).click();
  await click('editnode');
  await field('name').fill('测试 Bravo');
  await contains(body(), '将被全局筛选排除');
  await click('node-apply');
  await click('confirm');
  await contains(main(), '已被全局筛选排除');
  await click('undo');
  await contains(main(), '美国 Bravo');
  await field('inline-node-role').selectOption('all');
  await click('newline');
  await click('choosefront');
  await body().getByRole('radio', { name: '日本 Alpha' }).check();
  await click('picker-apply');
  await click('line-apply');
  await contains(main(), '美国 Bravo · 链式');
  console.log('PASS live rename preview, undo, usage and fixed-front chain');

  await click('view', 'output');
  await click('preview-mode', 'yaml');
  const preview = await page.locator('.code-preview').innerText();
  assert.match(preview, /dialer-proxy: 日本 Alpha/);
  assert.equal(parse(preview).dns, undefined);
  const yaml = await getDownload('download-yaml');
  assert.equal(yaml.trim(), preview.trim());
  assert.ok(parse(yaml).proxies.length > 100);
  if (process.env.PW_MIHOMO) {
    const target = join(work, 'config.yaml');
    await writeFile(target, yaml);
    execFileSync(process.env.PW_MIHOMO, ['-t', '-d', work, '-f', target], { stdio: 'pipe' });
  }
  const backup = JSON.parse(await getDownload('save-direct'));
  assert.equal(backup.kind, 'proxy-workflow-backup');
  assert.equal(backup.policy.schemaVersion, 2);
  await contains(page.locator('.foot'), '已发起下载');
  assert.ok(await action('undo').isEnabled());
  assert.ok(await action('save-direct').isEnabled());
  await click('backup-confirm');
  assert.ok(await action('save-direct').isDisabled());
  await click('view', 'matrix');
  assert.equal(await page.locator('.pendingadd').count(), 0);
  console.log('PASS complete YAML preview/download, Mihomo check when configured, real local backup and saved state');

  const restored = await context.newPage();
  restored.on('dialog', dialog => dialog.accept());
  await restored.goto(pathToFileURL(html).href);
  await restored.locator('button[data-act="view"][data-id="settings"]').click();
  await restored.locator('[data-file="backup"]').setInputFiles({
    name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)),
  });
  await restored.getByText('已恢复离线项目').waitFor();
  await restored.locator('button[data-act="view"][data-id="output"]').click();
  await restored.locator('button[data-act="preview-mode"][data-id="yaml"]').click();
  assert.deepEqual(parse(await restored.locator('.code-preview').innerText()), parse(yaml));
  console.log('PASS complete backup restore produces identical runtime config');
  await restored.locator('button[data-act="view"][data-id="template"]').click();
  await restored.locator('[data-file="template"]').setInputFiles({
    name: 'replacement.yaml', mimeType: 'text/plain', buffer: Buffer.from(base),
  });
  const apply = restored.locator('button[data-act="template-apply"]');
  assert.ok(await apply.isDisabled());
  await restored.locator('button[data-act="template-members"][data-id="keep"]').click();
  await apply.click();
  await restored.getByRole('status').getByText('已应用模板，包含').waitFor();
  await restored.locator('button[data-act="view"][data-id="output"]').click();
  await restored.locator('button[data-act="preview-mode"][data-id="yaml"]').click();
  const replacement = parse(await restored.locator('.code-preview').innerText());
  // Reimporting the original REJECT stub must not drop Daily's independent automatic rule or manual order.
  assert.deepEqual(replacement['proxy-groups'], parse(yaml)['proxy-groups']);
  assert.deepEqual(replacement['proxy-groups'][0].proxies, ['日本 Alpha', 'REJECT', '美国 Bravo']);
  assert.ok(replacement.proxies.some(p => p['dialer-proxy'] === '日本 Alpha'));
  assert.ok(!replacement.proxies.some(p => p.name === '测试 JP'));
  console.log('PASS reapplying an identical template preserves compatible group intent, global rule and fixed-node chains');

  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ colorScheme: width === 768 ? 'dark' : 'light' });
    await click('changes');
    const footer = page.locator('.drawerfoot');
    await footer.scrollIntoViewIfNeeded();
    assert.ok(await footer.isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.equal(await page.getByRole('dialog').getAttribute('aria-modal'), 'true');
    await page.keyboard.press('Escape');
  }
  console.log('PASS responsive 390/768/1280, light/dark, and keyboard dismissal');

  await page.reload();
  await click('view', 'template');
  await upload('template', 'base.yaml', base);
  await click('template-apply');
  await click('view', 'group');
  await contains(main(), 'Daily');
  const twin = proxy('源 A', 9876);
  const uploadSource = (id, node) => upload('nodes', id, JSON.stringify({ proxies: [node] }));
  await click('view', 'node');
  await click('node-sub', 'sources');
  await uploadSource('A', twin);
  await contains(page.getByRole('status'), '节点来源 · A');
  await uploadSource('B', { ...twin, name: '源 B' });
  await contains(main(), '2 条记录 · 去重后 1 个节点');
  await click('browse-source', 'B');
  await contains(main(), 'A、B');
  assert.equal(await page.locator('.sidelist [data-act="navnode"]').count(), 1);

  const id = await stableNodeId(twin);
  const legacyPolicy = { schemaVersion: 2, profileId: 'local', identityVersion: 'native-sha256-v1', revision: 1,
    groups: {}, workbench: { resourceIdentity: 'source-v1', memberships: { Daily: { fixed: ['REJECT'] }, Entry: { fixed: ['REJECT'] } },
      names: { [await sourceResourceId(id, 'A')]: '名称甲', [await sourceResourceId(id, 'B')]: '名称乙' } } };
  await click('view', 'settings');
  await upload('policy', 'legacy-policy.json', JSON.stringify(legacyPolicy));
  await contains(page.getByRole('status'), '已导入配置方案');
  await click('view', 'node');
  await click('node-sub', 'sources');
  await click('migrate-resources');
  await contains(body(), '不同的显示名称');
  assert.ok(await action('migrate-apply').isDisabled());
  await page.keyboard.press('Escape');
  await click('browse-source', 'B');
  await click('editnode');
  await field('name').fill('源 B');
  await click('node-apply');
  await click('node-sub', 'sources');
  await click('migrate-resources');
  await contains(body(), '2 → 1 个原始节点');
  await click('migrate-apply');
  await contains(page.getByRole('status'), '已应用迁移，待保存方案');
  await click('browse-source', 'B');
  await contains(main(), '名称甲');
  console.log('PASS multi-source editing and visible legacy conflict, correction and migration');

  assert.deepEqual(errors, []);
  assert.deepEqual(calls, []);
  console.log('PASS zero HTTP requests and script errors');
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
