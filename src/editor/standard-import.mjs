import { compile } from '../compile.mjs';
import { isRecord, writeConfig } from '../data.mjs';
import { digestIdentity, stableNodeId } from '../identity.mjs';
import { builtinNames, dynamicFields } from '../outbounds.mjs';
import { effectiveNodeId, sourceIdsOf, withNativePaths } from '../resources.mjs';
import { isStandard, standardContract } from '../standard.mjs';
import { reconcileTemplatePolicy } from '../workbench.mjs';
import { standardDynamic } from './migrate.mjs';
import { asWorkbench, emptySnapshot, evaluate, parseNodeObjects, resourceView } from './project.mjs';

const validName = name => typeof name === 'string' && name.trim() && /^[^,\x00-\x1f\x7f]{1,256}$/u.test(name) &&
  !['__proto__', 'constructor', 'prototype'].includes(name);

export async function addNodeSource(project, sourceId, nodes) {
  const snapshot = project.snapshot?.kind === 'production' ? project.snapshot : emptySnapshot(project.policy);
  const combined = await withNativePaths([...snapshot.nodes.filter(node => node.sourceId !== sourceId), ...nodes]);
  if (combined.length > 5000) throw new Error('E_INPUT_LIMIT');
  return { ...project, sources: { ...project.sources, [sourceId]: writeConfig({ proxies: nodes.map(node => node.proxy) }) },
    snapshot: { ...snapshot, capturedAt: new Date().toISOString(), nodes: combined } };
}

export function resolveImportReference(ref, nodes) {
  const matching = nodes.filter(node => node.currentName === ref.name || node.name === ref.name || node.observedNames?.includes(ref.name));
  if (matching.length !== 1) return undefined;
  const [node] = matching;
  if (!node.id || node.reason || !['normal', 'all'].includes(node.role) || node.blockedNames?.includes(ref.name) ||
      node.dialer && !node.nativePathId || Object.hasOwn(ref, 'identity') && effectiveNodeId(node) !== ref.identity) return undefined;
  return node;
}

