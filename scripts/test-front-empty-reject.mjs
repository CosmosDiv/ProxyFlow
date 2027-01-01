import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as httpServer, request as httpRequest } from 'node:http';
import { connect as tcpConnect, createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { buildProviderTemplate } from '../src/portable-template.mjs';
import { writeConfig } from '../src/data.mjs';

if (!process.env.PW_MIHOMO) throw new Error('Set PW_MIHOMO to the verified Mihomo binary.');
const mihomo = resolve(process.env.PW_MIHOMO);
const run = promisify(execFile);
const host = '127.0.0.1';
const work = await mkdtemp(join(tmpdir(), 'proxy-workflow-front-reject-'));
const processes = [];
const closers = [];

async function freeTcpPort() {
  const s = tcpServer();
  s.listen(0, host);
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise(accept => s.close(accept));
  return port;
}

async function freeUdpPort() {
  const s = createSocket('udp4');
  s.bind(0, host);
  await once(s, 'listening');
  const { port } = s.address();
  await new Promise(accept => s.close(accept));
  return port;
}

let activeStageTag = 'setup';
const connectionTimeline = [];

// Transparent loopback TCP counter proxy (counts every TCP connection attempt to downstream hop + records stage)
async function tcpCounter(downstreamPort, label = String(downstreamPort)) {
  let connections = 0;
  let bytesToDownstream = 0;
  const server = tcpServer(client => {
    connections++;
    const event = { hop: label, stage: activeStageTag, seq: connections, bytes: 0 };
    connectionTimeline.push(event);
    const upstream = tcpConnect(downstreamPort, host);
    client.on('data', chunk => { bytesToDownstream += chunk.length; event.bytes += chunk.length; });
    client.pipe(upstream);
    upstream.pipe(client);
    const kill = () => { client.destroy(); upstream.destroy(); };
    client.on('error', kill);
    upstream.on('error', kill);
  });
  server.listen(0, host);
  await once(server, 'listening');
  closers.push(() => new Promise(accept => server.close(accept)));
  return {
    port: server.address().port,
    stats: () => ({ connections, bytesToDownstream }),
  };
}

// Transparent loopback UDP counter proxy (counts every UDP datagram to downstream hop)
async function udpCounter(downstreamPort) {
  let packets = 0;
  const server = createSocket('udp4');
  const sessions = new Map();
  server.on('message', (msg, rinfo) => {
    packets++;
    const key = `${rinfo.address}:${rinfo.port}`;
    let up = sessions.get(key);
    if (!up) {
      up = createSocket('udp4');
      up.on('message', reply => server.send(reply, rinfo.port, rinfo.address));
      sessions.set(key, up);
    }
    up.send(msg, downstreamPort, host);
  });
  server.bind(0, host);
  await once(server, 'listening');
  closers.push(() => {
    for (const s of sessions.values()) s.close();
    return new Promise(accept => server.close(accept));
  });
  return {
    port: server.address().port,
    stats: () => ({ packets }),
  };
}

async function startMihomo(name, config) {
  const dir = join(work, name);
  await mkdir(dir, { recursive: true });
  const cfgPath = join(dir, 'config.yaml');
  await writeFile(cfgPath, writeConfig(config));
  await run(mihomo, ['-t', '-d', dir, '-f', cfgPath], { timeout: 8000 });
  const child = spawn(mihomo, ['-d', dir, '-f', cfgPath], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stopped = once(child, 'exit');
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-12000); });
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await stopped;
  }
  processes.push({ name, stop, log: () => log });
  const api = `http://${config['external-controller']}`;
  for (let attempt = 0; attempt < 60 && child.exitCode === null; attempt++) {
    if (/Listener .* listen err:/.test(log)) throw new Error(`${name} listener error\n${log}`);
    const response = await fetch(`${api}/version`, { signal: AbortSignal.timeout(400) }).catch(() => undefined);
    const listening = config.listeners?.every(l => log.includes(`[${l.name}] proxy listening at:`)) ?? true;
    const mixedReady = !config['mixed-port'] || log.includes(`Mixed(http+socks) proxy listening at: ${host}:${config['mixed-port']}`);
    const tunnelsReady = !config.tunnels?.length || log.includes('Tunnel(udp/');
    if (response?.ok && listening && mixedReady && tunnelsReady) {
      const ver = (await response.json()).version;
      return { api, dir, cfgPath, version: ver, stop, log: () => log };
    }
    await delay(100);
  }
  throw new Error(`${name} Mihomo did not become ready\n${log}`);
}

