import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { parse } from 'yaml';

async function localContext(browser, origin) {
  const context = await browser.newContext({
    locale: 'zh-CN', viewport: { width: 1360, height: 850 }, acceptDownloads: true, serviceWorkers: 'block',
  });
  await context.route(/^https?:/, route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  return context;
}

async function clickSection(page, name) {
  const tab = page.getByRole('tab', { name, exact: true });
  if (await tab.isVisible()) await tab.click();
}

async function submitFrontend(page, method, url) {
  const [saved] = await Promise.all([
    page.waitForResponse(response => response.request().method() === method && response.url() === url),
    page.locator('.submit-btn').click(),
  ]);
  assert.ok(saved.ok(), `Frontend ${method} failed (${saved.status()})`);
}

export async function checkRemoteScriptLink({ api, origin, name, link }) {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, headless: true });
  try {
    const context = await localContext(browser, origin);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${origin}/edit/files/${name}?magicpath=proxy-workflow-test`);
    await page.locator('.submit-btn').waitFor();
    await clickSection(page, '操作');
    const field = page.getByPlaceholder(/完整远程脚本链接/);
    await field.fill(link);
    await field.press('Tab');
    await submitFrontend(page, 'PATCH', `${api}/api/file/${name}`);
  } finally {
    await browser.close();
  }
}

export async function checkBatchSync({ api, origin }) {
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, headless: true });
  try {
    const context = await localContext(browser, origin);
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(`${origin}/sync?magicpath=proxy-workflow-test`);
    const uploadAll = page.locator('.upload-all-btn').filter({ has: page.locator('[data-icon="cloud-arrow-up"]') });
    await uploadAll.waitFor();
    const [response] = await Promise.all([
      page.waitForResponse(target => target.url() === `${api}/api/sync/artifacts`),
      uploadAll.click(),
    ]);
    return { status: response.status(), text: await response.text() };
  } finally {
    await browser.close();
  }
}

export async function checkNativeWorkbench({ api, origin, expect, local, save, readProject, checkMihomo, refreshFixture }) {
  const prefix = 'browser-workbench';
  const objects = Object.fromEntries(['bundle', 'policy', 'base', 'output', 'snapshot', 'editor', 'sources', 'a', 'b']
    .map(name => [name, prefix + '-' + name]));
  const [bundle, entry, html, host] = await Promise.all(['policy.js', 'entry.js', 'editor.html', 'host-editor.js']
    .map(name => readProject('dist/' + name)));
  const operator = (content, args) => [{ type: 'Script Operator', args: { mode: 'script', content, arguments: args } }];
  const resource = (name, port) => JSON.stringify({ proxies: [{ name, type: 'socks5', server: '192.0.2.9', port }] });
  const createSource = (name, content) => expect(201, '/api/subs', 'POST', { name, source: 'local', content });
  await createSource(objects.a, resource('日本 A', 1080));
  await expect(201, '/api/collections', 'POST', { name: objects.sources, subscriptions: [objects.a] });
  const template = { 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: ['REJECT'] }], rules: ['MATCH,Daily'] };
  const policy = { schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: prefix, revision: 1, groups: {}, workbench: {} };
  const published = '/api/file/' + objects.output;
  const snapshot = '/api/file/' + objects.snapshot;
  await local(objects.base, JSON.stringify(template));
  await local(objects.bundle, bundle);
  await local(objects.policy, JSON.stringify(policy));
  await local(objects.output, 'generate', operator(entry, { profileId: prefix, collection: objects.sources,
    bundleFile: objects.bundle, policyFile: objects.policy, templateFile: objects.base, snapshotFile: objects.snapshot }));
  await local(objects.snapshot, 'snapshot', operator(entry, { profileId: prefix, mode: 'snapshot',
    bundleFile: objects.bundle, outputFile: objects.output }));
  await local(objects.editor, html, operator(host, { outputFile: objects.output, snapshotFile: objects.snapshot }));
  assert.deepEqual(JSON.parse(await expect(200, snapshot)), { code: 'E_NO_SNAPSHOT' });

  const refreshFiles = Object.fromEntries(['bundle', 'policy', 'base', 'output', 'snapshot', 'editor', 'source', 'noCacheSource', 'emptySource', 'collection']
    .map(name => [name, prefix + '-refresh-' + name]));
  const refreshProfile = prefix + '-refresh';
  const refreshOptions = { profileId: refreshProfile, collection: refreshFiles.collection, bundleFile: refreshFiles.bundle,
    policyFile: refreshFiles.policy, templateFile: refreshFiles.base, snapshotFile: refreshFiles.snapshot };
  const refreshTemplate = { 'proxy-groups': [{ name: 'Refresh Pool', type: 'select', proxies: ['REJECT'] }], rules: ['MATCH,Refresh Pool'] };
  const refreshPolicy = { schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: refreshProfile, revision: 1, groups: {}, workbench: {} };
  // Use #cacheTtl=4 so Sub-Store caches the remote source deterministically for 4s without altering global settings.
  await expect(201, '/api/subs', 'POST', { name: refreshFiles.source, source: 'remote', url: refreshFixture.url + '#cacheTtl=4' });
  await expect(201, '/api/subs', 'POST', { name: refreshFiles.noCacheSource, source: 'remote', url: refreshFixture.noCacheUrl, noCache: true });
  await expect(201, '/api/subs', 'POST', { name: refreshFiles.emptySource, source: 'remote', url: refreshFixture.emptyYamlUrl, noCache: true });
  await expect(201, '/api/collections', 'POST', { name: refreshFiles.collection, subscriptions: [refreshFiles.source] });
  await local(refreshFiles.bundle, bundle);
  await local(refreshFiles.base, JSON.stringify(refreshTemplate));
  await local(refreshFiles.policy, JSON.stringify(refreshPolicy));
  await local(refreshFiles.output, 'generate', operator(entry, refreshOptions));
  await local(refreshFiles.snapshot, 'snapshot', operator(entry, { ...refreshOptions, mode: 'snapshot', outputFile: refreshFiles.output }));
  await local(refreshFiles.editor, html, operator(host, { outputFile: refreshFiles.output, snapshotFile: refreshFiles.snapshot }));
  const refreshOutput = '/api/file/' + refreshFiles.output;
  const refreshSnapshot = '/api/file/' + refreshFiles.snapshot;
  const refreshYamlBefore = await expect(200, refreshOutput);
  const refreshCheckpoint = await expect(200, refreshSnapshot);
  const refreshOutputFileBefore = await expect(200, '/api/wholeFile/' + refreshFiles.output);

  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, headless: true });
  try {
    const context = await localContext(browser, origin);
    const official = await context.newPage();
    await official.goto(origin + '/files?magicpath=proxy-workflow-test');
    await official.locator('.sub-item-wrapper').getByText(objects.editor, { exact: true }).waitFor();
    const editor = await context.newPage();
    editor.setDefaultTimeout(12000);
    editor.on('dialog', dialog => dialog.accept());
    const errors = [];
    editor.on('pageerror', error => errors.push(error.message));
    const requests = [];
    editor.on('request', request => requests.push([request.method(), request.url()]));
    const status = text => editor.locator('.notice').filter({ hasText: text }).waitFor();
    const click = (action, id) => editor.locator('button[data-act="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const outputState = async state => editor.locator('[data-output-state="' + state + '"]').first().waitFor();
    const isOutput = url => new URL(url).pathname.endsWith(published);
    const editorUrl = api + '/file/' + objects.editor;
    const response = await editor.goto(editorUrl);
    assert.match(response.headers()['content-security-policy'], /sha256-/);
    await status('没有可读取的最近成功快照');
    assert.equal(requests.filter(([, url]) => isOutput(url)).length, 0);
    // Exercise the private file reader with a disposable encrypted credential only.
    const { newSecretsKey, serializeSecretsFile } = await import('../src/iplens/secrets.mjs');
    const secretsKey = newSecretsKey();
    const secretsFile = prefix + '-private';
    const marker = 'fixture-only-<key>&' + 'a'.repeat(82);
    await local(secretsFile, await serializeSecretsFile({ abuseipdb: { api_key: marker } }, secretsKey));
    const processFixture = operator(await readProject('dist/proxyflow-pipeline.js'), { secretsFile, secretsKey });
    await expect(200, '/api/collection/' + objects.sources, 'PATCH', { process: processFixture });
    await click('view', 'engine');
    await click('engine-secrets-open');
    const card = editor.locator('[data-sec-provider="abuseipdb"]');
    await card.waitFor();
    const start = requests.length;
    assert.equal(await card.locator('input').count(), 0);
    await click('sec-view', 'abuseipdb');
    await card.locator('.sec-saved code').waitFor();
    assert.equal(await card.locator('.sec-saved code').textContent(), marker);
    assert.ok(await editor.locator('[data-act="sec-save"]').isDisabled());
    await click('sec-view', 'abuseipdb');
    assert.equal(await card.locator('code').count(), 0);
    await click('sec-edit', 'abuseipdb');
    assert.equal(await card.locator('input').inputValue(), '');
    await card.locator('input').fill('replacement');
    await click('sec-edit', 'abuseipdb');
    assert.ok(await editor.locator('[data-act="sec-save"]').isDisabled());
    await click('sec-view', 'abuseipdb');
    await card.locator('.sec-saved code').waitFor();
    await editor.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    assert.equal(await card.locator('code').count(), 0);
    // Simulate an expired timer without waiting 30 seconds in every CI run.
    await editor.evaluate(() => {
      const original = window.setTimeout;
      window.setTimeout = function (fn, ms, ...args) {
        if (ms === 30000) {
          window.setTimeout = original;
          window.expireCredential = fn;
        }
        return original.call(window, fn, ms, ...args);
      };
    });
    await click('sec-view', 'abuseipdb');
    await card.locator('.sec-saved code').waitFor();
    await editor.evaluate(() => window.expireCredential());
    assert.equal(await card.locator('code').count(), 0);
    // Close and reopen before the encrypted file arrives.
    let release;
    const hold = new Promise(resolve => { release = resolve; });
    const keyRoute = '**/wholeFile/' + secretsFile;
    await editor.route(keyRoute, async route => { await hold; await route.continue(); }, { times: 1 });
    const pendingRead = editor.waitForRequest(keyRoute);
    await click('sec-view', 'abuseipdb');
    await pendingRead;
    await click('close');
    await click('engine-secrets-open');
    await card.waitFor();
    const complete = editor.waitForResponse(keyRoute);
    release();
    await complete;
    await editor.waitForLoadState('networkidle');
    assert.equal(await card.locator('code').count(), 0);
    await click('close');
    assert.ok(requests.slice(start).every(([method]) => method === 'GET'));
    assert.equal(await editor.evaluate(v => JSON.stringify([localStorage, sessionStorage]).includes(v), marker), false);
    await expect(200, '/api/collection/' + objects.sources, 'PATCH', { process: [] });
    await editor.reload();
    await status('没有可读取的最近成功快照');
    console.log('Private credential view, hide, cancellation and no writes passed');
    const firstResponse = editor.waitForResponse(res => isOutput(res.url()));
    await click('generate');
    await status('已生成完整 YAML');
    await outputState('generated');
    assert.ok(await editor.locator('.code-preview').isVisible());
    const first = await firstResponse;
    const oldYaml = await first.text();
    const oldReceipt = first.headers()['x-proxyflow-snapshot'];
    const oldCheckpoint = await expect(200, snapshot);
    const onOutput = url => isOutput(url.href);
    assert.ok(oldReceipt.includes(new URL(first.url()).searchParams.get('pwGeneration')));
    assert.equal(first.headers()['cache-control'], 'no-store');

    await editor.route(onOutput, route => route.fulfill({
      status: 200, body: oldYaml, headers: { 'x-proxyflow-snapshot': oldReceipt },
    }), { times: 1 });
    await click('generate');
    await outputState('unverified');
    assert.equal(await editor.locator('.code-preview').count(), 0);
    assert.equal(await expect(200, snapshot), oldCheckpoint);

    const requestsBeforeRead = requests.filter(([, url]) => isOutput(url)).length;
    await click('view', 'node');
    await click('latest');
    await status('已核对，仍是当前显示的节点数据');
    assert.equal(requests.filter(([, url]) => isOutput(url)).length, requestsBeforeRead);

    await click('view', 'output');
    let outputRequested = false;
    const detectOutput = request => { if (isOutput(request.url())) outputRequested = true; };
    editor.on('request', detectOutput);
    const rejectConfirmation = route => outputRequested ? route.fulfill({
      status: 503, body: 'E_ROLE_CONFLICT https://private.invalid/secret?token=test',
    }) : route.continue();
    const snapshotUrl = api + '/file/' + objects.snapshot;
    await editor.route(snapshotUrl, rejectConfirmation);
    await click('generate');
    await status('当前结果待核对');
    await outputState('unverified');
    assert.equal(await editor.locator('.code-preview').count(), 0);
    assert.doesNotMatch(await editor.locator('body').innerText(), /private\.invalid|token=test/);
    await editor.unroute(snapshotUrl, rejectConfirmation);
    editor.off('request', detectOutput);

    const existingOutput = await expect(200, published);
    const snapshotBeforeSkipped = await expect(200, snapshot);
    for (const [header, diagnostic] of [
      ['skipped', '最近成功节点数据未更新'],
      ['failed', '最近成功节点数据写入失败'],
      ['', '无法与当前方案和最近成功节点数据核对'],
      ['wrong-digest', '无法与当前方案和最近成功节点数据核对'],
    ]) {
      await editor.route(onOutput, route => {
        const requestId = new URL(route.request().url()).searchParams.get('pwGeneration');
        const receipt = header === 'wrong-digest' ? 'advanced:' + requestId + ':' + '0'.repeat(64) : header;
        return route.fulfill({ status: 200, body: existingOutput, headers: receipt ? { 'x-proxyflow-snapshot': receipt } : {} });
      }, { times: 1 });
      await click('generate');
      await status('当前结果待核对');
      await outputState('unverified');
      await editor.locator('.workspace-main').getByText(diagnostic, { exact: false }).waitFor();
      assert.equal(await editor.locator('.code-preview').count(), 0);
      assert.equal(await expect(200, snapshot), snapshotBeforeSkipped);
    }
    await click('generate');
    await status('已生成完整 YAML');
    await outputState('generated');
    assert.equal(await editor.locator('.code-preview').innerText().then(text => text.trim()), oldYaml.trim());

    await click('view', 'group');
    await click('g-filter-toggle', 'Daily');
    await editor.locator('[data-field="g-auto-enabled:Daily"]').check();
    await click('f-quick-add', 'group:Daily:root:name:contains');
    await editor.locator('[data-field="f-tentry:group:Daily:0"]').fill('日本');
    await editor.locator('[data-field="f-tentry:group:Daily:0"]').press('Enter');
    await click('f-apply', 'group:Daily');
    await click('view', 'output');
    await outputState('draft');
    assert.equal(await editor.locator('.code-preview').count(), 0);

    // Direct formal save (C UX: no redundant confirmation drawer for normal policy save)
    await click('save-direct');
    await status('已保存并读回配置方案');
    assert.equal(requests.filter(([method, url]) => method === 'PATCH' && url === api + '/file/' + objects.policy).length, 1);
    const revision = JSON.parse((JSON.parse(await expect(200, '/api/wholeFile/' + objects.policy)).data).content);
    assert.equal(revision.revision, 2);
    await outputState('stale');
    assert.match(await editor.locator('.statusline').innerText(), /历史节点数据/);
    assert.equal(await editor.locator('.code-preview').count(), 0);
    await editor.close();

    // The original entry picks up a new synthetic native source with the HTML closed.
    await createSource(objects.b, resource('日本 B', 1081));
    await expect(200, '/api/collection/' + objects.sources, 'PATCH', { subscriptions: [objects.a, objects.b] });
    const output = await expect(200, published);
    assert.deepEqual(parse(output)['proxy-groups'][0].proxies, ['REJECT', '日本 A', '日本 B']);
    const prior = await expect(200, snapshot);
    await expect(200, '/api/sub/' + objects.a);
    assert.equal(await expect(200, snapshot), prior);
    await save(objects.bundle, bundle + '\n// Different installed bundle');
    assert.match(await expect(500, snapshot), /E_BUNDLE_DIGEST/);
    assert.match(await expect(500, published), /E_BUNDLE_DIGEST/);
    await save(objects.bundle, bundle);
    assert.equal(await expect(200, snapshot), prior);
    await save(objects.policy, JSON.stringify({ ...revision, groups: { Missing: { mode: 'manual', members: [] } } }));
    await expect(500, published);
    assert.equal(await expect(200, snapshot), prior);
    await save(objects.policy, JSON.stringify(revision));

    const reopened = await context.newPage();
    reopened.on('pageerror', error => errors.push(error.message));
    await reopened.goto(editorUrl);
    await reopened.getByRole('status').getByText('已读取活动方案', { exact: false }).waitFor();
    await reopened.reload();
    await reopened.getByRole('status').getByText('已读取活动方案', { exact: false }).waitFor();
    await reopened.getByText('日本 B', { exact: true }).waitFor();

    const offline = await context.newPage();
    await offline.goto(new URL('../dist/editor.html', import.meta.url).href);
    const importFile = (type, name, input) => offline.locator('[data-file="' + type + '"]').setInputFiles({
      name, mimeType: 'text/plain', buffer: Buffer.from(input),
    });
    const act = (name, id) => offline.locator('button[data-act="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const fixtureBytes = parse(output).proxies;
    await act('view', 'settings');
    await importFile('policy', 'policy.json', JSON.stringify(revision));
    await offline.getByRole('status').getByText('已导入配置方案').waitFor();
    await act('view', 'template');
    await importFile('template', 'base.yaml', JSON.stringify(template));
    await offline.getByRole('status').getByText('已载入配套模板', { exact: false }).waitFor();
    await act('view', 'node');
    await act('node-sub', 'sources');
    await importFile('nodes', objects.a, JSON.stringify({ proxies: [fixtureBytes[0]] }));
    await offline.getByRole('status').getByText('已载入节点来源', { exact: false }).waitFor();
    await importFile('nodes', objects.b, JSON.stringify({ proxies: [fixtureBytes[1]] }));
    await offline.getByRole('status').getByText(objects.b, { exact: false }).waitFor();
    await act('view', 'output');
    await act('preview-mode', 'yaml');
    assert.deepEqual(parse(await offline.locator('.code-preview').innerText()), parse(output));
    await offline.close();

    // 0.4.5-D: Independent refresh follows Sub-Store native cache strategy (no forced noCache),
    // reuses valid cache even when upstream temporarily fails, respects per-sub noCache & legitimate empty YAML,
    // picks up changes after cache expiry, and never publishes YAML or advances the success snapshot.
    const waitCacheExpiry = () => new Promise(resolve => setTimeout(resolve, 4300));
    const refreshPage = await context.newPage();
    refreshPage.setDefaultTimeout(10000);
    let dismissNextDialog = false;
    const seenDialogs = [];
    refreshPage.on('dialog', dialog => {
      seenDialogs.push(dialog.message());
      if (dismissNextDialog) {
        dismissNextDialog = false;
        dialog.dismiss();
      } else {
        dialog.accept();
      }
    });
    const refreshRequests = [];
    refreshPage.on('request', request => refreshRequests.push([request.method(), request.url()]));
    const refreshClick = (action, id) => refreshPage.locator('button[data-act="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const refreshStatus = text => refreshPage.getByRole('status').getByText(text, { exact: false }).waitFor();
    await refreshPage.goto(api + '/file/' + refreshFiles.editor);
    await refreshStatus('已读取活动方案');
    await refreshClick('view', 'node');

    // Case A: Prime fresh 2s cache via expiry + refresh, then verify valid cache hit (0 upstream requests) & valid cache + upstream 503 still succeeds
    await waitCacheExpiry();
    const reqBeforePrime = refreshFixture.requests();
    await refreshClick('refresh-nodes');
    await refreshStatus('已获取 1 个节点（按 Sub-Store 缓存设置）');
    assert.equal(refreshFixture.requests(), reqBeforePrime + 1, 'expired cache must trigger 1 real upstream fetch');
    const inspectRequests = refreshRequests.filter(([method, url]) => method === 'GET' && new URL(url).pathname.endsWith(refreshOutput));
    assert.equal(inspectRequests.length, 1);
    const inspectUrl = new URL(inspectRequests[0][1]);
    assert.ok(inspectUrl.searchParams.has('pwInspect'));
    assert.equal(inspectUrl.searchParams.has('noCache'), false, 'ordinary refresh must not force noCache=true');
    assert.equal(inspectUrl.searchParams.has('pwGeneration'), false);

    // While 2s cache is valid, rename & set upstream 503 -> normal refresh & formal output both reuse valid Sub-Store cache (0 upstream requests!)
    const reqWhileCached = refreshFixture.requests();
    refreshFixture.rename('Refresh after');
    refreshFixture.fail(true);
    await refreshClick('refresh-nodes');
    await refreshStatus('已获取 1 个节点（按 Sub-Store 缓存设置）');
    assert.equal(refreshFixture.requests(), reqWhileCached, 'valid cache must be reused (0 upstream requests) even when upstream is 503');
    await refreshPage.getByRole('heading', { name: 'Refresh before', exact: true }).waitFor();
    assert.equal((await expect(200, refreshOutput)).includes('Refresh before'), true);
    assert.equal(refreshFixture.requests(), reqWhileCached, 'formal output must match ordinary refresh cache behavior');
    const snapAfterFormalCachedGen = await expect(200, refreshSnapshot);

    // Case B (D-REV-04): Single-sub noCache=true bypasses cache on BOTH initial and subsequent warm fetches
    // while normal cached sibling stays at 0 requests, and legitimate empty YAML (proxies: []) does not block.
    const refreshCol = JSON.parse(await expect(200, '/api/collection/' + refreshFiles.collection)).data;
    await expect(200, '/api/collection/' + refreshFiles.collection, 'PATCH', {
      ...refreshCol, subscriptions: [refreshFiles.source, refreshFiles.noCacheSource, refreshFiles.emptySource],
    });
    const cachedReqsBeforeMixed = refreshFixture.requests();
    const noCacheReqsBeforeMixed = refreshFixture.noCacheRequests();
    const emptyReqsBeforeMixed = refreshFixture.emptyYamlRequests();
    const patchesBeforeMixed = refreshRequests.filter(([method]) => method === 'PATCH').length;
    await refreshClick('refresh-nodes');
    await refreshStatus('已获取 2 个节点（按 Sub-Store 缓存设置）');
    assert.equal(refreshFixture.requests(), cachedReqsBeforeMixed, 'cached normal source must not be re-fetched when sibling has noCache:true');
    assert.equal(refreshFixture.noCacheRequests(), noCacheReqsBeforeMixed + 1, 'per-sub noCache:true first fetch');
    assert.equal(refreshFixture.emptyYamlRequests(), emptyReqsBeforeMixed + 1, 'legitimate empty YAML source must be fetched without blocking');
    await refreshPage.locator('.sidelist').getByRole('button', { name: 'NoCache-v1' }).waitFor();

    // Consecutive warm refresh inside the same 4s valid cache window after renaming noCache upstream node:
    refreshFixture.renameNoCache('NoCache-v2');
    await refreshClick('refresh-nodes');
    await refreshStatus('已获取 2 个节点（按 Sub-Store 缓存设置）');
    assert.equal(refreshFixture.requests(), cachedReqsBeforeMixed, 'normal source must remain cached (0 additional requests) during warm consecutive refresh');
    assert.equal(refreshFixture.noCacheRequests(), noCacheReqsBeforeMixed + 2, 'per-sub noCache:true must bypass cache on warm consecutive refresh');
    await refreshPage.locator('.sidelist').getByRole('button', { name: 'NoCache-v2' }).waitFor();
    assert.equal(refreshRequests.filter(([method]) => method === 'PATCH').length, patchesBeforeMixed);
    assert.equal(await expect(200, refreshSnapshot), snapAfterFormalCachedGen);
    await expect(200, '/api/collection/' + refreshFiles.collection, 'PATCH', refreshCol);

    // Case C: After cache expires and upstream recovers with renamed node, refresh fetches new node without advancing snapshot or generating YAML
    refreshFixture.fail(false);
    await waitCacheExpiry();
    const reqBeforeAfter = refreshFixture.requests();
    await refreshClick('refresh-nodes');
    await refreshStatus('已获取 1 个节点（按 Sub-Store 缓存设置）');
    assert.equal(refreshFixture.requests(), reqBeforeAfter + 1, 'expired cache must fetch updated upstream node');
    await refreshPage.getByRole('heading', { name: 'Refresh after', exact: true }).waitFor();
    assert.equal(refreshRequests.filter(([method]) => method === 'PATCH').length, 0);
    assert.equal(await expect(200, refreshSnapshot), snapAfterFormalCachedGen);
    assert.equal(await expect(200, '/api/wholeFile/' + refreshFiles.output), refreshOutputFileBefore);
    assert.equal(JSON.parse(refreshCheckpoint).nodes[0].name, 'Refresh before');
    assert.deepEqual(parse(refreshYamlBefore)['proxy-groups'][0].proxies, ['REJECT']);

    // D-REV-02: Canceling "读取上次数据" confirm dialog ends loading state, preserves refreshed node & unsaved edits across view switches, 0 PATCH/upstream fetch
    await refreshPage.locator('[data-field="inline-node-role"]').selectOption('all');
    const reqBeforeCancelLatest = refreshFixture.requests();
    const dialogsBeforeCancel = seenDialogs.length;
    dismissNextDialog = true;
    await refreshClick('latest');
    await refreshStatus('已取消读取上次成功节点数据，保留当前节点数据。');
    assert.equal(seenDialogs.length, dialogsBeforeCancel + 1, 'cancel test must actually trigger and dismiss confirm dialog');
    assert.doesNotMatch(await refreshPage.locator('.data-bar').innerText(), /正在获取订阅节点/);
    // Switch away and back to node view to confirm loading state does not persist
    await refreshClick('view', 'group');
    await refreshClick('view', 'node');
    assert.doesNotMatch(await refreshPage.locator('.data-bar').innerText(), /正在获取订阅节点/);
    await refreshPage.getByRole('heading', { name: 'Refresh after', exact: true }).waitFor();
    assert.equal(await refreshPage.locator('[data-field="inline-node-role"]').inputValue(), 'all');
    assert.equal(refreshFixture.requests(), reqBeforeCancelLatest, 'canceling latest must not fetch upstream');
    assert.equal(refreshRequests.filter(([method]) => method === 'PATCH').length, 0);
    assert.equal(await expect(200, refreshSnapshot), snapAfterFormalCachedGen);
    await refreshClick('undo');
    assert.equal(await refreshPage.locator('[data-field="inline-node-role"]').inputValue(), 'normal');

    // Online template candidate & centered pair save modal with mandatory backup
    const candidateTemplate = { ...refreshTemplate, dns: { enable: false } };
    await refreshClick('view', 'template');
    await refreshPage.locator('[data-file="template"]').setInputFiles({ name: 'refresh-template.yaml', mimeType: 'text/yaml',
      buffer: Buffer.from(JSON.stringify(candidateTemplate)) });
    await refreshPage.getByRole('dialog', { name: '应用 YAML 模板候选' }).waitFor();
    await refreshClick('template-apply');
    await refreshStatus('尚未保存');
    await refreshClick('save');
    assert.match(await refreshPage.locator('.drawerbody').innerText(), /模板与方案将按顺序更新/);
    const [recoveryDownload] = await Promise.all([refreshPage.waitForEvent('download'), refreshClick('pair-export')]);
    const { readFile } = await import('node:fs/promises');
    const recovery = JSON.parse(await readFile(await recoveryDownload.path(), 'utf8'));
    assert.equal(recovery.kind, 'proxyflow-template-pair-recovery');
    assert.equal(recovery.binding.templateFile, refreshFiles.base);
    await refreshPage.locator('[data-field="pairBackupSaved"]:not([disabled])').waitFor();
    await refreshPage.locator('[data-field="pairBackupSaved"]').check();
    const patchesBeforePair = refreshRequests.filter(([method]) => method === 'PATCH').length;
    await refreshClick('pair-apply');
    await refreshStatus('Template 与 Policy 已分别写入并读回核对');
    const pairPatches = refreshRequests.slice().filter(([method]) => method === 'PATCH');
    assert.equal(pairPatches.length - patchesBeforePair, 2);
    assert.ok(pairPatches.some(([, url]) => new URL(url).pathname.endsWith('/' + refreshFiles.base)));
    assert.ok(pairPatches.some(([, url]) => new URL(url).pathname.endsWith('/' + refreshFiles.policy)));
    const remoteTemplate = JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.base)).data.content;
    const remotePolicy = JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.policy)).data.content;
    const expectedRemoteTemplate = { 'proxy-groups': [{ name: 'Refresh Pool', type: 'select' }], rules: ['MATCH,Refresh Pool'], dns: { enable: false } };
    assert.deepEqual(parse(remoteTemplate), expectedRemoteTemplate);
    assert.equal(JSON.parse(remotePolicy).workbench.contract, 'explicit-members-v1');
    assert.equal(JSON.parse(remotePolicy).workbench.templateId, await (await import('../src/identity.mjs')).digestIdentity(expectedRemoteTemplate));
    await refreshPage.goto(api + '/file/' + refreshFiles.editor);
    await refreshStatus('已读取活动方案');
    assert.doesNotMatch(await refreshPage.locator('.statusline').innerText(), /不一致/);

    // Silent auto-save local recovery (0 PATCH), top recovery bar on reload, restore, discard, and invalid YAML text rejection
    const patchesBeforeDraft = refreshRequests.filter(([method]) => method === 'PATCH').length;
    await refreshClick('view', 'group');
    await refreshPage.locator('button[data-act="inline-group-hidden"][data-id="yes"]').click();
    assert.match(await refreshPage.locator('.foot-main').innerText(), /有未保存修改/);
    await refreshPage.waitForTimeout(750);
    assert.match(await refreshPage.locator('.foot').innerText(), /本机已自动暂存/);
    assert.equal(refreshRequests.filter(([method]) => method === 'PATCH').length, patchesBeforeDraft);
    await refreshPage.goto(api + '/file/' + refreshFiles.editor);
    await refreshPage.locator('[data-testid="local-draft-recovery-bar"]').waitFor();
    await refreshPage.locator('[data-testid="local-draft-recovery-bar"] [data-act="draft-restore"]').click();
    await refreshStatus('已恢复上次未提交的本机编辑');
    assert.equal(refreshRequests.filter(([method]) => method === 'PATCH').length, patchesBeforeDraft);
    await refreshClick('undo');
    await refreshClick('view', 'template');
    await refreshPage.locator('[data-field="templateText"]').fill('proxy-groups: [');
    await refreshClick('template-check');
    await refreshPage.getByRole('alert').getByText('无法解析 YAML。', { exact: false }).waitFor();
    assert.equal(JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.base)).data.content, remoteTemplate);
    const generatedAfterPair = await expect(200, refreshOutput);
    await checkMihomo(generatedAfterPair);
    const snapshotAfterPair = JSON.parse(await expect(200, refreshSnapshot));
    assert.ok(snapshotAfterPair.revision > JSON.parse(refreshCheckpoint).revision);
    assert.deepEqual(parse(generatedAfterPair).dns, candidateTemplate.dns);
    assert.deepEqual(parse(generatedAfterPair)['proxy-groups'][0].proxies, ['REJECT']);
    await refreshPage.close();

    // refresh-nodes HTTP 503 failure (after cache expiry so a real download occurs!)
    // preserves pre-refresh nodes, unsaved edits, dirty state, and remote files/snapshot
    const failPage = await context.newPage();
    failPage.setDefaultTimeout(10000);
    failPage.on('dialog', dialog => dialog.accept());
    const failRequests = [];
    failPage.on('request', request => failRequests.push([request.method(), request.url()]));
    const failClick = (action, id) => failPage.locator('button[data-act="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const failStatus = text => failPage.locator('.notice').filter({ hasText: text }).waitFor();
    await failPage.goto(api + '/file/' + refreshFiles.editor);
    await failStatus('已读取活动方案');
    await failClick('view', 'node');
    await failPage.getByRole('heading', { name: 'Refresh after', exact: true }).waitFor();
    await failPage.locator('[data-field="inline-node-role"]').selectOption('all');
    await failClick('view', 'group');
    await failClick('addmember');
    await failPage.locator('.drawer input[type="checkbox"]').first().check();
    await failClick('picker-apply');
    await failPage.getByText('有未保存修改', { exact: false }).waitFor();
    const remotePolicyBefore503 = await expect(200, '/api/wholeFile/' + refreshFiles.policy);
    const remoteSnapshotBefore503 = await expect(200, refreshSnapshot);
    const patchesBefore503 = failRequests.filter(([method]) => method === 'PATCH').length;
    await waitCacheExpiry();
    const reqBefore503 = refreshFixture.requests();
    refreshFixture.fail(true);
    await failClick('view', 'node');
    await failClick('refresh-nodes');
    await failStatus('无法获取订阅节点');
    await failStatus('已保留当前节点和未保存的修改');
    assert.equal(refreshFixture.requests(), reqBefore503 + 1, '503 failure test must hit upstream after cache expiry');
    // No duplicate error copy in data-bar while status error card is shown
    assert.equal(await failPage.locator('.data-bar .error').count(), 0);
    assert.equal(failRequests.filter(([method]) => method === 'PATCH').length, patchesBefore503);
    assert.equal(await expect(200, '/api/wholeFile/' + refreshFiles.policy), remotePolicyBefore503);
    assert.equal(await expect(200, refreshSnapshot), remoteSnapshotBefore503);
    // Standalone native Output also fails closed (HTTP 500 E_COLLECTION_READ) without advancing snapshot
    const failOutText = await expect(500, refreshOutput);
    assert.match(failOutText, /E_COLLECTION_READ/);
    assert.equal(await expect(200, refreshSnapshot), remoteSnapshotBefore503);
    await failPage.getByText('有未保存修改', { exact: false }).waitFor();
    await failPage.getByRole('heading', { name: 'Refresh after', exact: true }).waitFor();
    assert.equal(await failPage.locator('[data-field="inline-node-role"]').inputValue(), 'all');
    // Recovery after upstream returns (failed download was not cached, so recovery fetches immediately!)
    refreshFixture.fail(false);
    refreshFixture.rename('Refresh recovered');
    const reqBeforeRecover = refreshFixture.requests();
    await failClick('refresh-nodes');
    await failStatus('已获取 1 个节点（按 Sub-Store 缓存设置）');
    assert.equal(refreshFixture.requests(), reqBeforeRecover + 1, 'recovery after uncached failure must fetch fresh node');
    await failPage.getByRole('heading', { name: 'Refresh recovered', exact: true }).waitFor();
    await failPage.getByText('有未保存修改', { exact: false }).waitFor();
    // C-REV-01 Case 6: Online refresh must NOT enter edit history; undoing authoring edits keeps 'Refresh recovered'
    await failClick('undo');
    await failStatus('已撤销：手动添加成员');
    await failPage.getByRole('heading', { name: 'Refresh recovered', exact: true }).waitFor();
    assert.equal(await failPage.locator('[data-field="inline-node-role"]').inputValue(), 'all');
    await failClick('undo');
    await failStatus('已撤销：修改节点用途');
    await failPage.getByRole('heading', { name: 'Refresh recovered', exact: true }).waitFor();
    assert.equal(await failPage.locator('[data-field="inline-node-role"]').inputValue(), 'normal');
    assert.equal(await failPage.locator('button[data-act="undo"]:visible').first().isDisabled(), true);

    // D-REV-01: After refresh-nodes fails and upstream recovers, formal generate succeeds and clears stale failure hint on return to node view
    await waitCacheExpiry();
    refreshFixture.fail(true);
    await failClick('refresh-nodes');
    await failStatus('无法获取订阅节点');
    await failClick('dismiss-notice');
    await failPage.locator('.data-bar .error').getByText('最近一次获取失败', { exact: false }).waitFor();
    refreshFixture.fail(false);
    refreshFixture.rename('Refresh generated');
    await failClick('view', 'output');
    await failClick('generate');
    await failStatus('已生成完整 YAML 并核对回执');
    await failClick('view', 'node');
    await failPage.getByRole('heading', { name: 'Refresh generated', exact: true }).waitFor();
    assert.match(await failPage.locator('.data-bar-title').innerText(), /上次成功快照/);
    assert.equal(await failPage.locator('.data-bar .error').count(), 0, 'stale refresh failure hint must clear after verified formal generation');
    assert.doesNotMatch(await failPage.locator('.data-bar').innerText(), /获取失败|正在获取/);
    await failPage.close();
    // Standalone Output after workbench closed succeeds with latest generated node
    const recoveredYaml = await expect(200, refreshOutput);
    assert.match(recoveredYaml, /Refresh generated/);
    await checkMihomo(recoveredYaml);

    // Interrupted pair update (Template written, Policy intercepted) -> native Output 500, snapshot unchanged,
    // reopen detects journal with 0 PATCH, pair-resume completes cleanly and passes Mihomo -t.
    const interruptPage = await context.newPage();
    interruptPage.setDefaultTimeout(10000);
    interruptPage.on('dialog', dialog => dialog.accept());
    const intClick = (action, id) => interruptPage.locator('button[data-act="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const intStatus = text => interruptPage.getByRole('status').getByText(text, { exact: false }).waitFor();
    await interruptPage.goto(api + '/file/' + refreshFiles.editor);
    await intStatus('已读取活动方案');
    const policyBeforeInterrupt = JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.policy)).data.content;
    const snapshotBeforeInterrupt = await expect(200, refreshSnapshot);
    const interruptedTemplate = { ...expectedRemoteTemplate, 'mixed-port': 18999 };
    await intClick('view', 'template');
    await interruptPage.locator('[data-field="templateText"]').fill(JSON.stringify(interruptedTemplate));
    await intClick('template-check');
    await interruptPage.getByRole('dialog', { name: '应用 YAML 模板候选' }).waitFor();
    await intClick('template-apply');
    await intStatus('尚未保存');
    await intClick('save');
    await Promise.all([interruptPage.waitForEvent('download'), intClick('pair-export')]);
    await interruptPage.locator('[data-field="pairBackupSaved"]:not([disabled])').waitFor();
    await interruptPage.locator('[data-field="pairBackupSaved"]').check();
    let policyPatchIntercepted;
    const interrupted = new Promise(resolve => { policyPatchIntercepted = resolve; });
    await interruptPage.route('**/api/file/' + refreshFiles.policy, async route => {
      if (route.request().method() === 'PATCH') {
        await route.abort('failed');
        policyPatchIntercepted();
        return;
      }
      await route.continue();
    });
    await intClick('pair-apply');
    await interrupted;
    await interruptPage.close();

    assert.deepEqual(parse(JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.base)).data.content), interruptedTemplate);
    assert.equal(JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.policy)).data.content, policyBeforeInterrupt);
    await expect(500, refreshOutput);
    assert.equal(await expect(200, refreshSnapshot), snapshotBeforeInterrupt);

    const resumePage = await context.newPage();
    resumePage.setDefaultTimeout(10000);
    resumePage.on('dialog', dialog => dialog.accept());
    const resumeRequests = [];
    resumePage.on('request', request => resumeRequests.push([request.method(), request.url()]));
    const resClick = action => resumePage.locator('button[data-act="' + action + '"]:visible').first().click();
    const resStatus = text => resumePage.locator('.notice').filter({ hasText: text }).waitFor();
    await resumePage.goto(api + '/file/' + refreshFiles.editor);
    await resStatus('发现一次未完成的成对更新');
    assert.equal(resumeRequests.filter(([method]) => method === 'PATCH').length, 0);
    await resumePage.locator('button[data-act="pair-resume"]:visible').waitFor();
    await resClick('pair-resume');
    await resStatus('已根据恢复记录完成 Policy 写入并读回核对');
    const resumePatches = resumeRequests.filter(([method]) => method === 'PATCH');
    assert.equal(resumePatches.length, 1);
    assert.ok(new URL(resumePatches[0][1]).pathname.endsWith('/' + refreshFiles.policy));
    const resumedTemplate = JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.base)).data.content;
    const resumedPolicy = JSON.parse(await expect(200, '/api/wholeFile/' + refreshFiles.policy)).data.content;
    assert.deepEqual(parse(resumedTemplate), interruptedTemplate);
    assert.equal(JSON.parse(resumedPolicy).workbench.templateId, await (await import('../src/identity.mjs')).digestIdentity(interruptedTemplate));
    await resumePage.goto(api + '/file/' + refreshFiles.editor);
    await resStatus('已读取活动方案');
    assert.equal(await resumePage.locator('button[data-act="pair-resume"]').count(), 0);
    await resumePage.close();
    const generatedAfterResume = await expect(200, refreshOutput);
    await checkMihomo(generatedAfterResume);
    assert.equal(parse(generatedAfterResume)['mixed-port'], 18999);
    assert.deepEqual(parse(generatedAfterResume)['proxy-groups'][0].proxies, ['REJECT']);
    const snapshotAfterResume = JSON.parse(await expect(200, refreshSnapshot));
    assert.ok(snapshotAfterResume.revision > JSON.parse(snapshotBeforeInterrupt).revision);
    assert.deepEqual(errors, []);
    console.log('Native workbench: stale full response replay rejected, identical freshly generated YAML confirmed, failed verification, read-only refresh, 503 preservation, interrupted pair resume and direct save/readback');
    return output;
  } finally {
    await browser.close();
  }
}

export async function checkStandardNative({ api, origin, expect, local, save, readProject, checkMihomo, published }) {
  const files = Object.fromEntries(['bundle', 'output', 'snapshot', 'editor', 'old-base', 'old-policy', 'new-base', 'new-policy',
    'try-output', 'try-snapshot', 'source', 'added', 'collection'].map(key => [key, 'standard-' + key]));
  const [bundle, entry, html, host] = await Promise.all(['policy.js', 'entry.js', 'editor.html', 'host-editor.js']
    .map(name => readProject('dist/' + name)));
  const op = (script, arguments_) => [{ type: 'Script Operator', args: { mode: 'script', content: script, arguments: arguments_ } }];
  const proxy = (name, port) => ({ name, type: 'socks5', server: '192.0.2.12', port });
  const [fixed, excluded] = [proxy('JP fixed', 19821), proxy('JP exclude', 19822)];
  const resource = proxies => JSON.stringify({ proxies });
  const source = (name, proxies) => expect(201, '/api/subs', 'POST', { name, source: 'local', content: resource(proxies) });
  await source(files.source, [fixed, excluded]);
  await expect(201, '/api/collections', 'POST', { name: files.collection, subscriptions: [files.source] });
  const defaultArgs = { profileId: 'standard', collection: files.collection, bundleFile: files.bundle };
  const args = (base, policy, snapshotFile) => ({ ...defaultArgs, templateFile: base, policyFile: policy, snapshotFile });
  const old = args(files['old-base'], files['old-policy'], files.snapshot);
  const next = args(files['new-base'], files['new-policy'], files.snapshot);
  const initialPolicy = { schemaVersion: 2, profileId: 'standard', revision: 1, groups: {}, identityVersion: 'native-sha256-v1',
    workbench: { resourceIdentity: 'connection-v1' } };
  const oldTemplate = JSON.stringify({ 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: ['REJECT'] }], rules: ['MATCH,Daily'] });
  await local(files.bundle, bundle);
  await local(files['old-base'], oldTemplate);
  await local(files['old-policy'], JSON.stringify(initialPolicy));
  await local(files.output, 'generate', op(entry, old));
  await local(files.snapshot, 'snapshot', op(entry, { ...defaultArgs, mode: 'snapshot', outputFile: files.output }));
  await local(files.editor, html, op(host, { outputFile: files.output, snapshotFile: files.snapshot }));
  const oldYaml = await expect(200, '/api/file/' + files.output);
  const original = {
    'proxy-groups': [
      { name: 'Daily', type: 'select', proxies: ['Auto', 'Fixed', 'DIRECT'], 'default-selected': 'Fixed' },
      { name: 'Auto', type: 'select', 'include-all-proxies': true, filter: 'JP', 'empty-fallback': 'REJECT' },
      { name: 'Fixed', type: 'select', proxies: [fixed.name] },
      { name: 'Native fallback', type: 'fallback', proxies: ['Fixed'], url: 'http://127.0.0.1:1/health', interval: 600 },
      { name: 'Native url-test', type: 'url-test', proxies: ['Fixed'], url: 'http://127.0.0.1:1/health', interval: 600 },
      { name: 'Native balance', type: 'load-balance', proxies: ['Fixed'], strategy: 'consistent-hashing',
        url: 'http://127.0.0.1:1/health', interval: 600 },
      ...Array.from({ length: 18 }, (_, i) => ({ name: 'Additional ' + (i + 1), type: 'select', proxies: ['Fixed'] })),
    ],
    dns: { enable: false }, tun: { enable: false }, 'x-preserve': { detail: ['a', 'b'] },
    rules: ['MATCH,Daily', 'MATCH,REJECT'],
  };
  await local(files['new-base'], '# candidate template pending');
  await local(files['new-policy'], '{}');
  await local(files['try-output'], 'generate', op(entry, { ...next, snapshotFile: files['try-snapshot'] }));
  await local(files['try-snapshot'], 'snapshot', op(entry, { ...defaultArgs, mode: 'snapshot', outputFile: files['try-output'] }));
  const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, headless: true });
  try {
    const context = await localContext(browser, origin);
    const editor = await context.newPage();
    editor.setDefaultTimeout(7000);
    editor.on('dialog', dialog => dialog.accept());
    const errors = [];
    editor.on('pageerror', error => errors.push(error.message));
    const requests = [];
    editor.on('request', request => requests.push([request.method(), request.url()]));
    const status = text => editor.locator('.notice').filter({ hasText: text }).waitFor();
    const click = (action, id) => editor.locator('button[data-act="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const upload = () => editor.locator('[data-file="template"]').setInputFiles({
      name: 'migration.yaml', mimeType: 'text/plain', buffer: Buffer.from(JSON.stringify(original)),
    });
    const { readFile } = await import('node:fs/promises');
    const download = async action => {
      const [file] = await Promise.all([editor.waitForEvent('download'), click(action)]);
      return readFile(await file.path(), 'utf8');
    };
    const output = '/api/file/' + files.output;
    const candidate = '/api/file/' + files['try-output'];
    const snapshot = '/api/file/' + files.snapshot;
    const text = async file => JSON.parse(await expect(200, '/api/wholeFile/' + file)).data.content;

    await editor.goto(api + '/file/' + files.editor);
    await status('已读取活动方案');
    await click('view', 'template');
    await upload();
    await editor.getByRole('dialog', { name: '应用 YAML 模板候选' }).waitFor();
    assert.match(await editor.locator('.drawerbody').innerText(), /旧工作流曾自动追加/);
    assert.equal(await editor.locator('[data-field="extract"]').count(), 0);
    await editor.keyboard.press('Escape');
    assert.match(await editor.locator('.foot').innerText(), /正式方案已保存/);
    await upload();
    await click('template-apply');
    await status('尚未保存');
    await click('view', 'group');
    await click('navgroup', 'group:Auto');
    await click('removemember', excluded.name);
    await editor.setViewportSize({ width: 1200, height: 700 });
    await click('save');
    assert.match(await editor.locator('.drawerbody').innerText(), /模板与方案将按顺序更新/);
    assert.match(await editor.locator('.drawerbody').innerText(), /不提供跨文件事务或 CAS/);
    await editor.getByText('相对已保存输入的影响', { exact: true }).click();
    assert.ok(await editor.locator('.drawerbody .change-item:visible').count() > 18);
    assert.equal(await editor.locator('button[data-act="save-confirm"]').count(), 0);
    assert.ok(await editor.locator('button[data-act="pair-apply"]').isDisabled());
    const pairBackup = JSON.parse(await download('pair-export'));
    assert.equal(pairBackup.kind, 'proxyflow-template-pair-recovery');
    assert.equal(JSON.parse(pairBackup.candidate.policy).workbench.contract, 'explicit-members-v1');
    assert.equal(pairBackup.binding.templateFile, files['old-base']);
    await editor.locator('[data-field="pairBackupSaved"]:not([disabled])').waitFor();
    await editor.locator('[data-field="pairBackupSaved"]').check();
    assert.ok(await editor.locator('button[data-act="pair-apply"]').isEnabled());
    await click('close');
    await click('view', 'output');
    await click('output-tab', 'backup');
    await editor.locator('summary', { hasText: '更多原始与排错文件' }).click();
    const base = await download('export-template');
    const policyText = await download('export-policy');
    const prepared = JSON.parse(policyText);
    assert.equal(prepared.workbench.contract, 'explicit-members-v1');
    assert.equal(prepared.groups.Auto.exclude.length, 1);
    assert.equal(requests.filter(([method]) => method === 'PATCH').length, 0);
    assert.equal(requests.filter(([, url]) => url.endsWith(output)).length, 0);
    await editor.close();

    const official = await context.newPage();
    official.setDefaultTimeout(9000);
    await official.goto(origin + '/files?magicpath=proxy-workflow-test');
    await official.locator('.sub-item-wrapper').getByText(files['new-base'], { exact: true }).waitFor();
    const editNative = async (name, body) => {
      await official.goto(origin + '/edit/files/' + name + '?magicpath=proxy-workflow-test');
      await official.locator('.submit-btn').waitFor();
      await clickSection(official, '内容');
      const content = official.locator('.cm-content[contenteditable=true]:visible').first();
      await content.press('ControlOrMeta+A');
      await official.keyboard.insertText(body);
      await submitFrontend(official, 'PATCH', api + '/file/' + name);
      assert.equal(await text(name), body);
    };
    await editNative(files['new-base'], base);
    assert.match(await expect(500, candidate), /E_POLICY_PROFILE/);
    assert.equal(await expect(200, output), oldYaml);
    assert.deepEqual(JSON.parse(await expect(200, '/api/file/' + files['try-snapshot'])), { code: 'E_NO_SNAPSHOT' });
    await editNative(files['new-policy'], policyText);
    const yaml = await expect(200, candidate);
    await checkMihomo(yaml);
    const clean = parse(yaml);
    assert.deepEqual(clean['proxy-groups'].slice(0, 3).map(group => group.proxies), [['Auto', 'Fixed', 'DIRECT'], [fixed.name], [fixed.name]]);
    assert.deepEqual(clean.rules, original.rules);
    assert.deepEqual(clean['x-preserve'], original['x-preserve']);
    assert.ok(!Object.hasOwn(clean, 'proxy-providers') && clean['proxy-groups'].every(group => !Object.hasOwn(group, 'include-all-proxies')));
    assert.equal(await expect(200, output), oldYaml);

    await expect(200, output, 'PATCH', { process: op(entry, next) });
    assert.equal(await expect(200, output), yaml);
    const remember = await expect(200, snapshot);
    const offline = await context.newPage();
    await offline.goto(new URL('../dist/editor.html', import.meta.url).href);
    const offlineClick = (action, id) => offline.locator('button[data-act="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const offlineUpload = (action, name, content) => offline.locator('[data-file="' + action + '"]').setInputFiles({
      name, mimeType: 'text/plain', buffer: Buffer.from(content),
    });
    await offlineClick('view', 'settings');
    await offlineUpload('policy', 'policy.json', policyText);
    await offline.getByRole('status').getByText('已导入配置方案', { exact: false }).waitFor();
    await offlineClick('view', 'template');
    await offlineUpload('template', 'base.yaml', base);
    await offline.getByRole('status').getByText('已载入配套模板', { exact: false }).waitFor();
    await offlineClick('view', 'node');
    await offlineClick('node-sub', 'sources');
    await offlineUpload('nodes', 'resource.yaml', resource(clean.proxies));
    await offline.getByRole('status').getByText('已载入节点来源', { exact: false }).waitFor();
    await offlineClick('view', 'output');
    await offlineClick('preview-mode', 'yaml');
    assert.deepEqual(parse(await offline.locator('.code-preview').innerText()), clean);
    await offline.close();

    // Save conflict & interrupted readback preserve dirty state and history undo
    const reopened = await context.newPage();
    reopened.on('pageerror', error => errors.push(error.message));
    await reopened.goto(api + '/file/' + files.editor);
    const action = (name, id) => reopened.locator('button[data-act="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const reopenedStatus = text => reopened.locator('.notice').filter({ hasText: text }).waitFor();
    await reopenedStatus('已读取活动方案');
    await action('view', 'group');
    await action('navgroup', 'group:Daily');
    await action('g-filter-toggle', 'Daily');
    await reopened.locator('[data-field="g-auto-enabled:Daily"]').check();
    await action('f-quick-add', 'group:Daily:root:name:contains');
    await reopened.locator('[data-field="f-tentry:group:Daily:0"]').fill('JP');
    await reopened.locator('[data-field="f-tentry:group:Daily:0"]').press('Enter');
    await action('f-apply', 'group:Daily');
    await save(files['new-policy'], JSON.stringify({ ...prepared, revision: prepared.revision + 1 }));
    await action('save-direct');
    await reopenedStatus('服务器上的方案、模板或当前输入已变化');
    assert.match(await reopened.locator('.foot').innerText(), /未保存/);
    await save(files['new-policy'], policyText);
    let patchReceived = false;
    const policyPath = api + '/file/' + files['new-policy'];
    await reopened.route(policyPath, async route => {
      const response = await route.fetch();
      patchReceived = response.ok();
      await route.fulfill({ response });
    });
    await reopened.route(api + '/wholeFile/' + files['new-policy'], route =>
      patchReceived ? route.fulfill({ status: 503, body: 'synthetic interrupted readback' }) : route.continue());
    await action('save-direct');
    await reopenedStatus('已尝试写入，结果待核对');
    assert.ok(patchReceived);
    assert.match(await reopened.locator('.foot').innerText(), /未保存/);
    assert.equal(JSON.parse(await text(files['new-policy'])).revision, prepared.revision + 1);
    await action('undo');
    assert.match(await reopened.locator('.foot').innerText(), /正式方案已保存/);
    await reopened.close();
    await save(files['new-policy'], policyText);

    // Exact regex & exact-name edit round-trip in real YAML + invalid final revision 0 PATCH
    const poolRule = { op: 'and', items: [{ field: 'name', op: 'regex', values: ['^JP '] }] };
    const editedPolicy = structuredClone(prepared);
    editedPolicy.workbench.memberships.Auto.rule = poolRule;
    editedPolicy.revision += 2;
    await save(files['new-policy'], JSON.stringify(editedPolicy));
    const exactJP = proxy('JPN', 19825);
    const sg = proxy('SG Three', 19826);
    await expect(200, '/api/sub/' + files.source, 'PATCH', { content: resource([fixed, excluded, exactJP, sg]) });
    const beforeEdit = parse(await expect(200, output));
    assert.deepEqual(beforeEdit['proxy-groups'][1].proxies, [fixed.name]);

    const fix = await context.newPage();
    fix.setDefaultTimeout(9000);
    const fixClick = (actName, id) => fix.locator('button[data-act="' + actName + '"]' +
      (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const fixStatus = message => fix.locator('.notice').filter({ hasText: message }).waitFor();
    const methods = [];
    fix.on('request', request => methods.push(request.method()));
    await fix.goto(api + '/file/' + files.editor);
    await fixStatus('已读取活动方案');
    await fixClick('view', 'settings');
    assert.match(await fix.locator('.workspace-main').innerText(), /一人使用一个页面编辑/);
    await fixClick('view', 'group');
    await fixClick('navgroup', 'group:Auto');
    await fixClick('g-filter-toggle', 'Auto');
    await fixClick('f-quick-add', 'group:Auto:root:source:equals');
    await fix.locator('[data-combo-menu="group:Auto:1"] [data-opt-val="' + files.source + '"]').click();
    await fixClick('f-apply', 'group:Auto');
    await fixClick('save-direct');
    await fixStatus('已保存并读回配置方案');
    assert.equal(methods.filter(method => method === 'PATCH').length, 1);
    assert.deepEqual(parse(await expect(200, output)), beforeEdit);

    const regexLeaf = fix.locator('.rule-row', { hasText: '^JP ' });
    await regexLeaf.locator('input').fill('^SG(,| )');
    await regexLeaf.locator('input').press('Enter');
    await fixClick('f-apply', 'group:Auto');
    await fixClick('save-direct');
    await fixStatus('已保存并读回配置方案');
    assert.equal(methods.filter(method => method === 'PATCH').length, 2);
    const editedYaml = await expect(200, output);
    await checkMihomo(editedYaml);
    const expectedEdit = structuredClone(beforeEdit);
    expectedEdit['proxy-groups'][1].proxies = [fixed.name, sg.name];
    assert.deepEqual(parse(editedYaml), expectedEdit);
    assert.equal(JSON.stringify(JSON.parse(await text(files['new-policy'])).groups), JSON.stringify(editedPolicy.groups));

    const comma = proxy('JP，One', 19827);
    await expect(200, '/api/sub/' + files.source, 'PATCH', { content: resource([fixed, excluded, sg, comma,
      proxy('JP', 19828), proxy('One', 19829)]) });
    const exactPolicy = JSON.parse(await text(files['new-policy']));
    exactPolicy.workbench.memberships.Auto.rule = { field: 'name', op: 'equals', values: [comma.name, fixed.name] };
    await save(files['new-policy'], JSON.stringify(exactPolicy));
    const beforeExact = parse(await expect(200, output));
    assert.deepEqual(beforeExact['proxy-groups'][1].proxies, [fixed.name, comma.name]);
    await fix.reload();
    await fixStatus('已读取活动方案');
    await fixClick('navgroup', 'group:Auto');
    await fixClick('g-filter-toggle', 'Auto');
    await fix.locator('.rule-row .chip', { hasText: fixed.name }).locator('button').click();
    await fix.locator('[data-field="f-tentry:group:Auto:0"]').fill(sg.name);
    await fix.locator('[data-field="f-tentry:group:Auto:0"]').press('Enter');
    await fixClick('f-apply', 'group:Auto');
    await fixClick('save-direct');
    await fixStatus('已保存并读回配置方案');
    const exactYaml = await expect(200, output);
    await checkMihomo(exactYaml);
    beforeExact['proxy-groups'][1].proxies = [comma.name, sg.name].sort();
    assert.deepEqual(parse(exactYaml), beforeExact);
    assert.equal(methods.filter(method => method === 'PATCH').length, 3);

    const maxRevision = { ...JSON.parse(await text(files['new-policy'])), revision: Number.MAX_SAFE_INTEGER };
    const maxText = JSON.stringify(maxRevision);
    await save(files['new-policy'], maxText);
    await fix.reload();
    await fixStatus('已读取活动方案');
    await fixClick('navgroup', 'group:Auto');
    await fixClick('g-filter-toggle', 'Auto');
    await fix.locator('[data-field="g-auto-enabled:Auto"]').uncheck();
    await fixClick('f-apply', 'group:Auto');
    await fixClick('save-direct');
    await fixStatus(/修订|revision/);
    assert.equal(methods.filter(method => method === 'PATCH').length, 3);
    assert.equal(await text(files['new-policy']), maxText);
    assert.match(await fix.locator('.foot').innerText(), /未保存/);
    await fixClick('undo');
    assert.match(await fix.locator('.foot').innerText(), /正式方案已保存/);
    await fix.close();
    await save(files['new-policy'], policyText);
    await expect(200, '/api/sub/' + files.source, 'PATCH', { content: resource([fixed, excluded]) });
    console.log('Reliability native: regex and exact-name edit intent in actual YAML, direct confirmed saves, invalid final revision zero PATCH and undo');

    // Closed browser + EMPTY-04: normal empty group derives REJECT & recovers automatically, while explicit fail still preserves old bytes!
    const added = proxy('JP new', 19823);
    const chosen = config => parse(config)['proxy-groups'].slice(1, 3).map(group => group.proxies);
    await source(files.added, [added]);
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source, files.added] });
    assert.deepEqual(chosen(await expect(200, output)), [[fixed.name, added.name], [fixed.name]]);
    const renamed = { ...fixed, name: 'JP renamed' };
    const update = proxies => expect(200, '/api/sub/' + files.source, 'PATCH', { content: resource(proxies) });
    await update([renamed, { ...excluded, name: 'JP exclude renamed' }]);
    assert.deepEqual(chosen(await expect(200, output)), [[added.name, renamed.name], [renamed.name]]);
    const artifact = 'standard-published';
    const sync = '/api/sync/artifact/' + artifact;
    await expect(201, '/api/artifacts', 'POST', { name: artifact, source: files.output, type: 'file',
      platform: 'ClashMeta', sync: false, upload: true });
    await expect(200, sync);
    const delivered = published(artifact);
    assert.deepEqual(chosen(delivered), [[added.name, renamed.name], [renamed.name]]);

    // EMPTY-04: Fixed group becomes empty when `fixed` disappears -> derives ['REJECT'], passes Mihomo -t, then recovers!
    await update([excluded]);
    const emptyNormalYaml = await expect(200, output);
    await checkMihomo(emptyNormalYaml);
    assert.deepEqual(chosen(emptyNormalYaml), [[added.name], ['REJECT']]);
    await expect(200, sync);
    assert.deepEqual(chosen(published(artifact)), [[added.name], ['REJECT']]);
    const emptyDelivered = published(artifact);
    const emptyLast = await expect(200, snapshot);

    // Explicit emptyAction: 'fail' MUST still block and preserve old snapshot & published bytes!
    const strictFailPolicy = JSON.parse(policyText);
    strictFailPolicy.groups.Fixed.emptyAction = 'fail';
    await save(files['new-policy'], JSON.stringify(strictFailPolicy));
    assert.match(await expect(500, output), /E_EMPTY_GROUP/);
    assert.match(await expect(500, sync), /E_EMPTY_GROUP/);
    assert.equal(await expect(200, snapshot), emptyLast);
    assert.equal(published(artifact), emptyDelivered);

    // Restore normal policy and source -> derived REJECT disappears automatically!
    await save(files['new-policy'], policyText);
    await update([fixed, excluded]);
    assert.deepEqual(chosen(await expect(200, output)), [[fixed.name, added.name], [fixed.name]]);
    await expect(200, sync);
    assert.deepEqual(chosen(published(artifact)), [[fixed.name, added.name], [fixed.name]]);
    assert.notEqual(await expect(200, snapshot), remember);
    assert.equal(await text(files['new-base']), base);
    assert.equal(await text(files['new-policy']), policyText);

    // 0.4.6-A closed-workbench native Output lifecycle:
    // fixed front disappears -> Line-Fixed pauses without naked landing, Entry 2->1, Line-Group active;
    // all fronts disappear -> Entry derives [REJECT] + passes Mihomo -t;
    // fronts return -> auto-recovers Line-Fixed & Entry without opening workbench or mutating Policy!
    const { digestIdentity } = await import('../src/identity.mjs');
    const { writeConfig } = await import('../src/data.mjs');
    const lcFront1 = proxy('Front-1', 19831);
    const lcFront2 = proxy('Front-2', 19832);
    const lcLanding = proxy('Landing-A', 19833);
    const lcAlias1 = { ...proxy('剩余流量：1 GB', 19834) };
    const lcAlias2 = { ...proxy('德国示例-01', 19834) };
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source] });
    await update([lcFront1, lcFront2, lcLanding, lcAlias1, lcAlias2]);
    const lcInspected = JSON.parse(await expect(200, `${output}?pwInspect=${crypto.randomUUID()}`));
    const lcIdByName = name => lcInspected.nodes.find(n => n.name === name)?.id;
    const [lcF1Id, lcF2Id, lcLandId] = ['Front-1', 'Front-2', 'Landing-A'].map(lcIdByName);
    assert.ok(lcF1Id && lcF2Id && lcLandId, 'pwInspect should produce real Sub-Store native IDs');
    const lcTemplateObj = {
      mode: 'rule',
      'proxy-groups': [{ name: 'AI', type: 'select' }, { name: 'Entry', type: 'select' }],
      rules: ['MATCH,AI'],
    };
    const lcTemplateYaml = writeConfig(lcTemplateObj);
    const lcPolicyObj = {
      schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: 'standard', revision: 10,
      groups: {
        AI: { mode: 'hybrid', match: { anyOf: [] }, include: ['i1-fixed', 'i1-group'], exclude: [] },
        Entry: { mode: 'hybrid', match: { anyOf: [] }, include: [lcF1Id, lcF2Id], exclude: [] },
      },
      workbench: {
        contract: 'explicit-members-v1',
        templateId: await digestIdentity(lcTemplateObj),
        layout: [{ base: 'AI', name: 'AI' }, { base: 'Entry', name: 'Entry' }],
        memberships: { AI: { order: ['i1-fixed', 'i1-group'] }, Entry: {} },
        globalRule: { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['剩余流量'] }] },
        nodeRoles: { [lcLandId]: 'landing' },
        groupRoles: ['Entry'],
        derived: {
          'i1-fixed': { name: 'Line-Fixed', nodeId: lcLandId, autoName: false },
          'i1-group': { name: 'Line-Group', nodeId: lcLandId, autoName: false },
        },
      },
      chains: {
        overrides: {
          'i1-fixed': { kind: 'node', id: lcF1Id },
          'i1-group': { kind: 'group', name: 'Entry' },
        },
      },
    };
    const lcPolicyJson = JSON.stringify(lcPolicyObj);
    await save(files['new-base'], lcTemplateYaml);
    await save(files['new-policy'], lcPolicyJson);

    // Full healthy: both Line-Fixed & Line-Group active, 德国示例-01 kept via same-source per-record filter
    const lcHealthyYaml = await expect(200, output);
    await checkMihomo(lcHealthyYaml);
    const lcHealthy = parse(lcHealthyYaml);
    assert.deepEqual(lcHealthy['proxy-groups'].find(g => g.name === 'AI').proxies, ['Line-Fixed', 'Line-Group']);
    assert.deepEqual(lcHealthy['proxy-groups'].find(g => g.name === 'Entry').proxies, ['Front-1', 'Front-2']);
    assert.ok(lcHealthy.proxies.some(p => p.name === '德国示例-01'));
    assert.ok(!lcHealthy.proxies.some(p => p.name.includes('剩余流量')));

    // Front-1 disappears -> Line-Fixed pauses (zero naked landing!), Entry 2->1, Line-Group stays active
    await update([lcFront2, lcLanding, lcAlias1, lcAlias2]);
    const lcOneFrontYaml = await expect(200, output);
    await checkMihomo(lcOneFrontYaml);
    const lcOneFront = parse(lcOneFrontYaml);
    assert.deepEqual(lcOneFront['proxy-groups'].find(g => g.name === 'AI').proxies, ['Line-Group']);
    assert.deepEqual(lcOneFront['proxy-groups'].find(g => g.name === 'Entry').proxies, ['Front-2']);
    assert.equal(lcOneFront.proxies.some(p => p.name === 'Line-Fixed' || p.name === 'Landing-A'), false);

    // All fronts disappear -> Entry derives ['REJECT'], Line-Group retains dialer-proxy: Entry, passes Mihomo -t
    await update([lcLanding, lcAlias1, lcAlias2]);
    const lcEmptyFrontYaml = await expect(200, output);
    await checkMihomo(lcEmptyFrontYaml);
    const lcEmptyFront = parse(lcEmptyFrontYaml);
    assert.deepEqual(lcEmptyFront['proxy-groups'].find(g => g.name === 'Entry').proxies, ['REJECT']);
    assert.equal(lcEmptyFront.proxies.find(p => p.name === 'Line-Group')['dialer-proxy'], 'Entry');

    // All fronts return -> auto-recovery WITHOUT workbench open & Policy file untouched byte-for-byte!
    await update([lcFront1, lcFront2, lcLanding, lcAlias1, lcAlias2]);
    const lcRecoveredYaml = await expect(200, output);
    await checkMihomo(lcRecoveredYaml);
    const lcRecovered = parse(lcRecoveredYaml);
    assert.deepEqual(lcRecovered['proxy-groups'].find(g => g.name === 'AI').proxies, ['Line-Fixed', 'Line-Group']);
    assert.deepEqual(lcRecovered['proxy-groups'].find(g => g.name === 'Entry').proxies, ['Front-1', 'Front-2']);
    assert.equal(await text(files['new-policy']), lcPolicyJson, 'closed-workbench failure->recovery must NOT rewrite Policy');

    // R1 closed-workbench native Output: connection-v1 cross-source mixed aliases (2 in files.source + 1 in files.added)
    // must NEVER bypass globalRule (not-contains Blocked)
    const r1BlockedA = proxy('Blocked-A', 19835);
    const r1BlockedB = proxy('Blocked-B', 19835);
    const r1BlockedC = proxy('Blocked-C', 19835);
    const r1PolicyObj = structuredClone(lcPolicyObj);
    r1PolicyObj.workbench.resourceIdentity = 'connection-v1';
    r1PolicyObj.workbench.globalRule = { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['Blocked'] }] };
    await save(files['new-policy'], JSON.stringify(r1PolicyObj));
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source, files.added] });
    await update([lcFront1, lcFront2, lcLanding, r1BlockedA, r1BlockedB]);
    await expect(200, '/api/sub/' + files.added, 'PATCH', { content: resource([r1BlockedC]) });
    const r1Yaml = await expect(200, output);
    await checkMihomo(r1Yaml);
    const r1Parsed = parse(r1Yaml);
    assert.equal(r1Parsed.proxies.some(p => p.name.startsWith('Blocked-')), false, 'R1 cross-source blocked aliases must not leak into Output YAML');

    // R2 closed-workbench native Output: deleting front group Entry while Landing-A is absent MUST fail closed (500 E_CHAIN_TARGET)
    const snapBeforeR2 = await expect(200, snapshot);
    const r2TemplateObj = { mode: 'rule', 'proxy-groups': [{ name: 'AI', type: 'select' }], rules: ['MATCH,AI'] };
    const r2PolicyObj = structuredClone(lcPolicyObj);
    r2PolicyObj.workbench.templateId = await digestIdentity(r2TemplateObj);
    r2PolicyObj.workbench.layout = [{ base: 'AI', name: 'AI' }];
    delete r2PolicyObj.groups.Entry;
    delete r2PolicyObj.workbench.memberships.Entry;
    r2PolicyObj.workbench.groupRoles = [];
    await save(files['new-base'], writeConfig(r2TemplateObj));
    await save(files['new-policy'], JSON.stringify(r2PolicyObj));
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source] });
    await update([lcFront1, lcFront2]); // Landing-A is absent!
    const r2Err = await expect(500, output);
    assert.match(r2Err, /E_CHAIN_TARGET/, `R2 deleted front group with absent landing must block with E_CHAIN_TARGET, got: ${r2Err}`);
    assert.equal(await expect(200, snapshot), snapBeforeR2, 'R2 failure must preserve previous successful snapshot');

    // R5 & R6 online save + closed-workbench native Output YAML exact North membership + live online preview
    const r5Orig = proxy('Original-A', 19836);
    const r5Other = proxy('Other-B', 19836);
    const r5West = proxy('West-1', 19837);
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source] });
    await update([r5Orig, r5West]);
    const r5Inspected = JSON.parse(await expect(200, `${output}?pwInspect=${crypto.randomUUID()}`));
    const r5OrigId = r5Inspected.nodes.find(n => n.name === 'Original-A')?.id;
    assert.ok(r5OrigId, 'pwInspect should resolve Original-A native ID');

    const r56TemplateObj = {
      mode: 'rule',
      'proxy-groups': [{ name: 'Proxy', type: 'select' }, { name: 'North', type: 'select' }],
      rules: ['MATCH,Proxy'],
    };
    const r56TemplateId = await digestIdentity(r56TemplateObj);
    const r5PolicyObj = {
      schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: 'standard', revision: 12,
      groups: { North: { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] } },
      workbench: {
        contract: 'explicit-members-v1',
        templateId: r56TemplateId,
        layout: [{ base: 'Proxy', name: 'Proxy' }, { base: 'North', name: 'North' }],
        memberships: {
          Proxy: { fixed: ['North', 'DIRECT'] },
          North: { rule: { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Original', 'Custom', 'Other'] }] } },
        },
        globalRule: { op: 'and', items: [{ field: 'name', op: 'contains', values: ['Custom', 'West-'] }] },
        nodeRoles: {}, groupRoles: [], derived: {},
        resourceIdentity: 'connection-v1',
        names: { [r5OrigId]: 'Custom-A' },
      },
      chains: { overrides: {} },
    };
    await save(files['new-base'], writeConfig(r56TemplateObj));
    await save(files['new-policy'], JSON.stringify(r5PolicyObj));
    const r5Yaml = await expect(200, output);
    await checkMihomo(r5Yaml);
    assert.deepEqual(parse(r5Yaml)['proxy-groups'].find(g => g.name === 'North').proxies, ['Custom-A'], 'R5 closed-workbench Output must emit North=[Custom-A]');

    // R5 reverse rename: renaming Original-A -> Blocked-Custom under not-contains Blocked must exclude it
    const r5RevPolicy = structuredClone(r5PolicyObj);
    r5RevPolicy.revision = 13;
    r5RevPolicy.workbench.globalRule = { op: 'and', items: [{ field: 'name', op: 'not-contains', values: ['Blocked'] }] };
    r5RevPolicy.workbench.names = { [r5OrigId]: 'Blocked-Custom' };
    await save(files['new-policy'], JSON.stringify(r5RevPolicy));
    const r5RevYaml = await expect(200, output);
    await checkMihomo(r5RevYaml);
    assert.deepEqual(parse(r5RevYaml)['proxy-groups'].find(g => g.name === 'North').proxies, ['REJECT'], 'R5 reverse rename must exclude Blocked-Custom');

    // R6 cross-source positive AND(files.source, files.added): closed-workbench Output + online workbench filter preview
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source, files.added] });
    await expect(200, '/api/sub/' + files.added, 'PATCH', { content: resource([r5Other]) });
    const r6PolicyObj = structuredClone(r5PolicyObj);
    r6PolicyObj.revision = 14;
    delete r6PolicyObj.workbench.names;
    r6PolicyObj.workbench.globalRule = {
      op: 'and',
      items: [
        { field: 'source', op: 'equals', values: [files.source] },
        { field: 'source', op: 'equals', values: [files.added] },
      ],
    };
    await save(files['new-policy'], JSON.stringify(r6PolicyObj));
    const r6ExpectedNorth = files.source < files.added ? 'Original-A' : 'Other-B';
    const r6Yaml = await expect(200, output);
    await checkMihomo(r6Yaml);
    assert.deepEqual(parse(r6Yaml)['proxy-groups'].find(g => g.name === 'North').proxies, [r6ExpectedNorth], 'R6 closed-workbench Output must emit merged cross-source representative');

    const r6Page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    try {
      await r6Page.goto(api + '/file/' + files.editor);
      await r6Page.getByRole('status').getByText('已读取活动方案', { exact: false }).waitFor();
      await r6Page.locator('button[data-act="view"][data-id="node"]').click();
      await r6Page.locator('button[data-act="node-sub"][data-id="filter"]').click();
      assert.match(await r6Page.locator('.filter-layout .card-head h3').innerText(), /2\s*\/\s*3/);
      const r6OnlinePreview = await r6Page.locator('.preview-list').innerText();
      assert.match(r6OnlinePreview, /Original-A/);
      assert.match(r6OnlinePreview, /Other-B/);
      assert.match(r6OnlinePreview, /保留（合并来源命中）/);
    } finally {
      await r6Page.close();
    }

    // 0.4.6-B official browser UI -> save-direct -> readback -> reopen -> closed-workbench native Output YAML
    const bF1 = proxy('F1', 19841);
    const bF2 = proxy('F2', 19842);
    const bLand = proxy('L', 19843);
    const bNorm = proxy('N', 19844);
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source] });
    await update([bF1, bF2, bLand, bNorm]);
    const bInspected = JSON.parse(await expect(200, `${output}?pwInspect=${crypto.randomUUID()}`));
    const bId = name => bInspected.nodes.find(n => n.name === name)?.id;
    const [bF1Id, bF2Id, bLandId, bNormId] = ['F1', 'F2', 'L', 'N'].map(bId);
    assert.ok(bF1Id && bF2Id && bLandId && bNormId, 'pwInspect should resolve 0.4.6-B nodes');

    const bTemplateObj = {
      mode: 'rule',
      'proxy-groups': [
        { name: '汇总', type: 'select' },
        { name: '晨光', type: 'select' },
        { name: '晨光-备用', type: 'select' },
        { name: 'Entry', type: 'select' },
      ],
      rules: ['DOMAIN,chat.example.invalid,晨光', 'MATCH,汇总'],
    };
    const bTemplateYaml = writeConfig(bTemplateObj);
    const bPolicyObj = {
      schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: 'standard', revision: 20,
      groups: {
        晨光: { mode: 'hybrid', match: { anyOf: [] }, include: [bNormId, 'i1-jia'], exclude: [] },
        '晨光-备用': { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] },
        Entry: { mode: 'hybrid', match: { anyOf: [] }, include: [bF1Id, bF2Id], exclude: [] },
      },
      workbench: {
        contract: 'explicit-members-v1',
        templateId: await digestIdentity(bTemplateObj),
        layout: bTemplateObj['proxy-groups'].map(({ name }) => ({ base: name, name })),
        memberships: { 汇总: { fixed: ['晨光', 'DIRECT'] }, 晨光: {}, '晨光-备用': {}, Entry: {} },
        nodeRoles: { [bF1Id]: 'front', [bF2Id]: 'front', [bLandId]: 'landing' },
        groupRoles: ['Entry'],
        derived: {
          'i1-jia': { name: '线路甲', nodeId: bLandId, autoName: false },
          'i1-yi': { name: '线路乙', nodeId: bLandId, autoName: false },
        },
      },
      chains: {
        overrides: {
          'i1-jia': { kind: 'node', id: bF1Id },
          'i1-yi': { kind: 'group', name: 'Entry' },
        },
      },
    };
    await save(files['new-base'], bTemplateYaml);
    await save(files['new-policy'], JSON.stringify(bPolicyObj));
    // Prime fresh snapshot for the new template/policy via one formal generate before opening online UI
    const bBeforeYaml = await expect(200, output);
    await checkMihomo(bBeforeYaml);
    assert.deepEqual(parse(bBeforeYaml)['proxy-groups'].find(g => g.name === '晨光-备用').proxies, ['REJECT']);

    const bPage = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const bRequests = [];
    bPage.on('request', req => bRequests.push([req.method(), req.url()]));
    try {
      await bPage.goto(api + '/file/' + files.editor);
      await bPage.getByRole('status').getByText('已读取活动方案', { exact: false }).waitFor();

      // Check 晨光 usage count = 2 (1 rule + 1 parent group)
      await bPage.locator('button[data-act="view"][data-id="group"]').click();
      await bPage.locator('.sidelist button', { hasText: '晨光' }).first().click();
      assert.match(await bPage.locator('details[data-group-usage="晨光"] summary').innerText(), /使用位置\s*2/);

      // Navigate to 链式线路 -> 线路乙 -> assign to 晨光 & 晨光-备用 via UI modal
      await bPage.locator('button[data-act="view"][data-id="node"]').click();
      await bPage.locator('button[data-act="node-sub"][data-id="lines"]').click();
      await bPage.locator('.sidelist button', { hasText: '线路乙' }).first().click();
      assert.match(await bPage.locator('.detail-pane').innerText(), /尚未加入策略组/);

      const reqsBeforeAssign = bRequests.length;
      await bPage.locator('button[data-act="line-assign"][data-id="i1-yi"]').click();
      await bPage.locator('input[data-assign-group="晨光"]').check();
      await bPage.locator('input[data-assign-group="晨光-备用"]').check();
      await bPage.locator('button[data-act="line-assign-apply"]').click();
      assert.match(await bPage.locator('.detail-pane').innerText(), /所在策略组\s*2/);
      // Zero PATCH or remote Output fetch before clicking 保存方案!
      assert.equal(bRequests.slice(reqsBeforeAssign).filter(([m]) => m === 'PATCH').length, 0, 'Local assign must NOT PATCH before Save');

      // Click normal 保存方案 (save-direct)
      const patchesBeforeSave = bRequests.filter(([m]) => m === 'PATCH').length;
      await bPage.locator('button[data-act="save-direct"]').click();
      await bPage.getByRole('status').getByText('已保存并读回配置方案', { exact: false }).waitFor();
      const savePatches = bRequests.filter(([m]) => m === 'PATCH').slice(patchesBeforeSave);
      assert.equal(savePatches.length, 1, 'Normal save must PATCH Policy only, never Template');
      assert.ok(new URL(savePatches[0][1]).pathname.endsWith('/' + files['new-policy']));
      assert.equal(await text(files['new-base']), bTemplateYaml, 'Template file must stay untouched byte-for-byte');

      // Reopen workbench & confirm 线路乙 reads back 2 assigned groups
      await bPage.goto(api + '/file/' + files.editor);
      await bPage.getByRole('status').getByText('已读取活动方案', { exact: false }).waitFor();
      await bPage.locator('button[data-act="view"][data-id="node"]').click();
      await bPage.locator('button[data-act="node-sub"][data-id="lines"]').click();
      await bPage.locator('.sidelist button', { hasText: '线路乙' }).first().click();
      assert.match(await bPage.locator('.detail-pane').innerText(), /所在策略组\s*2/);
    } finally {
      await bPage.close();
    }

    // Closed-workbench native Output YAML verification
    const bAfterYaml = await expect(200, output);
    await checkMihomo(bAfterYaml);
    const bParsed = parse(bAfterYaml);
    assert.deepEqual(bParsed['proxy-groups'].find(g => g.name === '晨光').proxies, ['N', '线路甲', '线路乙']);
    assert.deepEqual(bParsed['proxy-groups'].find(g => g.name === '晨光-备用').proxies, ['线路乙']);
    assert.equal(bParsed.proxies.find(p => p.name === '线路乙')['dialer-proxy'], 'Entry');
    assert.deepEqual(bParsed.rules, ['DOMAIN,chat.example.invalid,晨光', 'MATCH,汇总']);
    console.log('0.4.6-B official browser UI -> normal save -> reopen -> closed-workbench Output YAML exact members/dialer/rules verified (Mihomo -t passed)');

    // 0.4.6-B B-R1 official browser integration: same-named paused i1-jia + active physical node in 晨光 ->
    // remove active physical node -> normal save -> reopen -> closed-workbench REJECT -> recover L/N -> auto-restore 线路甲 with dialer-proxy: F1
    const bOverlapPolicy = structuredClone(bPolicyObj);
    bOverlapPolicy.revision = 22;
    bOverlapPolicy.groups.晨光.include = [bNormId, 'i1-jia'];
    bOverlapPolicy.groups['晨光-备用'].include = ['i1-jia'];
    await update([bF1, bF2, { ...bNorm, name: '线路甲' }]);
    await save(files['new-policy'], JSON.stringify(bOverlapPolicy));
    const bOverlapBefore = await expect(200, output);
    await checkMihomo(bOverlapBefore);
    assert.deepEqual(parse(bOverlapBefore)['proxy-groups'].find(g => g.name === '晨光').proxies, ['线路甲']);
    assert.equal(parse(bOverlapBefore).proxies.find(p => p.name === '线路甲').port, bNorm.port);
    assert.equal(parse(bOverlapBefore).proxies.find(p => p.name === '线路甲')['dialer-proxy'], undefined);

    const br1Page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const br1Requests = [];
    br1Page.on('request', req => br1Requests.push([req.method(), req.url()]));
    try {
      await br1Page.goto(api + '/file/' + files.editor);
      await br1Page.getByRole('status').getByText('已读取活动方案', { exact: false }).waitFor();
      await br1Page.locator('button[data-act="view"][data-id="group"]').click();
      await br1Page.locator('.sidelist button', { hasText: '晨光' }).first().click();
      const br1Detail = await br1Page.locator('.detail-pane').innerText();
      assert.match(br1Detail, /节点 · 手动添加/);
      assert.match(br1Detail, /暂未生效（1）/);

      await br1Page.locator('button[data-act="removemember"][data-id="线路甲"]').click();
      assert.match(await br1Page.locator('.detail-pane').innerText(), /实际成员\s*0/);
      assert.match(await br1Page.locator('.detail-pane').innerText(), /暂未生效（1）/);

      const br1PatchesBefore = br1Requests.filter(([m]) => m === 'PATCH').length;
      await br1Page.locator('button[data-act="save-direct"]').click();
      await br1Page.getByRole('status').getByText('已保存并读回配置方案', { exact: false }).waitFor();
      const br1SavePatches = br1Requests.filter(([m]) => m === 'PATCH').slice(br1PatchesBefore);
      assert.equal(br1SavePatches.length, 1, 'B-R1 normal save must PATCH Policy only');
      assert.equal(await text(files['new-base']), bTemplateYaml, 'B-R1 save must leave Template untouched');

      const savedOverlapPolicy = JSON.parse(await text(files['new-policy']));
      assert.deepEqual(savedOverlapPolicy.groups.晨光.include, ['i1-jia']);
      assert.deepEqual(savedOverlapPolicy.groups['晨光-备用'].include, ['i1-jia']);
      assert.deepEqual(savedOverlapPolicy.chains.overrides['i1-jia'], { kind: 'node', id: bF1Id });

      // Reopen workbench and confirm exact readback
      await br1Page.goto(api + '/file/' + files.editor);
      await br1Page.getByRole('status').getByText('已读取活动方案', { exact: false }).waitFor();
      await br1Page.locator('button[data-act="view"][data-id="group"]').click();
      await br1Page.locator('.sidelist button', { hasText: '晨光' }).first().click();
      assert.match(await br1Page.locator('.detail-pane').innerText(), /实际成员\s*0/);
      assert.match(await br1Page.locator('.detail-pane').innerText(), /暂未生效（1）/);
    } finally {
      await br1Page.close();
    }

    // Closed-workbench Output YAML while L still absent -> 晨光 derives REJECT
    const bOverlapAfter = await expect(200, output);
    await checkMihomo(bOverlapAfter);
    assert.deepEqual(parse(bOverlapAfter)['proxy-groups'].find(g => g.name === '晨光').proxies, ['REJECT']);

    // Recover L & rename normal node back to N WITHOUT reopening workbench or editing Policy -> 晨光 restores 线路甲 with dialer-proxy: F1!
    await update([bF1, bF2, bLand, bNorm]);
    const bOverlapRecovered = await expect(200, output);
    await checkMihomo(bOverlapRecovered);
    const bRecParsed = parse(bOverlapRecovered);
    assert.deepEqual(bRecParsed['proxy-groups'].find(g => g.name === '晨光').proxies, ['线路甲']);
    assert.deepEqual(bRecParsed['proxy-groups'].find(g => g.name === '晨光-备用').proxies, ['线路甲']);
    assert.equal(bRecParsed.proxies.find(p => p.name === '线路甲')['dialer-proxy'], 'F1');
    assert.equal(bRecParsed.proxies.find(p => p.name === '线路甲').port, bLand.port);
    console.log('0.4.6-B B-R1 official browser integration: overlap remove active node -> save -> reopen -> REJECT -> L/N recovery auto-restores 线路甲 with dialer-proxy F1 (Mihomo -t passed)');

    // C-01 / C-02: keep independent members at both levels, then remove only the template child.
    const bothLevels = ['Region Auto', 'N', '线路乙'];
    for (const keepChild of [true, false]) {
      const page = await context.newPage();
      const patches = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', req => { if (req.method() === 'PATCH') patches.push(new URL(req.url()).pathname.split('/').at(-1)); });
      const act = (name, id) => page.locator(`button[data-act="${name}"]${id ? `[data-id="${id}"]` : ''}:visible`).first().click();
      const ready = message => page.getByRole('status').getByText(message, { exact: false }).waitFor();
      const open = async () => {
        await page.goto(api + '/file/' + files.editor);
        await ready('已读取活动方案');
      };
      const checkRegion = async expected => {
        await act('view', 'group');
        await act('navgroup', 'group:Region');
        assert.deepEqual(await page.locator('[data-act="removemember"]').evaluateAll(rows => rows.map(row => row.dataset.id)), expected);
      };
      const expected = keepChild ? bothLevels : ['N', '线路乙'];
      const raw = parse(await text(files['new-base']));
      if (keepChild) raw['proxy-groups'].push(
        { name: 'Region', type: 'select', proxies: ['Region Auto', 'N'] },
        { name: 'Region Auto', type: 'url-test', url: 'http://127.0.0.1:1/health', interval: 300, proxies: ['N'] });
      else raw['proxy-groups'] = raw['proxy-groups'].filter(group => group.name !== 'Region Auto');
      const stage = async () => {
        await act('view', 'template');
        await page.locator('#template-yaml-editor').fill(writeConfig(raw));
        await act('template-check');
        await page.getByRole('dialog', { name: '应用 YAML 模板候选' }).waitFor();
        if (!keepChild) assert.match(await page.locator('.drawerbody').innerText(), /移除子组引用 · Region → Region Auto/);
      };
      try {
        await open();
        await stage();
        if (!keepChild) {
          await page.keyboard.press('Escape');
          await checkRegion(bothLevels);
          await stage();
          await act('template-apply');
          await checkRegion(expected);
          await act('undo');
          await checkRegion(bothLevels);
          await stage();
        }
        await act('template-apply');
        if (keepChild) {
          await act('view', 'node');
          await act('navnode', bLandId);
          await act('line-assign', 'i1-yi');
          assert.equal(await page.locator('[data-assign-group]:checked').count(), 0);
          assert.ok(await page.locator('[data-assign-group="Entry"]').isDisabled());
          await page.locator('[data-assign-group="Region"]').check();
          await act('line-assign-apply');
          assert.match(await page.locator('.detail-pane').innerText(), /Region/);
        }
        await checkRegion(expected);
        await act('save');
        const [backup] = await Promise.all([page.waitForEvent('download'), act('pair-export')]);
        const { candidate } = JSON.parse(await readFile(await backup.path(), 'utf8'));
        await page.locator('[data-field="pairBackupSaved"]').check();
        assert.deepEqual(patches, []);
        await act('pair-apply');
        await ready('Template 与 Policy 已分别写入并读回核对');
        assert.deepEqual(patches, [files['new-base'], files['new-policy']]);
        assert.equal(await text(files['new-base']), candidate.template);
        assert.equal(await text(files['new-policy']), candidate.policy);
        const savedPolicy = JSON.parse(candidate.policy);
        assert.deepEqual(savedPolicy.workbench.memberships.Region.fixed, keepChild ? ['Region Auto'] : []);
        assert.deepEqual(savedPolicy.workbench.memberships.Region.order, keepChild ? ['Region Auto', bNormId] : [bNormId]);
        assert.deepEqual(savedPolicy.workbench.groupRoles, ['Entry']);
        assert.deepEqual(savedPolicy.chains, bPolicyObj.chains);
        await open();
        await checkRegion(expected);
      } finally {
        await page.close();
      }
      const generated = await expect(200, output);
      await checkMihomo(generated);
      const result = parse(generated);
      assert.deepEqual(result['proxy-groups'].find(g => g.name === 'Region').proxies, expected);
      assert.deepEqual(result['proxy-groups'].find(g => g.name === 'Region Auto')?.proxies, keepChild ? ['N'] : undefined);
      assert.equal(result.proxies.find(p => p.name === '线路乙')['dialer-proxy'], 'Entry');
    }

    // Bypass the workbench with a fixed-front line. This is acyclic but violates the explicit role.
    const lastGood = await expect(200, snapshot);
    const injected = JSON.parse(await text(files['new-policy']));
    injected.groups.Entry.include.push('i1-jia');
    injected.revision++;
    await save(files['new-policy'], JSON.stringify(injected));
    assert.match(await expect(500, output), /E_ROLE_FRONT_MEMBER/);
    assert.equal(await expect(200, snapshot), lastGood);
    console.log('0.4.6-C: landing assignment, child removal/cancel/undo, pair readback, reopen, closed Output and Mihomo -t, role failure preserves snapshot');

    // Restore original standard policy/template/collection before rollback check
    await save(files['new-base'], base);
    await save(files['new-policy'], policyText);
    await expect(200, '/api/sub/' + files.added, 'PATCH', { content: resource([added]) });
    await expect(200, '/api/collection/' + files.collection, 'PATCH', { subscriptions: [files.source, files.added] });
    await update([fixed, excluded]);
    console.log('0.4.6-A native closed-workbench lifecycle: same-source alias filter, R1 cross-source filter, R2 deleted front fail-closed, R5 custom rename & R6 cross-source preview/output, fixed-front pause, empty front REJECT, auto-recovery without workbench or Policy write (Mihomo -t verified)');

    await expect(200, output, 'PATCH', { process: op(entry, old) });
    const rollback = await expect(200, output);
    assert.deepEqual(parse(rollback)['proxy-groups'], parse(oldYaml)['proxy-groups']);
    assert.deepEqual(errors, []);
    console.log('Standard native: official Files stage/readback, save conflict/unknown readback, offline equality, EMPTY-04 normal empty fallback/recovery + explicit fail byte preservation, stable-entry switch/rollback');
  } finally {
    await browser.close();
  }
}
