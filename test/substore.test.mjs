import assert from 'node:assert/strict';
import test from 'node:test';
import { matchIndex } from '../src/selectors.mjs';
import { createSnapshot, generate, projectSnapshot } from '../src/substore.mjs';

const proxy = { name: 'Synthetic', type: 'socks5', server: '127.0.0.1', port: 19401, password: 'fictional', _subName: 'source' };
const parseProxies = text => text.startsWith('{') ? JSON.parse(text).proxies : text.split('\n');
const options = { profileId: 'demo', capturedAt: '2026-12-08T04:00:00.000Z', parseProxies };
const collect = node => ({ result: [node], raw: { source: [JSON.stringify({ proxies: [proxy] })] } });

test('explicit inspection reads the collection only, honors native cache by default, passes explicit noCache, preserves last successful cache and enforces admission', async () => {
  const seen = [];
  const produceArtifact = async ({ type, name, noCache, ignoreFailedRemoteSub, includeRaw }) => {
    assert.equal(type, 'collection');
    assert.equal(name, 'fixture');
    assert.equal(ignoreFailedRemoteSub, 'disabled');
    assert.equal(includeRaw, true);
    seen.push(noCache);
    return collect(proxy);
  };
  const cache = { set: () => assert.fail('inspection cannot write the success cache'), get: () => assert.fail('inspection must be current') };
  const defaultArgs = { profileId: 'demo', collection: 'fixture', mode: 'inspect' };
  const snapshotDefault = await generate({ args: defaultArgs, produceArtifact, cache, parseProxies });
  assert.equal(JSON.parse(snapshotDefault).kind, 'preview');
  assert.doesNotMatch(snapshotDefault, /fictional|127\.0\.0\.1|password|revision/);
  const explicitArgs = { ...defaultArgs, noCache: true };
  await generate({ args: explicitArgs, produceArtifact, cache, parseProxies });
  assert.deepEqual(seen, [false, true]);
  await assert.rejects(generate({ args: { ...defaultArgs, admission: 'quality' }, produceArtifact, cache, parseProxies }), /E_QUALITY_EVIDENCE/);
  await assert.rejects(generate({ args: defaultArgs, produceArtifact: async () => ({ result: [proxy], raw: { source: ['ok', ''] } }), cache }), /E_COLLECTION_INCOMPLETE/);
});

test('failed, empty or ambiguous source reads stop before collection processing and cache writes', async () => {
  const args = { profileId: 'demo', templateFile: 'template', policyFile: 'policy', collection: 'source' };
  const cache = { set: () => assert.fail('a failed read cannot write the successful snapshot') };
  for (const [name, role] of [['policy', 'policyFile'], ['template', 'templateFile']]) {
    for (const broken of [new Error('fixture-private-url'), '["  "]', '["one","two"]', 'invalid result']) {
      const produceArtifact = async options => {
        assert.equal(options.type, 'file');
        assert.equal(options.produceType, 'raw');
        if (options.name !== name) return '["fixture"]';
        if (broken instanceof Error) throw broken;
        return broken;
      };
      await assert.rejects(generate({ args, produceArtifact, cache }), { message: `E_SOURCE_FILE: ${role}` });
    }
  }
});

test('structured eligibility requires fresh evidence in the enhanced path', async () => {
  const attributes = { country: 'JP', ipType: 'residential', native: 'yes', dualIsp: 'yes',
    riskScore: 30, riskFlags: [], lineType: 'declared-line' };
  const evidence = { status: 'ok', accepted: true, checkedAt: '2026-12-08T03:00:00Z', expiresAt: '2026-12-08T05:00:00Z',
    attributes };
  const data = collect({ ...proxy, _pw: evidence });
  await assert.rejects(createSnapshot({ ...options, data, admission: 'quality' }), /E_QUALITY_EVIDENCE/);
  const snapshot = await createSnapshot({ ...options, data, admission: 'upstream' });
  assert.deepEqual(snapshot.nodes[0].attributes, attributes);
  assert.equal(snapshot.nodes[0].proxy.password, 'fictional');
  assert.equal(snapshot.nodes[0].proxy._pw, undefined);
  assert.doesNotMatch(JSON.stringify(projectSnapshot(snapshot)), /fictional|127\.0\.0\.1|password/);
  evidence.expiresAt = '2026-12-08T03:59:59Z';
  await assert.rejects(createSnapshot({ ...options, data, admission: 'quality' }), /E_QUALITY_EVIDENCE/);
  const stale = (await createSnapshot({ ...options, data, admission: 'upstream' })).nodes[0];
  assert.deepEqual(stale.attributes, { country: null, ipType: 'unknown', riskScore: null, lineType: 'declared-line' });
  assert.equal(stale.eligibility.accepted, true);
  assert.equal(matchIndex({ anyOf: [
    { countryIn: ['JP'] }, { ipTypeIn: ['residential'] }, { native: 'yes' }, { dualIsp: 'yes' }, { maxRisk: 30 }, { riskFlagsNone: ['blocked'] },
  ] }, stale), -1);
  assert.equal(matchIndex({ anyOf: [{ lineTypeIn: ['declared-line'] }] }, stale), 0);
  evidence.accepted = false;
  assert.equal((await createSnapshot({ ...options, data, admission: 'quality' })).nodes[0].eligibility.accepted, false);
});

test('one empty, undefined or opaque remote part blocks a nonempty combination while legitimate empty YAML passes', async () => {
  for (const raw of [
    { source: ['ok', ''] },
    { source: ['ok'], missing: [] },
    { source: ['ok'], missing: [''] },
    { source: ['ok'], missing: undefined },
    { source: ['ok'], html: ['<!doctype html><title>502</title>'] },
  ]) {
    await assert.rejects(createSnapshot({ ...options, data: { result: [proxy], raw }, admission: 'upstream' }),
      /E_COLLECTION_INCOMPLETE/);
  }
  const legitimateEmpty = await createSnapshot({
    ...options,
    data: { result: [proxy], raw: { source: [JSON.stringify({ proxies: [proxy] })], emptyYaml: ['proxies: []\n'] } },
    admission: 'upstream',
  });
  assert.equal(legitimateEmpty.nodes.length, 1);
});

test('native structured nodes accept mixed source formats and reject malformed node objects', async () => {
  const data = { result: [proxy, { ...proxy, name: 'Second', _subName: 'surge' }],
    raw: { source: ['socks5://example'], surge: ['Example = ss, example.invalid, 443'] } };
  const snapshot = await createSnapshot({ ...options, data, admission: 'upstream' });
  assert.deepEqual(snapshot.nodes.map(node => node.name), ['Synthetic', 'Second']);
  for (const node of [null, {}, { ...proxy, name: '' }, { ...proxy, type: '' }]) {
    await assert.rejects(createSnapshot({ ...options, data: { ...data, result: [node] }, admission: 'upstream' }), /E_COLLECTION_OUTPUT/);
  }
  await assert.rejects(createSnapshot({ ...options, data: { ...data, result: [] }, admission: 'upstream' }), /E_COLLECTION_OUTPUT/);
});

test('native results cannot report records that Sub-Store silently skipped', async () => {
  const data = { result: [proxy], raw: { source: ['valid record\nmalformed record'] } };
  const snapshot = await createSnapshot({ ...options, data, admission: 'upstream' });
  assert.equal(snapshot.nodes.length, 1);
});
