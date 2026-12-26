const names = {
  DIRECT: '直连目标',
  REJECT: '拒绝连接',
  'REJECT-DROP': '静默丢弃',
  PASS: '规则控制出站',
  'PASS-RULE': '子规则控制出站',
  COMPATIBLE: 'Mihomo 兼容回退，可产生直连',
  GLOBAL: 'Mihomo 全局组，由内核维护',
};

export const builtinNames = new Set(Object.keys(names));
export const builtinResources = Object.entries(names).map(([name, description]) =>
  ({ key: 'builtin:' + name, kind: 'builtin', name, description }));

export function builtinMemberRestriction(group, name) {
  if (!['DIRECT', 'REJECT', 'REJECT-DROP'].includes(name)) return '保留原生引用，工作台不新增此出站';
  if (group.role === 'front') return '内置出站不能成为前置专用组成员';
  if (group.protectedPath) return '该组用于受保护的前置路径，不能加入内置出站';
  if (group.type !== 'select') return '仅能新增到手动选择组，避免自动选择或健康检查';
  return '';
}

export const dynamicFields = ['include-all', 'include-all-proxies', 'include-all-providers', 'use', 'filter', 'exclude-filter', 'exclude-type'];
