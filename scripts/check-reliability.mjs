import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium, webkit } from 'playwright-core';
import { parse } from 'yaml';
import { digestIdentity } from '../src/identity.mjs';
import { parseNodeObjects } from '../src/editor/project.mjs';

const browser = process.env.PW_WEBKIT ? await webkit.launch() : await chromium.launch({
  executablePath: process.env.PW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
});
const standardPolicy = JSON.parse(await readFile(new URL('../test/fixtures/standard-policy.json', import.meta.url)));
const standardBase = await readFile(new URL('../test/fixtures/standard-base.yaml', import.meta.url), 'utf8');
const wrap = (policy, baseText, sources) => ({ kind: 'proxy-workflow-backup', schemaVersion: 1, policy, baseText, sources });
const resource = (name, i, type = 'socks5') => ({ name, type, server: '192.0.2.10', port: 1100 + i });
const source = proxies => JSON.stringify({ proxies });
const regex = (op, ...values) => ({ field: 'name', op, values });
const and = (...items) => ({ op: 'and', items });
const errors = [];
let requests = 0;
try {
  const context = await browser.newContext({ acceptDownloads: true });
  await context.route(/^https?:/, route => { requests++; return route.abort(); });
  async function open(url = new URL('../dist/editor.html', import.meta.url).href) {
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const legacy = url.startsWith('file:') && process.env.PW_041_EDITOR && url === pathToFileURL(process.env.PW_041_EDITOR).href;
    page.on('pageerror', error => errors.push(error.name));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(url);
    const button = (act, id) => page.locator('button[data-act="' + act + '"]' +
      (id ? '[data-id="' + id + '"]' : '') + ':visible').first();
    const click = (act, id) => button(act, id).click();
    const field = key => page.locator('[data-field="' + key + '"]');
    const status = value => page.locator('[role=status], [role=alert]').filter({ hasText: value }).waitFor();
    const upload = (action, text) => page.locator('[data-file="' + action + '"]').setInputFiles({
      name: 'audit.json', mimeType: 'application/json', buffer: Buffer.from(text),
    });
    const restore = async backup => {
      if (legacy) await click('import');
      else await click('view', 'settings');
      await upload('backup', backup);
      await status('已恢复离线项目');
    };
    const yaml = async () => {
      if (legacy) await click('preview');
      else { await click('view', 'output'); await click('output-tab', 'main'); }
      await click('preview-mode', 'yaml');
      const config = parse(await page.locator('.code-preview').innerText());
      if (legacy) await click('close');
      return config;
    };
    const download = async action => {
      const [file] = await Promise.all([page.waitForEvent('download'), click(action)]);
      return readFile(await file.path(), 'utf8');
    };
    return { page, button, click, field, status, upload, restore, yaml, download };
  }
  async function fixture(rule, type, global, extra = []) {
    const names = ['JP One', 'JPN', 'HK Two', 'SG Three', 'aaa', '日本 & <边缘>', ...extra];
    const proxies = names.map((name, i) => resource(name, i, type));
    const policy = structuredClone(standardPolicy);
    policy.workbench.memberships['Proxy Pool'].rule = rule;
    if (global) policy.workbench.globalRule = global;
    const editor = await open();
    await editor.restore(JSON.stringify(wrap(policy, standardBase, { A: source(proxies) })));
    await editor.click('view', 'group');
    await editor.click('navgroup', 'group:Proxy Pool');
    return editor;
  }
  const members = config => config['proxy-groups'].find(group => group.name === 'Proxy Pool').proxies;
  const untouched = (before, after, changes) => {
    const expected = structuredClone(before);
    expected['proxy-groups'].find(group => group.name === 'Proxy Pool').proxies = changes;
    assert.deepEqual(after, expected);
  };

  const basic = await fixture(and(regex('regex', '^JP '), regex('not-regex', 'One ')), undefined,
    and(regex('not-regex', '^SG  ')));
  const first = await basic.yaml();
  assert.deepEqual(members(first), ['JP One']);
  const scope = 'group:Proxy Pool';
  async function openGroup(editor) {
    await editor.click('view', 'group');
    await editor.click('navgroup', scope);
    if (!await editor.field('g-auto-enabled:Proxy Pool').isVisible()) await editor.click('g-filter-toggle', 'Proxy Pool');
  }
  async function addValue(editor, key, value) {
    const input = editor.field('f-tentry:' + key);
    await input.fill(value);
    await input.press('Enter');
  }
  async function replaceValue(editor, index, value) {
    await editor.click('f-tval-del', scope + ':0:' + index);
    await addValue(editor, scope + ':0', value);
  }
  for (const key of [scope, 'global']) {
    if (key === scope) await openGroup(basic);
    else {
      await basic.click('view', 'node');
      await basic.click('node-sub', 'filter');
    }
    await basic.click('f-quick-add', key + ':root:source:equals');
    await basic.page.locator('[data-combo-menu] [data-opt-val="A"]:visible').click();
    await basic.click('f-apply', key);
    assert.deepEqual(await basic.yaml(), first);
  }
  await basic.click('output-tab', 'backup');
  assert.match(await basic.page.locator('.workspace-main').innerText(), /订阅地址、连接凭据、DNS 配置或管理密钥/);
  const basicBackup = JSON.parse(await basic.download('save-direct'));
  assert.deepEqual(basicBackup.policy.workbench.memberships['Proxy Pool'].rule.items.filter(item => item.field === 'name'),
    [regex('regex', '^JP '), regex('not-regex', 'One ')]);
  assert.deepEqual(basicBackup.policy.workbench.globalRule.items[0], regex('not-regex', '^SG  '));
  await basic.page.close();

  const advanced = await fixture(regex('regex', '^JP', '^HK(,| )', '^a{1,3}$', '^日本 & <边缘>$'));
  const old = await advanced.yaml();
  assert.deepEqual(members(old), ['JP One', 'JPN', 'HK Two', 'aaa', '日本 & <边缘>']);
  const chipText = editor => editor.page.locator('.rule-row .chip .mono').allTextContents();
  await openGroup(advanced);
  assert.equal((await chipText(advanced))[1], '^HK(,| )');
  assert.ok(await advanced.button('undo').isDisabled());
  await replaceValue(advanced, 1, '^SG ');
  await advanced.click('f-cancel', scope);
  assert.deepEqual(await advanced.yaml(), old);
  await openGroup(advanced);
  await replaceValue(advanced, 1, '^SG ');
  await advanced.click('f-apply', scope);
  const expected = ['JP One', 'JPN', 'SG Three', 'aaa', '日本 & <边缘>'];
  untouched(old, await advanced.yaml(), expected);
  await advanced.click('undo');
  assert.deepEqual(await advanced.yaml(), old);
  await openGroup(advanced);
  await replaceValue(advanced, 1, '^SG ');
  await advanced.click('f-apply', scope);
  const updated = await advanced.download('save-direct');
  await advanced.page.close();
  const reopened = await open();
  await reopened.restore(updated);
  untouched(old, await reopened.yaml(), expected);
  await openGroup(reopened);
  assert.ok((await chipText(reopened)).includes('^SG '));
  await reopened.page.close();

  const exact = await fixture(regex('equals', 'JP，One', 'HK Two'), undefined, undefined, ['JP，One', 'JP', 'One']);
  const exactBefore = await exact.yaml();
  assert.deepEqual(members(exactBefore), ['HK Two', 'JP，One']);
  await openGroup(exact);
  assert.equal((await chipText(exact))[0], 'JP，One');
  await exact.field('f-op:' + scope + ':0').selectOption('regex');
  await replaceValue(exact, 1, '(?=SG)');
  assert.ok(await exact.button('f-apply', scope).isDisabled());
  assert.match(await exact.page.locator('.filter-layout [role=alert]').innerText(), /RE2JS/);
  await exact.click('f-cancel', scope);
  await replaceValue(exact, 1, 'SG Three');
  await exact.click('f-cancel', scope);
  assert.deepEqual(await exact.yaml(), exactBefore);
  await openGroup(exact);
  await replaceValue(exact, 1, 'SG Three');
  await exact.click('f-apply', scope);
  untouched(exactBefore, await exact.yaml(), ['SG Three', 'JP，One']);
  await exact.click('undo');
  assert.deepEqual(await exact.yaml(), exactBefore);
  await exact.click('view', 'node');
  await exact.click('node-sub', 'filter');
  await exact.click('f-quick-add', 'global:root:name:contains');
  await addValue(exact, 'global:0', 'JP，');
  await addValue(exact, 'global:0', 'HK ');
  await exact.click('f-apply', 'global');
  assert.deepEqual((await exact.yaml()).proxies.map(node => node.name), ['HK Two', 'JP，One']);
  await exact.click('undo');
  await openGroup(exact);
  await replaceValue(exact, 1, 'SG Three');
  await exact.click('f-apply', scope);
  const exactBackup = await exact.download('save-direct');
  await exact.page.close();
  const exactReload = await open();
  await exactReload.restore(exactBackup);
  untouched(exactBefore, await exactReload.yaml(), ['SG Three', 'JP，One']);
  assert.deepEqual(JSON.parse(exactBackup).policy.workbench.memberships['Proxy Pool'].rule.values, ['JP，One', 'SG Three']);
  await exactReload.page.close();

  const sourcePolicy = structuredClone(standardPolicy);
  sourcePolicy.workbench.memberships['Proxy Pool'].rule = { field: 'source', op: 'not-equals', values: ['B，Band', 'Absent'] };
  const sourceEdit = await open();
  await sourceEdit.restore(JSON.stringify(wrap(sourcePolicy, standardBase, {
    A: source([resource('JP One', 0)]), 'B，Band': source([resource('HK Two', 1)]), C: source([resource('SG Three', 2)]),
  })));
  const beforeSourceEdit = await sourceEdit.yaml();
  assert.deepEqual(members(beforeSourceEdit), ['JP One', 'SG Three']);
  await openGroup(sourceEdit);
  assert.deepEqual(await chipText(sourceEdit), ['B，Band', 'Absent（未出现）']);
  await sourceEdit.click('f-tval-del', scope + ':0:1');
  await sourceEdit.field('f-tentry:' + scope + ':0').fill('C');
  await sourceEdit.page.locator('[data-opt-val="C"]:visible').click();
  await sourceEdit.click('f-apply', scope);
  untouched(beforeSourceEdit, await sourceEdit.yaml(), ['JP One']);
  await sourceEdit.page.close();

  const noId = await fixture(and(), 'http');
  const original = await noId.yaml();
  await openGroup(noId);
  assert.ok(await noId.button('removemember', 'HK Two').isDisabled());
  assert.ok(await noId.button('membersort', 'group:Proxy Pool').isDisabled());
  assert.match(await noId.page.locator('.workspace-main').innerText(), /无稳定身份，无法手动分配或排除/);
  assert.match(await noId.page.locator('.filter-layout').innerText(), /匹配预览 · 6 \/ 6/);
  await noId.click('navgroup', 'group:Daily');
  await noId.click('addmember', 'group:Daily');
  await noId.click('picker-show');
  assert.match(await noId.page.locator('.drawerbody').innerText(), /无稳定身份，无法手动分配或排除/);
  await noId.click('close');
  await noId.click('view', 'matrix');
  await noId.click('mxedit');
  assert.ok(await noId.page.getByRole('checkbox', { name: 'HK Two · Proxy Pool', exact: true }).isDisabled());
  await noId.click('mxcancel');
  assert.deepEqual(await noId.yaml(), original);
  await noId.page.close();

  const groups = Array.from({ length: 32 }, (_, i) => ({ name: 'Pool ' + i, type: 'select' }));
  const template = { 'proxy-groups': groups, rules: ['MATCH,REJECT'] };
  const policy = { schemaVersion: 2, profileId: 'audit', identityVersion: 'native-sha256-v1', revision: 1, groups: {},
    workbench: { contract: 'explicit-members-v1', resourceIdentity: 'connection-v1', templateId: await digestIdentity(template),
      memberships: Object.fromEntries(groups.map(({ name }) => [name, { rule: and() }])) } };
  const proxies = Array.from({ length: 900 }, (_, i) => ({ ...resource('Example ' + i, i), server: '192.0.2.1' }));
  const seed = wrap(policy, JSON.stringify(template), { A: source(proxies.slice(0, 450)), B: source(proxies.slice(450)) });
  const editor = await open();
  await editor.restore(JSON.stringify(seed));
  await editor.click('view', 'node');
  await editor.click('node-sub', 'sources');
  const additional = { ...proxies[0], name: 'Additional', port: 3000 };
  await editor.upload('nodes', source([additional]));
  await editor.status('已载入节点来源');
  if (await editor.button('close').isVisible()) await editor.click('close');
  const expectedYaml = await editor.yaml();
  assert.equal(expectedYaml.proxies.length, 901);
  for (const group of expectedYaml['proxy-groups']) assert.equal(group.proxies.length, 901);
  const saved = await editor.download('save-direct');
  await editor.status('请在浏览器中确认文件已下载');
  assert.ok(Buffer.byteLength(saved) < 100_000);
  for (const group of Object.values(JSON.parse(saved).policy.workbench.memberships)) assert.equal(group.order, undefined);
  await editor.page.close();
  const recovered = await open();
  await recovered.restore(saved);
  assert.deepEqual(await recovered.yaml(), expectedYaml);
  await recovered.page.close();

  const legacy = JSON.parse(saved);
  const ids = (await Promise.all(Object.entries(legacy.sources).map(([id, text]) =>
    parseNodeObjects(parse(text).proxies, id)))).flat().map(node => node.id);
  for (const group of Object.values(legacy.policy.workbench.memberships)) group.order = ids;
  const historical = JSON.stringify(legacy, null, 2) + '\n';
  assert.ok(Buffer.byteLength(historical) > 2_000_000);
  const oldBackup = await open();
  await oldBackup.restore(historical);
  assert.deepEqual(await oldBackup.yaml(), expectedYaml);
  await oldBackup.click('output-tab', 'backup');
  const reexported = await oldBackup.download('export-backup');
  assert.deepEqual(JSON.parse(reexported).policy, legacy.policy);
  let oversizedPolicyDownloads = 0;
  oldBackup.page.on('download', () => oversizedPolicyDownloads++);
  await oldBackup.click('export-policy');
  await oldBackup.status('配置方案为空、过大或格式不正确');
  assert.equal(oversizedPolicyDownloads, 0);
  let original041Bytes;
  let historical40;
  if (process.env.PW_041_LARGE_BACKUP && process.env.PW_041_LARGE_YAML) {
    const original041 = await readFile(process.env.PW_041_LARGE_BACKUP, 'utf8');
    const originalYaml = parse(await readFile(process.env.PW_041_LARGE_YAML, 'utf8'));
    original041Bytes = Buffer.byteLength(original041);
    assert.ok(original041Bytes > 2_000_000);
    assert.deepEqual(expectedYaml, originalYaml);
    const imported = await open();
    await imported.restore(original041);
    assert.deepEqual(await imported.yaml(), originalYaml);
    await imported.page.close();
  }
  if (process.env.PW_041_EDITOR) {
    const extra = Array.from({ length: 8 }, (_, i) => ({ name: 'Pool ' + (i + 32), type: 'select' }));
    const historicalTemplate = { ...template, 'proxy-groups': [...groups, ...extra] };
    const historicalPolicy = structuredClone(policy);
    historicalPolicy.workbench.templateId = await digestIdentity(historicalTemplate);
    for (const { name } of extra) historicalPolicy.workbench.memberships[name] = { rule: and() };
    const old = await open(pathToFileURL(process.env.PW_041_EDITOR).href);
    await old.restore(JSON.stringify(wrap(historicalPolicy, JSON.stringify(historicalTemplate), seed.sources)));
    await old.click('resources');
    await old.upload('nodes', source([additional]));
    await old.status('已载入节点来源');
    if (await old.button('close').isVisible()) await old.click('close');
    const oldYaml = await old.yaml();
    await old.click('save');
    const oldFile = await old.download('save-confirm');
    await old.page.close();
    const started = performance.now();
    const recovered = await open();
    await recovered.restore(oldFile);
    const restoreMs = Math.round(performance.now() - started);
    assert.equal(Buffer.byteLength(oldFile), 3_076_839);
    assert.deepEqual(await recovered.yaml(), oldYaml);
    await recovered.click('output-tab', 'backup');
    assert.equal(await recovered.download('export-backup'), oldFile);
    await recovered.page.close();
    historical40 = { bytes: Buffer.byteLength(oldFile), groups: 40, restoreMs, unchangedYamlAndBackup: true };
  }
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ browser: browser.version(), d01: members(first), d02: expected, d05: members(original),
    n01: { before: members(exactBefore), after: ['SG Three', 'JP，One'] },
    nodes: 901, groups: 32, seedBytes: Buffer.byteLength(JSON.stringify(seed)), savedBytes: Buffer.byteLength(saved),
    legacyBytes: Buffer.byteLength(historical), legacyReexportBytes: Buffer.byteLength(reexported), original041Bytes, historical40,
    sameParsedYamlAfterBothRestores: true, requests, pageErrors: errors.length }));
} finally {
  await browser.close();
}
