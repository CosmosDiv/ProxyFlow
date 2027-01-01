import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  classifyEngineOperator,
  extractRemoteScriptPath,
  inspectCollectionEngineOperators,
  inspectEngineLinkPinning,
} from '../src/engine-operator.mjs';
import {
  buildPinnedReleaseUrl,
  buildReleaseManifest,
  discoverWorkspace,
  planFreshInstall,
  planWorkspaceUpgrade,
  sha256Hex,
  trimmedSha256Hex,
  verifyReleaseBundle,
} from '../src/release.mjs';
import { generate } from '../src/substore.mjs';
import { newSecretsKey, serializeSecretsFile } from '../src/iplens/secrets.mjs';
import {
  createSubStoreClient,
  executeInstall,
  executeRollback,
  executeUpgrade,
  executeVerify,
  loadReleaseBundle,
} from '../scripts/deploy-substore.mjs';

function makeSyntheticBundle(version = '0.5.0-test.1') {
  const marker = `// Proxy Workflow ${version} file bundle\n`;
  const policyJs = `${marker}globalThis.__testVer = ${JSON.stringify(version)};\n`;
  const coreDigest = trimmedSha256Hex(policyJs);
  const entryJs = `// entry for ${version}\nif (!parts[0].startsWith(${JSON.stringify(marker)})) throw new Error('E_BUNDLE_VERSION');\nif (digest !== ${JSON.stringify(coreDigest)}) throw new Error('E_BUNDLE_DIGEST');\n`;
  const editorHtml = `<!doctype html><html><body><script id="online-config">null</script><p>v${version}</p></body></html>\n`;
  const htmlDigest = trimmedSha256Hex(editorHtml);
  const hostEditorJs = `// host ${version}\nconst EXPECTED = ${JSON.stringify(htmlDigest)};\n`;
  const files = {
    'policy.js': policyJs,
    'entry.js': entryJs,
    'editor.html': editorHtml,
    'host-editor.js': hostEditorJs,
    'proxyflow-pipeline.js': `// ProxyFlow Unified Pipeline v${version}\n// proxyflow-secrets-aes-gcm-v1\nasync function operator(p){return p;}\n`,
    'iplens.js': `// ProxyFlow IPLens v2.3.8 (build ${version})\n// proxyflow-secrets-aes-gcm-v1\nasync function operator(p){return p;}\n`,
    'nodeform.js': `// ProxyFlow NodeForm v2.2.0 (build ${version})\nasync function operator(p){return p;}\n`,
    'THIRD-PARTY-NOTICES.txt': `Notices ${version}\n`,
  };
  const manifest = buildReleaseManifest({
    version,
    nodeformVersion: '2.2.0',
    iplensVersion: '2.3.8',
    files,
  });
  return { manifest, files };
}

test('engine operator classification supports local script & remote link formats with accurate pinning checks', () => {
  const localPipeline = {
    type: 'Script Operator',
    args: { mode: 'script', content: '// ProxyFlow Unified Pipeline v0.5.0-beta.4\nasync function operator(p){return p;}' },
  };
  assert.deepEqual(classifyEngineOperator(localPipeline), {
    matched: true, mode: 'script', kind: 'pipeline', supportsSecrets: true, pinned: true,
  });

  const localNodeForm = {
    type: 'Script Operator',
    args: { mode: 'script', content: '// ProxyFlow NodeForm v2.2.0' },
  };
  assert.deepEqual(classifyEngineOperator(localNodeForm), {
    matched: true, mode: 'script', kind: 'nodeform', supportsSecrets: false, pinned: true,
  });

  const cases = [
    ['https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0/proxyflow-pipeline.js', 'pipeline', true, true],
    ['https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0-beta.4/iplens.js#noCache', 'iplens', true, true],
    ['https://cdn.jsdelivr.net/gh/acme/Proxy-Workflow@v0.5.0/dist/nodeform.js?x=1#cacheKey=nf', 'nodeform', false, true],
    ['https://raw.githubusercontent.com/acme/Proxy-Workflow/refs/tags/v0.5.0/dist/proxyflow-pipeline.js', 'pipeline', true, true],
    ['https://raw.githubusercontent.com/acme/Proxy-Workflow/0123456789abcdef0123456789abcdef01234567/dist/proxyflow-pipeline.js', 'pipeline', true, true],
    ['https://mirror.example.invalid/https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0/proxyflow-pipeline.js#cacheKey=pf', 'pipeline', true, true],
    ['https://raw.githubusercontent.com/acme/Proxy-Workflow/main/dist/proxyflow-pipeline.js', 'pipeline', true, false],
    ['https://raw.githubusercontent.com/acme/Proxy-Workflow/refs/heads/main/dist/iplens.js', 'iplens', true, false],
    ['https://cdn.jsdelivr.net/gh/acme/Proxy-Workflow@main/dist/proxyflow-pipeline.js', 'pipeline', true, false],
    ['https://github.com/acme/Proxy-Workflow/releases/latest/download/proxyflow-pipeline.js', 'pipeline', true, false],
    ['https://cdn.example.invalid/custom/proxyflow-pipeline.js', 'pipeline', true, null],
  ];
  for (const [url, expectedKind, expectedSecrets, expectedPinned] of cases) {
    const res = classifyEngineOperator({ type: 'Script Operator', args: { mode: 'link', content: url } });
    assert.equal(res.matched, true, url);
    assert.equal(res.mode, 'link', url);
    assert.equal(res.kind, expectedKind, url);
    assert.equal(res.supportsSecrets, expectedSecrets, url);
    assert.equal(res.pinned, expectedPinned, url);
    assert.equal(inspectEngineLinkPinning(url), expectedPinned, url);
  }

  // Fallback match for custom-renamed URL when bound to activePolicyFile
  const customRenamed = {
    type: 'Script Operator',
    args: {
      mode: 'link',
      content: 'https://cdn.example.invalid/my-custom-engine.js',
      arguments: { policyFile: 'My-Policy' },
    },
  };
  assert.equal(classifyEngineOperator(customRenamed).matched, false);
  assert.equal(classifyEngineOperator(customRenamed, { activePolicyFile: 'My-Policy' }).matched, true);

  // Unrelated remote script must never match
  assert.equal(classifyEngineOperator({
    type: 'Script Operator',
    args: { mode: 'link', content: 'https://example.invalid/other-script.js', arguments: { foo: 'bar' } },
  }, { activePolicyFile: 'My-Policy' }).matched, false);

  // Disabled operator ignored
  assert.equal(classifyEngineOperator({ ...localPipeline, disabled: true }).matched, false);

  // Invalid / non-http protocols rejected
  assert.equal(extractRemoteScriptPath('file:///etc/passwd/proxyflow-pipeline.js'), '');
  assert.equal(extractRemoteScriptPath('javascript:alert(1)'), '');

  const summary = inspectCollectionEngineOperators([
    localPipeline,
    { type: 'Script Operator', args: { mode: 'link', content: 'https://raw.githubusercontent.com/acme/Proxy-Workflow/main/dist/iplens.js' } },
  ]);
  assert.equal(summary.engineMode, 'mixed');
  assert.equal(summary.engineLinkPinned, false);
});

