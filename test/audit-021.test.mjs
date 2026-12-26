import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createSnapshot } from '../src/substore.mjs';
import { renameNodes } from '../src/rename.mjs';

const front = { name: 'Entry', type: 'socks5', server: '192.0.2.11', port: 1080 };
const land = { ...front, name: 'Exit', server: '192.0.2.13', 'dialer-proxy': front.name };
const stamp = '2026-12-09T01:00:00.000Z';
const hash = utf8 => createHash('sha256').update(utf8, 'utf8').digest('hex');
const a = 'n1-' + hash('["native-sha256-v1",{"port":1080,"server":"192.0.2.11","type":"socks5"}]');
const b = 'n1-' + hash('["native-sha256-v1",{"port":1080,"server":"192.0.2.13","type":"socks5"}]');
const pathId = hash(JSON.stringify([b, a]));
const current = { schemaVersion: 1, provider: 'external-fixture', simulated: false, status: 'ok', accepted: true,
  checkedAt: '2026-12-09T00:00:00Z', expiresAt: '2026-12-09T02:00:00Z', path: 'chain', pathId,
  attributes: { country: 'JP' }, declared: { country: 'GB' }, display: { language: 'zh-CN' } };
const capture = (evidence, admission = 'quality') => createSnapshot({
  profileId: 'test-vectors', admission, capturedAt: stamp, parseProxies: text => JSON.parse(text).proxies,
  data: { result: [{ ...front, _pw: { accepted: false } }, { ...land, _pw: evidence }],
    raw: { source: [JSON.stringify({ proxies: [front, land] })] } },
});

test('private editor host renders only the matching installed HTML on its normal read route', async () => {
  const html = '<!doctype html><script type="application/json" id="online-config">null</script>';
  const source = await readFile(new URL('../src/editor/host.js', import.meta.url), 'utf8');
  const script = source.replace('__EDITOR_DIGEST__', hash(html));
  const context = (path = '/api/file/preview', body = html) => ({
    process, $file: { name: 'preview' }, $content: body, $arguments: { outputFile: 'output', snapshotFile: 'snapshot' },
    $options: { _req: { method: 'GET', path, params: { name: 'preview' }, query: {} } },
  });
  const managed = context();
  runInNewContext(script, managed);
  assert.match(managed.$content, /"outputFile":"output","snapshotFile":"snapshot"/);
  assert.equal(managed.$options._res.headers['Content-Type'], 'text/html; charset=utf-8');
  const share = context('/share/file/preview');
  const changed = context('/api/file/preview', html + '<p>Modified text</p>');
  assert.throws(() => runInNewContext(script, share), /E_EDITOR_HOST_ROUTE/);
  assert.throws(() => runInNewContext(script, changed), /E_EDITOR_HOST_CONTENT/);
  assert.equal(share.$options._res, undefined);
  assert.equal(changed.$options._res, undefined);
});

test('F3 independent fixed vectors and strict evidence matrix', async () => {
  assert.equal(a, 'n1-910e5c7c6f9d32787b67f9bfbe9fcac8d9c67bda658847028ac25c09fe8cf23b');
  assert.equal(pathId, '52f7bfffb6d9fece02eb9a92cee2a53a2528ec04f2b58744b79fcd277f465644');
  const positive = await capture(current);
  assert.deepEqual(positive.nodes.map(node => node.id), [a, b]);
  assert.equal(positive.nodes[1].detection.status, 'ok');
  assert.equal(positive.nodes[0].eligibility.accepted, false);
  for (const update of [
    { schemaVersion: undefined }, { schemaVersion: 2 }, { simulated: true }, { simulated: undefined },
    { provider: undefined }, { pathId: undefined }, { pathId: 'a'.repeat(64) }, { attributes: undefined },
    { status: 'failed' }, { status: 'unknown' }, { status: 'exempt' }, { accepted: undefined },
    { expiresAt: stamp }, { checkedAt: '2026-12-09T01:15:00Z' },
  ]) {
    await assert.rejects(capture({ ...current, ...update }), /E_QUALITY_EVIDENCE/, Object.keys(update).join(','));
  }
  const legacy = await capture({ ...current, schemaVersion: undefined, simulated: true }, 'upstream');
  assert.equal(legacy.nodes[1].detection.simulated, true);
  assert.equal(legacy.nodes[1].eligibility.accepted, true);
});

