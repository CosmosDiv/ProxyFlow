import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { parse } from 'yaml';
import { digestIdentity } from '../src/identity.mjs';

const baseline = process.env.PW_030_DIST;
const previous = process.env.PW_031_DIST;
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const backend = process.env.PW_SUBSTORE_BUNDLE;
if (!baseline || !backend) throw new Error('Set PW_030_DIST and PW_SUBSTORE_BUNDLE to the verified artifacts.');
const frontend = process.env.PW_SUBSTORE_FRONTEND;
const chrome = process.env.PW_CHROME;
const payload = JSON.stringify({ proxies: [{ name: '文档节点', type: 'socks5', server: '192.0.2.10', port: 1080 }] });
const template = JSON.stringify({ 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: ['REJECT'] }], rules: ['MATCH,Daily'] });
const work = await mkdtemp(join(tmpdir(), 'pw-native-maturity-'));
const children = new Set();
const apiPrefix = frontend ? '/pw-maturity' : '';
const op = (content, args) => [{ type: 'Script Operator', args: { mode: 'script', content, arguments: args } }];
const bytes = value => Buffer.byteLength(value);

async function start(dir, port) {
  if (!port) {
    const server = createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    await new Promise(resolve => server.close(resolve));
  }
  await mkdir(dir, { recursive: true });
  const origin = 'http://127.0.0.1:' + port;
  const api = origin + apiPrefix + '/api/';
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    'process.stdin.resume(); process.stdin.on("end", () => process.exit()); await import(' +
    JSON.stringify(pathToFileURL(resolve(backend)).href) + ');'], {
    stdio: ['pipe', 'ignore', 'ignore'],
    env: {
      PATH: process.env.PATH, SUB_STORE_BACKEND_API_HOST: '127.0.0.1', SUB_STORE_BACKEND_API_PORT: String(port),
      SUB_STORE_DATA_BASE_PATH: dir, SUB_STORE_FRONTEND_BACKEND_PATH: apiPrefix || '/',
      ...(frontend ? { SUB_STORE_BACKEND_MERGE: 'true', SUB_STORE_FRONTEND_PATH: resolve(frontend),
        SUB_STORE_CORS_ALLOWED_ORIGINS: origin } : {}),
    },
  });
  children.add(child);
  child.once('exit', () => children.delete(child));
  const call = async (path, body, method = body ? 'POST' : 'GET') => {
    const start = performance.now();
    const response = await fetch(api + path, { method, signal: AbortSignal.timeout(15000),
      headers: { 'accept-encoding': 'gzip, deflate, br', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const head = performance.now();
    const text = await response.text();
    return { status: response.status, text, encoding: response.headers.get('content-encoding'),
      headersMs: +(head - start).toFixed(1), downloadMs: +(performance.now() - head).toFixed(1) };
  };
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await call('files')).status === 200) break; } catch {}
    if (child.exitCode !== null || attempt === 99) throw new Error('Native fixture did not start');
    await delay(80);
  }
  return { call, origin, port, dir, stop: async () => {
    if (child.exitCode !== null) return;
    const exit = once(child, 'exit');
    child.stdin.end();
    await exit;
  } };
}

async function install(server, profile, dir, resourceIdentity) {
  const get = file => readFile(join(dir, file), 'utf8');
  const [bundle, entry, html, host] = await Promise.all(['policy.js', 'entry.js', 'editor.html', 'host-editor.js'].map(get));
  const name = part => profile + '-' + part;
  const records = {
    bundle: ['PW · 编排核心', bundle], base: ['PW · 基础模板', template],
    policy: ['PW · 配置方案', JSON.stringify({ schemaVersion: 2, identityVersion: 'native-sha256-v1', profileId: profile,
      revision: 1, groups: {}, workbench: resourceIdentity ? { resourceIdentity } : {} })],
    output: ['PW · 订阅配置', 'generate', op(entry, { profileId: profile, collection: name('sources'),
      templateFile: name('base'), policyFile: name('policy'), bundleFile: name('bundle'), snapshotFile: name('snapshot') })],
    snapshot: ['PW · 上次节点数据', 'snapshot', op(entry, { mode: 'snapshot', profileId: profile, bundleFile: name('bundle'), outputFile: name('output') })],
    editor: ['PW · 配置工作台', html, op(host, { outputFile: name('output'), snapshotFile: name('snapshot') })],
  };
  assert.equal((await server.call('subs', { name: name('a'), displayName: 'PW · 演练 A', source: 'local', content: payload })).status, 201);
  const subscriptions = [name('a')];
  if (resourceIdentity) {
    assert.equal((await server.call('subs', { name: name('b'), displayName: 'PW · 演练 B', source: 'local',
      content: payload.replace('文档节点', '重复连接') })).status, 201);
    subscriptions.push(name('b'));
  }
  assert.equal((await server.call('collections', { name: name('sources'), subscriptions })).status, 201);
  for (const [part, [displayName, content, process = []]] of Object.entries(records)) {
    const r = await server.call('files', { name: name(part), displayName, source: 'local', content, process });
    assert.equal(r.status, 201, part);
  }
  const generated = await server.call('file/' + name('output'));
  assert.equal(generated.status, 200, generated.text.slice(0, 200));
  return { name, bundle, html, generated: generated.text };
}

