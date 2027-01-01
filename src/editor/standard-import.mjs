import { effectiveGlobalRule } from '../quality-filter.mjs';
import { compile } from '../compile.mjs';
import { isRecord, writeConfig } from '../data.mjs';
import { digestIdentity, stableNodeId } from '../identity.mjs';
import miniPolicy from '../install/mini.policy.json' with { type: 'json' };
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

// Compare the assignment itself. Two identical lists today can behave differently on refresh.
function selection(setting, membership) {
  const rule = membership?.rule;
  const all = rule?.field === 'name' && rule.op === 'regex' && rule.values?.length === 1 && rule.values[0] === '.+';
  return JSON.stringify([setting?.members ?? setting?.include ?? [], setting?.exclude ?? [],
    membership?.fixed ?? [], membership?.order ?? [], membership?.pinned ?? [],
    all ? { op: 'and', items: [] } : rule, rule && (membership.autoOrder ?? 'original')]);
}

function configured(setting, membership) {
  return !!(setting?.members?.length || setting?.include?.length || membership?.fixed?.length || membership?.rule);
}

function assign(policy, name, setting, membership) {
  if (setting) policy.groups[name] = setting;
  else delete policy.groups[name];
  const settings = policy.workbench;
  if (membership) (settings.memberships ??= {})[name] = membership;
  else if (settings.memberships) delete settings.memberships[name];
}

function preview(row, membership, setting, hasNodes, defaultSelected) {
  const names = row?.finalNames ?? membership?.fixed ?? [];
  const automatic = !!membership?.rule;
  const rejectOnly = names.length === 1 && names[0] === 'REJECT' && !row?.emptyFallback && !automatic;
  return {
    names: names.slice(0, 5), total: names.length, direct: names.includes('DIRECT'), fallback: row?.emptyFallback,
    automatic, rule: membership?.rule, order: automatic ? (membership.autoOrder ?? 'original') : undefined,
    excluded: setting?.exclude?.length ?? 0, pinned: membership?.pinned?.length ?? 0,
    hasNodes, rejectOnly, emptyFail: setting?.emptyAction === 'fail',
    ...(defaultSelected !== undefined ? { defaultSelected } : {}),
  };
}

function isUntouchedBuiltIn(project) {
  const wb = project.policy?.workbench;
  if (!project.template || project.policy?.revision !== 1 || !wb) return false;
  const presetGroups = Object.keys(miniPolicy.groups);
  const currentGroups = (project.template['proxy-groups'] ?? []).map(g => g.name);
  if (JSON.stringify(currentGroups) !== JSON.stringify(presetGroups)) return false;
  if (wb.layout || wb.groupRoles?.length || effectiveGlobalRule(wb) || wb.pendingImport?.length ||
      Object.keys(wb.derived ?? {}).length || Object.keys(project.policy.chains?.overrides ?? {}).length) return false;
  return JSON.stringify(project.policy.groups ?? {}) === JSON.stringify(miniPolicy.groups) &&
    JSON.stringify(wb.memberships ?? {}) === JSON.stringify(miniPolicy.workbench.memberships);
}

function conflictPriority(c) {
  let score = 0;
  if (c.file.direct !== c.keep.direct) score += 100;
  if (c.file.rejectOnly !== c.keep.rejectOnly) score += 80;
  if (c.chains) score += 60;
  if (c.critical || c.front || c.emptyFail) score += 40;
  if (c.file.automatic !== c.keep.automatic) score += 20;
  if (c.file.names[0] !== c.keep.names[0]) score += 10;
  return score;
}

