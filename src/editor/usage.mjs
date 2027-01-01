import { collectTemplateRules } from '../references.mjs';
import { builtinMemberRestriction, builtinNames } from '../outbounds.mjs';
import { adjustMember } from './actions.mjs';
import { evaluate } from './project.mjs';
import { isGroupMember, resourceName } from './changes.mjs';

export const pauseReasonLabels = {
  LANDING_MISSING: '落地节点未出现',
  LANDING_FILTERED: '落地节点已被全局筛选排除',
  LANDING_REJECTED: '落地节点已被来源排除',
  FRONT_MISSING: '固定前置节点未出现',
  FRONT_FILTERED: '固定前置已被全局筛选排除',
  FRONT_REJECTED: '固定前置已被来源排除',
};

export const isAssignablePausedLine = item =>
  Boolean(item?.kind === 'line' && item.paused && !item.legacy &&
    (item.pauseReason === 'LANDING_FILTERED' || item.pauseReason === 'FRONT_FILTERED'));

const healthCheckTypes = new Set(['url-test', 'fallback', 'load-balance', 'smart']);
const diagKey = item => JSON.stringify([item.code, item.path ?? '', item.detail ?? '', item.severity ?? 'error']);

export function newBlockingErrors(beforeData, afterResult) {
  const existing = new Set((beforeData?.diagnostics ?? []).filter(d => d.severity === 'error').map(diagKey));
  return (afterResult?.diagnostics ?? []).filter(d => d.severity === 'error' && !existing.has(diagKey(d)));
}

const nonProxyProtocols = new Set(['direct', 'reject', 'dns', 'rematch']);
const verifiedGroupTypes = new Set(['select', 'url-test', 'fallback', 'load-balance', 'smart']);

function errorReasonForAssign(errors) {
  const byCode = code => errors.find(item => item.code === code);
  const roleFront = byCode('E_ROLE_FRONT_MEMBER');
  if (roleFront) return roleFront.detail ? `前置专用组不能加入「${roleFront.detail}」` : '违反策略组或节点出站用途限制';
  const roleGroup = byCode('E_ROLE_GROUP_MEMBER');
  if (roleGroup) return roleGroup.detail ? `普通出口不能引用仅供前置的「${roleGroup.detail}」` : '违反策略组或节点出站用途限制';
  const unverified = byCode('E_UNVERIFIED_ENTRY');
  if (unverified) {
    const target = unverified.detail;
    if (target && builtinNames.has(target)) return `前置路径不能包含内置出站「${target}」`;
    return target ? `前置路径含不可核实或空成员「${target}」` : '前置链路或依赖存在未满足约束';
  }
  const chainTarget = byCode('E_CHAIN_TARGET');
  if (chainTarget) return chainTarget.detail ? `前置目标「${chainTarget.detail}」不可用` : '前置链路或依赖存在未满足约束';
  if (byCode('E_MANAGED_GROUP_TYPE_OR_DYNAMIC')) return '原生动态组（只读），无法手动分配';
  return '加入此组会引入新的配置阻断错误';
}

export function declaredLineGroupNames(project, lineId) {
  const names = new Set();
  for (const [groupName, setting] of Object.entries(project?.policy?.groups ?? {})) {
    const list = setting?.include ?? setting?.members ?? [];
    if (Array.isArray(list) && list.includes(lineId)) names.add(groupName);
  }
  return names;
}

export function lineDirectGroups(project, data, line) {
  if (!line) return [];
  const declared = declaredLineGroupNames(project, line.id);
  const paused = Boolean(line.paused || !line.active);
  return (data?.groups ?? [])
    .filter(group => declared.has(group.name) || (!paused && isGroupMember(group, line)))
    .map(group => ({
      group,
      declared: declared.has(group.name),
      effective: !paused && isGroupMember(group, line),
      paused,
    }));
}

export function pausedMembersInGroup(project, data, group) {
  if (!group) return [];
  const setting = project?.policy?.groups?.[group.name];
  const ids = setting?.include ?? setting?.members ?? [];
  if (!Array.isArray(ids) || !ids.length) return [];
  const byId = new Map((data?.lines ?? []).map(line => [line.id, line]));
  const items = [];
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) continue;
    const line = byId.get(id);
    if (line && (line.paused || !line.active)) {
      seen.add(id);
      items.push(line);
    }
  }
  return items;
}

