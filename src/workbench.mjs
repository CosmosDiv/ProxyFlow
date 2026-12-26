import { conditionPredicate } from './conditions.mjs';
import { isStandard } from './standard.mjs';
import { builtinNames, dynamicFields } from './outbounds.mjs';

export function workbenchRule(tree, report, path) {
  if (tree == null) return undefined;
  try {
    return conditionPredicate(tree);
  } catch (error) {
    report(error.message, path);
    return () => false;
  }
}

export function resolveLayout(groups, layout, report) {
  if (!layout) return { groups, renames: new Map() };
  const base = new Map(groups.map(group => [group?.name, group]));
  const bases = new Set();
  const renames = new Map();
  const resolved = [];
  for (const edit of layout) {
    if (edit.base !== undefined && (!base.has(edit.base) || bases.has(edit.base))) {
      report('E_TEMPLATE_GROUP_BINDING', 'workbench.layout', edit.name);
      continue;
    }
    bases.add(edit.base);
    if (edit.base !== undefined) renames.set(edit.base, edit.name);
    const baseGroup = base.get(edit.base);
    const group = { type: 'select', ...baseGroup, name: edit.name };
    if (edit.type !== undefined) {
      const prevType = baseGroup?.type ?? 'select';
      group.type = edit.type;
      if (edit.type !== prevType) {
        if (edit.type === 'select') {
          delete group.url;
          delete group.interval;
          delete group.tolerance;
          delete group.lazy;
          delete group.strategy;
          delete group.uselightgbm;
          delete group.collectdata;
        } else {
          if (group.url === undefined) group.url = 'https://www.gstatic.com/generate_204';
          if (group.interval === undefined) group.interval = 300;
          if (edit.type === 'smart') delete group.tolerance;
        }
      }
    }
    if (edit.hidden !== undefined) group.hidden = edit.hidden;
    if (edit.icon !== undefined) {
      const iconUrl = String(edit.icon).trim();
      if (iconUrl) group.icon = iconUrl;
      else delete group.icon;
    }
    resolved.push(group);
  }
  return { groups: resolved, renames };
}

export function resourceRole(node, workbench = {}) {
  const own = workbench.nodeRoles?.[node.id];
  if (node.observedSources) {
    const roles = node.observedSources.map(source => Object.hasOwn(workbench.sourceRoles ?? {}, source)
      ? workbench.sourceRoles[source] : undefined);
    const front = own === 'front' || roles.includes('front');
    const landing = own === 'landing' || roles.includes('landing');
    if (front && landing) return 'blocked';
    if (front || landing) return front ? 'front' : 'landing';
    return own ?? (roles.length && roles.every(role => role === 'all') ? 'all' : 'normal');
  }
  const source = node.sourceId && Object.hasOwn(workbench.sourceRoles ?? {}, node.sourceId)
    ? workbench.sourceRoles[node.sourceId] : undefined;
  if (source === 'front' || source === 'landing') {
    return own && ['front', 'landing'].includes(own) && own !== source ? 'blocked' : source;
  }
  return own ?? source ?? 'normal';
}

