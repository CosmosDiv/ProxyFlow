import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parse } from 'yaml';

export async function checkQuickInstall({ context, page, req, api, origin, version }) {
  const json = 'dist/ProxyFlow-Install.json';
  const entry = JSON.parse(await readFile(json));
  const read = async path => JSON.parse(await req(path)).data;
  const snapshot = () => Promise.all(['subs', 'wholeFiles', 'collections', 'artifacts', 'settings', 'archives'].map(read));
  await page.goto(origin + '/files?magicpath=fixture');
  await page.locator('svg[data-icon=plus],.fa-plus').first().click();
  const choose = page.waitForEvent('filechooser');
  await page.locator('.add-sub-popup:visible .upload-btn').click();
  const [res] = await Promise.all([
    page.waitForResponse(r => r.url() === api + 'files' && r.request().method() === 'POST'),
    (await choose).setFiles(json),
  ]);
  assert.equal(res.status(), 201);
  const name = res.request().postDataJSON().name;
  assert.match(name, /^ProxyFlow-Install_\d+$/);
  const title = 'ProxyFlow 安装程序';
  const display = res.request().postDataJSON().displayName;
  assert.equal(display, name.replace('ProxyFlow-Install', title));
  assert.equal((await read('wholeFile/' + name)).content, entry.content);
  console.log('Official Files import bytes', res.request().postDataBuffer().length);
  const url = api + 'file/' + name;
  const setup = await context.newPage();
  setup.setDefaultTimeout(10000);
  setup.on('pageerror', e => console.error(e.message));
  const writes = [], assets = [];
  setup.on('request', r => {
    if (r.method() !== 'GET') writes.push(r);
    if (r.url().includes('?pfAsset=')) assets.push(r.url());
  });
  const el = id => setup.locator('#' + id);
  const state = text => setup.locator('#state').filter({ hasText: text }).waitFor();
  await setup.goto(url);
  await state('请先添加一条订阅');
  assert.equal(await el('defaults').count(), 0);
  assert.ok(await el('install').isDisabled());
  for (let i = 1; i <= 4; i++) {
    const content = JSON.stringify({ proxies: [{ name: 'Node-' + i, type: 'socks5', server: '192.0.2.' + i, port: 1080 }] });
    await req('subs', 'POST', { name: 'Source' + i, source: 'local', content });
  }
  await req('collections', 'POST', { name: 'Keep', subscriptions: ['Source2'] });
  await req('files', 'POST', { name: 'KeepFile', source: 'local', content: 'private fixture', process: [] });
  await req('artifacts', 'POST', { name: 'KeepSync', type: 'file', source: 'KeepFile', sync: false });
  await req('settings', 'PATCH', { httpTimeout: 19761, resourceCacheTtl: 14400, defaultTimeout: 15000, logsMaxCount: 200 });
  await req('files', 'POST', { name: 'Archive-Template', source: 'local', content: 'keep', process: [] });
  await req('file/Archive-Template?mode=archive', 'DELETE');
  await req('files', 'POST', { name: 'taken-Secrets', source: 'local', content: 'keep', process: [] });
  const base = await snapshot();
  const listing = await fetch(url + '?pfList=1', { headers: { 'X-ProxyFlow-Action': 'install' } });
  assert.doesNotMatch(await listing.text(), /192\.0\.2|private fixture|KeepFile|KeepSync|httpTimeout/);
  const untrusted = await fetch(url + '?pfList=1');
  assert.doesNotMatch(await untrusted.text(), /Source1/);
  await el('refresh').click();
  await el('sources').locator('input').first().waitFor();
  assert.equal(await el('sources').locator('button').count(), 0);
  assert.equal(await el('count').innerText(), '已选 0 / 4');
  assert.ok(await el('install').isDisabled());
  await el('toggle').click();
  assert.equal(await el('count').innerText(), '已选 4 / 4');
  await el('toggle').click();
  for (const id of [1, 3]) await setup.getByLabel('Source' + id).check();
  assert.equal(await el('count').innerText(), '已选 2 / 4');
  await el('advanced').locator('summary').click();
  for (const value of ['', '测试']) {
    await el('prefix').fill(value);
    assert.equal(await el('prefix').getAttribute('aria-invalid'), 'true');
    assert.ok(await el('install').isDisabled());
  }
  for (const prefix of ['Archive', 'Taken']) {
    await el('prefix').fill(prefix);
    await state('占用');
    assert.ok(await el('install').isDisabled());
  }
  await el('prefix').fill('ProxyFlow');
  assert.equal(await el('prefix').getAttribute('aria-invalid'), 'false');
  assert.ok(await el('install').isEnabled());
  await setup.setViewportSize({ width: 375, height: 800 });
  assert.ok(await setup.evaluate(() => document.documentElement.scrollWidth <= 375));
  assert.equal(writes.length + assets.length, 0);
  await setup.route(url + '?pfAsset=editor.html', route => route.fulfill({ body: 'damaged' }), { times: 1 });
  await el('install').click();
  await state('校验失败');
  await el('local').setInputFiles({ name: 'other.html', mimeType: 'text/html', buffer: Buffer.from('<script>throw 1</script>') });
  await el('install').click();
  await state('不匹配');
  assert.equal(writes.length, 0);
  assert.deepEqual(await snapshot(), base);
  await el('local').setInputFiles([]);
  // Lose one response after commit and interrupt another write before commit.
  await setup.route(api + 'files', async route => {
    const target = route.request().postDataJSON().name;
    if (target === 'ProxyFlow-Core') {
      assert.equal((await route.fetch()).status(), 201);
      return route.abort();
    }
    if (target === 'ProxyFlow-Output') return route.abort();
    return route.continue();
  });
  await el('install').click();
  await state('已核对 3');
  await setup.unroute(api + 'files');
  const original = (await read('wholeFile/ProxyFlow-Template')).content;
  await req('file/ProxyFlow-Template', 'PATCH', { content: 'concurrent change' });
  await setup.reload();
  await state('继续');
  await el('install').click();
  await state('保存后核对失败');
  assert.equal(writes.length, 4);
  assert.equal((await read('wholeFile/ProxyFlow-Template')).content, 'concurrent change');
  await req('file/ProxyFlow-Template', 'PATCH', { content: original });
  await el('install').click();
  await state('安装完成');
  assert.equal(new Set(assets).size, 5);
  assert.equal(writes.length, 8);
  assert.ok(writes.every(r => r.method() === 'POST' && [api + 'files', api + 'collections'].includes(r.url())));
  const after = await snapshot();
  for (const i of [0, 3, 4, 5]) assert.deepEqual(after[i], base[i]);
  for (const i of [1, 2]) assert.deepEqual(after[i].filter(x => base[i].some(y => y.name === x.name)), base[i]);
  await page.reload();
  await page.getByText(display, { exact: true }).first().waitFor({ timeout: 5000 });
  assert.ok((await el('cleanup').innerText()).includes('「' + title + '」'));
  assert.deepEqual((await read('collection/ProxyFlow-Collection')).subscriptions, ['Source1', 'Source3']);
  const snapshotId = name => after[1].find(file => file.name === name).process[0].args.arguments.snapshotId;
  assert.ok(snapshotId('ProxyFlow-Output'));
  assert.equal(snapshotId('ProxyFlow-Output'), snapshotId('ProxyFlow-Snapshot'));
  const yaml = await req('file/ProxyFlow-Output');
  const config = parse(yaml);
  assert.deepEqual([config.port, config['socks-port'], config['redir-port'], config['mixed-port'], config['tproxy-port']],
    [7890, 7891, 7892, 7893, 7895]);
  assert.equal(config['allow-lan'], false);
  assert.equal(config.dns.enable, true);
  assert.equal(config.dns['enhanced-mode'], 'fake-ip');
  assert.deepEqual(config.dns.nameserver, ['https://dns.alidns.com/dns-query', 'https://doh.pub/dns-query']);
  assert.equal(config.tun.enable, false);
  assert.equal(config.tun['auto-route'], true);
  assert.equal(config.sniffer.enable, true);
  assert.equal(config.profile['store-selected'], true);
  assert.equal(config['external-controller'], '127.0.0.1:9090');
  assert.equal(config['external-ui'], 'ui');
  assert.equal(config['external-ui-name'], 'zashboard');
  assert.equal(config['external-ui-url'], 'https://github.com/Zephyruso/zashboard/releases/latest/download/dist.zip');
  for (const key of ['secret', 'authentication', 'skip-auth-prefixes']) {
    assert.ok(!Object.hasOwn(config, key), key);
  }
  assert.equal(config['proxy-groups'].find(g => g.name === '国内流量').proxies[0], 'DIRECT');
  assert.match(yaml, /RULE-SET,China,国内流量/);
  assert.match(yaml, /192\.0\.2\.1/);
  assert.match(yaml, /192\.0\.2\.3/);
  assert.doesNotMatch(yaml, /192\.0\.2\.[24]/);
  await setup.reload();
  await state('v' + version);
  assert.ok(await el('install').isDisabled());
  assert.equal(await el('open').evaluate(x => x.href), api + 'file/ProxyFlow-Workbench');
  assert.equal(writes.length, 8);
  await el('advanced').locator('summary').click();
  await el('prefix').fill('Second');
  await setup.getByLabel('Source2').check();
  await setup.route(url + '?pfAsset=*', route => route.abort());
  await el('install').click();
  await state('下载失败');
  assert.ok(await el('local').isVisible());
  assert.equal(await el('install').innerText(), '重试在线下载');
  assert.equal(writes.length, 8);
  const downloads = assets.length;
  await el('local').setInputFiles('dist/ProxyFlow-Offline.pfpack');
  assert.equal(await el('install').innerText(), '使用本地包安装');
  await setup.route(api + 'wholeFile/Second-Core', route => route.abort(), { times: 1 });
  await el('install').click();
  await state('保存后核对失败');
  await el('install').click();
  await state('安装完成');
  assert.equal(writes.length, 15);
  assert.equal(assets.length, downloads);
  assert.match(await el('cleanup').innerText(), /刷新列表.*「ProxyFlow 安装程序」/);
  assert.doesNotMatch(await el('cleanup').innerText(), /尾号|\d{6}/);
  assert.equal((await read('wholeFile/' + name)).displayName, display);
  await setup.reload();
  await state('v' + version);
  await el('advanced').locator('summary').click();
  await el('prefix').fill('Third');
  await el('addSource').locator('summary').click();
  await el('sourceName').fill('TrialSource');
  assert.equal(await el('sourceUrl').getAttribute('type'), 'text');
  assert.equal(await el('optimistic').isChecked(), false);
  await el('optimistic').check();
  await el('sourceUrl').fill('http://127.0.0.1:1/sub?key=fixture');
  await el('add').click();
  await setup.getByLabel('TrialSource', { exact: true }).waitFor();
  assert.ok(await setup.getByLabel('TrialSource', { exact: true }).isChecked());
  assert.equal(await el('sourceUrl').inputValue(), '');
  const trial = (await read('subs')).filter(s => s.name === 'TrialSource');
  assert.equal(trial.length, 1);
  assert.match(trial[0].url, /^http:\/\/127\.0\.0\.1:1\/sub\?key=fixture#cacheKey=[\da-f]{12}$/);
  for (const [source, url] of [['Options', 'https://example.invalid/#cacheKey=existing'], ['NoCache', 'https://example.invalid/']]) {
    await el('sourceName').fill(source);
    await el('sourceUrl').fill(url);
    if (source === 'NoCache') await el('optimistic').uncheck();
    await el('add').click();
    await setup.getByLabel(source, { exact: true }).waitFor();
    assert.equal((await read('subs')).find(s => s.name === source).url, url);
  }
  await el('sourceType').selectOption('local');
  await el('sourceName').fill('Pasted');
  const raw = 'proxies:\n  - { name: Local, type: socks5, server: 192.0.2.90, port: 8080 }';
  await el('sourceContent').fill(raw);
  await el('add').click();
  await setup.getByLabel('Pasted', { exact: true }).waitFor();
  assert.ok(await setup.getByLabel('TrialSource', { exact: true }).isChecked());
  const pasted = (await read('subs')).find(s => s.name === 'Pasted');
  assert.equal(pasted.source, 'local');
  assert.equal(pasted.content, raw);
  const preview = await fetch(new URL('../download/Pasted?target=ClashMeta', api));
  assert.ok(preview.ok);
  assert.match(await preview.text(), /192\.0\.2\.90/);
  assert.equal(await el('sourceContent').inputValue(), '');
  const remove = source => setup.getByRole('button', { name: '移除订阅「' + source + '」' });
  setup.once('dialog', d => d.dismiss());
  await remove('Pasted').click();
  assert.ok(await setup.getByLabel('Pasted', { exact: true }).isChecked());
  for (const item of ['Pasted', 'NoCache']) {
    setup.once('dialog', d => d.accept());
    await remove(item).click();
    await el('removeStatus').filter({ hasText: '「' + item + '」已移到' }).waitFor();
    await remove(item).waitFor({ state: 'detached' });
    assert.ok(!(await read('subs')).some(row => row.name === item));
    assert.ok(JSON.stringify(await read('archives')).includes(item));
    assert.ok(await setup.getByLabel('TrialSource', { exact: true }).isChecked());
  }
  await req('collections', 'POST', { name: 'Concurrent', subscriptions: ['Options'] });
  await req('sub/TrialSource', 'PATCH', { url: 'https://example.invalid/edited' });
  for (const item of ['Options', 'TrialSource']) {
    setup.once('dialog', d => d.accept());
    await remove(item).click();
    await remove(item).waitFor({ state: 'detached' });
    assert.ok((await read('subs')).some(row => row.name === item));
  }
  await setup.reload();
  await state('v' + version);
  await el('advanced').locator('summary').click();
  await el('prefix').fill('Second');
  await req('file/' + name, 'DELETE');
  await setup.setViewportSize({ width: 1280, height: 840 });
  await el('open').click();
  await setup.getByText('已连接', { exact: true }).first().waitFor({ timeout: 15000 });
  assert.equal(await setup.locator('[data-testid="sidebar-settings-btn"] .nav-ops-dot').count(), 0);
  const originalPolicy = (await read('wholeFile/Second-Policy')).content;
  await setup.locator('[data-act="view"][data-id="node"]').click();
  await setup.locator('[data-act="node-sub"][data-id="filter"]').click();
  assert.equal(await setup.locator('[data-act="f-quality-preset"][data-id="none"]').getAttribute('aria-checked'), 'true');
  assert.equal(await setup.locator('[data-field^="f-quality-allow-"]').count(), 0);
  await setup.locator('[data-act="f-quality-preset"][data-id="exclude-high-risk"]').click();
  assert.equal(await setup.locator('[data-field^="f-quality-allow-"]').count(), 0);
  await setup.getByText(/质量条件已暂停/).waitFor();
  await setup.locator('[data-act="f-cancel"][data-id="global"]').click();
  const sourceToggle = setup.locator('[data-field="eng-nf-showSource"]');
  await setup.locator('[data-act="view"][data-id="engine"]').click();
  await sourceToggle.check();
  assert.equal(await setup.locator('[data-field^="eng-nf-src-alias:"]').count(), 0);
  assert.match(await setup.locator('[data-testid="engine-source-aliases-panel"]').innerText(), /获取节点/);
  // Pre-snapshot workspace: primary button is normal 保存方案 (enabled!), and silent auto-draft immediately persists to localStorage without mutating remote Policy.
  assert.equal(await setup.locator('.foot-actions [data-act="draft-save"]').count(), 0);
  assert.ok(await setup.locator('.foot-actions [data-act="save-direct"]').isEnabled());
  await setup.getByText(/本机已自动暂存/).first().waitFor();
  assert.equal((await read('wholeFile/Second-Policy')).content, originalPolicy);
  const newerPolicy = JSON.parse(originalPolicy);
  newerPolicy.revision++;
  await req('file/Second-Policy', 'PATCH', { content: JSON.stringify(newerPolicy) });
  await setup.reload();
  await setup.getByText(/远端正式方案已在别处更新/).waitFor();
  await setup.locator('[data-act="view"][data-id="engine"]').click();
  assert.equal(await sourceToggle.isChecked(), false);
  await req('file/Second-Policy', 'PATCH', { content: originalPolicy });
  await setup.reload();
  await setup.getByText(/已恢复上次未提交/).first().waitFor();
  assert.equal(await setup.locator('[data-act="draft-restore"]').count(), 0);
  assert.equal((await read('wholeFile/Second-Policy')).content, originalPolicy);
  await setup.locator('[data-act="view"][data-id="engine"]').click();
  assert.ok(await sourceToggle.isChecked());
  await setup.locator('[data-act="undo"]').click();
  // Before fetching any nodes (snapshot === null), importing a YAML with group hierarchy
  // must keep all fixed members visible, allow reordering, explain stripped proxies, and auto-fallback blank groups without blocking Issues.
  await setup.locator('[data-act="view"][data-id="template"]').click();
  const noSnapTemplate = {
    name: 'hierarchy.yaml',
    mimeType: 'text/yaml',
    buffer: Buffer.from(JSON.stringify({
      'proxy-groups': [
        { name: 'Proxy', type: 'select', proxies: ['HK', 'DIRECT'] },
        { name: 'HK', type: 'url-test', url: 'https://www.gstatic.com/generate_204', interval: 300 },
      ],
      rules: ['MATCH,Proxy'],
    })),
  };
  await setup.locator('[data-file="template"]').setInputFiles(noSnapTemplate);
  await setup.getByText(/已从 YAML 读取 1 个策略组的成员/).first().waitFor();
  await setup.getByText(/1 个策略组暂无成员，可以保存/).first().waitFor();
  await setup.locator('[data-act="template-apply"]').click();
  await setup.getByText(/在「策略组」里管理/).first().waitFor();
  await setup.locator('[data-act="view"][data-id="group"]').click();
  const proxyMembersBefore = await setup.locator('[data-anchor^="member:"]').allInnerTexts();
  assert.equal(proxyMembersBefore.length, 2);
  assert.match(proxyMembersBefore[0], /HK/);
  assert.match(proxyMembersBefore[1], /DIRECT/);
  await setup.locator('[data-anchor="member:HK"] [data-act="member-move"][data-id="0:1"]').click();
  const proxyMembersAfter = await setup.locator('[data-anchor^="member:"]').allInnerTexts();
  assert.match(proxyMembersAfter[0], /DIRECT/);
  assert.match(proxyMembersAfter[1], /HK/);
  await setup.locator('[data-act="view"][data-id="issues"]').click();
  assert.equal(await setup.locator('[data-pending-groups]').count(), 0);
  await setup.locator('[data-act="undo"]').click();
  await setup.locator('[data-act="undo"]').click();

  // API Secrets save progress + lock against accidental dismiss while saving in-flight.
  await setup.locator('[data-act="view"][data-id="engine"]').click();
  await setup.locator('[data-act="engine-tab"][data-id="detection"]').click();
  await setup.locator('[data-field="eng-enable-iplens"] + .pf-switch-track').click();
  await setup.locator('[data-act="engine-secrets-open"]').click();
  await setup.locator('[data-testid="api-secrets-modal"]').waitFor();
  await setup.fill('input[data-field="sec-val:abuseipdb:api_key"]', 'fixture-save-progress-key');
  let releaseSecretSave;
  const holdSecretSave = new Promise(resolve => { releaseSecretSave = resolve; });
  await setup.route(api + 'files', async route => {
    if (route.request().method() === 'POST') await holdSecretSave;
    await route.continue();
  });
  await setup.locator('button[data-act="sec-save"]').click();
  try {
    await setup.locator('[data-testid="sec-saving-banner"]').waitFor();
    assert.ok(await setup.locator('.drawerfoot button[data-act="close"]').isDisabled());
    await setup.keyboard.press('Escape');
    await setup.locator('.modal-backdrop-hint').waitFor();
    assert.match(await setup.locator('.modal-backdrop-hint').innerText(), /正在加密写入并核验/);
    assert.equal(await setup.locator('[data-testid="api-secrets-modal"]').count(), 1);
  } finally {
    releaseSecretSave();
    await setup.unroute(api + 'files');
  }
  await setup.locator('[data-testid="api-secrets-modal"]').waitFor({ state: 'detached', timeout: 15000 });
  await setup.getByText(/已创建并绑定 Sub-Store 私有密钥文件/).first().waitFor();
  await setup.locator('[data-act="undo"]').click();

  assert.match(await req('file/Second-Output'), /192\.0\.2\.2/);
  await setup.reload();
  await setup.getByText('已连接', { exact: true }).first().waitFor();
  const template = (await read('wholeFile/Second-Template')).content;
  const candidate = { name: 'local.yaml', mimeType: 'text/yaml', buffer: Buffer.from(template + '\nsecret: private-marker\n') };
  await setup.locator('[data-act="view"][data-id="template"]').click();
  await setup.locator('[data-file="template"]').setInputFiles(candidate);
  const applyTemplate = setup.locator('[data-act="template-apply"]');
  assert.ok(await applyTemplate.isDisabled());
  await setup.locator('[data-act="template-members"][data-id="keep"]').click();
  await applyTemplate.click();
  const flag = setup.locator('input[data-field="eng-nf-showFlag"]');
  await setup.locator('[data-act="view"][data-id="engine"]').click();
  await setup.locator('[data-act="engine-tab"][data-id="naming"]').click();
  await flag.uncheck();
  await req('collection/Second-Collection', 'PATCH', { subscriptions: ['Source2', 'TrialSource'] });
  await setup.locator('[data-act="view"][data-id="node"]').click();
  await setup.locator('[data-act="refresh-nodes"]').click();
  await setup.getByText(/单独预览出错来源「TrialSource」/).first().waitFor();
  assert.doesNotMatch(await setup.locator('body').innerText(), /key=fixture/);
  await setup.getByText(/刷新后须重选原 YAML/).first().waitFor();
  assert.ok(await setup.evaluate(() => !JSON.stringify(localStorage).includes('private-marker')));
  await setup.reload();
  const recovery = setup.locator('[data-file="draft-template"]');
  await recovery.setInputFiles({ ...candidate, buffer: Buffer.from(template) });
  await setup.getByText(/与暂存时的模板不一致/).first().waitFor();
  await recovery.setInputFiles(candidate);
  await setup.getByText(/已恢复上次未提交/).first().waitFor();
  await setup.locator('[data-act="view"][data-id="engine"]').click();
  assert.equal(await flag.isChecked(), false);
  assert.equal((await read('wholeFile/Second-Template')).content, template);
  // Online file recognition rejects non-template files without modifying current template.
  await setup.locator('[data-act="view"][data-id="template"]').click();
  await setup.locator('[data-file="template"]').setInputFiles({
    name: 'sources.yaml', mimeType: 'text/yaml', buffer: Buffer.from(JSON.stringify({ proxies: [{ name: 'N', type: 'socks5', server: '192.0.2.9', port: 1080 }] })),
  });
  await setup.locator('.notice').filter({ hasText: /只有节点来源/ }).waitFor();
  await setup.locator('[data-act="dismiss-notice"]').click();

  // Unconverted provider group stays pending across reload + draft-template recovery.
  const unresolvedTemplate = { name: 'unresolved.yaml', mimeType: 'text/yaml',
    buffer: Buffer.from(JSON.stringify({ 'proxy-groups': [{ name: 'UnresolvedGroup', type: 'select', use: ['MissingProvider'] }], rules: ['MATCH,UnresolvedGroup'] })) };
  await setup.locator('[data-file="template"]').setInputFiles(unresolvedTemplate);
  await setup.locator('[data-act="template-apply"]').click();
  await setup.getByText(/还有 1 个组需配置/).first().waitFor();
  await setup.getByText(/刷新后须重选原 YAML/).first().waitFor();
  await setup.reload();
  await setup.locator('[data-file="draft-template"]').setInputFiles(unresolvedTemplate);
  await setup.getByText(/已恢复上次未提交/).first().waitFor();
  await setup.locator('[data-act="view"][data-id="template"]').click();
  await setup.getByText(/还有 1 个组需配置/).first().waitFor();
  await setup.locator('[data-act="save"]:visible').first().click();
  assert.ok(await setup.locator('[data-act="pair-export"]').isDisabled());
  await setup.keyboard.press('Escape');
  await setup.locator('[data-act="undo"]').click();

  // Reloading an externally edited Sub-Store template preserves existing memberships without false conflicts.
  await setup.locator('[data-act="view"][data-id="template"]').click();
  await req('file/Second-Template', 'PATCH', { content: template.replace('mixed-port: 7893', 'mixed-port: 8893') });
  await setup.locator('[data-act="template-reload"]').click();
  await setup.getByRole('dialog', { name: '应用 YAML 模板' }).waitFor();
  const reloadText = await setup.locator('.drawerbody').innerText();
  assert.match(reloadText, /沿用当前成员、筛选和排序/);
  assert.match(reloadText, /涉及字段 · mixed-port/);
  assert.doesNotMatch(reloadText, /0 个新增组/);
  assert.equal(await setup.locator('.import-compare').count(), 0);
  assert.ok(!(await applyTemplate.isDisabled()));
  await setup.keyboard.press('Escape');
  await req('file/Second-Template', 'PATCH', { content: template });
  await setup.locator('[data-act="template-reset-text"]').click();

  // A conflicting same-name import must not retain the installed DIRECT or auto-selection.
  await req('collection/Second-Collection', 'PATCH', { subscriptions: ['Source2'] });
  await setup.locator('[data-act="view"][data-id="template"]').click();
  const incoming = { 'proxy-groups': [{ name: '国内流量', type: 'select', proxies: ['REJECT'] }], rules: ['MATCH,国内流量'] };
  const upload = () => setup.locator('[data-file="template"]').setInputFiles({
    ...candidate, buffer: Buffer.from(JSON.stringify(incoming)),
  });
  await upload();
  await setup.locator('.import-compare').first().waitFor();
  assert.ok(await applyTemplate.isDisabled());
  assert.match(await setup.locator('.import-compare').first().innerText(), /REJECT[\s\S]*DIRECT/);
  assert.match(await setup.locator('[data-act="template-members"][data-id="keep"]').innerText(), /保留内置示例编排/);
  await setup.setViewportSize({ width: 390, height: 800 });
  assert.ok(await setup.evaluate(() => document.documentElement.scrollWidth <= 390));
  assert.ok(await setup.locator('[data-act="template-members"][data-id="file"]').isVisible());
  await setup.setViewportSize({ width: 1280, height: 840 });
  await setup.keyboard.press('Escape');
  assert.equal((await read('wholeFile/Second-Template')).content, template);
  await upload();
  await setup.locator('[data-act="template-members"][data-id="file"]').click();
  await applyTemplate.click();
  assert.equal((await read('wholeFile/Second-Template')).content, template);
  await setup.locator('[data-act="save"]:visible').first().click();
  // Pair save no longer requires mandatory backup download, while optional pair-export still produces valid recovery JSON.
  assert.ok(await setup.locator('[data-act="pair-apply"]').isEnabled());
  const [backup] = await Promise.all([setup.waitForEvent('download'), setup.locator('[data-act="pair-export"]').click()]);
  assert.ok(JSON.parse(await readFile(await backup.path(), 'utf8')).candidate);
  let proceed;
  const hold = new Promise(resolve => { proceed = resolve; });
  await setup.route(api + 'file/Second-Template', async route => {
    if (route.request().method() === 'PATCH') await hold;
    await route.continue();
  });
  await setup.locator('[data-act="pair-apply"]').click();
  try {
    await setup.getByText(/正在保存模板和方案/).first().waitFor();
    assert.doesNotMatch(await setup.locator('.foot').innerText(), /中断|失败/);
    assert.equal(await setup.locator('.notice').getAttribute('data-notice-tone'), 'info');
  } finally { proceed(); }
  await setup.getByText(/模板和方案已保存到 Sub-Store，并已核对/).first().waitFor();
  const output = parse(await req('file/Second-Output'));
  assert.deepEqual(output['proxy-groups'], incoming['proxy-groups']);
  assert.deepEqual(output.rules, incoming.rules);
  // Existing nodes were read while detection was off. Save before any real queries.
  await setup.locator('[data-act="view"][data-id="engine"]').click();
  await setup.locator('[data-act="engine-tab"][data-id="detection"]').click();
  await setup.locator('[data-field="eng-enable-iplens"] + .pf-switch-track').click();
  assert.equal(await setup.locator('[data-act="engine-ip-strategy"][data-id="eco"]').getAttribute('aria-checked'), 'true');
  assert.match(await setup.locator('[data-testid="engine-card-iplens"]').innerText(), /仅查看检测结果/);
  assert.ok(await setup.locator('[data-act="engine-save-and-refresh"]').isEnabled());
  assert.doesNotMatch(await setup.locator('.foot').innerText(), /待首次检测/);
  const startDetection = setup.locator('.foot-actions [data-act="save-direct"]');
  assert.ok(await startDetection.isEnabled());
  await startDetection.click();
  await setup.getByText(/方案已保存到 Sub-Store，并已核对/).first().waitFor();
  assert.doesNotMatch(await setup.locator('.foot').innerText(), /项问题需要处理，请先查看「配置检查」/);
  await setup.locator('[data-act="view"][data-id="node"]').click();
  assert.ok(await setup.locator('[data-act="refresh-nodes"]').isEnabled());
  const enabled = JSON.parse((await read('wholeFile/Second-Policy')).content).workbench;
  assert.notEqual(enabled.engine?.enableIPLens, false);
  assert.equal(enabled.engine.iplens.queryStrategy, 'eco');
  assert.equal(enabled.globalRule, undefined);
  // The previous snapshot is still ungraded. Applying a strict filter disables remote save while silent auto-draft preserves it across reload.
  await setup.locator('[data-act="node-sub"][data-id="filter"]').click();
  await setup.locator('[data-act="f-quality-preset"][data-id="exclude-high-risk"]').click();
  await setup.locator('[data-act="f-apply"][data-id="global"]').click();
  assert.match(await setup.locator('.foot').innerText(), /暂无可生成的节点/);
  assert.ok(await setup.locator('.foot-actions [data-act="save-direct"]').isDisabled());
  await setup.getByText(/本机已自动暂存/).first().waitFor();
  await setup.reload();
  await setup.getByText(/已恢复上次未提交/).first().waitFor();
  await setup.locator('[data-act="view"][data-id="node"]').click();
  await setup.locator('[data-act="node-sub"][data-id="filter"]').click();
  assert.equal(await setup.locator('[data-act="f-quality-preset"][data-id="exclude-high-risk"]').getAttribute('aria-checked'), 'true');
  assert.deepEqual(JSON.parse((await read('wholeFile/Second-Policy')).content).workbench, enabled);
  await setup.close();
  console.log('Quick installation, integrity, resume, conflict protection, offline fallback and workbench OK');
}
