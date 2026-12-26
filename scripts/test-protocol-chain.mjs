import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { compile } from '../src/compile.mjs';
import { writeConfig } from '../src/data.mjs';
import { cleanNative, identityVersion, stableNodeId } from '../src/identity.mjs';

if (!process.env.PW_MIHOMO) throw new Error('Set PW_MIHOMO to the verified Mihomo binary.');
const mihomo = resolve(process.env.PW_MIHOMO);
const run = promisify(execFile);
const host = '127.0.0.1';
const work = await mkdtemp(join(tmpdir(), 'proxy-workflow-protocols-'));
const processes = [];
let hits = 0;
const target = httpServer((req, res) => {
  assert.equal(req.url, '/fixture');
  res.end(`loopback-response-${++hits}`);
});
const udpReceived = [];
const udpTarget = createSocket('udp4');
udpTarget.on('message', (message, sender) => {
  udpReceived.push(message.toString());
  udpTarget.send(`echo:${message}`, sender.port, sender.address);
});
const headersReceived = [];
const handshake = httpServer();
handshake.on('upgrade', (request, socket) => {
  headersReceived.push(request.headers._fixture_route);
  socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
});

async function freePort(server) {
  if ('bind' in server) server.bind(0, host);
  else server.listen(0, host);
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(accept => server.close(accept));
  return port;
}

async function start(name, config) {
  const dir = join(work, name);
  await mkdir(dir);
  const path = join(dir, 'config.yaml');
  await writeFile(path, writeConfig(config));
  await run(mihomo, ['-t', '-d', dir, '-f', path], { timeout: 8000 });
  const child = spawn(mihomo, ['-d', dir, '-f', path], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stopped = once(child, 'exit');
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await stopped;
  }
  let log = '';
  processes.push({ name, stop, log: () => log });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-8000); });
  const api = `http://${config['external-controller']}`;
  for (let attempt = 0; attempt < 50 && child.exitCode === null; attempt++) {
    if (/Listener .* listen err:/.test(log)) throw new Error(`${name} listener failed before traffic\n${log}`);
    const response = await fetch(`${api}/version`, { signal: AbortSignal.timeout(350) }).catch(() => undefined);
    const listening = config.listeners?.every(listener =>
      log.includes(`[${listener.name}] proxy listening at: ${listener.listen}:${listener.port}`)) ?? true;
    const mixedReady = !config['mixed-port'] || log.includes(`Mixed(http+socks) proxy listening at: ${host}:${config['mixed-port']}`);
    const tunnelsReady = !config.tunnels?.length || log.includes('Tunnel(udp/');
    if (response?.ok && listening && mixedReady && tunnelsReady) {
      assert.match((await response.json()).version, /^v1\.19\.34$/);
      return { api, stop };
    }
    await delay(100);
  }
  throw new Error(`${name} Mihomo controller or expected listeners did not start\n${log}`);
}