test('src/editor/host.js maintains full parity with src/engine-operator.mjs across link & script modes', async () => {
  const html = '<script id="online-config">null</script>';
  const hostSrc = (await readFile(new URL('../src/editor/host.js', import.meta.url), 'utf8'))
    .replace('__EDITOR_DIGEST__', trimmedSha256Hex(html));

  const scenarios = [
    [],
    [{ type: 'Script Operator', args: { mode: 'script', content: '// ProxyFlow Unified Pipeline v0.5.0', arguments: { policyFile: 'pol' } } }],
    [{ type: 'Script Operator', args: { mode: 'link', content: 'https://github.com/acme/repo/releases/download/v0.5.0/proxyflow-pipeline.js', arguments: { policyFile: 'pol' } } }],
    [{ type: 'Script Operator', args: { mode: 'link', content: 'https://raw.githubusercontent.com/acme/repo/main/dist/proxyflow-pipeline.js', arguments: { policyFile: 'pol' } } }],
    [{ type: 'Script Operator', args: { mode: 'link', content: 'https://cdn.example.invalid/custom.js', arguments: { policyFile: 'pol' } } }],
    [{ type: 'Script Operator', args: { mode: 'link', content: 'https://cdn.example.invalid/unrelated.js', arguments: {} } }],
  ];

  for (const ops of scenarios) {
    const expected = inspectCollectionEngineOperators(ops, { activePolicyFile: 'pol' });
    const records = {
      files: [{ name: 'out', process: [{ args: { arguments: { collection: 'col', policyFile: 'pol' } } }] }],
      collections: [{ name: 'col', process: ops }],
    };
    const ctx = {
      process,
      $file: { name: 'wb' },
      $content: html,
      $arguments: { outputFile: 'out', snapshotFile: 'snap' },
      $substore: { read: k => records[k] },
      $options: { _req: { method: 'GET', path: '/api/file/wb', params: { name: 'wb' }, query: { pwEngine: 'binding' } } },
    };
    runInNewContext(hostSrc, ctx);
    const out = JSON.parse(ctx.$content);
    assert.equal(out.hasEngineOperator, expected.ops.length > 0);
    assert.equal(out.engineMode, expected.engineMode);
    assert.equal(out.engineLinkPinned, expected.engineLinkPinned);
  }
});

test('substore.mjs test-bark reads sealed Bark secrets bound on a mode:link remote engine operator', async () => {
  const key = newSecretsKey();
  const sealed = await serializeSecretsFile({}, key, {
    bark: { url: 'https://bark.example.invalid/LINK_MODE_KEY', mode: 'alerts' },
  });
  const storeRecords = {
    collections: [{
      name: 'ColLink',
      process: [{
        type: 'Script Operator',
        args: {
          mode: 'link',
          content: 'https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0/proxyflow-pipeline.js',
          arguments: { policyFile: 'Pol', secretsFile: 'Sec', secretsKey: key },
        },
      }],
    }],
    files: [{ name: 'Sec', content: sealed }],
  };
  let posted = null;
  const raw = await generate({
    args: { profileId: 'link-test', templateFile: 'Tpl', policyFile: 'Pol', collection: 'ColLink', mode: 'test-bark' },
    fileName: 'Out',
    produceArtifact: async () => '',
    store: { read: k => storeRecords[k] },
    notifyFetch: async (url, init) => {
      posted = { url, body: JSON.parse(init.body) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 200, message: 'success' }) };
    },
  });
  const res = JSON.parse(raw);
  assert.equal(res.ok, true);
  assert.equal(res.host, 'bark.example.invalid');
  assert.equal(posted.url, 'https://bark.example.invalid/LINK_MODE_KEY');
});

