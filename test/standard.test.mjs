import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, policyDiagnostics } from '../src/compile.mjs';
import { parseTemplate } from '../src/data.mjs';
import { digestIdentity } from '../src/identity.mjs';
import { dynamicFields } from '../src/outbounds.mjs';
import { standardContract, verifyTemplate } from '../src/standard.mjs';
import { generate, projectSnapshot } from '../src/substore.mjs';
import { emptySnapshot, freshPolicy, parseNodeObjects } from '../src/editor/project.mjs';
import { planTemplateImport } from '../src/editor/standard-import.mjs';
import { initialWorkspace } from '../src/install/initial.mjs';

const proxy = (name, port) => ({ name, type: 'socks5', server: '192.0.2.15', port });
const code = (result, id) => result.diagnostics.some(item => item.code === id);
const names = (result, name) => result.config?.['proxy-groups'].find(group => group.name === name)?.proxies;
const all = { op: 'and', items: [] };

async function fixture() {
  const policy = freshPolicy();
  const nodes = await parseNodeObjects([proxy('HK Entry', 1001), proxy('JP Landing', 1002), proxy('JP Other', 1003)], 'Fixture');
  const snapshot = { ...emptySnapshot(policy), nodes };
  const [front, landing, regular] = nodes;
  const template = {
    mode: 'rule', 'mixed-port': 18001, tun: { enable: false }, 'x-client': { untouched: ['x', 'y'] },
    dns: { enable: false, nameserver: ['tcp://127.0.0.1#h3=true', 'tcp://127.0.0.1#Choice&h3=false'] },
    'rule-providers': { Sample: { type: 'inline', behavior: 'domain', payload: ['demo.invalid'] } },
    rules: ['RULE-SET,Sample,Choice', 'MATCH,Choice', 'MATCH,REJECT'],
    'sub-rules': { Example: ['DOMAIN,example.invalid,Choice', 'MATCH,DIRECT'] },
    'proxy-groups': [
      { name: 'Choice', type: 'select', 'default-selected': 'Auto', 'empty-fallback': 'REJECT', icon: 'local://sample' },
      { name: 'Auto', type: 'url-test', interval: 600, tolerance: 75, url: 'http://127.0.0.1:19401/health' },
      { name: 'Fallback', type: 'fallback', lazy: true, hidden: true },
      { name: 'Balance', type: 'load-balance', strategy: 'consistent-hashing' },
      { name: 'Entry', type: 'select', hidden: true },
    ],
  };
  policy.workbench.contract = standardContract;
  policy.workbench.templateId = await digestIdentity(template);
  policy.workbench.nodeRoles = { [front.id]: 'front', [landing.id]: 'landing' };
  policy.workbench.groupRoles = ['Entry'];
  policy.workbench.derived = { 'i1-line': { name: 'Chained', nodeId: landing.id } };
  policy.workbench.memberships = {
    Choice: { fixed: ['Auto', 'DIRECT', 'Fallback'], order: ['Auto', 'i1-line', 'Fallback', 'DIRECT'] },
    Auto: { rule: all }, Fallback: { fixed: ['Auto'] }, Balance: { rule: all },
  };
  policy.groups = { Choice: { mode: 'manual', members: ['i1-line'] }, Entry: { mode: 'manual', members: [front.id], critical: true } };
  policy.chains = { overrides: { 'i1-line': { kind: 'group', name: 'Entry' } } };
  return { template, policy, snapshot, front, landing, regular };
}

