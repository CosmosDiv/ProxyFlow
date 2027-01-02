import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { checkQuickInstall } from './check-quick-install.mjs';
import { parse } from 'yaml';
import { chromium, webkit } from 'playwright-core';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nativeWorkspace, nativeDefaultBytes } from '../src/editor/substore.mjs';
import { createServer } from 'node:net';
import assert from 'node:assert/strict';
if (!process.env.PW_CHROME || !process.env.PW_SUBSTORE_BUNDLE || !process.env.PW_SUBSTORE_FRONTEND)
  throw new Error('Set PW_CHROME, PW_SUBSTORE_BUNDLE, PW_SUBSTORE_FRONTEND');
const dir = await mkdtemp(join(tmpdir(), 'pf-blank-'));
const socket = createServer();
await new Promise((done) => socket.listen(0, '127.0.0.1', done));
const port = socket.address().port;
await new Promise((done) => socket.close(done));
const origin = 'http://127.0.0.1:' + port;
const api = origin + '/fixture/api/';
const quick = process.argv.includes('--quick');
const version = JSON.parse(await readFile('package.json')).version;
const release = 'https://github.com/CosmosDiv/ProxyFlow/releases/download/v' + version + '/';
const bootstrap = `
  import { readFileSync } from 'node:fs';
  globalThis.fetch = async url => {
    if (!String(url).startsWith(${JSON.stringify(release)})) throw new Error('unexpected remote URL');
    return new Response(readFileSync(${JSON.stringify(process.cwd() + '/dist/')} + new URL(url).pathname.split('/').at(-1)));
  };
  await import(${JSON.stringify(pathToFileURL(process.env.PW_SUBSTORE_BUNDLE).href)});
`;
const previous = process.env.PW_PREVIOUS_DIST || join(process.cwd(), 'dist');
const child = spawn(process.execPath, ['--input-type=module', '-e', bootstrap], {
  cwd: dir,
  stdio: 'ignore',
  env: {
    PATH: process.env.PATH,
    SUB_STORE_BACKEND_API_HOST: '127.0.0.1',
    SUB_STORE_BACKEND_API_PORT: String(port),
    SUB_STORE_DATA_BASE_PATH: dir,
    SUB_STORE_FRONTEND_BACKEND_PATH: '/fixture',
    SUB_STORE_BACKEND_MERGE: 'true',
    SUB_STORE_FRONTEND_PATH: process.env.PW_SUBSTORE_FRONTEND,
    SUB_STORE_CORS_ALLOWED_ORIGINS: origin,
  },
});
const browser = quick && process.env.PW_WEBKIT ? await webkit.launch() : await chromium.launch({ executablePath: process.env.PW_CHROME, headless: true });
const context = await browser.newContext({ locale: 'zh-CN', serviceWorkers: 'block' });
await context.route('**/*', (r) =>
  r
    .request()
    .url()
    .startsWith(origin + '/') || r.request().url().startsWith('file:')
    ? r.continue()
    : r.abort(),
);
// Include nativeWorkspace (Node fetch) as well as browser writes made by the official UI.
const sizes = new Map();
function record(path, bytes) {
  if (bytes > (sizes.get(path) || 0)) sizes.set(path, bytes);
  if (bytes >= nativeDefaultBytes * 0.8) console.warn('Large Sub-Store request', path, bytes);
}
context.on('request', r => {
  if (r.url().startsWith(api) && r.postDataBuffer()) record(r.url().slice(api.length), r.postDataBuffer().length);
});
const originalFetch = globalThis.fetch;
let dropNextPatch = false;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith(api) && options?.body) record(String(url).slice(api.length), Buffer.byteLength(options.body));
  // Older installed entries required the official repository as a request parameter.
  if (process.env.PW_PREVIOUS_DIST && String(url).includes('pwUpgrade=fetch')) {
    url = new URL(url);
    url.searchParams.set('pwRepo', 'CosmosDiv/ProxyFlow');
  }
  const response = await originalFetch(url, options);
  if (dropNextPatch && options?.method === 'PATCH' && response.ok) {
    dropNextPatch = false;
    await response.text();
    throw new Error('Simulated disconnect after commit');
  }
  return response;
};
const page = await context.newPage();
page.setDefaultTimeout(15000);
const req = async (path, method = 'GET', body) => {
  const r = await fetch(api + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(path + ' ' + r.status + ' ' + text.slice(0, 200));
  return text;
};
try {
  for (let i = 0; i < 80; i++) {
    if (
      await fetch(api + 'files')
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await new Promise((done) => setTimeout(done, 90));
  }
  assert.deepEqual(JSON.parse(await req('files')).data, []);
  if (quick) await checkQuickInstall({ context, page, req, api, origin, version });
  else await manual();
  console.log('Largest Sub-Store requests in bytes', Object.fromEntries(sizes));
  assert.ok(sizes.size && Math.max(...sizes.values()) < nativeDefaultBytes);
} finally {
  globalThis.fetch = originalFetch;
  await browser.close();
  child.kill();
  await rm(dir, { recursive: true, force: true });
}

async function manual() {
  await req('subs', 'POST', {
    name: 'Local',
    source: 'local',
    content: JSON.stringify({
      proxies: [{ name: 'Local Test', type: 'socks5', server: '192.0.2.1', port: 1080 }],
    }),
  });
  await req('collections', 'POST', { name: 'Lab-Collection', subscriptions: ['Local'] });
  await page.goto(origin + '/edit/files/UNTITLED?magicpath=fixture');
  await page.locator('.submit-btn').waitFor();
  const guide = await context.newPage();
  guide.setDefaultTimeout(15000);
  guide.on('pageerror', (e) => console.error(e.message));
  await guide.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    }),
  );
  await guide.goto(pathToFileURL(join(previous, 'install.html')).href);
  await guide.locator('#collection').fill('Lab-Collection');
  await guide.locator('summary').first().click();
  await guide.locator('#prefix').fill('Lab');
  await guide.locator('#start').click();
  const click = async (label) => page.getByText(label, { exact: true }).last().click();
  const paste = async (loc, text) => {
    await loc.press('ControlOrMeta+A');
    await loc.evaluate((control, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      control.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
    }, text);
  };
  const editor = page.locator('.cm-content[contenteditable=true]:visible');
  for (let i = 0; i < 7; i++) {
    const entry = {};
    for (const b of await guide.locator('#rows button').all()) {
      await b.click();
      entry[(await b.getAttribute('aria-label')).slice(2)] = await guide.evaluate(() => window.copied);
    }
    const file = i < 6;
    const name = file ? entry['文件名称'] : entry['组合名称'];
    console.log('step', i + 1, name);
    if (i)
      await page.goto(
        origin + '/edit/' + (file ? 'files/UNTITLED' : 'collections/' + name) + '?magicpath=fixture',
      );
    await page.locator('.submit-btn').waitFor();
    if (file) {
      await page.getByRole('textbox').first().fill(name);
      const tab = page.getByRole('tab', { name: '内容', exact: true });
      if (await tab.isVisible()) await tab.click();
      if (!(await editor.first().isVisible())) await click('本地');
      await paste(editor.first(), entry['本地正文']);
    } else await click('操作');
    if (entry['脚本内容']) {
      const tab = page.getByRole('tab', { name: '操作', exact: true });
      if (file && (await tab.isVisible())) await tab.click();
      await click('脚本操作');
      await click('本地内容');
      await paste(editor.last(), entry['脚本内容']);
      await click('展开参数');
      for (const [key, value] of Object.entries(entry).filter(([k]) => /^[a-z]/.test(k))) {
        await click('添加参数');
        await page.getByPlaceholder('key', { exact: true }).last().fill(key);
        await page.getByPlaceholder('value', { exact: true }).last().fill(value);
      }
    }
    const [response] = await Promise.all([
      page.waitForResponse((r) => ['POST', 'PATCH'].includes(r.request().method()) && r.url().startsWith(api)),
      page.locator('.submit-btn').click(),
    ]);
    assert.ok(response.ok(), String(response.status()));
    const read = JSON.parse(await req((file ? 'wholeFile/' : 'collection/') + name)).data;
    if (file) assert.ok(read.content.trim() === entry['本地正文'].trim(), 'content mismatch');
    if (entry['脚本内容']) {
      assert.ok(read.process.at(-1).args.content.trim() === entry['脚本内容'].trim(), 'operator mismatch');
      assert.deepEqual(
        read.process.at(-1).args.arguments,
        Object.fromEntries(Object.entries(entry).filter(([k]) => /^[a-z]/.test(k))),
      );
    }
    await guide.locator('#next').click();
  }
  await guide.setViewportSize({ width: 390, height: 800 });
  assert.ok(await guide.evaluate(() => document.documentElement.scrollWidth <= 390));
  const yaml = await req('file/Lab-Output');
  assert.match(yaml, /192\.0\.2\.1/);
  console.log('output OK', yaml.length);
  await page.goto(api + 'file/Lab-Workbench');
  await page.getByText('已连接', { exact: true }).first().waitFor({ timeout: 12000 });
  console.log('workbench connected');
  if (!process.env.PW_PREVIOUS_DIST) {
    // Hold a real Sub-Store request open until the browser observes server acceptance.
    const group = JSON.parse(await req('collection/Lab-Collection')).data;
    const delay = { type: 'Script Operator', args: { mode: 'script',
      content: 'async function operator(proxies) { await new Promise(resolve => setTimeout(resolve, 6000)); return proxies; }' } };
    await req('collection/Lab-Collection', 'PATCH', { process: [...group.process, delay] });
    let submissions = 0;
    context.on('request', r => { if (new URL(r.url()).searchParams.has('pwGeneration')) submissions++; });
    page.on('dialog', d => d.accept());
    await page.locator('[data-act="view"][data-id="output"]').click();
    await page.locator('[data-act="generate"]').click();
    await page.getByText(/可关闭此页/).waitFor();
    await page.close();
    const reopened = await context.newPage();
    await reopened.goto(api + 'file/Lab-Workbench');
    await reopened.getByText('正式订阅已在 Sub-Store 生成').waitFor({ timeout: 20000 });
    assert.equal(submissions, 1);
    await reopened.reload();
    await reopened.getByText('已连接', { exact: true }).first().waitFor({ timeout: 12000 });
    await reopened.locator('[data-act="view"][data-id="output"]').click();
    await reopened.getByText(/上次工作台生成成功/).waitFor({ timeout: 6000 });
    assert.equal(submissions, 1);
    await reopened.close();
    await req('collection/Lab-Collection', 'PATCH', { process: group.process });
    console.log('Closed tab, recovered original generation and persisted summary OK');
  } else await page.close();
  assert.match(await req('file/Lab-Output'), /192\.0\.2\.1/);
  console.log('closed page OK');

  const entry = await readFile(join(previous, 'entry.js'), 'utf8');
  const open = (script) =>
    nativeWorkspace(
      new URL(api + 'file/Lab-Workbench'),
      { outputFile: 'Lab-Output', snapshotFile: 'Lab-Snapshot', engineBinding: true, runStatus: true },
      script,
    );
  const online = open(entry);
  const { active, policyFile, templateFile } = await online.load();
  const policy = JSON.parse(policyFile.content);
  policy.revision++;
  const saved = await online.save(active, policyFile, templateFile.content, JSON.stringify(policy, null, 2));
  assert.equal(JSON.parse(saved.content).revision, policy.revision);
  const setup = JSON.parse(await readFile('dist/ProxyFlow-Install.json'));
  await req('files', 'POST', setup);
  const inventory = await fetch(api + 'file/' + setup.name + '?pfList=1', {
    headers: { 'X-ProxyFlow-Action': 'install' },
  });
  const installed = (await inventory.json()).workspaces;
  assert.equal(installed[0]?.prefix, 'Lab');
  assert.ok(entry.includes('Proxy Workflow ' + installed[0].version + ' file bundle'));
  if (process.env.PW_PREVIOUS_DIST) {
    assert.notEqual(installed[0].version, version, 'PW_PREVIOUS_DIST must contain a distinct older release');
    console.log('Testing upgrade and recovery from v' + installed[0].version + ' to v' + version);
  } else {
    console.log('Testing same-version repair and recovery only, no previous distribution supplied');
  }
  // Simulate stale but functional installed code and verify the readback of changed bytes.
  const core = JSON.parse(await req('wholeFile/Lab-Core')).data.content;
  await req('file/Lab-Core', 'PATCH', { content: core + '\n' });
  if (!process.env.PW_PREVIOUS_DIST) {
    const snap = JSON.parse(await req('wholeFile/Lab-Snapshot')).data;
    snap.process[0].args.content += '\n';
    await req('file/Lab-Snapshot', 'PATCH', { process: snap.process });
    const staged = await fetch(api + 'file/Lab-Output?pwUpgrade=fetch&pwTag=v' + version, {
      headers: { 'x-proxyflow-action': 'upgrade' },
    }).then(r => r.json());
    assert.ok(staged.ok, staged.error);
    const recover = () => fetch(api + 'file/Lab-Workbench?pwMaintenance=recover', {
      headers: { 'x-proxyflow-action': 'maintenance', 'x-proxyflow-journal': staged.savedAt },
    });
    await req('file/Lab-Core', 'PATCH', { content: core + '\n// concurrent edit' });
    assert.equal((await recover()).ok, false);
    assert.ok((await req('file/Lab-Workbench')).includes('"pendingUpgrade"'));
    await req('file/Lab-Core', 'PATCH', { content: core });
    assert.equal((await recover()).ok, true);
    assert.equal(JSON.parse(await req('wholeFile/Lab-Core')).data.content === core + '\n', true);
    assert.equal((await req('file/Lab-Workbench')).includes('"pendingUpgrade"'), false);
    console.log('Interrupted update, conflict protection and journal cleanup OK');
  }
  const snapshot = async () =>
    Promise.all(
      ['Core', 'Template', 'Policy', 'Output', 'Snapshot', 'Workbench'].map(async (suffix) => {
        const { content, process } = JSON.parse(await req('wholeFile/Lab-' + suffix)).data;
        return { content, process };
      }),
    );
  const before = await snapshot();
  const upgrade = () => online.applyUpgrade(active, { tag: 'v' + version });
  dropNextPatch = true;
  await assert.rejects(upgrade(), /已确认本次写入没有保留/);
  assert.equal(dropNextPatch, false);
  assert.ok(JSON.stringify(await snapshot()) === JSON.stringify(before), 'automatic recovery changed workspace files');
  const result = await upgrade();
  assert.equal(result.backupSaved, true);
  assert.ok(
    JSON.parse(await req('wholeFile/Lab-Core')).data.content === (await readFile('dist/policy.js', 'utf8')),
  );
  const updated = open(await readFile('dist/entry.js', 'utf8'));
  const after = await updated.load();
  assert.match(await req('file/Lab-Output'), /192\.0\.2\.1/);
  const upgraded = await context.newPage();
  await upgraded.goto(api + 'file/Lab-Workbench');
  await upgraded.getByText('已连接', { exact: true }).first().waitFor({ timeout: 12000 });
  await upgraded.close();
  // Check live links and bindings after the update.
  const patch = { patchProviders: { abuseipdb: { api_key: 'fixture-only-placeholder' } } };
  assert.equal((await updated.saveApiSecrets(after.active, patch)).configuredApiCount, 1);
  const binding = await updated.readEngineBinding(after.active);
  assert.deepEqual(binding.apiUsage.abuseipdb, { used: 0, cap: 800 }, 'reading API status must not consume a request');
  const nodes = await updated.createProviderOutput(after.active, { name: 'Lab-Nodes', sort: 'source' });
  const router = await updated.createInlineOverlayOutput(after.active, {
    name: 'Lab-OpenClash', overlayContent: 'proxyflow-overlay: {runtime-owner: openclash}',
  });
  const main = parse(await req('file/Lab-Output'));
  const managed = parse(await req('file/' + router.name));
  for (const key of ['dns', 'tun', 'sniffer', 'mixed-port', 'port', 'tproxy-port', 'profile',
    'external-controller', 'external-ui', 'external-ui-url', 'external-ui-name', 'secret']) {
    assert.ok(!Object.hasOwn(managed, key), key);
  }
  for (const key of ['proxies', 'proxy-groups', 'rules', 'rule-providers']) assert.deepEqual(managed[key], main[key]);
  const ops = async () => JSON.parse(await req('collection/Lab-Collection')).data.process;
  const userOp = { type: 'Regex Filter', id: 'user-after-upgrade', disabled: true, args: { regex: ['HK'] } };
  await req('collection/Lab-Collection', 'PATCH', { process: [...await ops(), userOp] });
  assert.deepEqual((await ops()).at(-1), userOp);
  assert.equal((await updated.viewApiProvider(after.active, 'abuseipdb')).api_key, patch.patchProviders.abuseipdb.api_key);
  assert.equal((await updated.saveApiSecrets(after.active, patch)).configuredApiCount, 1);
  for (const file of [nodes, router]) assert.match(await req('file/' + file.name), /192\.0\.2\.1/);
  const companions = await updated.listCompanionOutputs(after.active);
  assert.equal(companions.length, 2);
  assert.ok(companions.every(file => file.paired));
  assert.equal(companions.find(file => file.name === nodes.name).providerSort, 'source');
  assert.match(await req('file/Lab-Output'), /192\.0\.2\.1/);
  console.log('verified native update and automatic recovery');
}