test('release manifest is 100% deterministic and verifyReleaseBundle fails closed on tampering or pairing skew', () => {
  const a = makeSyntheticBundle('0.5.0-test.1');
  const b = makeSyntheticBundle('0.5.0-test.1');
  assert.equal(JSON.stringify(a.manifest), JSON.stringify(b.manifest), 'manifest must be byte-for-byte deterministic');
  assert.equal(verifyReleaseBundle(a.manifest, a.files).ok, true);

  // Tampered artifact byte
  const tampered = { ...a.files, 'proxyflow-pipeline.js': a.files['proxyflow-pipeline.js'] + '// evil\n' };
  const checkTampered = verifyReleaseBundle(a.manifest, tampered);
  assert.equal(checkTampered.ok, false);
  assert.match(checkTampered.errors.join('\n'), /sha256 mismatch/);

  // Cross-file pairing mismatch (host-editor.js from v1 + editor.html from v2, even with forged manifest!)
  const v2 = makeSyntheticBundle('0.5.0-test.2');
  const mixedFiles = { ...v2.files, 'host-editor.js': a.files['host-editor.js'] };
  const forgedManifest = buildReleaseManifest({ version: '0.5.0-test.2', nodeformVersion: '2.2.0', iplensVersion: '2.3.8', files: mixedFiles });
  const checkMixed = verifyReleaseBundle(forgedManifest, mixedFiles);
  assert.equal(checkMixed.ok, false);
  assert.match(checkMixed.errors.join('\n'), /host-editor\.js does not embed editor\.html digest/);

  // buildPinnedReleaseUrl validation & mirror support
  assert.equal(
    buildPinnedReleaseUrl({ repo: 'acme/Proxy-Workflow', tag: 'v0.5.0', file: 'proxyflow-pipeline.js' }),
    'https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0/proxyflow-pipeline.js',
  );
  assert.equal(
    buildPinnedReleaseUrl({ repo: 'acme/Proxy-Workflow', tag: 'v0.5.0', file: 'proxyflow-pipeline.js', mirror: 'https://mirror.example.invalid' }),
    'https://mirror.example.invalid/https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0/proxyflow-pipeline.js',
  );
  assert.throws(() => buildPinnedReleaseUrl({ repo: '../bad', tag: 'v0.5.0', file: 'a.js' }), /E_INVALID_REPO/);
  assert.throws(() => buildPinnedReleaseUrl({ repo: 'a/b', tag: 'v0.5.0', file: '../x.js' }), /E_INVALID_ARTIFACT_NAME/);
});

