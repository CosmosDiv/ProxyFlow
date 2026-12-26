import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { parse } from 'yaml';

const html = new URL('../dist/editor.html', import.meta.url);
const shots = process.env.PW_EXPERIENCE_SHOTS;
const work = await mkdtemp(join(tmpdir(), 'pw-experience-'));
const browser = process.env.PW_WEBKIT ? await webkit.launch() : await chromium.launch({
  executablePath: process.env.PW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
});
const group = '日常 · 移出 <分组>';
const mixedName = '样例 · 加入 </div><svg> ' + '长'.repeat(85);
const proxy = { name: mixedName, type: 'socks5', server: '192.0.2.60', port: 1080 };
const template = JSON.stringify({
  'proxy-groups': [
    { name: group, type: 'select', proxies: ['REJECT', 'PASS', 'COMPATIBLE'] },
    { name: '自动', type: 'fallback', proxies: ['DIRECT'], url: 'http://127.0.0.1:1/fixture' },
    { name: '原生组', type: 'select', proxies: ['REJECT'], use: ['Fixture'] },
    { name: '前置外层', type: 'select', proxies: ['原生组'] },
  ],
  'proxy-providers': { Fixture: { type: 'inline', payload: [{ ...proxy, name: 'Provider 节点', port: 1081 }] } },
  rules: ['MATCH,' + group],
});
const status = (page, text) => page.getByRole('status').getByText(text, { exact: false }).waitFor();
const action = (page, name, id) => page.locator(`button[data-act="${name}"]${id ? `[data-id="${id}"]` : ''}:visible`).first();
const click = (page, ...args) => action(page, ...args).click();
const field = (page, id) => page.locator(`[data-field="${id}"]:visible`).first();
const upload = (page, id, filename, text) => page.locator(`[data-file="${id}"]`).setInputFiles({
  name: filename, mimeType: 'text/plain', buffer: Buffer.from(text),
});
const output = async page => {
  await click(page, 'view', 'output');
  await click(page, 'preview-mode', 'yaml');
  return page.locator('.code-preview').innerText();
};
const requests = [];
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1200, height: 820 }, acceptDownloads: true });
  await context.route(/^https?:/, route => route.abort());
  const go = async (url = html.href) => {
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    page.on('dialog', dialog => dialog.accept());
    page.setDefaultTimeout(8000);
    await page.goto(url);
    return page;
  };
  const inputs = async page => {
    await click(page, 'view', 'settings');
    await upload(page, 'policy', 'legacy.json', JSON.stringify({ schemaVersion: 2, profileId: 'local',
      identityVersion: 'native-sha256-v1', revision: 1, groups: {}, workbench: { resourceIdentity: 'connection-v1' } }));
    await status(page, '已导入配置方案');
    await click(page, 'view', 'template');
    await upload(page, 'template', 'template.yaml', template);
    await status(page, '已载入配套模板');
    await click(page, 'view', 'node');
    await click(page, 'node-sub', 'sources');
    await upload(page, 'nodes', '来源 · 加入', JSON.stringify({ proxies: [proxy] }));
    await status(page, '已载入节点来源');
    await click(page, 'view', 'group');
  };
  const page = await go();
  await click(page, 'view', 'output');
  assert.equal(await page.locator('[data-output-state]').first().getAttribute('data-output-state'), 'no-template');
  await inputs(page);

  await click(page, 'addmember');
  await field(page, 'scope').selectOption('builtin');
  assert.equal(await page.getByRole('checkbox', { name: 'PASS-RULE', exact: true }).count(), 0);
  await page.getByRole('checkbox', { name: 'DIRECT', exact: true }).check();
  await page.getByRole('checkbox', { name: 'REJECT-DROP', exact: true }).check();
  if (shots) {
    await mkdir(shots, { recursive: true });
    await page.screenshot({ path: join(shots, 'experience-033-builtins.png') });
  }
  await click(page, 'picker-apply');
  await click(page, 'membersort');
  await click(page, 'up', '4');
  await click(page, 'sort-apply');
  await click(page, 'view', 'matrix');
  await field(page, 'matrixScope').selectOption('builtin');
  await click(page, 'mxedit');
  const cell = (name, groupName) => page.getByRole('checkbox', { name: name + ' · ' + groupName, exact: true });
  assert.ok(await cell('REJECT-DROP', '自动').isDisabled());
  assert.ok(await cell('DIRECT', '原生组').isDisabled());
  await cell('PASS', group).uncheck();
  await click(page, 'mxreview');
  assert.match(await page.locator('[data-change="leave"]').innerText(), /移出成员/);
  await click(page, 'mxapply');

  const yaml = await output(page);
  assert.deepEqual(parse(yaml)['proxy-groups'][0].proxies, ['REJECT', 'COMPATIBLE', 'REJECT-DROP', 'DIRECT']);
  assert.deepEqual(parse(yaml).rules, ['MATCH,' + group]);
  if (process.env.PW_MIHOMO) {
    const config = join(work, 'generated.yaml');
    await writeFile(config, yaml);
    execFileSync(process.env.PW_MIHOMO, ['-t', '-d', work, '-f', config], { stdio: 'pipe' });
  }
  const [download] = await Promise.all([page.waitForEvent('download'), click(page, 'save-direct')]);
  const restored = await go();
  await click(restored, 'view', 'settings');
  await upload(restored, 'backup', 'restore.json', await readFile(await download.path(), 'utf8'));
  await status(restored, '已恢复离线项目');
  assert.equal(await output(restored), yaml);
  await restored.close();
  console.log('PASS built-ins enter or leave fixed memberships in picker and matrix, retain order and survive backup restore');

  await click(page, 'view', 'group');
  await click(page, 'g-filter-toggle', group);
  await field(page, 'g-auto-enabled:' + group).check();
  await click(page, 'f-quick-add', `group:${group}:root:name:contains`);
  await field(page, `f-tentry:group:${group}:0`).fill('样例');
  await field(page, `f-tentry:group:${group}:0`).press('Enter');
  await page.locator('summary', { hasText: '分配与引用影响' }).click();
  const memberJoin = page.locator('[data-change="join"]');
  assert.match(await memberJoin.innerText(), /加入成员/);
  assert.ok((await memberJoin.textContent()).includes(mixedName));
  assert.equal(await page.locator('.change-item svg').count(), 2);
  await click(page, 'f-apply', 'group:' + group);

  await click(page, 'view', 'node');
  await click(page, 'node-sub', 'filter');
  await click(page, 'f-quick-add', 'global:root:name:not-contains');
  await field(page, 'f-tentry:global:0').fill('样例');
  await field(page, 'f-tentry:global:0').press('Enter');
  await click(page, 'f-apply', 'global');

  await click(page, 'view', 'issues');
  assert.match(await page.locator('[data-severity="error"]').last().innerText(), /动态 Provider/);
  assert.ok(await page.locator('[data-severity="warning"]').count());
  assert.equal(await page.locator('details[open]:has(> summary:text-is("技术详情"))').count(), 0);
  assert.ok(await page.getByText('查看 YAML 模板', { exact: true }).first().isVisible());

  await click(page, 'view', 'output');
  await click(page, 'preview-mode', 'yaml');
  assert.equal(await page.locator('[data-output-state]').first().getAttribute('data-output-state'), 'blocked');
  assert.equal(await page.locator('.code-preview').count(), 0);
  console.log('PASS grouped diagnostics, precise Provider restriction, preserved structure and distinct blocked YAML');

  await page.setViewportSize({ width: 390, height: 820 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await click(page, 'changes');
  assert.ok(await page.locator('.drawerfoot').isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

  assert.deepEqual(requests, []);
  assert.deepEqual(errors, []);
  console.log('PASS special and long names stay text, 390px dark drawer fits, browser issued no HTTP requests');
} finally {
  await browser.close();
  await rm(work, { recursive: true, force: true });
}
