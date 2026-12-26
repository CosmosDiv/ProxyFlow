import assert from 'node:assert/strict';
import test from 'node:test';
import { compile } from '../src/compile.mjs';
import { parsePolicy, parseTemplate, writeConfig } from '../src/data.mjs';
import { planGroupMigration } from '../src/editor/migrate.mjs';
import { groupReplacements, missingGroupReferences, missingReferences, rebind, rebindGroup } from '../src/editor/rebind.mjs';
import { cleanNative, identityVersion, stableNodeId } from '../src/identity.mjs';

const id = letter => 'n1-' + letter.repeat(64);
const proxy = (name, port) => ({ name, type: 'socks5', server: '127.0.0.1', port });
const a = { id: id('a'), name: 'Zulu', protocol: 'socks5', eligibility: { accepted: true }, attributes: { country: 'JP' }, proxy: proxy('Zulu', 19101) };
const b = { id: id('b'), name: 'Alpha', protocol: 'socks5', eligibility: { accepted: true }, attributes: { country: 'JP' }, proxy: proxy('Alpha', 19102) };
const c = { id: id('c'), name: 'Land', protocol: 'socks5', eligibility: { accepted: true }, attributes: { ipType: 'residential', riskScore: 10 }, proxy: proxy('Land', 19103) };
const deny = { ...c, id: id('d'), name: 'Denied', eligibility: { accepted: false }, proxy: proxy('Denied', 19104) };

function setup() {
  return structuredClone({
    snapshot: { schemaVersion: 1, profileId: 'demo', identityVersion, completeness: 'complete', kind: 'production', nodes: [a, b, c, deny] },
    template: {
      'proxy-groups': [
        { name: 'Entry', type: 'select', proxies: [] },
        { name: 'Service', type: 'select', proxies: ['Entry'] },
        { name: 'Native', type: 'select', 'include-all-proxies': true, 'empty-fallback': 'REJECT' },
      ],
      rules: ['DOMAIN,example.invalid,Service', 'MATCH,Native', 'MATCH,REJECT'],
      dns: { enable: false },
    },
    policy: {
      schemaVersion: 1, profileId: 'demo', identityVersion, revision: 1,
      groups: {
        Entry: { mode: 'auto', match: { anyOf: [{ countryIn: ['JP'] }] } },
        Service: { mode: 'manual', members: [c.id] },
      },
    },
  });
}

test('group migration moves explicit policy references without rewriting the template', () => {
  const { snapshot, template, policy } = setup();
  policy.chains = {
    defaults: [{ ruleId: 'default-entry', match: { anyOf: [{ nameContains: ['Land'] }] }, target: { kind: 'group', name: 'Entry' } }],
    overrides: { [c.id]: { kind: 'group', name: 'Entry' } },
  };
  assert.deepEqual(missingGroupReferences(policy, template, snapshot), []);
  assert.deepEqual(groupReplacements(policy, template, 'Entry'), []);
  template['proxy-groups'][0].name = 'New Entry';
  template['proxy-groups'][1].proxies = ['New Entry'];
  const originalTemplate = structuredClone(template);
  assert.deepEqual(missingGroupReferences(policy, template, snapshot), [
    ['Entry', ['托管组设置', '默认前置规则「default-entry」', '节点「Land」的前置目标']],
  ]);
  assert.deepEqual(groupReplacements(policy, template, 'Entry'), ['New Entry']);
  assert.throws(() => rebindGroup(policy, template, 'Entry', 'Service'), /E_REBIND_GROUP/);
  assert.throws(() => rebindGroup(policy, template, 'Entry', 'Native'), /E_REBIND_GROUP/);
  const next = rebindGroup(policy, template, 'Entry', 'New Entry');
  assert.equal(next.revision, policy.revision);
  assert.deepEqual(next.groups['New Entry'], policy.groups.Entry);
  assert.equal(Object.hasOwn(next.groups, 'Entry'), false);
  assert.equal(next.chains.defaults[0].target.name, 'New Entry');
  assert.equal(next.chains.overrides[c.id].name, 'New Entry');
  assert.equal(policy.chains.overrides[c.id].name, 'Entry');
  assert.deepEqual(template, originalTemplate);
  assert.ok(codes(compile({ snapshot, template, policy: next })).includes('E_CHAIN_DEFAULT_REQUIRES_BINDING'));
  delete next.chains.defaults;
  const output = compile({ snapshot, template, policy: next });
  assert.ok(output.ok, JSON.stringify(output.diagnostics));
  assert.equal(output.config.proxies.find(proxy => proxy.name === 'Land')['dialer-proxy'], 'New Entry');
  template.rules.unshift('DOMAIN,entry.example.invalid,Entry');
  assert.ok(codes(compile({ snapshot, template, policy: next })).includes('E_RULE_TARGET'));
});

