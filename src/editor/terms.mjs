import { esc } from './draw.mjs';

/**
 * Centralized product terminology and contextual help copy.
 *
 * Contract guardrails (do NOT change underlying semantics when editing copy):
 * - Policy enums: node roles = normal | front | landing | all | blocked; group roles = normal | front.
 * - Authoritative split: YAML template owns group types, rules, DNS, runtime options;
 *   Policy owns global/group filters, explicit members/order, roles, and chain bindings;
 *   Snapshot owns current observed nodes and admission facts (never mutated by Policy).
 * - Empty groups: in explicit-members-v1, normal empty groups keep 0 real members in editing state
 *   and derive proxies: [REJECT] only during Core compilation; protected/critical/front/chain groups still block.
 * - Save / Draft / Generate: saving local draft writes localStorage only (0 PATCH); saving Policy writes
 *   remote Policy File + readback; generating subscription invokes native Output with saved inputs only.
 */
export const UI_TERMS = Object.freeze({
  nodeRole: {
    label: '节点用途',
    help: '限制节点在编排和链式路径中的角色（不限制、普通节点、仅前置、仅落地）。修改进入当前编辑，保存方案后影响生成。',
  },
  globalFilter: {
    label: '全局筛选结果',
    help: '表示节点是否命中工作区的全局筛选条件；与上游质量准入和节点角色保护各自独立。',
  },
  groupType: {
    label: '策略组类型',
    help: '决定 Mihomo 运行时的选路方式（手动选择、自动优选、智能优选、故障切换、负载均衡）。可在「重命名 / 更多」中覆盖模板默认类型。',
  },
  groupRole: {
    label: '出站用途',
    help: '设为「前置专用」时，该组仅供链式代理前置选择，不会作为普通流量出口或包含普通出口成员。',
  },
  groupIcon: {
    label: '客户端图标',
    help: '可选的 http(s) 图标链接，写入生成 YAML 的 icon 字段，供 Mihomo / Clash Verge / Stash / Zashboard 等客户端展示；工作台本身不加载任何外链图片。',
  },
  autoAdd: {
    label: '自动添加',
    help: '按筛选条件持续匹配符合本组用途的节点，不会删除已「固定在此组」的成员；关闭后仅移除自动匹配关系。',
  },
  manualAdd: {
    label: '手动添加',
    help: '按稳定连接身份主动加入节点、合法策略组、链式线路或内置出站；仍须满足全局筛选、角色与无循环约束。',
  },
  template: {
    label: 'YAML 模板',
    help: 'Mihomo 基础配置（策略组结构、分流规则、DNS 与运行参数），不是最终订阅输出。',
  },
  policy: {
    label: '编排方案',
    help: 'ProxyFlow 维护的节点筛选、成员名单、排序、用途与链式线路配置（Policy）。',
  },
  output: {
    label: '订阅配置',
    help: '由节点资源、YAML 模板与编排方案通过共享 Core 合成的最终 Mihomo YAML。',
  },
  emptyFallback: {
    label: '空组保护',
    help: '普通策略组暂无成员时，生成订阅阶段自动使用 REJECT 拒绝连接，有成员后自动取消；不会写入固定成员或排序。',
  },
  pairSave: {
    label: '保存模板和方案',
    help: '同时更新存在绑定关系的 YAML 模板与编排方案。按顺序写入并逐项读回，更新前需先保存私密恢复备份。',
  },
  sessionHistory: {
    label: '编辑历史',
    help: '仅记录本次页面会话内最近 30 次有效编排修改。回退不会恢复旧节点资源、写入远端或修改成功生成记录。',
  },
  nodeRefresh: {
    label: '刷新订阅节点',
    help: '按照 Sub-Store 的缓存设置获取节点，可能使用已有缓存。',
  },
});

export function helpTip(key, idSuffix = '') {
  const term = UI_TERMS[key];
  if (!term) return '';
  const tipId = `tip-${key}${idSuffix ? '-' + idSuffix : ''}`;
  return `<span class="help-wrap"><button type="button" class="help-btn" data-help-toggle="${esc(tipId)}" aria-label="${esc(term.label + '说明')}" aria-describedby="${esc(tipId)}" aria-expanded="false">?</button><span role="tooltip" id="${esc(tipId)}" class="help-tip">${esc(term.help)}</span></span>`;
}