test('deploy-substore end-to-end: install, verify, GitHub Release upgrade, auto-rollback on write failure, and explicit rollback', async () => {
  const work = await mkdtemp(join(tmpdir(), 'pw-deploy-test-'));
  const backupDir = join(work, 'backups');
  const distV1 = join(work, 'dist-v1');
  const distV2 = join(work, 'dist-v2');
  await rm(distV1, { recursive: true, force: true });

  const v1 = makeSyntheticBundle('0.5.0-test.1');
  const v2 = makeSyntheticBundle('0.5.0-test.2');

  const writeDist = async (dir, bundle) => {
    const { mkdir } = await import('node:fs/promises');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'release-manifest.json'), JSON.stringify(bundle.manifest, null, 2));
    for (const [k, v] of Object.entries(bundle.files)) await writeFile(join(dir, k), v);
  };
  await writeDist(distV1, v1);
  await writeDist(distV2, v2);

  // In-memory mock Sub-Store backend + mock GitHub Release server
  const filesStore = new Map();
  const colsStore = new Map();
  let failPatchOnTarget = '';

  const substoreServer = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const path = u.pathname;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const body = bodyText ? JSON.parse(bodyText) : null;

    if (req.method === 'GET' && path === '/secret-path/api/files') {
      // Match real Sub-Store 2.44.x behavior: `/api/files` returns summaries without `content`;
      // callers must fetch full file content via `/api/wholeFile/:name`.
      const summaries = [...filesStore.values()].map(({ content: _omitted, ...rest }) => rest);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: summaries }));
    }
    if (req.method === 'GET' && path === '/secret-path/api/collections') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: [...colsStore.values()] }));
    }
    if (req.method === 'POST' && path === '/secret-path/api/files') {
      filesStore.set(body.name, structuredClone(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: body }));
    }
    if (req.method === 'POST' && path === '/secret-path/api/collections') {
      colsStore.set(body.name, structuredClone(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: body }));
    }
    if (req.method === 'GET' && path.startsWith('/secret-path/api/wholeFile/')) {
      const name = decodeURIComponent(path.slice('/secret-path/api/wholeFile/'.length));
      const rec = filesStore.get(name);
      if (!rec) { res.writeHead(404); return res.end('{}'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: rec }));
    }
    if (req.method === 'GET' && path.startsWith('/secret-path/api/collection/')) {
      const name = decodeURIComponent(path.slice('/secret-path/api/collection/'.length));
      const rec = colsStore.get(name);
      if (!rec) { res.writeHead(404); return res.end('{}'); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: rec }));
    }
    if (req.method === 'PATCH' && path.startsWith('/secret-path/api/file/')) {
      const name = decodeURIComponent(path.slice('/secret-path/api/file/'.length));
      if (failPatchOnTarget && name === failPatchOnTarget) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { code: 'SIMULATED_WRITE_FAIL' } }));
      }
      const prev = filesStore.get(name);
      if (!prev) { res.writeHead(404); return res.end('{}'); }
      const merged = { ...prev, ...body };
      filesStore.set(name, structuredClone(merged));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: merged }));
    }
    if (req.method === 'PATCH' && path.startsWith('/secret-path/api/collection/')) {
      const name = decodeURIComponent(path.slice('/secret-path/api/collection/'.length));
      const prev = colsStore.get(name);
      if (!prev) { res.writeHead(404); return res.end('{}'); }
      const merged = { ...prev, ...body };
      colsStore.set(name, structuredClone(merged));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ status: 'success', data: merged }));
    }
    if (req.method === 'GET' && path.startsWith('/secret-path/api/file/')) {
      const name = decodeURIComponent(path.slice('/secret-path/api/file/'.length));
      const rec = filesStore.get(name);
      if (!rec) { res.writeHead(404); return res.end('not found'); }
      if (name.endsWith('-Workbench')) {
        const htmlDigest = trimmedSha256Hex(rec.content);
        if (!rec.process?.[0]?.args?.content?.includes(htmlDigest)) {
          res.writeHead(500);
          return res.end('E_EDITOR_HOST_CONTENT');
        }
        if (u.searchParams.get('pwEngine') === 'binding') {
          const outRec = filesStore.get(rec.process[0].args.arguments.outputFile);
          const colName = outRec.process[0].args.arguments.collection;
          const colRec = colsStore.get(colName);
          const summary = inspectCollectionEngineOperators(colRec?.process ?? [], {
            activePolicyFile: outRec.process[0].args.arguments.policyFile,
          });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            collection: colName,
            hasEngineOperator: summary.ops.length > 0,
            engineMode: summary.engineMode,
            engineLinkPinned: summary.engineLinkPinned,
          }));
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(rec.content);
      }
      if (name.endsWith('-Snapshot')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ code: 'E_NO_SNAPSHOT' }));
      }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(rec.content);
    }
    res.writeHead(404);
    res.end('not found');
  });

  // Mock GitHub Releases API + asset server
  let githubAuthSeen = '';
  const githubServer = createServer((req, res) => {
    githubAuthSeen = req.headers.authorization || '';
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/repos/acme/Proxy-Workflow/releases/latest') {
      const base = `http://127.0.0.1:${githubServer.address().port}`;
      const assets = [
        { name: 'release-manifest.json', url: `${base}/assets/release-manifest.json` },
        ...Object.keys(v2.files).map(name => ({ name, url: `${base}/assets/${name}` })),
      ];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ tag_name: 'v0.5.0-test.2', assets }));
    }
    if (u.pathname.startsWith('/assets/')) {
      const name = decodeURIComponent(u.pathname.slice('/assets/'.length));
      if (name === 'release-manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        return res.end(JSON.stringify(v2.manifest));
      }
      if (Object.hasOwn(v2.files, name)) {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        return res.end(v2.files[name]);
      }
    }
    res.writeHead(404);
    res.end('not found');
  });

  await Promise.all([
    new Promise(r => substoreServer.listen(0, '127.0.0.1', r)),
    new Promise(r => githubServer.listen(0, '127.0.0.1', r)),
  ]);

  try {
    const baseUrl = `http://127.0.0.1:${substoreServer.address().port}/secret-path`;
    const ghApiBase = `http://127.0.0.1:${githubServer.address().port}`;
    const client = createSubStoreClient({ baseUrl });

    // 1. Fresh install v1 from local dist
    const bundleV1 = await loadReleaseBundle({ fromDist: distV1 });
    const installRes = await executeInstall({
      client,
      bundle: bundleV1,
      prefix: 'Demo',
      profileId: 'demo-prof',
      collectionName: 'Demo-Col',
      engineMode: 'script',
      engineScript: 'pipeline',
    });
    assert.equal(installRes.ok, true);
    assert.match(filesStore.get('Demo-Template').content, /MATCH,漏网之鱼/);
    assert.equal(JSON.parse(filesStore.get('Demo-Policy').content).profileId, 'demo-prof');
    assert.equal(installRes.probes.workbenchHttp, 200);
    assert.equal(installRes.probes.binding.hasEngineOperator, true);
    assert.equal(installRes.probes.binding.engineMode, 'script');

    // Add a protected Secrets file & bind it to the collection operator to verify preservation across upgrade
    const secretContent = JSON.stringify({ format: 'proxyflow-secrets-aes-gcm-v1', nonce: 'AA==', payload: 'BB==' });
    filesStore.set('Demo-Secrets', { name: 'Demo-Secrets', source: 'local', content: secretContent, process: [] });
    const colBefore = colsStore.get('Demo-Col');
    colBefore.process[1].args.arguments.secretsFile = 'Demo-Secrets';
    colBefore.process[1].args.arguments.secretsKey = 'TEST_KEY_32B';
    const policyShaBefore = sha256Hex(filesStore.get('Demo-Policy').content);
    const tplShaBefore = sha256Hex(filesStore.get('Demo-Template').content);
    const secShaBefore = sha256Hex(filesStore.get('Demo-Secrets').content);

    // Collision guard refuses re-installing over existing prefix
    await assert.rejects(() => executeInstall({
      client, bundle: bundleV1, prefix: 'Demo', profileId: 'demo-prof', collectionName: 'Demo-Col',
    }), /E_INSTALL_FILE_EXISTS/);

    // 2. Verify against v1 (up to date) and against mock GitHub Release v2 (outdated)
    const verifyV1 = await executeVerify({ client, bundle: bundleV1, workbenchFile: 'Demo-Workbench' });
    assert.equal(verifyV1.ok, true);
    assert.equal(verifyV1.comparison.upToDate, true);

    const bundleV2FromGitHub = await loadReleaseBundle({
      repo: 'acme/Proxy-Workflow',
      version: 'latest',
      githubToken: 'ghp_FAKE_TOKEN_FOR_TEST',
      githubApiBase: ghApiBase,
    });
    assert.equal(bundleV2FromGitHub.tag, 'v0.5.0-test.2');
    assert.equal(githubAuthSeen, 'Bearer ghp_FAKE_TOKEN_FOR_TEST');

    const verifyDiff = await executeVerify({ client, bundle: bundleV2FromGitHub, workbenchFile: 'Demo-Workbench' });
    assert.equal(verifyDiff.comparison.upToDate, false);
    assert.ok(verifyDiff.comparison.outdatedArtifacts.includes('policy.js'));

    const extra = structuredClone(filesStore.get('Demo-Output'));
    extra.name = 'Demo-Nodes';
    extra.process[0].args.arguments.mode = 'provider';
    delete extra.process[0].args.arguments.snapshotFile;
    filesStore.set(extra.name, extra);
    const overlay = { ...structuredClone(extra), name: 'Demo-Inline', content: 'mixed-port: 7890' };
    Object.assign(overlay.process[0].args.arguments, { mode: 'generate', inlineOverlay: true });
    filesStore.set(overlay.name, overlay);
    const external = { ...structuredClone(extra), name: 'Demo-External' };
    Object.assign(external.process[0].args.arguments, { mode: 'generate', overlayFile: 'Platform' });
    filesStore.set(external.name, external);
    filesStore.set('Platform', { name: 'Platform', source: 'local', content: 'port: 7891', process: [] });
    const companions = [extra, overlay, external];
    const assertCompanions = version => {
      for (const file of companions) assert.equal(filesStore.get(file.name).process[0].args.content, version.files['entry.js']);
      assert.equal(filesStore.get(overlay.name).content, 'mixed-port: 7890');
      assert.equal(filesStore.get('Platform').content, 'port: 7891');
    };

    // 3. Dry-run upgrade makes zero mutations
    const dryRes = await executeUpgrade({
      client, bundle: bundleV2FromGitHub, workbenchFile: 'Demo-Workbench', dryRun: true, backupDir,
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(sha256Hex(filesStore.get('Demo-Core').content), sha256Hex(v1.files['policy.js']));

    // 4. Simulate mid-flight write failure on Workbench PATCH -> must AUTO-ROLLBACK Core/Output/Snapshot to v1!
    failPatchOnTarget = 'Demo-Workbench';
    await assert.rejects(() => executeUpgrade({
      client, bundle: bundleV2FromGitHub, workbenchFile: 'Demo-Workbench', backupDir,
    }), /E_UPGRADE_WRITE_FAILED.*auto-rollback=OK/);
    failPatchOnTarget = '';
    assert.equal(sha256Hex(filesStore.get('Demo-Core').content), sha256Hex(v1.files['policy.js']), 'Core must be auto-rolled back to v1');
    assert.equal(sha256Hex(filesStore.get('Demo-Output').process[0].args.content), sha256Hex(v1.files['entry.js']), 'Output entry must be auto-rolled back to v1');

    // 5. Real upgrade to v2 switching engine operator to pinned GitHub Release link mode (`--engine-mode link`)
    const upRes = await executeUpgrade({
      client,
      bundle: bundleV2FromGitHub,
      workbenchFile: 'Demo-Workbench',
      engineMode: 'link',
      backupDir,
    });
    assert.equal(upRes.ok, true);
    assert.equal(upRes.engine.mode, 'link');
    assert.equal(upRes.probes.workbenchHttp, 200);
    assert.equal(upRes.probes.binding.hasEngineOperator, true);
    assert.equal(upRes.probes.binding.engineMode, 'link');
    assert.equal(upRes.probes.binding.engineLinkPinned, true);
    assert.equal(
      colsStore.get('Demo-Col').process[1].args.content,
      'https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0-test.2/proxyflow-pipeline.js',
    );
    // All user arguments (secretsFile, secretsKey, policyFile) and Quick Setting Operator preserved!
    assert.equal(colsStore.get('Demo-Col').process[0].type, 'Quick Setting Operator');
    assert.equal(colsStore.get('Demo-Col').process[1].args.arguments.secretsFile, 'Demo-Secrets');
    assert.equal(colsStore.get('Demo-Col').process[1].args.arguments.secretsKey, 'TEST_KEY_32B');
    assert.equal(colsStore.get('Demo-Col').process[1].args.arguments.policyFile, 'Demo-Policy');

    // Protected files byte-for-byte untouched
    assert.equal(sha256Hex(filesStore.get('Demo-Policy').content), policyShaBefore);
    assert.equal(sha256Hex(filesStore.get('Demo-Template').content), tplShaBefore);
    assert.equal(sha256Hex(filesStore.get('Demo-Secrets').content), secShaBefore);

    // Backup file has 0600 permissions and leaks neither baseUrl nor GITHUB_TOKEN
    const bStat = await stat(upRes.backupPath);
    assert.equal(bStat.mode & 0o777, 0o600);
    const bText = await readFile(upRes.backupPath, 'utf8');
    assert.doesNotMatch(bText, /secret-path|ghp_FAKE_TOKEN_FOR_TEST/);

    assertCompanions(v2);
    const incomplete = JSON.parse(bText);
    delete incomplete.records.extraOutputs;
    const missingPath = join(backupDir, 'incomplete.json');
    await writeFile(missingPath, JSON.stringify(incomplete), { mode: 0o600 });
    await assert.rejects(executeRollback({ client, backupPath: missingPath }), /E_BACKUP_INCOMPLETE/);
    const missingMain = JSON.parse(bText);
    delete missingMain.records.snapshot;
    await writeFile(missingPath, JSON.stringify(missingMain), { mode: 0o600 });
    await assert.rejects(executeRollback({ client, backupPath: missingPath }), /E_BACKUP_INCOMPLETE/);
    assert.equal(filesStore.get('Demo-Core').content, v2.files['policy.js']);

    // 6. Explicit rollback restores v1 cleanly (script mode & v1 core/workbench)
    const newFile = { ...structuredClone(filesStore.get('Demo-Inline')), name: 'Demo-New', content: 'mixed-port: 8971' };
    filesStore.set(newFile.name, newFile);
    companions.push(newFile);
    const newOp = { id: 'user-later', type: 'Regex Filter', args: { regex: ['JP'] } };
    colsStore.get('Demo-Col').process.push(newOp);
    colsStore.get('Demo-Col').process[1].args.arguments.secretsKey = 'CHANGED_TEST_KEY';
    const existing = filesStore.get('Demo-Nodes').process[0];
    const originalId = existing.id;
    existing.id = 'replacement';
    await assert.rejects(executeRollback({ client, backupPath: upRes.backupPath }), /Demo-Nodes/);
    assert.equal(filesStore.get('Demo-Core').content, v2.files['policy.js']);
    existing.id = originalId;
    const rbRes = await executeRollback({ client, backupPath: upRes.backupPath });
    assert.deepEqual(colsStore.get('Demo-Col').process.at(-1), newOp);
    assert.equal(colsStore.get('Demo-Col').process[1].args.arguments.secretsKey, 'CHANGED_TEST_KEY');
    assert.equal(filesStore.get(newFile.name).content, 'mixed-port: 8971');
    assert.equal(rbRes.ok, true);
    assertCompanions(v1);
    let written = false;
    const faulty = {
      ...client,
      async patchFile(name, body) {
        await client.patchFile(name, body);
        if (name === 'Demo-Core' && body.content === v2.files['policy.js']) written = true;
      },
      async getWholeFile(name) {
        if (written && name === 'Demo-Core') {
          written = false;
          return { content: 'inconsistent read' };
        }
        return client.getWholeFile(name);
      },
    };
    await assert.rejects(executeUpgrade({
      client: faulty, bundle: bundleV2FromGitHub, workbenchFile: 'Demo-Workbench', backupDir,
    }), /E_READBACK_MISMATCH.*auto-rollback=OK/);
    assertCompanions(v1);
    assert.equal(sha256Hex(filesStore.get('Demo-Core').content), sha256Hex(v1.files['policy.js']));
    assert.equal(colsStore.get('Demo-Col').process[1].args.mode, 'script');
    assert.equal(rbRes.probes.binding.engineMode, 'script');
    assert.equal(sha256Hex(filesStore.get('Demo-Policy').content), policyShaBefore);
  } finally {
    substoreServer.close();
    githubServer.close();
    await rm(work, { recursive: true, force: true });
  }
});

