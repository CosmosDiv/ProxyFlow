// Isolated official Sub-Store and frontend. All records are generated fixtures.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { parse } from 'yaml';
import { digestIdentity } from '../src/identity.mjs';
import { stringify } from '../src/editor/persistence.mjs';

const { PW_SUBSTORE_BUNDLE, PW_SUBSTORE_24446_BUNDLE, PW_SUBSTORE_FRONTEND, PW_CHROME } = process.env;
if (!PW_SUBSTORE_BUNDLE || !PW_SUBSTORE_FRONTEND || !PW_CHROME) {
  throw new Error('Set PW_SUBSTORE_BUNDLE, PW_SUBSTORE_FRONTEND and PW_CHROME to verified local assets.');
}
const versions = PW_SUBSTORE_24446_BUNDLE && PW_SUBSTORE_24446_BUNDLE !== PW_SUBSTORE_BUNDLE
  ? [['2.44.41', PW_SUBSTORE_BUNDLE], ['2.44.46', PW_SUBSTORE_24446_BUNDLE]]
  : [['2.44.46', PW_SUBSTORE_BUNDLE]];
const asset = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const [core, entry, html, host, templateText, example] = await Promise.all([
  'dist/policy.js', 'dist/entry.js', 'dist/editor.html', 'dist/host-editor.js',
  'test/fixtures/standard-base.yaml', 'test/fixtures/standard-policy.json',
].map(asset));
const bytes = Buffer.byteLength;
const MiB = 1024 * 1024;
const fullBackupTarget = 1_379_024;
const order = Array.from({ length: 5000 }, (_, i) => 'n1-' + i.toString(16).padStart(64, '0'));
const largeTemplate = parse(templateText);
const largePolicy = JSON.parse(example);
for (const name of ['Proxy Pool', 'More1', 'More2']) {
  if (name !== 'Proxy Pool') largeTemplate['proxy-groups'].push({ name, type: 'select' });
  largePolicy.workbench.memberships[name] = { ...largePolicy.workbench.memberships['Proxy Pool'], order };
}
largePolicy.workbench.templateId = await digestIdentity(largeTemplate);
const largeBaseText = JSON.stringify(largeTemplate);
const largePolicyText = stringify(largePolicy);
const file = (name, content, process = []) => ({ name, source: 'local', content, process });
const operation = (content, args) => [{ type: 'Script Operator', args: { mode: 'script', content, arguments: args } }];

// The padding lives in a valid JSON value or JSON whitespace. Measure the UTF-8 wire body, including escaping.
function padBy(size) {
  assert.ok(size >= 0);
  return '中'.repeat(Math.floor(size / 3)) + ' '.repeat(size % 3);
}
function paddedBody(record, size) {
  const remaining = size - bytes(JSON.stringify(record));
  assert.ok(remaining >= 0);
  const result = JSON.stringify({ ...record, content: record.content + ' '.repeat(remaining) });
  assert.equal(bytes(result), size);
  return result;
}

