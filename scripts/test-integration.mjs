import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { parse, stringify } from 'yaml';
import { referenceQuery } from '../src/quality-reference.mjs';
import { checkStandardization } from './test-standardization.mjs';
import { rebind } from '../src/editor/rebind.mjs';

const { PW_SUBSTORE_BUNDLE, PW_MIHOMO } = process.env;
const browserTest = process.argv.includes('--browser');
if (!PW_SUBSTORE_BUNDLE || !PW_MIHOMO) {
  throw new Error('Set PW_SUBSTORE_BUNDLE and PW_MIHOMO to the verified release files.');
}
if (browserTest && (!process.env.PW_CHROME || !process.env.PW_SUBSTORE_FRONTEND)) {
  throw new Error('Set PW_CHROME and PW_SUBSTORE_FRONTEND to the browser binary and verified front-end directory.');
}

const work = await mkdtemp(join(tmpdir(), 'proxy-workflow-'));
const version = execFileSync(resolve(PW_MIHOMO), ['-v'], { encoding: 'utf8' }).split('\n')[0];
assert.match(version, /\bv1\.19\.34\b/);
const files = new Map();
let uploads = 0;
let lastUpload;
let pausedUpload;
let publishFail = false;
let sourceFail = false;
let sourceIssue;
let sourceDelay = 0;
let inspectRefreshRequests = 0;
let inspectRefreshName = 'Refresh before';
let inspectRefreshFail = false;
let inspectNoCacheRequests = 0;
let inspectNoCacheName = 'NoCache-v1';
let inspectEmptyYamlRequests = 0;
let hopBasePort;
let extraSourceNodes = [];
let qualityRequests = 0;
let standardFailure = false;
let standardProbes = 0;
let standardAttributes = 0;
let protectedHits = 0;
let qualityExpiresAt;
let qualityLifetime = 4000;
const inputPaths = { templateFile: '/fixture-files/private-template', policyFile: '/fixture-files/private-policy' };
const inputContents = {};
const remoteScripts = new Map();
let failedInput;
const nodes = [
  { name: 'Alpha', type: 'socks5', server: '127.0.0.1', port: 19411, username: 'fictional', password: 'local-a' },
  { name: 'Beta', type: 'ss', server: '127.0.0.1', port: 19412, cipher: 'aes-128-gcm', password: 'local-b' },
  { name: 'Land', type: 'trojan', server: '127.0.0.1', port: 19413, sni: 'example.invalid', password: 'local-c' },
];
const stub = createServer(async (req, res) => {
  const send = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
  const gist = () => ({
    id: 'test',
    description: 'Sub-Store Artifacts Repository',
    html_url: `http://127.0.0.1:${stub.address().port}/view/gist/test`,
    files: Object.fromEntries(files),
  });
  for (const [role, path] of Object.entries(inputPaths)) {
    if (req.url !== path) continue;
    if (failedInput === role) return send(503, { message: 'synthetic input failure' });
    return res.writeHead(200, { 'content-type': 'text/plain' }).end(inputContents[role]);
  }
  const remoteScript = remoteScripts.get(req.url);
  if (remoteScript) {
    remoteScript.requests++;
    if (remoteScript.unavailable) return send(503, { message: 'synthetic script download failure' });
    return res.writeHead(200, { 'content-type': 'text/javascript' }).end(remoteScript.content);
  }
  if (req.url === '/second-url') return send(200, { proxies: [{ ...nodes[2], name: 'Other URL', port: 19421 }] });
  if (req.url === '/inspect-refresh-source') {
    inspectRefreshRequests++;
    if (inspectRefreshFail) return send(503, {});
    return send(200, { proxies: [{ name: inspectRefreshName, type: 'socks5', server: '192.0.2.55', port: 19455 }] });
  }
  if (req.url === '/inspect-nocache-source') {
    inspectNoCacheRequests++;
    return send(200, { proxies: [{ name: inspectNoCacheName, type: 'socks5', server: '192.0.2.56', port: 19456 }] });
  }
  if (req.url === '/inspect-empty-yaml') {
    inspectEmptyYamlRequests++;
    return res.writeHead(200, { 'content-type': 'text/yaml' }).end('proxies: []\n');
  }
  if (req.url === '/source') {
    if (sourceDelay) await delay(sourceDelay);
    if (sourceFail) return send(503, {});
    if (sourceIssue === 'maintenance') return res.end('Subscription temporarily unavailable for maintenance');
    if (sourceIssue === 'empty') return res.end('');
    if (sourceIssue === 'html') return res.end('<!doctype html><title>Maintenance</title>');
    if (sourceIssue === 'normal-node-removal') return send(200, { proxies: extraSourceNodes });
    if (sourceIssue === 'hysteria-hopping') {
      const ports = '19440-19469';
      const address = hopBasePort ? `${hopBasePort}?mport=${ports}` : ports;
      return res.writeHead(200, { 'content-type': 'text/plain' })
        .end(`hy2://hopping-fixture@127.0.0.1:${address}#Fixture%20Hopping\n`);
    }
    if (sourceIssue?.startsWith('uri-')) {
      const valid = 'trojan://uri-fixture@127.0.0.1:19413?sni=example.invalid#URI%20Land';
      const obfs = 'hy2://uri-fixture@127.0.0.1:19415?obfs=salamander';
      const other = {
        'uri-unknown': 'unknown-fixture://local-fixture@127.0.0.1:19416#Unknown',
        'uri-base64-broken': `${obfs}#Broken`,
        'uri-base64-good': `${obfs}&obfs-password=uri-fixture#URI%20Hysteria`,
      }[sourceIssue];
      const list = `${valid}\n\n${other}\n`;
      const body = sourceIssue.includes('base64') ? Buffer.from(list).toString('base64') : list;
      return res.writeHead(200, { 'content-type': 'text/plain' }).end(body);
    }
    const proxies = [...nodes.slice(2), ...extraSourceNodes];
    if (sourceIssue === 'structure') proxies.push('synthetic broken proxy record');
    if (sourceIssue === 'protocol') proxies.push({ ...nodes[2], name: 'Unsupported fixture', type: 'unknown-fixture' });
    if (sourceIssue === 'obfs') proxies.push({ ...nodes[2], name: 'Broken Hysteria fixture', type: 'hysteria2', obfs: 'salamander' });
    if (sourceIssue === 'valid-obfs') proxies.push({
      ...nodes[2], name: 'Valid Hysteria fixture', type: 'hysteria2', obfs: 'salamander', 'obfs-password': 'local-obfs',
    });
    return send(200, { proxies });
  }
  const standard = /^\/standard\/(probe|attributes)\/(10|11|12)$/.exec(req.url);
  if (standard) {
    const [, kind, fixture] = standard;
    if (kind === 'probe') standardProbes++;
    else standardAttributes++;
    if (fixture === '11') protectedHits++;
    await delay(10);
    if (kind === 'probe') return send(200, { egress: '203.0.113.' + fixture });
    if (standardFailure) return send(503, {});
    return send(200, referenceQuery({ egress: '203.0.113.' + fixture }));
  }
  if (req.url === '/quality') {
    qualityRequests++;
    const now = Date.now();
    qualityExpiresAt = now + qualityLifetime;
    return send(200, { status: 'ok', checkedAt: new Date(now), expiresAt: new Date(qualityExpiresAt) });
  }
  if (req.method === 'GET' && req.url.startsWith('/gists?')) {
    return send(200, files.size ? [gist()] : []);
  }
  if (req.method === 'GET' && req.url === '/gists/test') return send(200, gist());
  if ((req.method === 'POST' && req.url === '/gists') || (req.method === 'PATCH' && req.url === '/gists/test')) {
    if (publishFail) return send(503, { message: 'synthetic upload failure' });
    let text = '';
    for await (const chunk of req) text += chunk;
    const input = JSON.parse(text);
    if (pausedUpload && Object.hasOwn(input.files, pausedUpload.name)) {
      const { name, onRequest, resume } = pausedUpload;
      pausedUpload = undefined;
      onRequest(input.files[name].content);
      await resume;
    }
    lastUpload = { method: req.method, names: Object.keys(input.files) };
    for (const [name, file] of Object.entries(input.files)) {
      files.set(name, { ...file, raw_url: `http://127.0.0.1:${stub.address().port}/raw/${name}` });
    }
    uploads++;
    return send(200, gist());
  }
  send(404, {});
});
function listen(server) {
  return new Promise((accept, reject) => server.listen(0, '127.0.0.1', accept).once('error', reject));
}
await listen(stub);
const bind = createServer();
await listen(bind);
const port = bind.address().port;
await new Promise(accept => bind.close(accept));

const origin = `http://127.0.0.1:${port}`;
const api = browserTest ? origin + '/proxy-workflow-test' : origin;
const fileUrl = pathToFileURL(resolve(PW_SUBSTORE_BUNDLE)).href;
let logs = '';

function startBackend(mihomo, { backendPort = port, dataDir = work } = {}) {
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `process.stdin.resume(); process.stdin.on('end', () => process.exit()); await import(${JSON.stringify(fileUrl)});`,
  ], {
    env: {
      PATH: process.env.PATH,
      SUB_STORE_BACKEND_API_HOST: '127.0.0.1',
      SUB_STORE_BACKEND_API_PORT: String(backendPort),
      SUB_STORE_DATA_BASE_PATH: dataDir,
      SUB_STORE_FRONTEND_BACKEND_PATH: browserTest ? '/proxy-workflow-test' : '/',
      ...(mihomo ? { PROXY_WORKFLOW_MIHOMO: mihomo } : {}),
      ...(browserTest ? {
        SUB_STORE_BACKEND_MERGE: 'true',
        SUB_STORE_FRONTEND_PATH: resolve(process.env.PW_SUBSTORE_FRONTEND),
        SUB_STORE_CORS_ALLOWED_ORIGINS: `http://127.0.0.1:${backendPort}`,
      } : {}),
    },
  });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', chunk => {
      if (child === backend) logs = (logs + chunk).slice(-16000);
    });
  }
  return child;
}