async function measure(server, label) {
  const readings = {};
  for (const path of ['files', 'wholeFiles', 'storage']) {
    readings[path] = [];
    for (let i = 0; i < 3; i++) {
      const r = await server.call(path);
      assert.equal(r.status, 200);
      const t = performance.now();
      JSON.parse(r.text);
      const parseMs = +(performance.now() - t).toFixed(1);
      readings[path].push({ bytes: bytes(r.text), gzipBytes: gzipSync(r.text).length, encoding: r.encoding,
        headersMs: r.headersMs, downloadMs: r.downloadMs, parseMs,
        ...(path === 'storage' ? { restoreRequestBytes: bytes(JSON.stringify({ content: r.text })) } : {}) });
    }
  }
  console.log(label, JSON.stringify(readings));
}

async function browserTiming(browser, server, label, expected) {
  if (!browser) return;
  const page = await browser.newPage();
  try {
    await page.route(/^https?:/, r => r.request().url().startsWith(server.origin + '/') ? r.continue() : r.abort());
    await page.addInitScript(() => {
      const native = JSON.parse;
      window.pwParses = [];
      JSON.parse = function (text, ...args) {
        const start = performance.now();
        const value = native(text, ...args);
        if (typeof text === 'string' && text.length > 100000) window.pwParses.push(performance.now() - start);
        return value;
      };
    });
    const readings = [];
    for (let i = 0; i < 3; i++) {
      const request = page.waitForResponse(response => response.url().endsWith('/api/wholeFiles'));
      await page.goto(server.origin + '/files?magicpath=pw-maturity');
      const response = await request;
      assert.equal(response.status(), 200);
      assert.equal(await response.finished(), null);
      if (expected) await page.getByText(expected, { exact: true }).first().waitFor();
      readings.push(await page.evaluate(() => {
        const timing = performance.getEntriesByType('resource').find(r => r.name.endsWith('/api/wholeFiles'));
        const elapsedMs = performance.now();
        return { elapsedMs, firstByteMs: timing?.responseStart - timing?.requestStart,
          bodyMs: timing?.responseEnd - timing?.responseStart, parseMs: window.pwParses,
          afterDownloadMs: elapsedMs - timing?.responseEnd, bytes: timing?.decodedBodySize };
      }));
    }
    console.log(label + ' browser', JSON.stringify(readings));
  } finally {
    await page.close();
  }
}