const codes = result => result.diagnostics.map(item => item.code);
const members = (result, group) => result.groups.find(row => row.group === group).finalNames;

test('literal native name filters migrate without broadening matches or rewriting the inputs', () => {
  const input = setup();
  const native = input.template['proxy-groups'].at(-1);
  native.filter = 'Zulu|Lánd|Zulu';
  const original = structuredClone(native);
  const migration = planGroupMigration(native, input);
  assert.deepEqual(native, original);
  assert.deepEqual(migration.group, { name: 'Native', type: 'select', proxies: [], 'empty-fallback': 'REJECT' });
  assert.deepEqual(migration.setting, { mode: 'auto', match: { anyOf: [{ nameContainsExact: ['Zulu', 'Lánd'] }] }, emptyAction: 'reject' });
  for (const filter of ['(?i)Zulu', 'Zulu.*', 'Zulu|', 'A`B', 'Zulu |Beta', 'A'.repeat(129)]) {
    assert.equal(planGroupMigration({ ...native, filter }, input), null);
  }
  assert.equal(planGroupMigration({ ...native, 'exclude-filter': 'test' }, input), null);
  assert.equal(planGroupMigration({ ...native, 'empty-fallback': 'DIRECT' }, input), null);
  assert.equal(planGroupMigration({ ...native, proxies: ['Alpha'] }, input), null);
  assert.equal(planGroupMigration(native, { ...input, template: { ...input.template, proxies: [a.proxy] } }), null);
  assert.equal(planGroupMigration(native, { ...input, policy: { ...input.policy, instances: { 'i1-backup': { name: 'Zulu backup', nodeId: a.id } } } }), null);

  input.template['proxy-groups'][2] = migration.group;
  input.policy.groups.Native = migration.setting;
  assert.deepEqual(members(compile(input), 'Native'), ['Zulu']);
  for (const name of ['zulu', 'La\u0301nd']) {
    input.snapshot.nodes[0].name = name;
    assert.deepEqual(members(compile(input), 'Native'), ['REJECT']);
  }
  input.snapshot.nodes[0].name = 'Zulu backup';
  assert.deepEqual(members(compile(input), 'Native'), ['Zulu backup']);
});

test('auto, hybrid and manual preserve ordered fixed references and current intent', () => {
  const input = setup();
  const original = structuredClone(input);
  let result = compile(input);
  assert.equal(result.ok, true);
  assert.deepEqual(members(result, 'Entry'), ['Alpha', 'Zulu']);
  assert.deepEqual(members(result, 'Service'), ['Entry', 'Land']);
  assert.deepEqual(input, original);
  assert.deepEqual(result.config['proxy-groups'][2], original.template['proxy-groups'][2]);
  assert.deepEqual(result.config.dns, original.template.dns);
  assert.deepEqual(result.config.rules, original.template.rules);
  assert.equal(writeConfig(compile(input).config), writeConfig(result.config));

  Object.assign(input.policy.groups.Entry, { mode: 'hybrid', include: [c.id], exclude: [b.id] });
  result = compile(input);
  assert.deepEqual(members(result, 'Entry'), ['Zulu', 'Land']);
  assert.deepEqual(result.groups[0].reasons[b.id], ['AUTO_MATCH:0', 'MANUAL_EXCLUDE']);
  input.policy.groups.Entry.exclude = [];
  assert.deepEqual(members(compile(input), 'Entry'), ['Alpha', 'Zulu', 'Land']);
  input.snapshot.nodes.reverse();
  assert.deepEqual(members(compile(input), 'Entry'), ['Alpha', 'Zulu', 'Land']);
});

