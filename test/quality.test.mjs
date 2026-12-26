import assert from 'node:assert/strict';
import test from 'node:test';
import { digestIdentity, stableNodeId } from '../src/identity.mjs';
import { readQuality } from '../src/quality.mjs';
import { renameNodes } from '../src/rename.mjs';
import { matchIndex } from '../src/selectors.mjs';
import { createSnapshot, projectSnapshot } from '../src/substore.mjs';
import { referenceProbe, referenceQuery, runReference } from '../src/quality-reference.mjs';

const now = Date.parse('2026-12-09T00:00:00Z');
const produce = nodes => nodes;
const front = { type: 'socks5', name: 'Office · 2×', server: '192.0.2.11', port: 1080, password: 'fixture-secret' };
const land = { ...front, name: 'Carrier · US', server: '192.0.2.13', 'dialer-proxy': front.name };

test('versioned evidence checks its actual native path, provenance and risk model', async () => {
  const pathId = await digestIdentity(await Promise.all([land, front].map(stableNodeId)));
  const measured = { ...land, _pw: { schemaVersion: 1, status: 'ok', accepted: true, provider: 'fixture', path: 'chain', pathId,
    checkedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 1000).toISOString(),
    declared: { country: 'GB', lineType: 'isp' }, riskModel: 'default.v1', risk: { private: 'raw-test-risk' },
    attributes: { country: 'US', asn: 64496, isp: 'Fixture ISP', riskScore: 20 },
  } };
  const capture = (entry, exit, admission = 'upstream') => createSnapshot({
    profileId: 'demo', admission, capturedAt: new Date(now).toISOString(),
    parseProxies: text => JSON.parse(text).proxies,
    data: { result: [entry, exit], raw: { a: [JSON.stringify({ proxies: [entry, exit] })] } },
  });
  const valid = await capture(front, measured);
  const candidate = valid.nodes[1];
  assert.equal(candidate.detection.status, 'ok');
  assert.deepEqual(candidate.attributes, {
    country: 'US', declaredCountry: 'GB', lineType: 'isp', ipType: 'unknown',
    asn: 64496, isp: 'Fixture ISP', riskScore: 20, riskModel: 'default.v1',
  });
  assert.equal(matchIndex({ anyOf: [{ maxRisk: 21 }] }, candidate), -1);
  assert.equal(matchIndex({ anyOf: [{ maxRisk: 21, riskModel: 'other.v1' }] }, candidate), -1);
  assert.equal(matchIndex({ anyOf: [{ maxRisk: 21, riskModel: 'default.v1' }] }, candidate), 0);
  assert.doesNotMatch(JSON.stringify(projectSnapshot(valid)), /fixture-secret|raw-test-risk|192\.0\.2\.|pathId/);
  const changed = (await capture({ ...front, password: 'different-fixture' }, measured)).nodes[1];
  assert.equal(changed.detection.status, 'unknown');
  assert.equal(changed.attributes.riskScore, null);
  assert.equal(changed.attributes.declaredCountry, 'GB');
  assert.equal(readQuality(measured, now + 2000).detection.status, 'expired');
  const newer = { ...measured, _pw: { ...measured._pw, schemaVersion: 2, accepted: false } };
  assert.equal(readQuality(newer, now).attributes.country, null);
  assert.equal(readQuality(newer, now).accepted, false);
  const cache = new Map();
  const [simulation] = await runReference([front], { produce, probe: referenceProbe, query: referenceQuery, cache, now: () => now });
  assert.equal(simulation._pw.simulated, true);
  await assert.rejects(capture(simulation, measured, 'quality'), /E_QUALITY_EVIDENCE/);
});

test('naming is idempotent, updates named dialers and disambiguates in stable order', async () => {
  const entry = { ...front, _pw: { schemaVersion: 1, declared: { country: 'JP' } } };
  const output = await renameNodes([entry, land], { produce, now });
  assert.deepEqual(await renameNodes(output, { produce, now }), output);
  assert.equal(output[0].name, 'Office · 2× [声明 JP]');
  assert.equal(output[1]['dialer-proxy'], output[0].name);
  assert.equal(await stableNodeId(entry), await stableNodeId(output[0]));
  assert.equal(await stableNodeId(land), await stableNodeId(output[1]));
  const extra = { ...entry, server: '192.0.2.12' };
  const forward = await renameNodes([entry, extra], { produce, now });
  const backward = await renameNodes([extra, entry], { produce, now });
  assert.deepEqual(forward, backward.reverse());
  assert.notEqual(forward[0].name, forward[1].name);
  await assert.rejects(renameNodes([entry, entry], { produce, now }), /E_RENAME_DUPLICATE/);
});

test('protected sources and IDs are skipped before any cache access or probe, including through dependencies', async () => {
  const privateId = await stableNodeId(front);
  const cache = {
    get: () => assert.fail('protected path cannot read the measurement cache'),
    set: () => assert.fail('protected path cannot write the measurement cache'),
  };
  for (const args of [{ exemptSources: 'exempt' }, { exemptIds: privateId }]) {
    const guarded = await runReference([{ ...front, _subName: 'exempt' }, land], {
      args, cache, produce, probe: () => assert.fail('protected path cannot probe'),
      query: () => assert.fail('protected path cannot query'),
    });
    assert.deepEqual(guarded.map(item => item._pw.status), ['exempt', 'unknown']);
  }
});
