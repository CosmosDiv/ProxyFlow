import { entityMark, esc } from './draw.mjs';

const differ = (left, right) => JSON.stringify(left) !== JSON.stringify(right);
export const resourceName = resource => resource?.currentName ?? resource?.name ?? '';
export const isEffectiveResource = resource => {
  if (!resource) return false;
  if (resource.kind === 'line') return Boolean(resource.active && !resource.paused);
  if (resource.kind === 'node') return !resource.reason && resource.role !== 'landing' && resource.role !== 'blocked';
  return true;
};
export const isGroupMember = (group, resource) => {
  if (!group || !resource || !isEffectiveResource(resource)) return false;
  const label = resourceName(resource);
  if (resource.kind === 'group' || resource.kind === 'builtin') return group.members.includes(label);
  if (resource.id && group.resolved) {
    if ((group.finalIds ?? []).includes(resource.id)) return true;
    return (group.fixed ?? []).includes(label) && group.members.includes(label);
  }
  return group.members.includes(label);
};
export const entity = (kind, name, key = name) => ({ kind, key, name });
export const referenceEntity = (view, name) => {
  const resource = view.activeByName?.get(name) ?? view.byName.get(name);
  return resource ? entity(resource.kind, resourceName(resource), resource.key) : entity('reference', name);
};

