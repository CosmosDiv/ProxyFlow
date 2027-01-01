import { dynamicFields } from '../outbounds.mjs';

function filterTerms(filter) {
  if (typeof filter !== 'string' || filter.length > 6450) return null;
  const terms = filter.split('|');
  if (terms.length > 50 || terms.some(term => term.length > 128 || term !== term.trim() ||
      !/^[-_\p{L}\p{M}\p{N}\p{So}\u200d ]+$/u.test(term))) return null;
  return [...new Set(terms)];
}

export function planGroupMigration(group, { template, snapshot, policy }) {
  const blocked = ['include-all-providers', 'use', 'exclude-filter', 'exclude-type'];
  const dynamic = blocked.some(key => Array.isArray(group[key]) ? group[key].length : Boolean(group[key]));
  const included = group['include-all'] || group['include-all-proxies'];
  const direct = new Set(snapshot.nodes.map(node => node.name));
  const proxies = group.proxies ?? [];
  if (['constructor', 'prototype', '__proto__'].includes(group.name) ||
      (group.proxies !== undefined && !Array.isArray(group.proxies)) ||
      group.type !== 'select' || dynamic || (group['include-all'] && Object.keys(template['proxy-providers'] ?? {}).length) ||
      proxies.some(name => direct.has(name)) ||
      (included && (template.proxies?.length || Object.keys(policy.instances ?? {}).length))) return null;

  let setting = !included && !proxies.length ? { mode: 'manual', members: [] }
    : { mode: 'auto', match: { anyOf: included ? [{}] : [] } };
  if (group.filter !== undefined && group.filter !== '') {
    const terms = filterTerms(group.filter);
    if (!terms || (group['include-all'] !== true && group['include-all-proxies'] !== true) ||
        (group['empty-fallback'] !== undefined && group['empty-fallback'] !== 'REJECT')) return null;
    setting = { mode: 'auto', match: { anyOf: [{ nameContainsExact: terms }] }, emptyAction: 'reject' };
  }

  const updated = { ...group };
  for (const key of dynamicFields) delete updated[key];
  if (included) updated.proxies = proxies;
  return { group: updated, setting };
}

export function standardDynamic(group, knownScope, hasNodes = true) {
  const flags = ['include-all', 'include-all-proxies', 'include-all-providers'];
  const filters = ['filter', 'exclude-filter', 'exclude-type'];
  if (flags.some(key => Object.hasOwn(group, key) && typeof group[key] !== 'boolean') ||
      filters.some(key => Object.hasOwn(group, key) && typeof group[key] !== 'string') ||
      Object.hasOwn(group, 'use') && (!Array.isArray(group.use) || group.use.some(name => typeof name !== 'string' || !name.trim()))) {
    return { reason: '动态成员字段的值无效。请核对原模板。' };
  }
  if (!dynamicFields.some(key => Array.isArray(group[key]) ? group[key].length : group[key])) return {};
  if (group.use?.length || group['include-all-providers']) return { reason: '节点 Provider 与组合来源没有已核实的对应关系。' };
  if (group['exclude-type'] || group['exclude-filter']) return { reason: '原排除条件需要完整重配。' };
  const terms = group.filter ? filterTerms(group.filter) : null;
  if (group.filter && !terms) return { reason: '名称表达式超出已验证的字面量范围。' };
  const directFirst = !group.filter && group.proxies?.length === 1 && group.proxies[0] === 'DIRECT';
  if (group.type !== 'select' || (group.proxies?.length && !directFirst) || !(group['include-all'] || group['include-all-proxies'])) {
    return { reason: '原类型、显式成员与自动候选的组合需要重新配置。' };
  }
  if (!knownScope) return { reason: '无法核实原来的完整候选范围。' };
  if (group.filter && !hasNodes) return { reason: '当前尚未获取节点，名称筛选需刷新节点后核对。' };
  // A fixed DIRECT member keeps the group nonempty even when there are no eligible nodes.
  if (group['empty-fallback'] !== 'REJECT' && !(directFirst && group['empty-fallback'] === undefined)) {
    return { reason: '原空组没有明确的 REJECT 回退，需要确认新的空组行为。' };
  }
  return { rule: terms ? { field: 'name', op: 'regex', values: terms } : { op: 'and', items: [] } };
}