test('stable identity stays independent of display, detection and dialer; authentication and transport matter', async () => {
  const raw = {
    name: 'One', type: 'socks5', server: 'Example.INVALID', port: '443', username: 'fixture',
    password: 'synthetic', _subName: 'fixture-a', _pw: { riskScore: 10 }, 'dialer-proxy': 'Entry',
  };
  const stable = await stableNodeId(raw);
  const same = { password: 'synthetic', username: 'fixture', port: 443, server: 'example.invalid', type: 'socks5', name: 'Two', _pw: { riskScore: 25 } };
  assert.match(stable, /^n1-[0-9a-f]{64}$/);
  assert.equal(await stableNodeId(same), stable);
  assert.notEqual(await stableNodeId({ ...same, password: 'new-fixture' }), stable);
  assert.notEqual(await stableNodeId({ ...same, tls: true }), stable);
  assert.equal(await stableNodeId({ ...raw, type: 'unknown' }), null);
  assert.deepEqual(cleanNative({ ...raw, 'ws-opts': { path: '/', _internal: 1 } })['ws-opts'], { path: '/' });
  const anytls = { name: 'US 1 TLS', type: 'anytls', server: 'edge.example.invalid', port: 443, password: 'synthetic-password', sni: 'sni.example.invalid', alpn: ['h2', 'http/1.1'] };
  const anytlsId = await stableNodeId(anytls);
  assert.match(anytlsId, /^n1-[0-9a-f]{64}$/);
  assert.equal(await stableNodeId({ ...anytls, name: 'US 1 Renamed' }), anytlsId);
  assert.notEqual(await stableNodeId({ ...anytls, password: 'other-password' }), anytlsId);
});

test('native header maps preserve underscore fields without retaining proxy metadata', async () => {
  const node = { type: 'vless', server: 'example.invalid', port: 443, name: 'Fixture', network: 'ws',
    'ws-opts': { path: '/', _internal: 'discard', headers: { _route: 'one', _unused: null } },
    _pw: { accepted: true } };
  assert.deepEqual(cleanNative(node), { type: 'vless', server: 'example.invalid', port: 443, name: 'Fixture', network: 'ws',
    'ws-opts': { path: '/', headers: { _route: 'one' } } });
  const legacy = { 'ws-headers': { _route: 'one' } };
  assert.deepEqual(cleanNative(legacy), legacy);
  const changed = { ...node, 'ws-opts': { ...node['ws-opts'], headers: { _route: 'two' } } };
  assert.notEqual(await stableNodeId(node), await stableNodeId(changed));
  assert.equal(await stableNodeId(node), await stableNodeId({ ...node, _pw: { accepted: false } }));
});

test('Hysteria2 hopping uses the port list for identity while fixed ports remain distinct', async () => {
  const node = { name: 'Fixture', type: 'hysteria2', server: 'example.invalid', port: 443, password: 'fictional' };
  for (const ports of ['443-445,8443', '443/8443', '8443']) {
    const hopping = { ...node, ports };
    const stable = await stableNodeId(hopping);
    assert.equal(await stableNodeId({ ...hopping, port: 8443 }), stable);
    assert.notEqual(await stableNodeId({ ...hopping, password: 'other-fixture' }), stable);
    assert.notEqual(await stableNodeId({ ...hopping, ports: '8444-8445' }), stable);
    assert.equal(hopping.port, 443);
  }
  for (const ports of [undefined, '', '*', '/']) {
    assert.notEqual(await stableNodeId({ ...node, ports }), await stableNodeId({ ...node, ports, port: 8443 }));
  }
});

test('renamed, disappeared, reappearing and blocked nodes keep user assignments by ID', () => {
  const input = setup();
  input.policy.groups.Service.members.push(deny.id);
  input.snapshot.nodes[2].name = 'Renamed';
  const updated = compile(input);
  assert.deepEqual(members(updated, 'Service'), ['Entry', 'Renamed']);
  assert.ok(codes(updated).includes('W_NODE_REJECTED'));
  assert.ok(!updated.config.proxies.some(node => node.name === 'Denied'));
  const vanished = input.snapshot.nodes.splice(2, 1)[0];
  assert.ok(codes(compile(input)).includes('W_NODE_MISSING'));
  assert.equal(input.policy.groups.Service.members[0], c.id);
  input.snapshot.nodes.push(vanished);
  assert.deepEqual(members(compile(input), 'Service'), ['Entry', 'Renamed']);
});

