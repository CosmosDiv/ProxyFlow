/**
 * Standalone synthetic verification script for Sub-Store 2.44.46 `includeRaw: true`
 * failed-source-key presence in memory (before JSON.stringify serialization).
 *
 * Usage:
 *   PW_SUBSTORE_BUNDLE=/path/to/sub-store.bundle.js node scripts/verify-raw-keys-045d.mjs
 *
 * Uses strictly local loopback synthetic HTTP endpoints (RFC 5737 documentation IPs).
 * Makes zero external network requests and probes zero real nodes.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const bundlePath = process.env.PW_SUBSTORE_BUNDLE;
if (!bundlePath) {
  console.error('Set PW_SUBSTORE_BUNDLE=/path/to/sub-store.bundle.js before running this verification.');
  process.exit(2);
}

const work = await mkdtemp(join(tmpdir(), 'pw-045d-rawkey-'));
const dataDir = join(work, 'data');
await mkdir(dataDir, { recursive: true });

let failMode = '503';
const stub = createServer((req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (path === '/a') {
    res.writeHead(200, { 'content-type': 'text/yaml' });
    res.end('proxies:\n  - name: Synthetic-A\n    type: ss\n    server: 192.0.2.88\n    port: 10001\n    cipher: aes-128-gcm\n    password: synthetic-password\n');
    return;
  }
  if (path === '/empty-yaml') {
    res.writeHead(200, { 'content-type': 'text/yaml' });
    res.end('proxies: []\n');
    return;
  }
  if (path === '/filtered') {
    res.writeHead(200, { 'content-type': 'text/yaml' });
    res.end('proxies:\n  - name: Synthetic-Filtered\n    type: ss\n    server: 192.0.2.88\n    port: 10002\n    cipher: aes-128-gcm\n    password: synthetic-password\n');
    return;
  }
  if (path === '/b') {
    if (failMode === '503') { res.writeHead(503); res.end('synthetic 503'); return; }
    if (failMode === 'reset') { res.destroy(); return; }
    if (failMode === 'timeout') { setTimeout(() => { try { res.destroy(); } catch {} }, 3500); return; }
    if (failMode === 'empty-body') { res.writeHead(200); res.end(''); return; }
  }
  res.writeHead(404);
  res.end('404');
});
await new Promise(r => stub.listen(0, '127.0.0.1', r));
const stubBase = `http://127.0.0.1:${stub.address().port}`;

const tmpSock = createServer();
await new Promise(r => tmpSock.listen(0, '127.0.0.1', r));
const ssPort = tmpSock.address().port;
await new Promise(r => tmpSock.close(r));

const ss = spawn(process.execPath, [resolve(bundlePath)], {
  cwd: dataDir,
  env: {
    ...process.env,
    SUB_STORE_BACKEND_API_HOST: '127.0.0.1',
    SUB_STORE_BACKEND_API_PORT: String(ssPort),
    SUB_STORE_DATA_BASE_PATH: dataDir,
    SUB_STORE_FRONTEND_BACKEND_PATH: '/verify',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const apiBase = `http://127.0.0.1:${ssPort}`;
const api = async (method, path, body = null) => {
  const r = await fetch(apiBase + path, {
    method,
    headers: body !== null ? { 'content-type': 'application/json' } : {},
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, text: await r.text() };
};
for (let i = 0; i < 60; i++) {
  try { if ((await api('GET', '/api/subs')).status === 200) break; } catch {}
  await new Promise(r => setTimeout(r, 150));
}

try {
  await api('PATCH', '/api/settings', { resourceCacheTtl: 1, defaultTimeout: 1000 });
  await api('POST', '/api/subs', { name: 'sub-a', source: 'remote', url: `${stubBase}/a`, noCache: true });
  await api('POST', '/api/subs', { name: 'sub-empty-yaml', source: 'remote', url: `${stubBase}/empty-yaml`, noCache: true });
  await api('POST', '/api/subs', {
    name: 'sub-filtered-all', source: 'remote', url: `${stubBase}/filtered`, noCache: true,
    process: [{ type: 'Regex Filter', args: { regex: ['^KEEP_NOTHING$'], keep: true } }],
  });

  const modes = ['disabled', 'enabled', 'quiet', 'fallbackNotify', 'fallbackQuiet'];
  for (const m of modes) {
    await api('POST', '/api/subs', { name: `sub-b-${m}`, source: 'remote', url: `${stubBase}/b`, noCache: true, ignoreFailedRemoteSub: m });
  }
  for (const cm of modes) {
    await api('POST', '/api/collections', { name: `col-c-${cm}`, subscriptions: ['sub-a', 'sub-b-disabled'], ignoreFailedRemoteSub: cm });
    await api('POST', '/api/collections', { name: `col-s-${cm}`, subscriptions: ['sub-a', `sub-b-${cm}`], ignoreFailedRemoteSub: 'disabled' });
  }
  await api('POST', '/api/collections', { name: 'col-deleted-sub', subscriptions: ['sub-a', 'sub-does-not-exist'], ignoreFailedRemoteSub: 'disabled' });
  await api('POST', '/api/collections', { name: 'col-empty-yaml', subscriptions: ['sub-a', 'sub-empty-yaml'] });
  await api('POST', '/api/collections', { name: 'col-filtered-all', subscriptions: ['sub-a', 'sub-filtered-all'] });
  await api('POST', '/api/collections', { name: 'col-only-a', subscriptions: ['sub-a'] });

  // Inspect out.raw IN MEMORY before JSON.stringify (avoiding dropping undefined-valued keys)
  await api('POST', '/api/files', {
    name: 'raw-probe', source: 'local', content: 'p',
    process: [{
      type: 'Script Operator',
      args: {
        mode: 'script',
        content: `
          const col = $options._req.query.col;
          const targetKey = $options._req.query.key;
          const callerIgn = $options._req.query.callerIgn;
          try {
            const out = await produceArtifact({
              type: 'collection', name: col, platform: 'mihomo', produceType: 'internal',
              includeRaw: true, ...(callerIgn ? { ignoreFailedRemoteSub: callerIgn } : {}), noCache: true,
            });
            const raw = out.raw;
            const hasOwn = Object.hasOwn(raw, targetKey);
            const inKeys = Object.keys(raw).includes(targetKey);
            const val = raw[targetKey];
            const valType = val === undefined ? 'undefined'
              : Array.isArray(val) ? 'array(' + val.length + ':' + val.map(x => typeof x === 'string' ? (x.trim() ? 'nonempty(' + x.length + ')' : 'empty-str') : typeof x).join(',') + ')'
              : typeof val;
            const rawCheckFails = !Object.keys(raw).length || Object.keys(raw).some(name => {
              const parts = raw[name];
              return !Array.isArray(parts) || parts.length === 0 ||
                parts.some(part => typeof part !== 'string' || !part.trim() || /^\\s*<(?:!doctype|html)\\b/i.test(part));
            });
            $content = JSON.stringify({ ok: true, hasOwn, inKeys, valType, createSnapshotWouldBlock: rawCheckFails });
          } catch (e) {
            $content = JSON.stringify({ ok: false, threw: e?.message ?? String(e) });
          }
        `,
      },
    }],
  });

  const probe = async (col, key, callerIgn = '') =>
    JSON.parse((await api('GET', `/api/file/raw-probe?col=${encodeURIComponent(col)}&key=${encodeURIComponent(key)}${callerIgn ? '&callerIgn=' + callerIgn : ''}`)).text);

  let total = 0;
  let threw = 0;
  let blockedByRaw = 0;
  let missingKey = 0;
  let leaked = 0;

  for (const fm of ['503', 'reset', 'timeout', 'empty-body']) {
    failMode = fm;
    const checks = [
      ...modes.map(m => [`col-c-${m}`, 'sub-b-disabled', 'disabled']),
      ...modes.map(m => [`col-s-${m}`, `sub-b-${m}`, 'disabled']),
      ...['enabled', 'quiet', 'fallbackNotify', 'fallbackQuiet'].map(m => [`col-c-${m}`, 'sub-b-disabled', '']),
    ];
    for (const [col, key, ign] of checks) {
      total++;
      const r = await probe(col, key, ign);
      if (!r.ok) { threw++; continue; }
      if (!r.hasOwn || !r.inKeys) missingKey++;
      if (r.createSnapshotWouldBlock) blockedByRaw++;
      else leaked++;
    }
  }

  assert.equal(total, 56);
  assert.equal(missingKey, 0, 'failed source key disappeared from in-memory data.raw');
  assert.equal(leaked, 0, 'failed source leaked past createSnapshot raw check');

  const deletedSub = await probe('col-deleted-sub', 'sub-does-not-exist', 'disabled');
  const emptyYaml = await probe('col-empty-yaml', 'sub-empty-yaml', 'disabled');
  const filteredAll = await probe('col-filtered-all', 'sub-filtered-all', 'disabled');
  const removedSub = await probe('col-only-a', 'sub-b-disabled', 'disabled');

  assert.equal(deletedSub.ok, false);
  assert.equal(emptyYaml.ok, true);
  assert.equal(emptyYaml.hasOwn, true);
  assert.equal(emptyYaml.createSnapshotWouldBlock, false);
  assert.equal(filteredAll.ok, true);
  assert.equal(filteredAll.hasOwn, true);
  assert.equal(filteredAll.createSnapshotWouldBlock, false);
  assert.equal(removedSub.ok, true);
  assert.equal(removedSub.hasOwn, false);
  assert.equal(removedSub.createSnapshotWouldBlock, false);

  console.log(`PASS 0.4.5-D data.raw 56-case verification: total=${total} threw=${threw} blockedByRaw=${blockedByRaw} missingKey=${missingKey} leaked=${leaked}; 4 special cases verified.`);
} finally {
  ss.kill('SIGTERM');
  stub.close();
  await rm(work, { recursive: true, force: true });
}