let backend = startBackend();
async function stopBackend() {
  const stopped = backend.exitCode === null ? once(backend, 'exit') : Promise.resolve();
  backend.stdin.end();
  await stopped;
}
const stubApi = `http://127.0.0.1:${stub.address().port}`;
async function request(path, method = 'GET', body) {
  const response = await fetch(api + path, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  return { status: response.status, text: await response.text() };
}

async function waitFor(fn, timeout = 8000) {
  const end = performance.now() + timeout;
  while (performance.now() < end) {
    if (await fn()) return;
    await delay(100);
  }
  throw new Error('Timed out waiting for local fixture');
}

async function expect(status, ...args) {
  const response = await request(...args);
  assert.equal(response.status, status, response.text.slice(0, 300));
  return response.text;
}

const readProject = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const local = (name, content, process = []) => expect(201, '/api/files', 'POST', { name, source: 'local', content, process });
const save = (name, content) => expect(200, `/api/file/${name}`, 'PATCH', { content });

function shellLiteral(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

async function ready() {
  await waitFor(async () => {
    const response = await request('/api/utils/env').catch(() => null);
    if (!response?.text) return false;
    assert.equal(JSON.parse(response.text).data.version, '2.44.46');
    return true;
  });
}

async function checkMihomo(text) {
  const target = join(work, 'candidate.yaml');
  await writeFile(target, text);
  execFileSync(resolve(PW_MIHOMO), ['-t', '-d', work, '-f', target], { stdio: 'pipe' });
}

async function runStandardization(dataDir) {
    await checkStandardization({
      expect, local, save, readProject, checkMihomo, waitFor, published: name => files.get(name)?.content,
      restart: async () => { await stopBackend(); backend = startBackend(PW_MIHOMO, { dataDir }); await ready(); },
      fixture: {
        base: stubApi + '/standard',
        counts: () => ({ probes: standardProbes, attributes: standardAttributes }),
        fail: value => { standardFailure = value; },
        protectedHits: () => protectedHits,
      },
    });
}

async function checkWorkflow() {
  const policy = JSON.parse(await readProject('test/fixtures/policy.json'));
  const script = await readProject('dist/policy.js');
  const baseTemplate = await readProject('test/fixtures/base.yaml');
  const settings = { githubApiUrl: stubApi, gistToken: 'fixture-only', githubUser: 'fixture-only' };
  await expect(200, '/api/settings', 'PATCH', settings);
  const configured = JSON.parse(await expect(200, '/api/settings')).data;
  assert.equal(configured.githubApiUrl, stubApi);
  if (browserTest) {
    const { checkNativeWorkbench, checkStandardNative } = await import('./check-browser.mjs');
    await checkMihomo(await checkNativeWorkbench({ api: api + '/api', origin, expect, local, save, readProject, checkMihomo,
      refreshFixture: {
        url: stubApi + '/inspect-refresh-source',
        requests: () => inspectRefreshRequests,
        rename: name => { inspectRefreshName = name; },
        fail: value => { inspectRefreshFail = value; },
        noCacheUrl: stubApi + '/inspect-nocache-source',
        noCacheRequests: () => inspectNoCacheRequests,
        renameNoCache: name => { inspectNoCacheName = name; },
        emptyYamlUrl: stubApi + '/inspect-empty-yaml',
        emptyYamlRequests: () => inspectEmptyYamlRequests,
      } }));
    await checkStandardNative({ api: api + '/api', origin, expect, local, save, readProject, checkMihomo,
      published: name => files.get(name)?.content });
  }
  await local('template', baseTemplate, [{
    type: 'Script Operator', args: { mode: 'script', content: 'throw new Error("Source file operations must not run");' },
  }]);
  await local('policy', JSON.stringify(policy));
  const options = { profileId: 'demo', collection: 'sources', templateFile: 'template', policyFile: 'policy' };
  const operator = (mode, overrides = {}) => [{
    type: 'Script Operator', args: { mode: 'script', content: script, arguments: { ...options, ...overrides, mode } },
  }];
  await local('output', 'generate', operator('generate'));
  await local('snapshot', 'latest snapshot', operator('snapshot'));
  await local('inspect', 'recover snapshot', operator('inspect'));
  const verifiedPolicy = { ...JSON.parse(await readProject('test/fixtures/policy.json')), profileId: 'verified-workflow' };
  const verifiedOptions = { profileId: verifiedPolicy.profileId, policyFile: 'verified-policy', validation: 'mihomo' };
  const validatedOperator = operator('generate', verifiedOptions);
  await local('verified-policy', JSON.stringify(verifiedPolicy));
  await local('verified-output', 'generate', validatedOperator);
  await local('verified-snapshot', 'last validated snapshot', operator('snapshot', verifiedOptions));
  await expect(201, '/api/subs', 'POST', { name: 'first', source: 'local', content: JSON.stringify({ proxies: nodes.slice(0, 2) }) });
  await expect(201, '/api/subs', 'POST', { name: 'second', source: 'remote', url: stubApi + '/source', noCache: true, ignoreFailedRemoteSub: 'enabled' });
  await expect(201, '/api/collections', 'POST', { name: 'sources', subscriptions: ['first', 'second'] });

  async function config(name = 'output') {
    const text = await expect(200, `/api/file/${name}`);
    await checkMihomo(text);
    return parse(text);
  }

  // Exercise the exact combined operator and policy bundle on real Sub-Store, with no live exits.
  await expect(201, '/api/subs', 'POST', { name: 'engine-test', displayName: '测试【免测】', source: 'local',
    content: JSON.stringify({ proxies: ['日本官网专线 0.5x', '剩余流量 50GB'].map((name, i) =>
      ({ name, type: 'socks5', server: '192.0.2.55', port: 20100 + i })) }) });
  await local('engine-config', JSON.stringify({ nodeform: { preset: 'numbered' } }));
  await expect(201, '/api/collections', 'POST', { name: 'engine-sources', subscriptions: ['engine-test'],
    process: [{ type: 'Script Operator', args: { mode: 'script', content: await readProject('dist/proxyflow-pipeline.js'),
      arguments: { configFile: 'engine-config' } } }] });
  const engineOptions = { profileId: 'engines', collection: 'engine-sources', policyFile: 'engine-policy' };
  const enginePolicy = { schemaVersion: 2, profileId: 'engines', revision: 1, identityVersion: 'native-sha256-v1',
    groups: {}, workbench: { resourceIdentity: 'connection-v1', memberships: {
      Daily: { rule: { field: 'regionCode', op: 'equals', values: ['JP'] } },
    } } };
  await local('engine-policy', JSON.stringify(enginePolicy));
  await local('engine-output', 'generate', operator('generate', engineOptions));
  await local('engine-snapshot', 'latest', operator('snapshot', engineOptions));
  let firstId;
  for (const preset of ['numbered', 'modern', 'numbered']) {
    await save('engine-config', JSON.stringify({ nodeform: { preset } }));
    const output = await config('engine-output');
    const snap = JSON.parse(await expect(200, '/api/file/engine-snapshot'));
    assert.equal(snap.nodes.length, 2);
    assert.ok(snap.nodes.every(n => n.detection.status === 'exempt'));
    const normal = snap.nodes.find(n => !n.autoReason);
    assert.equal(normal.providerName, '日本官网专线 0.5x');
    assert.equal(normal.attributes.regionCode, 'JP');
    assert.equal(normal.attributes.multiplier, 0.5);
    assert.deepEqual(output.proxies.map(n => n.name), [normal.name]);
    assert.deepEqual(output['proxy-groups'][0].proxies, [normal.name]);
    firstId ??= normal.id;
    assert.equal(firstId, normal.id);
  }
  console.log('Joint pipeline: subscription display-name protection, preserved notices, identity and region across three generations passed');

  const { nativeWorkspace } = await import('../src/editor/substore.mjs');
  const binding = { outputFile: 'engine-output', snapshotFile: 'engine-snapshot' };
  await local('engine-editor', await readProject('dist/editor.html'), [{ type: 'Script Operator',
    args: { mode: 'script', content: await readProject('dist/host-editor.js'), arguments: binding } }]);
  const ws = nativeWorkspace(new URL(api + '/api/file/engine-editor'), { ...binding, engineBinding: true, runStatus: true }, script);
  const active = { outputFile: binding.outputFile, bundleFile: binding.outputFile, snapshotFile: binding.snapshotFile,
    profileId: 'engines', policyFile: 'engine-policy', templateFile: 'template', collection: 'engine-sources',
    admission: 'upstream', output: JSON.parse(await expect(200, '/api/wholeFile/engine-output')).data };
  const queryId = '40c9bce9-0110-4875-a00b-000000000001';
  const absent = await ws.readRunStatus(active, queryId);
  assert.equal(absent.runState, null);
  assert.equal(absent.resultReady, false);
  assert.ok(absent.uptimeMs >= 0);
  await expect(200, '/api/file/engine-output?pwInspect=' + queryId);
  const finished = await ws.readRunStatus(active, queryId);
  assert.equal(finished.runState?.requestId, queryId);
  assert.equal(finished.runState?.ok, true);
  assert.equal(finished.resultReady, true);
  assert.equal(finished.configuredApis, undefined);
  console.log('Native task status: missing and completed requests, independent of engine binding');
  const platformArgs = { ...engineOptions, snapshotFile: 'platform-snapshot' };
  await local('platform-output', 'generate', operator('generate', platformArgs));
  await local('platform-snapshot', 'latest', operator('snapshot', { ...engineOptions, outputFile: 'platform-output' }));
  const { openClashOverlay } = await import('../src/platform-overlay.mjs');
  await local('platform-link', JSON.stringify(openClashOverlay()), operator('generate', { ...engineOptions, inlineOverlay: true }));
  const baselineSnapshot = await expect(200, '/api/file/platform-snapshot');
  assert.equal(JSON.parse(baselineSnapshot).code, 'E_NO_SNAPSHOT');
  const fileCountBefore = JSON.parse(await expect(200, '/api/files')).data.length;
  const directPlatform = await expect(200, '/api/file/platform-output?pwPlatform=openclash&pwGeneration=' + queryId);
  assert.equal(directPlatform, await expect(200, '/api/file/platform-output?pwGenFetch=' + queryId));
  assert.equal(await expect(200, '/api/file/platform-snapshot'), baselineSnapshot);
  assert.equal(directPlatform, await expect(200, '/api/file/platform-link'));
  assert.equal(JSON.parse(await expect(200, '/api/files')).data.length, fileCountBefore);
  assert.ok(Array.isArray(parse(directPlatform).proxies));
  assert.equal(Object.hasOwn(parse(directPlatform), 'dns'), false);
  await checkMihomo(directPlatform);
  assert.match(await expect(500, '/api/file/platform-output?pwPlatform=openclash'), /E_OVERLAY_FORMAT/);
  assert.equal(await expect(200, '/api/file/platform-snapshot'), baselineSnapshot);
  console.log('OpenClash: exact formal download and subscription parity, zero writes from downloading, Mihomo validation passed');
  const writeKeys = patchProviders => ws.saveApiSecrets(active, { patchProviders });
  const savedKeys = await writeKeys({ abuseipdb: { api_key: 'fixture-only-value' } });
  assert.deepEqual(savedKeys.binding.configuredApis, ['abuseipdb']);
  assert.ok(!(await expect(200, '/api/wholeFile/engine-Secrets')).includes('fixture-only-value'));
  assert.equal((await config('engine-output')).proxies.length, 1);
  assert.equal((await writeKeys({ ipinfo: { access_token: 'second-fixture' } })).configuredApiCount, 2);
  assert.deepEqual((await ws.saveApiSecrets(active, { clearIds: ['abuseipdb'] })).binding.configuredApis, ['ipinfo']);
  console.log('Private API file: encrypted native round trip, exempt generation, merge and removal passed');

  await expect(500, '/api/file/snapshot');
  assert.match(await expect(500, '/api/file/verified-output'), /E_MIHOMO_UNAVAILABLE/);
  assert.deepEqual((await config())['proxy-groups'][0].proxies, ['Alpha', 'Beta', 'Land']);
  const raw = await expect(200, '/api/file/snapshot');
  assert.equal(await expect(200, '/api/file/snapshot'), raw);
  assert.doesNotMatch(raw, /127\.0\.0\.1|local-[abc]|"password"|"server"|"proxy":/);
  const byName = new Map(JSON.parse(raw).nodes.map(node => [node.name, node.id]));
  assert.equal(new Set(byName.values()).size, 3);
  policy.groups.Daily = { mode: 'hybrid', match: { anyOf: [{ protocolIn: ['socks5', 'ss'] }] }, include: [byName.get('Land')], exclude: [byName.get('Beta')] };
  policy.revision++;
  await save('policy', JSON.stringify(policy));
  nodes[2].name = 'Landed';
  assert.deepEqual((await config())['proxy-groups'][0].proxies, ['Alpha', 'Landed']);
  const updated = JSON.parse(await expect(200, '/api/file/snapshot'));
  assert.equal(updated.nodes.find(node => node.name === 'Landed').id, byName.get('Land'));
  await expect(201, '/api/subs', 'POST', { name: 'third', source: 'local', content: JSON.stringify({ proxies: [
    { name: 'Added', type: 'socks5', server: '127.0.0.1', port: 19414 },
  ] }) });
  await expect(200, '/api/collection/sources', 'PATCH', { subscriptions: ['first', 'second', 'third'] });
  assert.deepEqual((await config())['proxy-groups'][0].proxies, ['Added', 'Alpha', 'Landed']);
  policy.groups.Daily.exclude = [];
  policy.revision++;
  await save('policy', JSON.stringify(policy));
  assert.deepEqual((await config())['proxy-groups'][0].proxies, ['Added', 'Alpha', 'Beta', 'Landed']);
  console.log('M1: three real protocol conversions, native config check, stable rename, inherited and manual members, cached preview');

  await expect(201, '/api/artifacts', 'POST', { name: 'generated', source: 'output', type: 'file', platform: 'ClashMeta', sync: false, upload: true });
  await expect(200, '/api/sync/artifact/generated');
  const good = files.get('generated').content;
  const policyBackup = JSON.stringify(policy);
  const attempts = uploads;
  const compoundTemplate = parse(baseTemplate);
  const compoundRule = 'AND,((DOMAIN,example.invalid),(NETWORK,tcp)),Daily';
  const regexRule = 'DOMAIN-REGEX,^example\\.(com|net){1,2}$,PASS-RULE';
  compoundTemplate.rules.unshift(compoundRule, regexRule);
  await save('template', stringify(compoundTemplate));
  assert.deepEqual((await config()).rules.slice(0, 2), [compoundRule, regexRule]);
  compoundTemplate.rules[0] = 'AND,((DOMAIN,example.invalid),(NETWORK,tcp)),MissingOutbound';
  await save('template', stringify(compoundTemplate));
  assert.match(await expect(500, '/api/sync/artifact/generated'), /E_RULE_TARGET/);
  assert.equal(uploads, attempts);
  assert.equal(files.get('generated').content, good);
  await save('template', stringify({ ...compoundTemplate, rules: ['DOMAIN,example.invalid,Daily', 'MATCH,PASS'] }));
  assert.match(await expect(500, '/api/sync/artifact/generated'), /E_RULE_FALLBACK/);
  assert.equal(uploads, attempts);
  assert.equal(files.get('generated').content, good);
  const filterOnly = parse(baseTemplate);
  filterOnly['proxy-groups'].push({ name: 'Unconfigured Region', type: 'select', filter: '^missing$' });
  await save('template', stringify(filterOnly));
  assert.match(await expect(500, '/api/sync/artifact/generated'), /E_EMPTY_GROUP/);
  assert.equal(uploads, attempts);
  assert.equal(files.get('generated').content, good);
  await save('template', baseTemplate);

  await save('policy', '{}invalid');
  await expect(500, '/api/sync/artifact/generated');
  assert.equal(uploads, attempts);
  assert.equal(files.get('generated').content, good);
  policy.chains = { overrides: { [byName.get('Land')]: { kind: 'group', name: 'Daily' } } };
  await save('policy', JSON.stringify(policy));
  await expect(500, '/api/sync/artifact/generated');
  assert.equal(uploads, attempts);
  delete policy.chains;
  await save('policy', JSON.stringify(policy));
  sourceFail = true;
  await expect(500, '/api/sync/artifact/generated');
  assert.equal(files.get('generated').content, good);
  assert.equal(uploads, attempts);
  sourceFail = false;
  // Sub-Store 2.44.41 can silently discard bad individual records. Exercise each
  // historical counterexample and verify the native result is what we compile.
  for (const issue of ['structure', 'protocol', 'obfs']) {
    sourceIssue = issue;
    const upstream = parse(await expect(200, '/download/collection/sources/Mihomo'));
    const result = await config();
    const rejectedNames = ['Unsupported fixture', 'Broken Hysteria fixture'];
    for (const name of rejectedNames) {
      assert.equal(result.proxies.some(node => node.name === name),
        upstream.proxies.some(node => node.name === name));
    }
    assert.equal(uploads, attempts);
  }
  sourceIssue = 'valid-obfs';
  assert.ok((await config()).proxies.some(proxy => proxy.name === 'Valid Hysteria fixture'));
  for (const issue of ['uri-unknown', 'uri-base64-broken']) {
    sourceIssue = issue;
    const upstream = parse(await expect(200, '/download/collection/sources/Mihomo'));
    assert.ok(upstream.proxies.some(proxy => proxy.name === 'URI Land'));
    assert.ok(!upstream.proxies.some(proxy => ['Broken', 'Unknown'].includes(proxy.name)));
    const result = await config();
    assert.ok(result.proxies.some(proxy => proxy.name === 'URI Land'));
    assert.ok(!result.proxies.some(proxy => ['Broken', 'Unknown'].includes(proxy.name)));
    assert.equal(uploads, attempts);
  }
  sourceIssue = 'uri-base64-good';
  assert.ok((await config()).proxies.some(proxy => proxy.name === 'URI Hysteria'));
  console.log('Native parser boundary: malformed records can be silently omitted; no implicit sync occurred');
  sourceIssue = undefined;
  await expect(200, '/api/sub/first', 'PATCH', { process: [{ type: 'Regex Filter', args: { regex: ['^Beta$'], keep: false } }] });
  assert.deepEqual((await config())['proxy-groups'][0].proxies, ['Added', 'Alpha', 'Landed']);
  await expect(200, '/api/sub/first', 'PATCH', { process: [] });
  publishFail = true;
  await expect(500, '/api/sync/artifact/generated');
  assert.equal(files.get('generated').content, good);
  publishFail = false;

  await save('policy', '{}invalid');
  const cronErrors = () => (logs.match(/\[ARTIFACT CRON\].* error:/g) ?? []).length;
  const priorCronErrors = cronErrors();
  await expect(200, '/api/artifact/generated', 'PATCH', { sync: true, cron: '*/2 * * * * *' });
  await waitFor(() => cronErrors() > priorCronErrors);
  assert.equal(uploads, attempts);
  assert.equal(files.get('generated').content, good);

  policy.groups.Daily.exclude = [byName.get('Beta')];
  policy.revision++;
  await save('policy', JSON.stringify(policy));
  sourceDelay = 2700;
  await waitFor(() => logs.includes('skipped: previous run is still running'));
  await waitFor(() => uploads > attempts && files.get('generated').content !== good);
  await expect(200, '/api/artifact/generated', 'PATCH', { sync: false });
  sourceDelay = 0;
  const beforeRestart = await expect(200, '/api/file/snapshot');
  const testMihomo = join(work, 'test-mihomo');
  const stallNext = join(work, 'stall-next-validation');
  const stallRecord = join(work, 'stalled-validation');
  // Stall a single invocation and delegate every other invocation to the verified binary.
  await writeFile(testMihomo, `#!/bin/sh
if [ -f ${shellLiteral(stallNext)} ]; then
  /bin/rm -f ${shellLiteral(stallNext)}
  printf '%s\\n' "$$" "$3" > ${shellLiteral(stallRecord)}
  exec ${shellLiteral(process.execPath)} -e 'process.stdin.resume(); setTimeout(() => process.exit(0), 30_000);'
fi
exec ${shellLiteral(resolve(PW_MIHOMO))} "$@"
`, { mode: 0o700 });
  await stopBackend();
  backend = startBackend(testMihomo);
  await ready();
  assert.equal(await expect(200, '/api/file/snapshot'), beforeRestart);
  await save('policy', policyBackup);
  await config();
  await expect(200, '/api/sync/artifact/generated');
  assert.equal(files.get('generated').content, good);
  console.log('M2: sync preserved old bytes on failure, recovered via cron, and restored the exact previous output with a policy rollback');

  const beforeInbound = uploads;
  const inboundTemplate = parse(baseTemplate);
  inboundTemplate.listeners = [{ type: 'http', name: 'Local inbound', listen: '127.0.0.1', port: 19870, rule: 'Inbound' }];
  inboundTemplate['sub-rules'] = { Renamed: ['DOMAIN,unmatched.example.invalid,Daily'] };
  const inboundSnapshot = await expect(200, '/api/file/snapshot');
  await save('template', stringify(inboundTemplate));
  assert.match(await expect(500, '/api/sync/artifact/generated'), /E_LISTENER_RULE/);
  inboundTemplate.listeners[0].rule = 'Renamed';
  await save('template', stringify(inboundTemplate));
  assert.match(await expect(500, '/api/sync/artifact/generated'), /E_LISTENER_FALLBACK/);
  inboundTemplate['sub-rules'].Renamed.push('MATCH,REJECT');
  inboundTemplate.tunnels = ['tcp,127.0.0.1:19871,127.0.0.1:19872,Missing out'];
  await save('template', stringify(inboundTemplate));
  assert.match(await expect(500, '/api/sync/artifact/generated'), /E_TUNNEL_PROXY/);
  assert.equal(uploads, beforeInbound);
  assert.equal(files.get('generated').content, good);
  assert.equal(await expect(200, '/api/file/snapshot'), inboundSnapshot);
  inboundTemplate.tunnels[0] = 'tcp,127.0.0.1:19871,127.0.0.1:19872,Daily';
  await save('template', stringify(inboundTemplate));
  assert.deepEqual((await config()).listeners, inboundTemplate.listeners);
  await expect(200, '/api/sync/artifact/generated');
  assert.deepEqual(parse(files.get('generated').content).tunnels, inboundTemplate.tunnels);
  await save('template', baseTemplate);
  await expect(200, '/api/sync/artifact/generated');
  assert.equal(files.get('generated').content, good);
  console.log('M2 inbound validation: missing references and missing listener fallback kept published bytes and the snapshot; repaired inputs synced');

  await local('verified-invalid-operations', 'generate', [...validatedOperator, {
    type: 'Script Operator', args: { mode: 'script', content: '$content = "unverified";' },
  }]);
  assert.match(await expect(500, '/api/file/verified-invalid-operations'), /E_MIHOMO_FILE_OPERATIONS/);
  assert.equal(await expect(200, '/api/file/verified-output'), good);
  const verifiedFile = { name: 'verified-output', source: 'local', content: 'generate', process: validatedOperator };
  const preview = await expect(200, '/api/preview/file', 'POST', verifiedFile);
  assert.equal(JSON.parse(preview).data.processed, good);
  await local('approved-copy', good);
  await expect(201, '/api/artifacts', 'POST', {
    name: 'verified', source: 'verified-output', type: 'file', platform: 'ClashMeta', sync: false, upload: true,
  });
  await expect(200, '/api/sync/artifact/verified');
  assert.equal(files.get('verified').content, good);
  const verifiedSnapshot = '/api/file/verified-snapshot';
  {
    const publish = name => expect(200, '/api/sync/artifact/' + name);
    const mustPreserve = async (name, snapshotPath, diagnostic) => {
      const target = files.get(name).content;
      const snapshot = await expect(200, snapshotPath);
      const writes = uploads;
      const response = await expect(500, '/api/sync/artifact/' + name);
      if (diagnostic) assert.match(response, diagnostic);
      assert.equal(uploads, writes);
      assert.equal(files.get(name).content, target);
      assert.equal(await expect(200, snapshotPath), snapshot);
    };

    const savedFirst = nodes[0];
    const savedLand = nodes[2];
    const setFirst = async (replacement = savedFirst) => {
      nodes[0] = replacement;
      await expect(200, '/api/sub/first', 'PATCH', { content: JSON.stringify({ proxies: [nodes[0], nodes[1]] }) });
    };
    const propertyEvidence = async (state) => {
      const code = `
function operator(proxies) {
  const state = ${JSON.stringify(state)};
  for (const node of proxies) if (node._subName === 'second') {
    const now = Date.now();
    if (state !== 'unknown') node._pw = { status: 'ok', accepted: true,
      checkedAt: new Date(now - 3000).toISOString(),
      expiresAt: new Date(now + (state === 'expired' ? -1000 : 60000)).toISOString(),
      attributes: { ipType: 'residential' } };
  }
  return proxies;
}
`;
      await expect(200, '/api/collection/sources', 'PATCH', {
        process: state === 'off' ? [] : [{ type: 'Script Operator', args: { mode: 'script', content: code } }],
      });
    };
    const setCandidate = value => save('verified-policy', JSON.stringify(value));
    const target = { kind: 'node', id: byName.get('Alpha') };
    const protectedPolicy = structuredClone(verifiedPolicy);
    const owner = byName.get('Land');
    protectedPolicy.chains = { overrides: { [owner]: target } };
    const protectedTemplate = parse(baseTemplate);
    protectedTemplate['proxy-groups'].push(
      { name: 'Native All', type: 'select', 'include-all-proxies': true },
      { name: 'Nested', type: 'select', proxies: ['Native All', 'Daily'] },
    );
    await save('template', stringify(protectedTemplate));
    await setCandidate(protectedPolicy);
    await propertyEvidence('fresh');
    await publish('verified');
    const inspectCurrent = async () => JSON.parse(await expect(200, '/api/file/reliability-inspect'));
    await local('reliability-inspect', 'inspect', operator('inspect', verifiedOptions));

    const outputLand = () => parse(files.get('verified').content).proxies.find(node => node.type === 'trojan');
    assert.equal(outputLand()['dialer-proxy'], 'Alpha');
    for (const state of ['expired', 'unknown', 'retest']) {
      await propertyEvidence(state);
      await publish('verified');
      const seen = JSON.parse(await expect(200, verifiedSnapshot)).nodes.find(node => node.id === owner);
      assert.equal(seen.attributes.ipType, state === 'retest' ? 'residential' : 'unknown');
      assert.equal(outputLand()['dialer-proxy'], 'Alpha');
    }
    for (const state of ['fresh', 'expired', 'unknown']) {
      await propertyEvidence(state);
      await setCandidate({ ...protectedPolicy, chains: { defaults: [{ ruleId: 'measured', match: {
        anyOf: [{ ipTypeIn: ['residential'] }],
      }, target }] } });
      await mustPreserve('verified', verifiedSnapshot, /E_CHAIN_DEFAULT_REQUIRES_BINDING/);
    }
    await setCandidate(protectedPolicy);
    nodes[2] = { ...savedLand, name: 'Renamed Landing' };
    await setFirst({ ...savedFirst, name: 'Renamed Entry' });
    await publish('verified');
    assert.equal(outputLand()['dialer-proxy'], 'Renamed Entry');
    assert.equal(parse(files.get('verified').content)['proxy-groups'][0].proxies.includes('Renamed Landing'), true);

    nodes[2] = { ...nodes[2], password: 'rotated-landing-fixture' };
    await mustPreserve('verified', verifiedSnapshot, /E_CHAIN_BINDING_OWNER/);
    let current = await inspectCurrent();
    const newLandId = current.nodes.find(node => node.name === 'Renamed Landing').id;
    const reboundLand = rebind(protectedPolicy, current, owner, newLandId);
    await setCandidate(reboundLand);
    await publish('verified');
    assert.equal(outputLand()['dialer-proxy'], 'Renamed Entry');

    await setFirst({ ...nodes[0], password: 'rotated-entry-fixture' });
    await mustPreserve('verified', verifiedSnapshot, /E_CHAIN_TARGET/);
    current = await inspectCurrent();
    const rebound = rebind(reboundLand, current, target.id, current.nodes.find(node => node.name === 'Renamed Entry').id);
    await setCandidate(rebound);
    await publish('verified');
    assert.equal(outputLand()['dialer-proxy'], 'Renamed Entry');
    const alice = nodes[0];
    await expect(200, '/api/sub/first', 'PATCH', { content: JSON.stringify({ proxies: [nodes[1]] }) });
    await mustPreserve('verified', verifiedSnapshot, /E_CHAIN_TARGET/);
    await setFirst(alice);
    extraSourceNodes = [{ ...savedFirst, name: 'Unrelated', port: 19481 }];
    sourceIssue = 'normal-node-removal';
    await mustPreserve('verified', verifiedSnapshot, /E_CHAIN_BINDING_OWNER/);
    extraSourceNodes = [];
    sourceIssue = undefined;

    const pool = structuredClone(rebound);
    pool.chains.overrides[newLandId] = { kind: 'group', name: 'Entry Pool' };
    const poolTemplate = { ...protectedTemplate, 'proxy-groups': [...protectedTemplate['proxy-groups'],
      { name: 'Entry Pool', type: 'select', proxies: [] },
    ] };
    pool.groups['Entry Pool'] = { mode: 'manual', members: [current.nodes.find(node => node.name === 'Renamed Entry').id], emptyAction: 'reject' };
    await setCandidate(pool);
    await save('template', stringify(poolTemplate));
    await publish('verified');
    assert.equal(outputLand()['dialer-proxy'], 'Entry Pool');
    await expect(200, '/api/sub/first', 'PATCH', { content: JSON.stringify({ proxies: [nodes[1]] }) });
    await mustPreserve('verified', verifiedSnapshot, /E_UNVERIFIED_ENTRY/);
    await setFirst(alice);
    delete pool.groups['Entry Pool'];
    poolTemplate['proxy-groups'].at(-1).proxies = ['Unsafe inner'];
    poolTemplate['proxy-groups'].push({ name: 'Unsafe inner', type: 'select', filter: '^none$',
      'include-all-proxies': true, 'empty-fallback': 'DIRECT' });
    await setCandidate(pool);
    await save('template', stringify(poolTemplate));
    await mustPreserve('verified', verifiedSnapshot, /E_UNVERIFIED_ENTRY/);
    assert.equal(outputLand()['dialer-proxy'], 'Entry Pool');
    poolTemplate.proxies = [{ name: 'Unnamed direct route', type: 'direct' }];
    poolTemplate['proxy-groups'].at(-1).proxies = ['Unnamed direct route'];
    for (const key of ['include-all-proxies', 'filter', 'empty-fallback']) delete poolTemplate['proxy-groups'].at(-1)[key];
    await save('template', stringify(poolTemplate));
    await mustPreserve('verified', verifiedSnapshot, /E_UNVERIFIED_ENTRY/);
    await setCandidate(rebound);
    await save('template', stringify(protectedTemplate));
    await publish('verified');
    assert.equal(outputLand()['dialer-proxy'], 'Renamed Entry');
    console.log('PW-01/02: explicit binding retained across rename/observation changes, faults made zero writes and explicit rebind recovered with native/managed/nested groups');

    await setFirst();
    nodes[2] = savedLand;
    await propertyEvidence('off');
    await setCandidate(verifiedPolicy);
    await save('template', baseTemplate);
    await expect(201, '/api/subs', 'POST', { name: 'independent-url', source: 'remote', url: stubApi + '/second-url' });
    const independentSources = on => expect(200, '/api/collection/sources', 'PATCH', {
      subscriptions: ['first', 'second', 'third', ...(on ? ['independent-url'] : [])],
    });
    for (const [name, path] of [['generated', '/api/file/snapshot'], ['verified', verifiedSnapshot]]) {
      await publish(name);
      const sourcePatch = change => expect(200, '/api/sub/second', 'PATCH', change);
      await sourcePatch({ url: stubApi + '/source\n' + stubApi + '/second-url' });
      await publish(name);
      assert.ok(parse(files.get(name).content).proxies.some(node => node.name === 'Other URL'));
      sourceIssue = 'maintenance';
      await publish(name);
      assert.ok(parse(files.get(name).content).proxies.some(node => node.name === 'Other URL'));
      await sourcePatch({ url: stubApi + '/source' });
      await independentSources(true);
      await publish(name);
      assert.ok(parse(files.get(name).content).proxies.some(node => node.name === 'Other URL'));
      sourceIssue = 'empty';
      await mustPreserve(name, path);
      sourceIssue = 'html';
      await mustPreserve(name, path, /E_COLLECTION_INCOMPLETE/);
      sourceIssue = undefined;
      sourceFail = true;
      await mustPreserve(name, path);
      sourceFail = false;
      await publish(name);
      assert.ok(parse(files.get(name).content).proxies.some(node => node.name === 'Other URL'));
      await independentSources(false);
      await sourcePatch({ process: [{ type: 'Regex Filter', args: { regex: ['.*'], keep: false } }] });
      await publish(name);
      assert.ok(parse(files.get(name).content).proxies.every(node => node.name !== savedLand.name));
      await sourcePatch({ process: [] });
      extraSourceNodes = [{ ...savedFirst, name: 'Other temporary', port: 19481 }];
      await publish(name);
      assert.ok(parse(files.get(name).content).proxies.some(node => node.name === 'Other temporary'));
      extraSourceNodes = [];
      await publish(name);
      assert.ok(!parse(files.get(name).content).proxies.some(node => node.name === 'Other temporary'));
    }
    const protection = `
async function operator(proxies) {
  const counts = scriptResourceCache.get('pw-detector-counts') ?? { protected: 0, ordinary: 0, runs: 0 };
  counts.runs++;
  for (const node of proxies) {
    // This check stands before either the detector or its measurement cache.
    if (node._subName === 'second') continue;
    const key = 'pw-detector-fixture:' + node.server + ':' + node.port;
    if (!scriptResourceCache.get(key)) {
      const detectWithoutNetwork = candidate => {
        counts[candidate._subName === 'second' ? 'protected' : 'ordinary']++;
      };
      detectWithoutNetwork(node);
      scriptResourceCache.set(key, true, 60000);
    }
  }
  scriptResourceCache.set('pw-detector-counts', counts, 60000);
  return proxies;
}
`;
    await local('detector-counts', 'counts', [{
      type: 'Script Operator', args: { mode: 'script', content: "$content = JSON.stringify(scriptResourceCache.get('pw-detector-counts'));" },
    }]);
    const counts = async () => JSON.parse(await expect(200, '/api/file/detector-counts'));
    await expect(200, '/api/collection/sources', 'PATCH', {
      process: [{ type: 'Script Operator', args: { mode: 'script', content: protection } }],
    });
    await publish('generated');
    const cold = await counts();
    assert.ok(cold.ordinary > 0);
    assert.equal(cold.protected, 0);
    await expect(200, '/api/file/snapshot');
    await expect(200, '/api/file/snapshot');
    assert.deepEqual(await counts(), cold);
    await publish('generated');
    assert.deepEqual(await counts(), { ...cold, runs: cold.runs + 1 });
    nodes[2] = { ...savedLand, name: 'Renamed protected source node' };
    assert.equal((await inspectCurrent()).nodes.find(node => node.id === owner).name, nodes[2].name);
    const inspected = await counts();
    assert.deepEqual(inspected, { ...cold, runs: cold.runs + 2 });
    const countBefore = uploads;
    await expect(200, '/api/artifact/generated', 'PATCH', { sync: true, cron: '*/2 * * * * *' });
    await waitFor(() => uploads > countBefore);
    await expect(200, '/api/artifact/generated', 'PATCH', { sync: false });
    assert.ok((await counts()).runs > inspected.runs);
    assert.equal((await counts()).protected, 0);
    assert.equal((await counts()).ordinary, cold.ordinary);
    assert.ok(parse(files.get('generated').content).proxies.some(node => node.name === nodes[2].name));
    nodes[2] = savedLand;
    await propertyEvidence('off');
    await publish('generated');
    console.log('PW-09: zero-network detector respected pre-cache source exclusion on cold/hot runs, rename, inspect and scheduled sync; snapshot ran no operators');
    console.log('PW-03: with and without Mihomo validation, HTML and HTTP errors made zero writes; multipart, native omission, independent sources, deliberate filtering and deletion exercised');
  }
  for (const [kind, attrs] of [['proxy-providers', {}], ['rule-providers', { behavior: 'domain' }]]) {
    const definition = { type: 'http', ...attrs, url: `${stubApi}/provider-fixture`, proxy: 'Renamed route' };
    const providerTemplate = { ...parse(baseTemplate), [kind]: { Download: definition } };
    const priorFile = files.get('verified').content;
    const priorSnapshot = await expect(200, verifiedSnapshot);
    const priorWrites = uploads;
    await save('template', stringify(providerTemplate));
    const invalid = await expect(500, '/api/sync/artifact/verified');
    assert.ok(invalid.includes(`E_PROVIDER_PROXY: ${kind}.Download.proxy`));
    assert.doesNotMatch(invalid, /provider-fixture|127\.0\.0\.1/);
    assert.equal(uploads, priorWrites);
    assert.equal(files.get('verified').content, priorFile);
    assert.equal(await expect(200, verifiedSnapshot), priorSnapshot);
    definition.proxy = 'Daily';
    await save('template', stringify(providerTemplate));
    await expect(200, '/api/sync/artifact/verified');
    assert.deepEqual(parse(files.get('verified').content)[kind].Download, definition);
  }
  await save('template', baseTemplate);
  await expect(200, '/api/sync/artifact/verified');
  assert.equal(files.get('verified').content, good);
  console.log('M2 provider downloads: invalid names preserved the published file and snapshot; restoring valid names allowed sync');
  const previousUploads = uploads;
  const verifiedPreview = await expect(200, verifiedSnapshot);
  const nativeInvalid = { ...parse(baseTemplate), dns: 'invalid fixture DNS' };
  await save('template', stringify(nativeInvalid));
  assert.match(await expect(500, '/api/preview/file', 'POST', verifiedFile), /E_MIHOMO_INVALID/);
  const failedCandidate = await expect(500, '/api/sync/artifact/verified');
  assert.match(failedCandidate, /E_MIHOMO_INVALID/);
  assert.doesNotMatch(failedCandidate, /invalid fixture DNS/);
  assert.equal(uploads, previousUploads);
  assert.equal(files.get('verified').content, good);
  assert.equal(await expect(200, '/api/file/approved-copy'), good);
  assert.equal(await expect(200, verifiedSnapshot), verifiedPreview);
  assert.equal(parse(await expect(200, '/api/file/output')).dns, nativeInvalid.dns);
  assert.equal(await expect(200, verifiedSnapshot), verifiedPreview);
  verifiedPolicy.groups.Daily = { ...verifiedPolicy.groups.Daily, mode: 'hybrid', exclude: [byName.get('Beta')] };
  verifiedPolicy.revision++;
  await save('verified-policy', JSON.stringify(verifiedPolicy));
  await expect(200, '/api/artifact/verified', 'PATCH', { sync: true, cron: '*/2 * * * * *' });
  await stopBackend();
  logs = '';
  backend = startBackend(testMihomo);
  await ready();
  assert.match(logs, /\[ARTIFACT CRON\] verified .*scheduled/);
  await waitFor(() => /\[ARTIFACT CRON\] verified .*error:.*E_MIHOMO_INVALID/.test(logs));
  assert.equal(uploads, previousUploads);
  assert.equal(files.get('verified').content, good);
  assert.equal(await expect(200, verifiedSnapshot), verifiedPreview);
  await save('template', baseTemplate);
  await waitFor(() => uploads > previousUploads);
  await expect(200, '/api/artifact/verified', 'PATCH', { sync: false });
  const restartedOutput = files.get('verified').content;
  assert.notEqual(restartedOutput, good);
  assert.deepEqual(parse(restartedOutput)['proxy-groups'][0].proxies, ['Added', 'Alpha', 'Landed']);
  const timeoutPreview = await expect(200, verifiedSnapshot);
  assert.equal(JSON.parse(timeoutPreview).revision, verifiedPolicy.revision);
  await checkMihomo(restartedOutput);
  console.log('M2 restart: stored cron rejected the invalid candidate without replacing the artifact or snapshot; after repair it published the saved policy');

  const timeoutUploads = uploads;
  await save('template', stringify({ ...parse(baseTemplate), 'unified-delay': true }));
  await writeFile(stallNext, 'stall');
  await expect(200, '/api/artifact/verified', 'PATCH', { sync: true, cron: '*/4 * * * * *' });
  let stalled;
  await waitFor(async () => {
    stalled = await readFile(stallRecord, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    return stalled?.endsWith('\n') && stalled.trim().split('\n').length === 2;
  });
  const [pidText, tempConfig] = stalled.trim().split('\n');
  const pid = Number(pidText);
  assert.ok(Number.isInteger(pid) && pid > 1);
  await waitFor(() => /\[ARTIFACT CRON\] verified \*\/4 .*skipped: previous run is still running/.test(logs));
  assert.equal(uploads, timeoutUploads);
  assert.equal(files.get('verified').content, restartedOutput);
  await waitFor(() => /\[ARTIFACT CRON\] verified \*\/4 .*error:.*E_MIHOMO_TIMEOUT/.test(logs), 14_000);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await assert.rejects(stat(tempConfig), { code: 'ENOENT' });
  assert.equal(await expect(200, verifiedSnapshot), timeoutPreview);
  assert.equal(uploads, timeoutUploads);
  assert.equal(files.get('verified').content, restartedOutput);
  await waitFor(() => uploads > timeoutUploads);
  await expect(200, '/api/artifact/verified', 'PATCH', { sync: false });
  const recovered = files.get('verified').content;
  assert.equal(parse(recovered)['unified-delay'], true);
  assert.notEqual(recovered, restartedOutput);
  await checkMihomo(recovered);
  await save('template', baseTemplate);
  console.log('M2 Mihomo timeout: cron skipped overlap, terminated the stalled check, kept old bytes and resumed automatically');

  const qualityOptions = { profileId: 'quality', collection: 'quality-sources', policyFile: 'quality-policy', admission: 'quality' };
  const qualityPolicy = { ...JSON.parse(await readProject('test/fixtures/policy.json')), profileId: 'quality' };
  await local('quality-policy', JSON.stringify(qualityPolicy));
  await local('quality-output', 'generate', operator('generate', qualityOptions));
  await local('quality-snapshot', 'snapshot', operator('snapshot', qualityOptions));
  const attributePolicy = { ...qualityPolicy, profileId: 'attribute-check', groups: { Daily: {
    mode: 'auto', emptyAction: 'reject', match: { anyOf: [
      { countryIn: ['JP'] }, { ipTypeIn: ['residential'] }, { native: 'yes' }, { dualIsp: 'yes' },
    ] },
  } } };
  await local('attribute-policy', JSON.stringify(attributePolicy));
  await local('attribute-output', 'generate', operator('generate', {
    ...qualityOptions, profileId: attributePolicy.profileId, policyFile: 'attribute-policy', admission: 'upstream',
  }));
  const qualityProcess = (cacheKey, entry = '', cacheTtl = 60_000) => [{ type: 'Script Operator', args: { mode: 'script', content: `
    async function operator(proxies) {
      const key = ${JSON.stringify(cacheKey)};
      const entry = ${JSON.stringify(entry)};
      let evidence = scriptResourceCache.get(key);
      if (!evidence) {
        const response = await $substore.http.get(${JSON.stringify(stubApi + '/quality')});
        evidence = JSON.parse(response.body);
        scriptResourceCache.set(key, evidence, ${cacheTtl});
      }
      const transformed = proxies.map(proxy => ({ ...proxy, ...(entry && proxy.name === 'Alpha' ? { 'underlying-proxy': entry } : {}) }));
      const native = ProxyUtils.produce(structuredClone(transformed), 'mihomo', 'internal');
      const crypto = globalThis.process.getBuiltinModule('node:crypto');
      const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
      const canon = value => Array.isArray(value) ? value.map(canon) : value && typeof value === 'object' ?
        Object.fromEntries(Object.keys(value).filter(k => !k.startsWith('_') && value[k] != null).sort().map(k => [k, canon(value[k])])) : value;
      const ids = new Map(native.map(({ name, 'dialer-proxy': front, ...connection }) => {
        connection.port = Number(connection.port);
        connection.server = connection.server.trim().toLowerCase();
        return [name, 'n1-' + hash(['native-sha256-v1', canon(connection)])];
      }));
      return transformed.map(proxy => {
        const front = proxy['underlying-proxy'];
        const route = [ids.get(proxy.name), ...(front ? [ids.get(front)] : [])];
        return { ...proxy, _pw: { ...evidence, schemaVersion: 1, provider: 'contract-fixture',
          simulated: false, path: front ? 'chain' : 'direct', pathId: hash(route),
          riskModel: 'contract.v1', accepted: proxy.type !== 'ss', attributes: {
            country: 'JP', ipType: 'residential', native: 'yes', dualIsp: 'yes', riskScore: proxy.type === 'ss' ? 95 : 25,
          } } };
      });
    }
  ` } }];
  await expect(201, '/api/collections', 'POST', {
    name: 'quality-sources', subscriptions: ['first'], process: qualityProcess('test-quality-original', '', 9000),
  });
  await expect(201, '/api/artifacts', 'POST', {
    name: 'quality-generated', source: 'quality-output', type: 'file', platform: 'ClashMeta', sync: false, upload: true,
  });
  const qualityConfig = await config('quality-output');
  assert.deepEqual(qualityConfig.proxies.map(proxy => proxy.name), ['Alpha']);
  assert.deepEqual((await config('attribute-output'))['proxy-groups'][0].proxies, ['Alpha']);
  assert.equal(Object.hasOwn(qualityConfig.proxies[0], '_pw'), false);
  const qualitySnapshot = await expect(200, '/api/file/quality-snapshot');
  assert.deepEqual(JSON.parse(qualitySnapshot).nodes.map(node => [node.name, node.eligibility.accepted]), [
    ['Alpha', true], ['Beta', false],
  ]);
  assert.equal(await expect(200, '/api/file/quality-snapshot'), qualitySnapshot);
  await expect(200, '/api/sync/artifact/quality-generated');
  assert.equal(qualityRequests, 1);
  const qualityGood = files.get('quality-generated').content;
  const qualityUploads = uploads;
  const lastGoodPreview = await expect(200, '/api/file/quality-snapshot');
  const legacySample = await readProject('test/fixtures/practice-quality.js');
  for (const [tag, process] of [
    ['legacy', qualityProcess('test-quality-original', '', 9000).map(operation => ({
      ...operation, args: { ...operation.args, content: operation.args.content.replace('schemaVersion: 1', 'schemaVersion: undefined') },
    }))],
    ['old-practice', [{ type: 'Script Operator', args: { mode: 'script', content: legacySample } }]],
    ['reference', [{ type: 'Script Operator', args: { mode: 'script', content: await readProject('dist/quality-reference.js') } }]],
  ]) {
    if (tag !== 'legacy') {
      if (tag === 'old-practice') await expect(201, '/api/subs', 'POST', { name: 'audit-practice', source: 'local', content: await readProject('test/fixtures/practice-a.yaml') });
    }
    await expect(200, '/api/collection/quality-sources', 'PATCH', { subscriptions: tag === 'legacy' ? ['first'] : ['audit-practice'], process });
    assert.match(await expect(500, '/api/sync/artifact/quality-generated'), /E_QUALITY_EVIDENCE/);
    assert.equal(uploads, qualityUploads);
    assert.equal(files.get('quality-generated').content, qualityGood);
    assert.equal(await expect(200, '/api/file/quality-snapshot'), lastGoodPreview);
  }
  await expect(200, '/api/collection/quality-sources', 'PATCH', { subscriptions: ['first'], process: qualityProcess('test-quality-original', '', 9000) });
  console.log('F3: independently shaped live fixture passed; legacy and both practice operators left the published bytes and snapshot unchanged');
  await stopBackend();
  logs = '';
  backend = startBackend(testMihomo);
  await ready();
  assert.equal(await expect(200, '/api/file/quality-snapshot'), lastGoodPreview);
  assert.deepEqual((await config('attribute-output'))['proxy-groups'][0].proxies, ['Alpha']);
  assert.equal(qualityRequests, 1);
  await delay(Math.max(0, qualityExpiresAt - Date.now() + 25));
  assert.match(await expect(500, '/api/sync/artifact/quality-generated'), /E_QUALITY_EVIDENCE/);
  assert.equal(qualityRequests, 1);
  assert.equal(uploads, qualityUploads);
  assert.equal(files.get('quality-generated').content, qualityGood);
  assert.equal(await expect(200, '/api/file/quality-snapshot'), lastGoodPreview);
  const expiredAttributes = await config('attribute-output');
  assert.deepEqual(expiredAttributes.proxies.map(proxy => proxy.name), ['Alpha']);
  assert.deepEqual(expiredAttributes['proxy-groups'][0].proxies, ['REJECT']);
  await expect(200, '/api/artifact/quality-generated', 'PATCH', { sync: true, cron: '*/2 * * * * *' });
  await waitFor(() => uploads > qualityUploads, 12_000);
  await expect(200, '/api/artifact/quality-generated', 'PATCH', { sync: false });
  assert.deepEqual((await config('attribute-output'))['proxy-groups'][0].proxies, ['Alpha']);
  assert.equal(qualityRequests, 2);
  assert.equal(uploads, qualityUploads + 1);
  assert.equal(files.get('quality-generated').content, qualityGood);
  assert.notEqual(await expect(200, '/api/file/quality-snapshot'), lastGoodPreview);
  await checkMihomo(files.get('quality-generated').content);
  console.log('M2 detection cache: restart reused one measurement, stale evidence blocked output, and native expiry remeasured and recovered via cron');

  const providerTemplate = parse(baseTemplate);
  providerTemplate['proxy-providers'] = { External: { type: 'inline', payload: [nodes[1]] } };
  providerTemplate['proxy-groups'].push({ name: 'Provider Pool', type: 'select', use: ['External'] });
  providerTemplate.rules.unshift('MATCH,Provider Pool');
  await save('template', stringify(providerTemplate));
  assert.match(await expect(500, '/api/sync/artifact/quality-generated'), /E_PROVIDER_BYPASSES_ADMISSION/);
  assert.equal(uploads, qualityUploads + 1);
  assert.equal(files.get('quality-generated').content, qualityGood);
  await save('template', baseTemplate);
  console.log('M2 quality: expired attributes stopped matching groups, and failed strict admission preserved the published output');

  qualityLifetime = 30_000;
  await expect(200, '/api/collection/quality-sources', 'PATCH', {
    subscriptions: ['first', 'third'], process: qualityProcess('test-quality-before-binding'),
  });
  attributePolicy.groups.Daily.match.anyOf = [{ nameContains: ['Alpha'], countryIn: ['JP'], maxRisk: 30, riskModel: 'contract.v1' }];
  await save('attribute-policy', JSON.stringify(attributePolicy));
  assert.deepEqual((await config('attribute-output'))['proxy-groups'][0].proxies, ['Alpha']);
  await expect(200, '/api/sync/artifact/quality-generated');
  const measuredGood = files.get('quality-generated').content;
  const preBindingSnapshot = await expect(200, '/api/file/quality-snapshot');
  const beforeBinding = new Map(JSON.parse(preBindingSnapshot).nodes.map(node => [node.name, node.id]));
  const requestsBeforeBinding = qualityRequests;
  const writesBeforeBinding = uploads;
  const chains = { overrides: { [beforeBinding.get('Alpha')]: { kind: 'node', id: beforeBinding.get('Added') } } };
  await save('attribute-policy', JSON.stringify({ ...attributePolicy, chains }));
  const afterBinding = await config('attribute-output');
  assert.deepEqual(afterBinding['proxy-groups'][0].proxies, ['REJECT']);
  assert.equal(afterBinding.proxies.find(proxy => proxy.name === 'Alpha')['dialer-proxy'], 'Added');
  await save('quality-policy', JSON.stringify({ ...qualityPolicy, chains }));
  assert.match(await expect(500, '/api/sync/artifact/quality-generated'), /E_QUALITY_PATH/);
  assert.equal(qualityRequests, requestsBeforeBinding);
  assert.equal(uploads, writesBeforeBinding);
  assert.equal(files.get('quality-generated').content, measuredGood);
  assert.equal(await expect(200, '/api/file/quality-snapshot'), preBindingSnapshot);

  await expect(200, '/api/collection/quality-sources', 'PATCH', { process: qualityProcess('test-quality-measured-with-binding', 'Added') });
  await expect(200, '/api/sync/artifact/quality-generated');
  assert.equal(qualityRequests, requestsBeforeBinding + 1);
  const remeasured = files.get('quality-generated').content;
  assert.equal(parse(remeasured).proxies.find(proxy => proxy.name === 'Alpha')['dialer-proxy'], 'Added');
  await checkMihomo(remeasured);
  assert.deepEqual((await config('attribute-output'))['proxy-groups'][0].proxies, ['Alpha']);
  console.log('M2 quality path: old evidence stopped matching, strict sync retained its old file, and upstream remeasurement restored both paths');

  const uuid = '00000000-0000-4000-8000-000000000001';
  const otherUuid = '00000000-0000-4000-8000-000000000002';
  const fixtureEndpoint = { server: '127.0.0.1', port: 19440 };
  const protocolCases = [
    {
      node: { ...fixtureEndpoint, name: 'Fixture VLESS', type: 'vless', uuid, network: 'ws', udp: true, 'ws-opts': { path: '/a' } },
      auth: { uuid: otherUuid }, transport: { 'ws-opts': { path: '/b' } },
    },
    {
      node: { ...fixtureEndpoint, name: 'Fixture VMess', type: 'vmess', uuid, alterId: 0, cipher: 'auto', network: 'ws', udp: true,
        'ws-opts': { path: '/a', headers: { _fixture_route: 'fixture-header-a' } } },
      auth: { uuid: otherUuid }, transport: { 'ws-opts': { path: '/a', headers: { _fixture_route: 'fixture-header-b' } } },
    },
    {
      node: { ...fixtureEndpoint, name: 'Fixture Hysteria2', type: 'hysteria2', password: 'fixture-a', obfs: 'salamander', 'obfs-password': 'fixture-obfs-a' },
      auth: { password: 'fixture-b' }, transport: { 'obfs-password': 'fixture-obfs-b' },
    },
  ];
  const baseNodes = protocolCases.map(({ node }) => node);
  const alternatives = protocolCases.flatMap(({ node, auth, transport }) => [
    { ...node, ...auth, name: `${node.name} Auth` },
    { ...node, ...transport, name: `${node.name} Transport` },
  ]);
  extraSourceNodes = [...baseNodes, ...alternatives];
  await save('template', baseTemplate);
  const identityPolicy = JSON.parse(await readProject('test/fixtures/policy.json'));
  await save('policy', JSON.stringify(identityPolicy));
  const variants = await config();
  for (const protocol of ['Fixture VLESS', 'Fixture VMess']) {
    assert.equal(variants.proxies.find(proxy => proxy.name === protocol).udp, true, protocol);
  }
  for (const [name, header] of [['Fixture VMess', 'fixture-header-a'], ['Fixture VMess Transport', 'fixture-header-b']]) {
    assert.equal(variants.proxies.find(proxy => proxy.name === name)['ws-opts'].headers._fixture_route, header);
  }
  assert.doesNotMatch(await expect(200, '/api/file/snapshot'), /_fixture_route|fixture-header-[ab]/);
  async function currentIds() {
    const snapshot = JSON.parse(await expect(200, '/api/file/snapshot'));
    return new Map(snapshot.nodes.map(node => [node.name, node.id]));
  }
  const ids = await currentIds();
  for (const node of extraSourceNodes) assert.match(ids.get(node.name), /^n1-[0-9a-f]{64}$/);
  assert.equal(new Set(extraSourceNodes.map(node => ids.get(node.name))).size, extraSourceNodes.length);
  assert.equal(ids.get('Alpha'), byName.get('Alpha'));
  identityPolicy.groups.Daily = { mode: 'hybrid', match: { anyOf: [{ protocolIn: ['socks5'] }] },
    include: baseNodes.map(node => ids.get(node.name)) };
  identityPolicy.chains = { overrides: Object.fromEntries(baseNodes.map(node => [
    ids.get(node.name), { kind: 'node', id: ids.get('Alpha') },
  ])) };
  identityPolicy.revision++;
  await save('policy', JSON.stringify(identityPolicy));
  const priorProtectedPreview = await expect(200, '/api/file/snapshot');
  extraSourceNodes = alternatives;
  assert.match(await expect(500, '/api/file/output'), /E_CHAIN_BINDING_OWNER/);
  assert.equal(await expect(200, '/api/file/snapshot'), priorProtectedPreview);
  const renamed = baseNodes.map(node => ({ ...node, name: `${node.name} Renamed` }));
  extraSourceNodes = [...alternatives, ...renamed].reverse();
  const restored = await config();
  const restoredIds = await currentIds();
  for (const [index, node] of renamed.entries()) {
    assert.equal(restoredIds.get(node.name), ids.get(baseNodes[index].name));
    assert.ok(restored['proxy-groups'][0].proxies.includes(node.name));
    assert.equal(restored.proxies.find(proxy => proxy.name === node.name)['dialer-proxy'], 'Alpha');
  }
  console.log('M1 VLESS, VMess and Hysteria2: authentication and transport have separate IDs, and saved grouping and dialers survive disappearance and rename');

  sourceIssue = 'hysteria-hopping';
  const freshPolicy = JSON.parse(await readProject('test/fixtures/policy.json'));
  await save('policy', JSON.stringify(freshPolicy));
  const firstHop = (await config()).proxies.find(proxy => proxy.name === 'Fixture Hopping');
  assert.equal(firstHop.ports, '19440-19469');
  assert.ok(firstHop.port >= 19440 && firstHop.port <= 19469);
  const hopIds = await currentIds();
  const hopId = hopIds.get('Fixture Hopping');
  assert.match(hopId, /^n1-[a-f0-9]{64}$/);
  freshPolicy.groups.Daily = { mode: 'manual', members: [hopId] };
  freshPolicy.chains = { overrides: { [hopId]: { kind: 'node', id: hopIds.get('Alpha') } } };
  await save('policy', JSON.stringify(freshPolicy));
  hopBasePort = firstHop.port === 19441 ? 19442 : 19441;
  const refresh = await config();
  const nextHop = refresh.proxies.find(proxy => proxy.name === 'Fixture Hopping');
  assert.equal(nextHop.port, hopBasePort);
  assert.notEqual(nextHop.port, firstHop.port);
  assert.equal(nextHop.ports, firstHop.ports);
  assert.equal((await currentIds()).get('Fixture Hopping'), hopId);
  assert.deepEqual(refresh['proxy-groups'][0].proxies, ['Fixture Hopping']);
  assert.equal(nextHop['dialer-proxy'], 'Alpha');
  sourceIssue = undefined;
  console.log('M1 Hysteria2 port hopping: the same effective port range kept its ID, manual member and dialer after refresh');

  // Keep the three profiles independent so a healthy candidate cannot refresh another profile's snapshot.
  const batchProfiles = ['batch-normal', 'batch-structure', 'batch-mihomo'];
  for (const name of batchProfiles) {
    const templateFile = `${name}-template`;
    const policyFile = `${name}-policy`;
    const batchPolicy = { ...JSON.parse(await readProject('test/fixtures/policy.json')), profileId: name };
    await local(templateFile, baseTemplate);
    await local(policyFile, JSON.stringify(batchPolicy));
    await local(name, 'generate', operator('generate', { profileId: name, templateFile, policyFile, validation: 'mihomo' }));
    await expect(201, '/api/artifacts', 'POST', { name, source: name, type: 'file', platform: 'ClashMeta', sync: true, upload: true });
  }
  const batchPath = '/api/sync/artifacts';
  const batchBytes = () => batchProfiles.map(name => files.get(name)?.content);
  await expect(200, batchPath);
  const healthyBatch = batchBytes();
  for (const candidate of healthyBatch) await checkMihomo(candidate);

  const changed = { ...parse(baseTemplate), 'unified-delay': true };
  const invalidGraph = { ...parse(baseTemplate), rules: ['MATCH,MissingOutbound'] };
  await save('batch-normal-template', stringify(changed));
  await save('batch-structure-template', stringify(invalidGraph));
  await save('batch-mihomo-template', stringify(nativeInvalid));
  const initialWrites = uploads;
  const mixed = browserTest
    ? await (await import('./check-browser.mjs')).checkBatchSync({ api, origin })
    : await request(batchPath);
  assert.equal(mixed.status, 500);
  assert.match(mixed.text, /FAILED_TO_SYNC_ARTIFACTS/);
  assert.match(mixed.text, /成功 1 个, 失败 2 个/);
  assert.equal(uploads, initialWrites + 1);
  assert.deepEqual(lastUpload, { method: 'PATCH', names: ['batch-normal'] });
  const partial = batchBytes();
  assert.deepEqual(partial.slice(1), healthyBatch.slice(1));
  assert.notEqual(partial[0], healthyBatch[0]);
  assert.equal(parse(partial[0])['unified-delay'], true);
  await checkMihomo(partial[0]);

  await save('batch-normal-template', stringify(invalidGraph));
  const allFailed = await expect(500, batchPath);
  assert.match(allFailed, /FAILED_TO_SYNC_ARTIFACTS/);
  assert.equal(uploads, initialWrites + 1);
  assert.deepEqual(batchBytes(), partial);
  for (const name of batchProfiles) await save(`${name}-template`, baseTemplate);
  await expect(200, batchPath);
  assert.deepEqual(batchBytes(), healthyBatch);
  console.log('M2 batch sync: mixed failure uploaded only the valid file, all failures made no write, and repair restored all baselines');

  const inputProfile = 'input-check';
  const remoteNames = { templateFile: 'input-remote-template', policyFile: 'input-remote-policy' };
  Object.assign(inputContents, { templateFile: baseTemplate,
    policyFile: JSON.stringify({ ...JSON.parse(await readProject('test/fixtures/policy.json')), profileId: inputProfile }) });
  for (const [role, name] of Object.entries(remoteNames)) {
    await expect(201, '/api/files', 'POST', { name, source: 'remote', url: stubApi + inputPaths[role], noCache: true });
  }
  const inputOptions = { profileId: inputProfile, ...remoteNames, validation: 'mihomo' };
  await local('input-output', 'generate', operator('generate', inputOptions));
  await local('input-snapshot', 'last successful snapshot', operator('snapshot', inputOptions));
  await expect(201, '/api/artifacts', 'POST', {
    name: 'input-check', source: 'input-output', type: 'file', platform: 'ClashMeta', sync: false, upload: true,
  });
  const inputSync = '/api/sync/artifact/input-check';
  await expect(200, inputSync);
  const expectedInputFile = files.get(inputProfile).content;
  const expectedInputSnapshot = await expect(200, '/api/file/input-snapshot');
  const beforeInputFailure = uploads;

  for (const role of Object.keys(remoteNames)) {
    failedInput = role;
    const rejected = await expect(500, inputSync);
    assert.ok(rejected.includes(`E_SOURCE_FILE: ${role}`));
    assert.doesNotMatch(rejected, /fixture-files|private-template|private-policy|127\.0\.0\.1/);
    assert.equal(uploads, beforeInputFailure);
    assert.equal(files.get(inputProfile).content, expectedInputFile);
    assert.equal(await expect(200, '/api/file/input-snapshot'), expectedInputSnapshot);
  }
  failedInput = undefined;
  const policyFilePath = `/api/file/${remoteNames.policyFile}`;
  const policyUrl = stubApi + inputPaths.policyFile;
  await expect(200, policyFilePath, 'PATCH', { url: `${policyUrl}\n${policyUrl}` });
  assert.match(await expect(500, inputSync), /E_SOURCE_FILE: policyFile/);
  assert.equal(uploads, beforeInputFailure);
  assert.equal(files.get(inputProfile).content, expectedInputFile);
  await expect(200, policyFilePath, 'PATCH', { url: policyUrl });
  inputContents.templateFile = stringify(changed);
  await expect(200, inputSync);
  const recoveredInput = files.get(inputProfile).content;
  assert.equal(parse(recoveredInput)['unified-delay'], true);
  assert.notEqual(recoveredInput, expectedInputFile);
  await checkMihomo(recoveredInput);
  console.log('M2 source files: policy and template read failures kept the previous output, with a successful retry after repair');

  const scriptName = 'release-script';
  const scriptArgs = { profileId: scriptName, templateFile: 'template', policyFile: 'release-policy', collection: 'sources',
    validation: 'mihomo' };
  const priorPath = '/fixture-scripts/v1/policy.js';
  const nextPath = '/fixture-scripts/v2/policy.js';
  const priorScript = { content: script, requests: 0 };
  const upgradeLabel = '# Synthetic script version 2';
  const nextScript = { content: `${script}\n$content = ${JSON.stringify(upgradeLabel + '\n')} + $content;\n`,
    requests: 0, unavailable: true };
  remoteScripts.set(priorPath, priorScript);
  remoteScripts.set(nextPath, nextScript);
  const fromLink = (path, suffix = '') => `${stubApi}${path}#${new URLSearchParams(scriptArgs)}${suffix}`;
  const remoteOperator = content => [{ type: 'Script Operator', args: { mode: 'link', content } }];
  await local('release-policy', JSON.stringify({ ...JSON.parse(await readProject('test/fixtures/policy.json')), profileId: scriptName }));
  await local(scriptName, 'generate', remoteOperator(fromLink(priorPath)));
  await local('release-snapshot', 'last successful snapshot', operator('snapshot', scriptArgs));
  await expect(201, '/api/artifacts', 'POST', { name: scriptName, source: scriptName, type: 'file', platform: 'ClashMeta',
    sync: false, upload: true });
  const syncScript = `/api/sync/artifact/${scriptName}`;
  const editLink = browserTest
    ? link => import('./check-browser.mjs').then(({ checkRemoteScriptLink }) => checkRemoteScriptLink({ api, origin, name: scriptName, link }))
    : link => expect(200, `/api/file/${scriptName}`, 'PATCH', { process: remoteOperator(link) });
  await expect(200, syncScript);
  const priorOutput = files.get(scriptName).content;
  assert.equal(priorScript.requests, 1);
  await checkMihomo(priorOutput);
  priorScript.unavailable = true;
  assert.equal(await expect(200, `/api/file/${scriptName}`), priorOutput);
  assert.equal(priorScript.requests, 1);

  await editLink(fromLink(nextPath));
  const lastGoodScriptPreview = await expect(200, '/api/file/release-snapshot');
  const priorScriptUploads = uploads;
  await expect(200, `/api/artifact/${scriptName}`, 'PATCH', { sync: true, cron: '*/2 * * * * *' });
  await waitFor(() => /\[ARTIFACT CRON\] release-script .*error:.*无法下载脚本/.test(logs));
  assert.ok(nextScript.requests > 0);
  assert.equal(uploads, priorScriptUploads);
  assert.equal(files.get(scriptName).content, priorOutput);
  assert.equal(await expect(200, '/api/file/release-snapshot'), lastGoodScriptPreview);
  nextScript.unavailable = false;
  await waitFor(() => files.get(scriptName).content.startsWith(upgradeLabel));
  await expect(200, `/api/artifact/${scriptName}`, 'PATCH', { sync: false });
  const upgradedOutput = files.get(scriptName).content;
  assert.deepEqual(parse(upgradedOutput), parse(priorOutput));
  await checkMihomo(upgradedOutput);

  nextScript.unavailable = true;
  const warmRequests = nextScript.requests;
  assert.equal(await expect(200, `/api/file/${scriptName}`), upgradedOutput);
  assert.equal(nextScript.requests, warmRequests);
  await editLink(fromLink(nextPath, '#noCache'));
  const beforeBypass = uploads;
  const beforeBypassPreview = await expect(200, '/api/file/release-snapshot');
  assert.match(await expect(500, syncScript), /无法下载脚本/);
  assert.ok(nextScript.requests > warmRequests);
  assert.equal(uploads, beforeBypass);
  assert.equal(files.get(scriptName).content, upgradedOutput);
  assert.equal(await expect(200, '/api/file/release-snapshot'), beforeBypassPreview);

  priorScript.unavailable = false;
  await editLink(fromLink(priorPath, '#noCache'));
  await expect(200, syncScript);
  assert.ok(priorScript.requests > 1);
  assert.equal(files.get(scriptName).content, priorOutput);
  console.log('M2 remote script: a new fixed URL was isolated from the old cache; its outage preserved the old bytes, cron recovered, and rollback restored the exact baseline');

  const overlapName = 'sync-overlap';
  const overlapPolicy = { ...JSON.parse(await readProject('test/fixtures/policy.json')), profileId: overlapName };
  const overlapOptions = { profileId: overlapName, templateFile: 'overlap-template', policyFile: 'overlap-policy', validation: 'mihomo' };
  await local('overlap-template', baseTemplate);
  await local('overlap-policy', JSON.stringify(overlapPolicy));
  await local(overlapName, 'generate', operator('generate', overlapOptions));
  await local('overlap-snapshot', 'last generated snapshot', operator('snapshot', overlapOptions));
  await expect(201, '/api/artifacts', 'POST', { name: overlapName, source: overlapName, type: 'file', platform: 'ClashMeta',
    sync: false, upload: true });
  const overlapPath = `/api/artifact/${overlapName}`;
  const overlapSync = `/api/sync/artifact/${overlapName}`;
  await expect(200, overlapSync);
  const priorOverlapOutput = files.get(overlapName).content;
  const priorOverlapUploads = uploads;
  const resumeUpload = Promise.withResolvers();
  let capturedCronOutput;
  pausedUpload = { name: overlapName, onRequest: content => { capturedCronOutput = content; }, resume: resumeUpload.promise };
  let newOverlapOutput;
  let newOverlapSnapshot;
  try {
    await expect(200, overlapPath, 'PATCH', { sync: true, cron: '*/2 * * * * *' });
    await waitFor(() => capturedCronOutput !== undefined);
    assert.equal(capturedCronOutput, priorOverlapOutput);
    assert.equal(uploads, priorOverlapUploads);
    await expect(200, overlapPath, 'PATCH', { sync: false });
    await save('overlap-template', stringify(changed));
    await save('overlap-policy', JSON.stringify({ ...overlapPolicy, revision: overlapPolicy.revision + 1 }));
    await expect(200, overlapSync);
    newOverlapOutput = files.get(overlapName).content;
    assert.equal(parse(newOverlapOutput)['unified-delay'], true);
    assert.equal(uploads, priorOverlapUploads + 1);
    newOverlapSnapshot = await expect(200, '/api/file/overlap-snapshot');
    assert.equal(JSON.parse(newOverlapSnapshot).revision, overlapPolicy.revision + 1);
  } finally {
    resumeUpload.resolve();
  }
  await waitFor(() => /\[ARTIFACT CRON\] sync-overlap .*finished/.test(logs));
  assert.equal(uploads, priorOverlapUploads + 2);
  assert.equal(files.get(overlapName).content, priorOverlapOutput);
  assert.equal(await expect(200, '/api/file/overlap-snapshot'), newOverlapSnapshot);
  assert.equal(JSON.parse(await expect(200, overlapPath)).data.sync, false);
  await expect(200, overlapSync);
  assert.equal(files.get(overlapName).content, newOverlapOutput);
  await checkMihomo(newOverlapOutput);
  console.log('M2 overlap: an in-flight cron upload landed after a newer manual sync; waiting for the cron finish before retrying kept the expected output');
}
try {
  await ready();
  let scaleDir = work;
  if (!process.argv.includes('--standard-only')) {
    await checkWorkflow();
    // Keep the 128 cold cache writes independent of the preceding workflow's accumulated files.
    await stopBackend();
    scaleDir = await mkdtemp(join(work, 'scale-'));
    backend = startBackend(PW_MIHOMO, { dataDir: scaleDir });
    await ready();
  }
  await expect(200, '/api/settings', 'PATCH', { githubApiUrl: stubApi, gistToken: 'fixture-only', githubUser: 'fixture-only' });
  await runStandardization(scaleDir);
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  await stopBackend();
  stub.closeAllConnections();
  await new Promise(accept => stub.close(accept));
  await rm(work, { recursive: true, force: true });
}
