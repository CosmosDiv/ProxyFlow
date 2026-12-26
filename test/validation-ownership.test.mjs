import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compile.mjs';
import { parseTemplate, writeConfig } from '../src/data.mjs';
import { digestIdentity } from '../src/identity.mjs';
import { builtinResources } from '../src/outbounds.mjs';
import { standardContract } from '../src/standard.mjs';
import { backupForSave, policyForSave, prepareProject } from '../src/editor/persistence.mjs';
import { emptySnapshot, freshPolicy, parseNodeObjects } from '../src/editor/project.mjs';
import { planTemplateImport } from '../src/editor/standard-import.mjs';

const codes = result => result.diagnostics.map(issue => issue.code);
const proxy = { name: 'Fixture Node', type: 'socks5', server: '192.0.2.44', port: 1080 };

async function fixture({ rules = ['MATCH,Proxy'], standard = true } = {}) {
  const policy = freshPolicy('validation');
  const nodes = await parseNodeObjects([proxy], 'Synthetic');
  const snapshot = { ...emptySnapshot(policy), nodes };
  const template = { mode: 'rule', 'mixed-port': 17890,
    'proxy-groups': [{ name: 'Proxy', type: 'select' }], rules };
  if (standard) {
    policy.workbench.contract = standardContract;
    policy.workbench.templateId = await digestIdentity(template);
    policy.groups.Proxy = { mode: 'manual', members: [nodes[0].id], critical: true };
  }
  return { policy, template, snapshot };
}

test('valid MATCH group targets are preserved under declared protection; invalid and cyclic references still block', async () => {
  for (const target of ['Proxy', 'Final', 'DIRECT', 'REJECT']) {
    const project = await fixture({ rules: ['DOMAIN,example.invalid,Proxy', `MATCH,${target}`] });
    if (target === 'Final') {
      project.template['proxy-groups'][0].name = 'Final';
      project.template.rules[0] = 'DOMAIN,example.invalid,Final';
      project.policy.groups = { Final: project.policy.groups.Proxy };
      project.policy.workbench.templateId = await digestIdentity(project.template);
    }
    const result = compile(project);
    assert.equal(result.ok, true, `${target}: ${JSON.stringify(result.diagnostics)}`);
    assert.deepEqual(result.config.rules, project.template.rules);
  }

  const absent = await fixture({ rules: ['MATCH,Missing'] });
  assert.ok(codes(compile(absent)).includes('E_RULE_TARGET'));

  const cyclic = await fixture({ standard: false });
  cyclic.template['proxy-groups'][0].proxies = ['Cycle'];
  cyclic.template['proxy-groups'].push({ name: 'Cycle', type: 'select', proxies: ['Proxy'] });
  assert.ok(codes(compile(cyclic)).includes('E_DEPENDENCY_CYCLE'));

  const noMatch = await fixture({ rules: ['DOMAIN,example.invalid,Proxy'] });
  assert.ok(codes(compile(noMatch)).includes('E_RULE_FALLBACK'));
});

test('legacy MATCH rules are never rewritten; possible PASS fallthrough remains a blocking safety case', async () => {
  const project = await fixture({ standard: false, rules: ['DOMAIN,example.invalid,Proxy', 'MATCH,Proxy'] });
  project.template['proxy-groups'][0].proxies = ['Fixture Node'];
  const result = compile(project);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.ok(result.diagnostics.some(issue => issue.code === 'W_RULE_REJECT_FALLBACK'));
  assert.deepEqual(result.config.rules, project.template.rules);

  project.template['proxy-groups'][0].proxies = ['PASS'];
  const pass = compile(project);
  assert.equal(pass.ok, false);
  assert.ok(codes(pass).includes('E_RULE_FALLBACK'));
  project.template.rules.push('MATCH,REJECT');
  const guarded = compile(project);
  assert.equal(guarded.ok, true, JSON.stringify(guarded.diagnostics));
  assert.deepEqual(guarded.config.rules, project.template.rules);
});

test('invalid default-selected remains visible as a nonblocking diagnostic and preserves the template field', async () => {
  const project = await fixture({ rules: ['MATCH,Proxy'] });
  project.template['proxy-groups'][0]['default-selected'] = 'Fixture Node';
  project.policy.workbench.templateId = await digestIdentity(project.template);
  const valid = compile(project);
  assert.equal(valid.ok, true, JSON.stringify(valid.diagnostics));
  assert.ok(!codes(valid).includes('W_DEFAULT_SELECTED_MISSING'));

  project.template['proxy-groups'][0]['default-selected'] = 'DIRECT';
  project.policy.workbench.templateId = await digestIdentity(project.template);
  const result = compile(project);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  assert.ok(codes(result).includes('W_DEFAULT_SELECTED_MISSING'));
  assert.equal(result.config['proxy-groups'][0]['default-selected'], 'DIRECT');
  assert.deepEqual(result.config['proxy-groups'][0].proxies, ['Fixture Node']);
  const saved = await policyForSave(await prepareProject(project));
  assert.ok(saved.includes('"default-selected"') === false, 'default-selected belongs to the template, not Policy');

  project.template['proxy-groups'][0]['default-selected'] = 'REJECT';
  project.policy.workbench.templateId = await digestIdentity(project.template);
  assert.ok(codes(compile(project)).includes('W_DEFAULT_SELECTED_MISSING'));

  project.policy.workbench.nodeRoles = { [project.snapshot.nodes[0].id]: 'front' };
  project.policy.workbench.groupRoles = [];
  const protectedGroup = compile(project);
  assert.ok(codes(protectedGroup).includes('E_EMPTY_GROUP'));
});

