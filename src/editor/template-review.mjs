import { button, esc } from './draw.mjs';
import { describeRule } from './filter.mjs';

const labelName = name => name === 'DIRECT' ? '直连 (DIRECT)' : name === 'REJECT' ? '拒绝 (REJECT)' : name;

const orderLabel = order => ({
  name: '按名称排序',
  alpha: '按首字母 / 拼音排序',
  grade: '按 IP 质量排序',
  source: '按订阅来源排序',
  original: '按来源原顺序',
  custom: '按自定义顺序',
})[order] ?? '按自定义顺序';

export function describeMembers(row) {
  const names = (row.names ?? []).map(labelName);
  const list = names.join(' → ') + (row.total > names.length ? ' … 共 ' + row.total + ' 项' : '');
  const ruleText = row.automatic && row.rule ? describeRule(row.rule) : '';
  const future = !row.automatic
    ? '不自动加节点'
    : (ruleText && ruleText !== '未启用 · 仅手动添加' ? '自动加入：' + ruleText : '自动加入符合条件的节点') +
      '，' + orderLabel(row.order);
  const current = row.fallback ? '当前为空，临时拒绝'
    : list || (row.automatic && row.hasNodes === false ? '尚未获取节点（刷新后按规则加入）' : '暂无已核对成员');
  return [
    current,
    row.defaultSelected && '默认项 ' + row.defaultSelected,
    row.direct && !row.names?.includes('DIRECT') && '含直连',
    future,
    row.excluded && '手动排除 ' + row.excluded + ' 项',
    row.pinned && '置顶 ' + row.pinned + ' 项',
  ].filter(Boolean).join(' · ');
}

export function conflictRisks(conflict, priorLabel = '原编排') {
  const { file, keep, chains, undeclared } = conflict;
  const risks = [];
  if (undeclared) {
    risks.push(`采用新结构将清空该组现有编排（保持为空时将自动使用 REJECT 兜底）`);
    if (chains) risks.push(`采用新结构后，${chains} 条链式线路需要重新绑定`);
    if (keep.excluded || keep.pinned) {
      const lost = [keep.excluded && `${keep.excluded} 项手动排除`, keep.pinned && `${keep.pinned} 项置顶`].filter(Boolean).join('、');
      risks.push(`采用新结构将移除原组的 ${lost}`);
    }
    return risks;
  }
  if (file.direct !== keep.direct) {
    risks.push(file.direct ? '采用新文件将允许直连' : `保留${priorLabel}将继续允许直连`);
  }
  if (file.rejectOnly !== keep.rejectOnly) {
    if (file.rejectOnly && !keep.direct) risks.push(`新文件仅允许拒绝；保留${priorLabel}将继续可选节点`);
    else if (keep.rejectOnly && !file.direct) risks.push(`${priorLabel}仅允许拒绝；采用新文件后将变为可选节点`);
  }
  if (chains) risks.push(`使用新文件后，${chains} 条链式线路需要重新绑定`);
  if (file.automatic !== keep.automatic) {
    risks.push(file.automatic
      ? '采用新文件将从固定名单变为自动加入（以后新增节点也会加入）'
      : '采用新文件将从自动加入变为固定名单（以后新增节点不再加入）');
  }
  if (file.names?.[0] && keep.names?.[0] && file.names[0] !== keep.names[0] &&
      file.direct === keep.direct && file.rejectOnly === keep.rejectOnly) {
    risks.push(`首项变化：${labelName(keep.names[0])} → ${labelName(file.names[0])}`);
  }
  if (file.automatic && keep.automatic && file.order !== keep.order) {
    risks.push(`排序变化：${orderLabel(keep.order)} → ${orderLabel(file.order)}`);
  }
  if (keep.excluded || keep.pinned) {
    const lost = [keep.excluded && `${keep.excluded} 项手动排除`, keep.pinned && `${keep.pinned} 项置顶`].filter(Boolean).join('、');
    risks.push(`采用新文件将移除原组的 ${lost}`);
  }
  return risks;
}