test('standard binds three inputs and emits ordered explicit membership with four runtimes and protected GLOBAL', async () => {
  const input = await fixture();
  const original = structuredClone(input.template);
  const result = compile(input);
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const { config } = result;
  assert.deepEqual(names(result, 'Choice'), ['Auto', 'Chained', 'Fallback', 'DIRECT']);
  assert.deepEqual(names(result, 'Auto'), ['JP Other']);
  assert.deepEqual(names(result, 'Fallback'), ['Auto']);
  assert.deepEqual(names(result, 'Balance'), ['JP Other']);
  assert.deepEqual(names(result, 'Entry'), ['HK Entry']);
  assert.deepEqual(config.proxies.map(node => [node.name, node['dialer-proxy']]),
    [['HK Entry', undefined], ['JP Other', undefined], ['Chained', 'Entry']]);
  assert.ok(!names(result, 'GLOBAL').includes('HK Entry') && !names(result, 'GLOBAL').includes('Entry'));
  assert.ok(code(result, 'W_STANDARD_PROTECTED_GLOBAL'));
  for (const key of Object.keys(input.template).filter(key => key !== 'proxy-groups')) assert.deepEqual(config[key], original[key]);
  for (const group of config['proxy-groups'].filter(group => group.name !== 'GLOBAL')) {
    assert.ok(Array.isArray(group.proxies) && dynamicFields.every(key => !Object.hasOwn(group, key)));
    const { proxies, ...runtime } = group;
    assert.deepEqual(runtime, original['proxy-groups'].find(item => item.name === group.name));
  }
  assert.deepEqual(input.template, original);
  assert.ok(!Object.hasOwn(config, 'proxy-providers'));
  const preview = compile({ ...input, snapshot: projectSnapshot(input.snapshot) });
  assert.deepEqual(preview.groups, result.groups);
  assert.deepEqual(preview.diagnostics, result.diagnostics);
  assert.equal(preview.config, undefined);
});

test('ownership rejects every raw generation field, legacy predicates, drafts and raw node names in Policy', async () => {
  const cases = [
    [input => input.template.proxies = [proxy('Extra', 8101)], 'E_STANDARD_TEMPLATE_NODES'],
    [input => input.template['proxy-providers'] = { Example: { type: 'inline', payload: [] } }, 'E_STANDARD_NODE_PROVIDERS'],
    [input => input.template['proxy-groups'][0].proxies = ['DIRECT'], 'E_STANDARD_TEMPLATE_MEMBERS'],
    ...dynamicFields.map(key => [input => input.template['proxy-groups'][0][key] = false, 'E_STANDARD_DYNAMIC_FIELD']),
    [input => input.policy.groups.Auto = { mode: 'auto', match: { anyOf: [{}] } }, 'E_STANDARD_LEGACY_MATCH'],
    [input => input.policy.workbench.pendingImport = ['Choice'], 'E_STANDARD_IMPORT_PENDING'],
    [input => input.policy.workbench.memberships.Auto.fixed = ['JP Other'], 'E_STANDARD_FIXED_REFERENCE'],
  ];
  for (const [edit, diagnostic] of cases) {
    const input = await fixture();
    edit(input);
    const result = compile(input);
    assert.ok(code(result, diagnostic), diagnostic);
    assert.equal(result.config, undefined);
  }
  const { template, policy } = await fixture();
  await verifyTemplate(policy, template);
  await assert.rejects(verifyTemplate(policy, { ...template, mode: 'direct' }), /E_POLICY_TEMPLATE/);
  delete policy.workbench.templateId;
  assert.ok(policyDiagnostics(policy).length);
  policy.workbench.contract = 'future';
  assert.ok(policyDiagnostics(policy).length);
});

test('standard leaves rule fallback unchanged and blocks when declared protections need a terminal action', async () => {
  const input = await fixture();
  input.template.rules.pop();
  const unprotectedTarget = compile(input);
  assert.equal(unprotectedTarget.ok, true, JSON.stringify(unprotectedTarget.diagnostics));
  assert.ok(!code(unprotectedTarget, 'E_STANDARD_RULE_PROTECTION'));
  assert.deepEqual(unprotectedTarget.config.rules, input.template.rules);
  input.policy.workbench.memberships.Choice.fixed.push('PASS');
  assert.ok(code(compile(input), 'E_STANDARD_RULE_PROTECTION'));
  for (const key of ['globalRule', 'nodeRoles', 'groupRoles', 'derived']) delete input.policy.workbench[key];
  delete input.policy.chains;
  input.policy.groups.Choice.members = [input.landing.id];
  delete input.policy.groups.Entry.critical;
  const warning = compile(input);
  assert.ok(warning.ok && code(warning, 'W_STANDARD_RULE_FALLTHROUGH'));
  assert.deepEqual(warning.config.rules, input.template.rules);
  for (const tail of [['MATCH,DIRECT'], ['MATCH,REJECT'], ['MATCH,PASS', 'MATCH,REJECT']]) {
    input.template.rules = tail;
    assert.deepEqual(compile(input).config.rules, tail);
  }
  input.template.rules = ['FINAL,REJECT'];
  assert.ok(code(compile(input), 'E_RULE_REFERENCE_UNVERIFIABLE'));
  input.template.rules = ['MATCH,REJECT'];
  input.policy.workbench.memberships.Auto.rule = { field: 'name', op: 'equals', values: ['unmatched'] };
  input.policy.groups.Auto = { mode: 'auto', match: { anyOf: [] }, emptyAction: 'reject' };
  input.template['proxy-groups'][1]['empty-fallback'] = 'DIRECT';
  assert.ok(code(compile(input), 'E_STANDARD_EMPTY_CONFLICT'));
});

