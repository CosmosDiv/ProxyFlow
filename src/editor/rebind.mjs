export {
  describePruneReference,
  missingReferences,
  previewConnectionMigration,
  pruneLine,
  pruneMissingReference,
  rebind,
} from '../resource-refs.mjs';

function groupReferences(policy, names = new Map()) {
  const byName = new Map();
  function add(name, label, replace) {
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push({ label, replace });
  }
  for (const name of Object.keys(policy.groups)) {
    add(name, '托管组设置', next => {
      policy.groups = Object.fromEntries(Object.entries(policy.groups).map(([key, setting]) => [key === name ? next : key, setting]));
    });
  }
  for (const { ruleId, target } of policy.chains?.defaults ?? []) {
    if (target.kind === 'group') add(target.name, `默认前置规则「${ruleId}」`, name => { target.name = name; });
  }
  for (const [id, target] of Object.entries(policy.chains?.overrides ?? {})) {
    const owner = policy.instances?.[id]?.name ?? names.get(id) ?? id;
    if (target.kind === 'group') add(target.name, `节点「${owner}」的前置目标`, name => { target.name = name; });
  }
  return byName;
}

const templateGroups = template => Array.isArray(template?.['proxy-groups']) ? template['proxy-groups'] : [];
const dynamicGroupFields = ['include-all', 'include-all-proxies', 'include-all-providers', 'use', 'filter', 'exclude-filter', 'exclude-type'];

export function missingGroupReferences(policy, template, snapshot) {
  const present = new Set(templateGroups(template).map(group => group?.name));
  const nodes = new Map(snapshot.nodes.map(node => [node.id, node.name]));
  return [...groupReferences(policy, nodes)].filter(([name]) => !present.has(name))
    .map(([name, refs]) => [name, refs.map(ref => ref.label)]);
}

export function groupReplacements(policy, template, oldName) {
  const groups = templateGroups(template);
  if (groups.some(group => group?.name === oldName)) return [];
  const managed = Object.hasOwn(policy.groups, oldName);
  const seen = new Set();
  const duplicates = new Set();
  for (const group of groups) {
    if (typeof group?.name !== 'string') continue;
    const name = group.name.normalize('NFC');
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return groups.filter(group => typeof group?.name === 'string' && group.name.trim() &&
    /^[^,\x00-\x1f\x7f]{1,256}$/u.test(group.name) && !duplicates.has(group.name.normalize('NFC')) &&
    !['__proto__', 'constructor', 'prototype'].includes(group.name) &&
    (!managed || (!Object.hasOwn(policy.groups, group.name) && group.type === 'select' &&
      !dynamicGroupFields.some(key => Object.hasOwn(group, key))))).map(group => group.name);
}

export function rebindGroup(policy, template, oldName, newName) {
  const next = structuredClone(policy);
  const refs = groupReferences(next).get(oldName);
  if (!refs?.length || !groupReplacements(policy, template, oldName).includes(newName)) {
    throw new Error('E_REBIND_GROUP');
  }
  for (const { replace } of refs) replace(newName);
  return next;
}