export function checkRoles({ template, groups, nodes, dialers, frontGroups, derivedRejectFrontGroups = new Set(), globalRule, hasLanding, standard, report }) {
  const frontOnly = new Set([...nodes.values()].filter(node => node.role === 'front').map(node => node.name));
  const restricted = new Set([...frontOnly, ...frontGroups]);
  if ((globalRule || restricted.size || hasLanding) && Object.keys(template['proxy-providers'] ?? {}).length) {
    report('E_PROVIDER_WORKBENCH_BOUNDARY', 'proxy-providers');
  }
  for (const name of frontGroups) {
    if (!groups.has(name)) report('E_GROUP_MISSING', 'workbench.groupRoles', name);
  }
  for (const [name, group] of groups) {
    const path = 'proxy-groups.' + name;
    const front = frontGroups.has(name);
    const dynamic = dynamicFields.some(key => Object.hasOwn(group, key));
    if ((restricted.size || front) && dynamic) report('E_ROLE_NATIVE_GROUP', path);
    if ((group['include-all'] || group['include-all-proxies']) && [...nodes.values()].some(node => node.derived)) {
      report('E_NATIVE_DERIVED_MEMBERSHIP', path);
    }
    // Front-only groups may use select or auto-selecting types (url-test, smart, fallback, load-balance);
    // safety boundaries (no DIRECT, no unverified entry, no cycle, no front-only member in ordinary groups) remain enforced.
    const isSystemRejectFront = front && derivedRejectFrontGroups.has(name) &&
      group.proxies?.length === 1 && group.proxies[0] === 'REJECT';
    for (const member of [...(group.proxies ?? []), group['empty-fallback']]) {
      if (!front && restricted.has(member)) report('E_ROLE_GROUP_MEMBER', path, member);
      if (front && member !== undefined && !frontGroups.has(member)) {
        const node = nodes.get(member);
        if (node && !(standard && node.derived)) continue;
        if (isSystemRejectFront && member === 'REJECT') continue;
        report('E_ROLE_FRONT_MEMBER', path, member);
      }
    }
  }
  for (const [name, target] of dialers) {
    if (nodes.get(target)?.role === 'landing') report('E_ROLE_DIALER', 'dialer-proxy', name);
  }
  if (restricted.size) {
    const global = [...groups.keys(), ...nodes.keys()].filter(name => !restricted.has(name));
    groups.set('GLOBAL', { name: 'GLOBAL', type: 'select', proxies: [...global, 'REJECT'] });
    if (standard) report('W_STANDARD_PROTECTED_GLOBAL', 'proxy-groups.GLOBAL', undefined, 'warning');
  }
  return restricted;
}

export function rebuildForTemplate(policy) {
  const updated = structuredClone(policy);
  updated.schemaVersion = 2;
  updated.workbench ??= {};
  updated.groups = {};
  if (updated.workbench) {
    delete updated.workbench.memberships;
    delete updated.workbench.groupRoles;
    delete updated.workbench.layout;
  }
  const chains = updated.chains?.overrides;
  for (const id of Object.keys(updated.workbench?.derived ?? {})) {
    if (chains?.[id]?.kind !== 'node' || updated.workbench.derived[chains[id].id]) {
      delete updated.workbench.derived[id];
      if (chains) delete chains[id];
    }
  }
  // The same group name in a new template establishes no continuity of the entry path.
  for (const [id, target] of Object.entries(chains ?? {})) {
    if (target.kind !== 'group') continue;
    const unbound = updated.workbench.unbound ??= {};
    unbound[id] = target.name;
    delete chains[id];
  }
  return updated;
}

