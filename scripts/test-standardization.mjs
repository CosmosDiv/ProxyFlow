import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { parse, stringify } from 'yaml';

const asOperator = (content, args) => ({ type: 'Script Operator', args: { mode: 'script', content, arguments: args } });

export async function checkStandardization({ expect, local, save, readProject, restart, checkMihomo, fixture, waitFor, published }) {
  const [script, entry, rename, detector, base, examplePolicy] = await Promise.all([
    'dist/policy.js', 'dist/entry.js', 'dist/rename.js', 'dist/quality-reference.js',
    'test/fixtures/base.yaml', 'test/fixtures/policy.json',
  ].map(readProject));
  // Every outbound request goes to the test fixture, independent of node addresses.
  const instrumented = detector
    .replace('probe: Reference.referenceProbe', `probe: async input => {
      const type = Reference.referenceProbe(input).split('.').at(-1);
      const response = await $substore.http.get({ url: ${JSON.stringify(fixture.base + '/probe/')} + type, timeout: 1000 });
      return JSON.parse(response.body).egress;
    }`)
    .replace('query: Reference.referenceQuery', `query: async ({ egress }) => {
      const response = await $substore.http.get({ url: ${JSON.stringify(fixture.base + '/attributes/')} + egress.split('.').at(-1), timeout: 1000 });
      if (response.statusCode !== 200) throw new Error('E_SIMULATED_PROVIDER');
      return JSON.parse(response.body);
    }`);
  assert.notEqual(instrumented, detector);
  const nodes = Array.from({ length: 128 }, (_, index) => ({
    name: `Fixture ${String(index + 1).padStart(3, '0')}${index === 0 ? '  ' : ' '}· 2×`, type: 'socks5',
    server: `198.51.100.${index + 1}`, port: 1080, username: 'synthetic', password: `fixture-${index + 1}`,
  }));
  const protectedNode = { ...nodes[0], name: 'Protected fixture', server: '192.0.2.12' };
  const raw = proxies => stringify({ proxies });
  const writeNodes = (name, proxies) => expect(200, '/api/sub/' + name, 'PATCH', { content: raw(proxies) });
  const profileId = 'standard-scale';
  const defaultPolicy = { ...JSON.parse(examplePolicy), profileId };
  const render = () => expect(200, '/api/file/pw-scale-out');
  const preview = args => expect(200, '/api/preview/file', 'POST', {
    name: 'pw-scale-out', source: 'local', content: script, process: [asOperator(entry, args)],
  });
  const snapshot = async () => JSON.parse(await expect(200, '/api/file/pw-scale-snapshot'));
  const changeCollection = options => expect(200, '/api/collection/pw-scale', 'PATCH', {
    process: [
      asOperator(instrumented, { scope: 'scale', exemptSources: 'pw-scale-exempt', ...options }),
      asOperator(rename, { style: 'suffix' }),
    ],
  });
  await expect(201, '/api/subs', 'POST', { name: 'pw-scale-main', source: 'local', content: raw(nodes) });
  await expect(201, '/api/subs', 'POST', { name: 'pw-scale-exempt', source: 'local', content: raw([protectedNode]) });
  await expect(201, '/api/collections', 'POST', { name: 'pw-scale', subscriptions: ['pw-scale-main', 'pw-scale-exempt'] });

  const args = { profileId, templateFile: 'pw-scale-base', policyFile: 'pw-scale-policy', collection: 'pw-scale' };
  await local(args.templateFile, base);
  await local(args.policyFile, JSON.stringify(defaultPolicy));
  await local('pw-scale-out', script, [asOperator(entry, args)]);
  await local('pw-scale-snapshot', 'snapshot', [asOperator(entry, { profileId, mode: 'snapshot', bundleFile: 'pw-scale-out' })]);
  await local('pw-scale-inspect', 'inspect', [asOperator(entry, { ...args, mode: 'inspect', bundleFile: 'pw-scale-out' })]);

  const counts = () => fixture.counts();
  const timings = {};
  async function measure(label, task) {
    const start = performance.now();
    const value = await task();
    timings[label] = Math.round(performance.now() - start);
    return value;
  }

  const original = await render();
  await expect(200, '/api/collection/pw-scale', 'PATCH', { process: [asOperator(rename, { style: 'original' })] });
  assert.ok(parse(await render()).proxies.some(node => node.name === 'Fixture 001 · 2×'));
  assert.deepEqual(counts(), { probes: 0, attributes: 0 });
  await changeCollection({});
  const cold = await measure('cold', render);
  assert.deepEqual(counts(), { probes: 128, attributes: 1 });
  const coldSnapshot = await snapshot();
  assert.equal(coldSnapshot.nodes.length, 129);
  assert.equal(coldSnapshot.nodes.find(node => node.name === protectedNode.name).detection.status, 'exempt');
  const byAddress = coldSnapshot.nodes.find(node => node.name === 'Fixture 001 · 2× [模拟 JP]');
  assert.equal(byAddress.detection.simulated, true);
  assert.equal(byAddress.attributes.asn, 64496);
  assert.equal(byAddress.attributes.riskModel, 'practice.v1');
  assert.doesNotMatch(JSON.stringify(coldSnapshot), /fixture-1"|203\.0\.113\.|198\.51\.100\./);
  await checkMihomo(cold);
  assert.notEqual(cold, original);

  await measure('warmPreview', () => preview(args));
  await measure('warmGenerate', render);
  const revisions = structuredClone(defaultPolicy);
  revisions.groups.Daily = { mode: 'hybrid', exclude: [byAddress.id], match: { anyOf: [{ riskModel: 'practice.v1', maxRisk: 20 }] } };
  for (let revision = 2; revision <= 4; revision++) {
    revisions.revision = revision;
    await save(args.policyFile, JSON.stringify(revisions));
    const current = parse(await render());
    assert.equal(current['proxy-groups'][0].proxies.includes(byAddress.name), false);
  }
  await save(args.templateFile, base.replace('log-level: warning', 'log-level: error'));
  await render();
  const prior = await snapshot();
  await snapshot();
  await expect(200, '/api/file/pw-scale-inspect');
  assert.deepEqual(counts(), { probes: 128, attributes: 1 });
  assert.equal(prior.nodes.find(node => node.id === byAddress.id).detection.checkedAt, byAddress.detection.checkedAt);
  assert.match(await expect(500, '/api/preview/file', 'POST', {
    name: 'pw-scale-out', source: 'local', content: script, process: [asOperator(entry, { ...args, admission: 'quality' })],
  }), /E_QUALITY_EVIDENCE/);

  nodes.push(...Array.from({ length: 3 }, (_, index) => ({
    ...nodes[index], name: `Added ${index + 1}`, server: `198.51.100.${200 + index}`,
  })));
  await writeNodes('pw-scale-main', nodes);
  await measure('increment', render);
  assert.deepEqual(counts(), { probes: 131, attributes: 1 });
  nodes[0].name = 'Display rename · 2×';
  await writeNodes('pw-scale-main', nodes);
  await writeNodes('pw-scale-exempt', [{ ...protectedNode, name: 'Protected renamed' }]);
  await render();
  const renamed = (await snapshot()).nodes.find(node => node.id === byAddress.id);
  assert.equal(renamed.name, 'Display rename · 2× [模拟 JP]');
  assert.deepEqual(counts(), { probes: 131, attributes: 1 });

  nodes[0].password = 'new-synthetic-password';
  await writeNodes('pw-scale-main', nodes);
  await render();
  assert.deepEqual(counts(), { probes: 132, attributes: 1 });
  nodes[1]['dialer-proxy'] = nodes[0].name;
  await writeNodes('pw-scale-main', nodes);
  const routed = parse(await render());
  assert.deepEqual(counts(), { probes: 133, attributes: 2 });
  assert.equal(routed.proxies.find(node => node.name.startsWith('Fixture 002'))['dialer-proxy'], 'Display rename · 2× [模拟 JP]');
  assert.equal((await snapshot()).nodes.find(node => node.name.startsWith('Fixture 002')).attributes.country, 'US');

  const overlap = counts();
  await Promise.all([render(), render(), preview(args)]);
  assert.deepEqual(counts(), overlap);
  const source = JSON.parse(await expect(200, '/api/collection/pw-scale')).data;
  await expect(201, '/api/collections', 'POST', { ...source, name: 'pw-scale-copy' });
  await local('pw-scale-copy', 'generate', [asOperator(entry, { ...args, collection: 'pw-scale-copy', bundleFile: 'pw-scale-out' })]);
  await expect(200, '/api/file/pw-scale-copy');
  assert.deepEqual(counts(), overlap);

  await expect(201, '/api/artifacts', 'POST', { name: 'pw-scale-artifact', source: 'pw-scale-out', type: 'file',
    platform: 'ClashMeta', sync: true, upload: true, cron: '*/2 * * * * *' });
  await waitFor(() => published('pw-scale-artifact'));
  await expect(200, '/api/artifact/pw-scale-artifact', 'PATCH', { sync: false });
  assert.deepEqual(counts(), overlap);
  await restart();
  assert.equal((await snapshot()).nodes.length, 132);
  await measure('warmRestart', render);
  assert.deepEqual(counts(), overlap);

  await writeNodes('pw-scale-main', nodes.slice(0, 1));
  await changeCollection({ scope: 'expiry', measurementTtlMs: 1000, attributeTtlMs: 1000 });
  await render();
  const pendingExpiry = counts();
  await delay(1150);
  await render();
  assert.deepEqual(counts(), { probes: pendingExpiry.probes + 1, attributes: pendingExpiry.attributes + 1 });

  await changeCollection({ scope: 'failure', measurementTtlMs: 65000, attributeTtlMs: 30000, failureTtlMs: 1000 });
  const beforeFailureSnapshot = await snapshot();
  fixture.fail(true);
  try {
    const rejected = () => expect(500, '/api/file/pw-scale-out');
    assert.match(await rejected(), /E_EMPTY_GROUP/);
    const current = JSON.parse(await expect(200, '/api/file/pw-scale-inspect'));
    const failed = current.nodes.find(node => node.name.startsWith('Display rename'));
    assert.equal(failed.detection.status, 'failed');
    assert.equal(Date.parse(failed.detection.expiresAt) - Date.parse(failed.detection.checkedAt), 1000);
    assert.equal(failed.attributes.riskScore, null);
    const afterFailure = counts();
    assert.match(await rejected(), /E_EMPTY_GROUP/);
    assert.deepEqual(counts(), afterFailure);
    assert.deepEqual(await snapshot(), beforeFailureSnapshot);
  } finally {
    fixture.fail(false);
  }
  const retry = counts();
  await delay(1150);
  await render();
  assert.deepEqual(counts(), { probes: retry.probes, attributes: retry.attributes + 1 });
  assert.ok((await snapshot()).nodes.some(node => node.detection.status === 'ok'));

  const coldOverlap = counts();
  await changeCollection({ scope: 'concurrent-cold' });
  await Promise.all([render(), render(), preview(args)]);
  const final = counts();
  assert.ok(final.probes - coldOverlap.probes >= 1 && final.probes - coldOverlap.probes <= 3);
  assert.ok(final.attributes - coldOverlap.attributes >= 1 && final.attributes - coldOverlap.attributes <= 3);
  assert.equal(fixture.protectedHits(), 0);
  console.log('0.2.0 quality cache ' + JSON.stringify({
    sample: 129, cold: { probes: 128, queries: 1 }, warmAdditional: 0,
    incremental: { probes: 3, queries: 0 }, renameAdditional: 0,
    credentialPath: { probes: 2, queries: 1 }, warmRestartAdditional: 0,
    coldOverlap: { probes: final.probes - coldOverlap.probes, queries: final.attributes - coldOverlap.attributes },
    total: final, timings,
  }));
}
