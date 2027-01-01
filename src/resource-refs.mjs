import { effectiveGlobalRule, frontGlobalRule } from './quality-filter.mjs';
import { connectionMode, effectiveNodeId, resourceInputs } from './resources.mjs';
import { workbenchRule } from './workbench.mjs';

const entity = (kind, name, key = name) => ({ kind, name, key });
const physical = id => typeof id === 'string' && /^n1-[a-f0-9]{64}$/.test(id);
const listLabels = { include: '加入', exclude: '排除', members: '固定成员' };

function references(policy, names = new Map()) {
  const byId = new Map();
  function add(id, action, replace, subject) {
    if (!physical(id)) return;
    if (!byId.has(id)) byId.set(id, []);
    byId.get(id).push({ action, subject, replace });
  }

  for (const [name, setting] of Object.entries(policy.groups)) {
    for (const [key, label] of Object.entries(listLabels)) {
      for (const id of setting[key] ?? []) {
        add(id, label, next => {
          const other = key === 'include' ? setting.exclude : key === 'exclude' ? setting.include : undefined;
          if (other?.includes(next)) throw new Error('E_REBIND_CONFLICT');
          setting[key] = setting[key].includes(next) ? setting[key].filter(item => item !== id)
            : setting[key].map(item => item === id ? next : item);
        }, entity('group', name, 'group:' + name));
      }
    }
  }

  function keyed(settings, label) {
    for (const id of Object.keys(settings ?? {})) {
      add(id, label, next => {
        if (Object.hasOwn(settings, next)) throw new Error('E_REBIND_CONFLICT');
        settings[next] = settings[id];
        delete settings[id];
      });
    }
  }
  keyed(policy.nodeTags, '节点标签');
  keyed(policy.chains?.overrides, '单独前置设置');
  keyed(policy.workbench?.names, '当前生效名称');
  keyed(policy.workbench?.nodeRoles, '节点用途');
  keyed(policy.workbench?.unbound, '待重新选定的前置');
  for (const [group, setting] of Object.entries(policy.workbench?.memberships ?? {})) {
    for (const id of setting.order ?? []) {
      add(id, '成员顺序', next => {
        setting.order = [...new Set(setting.order.map(item => item === id ? next : item))];
      }, entity('group', group, 'group:' + group));
    }
    for (const id of setting.pinned ?? []) {
      add(id, '置顶排序', next => {
        setting.pinned = [...new Set(setting.pinned.map(item => item === id ? next : item))];
      }, entity('group', group, 'group:' + group));
    }
  }
  for (const instance of Object.values({ ...policy.instances, ...policy.workbench?.derived })) {
    add(instance.nodeId, '线路落地', next => { instance.nodeId = next; }, entity('line', instance.name));
  }
  for (const { ruleId, target } of policy.chains?.defaults ?? []) {
    if (target.kind === 'node') add(target.id, '默认前置规则', next => { target.id = next; }, entity('settings', ruleId));
  }
  for (const [id, target] of Object.entries(policy.chains?.overrides ?? {})) {
    if (target.kind === 'node') {
      const label = policy.workbench?.derived?.[id]?.name ?? policy.instances?.[id]?.name ?? names.get(id) ?? '节点绑定';
      add(target.id, '前置目标', next => { target.id = next; }, entity('node', label, id));
    }
  }
  return byId;
}

export function missingReferences(policy, snapshot) {
  const present = new Map(snapshot.nodes.map(node => [node.id, node.name]));
  return [...references(policy, present)].filter(([id]) => !present.has(id))
    .map(([id, refs]) => [id, refs.map(({ action, subject }) => ({ action, subject }))]);
}

export function rebind(policy, snapshot, oldId, newId) {
  const matches = snapshot.nodes.filter(node => node.id === newId);
  if (snapshot.completeness !== 'complete' || !physical(oldId) || !physical(newId) ||
      snapshot.nodes.some(node => node.id === oldId) || matches.length !== 1 || !matches[0].eligibility.accepted) {
    throw new Error('E_REBIND_TARGET');
  }
  const next = structuredClone(policy);
  const refs = references(next).get(oldId);
  if (!refs?.length) throw new Error('E_REBIND_REFERENCE');
  for (const { replace } of refs) replace(newId);
  return next;
}

