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
    help: '决定节点能加入哪些策略组，以及能否用作前置或落地。保存方案后，下次生成订阅时生效。',
  },
  globalFilter: {
    label: '全局筛选结果',
    help: '显示节点是否通过全局筛选。通过后，仍需满足来源和节点用途的限制。',
  },
  groupType: {
    label: '策略组类型',
    help: '决定 Mihomo 如何选择组内节点，例如手动选择、自动优选或故障切换。点「修改类型」可更改模板的默认设置。',
  },
  groupRole: {
    label: '出站用途',
    help: '「前置专用」组只能用作链式代理的前置，不能直接作为出口。',
  },
  groupIcon: {
    label: '客户端图标',
    help: '可填 HTTP 或 HTTPS 图标链接。生成时会写入 YAML 的 icon 字段，供客户端显示。工作台不会加载外部图片。',
  },
  autoAdd: {
    label: '自动添加',
    help: '节点更新时，符合条件的节点会自动加入。关闭后，手动固定的成员仍会保留。',
  },
  manualAdd: {
    label: '手动添加',
    help: '可添加节点、其他策略组、链式线路或内置出站。成员需符合用途限制，策略组不能循环引用。',
  },
  template: {
    label: 'YAML 模板',
    help: '模板定义策略组、分流规则、DNS 等设置。生成订阅时，ProxyFlow 会填入节点和组成员。',
  },
  policy: {
    label: '编排方案',
    help: '方案记录筛选条件、策略组成员、排序、节点用途和链式线路。',
  },
  output: {
    label: '订阅配置',
    help: '根据节点、YAML 模板和编排方案生成的 Mihomo 配置。',
  },
  emptyFallback: {
    label: '空组保护',
    help: '普通组为空时，生成的订阅会用 REJECT 拒绝连接。有成员后自动取消。手动添加的 REJECT 会保留。',
  },
  pairSave: {
    label: '保存模板和方案',
    help: '依次保存并核对 YAML 模板和编排方案。可在保存前下载恢复备份。',
  },
  sessionHistory: {
    label: '编辑历史',
    help: '只记录本页最近 30 次编辑。回退不会恢复旧节点，也不会改动已保存的方案或已生成的订阅。',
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