export function reconcileTemplatePolicy(policy, oldTemplate, nextTemplate, groupMappings = {}) {
  const updated = structuredClone(policy);
  updated.schemaVersion = 2;
  updated.workbench ??= {};
  const settings = updated.workbench;
  const oldTypes = new Map((oldTemplate?.['proxy-groups'] ?? []).map(group => [group.name, group.type]));
  const oldBases = new Set(oldTypes.keys());
  const oldLayout = settings.layout ?? [...oldBases].map(name => ({ base: name, name }));
  const nextBases = new Set(nextTemplate['proxy-groups'].map(group => group.name));
  const baseMap = new Map();
  for (const name of oldBases) {
    const target = Object.hasOwn(groupMappings, name) ? groupMappings[name] : nextBases.has(name) ? name : undefined;
    if (target !== undefined && (!nextBases.has(target) || [...baseMap.values()].includes(target))) {
      throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');
    }
    if (target !== undefined) baseMap.set(name, target);
  }
  for (const name of Object.keys(groupMappings)) if (!oldBases.has(name)) throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');

  // Template mappings use base names. Policy references use the effective layout names.
  const mappedTargets = new Set(baseMap.values());
  const outputMap = new Map();
  const changedChildren = new Map();
  const nextLayout = [];
  const used = new Set();
  const add = edit => {
    const key = edit.name.normalize('NFC');
    if (used.has(key)) throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');
    used.add(key);
    nextLayout.push(edit);
  };
  for (const edit of oldLayout) {
    const { base, name } = edit;
    if (outputMap.has(name) || changedChildren.has(name) || base !== undefined && !oldBases.has(base)) {
      throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');
    }
    const target = baseMap.get(base);
    const output = name === base ? target : name;
    if (base !== target) changedChildren.set(name, target === undefined ? null : output);
    if (base !== undefined && target === undefined) continue;
    outputMap.set(name, output);
    // Visibility and role edits also record the then-current template type.
    if (isStandard(policy) && base !== undefined && edit.type === oldTypes.get(base) &&
        edit.type !== nextTemplate['proxy-groups'].find(group => group.name === target)?.type) delete edit.type;
    add(base === undefined ? edit : { ...edit, base: target, name: output });
  }
  for (const name of nextBases) if (!mappedTargets.has(name)) {
    if (changedChildren.has(name)) throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');
    add({ base: name, name });
  }
  if (settings.layout) settings.layout = nextLayout;
  for (const name of [...Object.keys(updated.groups ?? {}), ...Object.keys(settings.memberships ?? {}), ...(settings.groupRoles ?? [])]) {
    if (!outputMap.has(name) && !changedChildren.has(name)) throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');
  }

  const nextGroups = {};
  const nextMemberships = {};
  const referenceChanges = [];
  const referenceWarnings = new Set();
  for (const [from, to] of outputMap) {
    if (Object.hasOwn(updated.groups ?? {}, from)) nextGroups[to] = updated.groups[from];
    if (!Object.hasOwn(settings.memberships ?? {}, from)) continue;
    const membership = settings.memberships[from];
    const changes = new Map();
    const migrate = (name, order) => {
      if (builtinNames.has(name)) return [name];
      // Only order mixes group names with node/line IDs, including absent identities.
      if (order && /^(?:n1-[a-f0-9]{64}|i1-[a-z0-9-]{1,64})$/.test(name)) {
        if (changedChildren.has(name)) referenceWarnings.add(`「${to}」中「${name}」与资源 ID 重名，已保留原排序键，请核对。`);
        return [name];
      }
      if (changedChildren.has(name)) {
        const target = changedChildren.get(name);
        changes.set(name, target);
        return target === null ? [] : [target];
      }
      if (!outputMap.has(name)) {
        if (used.has(name.normalize('NFC'))) throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');
        referenceWarnings.add(`「${to}」中「${name}」的原引用无法确认，已保留，请核对。`);
      }
      return [name];
    };
    if (membership.fixed) membership.fixed = membership.fixed.flatMap(name => migrate(name, false));
    if (membership.order) {
      membership.order = membership.order.flatMap(name => migrate(name, true));
      if (new Set(membership.order).size !== membership.order.length) throw new Error('E_TEMPLATE_GROUP_MAP_CONFLICT');
    }
    for (const [child, target] of changes) referenceChanges.push({ parent: to, child, target });
    nextMemberships[to] = membership;
  }
  updated.groups = nextGroups;
  if (Object.keys(nextMemberships).length) settings.memberships = nextMemberships;
  else delete settings.memberships;
  if (settings.groupRoles) {
    settings.groupRoles = settings.groupRoles.map(name => outputMap.get(name)).filter(Boolean);
    if (!settings.groupRoles.length) delete settings.groupRoles;
  }
  if (settings.pendingImport) {
    settings.pendingImport = [...new Set(settings.pendingImport.map(name => outputMap.get(name)).filter(Boolean))];
    if (!settings.pendingImport.length) delete settings.pendingImport;
  }
  const chains = updated.chains?.overrides;
  for (const [id, target] of Object.entries(chains ?? {})) {
    if (target.kind !== 'group') continue;
    const mapped = outputMap.get(target.name);
    if (mapped) target.name = mapped;
    else {
      (settings.unbound ??= {})[id] = target.name;
      delete chains[id];
    }
  }
  return { policy: updated, baseMap, outputMap, referenceChanges, referenceWarnings: [...referenceWarnings],
    removedGroups: [...oldBases].filter(name => !baseMap.has(name)),
    addedGroups: [...nextBases].filter(name => !mappedTargets.has(name)) };
}

export function derivedName(landing, front, occupied) {
  const suffix = ' · 链式' + (front ? '（' + front + '）' : '');
  const stem = [...landing + suffix].slice(0, 246).join('');
  let name = stem;
  for (let index = 2; occupied(name.normalize('NFC')); index++) name = stem + ' ' + index;
  return name;
}