export function memberDecision(plan, interactive = false) {
  if (!plan.conflicts?.length) return '';
  const chosen = plan.members;
  const priorLabel = plan.fromDefaultExample ? '内置示例' : '原编排';
  const keepBtnLabel = plan.fromDefaultExample ? '保留内置示例编排' : '保留我的编排';
  const structureOnly = plan.conflicts.every(c => c.undeclared);
  const fileBtnLabel = structureOnly ? '按新结构重新配置' : '使用新文件的成员';
  const compare = plan.conflicts.map(conflict => {
    const { owner, file, keep, pending, critical, front, emptyFail, undeclared } = conflict;
    const tags = [critical && '关键组', front && '前置专用', emptyFail && '空组阻断'].filter(Boolean).join(' · ');
    const risks = conflictRisks(conflict, priorLabel);
    const fileDesc = undeclared
      ? '未声明成员（采用后需在草稿重新分配）'
      : (pending ? '需重新配置 · ' : '') + describeMembers(file);
    return `
    <div class="import-compare">
      <strong>${esc(owner)}${tags ? ' · ' + esc(tags) : ''}</strong>
      <p>新文件　${esc(fileDesc)}</p>
      <p>${esc(priorLabel)}　${esc(describeMembers(keep))}</p>
      ${risks.map(text => `<p class="pendingtext import-risk">${esc(text)}</p>`).join('')}
    </div>`;
  });
  const option = (id, label) => button(label, 'template-members', id, chosen === id ? 'primary' : '', false,
    `aria-pressed="${chosen === id}"`);
  const heading = structureOnly
    ? `${compare.length} 个同名组在新文件中未声明成员（纯结构模板）`
    : `${compare.length} 个同名组的成员或更新方式不同`;
  const lead = structureOnly
    ? `只想更新规则或运行参数，请选「${keepBtnLabel}」。选「${fileBtnLabel}」会清空这些组的成员，需在草稿中重新分配。节点用途和全局筛选仍然生效。`
    : '请选择要保留的成员列表，两份名单不会合并。只影响下列组，风险较高的组排在前面。节点用途和全局筛选仍然生效。';
  const statusText = chosen === 'file'
    ? (structureOnly
      ? '这些组的成员将被清空。如果生成订阅时仍为空，组内会使用 REJECT 拒绝连接。'
      : '已选择新文件。这些组的原筛选、排除、置顶和排序将被替换。')
    : chosen === 'keep'
      ? (structureOnly
        ? `已选择${priorLabel}。仅应用新文件中的规则、运行参数及其他结构变化。`
        : `已选择${priorLabel}。新文件中的成员和选人条件不会带入这些组。`)
      : interactive
        ? '请为以上组选择一套成员设置，再应用到草稿。'
        : '已恢复本机草稿中的编排设置，请核对最终成员变更。';
  return `<div class="panelbox stack-sm import-review">
    <strong>${esc(heading)}</strong>
    <p class="small">${esc(lead)}</p>
    ${compare.slice(0, 2).join('')}
    ${compare.length > 2 ? `<details><summary>其余 ${compare.length - 2} 个组</summary>${compare.slice(2).join('')}</details>` : ''}
    ${interactive ? `<div class="row wrap import-choices">${option('file', fileBtnLabel)}${option('keep', keepBtnLabel)}</div>` : ''}
    <p class="small" role="status">${esc(statusText)}</p>
  </div>`;
}

export function importOverview(plan) {
  const reasons = new Map();
  let carriedGroups = 0;
  let blankAutoGroups = 0;
  for (const row of plan.details ?? []) {
    const reason = row.reason || (row.missing?.length ? '有节点尚未绑定。请补充来源或重新选择。' : '');
    if (reason) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    else if (!row.kept && (row.count > 0 || row.converted)) carriedGroups++;
    else if (row.blank && !row.kept) blankAutoGroups++;
  }
  const deciding = plan.conflicts?.length && !plan.members;
  return `<div class="stack-sm import-review">
    ${(plan.changes ?? []).map(change => `<p class="pendingtext">${esc(change.owner)} · 类型 ${esc(change.before)} → ${esc(change.after)}
      · 默认项 ${esc(change.previousDefault ?? '未指定')} → ${esc(change.nextDefault ?? '未指定')}</p>`).join('')}
    ${!deciding && carriedGroups > 0 ? `<div class="path info-banner">
      <strong>已从 YAML 读取 ${carriedGroups} 个策略组的成员</strong>
      <p class="small">应用后，请到「策略组」查看或调整成员。模板中会移除这些组的 <code>proxies</code> 列表，生成订阅时再写回。</p>
    </div>` : ''}
    ${!deciding && blankAutoGroups > 0 ? `<div class="path info-banner">
      <strong>${blankAutoGroups} 个策略组暂无成员，可以保存</strong>
      <p class="small">可稍后到「策略组」添加成员。生成时，空组会用 REJECT 拒绝连接。有成员后自动取消。</p>
    </div>` : ''}
    ${!deciding && plan.pending?.length ? `<div class="path warn-banner">
      <strong>还有 ${plan.pending.length} 个组需配置，完成前不能正式生成</strong>
      ${[...reasons].map(([reason, count]) => `<p class="small">${count} 个组 · ${esc(reason)}</p>`).join('')}
      <p class="small">可先应用到草稿，再到「策略组」添加成员、设置自动筛选或选择 REJECT。要恢复原有编排，请导入配套方案或备份。</p>
    </div>` : ''}
    ${plan.fields?.length ? `<p class="small">涉及字段 · ${esc(plan.fields.join('、'))}</p>` : ''}
    ${!deciding && !carriedGroups && !blankAutoGroups && !plan.pending?.length && !plan.conflicts?.length && !plan.details?.length && !plan.referenceChanges?.length && !plan.removedGroups?.length
      ? '<p>沿用当前成员、筛选和排序。</p>' : ''}
  </div>`;
}