test('stale default-selected cannot restore front-only, landing-only or rejected exempt nodes', async () => {
  const project = await fixture();
  const protectedNodes = await parseNodeObjects([
    { ...proxy, name: 'Front Only', port: 1081 },
    { ...proxy, name: 'Landing Only', port: 1082 },
    { ...proxy, name: 'Residential Exempt', port: 1083 },
  ], 'Protected synthetic');
  const [front, landing, exempt] = protectedNodes;
  project.snapshot.nodes.push(...protectedNodes);
  project.policy.workbench.nodeRoles = { [front.id]: 'front', [landing.id]: 'landing' };
  exempt.eligibility.accepted = false;
  exempt.detection = { status: 'exempt' };
  exempt.attributes = { ipType: 'residential' };

  for (const target of [front.name, landing.name, exempt.name]) {
    project.template['proxy-groups'][0]['default-selected'] = target;
    project.policy.workbench.templateId = await digestIdentity(project.template);
    const result = compile(project);
    assert.equal(result.ok, true, `${target}: ${JSON.stringify(result.diagnostics)}`);
    assert.ok(codes(result).includes('W_DEFAULT_SELECTED_MISSING'));
    const group = result.config['proxy-groups'].find(item => item.name === 'Proxy');
    assert.deepEqual(group.proxies, ['Fixture Node']);
    assert.equal(group['default-selected'], target);
    assert.ok(result.config['proxy-groups'].every(item => !(item.proxies ?? []).includes(target)));
    if (target === front.name) {
      assert.ok(result.config.proxies.some(node => node.name === target), 'front-only node remains available for chain references');
    } else {
      assert.ok(!result.config.proxies.some(node => node.name === target));
    }
  }
});

test('empty group rejection is opt-in, explicit empty fallback stays distinct, and built-ins are not nodes', async () => {
  const base = await fixture({ rules: ['MATCH,Proxy'] });
  const imported = await planTemplateImport(base, { mode: 'rule', 'proxy-groups': [
    { name: 'Auto', type: 'select', 'include-all-proxies': true, filter: 'Fixture Node', 'empty-fallback': 'REJECT' },
  ], rules: ['MATCH,Auto'] });
  assert.equal(imported.next.policy.groups.Auto.emptyAction, 'reject');
  const auto = imported.next.policy.workbench.memberships.Auto;
  const nonempty = compile(imported.next);
  assert.ok(nonempty.ok, JSON.stringify(nonempty.diagnostics));
  assert.deepEqual(nonempty.config['proxy-groups'][0].proxies, ['Fixture Node']);
  assert.equal(nonempty.resources.length, 1);
  assert.ok(builtinResources.some(item => item.name === 'REJECT'));

  imported.next.policy.workbench.memberships.Auto = { ...auto,
    rule: { field: 'name', op: 'equals', values: ['absent'] } };
  const empty = compile(imported.next);
  assert.ok(empty.ok, JSON.stringify(empty.diagnostics));
  assert.deepEqual(empty.config['proxy-groups'][0].proxies, ['REJECT']);
  assert.equal(empty.config['proxy-groups'][0]['empty-fallback'], 'REJECT');
  assert.equal(empty.resources.some(item => item.name === 'REJECT'), false);

  const missing = await fixture({ rules: ['MATCH,Proxy'] });
  missing.policy.groups.Proxy.members = [];
  missing.policy.groups.Proxy.emptyAction = 'fail';
  const blocked = compile(missing);
  assert.ok(codes(blocked).includes('E_EMPTY_GROUP'));
  assert.equal(blocked.config, undefined);
});

test('external Mihomo fields and rule/DNS/listener/provider references survive composition unchanged', async () => {
  const project = await fixture({ rules: ['DOMAIN,example.invalid,Proxy', 'MATCH,Proxy'] });
  const external = {
    dns: { enable: true, nameserver: ['https://dns.example.invalid/dns-query'], 'fake-ip-range': '198.18.0.1/16' },
    tun: { enable: false, stack: 'mixed', 'auto-route': false },
    sniffer: { enable: true, 'parse-pure-ip': false },
    listeners: [{ name: 'local', type: 'mixed', listen: '127.0.0.1', port: 19001, proxy: 'Proxy' }],
    tunnels: [{ network: ['tcp'], address: '127.0.0.1:19002', target: '127.0.0.1:19003', proxy: 'Proxy' }],
    'rule-providers': { Fixture: { type: 'http', behavior: 'domain', url: 'https://example.invalid/list', path: './rules/fixture.yaml', proxy: 'Proxy' } },
    profile: { 'store-selected': false, 'store-fake-ip': false },
    'vendor-extension': { nested: ['keep', 7, false] },
  };
  Object.assign(project.template, structuredClone(external));
  project.policy.workbench.templateId = await digestIdentity(project.template);
  const result = compile(project);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  for (const [key, value] of Object.entries(external)) assert.deepEqual(result.config[key], value, key);
  const roundTrip = parseTemplate(writeConfig(result.config));
  for (const [key, value] of Object.entries(external)) assert.deepEqual(roundTrip[key], value, `${key} YAML round-trip`);

  project.template.rules = ['MATCH,Missing'];
  project.policy.workbench.templateId = await digestIdentity(project.template);
  assert.ok(codes(compile(project)).includes('E_RULE_TARGET'));
  project.template['rule-providers'].Fixture.proxy = 'Missing';
  project.policy.workbench.templateId = await digestIdentity(project.template);
  assert.ok(codes(compile(project)).includes('E_PROVIDER_PROXY'));
});