test('explicit rebind moves all physical references and rejects ambiguous or conflicting moves', () => {
  const { snapshot, policy } = setup();
  const old = id('e');
  policy.groups.Entry = { mode: 'hybrid', match: { anyOf: [{}] }, exclude: [old] };
  policy.groups.Service.members = [c.id, old, a.id];
  policy.nodeTags = { [old]: ['pinned'] };
  policy.instances = { 'i1-instance': { name: 'Saved instance', nodeId: old } };
  policy.chains = {
    defaults: [{ ruleId: 'saved', match: { anyOf: [{ countryIn: ['US'] }] }, target: { kind: 'node', id: old } }],
    overrides: { [old]: { kind: 'node', id: a.id }, [c.id]: { kind: 'node', id: old } },
  };
  const original = structuredClone(policy);
  assert.equal(missingReferences(policy, snapshot)[0][1].length, 7);
  const migrated = rebind(policy, snapshot, old, b.id);
  assert.deepEqual(policy, original);
  assert.deepEqual(migrated.groups.Entry.exclude, [b.id]);
  assert.deepEqual(migrated.groups.Service.members, [c.id, b.id, a.id]);
  assert.deepEqual(migrated.nodeTags, { [b.id]: ['pinned'] });
  assert.equal(migrated.instances['i1-instance'].nodeId, b.id);
  assert.equal(migrated.chains.defaults[0].target.id, b.id);
  assert.deepEqual(migrated.chains.overrides, { [b.id]: { kind: 'node', id: a.id }, [c.id]: { kind: 'node', id: b.id } });
  assert.deepEqual(missingReferences(migrated, snapshot), []);
  assert.throws(() => rebind(policy, snapshot, old, deny.id), /E_REBIND_TARGET/);
  assert.throws(() => rebind(policy, snapshot, deny.id, b.id), /E_REBIND_TARGET/);
  assert.throws(() => rebind(policy, { ...snapshot, nodes: [...snapshot.nodes, b] }, old, b.id), /E_REBIND_TARGET/);
  assert.throws(() => rebind(policy, { ...snapshot, completeness: 'partial' }, old, b.id), /E_REBIND_TARGET/);
  policy.groups.Entry.include = [b.id];
  assert.throws(() => rebind(policy, snapshot, old, b.id), /E_REBIND_CONFLICT/);
  policy.groups.Entry.include = [];
  policy.chains.overrides[b.id] = { kind: 'none' };
  assert.throws(() => rebind(policy, snapshot, old, b.id), /E_REBIND_CONFLICT/);
  assert.equal(policy.instances['i1-instance'].nodeId, old);
});

test('risk unknown only matches unconstrained selection and hybrid conflicts block output', () => {
  const input = setup();
  input.policy.groups.Entry = { mode: 'auto', match: { anyOf: [{ maxRisk: 10, ipTypeIn: ['residential'] }] } };
  assert.deepEqual(members(compile(input), 'Entry'), ['Land']);
  input.snapshot.nodes[2].attributes.riskScore = null;
  assert.ok(codes(compile(input)).includes('E_EMPTY_GROUP'));
  input.policy.groups.Entry = { mode: 'hybrid', match: { anyOf: [{}] }, include: [a.id], exclude: [a.id] };
  const conflict = compile(input);
  assert.ok(codes(conflict).includes('E_POLICY_CONFLICT'));
  assert.equal(conflict.config, undefined);
});

test('mixed cycles, missing entries and dynamic entry groups fail closed while missing defaults are advisory', () => {
  const input = setup();
  input.policy.chains = { overrides: { [c.id]: { kind: 'group', name: 'Entry' } } };
  let result = compile(input);
  assert.equal(result.ok, true);
  assert.equal(result.config.proxies.find(node => node.name === 'Land')['dialer-proxy'], 'Entry');
  input.policy.groups.Entry = { mode: 'hybrid', match: { anyOf: [{ countryIn: ['JP'] }] }, include: [c.id] };
  result = compile(input);
  assert.ok(codes(result).includes('E_DEPENDENCY_CYCLE'));
  assert.equal(result.config, undefined);
  input.policy.chains.overrides[c.id] = { kind: 'group', name: 'Native' };
  assert.ok(codes(compile(input)).includes('E_UNVERIFIED_ENTRY'));
  input.policy.chains.overrides[c.id] = { kind: 'node', id: id('f') };
  assert.ok(codes(compile(input)).includes('E_CHAIN_TARGET'));
  input.policy.chains.overrides = {};
  input.template['proxy-groups'][0]['default-selected'] = 'Missing';
  result = compile(input);
  assert.ok(codes(result).includes('W_DEFAULT_SELECTED_MISSING'));
  assert.equal(result.ok, true);
  assert.equal(result.config['proxy-groups'][0]['default-selected'], 'Missing');
});