let browser;
try {
  if (frontend && chrome) browser = await chromium.launch({ executablePath: chrome, headless: true });
  const A = await start(join(work, 'A'));
  await measure(A, 'A empty');
  await browserTiming(browser, A, 'A empty');
  const B = await start(join(work, 'B'));
  const old = await install(B, 'compare-old', baseline);
  await measure(B, 'B 0.3.0');
  await browserTiming(browser, B, 'B 0.3.0', 'PW · 配置工作台');
  if (previous) {
    const C = await start(join(work, 'C'));
    const scoped = await install(C, 'compare-new', previous, 'source-v1');
    assert.equal(parse(scoped.generated).proxies.length, 2);
    await measure(C, 'C 0.3.1');
    await browserTiming(browser, C, 'C 0.3.1', 'PW · 配置工作台');
  }
  const D = await start(join(work, 'D'));
  const next = await install(D, 'compare-new', './dist', 'connection-v1');
  assert.equal(parse(next.generated).proxies.length, 1);
  const snapshotPath = 'file/' + next.name('snapshot');
  const original = await D.call(snapshotPath);
  assert.equal(original.status, 200);
  assert.ok(JSON.parse(original.text).nodes[0].resourceId);
  assert.equal(JSON.parse(original.text).nodes.length, 2);
  assert.equal(JSON.parse(original.text).generation.outputDigest, await digestIdentity(next.generated.trim()));
  await measure(D, 'D ' + version);
  await browserTiming(browser, D, 'D ' + version, 'PW · 配置工作台');

  const rawBackup = (await D.call('storage')).text;
  const backup = JSON.parse(rawBackup);
  const key = Object.keys(backup).find(name => name.startsWith('pw.snapshot.v3:'));
  assert.ok(key, 'Backup includes durable node checkpoint');
  const T = await start(join(work, 'restore'));
  const restored = await T.call('storage', { content: rawBackup });
  assert.equal(restored.status, 200, restored.text.slice(0, 160));
  assert.equal((await T.call(snapshotPath)).text, original.text);
  await T.stop();
  const restarted = await start(T.dir, T.port);
  assert.equal((await restarted.call(snapshotPath)).text, original.text);

  const past = new Date(Date.now() - 14 * 86400_000).toISOString();
  const oldState = structuredClone(backup);
  oldState[key].snapshot.capturedAt = past;
  oldState[key].startedAt = Date.parse(past);
  oldState.scriptResourceCache = '{}';
  assert.equal((await restarted.call('storage', { content: JSON.stringify(oldState) })).status, 200);
  assert.equal(JSON.parse((await restarted.call(snapshotPath)).text).capturedAt, past);
  assert.equal((await restarted.call('file/' + next.name('output'))).text, next.generated);
  console.log('PASS native backup, restart, historical snapshot after script-cache clearing, and fresh output');

  const oldBackup = JSON.parse((await B.call('storage')).text);
  const multi = { ...backup, files: [...oldBackup.files, ...backup.files],
    subs: [...oldBackup.subs, ...backup.subs], collections: [...oldBackup.collections, ...backup.collections] };
  const full = { content: JSON.stringify(multi) };
  const rejected = await restarted.call('storage', full);
  assert.equal(rejected.status, 413, 'Expected the measured 1 MiB restore limit');
  assert.ok((await restarted.call(snapshotPath)).status === 200);
  const restorable = new Map([[old.name('bundle'), old.bundle], [old.name('editor'), old.html],
    [next.name('bundle'), next.bundle], [next.name('editor'), next.html]]);
  const slim = { ...multi, files: multi.files.map(file => {
    const source = restorable.get(file.name);
    if (!source) return file;
    assert.equal(file.content.trim(), source.trim());
    return { ...file, content: '' };
  }) };
  const compact = { content: JSON.stringify(slim) };
  assert.equal((await restarted.call('storage', compact)).status, 200);
  for (const [name, content] of restorable) assert.equal((await restarted.call('file/' + name, { content }, 'PATCH')).status, 200);
  assert.equal((await restarted.call(snapshotPath)).text, original.text);
  assert.equal((await restarted.call('file/' + old.name('output'))).text, old.generated);
  assert.equal((await restarted.call('file/' + next.name('output'))).text, next.generated);
  console.log('PASS multi-workspace 413 plus native restore and exact outputs after rebuilding immutable assets',
    JSON.stringify({ fullBytes: bytes(JSON.stringify(full)), slimBytes: bytes(JSON.stringify(compact)) }));

  const fileName = '中文 文件';
  const subName = '中文 来源';
  const collectionName = '中文 组合';
  const file = 'file/' + encodeURIComponent(fileName);
  const collection = 'collection/' + encodeURIComponent(collectionName);
  assert.equal((await A.call('subs', { name: subName, displayName: '演练来源', source: 'local', content: payload })).status, 201);
  assert.equal((await A.call('collections', { name: collectionName, subscriptions: [subName] })).status, 201);
  assert.deepEqual(JSON.parse((await A.call(collection)).text).data.subscriptions, [subName]);
  assert.equal((await A.call('files', { name: fileName, displayName: '显示名称一', remark: '仅供演练', source: 'local', content: 'test' })).status, 201);
  assert.equal((await A.call(file)).text, 'test');
  assert.equal((await A.call('artifacts', { name: 'proof-metadata-only', source: fileName, type: 'file',
    platform: 'ClashMeta', sync: false, upload: false })).status, 201);
  assert.equal((await A.call(file, { displayName: '显示名称二' }, 'PATCH')).status, 200);
  assert.equal((await A.call(file)).text, 'test');
  assert.equal(JSON.parse((await A.call('artifacts')).text).data[0].source, fileName);
  const namedBackup = JSON.parse((await A.call('storage')).text);
  assert.equal(namedBackup.files.find(record => record.name === fileName).displayName, '显示名称二');
  console.log('PASS native Unicode names, script-facing references, unchanged URL on display edit, inactive sync binding and backup');
} finally {
  if (browser) await browser.close();
  await Promise.all([...children].map(async child => {
    const exit = once(child, 'exit');
    child.stdin.end();
    await exit;
  }));
  await rm(work, { recursive: true, force: true });
}