export function referencedPhysicalIds(policy) {
  return new Set(references(policy).keys());
}

function dependentLinesOf(policy, oldId) {
  const lines = [];
  for (const [lineId, line] of Object.entries({ ...policy.instances, ...policy.workbench?.derived })) {
    const front = policy.chains?.overrides?.[lineId];
    if (line.nodeId === oldId || (front?.kind === 'node' && front.id === oldId)) {
      lines.push({ id: lineId, name: line.name, nodeId: line.nodeId, reason: line.nodeId === oldId ? 'landing' : 'front' });
    }
  }
  return lines;
}

export function describePruneReference(policy, oldId) {
  const refs = references(policy).get(oldId) ?? [];
  const lines = dependentLinesOf(policy, oldId);
  const lineIds = new Set(lines.map(l => l.id));
  const groups = new Set();
  for (const [name, setting] of Object.entries(policy.groups ?? {})) {
    const list = [...(setting.include ?? []), ...(setting.exclude ?? []), ...(setting.members ?? [])];
    if (list.includes(oldId) || list.some(id => lineIds.has(id))) groups.add(name);
  }
  for (const [name, spec] of Object.entries(policy.workbench?.memberships ?? {})) {
    if ((spec.order ?? []).includes(oldId) || (spec.order ?? []).some(id => lineIds.has(id)) ||
        (spec.pinned ?? []).includes(oldId) || (spec.pinned ?? []).some(id => lineIds.has(id))) groups.add(name);
  }
  return {
    id: oldId,
    links: refs.map(({ action, subject }) => ({ action, subject })),
    lines,
    groups: [...groups],
    hasRole: Object.hasOwn(policy.workbench?.nodeRoles ?? {}, oldId),
    hasName: Object.hasOwn(policy.workbench?.names ?? {}, oldId),
    hasOverride: Object.hasOwn(policy.chains?.overrides ?? {}, oldId),
    hasTags: Object.hasOwn(policy.nodeTags ?? {}, oldId),
    hasUnbound: Object.hasOwn(policy.workbench?.unbound ?? {}, oldId) ||
      lines.some(line => Object.hasOwn(policy.workbench?.unbound ?? {}, line.id)),
  };
}

export function pruneLine(policy, lineId) {
  const isDeclared = Object.hasOwn(policy.workbench?.derived ?? {}, lineId) ||
    Object.hasOwn(policy.instances ?? {}, lineId);
  if (!isDeclared) throw new Error('E_REBIND_REFERENCE');
  for (const [ownerId, target] of Object.entries(policy.chains?.overrides ?? {})) {
    if (ownerId !== lineId && target?.kind === 'node' && target.id === lineId) {
      throw new Error('E_REBIND_CONFLICT');
    }
  }
  const next = structuredClone(policy);
  if (next.workbench?.derived) delete next.workbench.derived[lineId];
  if (next.instances) delete next.instances[lineId];
  if (next.chains?.overrides) delete next.chains.overrides[lineId];
  if (next.workbench?.unbound) {
    delete next.workbench.unbound[lineId];
    if (!Object.keys(next.workbench.unbound).length) delete next.workbench.unbound;
  }
  if (next.workbench?.names) delete next.workbench.names[lineId];
  if (next.nodeTags) delete next.nodeTags[lineId];
  for (const setting of Object.values(next.groups ?? {})) {
    for (const key of ['include', 'exclude', 'members']) {
      if (Array.isArray(setting[key]) && setting[key].includes(lineId)) {
        setting[key] = setting[key].filter(item => item !== lineId);
      }
    }
  }
  for (const spec of Object.values(next.workbench?.memberships ?? {})) {
    if (Array.isArray(spec.order) && spec.order.includes(lineId)) {
      spec.order = spec.order.filter(item => item !== lineId);
    }
    if (Array.isArray(spec.pinned) && spec.pinned.includes(lineId)) {
      spec.pinned = spec.pinned.filter(item => item !== lineId);
      if (!spec.pinned.length) delete spec.pinned;
    }
  }
  return next;
}

