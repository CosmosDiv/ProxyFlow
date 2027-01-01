import { effectiveGlobalRule, frontGlobalRule } from '../quality-filter.mjs';
import validateSnapshot from '../../node_modules/.cache/proxy-workflow/validate-snapshot.cjs';
import { compile } from '../compile.mjs';
import { isRecord, parseSnapshot, parseTemplate } from '../data.mjs';
import { isNotice, readQuality } from '../quality.mjs';
import { previewNodeForm } from '../nodeform/engine.mjs';
import { readPolicyEngineConfig } from './engine-studio.mjs';
import { cleanNative, identityVersion, stableNodeId } from '../identity.mjs';
import { resourceRole, workbenchRule } from '../workbench.mjs';
import { connectionMode, resourceInputs, sourceResourceId } from '../resources.mjs';
import { dynamicFields } from '../outbounds.mjs';
export { verifyTemplate } from '../standard.mjs';
export { nodeSortKey, sortInitialLetter, sortNodesForList } from '../sort.mjs';

export const freshPolicy = (profileId = 'local') => ({
  schemaVersion: 2, profileId, identityVersion, revision: 1, groups: {}, workbench: { resourceIdentity: connectionMode },
});

export function asWorkbench(policy) {
  const draft = structuredClone(policy);
  if (draft.schemaVersion === 1) {
    draft.schemaVersion = 2;
    draft.workbench = {};
  }
  return draft;
}

export const emptySnapshot = policy => ({
  schemaVersion: 1, kind: 'production', identityVersion, profileId: policy.profileId, admission: 'upstream',
  capturedAt: new Date().toISOString(), completeness: 'complete', nodes: [],
});

export function readSnapshot(text, active) {
  const data = parseSnapshot(text);
  if (!validateSnapshot(data) || !Number.isFinite(Date.parse(data.capturedAt))) throw new Error('E_ONLINE_SNAPSHOT_FORMAT');
  if (active && (
    data.profileId !== active.profileId || !data.generation ||
    ['collection', 'policyFile', 'templateFile'].some(key => data.generation[key] !== active[key]) ||
    data.generation.fileName !== active.outputFile)) throw new Error('E_ONLINE_SNAPSHOT_BINDING');
  return data;
}

export function readInspectionSnapshot(text, active) {
  const data = readSnapshot(text);
  if (data.profileId !== active?.profileId ||
      data.admission !== (active.admission ?? 'upstream') || data.completeness !== 'complete' ||
      data.generation !== undefined || data.revision !== undefined) {
    throw new Error('E_ONLINE_INSPECT_BINDING');
  }
  return data;
}

export async function parseNodeFile(text, sourceId) {
  return parseNodeObjects(parseTemplate(text).proxies, sourceId);
}

export async function parseNodeObjects(proxies, sourceId) {
  if (!Array.isArray(proxies) || !proxies.length || proxies.length > 5000) {
    throw new Error('E_NODE_FILE');
  }
  const rows = await Promise.all(proxies.map(async value => {
    if (!isRecord(value) || typeof value.name !== 'string' || !value.name.trim() || typeof value.type !== 'string' ||
        typeof value.server !== 'string' || !value.server.trim() || !Number.isInteger(Number(value.port)) ||
        Number(value.port) < 1 || Number(value.port) > 65535 || Object.keys(value).some(key => key.startsWith('_'))) {
      throw new Error('E_NODE_FILE');
    }
    const proxy = cleanNative(value);
    const id = await stableNodeId(proxy);
    const resourceId = await sourceResourceId(id, sourceId);
    return {
      ...(isNotice(proxy.name) ? { autoReason: 'notice' } : {}),
      id, ...(resourceId ? { resourceId } : {}), name: proxy.name, protocol: proxy.type, sourceId, proxy, attributes: {},
      eligibility: { accepted: true },
      ...(typeof proxy['dialer-proxy'] === 'string' ? { dialer: proxy['dialer-proxy'] } : {}),
    };
  }));
  // Imported YAML has no IPLens evidence. Extract declarations only, leaving names and IDs untouched.
  const parsed = previewNodeForm(rows, { phase: 'parse-only' });
  return rows.map((row, index) => ({ ...row, attributes: readQuality(parsed.proxies[index], 0).attributes }));
}