test('unverified entry paths propagate through inherited downstream bindings', () => {
  const input = setup();
  input.snapshot.nodes[2].dialer = 'Zulu';
  input.snapshot.nodes[0].dialer = 'Alpha';
  const unverified = result => result.diagnostics.filter(item => item.code === 'W_CHAIN_PATH_UNVERIFIED')
    .map(item => item.detail).sort();
  assert.deepEqual(unverified(compile(input)), []);

  input.policy.chains = { overrides: { [a.id]: { kind: 'none' } } };
  assert.ok(codes(compile(input)).includes('E_CHAIN_REQUIRED'));
  assert.deepEqual(unverified(compile(input)), ['Land', 'Zulu']);

  delete input.policy.chains;
  input.snapshot.nodes[0].dialer = 'Entry';
  input.policy.groups.Entry = { mode: 'manual', members: [b.id] };
  const result = compile(input);
  assert.equal(result.ok, true);
  assert.deepEqual(unverified(result), ['Land', 'Zulu']);
  assert.deepEqual(Object.fromEntries(result.dialers), { Land: 'Zulu', Zulu: 'Entry' });
  input.snapshot.kind = 'preview';
  input.snapshot.nodes.forEach(node => delete node.proxy);
  assert.deepEqual(unverified(compile(input)), unverified(result));
});

test('a changed chain invalidates measured group attributes and blocks strict quality publication', () => {
  const input = setup();
  const [entry, , landing] = input.snapshot.nodes;
  landing.dialer = entry.name;
  landing.attributes.lineType = 'declared-line';
  input.template['proxy-groups'].push({ name: 'Measured', type: 'select' }, { name: 'Declared', type: 'select' });
  input.policy.groups.Measured = { mode: 'auto', emptyAction: 'reject', match: { anyOf: [{ maxRisk: 15 }] } };
  input.policy.groups.Declared = { mode: 'auto', match: { anyOf: [{ lineTypeIn: ['declared-line'] }] } };
  assert.deepEqual(members(compile(input), 'Measured'), ['Land']);

  input.policy.chains = { overrides: { [a.id]: { kind: 'node', id: b.id } } };
  const ordinary = compile(input);
  assert.equal(ordinary.ok, true);
  assert.deepEqual(members(ordinary, 'Measured'), ['REJECT']);
  assert.deepEqual(members(ordinary, 'Declared'), ['Land']);
  assert.deepEqual(new Map(ordinary.dialers).get('Zulu'), 'Alpha');
  assert.equal(landing.attributes.riskScore, 10);

  const preview = compile({ ...input, snapshot: { ...input.snapshot, kind: 'preview' } });
  assert.deepEqual(preview.groups, ordinary.groups);
  assert.deepEqual(preview.candidates.find(node => node.name === 'Land').attributes, { lineType: 'declared-line' });
  input.snapshot.admission = 'quality';
  const strict = compile(input);
  assert.equal(strict.config, undefined);
  assert.deepEqual(strict.diagnostics.filter(item => item.code === 'E_QUALITY_PATH').map(item => item.detail), ['Land', 'Zulu']);

  entry.dialer = 'Alpha';
  const restored = compile(input);
  assert.equal(restored.ok, true);
  assert.deepEqual(members(restored, 'Measured'), ['Land']);
});

test('preview uses the same result and cannot produce a subscription', () => {
  const input = setup();
  const production = compile(input);
  input.snapshot.kind = 'preview';
  input.snapshot.nodes.forEach(node => delete node.proxy);
  const preview = compile(input);
  assert.equal(preview.ok, true);
  assert.deepEqual(preview.groups, production.groups);
  assert.equal(preview.config, undefined);
});

