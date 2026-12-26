import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { compile } from '../src/compile.mjs';
import { writeConfig } from '../src/data.mjs';
import { planGroupMigration } from '../src/editor/migrate.mjs';
import { planTemplateImport } from '../src/editor/standard-import.mjs';
import { freshPolicy } from '../src/editor/project.mjs';
import { identityVersion, stableNodeId } from '../src/identity.mjs';

if (!process.env.PW_MIHOMO) throw new Error('Set PW_MIHOMO to the verified Mihomo binary.');
const mihomo = resolve(process.env.PW_MIHOMO);
const run = promisify(execFile);
const trace = [];
const sockets = new Set();
const servers = [];
const work = await mkdtemp(join(tmpdir(), 'proxy-workflow-chain-'));
const host = '127.0.0.1';
let processUnderTest;
let stopped;
let kernelLog = '';
let stage = 'fixture setup';

async function serve(server) {
  servers.push(server);
  server.listen(0, host);
  await once(server, 'listening');
  return server.address().port;
}

// This fixture only accepts a SOCKS5 IPv4 CONNECT to its single pre-authorized loopback port.
function fixtureSocks(label, allowedPort) {
  return createServer(client => {
    sockets.add(client);
    client.once('close', () => sockets.delete(client));
    client.on('error', () => client.destroy());
    let received = Buffer.alloc(0);
    let greeted = false;
    function onData(chunk) {
      received = Buffer.concat([received, chunk]);
      if (!greeted) {
        if (received.length < 2 || received.length < received[1] + 2) return;
        if (received[0] !== 5 || !received.subarray(2, received[1] + 2).includes(0)) return client.destroy();
        received = received.subarray(received[1] + 2);
        greeted = true;
        client.write(Buffer.from([5, 0]));
      }
      if (received.length < 10) return;
      if (!received.subarray(0, 8).equals(Buffer.from([5, 1, 0, 1, 127, 0, 0, 1])) ||
          received.readUInt16BE(8) !== allowedPort) return client.destroy();
      trace.push(label);
      client.pause();
      client.off('data', onData);
      const upstream = connect({ host, port: allowedPort }, () => {
        client.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 0]));
        if (received.length > 10) upstream.write(received.subarray(10));
        client.pipe(upstream).pipe(client);
      });
      upstream.on('error', () => client.destroy());
      client.once('close', () => upstream.destroy());
      upstream.once('close', () => client.destroy());
    }
    client.on('data', onData);
  });
}