// Pure live naming projection: dynamically previews `policy.workbench.engine` naming
// across Overview Matrix, Node Management, Strategy Groups, Global Filter, and Output
// without ever mutating the immutable snapshot or breaking manual per-node `workbench.names`.
export function projectLiveSnapshot(project) {
  const snapshot = project?.snapshot;
  const eng = project?.policy?.workbench?.engine;
  if (!snapshot || !Array.isArray(snapshot.nodes) || !snapshot.nodes.length || !isRecord(eng)) {
    return { snapshot, namingPreviewChanged: false };
  }

  const cfg = readPolicyEngineConfig(project.policy);
  let nextNames;
  if (!cfg.enableNodeForm) {
    nextNames = snapshot.nodes.map(n => (typeof n.providerName === 'string' && n.providerName.trim() ? n.providerName : n.name));
  } else {
    const inputs = snapshot.nodes.map(n => (
      typeof n.providerName === 'string' && n.providerName.trim() ? { ...n, name: n.providerName } : n
    ));
    const preview = previewNodeForm(inputs, {
      ...cfg.nodeform,
      excludeKeywords: '',
      regionSource: cfg.iplens.geoMode === 'correct' ? cfg.nodeform.regionSource : 'declared',
    });
    nextNames = snapshot.nodes.map((n, i) => preview.proxies[i]?.name || n.name);
  }

  // Keep unique upstream `dialer` references synchronized with the projected live node names.
  const nameCounts = new Map();
  for (const n of snapshot.nodes) nameCounts.set(n.name, (nameCounts.get(n.name) || 0) + 1);
  const uniqueRenameMap = new Map();
  snapshot.nodes.forEach((n, i) => {
    if (nameCounts.get(n.name) === 1 && nextNames[i] && nextNames[i] !== n.name) {
      uniqueRenameMap.set(n.name, nextNames[i]);
    }
  });

  let changed = false;
  const projectedNodes = snapshot.nodes.map((n, i) => {
    const newName = nextNames[i] || n.name;
    const newDialer = (typeof n.dialer === 'string' && uniqueRenameMap.has(n.dialer))
      ? uniqueRenameMap.get(n.dialer) : n.dialer;
    if (newName !== n.name || newDialer !== n.dialer) {
      changed = true;
      return {
        ...n,
        name: newName,
        ...(newDialer !== undefined ? { dialer: newDialer } : {}),
        ...(n.providerName ? {} : { providerName: n.name }),
      };
    }
    return n;
  });

  if (!changed) return { snapshot, namingPreviewChanged: false };
  return {
    snapshot: { ...snapshot, nodes: projectedNodes },
    namingPreviewChanged: true,
  };
}

const NO_SNAPSHOT_DIAGNOSTICS = new Set([
  'E_NO_ACCEPTED_NODES',
  'E_EMPTY_GROUP',
  'E_SOURCE_ROLE_MISSING',
  'E_DERIVED_SOURCE',
  'E_CHAIN_BINDING_OWNER',
  'W_ROLE_OWNER_MISSING',
  'W_LINE_PAUSED',
  'W_NODE_MISSING',
  'W_NODE_REJECTED',
  'W_CHAIN_NODE_MISSING',
  'W_INSTANCE_SOURCE',
  'W_DEFAULT_SELECTED_MISSING',
  'I_EMPTY_GROUP_REJECT_FALLBACK',
  'I_EMPTY_FRONT_GROUP_REJECT_FALLBACK',
]);

export function evaluate(project) {
  if (!project.template) return { ok: false, groups: [], diagnostics: [], resources: [] };
  if (!project.snapshot) {
    const result = compile({ ...project, snapshot: emptySnapshot(project.policy) });
    const hasNativeBindings = Object.keys(project.policy?.workbench?.nativeBindings ?? {}).length > 0;
    const diagnostics = result.diagnostics.filter(d =>
      !NO_SNAPSHOT_DIAGNOSTICS.has(d.code) && (!hasNativeBindings || d.code !== 'E_RULE_TARGET'));
    const { config: _omit, ...rest } = result;
    return { ...rest, ok: false, diagnostics, resources: [], observations: [], pausedLines: [] };
  }
  const live = projectLiveSnapshot(project);
  const result = compile(live.namingPreviewChanged ? { ...project, snapshot: live.snapshot } : project);
  // The same pending group can also be reported empty by both compiler passes.
  const pending = new Set(result.diagnostics.filter(d => d.code === 'E_STANDARD_IMPORT_PENDING').map(d => d.detail));
  if (pending.size) result.diagnostics = result.diagnostics.filter(d =>
    d.code !== 'E_EMPTY_GROUP' || !pending.has(d.path.replace(/^(?:proxy-)?groups\./, '')));
  return result;
}

