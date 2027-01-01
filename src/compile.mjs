import { effectiveGlobalRule, frontGlobalRule } from './quality-filter.mjs';
import validateV1 from '../node_modules/.cache/proxy-workflow/validate-policy.cjs';
import validateV2 from '../node_modules/.cache/proxy-workflow/validate-policy-v2.cjs';
import { isRecord } from './data.mjs';
import { matchIndex } from './selectors.mjs';
import { applyChains, groupTypes, inspectGraph, unverifiedPaths } from './references.mjs';
import { checkRoles, derivedName, resolveLayout, resourceRole, workbenchRule } from './workbench.mjs';
import { connectionMode, evaluateObservations, resourceInputs, sourceIdsOf } from './resources.mjs';
import { builtinNames as builtins, dynamicFields as dynamic } from './outbounds.mjs';
import { checkStandardInputs, isStandard } from './standard.mjs';
import { sortMemberNames } from './sort.mjs';

const groupName = /^[^,\x00-\x1f\x7f]{1,256}$/u;
const reserved = ['__proto__', 'constructor', 'prototype'];
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
// Mihomo sorts the names of native all-proxy candidates in UTF-8 byte order.
const compareCodePoints = (a, b) => {
  const left = Array.from(a);
  const right = Array.from(b);
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const difference = left[index].codePointAt(0) - right[index].codePointAt(0);
    if (difference) return difference;
  }
  return left.length - right.length;
};

export function policyDiagnostics(policy) {
  const validate = policy?.schemaVersion === 2 ? validateV2 : validateV1;
  return validate(policy) ? [] : validate.errors.slice(0, 20).map(issue =>
    ({ code: 'E_POLICY_SCHEMA', path: issue.instancePath, detail: issue.keyword, severity: 'error' }));
}

