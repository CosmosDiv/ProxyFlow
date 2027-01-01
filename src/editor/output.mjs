import { writeConfig } from '../data.mjs';
import { digestIdentity } from '../identity.mjs';

export function snapshotState(snapshot, savedConfig, now = Date.now()) {
  if (!snapshot?.nodes.length || !Number.isFinite(Date.parse(snapshot.capturedAt))) return { state: 'empty' };
  const time = new Date(snapshot.capturedAt);
  if (savedConfig && (snapshot.revision !== savedConfig.revision ||
      snapshot.generation?.configDigest !== savedConfig.digest)) return { state: 'different-inputs', time };
  return { state: now - time.getTime() >= 86_400_000 ? 'aged' : 'available', time };
}

export async function generationMatches(yaml, snapshot, savedConfig) {
  return snapshot?.revision === savedConfig.revision && snapshot.generation?.configDigest === savedConfig.digest &&
    snapshot.generation?.outputDigest === await digestIdentity(yaml.trim());
}

export function outputPreview({ project, data, online, dirty, generated }) {
  if (!project.template) return { state: 'no-template' };
  if (!project.snapshot?.nodes.length) return { state: 'no-nodes' };
  if (!data.ok) return { state: 'blocked' };
  if (!online && data.config) return { state: 'offline', yaml: writeConfig(data.config) };
  if (!online) return { state: 'redacted' };
  if (dirty) return { state: 'draft' };
  if (generated?.state === 'verified') return { state: 'generated', yaml: generated.yaml };
  if (generated?.state === 'unverified') return { state: 'unverified', issue: generated.issue };
  if (generated?.state === 'stale') return { state: 'stale' };
  return { state: 'online' };
}

export const TEMPLATE_EXPORT_PRIVACY_NOTE = '已移除节点列表。原模板可能含密钥、认证信息和地址，分享前请检查。';

export function describeTemplateExportNotice(kind, { groupCount = 0, keyCount = 0 } = {}) {
  if (kind === 'portable') return `已导出结构模板（共 ${groupCount} 个策略组）。${TEMPLATE_EXPORT_PRIVACY_NOTE}`;
  if (kind === 'overlaid-template') return `已导出应用平台差异后的结构模板（合并 ${keyCount} 项参数）。${TEMPLATE_EXPORT_PRIVACY_NOTE}`;
  return `已导出配套 YAML。${TEMPLATE_EXPORT_PRIVACY_NOTE}`;
}

export function describeFooterSaveState({
  current,
  online,
  connectionStatus = '未连接',
  hasTemplate = false,
  awaitingBackup = false,
  pairNeeded = false,
  pairRecovery = null,
  recoveryNeeded = false,
  hasPendingChanges = false,
  canPersistSave = false,
  noOutput = false,
  startingDetection = false,
  importBaseline = false,
  matrix = false,
  busy = false,
}) {
  const label = pairNeeded ? '保存模板和方案' : current ? '保存方案' : awaitingBackup ? '重新下载' : '下载备份';
  const disabled = !hasPendingChanges || Boolean(matrix) || Boolean(busy) || (!pairNeeded && !canPersistSave);
  const mainClass = recoveryNeeded || (!current && online && connectionStatus !== '未连接') ? 'error'
    : (awaitingBackup || pairNeeded || hasPendingChanges) ? 'pendingtext'
    : (!current && !hasTemplate) ? ''
    : 'good-text';
  const mainText = awaitingBackup ? '已发起下载，请检查备份文件'
    : !current && online ? connectionStatus
    : !current && !hasTemplate ? '尚未载入模板'
    : !current ? (hasPendingChanges ? (importBaseline ? '已导入，尚未正式保存' : '本页修改尚未备份') : '离线工作区')
    : pairRecovery?.type === 'updating' ? '正在保存并核对，请稍候'
    : pairRecovery ? '上次保存中断，请在系统设置中恢复'
    : current && noOutput && hasPendingChanges ? '暂无可生成的节点 · 请调整筛选或完成检测后再保存'
    : startingDetection ? '待首次检测 · 请先保存方案，再刷新订阅节点'
    : pairNeeded ? '模板已应用到本页 · 请保存模板和方案'
    : hasPendingChanges
      ? (importBaseline ? '已导入，尚未正式保存' : '有未保存修改 · 尚未提交至 Sub-Store')
      : '正式方案已保存';
  return { label, disabled, mainClass, mainText };
}