export function effectiveSnapshot(project) {
  const live = projectLiveSnapshot(project);
  const wb = project.policy?.workbench;
  const globalRule = workbenchRule(effectiveGlobalRule(wb), () => {}, 'workbench.globalRule');
  const frontRule = workbenchRule(frontGlobalRule(wb), () => {}, 'workbench.globalRule');
  return { ...live.snapshot, nodes: resourceInputs(live.snapshot.nodes, project.policy, () => {}, globalRule, frontRule) };
}

// Notices sharing an accepted connection remain individual source observations.
export function mergedNoticeObservations(snapshot, observations, nodes) {
  const byId = new Map((nodes ?? []).filter(node => node.id).map(node => [node.id, node]));
  return (observations ?? []).flatMap(obs => {
    const row = snapshot?.nodes?.[obs.index];
    const representative = byId.get(obs.effectiveId);
    if (row?.autoReason !== 'notice' || !obs.accepted || !representative ||
        representative.autoReason || representative.reason === 'UPSTREAM_REJECTED') return [];
    return [{ name: row.name, sourceId: row.sourceId, representativeName: representative.currentName ?? representative.name }];
  });
}

export function resourceView(project, evaluated) {
  const { policy } = project;
  const live = projectLiveSnapshot(project);
  const snapshot = live.snapshot;
  const settings = policy.workbench ?? {};
  const globalRule = workbenchRule(effectiveGlobalRule(settings), () => {}, 'workbench.globalRule');
  const frontRule = workbenchRule(frontGlobalRule(settings), () => {}, 'workbench.globalRule');
  const resources = new Map((evaluated.resources ?? []).map(node => [node.id ?? 'name:' + node.name, node]));
  const nodes = resourceInputs(snapshot?.nodes ?? [], policy, () => {}, globalRule, frontRule).map(node => {
    const key = node.id ?? 'name:' + node.name;
    const res = resources.get(key);
    return {
      ...node,
      key,
      currentName: res?.name ?? settings.names?.[node.id] ?? node.name,
      reason: res?.reason ?? (!node.eligibility.accepted ? 'UPSTREAM_REJECTED' : null),
      globalAllowed: Boolean(res?.globalAllowed),
      frontTransitKept: Boolean(res?.frontTransitKept),
      role: resourceRole(node, settings),
      kind: 'node',
    };
  });
  const original = Array.isArray(project.template?.['proxy-groups'])
    ? project.template['proxy-groups'].filter(group => isRecord(group) && typeof group.name === 'string') : [];
  const layout = settings.layout ?? original.map(group => ({ base: group.name, name: group.name }));
  const groups = layout.map(edit => {
    const base = original.find(group => group.name === edit.base);
    const templateMembers = Array.isArray(base?.proxies) ? base.proxies.filter(member => typeof member === 'string') : [];
    const membership = Object.hasOwn(settings.memberships ?? {}, edit.name) ? settings.memberships[edit.name] : undefined;
    const fixedMembers = membership?.fixed ?? templateMembers;
    const orderedFixedMembers = membership?.order?.length
      ? [...fixedMembers].sort((a, b) => {
          const ra = membership.order.indexOf(a);
          const rb = membership.order.indexOf(b);
          return (ra === -1 ? Infinity : ra) - (rb === -1 ? Infinity : rb);
        })
      : fixedMembers;
    const resolved = evaluated.groups.find(group => group.group === edit.name);
    const emptyFallback = resolved?.emptyFallback;
    const emptyReason = resolved?.emptyReason;
    const frontEmptyFallback = Boolean(resolved?.frontEmptyFallback);
    const outputMembers = resolved?.finalNames ?? orderedFixedMembers;
    const members = resolved
      ? (emptyFallback ? resolved.finalNames.filter(name => name !== emptyFallback) : resolved.finalNames)
      : orderedFixedMembers;
    const resolvedIcon = edit.icon !== undefined
      ? (typeof edit.icon === 'string' && edit.icon.trim() ? edit.icon.trim() : undefined)
      : (typeof base?.icon === 'string' && base.icon.trim() ? base.icon.trim() : undefined);
    const templateIcon = typeof base?.icon === 'string' && base.icon.trim() ? base.icon.trim() : '';
    const iconOverride = edit.icon !== undefined;
    const { icon: _ignoredIcon, ...baseAndEdit } = { ...base, ...edit };
    return { ...baseAndEdit, ...(resolvedIcon ? { icon: resolvedIcon } : {}), templateIcon, iconOverride, key: 'group:' + edit.name, kind: 'group', role: settings.groupRoles?.includes(edit.name) ? 'front' : 'normal',
      fixed: resolved?.fixedReferences ?? fixedMembers, members, outputMembers, emptyFallback, emptyReason, frontEmptyFallback,
      resolved: !!resolved, automatic: resolved?.autoIds ?? [], included: resolved?.includedIds ?? [], finalIds: resolved?.finalIds ?? [],
      dynamic: dynamicFields.some(key => Object.hasOwn(base ?? {}, key)),
      setting: Object.hasOwn(policy.groups ?? {}, edit.name) ? policy.groups[edit.name] : undefined,
      membership };
  });
  const entries = policy.chains?.overrides ?? {};
  const lineNames = new Map(evaluated.lineNames ?? []);
  const pausedMap = new Map((evaluated.pausedLines ?? []).map(item => [item.id, item]));
  const lines = Object.entries({ ...policy.instances, ...settings.derived }).map(([id, line]) => ({
    ...line, id, key: id, currentName: lineNames.get(id) ?? line.name, kind: 'line',
    legacy: !Object.hasOwn(settings.derived ?? {}, id), target: entries[id],
    paused: pausedMap.has(id), pauseReason: pausedMap.get(id)?.reason ?? null,
    active: !pausedMap.has(id) && lineNames.has(id),
  }));
  const declaredDependencies = new Map();
  const vertexLabels = new Map();
  for (const [k, list] of evaluated.dependencies ?? []) declaredDependencies.set(k, [...list]);
  const nodesById = new Map(nodes.filter(n => n.id).map(n => [n.id, n]));
  const linesById = new Map(lines.map(l => [l.id, l]));
  for (const node of nodesById.values()) {
    const v = 'node:' + node.id;
    vertexLabels.set(v, node.currentName ?? node.name);
    const t = entries[node.id];
    if (t?.kind === 'group') declaredDependencies.set(v, [t.name]);
    else if (t?.kind === 'node') declaredDependencies.set(v, ['node:' + t.id]);
  }
  for (const line of lines) {
    const v = 'line:' + line.id;
    vertexLabels.set(v, line.currentName ?? line.name);
    const t = line.target;
    if (t?.kind === 'group') declaredDependencies.set(v, [t.name]);
    else if (t?.kind === 'node') {
      const fn = nodesById.get(t.id);
      const targets = ['node:' + t.id];
      if (fn && !fn.reason) targets.push(fn.currentName ?? fn.name);
      declaredDependencies.set(v, targets);
    }
  }
  for (const g of groups) {
    const edges = new Set([...(declaredDependencies.get(g.name) ?? []), ...(g.fixed ?? []), ...(g.members ?? [])]);
    const inc = policy.groups?.[g.name]?.include ?? policy.groups?.[g.name]?.members ?? [];
    for (const id of Array.isArray(inc) ? inc : []) {
      if (linesById.has(id)) edges.add('line:' + id);
      else if (nodesById.has(id) && entries[id]) edges.add('node:' + id);
    }
    declaredDependencies.set(g.name, [...edges]);
  }
  return {
    nodes,
    observations: evaluated.observations ?? [],
    groups,
    lines,
    pausedLines: evaluated.pausedLines ?? [],
    namingPreviewChanged: live.namingPreviewChanged,
    declaredDependencies,
    vertexLabels,
  };
}