export async function planTemplateImport(project, input, { label, text, extractedSource, online = false, groupMappings = {} } = {}) {
  const groups = input['proxy-groups'];
  if (!Array.isArray(groups) || groups.length > 200 || (Object.hasOwn(input, 'proxies') && !Array.isArray(input.proxies)) ||
      (Object.hasOwn(input, 'proxy-providers') && !isRecord(input['proxy-providers']))) throw new Error('E_TEMPLATE_STRUCTURE');
  const groupNames = new Set();
  const normalizedNames = new Set();
  for (const group of groups) {
    if (!isRecord(group) || !validName(group.name) || builtinNames.has(group.name) || normalizedNames.has(group.name.normalize('NFC')) ||
        typeof group.type !== 'string' || (Object.hasOwn(group, 'proxies') && (!Array.isArray(group.proxies) ||
        group.proxies.length > 5000 || group.proxies.some(name => !validName(name))))) throw new Error('E_GROUP_STRUCTURE');
    groupNames.add(group.name);
    normalizedNames.add(group.name.normalize('NFC'));
  }
  const staticDefinitions = input.proxies ?? [];
  if (staticDefinitions.length > 5000) throw new Error('E_INPUT_LIMIT');
  if (extractedSource && online) throw new Error('E_RESTRICTED');
  const template = { ...input, 'proxy-groups': groups.map(group => {
    const result = { ...group };
    if (group.proxies?.length) delete result.proxies;
    for (const field of dynamicFields) delete result[field];
    return result;
  }) };
  if (staticDefinitions.length) delete template.proxies;
  const providers = Object.keys(input['proxy-providers'] ?? {}).length;
  if (providers) delete template['proxy-providers'];
  const changed = providers || staticDefinitions.length || groups.some(group => group.proxies?.length ||
    dynamicFields.some(key => Object.hasOwn(group, key)));

  const migration = project.template ? reconcileTemplatePolicy(asWorkbench(project.policy), project.template, template, groupMappings) : null;
  const policy = migration?.policy ?? asWorkbench(project.policy);
  const settings = policy.workbench;
  settings.contract = standardContract;
  settings.templateId = await digestIdentity(template);
  const pending = new Set(settings.pendingImport);
  delete settings.nativeBindings;
  let next = { ...project, policy, template, baseText: changed || !text ? writeConfig(template) : text, templateLabel: label };
  if (extractedSource) next = await addNodeSource(next, extractedSource, await parseNodeObjects(staticDefinitions, extractedSource));
  const evidence = await withNativePaths(await Promise.all(staticDefinitions.filter(proxy => isRecord(proxy) && validName(proxy.name))
    .map(async proxy => ({ name: proxy.name, id: await stableNodeId(proxy).catch(() => null), dialer: proxy['dialer-proxy'] }))));
  const staticRefs = new Map();
  for (const node of evidence) staticRefs.set(node.name, staticRefs.has(node.name) || node.dialer && !node.nativePathId
    ? null : effectiveNodeId(node));
  const resources = resourceView(next, evaluate(next)).nodes;
  // Sources may differ in representation. Only the fully identified, unmodified, admitted universe is eligible here.
  const knownScope = resources.length > 0 && resources.length === (next.snapshot?.nodes ?? []).length &&
    !providers && !settings.globalRule && !Object.keys(settings.derived ?? {}).length && !Object.keys(policy.instances ?? {}).length &&
    resources.every(node => node.id && !node.reason && ['normal', 'all'].includes(node.role) && !node.dialer &&
      node.currentName === node.name && (!staticDefinitions.length || staticRefs.get(node.name) === effectiveNodeId(node))) &&
    (!staticDefinitions.length || staticDefinitions.length === resources.length);

  const preserve = migration && isStandard(project.policy);
  const merge = (prior, added) => [...new Set([...(prior ?? []), ...added])];
  const aliases = new Map(settings.layout?.map(edit => [edit.base, edit.name]));
  const referenceChanges = migration?.referenceChanges ?? [];
  const referenceWarnings = migration?.referenceWarnings ?? [];
  const details = [];
  const retired = new Set();
  for (const base of [...(migration?.removedGroups ?? []), ...Object.keys(groupMappings)]) {
    retired.add(base);
    const alias = project.policy.workbench?.layout?.find(edit => edit.base === base)?.name;
    if (alias) retired.add(alias);
  }
  for (const group of groups) {
    const owner = aliases.get(group.name) ?? group.name;
    const dynamicKeys = dynamicFields.filter(key => Object.hasOwn(group, key));
    const existing = preserve && Object.hasOwn(policy.groups, owner) ? policy.groups[owner] : undefined;
    const membership = preserve && Object.hasOwn(settings.memberships ?? {}, owner) ? settings.memberships[owner] : undefined;
    let dynamic = standardDynamic(group, knownScope);
    if (dynamic.rule && membership?.rule && JSON.stringify(membership.rule) !== JSON.stringify(dynamic.rule)) {
      dynamic = { reason: '新自动条件与现有设置不同。已保留原条件，请核对后确认。' };
    }
    const fixed = [];
    const ids = [];
    const order = [];
    const importOrder = [];
    const missing = [];
    const bound = [];
    for (const name of group.proxies ?? []) {
      if (name !== 'GLOBAL' && (groupNames.has(name) || builtinNames.has(name)) && !staticRefs.has(name)) {
        const target = aliases.get(name) ?? name;
        if (!fixed.includes(target)) { fixed.push(target); order.push(target); importOrder.push(target); }
        continue;
      }
      // A dangling reference to an old child must not silently bind to a namesake node.
      const ref = { name, ...(retired.has(name) ? { identity: null }
        : staticRefs.has(name) ? { identity: staticRefs.get(name) } : {}) };
      const found = name !== 'GLOBAL' && !groupNames.has(name) && !builtinNames.has(name) && resolveImportReference(ref, resources);
      if (!found) { missing.push(ref); importOrder.push(ref); }
      else if (existing?.exclude?.includes(found.id)) {
        referenceWarnings.push(`「${owner}」已手动排除「${name}」，继续保留排除设置。`);
      } else if (!ids.includes(found.id)) {
        ids.push(found.id);
        order.push(found.id);
        importOrder.push(found.id);
        bound.push({ name, sources: sourceIdsOf(found) });
      }
    }
    if (ids.length) {
      if (!existing) policy.groups[owner] = { mode: 'manual', members: ids };
      else if (existing.mode === 'manual') existing.members = merge(existing.members, ids);
      else {
        existing.mode = 'hybrid';
        existing.include = merge(existing.include, ids);
      }
    }
    if (dynamic.rule && !existing) policy.groups[owner] = { mode: 'auto', match: { anyOf: [] }, emptyAction: 'reject' };
    if (order.length || dynamic.rule) (settings.memberships ??= {})[owner] = {
      ...membership,
      ...(order.length ? { fixed: merge(membership?.fixed, fixed), order: merge(membership?.order, order) } : {}),
      ...(dynamic.rule ? { rule: dynamic.rule, autoOrder: 'name' } : {}),
    };
    if (dynamic.reason || missing.length) pending.add(owner);
    if (dynamicKeys.length || missing.length || bound.length || group.proxies?.length) {
      details.push({ group: group.name, reason: dynamic.reason, missing, bound, importOrder, converted: !!dynamic.rule,
        automatic: dynamicKeys, count: group.proxies?.length ?? 0 });
    }
  }
  if (pending.size) settings.pendingImport = [...pending];
  const nativeNames = new Set();
  compile({ ...next, snapshot: next.snapshot ?? emptySnapshot(policy), onNativeReference: name => { if (validName(name) && !builtinNames.has(name) &&
      (!groupNames.has(name) || staticRefs.has(name))) nativeNames.add(name); } });
  const pins = [...nativeNames].filter(name => staticRefs.has(name)).map(name => [name, staticRefs.get(name)]);
  if (pins.length) settings.nativeBindings = Object.fromEntries(pins);
  const previousGroups = project.policy.workbench?.layout?.map(group => group.base) ??
    (project.template?.['proxy-groups'] ?? []).map(group => group.name);
  const removedGroups = migration?.removedGroups ?? previousGroups.filter(name => !groupNames.has(name));
  const addedGroups = migration?.addedGroups ?? [...groupNames].filter(name => !previousGroups.includes(name));
  const removedSettings = removedGroups.filter(name => {
    const resolved = project.policy.workbench?.layout?.find(group => group.base === name)?.name ?? name;
    return referenceChanges.some(change => change.child === resolved) ||
      Object.hasOwn(project.policy.groups ?? {}, resolved) || Object.hasOwn(project.policy.workbench?.memberships ?? {}, resolved) ||
      project.policy.workbench?.groupRoles?.includes(resolved) || Object.values(project.policy.chains?.overrides ?? {}).some(target =>
        target.kind === 'group' && target.name === resolved);
  });
  return { next, details, providers, staticCount: staticDefinitions.length, nativeNames: [...nativeNames],
    removedGroups, addedGroups, removedSettings, referenceChanges, referenceWarnings,
    renamedGroups: Object.entries(groupMappings).filter(([from, to]) => from !== to),
    clearedSettings: removedSettings.length,
    unbound: Object.values(settings.unbound ?? {}),
    legacyRules: project.template && !isStandard(project.policy) && evaluate(project).diagnostics.some(item => item.code === 'W_RULE_REJECT_FALLBACK'),
    confirm: !!project.template || providers > 0 || staticDefinitions.length > 0 || details.length > 0 || nativeNames.size > 0 ||
      groups.some(group => dynamicFields.some(key => Object.hasOwn(group, key))) };
}