test('discoverWorkspace & planWorkspaceUpgrade keep custom non-prefixed file names intact', () => {
  const v1 = makeSyntheticBundle('0.5.0-test.1');
  const v2 = makeSyntheticBundle('0.5.0-test.2');
  const files = [
    { name: 'MyCore', content: v1.files['policy.js'], process: [] },
    { name: 'MyPol', content: '{}', process: [] },
    { name: 'MyTpl', content: 'mode: rule', process: [] },
    {
      name: 'MyOut', content: 'generate',
      process: [{
        type: 'Script Operator',
        args: { mode: 'script', content: v1.files['entry.js'], arguments: { profileId: 'p1', collection: 'MyCol', bundleFile: 'MyCore', policyFile: 'MyPol', templateFile: 'MyTpl', snapshotFile: 'MySnap' } },
      }],
    },
    {
      name: 'MySnap', content: 'snapshot',
      process: [{
        type: 'Script Operator',
        args: { mode: 'script', content: v1.files['entry.js'], arguments: { profileId: 'p1', mode: 'snapshot', outputFile: 'MyOut', bundleFile: 'MyCore' } },
      }],
    },
    {
      name: 'MyWB', content: v1.files['editor.html'],
      process: [{
        type: 'Script Operator',
        args: { mode: 'script', content: v1.files['host-editor.js'], arguments: { outputFile: 'MyOut', snapshotFile: 'MySnap' } },
      }],
    },
  ];
  const collections = [{
    name: 'MyCol',
    subscriptions: ['Sub1'],
    process: [{ type: 'Script Operator', args: { mode: 'script', content: v1.files['proxyflow-pipeline.js'], arguments: { policyFile: 'MyPol' } } }],
  }];
  const ws = discoverWorkspace({ files, collections, workbenchFile: 'MyWB' });
  assert.equal(ws.core.name, 'MyCore');
  assert.equal(ws.output.name, 'MyOut');
  assert.equal(ws.snapshot.name, 'MySnap');
  assert.equal(ws.collection.name, 'MyCol');

  const plan = planWorkspaceUpgrade({ workspace: ws, files: v2.files });
  const colStep = plan.steps.find(s => s.kind === 'collection');
  // Quick Setting Operator is automatically prepended at index 0
  assert.equal(colStep.payload.process[0].type, 'Quick Setting Operator');
  assert.equal(colStep.payload.process[1].args.arguments.policyFile, 'MyPol');
});