test('native known outbounds check protection, ambiguity and group-name reuse without rewriting', async () => {
  const cases = [
    [t => t.dns.nameserver.push('tcp://127.0.0.1#HK%20Entry&h3=true'), 'E_STANDARD_DNS_OUTBOUND'],
    [t => t.rules.unshift('DOMAIN,example.invalid,HK Entry'), 'E_RULE_TARGET'],
    [t => t['sub-rules'].Example.unshift('DOMAIN,example.invalid,HK Entry'), 'E_RULE_TARGET'],
    [t => t.listeners = [{ type: 'mixed', proxy: 'HK Entry' }], 'E_LISTENER_PROXY'],
    [t => t.tunnels = [{ proxy: 'HK Entry' }], 'E_TUNNEL_PROXY'],
    [t => t['rule-providers'].A = { type: 'http', proxy: 'HK Entry' }, 'E_PROVIDER_PROXY'],
  ];
  for (const [edit, expected] of cases) {
    const input = await fixture();
    edit(input.template);
    assert.ok(code(compile(input), expected), expected);
  }
  for (const selector of ['JP%20Other', 'Choice']) {
    const input = await fixture();
    const uri = `https://dns.fixture.invalid/dns-query#${selector}&h3=true&ecs=192.0.2.0%2F24`;
    input.template.dns.nameserver.push(uri);
    const result = compile(input);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.ok(result.config.dns.nameserver.includes(uri));
  }
  for (const selector of ['eth0', 'RULES', 'Absent']) {
    const input = await fixture();
    const uri = `https://dns.fixture.invalid/dns-query#${selector}&h3=true&ecs=192.0.2.0%2F24`;
    input.template.dns.nameserver.push(uri);
    const result = compile(input);
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.ok(result.config.dns.nameserver.includes(uri));
    if (selector !== 'RULES') assert.ok(code(result, 'W_DNS_SELECTOR_UNVERIFIED'));
  }
  {
    const input = await fixture();
    input.template['sub-rules'] = { Protected: ['MATCH,HK Entry'] };
    input.template.listeners = [{ name: 'Protected listener', type: 'http', listen: '127.0.0.1', port: 18098, rule: 'Protected' }];
    input.policy.workbench.templateId = await digestIdentity(input.template);
    const result = compile(input);
    assert.ok(code(result, 'E_RULE_TARGET'));
    assert.ok(code(result, 'E_LISTENER_FALLBACK'));
    input.template['sub-rules'].Protected = ['MATCH,DIRECT'];
    input.template.listeners[0].proxy = 'HK Entry';
    input.policy.workbench.templateId = await digestIdentity(input.template);
    assert.ok(code(compile(input), 'E_LISTENER_PROXY'));
  }
  {
    const input = await fixture();
    input.template.dns.nameserver.push('https://dns.fixture.invalid/dns-query#JP%20Landing&h3=true');
    const result = compile(input);
    assert.ok(code(result, 'E_STANDARD_DNS_OUTBOUND'));
    assert.equal(result.config, undefined);
  }
  {
    const input = await fixture();
    const [collision] = await parseNodeObjects([proxy('JP Other', 1004)], 'Fixture');
    input.snapshot.nodes.push(collision);
    input.template.dns.nameserver.push('https://dns.fixture.invalid/dns-query#JP%20Other');
    const result = compile(input);
    assert.ok(code(result, 'E_STANDARD_DNS_OUTBOUND'));
    assert.ok(code(result, 'W_RESOURCE_DISPLAY_NAMES'));
    assert.equal(result.config, undefined);
  }
  const input = await fixture();
  input.policy.workbench.layout = input.template['proxy-groups'].map(group => ({
    base: group.name, name: group.name === 'Choice' ? 'Another' : group.name,
  }));
  input.policy.workbench.memberships.Another = input.policy.workbench.memberships.Choice;
  input.policy.groups.Another = input.policy.groups.Choice;
  delete input.policy.groups.Choice;
  delete input.policy.workbench.memberships.Choice;
  input.snapshot.nodes.push(...await parseNodeObjects([proxy('Choice', 18108)], 'Extra'));
  assert.ok(code(compile(input), 'E_RULE_TARGET'));
});