test('logical instances keep independent entries and remain outside automatic managed pools', () => {
  const input = setup();
  const left = 'i1-east';
  const right = 'i1-west';
  input.policy.instances = {
    [left]: { nodeId: c.id, name: 'Land via east' },
    [right]: { nodeId: c.id, name: 'Land via west' },
  };
  input.policy.chains = { overrides: {
    [left]: { kind: 'node', id: a.id },
    [right]: { kind: 'node', id: b.id },
  } };
  assert.ok(codes(compile(input)).includes('E_CHAIN_INSTANCE_OWNER'));
  input.policy.chains.overrides[c.id] = { kind: 'node', id: a.id };
  input.policy.groups.Service.members = [left, right];
  input.policy.groups.Entry.match.anyOf = [{}];
  const compiled = compile(input);
  assert.equal(compiled.ok, true);
  assert.deepEqual(members(compiled, 'Entry'), ['Alpha', 'Land', 'Zulu']);
  assert.deepEqual(members(compiled, 'Service'), ['Entry', 'Land via east', 'Land via west']);
  const byName = new Map(compiled.config.proxies.map(node => [node.name, node]));
  assert.equal(byName.get('Land')['dialer-proxy'], 'Zulu');
  assert.equal(byName.get('Land via east')['dialer-proxy'], 'Zulu');
  assert.equal(byName.get('Land via west')['dialer-proxy'], 'Alpha');
  assert.equal(byName.get('Land via west').port, byName.get('Land').port);
  const originalOverride = input.policy.chains.overrides[left];
  delete input.policy.chains.overrides[left];
  assert.equal(new Map(compile(input).dialers).get('Land via east'), 'Zulu');
  input.policy.chains.overrides[left] = { kind: 'none' };
  assert.ok(codes(compile(input)).includes('E_CHAIN_REQUIRED'));
  input.policy.chains.overrides[left] = originalOverride;
  input.snapshot.nodes[2].eligibility.accepted = false;
  const invalidated = compile(input);
  assert.ok(codes(invalidated).includes('W_INSTANCE_SOURCE'));
  assert.ok(codes(invalidated).includes('E_CHAIN_BINDING_OWNER'));
  assert.equal(invalidated.config, undefined);
});

test('strict template and policy handling supports merges and rejects unsafe or invalid input', () => {
  assert.deepEqual(parseTemplate('base: &base {type: select}\ngroup: {<<: *base}').group, { type: 'select' });
  for (const invalid of ['x: !madeUp string', 'a: 1\na: 2', 'a: 1\n---\nb: 2', 'a: &a [*a]', 'constructor: false']) {
    assert.throws(() => parseTemplate(invalid), /^Error: E_/);
  }
  assert.throws(() => parsePolicy('{"__proto__": {}}'), /E_INPUT_KEY/);
  const input = setup();
  input.policy.groups.Entry.members = [a.id];
  assert.ok(codes(compile(input)).includes('E_POLICY_SCHEMA'));
  delete input.policy.groups.Entry.members;
  input.policy.chains = { overrides: { [a.id]: { kind: 'none' } } };
  input.snapshot.completeness = 'partial';
  assert.ok(codes(compile(input)).includes('E_INPUT_INCOMPLETE'));
});

test('Mihomo compound rule targets are checked without rewriting their payload', () => {
  const input = setup();
  const rules = [
    'and,((DOMAIN,example.invalid),(NETWORK,tcp)),Service',
    'DOMAIN-REGEX,^example\\.(com|net){1,2}$,PASS-RULE',
    'SUB-RULE,(NETWORK,tcp),First',
    'MATCH,Native',
    'MATCH,REJECT',
  ];
  input.template.rules = rules;
  input.template['sub-rules'] = { First: ['SUB-RULE,(NETWORK,tcp),Second'], Second: ['MATCH,Service'] };
  assert.deepEqual(compile(input).config?.rules, rules);
  input.template.rules[0] = 'NOT,((DOMAIN,example.invalid)),MissingOutbound';
  assert.ok(codes(compile(input)).includes('E_RULE_TARGET'));
  assert.equal(compile(input).config, undefined);
  input.template.rules[0] = 'OR,((DOMAIN,example.invalid),(NETWORK,tcp)),Service';
  input.template['sub-rules'].Second = ['SUB-RULE,(NETWORK,tcp),First'];
  assert.ok(codes(compile(input)).includes('E_SUB_RULE_CYCLE'));
});