try {
  target.listen(0, host);
  await once(target, 'listening');
  const targetPort = target.address().port;
  udpTarget.bind(0, host);
  await once(udpTarget, 'listening');
  const udpTargetPort = udpTarget.address().port;
  handshake.listen(0, host);
  await once(handshake, 'listening');
  const handshakePort = handshake.address().port;
  const [clientPort, clientApi, entryApi, exitApi, entryPort, vlessPort, vmessPort, hysteriaPort, unusedPort, udpClientPort] = await Promise.all([
    ...Array.from({ length: 7 }, () => freePort(tcpServer())), ...Array.from({ length: 3 }, () => freePort(createSocket('udp4'))),
  ]);
  assert.notEqual(hysteriaPort, unusedPort);
  const certificate = join(work, 'certificate.pem');
  const key = join(work, 'key.pem');
  const openssl = process.env.PW_OPENSSL || 'openssl';
  await run(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes',
    '-days', '1', '-subj', '/CN=localhost', '-out', certificate, '-keyout', key], { timeout: 5000 })
    .catch(error => { throw new Error(`Could not generate the loopback RSA/SHA-256 test certificate using ${openssl}`, { cause: error }); });
  const tls = { certificate: await readFile(certificate, 'utf8'), 'private-key': await readFile(key, 'utf8') };
  const fingerprint = new X509Certificate(tls.certificate).fingerprint256.replaceAll(':', '').toLowerCase();
  const uuid = '00000000-0000-4000-8000-000000000001';
  const password = 'hysteria-loopback-fixture';
  const obfs = { obfs: 'salamander', 'obfs-password': 'loopback-fixture-obfs' };
  const ws = (type, port, path) => ({
    name: path.slice(1), type, listen: host, port, 'ws-path': path, users: [{ username: 'fixture', uuid }], ...tls,
  });
  const allow = (inbound, port) => `AND,((IN-NAME,${inbound}),(IP-CIDR,${host}/32),(DST-PORT,${port})),DIRECT`;
  await start('entry', {
    mode: 'rule', 'log-level': 'info', 'external-controller': `${host}:${entryApi}`,
    listeners: [ws('vless', entryPort, '/entry')],
    rules: [...[vlessPort, vmessPort, hysteriaPort].map(port => allow('entry', port)), 'MATCH,REJECT'],
  });
  await start('exit', {
    mode: 'rule', 'log-level': 'info', 'external-controller': `${host}:${exitApi}`,
    listeners: [ws('vless', vlessPort, '/vless'), ws('vmess', vmessPort, '/vmess'),
      { name: 'hysteria2', type: 'hysteria2', listen: host, port: hysteriaPort, users: { fixture: password },
        ...obfs, ...tls }],
    rules: [...['vless', 'vmess', 'hysteria2'].flatMap(name => [allow(name, targetPort), allow(name, udpTargetPort)]), 'MATCH,REJECT'],
  });

  const outgoingWs = (name, type, port, path) => ({ name, type, server: host, port, uuid, udp: true,
    network: 'ws', 'ws-opts': { path }, tls: true, servername: 'localhost', fingerprint });
  const entry = outgoingWs('entry', 'vless', entryPort, '/entry');
  const badEntry = { ...entry, name: 'invalid entry', uuid: '00000000-0000-4000-8000-000000000002' };
  const hysteria = { name: 'Hysteria2 exit', type: 'hysteria2', server: host, port: hysteriaPort,
    password, sni: 'localhost', fingerprint, ...obfs };
  const headerProbe = cleanNative({ name: 'WebSocket header probe', type: 'vless', server: host, port: handshakePort, uuid,
    network: 'ws', 'ws-opts': { path: '/capture', headers: { _fixture_route: 'fixture-sent' } } });
  const proxies = [entry, badEntry,
    outgoingWs('VLESS exit', 'vless', vlessPort, '/vless'),
    { ...outgoingWs('VMess exit', 'vmess', vmessPort, '/vmess'), alterId: 0, cipher: 'auto' },
    hysteria, { ...hysteria, name: 'Hysteria2 hopping exit', port: unusedPort, ports: String(hysteriaPort) }, headerProbe];
  const nodes = await Promise.all(proxies.map(async proxy => ({
    id: await stableNodeId(proxy), name: proxy.name, protocol: proxy.type, proxy, eligibility: { accepted: true },
  })));
  const exits = nodes.slice(2, -1);
  const profileId = 'protocol-chain';
  const result = compile({
    snapshot: { schemaVersion: 1, identityVersion, profileId, completeness: 'complete', kind: 'production', nodes },
    template: {
      mode: 'rule', 'mixed-port': clientPort, 'bind-address': host, 'allow-lan': false, 'log-level': 'info',
      'external-controller': `${host}:${clientApi}`,
      tunnels: [{ network: ['udp'], address: `${host}:${udpClientPort}`, target: `${host}:${udpTargetPort}`, proxy: 'Exit' }],
      'proxy-groups': [{ name: 'Entry', type: 'select', proxies: [] }, { name: 'Exit', type: 'select', proxies: [] }],
      rules: ['MATCH,Exit'],
    },
    policy: { schemaVersion: 1, identityVersion, profileId, revision: 1, groups: {
      Entry: { mode: 'manual', members: nodes.slice(0, 2).map(node => node.id), critical: true },
      Exit: { mode: 'manual', members: nodes.slice(2).map(node => node.id), critical: true },
    }, chains: { overrides: Object.fromEntries(exits.map(node => [node.id, { kind: 'group', name: 'Entry' }])) } },
  });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  for (const exit of exits) {
    assert.equal(result.config.proxies.find(proxy => proxy.name === exit.name)['dialer-proxy'], 'Entry');
  }
  const select = async (api, group, name) => {
    const response = await fetch(`${api}/proxies/${group}`, { method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }), signal: AbortSignal.timeout(3000) });
    assert.equal(response.status, 204);
  };
  const request = () => run('curl', ['-q', '--silent', '--show-error', '--fail', '--max-time', '3', '--noproxy', '',
    '--proxy', `http://${host}:${clientPort}`, `http://${host}:${targetPort}/fixture`]);
  async function datagram(payload, timeout) {
    const client = createSocket('udp4');
    try {
      const received = once(client, 'message', { signal: AbortSignal.timeout(timeout) });
      client.send(payload, udpClientPort, host);
      const [reply, sender] = await received;
      assert.equal(sender.address, host);
      assert.equal(sender.port, udpClientPort);
      return reply.toString();
    } finally {
      client.close();
    }
  }
  // Isolate the failed path. Mihomo can retry a queued datagram after a selector change.
  const rejected = await start('client-rejected', result.config);
  await select(rejected.api, 'Entry', badEntry.name);
  for (const exit of exits) {
    await select(rejected.api, 'Exit', exit.name);
    await assert.rejects(request);
    await assert.rejects(datagram(`blocked:${exit.name}`, 750), { name: 'AbortError' });
    assert.equal(hits, 0, exit.name);
    assert.deepEqual(udpReceived, []);
  }
  await rejected.stop();
  const { api } = await start('client-valid', result.config);
  await select(api, 'Entry', entry.name);
  for (const [index, exit] of exits.entries()) {
    await select(api, 'Exit', exit.name);
    assert.equal(await datagram(exit.name, 3000), `echo:${exit.name}`);
    assert.equal((await request()).stdout, `loopback-response-${index + 1}`, exit.name);
    assert.equal(hits, index + 1, exit.name);
  }
  assert.deepEqual(udpReceived, exits.map(exit => exit.name));
  console.log('Mihomo protocol chains: VLESS, VMess and Hysteria2 reached the target through the configured entry. The invalid entry did not reach the target.');
  console.log('Mihomo application UDP: each route returned its distinct echo; the invalid entry delivered no datagram.');
  console.log('Mihomo Hysteria2 hopping: the first successful QUIC connection used ports even with a different port value.');
  await select(api, 'Exit', headerProbe.name);
  await assert.rejects(request);
  assert.deepEqual([...new Set(headersReceived)], ['fixture-sent']);
  console.log('Mihomo WebSocket transport: the loopback server observed the native underscore header.');
} catch (error) {
  for (const { name, log } of processes) console.error(`${name} Mihomo\n${log()}`);
  throw error;
} finally {
  await Promise.all(processes.map(({ stop }) => stop()));
  target.closeAllConnections();
  await new Promise(accept => target.close(accept));
  await new Promise(accept => udpTarget.close(accept));
  await new Promise(accept => handshake.close(accept));
  await rm(work, { recursive: true, force: true });
}