test('NodeForm showSource + sourcePosition + sourceStyle + per-subscription sourceAliases work seamlessly', async () => {
  const { runNodeForm } = await import('../src/nodeform/engine.mjs');
  const sample = [
    { name: '🇺🇸 US Los Angeles 01', type: 'vless', server: '198.51.100.1', port: 443, _subName: '前置-DMIT-LAX-三网 CN2 GIA' },
    { name: '🇭🇰 HK IEPL 02', type: 'vless', server: '198.51.100.2', port: 443, _subName: 'CloudSub' },
    { name: '🇯🇵 JP Tokyo 03', type: 'vless', server: '198.51.100.3', port: 443, _subName: 'HiddenSub' },
  ];

  // Default: showSource=false keeps existing behavior unchanged
  const offRes = await runNodeForm(sample, { args: { preset: 'modern', showSource: false } });
  assert.doesNotMatch(offRes.proxies[0].name, /DMIT/);

  // Enabled suffix + brackets + custom short alias + "-" hide rule
  const suffixRes = await runNodeForm(sample, {
    args: {
      preset: 'modern',
      showSource: true,
      sourcePosition: 'suffix',
      sourceStyle: 'brackets',
      sourceAliases: {
        '前置-DMIT-LAX-三网 CN2 GIA': 'DMIT',
        HiddenSub: '-',
      },
    },
  });
  assert.match(suffixRes.proxies[0].name, /\[DMIT\]$/);
  assert.match(suffixRes.proxies[1].name, /\[CloudSub\]$/);
  assert.doesNotMatch(suffixRes.proxies[2].name, /HiddenSub|\[-\]/);

  // Prefix keeps leading gradeDot aligned on the far left
  const prefixRes = await runNodeForm([
    { ...sample[0], _pw: { schemaVersion: 1, provider: 'iplens', simulated: false, status: 'ok', accepted: true, path: 'direct', pathId: 'a'.repeat(64), checkedAt: '2026-12-22T00:00:00Z', expiresAt: '2026-12-30T00:00:00Z', attributes: { country: 'US', grade: 'clean' } } },
  ], {
    now: Date.parse('2026-12-23T00:00:00Z'),
    args: {
      preset: 'modern',
      gradeDot: true,
      showSource: true,
      sourcePosition: 'prefix',
      sourceStyle: 'at',
      sourceAliases: { '前置-DMIT-LAX-三网 CN2 GIA': 'DMIT' },
    },
  });
  assert.ok(prefixRes.proxies[0].name.startsWith('🟢@DMIT '), `expected 🟢@DMIT prefix, got: ${prefixRes.proxies[0].name}`);
});