export function groupUsage(project, data, groupName) {
  const { entries, unverifiable } = collectTemplateRules(project?.template);
  const rules = entries.filter(entry => entry.target === groupName);
  const parentGroups = (data?.groups ?? []).filter(group =>
    group.name !== groupName && ((group.fixed ?? []).includes(groupName) || group.members.includes(groupName)));
  const frontLines = (data?.lines ?? [])
    .filter(line => line.target?.kind === 'group' && line.target.name === groupName)
    .map(line => ({
      line,
      groups: lineDirectGroups(project, data, line).map(item => item.group.name),
    }));
  return {
    rules,
    parentGroups,
    frontLines,
    unverifiable,
    total: rules.length + parentGroups.length + frontLines.length,
  };
}

export function nodeUsage(project, data, node) {
  if (!node) return { directGroups: [], landingLines: [], frontLines: [] };
  const directGroups = (data?.groups ?? []).filter(group => isGroupMember(group, node));
  const landingLines = node.id ? (data?.lines ?? []).filter(line => line.nodeId === node.id) : [];
  const frontLines = node.id
    ? (data?.lines ?? []).filter(line => line.target?.kind === 'node' && line.target.id === node.id)
    : [];
  return { directGroups, landingLines, frontLines };
}

export function templateRuleSnapshot(template, ruleId) {
  if (!ruleId || !template) return null;
  const { entries } = collectTemplateRules(template);
  const entry = entries.find(item => item.id === ruleId);
  if (!entry) return null;
  const branchCount = entries.filter(item => item.section === entry.section && (item.branch ?? null) === (entry.branch ?? null)).length;
  return {
    id: entry.id,
    section: entry.section,
    branch: entry.branch ?? null,
    text: entry.text,
    branchCount,
  };
}

export function resolveTemplateRuleSnapshot(template, snapshot) {
  if (!snapshot?.id || !template) return '';
  const { entries } = collectTemplateRules(template);
  const entry = entries.find(item => item.id === snapshot.id);
  if (!entry) return '';
  const branchCount = entries.filter(item => item.section === entry.section && (item.branch ?? null) === (entry.branch ?? null)).length;
  if (entry.section !== snapshot.section ||
      (entry.branch ?? null) !== (snapshot.branch ?? null) ||
      entry.text !== snapshot.text ||
      (snapshot.branchCount !== undefined && branchCount !== snapshot.branchCount)) {
    return '';
  }
  return entry.id;
}

export function lineFrontGroup(data, line) {
  if (line?.target?.kind !== 'group') return null;
  return (data?.groups ?? []).find(group => group.name === line.target.name) ?? null;
}

// Use the exact final edges checked by Core (including physical dialers, declared paused lines, and native fallbacks).
// A new edge owner -> member closes a cycle iff member already reaches owner.
export function findCyclePath(graph, owner, member, vertexLabels = null) {
  const label = v => vertexLabels?.get(v) ?? v;
  if (!graph?.has(member)) return null;
  if (member === owner) return [label(owner), label(owner)];
  const parent = new Map([[member, null]]);
  const queue = [member];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    for (const next of graph.get(current) ?? []) {
      if (next === owner) {
        const chain = [label(owner)];
        let step = current;
        while (step !== null) {
          chain.push(label(step));
          step = parent.get(step) ?? null;
        }
        chain.push(label(owner));
        chain.reverse();
        return chain;
      }
      if (!parent.has(next) && graph.has(next)) {
        parent.set(next, current);
        queue.push(next);
      }
    }
  }
  return null;
}

function isProtectedPathGroup(data, group) {
  if (!group) return false;
  if (group.protectedPath) return true;
  const starts = [
    ...(data?.dialers ?? []).map(([, target]) => target),
    ...(data?.lines ?? []).filter(l => !l.legacy && l.target?.kind === 'group').map(l => l.target.name),
    ...(data?.groups ?? []).filter(g => g.setting?.critical).map(g => g.name),
  ];
  if (!starts.length) return false;
  const graph = data?.declaredDependencies ?? data?.dependencies;
  const seen = new Set();
  const pending = [...starts];
  while (pending.length) {
    const name = pending.pop();
    if (name === group.name) return true;
    if (seen.has(name)) continue;
    seen.add(name);
    for (const next of graph?.get(name) ?? []) pending.push(next);
  }
  return false;
}