test('limited import detaches resources, preserves extensions, and leaves unproven exclusions and identities blocked', async () => {
  const policy = freshPolicy();
  const project = { policy, sources: {}, snapshot: emptySnapshot(policy) };
  const input = parseTemplate(`
proxies:
  - {name: 'JP Node', type: socks5, server: 192.0.2.15, port: 1001}
  - {name: 'HK Node', type: socks5, server: 192.0.2.15, port: 1002}
proxy-providers:
  HTTP: {type: http, url: 'http://127.0.0.1:9/never', path: unreachable}
  Disk: {type: file, path: do-not-read}
  Inline: {type: inline, payload: []}
proxy-groups:
  - {name: '🧭 Nested', type: select, proxies: [DIRECT, JP Node, REJECT], default-selected: JP Node}
  - {name: 'Auto', type: select, empty-fallback: REJECT, include-all-proxies: true, filter: 'JP|HK', exclude-filter: '(?=HK)', proxies: ['🧭 Nested']}
  - {name: 'Off', type: select, proxies: [REJECT], include-all-proxies: false, use: []}
  - {name: 'Unknown', type: select, use: [Disk], proxies: [REJECT]}
  - {name: 'Wrong shape', type: select, include-all: 'yes', proxies: [REJECT]}
x-client: &client {label: preserved}
x-copy: {<<: *client, extra: 1}
rules: ["DOMAIN,domain.invalid,JP Node","MATCH,REJECT"]
`);
  const untouched = structuredClone(input);
  const { next, details, providers, nativeNames } = await planTemplateImport(project, input, { extractedSource: 'Local' });
  assert.deepEqual(input, untouched);
  assert.equal(providers, 3);
  assert.deepEqual(nativeNames, ['JP Node']);
  assert.equal(next.snapshot.nodes.length, 2);
  assert.ok(!Object.hasOwn(next.template, 'proxies') && !Object.hasOwn(next.template, 'proxy-providers'));
  assert.deepEqual(Object.keys(parseTemplate(next.sources.Local)), ['proxies']);
  assert.deepEqual(next.template['x-copy'], { label: 'preserved', extra: 1 });
  assert.deepEqual(next.policy.workbench.pendingImport, ['Auto', 'Unknown', 'Wrong shape']);
  assert.match(details.find(item => item.group === 'Auto').reason, /排除/);
  assert.match(details.find(item => item.group === 'Wrong shape').reason, /字段的值/);
  assert.deepEqual(next.policy.workbench.memberships.Auto.fixed, ['🧭 Nested']);
  assert.equal(next.policy.workbench.memberships.Auto.rule, undefined);
  assert.ok(code(compile(next), 'E_STANDARD_IMPORT_PENDING'));
  delete next.policy.workbench.pendingImport;
  const result = compile(next);
  assert.deepEqual(names(result, '🧭 Nested'), ['DIRECT', 'JP Node', 'REJECT']);
  assert.deepEqual(result.config.rules, input.rules);
  const changed = { ...next, snapshot: { ...next.snapshot, nodes: await parseNodeObjects([proxy('JP Node', 9999)], 'Other') } };
  assert.ok(code(compile(changed), 'E_RULE_TARGET'));
  const staged = await planTemplateImport(changed, input, { online: true });
  assert.ok(staged.next.policy.workbench.pendingImport.includes('🧭 Nested'));
  assert.equal(staged.next.sources, changed.sources);
  await assert.rejects(planTemplateImport(project, input, { online: true, extractedSource: 'Forbidden' }), /E_RESTRICTED/);
});

