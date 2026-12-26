import validateSnapshot from '../../node_modules/.cache/proxy-workflow/validate-snapshot.cjs';
import { compile } from '../compile.mjs';
import { isRecord, parsePolicy, parseTemplate } from '../data.mjs';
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
  const data = parsePolicy(text);
  if (!validateSnapshot(data) || !Number.isFinite(Date.parse(data.capturedAt)) || (active && (
    data.profileId !== active.profileId || !data.generation ||
    ['collection', 'policyFile', 'templateFile'].some(key => data.generation[key] !== active[key]) ||
    data.generation.fileName !== active.outputFile))) throw new Error('E_ONLINE_SNAPSHOT_BINDING');
  return data;
}

export function readInspectionSnapshot(text, active) {
  const data = parsePolicy(text);
  if (!validateSnapshot(data) || data.kind !== 'preview' || data.profileId !== active?.profileId ||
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

export function evaluate(project) {
  if (!project.template || !project.snapshot) return { ok: false, groups: [], diagnostics: [], resources: [] };
  const live = projectLiveSnapshot(project);
  return compile(live.namingPreviewChanged ? { ...project, snapshot: live.snapshot } : project);
}

export function effectiveSnapshot(project) {
  const live = projectLiveSnapshot(project);
  const globalRule = workbenchRule(project.policy?.workbench?.globalRule, () => {}, 'workbench.globalRule');
  return { ...live.snapshot, nodes: resourceInputs(live.snapshot.nodes, project.policy, () => {}, globalRule) };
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
  const globalRule = workbenchRule(settings.globalRule, () => {}, 'workbench.globalRule');
  const resources = new Map((evaluated.resources ?? []).map(node => [node.id ?? 'name:' + node.name, node]));
  const nodes = resourceInputs(snapshot?.nodes ?? [], policy, () => {}, globalRule).map(node => {
    const key = node.id ?? 'name:' + node.name;
    const res = resources.get(key);
    return {
      ...node,
      key,
      currentName: res?.name ?? settings.names?.[node.id] ?? node.name,
      reason: res?.reason ?? (!node.eligibility.accepted ? 'UPSTREAM_REJECTED' : null),
      globalAllowed: Boolean(res?.globalAllowed),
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
    const resolved = evaluated.groups.find(group => group.group === edit.name);
    const emptyFallback = resolved?.emptyFallback;
    const frontEmptyFallback = Boolean(resolved?.frontEmptyFallback);
    const outputMembers = resolved?.finalNames ?? templateMembers;
    const members = resolved
      ? (emptyFallback ? resolved.finalNames.filter(name => name !== emptyFallback) : resolved.finalNames)
      : templateMembers;
    const resolvedIcon = edit.icon !== undefined
      ? (typeof edit.icon === 'string' && edit.icon.trim() ? edit.icon.trim() : undefined)
      : (typeof base?.icon === 'string' && base.icon.trim() ? base.icon.trim() : undefined);
    const templateIcon = typeof base?.icon === 'string' && base.icon.trim() ? base.icon.trim() : '';
    const iconOverride = edit.icon !== undefined;
    const { icon: _ignoredIcon, ...baseAndEdit } = { ...base, ...edit };
    return { ...baseAndEdit, ...(resolvedIcon ? { icon: resolvedIcon } : {}), templateIcon, iconOverride, key: 'group:' + edit.name, kind: 'group', role: settings.groupRoles?.includes(edit.name) ? 'front' : 'normal',
      fixed: resolved?.fixedReferences ?? templateMembers, members, outputMembers, emptyFallback, frontEmptyFallback,
      resolved: !!resolved, automatic: resolved?.autoIds ?? [], included: resolved?.includedIds ?? [], finalIds: resolved?.finalIds ?? [],
      dynamic: dynamicFields.some(key => Object.hasOwn(base ?? {}, key)),
      setting: Object.hasOwn(policy.groups ?? {}, edit.name) ? policy.groups[edit.name] : undefined,
      membership: Object.hasOwn(settings.memberships ?? {}, edit.name) ? settings.memberships[edit.name] : undefined };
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
  return { nodes, observations: evaluated.observations ?? [], groups, lines, pausedLines: evaluated.pausedLines ?? [], namingPreviewChanged: live.namingPreviewChanged };
}