export function compile({ snapshot, template, policy, onNativeReference }) {
  const diagnostics = [];
  const groups = [];
  const resources = [];
  const lineNames = [];
  const pausedLines = [];
  let observations = [];
  const report = (code, path, detail, severity = 'error', extra) =>
    diagnostics.push({ code, path, detail, severity, ...(extra ?? {}) });
  const result = config => {
    const ok = !diagnostics.some(item => item.severity === 'error');
    return { ok, groups, diagnostics, resources, observations, lineNames, pausedLines, ...(ok && config ? { config } : {}) };
  };

  diagnostics.push(...policyDiagnostics(policy));
  if (diagnostics.length) return result();
  if (!snapshot || snapshot.schemaVersion !== 1 || snapshot.profileId !== policy.profileId ||
      snapshot.identityVersion !== policy.identityVersion || !Array.isArray(snapshot.nodes)) {
    report('E_SNAPSHOT_PROFILE', 'snapshot', 'profileId / identityVersion / schemaVersion');
    return result();
  }
  if (snapshot.completeness !== 'complete') report('E_INPUT_INCOMPLETE', 'snapshot');
  if (snapshot.nodes.length > 5000) {
    report('E_INPUT_LIMIT', 'snapshot.nodes');
    return result();
  }
  if (!isRecord(template) || !Array.isArray(template['proxy-groups']) ||
      (template.proxies !== undefined && !Array.isArray(template.proxies))) {
    report('E_TEMPLATE_STRUCTURE', 'proxy-groups / proxies');
    return result();
  }
  if (template['proxy-groups'].length > 200) {
    report('E_INPUT_LIMIT', 'proxy-groups');
    return result();
  }

  const nodes = new Map();
  const ids = new Map();
  const available = [];
  const inactive = new Set();
  const inactiveNames = new Set();
  const originalNames = new Map();
  const workbench = policy.workbench;
  const standard = isStandard(policy);
  if (standard) checkStandardInputs(template, policy, report);
  const globalRule = workbenchRule(effectiveGlobalRule(workbench), report, 'workbench.globalRule');
  const frontRule = workbench ? workbenchRule(frontGlobalRule(workbench), () => {}, 'workbench.globalRule') : globalRule;
  const frontGroups = new Set(workbench?.groupRoles);
  for (const id of Object.keys(workbench?.unbound ?? {})) report('E_CHAIN_REBIND_REQUIRED', 'workbench.unbound', id);
  const names = new Set(builtins);
  function acceptName(name, path) {
    if (typeof name !== 'string' || !groupName.test(name) || !name.trim() || reserved.includes(name) ||
        names.has(name.normalize('NFC'))) {
      report('E_DUPLICATE_OR_INVALID_NAME', path);
      return false;
    }
    names.add(name.normalize('NFC'));
    return true;
  }

  const pauseMissing = standard && snapshot.completeness === 'complete';
  const restored = new Set(workbench?.restored);
  const globalAllow = new Set(workbench?.globalAllow);
  const autoExcluded = new Set();
  const inputs = resourceInputs(snapshot.nodes, policy, report, globalRule, frontRule);
  if (workbench?.resourceIdentity) {
    const present = new Set(snapshot.nodes.map(input => input?.sourceId));
    for (const [source, role] of Object.entries(workbench.sourceRoles ?? {})) {
      if ((role === 'front' || role === 'landing') && !present.has(source)) report('E_SOURCE_ROLE_MISSING', 'workbench.sourceRoles', source);
    }
  }
  const ambiguousNames = new Set();
  const inputNames = new Set();
  for (const input of inputs) {
    if (!input || typeof input.protocol !== 'string' || typeof input.eligibility?.accepted !== 'boolean' ||
        !(input.id === null || /^n1-[a-f0-9]{64}$/.test(input.id))) {
      report('E_NODE_STRUCTURE', 'snapshot.nodes');
      continue;
    }
    if (input.id !== null && ids.has(input.id)) {
      report('E_AMBIGUOUS_ID', 'snapshot.nodes', input.id);
      continue;
    }
    const originalName = input.inputName ?? input.name;
    const aliases = input.inputNames ?? [originalName];
    for (const alias of input.observedNames ?? aliases) {
      if (inputNames.has(alias) || input.blockedNames?.includes(alias)) ambiguousNames.add(alias);
      inputNames.add(alias);
    }
    const customName = workbench?.names?.[input.id];
    const node = workbench ? { ...input, name: customName ?? input.name,
      originalName, role: resourceRole(input, workbench) } : input;
    if (node.id !== null) ids.set(node.id, node);
    if (workbench && !acceptName(node.name, 'snapshot.nodes')) continue;
    const isGlobalAllowed = node.id !== null && globalAllow.has(node.id);
    const activeRule = node.role === 'front' ? frontRule : globalRule;
    const reason = !node.eligibility.accepted ? 'UPSTREAM_REJECTED'
      : input.autoReason && !restored.has(node.id) ? 'AUTO_EXCLUDED'
      : isGlobalAllowed ? undefined
      : input.preFilterReason === 'GLOBAL_FILTER' ? 'GLOBAL_FILTER'
        : activeRule && !activeRule(node) ? 'GLOBAL_FILTER'
          : undefined;
    const frontTransitKept = Boolean(!reason && !isGlobalAllowed && node.role === 'front' &&
      globalRule && activeRule !== globalRule && !globalRule(node));
    resources.push({
      id: node.id, name: node.name, originalName: input.name, role: node.role, reason,
      ...(isGlobalAllowed && !reason ? { globalAllowed: true } : {}),
      ...(frontTransitKept ? { frontTransitKept: true } : {}),
      sourceIds: sourceIdsOf(node),
      ...(node.sourceUnknown ? { sourceUnknown: true } : {}),
      ...(input.observedNames ? { observedNames: input.observedNames } : {}),
      ...(input.filteredNames ? { filteredNames: input.filteredNames } : {}),
      ...(input.count ? { count: input.count } : {}),
      ...(input.survivingCount !== undefined ? { survivingCount: input.survivingCount } : {}),
    });
    if (node.role === 'blocked') {
      if (workbench.resourceIdentity === connectionMode) report('E_ROLE_CONFLICT', 'workbench.sourceRoles', node.name);
      else report('E_ROLE_CONFLICT', 'workbench.nodeRoles', node.id);
    }
    if (!reason && node.role !== 'landing' && node.role !== 'blocked' &&
        (workbench || acceptName(node.name, 'snapshot.nodes'))) {
      for (const alias of aliases) originalNames.set(alias, node.name);
      nodes.set(node.name, node);
      available.push(node);
    }
    if (reason === 'AUTO_EXCLUDED') autoExcluded.add(node.id);
    if (reason === 'GLOBAL_FILTER' || reason === 'AUTO_EXCLUDED') {
      if (node.id !== null) inactive.add(node.id);
      inactiveNames.add(node.name);
      if (workbench?.resourceIdentity === connectionMode || input.preFiltered) for (const alias of aliases) inactiveNames.add(alias);
      else if (!input.inputName || input.inputName === input.name) inactiveNames.add(originalName);
    }
  }
  observations = evaluateObservations(snapshot.nodes, resources, policy, globalRule, frontRule);
  if (workbench) for (const [id, role] of Object.entries(workbench.nodeRoles ?? {})) {
    if ((role === 'front' || role === 'landing') && !ids.has(id)) {
      if (pauseMissing) report('W_ROLE_OWNER_MISSING', 'workbench.nodeRoles', id, 'warning');
      else report('E_ROLE_OWNER_MISSING', 'workbench.nodeRoles', id);
    }
  }
  const derived = workbench?.derived ?? {};
  const declaredLines = [...Object.entries(policy.instances ?? {}), ...Object.entries(derived)];
  const templateGroupNames = new Set((workbench?.layout ?? template['proxy-groups'])
    .filter(group => typeof group?.name === 'string')
    .map(group => group.name.normalize('NFC')));
  const occupied = new Set([...names,
    ...declaredLines.filter(([, instance]) => !instance.autoName).map(([, instance]) => instance.name.normalize('NFC')),
    ...templateGroupNames,
  ]);
  const checkPausedLineName = (instance, path) => {
    if (instance.autoName) return;
    if (typeof instance.name !== 'string' || !groupName.test(instance.name) || !instance.name.trim() ||
        reserved.includes(instance.name) || builtins.has(instance.name.normalize('NFC')) ||
        templateGroupNames.has(instance.name.normalize('NFC'))) {
      report('E_DUPLICATE_OR_INVALID_NAME', path, instance.name);
    }
  };
  for (const [id, instance] of declaredLines) {
    const origin = ids.get(instance.nodeId);
    const path = `instances.${id}`;
    const newLine = Object.hasOwn(derived, id);
    if (ids.has(id)) {
      report('E_AMBIGUOUS_ID', path, id);
      continue;
    }
    const validOrigin = origin?.eligibility.accepted && !inactive.has(origin.id) &&
      (newLine ? ['landing', 'all'].includes(origin.role) : nodes.has(origin.name));
    if (!validOrigin) {
      if (inactive.has(origin?.id)) {
        if (newLine) checkPausedLineName(instance, path);
        inactive.add(id);
        if (!standard) inactiveNames.add(instance.name);
        if (newLine) pausedLines.push({ id, name: instance.name, nodeId: instance.nodeId, reason: 'LANDING_FILTERED' });
        continue;
      }
      if (newLine && pauseMissing && (!origin || !origin.eligibility.accepted)) {
        checkPausedLineName(instance, path);
        const pauseReason = !origin ? 'LANDING_MISSING' : 'LANDING_REJECTED';
        inactive.add(id);
        pausedLines.push({ id, name: instance.name, nodeId: instance.nodeId, reason: pauseReason });
        report('W_LINE_PAUSED', path, id, 'warning');
        continue;
      }
      if (newLine) report('E_DERIVED_SOURCE', path, id);
      report('W_INSTANCE_SOURCE', path, instance.name, 'warning');
      continue;
    }
    const front = policy.chains?.overrides?.[id];
    if (newLine && pauseMissing && front?.kind === 'node') {
      const frontNode = ids.get(front.id);
      if (!frontNode || inactive.has(front.id) || !frontNode.eligibility.accepted) {
        checkPausedLineName(instance, path);
        const pauseReason = !frontNode ? 'FRONT_MISSING' : inactive.has(front.id) ? 'FRONT_FILTERED' : 'FRONT_REJECTED';
        inactive.add(id);
        pausedLines.push({ id, name: instance.name, nodeId: instance.nodeId, frontId: front.id, reason: pauseReason });
        report('W_LINE_PAUSED', path, id, 'warning');
        continue;
      }
    }
    const name = instance.autoName ? derivedName(origin.name, front?.kind === 'node' ? ids.get(front.id)?.name : '', key => occupied.has(key)) : instance.name;
    if (!acceptName(name, path)) continue;
    occupied.add(name.normalize('NFC'));
    lineNames.push([id, name]);
    const node = { ...origin, id, name, instanceOf: origin.id,
      ...(newLine ? { derived: true, role: 'normal' } : {}) };
    ids.set(id, node);
    nodes.set(node.name, node);
    available.push(node);
  }
  if (!available.length) report('E_NO_ACCEPTED_NODES', 'snapshot.nodes');
  if (!workbench) available.sort((a, b) => compare(a.name.normalize('NFC'), b.name.normalize('NFC')));

  const staticNodes = new Map();
  if (snapshot.admission === 'quality' && template.proxies?.length) {
    report('E_STATIC_BYPASSES_ADMISSION', 'proxies');
  }
  const providers = template['proxy-providers'] ?? {};
  if (!isRecord(providers)) {
    report('E_PROXY_PROVIDERS_STRUCTURE', 'proxy-providers');
  } else if (snapshot.admission === 'quality' && Object.keys(providers).length) {
    report('E_PROVIDER_BYPASSES_ADMISSION', 'proxy-providers');
  }
  for (const node of workbench ? [] : template.proxies ?? []) {
    if (!isRecord(node) || typeof node.type !== 'string') report('E_NODE_STRUCTURE', 'proxies');
    else if (acceptName(node.name, 'proxies')) staticNodes.set(node.name, node);
  }

  const originalGroups = new Map();
  const layout = resolveLayout(template['proxy-groups'], workbench?.layout, report);
  const renamedReference = name => {
    if (ambiguousNames.has(name)) report('E_RESOURCE_REFERENCE_AMBIGUOUS', 'references', name);
    return layout.renames.get(name) ?? originalNames.get(name) ?? name;
  };
  for (const group of layout.groups) {
    if (!isRecord(group) || typeof group.type !== 'string' ||
        (group.proxies !== undefined && (!Array.isArray(group.proxies) || group.proxies.some(item => typeof item !== 'string')))) {
      report('E_GROUP_STRUCTURE', 'proxy-groups');
      continue;
    }
    if (acceptName(group.name, 'proxy-groups')) originalGroups.set(group.name, group);
  }
  for (const name of Object.keys(policy.groups)) {
    if (!originalGroups.has(name)) report('E_GROUP_MISSING', `groups.${name}`);
  }
  for (const name of Object.keys(workbench?.memberships ?? {})) {
    if (!originalGroups.has(name)) report('E_GROUP_MISSING', 'workbench.memberships', name);
  }

  const tagsFor = node => node.id === null ? [] : (policy.nodeTags?.[node.id] ?? []);
  // Group matching uses attributes applicable to the resulting path.
  const dialers = applyChains({ nodes, ids, groups: originalGroups, policy, report, inactive, pauseMissing,
    renameDialer: name => workbench ? renamedReference(name) : name });
  for (const [name, node] of staticNodes) {
    if (Object.hasOwn(node, 'dialer-proxy')) dialers.set(name, node['dialer-proxy']);
  }
  const uncertain = unverifiedPaths(nodes, originalGroups, dialers, workbench ? renamedReference : undefined);
  const candidates = available.map(node => {
    if (!uncertain.has(node.name)) return node;
    report('W_CHAIN_PATH_UNVERIFIED', 'chains', node.name, 'warning');
    if (snapshot.admission === 'quality') report('E_QUALITY_PATH', 'chains', node.name);
    const { lineType, declaredCountry, vendor, routes } = node.attributes ?? {};
    return { ...node, attributes: {
      ...(lineType === undefined ? {} : { lineType }),
      ...(declaredCountry === undefined ? {} : { declaredCountry }),
      ...(vendor === undefined ? {} : { vendor }),
      ...(routes === undefined ? {} : { routes }),
    }, ...(node.detection ? { detection: { status: 'unknown' } } : {}) };
  });
  const resolvedGroups = new Map();
  const derivedRejectGroups = new Set();
  const derivedRejectFrontGroups = new Set();
  for (const [name, group] of originalGroups) {
    const path = `groups.${name}`;
    const setting = Object.hasOwn(policy.groups, name) ? policy.groups[name] : undefined;
    const membership = Object.hasOwn(workbench?.memberships ?? {}, name) ? workbench.memberships[name] : undefined;
    const predicate = workbenchRule(membership?.rule, report, path);
    const fixed = standard ? membership?.fixed ?? [] : membership?.fixed && workbench?.resourceIdentity !== connectionMode ? membership.fixed :
      (membership?.fixed ?? group.proxies ?? []).map(ref => workbench ? renamedReference(ref) : ref);
    const groupShape = workbench && !standard && typeof group['default-selected'] === 'string'
      ? { ...group, 'default-selected': renamedReference(group['default-selected']) } : group;
    if (!standard && !setting && !membership) {
      if (policy.instances && Object.keys(policy.instances).length &&
          (group['include-all'] || group['include-all-proxies'])) {
        report('W_NATIVE_INSTANCE_VISIBILITY', path, undefined, 'warning');
      }
      const resolved = workbench ? fixed.filter(ref => originalGroups.has(ref) || builtins.has(ref) || !inactiveNames.has(ref)) : fixed;
      const active = workbench?.resourceIdentity === connectionMode ? [...new Set(resolved)] : resolved;
      const output = workbench && group.proxies ? { ...groupShape, proxies: active } : groupShape;
      resolvedGroups.set(name, output);
      groups.push({ group: name, managed: false, status: dynamic.some(key => Object.hasOwn(group, key)) ? 'runtime-dependent' : 'resolved',
        fixedReferences: fixed, finalNames: active });
      continue;
    }
    if ((!workbench && group.type !== 'select') || dynamic.some(key => Object.hasOwn(group, key))) {
      report('E_MANAGED_GROUP_TYPE_OR_DYNAMIC', path);
    }
    for (const reference of fixed) {
      if (standard && (reference === 'GLOBAL' || !builtins.has(reference) && !originalGroups.has(reference))) {
        report('E_STANDARD_FIXED_REFERENCE', path, reference);
      } else if (!workbench && nodes.has(reference)) {
        report('E_FIXED_DYNAMIC_NODE', path, reference);
      }
    }
    const exclusions = new Set(setting?.exclude);
    const automatic = new Map();
    const reasons = Object.create(null);
    const selected = new Set();
    for (const node of candidates) {
      if (node.instanceOf || (node.role === 'front' && !frontGroups.has(name))) continue;
      const index = predicate ? (predicate(node) ? 0 : -1) :
        !standard && !Object.hasOwn(membership ?? {}, 'rule') && setting?.match ? matchIndex(setting.match, node, tagsFor(node)) : -1;
      if (index < 0) continue;
      automatic.set(node.name, index);
      if (!exclusions.has(node.id)) selected.add(node.name);
      if (node.id) reasons[node.id] = [`AUTO_MATCH:${index}`];
    }
    const unresolvedIds = new Set();
    const includedIds = [];
    const excludedIds = [];
    let rejectedManual = false;
    let restrictedManual = false;
    let conflictManual = false;
    const declared = [
      ...(setting?.include ?? []).map(id => [id, 'MANUAL_INCLUDE']),
      ...(setting?.members ?? []).map(id => [id, 'MANUAL_MEMBER']),
      ...[...exclusions].map(id => [id, 'MANUAL_EXCLUDE']),
    ];
    for (const [id, action] of declared) {
      if (action === 'MANUAL_INCLUDE' && exclusions.has(id)) {
        conflictManual = true;
        report('E_POLICY_CONFLICT', path, id);
      }
      const node = ids.get(id);
      if (inactive.has(id)) {
        (reasons[id] ??= []).push(autoExcluded.has(id) ? 'AUTO_EXCLUDED' : 'GLOBAL_FILTER');
        continue;
      }
      if (!node || !node.eligibility.accepted) {
        if ((action === 'MANUAL_INCLUDE' || action === 'MANUAL_MEMBER') && node && !node.eligibility.accepted) {
          rejectedManual = true;
        }
        unresolvedIds.add(id);
        report(node ? 'W_NODE_REJECTED' : 'W_NODE_MISSING', path, id, 'warning');
        continue;
      }
      (reasons[id] ??= []).push(action);
      if (action === 'MANUAL_EXCLUDE') excludedIds.push(id);
      else if (workbench && (!nodes.has(node.name) || (node.role === 'front' && !frontGroups.has(name)))) {
        restrictedManual = true;
        (reasons[id] ??= []).push('ROLE_RESTRICTED');
      }
      else if (!exclusions.has(id)) {
        selected.add(node.name);
        includedIds.push(id);
      }
    }

    const filteredNames = workbench && !standard ? new Set([...inactiveNames, ...resources.filter(node =>
      node.role === 'landing' || node.role === 'front' && !frontGroups.has(name)).flatMap(node => [node.name, node.originalName])]) : null;
    const fixedActive = standard ? fixed : workbench
      ? fixed.filter(ref => (originalGroups.has(ref) || builtins.has(ref) || !filteredNames.has(ref)) && !exclusions.has(nodes.get(ref)?.id))
      : fixed;
    const selectedNames = [...selected];
    const autoOrder = membership?.autoOrder;
    if (autoOrder === 'name' && standard) {
      selectedNames.sort(compareCodePoints);
    } else if (autoOrder && autoOrder !== 'original' && autoOrder !== 'name') {
      const sorted = sortMemberNames(selectedNames, autoOrder, ref => nodes.get(ref));
      selectedNames.splice(0, selectedNames.length, ...sorted);
    }
    const pinnedList = Array.isArray(membership?.pinned) ? membership.pinned : [];
    const pinnedRanks = new Map(pinnedList.map((ref, rank) => [ref, rank]));
    const orderKey = ref => nodes.get(ref)?.id ?? ref;
    const orderedSelected = pinnedRanks.size
      ? [...selectedNames].sort((a, b) => {
          const ra = pinnedRanks.get(orderKey(a)) ?? Infinity;
          const rb = pinnedRanks.get(orderKey(b)) ?? Infinity;
          return ra === rb ? 0 : ra - rb;
        })
      : selectedNames;
    const members = new Set([...fixedActive, ...orderedSelected]);
    const ranks = new Map((membership?.order ?? []).map((ref, rank) => [ref, rank]));
    const proxies = [...members].sort((a, b) => {
      const ra = ranks.get(orderKey(a)) ?? Infinity;
      const rb = ranks.get(orderKey(b)) ?? Infinity;
      return ra === rb ? 0 : ra - rb;
    });
    let emptyFallback;
    let emptyReason;
    if (!proxies.length) {
      const explicitReject = setting?.emptyAction === 'reject';
      const explicitFail = setting?.emptyAction === 'fail';
      const directDialer = [...dialers.values()].includes(name);
      const pendingImport = Boolean(policy.workbench?.pendingImport?.includes(name));
      const isFrontGroup = frontGroups.has(name);
      const isStaticFrontGroup = groupTypes.has(group.type) &&
        !dynamic.some(key => Object.hasOwn(group, key));
      const canFrontFallback = standard && snapshot.completeness === 'complete' &&
        (isFrontGroup || directDialer) && isStaticFrontGroup && !setting?.critical && !explicitFail && !pendingImport &&
        !rejectedManual && !restrictedManual && !conflictManual && available.length > 0;
      const canNormalFallback = !setting?.critical && !isFrontGroup &&
        (explicitReject || (standard && !explicitFail && !directDialer && !pendingImport &&
          !rejectedManual && !restrictedManual && !conflictManual && available.length > 0));
      if (canFrontFallback || canNormalFallback) {
        if (standard && group['empty-fallback'] !== undefined && group['empty-fallback'] !== 'REJECT') {
          report('E_STANDARD_EMPTY_CONFLICT', path);
        }
        const hasConfiguredMembers = Boolean(
          predicate ||
          (!standard && !Object.hasOwn(membership ?? {}, 'rule') && setting?.match?.anyOf?.length) ||
          setting?.include?.length ||
          setting?.members?.length ||
          fixed.length,
        );
        proxies.push('REJECT');
        emptyFallback = 'REJECT';
        emptyReason = hasConfiguredMembers ? 'no_match' : 'unconfigured';
        if (standard) derivedRejectGroups.add(name);
        if (canFrontFallback) {
          derivedRejectFrontGroups.add(name);
          report('I_EMPTY_FRONT_GROUP_REJECT_FALLBACK', path, name, 'info', { emptyReason });
        } else if (standard) {
          report('I_EMPTY_GROUP_REJECT_FALLBACK', path, name, 'info', { emptyReason });
        }
      }
      else report('E_EMPTY_GROUP', path);
    }
    resolvedGroups.set(name, { ...groupShape, proxies });
    groups.push({
      group: name, managed: true, status: 'resolved', fixedReferences: fixed,
      autoIds: [...automatic.keys()].map(key => nodes.get(key).id).filter(Boolean),
      includedIds, excludedIds,
      finalIds: [...selected].map(key => nodes.get(key).id).filter(Boolean),
      finalNames: proxies, ...(emptyFallback ? { emptyFallback, emptyReason } : {}),
      ...(derivedRejectFrontGroups.has(name) ? { frontEmptyFallback: true } : {}),
      unresolvedIds: [...unresolvedIds], reasons,
    });
  }

  const hasLanding = resources.some(node => node.role === 'landing');
  const restricted = workbench ? checkRoles({ template, groups: resolvedGroups, nodes, dialers, frontGroups,
    derivedRejectFrontGroups, globalRule, hasLanding, standard, report }) : undefined;
  const protectedFallback = standard && (restricted.size || hasLanding || autoExcluded.size || globalRule || snapshot.admission === 'quality' ||
    Object.values(policy.groups).some(setting => setting.critical) || Object.keys(policy.chains?.overrides ?? {}).length);
  const baseNames = new Set(standard ? template['proxy-groups'].map(group => group?.name).filter(Boolean) : []);
  const obsolete = new Set([...baseNames].filter(name => !originalGroups.has(name)));
  if (standard) for (const [reference, name] of originalNames) {
    if (reference !== name && !baseNames.has(reference)) obsolete.add(reference);
  }
  const knownBeforeCompile = new Set();
  const rememberName = name => { if (typeof name === 'string') knownBeforeCompile.add(name); };
  for (const proxy of template.proxies ?? []) rememberName(proxy?.name);
  for (const group of template['proxy-groups']) rememberName(group?.name);
  for (const input of snapshot.nodes) {
    rememberName(input?.name);
    rememberName(input?.inputName);
    rememberName(input?.proxy?.name);
    for (const names of [input?.inputNames, input?.observedNames, input?.blockedNames]) {
      if (Array.isArray(names)) names.forEach(rememberName);
    }
  }
  const dependencies = new Map();
  const rules = inspectGraph({ graph: dependencies, template, builtins, nodes, staticNodes, groups: resolvedGroups, dialers, policy, report, restricted,
    derivedRejectGroups, derivedRejectFrontGroups, standard, protectedFallback, ambiguousNames, obsolete, knownBeforeCompile, onNativeReference });

  // Preview snapshots intentionally contain no native connection objects.
  if (snapshot.kind === 'preview') return { ...result(), dependencies, dialers: [...dialers], candidates };
  if (available.some(node => !isRecord(node.proxy))) {
    report('E_PRODUCTION_NODE', 'snapshot.nodes');
    return result();
  }
  const proxies = available.map(node => {
    const proxy = { ...node.proxy, name: node.name };
    delete proxy['dialer-proxy'];
    const dialer = dialers.get(node.name);
    if (dialer) proxy['dialer-proxy'] = dialer;
    return proxy;
  });
  const config = { ...template, proxies: [...staticNodes.values(), ...proxies], 'proxy-groups': [...resolvedGroups.values()] };
  if (standard) delete config['proxy-providers'];
  if (rules !== undefined) config.rules = rules;
  return { ...result(config), dependencies, dialers: [...dialers] };
}