test('Plan B in-workbench upgrade: checkForWorkbenchUpgrade, fetchVerifiedWorkbenchUpgrade, tamper rejection, and rollback backup', async () => {
  const v1 = makeSyntheticBundle('0.5.0-test.1');
  const v2 = makeSyntheticBundle('0.5.0-test.2');

  const backing = new Map();
  backing.set('files', [
    { name: 'Core', content: v1.files['policy.js'], process: [] },
    { name: 'Out', content: 'generate', process: [{ type: 'Script Operator', args: { mode: 'script', content: v1.files['entry.js'], arguments: { profileId: 'p1', bundleFile: 'Core', snapshotFile: 'Snap', collection: 'Col', policyFile: 'Pol', templateFile: 'Tpl' } } }] },
    { name: 'Snap', content: 'snapshot', process: [{ type: 'Script Operator', args: { mode: 'script', content: v1.files['entry.js'], arguments: { profileId: 'p1', mode: 'snapshot', outputFile: 'Out', bundleFile: 'Core' } } }] },
    { name: 'WB', content: v1.files['editor.html'], process: [{ type: 'Script Operator', args: { mode: 'script', content: v1.files['host-editor.js'], arguments: { outputFile: 'Out', snapshotFile: 'Snap' } } }] },
  ]);
  backing.set('collections', [
    { name: 'Col', process: [{ type: 'Script Operator', args: { mode: 'script', content: v1.files['proxyflow-pipeline.js'], arguments: { policyFile: 'Pol' } } }] },
  ]);
  const store = {
    read: k => backing.get(k),
    write: (v, k) => { backing.set(k, structuredClone(v)); return true; },
  };

  let tamperPolicy = false;
  const mockFetch = async url => {
    const s = String(url);
    if (s.endsWith('/repos/acme/Proxy-Workflow/releases/latest')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ tag_name: 'v0.5.0-test.2', name: 'ProxyFlow v0.5.0-test.2', body: 'Bug fixes & UI polish', published_at: '2026-12-23T08:00:00Z' }) };
    }
    if (s.endsWith('/release-manifest.json')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(v2.manifest) };
    }
    for (const [name, content] of Object.entries(v2.files)) {
      if (s.endsWith(`/${name}`)) {
        return { ok: true, status: 200, text: async () => (tamperPolicy && name === 'policy.js' ? content + '// tampered' : content) };
      }
    }
    return { ok: false, status: 404, text: async () => 'not found' };
  };

  // 1. upgrade-status reports no rollback backup yet
  const st0 = JSON.parse(await generate({
    args: { profileId: 'p1', mode: 'upgrade-status', collection: 'Col', templateFile: 'Tpl', policyFile: 'Pol' },
    fileName: 'Out', produceArtifact: async () => '', store,
  }));
  assert.equal(st0.ok, true);
  assert.equal(st0.rollback.available, false);

  // 2. upgrade-check detects v2 update & release notes
  const chk = JSON.parse(await generate({
    args: { profileId: 'p1', mode: 'upgrade-check', upgradeRepo: 'acme/Proxy-Workflow', bundleFile: 'Core', snapshotFile: 'Snap', collection: 'Col', templateFile: 'Tpl', policyFile: 'Pol' },
    fileName: 'Out', produceArtifact: async () => '', store, upgradeFetch: mockFetch,
  }));
  assert.equal(chk.ok, true);
  assert.equal(chk.hasUpdate, true);
  assert.equal(chk.latestTag, 'v0.5.0-test.2');
  assert.match(chk.notes, /Bug fixes/);

  // 3. Tampered asset fails closed with zero backup written
  tamperPolicy = true;
  const badFetch = JSON.parse(await generate({
    args: { profileId: 'p1', mode: 'upgrade-fetch', upgradeRepo: 'acme/Proxy-Workflow', upgradeTag: 'v0.5.0-test.2', bundleFile: 'Core', snapshotFile: 'Snap', collection: 'Col', templateFile: 'Tpl', policyFile: 'Pol' },
    fileName: 'Out', produceArtifact: async () => '', store, upgradeFetch: mockFetch,
  }));
  assert.equal(badFetch.ok, false);
  assert.match(badFetch.error, /校验未通过/);
  tamperPolicy = false;

  for (const write of [() => false, () => true, () => { throw new Error('unavailable'); }]) {
    const failed = JSON.parse(await generate({
      args: { profileId: 'p1', mode: 'upgrade-fetch', upgradeRepo: 'acme/ProxyFlow', upgradeTag: 'v0.5.0-test.2', bundleFile: 'Core', snapshotFile: 'Snap', collection: 'Col', templateFile: 'Tpl', policyFile: 'Pol' },
      fileName: 'Out', produceArtifact: async () => '', store: { ...store, write }, upgradeFetch: mockFetch,
    }));
    assert.equal(failed.ok, false);
    assert.match(failed.error, /备份/);
    assert.equal(failed.files, undefined);
  }

  // 4. Clean upgrade-fetch verifies SHA-256, saves rollback backup, and returns verified files
  const goodFetch = JSON.parse(await generate({
    args: { profileId: 'p1', mode: 'upgrade-fetch', upgradeRepo: 'acme/Proxy-Workflow', upgradeTag: 'v0.5.0-test.2', bundleFile: 'Core', snapshotFile: 'Snap', collection: 'Col', templateFile: 'Tpl', policyFile: 'Pol' },
    fileName: 'Out', produceArtifact: async () => '', store, upgradeFetch: mockFetch,
  }));
  assert.equal(goodFetch.ok, true);
  assert.equal(goodFetch.backupSaved, true);
  assert.equal(goodFetch.rollback.available, true);
  assert.equal(goodFetch.files['policy.js'], v2.files['policy.js']);

  // 5. upgrade-backup returns exact v1 pre-upgrade records (zero Policy/Template/Secrets!)
  const rb = JSON.parse(await generate({
    args: { profileId: 'p1', mode: 'upgrade-backup', collection: 'Col', templateFile: 'Tpl', policyFile: 'Pol' },
    fileName: 'Out', produceArtifact: async () => '', store,
  }));
  assert.equal(rb.ok, true);
  assert.equal(rb.fromVersion, '0.5.0-test.1');
  assert.equal(rb.records.core.content, v1.files['policy.js']);
  assert.equal(rb.records.workbench.content, v1.files['editor.html']);
});