test('unsupported syntax is reported by ProxyFlow ownership, not as a universal Mihomo verdict', () => {
  const input = setup();
  input.template.rules.unshift('DOMIAN,example.invalid,Service');
  input.template['proxy-groups'][2].type = 'custom-unverified';
  const result = compile(input);
  assert.ok(codes(result).includes('E_RULE_REFERENCE_UNVERIFIABLE'));
  assert.ok(codes(result).includes('W_PROXYFLOW_GROUP_TYPE_UNVERIFIED'));
  assert.equal(result.config, undefined);

  input.template.rules.shift();
  const passthrough = compile(input);
  assert.equal(passthrough.ok, true, JSON.stringify(passthrough.diagnostics));
  assert.deepEqual(passthrough.config['proxy-groups'][2], input.template['proxy-groups'][2]);
  assert.ok(codes(passthrough).includes('W_PROXYFLOW_GROUP_TYPE_UNVERIFIED'));

  input.template.listeners = [{ name: 'Opaque listener', type: 'http', listen: '127.0.0.1', port: 18089, rule: 'Opaque' }];
  input.template['sub-rules'] = { Opaque: ['MATCH,Native'] };
  assert.ok(codes(compile(input)).includes('E_LISTENER_FALLBACK'));
  delete input.template.listeners;
  delete input.template['sub-rules'];
  input.template.rules = ['MATCH,Native'];
  assert.ok(codes(compile(input)).includes('E_RULE_FALLBACK'));
  input.template.rules = ['MATCH,Native', 'MATCH,REJECT'];

  input.policy.groups.Native = { mode: 'manual', members: [a.id] };
  const managed = compile(input);
  assert.ok(codes(managed).includes('E_PROXYFLOW_GROUP_TYPE'));
  assert.equal(managed.config, undefined);

  input.template.mode = 'smart';
  delete input.policy.groups.Native;
  const unknownMode = compile(input);
  assert.equal(unknownMode.ok, true, JSON.stringify(unknownMode.diagnostics));
  assert.equal(unknownMode.config.mode, 'smart');
  assert.ok(codes(unknownMode).includes('W_TARGET_MODE_UNVERIFIED'));
});

test('rule mode requires a written default and guards fallthrough without changing explicit exits', () => {
  const input = setup();
  for (const rules of [[], ['DOMAIN,example.invalid,Service'], ['MATCH,PASS', 'MATCH,PASS-RULE']]) {
    input.template.rules = rules;
    assert.ok(codes(compile(input)).includes('E_RULE_FALLBACK'));
    assert.equal(compile(input).config, undefined);
  }
  input.template.rules = ['DOMAIN,example.invalid,Service', 'match,Native'];
  assert.deepEqual(compile(input).config.rules, input.template.rules);
  assert.deepEqual(input.template.rules, ['DOMAIN,example.invalid,Service', 'match,Native']);

  for (const mode of ['global', 'direct']) {
    input.template.mode = mode;
    input.template.rules = [];
    assert.deepEqual(compile(input).config.rules, []);
  }
  input.template.mode = 'RULE';
  input.template.rules = ['MATCH,Native', 'MATCH,DIRECT'];
  assert.deepEqual(compile(input).config.rules, input.template.rules);
  input.template.mode = { toString: false };
  const unknownMode = compile(input);
  assert.ok(codes(unknownMode).includes('E_TEMPLATE_MODE_STRUCTURE'));
  assert.equal(unknownMode.ok, false);
});

