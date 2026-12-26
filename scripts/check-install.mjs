import { spawn } from 'node:child_process';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nativeWorkspace } from '../src/editor/substore.mjs';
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
const bootstrap = `
  import { readFileSync } from 'node:fs';
  globalThis.fetch = async url => {
    if (!String(url).startsWith('https://github.com/example/ProxyFlow/releases/download/')) throw new Error('unexpected remote URL');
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
const browser = await chromium.launch({ executablePath: process.env.PW_CHROME, headless: true });
const context = await browser.newContext({ locale: 'zh-CN' });
await context.route('**/*', (r) =>
  r
    .request()
    .url()
    .startsWith(origin + '/') || r.request().url().startsWith('file:')
    ? r.continue()
    : r.abort(),
);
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
  await page.close();
  assert.match(await req('file/Lab-Output'), /192\.0\.2\.1/);
  console.log('closed page OK');
  const version = JSON.parse(await readFile('package.json')).version;

  const entry = await readFile(join(previous, 'entry.js'), 'utf8');
  const open = (script) =>
    nativeWorkspace(
      new URL(api + 'file/Lab-Workbench'),
      { outputFile: 'Lab-Output', snapshotFile: 'Lab-Snapshot' },
      script,
    );
  const online = open(entry);
  const { active } = await online.load();
  // Simulate stale but functional installed code and verify the readback of changed bytes.
  const core = JSON.parse(await req('wholeFile/Lab-Core')).data.content;
  await req('file/Lab-Core', 'PATCH', { content: core + '\n' });
  const snapshot = async () =>
    Promise.all(
      ['Core', 'Template', 'Policy', 'Output', 'Snapshot', 'Workbench'].map(async (suffix) => {
        const { content, process } = JSON.parse(await req('wholeFile/Lab-' + suffix)).data;
        return { content, process };
      }),
    );
  const before = await snapshot();
  const result = await online.applyUpgrade(active, { repo: 'example/ProxyFlow', tag: 'v' + version });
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
  await updated.rollbackUpgrade(after.active);
  assert.ok(JSON.parse(await req('wholeFile/Lab-Core')).data.content === core + '\n');
  assert.match(await req('file/Lab-Output'), /192\.0\.2\.1/);
  assert.ok(JSON.stringify(await snapshot()) === JSON.stringify(before), 'rollback changed workspace files');
  console.log('verified native update + rollback');
} finally {
  await browser.close();
  child.kill();
  await rm(dir, { recursive: true, force: true });
}