test('workbench verifies backup and writes, recovers a lost PATCH reply, and checks manual rollback', async t => {
  const { nativeWorkspace } = await import('../src/editor/substore.mjs');
  const v1 = makeSyntheticBundle();
  const v2 = makeSyntheticBundle('0.5.0-test.2');
  const { names, steps } = planFreshInstall({
    prefix: 'Demo', profileId: 'demo', collectionName: 'Group', files: v1.files,
    templateContent: 'mode: rule', policyContent: '{}',
  });
  const records = Object.fromEntries(steps.map(s => [s.name, structuredClone(s.payload)]));
  const original = structuredClone(records);
  const backup = { ok: true, names: { ...names, collection: 'Group' }, records: {
    ...Object.fromEntries(Object.entries(names).map(([key, name]) => [key, original[name]])),
    collection: original.Group,
  } };
  const bundle = { ok: true, files: v2.files, names: backup.names, backupSaved: false, rollback: { available: true } };
  let mode = '', writes = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const name = url.pathname.split('/').pop();
    const action = url.searchParams.get('pwUpgrade');
    if (action) return Response.json(action === 'backup' ? backup : bundle);
    if (name === 'files') return Response.json({ data: Object.values(records).filter(f => f.source) });
    if (init.method === 'PATCH') {
      writes++;
      if (mode !== 'ignore') Object.assign(records[name], JSON.parse(init.body));
      if (mode === 'lost' && name === names.output) { mode = ''; throw new Error('lost reply'); }
      if (mode === 'conflict') records[name].content = 'external edit';
    }
    return Response.json({ data: records[name] });
  });
  const open = version => nativeWorkspace(new URL('https://example.invalid/api/file/' + names.workbench),
    { outputFile: names.output, snapshotFile: names.snapshot }, version.files['entry.js']);
  const client = open(v1);
  const { active } = await client.load();
  await assert.rejects(client.applyUpgrade(active), /备份/);
  assert.equal(writes, 0);
  bundle.backupSaved = true;
  for (const fault of ['ignore', 'lost']) {
    mode = fault;
    await assert.rejects(client.applyUpgrade(active), /已确认/);
    assert.deepEqual(records, original);
  }
  await client.applyUpgrade(active);
  assert.equal(records[names.core].content, v2.files['policy.js']);
  const upgraded = open(v2);
  const upgradedActive = (await upgraded.load()).active;
  const count = writes;
  const late = records.Late = { ...structuredClone(records[names.output]), name: 'Late' };
  const params = late.process[0].args.arguments;
  delete params.snapshotFile;
  Object.assign(params, { mode: 'generate', inlineOverlay: true, collection: 'Other' });
  await assert.rejects(upgraded.rollbackUpgrade(upgradedActive), /附属文件/);
  params.collection = 'Group';
  late.content = 'proxyflow-overlay: {convert-url-test-to-smart: true, smart-groups: [JP]}';
  await assert.rejects(upgraded.rollbackUpgrade(upgradedActive), /不支持/);
  delete records.Late;
  const engine = records.Group.process.at(-1);
  const oldId = engine.id;
  engine.id = 'replacement';
  await assert.rejects(upgraded.rollbackUpgrade(upgradedActive), /引擎标识/);
  assert.equal(writes, count, 'failed preflight must not issue a PATCH');
  engine.id = oldId;
  await upgraded.rollbackUpgrade(upgradedActive);
  assert.deepEqual(records, original);
  mode = 'conflict';
  await assert.rejects(client.applyUpgrade(active), /未能确认恢复 Demo-Core/);
  assert.equal(records[names.core].content, 'external edit');
});

test('CLI suppresses backend paths, file names and arbitrary server error bodies', async () => {
  for (const body of ['<html>private-marker</html>', JSON.stringify({ error: { code: 'private-marker', message: 'private-marker' } })]) {
    const client = createSubStoreClient({ baseUrl: 'https://example.invalid/private-marker',
      fetchFn: async () => new Response(body, { status: 502 }) });
    await assert.rejects(client.fetchRenderedFile('private-marker', 'k=private-marker'), error => {
      assert.equal(error.message, 'E_SUBSTORE_HTTP_502 (GET file)');
      return true;
    });
  }
});