try {
  const targetPort = await serve(httpServer((req, res) => {
    if (req.url.startsWith('/provider-')) {
      trace.push(req.url);
      if (req.url.startsWith('/provider-rules-')) res.end('payload:\n  - +.fixture.invalid\n');
      else res.end('proxies:\n  - name: Provider fixture\n    type: socks5\n    server: 127.0.0.1\n    port: 19870\n');
      return;
    }
    trace.push('target');
    res.end('fixture-response');
  }));
  const exitPort = await serve(fixtureSocks('exit', targetPort));
  const entryPort = await serve(fixtureSocks('entry', exitPort));
  const alternativePort = await serve(fixtureSocks('alternate entry', exitPort));
  const reservedPort = createServer();
  const mixedPort = await serve(reservedPort);
  await new Promise(accept => reservedPort.close(accept));
  servers.pop();
  const reservedApi = createServer();
  const apiPort = await serve(reservedApi);
  await new Promise(accept => reservedApi.close(accept));
  servers.pop();

  const nodes = await Promise.all([['entry', entryPort], ['alternate', alternativePort], ['exit', exitPort]].map(async ([name, port]) => {
    const proxy = { name, type: 'socks5', server: host, port };
    return { id: await stableNodeId(proxy), protocol: proxy.type, name, proxy, eligibility: { accepted: true } };
  }));
  const input = {
    snapshot: { schemaVersion: 1, identityVersion, profileId: 'chain', completeness: 'complete', kind: 'production', nodes },
    // Info is needed here so startup readiness can be tied to Mihomo's
    // listener log, rather than racing the first request after process spawn.
    template: { mode: 'rule', 'mixed-port': mixedPort, 'bind-address': host, 'allow-lan': false, 'log-level': 'info',
      'external-controller': `${host}:${apiPort}`,
      'proxy-groups': [{ name: 'Entry Pool', type: 'select', proxies: [] }, { name: 'Outbound', type: 'select', proxies: [] }],
      rules: ['MATCH,Outbound'] },
    policy: { schemaVersion: 1, identityVersion, profileId: 'chain', revision: 1,
      groups: {
        'Entry Pool': { mode: 'manual', members: [nodes[0].id], critical: true },
        Outbound: { mode: 'manual', members: ['i1-main', 'i1-alternate'] },
      },
      instances: {
        'i1-main': { nodeId: nodes[2].id, name: 'Primary route' },
        'i1-alternate': { nodeId: nodes[2].id, name: 'Alternate route' },
      },
      chains: { overrides: {
        [nodes[2].id]: { kind: 'group', name: 'Entry Pool' },
        'i1-main': { kind: 'group', name: 'Entry Pool' },
        'i1-alternate': { kind: 'node', id: nodes[1].id },
      } } },
  };
  const result = compile(input);
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  const path = join(work, 'chain.yaml');
  await writeFile(path, writeConfig(result.config));
  await run(mihomo, ['-t', '-d', work, '-f', path], { timeout: 8000 });
  processUnderTest = spawn(mihomo, ['-d', work, '-f', path], { stdio: ['ignore', 'pipe', 'pipe'] });
  stopped = once(processUnderTest, 'exit');
  for (const stream of [processUnderTest.stdout, processUnderTest.stderr]) {
    stream.on('data', chunk => { kernelLog = (kernelLog + chunk).slice(-8000); });
  }

  // Do not send the first traffic request merely because Mihomo has spawned.
  // The listener may accept TCP before its route graph is ready, which can
  // produce a transient 502 unrelated to the chain under test.
  let startupReady = false;
  for (let attempt = 0; attempt < 50 && processUnderTest.exitCode === null; attempt++) {
    if (/Listener .* listen err:/.test(kernelLog)) throw new Error(`Mihomo listener failed before traffic\n${kernelLog}`);
    const controller = await fetch(`http://${host}:${apiPort}/version`, { signal: AbortSignal.timeout(350) }).catch(() => undefined);
    const mixedReady = kernelLog.includes(`Mixed(http+socks) proxy listening at: ${host}:${mixedPort}`);
    if (controller?.ok && mixedReady) {
      const body = await controller.json();
      assert.match(body.version, /^v1\.19\.34$/);
      startupReady = true;
      break;
    }
    await delay(100);
  }
  assert.ok(startupReady, `Mihomo controller or mixed listener did not become ready\n${kernelLog}`);

  const request = (port = mixedPort) => run('curl', ['-q', '--silent', '--show-error', '--fail', '--max-time', '2', '--noproxy', '',
    '--write-out', '%{stderr}HTTP status %{http_code}\n',
    '--proxy', `http://${host}:${port}`, `http://${host}:${targetPort}/fixture`]);
  stage = 'first TCP request after startup';
  let response;
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      response = await request();
      break;
    } catch (error) {
      if (error.code !== 7) throw error;
      await delay(100);
    }
  }
  assert.equal(response?.stdout, 'fixture-response');
  assert.deepEqual(trace, ['entry', 'exit', 'target']);
  stage = 'active runtime checks';
  async function selectOutbound(group, name) {
    const changed = await fetch(`http://${host}:${apiPort}/proxies/${encodeURIComponent(group)}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
      signal: AbortSignal.timeout(3000),
    });
    assert.ok(changed.ok);
  }
  await selectOutbound('Outbound', 'Alternate route');
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(3), ['alternate entry', 'exit', 'target']);
  const rejectedReload = await fetch(`http://${host}:${apiPort}/configs`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ payload: 'invalid: [' }), signal: AbortSignal.timeout(3000),
  });
  assert.equal(rejectedReload.status, 400);
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(6), ['alternate entry', 'exit', 'target']);
  const implicit = { ...result.config, rules: ['DOMAIN,never.invalid,Outbound'] };
  const implicitPath = join(work, 'implicit.yaml');
  await writeFile(implicitPath, writeConfig(implicit));
  await run(mihomo, ['-t', '-d', work, '-f', implicitPath], { timeout: 8000 });
  const implicitReload = await fetch(`http://${host}:${apiPort}/configs`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ payload: writeConfig(implicit) }), signal: AbortSignal.timeout(3000),
  });
  assert.equal(implicitReload.status, 204);
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(9), ['target']);
  input.template['proxy-groups'].push({ name: 'Pass Pool', type: 'select', proxies: ['PASS'] });
  input.template.rules = ['MATCH,Pass Pool'];
  const guarded = compile(input);
  assert.equal(guarded.ok, false);
  assert.ok(guarded.diagnostics.some(item => item.code === 'E_RULE_FALLBACK'));
  input.template.rules.push('MATCH,REJECT');
  const guardedWithExplicitExit = compile(input);
  assert.equal(guardedWithExplicitExit.ok, true);
  assert.deepEqual(guardedWithExplicitExit.config.rules, input.template.rules);
  const guardedReload = await fetch(`http://${host}:${apiPort}/configs`, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ payload: writeConfig(guardedWithExplicitExit.config) }), signal: AbortSignal.timeout(3000),
  });
  assert.equal(guardedReload.status, 204);
  await assert.rejects(request);
  assert.deepEqual(trace.slice(10), []);

  const region = { name: 'Region', type: 'select', 'include-all-proxies': true, filter: '^will-not-match$' };
  input.template['proxy-groups'].push(region);
  input.template.rules = ['MATCH,Region', 'MATCH,REJECT'];
  const reload = async config => {
    const response = await fetch(`http://${host}:${apiPort}/configs`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payload: writeConfig(config) }), signal: AbortSignal.timeout(3000),
    });
    assert.equal(response.status, 204);
  };
  await reload({ ...result.config, rules: input.template.rules, 'proxy-groups': [...result.config['proxy-groups'], region] });
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(10), ['target']);

  const emptyRegion = compile(input);
  assert.equal(emptyRegion.ok, true);
  assert.equal(emptyRegion.config['proxy-groups'].find(group => group.name === 'Region')['empty-fallback'], 'REJECT');
  await reload(emptyRegion.config);
  await assert.rejects(request);
  assert.deepEqual(trace.slice(11), []);

  region['empty-fallback'] = 'DIRECT';
  const explicitDirect = compile(input);
  assert.equal(explicitDirect.ok, true);
  await reload(explicitDirect.config);
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(11), ['target']);

  const nativeFilter = { name: 'Filtered Entry', type: 'select', 'include-all-proxies': true, filter: 'entry|exit' };
  const filterInput = {
    snapshot: { ...input.snapshot, nodes: [nodes[0],
      { ...nodes[1], name: 'ENTRY mirror', proxy: { ...nodes[1].proxy, name: 'ENTRY mirror' } }, nodes[2]] },
    template: { ...input.template, 'proxy-groups': [nativeFilter], rules: ['MATCH,Filtered Entry'] },
    policy: { schemaVersion: 1, profileId: 'chain', identityVersion, revision: 1, groups: {} },
  };
  async function filteredMembers() {
    const response = await fetch(`http://${host}:${apiPort}/proxies/${encodeURIComponent(nativeFilter.name)}`,
      { signal: AbortSignal.timeout(3000) });
    assert.ok(response.ok);
    return (await response.json()).all;
  }
  const nativeFiltered = compile(filterInput);
  assert.ok(nativeFiltered.ok, JSON.stringify(nativeFiltered.diagnostics));
  await reload(nativeFiltered.config);
  const nativeMembers = await filteredMembers();
  assert.deepEqual(nativeMembers, ['entry', 'exit']);
  const migration = planGroupMigration(nativeFilter, filterInput);
  filterInput.template['proxy-groups'] = [migration.group];
  filterInput.policy.groups[nativeFilter.name] = migration.setting;
  const managedFiltered = compile(filterInput);
  assert.ok(managedFiltered.ok, JSON.stringify(managedFiltered.diagnostics));
  await reload(managedFiltered.config);
  assert.deepEqual(await filteredMembers(), nativeMembers);
  console.log('Mihomo filter migration: the native and managed selectors exposed the same case-sensitive membership');

  const fixed = { name: 'Fixed office fixture', type: 'socks5', server: host, port: entryPort };
  const rawAll = { name: nativeFilter.name, type: 'select', 'include-all-proxies': true,
    'default-selected': fixed.name };
  filterInput.policy.groups = {};
  filterInput.template.proxies = [fixed];
  filterInput.template['proxy-groups'] = [rawAll];
  const nativeAll = compile(filterInput);
  assert.equal(nativeAll.ok, true);
  assert.ok(nativeAll.diagnostics.some(item => item.code === 'W_DEFAULT_SELECTED_RUNTIME'));
  await reload(nativeAll.config);
  assert.ok((await filteredMembers()).includes(fixed.name));
  assert.equal(planGroupMigration(rawAll, filterInput), null);
  assert.deepEqual(await filteredMembers(), ['ENTRY mirror', fixed.name, 'entry', 'exit']);

  filterInput.template['proxy-groups'] = [{ name: nativeFilter.name, type: 'select',
    proxies: [fixed.name, 'entry'], 'default-selected': 'Old office' }];
  const invalidSelection = compile(filterInput);
  assert.ok(invalidSelection.diagnostics.some(item => item.code === 'W_DEFAULT_SELECTED_MISSING'));
  assert.equal(invalidSelection.ok, true);
  assert.equal(invalidSelection.config['proxy-groups'][0]['default-selected'], 'Old office');
  await reload(invalidSelection.config);
  const fallbackSelection = await fetch(`http://${host}:${apiPort}/proxies/${encodeURIComponent(nativeFilter.name)}`);
  assert.equal((await fallbackSelection.json()).now, fixed.name);
  filterInput.template['proxy-groups'][0]['default-selected'] = fixed.name;
  const corrected = compile(filterInput);
  assert.equal(corrected.ok, true);
  await reload(corrected.config);
  assert.deepEqual(await filteredMembers(), [fixed.name, 'entry']);
  const selection = await fetch(`http://${host}:${apiPort}/proxies/${encodeURIComponent(nativeFilter.name)}`);
  assert.equal((await selection.json()).now, fixed.name);
  console.log('PW-04/07: Mihomo accepted and preserved a stale default-selected value, then selected the first available member at runtime');


  const providerInput = {
    snapshot: { ...input.snapshot, admission: 'upstream', nodes: [nodes[0], { ...nodes[2], eligibility: { accepted: false } }] },
    template: { ...input.template,
      'proxy-providers': { External: { type: 'inline', payload: [nodes[2].proxy] } },
      'proxy-groups': [{ name: 'Provider Pool', type: 'select', use: ['External'] }],
      rules: ['MATCH,Provider Pool', 'MATCH,REJECT'],
    },
    policy: { schemaVersion: 1, identityVersion, profileId: 'chain', revision: 1, groups: {} },
  };
  const nativeProvider = compile(providerInput);
  assert.equal(nativeProvider.ok, true);
  assert.deepEqual(nativeProvider.config.proxies.map(node => node.name), ['entry']);
  await reload(nativeProvider.config);
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(12), ['exit', 'target']);
  providerInput.snapshot.admission = 'quality';
  const qualityProvider = compile(providerInput);
  assert.equal(qualityProvider.ok, false);
  assert.ok(qualityProvider.diagnostics.some(item => item.code === 'E_PROVIDER_BYPASSES_ADMISSION'));

  const sharedEntry = { ...result.config, 'proxy-groups': result.config['proxy-groups'].map(group =>
    group.name === 'Entry Pool' ? { ...group, proxies: ['entry', 'alternate'] } : group) };
  await reload(sharedEntry);
  await selectOutbound('Outbound', 'Primary route');
  const start = trace.length;
  await selectOutbound('Entry Pool', 'entry');
  assert.equal((await request()).stdout, 'fixture-response');
  await selectOutbound('Entry Pool', 'alternate');
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(start), ['entry', 'exit', 'target', 'alternate entry', 'exit', 'target']);
  assert.equal(sharedEntry.proxies.find(proxy => proxy.name === 'Primary route')['dialer-proxy'], 'Entry Pool');
  console.log('Mihomo live TCP: failed reload preserved existing chains, and explicit rejection prevented rule and empty-group direct fallbacks');
  console.log('Mihomo provider: upstream mode preserved native provider traffic; quality mode blocked the unverified node source');
  console.log('Mihomo entry group: changing the selected member changed the real route without changing the landing dialer');

  const reservedInbound = createServer();
  const inboundPort = await serve(reservedInbound);
  await new Promise(accept => reservedInbound.close(accept));
  servers.pop();
  const inbound = { ...managedFiltered.config, rules: ['MATCH,DIRECT'], 'sub-rules': {
    'Private rules': ['DOMAIN,unmatched.example.invalid,REJECT'],
  }, listeners: [{ name: 'Local inbound', type: 'http', listen: host, port: inboundPort, rule: 'Renamed rules' }] };
  const inboundPath = join(work, 'inbound.yaml');
  const inboundStart = trace.length;
  async function loadNativeInbound() {
    // Use Mihomo directly to observe configurations the project now rejects.
    await writeFile(inboundPath, writeConfig(inbound));
    await run(mihomo, ['-t', '-d', work, '-f', inboundPath], { timeout: 8000 });
    await reload(inbound);
  }
  await loadNativeInbound();
  assert.equal((await request(inboundPort)).stdout, 'fixture-response');
  inbound.listeners[0].rule = 'Private rules';
  inbound.rules = ['MATCH,REJECT'];
  await loadNativeInbound();
  assert.equal((await request(inboundPort)).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(inboundStart), ['target', 'target']);
  inbound['sub-rules']['Private rules'] = ['MATCH,DIRECT'];
  await loadNativeInbound();
  const directStart = trace.length;
  assert.equal((await request(inboundPort)).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(directStart), ['target']);
  inbound['sub-rules']['Private rules'] = ['MATCH,REJECT'];
  await loadNativeInbound();
  await assert.rejects(() => request(inboundPort));
  assert.deepEqual(trace.slice(inboundStart), ['target', 'target', 'target']);

  const listenerProject = {
    snapshot: { schemaVersion: 1, identityVersion, profileId: 'listener-loopback', completeness: 'complete',
      kind: 'production', nodes: [nodes[2]] },
    template: { mode: 'rule', 'mixed-port': mixedPort, 'bind-address': host, 'allow-lan': false,
      'external-controller': `${host}:${apiPort}`,
      'proxy-groups': [
        { name: 'Pass group', type: 'select', proxies: ['PASS'] },
        { name: 'Terminal route', type: 'select', proxies: ['exit'] },
      ],
      rules: ['MATCH,REJECT'],
      'sub-rules': { 'Private rules': ['MATCH,Pass group', 'MATCH,Terminal route'] },
      listeners: [{ name: 'Local inbound', type: 'http', listen: host, port: inboundPort, rule: 'Private rules' }] },
    policy: { schemaVersion: 1, identityVersion, profileId: 'listener-loopback', revision: 1, groups: {} },
  };
  const compiledListener = compile(listenerProject);
  assert.equal(compiledListener.ok, true, JSON.stringify(compiledListener.diagnostics));
  assert.deepEqual(compiledListener.config['sub-rules'], listenerProject.template['sub-rules']);
  await writeFile(inboundPath, writeConfig(compiledListener.config));
  await run(mihomo, ['-t', '-d', work, '-f', inboundPath], { timeout: 8000 });
  const terminalStart = trace.length;
  await reload(compiledListener.config);
  assert.equal((await request(inboundPort)).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(terminalStart), ['exit', 'target']);
  console.log('Mihomo listener: direct and reject sub-rule exits matched runtime; Core accepted PASS group -> terminal proxy group, and the isolated HTTP loopback reached only the synthetic exit');

  const providerPath = join(work, 'download-provider.yaml');
  for (const [kind, attributes] of [['rules', { behavior: 'domain' }], ['nodes', {}]]) {
    const key = kind === 'rules' ? 'rule-providers' : 'proxy-providers';
    for (const proxy of ['Renamed route', 'exit']) {
      const marker = `/provider-${kind}-${proxy === 'exit' ? 'valid' : 'missing'}`;
      const download = { ...managedFiltered.config, rules: ['MATCH,REJECT'], [key]: { Download: {
        type: 'http', ...attributes, url: `http://${host}:${targetPort}${marker}`, proxy,
      } } };
      const before = trace.length;
      await writeFile(providerPath, writeConfig(download));
      await run(mihomo, ['-t', '-d', work, '-f', providerPath], { timeout: 8000 });
      assert.equal(trace.length, before);
      await reload(download);
      const completed = () => proxy === 'exit' ? trace.includes(marker)
        : kernelLog.split('\n').some(line => line.includes(marker) && line.includes('error:'));
      for (let attempt = 0; attempt < 40 && !completed(); attempt++) await delay(50);
      assert.ok(completed(), `Provider did not finish: ${marker}`);
      assert.deepEqual(trace.slice(before), proxy === 'exit' ? ['exit', marker] : []);
    }
  }
  console.log('Mihomo HTTP providers: -t accepted missing download routes; runtime fetches failed until a working outbound was supplied');

  const protectedGroups = structuredClone(result.config);
  const native = { name: 'Native all fixture', type: 'select', 'include-all-proxies': true };
  const parent = { name: 'Nested fixture', type: 'select', proxies: [native.name, 'Outbound'] };
  protectedGroups['proxy-groups'].push(native, parent);
  protectedGroups.rules = ['MATCH,Nested fixture', 'MATCH,REJECT'];
  await reload(protectedGroups);
  await selectOutbound(native.name, 'exit');
  await selectOutbound('Outbound', 'Primary route');
  for (const child of [native.name, 'Outbound']) {
    const before = trace.length;
    await selectOutbound(parent.name, child);
    assert.equal((await request()).stdout, 'fixture-response');
    assert.deepEqual(trace.slice(before), ['entry', 'exit', 'target']);
  }
  console.log('PW-01: an actual Mihomo nested group reached the protected physical node or its managed instance only through the configured entry');

  const names = ['JP 二', 'jp lowercase', 'é HK', 'é', 'JP 𐀀', 'JP \uE000', 'JP A'];
  const candidates = await Promise.all(names.map(async (name, index) => {
    const proxy = { ...nodes[0].proxy, name, port: nodes[0].proxy.port + index };
    return { ...nodes[0], name, id: await stableNodeId(proxy), proxy };
  }));
  const runtime = { ...filterInput.template };
  delete runtime.proxies;
  const dynamic = { ...nativeFilter, filter: 'JP|é', 'empty-fallback': 'REJECT' };
  const original = { ...runtime, rules: ['MATCH,REJECT'], 'proxy-groups': [dynamic] };
  const draft = { policy: freshPolicy('chain'), sources: {}, snapshot: { ...filterInput.snapshot, nodes: candidates.slice(0, 6) } };
  const { next: standard } = await planTemplateImport(draft, original);
  for (const roster of [candidates.slice(0, 6), candidates, [candidates[1]]]) {
    await reload({ ...original, proxies: roster.map(node => node.proxy) });
    const nativeMembers = await filteredMembers();
    const evaluation = compile({ ...standard, snapshot: { ...draft.snapshot, nodes: roster } });
    assert.ok(evaluation.ok, JSON.stringify(evaluation.diagnostics));
    await reload(evaluation.config);
    assert.deepEqual(await filteredMembers(), nativeMembers);
  }
  const selected = { ...original, 'proxy-groups': [{ ...dynamic, 'default-selected': 'é HK' }] };
  const { next: withDefault } = await planTemplateImport(draft, selected);
  await reload(compile(withDefault).config);
  const selectedResponse = await fetch('http://' + host + ':' + apiPort + '/proxies/' + encodeURIComponent(dynamic.name));
  assert.equal((await selectedResponse.json()).now, 'é HK');
  const unfiltered = { ...original, 'proxy-groups': [{ name: dynamic.name, type: 'select', 'include-all': true, 'empty-fallback': 'REJECT' }] };
  const { next: allNodes } = await planTemplateImport(draft, unfiltered);
  await reload({ ...unfiltered, proxies: draft.snapshot.nodes.map(node => node.proxy) });
  const rawOrder = await filteredMembers();
  await reload(compile(allNodes).config);
  assert.deepEqual(await filteredMembers(), rawOrder);
  console.log('Standard contract native comparison: case, Unicode, member order, future input, default and empty REJECT');

  const pass = { name: 'Explicit pass', type: 'select', proxies: ['PASS'] };
  const { next: standardPass } = await planTemplateImport(draft, { ...runtime, 'proxy-groups': [pass], rules: ['MATCH,Explicit pass'] });
  const fallen = compile(standardPass);
  assert.deepEqual(fallen.config.rules, ['MATCH,Explicit pass']);
  assert.ok(fallen.diagnostics.some(item => item.code === 'W_STANDARD_RULE_FALLTHROUGH'));
  await reload(fallen.config);
  const before = trace.length;
  assert.equal((await request()).stdout, 'fixture-response');
  assert.deepEqual(trace.slice(before), ['target']);
  standardPass.template.rules.push('MATCH,REJECT');
  await reload(compile(standardPass).config);
  await assert.rejects(request);
  console.log('Standard contract real loopback: PASS permits fallthrough, an authorized terminal REJECT stops it');

} catch (error) {
  const httpStatus = /HTTP status (\d{3})/.exec(error.stderr ?? '')?.[1];
  console.error('Mihomo loopback failure', { stage, httpStatus, trace, kernelLog });
  throw error;
} finally {
  if (processUnderTest) {
    processUnderTest.kill('SIGTERM');
    await stopped;
  }
  for (const socket of sockets) socket.destroy();
  await Promise.all(servers.map(server => new Promise(accept => server.close(accept))));
  await rm(work, { recursive: true, force: true });
}