export const PROVIDER_CHAIN_TAG = '【链】';
export const PROVIDER_FRONT_TAG = '【前】';
const PROVIDER_NON_PROXY_TYPES = new Set(['direct', 'reject', 'dns', 'rematch']);
const PROVIDER_SORT_MODES = new Set(['grade', 'alpha', 'source', 'original']);

export function neutralizeProviderSystemTags(name) {
  return String(name ?? '')
    .replaceAll(PROVIDER_CHAIN_TAG, '(链)')
    .replaceAll(PROVIDER_FRONT_TAG, '(前)')
    .trim();
}

/**
 * Compile a pure Mihomo `proxies:` provider YAML from the exact same admission, global filter,
 * naming, role isolation, and chain bindings as `compile()`.
 * - Never exposes `landing`-only physical nodes naked.
 * - Neutralizes any accidental literal `【链】`/`【前】` in base names to `(链)`/`(前)`, places
 *   dedup suffixes before the system tail marker, and appends `【链】` / `【前】` strictly at
 *   the end (synchronized across node-targeted `dialer-proxy` references; group-targeted
 *   `dialer-proxy` stays verbatim).
 * - Sorts within each tier (`normal` -> `front` -> `chain`) by `sort` (default `grade`).
 * - Fails closed (`E_EMPTY_PROVIDER`) if upstream compile fails or zero usable proxies remain.
 */