export function pruneMissingReference(policy, oldId) {
  if (!physical(oldId)) throw new Error('E_REBIND_REFERENCE');
  const next = structuredClone(policy);
  const refs = references(next).get(oldId);
  if (!refs?.length) throw new Error('E_REBIND_REFERENCE');
  const lines = dependentLinesOf(next, oldId);
  const removeIds = new Set([oldId, ...lines.map(l => l.id)]);

  for (const line of lines) {
    if (next.workbench?.derived) delete next.workbench.derived[line.id];
    if (next.instances) delete next.instances[line.id];
    if (next.chains?.overrides) delete next.chains.overrides[line.id];
    if (next.workbench?.unbound) delete next.workbench.unbound[line.id];
    if (next.workbench?.names) delete next.workbench.names[line.id];
    if (next.nodeTags) delete next.nodeTags[line.id];
  }
  for (const setting of Object.values(next.groups ?? {})) {
    for (const key of ['include', 'exclude', 'members']) {
      if (Array.isArray(setting[key])) setting[key] = setting[key].filter(item => !removeIds.has(item));
    }
  }
  for (const spec of Object.values(next.workbench?.memberships ?? {})) {
    if (Array.isArray(spec.order)) spec.order = spec.order.filter(item => !removeIds.has(item));
    if (Array.isArray(spec.pinned)) {
      spec.pinned = spec.pinned.filter(item => !removeIds.has(item));
      if (!spec.pinned.length) delete spec.pinned;
    }
  }
  for (const map of [next.nodeTags, next.chains?.overrides, next.workbench?.names, next.workbench?.nodeRoles, next.workbench?.unbound]) {
    if (map) delete map[oldId];
  }
  if (next.workbench?.unbound && !Object.keys(next.workbench.unbound).length) {
    delete next.workbench.unbound;
  }
  if (next.chains?.defaults) {
    next.chains.defaults = next.chains.defaults.filter(rule => !(rule.target?.kind === 'node' && rule.target.id === oldId));
  }
  return next;
}