test('F4 obsolete, absent or ambiguous dialers cannot render prior measurements as current', async () => {
  const exit = { ...land, _pw: current, _subName: 'fixture' };
  const rename = nodes => renameNodes(nodes, { produce: p => p, now: Date.parse(stamp) });
  const valid = await rename([front, exit]);
  assert.equal(valid.at(-1).name, 'Exit [实测 JP]');
  assert.deepEqual(await rename(valid), valid);
  for (const entries of [[{ ...front, port: 1081 }], [], [front, { ...front, port: 1081 }]]) {
    const updated = (await rename([...entries, exit])).at(-1);
    assert.equal(updated.name, 'Exit [声明 GB]');
    assert.equal(updated._pw.display.language, 'zh-CN');
    for (const key of ['port', 'server', 'type', '_subName']) assert.equal(updated[key], exit[key]);
  }
});

test('workbench resolves only the active collection engine file and safe API count without sending secrets', async () => {
  const html = '<script id="online-config">null</script>';
  const script = (await readFile(new URL('../src/editor/host.js', import.meta.url), 'utf8')).replace('__EDITOR_DIGEST__', hash(html));
  const op = (configFile, disabled = false, extraArgs = {}) => ({ type: 'Script Operator', disabled, args: {
    mode: 'script', content: '// ProxyFlow Unified Pipeline v1.0.0 — Test',
    arguments: { configFile, secretsFile: 'private', ipqs_key: 'fixture', ...extraArgs },
  } });
  const read = (operators, query = { pwEngine: 'binding' }, extraFiles = []) => {
    const records = {
      files: [{ name: 'out', process: [{ args: { arguments: { collection: 'col', policyFile: 'pol' } } }] }, ...extraFiles],
      collections: [{ name: 'col', process: operators }],
    };
    const ctx = { process, $file: { name: 'editor' }, $content: html, $arguments: { outputFile: 'out', snapshotFile: 'snap' },
      $substore: { read: key => records[key] },
      $options: { _req: { method: 'GET', path: '/api/file/editor', params: { name: 'editor' }, query } } };
    runInNewContext(script, ctx);
    return JSON.parse(ctx.$content);
  };
  const noNotify = { barkConfigured: false, barkMode: 'alerts', barkHost: '' };
  assert.deepEqual(read([op('old', true), op('actual'), op('actual')]), {
    collection: 'col', configFile: 'actual', hasEngineOperator: true,
    engineMode: 'script', engineLinkPinned: null, usesPolicyEngine: false,
    hasSecretsFile: false, secretsFileBound: true, configuredApiCount: 0, configuredApis: [], incompleteApis: {}, notify: noNotify,
  });
  // Sub-Store MERGE mode automatically injects share='true' onto /api/* requests
  assert.deepEqual(read([op('actual')], { pwEngine: 'binding', share: 'true' }), {
    collection: 'col', configFile: 'actual', hasEngineOperator: true,
    engineMode: 'script', engineLinkPinned: null, usesPolicyEngine: false,
    hasSecretsFile: false, secretsFileBound: true, configuredApiCount: 0, configuredApis: [], incompleteApis: {}, notify: noNotify,
  });
  // Missing or cleared engine Script Operator is explicitly reported so workbench can warn before zero-rating confusion
  assert.deepEqual(read([{ type: 'Quick Setting Operator', args: {} }, { type: 'Script Operator', args: {} }]), {
    collection: 'col', configFile: '', hasEngineOperator: false,
    engineMode: 'none', engineLinkPinned: null, usesPolicyEngine: false,
    hasSecretsFile: false, secretsFileBound: false, configuredApiCount: 0, configuredApis: [], incompleteApis: {}, notify: noNotify,
  });
  // Unified policyFile + secretsFile reports strict per-channel status (plain & sealed) without leaking secret values or file names
  const withSecrets = read([op('', false, { policyFile: 'pol' })], { pwEngine: 'binding' }, [
    { name: 'private', content: JSON.stringify({
      providers: {
        scamalytics: { api_key: 'super-secret-1', username: 'u1', node: 'api11' },
        abuseipdb: { api_key: 'super-secret-2' },
        maxmind: { account_id: 'not-numeric', license_key: 'FILL_MAXMIND' },
      },
    }) },
  ]);
  assert.deepEqual(withSecrets, {
    collection: 'col', configFile: '', hasEngineOperator: true,
    engineMode: 'script', engineLinkPinned: null, usesPolicyEngine: true,
    hasSecretsFile: true, secretsFileBound: true,
    configuredApiCount: 2, configuredApis: ['abuseipdb', 'scamalytics'],
    incompleteApis: { maxmind: ['account_id', 'license_key'] }, notify: noNotify,
  });
  assert.doesNotMatch(JSON.stringify(withSecrets), /super-secret|private|fixture|FILL_MAXMIND/);

  // Sealed anti-shoulder-surfing envelope decodes server-side with identical strict status and zero leakage
  const { serializeSecretsFile, newSecretsKey } = await import('../src/iplens/secrets.mjs');
  const key = newSecretsKey();
  const sealedContent = await serializeSecretsFile({
    scamalytics: { api_key: 'sealed-secret-1', username: 'u2', node: 'api12' },
    proxycheck: { api_key: 'sealed-secret-2' },
  }, key, { bark: { url: 'https://bark.example.invalid/SEALED_BARK_KEY', mode: 'alerts' } });
  assert.doesNotMatch(sealedContent, /sealed-secret|SEALED_BARK_KEY/);
  const withSealed = read([op('', false, { policyFile: 'pol', secretsKey: key })], { pwEngine: 'binding' }, [
    { name: 'private', content: sealedContent },
  ]);
  assert.deepEqual(withSealed, {
    collection: 'col', configFile: '', hasEngineOperator: true,
    engineMode: 'script', engineLinkPinned: null, usesPolicyEngine: true,
    hasSecretsFile: true, secretsFileBound: true,
    configuredApiCount: 2, configuredApis: ['proxycheck', 'scamalytics'],
    incompleteApis: {},
    notify: { barkConfigured: true, barkMode: 'alerts', barkHost: 'bark.example.invalid' },
  });
  assert.doesNotMatch(JSON.stringify(withSealed), /sealed-secret|SEALED_BARK_KEY|private|fixture/);

  // Remote `mode: 'link'` engine operators (GitHub Release pinned tag & mutable branch) are recognized without leaking URLs/tokens
  const pinnedLinkOp = {
    type: 'Script Operator', disabled: false,
    args: {
      mode: 'link',
      content: 'https://private-mirror.example.invalid/https://github.com/acme/Proxy-Workflow/releases/download/v0.5.0/proxyflow-pipeline.js?token=SECRET_URL_TOK#noCache',
      arguments: { policyFile: 'pol', secretsFile: 'private', secretsKey: key },
    },
  };
  const withPinnedLink = read([pinnedLinkOp], { pwEngine: 'binding' }, [{ name: 'private', content: sealedContent }]);
  assert.deepEqual(withPinnedLink, {
    collection: 'col', configFile: '', hasEngineOperator: true,
    engineMode: 'link', engineLinkPinned: true, usesPolicyEngine: true,
    hasSecretsFile: true, secretsFileBound: true,
    configuredApiCount: 2, configuredApis: ['proxycheck', 'scamalytics'],
    incompleteApis: {},
    notify: { barkConfigured: true, barkMode: 'alerts', barkHost: 'bark.example.invalid' },
  });
  assert.doesNotMatch(JSON.stringify(withPinnedLink), /private-mirror|SECRET_URL_TOK|github\.com|proxyflow-pipeline/);

  const mutableLinkOp = {
    type: 'Script Operator', disabled: false,
    args: {
      mode: 'link',
      content: 'https://raw.githubusercontent.com/acme/Proxy-Workflow/main/dist/proxyflow-pipeline.js#cacheKey=pf',
      arguments: { policyFile: 'pol' },
    },
  };
  const withMutableLink = read([mutableLinkOp], { pwEngine: 'binding' });
  assert.equal(withMutableLink.hasEngineOperator, true);
  assert.equal(withMutableLink.engineMode, 'link');
  assert.equal(withMutableLink.engineLinkPinned, false);
  assert.doesNotMatch(JSON.stringify(withMutableLink), /raw\.githubusercontent|proxyflow-pipeline/);
  assert.throws(() => read([op('actual')], { pwEngine: 'binding', share: 'false' }), /E_EDITOR_HOST_ROUTE/);
  assert.throws(() => read([op('actual')], { pwEngine: 'binding', extra: '1' }), /E_EDITOR_HOST_ROUTE/);
  assert.equal(read([op('a'), op('b')]).configFile, null);
  assert.equal(read([op('private')]).configFile, null);
  assert.equal(read([op('editor')]).configFile, null);
  assert.equal(read([]).configFile, '');
});