test('empty source placeholders are removed without changing other YAML fields or accepting malformed sources', async () => {
  const policy = freshPolicy();
  const text = `proxies:
proxy-providers:
external-controller: 127.0.0.1:9091
external-ui: custom
secret: user-supplied
proxy-groups: [{name: Main, type: select}]
rules: ["MATCH,REJECT"]
`;
  const input = parseTemplate(text);
  const { next } = await planTemplateImport({ policy }, input, { text, online: true });
  assert.equal(input.proxies, null);
  assert.equal(input['proxy-providers'], null);
  assert.deepEqual(parseTemplate(next.baseText), next.template);
  const expected = { ...input };
  delete expected.proxies;
  delete expected['proxy-providers'];
  assert.deepEqual(next.template, expected);
  await verifyTemplate(next.policy, next.template);
  for (const invalid of [{ proxies: {} }, { 'proxy-providers': [] }, { proxies: false }]) {
    await assert.rejects(planTemplateImport({ policy }, { ...input, ...invalid }), /E_TEMPLATE_STRUCTURE/);
  }
});

test('Mini imports before and after node refresh, keeping DIRECT ahead of automatic members', async () => {
  const { templateContent, policyContent } = await initialWorkspace();
  const template = parseTemplate(templateContent);
  const policy = JSON.parse(policyContent);
  const text = `proxy-providers:
proxies:
proxy-groups:
  - {name: 国外流量, type: select, include-all: true, empty-fallback: REJECT}
  - {name: 国内流量, type: select, include-all: true, proxies: [DIRECT]}
  - {name: 漏网之鱼, type: select, include-all: true, empty-fallback: REJECT}
rules: ["MATCH,漏网之鱼"]
`;
  const snapshot = { ...emptySnapshot(policy), nodes: await parseNodeObjects([proxy('B', 9011), proxy('A', 9012)], 'Lab') };
  for (const nodes of [[], snapshot.nodes]) {
    const { next } = await planTemplateImport({ template, policy, snapshot: { ...snapshot, nodes } },
      parseTemplate(text), { text, online: true });
    assert.equal(next.policy.workbench.pendingImport, undefined);
    const result = compile({ ...next, snapshot });
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    assert.deepEqual(names(result, '国内流量'), ['DIRECT', 'A', 'B']);
    assert.deepEqual(names(result, '国外流量'), ['A', 'B']);
    assert.deepEqual(names(result, '漏网之鱼'), ['A', 'B']);
  }
  const previous = structuredClone(policy);
  for (const membership of Object.values(previous.workbench.memberships)) {
    membership.rule = { field: 'name', op: 'regex', values: ['.+'] };
  }
  previous.workbench.memberships['国外流量'].rule.values = ['^B'];
  const updated = await planTemplateImport({ template, policy: previous, snapshot }, parseTemplate(text));
  assert.deepEqual(updated.next.policy.workbench.pendingImport, ['国外流量']);
  assert.deepEqual(updated.next.policy.workbench.memberships['国外流量'].rule.values, ['^B']);
  const group = parseTemplate(text)['proxy-groups'][1];
  for (const patch of [{ filter: 'A' }, { 'empty-fallback': 'DIRECT' }, { proxies: ['REJECT'] }]) {
    const { next } = await planTemplateImport({ policy, template, snapshot }, {
      'proxy-groups': [{ ...group, ...patch }], rules: ['MATCH,国内流量'],
    });
    assert.deepEqual(next.policy.workbench.pendingImport, ['国内流量']);
  }
});

