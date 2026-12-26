import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { compile } from '../src/compile.mjs';
import { writeConfig } from '../src/data.mjs';
import { digestIdentity } from '../src/identity.mjs';
import { emptySnapshot, freshPolicy, parseNodeObjects } from '../src/editor/project.mjs';
import { standardContract } from '../src/standard.mjs';

if (!process.env.PW_MIHOMO) throw new Error('Set PW_MIHOMO to the verified Mihomo v1.19.34 binary.');
const mihomo = resolve(process.env.PW_MIHOMO);
const run = promisify(execFile);
const work = await mkdtemp(join(tmpdir(), 'proxyflow-validation-kernel-'));
const node = { name: 'Kernel fixture', type: 'socks5', server: '127.0.0.1', port: 19081 };

async function fixture(target, { groupName = 'Proxy', defaultSelected } = {}) {
  const policy = freshPolicy('kernel-validation');
  const nodes = await parseNodeObjects([node], 'Synthetic loopback');
  const snapshot = { ...emptySnapshot(policy), nodes };
  const group = { name: groupName, type: 'select', ...(defaultSelected === undefined ? {} : { 'default-selected': defaultSelected }) };
  const template = { mode: 'rule', 'mixed-port': 19080, 'proxy-groups': [group], rules: [`MATCH,${target}`] };
  policy.workbench.contract = standardContract;
  policy.workbench.templateId = await digestIdentity(template);
  policy.groups[groupName] = { mode: 'manual', members: [nodes[0].id] };
  return { policy, snapshot, template };
}

async function kernelAccepts(config, label) {
  const path = join(work, `${label}.yaml`);
  await writeFile(path, writeConfig(config));
  await run(mihomo, ['-t', '-d', work, '-f', path], { timeout: 8000 });
}

try {
  for (const [label, target, groupName] of [
    ['match-proxy', 'Proxy', 'Proxy'],
    ['match-final', 'Final', 'Final'],
    ['match-direct', 'DIRECT', 'Proxy'],
    ['match-reject', 'REJECT', 'Proxy'],
  ]) {
    const project = await fixture(target, { groupName });
    const result = compile(project);
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result.diagnostics)}`);
    assert.deepEqual(result.config.rules, project.template.rules);
    await kernelAccepts(result.config, label);
  }

  for (const [label, selector] of [
    ['dns-proxy-selector', 'Kernel fixture'],
    ['dns-group-selector', 'Proxy'],
    ['dns-interface-selector', 'eth0'],
    ['dns-rules-selector', 'RULES'],
  ]) {
    const project = await fixture('Proxy');
    const uri = `https://1.1.1.1/dns-query#${encodeURIComponent(selector)}&h3=true`;
    project.template.dns = { enable: true, nameserver: [uri] };
    project.policy.workbench.templateId = await digestIdentity(project.template);
    const result = compile(project);
    assert.equal(result.ok, true, `${label}: ${JSON.stringify(result.diagnostics)}`);
    assert.deepEqual(result.config.dns, project.template.dns);
    if (selector === 'eth0') assert.ok(result.diagnostics.some(issue => issue.code === 'W_DNS_SELECTOR_UNVERIFIED'));
    await kernelAccepts(result.config, label);
  }

  const stale = await fixture('Proxy', { defaultSelected: 'Old office' });
  const staleResult = compile(stale);
  assert.equal(staleResult.ok, true, JSON.stringify(staleResult.diagnostics));
  assert.ok(staleResult.diagnostics.some(issue => issue.code === 'W_DEFAULT_SELECTED_MISSING'));
  assert.equal(staleResult.config['proxy-groups'][0]['default-selected'], 'Old office');
  await kernelAccepts(staleResult.config, 'stale-default-selected');

  const missing = await fixture('Missing');
  assert.equal(compile(missing).ok, false);
  assert.ok(compile(missing).diagnostics.some(issue => issue.code === 'E_RULE_TARGET'));
  const noMatch = await fixture('Proxy');
  noMatch.template.rules = ['DOMAIN,example.invalid,Proxy'];
  assert.ok(compile(noMatch).diagnostics.some(issue => issue.code === 'E_RULE_FALLBACK'));

  const cyclic = await fixture('Proxy');
  cyclic.template['proxy-groups'][0].proxies = ['Cycle'];
  cyclic.template['proxy-groups'].push({ name: 'Cycle', type: 'select', proxies: ['Proxy'] });
  delete cyclic.policy.workbench.contract;
  delete cyclic.policy.workbench.templateId;
  cyclic.policy.groups = {};
  assert.ok(compile(cyclic).diagnostics.some(issue => issue.code === 'E_DEPENDENCY_CYCLE'));

  // EMPTY-01 & EMPTY-07: standard explicit empty groups derive REJECT across all 4 supported group types,
  // nested references, and stale default-selected, while Mihomo -t accepts the compiled output.
  for (const type of ['select', 'url-test', 'fallback', 'load-balance']) {
    const emptyProj = await fixture('Top');
    const extra = type === 'select' ? { 'default-selected': 'StaleOld' } : { url: 'http://127.0.0.1:19999/hc', interval: 300 };
    emptyProj.template['proxy-groups'] = [
      { name: 'Top', type: 'select' },
      { name: 'EmptyChild', type, ...extra },
    ];
    emptyProj.policy.workbench.templateId = await digestIdentity(emptyProj.template);
    emptyProj.policy.groups = {
      Top: { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] },
      EmptyChild: { mode: 'hybrid', match: { anyOf: [] }, include: [], exclude: [] },
    };
    emptyProj.policy.workbench.memberships = { Top: { fixed: ['EmptyChild'] } };
    const res = compile(emptyProj);
    assert.equal(res.ok, true, `empty-${type}: ${JSON.stringify(res.diagnostics)}`);
    assert.deepEqual(res.config['proxy-groups'].find(g => g.name === 'EmptyChild').proxies, ['REJECT']);
    assert.ok(res.diagnostics.some(d => d.code === 'I_EMPTY_GROUP_REJECT_FALLBACK' && d.severity === 'info'));
    if (type === 'select') assert.ok(res.diagnostics.some(d => d.code === 'W_DEFAULT_SELECTED_MISSING'));
    await kernelAccepts(res.config, `empty-${type}`);
  }

  console.log('Mihomo 1.19.34 -t accepted DNS proxy, policy-group, interface and RULES selectors with h3 parameters; MATCH,Proxy / MATCH,Final / MATCH,DIRECT / MATCH,REJECT, stale default-selected, and derived REJECT for normal standard empty groups across all 4 group types. Core preserved those fields; absent MATCH targets, missing MATCH and cyclic groups remained blocked.');
} finally {
  await rm(work, { recursive: true, force: true });
}
