import assert from 'node:assert/strict';
import test from 'node:test';
import { digestIdentity } from '../src/identity.mjs';
import { freshPolicy } from '../src/editor/project.mjs';
import { nativeWorkspace } from '../src/editor/substore.mjs';
import { generate } from '../src/substore.mjs';

const entrySource = 'fixed ProxyFlow entry';
const baseTemplate = { 'proxy-groups': [{ name: 'Daily', type: 'select', proxies: ['Node A'] }], rules: ['MATCH,Daily'] };
const nextTemplate = { ...baseTemplate, 'mixed-port': 7891 };

async function harness({ policyFailure, readbackMismatch = false, mutateConcurrent = false, timeoutAfterPolicy = false,
  failRollback = false } = {}) {
  const policy = freshPolicy('pair-test');
  policy.workbench.contract = 'explicit-members-v1';
  policy.workbench.templateId = await digestIdentity(baseTemplate);
  const policyContent = JSON.stringify(policy);
  const files = {
    out: { name: 'out', source: 'local', content: 'output', process: [{ type: 'Script Operator', args: {
      mode: 'script', content: entrySource, arguments: { mode: 'generate', profileId: 'pair-test', collection: 'sources',
        policyFile: 'plan', templateFile: 'base', bundleFile: 'core', snapshotFile: 'checkpoint' },
    } }] },
    core: { name: 'core', source: 'local', content: 'compiled core', process: [] },
    plan: { name: 'plan', source: 'local', content: policyContent, process: [] },
    base: { name: 'base', source: 'local', content: JSON.stringify(baseTemplate), process: [] },
    checkpoint: { name: 'checkpoint', source: 'local', content: 'durable-success-snapshot', process: [] },
  };
  const active = { outputFile: 'out', bundleFile: 'core', snapshotFile: 'checkpoint', profileId: 'pair-test',
    policyFile: 'plan', templateFile: 'base', collection: 'sources', admission: 'upstream', output: files.out };
  const patches = [];
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method ?? 'GET';
    requests.push({ path: url.pathname, method });
    const whole = /^\/api\/wholeFile\/(.+)$/.exec(url.pathname);
    if (whole) return new Response(JSON.stringify({ data: files[decodeURIComponent(whole[1])] }));
    const file = /^\/api\/file\/(.+)$/.exec(url.pathname);
    if (!file) return new Response('', { status: 404 });
    const name = decodeURIComponent(file[1]);
    if (method === 'GET') return new Response(files[name]?.content ?? '', { status: files[name] ? 200 : 404 });
    const content = JSON.parse(options.body).content;
    patches.push(name);
    if (name === 'plan' && policyFailure && files.base.content === JSON.stringify(nextTemplate)) {
      if (policyFailure === 'http') return new Response('failed', { status: 503 });
      if (policyFailure === 'concurrent') files.plan.content = JSON.stringify({ thirdParty: true });
    } else if (name === 'base' && content === JSON.stringify(baseTemplate) && failRollback) {
      return new Response('rollback failed', { status: 503 });
    } else if (name === 'plan' && readbackMismatch && files.base.content === JSON.stringify(nextTemplate)) {
      files.plan.content = JSON.stringify({ readback: 'different' });
    } else {
      files[name].content = content;
      if (name === 'plan' && timeoutAfterPolicy && files.base.content === JSON.stringify(nextTemplate)) {
        throw new Error('synthetic response lost after remote write');
      }
    }
    return new Response('{}');
  };
  const online = nativeWorkspace(new URL('http://127.0.0.1/api/file/editor'),
    { outputFile: 'out', snapshotFile: 'checkpoint' }, entrySource);
  const expectedPolicy = { ...files.plan };
  const expectedTemplate = { ...files.base };
  const targetPolicy = structuredClone(policy);
  targetPolicy.revision += 1;
  targetPolicy.workbench.templateId = await digestIdentity(nextTemplate);
  const events = [];
  const restore = () => { globalThis.fetch = originalFetch; };
  return { active, events, expectedPolicy, expectedTemplate, files, online, patches, policy, requests, targetPolicy, restore };
}