function isCriticalPathGroup(data, group) {
  if (!group) return false;
  if (group.setting?.critical) return true;
  const starts = (data?.groups ?? []).filter(g => g.setting?.critical).map(g => g.name);
  if (!starts.length) return false;
  const seen = new Set();
  const pending = [...starts];
  while (pending.length) {
    const name = pending.pop();
    if (name === group.name) return true;
    if (seen.has(name)) continue;
    seen.add(name);
    for (const next of data?.dependencies?.get(name) ?? []) pending.push(next);
  }
  return false;
}

// Mirror Core inspectGraph chainTarget rules for any member placed under a protected path group.
export function findProtectedPathIssue(data, item, { allowDerivedReject = true } = {}) {
  if (!data || !item) return '';
  const startName = resourceName(item);
  if (!startName) return '';
  const groupsByName = new Map((data.groups ?? []).map(g => [g.name, g]));
  const nodesByName = new Map();
  for (const node of data.nodes ?? []) {
    if (!node.reason) nodesByName.set(resourceName(node), node);
  }
  for (const line of data.lines ?? []) {
    if (line.active && !line.paused) nodesByName.set(resourceName(line), line);
  }
  const seen = new Set();
  const queue = item.kind === 'line' && item.paused
    ? (item.target?.kind === 'group' ? [{ name: item.target.name, path: [startName, item.target.name] }] : [])
    : [{ name: startName, path: [startName] }];
  for (let i = 0; i < queue.length; i++) {
    const { name, path } = queue[i];
    if (builtinNames.has(name)) {
      const prevGroup = path.length >= 2 ? groupsByName.get(path[path.length - 2]) : null;
      if (prevGroup?.emptyFallback === name) {
        return `该组用于受保护路径，不能包含空组兜底「${name}」（路径：${path.join(' → ')}）`;
      }
      return `该组用于前置路径，不能包含内置出站「${name}」（路径：${path.join(' → ')}）`;
    }
    if (seen.has(name)) continue;
    seen.add(name);
    const group = groupsByName.get(name);
    if (group) {
      if (group.dynamic) {
        return `该组用于前置路径，不能包含动态策略组「${name}」（路径：${path.join(' → ')}）`;
      }
      if (group.type && !verifiedGroupTypes.has(group.type)) {
        return `该组用于前置路径，不能包含未核实组类型「${name}」（路径：${path.join(' → ')}）`;
      }
      const edges = data.dependencies?.get(name) ?? group.outputMembers ?? group.members ?? [];
      if (allowDerivedReject && group.emptyFallback === 'REJECT' &&
          (group.members?.length ?? 0) === 0 &&
          edges.length === 1 && edges[0] === 'REJECT') {
        continue;
      }
      if (!edges.length) {
        return `该组用于前置路径，不能包含空策略组「${name}」（路径：${path.join(' → ')}）`;
      }
      for (const next of edges) queue.push({ name: next, path: [...path, next] });
      continue;
    }
    const node = nodesByName.get(name);
    if (node) {
      if (nonProxyProtocols.has(node.protocol)) {
        return `该组用于前置路径，不能包含非代理节点「${name}」（路径：${path.join(' → ')}）`;
      }
      for (const next of data.dependencies?.get(name) ?? []) queue.push({ name: next, path: [...path, next] });
      continue;
    }
    if (name !== startName && !data.dependencies?.has(name)) {
      return `该组用于前置路径，不能包含不可核实成员「${name}」（路径：${path.join(' → ')}）`;
    }
  }
  return '';
}

export const memberIdentityLimit = resource => resource?.kind === 'node' && !resource.id ? '无稳定身份，无法手动分配或排除' : '';