export function workspaceChanges(before, after, left, right) {
  const changes = [];
  const add = (action, subject, relation, related) => changes.push({ action, subject, relation, related });
  if (before.baseText !== after.baseText) add('change-template', entity('template', 'YAML 模板'));
  for (const name of new Set([...Object.keys(before.sources), ...Object.keys(after.sources)])) {
    if (before.sources[name] !== after.sources[name]) add(
      before.sources[name] === undefined ? 'add-source' : after.sources[name] === undefined ? 'remove-source' : 'change-source',
      entity('source', name));
  }
  if (differ(before.policy.workbench?.restored, after.policy.workbench?.restored)) add('change-filter', entity('settings', '自动排除'));
  if (differ(before.policy.workbench?.globalAllow, after.policy.workbench?.globalAllow)) add('change-filter', entity('settings', '全局筛选例外放行'));
  if (differ(before.policy.workbench?.globalRule, after.policy.workbench?.globalRule)) add('change-filter', entity('settings', '全局节点筛选'));
  if (differ(before.policy.workbench?.engine, after.policy.workbench?.engine)) add('change-engine', entity('settings', '命名与检测'));
  for (const group of right.groups) {
    const subject = entity('group', group.name, group.key);
    const old = left.byKey.get(group.key);
    if (!old) add('add-group', subject);
    else if (old.type !== group.type || old.role !== group.role || old.hidden !== group.hidden || (old.icon ?? '') !== (group.icon ?? '')) add('change-group', subject);
    if (differ(old?.membership?.rule, group.membership?.rule)) add('change-rule', subject);
    const previous = new Map((old?.members ?? []).map(name => {
      const item = referenceEntity(left, name);
      return [item.key, item];
    }));
    const current = new Map(group.members.map(name => {
      const item = referenceEntity(right, name);
      return [item.key, item];
    }));
    for (const [key, item] of current) if (!previous.has(key)) add('join', item, 'member', subject);
    for (const [key, item] of previous) if (!current.has(key)) add('leave', item, 'member', subject);
    const oldInc = new Set(before.policy.groups?.[old?.name ?? group.name]?.include ?? before.policy.groups?.[old?.name ?? group.name]?.members ?? []);
    const newInc = new Set(after.policy.groups?.[group.name]?.include ?? after.policy.groups?.[group.name]?.members ?? []);
    for (const id of newInc) {
      if (oldInc.has(id) || current.has(id)) continue;
      const line = right.lines?.find(l => l.id === id && l.paused);
      if (line) add('join', entity('line', resourceName(line), line.key), 'member', subject);
    }
    for (const id of oldInc) {
      if (newInc.has(id) || previous.has(id)) continue;
      const line = (left.lines ?? right.lines)?.find(l => l.id === id && l.paused);
      if (line) add('leave', entity('line', resourceName(line), line.key), 'member', subject);
    }
    if (old && previous.size === current.size && [...previous.keys()].every(key => current.has(key)) &&
        (differ([...previous.keys()], [...current.keys()]) || old.membership?.autoOrder !== group.membership?.autoOrder ||
          differ(old.membership?.pinned ?? [], group.membership?.pinned ?? []))) {
      add('reorder-members', subject, 'member');
    }
  }
  for (const group of left.groups) if (!right.byKey.has(group.key)) add('remove-group', entity('group', group.name, group.key));
  if (left.groups.length === right.groups.length && left.groups.every(group => right.byKey.has(group.key)) &&
      differ(left.groups.map(group => group.key), right.groups.map(group => group.key))) add('reorder-groups', entity('settings', '策略组'));
  const engineChanged = differ(before.policy.workbench?.engine, after.policy.workbench?.engine);
  for (const node of right.nodes) {
    const old = left.byKey.get(node.key);
    const manualNameChanged = (before.policy.workbench?.names?.[node.id] ?? null) !== (after.policy.workbench?.names?.[node.id] ?? null);
    if (old && (old.role !== node.role || manualNameChanged || (!engineChanged && resourceName(old) !== resourceName(node)))) {
      add('change-node', entity('node', resourceName(node), node.key));
    }
  }
  const oldDialers = new Map(left.dialers);
  const newDialers = new Map(right.dialers);
  for (const line of right.lines) {
    const old = left.byKey.get(line.key);
    const item = entity('line', resourceName(line), line.key);
    if (!old) add('add-line', item);
    else if (resourceName(old) !== resourceName(line)) add('change-line', item);
  }
  for (const line of left.lines) if (!right.byKey.has(line.key)) add('remove-line', entity('line', resourceName(line), line.key));
  for (const item of [...right.nodes, ...right.lines]) {
    const old = left.byKey.get(item.key);
    const oldName = isEffectiveResource(old) ? oldDialers.get(resourceName(old)) : undefined;
    const newName = isEffectiveResource(item) ? newDialers.get(resourceName(item)) : undefined;
    const oldTarget = oldName && referenceEntity(left, oldName);
    const newTarget = newName && referenceEntity(right, newName);
    if (oldTarget?.key !== newTarget?.key) add(newTarget ? 'bind' : 'unbind',
      entity(item.kind, resourceName(item), item.key), 'dialer', newTarget || oldTarget);
  }
  if (!changes.length && differ(before.policy, after.policy)) add('change-policy', entity('settings', '配置方案'));
  return changes;
}

const labels = {
  'change-template': '更换模板', 'add-source': '添加来源', 'remove-source': '移除来源', 'change-source': '更新来源',
  'change-filter': '修改筛选', 'change-engine': '修改命名与检测', 'add-group': '新建策略组', 'remove-group': '移除策略组', 'change-group': '修改组属性',
  'change-rule': '修改自动添加规则', join: '加入成员', leave: '移出成员', 'reorder-members': '调整成员顺序',
  'reorder-groups': '调整策略组顺序', 'change-node': '修改节点属性', 'add-line': '新增链式线路',
  'change-line': '修改线路名称', 'remove-line': '移除链式线路', bind: '设置前置', unbind: '前置引用失效',
  'change-policy': '更新方案设置',
};

export const changesHTML = changes => changes.map(item =>
  `<div class="item change-item" data-change="${esc(item.action)}"><div class="grow">
    <div class="small">${esc(labels[item.action])}</div>
    <div class="row wrap">${entityMark(item.subject)}${item.related ? '<span class="small">→</span>' + entityMark(item.related) : ''}</div>
  </div></div>`).join('') || '<div class="empty">暂无变化</div>';