async function run(version, bundle, limitSetting, browser) {
  const dir = await mkdtemp(join(tmpdir(), 'pw-capacity-'));
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(done => socket.close(done));
  const origin = 'http://127.0.0.1:' + port;
  const api = origin + '/pw-capacity/api/';
  const limit = (limitSetting ? Number.parseInt(limitSetting, 10) : 1) * MiB;
  let child;
  let backendLogs = '';
  const launch = async () => {
    backendLogs = '';
    child = spawn(process.execPath, ['--input-type=module', '-e',
      'process.stdin.resume();process.stdin.on("end",()=>process.exit());await import(' +
      JSON.stringify(pathToFileURL(resolve(bundle)).href) + ');'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH, SUB_STORE_BACKEND_API_HOST: '127.0.0.1', SUB_STORE_BACKEND_API_PORT: String(port),
        SUB_STORE_DATA_BASE_PATH: dir, SUB_STORE_FRONTEND_BACKEND_PATH: '/pw-capacity', SUB_STORE_BACKEND_MERGE: 'true',
        SUB_STORE_FRONTEND_PATH: resolve(PW_SUBSTORE_FRONTEND), SUB_STORE_CORS_ALLOWED_ORIGINS: origin,
        ...(limitSetting ? { SUB_STORE_BODY_JSON_LIMIT: limitSetting } : {}),
      },
    });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => {
      backendLogs = (backendLogs + chunk).slice(-10000);
    });
    for (let i = 0; i < 100; i++) {
      if ((await fetch(api + 'files').catch(() => null))?.ok) {
        assert.ok(backendLogs.includes('body JSON limit: ' + (limitSetting ?? '1mb')));
        return;
      }
      await delay(50);
    }
    throw new Error('Capacity fixture backend did not start');
  };
  const stop = async () => {
    if (child && child.exitCode === null) {
      const exit = once(child, 'exit');
      child.stdin.end();
      await exit;
    }
  };
  const rss = () => Number(execFileSync('ps', ['-o', 'rss=', '-p', String(child.pid)], { encoding: 'utf8' }).trim());
  async function call(path, method = 'GET', body) {
    const payload = typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body);
    const mark = performance.now();
    const initialRssKiB = rss();
    let peakRssKiB = initialRssKiB;
    const sampler = setInterval(() => { peakRssKiB = Math.max(peakRssKiB, rss()); }, 50);
    try {
      const response = await fetch(api + path, { method, headers: { 'content-type': 'application/json' },
        body: payload, signal: AbortSignal.timeout(30000) });
      const text = await response.text();
      return { status: response.status, text, receipt: response.headers.get('x-proxyflow-snapshot'),
        requestBytes: payload ? bytes(payload) : 0, ms: Math.round(performance.now() - mark),
        initialRssKiB, sampledPeakRssKiB: Math.max(peakRssKiB, rss()) };
    } finally {
      clearInterval(sampler);
    }
  }
  const metrics = ({ text: _text, receipt: _receipt, ...sample }) => sample;
  async function expect(status, path, method, body) {
    const result = await call(path, method, body);
    assert.equal(result.status, status, path + ' ' + method);
    return result;
  }
  const create = item => expect(201, 'files', 'POST', item);
  const patch = (name, content, status = 200) => expect(status, 'file/' + name, 'PATCH', { content });
  const readContent = async name => JSON.parse((await expect(200, 'wholeFile/' + name)).text).data.content;
  const result = { version, limitSetting: limitSetting ?? 'default', effectiveBytes: limit, boundaries: [] };
  let backupBoundaryMarker;
  try {
    await launch();
    const env = JSON.parse((await expect(200, 'utils/env')).text).data;
    assert.equal(env.version, version);
    assert.ok(!Object.keys(env).some(key => /body.*limit|json.*limit/i.test(key)));
    const proxies = { proxies: [{ name: 'Example Test', type: 'socks5', server: '192.0.2.10', port: 1080 }] };
    await expect(201, 'subs', 'POST', file('Local', JSON.stringify(proxies)));
    await expect(201, 'collections', 'POST', { name: 'Coll', subscriptions: ['Local'] });
    await create(file('Base', templateText));
    await create(file('Plan', example));
    const stable = { profileId: 'demo', collection: 'Coll', templateFile: 'Base', policyFile: 'Plan', snapshotFile: 'Snap' };
    await create(file('Out', core, operation(entry, stable)));
    await create(file('Snap', 'snapshot', operation(entry, { profileId: 'demo', mode: 'snapshot', outputFile: 'Out', bundleFile: 'Out' })));
    await create(file('Editor', html, operation(host, { outputFile: 'Out', snapshotFile: 'Snap' })));
    const oldYaml = (await expect(200, 'file/Out')).text;
    const smallStorage = JSON.parse((await expect(200, 'storage')).text);
    await create(file('BigBase', largeBaseText));
    const initialPlan = structuredClone(largePolicy);
    for (const name of ['Proxy Pool', 'More1', 'More2']) initialPlan.workbench.memberships[name].order = order.slice(0, 4800);
    const compactPlan = JSON.stringify(initialPlan);
    await create(file('BigPlan', compactPlan));
    const policyStatus = limitSetting ? 200 : 413;
    result.largeCreate = metrics(await expect(limitSetting ? 201 : 413, 'files', 'POST', file('Inactive', largePolicyText)));
    result.largePatch = metrics(await patch('BigPlan', largePolicyText, policyStatus));
    assert.equal(await readContent('BigPlan'), limitSetting ? largePolicyText : compactPlan);
    if (!limitSetting) await expect(500, 'wholeFile/Inactive');

    const stage = { ...stable, templateFile: 'BigBase', policyFile: 'BigPlan' };
    await expect(200, 'file/Out', 'PATCH', { process: operation(entry, stage) });
    const paired = (await expect(200, 'file/Out')).text;
    assert.deepEqual(parse(paired)['proxy-groups'].map(group => group.proxies), [['Proxy Pool', 'DIRECT'], ...Array(3).fill(['Example Test'])]);

    // A real workbench write with the exact product inputs. Default rejection keeps the draft and old policy.
    const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block', acceptDownloads: true });
    await context.route(/^https?:/, route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const click = (act, id) => page.locator('button[data-act="' + act + '"]' + (id ? '[data-id="' + id + '"]' : '') + ':visible').first().click();
    const status = value => page.getByRole('status').filter({ hasText: value }).waitFor();
    await page.goto(api + 'file/Editor');
    await status('已读取活动方案');
    await click('view', 'output');
    await click('output-tab', 'backup');
    assert.match(await page.locator('[data-testid="backup-export-card"]').innerText(), /预计 Files 安装请求.*1 MiB.*部署限额未知/);
    const sample = JSON.stringify({ files: [{ content: '中文🟢"\n'.repeat(95000) }] });
    const wrappedBytes = bytes(JSON.stringify({ content: sample }));
    assert.ok(wrappedBytes > MiB);
    await page.locator('[data-file="measure-restore"]').setInputFiles({
      name: 'storage.json', mimeType: 'application/json', buffer: Buffer.from(sample),
    });
    const sizeDialog = page.getByRole('dialog', { name: '整库恢复请求大小' });
    assert.ok((await sizeDialog.innerText()).includes(wrappedBytes.toLocaleString('zh-CN')));
    assert.match(await sizeDialog.innerText(), /超过默认 1 MiB/);
    await sizeDialog.locator('.drawerfoot [data-act="close"]').click();
    await click('view', 'group');
    await click('navgroup', 'group:Proxy Pool');
    await click('editgroup-icon', 'group:Proxy Pool');
    await page.locator('.overlay .dialog input[data-field="icon"]').fill('https://example.invalid/icon.svg');
    await click('group-apply');
    const patches = [];
    page.on('request', req => { if (req.method() === 'PATCH') patches.push(req); });

    const startSave = performance.now();
    const responsePromise = page.waitForResponse(res => res.url() === api + 'file/BigPlan' && res.request().method() === 'PATCH');
    await click('save-direct');
    const patchResponse = await responsePromise;
    await page.locator('.notice').filter({ hasText: limitSetting ? '方案已保存到 Sub-Store，并已核对' : '413' }).waitFor();
    assert.equal(patches.length, 1);
    assert.equal(patchResponse.status(), policyStatus);
    const content = JSON.parse(patches[0].postData()).content;
    if (limitSetting) assert.equal(await readContent('BigPlan'), content);
    else {
      assert.equal(await readContent('BigPlan'), compactPlan);
      assert.match(await page.locator('.foot').innerText(), /未保存/);
      await click('undo');
      assert.match(await page.locator('.foot').innerText(), /正式方案已保存/);
    }
    result.workbench = { requestBytes: patches[0].postDataBuffer().length, status: patchResponse.status(),
      ms: Math.round(performance.now() - startSave), readback: true, attempts: patches.length, draftPreservedOn413: !limitSetting };
    await page.close();

    const official = await context.newPage();
    official.setDefaultTimeout(30000);
    async function officialSave(path, name, body, method, expectedStatus) {
      await official.goto(origin + '/edit/files/' + path + '?magicpath=pw-capacity');
      await official.locator('.submit-btn').waitFor();
      if (path === 'UNTITLED') await official.getByRole('textbox').first().fill(name);
      const contentTab = official.getByRole('tab', { name: '内容', exact: true });
      if (await contentTab.isVisible()) await contentTab.click();
      const editor = official.locator('.cm-content[contenteditable=true]:visible').first();
      if (path === 'UNTITLED' && !await editor.isVisible()) {
        const local = official.getByText('本地', { exact: true }).first();
        if (await local.isVisible()) await local.click();
      }
      await editor.press('ControlOrMeta+A');
      // Paste as one document edit, as a user would when copying a Policy file.
      await editor.evaluate((control, text) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', text);
        control.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
      }, body, { timeout: 25_000 });
      const mark = performance.now();
      const [response] = await Promise.all([
        official.waitForResponse(res => res.request().method() === method && res.url() === api + (method === 'POST' ? 'files' : 'file/' + name)),
        official.locator('.submit-btn').click(),
      ]);
      assert.equal(response.status(), expectedStatus);
      const raw = response.request().postDataBuffer();
      assert.equal(JSON.parse(raw).content, body);
      return { status: response.status(), requestBytes: raw.length, ms: Math.round(performance.now() - mark) };
    }
    const installedTemplate = await officialSave('UNTITLED', 'UiTemplate', largeBaseText, 'POST', 201);
    result.officialCreate = await officialSave('UNTITLED', 'UiPlan', largePolicyText, 'POST', limitSetting ? 201 : 413);
    if (limitSetting) assert.equal(await readContent('UiPlan'), largePolicyText);
    else await expect(500, 'wholeFile/UiPlan');
    await create(file('UiUpdate', example));
    result.officialUpdate = await officialSave('UiUpdate', 'UiUpdate', largePolicyText + '\n', 'PATCH', policyStatus);
    assert.equal(await readContent('UiUpdate'), limitSetting ? largePolicyText + '\n' : example);
    const candidate = { ...stage, templateFile: 'UiTemplate', policyFile: 'UiPlan', bundleFile: 'Out', snapshotFile: 'UiSnap' };
    await create(file('UiCandidate', 'candidate', operation(entry, candidate)));
    await create(file('UiSnap', 'snapshot', operation(entry, { profileId: 'demo', mode: 'snapshot', outputFile: 'UiCandidate', bundleFile: 'Out' })));
    const candidateOutput = await expect(limitSetting ? 200 : 500, 'file/UiCandidate');
    const candidateSnapshot = await expect(200, 'file/UiSnap');
    if (limitSetting) {
      assert.equal(candidateOutput.text, paired);
      assert.equal(JSON.parse(candidateSnapshot.text).generation.outputDigest, await digestIdentity(paired.trim()));
    } else assert.deepEqual(JSON.parse(candidateSnapshot.text), { code: 'E_NO_SNAPSHOT' });
    result.officialPair = { templateStatus: installedTemplate.status, generationStatus: candidateOutput.status };

    const backup = { ...smallStorage, files: [...smallStorage.files, file('SizeMarker', ' " 引号 \\ 换行\n')] };
    const marker = backup.files.at(-1);
    marker.content += padBy(fullBackupTarget - bytes(JSON.stringify({ content: JSON.stringify(backup) })));
    const fullBackup = JSON.stringify(backup);
    assert.equal(bytes(JSON.stringify({ content: fullBackup })), fullBackupTarget);
    const activeCheckpoint = (await expect(200, 'file/Snap')).text;
    const full = await expect(limitSetting ? 200 : 413, 'storage', 'POST', { content: fullBackup });
    result.fullRestore = metrics(full);
    if (!limitSetting) {
      await expect(500, 'wholeFile/SizeMarker');
      assert.equal((await expect(200, 'file/Snap')).text, activeCheckpoint);
    } else {
      assert.equal(await readContent('SizeMarker'), marker.content);
      const stored = Object.entries(smallStorage).find(([key]) => key.startsWith('pw.snapshot.v3:'));
      assert.deepEqual(JSON.parse((await expect(200, 'file/Snap')).text), stored[1].snapshot);
    }

    await official.goto(origin + '/my?magicpath=pw-capacity');
    await official.locator('.tag').filter({ hasText: '手动管理' }).click();
    const startRestore = performance.now();
    const restoreResponse = official.waitForResponse(res => res.request().method() === 'POST' && res.url() === api + 'storage');
    await official.locator('input[type=file]').setInputFiles({
      name: 'fixture-backup.json', mimeType: 'application/json', buffer: Buffer.from(fullBackup),
    });
    const downloaded = await restoreResponse;
    assert.equal(downloaded.status(), limitSetting ? 200 : 413);
    assert.equal(downloaded.request().postDataBuffer().length, fullBackupTarget);
    result.officialRestore = { status: downloaded.status(), requestBytes: fullBackupTarget,
      ms: Math.round(performance.now() - startRestore) };
    if (limitSetting) assert.equal(await readContent('SizeMarker'), marker.content);
    else await expect(500, 'wholeFile/SizeMarker');
    await official.close();

    for (const offset of [-1, 0, 1]) {
      const size = limit + offset;
      const expectOK = offset <= 0;
      const item = file('Boundary' + (offset + 1), example + '\n');
      const restoreState = { ...smallStorage, files: [...smallStorage.files] };
      const uniqueKey = 'capacity-restore-boundary';
      restoreState[uniqueKey] = '中"\\\n';
      const baseBytes = bytes(JSON.stringify({ content: JSON.stringify(restoreState) }));
      restoreState[uniqueKey] += padBy(size - baseBytes);
      const restorePayload = JSON.stringify({ content: JSON.stringify(restoreState) });
      assert.equal(bytes(restorePayload), size);

      // The padded text remains a valid JSON Policy for Files. These are native storage-only probes.
      const createPayload = paddedBody(item, size);
      const created = await expect(expectOK ? 201 : 413, 'files', 'POST', createPayload);
      if (expectOK) assert.equal(await readContent(item.name), JSON.parse(createPayload).content);
      else await expect(500, 'wholeFile/' + item.name);
      const updatePayload = paddedBody({ content: example + '\n' }, size);
      const updated = await expect(expectOK ? 200 : 413, 'file/Plan', 'PATCH', updatePayload);
      assert.equal(await readContent('Plan'), expectOK ? JSON.parse(updatePayload).content : example);
      const restored = await expect(expectOK ? 200 : 413, 'storage', 'POST', restorePayload);
      const after = JSON.parse((await expect(200, 'storage')).text);
      assert.equal(after[uniqueKey], expectOK ? restoreState[uniqueKey] : backupBoundaryMarker);
      if (expectOK) backupBoundaryMarker = after[uniqueKey];
      result.boundaries.push({ size, create: metrics(created), update: metrics(updated), restore: metrics(restored) });
    }
    let expectedBackup = fullBackup;
    if (limitSetting) {
      await expect(200, 'storage', 'POST', { content: fullBackup });
      assert.equal(await readContent('SizeMarker'), marker.content);
    } else {
      expectedBackup = JSON.stringify(smallStorage);
      await expect(200, 'storage', 'POST', { content: expectedBackup });
    }
    const checkpoint = (await expect(200, 'file/Snap')).text;
    await delay(300);
    await stop();
    await launch();
    assert.equal((await expect(200, 'file/Snap')).text, checkpoint);
    const correlation = 'a3d5ea5d-fa40-4d7a-9af7-78b2cbb21b6b';
    const restarted = await expect(200, 'file/Out?pwGeneration=' + correlation);
    assert.equal(restarted.receipt, 'advanced:' + correlation + ':' + await digestIdentity(JSON.parse((await expect(200, 'file/Snap')).text)));
    assert.equal(restarted.text, oldYaml);
    await expect(200, 'storage', 'POST', { content: JSON.stringify(smallStorage) });
    assert.equal((await expect(200, 'file/Out')).text, oldYaml);
    await context.close();
    result.restart = { retainedCheckpoint: true, correlatedGeneration: true, fullYamlEqual: true, rollback: true,
      recoveredRequestBytes: bytes(JSON.stringify({ content: expectedBackup })) };
    console.log(JSON.stringify(result));
  } finally {
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
}

const browser = await chromium.launch({ executablePath: PW_CHROME, headless: true });
try {
  let checked = 0;
  for (const [version, bundle] of versions) {
    for (const config of [undefined, '5mb', '10mb']) {
      if (process.env.PW_CAPACITY_VERSION && process.env.PW_CAPACITY_VERSION !== version) continue;
      if (process.env.PW_CAPACITY_SETTING && process.env.PW_CAPACITY_SETTING !== (config ?? 'default')) continue;
      await run(version, bundle, config, browser);
      checked++;
    }
  }
  assert.ok(checked, 'No matching capacity checks selected');
} finally {
  await browser.close();
}