export function memberRestriction(data, group, item, manual = true) {
  if (!group || !item) return '策略组或资源已不存在';
  if (group.dynamic) return '原生动态组（只读），无法手动分配';
  if (item.kind === 'builtin') return builtinMemberRestriction(group, item.name);
  if (item.kind === 'line') {
    if (item.paused && !isAssignablePausedLine(item)) {
      return `线路已暂停（${pauseReasonLabels[item.pauseReason] ?? '依赖未生效'}），保留原分配`;
    }
    if (!item.active && !item.paused) return '线路当前未生效';
    if (!item.legacy && group.role === 'front') return '前置专用组不能加入落地链式线路';
  }
  if (item.reason === 'AUTO_EXCLUDED') return '已自动排除';
  if (item.reason) return item.reason === 'GLOBAL_FILTER' ? '未通过全局节点筛选' : '上游拒绝';
  if (manual && memberIdentityLimit(item)) return memberIdentityLimit(item);
  if (item.key === group.key) return '不能引用自身';
  if (item.role === 'blocked') return '节点与来源的用途冲突';
  if (item.role === 'landing') return '仅用作落地';
  if (item.role === 'front' && group.role !== 'front') return '仅供前置使用';
  if (group.role === 'front' && item.kind === 'group' && item.role !== 'front') return '需要前置专用组';
  const cycleGraph = data.declaredDependencies ?? data.dependencies;
  const memberVertex = item.kind === 'line' && item.paused ? 'line:' + item.id : resourceName(item);
  const cyclePath = manual ? findCyclePath(cycleGraph, group.name, memberVertex, data.vertexLabels) : null;
  if (cyclePath) return `加入此组会造成依赖循环（${cyclePath.join(' → ')}）`;
  if (isProtectedPathGroup(data, group)) {
    const pathIssue = findProtectedPathIssue(data, item, { allowDerivedReject: !isCriticalPathGroup(data, group) });
    if (pathIssue) return pathIssue;
  }
  return '';
}

export function lineGroupEligibility(project, data, line, group) {
  return memberRestriction(data, group, line);
}

export function assignmentError(before, after) {
  if (after.ok) return '';
  // Removing an old cycle can reveal another one. Compare the new edges, not the
  // first reported path, so separate repairs and combined additions both work.
  if (after.diagnostics.some(item => item.code === 'E_DEPENDENCY_CYCLE')) {
    for (const [owner, members] of after.dependencies) {
      const previous = new Set(before.dependencies?.get(owner));
      for (const member of members) {
        const cyclePath = !previous.has(member) ? findCyclePath(after.dependencies, owner, member) : null;
        if (cyclePath) {
          return `「${owner}」加入「${member}」会造成依赖循环（${cyclePath.join(' → ')}）`;
        }
      }
    }
  }
  const added = newBlockingErrors(before, after).filter(item => item.code !== 'E_DEPENDENCY_CYCLE');
  return added.length ? errorReasonForAssign(added) : '';
}

export function diagnosePickerBatch(project, data, owner, picked) {
  const items = (picked ?? []).filter(Boolean);
  if (!owner || !items.length) return { ok: false, validKeys: [], failed: [], error: '未选择有效成员。' };

  const failed = [];
  let candidates = [];
  for (const resource of items) {
    const reason = isGroupMember(owner, resource) ? '已在本组' : memberRestriction(data, owner, resource);
    if (reason) failed.push({ resource, reason });
    else candidates.push(resource);
  }

  const applyAll = list => list.reduce((state, resource) => adjustMember(state, owner, resource, 'add'), project);
  if (!failed.length) {
    const next = applyAll(candidates);
    const conflict = assignmentError(data, evaluate(next));
    if (!conflict) return { ok: true, next, validKeys: candidates.map(r => r.key), failed: [], error: '' };
    const stillValid = [];
    for (const resource of candidates) {
      const itemConflict = assignmentError(data, evaluate(adjustMember(project, owner, resource, 'add')));
      if (itemConflict) failed.push({ resource, reason: itemConflict });
      else stillValid.push(resource);
    }
    candidates = stillValid;
    if (!failed.length) {
      return {
        ok: false,
        validKeys: [],
        failed: [],
        error: `${conflict}，整批未写入。请重新选择。`,
      };
    }
  } else if (candidates.length) {
    // Also verify remaining candidates individually if their combined batch would fail.
    const restConflict = assignmentError(data, evaluate(applyAll(candidates)));
    if (restConflict) {
      const stillValid = [];
      for (const resource of candidates) {
        const itemConflict = assignmentError(data, evaluate(adjustMember(project, owner, resource, 'add')));
        if (itemConflict) failed.push({ resource, reason: itemConflict });
        else stillValid.push(resource);
      }
      candidates = stillValid;
    }
  }

  const validKeys = candidates.map(r => r.key);
  const summary = failed.slice(0, 3)
    .map(({ resource, reason }) => `「${resourceName(resource)}」：${reason}`)
    .join('；') + (failed.length > 3 ? ` 等共 ${failed.length} 项` : '');
  const suffix = validKeys.length
    ? `整批未写入，已自动取消冲突项勾选，可直接再次点击加入其余 ${validKeys.length} 项。`
    : '整批未写入，请重新选择。';
  return { ok: false, validKeys, failed, error: `${summary}。${suffix}` };
}

