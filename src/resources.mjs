import { referencedPhysicalIds } from './resource-refs.mjs';
import { digestIdentity } from './identity.mjs';
import { describePaths } from './quality-path.mjs';
import { resourceRole } from './workbench.mjs';

export const connectionMode = 'connection-v1';
export const effectiveNodeId = node => node.nativePathId ?? node.connectionId ?? node.id;
export const sourceIdsOf = node => node.sourceIds ?? (node.sourceId ? [node.sourceId] : []);

export async function withNativePaths(nodes) {
  if (!nodes.some(node => node.nativePathId || node.dialer)) return nodes;
  const paths = await Promise.all(describePaths(nodes.map(node => ({ name: node.name, 'dialer-proxy': node.dialer })),
    nodes.map(node => node.id)));
  return nodes.map(({ nativePathId, ...node }, index) => paths[index]?.kind === 'chain'
    ? { ...node, nativePathId: 'n1-' + paths[index].id } : node);
}

export async function sourceResourceId(connectionId, sourceId) {
  if (!connectionId || typeof sourceId !== 'string' || !sourceId.trim()) return undefined;
  return 'n1-' + await digestIdentity(['source-resource-v1', sourceId, connectionId]);
}

function scopedRows(nodes, policy, report) {
  const references = referencedPhysicalIds(policy);
  const rows = [];
  const byIdentity = new Map();
  for (const node of nodes) {
    if (!node || typeof node.name !== 'string') {
      rows.push(node);
      continue;
    }
    if (node.id && node.sourceId && !node.resourceId) report('E_RESOURCE_SCOPE_MISSING', 'snapshot.nodes');
    const id = node.resourceId ?? (node.sourceId ? null : node.id);
    const family = id ? byIdentity.get(id) ?? [] : [];
    const signature = JSON.stringify([node.name, node.dialer, node.eligibility, node.attributes, node.detection]);
    // Only equivalent observations of the same connection in a known source can collapse.
    if (node.resourceId && family.some(item => item.signature === signature)) continue;
    const row = { ...node, id, connectionId: node.id, inputName: node.name };
    family.push({ row, signature });
    if (id) byIdentity.set(id, family);
    rows.push(row);
  }
  for (const [id, family] of byIdentity) {
    if (family.length < 2) continue;
    if (references.has(id)) report('E_RESOURCE_BINDING_AMBIGUOUS', 'snapshot.nodes', id);
    const rejected = family.some(({ row }) => !row.eligibility?.accepted);
    for (const { row } of family) {
      row.id = null;
      if (rejected && row.eligibility?.accepted) row.eligibility = { ...row.eligibility, accepted: false };
    }
    report('W_RESOURCE_READ_ONLY', 'snapshot.nodes', undefined, 'warning');
  }
  return rows;
}