export function migrateSourceIdentity(policy, snapshot) {
  if (policy?.schemaVersion !== 2 || policy.workbench?.resourceIdentity === 'source-v1' ||
      snapshot?.completeness !== 'complete') throw new Error('E_RESOURCE_MIGRATION');
  const next = structuredClone(policy);
  const refs = references(next);
  const matches = new Map();
  for (const node of snapshot.nodes) {
    if (!refs.has(node.id)) continue;
    if (!matches.has(node.id)) matches.set(node.id, []);
    matches.get(node.id).push(node);
  }
  for (const [id, fields] of refs) {
    const rows = matches.get(id);
    if (rows?.length !== 1 || !rows[0].resourceId || !rows[0].eligibility.accepted) {
      throw new Error('E_RESOURCE_MIGRATION_AMBIGUOUS');
    }
    for (const field of fields) field.replace(rows[0].resourceId);
  }
  next.workbench.resourceIdentity = 'source-v1';
  return next;
}
export function previewConnectionMigration(policy, snapshot) {
  if (![1, 2].includes(policy?.schemaVersion) || policy.workbench?.resourceIdentity === connectionMode ||
      snapshot?.completeness !== 'complete') return { conflicts: [{ code: 'E_RESOURCE_MIGRATION' }] };
  const next = structuredClone(policy);
  next.schemaVersion = 2;
  const workbench = next.workbench ??= {};
  const scoped = workbench.resourceIdentity === 'source-v1';
  workbench.resourceIdentity = connectionMode;
  const conflicts = [];
  const conflict = (code, entities, links) => conflicts.push({ code, entities, links });
  const entries = new Map();
  const globalRule = workbenchRule(effectiveGlobalRule(workbench), () => {}, 'workbench.globalRule');
  const frontRule = workbenchRule(frontGlobalRule(workbench), () => {}, 'workbench.globalRule');
  const effective = new Map(resourceInputs(snapshot.nodes, next, undefined, globalRule, frontRule).filter(node => node?.id).map(node => [node.id, node]));
  for (const row of snapshot.nodes) {
    const old = scoped ? row.resourceId ?? (row.sourceId ? null : row.id) : row.id;
    if (!old) continue;
    if (!entries.has(old)) entries.set(old, []);
    entries.get(old).push(row);
  }
  const replacements = new Map();
  const retainedMissing = [];
  for (const [id, refs] of references(next)) {
    const rows = entries.get(id) ?? [];
    if (!rows.length && !scoped) {
      // Unscoped legacy IDs are already connection hashes; retain absent historical settings instead of deadlocking migration.
      retainedMissing.push({ id, links: refs.map(({ action, subject }) => ({ action, subject })) });
      continue;
    }
    const keys = new Set(rows.map(effectiveNodeId));
    const [key] = keys;
    const admitted = effective.get(key);
    if (keys.size !== 1 || !admitted?.eligibility.accepted || rows.some(row => !row.eligibility.accepted) ||
        !rows.every(row => !row.sourceId || admitted.sourceIds.includes(row.sourceId))) {
      conflict(rows.length ? 'E_RESOURCE_MIGRATION_AMBIGUOUS' : 'E_MIGRATION_MISSING',
        rows.map(row => entity('node', row.name, row.resourceId ?? row.id)),
        refs.map(({ action, subject }) => ({ action, subject })));
      continue;
    }
    replacements.set(id, key);
  }
  if (conflicts.length) return { conflicts, retainedMissing };
  const replace = id => replacements.get(id) ?? id;
  const label = id => next.workbench.names?.[id] ?? effective.get(id)?.name ?? '同连接节点';
  const list = ids => [...new Set(ids.map(replace))];
  function ordered(ids, name) {
    const mapped = ids.map(replace).filter((id, index, all) => all[index - 1] !== id);
    if (new Set(mapped).size !== mapped.length) conflict('E_MIGRATION_ORDER', [entity('group', name, 'group:' + name)]);
    return [...new Set(mapped)];
  }
  for (const [name, setting] of Object.entries(next.groups)) {
    if (setting.include) setting.include = list(setting.include);
    if (setting.exclude) setting.exclude = list(setting.exclude);
    if (setting.members) setting.members = ordered(setting.members, name);
    for (const id of setting.include ?? []) if (setting.exclude?.includes(id)) {
      conflict('E_MIGRATION_MEMBERSHIP', [entity('group', name, 'group:' + name), entity('node', label(id), id)]);
    }
  }
  for (const [name, spec] of Object.entries(workbench.memberships ?? {})) {
    if (spec.order) spec.order = ordered(spec.order, name);
    if (spec.pinned) spec.pinned = ordered(spec.pinned, name);
  }
  const target = setting => setting.kind === 'node' ? { kind: 'node', id: replace(setting.id) } : setting;
  function merge(settings, code, transform = value => value) {
    if (!settings) return settings;
    const mapped = new Map();
    for (const [old, raw] of Object.entries(settings)) {
      const key = replace(old);
      const value = transform(raw);
      if (mapped.has(key) && JSON.stringify(mapped.get(key)) !== JSON.stringify(value)) {
        conflict(code, [entity('node', label(key), key)]);
      } else mapped.set(key, value);
    }
    return Object.fromEntries(mapped);
  }
  if (next.nodeTags) next.nodeTags = merge(next.nodeTags, 'E_MIGRATION_TAGS', tags => tags.slice().sort());
  if (next.chains?.overrides) next.chains.overrides = merge(next.chains.overrides, 'E_MIGRATION_DIALER', target);
  for (const binding of next.chains?.defaults ?? []) binding.target = target(binding.target);
  if (workbench.names) workbench.names = merge(workbench.names, 'E_MIGRATION_NAMES');
  if (workbench.nodeRoles) workbench.nodeRoles = merge(workbench.nodeRoles, 'E_MIGRATION_ROLES');
  if (workbench.unbound) workbench.unbound = merge(workbench.unbound, 'E_MIGRATION_UNBOUND');
  if (workbench.restored) workbench.restored = list(workbench.restored);
  if (workbench.globalAllow) workbench.globalAllow = list(workbench.globalAllow);
  for (const line of Object.values({ ...next.instances, ...workbench.derived })) line.nodeId = replace(line.nodeId);
  return { conflicts: [...new Map(conflicts.map(item => [JSON.stringify(item), item])).values()], retainedMissing, ...(conflicts.length ? {} : { policy: next }) };
}