test('narrow dynamic import matches literal casing, Unicode and sort including a previously absent candidate', async () => {
  const policy = freshPolicy();
  const nodes = await parseNodeObjects([proxy('JP 二', 9800), proxy('jp lowercase', 9801), proxy('é HK', 9802),
    proxy('é', 9803), proxy('JP 𐀀', 9804), proxy('JP \uE000', 9805)], 'A');
  const snapshot = { ...emptySnapshot(policy), nodes };
  const input = { 'proxy-groups': [{ name: 'Auto', type: 'select', 'include-all-proxies': true, filter: 'JP|é',
    'empty-fallback': 'REJECT' }], rules: ['MATCH,REJECT'] };
  const { next } = await planTemplateImport({ policy, snapshot, sources: {} }, input);
  assert.deepEqual(names(compile(next), 'Auto'), ['JP 二', 'JP \uE000', 'JP 𐀀', 'é HK']);
  const added = await parseNodeObjects([proxy('JP A', 18801)], 'B');
  assert.deepEqual(names(compile({ ...next, snapshot: { ...snapshot, nodes: [...nodes, ...added] } }), 'Auto'),
    ['JP A', 'JP 二', 'JP \uE000', 'JP 𐀀', 'é HK']);
  assert.deepEqual(names(compile({ ...next, snapshot: { ...snapshot, nodes: [nodes[1]] } }), 'Auto'), ['REJECT']);
  const unsafe = [
    { filter: '(?=JP)' }, { use: ['Other'] }, { 'exclude-type': 'socks5' }, { 'exclude-filter': 'bad' },
    { proxies: ['DIRECT'] }, { 'empty-fallback': 'DIRECT' }, { type: 'url-test' },
  ];
  for (const overlay of unsafe) {
    const attempt = await planTemplateImport({ policy, snapshot, sources: {} },
      { ...input, 'proxy-groups': [{ ...input['proxy-groups'][0], ...overlay }] });
    assert.deepEqual(attempt.next.policy.workbench.pendingImport, ['Auto']);
  }
});

test('template migration keeps exact group assignments and requires explicit rename mapping', async () => {
  const base = await fixture();
  base.policy.workbench.globalRule = { op: 'and', items: [{ field: 'name', op: 'contains', values: ['JP'] }] };
  const nextTemplate = structuredClone(base.template);
  nextTemplate['mixed-port'] = 18002;
  nextTemplate.dns.nameserver.push('https://dns.example/query');
  nextTemplate.rules = ['DOMAIN,new.invalid,Choice', 'MATCH,Choice'];
  nextTemplate['proxy-groups'] = nextTemplate['proxy-groups'].filter(group => group.name !== 'Fallback');
  nextTemplate['proxy-groups'].push({ name: 'Fallback v2', type: 'fallback' }, { name: 'Added', type: 'select' });

  const unmapped = await planTemplateImport(base, nextTemplate, { online: true });
  assert.deepEqual(unmapped.removedSettings, ['Fallback']);
  assert.ok(!unmapped.next.policy.workbench.memberships?.['Fallback v2']);
  assert.deepEqual(unmapped.next.policy.workbench.memberships.Choice.order, ['Auto', 'i1-line', 'DIRECT']);
  assert.deepEqual(unmapped.next.policy.workbench.memberships.Choice.fixed, ['Auto', 'DIRECT']);

  const migrated = await planTemplateImport(base, nextTemplate, { online: true, groupMappings: { Fallback: 'Fallback v2' } });
  const policy = migrated.next.policy;
  assert.deepEqual(migrated.renamedGroups, [['Fallback', 'Fallback v2']]);
  assert.deepEqual(policy.groups.Choice, base.policy.groups.Choice);
  assert.deepEqual(policy.groups.Entry, base.policy.groups.Entry);
  assert.deepEqual(policy.groups['Fallback v2'], base.policy.groups.Fallback);
  assert.deepEqual(policy.workbench.memberships.Choice.order, ['Auto', 'i1-line', 'Fallback v2', 'DIRECT']);
  assert.deepEqual(policy.workbench.memberships['Fallback v2'], base.policy.workbench.memberships.Fallback);
  assert.deepEqual(policy.workbench.groupRoles, ['Entry']);
  assert.deepEqual(policy.workbench.nodeRoles, base.policy.workbench.nodeRoles);
  assert.deepEqual(policy.workbench.globalRule, base.policy.workbench.globalRule);
  assert.deepEqual(policy.chains, { overrides: { 'i1-line': { kind: 'group', name: 'Entry' } } });
  assert.deepEqual(migrated.next.template.rules, nextTemplate.rules);
  assert.deepEqual(migrated.next.template.dns.nameserver, nextTemplate.dns.nameserver);
  assert.equal(migrated.next.template['mixed-port'], 18002);
  assert.equal(migrated.next.template['x-client'].untouched[1], 'y');
  assert.deepEqual(migrated.addedGroups, ['Added']);
  assert.deepEqual(migrated.removedSettings, []);
  await assert.rejects(planTemplateImport(base, nextTemplate, { groupMappings: { Fallback: 'Added', Auto: 'Added' } }), /E_TEMPLATE_GROUP_MAP_CONFLICT/);
});