export async function planTemplateImport(project, input, {
  label, text, extractedSource, online = false, groupMappings = {}, intent = 'import', members,
} = {}) {
  const groups = input['proxy-groups'];
  if (!Array.isArray(groups) || groups.length > 200 || (input.proxies != null && !Array.isArray(input.proxies)) ||
      (input['proxy-providers'] != null && !isRecord(input['proxy-providers']))) throw new Error('E_TEMPLATE_STRUCTURE');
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
  const providers = Object.keys(input['proxy-providers'] ?? {}).length;
  const stripProxies = staticDefinitions.length > 0 || input.proxies === null;
  const stripProviders = providers > 0 || input['proxy-providers'] === null;
  if (stripProxies) delete template.proxies;
  if (stripProviders) delete template['proxy-providers'];
  const changed = stripProxies || stripProviders || groups.some(group => group.proxies?.length ||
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
  const knownScope = resources.length === (next.snapshot?.nodes ?? []).length &&
    !providers && !effectiveGlobalRule(settings) && !Object.keys(settings.derived ?? {}).length && !Object.keys(policy.instances ?? {}).length &&
    resources.every(node => node.id && !node.reason && ['normal', 'all'].includes(node.role) && !node.dialer &&
      node.currentName === node.name && (!staticDefinitions.length || staticRefs.get(node.name) === effectiveNodeId(node))) &&
    (!staticDefinitions.length || staticDefinitions.length === resources.length);

  const preserve = migration && isStandard(project.policy);
  const choices = [];
  const oldNames = new Map([...(migration?.outputMap ?? [])].map(([before, after]) => [after, before]));
  const oldBases = new Map(project.policy.workbench?.layout?.map(g => [g.name, g.base]));
  const priorGroups = new Map(project.template?.['proxy-groups']?.map(g => [g.name, g]));
  const changes = [];
  const mapped = new Set(Object.values(groupMappings));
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
    // Unfiltered inclusion also works before the first refresh. A name filter still needs real candidates.
    const oldName = oldNames.get(owner);
    const prior = priorGroups.get(oldBases.get(oldName) ?? oldName);
    if (prior && (prior.type !== group.type || prior['default-selected'] !== group['default-selected'])) {
      changes.push({ owner, before: prior.type, after: group.type,
        previousDefault: prior['default-selected'], nextDefault: group['default-selected'] });
    }
    const declared = group.proxies?.length || dynamicKeys.length;
    // Normalized templates intentionally carry no selectors. Editing a runtime field must
    // not reset the policy or acknowledge a previously pending import.
    if (preserve && oldName && !declared && (intent === 'edit' || mapped.has(group.name))) {
      const lostChild = referenceChanges.some(change => change.parent === owner && change.target === null);
      if (!lostChild || configured(existing, membership)) {
        if (pending.has(owner)) {
          const detail = project.importDetails?.find(row => row.group === prior?.name);
          if (detail) details.push({ ...detail, group: group.name });
        }
        continue;
      }
    }
    const dynamic = standardDynamic(group, knownScope, resources.length > 0);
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
      else if (!ids.includes(found.id)) {
        ids.push(found.id);
        order.push(found.id);
        importOrder.push(found.id);
        bound.push({ name, sources: sourceIdsOf(found) });
      }
    }
    const protection = {
      ...(existing?.critical && { critical: true }),
      ...(existing?.emptyAction === 'fail' && { emptyAction: 'fail' }),
    };
    const setting = dynamic.rule ? { mode: 'auto', match: { anyOf: [] }, emptyAction: 'reject', ...protection }
      : ids.length || Object.keys(protection).length ? { mode: 'manual', members: ids, ...protection } : undefined;
    const incoming = order.length || dynamic.rule ? {
      ...(order.length && { fixed, order }),
      ...(dynamic.rule && { rule: dynamic.rule, autoOrder: 'name' }),
    } : undefined;
    const blank = !dynamic.reason && !incoming && !missing.length;
    const reason = dynamic.reason;
    const detail = { group: group.name, blank, reason, missing, bound, importOrder, converted: !!dynamic.rule,
      automatic: dynamicKeys, count: group.proxies?.length ?? 0 };
    const conflict = preserve && oldName && (configured(existing, membership) || existing?.exclude?.length ||
      membership?.pinned?.length || pending.has(owner)) &&
      (reason || missing.length || pending.has(owner) || selection(existing, membership) !== selection(setting, incoming));
    if (conflict) {
      choices.push({ owner, oldName, priorName: prior?.name ?? group.name, undeclared: !declared,
        priorDefault: prior?.['default-selected'], nextDefault: group['default-selected'],
        existing, membership, setting, incoming, detail, wasPending: pending.has(owner) });
    }
    if (incoming || setting || conflict) assign(policy, owner, setting, incoming);
    if (reason || missing.length) pending.add(owner);
    else pending.delete(owner);
    details.push(detail);
  }
  const syncPending = () => {
    if (pending.size) settings.pendingImport = [...pending];
    else delete settings.pendingImport;
    if (!Object.keys(settings.memberships ?? {}).length) delete settings.memberships;
  };
  syncPending();
  const hasNodes = resources.length > 0;
  const conflicts = [];
  if (choices.length) {
    const before = new Map(evaluate(project).groups.map(g => [g.group, g]));
    const after = new Map(evaluate(next).groups.map(g => [g.group, g]));
    for (const { owner, oldName, priorName, undeclared, priorDefault, nextDefault, existing, membership, setting, incoming, detail, wasPending } of choices) {
      const keep = preview(before.get(oldName), membership, existing, hasNodes, priorDefault);
      const file = preview(after.get(owner), incoming, setting, hasNodes, nextDefault);
      const chains = Object.entries(policy.chains?.overrides ?? {}).filter(([, t]) => t.kind === 'group' && t.name === owner);
      conflicts.push({ owner, keep, file, chains: chains.length, front: !!settings.groupRoles?.includes(owner),
        critical: !!existing?.critical, emptyFail: existing?.emptyAction === 'fail', undeclared,
        pending: !!detail.reason || !!detail.missing.length });
      if (members === 'file') {
        for (const [id] of chains) {
          (settings.unbound ??= {})[id] = owner;
          delete policy.chains.overrides[id];
        }
      } else {
        assign(policy, owner, existing, membership);
        if (members !== 'keep' || wasPending) pending.add(owner);
        else pending.delete(owner);
        if (members === 'keep') {
          const priorDetail = project.importDetails?.find(row => row.group === priorName) ??
            project.importDetails?.find(row => row.group === detail.group);
          Object.assign(detail, { blank: false, reason: undefined, missing: [], bound: [], importOrder: [], automatic: [], converted: false,
            count: 0, kept: true }, wasPending && priorDetail ? { ...priorDetail, group: detail.group } : {});
        }
      }
    }
    conflicts.sort((a, b) => conflictPriority(b) - conflictPriority(a));
  }
  // Removing a child may also empty a user-created or kept parent group.
  for (const { parent, target } of referenceChanges) {
    if (target === null && !configured(policy.groups[parent], settings.memberships?.[parent])) pending.add(parent);
  }
  syncPending();
  const nativeNames = new Set();
  compile({ ...next, snapshot: next.snapshot ?? emptySnapshot(policy), onNativeReference: name => { if (validName(name) && !builtinNames.has(name) &&
      (!groupNames.has(name) || staticRefs.has(name))) nativeNames.add(name); } });
  const priorPins = project.policy.workbench?.nativeBindings ?? {};
  const pins = [...nativeNames].filter(name => staticRefs.has(name) || Object.hasOwn(priorPins, name))
    .map(name => [name, staticRefs.has(name) ? staticRefs.get(name) : priorPins[name]]);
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
  const resolved = new Map(evaluate(next).groups.map(g => [g.group, g]));
  const nextGroupMap = new Map(groups.map(g => [g.name, g]));
  for (const detail of details) {
    const owner = aliases.get(detail.group) ?? detail.group;
    detail.result = preview(resolved.get(owner), settings.memberships?.[owner], policy.groups[owner],
      hasNodes, nextGroupMap.get(detail.group)?.['default-selected']);
  }
  const fields = [...new Set([...Object.keys(project.template ?? {}), ...Object.keys(template)])]
    .filter(key => key !== 'proxy-groups' && JSON.stringify(project.template?.[key]) !== JSON.stringify(template[key]));
  const fromDefaultExample = isUntouchedBuiltIn(project);
  return { next, details, conflicts, changes, fields, members, fromDefaultExample, groupCount: groups.length, pending: [...pending], providers, staticCount: staticDefinitions.length, nativeNames: [...nativeNames],
    removedGroups, addedGroups, removedSettings, referenceChanges, referenceWarnings,
    renamedGroups: Object.entries(groupMappings).filter(([from, to]) => from !== to),
    clearedSettings: removedSettings.length,
    unbound: Object.values(settings.unbound ?? {}),
    legacyRules: project.template && !isStandard(project.policy) && evaluate(project).diagnostics.some(item => item.code === 'W_RULE_REJECT_FALLBACK'),
    confirm: !!project.template || providers > 0 || staticDefinitions.length > 0 || details.length > 0 || nativeNames.size > 0 ||
      groups.some(group => dynamicFields.some(key => Object.hasOwn(group, key))) };
}