test('pair update blocks native generation in the mismatched window, then writes and reads back the complete pair', async () => {
  const h = await harness();
  const durable = h.files.checkpoint.content;
  try {
    const targetText = JSON.stringify(h.targetPolicy);
    const result = await h.online.updatePair(h.active, h.expectedPolicy, h.expectedTemplate,
      JSON.stringify(nextTemplate), targetText, async stage => {
        h.events.push(stage);
        if (stage !== 'template-written') return;
        const nativePolicy = { ...h.policy, content: h.files.plan.content };
        const nativeTemplate = { ...h.expectedTemplate, content: h.files.base.content };
        await assert.rejects(generate({ args: h.active.output.process[0].args.arguments, fileName: 'out',
          produceArtifact: async ({ type, name }) => type === 'collection'
            ? { result: [{ name: 'Node A', type: 'socks5', server: '127.0.0.1', port: 19401 }],
              raw: { sources: ['synthetic source'] } }
            : JSON.stringify([name === 'plan' ? nativePolicy.content : nativeTemplate.content]),
          store: { read: () => null, write: () => assert.fail('mismatched pair must not advance success snapshot') } }), /E_POLICY_TEMPLATE/);
      });
    assert.equal(result.policyFile.content, targetText);
    assert.equal(result.templateFile.content, JSON.stringify(nextTemplate));
    assert.deepEqual(h.patches, ['base', 'plan']);
    assert.deepEqual(h.events, ['template-writing', 'template-written', 'policy-writing', 'complete']);
    assert.equal(h.files.checkpoint.content, durable);
    assert.equal(h.requests.some(request => request.path.endsWith('/checkpoint')), false);
  } finally { h.restore(); }
});

test('queued pair save checks for conflicts before writing its recovery journal', async () => {
  const h = await harness();
  try {
    const events = [[], []];
    const submit = i => h.online.updatePair(h.active, h.expectedPolicy, h.expectedTemplate,
      JSON.stringify(nextTemplate), JSON.stringify(h.targetPolicy), stage => events[i].push(stage));
    const [first, second] = await Promise.allSettled([submit(0), submit(1)]);
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.reason?.message, 'E_ONLINE_CONFLICT');
    assert.deepEqual(events[0], ['template-writing', 'template-written', 'policy-writing', 'complete']);
    assert.deepEqual(events[1], []);
    assert.deepEqual(h.patches, ['base', 'plan']);
  } finally { h.restore(); }
});

test('second-file failure rolls Template back only while the Policy still matches its preflight value', async () => {
  const h = await harness({ policyFailure: 'http' });
  try {
    await assert.rejects(h.online.updatePair(h.active, h.expectedPolicy, h.expectedTemplate,
      JSON.stringify(nextTemplate), JSON.stringify(h.targetPolicy)), /E_ONLINE_HTTP_503/);
    assert.equal(h.files.base.content, h.expectedTemplate.content);
    assert.equal(h.files.plan.content, h.expectedPolicy.content);
    assert.deepEqual(h.patches, ['base', 'plan', 'base']);
  } finally { h.restore(); }
});

test('concurrent Policy edit prevents rollback from overwriting another writer', async () => {
  const h = await harness({ policyFailure: 'concurrent' });
  try {
    await assert.rejects(h.online.updatePair(h.active, h.expectedPolicy, h.expectedTemplate,
      JSON.stringify(nextTemplate), JSON.stringify(h.targetPolicy)), /E_TEMPLATE_PAIR_UNKNOWN/);
    assert.equal(h.files.plan.content, JSON.stringify({ thirdParty: true }));
    assert.equal(h.files.base.content, JSON.stringify(nextTemplate));
    assert.deepEqual(h.patches, ['base', 'plan']);
  } finally { h.restore(); }
});