function disambiguateNames(rows, report) {
  const byName = new Map();
  for (const row of rows) {
    if (typeof row?.name !== 'string') continue;
    const key = row.name.normalize('NFC');
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(row);
  }
  const occupied = new Set(byName.keys());
  for (const siblings of byName.values()) {
    if (siblings.length < 2) continue;
    const counts = new Map();
    for (const node of siblings) {
      const key = node.resourceId ?? node.id ?? node.sourceId ?? '';
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if ([...counts.values()].some(count => count > 1)) {
      report('E_RESOURCE_NAME_AMBIGUOUS', 'snapshot.nodes', siblings[0].name);
      continue;
    }
    for (const node of siblings) {
      const key = node.resourceId ?? node.id ?? node.sourceId ?? '';
      const suffix = String(key).replace(/[^\p{L}\p{N}_.-]/gu, ' ').replace(/^n1-/, '').slice(0, 16) || '来源未知';
      const name = Array.from(node.name).slice(0, 230).join('') + ' · ' + suffix;
      if (occupied.has(name.normalize('NFC'))) {
        report('E_RESOURCE_NAME_AMBIGUOUS', 'snapshot.nodes', node.name);
        continue;
      }
      occupied.add(name.normalize('NFC'));
      node.name = name;
    }
    report('W_RESOURCE_DISPLAY_NAMES', 'snapshot.nodes', siblings[0].inputName, 'warning');
  }
  return rows;
}

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const byOrigin = (a, b) => compare(a.sourceId ?? '\uffff', b.sourceId ?? '\uffff') || compare(a.name, b.name);
const distinct = list => [...new Set(list)];

function sameSourceEquivalent(family) {
  if (family.length < 2) return false;
  const source = family[0]?.sourceId;
  if (typeof source !== 'string' || !source.trim()) return false;
  const route = family[0].nativePathId ?? family[0].dialer ?? '';
  const meta = JSON.stringify([family[0].detection ?? null, family[0].attributes ?? {}]);
  return family.every(row =>
    row.sourceId === source &&
    row.eligibility?.accepted === true &&
    (row.nativePathId ?? row.dialer ?? '') === route &&
    JSON.stringify([row.detection ?? null, row.attributes ?? {}]) === meta);
}

function collapseSameSource(family, globalRule, customName, isAllowed = false, frontRule, workbench) {
  const hasCustom = typeof customName === 'string';
  const ordered = family.slice().sort(byOrigin);
  const role = workbench ? resourceRole(family[0], workbench) : 'normal';
  const activeRule = role === 'front' ? frontRule : globalRule;
  const effectiveRule = isAllowed ? undefined : activeRule;
  const matches = row => effectiveRule({ ...row, ...(hasCustom ? { name: customName } : {}), sourceIds: [row.sourceId] });
  const surviving = effectiveRule ? ordered.filter(matches) : ordered;
  const filteredNames = distinct(ordered.filter(row => effectiveRule && !matches(row)).map(row => row.name));
  const observedNames = distinct(ordered.map(row => row.name));
  if (surviving.length) {
    const [example] = surviving;
    return {
      ...example,
      inputNames: distinct(surviving.map(row => row.name)),
      observedNames,
      filteredNames,
      sourceIds: [example.sourceId],
      observedSources: [example.sourceId],
      count: family.length,
      survivingCount: surviving.length,
      preFiltered: Boolean(effectiveRule),
    };
  }
  const [example] = ordered;
  return {
    ...example,
    inputNames: [],
    observedNames,
    filteredNames,
    sourceIds: [example.sourceId],
    observedSources: [example.sourceId],
    count: family.length,
    survivingCount: 0,
    preFiltered: true,
    preFilterReason: 'GLOBAL_FILTER',
  };
}

function collapse(rows, report, globalRule, customName, isAllowed = false, frontRule, workbench) {
  const [first] = rows;
  const hasCustom = typeof customName === 'string';
  const rejectedSources = new Set(rows.filter(row => !row.eligibility?.accepted).map(row => row.sourceId));
  const admittedAll = rows.filter(row => row.eligibility?.accepted && !rejectedSources.has(row.sourceId));
  const exempt = rows.some(row => row.detection?.status === 'exempt');
  const detected = admittedAll.some(row => row.detection?.status === 'ok');
  const observedSources = distinct(rows.flatMap(sourceIdsOf)).sort(compare);
  const observedNames = distinct(rows.slice().sort(byOrigin).map(row => row.name));
  const blockedNames = distinct(rows.filter(row => !row.eligibility?.accepted || rejectedSources.has(row.sourceId)).map(row => row.name));
  const sourceIds = distinct(admittedAll.flatMap(sourceIdsOf)).sort(compare);
  const sourceUnknown = admittedAll.some(row => !row.sourceId);

  // Evaluate globalRule against EVERY admitted record using the connection's complete admitted provenance
  // (sourceIds + sourceUnknown). When the user explicitly renamed this stable ID (workbench.names[id]),
  // evaluate against that current effective name (never "raw OR custom"); otherwise evaluate per raw name.
  // A notice must never replace a real alias of the same physical connection.
  const ordinary = admittedAll.filter(row => !row.autoReason);
  const candidates = ordinary.length ? ordinary : admittedAll;
  const orderedAdmitted = candidates.slice().sort(byOrigin);
  const identity = effectiveNodeId(first);
  const role = workbench ? resourceRole({ id: identity, observedSources }, workbench) : 'normal';
  const activeRule = role === 'front' ? frontRule : globalRule;
  const effectiveRule = isAllowed ? undefined : activeRule;
  const surviving = [];
  const filteredNames = [];
  if (effectiveRule && orderedAdmitted.length) {
    for (const row of orderedAdmitted) {
      const evalName = hasCustom ? customName : row.name;
      if (effectiveRule({ ...row, name: evalName, sourceIds, sourceUnknown })) surviving.push(row);
      else filteredNames.push(row.name);
    }
  } else {
    surviving.push(...orderedAdmitted);
  }

  const kept = surviving.length ? surviving : (orderedAdmitted.length ? orderedAdmitted : rows);
  const [example] = kept.slice().sort(byOrigin);
  const accepted = admittedAll.length !== 0;
  if (accepted && exempt && detected) report('E_RESOURCE_MEASUREMENT_CONFLICT', 'snapshot.nodes', example.name);
  const inputNames = distinct(kept.slice().sort(byOrigin).map(row => row.name));
  const declaredFields = ['declaredCountry', 'regionOrigin', 'regionCode', 'lineType', 'routes', 'multiplier'];
  const attributes = Object.fromEntries(Object.entries(example.attributes ?? {}).filter(([field, value]) =>
    (!exempt || declaredFields.includes(field)) &&
    candidates.every(row => JSON.stringify(row.attributes?.[field]) === JSON.stringify(value))));
  if (!exempt) {
    const flags = distinct(candidates.flatMap(row => row.attributes?.riskFlags ?? []));
    if (flags.length) attributes.riskFlags = flags;
  }
  const preFilterReason = accepted && Boolean(effectiveRule) && surviving.length === 0 ? 'GLOBAL_FILTER' : undefined;
  // When real nodes share a physical connection with auto-excluded subscription notices, keep
  // providerNames strictly to real nodes so notice text never pollutes the real node's "机场原名".
  const providerNames = distinct(candidates.map(row => row.providerName).filter(Boolean));
  const sharedNoticeNames = ordinary.length
    ? distinct(rows.filter(row => row.autoReason === 'notice').map(row => row.providerName || row.name).filter(Boolean))
    : [];
  return { ...example, ...(providerNames.length ? { providerNames } : {}),
    ...(sharedNoticeNames.length ? { sharedNoticeNames } : {}),
    autoReason: admittedAll.every(row => row.autoReason) ? example.autoReason : undefined,
    id: effectiveNodeId(first), resourceId: undefined, inputNames, observedNames, blockedNames,
    ...(filteredNames.length ? { filteredNames: distinct(filteredNames) } : {}),
    sourceIds, observedSources, sourceUnknown, count: rows.length,
    ...(activeRule ? { survivingCount: surviving.length } : {}),
    ...(preFilterReason ? { preFilterReason } : {}),
    attributes: accepted ? attributes : {}, ...(exempt ? { detection: { status: 'exempt' } } : {}),
    eligibility: { accepted } };
}

function connectionRows(nodes, report, globalRule, customNames, globalAllow, frontRule, workbench) {
  const families = new Map();
  const routes = new Map();
  for (const node of nodes) {
    if (!node?.id || !node.name) continue;
    const identity = effectiveNodeId(node);
    if (!families.has(identity)) families.set(identity, []);
    families.get(identity).push(node);
    if (!routes.has(node.id)) routes.set(node.id, new Set());
    routes.get(node.id).add(node.nativePathId ?? node.dialer ?? '');
  }
  const pending = new Set(families.keys());
  const output = [];
  for (const node of nodes) {
    if (!node?.id || !node.name) {
      output.push(node?.name ? { ...node } : node);
      continue;
    }
    const identity = effectiveNodeId(node);
    if (!pending.delete(identity)) continue;
    const family = families.get(identity);
    if (routes.get(node.id).size > 1 && family.some(row => row.dialer && !row.nativePathId && row.eligibility?.accepted)) {
      report('E_RESOURCE_PATH_CONFLICT', 'snapshot.nodes', family.slice().sort(byOrigin)[0].name);
    }
    const customName = typeof customNames?.[identity] === 'string' ? customNames[identity] : undefined;
    output.push(collapse(family, report, globalRule, customName, Boolean(globalAllow?.has(identity)), frontRule, workbench));
  }
  return output;
}

function legacyRows(nodes, report, globalRule, customNames, globalAllow, frontRule, workbench) {
  const families = new Map();
  for (const node of nodes) {
    if (!node?.id || typeof node.name !== 'string') continue;
    if (!families.has(node.id)) families.set(node.id, []);
    families.get(node.id).push(node);
  }
  if (![...families.values()].some(family => family.length > 1)) return nodes;
  const pending = new Set(families.keys());
  const output = [];
  for (const node of nodes) {
    if (!node?.id || typeof node.name !== 'string') {
      output.push(node);
      continue;
    }
    if (!pending.delete(node.id)) continue;
    const family = families.get(node.id);
    if (family.length === 1) {
      output.push(node);
      continue;
    }
    if (sameSourceEquivalent(family)) {
      const customName = typeof customNames?.[node.id] === 'string' ? customNames[node.id] : undefined;
      output.push(collapseSameSource(family, globalRule, customName, Boolean(globalAllow?.has(node.id)), frontRule, workbench));
      continue;
    }
    // Cannot prove same-source equivalence: emit ONE consolidated diagnostic listing involved raw names,
    // and propagate same-source upstream rejection so filtering cannot resurrect rejected connections.
    const ordered = family.slice().sort(byOrigin);
    const rejectedSources = new Set(ordered.filter(row => !row.eligibility?.accepted).map(row => row.sourceId));
    const names = distinct(ordered.map(row => row.name));
    report('E_AMBIGUOUS_ID', 'snapshot.nodes', node.id, 'error', {
      entities: ordered.map(row => ({ kind: 'node', name: row.name, key: node.id })),
      observedNames: names,
    });
    const rep = ordered[0];
    const accepted = rep.eligibility?.accepted === true && !rejectedSources.has(rep.sourceId) &&
      ordered.every(row => row.eligibility?.accepted !== false || row.sourceId !== rep.sourceId);
    output.push({
      ...rep,
      observedNames: names,
      observedSources: distinct(ordered.flatMap(sourceIdsOf)).sort(compare),
      count: family.length,
      eligibility: { ...rep.eligibility, accepted },
    });
  }
  return output;
}

export function evaluateObservations(rawNodes, resources, policy, globalRule, ...rest) {
  const frontRule = rest.length ? rest[0] : globalRule;
  const mode = policy?.workbench?.resourceIdentity;
  const customNames = policy?.workbench?.names;
  const restored = new Set(policy?.workbench?.restored);
  const globalAllow = new Set(policy?.workbench?.globalAllow);
  const byId = new Map();
  for (const item of resources ?? []) {
    if (item.id) byId.set(item.id, item);
  }
  const rejectedBySourceId = new Map();
  const admittedByEffectiveId = new Map();
  for (const node of rawNodes ?? []) {
    if (!node?.id) continue;
    const key = `${node.sourceId ?? ''}\0${effectiveNodeId(node)}`;
    if (node.eligibility?.accepted === false) rejectedBySourceId.set(key, true);
  }
  if (mode === connectionMode) {
    for (const node of rawNodes ?? []) {
      if (!node?.id) continue;
      const eff = effectiveNodeId(node);
      const sourceRejected = rejectedBySourceId.has(`${node.sourceId ?? ''}\0${eff}`);
      if (!node.eligibility?.accepted || sourceRejected) continue;
      let info = admittedByEffectiveId.get(eff);
      if (!info) {
        info = { sources: new Set(), sourceUnknown: false };
        admittedByEffectiveId.set(eff, info);
      }
      if (!node.sourceId) info.sourceUnknown = true;
      for (const s of sourceIdsOf(node)) info.sources.add(s);
    }
  }
  return (rawNodes ?? []).map((node, index) => {
    const effectiveId = mode === 'source-v1'
      ? (node?.resourceId ?? (node?.sourceId ? null : node?.id ?? null))
      : mode === connectionMode
        ? (node?.id ? effectiveNodeId(node) : null)
        : (node?.id ?? null);
    const rep = effectiveId ? byId.get(effectiveId) : undefined;
    const sourceRejected = node?.id ? rejectedBySourceId.has(`${node.sourceId ?? ''}\0${effectiveNodeId(node)}`) : false;
    const accepted = Boolean(node?.eligibility?.accepted) && !sourceRejected;
    const customName = effectiveId && typeof customNames?.[effectiveId] === 'string' ? customNames[effectiveId] : undefined;
    const evalName = customName ?? node?.name ?? '';
    const rawSourceIds = sourceIdsOf(node);
    const rawSourceUnknown = !node?.sourceId;
    let evalSourceIds = rawSourceIds;
    let evalSourceUnknown = rawSourceUnknown;
    if (mode === connectionMode && effectiveId) {
      if (rep && Array.isArray(rep.sourceIds)) {
        evalSourceIds = rep.sourceIds;
        evalSourceUnknown = Boolean(rep.sourceUnknown);
      } else {
        const info = admittedByEffectiveId.get(effectiveId);
        if (info) {
          evalSourceIds = [...info.sources].sort(compare);
          evalSourceUnknown = info.sourceUnknown;
        }
      }
    }
    let reason = !accepted ? 'UPSTREAM_REJECTED'
      : (rep?.reason === 'AUTO_EXCLUDED' || (node?.autoReason && !restored.has(effectiveId))) ? 'AUTO_EXCLUDED'
      : undefined;
    let connectionFiltered = false;
    let mergedSourceMatch = false;
    let customNameFiltered = false;
    let globalAllowed = false;
    let frontTransitKept = false;
    const obsRole = rep?.role ?? (policy?.workbench
      ? resourceRole(mode === connectionMode && effectiveId ? { id: effectiveId, observedSources: evalSourceIds } : (node ?? {}), policy.workbench)
      : 'normal');
    const activeRule = obsRole === 'front' ? frontRule : globalRule;
    const evalNode = { ...node, name: evalName, sourceIds: evalSourceIds, sourceUnknown: evalSourceUnknown };
    if (!reason && activeRule) {
      const passed = Boolean(activeRule(evalNode));
      const isAllowed = Boolean(effectiveId && globalAllow.has(effectiveId));
      const provenanceMerged = mode === connectionMode &&
        (evalSourceIds.length > rawSourceIds.length || evalSourceUnknown !== rawSourceUnknown);
      const passedSingleSource = provenanceMerged
        ? Boolean(activeRule({ ...node, name: evalName, sourceIds: rawSourceIds, sourceUnknown: rawSourceUnknown }))
        : passed;
      if (isAllowed) {
        if (!passed) globalAllowed = true;
      } else if (!passed) {
        reason = 'GLOBAL_FILTER';
        if (provenanceMerged && passedSingleSource) {
          connectionFiltered = true;
        } else if (customName !== undefined &&
            activeRule({ ...node, name: node?.name ?? '', sourceIds: evalSourceIds, sourceUnknown: evalSourceUnknown })) {
          customNameFiltered = true;
        }
      } else if (rep?.reason === 'GLOBAL_FILTER') {
        reason = 'GLOBAL_FILTER';
        connectionFiltered = true;
      } else if (provenanceMerged && evalSourceIds.length > 1 && !passedSingleSource) {
        mergedSourceMatch = true;
      }
    }
    if (!reason && !globalAllowed && obsRole === 'front' && globalRule && activeRule !== globalRule && !globalRule(evalNode)) {
      frontTransitKept = true;
    }
    return {
      index,
      id: node?.id ?? null,
      effectiveId,
      name: node?.name ?? '',
      currentName: rep?.name ?? evalName,
      ...(customName !== undefined ? { customName } : {}),
      sourceId: node?.sourceId ?? null,
      ...(mode === connectionMode && evalSourceIds.length > 1 ? { mergedSources: evalSourceIds } : {}),
      protocol: node?.protocol ?? '',
      accepted,
      reason,
      ...(globalAllowed ? { globalAllowed: true } : {}),
      ...(frontTransitKept ? { frontTransitKept: true } : {}),
      ...(connectionFiltered ? { connectionFiltered: true } : {}),
      ...(mergedSourceMatch ? { mergedSourceMatch: true } : {}),
      ...(customNameFiltered ? { customNameFiltered: true } : {}),
      role: obsRole,
      representativeName: rep?.name ?? rep?.originalName ?? evalName,
    };
  });
}

export function resourceInputs(nodes, policy, report = () => {}, globalRule = undefined, ...rest) {
  const frontRule = rest.length ? rest[0] : globalRule;
  const mode = policy?.workbench?.resourceIdentity;
  const customNames = policy?.workbench?.names;
  const globalAllow = policy?.workbench?.globalAllow?.length ? new Set(policy.workbench.globalAllow) : undefined;
  if (mode === 'source-v1') return disambiguateNames(scopedRows(nodes, policy, report), report);
  if (mode === connectionMode) return disambiguateNames(connectionRows(nodes, report, globalRule, customNames, globalAllow, frontRule, policy?.workbench), report);
  return legacyRows(nodes, report, globalRule, customNames, globalAllow, frontRule, policy?.workbench);
}