test('listener and tunnel references fail closed while shared sub-rules stay unchanged', () => {
  const input = setup();
  input.template.listeners = [{ type: 'http', name: 'Example inbound', listen: '127.0.0.1', port: 19870, rule: 'Inbound' }];
  input.template.tunnels = [
    'tcp,127.0.0.1:19871,127.0.0.1:19872, Service ',
    { network: ['udp'], address: '127.0.0.1:19873', target: '127.0.0.1:19872', proxy: 'Service' },
    'tcp,127.0.0.1:19874,127.0.0.1:19872',
  ];
  assert.ok(codes(compile(input)).includes('E_LISTENER_RULE'));
  input.template['sub-rules'] = { Inbound: ['DOMAIN,example.invalid,Service'], Shared: ['DOMAIN,other.invalid,Service'] };
  input.template.rules.unshift('SUB-RULE,(NETWORK,tcp),Shared');
  input.template['sub-rules'].Inbound[1] = 'MATCH,Service';
  const groupTerminal = compile(input);
  assert.ok(groupTerminal.ok, JSON.stringify(groupTerminal.diagnostics));
  assert.deepEqual(groupTerminal.config.listeners, input.template.listeners);
  input.template['sub-rules'].Inbound[1] = 'MATCH,DIRECT';
  assert.ok(compile(input).ok);

  for (const rule of ['MATCH,PASS', 'MATCH,PASS-RULE']) {
    input.template['sub-rules'].Inbound[1] = rule;
    assert.ok(codes(compile(input)).includes('E_LISTENER_FALLBACK'));
  }
  input.template['proxy-groups'].push({ name: 'Pass group', type: 'select', proxies: ['PASS'] });
  input.template['sub-rules'].Inbound[1] = 'MATCH,Pass group';
  assert.ok(codes(compile(input)).includes('E_LISTENER_FALLBACK'));
  input.template['proxy-groups'].push({ name: 'Dynamic group', type: 'select', 'include-all-proxies': true,
    'empty-fallback': 'REJECT' });
  input.template['sub-rules'].Inbound[1] = 'MATCH,Dynamic group';
  assert.ok(compile(input).ok);
  input.template['proxy-groups'].at(-1)['empty-fallback'] = 'PASS';
  assert.ok(codes(compile(input)).includes('E_LISTENER_FALLBACK'));
  input.template['proxy-groups'].push({ name: 'Terminal group', type: 'select', proxies: ['REJECT'] });
  input.template['sub-rules'].Inbound[1] = 'MATCH,Terminal group';
  assert.ok(compile(input).ok);

  input.template['proxy-groups'].push({ name: 'Cycle A', type: 'select', proxies: ['Cycle B'] },
    { name: 'Cycle B', type: 'select', proxies: ['Cycle A'] });
  input.template['sub-rules'].Inbound[1] = 'MATCH,Cycle A';
  const cyclic = compile(input);
  assert.ok(codes(cyclic).includes('E_DEPENDENCY_CYCLE'));
  assert.ok(codes(cyclic).includes('E_LISTENER_FALLBACK'));

  input.template['sub-rules'].Inbound[1] = 'MATCH,Missing route';
  const missing = compile(input);
  assert.ok(codes(missing).includes('E_RULE_TARGET'));
  assert.ok(codes(missing).includes('E_LISTENER_FALLBACK'));
  input.template['proxy-groups'] = input.template['proxy-groups'].filter(group => !['Cycle A', 'Cycle B'].includes(group.name));

  input.template.listeners[0].proxy = 'Service';
  input.template['sub-rules'].Inbound[1] = 'MATCH,PASS';
  const explicitOutbound = compile(input);
  assert.ok(explicitOutbound.ok, JSON.stringify(explicitOutbound.diagnostics));

  input.template['sub-rules'].Inbound[1] = 'MATCH,REJECT';
  delete input.template.listeners[0].proxy;
  const valid = compile(input);
  assert.ok(valid.ok, JSON.stringify(valid.diagnostics));
  assert.deepEqual(valid.config['sub-rules'], input.template['sub-rules']);
  assert.deepEqual(valid.config.listeners, input.template.listeners);
  assert.deepEqual(valid.config.tunnels, input.template.tunnels);
  input.template.listeners[0].proxy = 'Missing';
  input.template.tunnels[0] = 'tcp,127.0.0.1:19871,127.0.0.1:19872, Missing ';
  input.template.tunnels[1].proxy = 'Missing';
  const bad = compile(input);
  assert.deepEqual(bad.diagnostics.filter(item => item.severity === 'error').map(({ code, path }) => [code, path]), [
    ['E_LISTENER_PROXY', 'listeners[0].proxy'], ['E_TUNNEL_PROXY', 'tunnels[0].proxy'], ['E_TUNNEL_PROXY', 'tunnels[1].proxy'],
  ]);
  assert.equal(bad.config, undefined);
});

test('HTTP providers require a present download route without changing native definitions', () => {
  const input = setup();
  const nodes = { type: 'http', url: 'http://127.0.0.1:19970/nodes', proxy: 'Missing nodes route' };
  const rules = { type: 'http', behavior: 'domain', url: 'http://127.0.0.1:19970/rules', proxy: 'Missing rules route' };
  input.template['proxy-providers'] = { Nodes: nodes };
  input.template['rule-providers'] = { Rules: rules };
  const bad = compile(input);
  assert.deepEqual(bad.diagnostics.filter(item => item.severity === 'error').map(({ code, path }) => [code, path]), [
    ['E_PROVIDER_PROXY', 'proxy-providers.Nodes.proxy'], ['E_PROVIDER_PROXY', 'rule-providers.Rules.proxy'],
  ]);
  assert.equal(bad.config, undefined);
  nodes.proxy = 'Alpha';
  rules.proxy = 'Entry';
  const valid = compile(input);
  assert.ok(valid.ok, JSON.stringify(valid.diagnostics));
  assert.deepEqual(valid.config['proxy-providers'], input.template['proxy-providers']);
  assert.deepEqual(valid.config['rule-providers'], input.template['rule-providers']);
  delete rules.proxy;
  nodes.type = 'file';
  nodes.proxy = 'Unused route';
  assert.ok(compile(input).ok);
});