try {
  const mihomoVer = (await run(mihomo, ['-v'])).stdout.split('\n')[0].trim();
  console.log('MIHOMO_VERSION:', mihomoVer);

  // Target HTTP & UDP echo servers
  let targetTcpHits = 0;
  const targetTcpPayloads = [];
  const targetHttp = httpServer((req, res) => {
    targetTcpHits++;
    targetTcpPayloads.push(req.url);
    res.setHeader('Connection', 'keep-alive');
    res.end(`ok:${req.url}:${targetTcpHits}`);
  });
  targetHttp.listen(0, host);
  await once(targetHttp, 'listening');
  const targetHttpPort = targetHttp.address().port;
  closers.push(() => { targetHttp.closeAllConnections(); return new Promise(accept => targetHttp.close(accept)); });

  const targetUdpPayloads = [];
  const targetUdp = createSocket('udp4');
  targetUdp.on('message', (msg, rinfo) => {
    targetUdpPayloads.push(msg.toString());
    targetUdp.send(`echo:${msg}`, rinfo.port, rinfo.address);
  });
  targetUdp.bind(0, host);
  await once(targetUdp, 'listening');
  const targetUdpPort = targetUdp.address().port;
  closers.push(() => new Promise(accept => targetUdp.close(accept)));

  // TLS certs for VLESS-WS-TLS
  const certPath = join(work, 'cert.pem');
  const keyPath = join(work, 'key.pem');
  await run(process.env.PW_OPENSSL || 'openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-days', '1', '-subj', '/CN=localhost', '-out', certPath, '-keyout', keyPath,
  ], { timeout: 5000 });
  const tls = { certificate: await readFile(certPath, 'utf8'), 'private-key': await readFile(keyPath, 'utf8') };
  const fingerprint = new X509Certificate(tls.certificate).fingerprint256.replaceAll(':', '').toLowerCase();
  const uuid = '00000000-0000-4000-8000-000000000011';
  const ssCipher = 'aes-128-gcm';
  const ssPassword = 'loopback-ss-password-046a';

  // Allocate internal Mihomo ports for front & landing servers
  const [front1RealPort, front2RealPort, frontApi, ssLandingRealPort, vlessLandingRealPort, normalRealPort, landingApi] =
    await Promise.all(Array.from({ length: 7 }, () => freeTcpPort()));

  // Wrap every hop with TCP + UDP counters so we have ground-truth hop packet/connection counts
  const front1Tcp = await tcpCounter(front1RealPort, 'front1Tcp');
  const front2Tcp = await tcpCounter(front2RealPort, 'front2Tcp');
  const ssLandingTcp = await tcpCounter(ssLandingRealPort, 'ssLandingTcp');
  const ssLandingUdp = await udpCounter(ssLandingRealPort);
  const vlessLandingTcp = await tcpCounter(vlessLandingRealPort, 'vlessLandTcp');
  const normalTcp = await tcpCounter(normalRealPort, 'normalTcp');

  const allow = (inbound, port) => `AND,((IN-NAME,${inbound}),(IP-CIDR,${host}/32),(DST-PORT,${port})),DIRECT`;

  // Start Front server (Front-1 & Front-2 listeners; allowed ONLY to reach landing counter ports)
  await startMihomo('front-server', {
    mode: 'rule', 'log-level': 'info', 'external-controller': `${host}:${frontApi}`,
    listeners: [
      { name: 'front-1', type: 'vless', listen: host, port: front1RealPort, 'ws-path': '/f1', users: [{ username: 'f1', uuid }], ...tls },
      { name: 'front-2', type: 'vless', listen: host, port: front2RealPort, 'ws-path': '/f2', users: [{ username: 'f2', uuid }], ...tls },
    ],
    rules: [
      allow('front-1', ssLandingTcp.port), allow('front-1', ssLandingUdp.port), allow('front-1', vlessLandingTcp.port),
      allow('front-2', ssLandingTcp.port), allow('front-2', ssLandingUdp.port), allow('front-2', vlessLandingTcp.port),
      'MATCH,REJECT',
    ],
  });

  // Start Landing server (SS landing TCP+UDP, VLESS landing WS+TLS TCP+UDP, and independent Normal exit)
  // Note: SS listener listens on same port for both TCP & UDP; we point SS client at ssLandingTcp.port for TCP
  // Wait: SS UDP uses the SAME port number as TCP in proxy config! So let's bind UDP counter on the EXACT same port as ssLandingTcp!
  // Let's check: create a paired TCP+UDP counter on the exact same port for SS landing!
  const ssPairedPort = await freeTcpPort();
  let ssLandTcpConns = 0;
  let ssLandUdpPkts = 0;
  const ssTcpProxy = tcpServer(c => {
    ssLandTcpConns++;
    const u = tcpConnect(ssLandingRealPort, host);
    c.pipe(u); u.pipe(c);
    const kill = () => { c.destroy(); u.destroy(); };
    c.on('error', kill); u.on('error', kill);
  });
  ssTcpProxy.listen(ssPairedPort, host);
  await once(ssTcpProxy, 'listening');
  closers.push(() => new Promise(accept => ssTcpProxy.close(accept)));

  const ssUdpProxy = createSocket('udp4');
  const ssUdpSess = new Map();
  ssUdpProxy.on('message', (msg, rinfo) => {
    ssLandUdpPkts++;
    const key = `${rinfo.address}:${rinfo.port}`;
    let up = ssUdpSess.get(key);
    if (!up) {
      up = createSocket('udp4');
      up.on('message', reply => ssUdpProxy.send(reply, rinfo.port, rinfo.address));
      ssUdpSess.set(key, up);
    }
    up.send(msg, ssLandingRealPort, host);
  });
  ssUdpProxy.bind(ssPairedPort, host);
  await once(ssUdpProxy, 'listening');
  closers.push(() => { for (const s of ssUdpSess.values()) s.close(); return new Promise(accept => ssUdpProxy.close(accept)); });

  // Also restart front-server? No, better yet: start front-server AFTER ssPairedPort is allocated!
  // Wait: front-server already started above without ssPairedPort in rules! Let's add ssPairedPort via hot-reload on front-server right now!
  const frontReloadPath = join(work, 'front-server', 'config.yaml');
  await writeFile(frontReloadPath, writeConfig({
    mode: 'rule', 'log-level': 'info', 'external-controller': `${host}:${frontApi}`,
    listeners: [
      { name: 'front-1', type: 'vless', listen: host, port: front1RealPort, 'ws-path': '/f1', users: [{ username: 'f1', uuid }], ...tls },
      { name: 'front-2', type: 'vless', listen: host, port: front2RealPort, 'ws-path': '/f2', users: [{ username: 'f2', uuid }], ...tls },
    ],
    rules: [
      allow('front-1', ssPairedPort), allow('front-1', vlessLandingTcp.port),
      allow('front-2', ssPairedPort), allow('front-2', vlessLandingTcp.port),
      'MATCH,REJECT',
    ],
  }));
  const frRes = await fetch(`http://${host}:${frontApi}/configs?force=true`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: frontReloadPath }),
  });
  assert.equal(frRes.status, 204);

  await startMihomo('landing-server', {
    mode: 'rule', 'log-level': 'info', 'external-controller': `${host}:${landingApi}`,
    listeners: [
      { name: 'ss-land', type: 'shadowsocks', listen: host, port: ssLandingRealPort, cipher: ssCipher, password: ssPassword, udp: true },
      { name: 'vless-land', type: 'vless', listen: host, port: vlessLandingRealPort, 'ws-path': '/vless', users: [{ username: 'vl', uuid }], ...tls },
      { name: 'normal-exit', type: 'vless', listen: host, port: normalRealPort, 'ws-path': '/norm', users: [{ username: 'nm', uuid }], ...tls },
    ],
    rules: [
      allow('ss-land', targetHttpPort), allow('ss-land', targetUdpPort),
      allow('vless-land', targetHttpPort), allow('vless-land', targetUdpPort),
      allow('normal-exit', targetHttpPort), allow('normal-exit', targetUdpPort),
      'MATCH,REJECT',
    ],
  });

  const vlessNode = (name, port, path, extra = {}) => ({
    name, type: 'vless', server: host, port, uuid, udp: true,
    network: 'ws', 'ws-opts': { path }, tls: true, servername: 'localhost', fingerprint, ...extra,
  });
  const front1Proxy = vlessNode('Front-1', front1Tcp.port, '/f1');
  const front2Proxy = vlessNode('Front-2', front2Tcp.port, '/f2');
  const normalProxy = vlessNode('Normal-Exit', normalTcp.port, '/norm');
  const lineSS = {
    name: 'Line-SS', type: 'ss', server: host, port: ssPairedPort,
    cipher: ssCipher, password: ssPassword, udp: true, 'dialer-proxy': 'Entry',
  };
  const lineVLESS = vlessNode('Line-VLESS', vlessLandingTcp.port, '/vless', { 'dialer-proxy': 'Entry' });

  const [clientPort, clientApi, udpTunnelPort] = await Promise.all([freeTcpPort(), freeTcpPort(), freeUdpPort()]);

  function buildClientConfig({ entryProxies, entryExtra = {}, includeFronts = true, aiMembers = ['Line-SS', 'Line-VLESS'] }) {
    const proxies = [
      ...(includeFronts ? [front1Proxy, front2Proxy] : []),
      normalProxy, lineSS, lineVLESS,
    ];
    return {
      mode: 'rule', 'mixed-port': clientPort, 'bind-address': host, 'allow-lan': false, 'log-level': 'info',
      'external-controller': `${host}:${clientApi}`,
      tunnels: [{ network: ['udp'], address: `${host}:${udpTunnelPort}`, target: `${host}:${targetUdpPort}`, proxy: 'AI' }],
      proxies,
      'proxy-groups': [
        { name: 'Entry', type: 'select', proxies: entryProxies, ...entryExtra },
        { name: 'AI', type: 'select', proxies: aiMembers },
        { name: 'Normal', type: 'select', proxies: ['Normal-Exit'] },
      ],
      rules: [
        'DOMAIN,ai.lab.invalid,AI',
        'DOMAIN,normal.lab.invalid,Normal',
        `AND,((IP-CIDR,${host}/32),(DST-PORT,${targetHttpPort})),AI`,
        'MATCH,REJECT',
      ],
    };
  }

  // ===== 0. Control checks with mihomo -t =====
  async function checkValidate(label, cfg) {
    const p = join(work, `validate-${label}.yaml`);
    await writeFile(p, writeConfig(cfg));
    try {
      await run(mihomo, ['-t', '-d', work, '-f', p], { timeout: 8000 });
      return { ok: true };
    } catch (e) {
      return { ok: false, output: (e.stdout + e.stderr).trim().split('\n').slice(-2).join(' | ') };
    }
  }
  const controls = {
    emptyArray: await checkValidate('empty-array', buildClientConfig({ entryProxies: [], includeFronts: false })),
    emptyFallbackReject: await checkValidate('empty-fallback', buildClientConfig({ entryProxies: [], entryExtra: { 'empty-fallback': 'REJECT' }, includeFronts: false })),
    explicitReject: await checkValidate('explicit-reject', buildClientConfig({ entryProxies: ['REJECT'], includeFronts: false })),
  };
  console.log('VALIDATE_CONTROLS:', JSON.stringify(controls, null, 2));
  assert.equal(controls.emptyArray.ok, false);
  assert.equal(controls.emptyFallbackReject.ok, false);
  assert.equal(controls.explicitReject.ok, true);

  function snapCounters() {
    return {
      front1Tcp: front1Tcp.stats().connections,
      front2Tcp: front2Tcp.stats().connections,
      ssLandTcp: ssLandTcpConns,
      ssLandUdp: ssLandUdpPkts,
      vlessLandTcp: vlessLandingTcp.stats().connections,
      normalTcp: normalTcp.stats().connections,
      targetTcp: targetTcpHits,
      targetUdp: targetUdpPayloads.length,
    };
  }
  function diffCounters(before, after) {
    return Object.fromEntries(Object.keys(before).map(k => [k, after[k] - before[k]]));
  }

  async function apiGet(api, p) {
    const r = await fetch(`${api}${p}`, { signal: AbortSignal.timeout(3000) });
    assert.equal(r.status, 200);
    return r.json();
  }
  async function apiSelect(api, group, name) {
    const r = await fetch(`${api}/proxies/${encodeURIComponent(group)}`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
      signal: AbortSignal.timeout(3000),
    });
    assert.equal(r.status, 204);
  }
  async function httpViaProxy(targetUrl) {
    try {
      const res = await run('curl', [
        '-q', '--silent', '--show-error', '--fail', '--max-time', '3',
        '--noproxy', '', '--proxy', `http://${host}:${clientPort}`, targetUrl,
      ], { timeout: 5000 });
      return { ok: true, body: res.stdout };
    } catch (e) {
      return { ok: false, err: (e.stderr || e.message).trim().slice(0, 140) };
    }
  }
  async function udpOnce(payload, timeoutMs = 1200) {
    const sock = createSocket('udp4'); // fresh local ephemeral port => fresh UDP 5-tuple!
    try {
      const recv = once(sock, 'message', { signal: AbortSignal.timeout(timeoutMs) });
      sock.send(payload, udpTunnelPort, host);
      const [buf] = await recv;
      return { ok: true, reply: buf.toString() };
    } catch (e) {
      return { ok: false, err: e.name };
    } finally {
      sock.close();
    }
  }

  async function probeAll(api, tag) {
    const entryGroup = await apiGet(api, '/proxies/Entry');
    const aiGroup = await apiGet(api, '/proxies/AI');
    const results = {
      tag,
      entryGroup: { all: entryGroup.all, now: entryGroup.now },
      aiGroup: { all: aiGroup.all, now: aiGroup.now },
      probes: {},
    };
    for (const line of ['Line-SS', 'Line-VLESS']) {
      await apiSelect(api, 'AI', line);
      activeStageTag = `${tag}:${line}:tcp`;
      const bTcp = snapCounters();
      const tcpRes = await httpViaProxy(`http://${host}:${targetHttpPort}/${tag}-${line}-tcp`);
      const aTcp = snapCounters();
      activeStageTag = `${tag}:${line}:udp`;
      const bUdp = snapCounters();
      const udpRes = await udpOnce(`${tag}-${line}-udp-${Math.random().toString(16).slice(2, 8)}`, 1200);
      const aUdp = snapCounters();
      results.probes[line] = {
        tcp: {
          ...tcpRes,
          delta: diffCounters(bTcp, aTcp),
          events: connectionTimeline.filter(e => e.stage === `${tag}:${line}:tcp`),
        },
        udp: {
          ...udpRes,
          delta: diffCounters(bUdp, aUdp),
          events: connectionTimeline.filter(e => e.stage === `${tag}:${line}:udp`),
        },
      };
    }
    activeStageTag = `${tag}:idle`;
    // Independent Normal group via HTTP proxy using DOMAIN rule normal.lab.invalid?
    // Wait: curl sends CONNECT/GET with Host normal.lab.invalid, Mihomo matches DOMAIN,normal.lab.invalid,Normal -> Normal-Exit -> tries to connect normal.lab.invalid which has no DNS!
    // Instead use a dedicated second rule for normal-exit or test Normal via IP+port! Let's add a second targetHttp2 for Normal!
    return results;
  }

  // Dedicated second HTTP target so Normal group routes cleanly by DST-PORT without DNS!
  let normalTargetHits = 0;
  const normalTargetHttp = httpServer((req, res) => {
    normalTargetHits++;
    res.end(`normal-ok:${req.url}:${normalTargetHits}`);
  });
  normalTargetHttp.listen(0, host);
  await once(normalTargetHttp, 'listening');
  const normalTargetPort = normalTargetHttp.address().port;
  closers.push(() => { normalTargetHttp.closeAllConnections(); return new Promise(accept => normalTargetHttp.close(accept)); });

  // Add normalTargetPort to landing-server normal-exit rule via hot-reload
  const landingReloadPath = join(work, 'landing-server', 'config.yaml');
  await writeFile(landingReloadPath, writeConfig({
    mode: 'rule', 'log-level': 'info', 'external-controller': `${host}:${landingApi}`,
    listeners: [
      { name: 'ss-land', type: 'shadowsocks', listen: host, port: ssLandingRealPort, cipher: ssCipher, password: ssPassword, udp: true },
      { name: 'vless-land', type: 'vless', listen: host, port: vlessLandingRealPort, 'ws-path': '/vless', users: [{ username: 'vl', uuid }], ...tls },
      { name: 'normal-exit', type: 'vless', listen: host, port: normalRealPort, 'ws-path': '/norm', users: [{ username: 'nm', uuid }], ...tls },
    ],
    rules: [
      allow('ss-land', targetHttpPort), allow('ss-land', targetUdpPort),
      allow('vless-land', targetHttpPort), allow('vless-land', targetUdpPort),
      allow('normal-exit', normalTargetPort),
      'MATCH,REJECT',
    ],
  }));
  assert.equal((await fetch(`http://${host}:${landingApi}/configs?force=true`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: landingReloadPath }),
  })).status, 204);

  function buildFullClientConfig(opts) {
    const cfg = buildClientConfig(opts);
    cfg.rules = [
      `AND,((IP-CIDR,${host}/32),(DST-PORT,${targetHttpPort})),AI`,
      `AND,((IP-CIDR,${host}/32),(DST-PORT,${normalTargetPort})),Normal`,
      'MATCH,REJECT',
    ];
    return cfg;
  }

  const report = { mihomoVersion: mihomoVer, controls, stages: [] };

  // Exercise the actual exported group, with a local file in place of HTTP.
  const provider = buildProviderTemplate({
    template: {
      'mixed-port': clientPort, 'external-controller': `${host}:${clientApi}`,
      'proxy-groups': [{ name: 'Pool', type: 'select' }], rules: ['MATCH,Pool'],
    },
    policy: { workbench: { memberships: { Pool: { rule: { field: 'name', op: 'contains', values: ['Selected'] } } } } },
  }).config;
  provider['proxy-providers'].proxy1 = { type: 'file', path: './pool.yaml' };
  const providerDir = join(work, 'client-provider');
  await mkdir(providerDir);
  const writePool = name => writeFile(join(providerDir, 'pool.yaml'), writeConfig({ proxies: [{ ...normalProxy, name }] }));
  await writePool('Selected');
  const dynamic = await startMihomo('client-provider', provider);
  for (const name of ['Selected', 'Other', 'Selected']) {
    await writePool(name);
    const reload = await fetch(dynamic.api + '/providers/proxies/proxy1', { method: 'PUT' });
    assert.equal(reload.status, 204);
    const before = normalTargetHits;
    const expected = name === 'Selected';
    assert.equal((await apiGet(dynamic.api, '/proxies/Pool')).now, expected ? name : 'REJECT');
    assert.equal((await httpViaProxy(`http://${host}:${normalTargetPort}/provider`)).ok, expected);
    assert.equal(normalTargetHits - before, Number(expected));
  }
  await dynamic.stop();
  console.log('Provider group matched, empty, recovered: target hits 1, 0, 1');

  // Verify compound provider rules (shared separator, overlapping tokens, exact+part, regex alt, manual-only) in real Mihomo
  const nManual = 'n1-' + '1'.repeat(64);
  const multiProvider = buildProviderTemplate({
    template: {
      'mixed-port': clientPort, 'external-controller': `${host}:${clientApi}`,
      'proxy-groups': [
        { name: 'Region', type: 'select' },
        { name: 'Line', type: 'select' },
        { name: 'TwoTags', type: 'select' },
        { name: 'SameText', type: 'select' },
        { name: 'ExactWithPart', type: 'select' },
        { name: 'RegexAltAndTag', type: 'select' },
        { name: 'Exact', type: 'select' },
        { name: 'ManualOnly', type: 'select' },
      ],
      rules: ['MATCH,TwoTags'],
    },
    policy: {
      groups: { ManualOnly: { include: [nManual] } },
      workbench: {
        memberships: {
          Region: { rule: { field: 'regionCode', op: 'equals', values: ['JP'] } },
          Line: { rule: { field: 'lineType', op: 'equals', values: ['BGP'] } },
          TwoTags: { rule: { op: 'and', items: [{ field: 'regionCode', op: 'equals', values: ['JP'] }, { field: 'lineType', op: 'equals', values: ['BGP'] }] } },
          SameText: { rule: { op: 'and', items: [{ field: 'regionCode', op: 'equals', values: ['JP'] }, { field: 'name', op: 'contains', values: ['JP'] }] } },
          ExactWithPart: { rule: { op: 'and', items: [{ field: 'name', op: 'equals', values: ['JP BGP'] }, { field: 'name', op: 'contains', values: ['BGP'] }] } },
          RegexAltAndTag: { rule: { op: 'and', items: [{ field: 'name', op: 'regex', values: ['HK|JP'] }, { field: 'lineType', op: 'equals', values: ['BGP'] }] } },
          Exact: { rule: { field: 'name', op: 'equals', values: ['JP BGP'] } },
          ManualOnly: {},
        },
      },
    },
  });
  assert.ok(multiProvider.downgrades.some(d => d.group === 'ManualOnly'));
  const mpCfg = multiProvider.config;
  mpCfg['proxy-providers'].proxy1 = { type: 'file', path: './pool-multi.yaml' };
  const multiDir = join(work, 'client-provider-multi');
  await mkdir(multiDir);
  await writeFile(join(multiDir, 'pool-multi.yaml'), writeConfig({
    proxies: [{ ...normalProxy, name: 'JP BGP' }, { ...normalProxy, name: 'Other Node' }],
  }));
  const multiKernel = await startMihomo('client-provider-multi', mpCfg);
  for (const gName of ['Region', 'Line', 'TwoTags', 'SameText', 'ExactWithPart', 'RegexAltAndTag', 'Exact']) {
    assert.deepEqual((await apiGet(multiKernel.api, `/proxies/${gName}`)).all, ['JP BGP'], `${gName} in Mihomo must match only JP BGP`);
  }
  assert.deepEqual((await apiGet(multiKernel.api, '/proxies/ManualOnly')).all, ['REJECT'], 'ManualOnly in Mihomo must never widen to Other Node');
  await multiKernel.stop();

  // ===== STAGE 1: Cold Start - Normal Front =====
  const coldNormal = await startMihomo('client-cold-normal', buildFullClientConfig({ entryProxies: ['Front-1'] }));
  const s1 = await probeAll(coldNormal.api, 'cold-normal');
  const s1NormBefore = normalTargetHits;
  s1.normalGroup = { ...(await httpViaProxy(`http://${host}:${normalTargetPort}/cold-normal`)), hitDelta: normalTargetHits - s1NormBefore };
  report.stages.push(s1);
  assert.equal(s1.probes['Line-SS'].tcp.ok, true);
  assert.equal(s1.probes['Line-SS'].tcp.delta.front1Tcp, 1);
  assert.equal(s1.probes['Line-SS'].tcp.delta.ssLandTcp, 1);
  assert.equal(s1.probes['Line-SS'].tcp.delta.targetTcp, 1);
  assert.equal(s1.probes['Line-SS'].udp.ok, true);
  assert.ok(s1.probes['Line-SS'].udp.delta.front1Tcp >= 1);
  assert.ok(s1.probes['Line-SS'].udp.delta.ssLandUdp >= 1);
  assert.equal(s1.probes['Line-SS'].udp.delta.targetUdp, 1);
  assert.equal(s1.probes['Line-VLESS'].tcp.ok, true);
  assert.equal(s1.probes['Line-VLESS'].tcp.delta.front1Tcp, 1);
  assert.equal(s1.probes['Line-VLESS'].tcp.delta.vlessLandTcp, 1);
  assert.equal(s1.probes['Line-VLESS'].tcp.delta.targetTcp, 1);
  assert.equal(s1.probes['Line-VLESS'].udp.ok, true);
  assert.ok(s1.probes['Line-VLESS'].udp.delta.front1Tcp >= 1);
  assert.ok(s1.probes['Line-VLESS'].udp.delta.vlessLandTcp >= 1);
  assert.equal(s1.probes['Line-VLESS'].udp.delta.targetUdp, 1);
  assert.equal(s1.normalGroup.ok, true);
  await coldNormal.stop();

  // ===== STAGE 2: Cold Start - Entry = [REJECT] =====
  const coldReject = await startMihomo('client-cold-reject', buildFullClientConfig({ entryProxies: ['REJECT'], includeFronts: false }));
  const s2 = await probeAll(coldReject.api, 'cold-reject');
  const s2NormBefore = normalTargetHits;
  s2.normalGroup = { ...(await httpViaProxy(`http://${host}:${normalTargetPort}/cold-reject`)), hitDelta: normalTargetHits - s2NormBefore };
  report.stages.push(s2);
  assert.deepEqual(s2.entryGroup, { all: ['REJECT'], now: 'REJECT' });
  for (const line of ['Line-SS', 'Line-VLESS']) {
    assert.equal(s2.probes[line].tcp.ok, false, `${line} TCP must fail under cold REJECT`);
    assert.equal(s2.probes[line].tcp.delta.front1Tcp, 0);
    assert.equal(s2.probes[line].tcp.delta.front2Tcp, 0);
    assert.equal(s2.probes[line].tcp.delta.ssLandTcp, 0, `${line} TCP must NOT bypass to SS landing`);
    assert.equal(s2.probes[line].tcp.delta.vlessLandTcp, 0, `${line} TCP must NOT bypass to VLESS landing`);
    assert.equal(s2.probes[line].tcp.delta.targetTcp, 0);
    assert.equal(s2.probes[line].udp.ok, false, `${line} UDP must fail under cold REJECT`);
    assert.equal(s2.probes[line].udp.delta.front1Tcp, 0);
    assert.equal(s2.probes[line].udp.delta.ssLandUdp, 0, `${line} UDP must NOT bypass to SS landing`);
    assert.equal(s2.probes[line].udp.delta.vlessLandTcp, 0, `${line} UDP must NOT bypass to VLESS landing`);
    assert.equal(s2.probes[line].udp.delta.targetUdp, 0);
  }
  assert.equal(s2.normalGroup.ok, true, 'Normal group must stay unaffected');
  assert.equal(s2.normalGroup.hitDelta, 1);
  await coldReject.stop();

  // ===== STAGE 3: Hot Reload on SAME kernel (Normal with historical selection Front-2 -> REJECT -> Restore Front-1 without manual select!) =====
  const hot = await startMihomo('client-hot', buildFullClientConfig({ entryProxies: ['Front-1', 'Front-2'] }));
  // Select Front-2 as historical selection state
  await apiSelect(hot.api, 'Entry', 'Front-2');
  const s3a = await probeAll(hot.api, 'hot-before-front2');
  assert.equal(s3a.entryGroup.now, 'Front-2');
  assert.equal(s3a.probes['Line-SS'].tcp.ok, true);
  assert.equal(s3a.probes['Line-SS'].tcp.delta.front2Tcp, 1);
  assert.equal(s3a.probes['Line-VLESS'].tcp.ok, true);
  assert.equal(s3a.probes['Line-VLESS'].tcp.delta.front2Tcp, 1);

  // Open an existing keep-alive TCP connection through Line-VLESS BEFORE hot-reload
  await apiSelect(hot.api, 'AI', 'Line-VLESS');
  const keepAliveSock = tcpConnect(clientPort, host);
  await once(keepAliveSock, 'connect');
  const sendRawHttp = (sock, p) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ ok: false, err: 'TIMEOUT' }), 1500);
    const onData = chunk => { clearTimeout(timer); sock.off('error', onErr); sock.off('close', onClose); resolve({ ok: true, body: chunk.toString().split('\r\n\r\n').pop() }); };
    const onErr = e => { clearTimeout(timer); sock.off('data', onData); sock.off('close', onClose); resolve({ ok: false, err: e.message }); };
    const onClose = () => { clearTimeout(timer); sock.off('data', onData); sock.off('error', onErr); resolve({ ok: false, err: 'CLOSED' }); };
    sock.once('data', onData); sock.once('error', onErr); sock.once('close', onClose);
    sock.write(`GET http://${host}:${targetHttpPort}${p} HTTP/1.1\r\nHost: ${host}:${targetHttpPort}\r\nProxy-Connection: keep-alive\r\nConnection: keep-alive\r\n\r\n`);
  });
  const preExistingBefore = await sendRawHttp(keepAliveSock, '/pre-existing-before');
  assert.equal(preExistingBefore.ok, true);
  const connsBefore = (await apiGet(hot.api, '/connections')).connections?.length ?? 0;

  // Hot-reload SAME kernel to Entry=[REJECT] (NO manual select!)
  await writeFile(hot.cfgPath, writeConfig(buildFullClientConfig({ entryProxies: ['REJECT'], includeFronts: false })));
  const rReject = await fetch(`${hot.api}/configs?force=true`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: hot.cfgPath }),
  });
  assert.equal(rReject.status, 204);
  await delay(150);

  const connsAfterRejectReload = (await apiGet(hot.api, '/connections')).connections?.length ?? 0;
  const preExistingAfterReject = await sendRawHttp(keepAliveSock, '/pre-existing-after-reject');
  keepAliveSock.destroy();

  const s3b = await probeAll(hot.api, 'hot-reject');
  const s3bNormBefore = normalTargetHits;
  s3b.normalGroup = { ...(await httpViaProxy(`http://${host}:${normalTargetPort}/hot-reject`)), hitDelta: normalTargetHits - s3bNormBefore };
  s3b.existingConnectionDiff = { connsBefore, connsAfterRejectReload, preExistingBefore, preExistingAfterReject };
  report.stages.push(s3a, s3b);

  assert.deepEqual(s3b.entryGroup, { all: ['REJECT'], now: 'REJECT' });
  for (const line of ['Line-SS', 'Line-VLESS']) {
    assert.equal(s3b.probes[line].tcp.ok, false, `hot-reject ${line} TCP must fail`);
    assert.equal(s3b.probes[line].tcp.delta.front1Tcp, 0);
    assert.equal(s3b.probes[line].tcp.delta.front2Tcp, 0);
    assert.equal(s3b.probes[line].tcp.delta.ssLandTcp, 0, `hot-reject ${line} TCP must NOT bypass to SS landing`);
    assert.equal(s3b.probes[line].tcp.delta.vlessLandTcp, 0, `hot-reject ${line} TCP must NOT bypass to VLESS landing`);
    assert.equal(s3b.probes[line].tcp.delta.targetTcp, 0);
    assert.equal(s3b.probes[line].udp.ok, false, `hot-reject ${line} UDP must fail`);
    assert.equal(s3b.probes[line].udp.delta.front1Tcp, 0);
    assert.equal(s3b.probes[line].udp.delta.front2Tcp, 0);
    assert.equal(s3b.probes[line].udp.delta.ssLandUdp, 0, `hot-reject ${line} UDP must NOT bypass to SS landing`);
    assert.equal(s3b.probes[line].udp.delta.vlessLandTcp, 0, `hot-reject ${line} UDP must NOT bypass to VLESS landing`);
    assert.equal(s3b.probes[line].udp.delta.targetUdp, 0);
  }
  assert.equal(s3b.normalGroup.ok, true);

  // Close any lingering idle client sockets from earlier stages before restoring Entry=[Front-1]
  await fetch(`${hot.api}/connections`, { method: 'DELETE' }).catch(() => {});
  // Hot-reload SAME kernel to restore Entry=[Front-1] (NO manual PUT /proxies/Entry!)
  await writeFile(hot.cfgPath, writeConfig(buildFullClientConfig({ entryProxies: ['Front-1'], includeFronts: true })));
  const rRestore = await fetch(`${hot.api}/configs?force=true`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: hot.cfgPath }),
  });
  assert.equal(rRestore.status, 204);
  await delay(150);

  const s3c = await probeAll(hot.api, 'hot-restored-auto');
  report.stages.push(s3c);

  assert.deepEqual(s3c.entryGroup, { all: ['Front-1'], now: 'Front-1' }, 'Entry must AUTO-RECOVER from REJECT to Front-1 without manual selection');
  assert.equal(s3c.probes['Line-SS'].tcp.ok, true);
  assert.ok(s3c.probes['Line-SS'].tcp.delta.front1Tcp >= 1);
  assert.equal(s3c.probes['Line-SS'].tcp.delta.front2Tcp, 0);
  assert.ok(s3c.probes['Line-SS'].tcp.delta.ssLandTcp >= 1);
  assert.equal(s3c.probes['Line-SS'].tcp.delta.targetTcp, 1);
  assert.equal(s3c.probes['Line-SS'].udp.ok, true);
  assert.ok(s3c.probes['Line-SS'].udp.delta.front1Tcp >= 1);
  assert.ok(s3c.probes['Line-SS'].udp.delta.ssLandUdp >= 1);
  assert.equal(s3c.probes['Line-SS'].udp.delta.targetUdp, 1);
  assert.equal(s3c.probes['Line-VLESS'].tcp.ok, true);
  assert.ok(s3c.probes['Line-VLESS'].tcp.delta.front1Tcp >= 1);
  assert.equal(s3c.probes['Line-VLESS'].tcp.delta.front2Tcp, 0);
  assert.ok(
    s3c.probes['Line-VLESS'].tcp.delta.vlessLandTcp >= 1,
    `expected vlessLandTcp >= 1, events=${JSON.stringify(s3c.probes['Line-VLESS'].tcp.events)}`,
  );
  assert.equal(s3c.probes['Line-VLESS'].tcp.delta.targetTcp, 1);
  assert.equal(s3c.probes['Line-VLESS'].udp.ok, true);
  assert.ok(s3c.probes['Line-VLESS'].udp.delta.front1Tcp >= 1);
  assert.ok(s3c.probes['Line-VLESS'].udp.delta.vlessLandTcp >= 1);
  assert.equal(s3c.probes['Line-VLESS'].udp.delta.targetUdp, 1);

  await hot.stop();

  // ===== STAGE 4: Nested & Auto-Type Front Groups (FrontProxy -> [Mine=[REJECT], USFrontAuto, FrontFallback(lazy)]) =====
  const hcServer = httpServer((req, res) => { res.statusCode = 204; res.end(); });
  hcServer.listen(0, host);
  await once(hcServer, 'listening');
  const hcPort = hcServer.address().port;
  closers.push(() => { hcServer.closeAllConnections(); return new Promise(accept => hcServer.close(accept)); });
  const hcUrl = `http://${host}:${hcPort}/204`;

  // Allow front-1 to reach hcPort so Mihomo health-checks through Front-1 succeed (just like gstatic.com/generate_204).
  await writeFile(frontReloadPath, writeConfig({
    mode: 'rule', 'log-level': 'info', 'external-controller': `${host}:${frontApi}`,
    listeners: [
      { name: 'front-1', type: 'vless', listen: host, port: front1RealPort, 'ws-path': '/f1', users: [{ username: 'f1', uuid }], ...tls },
      { name: 'front-2', type: 'vless', listen: host, port: front2RealPort, 'ws-path': '/f2', users: [{ username: 'f2', uuid }], ...tls },
    ],
    rules: [
      allow('front-1', ssPairedPort), allow('front-1', vlessLandingTcp.port), allow('front-1', hcPort),
      allow('front-2', ssPairedPort), allow('front-2', vlessLandingTcp.port), allow('front-2', hcPort),
      'MATCH,REJECT',
    ],
  }));
  assert.equal((await fetch(`http://${host}:${frontApi}/configs?force=true`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: frontReloadPath }),
  })).status, 204);

  function buildNestedFrontConfig({ frontAutoProxies, includeFronts = true }) {
    const lineViaComposite = { ...lineSS, name: 'Line-SS', 'dialer-proxy': 'FrontProxy' };
    const lineViaAuto = vlessNode('Line-VLESS', vlessLandingTcp.port, '/vless', { 'dialer-proxy': 'USFrontAuto' });
    return {
      mode: 'rule', 'mixed-port': clientPort, 'bind-address': host, 'allow-lan': false, 'log-level': 'info',
      'external-controller': `${host}:${clientApi}`,
      tunnels: [{ network: ['udp'], address: `${host}:${udpTunnelPort}`, target: `${host}:${targetUdpPort}`, proxy: 'AI' }],
      proxies: [...(includeFronts ? [front1Proxy] : []), normalProxy, lineViaComposite, lineViaAuto],
      'proxy-groups': [
        { name: 'AI', type: 'select', proxies: ['Line-SS', 'Line-VLESS'] },
        { name: 'FrontProxy', type: 'select', proxies: ['Mine', 'FrontFallback', 'USFrontAuto'] },
        { name: 'Mine', type: 'select', proxies: ['REJECT'] },
        { name: 'HKAutoEmpty', type: 'url-test', proxies: ['REJECT'], url: hcUrl, interval: 300, lazy: true, 'expected-status': 204 },
        { name: 'USFrontAuto', type: 'url-test', proxies: frontAutoProxies, url: hcUrl, interval: 300, lazy: true, 'expected-status': 204 },
        { name: 'FrontFallback', type: 'fallback', proxies: ['HKAutoEmpty', 'USFrontAuto'], url: hcUrl, interval: 300, lazy: true, 'expected-status': 204 },
        { name: 'Normal', type: 'select', proxies: ['Normal-Exit'] },
      ],
      rules: [
        `AND,((IP-CIDR,${host}/32),(DST-PORT,${targetHttpPort})),AI`,
        `AND,((IP-CIDR,${host}/32),(DST-PORT,${normalTargetPort})),Normal`,
        'MATCH,REJECT',
      ],
    };
  }

  const nested = await startMihomo('client-nested-front', buildNestedFrontConfig({ frontAutoProxies: ['Front-1'], includeFronts: true }));
  // 4a. FrontProxy selects Mine ([REJECT]) -> Line-SS fails closed on TCP & UDP with 0 leak to landing
  await apiSelect(nested.api, 'FrontProxy', 'Mine');
  await apiSelect(nested.api, 'AI', 'Line-SS');
  let b4 = snapCounters();
  const mineTcp = await httpViaProxy(`http://${host}:${targetHttpPort}/s4-mine-tcp`);
  assert.equal(mineTcp.ok, false);
  assert.equal(diffCounters(b4, snapCounters()).ssLandTcp, 0);
  b4 = snapCounters();
  const mineUdp = await udpOnce('s4-mine-udp', 1200);
  assert.equal(mineUdp.ok, false);
  assert.equal(diffCounters(b4, snapCounters()).ssLandUdp, 0);

  // 4b. FrontProxy selects FrontFallback (lazy=true, HKAutoEmpty=[REJECT] before USFrontAuto=[Front-1]) -> auto-skips empty child!
  await apiSelect(nested.api, 'FrontProxy', 'FrontFallback');
  b4 = snapCounters();
  const fbTcp = await httpViaProxy(`http://${host}:${targetHttpPort}/s4-fb-tcp`);
  assert.equal(fbTcp.ok, true);
  assert.equal(diffCounters(b4, snapCounters()).front1Tcp, 1);
  b4 = snapCounters();
  const fbUdp = await udpOnce('s4-fb-udp', 1200);
  assert.equal(fbUdp.ok, true);
  assert.ok(diffCounters(b4, snapCounters()).ssLandUdp >= 1);

  // 4c. Hot-reload USFrontAuto to [REJECT] -> both nested fallback & direct url-test front fail closed (0 TCP/UDP leak)
  await writeFile(nested.cfgPath, writeConfig(buildNestedFrontConfig({ frontAutoProxies: ['REJECT'], includeFronts: false })));
  assert.equal((await fetch(`${nested.api}/configs?force=true`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: nested.cfgPath }),
  })).status, 204);
  await delay(150);
  for (const line of ['Line-SS', 'Line-VLESS']) {
    await apiSelect(nested.api, 'AI', line);
    b4 = snapCounters();
    assert.equal((await httpViaProxy(`http://${host}:${targetHttpPort}/s4-empty-${line}`)).ok, false);
    const dTcp = diffCounters(b4, snapCounters());
    assert.equal(dTcp.ssLandTcp, 0);
    assert.equal(dTcp.vlessLandTcp, 0);
    b4 = snapCounters();
    assert.equal((await udpOnce(`s4-empty-${line}`, 1000)).ok, false);
    const dUdp = diffCounters(b4, snapCounters());
    assert.equal(dUdp.ssLandUdp, 0);
    assert.equal(dUdp.vlessLandTcp, 0);
  }

  // 4d. Hot-reload USFrontAuto back to [Front-1] -> both auto-recover without manual selection
  await writeFile(nested.cfgPath, writeConfig(buildNestedFrontConfig({ frontAutoProxies: ['Front-1'], includeFronts: true })));
  assert.equal((await fetch(`${nested.api}/configs?force=true`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: nested.cfgPath }),
  })).status, 204);
  await delay(200);
  for (const line of ['Line-SS', 'Line-VLESS']) {
    await apiSelect(nested.api, 'AI', line);
    assert.equal((await httpViaProxy(`http://${host}:${targetHttpPort}/s4-rec-${line}`)).ok, true);
    assert.equal((await udpOnce(`s4-rec-${line}`, 1200)).ok, true);
  }
  await nested.stop();
  console.log('FRONT_EMPTY_REJECT_EXPERIMENT_PASS:', JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error);
  for (const p of processes) console.error(`=== ${p.name} log ===\n${p.log()}`);
  throw error;
} finally {
  await Promise.all(processes.map(p => p.stop().catch(() => {})));
  await Promise.all(closers.map(fn => Promise.resolve().then(fn).catch(() => {})));
  await rm(work, { recursive: true, force: true });
}
