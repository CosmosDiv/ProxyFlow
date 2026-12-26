import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { compile } from '../src/compile.mjs';
import { digestIdentity, identityVersion } from '../src/identity.mjs';
import { standardContract } from '../src/standard.mjs';
import { createSnapshot, generate, projectSnapshot } from '../src/substore.mjs';

async function fixture() {
  const result = ['F1', 'F2', 'L'].map((name, i) => ({
    name, type: 'socks5', server: '192.0.2.19', port: 4100 + i, _subName: 'Fixture',
  }));
  const data = { result, raw: { Fixture: [JSON.stringify({ proxies: result })] } };
  const profileId = 'front-lab';
  const snapshot = await createSnapshot({ data, profileId, admission: 'upstream', capturedAt: '2026-01-01T00:00:00Z' });
  const [f1, f2, landing] = snapshot.nodes;
  const template = {
    'proxy-groups': ['Entry', 'Daily'].map(name => ({ name, type: 'select' })), rules: ['MATCH,Daily'],
  };
  const policy = {
    schemaVersion: 2, identityVersion, profileId, revision: 1,
    groups: {
      Entry: { mode: 'hybrid', match: { anyOf: [] }, include: [f1.id, f2.id], exclude: [] },
      Daily: { mode: 'manual', members: ['i1-fixed', 'i1-pool'] },
    },
    workbench: {
      contract: standardContract, templateId: await digestIdentity(template),
      groupRoles: ['Entry'], nodeRoles: { [landing.id]: 'landing' },
      derived: {
        'i1-fixed': { name: 'Fixed', nodeId: landing.id },
        'i1-pool': { name: 'Pool', nodeId: landing.id },
      },
    },
    chains: { overrides: {
      'i1-fixed': { kind: 'node', id: f1.id },
      'i1-pool': { kind: 'group', name: 'Entry' },
    } },
  };
  return { data, snapshot, template, policy };
}

test('C-02: direct Policy injection of an acyclic derived member in a front-only group blocks preview and production', async () => {
  const input = await fixture();
  input.policy.groups.Entry.include.push('i1-fixed');
  const original = structuredClone(input.policy);
  for (const snapshot of [input.snapshot, projectSnapshot(input.snapshot)]) {
    const result = compile({ ...input, snapshot });
    assert.deepEqual(result.diagnostics.filter(item => item.severity === 'error'), [
      { code: 'E_ROLE_FRONT_MEMBER', path: 'proxy-groups.Entry', detail: 'Fixed', severity: 'error' },
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.config, undefined);
    assert.deepEqual(result.groups.find(g => g.group === 'Entry').finalIds, original.groups.Entry.include);
  }
  assert.deepEqual(input.policy, original);
});

test('C-02: closed Output allows ordinary select as a front, rejects a role violation and keeps the last successful snapshot', async () => {
  const { data, policy, template } = await fixture();
  const args = { profileId: policy.profileId, collection: 'Lab', templateFile: 'T', policyFile: 'P', snapshotFile: 'S' };
  const files = [
    { name: 'T', content: JSON.stringify(template) }, { name: 'P' },
    { name: 'Out', process: [{ type: 'Script Operator', args: { mode: 'script', arguments: args } }] },
  ];
  const saved = new Map([['files', files]]);
  const store = { read: key => saved.get(key), write: (value, key) => saved.set(key, value) };
  const produceArtifact = async ({ type, name }) => type === 'collection' ? data
    : JSON.stringify([files.find(file => file.name === name).content]);
  const output = now => {
    files[1].content = JSON.stringify(policy);
    return generate({ args, fileName: 'Out', store, produceArtifact, now: () => now });
  };

  policy.workbench.groupRoles = [];
  policy.groups.Entry.include.push('i1-fixed');
  const config = parse(await output(1000));
  assert.deepEqual(config['proxy-groups'].find(g => g.name === 'Entry').proxies, ['F1', 'F2', 'Fixed']);
  assert.equal(config.proxies.find(n => n.name === 'Fixed')['dialer-proxy'], 'F1');
  assert.equal(config.proxies.find(n => n.name === 'Pool')['dialer-proxy'], 'Entry');
  const key = 'pw.snapshot.v3:front-lab:Out:S';
  const previous = saved.get(key);
  assert.equal(previous.snapshot.revision, 1);

  policy.revision++;
  policy.workbench.groupRoles = ['Entry'];
  await assert.rejects(output(2000), /E_ROLE_FRONT_MEMBER: proxy-groups\.Entry/);
  assert.equal(saved.get(key), previous);
  policy.groups.Entry.include.pop();
  const repaired = parse(await output(3000));
  assert.deepEqual(repaired['proxy-groups'].find(g => g.name === 'Daily').proxies, ['Fixed', 'Pool']);
  assert.equal(saved.get(key).snapshot.revision, 2);
});

test('C-02: physical overrides and legacy instances with inherited bindings remain valid front members', async () => {
  const input = await fixture();
  const [f1, f2] = input.snapshot.nodes;
  input.policy.chains.overrides[f2.id] = { kind: 'node', id: f1.id };
  input.policy.instances = { 'i1-old': { nodeId: f2.id, name: 'Old' } };
  input.policy.groups.Entry.include.push('i1-old');
  const result = compile(input);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.deepEqual(result.config['proxy-groups'].find(g => g.name === 'Entry').proxies, ['F1', 'F2', 'Old']);
  for (const name of ['F2', 'Old']) assert.equal(result.config.proxies.find(n => n.name === name)['dialer-proxy'], 'F1');
});