export function planLineGroupAssignment(project, data, lineId, selectedGroupNames) {
  const line = (data?.lines ?? []).find(item => item.id === lineId);
  if (!line) return { ok: false, error: '该链式线路已不存在，未写入任何变更。' };
  if ((line.paused && !isAssignablePausedLine(line)) || (!line.active && !line.paused)) {
    return {
      ok: false,
      error: `该链式线路当前已暂停（${pauseReasonLabels[line.pauseReason] ?? '依赖未生效'}），保留原分配，未写入任何变更。`,
    };
  }
  const groupsByName = new Map((data?.groups ?? []).map(group => [group.name, group]));
  const before = declaredLineGroupNames(project, line.id);
  const after = new Set(selectedGroupNames ?? []);

  const addedGroups = [];
  const removedGroups = [];
  for (const name of after) {
    if (before.has(name)) continue;
    const group = groupsByName.get(name);
    if (!group) return { ok: false, error: `目标策略组「${name}」已变更或不存在，请重新确认。` };
    const reason = lineGroupEligibility(project, data, line, group);
    if (reason) return { ok: false, error: `无法加入「${name}」：${reason}。` };
    addedGroups.push(group);
  }
  for (const name of before) {
    if (after.has(name)) continue;
    const group = groupsByName.get(name);
    if (!group) return { ok: false, error: `目标策略组「${name}」已变更或不存在，请重新确认。` };
    if (group.dynamic) return { ok: false, error: `无法移出「${name}」：原生动态组为只读。` };
    removedGroups.push(group);
  }

  const changed = addedGroups.length > 0 || removedGroups.length > 0;
  let next = project;
  for (const group of addedGroups) next = adjustMember(next, group, line, 'add');
  for (const group of removedGroups) next = adjustMember(next, group, line, 'restore');

  const evaluated = changed && next.template ? evaluate(next) : null;
  const conflict = evaluated && assignmentError(data, evaluated);
  if (conflict) return { ok: false, error: `核对最新依赖时发现冲突（${conflict}），整批未写入。` };

  const resolvedAfter = new Map((evaluated?.groups ?? []).map(item => [item.group, item]));
  const emptiedGroups = removedGroups
    .filter(group => {
      const afterGroup = resolvedAfter.get(group.name);
      if (afterGroup) {
        const activeAfter = afterGroup.emptyFallback
          ? afterGroup.finalNames.filter(name => name !== afterGroup.emptyFallback)
          : afterGroup.finalNames;
        return group.members.length > 0 && activeAfter.length === 0;
      }
      return group.members.length === 1 && isGroupMember(group, line);
    })
    .map(group => ({
      name: group.name,
      emptyFallback: resolvedAfter.get(group.name)?.emptyFallback ?? null,
    }));

  const healthCheckGroups = addedGroups
    .filter(group => healthCheckTypes.has(group.type))
    .map(group => group.name);

  const frontGroup = lineFrontGroup(data, line);
  const frontEmptyRejected = Boolean(frontGroup?.frontEmptyFallback);

  return {
    ok: true,
    changed,
    next,
    line,
    addedGroups: addedGroups.map(group => group.name),
    removedGroups: removedGroups.map(group => group.name),
    emptiedGroups,
    healthCheckGroups,
    frontEmptyRejected,
    totalSelected: after.size,
  };
}