export function compileProvider({ snapshot, template, policy, sort = 'grade' }) {
  const sortMode = PROVIDER_SORT_MODES.has(sort) ? sort : 'grade';
  const compiled = compile({ snapshot, template, policy });
  if (!compiled.ok || !Array.isArray(compiled.config?.proxies)) {
    return { ok: false, diagnostics: compiled.diagnostics };
  }

  const derivedIds = new Set(Object.keys(policy?.workbench?.derived ?? {}));
  const snapshotById = new Map((snapshot?.nodes ?? []).filter(n => n?.id).map(n => [n.id, n]));
  const resourceById = new Map((compiled.resources ?? []).filter(r => r?.id).map(r => [r.id, r]));
  const resourceByName = new Map((compiled.resources ?? []).filter(r => r?.name && !r.reason).map(r => [r.name, r]));
  const lineIdByName = new Map((compiled.lineNames ?? []).map(([id, name]) => [name, id]));

  const entries = [];
  const usedNames = new Set();
  const renameMap = new Map();

  for (const rawProxy of compiled.config.proxies) {
    if (!isRecord(rawProxy) || typeof rawProxy.name !== 'string' || !rawProxy.name.trim()) continue;
    if (PROVIDER_NON_PROXY_TYPES.has(String(rawProxy.type ?? '').toLowerCase())) continue;

    const origName = rawProxy.name;
    const lineId = lineIdByName.get(origName);
    const derivedOriginId = lineId ? (policy?.workbench?.derived?.[lineId]?.nodeId ?? policy?.instances?.[lineId]?.nodeId) : null;
    const res = resourceByName.get(origName) ?? (derivedOriginId ? resourceById.get(derivedOriginId) : null);
    const snapNode = (res?.id ? snapshotById.get(res.id) : null) ?? (derivedOriginId ? snapshotById.get(derivedOriginId) : null);
    const sortMeta = snapNode
      ? { ...snapNode, sourceIds: res?.sourceIds ?? (snapNode.sourceId ? [snapNode.sourceId] : []) }
      : res;
    const hasDialer = typeof rawProxy['dialer-proxy'] === 'string' && rawProxy['dialer-proxy'].trim().length > 0;
    const isChain = Boolean((lineId && derivedIds.has(lineId)) || hasDialer);
    const isFront = !isChain && res?.role === 'front';
    const tier = isChain ? 'chain' : isFront ? 'front' : 'normal';

    const cleanBase = neutralizeProviderSystemTags(origName) || origName;
    const suffix = isChain ? ` ${PROVIDER_CHAIN_TAG}` : isFront ? ` ${PROVIDER_FRONT_TAG}` : '';

    let uniqueName = `${cleanBase}${suffix}`;
    for (let n = 2; usedNames.has(uniqueName.normalize('NFC')); n++) {
      uniqueName = `${cleanBase}-${n}${suffix}`;
    }
    usedNames.add(uniqueName.normalize('NFC'));
    if (uniqueName !== origName) renameMap.set(origName, uniqueName);

    entries.push({
      tier,
      origName,
      name: uniqueName,
      resource: sortMeta,
      proxy: { ...rawProxy, name: uniqueName },
    });
  }

  for (const entry of entries) {
    const dialer = entry.proxy['dialer-proxy'];
    if (typeof dialer === 'string' && renameMap.has(dialer)) {
      entry.proxy['dialer-proxy'] = renameMap.get(dialer);
    }
  }

  const byTier = { normal: [], front: [], chain: [] };
  for (const entry of entries) byTier[entry.tier].push(entry);

  const sortTier = list => {
    if (list.length < 2 || sortMode === 'original') return list;
    const byName = new Map(list.map(e => [e.name, e]));
    const orderedNames = sortMemberNames(
      list.map(e => e.name),
      sortMode,
      name => byName.get(name)?.resource ?? null,
    );
    return orderedNames.map(name => byName.get(name));
  };

  const ordered = [...sortTier(byTier.normal), ...sortTier(byTier.front), ...sortTier(byTier.chain)];
  const proxies = ordered.map(entry => entry.proxy);
  if (!proxies.length) {
    return {
      ok: false,
      diagnostics: [...compiled.diagnostics, { code: 'E_EMPTY_PROVIDER', path: 'proxies', severity: 'error' }],
    };
  }

  return {
    ok: true,
    config: { proxies },
    proxies,
    diagnostics: compiled.diagnostics,
    summary: {
      total: proxies.length,
      normalCount: byTier.normal.length,
      frontCount: byTier.front.length,
      chainCount: byTier.chain.length,
      sort: sortMode,
    },
  };
}