test('Sub-Store preflights incompatible pairs and pending imports without fetching the node collection', async () => {
  const { template, policy } = await fixture();
  template['proxy-groups'][0]['exclude-filter'] = '';
  policy.workbench.templateId = await digestIdentity(template);
  let collectionCalls = 0;
  const produceArtifact = async ({ type, name }) => {
    if (type === 'collection') { collectionCalls++; throw new Error('must not fetch'); }
    return JSON.stringify([JSON.stringify(name === 'yaml' ? template : policy)]);
  };
  const options = { fileName: 'file', args: { profileId: policy.profileId, collection: 'fixture', templateFile: 'yaml', policyFile: 'json' },
    produceArtifact };
  await assert.rejects(generate(options), /E_STANDARD_DYNAMIC_FIELD/);
  delete template['proxy-groups'][0]['exclude-filter'];
  await assert.rejects(generate(options), /E_POLICY_TEMPLATE/);
  policy.workbench.templateId = await digestIdentity(template);
  policy.workbench.pendingImport = ['Choice'];
  await assert.rejects(generate(options), /E_STANDARD_IMPORT_PENDING/);
  assert.equal(collectionCalls, 0);
});

test('standard example is bound and large imports keep every unsupported group visible without changing rule order', async () => {
  const { readFile } = await import('node:fs/promises');
  const read = file => readFile(new URL('../examples/' + file, import.meta.url), 'utf8');
  const template = parseTemplate(await read('standard-base.yaml'));
  const policy = JSON.parse(await read('standard-policy.json'));
  await verifyTemplate(policy, template);
  const nodes = await parseNodeObjects([proxy('Example B', 1900), proxy('Example A', 1901)], 'Example');
  const snapshot = { ...emptySnapshot(policy), nodes };
  const result = compile({ template, policy, snapshot });
  assert.deepEqual(names(result, 'Daily'), ['Proxy Pool', 'DIRECT']);
  assert.deepEqual(names(result, 'Proxy Pool'), ['Example B', 'Example A']);
  const input = {
    'proxy-groups': Array.from({ length: 48 }, (_, index) => ({ name: '保留 🧭 ' + index, type: 'select',
      proxies: index ? ['保留 🧭 ' + (index - 1)] : ['REJECT'],
      'include-all-proxies': true, filter: 'Example', 'exclude-filter': '(?=skip)', icon: 'example-' + index })),
    rules: ['DOMAIN,example.invalid,REJECT', 'MATCH,保留 🧭 47', 'MATCH,REJECT'],
  };
  const plan = await planTemplateImport({ policy, snapshot, sources: {} }, input);
  assert.equal(plan.details.length, 48);
  assert.equal(plan.next.policy.workbench.pendingImport.length, 48);
  assert.deepEqual(plan.next.template.rules, input.rules);
  assert.deepEqual(plan.next.template['proxy-groups'].map(group => group.icon), input['proxy-groups'].map(group => group.icon));
  assert.ok(!compile(plan.next).config);
  const expansion = ['a: &a [leaf, leaf, leaf, leaf, leaf, leaf, leaf, leaf, leaf, leaf]',
    'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
    'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]', 'proxy-groups: []'].join('\n');
  assert.throws(() => parseTemplate(expansion), /E_TEMPLATE_ALIAS_LIMIT/);
});