test('lost Policy response is reconciled by readback without repeating PATCH', async () => {
  const h = await harness({ timeoutAfterPolicy: true });
  try {
    const result = await h.online.updatePair(h.active, h.expectedPolicy, h.expectedTemplate,
      JSON.stringify(nextTemplate), JSON.stringify(h.targetPolicy));
    assert.equal(result.policyFile.content, JSON.stringify(h.targetPolicy));
    assert.deepEqual(h.patches, ['base', 'plan']);
  } finally { h.restore(); }
});

test('a divergent Policy readback leaves recovery required and is not overwritten', async () => {
  const h = await harness({ readbackMismatch: true });
  try {
    await assert.rejects(h.online.updatePair(h.active, h.expectedPolicy, h.expectedTemplate,
      JSON.stringify(nextTemplate), JSON.stringify(h.targetPolicy)), /E_TEMPLATE_PAIR_UNKNOWN/);
    assert.equal(h.files.plan.content, JSON.stringify({ readback: 'different' }));
    assert.equal(h.files.base.content, JSON.stringify(nextTemplate));
  } finally { h.restore(); }
});

test('failed rollback is reported as an unknown pair, preserving the journal decision for the caller', async () => {
  const h = await harness({ policyFailure: 'http', failRollback: true });
  try {
    await assert.rejects(h.online.updatePair(h.active, h.expectedPolicy, h.expectedTemplate,
      JSON.stringify(nextTemplate), JSON.stringify(h.targetPolicy)), /E_TEMPLATE_PAIR_UNKNOWN/);
    assert.equal(h.files.base.content, JSON.stringify(nextTemplate));
    assert.equal(h.files.plan.content, h.expectedPolicy.content);
    assert.deepEqual(h.patches, ['base', 'plan', 'base']);
  } finally { h.restore(); }
});

test('workspace backup pairs the template and policy, excludes runtime state and seals private data', async () => {
  const { exportWorkspace, readWorkspace } = await import('../src/editor/workspace-backup.mjs');
  const policy = freshPolicy('pair-test');
  policy.workbench.contract = 'explicit-members-v1';
  const project = { template: baseTemplate, baseText: JSON.stringify(baseTemplate), policy,
    sources: { url: 'omit-me' }, snapshot: { nodes: ['omit-me'] } };
  const plain = JSON.parse(await exportWorkspace(project));
  assert.deepEqual(Object.keys(plain).sort(), ['baseText', 'kind', 'policy', 'schemaVersion']);
  assert.deepEqual((await readWorkspace(plain)).template, baseTemplate);
  await assert.rejects(readWorkspace({ ...plain, baseText: JSON.stringify(nextTemplate) }), /E_POLICY_TEMPLATE/);
  const privateData = { providers: { abuseipdb: { api_key: 'example-key' } },
    notify: { bark: { url: 'https://api.day.app/example12345', mode: 'alerts' } } };
  await assert.rejects(exportWorkspace(project, privateData), /E_BACKUP_PASSWORD/);
  const password = 'backup practice';
  const sealed = await exportWorkspace(project, privateData, password);
  assert.doesNotMatch(sealed, /example-key|example12345|pair-test|omit-me|backup practice/);
  const envelope = JSON.parse(sealed);
  await assert.rejects(readWorkspace(envelope, 'wrong-password'), /E_BACKUP_PASSWORD/);
  assert.deepEqual((await readWorkspace(envelope, password)).privateData, privateData);
});

test('already applied layout restores only unambiguous renamed groups', async () => {
  const { alignAppliedLayout, datedDownload } = await import('../src/editor/workspace-backup.mjs');
  const policy = { workbench: { layout: [{ base: 'Old', name: 'New' }, { base: 'Other', name: 'Other' }] } };
  const template = { 'proxy-groups': [{ name: 'New' }, { name: 'Other' }] };
  assert.equal(alignAppliedLayout(policy, template).workbench.layout[0].base, 'New');
  assert.equal(policy.workbench.layout[0].base, 'Old');
  assert.equal(alignAppliedLayout(policy, baseTemplate), policy);
  assert.equal(datedDownload('home.test.yaml', new Date(2027, 0, 2, 3, 4, 5)), 'home.test-20270102-030405.yaml');
});
