import { alignAppliedLayout, datedDownload, encryptedKind, exportWorkspace, readWorkspace, workspaceKind } from './workspace-backup.mjs';
import { runPhaseText } from '../run-progress.mjs';
import { effectiveGlobalRule } from '../quality-filter.mjs';
import { collectTemplateRules } from '../references.mjs';
import { byteSize, maxBackupBytes, maxInputBytes, parseBackup, parsePolicy, parseTemplate, writeConfig } from '../data.mjs';
import { digestIdentity } from '../identity.mjs';
import { builtinMemberRestriction, builtinNames, builtinResources } from '../outbounds.mjs';
import { conditionPredicate } from '../conditions.mjs';
import { connectionMode, effectiveNodeId, sourceIdsOf, withNativePaths } from '../resources.mjs';
import { derivedName } from '../workbench.mjs';
import { isStandard } from '../standard.mjs';
import { classifyNotice } from '../quality.mjs';
import { sortMemberNames } from '../sort.mjs';
import { nativeDefaultBytes, nativeFileRequestBytes, nativeWorkspace } from './substore.mjs';
import { asWorkbench, effectiveSnapshot, emptySnapshot, evaluate, freshPolicy, mergedNoticeObservations, parseNodeFile, readInspectionSnapshot, readSnapshot, resourceView, sortNodesForList, verifyTemplate } from './project.mjs';
import { adjustMember, changePolicy, completeBlankImport, groupLayout, membership, resolvePending, updateGroup } from './actions.mjs';
import { backupForSave, canSaveOnlineBeforeSnapshot, canStartDetection, policyForExport, policyForSave, prepareProject, requirePolicy, restoreProject, stringify, stripSnapshotExitIps } from './persistence.mjs';
import { addNodeSource, planTemplateImport, resolveImportReference } from './standard-import.mjs';
import { describeMembers, importOverview, memberDecision } from './template-review.mjs';
import { buildPortableTemplate, buildProviderTemplate } from '../portable-template.mjs';
import {
  PLATFORM_OVERLAY_PRESETS,
  applyPlatformOverlay,
  extractPlatformOverlay,
  openClashOverlay,
  validatePlatformOverlay,
} from '../platform-overlay.mjs';
import { button as b, card, entityMark, esc, field, fileInput, icon, iconButton, input, propRow, renderDisplayNameHtml, section, select, textarea, title } from './draw.mjs';
import { activeConditionTree, applyQualityPresetToDraft, comboMenuItemsHTML, conditionAt, describeRule, detectQualityPreset, ensureUnifiedDraft, filterChoicesByQuery, filterTree, getChoicesForField, hasIncompleteTree, hasPendingEntryText, inlineFilterHTML, openFilter, qualityFilterSummary, toggleAdvancedFilter, updateCondition } from './filter.mjs';
import { describePruneReference, missingReferences, previewConnectionMigration, pruneLine, pruneMissingReference, rebind } from './rebind.mjs';
import { changesHTML, entity, isEffectiveResource, isGroupMember, referenceEntity, resourceName, workspaceChanges } from './changes.mjs';
import { categorizeDiagnostics, diagnosticHTML, referencesHTML, feedbackText, userFailure } from './feedback.mjs';
import { TEMPLATE_EXPORT_PRIVACY_NOTE, describeFooterSaveState, describeTemplateExportNotice, generationMatches, outputPreview, snapshotState } from './output.mjs';
import { clearLocalDraft, clearPairJournal, createLocalDraft, localDraftMatchesWorkspace, localWorkspaceKey,
  policyForLocalDraft, readLocalDraft, readPairJournal, writeLocalDraft, writePairJournal } from './local-state.mjs';
import { createHistory, extractEditState, pushHistory, restoreToStep, undoLast } from './history.mjs';
import { helpTip } from './terms.mjs';
import { assignmentError, diagnosePickerBatch, isAssignablePausedLine, memberIdentityLimit, memberRestriction, newBlockingErrors as newErrorDiagnostics,
  declaredLineGroupNames, groupUsage, lineDirectGroups, lineFrontGroup, lineGroupEligibility, nodeUsage, pausedMembersInGroup, pauseReasonLabels, planLineGroupAssignment, resolveTemplateRuleSnapshot, templateRuleSnapshot } from './usage.mjs';
import {
  applyEngineActionToPolicy,
  applyEngineFieldToPolicy,
  buildApiSecretsTemplate,
  collectApiSecretsSubmission,
  createApiSecretsDraft,
  createEngineStudioState,
  apiInputCheck,
  formatSecPreviewMeta,
  hasApiSecretsPendingChanges,
  nodeGradeKey,
  renderApiSecretsModal,
  renderEngineInstallDiagnosticsHTML,
  renderEngineStudioPage,
  summarizeSnapshotQuality,
  renderNodeListQualityBadge,
  renderNodeQualityReportHTML,
  probeFailureText,
} from './engine-studio.mjs';
import {
  buildOpsUpgradeCopyText,
  createOpsCenterDraft,
  hasBarkPendingChanges,
  renderOpsCenterModal,
  renderOpsTabSection,
  saveUpgradePref,
} from './ops-center.mjs';
import { formatPlaceName } from '../nodeform/dictionaries.mjs';
import { isValidBarkUrl } from '../notify.mjs';

const root = document.querySelector('#app');
const online = nativeWorkspace(location, JSON.parse(document.querySelector('#online-config').textContent),
  PW_ENTRY_SOURCE);

const roles = { normal: '普通节点', front: '仅作为前置', landing: '仅作为落地', all: '不限制', blocked: '用途冲突' };
const groupTypes = { select: '手动选择', 'url-test': '自动优选', smart: '智能优选', fallback: '故障切换', 'load-balance': '负载均衡' };
const navItems = [
  { id: 'matrix', icon: 'matrix', label: '总览矩阵', section: '编排工作区' },
  { id: 'node', icon: 'nodes', label: '节点管理' },
  { id: 'group', icon: 'groups', label: '策略组' },
  { id: 'template', icon: 'template', label: 'YAML 模板' },
  { id: 'engine', icon: 'nodes', label: '命名与检测', section: '节点处理' },
  { id: 'issues', icon: 'issues', label: '配置检查', section: '检查与输出' },
  { id: 'output', icon: 'output', label: '订阅输出' },
  { id: 'settings', icon: 'settings', label: '系统设置', bottom: true },
];

const policy = freshPolicy();
let project = { policy, snapshot: emptySnapshot(policy), template: null, baseText: '', sources: {} };
let saved = project;
let pendingOfflineBackup = null;
let current = null;
let connectionStatus = '未连接';
let editHistory = createHistory(project, '初始空白状态');
let panel = null;
let view = 'group';
let nodeSub = 'list';
let groupKey = '';
let nodeKey = '';
let lineKey = '';
let groupQuery = '';
let groupType = 'all';
let nodeQuery = '';
let nodeSort = 'alpha';
let lineQuery = '';
let nodeSource = '';
let memberQuery = '';
let memberTab = 'all';
let matrixQuery = '';
let matrixScope = 'available';
let showFiltered = false;
let matrix = null;
let notice = null;
let busy = false;
let generated = null;
let pendingGeneration = null;
let pendingFocusField = '';
let restoringFocus = false;
let remote = null;
let returnFocus = null;
let nodeOperation = null;
let localDraftKey = null;
let localDraft = null;
let localDraftState = 'none';
let localDraftSignature = '';
let autoDraftTimer = null;
let templateMismatch = false;
let templateText = null;
let templateNextStep = '';
let templateStatus = '';
let templateCandidateBaseline = null;
let pairRecovery = null;
let pairDownloadConfirmed = false;
let pairDownloadIssued = false;
let previewYaml = false;
let previewHidden = false;
let companionOutputs = [];
let outputTab = 'main';
let settingsTab = 'connection';
let opsDraft = null;
let multiOutputTab = 'provider';
let providerCreateSort = 'grade';
let providerCreateBusy = false;
let providerExportReport = null;
let overlayYaml = '';
let overlayMode = 'managed';
let overlayExtractReport = null;
const occupiedDistributionNames = new Set();
let overlayCreateBusy = false;
let overlayEditing = null;
let overlayEditUnlocked = false;
const THEME_STORAGE_KEY = 'pw.theme.v1';
let themePreference = (() => {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return ['auto', 'light', 'dark'].includes(saved) ? saved : 'auto';
  } catch { return 'auto'; }
})();
let offlineSourceId = '';
let groupFilterOpen = {};
let groupUsageOpen = {};
let groupRulesExpanded = {};
let filterDrafts = {};
let groupAutoEnabledDraft = {};
let historyRollbackTarget = null;
let inlineNodeNameDraft = {};
let staleOpen = false;
let navHistory = [];
let focusedRuleId = '';
let templateRulesOpen = false;
let pendingRuleScroll = false;
let pendingRestoreScroll = null;
let pendingScrollAnchor = null;
let lastRenderContext = null;
let lastNoticeKey = null;
let noticeTimer = null;
let noticeHovered = false;
const engineStudio = createEngineStudioState();
let engineTab = 'naming';

const staleWarningCodes = new Set(['W_ROLE_OWNER_MISSING', 'W_LINE_PAUSED', 'W_CHAIN_NODE_MISSING', 'W_NODE_MISSING']);
const normalGroupsReferencing = (data, groupName) =>
  (data?.groups ?? []).filter(g => g.name !== groupName && g.role !== 'front' && (g.fixed ?? []).includes(groupName));

const hasDerivedMember = (data, name) => isStandard(project.policy) &&
  data.lines.some(line => !line.legacy && isGroupMember(data.byKey.get('group:' + name), line));

const comparable = state => JSON.stringify([state.policy, state.baseText, state.sources]);
const dirty = () => comparable(saved) !== comparable(project);
const currentTemplateText = () => (templateText === null ? (project.baseText ?? '') : templateText);
const hasTemplateTextEdit = () => templateText !== null && templateText !== (project.baseText ?? '');
const named = resourceName;
const match = (value, query) => value.toLowerCase().includes(query.toLowerCase());
const from = node => sourceIdsOf(node).join('、') || '来源未知';
const option = (value, label = value) => [value, label];
const fileLabel = file => {
  const display = file?.displayName?.trim?.();
  return display && display !== file.name ? `${display}（${file.name}）` : file?.name;
};
const savedConfig = () => current ? { revision: saved.policy.revision, digest: remote.configDigest } : undefined;
const manualBase = (state = project) => ({ ...(state.importBaseline ?? saved), snapshot: state.snapshot });

const actionRow = (name, description, kind, tail = '') => `<div class="item">
  <span class="symbol">${icon(kind)}</span><div class="grow"><div class="name">${renderDisplayNameHtml(name)}</div>
  ${description ? `<div class="small">${esc(description)}</div>` : ''}</div>${tail}</div>`;

const activeOpsDraft = () => (panel?.type === 'ops-center' ? panel : (view === 'settings' ? opsDraft : null));

function ensureOpsDraft(tab = 'schedule') {
  if (!opsDraft) {
    opsDraft = createOpsCenterDraft(tab, engineStudio.binding, current?.active);
  }
  return opsDraft;
}

function refreshOpsStatusAsync(draft, needUpgrade = false) {
  if (!online || !current || !draft) return;
  online.readEngineBinding(current.active).then(fresh => {
    engineStudio.binding = fresh;
    if (activeOpsDraft() === draft) {
      if (!hasBarkPendingChanges(draft, fresh) && fresh?.notify?.barkMode) {
        draft.barkMode = fresh.notify.barkMode;
      }
      render();
    }
  }).catch(() => {});
  if (needUpgrade && !draft.rollbackInfo) {
    online.upgradeStatus(current.active).then(res => {
      if (activeOpsDraft() === draft && res?.ok) {
        draft.rollbackInfo = res.rollback ?? null;
        render();
      }
    }).catch(() => {});
  }
}

function nodeListMetaLine(item) {
  const parts = [];
  const nameLower = named(item).toLowerCase();
  const attrs = item.attributes || {};
  const qp = attrs.qualityProfile || null;

  // 1. Priority status / role
  if (item.reason === 'UPSTREAM_REJECTED') parts.push('上游拒绝');
  else if (item.reason === 'GLOBAL_FILTER') parts.push('全局已排除');
  else if (item.globalAllowed) parts.push('跳过全局筛选');
  else if (item.detection?.status === 'failed') parts.push('探测未通');
  else if (item.role === 'front') parts.push('仅前置');
  else if (item.role === 'landing') parts.push('仅落地');
  else if (item.role === 'all') parts.push('不限制');
  else if (item.role === 'blocked') parts.push('用途冲突');

  // 2. High-value measured IP identity (rarely visible in node name)
  if (attrs.dualIsp === 'yes') parts.push('双ISP');
  else if (attrs.ipType === 'residential') parts.push(attrs.native === 'yes' ? '原生家宽' : '家宽');
  else if (attrs.ipType === 'mobile') parts.push('移动IP');
  else if (attrs.ipType === 'datacenter') parts.push(attrs.native === 'yes' ? '原生机房' : '机房');

  // 3. Concise Vendor or ASN (skip if already shown in node display name)
  const vendor = typeof attrs.vendor === 'string' ? attrs.vendor.trim() : '';
  if (vendor) {
    if (!nameLower.includes(vendor.toLowerCase())) parts.push(vendor);
  } else if (attrs.asn) {
    const asnLabel = `AS${attrs.asn}`;
    if (!nameLower.includes(asnLabel.toLowerCase())) parts.push(asnLabel);
  }

  // 4. Title-cased City (skip if already shown in node display name)
  const city = formatPlaceName(qp?.city || attrs.city || '');
  if (city && !nameLower.includes(city.toLowerCase())) parts.push(city);

  // 5. Source fallback when compact and not already in display name
  const sources = sourceIdsOf(item);
  if (sources.length > 1) {
    if (parts.length < 4) parts.push('多来源');
  } else if (sources.length === 1 && parts.length < 3) {
    const src = sources[0];
    if (src && !nameLower.includes(src.toLowerCase())) parts.push(src);
  }

  return parts.slice(0, 4).join(' · ');
}

const navigation = (resource, active, detail = '', count = '', extraBadge = '') => {
  const name = named(resource);
  const isNode = resource.kind === 'node';
  const gradeKey = isNode ? (nodeGradeKey(resource) || '') : '';
  const qualityPill = isNode && count === '' ? renderNodeListQualityBadge(resource) : '';
  const titleHtml = isNode
    ? renderDisplayNameHtml(name, { gradeKey, fallbackIcon: gradeKey ? '' : 'node' })
    : renderDisplayNameHtml(name);
  return `<button type="button" class="navitem ${active ? 'on' : ''}" data-act="nav${resource.kind}"
    data-id="${esc(resource.key)}" aria-label="${esc(name)}" title="${esc(name)}">${isNode ? '' : `<span class="symbol">${icon(resource.kind)}</span>`}
    <span class="grow"><span class="navitem-title">${titleHtml}${extraBadge}</span>${detail ? `<span class="small block">${esc(detail)}</span>` : ''}</span>
    ${qualityPill || (count !== '' ? `<span class="navitem-count">${esc(count)}</span>` : '')}</button>`;
};

function resolvedThemeMode() {
  if (themePreference === 'dark' || themePreference === 'light') return themePreference;
  return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
}

function setThemePreference(mode) {
  themePreference = ['auto', 'light', 'dark'].includes(mode) ? mode : 'auto';
  try { localStorage.setItem(THEME_STORAGE_KEY, themePreference); } catch { /* ignore */ }
}

function applyTheme() {
  if (themePreference === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', themePreference);
}

function snapshotLabel(detailed = false) {
  if (project.snapshot?.kind === 'preview' && !project.snapshot.generation) {
    const time = Date.parse(project.snapshot.capturedAt);
    return Number.isFinite(time) ? `本页获取时间 · ${new Date(time).toLocaleString('zh-CN')}` : '本页获取时间 · 时间未知';
  }
  const { state, time } = snapshotState(project.snapshot, savedConfig());
  if (!time) return '尚无节点数据';
  const clock = time.toLocaleString('zh-CN');
  if (state === 'different-inputs') return detailed ? '历史节点数据 · 与已保存方案或模板不一致 · ' + clock : '历史节点数据 · ' + clock;
  if (state === 'aged') return detailed ? '历史节点数据 · 已超过 24 小时 · ' + clock : '历史节点数据 · ' + clock;
  return '上次成功数据 · ' + clock;
}

function invalidateGenerated() {
  if (generated) generated = { state: 'stale' };
}

function previewState(data) {
  return outputPreview({ project, data, online: !!current, dirty: dirty(), generated });
}

function picture(state = project) {
  const evaluated = evaluate(state);
  const { nodes, observations, groups, lines, pausedLines, namingPreviewChanged } = resourceView(state, evaluated);
  const resources = [...nodes, ...lines, ...groups, ...builtinResources];
  const byName = new Map();
  const activeByName = new Map();
  for (const resource of lines) if (!isEffectiveResource(resource)) byName.set(named(resource), resource);
  for (const resource of nodes) if (!isEffectiveResource(resource)) byName.set(named(resource), resource);
  for (const resource of resources) {
    if (!isEffectiveResource(resource)) continue;
    const label = named(resource);
    byName.set(label, resource);
    activeByName.set(label, resource);
  }
  const pending = [...(evaluated.dialers ?? []).map(([, target]) => target),
    ...groups.filter(group => group.setting?.critical).map(group => group.name)];
  while (pending.length) {
    const group = activeByName.get(pending.pop());
    if (group?.kind !== 'group' || group.protectedPath) continue;
    group.protectedPath = true;
    pending.push(...group.members);
  }
  return {
    ...evaluated,
    startingDetection: !!current && canStartDetection(state, saved?.policy, evaluated),
    nodes,
    observations,
    groups,
    lines,
    pausedLines,
    namingPreviewChanged: Boolean(namingPreviewChanged),
    resources,
    byKey: new Map(resources.map(resource => [resource.key, resource])),
    byName,
    activeByName,
  };
}

function clearNavigationContext() {
  navHistory = [];
  focusedRuleId = '';
  templateRulesOpen = false;
  groupUsageOpen = {};
  groupRulesExpanded = {};
  groupFilterOpen = {};
  pendingRuleScroll = false;
  pendingRestoreScroll = null;
}

function resetStagedInputs() {
  filterDrafts = {};
  groupAutoEnabledDraft = {};
  inlineNodeNameDraft = {};
  matrix = null;
  historyRollbackTarget = null;
}

function commitEdit(next, meta = {}, message = '已应用修改，待保存', tone = 'good') {
  const before = project;
  const changed = comparable(next) !== comparable(before);
  if (changed || next.snapshot !== before.snapshot) {
    if (changed) pushHistory(editHistory, before, next, meta);
    project = next;
    invalidateGenerated();
    pairDownloadIssued = false;
    pairDownloadConfirmed = false;
    scheduleAutoLocalDraft();
  }
  setNotice(message, tone);
  render();
}

function applyResourceUpdate(next, message, resetBaselineLabel = null, tone = 'good') {
  const baseChanged = next.baseText !== project.baseText;
  project = next;
  if (baseChanged || resetBaselineLabel) templateText = null;
  if (baseChanged) focusedRuleId = '';
  invalidateGenerated();
  pairDownloadIssued = false;
  pairDownloadConfirmed = false;
  if (resetBaselineLabel) {
    resetStagedInputs();
    editHistory = createHistory(project, resetBaselineLabel);
  }
  setNotice(message, tone);
  render();
}

const needsPair = () => !!current && (project.baseText !== remote.templateFile.content ||
  isStandard(project.policy) !== isStandard(saved.policy) || templateMismatch ||
  project.policy.workbench?.templateId !== parsePolicy(remote.policyFile.content).workbench?.templateId ||
  ['resume', 'unknown', 'updating'].includes(pairRecovery?.type));

const workspaceScope = active => ({
  origin: location.origin,
  outputFile: active.outputFile,
  bundleFile: active.bundleFile,
  snapshotFile: active.snapshotFile,
  profileId: active.profileId,
  policyFile: active.policyFile,
  templateFile: active.templateFile,
  collection: active.collection,
  admission: active.admission,
});

function scopeExistingRule(scope) {
  if (scope === 'global') return project.policy.workbench?.globalRule;
  if (scope.startsWith('group:')) return project.policy.workbench?.memberships?.[scope.slice(6)]?.rule;
  return undefined;
}

function ensureFilterDraft(scope, groupObj = null) {
  if (!Object.hasOwn(filterDrafts, scope)) {
    const rule = scopeExistingRule(scope);
    const groupName = scope.startsWith('group:') ? scope.slice(6) : null;
    const legacy = groupObj ? groupObj.membership?.rule === undefined && !!groupObj.setting?.match?.anyOf.length : false;
    filterDrafts[scope] = ensureUnifiedDraft(openFilter(rule, groupName, legacy, null));
  }
  return filterDrafts[scope];
}

function isFilterScopeDirty(scope) {
  const draft = filterDrafts[scope];
  const groupName = scope.startsWith('group:') ? scope.slice(6) : null;
  const existing = scopeExistingRule(scope);
  if (groupName && Object.hasOwn(groupAutoEnabledDraft, groupName)) {
    if (groupAutoEnabledDraft[groupName] !== Boolean(existing)) return true;
  }
  if (!draft) return false;
  if (hasPendingEntryText(draft)) return true;
  try {
    const nextTree = filterTree(draft);
    const prevTree = existing ?? { op: 'and', items: [] };
    return JSON.stringify(nextTree) !== JSON.stringify(prevTree);
  } catch {
    return true;
  }
}

function stagedEntries(data = picture()) {
  const list = [];
  if (isFilterScopeDirty('global')) {
    const evalRes = evaluateFilterDraft('global', ensureFilterDraft('global'), data);
    list.push({
      id: 'filter:global',
      kind: 'filter',
      scope: 'global',
      label: '全局筛选条件待应用',
      view: 'node',
      nodeSub: 'filter',
      valid: Boolean(evalRes?.valid),
    });
  }
  const groupNames = new Set([
    ...Object.keys(filterDrafts).filter(k => k.startsWith('group:')).map(k => k.slice(6)),
    ...Object.keys(groupAutoEnabledDraft),
  ]);
  for (const gName of groupNames) {
    const scope = 'group:' + gName;
    if (!isFilterScopeDirty(scope)) continue;
    const gObj = data.byKey.get(scope);
    const disabledAuto = Object.hasOwn(groupAutoEnabledDraft, gName) && groupAutoEnabledDraft[gName] === false;
    const valid = disabledAuto ? true : Boolean(evaluateFilterDraft(scope, ensureFilterDraft(scope, gObj), data)?.valid);
    list.push({
      id: 'filter:' + scope,
      kind: 'filter',
      scope,
      groupName: gName,
      label: `策略组「${gName}」自动筛选待应用`,
      view: 'group',
      groupKey: scope,
      valid,
    });
  }
  if (matrix) {
    list.push({
      id: 'matrix',
      kind: 'matrix',
      label: '总览矩阵修改待应用',
      view: 'matrix',
      valid: !matrixConflict(matrix.next, data),
    });
  }
  if (hasTemplateTextEdit()) {
    list.push({
      id: 'template',
      kind: 'template',
      label: 'YAML 模板原文待检查或应用',
      view: 'template',
      valid: false,
    });
  }
  for (const [id, val] of Object.entries(inlineNodeNameDraft)) {
    const res = data.byKey.get(id);
    if (res && val !== named(res)) {
      list.push({
        id: 'node-name:' + id,
        kind: 'node-name',
        nodeKey: id,
        label: `节点「${named(res)}」改名待确认`,
        view: 'node',
        nodeSub: 'list',
        valid: false,
      });
    }
  }
  return list;
}

function isStagedOnCurrentScreen(entry) {
  if (!entry) return false;
  if (entry.kind === 'filter') {
    if (entry.scope === 'global') return view === 'node' && nodeSub === 'filter';
    return view === 'group' && groupKey === entry.groupKey && Boolean(groupFilterOpen[entry.groupName]);
  }
  if (entry.kind === 'matrix') return view === 'matrix';
  if (entry.kind === 'template') return view === 'template';
  if (entry.kind === 'node-name') return view === 'node' && nodeSub === 'list' && nodeKey === entry.nodeKey;
  return false;
}

function jumpToStaged(entry) {
  if (!entry) return;
  panel = null;
  if (entry.kind === 'filter') {
    if (entry.scope === 'global') {
      view = 'node';
      nodeSub = 'filter';
    } else {
      view = 'group';
      groupKey = entry.groupKey;
      groupFilterOpen[entry.groupName] = true;
    }
  } else if (entry.kind === 'matrix') {
    view = 'matrix';
  } else if (entry.kind === 'template') {
    view = 'template';
  } else if (entry.kind === 'node-name') {
    view = 'node';
    nodeSub = 'list';
    nodeKey = entry.nodeKey;
  }
  setNotice(`已定位到「${entry.label}」，请点击应用或放弃修改。`, 'info');
}

function applySingleStaged(entry) {
  if (!entry || !entry.valid) return false;
  if (entry.kind === 'filter') {
    const scope = entry.scope;
    const groupName = scope.startsWith('group:') ? scope.slice(6) : null;
    if (groupName && groupAutoEnabledDraft[groupName] === false) {
      delete filterDrafts[scope];
      delete groupAutoEnabledDraft[groupName];
      if (scopeExistingRule(scope)) {
        commitEdit(filteredProject(scope, null), { title: '关闭自动添加', target: groupName });
      }
      return true;
    }
    const fd = ensureFilterDraft(scope);
    const rule = filterTree(fd);
    if (hasIncompleteTree(rule)) return false;
    conditionPredicate(rule);
    delete filterDrafts[scope];
    if (groupName) delete groupAutoEnabledDraft[groupName];
    const existing = scopeExistingRule(scope);
    if (JSON.stringify(rule) !== JSON.stringify(existing)) {
      commitEdit(filteredProject(scope, rule), {
        title: scope === 'global' ? '应用全局筛选' : '应用自动添加条件',
        target: scope === 'global' ? '全局筛选' : groupName,
      });
    }
    return true;
  }
  if (entry.kind === 'matrix' && matrix) {
    const next = matrix.next;
    matrix = null;
    commitEdit(next, { title: '应用矩阵成员变更', detail: '总览矩阵批量勾选' });
    return true;
  }
  return false;
}

function discardSingleStaged(entry) {
  if (!entry) return;
  if (entry.kind === 'filter') {
    delete filterDrafts[entry.scope];
    if (entry.groupName) delete groupAutoEnabledDraft[entry.groupName];
  } else if (entry.kind === 'matrix') {
    matrix = null;
  } else if (entry.kind === 'template') {
    templateText = project.baseText;
    templateStatus = '';
    templateNextStep = '';
  } else if (entry.kind === 'node-name') {
    delete inlineNodeNameDraft[entry.nodeKey];
  }
}

function stagedReasons() {
  return stagedEntries().map(e => e.label);
}

function previewStagedProject(base = project, entries = stagedEntries()) {
  let next = base;
  for (const entry of entries) {
    if (!entry?.valid || entry.kind !== 'filter') continue;
    const scope = entry.scope;
    const groupName = scope.startsWith('group:') ? scope.slice(6) : null;
    if (groupName && groupAutoEnabledDraft[groupName] === false) {
      next = filteredProject(scope, null);
      continue;
    }
    const fd = ensureFilterDraft(scope);
    const rule = filterTree(fd);
    if (!hasIncompleteTree(rule)) {
      next = changePolicy(next, (_policy, settings) => {
        if (groupName) {
          membership(settings, groupName).rule = rule;
          completeBlankImport(next, settings, groupName);
        } else if (rule && !(rule.op === 'and' && !rule.items.length)) settings.globalRule = rule;
        else delete settings.globalRule;
      });
    }
  }
  return next;
}

function guardStaged(actionLabel = '继续操作', afterAction = null) {
  const pending = stagedEntries();
  if (!pending.length) return false;
  if ((afterAction === 'save' || afterAction === 'save-and-refresh') &&
      pending.every(e => e.valid && e.kind === 'filter' && isStagedOnCurrentScreen(e))) {
    for (const entry of pending) applySingleStaged(entry);
    return false;
  }
  setNotice(`请先应用或放弃当前暂存编辑（${pending.map(e => e.label).join('、')}），再${actionLabel}。`, 'warn');
  if (afterAction === 'save' || afterAction === 'save-and-refresh') {
    panel = { type: 'staged-review', center: true, actionLabel, afterAction };
  }
  render();
  return true;
}

async function pairJournalState(loaded, key) {
  const journal = readPairJournal(localStorage, key);
  if (!journal) return null;
  const active = loaded.active;
  if (journal.profileId !== active.profileId || journal.policyFile !== active.policyFile || journal.templateFile !== active.templateFile) {
    return { type: 'unknown', journal };
  }
  const parsedPolicy = parsePolicy(loaded.policyFile.content);
  const parsedTemplate = parseTemplate(loaded.templateFile.content);
  const policyDigest = await digestIdentity(parsedPolicy);
  const templateDigest = await digestIdentity(parsedTemplate);
  if (policyDigest === journal.targetPolicyDigest && templateDigest === journal.targetTemplateDigest) {
    clearPairJournal(localStorage, key);
    return null;
  }
  if (policyDigest === journal.baselinePolicyDigest && templateDigest === journal.targetTemplateDigest) {
    return { type: 'resume', journal };
  }
  if (policyDigest === journal.baselinePolicyDigest && templateDigest === journal.baselineTemplateDigest) {
    clearPairJournal(localStorage, key);
    return null;
  }
  return { type: 'unknown', journal };
}

async function inspectLocalDraft(loaded, key) {
  localDraftSignature = '';
  try {
    const record = readLocalDraft(localStorage, key);
    if (!record) { localDraft = null; localDraftState = 'none'; return; }
    localDraft = record;
    const workspace = workspaceScope(loaded.active);
    const matches = localDraftMatchesWorkspace(record, workspace) &&
      record.baselinePolicyDigest === await digestIdentity(loaded.policyFile.content) &&
      record.workspace.templateId === await digestIdentity(parseTemplate(loaded.templateFile.content));
    localDraftState = !matches ? 'conflict' : record.candidateTemplateId ? 'template-candidate' : 'ready';
  } catch (error) {
    localDraft = null;
    localDraftState = 'unavailable';
    setNotice([userFailure(error)]);
  }
}

function changeSummary(before, after) {
  return workspaceChanges(before, after, picture(before), picture(after));
}

function workspaceReview() {
  const manual = changeSummary(manualBase(), project);
  const pending = [saved.baseText !== project.baseText && 'YAML 模板',
    JSON.stringify(saved.policy) !== JSON.stringify(project.policy) && '编排方案',
    JSON.stringify(saved.sources) !== JSON.stringify(project.sources) && '离线节点资源'].filter(Boolean);
  const impacts = project.nodeImpact && changeSummary({ ...project, snapshot: project.nodeImpact }, project);
  return `<p class="small">${pending.length ? '待持久化 · ' + esc(pending.join('、')) : '当前没有待写入的输入文件变更'}</p>` +
    (project.importBaseline ? `<p class="small mt1">已导入，尚未保存 · 人工修改 ${manual.length} 项</p>` : '') +
    changesHTML(manual) +
    (impacts?.length ? `<details class="panelbox"><summary>仅节点输入更新造成的编排影响 · ${impacts.length} 项</summary>${changesHTML(impacts)}</details>` : '') +
    (project.importSummary ? memberDecision(project.importSummary) : '') +
    (project.importSummary ? `<div class="mt2">${b('查看模板导入影响', 'import-report', '', 'sm')}</div>` : '') +
    (saved.template && pending.length && project.importBaseline
      ? `<details class="panelbox"><summary>相对已保存输入的影响</summary>${changesHTML(changeSummary(saved, project))}</details>` : '');
}

const baselineOf = ({ policy, template, baseText, sources, snapshot, templateLabel }) =>
  ({ policy, template, baseText, sources, snapshot, templateLabel });

async function updateReview(review, options) {
  const source = project;
  busy = true;
  try {
    const plan = await planTemplateImport(source, review.raw, options);
    if (panel === review) Object.assign(review, { source, plan, options, extracted: !!options.extractedSource });
  } finally { busy = false; }
}

async function applyTemplate(review) {
  if (review.plan.conflicts.length && !review.options.members) return;
  if (review.source !== project) {
    await updateReview(review, { ...review.options, members: undefined });
    setNotice('节点或编排已更新，已重新计算导入结果。请再次核对。', 'warn');
    return;
  }
  const { next, ...summary } = review.plan;
  const previous = manualBase();
  const baseline = JSON.stringify(previous.policy) === JSON.stringify(project.policy) ? next :
    (await planTemplateImport({ ...project, policy: previous.policy }, review.raw, {
      ...review.options,
      members: review.options.members ?? (review.options.intent === 'edit' ? 'keep' : 'file'),
    })).next;
  if (panel !== review || project !== review.source) return;
  panel = null;
  templateCandidateBaseline = review.remoteBaseline ?? null;
  templateText = null;
  focusedRuleId = '';
  templateStatus = '';
  templateNextStep = current ? '请点「保存模板和方案」写入 Sub-Store。' : '可在「订阅输出」查看或导出配置。';
  if (summary.pending.length) templateNextStep = `还有 ${summary.pending.length} 个组待配置，正式订阅保持不变。`;
  pairDownloadConfirmed = false;
  resetStagedInputs();
  const applied = {
    ...next,
    importBaseline: baselineOf(baseline),
    importDetails: summary.details,
    importSummary: { ...summary, extracted: review.extracted },
  };
  groupQuery = '';
  groupType = 'all';
  if (review.extracted) {
    applyResourceUpdate(
      applied,
      '已应用模板并提取离线来源。编辑历史已重置，修改尚未保存。',
      '导入模板并提取节点来源后的基线',
      'warn',
    );
    return;
  }
  const carriedCount = (summary.details ?? []).filter(row => !row.reason && !row.missing?.length && !row.kept && (row.count > 0 || row.converted)).length;
  const blankCount = (summary.details ?? []).filter(row => row.blank && !row.kept && !row.reason && !row.missing?.length).length;
  const detailParts = [
    carriedCount && `${carriedCount} 个组已带入成员`,
    blankCount && `${blankCount} 个空组默认 REJECT 兜底`,
    summary.pending.length && `${summary.pending.length} 个组需核对`,
  ].filter(Boolean);
  commitEdit(applied, {
    title: '应用 YAML 模板',
    target: review.options.label || 'YAML 模板',
    detail: `新增 ${summary.addedGroups.length} 组 · 移除 ${summary.removedGroups.length} 组`,
  }, `已应用模板，包含 ${summary.groupCount} 个策略组${detailParts.length ? `（${detailParts.join('，')}）` : ''} · 尚未保存`, 'warn');
}

function readMainTemplate(text) {
  const raw = parseTemplate(text);
  if (Array.isArray(raw['proxy-groups'])) return raw;
  if (Object.hasOwn(raw, 'proxy-groups')) throw new Error('E_TEMPLATE_STRUCTURE');
  if (raw.kind === 'proxy-workflow-backup' || raw.kind === 'proxy-workflow-standard-draft' ||
      (raw.schemaVersion === 2 && raw.groups && typeof raw.groups === 'object' && !Array.isArray(raw.groups))) {
    throw new Error(current ? 'E_TEMPLATE_POLICY_ONLINE' : 'E_TEMPLATE_POLICY');
  }
  if (Array.isArray(raw.proxies) || raw['proxy-providers']) throw new Error(current ? 'E_TEMPLATE_SOURCES' : 'E_TEMPLATE_NODES');
  if (raw.payload || raw.rules || raw['rule-providers']) throw new Error('E_TEMPLATE_RULES');
  if (['dns', 'tun', 'sniffer', 'port', 'socks-port', 'mixed-port', 'redir-port', 'tproxy-port',
    'allow-lan', 'ipv6', 'mode', 'profile', 'external-controller', 'external-ui', 'proxyflow-overlay'].some(k => Object.hasOwn(raw, k))) {
    throw new Error('E_TEMPLATE_RUNTIME');
  }
  throw new Error('E_TEMPLATE_STRUCTURE');
}

async function stageTemplateText(text, label, remoteBaseline = null, intent = 'import', raw = readMainTemplate(text)) {
  if (stagedEntries().some(entry => entry.kind !== 'template')) {
    setNotice('请先应用或放弃暂存的成员、筛选或命名修改，再检查模板。', 'warn');
    return;
  }
  const source = project;
  const options = { label, text, online: !!current, intent };
  const plan = await planTemplateImport(source, raw, options);
  panel = { type: 'template-review', center: true, raw, options, plan, source, remoteBaseline, parent: null };
}

async function reloadOnlineTemplate() {
  if (!current) throw new Error('E_ONLINE_BINDING');
  if (hasTemplateTextEdit() && !confirm('放弃模板编辑框中尚未检查的文本，读取 Sub-Store 当前模板？')) return;
  const pair = await online.refreshTemplate(current.active);
  if (pair.policyFile.content !== remote.policyFile.content) {
    templateStatus = '远程配置方案已变化；为避免覆盖，请先重新连接并核对。';
    throw new Error('E_ONLINE_CONFLICT');
  }
  templateText = pair.templateFile.content === project.baseText ? null : pair.templateFile.content;
  if (pair.templateFile.content === remote.templateFile.content) {
    templateStatus = '已重新读取 · 与连接时的远程模板一致';
    return;
  }
  templateStatus = '发现 Sub-Store 外部模板修改 · 等待兼容性检查';
  await stageTemplateText(pair.templateFile.content, fileLabel(pair.templateFile), pair, 'edit');
}

function templateImpact(plan) {
  const groupSummary = plan.addedGroups.length || plan.removedGroups.length || plan.clearedSettings
    ? `<p><b>${plan.addedGroups.length}</b> 个新增组 · <b>${plan.removedGroups.length}</b> 个移除组 · <b>${plan.clearedSettings}</b> 个组的原方案设置待重建</p>`
    : '';
  const detailItems = plan.details.map(detail => `<details class="panelbox"><summary>${esc(detail.group)} · ${detail.reason || detail.missing.length ? '需配置' : detail.kept ? '沿用原编排' :
    detail.converted ? '可转换为自动条件' : detail.count ? detail.count + ' 项显式成员' : detail.blank ? '空组 · 生成时自动 REJECT 兜底' : '清理未生效字段'}</summary>
    ${detail.automatic.length ? `<p class="small mt1">${esc(detail.automatic.join('、'))}</p>` : ''}
    ${detail.reason ? `<p class="small mt1">${esc(detail.reason)}</p>` : ''}
    ${detail.result && (!plan.conflicts.length || plan.members) ? `<p class="small mt1">${esc(describeMembers(detail.result))}</p>` : ''}
    ${detail.bound.map(ref => `<p class="small mt1">将绑定 ${esc(ref.name)} · ${esc(ref.sources.join('、') || '来源未知')}</p>`).join('')}
    ${detail.missing.length ? `<p class="small mt1">待绑定 · ${esc(detail.missing.map(ref => ref.name).join('、'))}</p>` : ''}</details>`).join('');
  const detailsBlock = !detailItems ? ''
    : (plan.details.length > 3 || plan.conflicts?.length)
      ? `<details class="panelbox import-review"><summary>查看全部 ${plan.details.length} 个策略组明细</summary><div class="stack-sm mt2">${detailItems}</div></details>`
      : detailItems;
  const parts = [
    groupSummary,
    plan.addedGroups.length ? `<p class="small">新增组 · ${esc(plan.addedGroups.join('、'))}</p>` : '',
    plan.removedGroups.length ? `<p class="small">移除 · ${esc(plan.removedGroups.join('、'))}</p>` : '',
    plan.renamedGroups?.length ? `<p class="small">明确迁移 · ${plan.renamedGroups.map(([a, bName]) => esc(a) + ' → ' + esc(bName)).join('、')}</p>` : '',
    ...(plan.referenceChanges ?? []).map(({ parent, child, target }) =>
      `<p class="small">${target === null ? '移除子组引用' : '迁移子组引用'} · ${esc(parent)} → ${esc(child)}${target === null ? '' :
        target === child ? '（保留别名）' : '，改为 ' + esc(target)}</p>`),
    ...(plan.referenceWarnings ?? []).map(text => `<p class="small pendingtext">${esc(text)}</p>`),
    plan.unbound.length ? `<p class="small pendingtext">组前置需重新绑定 · ${esc([...new Set(plan.unbound)].join('、'))}</p>` : '',
    plan.providers ? `<p class="small">移除 ${plan.providers} 个节点 Provider 的声明及独立更新、覆盖和健康检查。按组处置受影响的成员。</p>` : '',
    plan.staticCount ? `<p class="small">${plan.staticCount} 个原始节点从模板移除。${plan.extracted ? '已选为独立离线来源。' : '使用工作区独立资源核对。'}</p>` : '',
    plan.legacyRules ? '<p class="small">现在会保留模板原有的分流规则。如果要拒绝未匹配的连接，请在 rules 末尾自行添加 MATCH,REJECT。</p>' : '',
    plan.nativeNames.length ? `<p class="small">原生字段按名称引用 · ${esc(plan.nativeNames.join('、'))}。</p>` : '',
    detailsBlock,
  ].filter(Boolean);
  return parts.length ? `<div class="stack-sm">${parts.join('')}</div>` : '';
}

const diagnosticList = (items, data) => diagnosticHTML(items, data).trim();
const canOpen = resource => ['node', 'line', 'group'].includes(resource?.kind);
const privateFiles = '完整 YAML、备份、草稿及原生文件可能包含订阅地址、连接凭据、DNS 配置或管理密钥，请私密保管。';
const singleEditor = '请只在一个页面编辑此工作区（请勿同时在多台设备编辑），并暂停其他写入工具，以免互相覆盖。';

function installationSize(patch = false) {
  const policyText = stringify(project.policy);
  const requests = patch
    ? [['配置方案', byteSize(JSON.stringify({ content: policyText }))]]
    : [['配置方案', nativeFileRequestBytes(policyText)], ['YAML 模板', nativeFileRequestBytes(project.baseText)]];
  const large = requests.filter(([, bytes]) => bytes > nativeDefaultBytes);
  if (!large.length) return '';
  const sizes = large.map(([label, bytes]) => label + '约 ' + (bytes / nativeDefaultBytes).toFixed(2) + ' MiB').join('，');
  return `<div class="path warn-banner">预计 ${patch ? '在线保存' : 'Files 安装'}请求为 ${sizes}，超过 Sub-Store 默认的 1 MiB。此部署限额未知。离线导出及备份按工作台自身限额校验。</div>`;
}

function frontChoice(item, draft, data) {
  const owner = draft.nodeId;
  const pending = item.reason === 'GLOBAL_FILTER' && draft.type === 'line' && !draft.legacy && isStandard(project.policy);
  if (item.role === 'blocked') return '前置与落地用途冲突';
  if (item.reason === 'AUTO_EXCLUDED') return '已自动排除（公告/非代理条目）';
  if (item.reason === 'UPSTREAM_REJECTED') return '已被来源排除';
  if (item.role === 'landing' || item.id && item.id === owner || item.kind === 'line' || item.kind === 'builtin') return '不可作为固定前置';
  if (item.kind === 'node' && !item.id) return '此协议缺少稳定身份';
  const seen = new Set();
  const dialers = new Map(data.dialers);
  let hasRealProxy = false;
  const queue = [{ member: item, path: [named(item)] }];
  for (let i = 0; i < queue.length; i++) {
    const { member, path } = queue[i];
    if (!member) return `前置路径含不可用成员（路径：${path.join(' → ')}）`;
    if (member.kind === 'builtin') {
      return `前置路径含内置出站「${member.name}」（路径：${path.join(' → ')}）`;
    }
    if ((member.reason && !(pending && member === item)) || ['direct', 'reject', 'dns', 'rematch'].includes(member.protocol) || (member.id && member.id === owner)) {
      return `前置路径含不可用成员「${named(member)}」（路径：${path.join(' → ')}）`;
    }
    if (seen.has(member.key)) continue;
    seen.add(member.key);
    if (member.kind === 'group') {
      if (member.dynamic) return `前置路径含动态策略组「${member.name}」（路径：${path.join(' → ')}）`;
      if (!member.members.length) {
        if (path.length > 1 && member.emptyFallback === 'REJECT') continue;
        return path.length === 1
          ? '前置组需要可核对的固定成员'
          : `前置路径含空策略组「${member.name}」（路径：${path.join(' → ')}）`;
      }
      for (const nextName of member.members) {
        queue.push({ member: data.activeByName.get(nextName), path: [...path, nextName] });
      }
    } else {
      hasRealProxy = true;
      const target = dialers.get(named(member));
      if (target) queue.push({ member: data.activeByName.get(target), path: [...path, target] });
    }
  }
  if (item.kind === 'group' && !hasRealProxy) {
    return '前置组当前暂无可用代理成员（下级均为兜底空组），请先为任一子组添加节点';
  }
  return '';
}

function pendingFilterReplacement(group) {
  if (!group || !project.policy.workbench?.pendingImport?.includes(group.name)) return false;
  const detail = project.importDetails?.find(row => row.group === (group.base ?? group.name));
  return !!detail?.automatic?.length && !detail.missing.length && !detail.blank;
}

function filteredProject(scope, rule) {
  return changePolicy(project, (_policy, settings) => {
    if (scope.startsWith('group:')) {
      const groupName = scope.slice(6);
      if (rule) {
        membership(settings, groupName).rule = rule;
        completeBlankImport(project, settings, groupName);
      } else if (settings.memberships?.[groupName]) delete settings.memberships[groupName].rule;
    } else if (rule && !(rule.op === 'and' && !rule.items.length)) settings.globalRule = rule;
    else delete settings.globalRule;
  });
}

function evaluateFilterDraft(scope, draft, data) {
  let error = '';
  let rows = [];
  let summaryNote = '';
  let impacts = [];
  let diagnostics = '';
  let valid = true;
  const rawNodes = project.snapshot?.nodes ?? [];
  const sources = [...new Set([
    ...rawNodes.map(n => n?.sourceId).filter(Boolean),
    ...data.nodes.flatMap(sourceIdsOf),
  ])].sort().map(id => option(id));
  for (const id of draft.sources ?? []) if (!sources.some(([key]) => key === id)) sources.push(option(id, id + '（未出现）'));
  const groupName = scope.startsWith('group:') ? scope.slice(6) : null;
  const group = groupName ? data.byKey.get('group:' + groupName) : null;
  try {
    const rule = filterTree(draft);
    if (hasIncompleteTree(rule)) throw new Error('E_FILTER_CONDITION');
    const check = conditionPredicate(rule);
    const proposed = filteredProject(scope, rule);
    const computed = picture(proposed);
    if (!group) {
      // Global filter previews per raw subscription observation using the shared Core evaluation,
      // preserving raw name & source while surfacing custom effective names and merged-source matches.
      rows = (computed.observations ?? []).filter(obs => obs.reason !== 'AUTO_EXCLUDED').map(obs => {
        const meta = obs.customName && obs.customName !== obs.name
          ? `原始名称：${obs.name}`
          : (!obs.reason && obs.representativeName && obs.representativeName !== obs.name ? `代表名：${obs.representativeName}` : '');
        return {
          name: obs.customName ?? obs.name,
          meta,
          source: obs.sourceId ?? '',
          keepLabel: obs.globalAllowed ? '保留（例外放行）' : obs.frontTransitKept ? '保留（仅前置跳板）' : obs.mergedSourceMatch ? '保留（合并来源命中）' : '保留',
          reason: obs.reason === 'UPSTREAM_REJECTED' ? '上游已拒绝'
            : obs.reason === 'GLOBAL_FILTER'
              ? (obs.connectionFiltered ? '同连接受全局筛选排除'
                : obs.customNameFiltered ? '按当前生效名称排除' : '不符合所设条件')
              : '',
        };
      });
      const keptEffective = computed.nodes.filter(n => !n.reason).length;
      const hasMergedMatch = (computed.observations ?? []).some(obs => !obs.reason && obs.mergedSourceMatch);
      summaryNote = `按原始订阅记录逐条筛选（共 ${rows.length} 条记录，去重后 ${keptEffective}/${computed.nodes.filter(n => n.reason !== 'AUTO_EXCLUDED').length} 个有效身份保留${hasMergedMatch ? '，含跨来源合并命中' : ''}）；应用后才更新当前编辑。`;
    } else {
      rows = data.nodes.filter(node => node.reason !== 'AUTO_EXCLUDED').map(node => ({
        name: named(node),
        source: from(node),
        reason: node.reason === 'UPSTREAM_REJECTED' ? '上游已拒绝' :
          memberRestriction(data, group, node, false) || (!check({ ...node, name: named(node) }) ? '不符合所设条件' :
            group?.setting?.exclude?.includes(node.id) ? '已人工排除' : ''),
      }));
    }
    impacts = workspaceChanges(project, proposed, data, computed)
      .filter(change => change.relation === 'member' || change.relation === 'dialer');
    const old = new Set(data.diagnostics.map(item => JSON.stringify(item)));
    const added = computed.diagnostics.filter(item => !old.has(JSON.stringify(item)));
    const invalid = added.filter(item => item.code === 'E_POLICY_SCHEMA');
    if (invalid.length) {
      valid = false;
      error = diagnosticList(invalid, data);
    }
    diagnostics = diagnosticList(added.filter(item => item.code !== 'E_POLICY_SCHEMA'), data);
  } catch (failure) {
    valid = false;
    error = diagnosticList([userFailure(failure)]);
    rows = (!group ? rawNodes : data.nodes).map(node => ({
      name: group ? named(node) : (node?.name ?? ''),
      source: group ? from(node) : (node?.sourceId ?? ''),
      reason: '待条件完整后计算',
    }));
  }
  return { choicesFor: data.nodes.filter(n => n.reason !== 'AUTO_EXCLUDED' && n.reason !== 'UPSTREAM_REJECTED' && (!group || !n.reason)), sources, rows, summaryNote, error, impacts: impacts.length ? changesHTML(impacts) : '', diagnostics, valid };
}

function captureScrollAnchor(el) {
  if (!(el instanceof Element)) return;
  const mainEl = root.querySelector('.workspace-main');
  if (!mainEl || !mainEl.contains(el) || el.closest('.sidelist, .overlay')) return;
  const anchorHost = el.closest('[data-anchor]');
  let selector = '';
  let targetEl = el;
  if (anchorHost) {
    selector = '[data-anchor="' + CSS.escape(anchorHost.dataset.anchor) + '"]';
    targetEl = anchorHost;
  } else if (el.dataset?.field) {
    selector = '[data-field="' + CSS.escape(el.dataset.field) + '"]';
  } else if (el.dataset?.act) {
    selector = '[data-act="' + CSS.escape(el.dataset.act) + '"][data-id="' + CSS.escape(el.dataset.id ?? '') + '"]';
  }
  if (!selector) return;
  pendingScrollAnchor = {
    selector,
    offsetTop: targetEl.getBoundingClientRect().top - mainEl.getBoundingClientRect().top,
  };
}

function setNotice(content, tone = 'info', autoHideMs) {
  if (!content) { notice = null; return; }
  if (Array.isArray(content)) {
    tone = content.some(item => item?.severity === 'error') ? 'error' : 'warn';
  }
  const persistent = ['warn', 'error', 'progress'].includes(tone);
  notice = { content, tone: tone === 'progress' ? 'info' : tone, autoHideMs: autoHideMs ?? (persistent ? 0 : 6000) };
}

function syncNoticeTimer(autoHideMs) {
  const key = notice;
  if (key === lastNoticeKey) return;
  lastNoticeKey = key;
  if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
  if (key && autoHideMs > 0) {
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      if (!noticeHovered && lastNoticeKey === key) {
        notice = null;
        lastNoticeKey = null;
        render();
      }
    }, autoHideMs);
  }
}

function pendingGenerationCardHTML(data = null) {
  if (!current || !pendingGeneration) return '';
  const pg = pendingGeneration;
  const startedLabel = new Date(pg.startedAt).toLocaleTimeString('zh-CN');
  const lastCheckLabel = pg.lastCheckedAt ? new Date(pg.lastCheckedAt).toLocaleTimeString('zh-CN') : '';
  const logCount = Array.isArray(pg.logs) ? pg.logs.length : 0;
  const logsHtml = logCount
    ? `<div class="run-log-list" data-testid="run-log-list" data-run-id="${esc(pg.requestId)}" tabindex="0" aria-label="本次运行记录">${pg.logs.map(entry => {
      const t = entry.t ? new Date(entry.t).toLocaleTimeString('zh-CN') : '';
      return `<div class="run-log-item"><span class="run-log-time">${esc(t)}</span><span>${esc(entry.text)}</span></div>`;
    }).join('')}</div><button type="button" class="btn ghost sm mt1" hidden data-act="latest-run-log">跳到最新日志</button>`
    : '';
  const progressLabel = pg.trackingUnavailable || !pg.autoPoll ? '上次同步的进度' : '当前进度';
  const runHistory = logsHtml ? `<p class="small muted">运行记录 · 关键阶段与事件</p>${logsHtml}` : '';
  const pct = pg.completed ? 100
    : pg.phase === 'compiling' ? 96
    : pg.phase === 'self' ? 84 + Math.round(10 * pg.done / Math.max(pg.total, 1))
    : pg.phase === 'intel' ? (pg.total > 0 ? Math.min(84, 55 + Math.round((pg.done / pg.total) * 29)) : 65)
    : pg.phase === 'eip' ? (pg.total > 0 ? Math.min(54, 15 + Math.round((pg.done / pg.total) * 39)) : 25)
    : 10;

  if (pg.failed) {
    return `<div class="bg-wait-card failed" data-testid="bg-generation-card" role="alert">
      <div class="row between wrap">
        <strong>${pg.kind === 'refresh-nodes' ? '节点刷新失败' : '正式订阅生成失败'}</strong>
        <span class="badge error">${esc(pg.errorCode || '执行失败')}</span>
      </div>
      <p class="small">${esc(pg.message || (pg.errorCode ? feedbackText(pg.errorCode) : 'Sub-Store 后台执行中止，请核对订阅来源与配置检查。'))}</p>
      <p class="small muted">${pg.platform ? '下载完成前请保持页面打开。' : '切到后台时暂停显示进度，返回后自动核对。请保留此标签页。'}</p>
      ${runHistory}
      <div class="row wrap">
        ${pg.errorCode === '工作区已更新' ? '' : pg.kind === 'refresh-nodes'
          ? b('重新刷新节点', 'refresh-nodes', '', 'primary sm', busy)
          : b('重新生成', pg.platform ? 'generate-platform' : 'generate', pg.platform || '', 'primary sm', busy || dirty() || needsPair() || templateMismatch)}
        ${b('关闭提示', 'dismiss-bg-generation', '', 'ghost sm')}
      </div>
    </div>`;
  }
  if (pg.completed) {
    const doneClock = new Date(pg.completedAt).toLocaleTimeString('zh-CN');
    const outFileName = current?.active?.outputFile || 'Output';
    const countText = data ? ` · 共 ${data.nodes.length} 个节点 / ${data.groups.length} 个策略组` : '';
    const readyTitle = pg.platform ? 'OpenClash YAML 已生成' : pg.kind === 'refresh-nodes'
      ? (pg.nodesReady ? `节点已于 ${doneClock} 更新到本页` : `节点已于 ${doneClock} 刷新并缓存`)
      : '正式订阅已在 Sub-Store 生成';
    const readyDesc = pg.platform ? '已生成完整配置，可导入 OpenClash。' : pg.kind === 'refresh-nodes'
      ? (pg.message || (pg.nodesReady
        ? '本页节点已更新，未保存的修改已保留。'
        : '后台已缓存最新节点。点「从缓存读取节点」即可更新本页。'))
      : `修订 ${saved.policy.revision}${countText} · 已于 ${doneClock} 写入 Sub-Store 输出文件「${outFileName}」。使用 Gist 等同步服务时，请先在 Sub-Store「同步」中发布，再刷新客户端订阅${pg.yamlReady ? '。本页可预览或下载完整 YAML' : ''}。`;
    const collapsedLogsHtml = logCount
      ? `<details class="run-log-details"><summary>查看本次运行记录（${logCount} 条）▾</summary>${logsHtml}</details>`
      : '';
    return `<div class="bg-wait-card done" data-testid="bg-generation-card" role="status">
      <div class="row between wrap">
        <div class="bg-wait-ready-head"><span class="bg-wait-ready-icon">${icon('check')}</span><strong>${esc(readyTitle)}</strong></div>
        <span class="badge good">已就绪</span>
      </div>
      <p class="small">${esc(readyDesc)}</p>
      ${collapsedLogsHtml}
      ${pg.platform || pg.kind === 'refresh-nodes' || (pg.kind === 'generate' && !pg.yamlReady) ? `<div class="row wrap">
        ${pg.platform ? b('再次下载 YAML', 'download-platform', '', 'sm') : ''}
        ${pg.kind === 'generate' && !pg.yamlReady ? b('拉取完整 YAML 到本页', 'generate-fast', '', 'sm', busy || dirty() || needsPair() || templateMismatch) : ''}
        ${pg.kind === 'refresh-nodes' && !pg.nodesReady ? b('从缓存读取节点', 'refresh-nodes-fast', '', 'primary sm', busy) : ''}
        ${b('关闭提示', 'dismiss-bg-generation', '', 'ghost sm')}
      </div>` : ''}
    </div>`;
  }
  if (pg.inFlight) {
    return `<div class="bg-wait-card running" data-testid="bg-generation-card" role="status">
      <div class="row between wrap">
        <strong>${pg.kind === 'refresh-nodes' ? '正在刷新订阅节点…' : '正在生成正式订阅…'}</strong>
        <span class="badge info">正在更新进度</span>
      </div>
      <div class="run-progress-track"><div class="run-progress-fill" style="width:${pct}%"></div></div>
      <p class="small"><strong>${pg.progressText ? progressLabel : '当前进度'}</strong> · ${esc(pg.progressText || pg.message || `${startedLabel} 开始，等待后台返回进度。`)}</p>
      ${pg.progressText && pg.message !== pg.progressText ? `<p class="small muted">${esc(pg.message)}</p>` : ''}
      ${runHistory}
    </div>`;
  }
  return `<div class="bg-wait-card" data-testid="bg-generation-card" role="status">
    <div class="row between wrap">
      <strong>${pg.trackingUnavailable ? '正在重新连接 Sub-Store' : '等待确认后台结果'}</strong>
      <span class="badge warn">${pg.autoPoll ? '持续自动追踪中' : '已暂停自动追踪'}</span>
    </div>
    <div class="run-progress-track"><div class="run-progress-fill" style="width:${pct}%"></div></div>
    <p class="small">${esc(startedLabel)} 开始${pg.kind === 'refresh-nodes' ? '刷新节点' : '生成订阅'}。网页连接已断开，后台可能仍在运行。可点「立即刷新进度」核对结果。</p>
    ${pg.progressText ? `<p class="small"><strong>${progressLabel}${lastCheckLabel ? '（' + esc(lastCheckLabel) + ' 同步）' : ''}</strong> · ${esc(pg.progressText)}</p>` : ''}
    ${pg.message && pg.message !== pg.progressText ? `<p class="small muted">${esc(pg.message)}</p>` : ''}
    ${runHistory}
    <div class="row wrap">
      ${b(pg.checking ? '正在检查…' : '立即刷新进度', 'check-bg-generation', '', 'primary sm', busy || pg.checking)}
      ${b(pg.autoPoll ? '暂停自动追踪' : '恢复自动追踪', 'toggle-bg-poll', '', 'sm', busy)}
      ${b('关闭提示', 'dismiss-bg-generation', '', 'ghost sm')}
    </div>
  </div>`;
}

function engineHealthBannerHTML(data) {
  const banners = [];
  const eng = project.policy.workbench?.engine;
  const engineExpected = !eng || eng.enableIPLens !== false || eng.enableNodeForm !== false;
  if (current && engineStudio.binding?.hasEngineOperator === false && engineExpected) {
    const canRepair = Boolean(engineStudio.binding?.canRepairEngine);
    const repairLabel = engineStudio.binding?.repairReason === 'disabled' ? '一键重新启用引擎脚本' : '一键修复组合引擎脚本';
    banners.push(`<div class="path error-banner" data-testid="missing-engine-op-banner" role="alert">
      <div class="row between wrap">
        <div class="grow">
          <strong>组合中未检测到有效的 ProxyFlow 命名与检测脚本</strong>
          <div class="small mt1">组合订阅「${esc(current.active.collection)}」中的脚本可能缺失或已停用。节点重命名、IP 评分和免测标记暂不可用。${canRepair ? ' 可按原顺序恢复引擎，保留现有订阅来源。' : ' 无法核对备份或脚本位置，请先在 Sub-Store 检查组合中的操作顺序。'}</div>
        </div>
        <div class="row wrap">
          ${canRepair ? b(repairLabel, 'repair-engine-operator', '', 'primary sm', busy) : ''}
          ${b('前往命名与检测', 'view', 'engine', 'sm')}
          ${b('系统设置', 'view', 'settings', 'ghost sm')}
        </div>
      </div>
    </div>`);
  }
  const pool = data.nodes.filter(item => item.reason !== 'AUTO_EXCLUDED' && item.reason !== 'UPSTREAM_REJECTED');
  const measurable = pool.filter(item => item.detection?.status !== 'exempt');
  if (measurable.length && measurable.every(item => item.reason === 'GLOBAL_FILTER' &&
      (!item.attributes?.grade || item.attributes.grade === 'unknown'))) {
    banners.push(`<div class="path warn-banner" data-testid="zero-rated-filter-banner" role="alert">
      <div class="row between wrap">
        <div class="grow">
          <strong>${measurable.length} 个节点暂无评级，已被全局筛选排除</strong>
          <div class="small mt1">${data.startingDetection
            ? '请先保存检测设置，再刷新订阅节点。'
            : '请核对筛选条件和检测结果。'} 可先创建链式线路。使用这些节点的线路会暂停，待节点通过筛选后再加入订阅。</div>
        </div>
        <div class="row wrap">
          ${b('查看已排除节点', 'browse-excluded-source', '', 'sm')}
          ${b('调整全局筛选', 'node-sub-open', 'filter', 'sm')}
        </div>
      </div>
    </div>`);
  }
  const failed = pool.filter(n => n.detection?.status === 'failed');
  if (failed.length) {
    const kept = failed.filter(n => !n.reason).length;
    const retry = failed.filter(n => n.id);
    const enabled = saved?.policy?.workbench?.engine?.enableIPLens !== false && engineStudio.binding?.hasEngineOperator !== false;
    banners.push(`<div class="path info-banner" data-testid="failed-probes">
      <div class="row between wrap">
        <strong>${failed.length} 个节点未获取到出口 IP · 当前筛选保留 ${kept} 个，排除 ${failed.length - kept} 个</strong>
        ${current && enabled ? Array.from({ length: Math.ceil(retry.length / 50) }, (_, i) =>
          b(retry.length <= 50 ? '只重测失败的节点' : `重试第 ${i * 50 + 1}–${Math.min(retry.length, i * 50 + 50)} 个`, 'retry-failed', String(i * 50), 'sm', busy)).join('') : ''}
      </div>
      <details class="mt1"><summary class="small">查看节点与原因</summary>
        <div class="small">服务器检测失败时，本地客户端仍可能连通。${current && !enabled ? '请先启用并保存 IP 检测设置。' : ''}</div>
        ${failed.map(n => `<div class="row between wrap mt1"><span>${esc(named(n))}</span>
          <span class="small">${esc(probeFailureText(n.detection) || '未获得出口 IP')} · ${n.reason ? '已排除' : '已保留'}</span></div>`).join('')}
      </details>
    </div>`);
  }
  const existingExemptSources = new Set(
    String(project.policy.workbench?.engine?.iplens?.exemptSources || '')
      .split(/[,，\n|]+/)
      .map(s => s.trim())
      .filter(Boolean),
  );
  const srcFailStats = new Map();
  for (const item of pool) {
    for (const s of sourceIdsOf(item)) {
      if (!s || existingExemptSources.has(s)) continue;
      if (!srcFailStats.has(s)) srcFailStats.set(s, { total: 0, failed: 0 });
      const rec = srcFailStats.get(s);
      rec.total++;
      if (item.detection?.status === 'failed') rec.failed++;
    }
  }
  const failingSources = [...srcFailStats.entries()]
    .filter(([, st]) => st.total >= 5 && st.failed / st.total >= 0.8)
    .sort((a, b) => b[1].failed - a[1].failed);
  if (failingSources.length) {
    const [topSrc, topStat] = failingSources[0];
    const moreText = failingSources.length > 1 ? `（另有 ${failingSources.length - 1} 个来源遇到相同问题）` : '';
    banners.push(`<div class="path warn-banner" data-testid="source-timeout-banner" role="status">
      <div class="row between wrap">
        <div class="grow">
          <strong>「${esc(topSrc)}」有 ${topStat.failed} / ${topStat.total} 个节点未获取到出口 IP${moreText}</strong>
          <div class="small mt1">Sub-Store 可能连不上这个机场。请先在本地客户端试用。若本地可用，可将该来源设为免测。免测只跳过检测，全局筛选和用途限制仍然生效。</div>
        </div>
        <div class="row wrap">
          ${b('将该来源加入免测保护', 'quick-exempt-source', topSrc, 'primary sm')}
          ${b('查看已排除节点', 'browse-excluded-source', topSrc, 'sm')}
        </div>
      </div>
    </div>`);
  }
  return banners.join('');
}

function dataBarHTML(data) {
  const observations = project.snapshot?.nodes?.length ?? 0;
  const acceptedCount = data.nodes.filter(item => !item.reason).length;
  const isRefresh = project.snapshot?.kind === 'preview' && !project.snapshot.generation;
  const quality = current && isRefresh && saved?.policy?.workbench?.engine?.enableIPLens !== false &&
    engineStudio.binding?.hasEngineOperator !== false && data.nodes.length
    ? summarizeSnapshotQuality(data.nodes.filter(n => n.reason !== 'AUTO_EXCLUDED')).counts : null;
  const statusShowingError = Array.isArray(notice?.content) && notice.content.length > 0;
  const opHint = nodeOperation?.state === 'loading' ? '正在获取订阅节点…' :
    nodeOperation?.state === 'background' ? '网页请求已断开，正在确认后台刷新结果' :
      nodeOperation?.state === 'failed' && !statusShowingError ? '最近一次获取失败，已保留当前节点和未保存的修改' : '';
  return `<div class="stack-sm">
    <div class="data-bar">
      <div class="grow">
        <div class="data-bar-title">节点数据 · ${isRefresh ? '本次获取' : '上次生成'}${current ? ' ' + helpTip('nodeRefresh', 'bar') : ''}</div>
        <div class="small mt1">${observations} 条记录 · 去重后 ${data.nodes.length} 个节点 · 保留 ${acceptedCount} 个 · ${esc(snapshotLabel())}${isRefresh ? ' · 关闭页面后不保留' : ''}</div>
        ${quality ? `<div class="small mt1" data-testid="refresh-quality-summary">纯净 ${quality.clean} · 正常 ${quality.moderate} · 存疑 ${quality.elevated} · 高风险 ${quality.high_risk} · 未评级 ${quality.unknown} · 探测未通 ${quality.failed} · 免测 ${quality.exempt}
          <div>${esc(qualityFilterSummary(effectiveGlobalRule(project.policy.workbench)))}
            ${nodeSub !== 'filter' ? b('设置全局筛选', 'node-sub', 'filter', 'ghost sm') : ''}</div></div>` : ''}
        ${data.namingPreviewChanged ? '<div class="small mt1 info-text" data-testid="naming-preview-banner">正在预览新名称。保存方案并重新生成订阅后生效。</div>' : ''}
        ${opHint ? `<div class="small mt1 ${nodeOperation.state === 'failed' ? 'error' : 'info-text'}">${esc(opHint)}</div>` : ''}
      </div>
      <div class="row wrap">
        ${current
          ? b('读取上次数据', 'latest', '', '', busy) + b('刷新订阅节点', 'refresh-nodes', '', 'primary', busy)
          : b('管理离线来源', 'node-sub', 'sources', '')}
      </div>
    </div>
    ${current ? `<details class="path" data-testid="advanced-refresh-menu">
      <summary class="small" style="cursor:pointer">精准重测（出口 / 全量）</summary>
      <div class="row between wrap mt1">
        <span class="small">日常刷新会优先用缓存。怀疑机场批量换了 IP，可重测全部出口。只测一个节点，请打开它的「IP 体检报告」，点「重测此节点」。</span>
        <div class="row wrap">
          ${b('重测全部出口（复用情报）', 'refresh-eip-all', '', 'sm', busy)}
          ${b('全量强制重测（含情报）', 'refresh-full-all', '', 'ghost danger sm', busy)}
        </div>
      </div>
    </details>` : ''}
    ${engineHealthBannerHTML(data)}
    ${pendingGenerationCardHTML(data)}
  </div>`;
}

/* ==================== Central Workspace Pages ==================== */

function currentLocationLabel(data) {
  if (view === 'group') {
    const g = data.byKey.get(groupKey);
    return g ? `策略组「${g.name}」` : '策略组';
  }
  if (view === 'node') {
    if (nodeSub === 'lines') {
      const l = data.lines.find(item => item.key === lineKey);
      return l ? `链式线路「${named(l)}」` : '链式线路';
    }
    if (nodeSub === 'list') {
      const n = data.byKey.get(nodeKey);
      return n ? `节点「${named(n)}」` : '节点列表';
    }
    return nodeSub === 'filter' ? '全局筛选' : nodeSub === 'auto' ? '自动排除' : '订阅来源';
  }
  if (view === 'template') return 'YAML 模板';
  if (view === 'engine') return '命名与检测';
  if (view === 'matrix') return '总览矩阵';
  if (view === 'issues') return '配置检查';
  if (view === 'output') return '订阅输出';
  return '系统设置';
}

function pushNav(data) {
  const mainEl = root.querySelector('.workspace-main');
  const focusedRule = view === 'template' ? templateRuleSnapshot(project.template, focusedRuleId) : null;
  navHistory.push({
    label: currentLocationLabel(data),
    view,
    nodeSub,
    groupKey,
    nodeKey,
    lineKey,
    groupUsageOpen: { ...groupUsageOpen },
    groupRulesExpanded: { ...groupRulesExpanded },
    focusedRule,
    templateRulesOpen: view === 'template' ? Boolean(templateRulesOpen || focusedRule) : false,
    templateBaseText: project.baseText,
    scrollTop: mainEl?.scrollTop ?? 0,
  });
  if (navHistory.length > 20) navHistory.shift();
}

function navReturnBarHTML() {
  if (!navHistory.length) return '';
  const prev = navHistory.at(-1);
  return `<div class="nav-return-bar">
    ${b('← 返回 ' + prev.label, 'nav-back', '', 'ghost sm')}
    <span class="small">返回后保留原位置</span>
  </div>`;
}

function groupPage(data, group) {
  const filteredGroups = data.groups.filter(item =>
    (match(item.name, groupQuery) || (item.base && match(item.base, groupQuery))) && (groupType === 'all' || item.type === groupType));
  const listPane = `<aside class="list-pane">
    <div class="list-pane-head">
      <div class="row between"><strong>策略组</strong>${b('＋ 新建', 'newgroup', '', 'ghost sm', !project.template)}</div>
      ${input('groupQuery', groupQuery, '搜索策略组')}
      ${select('groupType', groupType, '筛选策略组类型', [['all', '全部类型'], ...Object.entries(groupTypes)])}
    </div>
    <div class="sidelist">${filteredGroups.map(item =>
      navigation(
        item,
        group?.key === item.key,
        project.policy.workbench?.pendingImport?.includes(item.name) ? '待配置' : item.frontEmptyFallback ? '空前置组 · REJECT 兜底' : item.role === 'front' ? '前置专用' : item.emptyFallback ? '空组 · 生成兜底' : '',
        item.members.length,
        isFilterScopeDirty('group:' + item.name) ? '<span class="navitem-staged-dot">待应用</span>' : '',
      )).join('') || '<div class="empty">暂无策略组</div>'}</div>
    <div class="list-pane-foot">
      <span class="small">${data.groups.length} 个策略组</span>
      ${b('排序', 'groupsort', '', 'ghost sm', data.groups.length < 2)}
    </div>
  </aside>`;

  if (!group) {
    return `<div class="page">
      ${navReturnBarHTML()}
      <div class="page-head"><div><h2>策略组</h2><p>添加成员，设置自动筛选、排序和出站用途。</p></div></div>
      <div class="card"><div class="empty">请先导入 YAML 模板，再配置策略组。 ${b('前往 YAML 模板', 'view-open', 'template', 'ghost sm')}</div></div>
    </div>`;
  }

  const usage = groupUsage(project, data, group.name);
  const pausedInGroup = pausedMembersInGroup(project, data, group);
  const currentRule = group.membership?.rule;
  const autoIds = new Set(group.automatic ?? []);
  const manualNodeIds = new Set(group.included ?? []);
  const fixedSet = new Set(group.fixed ?? []);
  const unstableOrder = group.members.some(name => memberIdentityLimit(data.activeByName.get(name)));
  const pendingImport = project.policy.workbench?.pendingImport?.includes(group.name);
  const originalDetail = project.importDetails?.find(detail => detail.group === (group.base ?? group.name));
  const scope = 'group:' + group.name;
  const filterOpen = !!groupFilterOpen[group.name];
  const autoEnabled = Object.hasOwn(groupAutoEnabledDraft, group.name) ? groupAutoEnabledDraft[group.name] : Boolean(currentRule);
  const groupDraft = filterOpen ? ensureFilterDraft(scope, group) : null;
  const evalFilter = filterOpen && autoEnabled ? evaluateFilterDraft(scope, groupDraft, data) : null;
  const filterDirty = isFilterScopeDirty(scope);
  const groupDiagErrors = data.diagnostics.filter(d => d.severity === 'error' && (d.path === `groups.${group.name}` || d.path === `proxy-groups.${group.name}`));

  const memberInfo = name => {
    const resource = data.activeByName.get(name);
    const isMissingRef = !resource && fixedSet.has(name);
    const inAuto = Boolean(resource?.id && autoIds.has(resource.id));
    const inManual = resource?.id ? manualNodeIds.has(resource.id) : fixedSet.has(name);
    const kindLabel = isMissingRef ? '失效引用（目标组已删除或不存在）'
      : resource?.kind === 'builtin' ? '内置出站'
      : resource?.kind === 'group' ? '策略组'
      : resource?.kind === 'line' ? '链式线路'
      : '节点';
    const sourceTag = isMissingRef ? '需移除' : inAuto && inManual ? '自动匹配 · 已固定在此组' : inAuto ? '自动添加' : '手动添加';
    const extra = resource?.kind === 'node' ? from(resource) : resource?.kind === 'group' ? groupHint(resource) : resource?.description ?? '';
    return { resource, isMissingRef, inAuto, inManual, kindLabel, sourceTag, extra, limit: memberIdentityLimit(resource) };
  };

  const allEntries = group.members.map((name, index) => ({ name, index, ...memberInfo(name) }));
  const missingEntries = allEntries.filter(entry => entry.isMissingRef);
  const autoCount = allEntries.filter(entry => entry.inAuto).length;
  const manualCount = allEntries.filter(entry => entry.inManual).length;
  const isFixedKind = resource => resource?.kind === 'group' || resource?.kind === 'builtin';
  const isFixedEntry = entry => entry.isMissingRef || isFixedKind(entry.resource);
  const groupSortMode = () => {
    const order = group.membership?.order;
    if (Array.isArray(order) && order.length) {
      const hasNonFixed = order.some(ref => {
        if (fixedSet.has(ref)) return false;
        const res = data.byKey.get(ref) ?? data.activeByName.get(ref);
        return !isFixedKind(res);
      });
      if (hasNonFixed) return 'custom';
    }
    const auto = group.membership?.autoOrder;
    if (auto === 'alpha' || auto === 'name') return 'alpha';
    if (auto === 'grade' || auto === 'source') return auto;
    return 'original';
  };
  const currentSortMode = groupSortMode();
  const pinnedOrder = Array.isArray(group.membership?.pinned) ? group.membership.pinned : [];
  const pinnedSet = new Set(pinnedOrder);
  const fixedAllEntries = allEntries.filter(entry => isFixedEntry(entry));
  const nodeAllEntries = allEntries.filter(entry => !isFixedEntry(entry));
  const pinnedAllEntries = currentSortMode !== 'custom'
    ? nodeAllEntries.filter(entry => entry.resource?.id && pinnedSet.has(entry.resource.id))
    : [];
  const unpinnedAllEntries = currentSortMode !== 'custom'
    ? nodeAllEntries.filter(entry => !(entry.resource?.id && pinnedSet.has(entry.resource.id)))
    : nodeAllEntries;
  const partitionedMembers = !group.dynamic && currentSortMode !== 'custom' &&
    ((fixedAllEntries.length > 0 && nodeAllEntries.length > 0) || pinnedAllEntries.length > 0);
  const sortModeLabels = {
    original: '原始顺序',
    alpha: '首字母 / 拼音',
    grade: 'IP 质量优先',
    source: '按来源分组',
    custom: '自定义',
  };
  const sortModeHints = {
    original: '按订阅采集顺序排列 · 点置顶可固定前排，上下移将转为自定义',
    alpha: '按首字母 / 拼音自动排列（新增节点自动归位）· 点置顶可固定前排而不破坏自动排序',
    grade: '按 IP 质量自动排序，免测节点排在最后。手动置顶优先。',
    source: '按来源分组自动排列（新增节点自动归位）· 点置顶可固定前排而不破坏自动排序',
  };
  const visibleEntries = allEntries.filter(entry => {
    const searchHaystack = [entry.name, entry.resource?.kind === 'group' && entry.resource.base, entry.resource?.providerName, ...(entry.resource?.providerNames ?? [])].filter(Boolean).join(' ');
    if (!match(searchHaystack, memberQuery)) return false;
    if (memberTab === 'auto') return entry.inAuto;
    if (memberTab === 'manual') return entry.inManual;
    return true;
  });

  const typeDisplay = `${groupTypes[group.type] ?? group.type} · ${group.type}`;
  const iconSummaryHtml = group.icon
    ? `<span class="small mono icon-url-summary" title="${esc(group.icon)}">${esc(formatIconSummary(group.icon))}</span><span class="badge">${group.iconOverride ? '已覆盖' : '模板'}</span>`
    : `<span class="small muted">${group.iconOverride && group.templateIcon ? '已清除模板图标' : '未设置（可选）'}</span>`;
  const propsBody = `<div class="prop-grid">
    ${propRow('策略组类型 ' + helpTip('groupType', 'g'), `<span class="small mono">${esc(typeDisplay)}</span>${group.dynamic ? b('在模板中维护', 'view', 'template', 'ghost sm') : b('修改类型', 'editgroup-type', group.key, 'ghost sm')}`)}
    ${propRow('出站用途 ' + helpTip('groupRole', 'g'), select('inline-group-role', group.role, '出站用途', [['normal', '不限制（普通策略组）'], ['front', '前置专用']]), 'inline-group-role')}
    <div class="prop-note">${group.role === 'front'
      ? `前置专用组只能添加可作前置的节点或其他前置专用组。要加入普通策略组，请把本组改为「不限制（普通策略组）」。${group.type !== 'select' ? ' 本组会访问测速地址。若前置是无法访问外网的内网专线，建议改用「手动选择」。' : ''}`
      : '普通策略组也能用作前置。只有需要加入「仅前置」节点时，才需要改为「前置专用」。'}</div>
    ${propRow('客户端显示', `<div class="seg" role="group" aria-label="客户端显示">
      <button type="button" data-act="inline-group-hidden" data-id="no" aria-pressed="${!group.hidden ? 'true' : 'false'}" class="${!group.hidden ? 'on' : ''}">显示</button>
      <button type="button" data-act="inline-group-hidden" data-id="yes" aria-pressed="${group.hidden ? 'true' : 'false'}" class="${group.hidden ? 'on' : ''}">隐藏</button>
    </div>`)}
    ${propRow('客户端图标 ' + helpTip('groupIcon', 'g'), `${iconSummaryHtml}${b(group.icon ? '修改图标' : '设置图标', 'editgroup-icon', group.key, 'ghost sm')}`)}
    ${group.dynamic ? '<div class="prop-note">此组为 Mihomo 原生动态组，仅展示可核对的直接引用。</div>' : ''}
  </div>`;

  const usageParts = [
    usage.rules.length ? `${usage.rules.length} 条规则` : '',
    usage.parentGroups.length ? `${usage.parentGroups.length} 个上级组` : '',
    usage.frontLines.length ? `${usage.frontLines.length} 条链式线路` : '',
  ].filter(Boolean);
  const usageOpen = groupUsageOpen[group.name] === true;
  const rulesExpanded = Boolean(groupRulesExpanded[group.name]);
  const ruleLimit = 5;
  const shownRules = rulesExpanded ? usage.rules : usage.rules.slice(0, ruleLimit);
  const hiddenRuleCount = usage.rules.length - shownRules.length;
  const usageRowsHtml = usage.total ? `
    ${shownRules.map(rule => `<div class="item">
      <span class="symbol">${icon('template')}</span>
      <div class="grow">
        <div class="name mono" title="${esc(rule.text)}">${esc(rule.text)}</div>
        <div class="small">${esc(rule.label)}</div>
      </div>
      ${b('定位规则', 'locate-rule', rule.id, 'ghost sm')}
    </div>`).join('')}
    ${hiddenRuleCount > 0 ? `<div class="pad-sm row between">
      <span class="small">已折叠其余 ${hiddenRuleCount} 条规则，保持下方成员编辑触手可及。</span>
      ${b(`展开全部 ${usage.rules.length} 条规则`, 'usage-rules-more', group.name, 'ghost sm')}
    </div>` : (rulesExpanded && usage.rules.length > ruleLimit ? `<div class="pad-sm row between">
      <span class="small">已显示全部 ${usage.rules.length} 条直接规则引用。</span>
      ${b('收起规则列表', 'usage-rules-less', group.name, 'ghost sm')}
    </div>` : '')}
    ${usage.parentGroups.map(parent => `<div class="item">
      <span class="symbol">${icon('group')}</span>
      <div class="grow">
        <div class="name">${esc(parent.name)}</div>
        <div class="small">上级策略组 · 直接作为成员引用</div>
      </div>
      ${b('查看组', 'open', parent.key, 'ghost sm')}
    </div>`).join('')}
    ${usage.frontLines.map(({ line, groups: assignedNames }) => {
      const frontEmpty = Boolean(group.frontEmptyFallback && !line.paused);
      const badge = line.paused
        ? `<span class="badge warn">已暂停 · ${esc(pauseReasonLabels[line.pauseReason] ?? '前置或落地暂不可用')}</span>`
        : frontEmpty
          ? '<span class="badge warn">前置空组 · REJECT</span>'
          : '<span class="badge good">已生效</span>';
      const sub = '用作此线路的前置 · ' + (assignedNames.length ? '已加入 ' + assignedNames.join('、') : '尚未加入策略组');
      return `<div class="item">
        <span class="symbol">${icon('line')}</span>
        <div class="grow">
          <div class="row wrap"><span class="name">${esc(named(line))}</span>${badge}</div>
          <div class="small">${esc(sub)}</div>
        </div>
        ${b('查看线路', 'open-line', line.key, 'ghost sm')}
      </div>`;
    }).join('')}
  ` : `<div class="empty">
    <strong>暂未发现直接引用</strong>
    <p class="small mt1">可在其他策略组里把它添加为成员，或在 YAML 模板中指定规则，也可先留作备用。</p>
    <div class="row mt2" style="justify-content:center">${b('查看模板规则', 'view-template-rules', '', 'ghost sm')}</div>
  </div>`;
  const usageNoteHtml = usage.unverifiable.length
    ? `<div class="pad-sm small pendingtext">有 ${usage.unverifiable.length} 条规则无法确定出站目标，未计入统计。这里只统计 rules 和 sub-rules 中的直接引用，不含 DNS 设置或实际流量。</div>`
    : `<div class="pad-sm small">这里只显示规则、其他策略组和链式线路对本组的直接引用。实际流量取决于客户端的选择和连接情况。</div>`;
  const usageCardHtml = `<details class="card usage-card" data-group-usage="${esc(group.name)}" ${usageOpen ? 'open' : ''}>
    <summary>
      <div class="row"><span>谁在引用本组</span><span class="badge">${usage.total}</span></div>
      <div class="row"><span class="small">${esc(usageParts.join(' · ') || '暂无直接引用')}</span><span class="usage-chevron">${icon('down')}</span></div>
    </summary>
    ${usageRowsHtml}
    ${usageNoteHtml}
  </details>`;

  const autoSummary = group.dynamic ? '由 Mihomo 原生筛选执行' :
    currentRule ? `已启用 · 预计匹配 ${autoIds.size} 个节点${autoIds.size !== autoCount ? ` · 实际自动成员 ${autoCount} 个` : ''}` :
    group.setting?.match?.anyOf.length ? '旧版属性选择器' : '未启用 · 仅手动添加';

  const replaceFilter = autoEnabled && pendingFilterReplacement(group);
  const autoPanelBody = `<div class="pad-sm stack">
    ${pendingImport && originalDetail?.blank ? `<div class="path warn-banner row wrap between">
      <span>该组因模板变更变为空组。请添加成员/自动条件，或确认暂留空组（生成时自动用 REJECT 兜底）。</span>
      <div class="row wrap">
        ${b('暂留空组（自动兜底）', 'import-keep-empty', group.key, 'sm')}
        ${!builtinMemberRestriction(group, 'REJECT') ? b('仅使用拒绝', 'import-reject', group.key, 'ghost sm') : ''}
      </div></div>` : ''}
    <div class="row between wrap">
      <div class="grow">
        <div class="row"><strong>自动添加</strong> ${helpTip('autoAdd', 'g')}</div>
        ${group.dynamic ? '' : `<div class="small mt1">自动添加仅匹配原始节点。${group.role === 'front' ? '前置专用组不能加入链式线路。' : '链式线路请通过「手动添加」加入。'}</div>`}
        <div class="small mt1">${esc(autoSummary)}${filterDirty ? ' · <span class="pendingtext">修改待应用</span>' : ''}</div>
      </div>
      <div class="row wrap">
        ${b(filterOpen ? '收起 ▴' : '设置 ▾', 'g-filter-toggle', group.name, '', group.dynamic, `aria-expanded="${filterOpen}"`)}
        ${b('＋ 手动添加', 'addmember', group.key, 'primary', group.dynamic)}
      </div>
    </div>
    ${filterOpen && !group.dynamic ? `<div class="section stack">
      <div class="row between">
        <label class="toggle-wrap"><input type="checkbox" data-field="g-auto-enabled:${esc(group.name)}" ${autoEnabled ? 'checked' : ''}><span>启用自动匹配节点</span></label>
        <span class="small">与手动成员共存，不互相覆盖</span>
      </div>
      ${autoEnabled ? `
        ${inlineFilterHTML({ scope, draft: groupDraft, ...evalFilter, isGroup: true })}
        ${!activeConditionTree(groupDraft)?.items?.length && !groupDraft.include?.length && !groupDraft.exclude?.length && groupDraft.sourceMode !== 'selected' && !groupDraft.tree
          ? '<div class="path info-banner">未设置条件，将加入所有符合本组用途的节点。不含内置出站和其他策略组。</div>' : ''}
      ` : '<p class="small">关闭后不再自动添加节点。手动固定的成员和排除记录会保留。</p>'}
      <div class="row between wrap">
        <span class="small">${replaceFilter ? '新条件将取代原模板中未转换的条件，请核对筛选结果。' : '应用后更新下方实际成员，不写入远端。'}</span>
        <div class="row wrap">
          ${b('放弃修改', 'f-cancel', scope, 'ghost', !filterDirty)}
          ${b(replaceFilter ? '应用并替换原条件' : '应用设置', replaceFilter ? 'f-replace' : 'f-apply', scope, 'primary', !filterDirty || (autoEnabled && !evalFilter?.valid))}
        </div>
      </div>
    </div>` : ''}
  </div>`;

  const renderMemberRow = (entry, { moveAction = 'member-move', moveIndex = entry.index, moveMax = group.members.length - 1, disableUp = moveIndex <= 0, disableDown = moveIndex >= moveMax, pinMode = 'auto' } = {}) => {
    const canReorder = !group.dynamic && !unstableOrder && moveMax > 0;
    const isNodeLike = !isFixedEntry(entry) && Boolean(entry.resource?.id);
    const showPinTop = !group.dynamic && !unstableOrder && currentSortMode !== 'custom' && isNodeLike && pinMode !== 'none';
    const isPinnedTop = showPinTop && pinnedSet.has(entry.resource.id);
    const isNodeEntry = entry.resource?.kind === 'node';
    const nodeGrade = isNodeEntry ? (nodeGradeKey(entry.resource) || '') : '';
    const memberSymbol = isNodeEntry ? '' : icon(entry.resource?.kind ?? 'reference');
    const nameHtml = isNodeEntry
      ? renderDisplayNameHtml(entry.name, { gradeKey: nodeGrade, fallbackIcon: nodeGrade ? '' : 'node' })
      : renderDisplayNameHtml(entry.name);
    const upLabel = moveAction === 'pin-top-move' ? '上移置顶顺序' : moveAction === 'member-move-fixed' ? '上移策略组引用' : (currentSortMode === 'custom' ? '上移成员' : '上移节点（切换为自定义排序）');
    const downLabel = moveAction === 'pin-top-move' ? '下移置顶顺序' : moveAction === 'member-move-fixed' ? '下移策略组引用' : (currentSortMode === 'custom' ? '下移成员' : '下移节点（切换为自定义排序）');
    return `<div class="item" data-anchor="member:${esc(entry.name)}"${entry.isMissingRef ? ' data-missing-ref="1"' : ''}>
      <span class="member-index">${entry.index + 1}</span>
      ${memberSymbol ? `<span class="symbol">${memberSymbol}</span>` : ''}
      <div class="grow">
        <div class="name row wrap" title="${esc(entry.name)}">${canOpen(entry.resource)
          ? `<button type="button" class="name-link" data-act="open" data-id="${esc(entry.resource.key)}" title="点击查看详情：${esc(entry.name)}">${nameHtml}</button>`
          : nameHtml}${entry.isMissingRef ? '<span class="badge error">引用已失效</span>' : ''}</div>
        <div class="small">${esc([entry.kindLabel, entry.sourceTag, entry.extra, entry.limit].filter(Boolean).join(' · '))}</div>
      </div>
      <div class="row">
        ${showPinTop ? iconButton('pin', isPinnedTop ? '取消置顶（恢复自动排序）' : '置顶到节点最前（其余继续自动排序）', isPinnedTop ? 'unpin-top' : 'pin-top', entry.resource.id, `ghost icon-only pin-btn${isPinnedTop ? ' is-pinned' : ''}`, false, `aria-pressed="${isPinnedTop ? 'true' : 'false'}"`) : ''}
        ${canReorder ? iconButton('up', upLabel, moveAction, `${moveIndex}:-1`, 'ghost icon-only', disableUp) : ''}
        ${canReorder ? iconButton('down', downLabel, moveAction, `${moveIndex}:1`, 'ghost icon-only', disableDown) : ''}
        ${entry.inAuto && entry.resource?.id ? iconButton('lock', entry.inManual ? '取消固定（恢复仅按自动筛选进出）' : '固定在此组（即使日后不再符合自动筛选，也保留在此组）', entry.inManual ? 'unpin-member' : 'pin-member', entry.name, `ghost icon-only pin-btn${entry.inManual ? ' is-pinned' : ''}`, group.dynamic || !!entry.limit, `aria-pressed="${entry.inManual ? 'true' : 'false'}"`) : ''}
        ${b(entry.inAuto ? '排除' : '移除', 'removemember', entry.name, 'ghost danger sm', group.dynamic || !!entry.limit)}
      </div>
    </div>`;
  };
  const sortOptions = [
    ['original', '排序：原始顺序'],
    ['alpha', '排序：首字母 / 拼音'],
    ['grade', '排序：IP 质量优先'],
    ['source', '排序：按来源分组'],
    ...(currentSortMode === 'custom' ? [['custom', '排序：自定义']] : []),
  ];
  const fixedVisibleEntries = partitionedMembers ? visibleEntries.filter(entry => isFixedEntry(entry)) : [];
  const pinnedVisibleEntries = partitionedMembers ? visibleEntries.filter(entry => entry.resource?.id && pinnedSet.has(entry.resource.id)) : [];
  const unpinnedVisibleEntries = partitionedMembers ? visibleEntries.filter(entry => !isFixedEntry(entry) && !(entry.resource?.id && pinnedSet.has(entry.resource.id))) : [];
  const membersListHtml = visibleEntries.length
    ? (partitionedMembers
      ? `${fixedVisibleEntries.length ? `<div class="member-section-head" data-testid="group-fixed-section">
          <strong>策略组与内置出站（${fixedVisibleEntries.length}）</strong>
          <span class="small muted">固定排在节点之前 · 不参与节点自动排序</span>
        </div>${fixedVisibleEntries.map(entry => {
          const fixedPos = fixedAllEntries.findIndex(item => item.name === entry.name);
          return renderMemberRow(entry, { moveAction: 'member-move-fixed', moveIndex: fixedPos, moveMax: fixedAllEntries.length - 1, pinMode: 'none' });
        }).join('')}` : ''}
        ${pinnedVisibleEntries.length ? `<div class="member-section-head pinned-head" data-testid="group-pinned-section">
          <strong>置顶节点（${pinnedVisibleEntries.length}）</strong>
          <span class="small muted">永久优先于自动排序 · 改名或下线回归自动保持置顶</span>
        </div>${pinnedVisibleEntries.map(entry => {
          const pinPos = pinnedAllEntries.findIndex(item => item.resource?.id === entry.resource?.id);
          return renderMemberRow(entry, { moveAction: 'pin-top-move', moveIndex: pinPos, moveMax: pinnedAllEntries.length - 1 });
        }).join('')}` : ''}
        ${unpinnedVisibleEntries.length ? `<div class="member-section-head" data-testid="group-nodes-section">
          <strong>节点与链式线路（${unpinnedVisibleEntries.length}）</strong>
          <span class="small muted">${esc(sortModeHints[currentSortMode] ?? '')}</span>
        </div>${unpinnedVisibleEntries.map(entry => {
          const nodePos = nodeAllEntries.findIndex(item => item.name === entry.name);
          return renderMemberRow(entry, {
            moveAction: 'member-move',
            moveIndex: entry.index,
            moveMax: nodeAllEntries.length > 1 ? group.members.length - 1 : 0,
            disableUp: nodePos <= 0,
            disableDown: nodePos >= nodeAllEntries.length - 1,
          });
        }).join('')}` : ''}`
      : visibleEntries.map(entry => renderMemberRow(entry)).join(''))
    : `<div class="empty">
    ${allEntries.length ? '当前筛选范围没有匹配成员' : pendingImport ? '请先完成上方的成员配置' : `
      <strong>暂无成员</strong>
      <p class="small mt1">${groupDiagErrors.length
        ? '该策略组存在编排阻断问题，请先前往「配置检查」处理。'
        : group.frontEmptyFallback
          ? '暂无可用前置。生成时本组只保留 REJECT，拒绝新连接。有可用前置后自动恢复。'
          : '生成订阅时将使用 REJECT 拒绝连接，有成员后自动取消。'}</p>
      <div class="row mt2" style="justify-content:center">
        ${b('设置自动添加', 'g-filter-toggle', group.name, 'sm', group.dynamic)}
        ${groupDiagErrors.length ? b('查看配置检查', 'view', 'issues', 'ghost sm') : ''}
      </div>`}
  </div>`;

  const membersBody = `<div class="pad-sm stack-sm">
    <div class="row between wrap">
      <div class="seg" role="tablist" aria-label="成员来源筛选">
        ${[['all', `全部 ${allEntries.length}`], ['auto', `自动 ${autoCount}`], ['manual', `手动 ${manualCount}`]].map(([tab, text]) =>
          `<button type="button" role="tab" aria-selected="${memberTab === tab ? 'true' : 'false'}" data-act="member-tab" data-id="${tab}" class="${memberTab === tab ? 'on' : ''}">${text}</button>`).join('')}
      </div>
      <div class="row wrap">
        ${!group.dynamic && nodeAllEntries.length ? `<select class="member-sort-select" data-field="inline-group-sort" aria-label="成员节点排序方式" ${unstableOrder ? 'disabled' : ''}>${sortOptions.map(([val, label]) => `<option value="${esc(val)}"${currentSortMode === val ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>` : '<span class="small">同一成员只计一次</span>'}
        ${b('批量排序', 'membersort', group.key, 'ghost sm', group.dynamic || group.members.length < 2 || unstableOrder)}
      </div>
    </div>
    ${allEntries.length ? `<div class="toolbar"><div class="grow">${input('memberQuery', memberQuery, '搜索组内成员或机场原名')}</div></div>` : ''}
    ${missingEntries.length && !group.dynamic ? `<div class="path error-banner row between wrap" data-testid="missing-refs-banner">
      <span>本组含 ${missingEntries.length} 项已删除或不存在的成员引用（${esc(missingEntries.map(e => e.name).join('、'))}），会导致保存受阻。</span>
      ${b('一键清理失效引用', 'clean-missing-refs', group.name, 'sm')}
    </div>` : ''}
    ${currentSortMode === 'custom' && fixedAllEntries.length && nodeAllEntries.length ? '<div class="small muted">当前可混排节点和策略组。要让策略组排在前面、新节点自动排序，请在上方切换到自动排序。</div>' : ''}
    ${unstableOrder ? '<p class="small pendingtext">组内有无稳定身份的节点，无法保存该组人工排序。</p>' : ''}
  </div>
  ${membersListHtml}
  ${pausedInGroup.length ? `<div class="pad-sm section"><details class="refs" open><summary>暂未生效（${pausedInGroup.length}）· 不计入实际成员</summary>
    <div class="mt1">${pausedInGroup.map(line => actionRow(named(line),
      `${pauseReasonLabels[line.pauseReason] ?? '前置或落地暂不可用'} · 原节点恢复后自动加入`, 'line',
      `<div class="row wrap">${b('查看线路', 'open-line', line.key, 'ghost sm')}${!group.dynamic ? b('移除', 'unassign-paused-line', line.id, 'ghost danger sm') : ''}</div>`)).join('')}</div>
  </details></div>` : ''}
  ${group.setting?.exclude?.length ? `<div class="pad-sm section"><details class="refs"><summary>人工排除（${group.setting.exclude.length}）</summary>
    <div class="mt1">${group.setting.exclude.map(id => actionRow(named(data.byKey.get(id)) || '暂未出现的节点', '已从自动匹配排除', 'node', b('取消排除', 'unexclude', id, 'ghost sm'))).join('')}</div>
  </details></div>` : ''}`;

  return `<div class="page">
    ${navReturnBarHTML()}
    <div class="page-head">
      <div><h2>策略组</h2><p>添加成员，设置自动筛选、排序和出站用途。</p></div>
    </div>
    ${engineHealthBannerHTML(data)}
    <div class="mobilepick">
      ${select('mobilegroup', group.key, '选择策略组', data.groups.map(item => option(item.key, `${item.name} (${item.members.length})`)))}
      ${b('新建', 'newgroup', '', 'sm', !project.template)}
    </div>
    <div class="split-pane">
      ${listPane}
      <div class="detail-pane">
        <div class="row between wrap">
          ${title(group.name, `${group.members.length} 项实际成员${group.emptyFallback ? ' · 生成时使用 REJECT 兜底' : ''}`)}
          <div class="row wrap">
            ${b('重命名 / 更多', 'editgroup', group.key, 'ghost sm')}
          </div>
        </div>
        ${card('组属性', propsBody)}
        ${pendingImport && !originalDetail?.blank ? card('核对原模板成员', `<div class="pad-sm stack-sm">
          <p class="small">${esc(originalDetail?.reason ?? '请核对原模板成员与当前成员设置。')}</p>
          ${originalDetail?.missing?.length ? `<p class="small">待绑定 · ${esc(originalDetail.missing.map(ref => ref.name).join('、'))}</p>` : ''}
          <div class="row wrap">
            ${originalDetail?.missing?.length ? b('核对待绑定节点', 'import-references', group.key, 'sm') : ''}
            ${!group.members.length && !currentRule
              ? b(originalDetail?.missing?.length ? '放弃待绑定项，暂留空组' :
                  originalDetail?.automatic?.length ? '放弃未转换条件，暂留空组' : '暂留空组（自动兜底）',
                  'import-keep-empty', group.key, 'sm') : ''}
            ${!group.members.length && !currentRule && !originalDetail?.missing?.length && !builtinMemberRestriction(group, 'REJECT')
              ? b('仅使用拒绝', 'import-reject', group.key, 'ghost sm') : ''}
            ${group.members.length || currentRule ? b(originalDetail?.missing?.length ? '放弃待绑定项，使用当前成员' :
              originalDetail?.automatic?.length ? '放弃未转换的条件，使用当前设置' : '确认使用当前设置', 'import-resolve', group.key, 'primary sm') : ''}
          </div>
        </div>`, '<span class="badge warn">待配置</span>') : ''}
        ${card('成员设置', autoPanelBody)}
        ${card(`实际成员 <span class="badge">${group.members.length}</span>`, membersBody)}
        ${usageCardHtml}
      </div>
    </div>
  </div>`;
}

function assignmentButton(line, assigned, compact = false) {
  if ((!line.active && !isAssignablePausedLine(line)) || line.legacy) return '';
  return b(assigned.length ? '调整分配' : '＋ 加入策略组', 'line-assign', line.key,
    compact ? 'sm' : assigned.length ? '' : 'primary');
}

function linesSubPage(data) {
  const allLines = data.lines ?? [];
  const filteredLines = allLines.filter(item => match(named(item), lineQuery));
  const selectedLine = allLines.find(item => item.key === lineKey) ?? filteredLines[0] ?? allLines[0] ?? null;
  if (selectedLine) lineKey = selectedLine.key;

  const listPane = `<aside class="list-pane">
    <div class="list-pane-head">
      <div class="row between"><strong>链式线路</strong><span class="small">${allLines.length} 条</span></div>
      ${input('lineQuery', lineQuery, '搜索链式线路')}
    </div>
    <div class="sidelist">${filteredLines.map(item => {
      const assigned = lineDirectGroups(project, data, item);
      const frontGrp = lineFrontGroup(data, item);
      const stateText = item.paused
        ? '已暂停'
        : frontGrp?.frontEmptyFallback
          ? '前置为空'
          : !item.active
            ? '未生效'
            : '';
      const binding = item.target?.kind === 'group' ? '策略组前置' : item.target?.kind === 'node' ? '固定节点前置' : '未绑定前置';
      const sub = `${binding} · ${assigned.length ? `已加入 ${assigned.length} 个组` : '未分配'}${stateText ? ' · ' + stateText : ''}`;
      return navigation(item, selectedLine?.key === item.key, sub);
    }).join('') || '<div class="empty">暂无链式线路</div>'}</div>
    <div class="list-pane-foot">
      <span class="small">在「节点列表」中选择落地节点创建新线路</span>
    </div>
  </aside>`;

  let detailHTML = `<div class="card"><div class="empty">
    <strong>暂无链式线路</strong>
    <p class="small mt1">可在「节点列表」中选择落地节点（用途为「仅作为落地」或「不限制」）创建链式线路。</p>
    <div class="row mt2" style="justify-content:center">${b('前往节点列表', 'node-sub', 'list', 'ghost sm')}</div>
  </div></div>`;

  if (selectedLine) {
    const assigned = lineDirectGroups(project, data, selectedLine);
    const frontGrp = lineFrontGroup(data, selectedLine);
    const landingNode = data.nodes.find(n => n.id === selectedLine.nodeId) ?? null;
    const frontNode = selectedLine.target?.kind === 'node' ? data.nodes.find(n => n.id === selectedLine.target.id) ?? null : null;
    const frontGroupDeleted = selectedLine.target?.kind === 'group' && !frontGrp;
    const unboundTarget = project.policy.workbench?.unbound?.[selectedLine.id];
    const isPaused = Boolean(selectedLine.paused || !selectedLine.active);
    const isFrontEmpty = Boolean(frontGrp?.frontEmptyFallback && !isPaused);

    const statusBadge = frontGroupDeleted || unboundTarget
      ? '<span class="badge error">前置需处理</span>'
      : selectedLine.paused
        ? `<span class="badge warn">已暂停 · ${esc(pauseReasonLabels[selectedLine.pauseReason] ?? '前置或落地暂不可用')}</span>`
        : !selectedLine.active
          ? '<span class="badge warn">未生效</span>'
          : isFrontEmpty
            ? '<span class="badge warn">前置空组 · REJECT</span>'
            : '<span class="badge good">前置和落地已配置</span>';

    const frontKindLabel = selectedLine.target?.kind === 'group' ? '前置策略组'
      : selectedLine.target?.kind === 'node' ? '前置节点' : '前置绑定';
    const frontName = selectedLine.target?.kind === 'group'
      ? selectedLine.target.name
      : selectedLine.target?.kind === 'node'
        ? (frontNode ? named(frontNode) : project.policy.workbench?.names?.[selectedLine.target.id] ?? `旧身份 ${selectedLine.target.id.slice(0, 12)}…`)
        : unboundTarget ? `原前置「${unboundTarget}」已移除` : '未指定前置';
    const frontAction = frontGrp
      ? b(`查看组（${frontGrp.members.length} 项成员）`, 'open', frontGrp.key, 'ghost sm')
      : frontGroupDeleted
        ? `<span class="badge error">前置组已删除</span>${b('编辑前置', 'editline', selectedLine.key, 'ghost sm')}`
        : frontNode && !frontNode.reason
          ? b('查看节点', 'open', frontNode.key, 'ghost sm')
          : selectedLine.target?.kind === 'node'
            ? `<span class="badge warn">${esc(frontNode?.reason === 'AUTO_EXCLUDED' ? '自动排除' : frontNode?.reason === 'GLOBAL_FILTER' ? '已全局排除' : frontNode?.reason === 'UPSTREAM_REJECTED' ? '上游拒绝' : '未出现')}</span>${b('配置检查', 'open-stale', '', 'ghost sm')}`
            : b('编辑前置', 'editline', selectedLine.key, 'ghost sm');

    const landingName = landingNode
      ? named(landingNode)
      : project.policy.workbench?.names?.[selectedLine.nodeId] ?? `旧身份 ${String(selectedLine.nodeId ?? '').slice(0, 12)}…`;
    const landingAction = landingNode && !landingNode.reason
      ? b('查看节点', 'open', landingNode.key, 'ghost sm')
      : `<span class="badge warn">${esc(landingNode?.reason === 'AUTO_EXCLUDED' ? '自动排除' : landingNode?.reason === 'GLOBAL_FILTER' ? '已全局排除' : landingNode?.reason === 'UPSTREAM_REJECTED' ? '上游拒绝' : '未出现')}</span>${b('配置检查', 'open-stale', '', 'ghost sm')}`;

    const modeDesc = selectedLine.target?.kind === 'group' ? '前置由策略组选择'
      : selectedLine.target?.kind === 'node' ? '使用固定前置节点' : '待重新指定前置';

    const statusBanner = frontGroupDeleted
      ? `<div class="path error-banner row between wrap"><span>前置策略组「${esc(selectedLine.target.name)}」已不存在。请先更换前置，再保存方案并生成订阅。</span>${b('编辑前置', 'editline', selectedLine.key, 'ghost sm')}</div>`
      : unboundTarget
        ? `<div class="path error-banner row between wrap"><span>模板迁移后原前置「${esc(unboundTarget)}」已移除，需重新选定前置或移除此线路。</span>${b('编辑前置', 'editline', selectedLine.key, 'ghost sm')}</div>`
        : selectedLine.paused
          ? `<div class="path warn-banner">${esc(pauseReasonLabels[selectedLine.pauseReason] ?? '前置或落地暂不可用')}。本次生成会跳过这条线路，不会绕过前置。前置和分组设置已保留，原节点恢复并通过筛选后自动启用。</div>`
          : isFrontEmpty
            ? '<div class="path warn-banner">前置组暂无可用成员。生成时仍保留前置，组内只放 REJECT，拒绝新连接。有可用成员后自动恢复。</div>'
            : selectedLine.target?.kind === 'group'
              ? '<div class="path info-banner">客户端从前置组中选择节点。「所在策略组」决定哪些组能使用这条线路。请在 Mihomo 中测试连接。</div>'
              : '<div class="path info-banner">这条线路使用固定前置。前置缺失或被排除时，线路会暂停。单个节点的评级不能说明整条线路是否可用，请在 Mihomo 中测试。</div>';

    const flowCard = card('连接顺序（前置 → 落地）', `<div class="flow-grid">
      <div class="flow-step">
        <span class="small">${esc(frontKindLabel)}</span>
        <strong>${esc(frontName)}</strong>
        <div class="row wrap">${frontAction}</div>
      </div>
      <div class="flow-arrow" aria-hidden="true">${icon('reference')}</div>
      <div class="flow-step">
        <span class="small">落地节点</span>
        <strong>${esc(landingName)}</strong>
        <div class="row wrap">${landingAction}</div>
      </div>
    </div>`);

    const assignBtn = assignmentButton(selectedLine, assigned);
    const assignedBody = assigned.length
      ? assigned.map(({ group: g, paused: p }) => {
        const desc = p
          ? '已暂停，保留原分配 · 原身份恢复后自动生效'
          : isFrontEmpty
            ? '仍是组内直接成员 · 前置组为空时拒绝连接'
            : `手动添加 · ${groupTypes[g.type] ?? g.type}`;
        return actionRow(g.name, desc, 'group', b('查看组', 'open', g.key, 'ghost sm'));
      }).join('')
      : `<div class="empty">
        <strong>尚未加入策略组</strong>
        <p class="small mt1">${isAssignablePausedLine(selectedLine)
          ? '现在就能分配到策略组。通过全局筛选后，这条线路会自动在组内生效。'
          : isPaused
            ? '前置或落地节点缺失，或已被来源排除。恢复后即可分配到策略组。'
            : '可以同时加入多个策略组，也可以先留作备用。'}</p>
      </div>`;

    detailHTML = `<div class="detail-pane">
      <div class="row between wrap">
        ${title(named(selectedLine), modeDesc)}
        <div class="row wrap">
          ${statusBadge}
          ${b('编辑线路', 'editline', selectedLine.key, 'ghost sm')}
          ${b('删除', 'delline', selectedLine.key, 'ghost danger sm', selectedLine.legacy)}
        </div>
      </div>
      ${statusBanner}
      ${flowCard}
      ${card(`所在策略组 <span class="badge">${assigned.length}</span>`, assignedBody, assignBtn)}
    </div>`;
  }

  return `<div class="mobilepick">
    ${select('mobileline', selectedLine?.key ?? '', '选择链式线路', allLines.map(item => option(item.key, named(item))))}
  </div>
  <div class="split-pane">${listPane}${detailHTML}</div>`;
}

function nodePage(data, node, visibleNodes) {
  const pool = data.nodes.filter(item => item.reason !== 'AUTO_EXCLUDED');
  const filteredCount = pool.filter(item => item.reason).length;
  const auto = data.nodes.filter(item => item.autoReason && item.reason !== 'UPSTREAM_REJECTED');
  const mergedNotices = mergedNoticeObservations(project.snapshot, data.observations, data.nodes);
  const subnav = `<div class="subnav" role="tablist" aria-label="节点管理分区">
    ${[
      ['list', `节点列表 · ${pool.length}`],
      ['lines', `链式线路 · ${data.lines.length}`],
      ['sources', '订阅来源'],
      ['filter', `全局筛选 · ${pool.filter(i => !i.reason).length}/${pool.length}`],
      ['auto', `自动排除 · ${data.nodes.length - pool.length}`],
    ].map(([id, text]) =>
      `<button type="button" role="tab" aria-selected="${nodeSub === id ? 'true' : 'false'}" data-act="node-sub" data-id="${id}" class="${nodeSub === id ? 'on' : ''}">${text}</button>`).join('')}
  </div>`;

  let body = '';
  if (nodeSub === 'lines') {
    body = linesSubPage(data);
  } else if (nodeSub === 'auto') {
    body = card('自动排除', `<div class="pad stack">
      <p class="small">自动排除流量余额、到期时间、官网等公告。检测失败的节点仍在节点列表里。恢复的条目仍受全局筛选限制，保存方案后会记住选择。</p>
      ${auto.map(item => {
        const excluded = item.reason === 'AUTO_EXCLUDED';
        const displayName = named(item);
        const noticeKind = classifyNotice(item.providerName ?? item.name)?.label ?? '订阅公告';
        return `<div class="row between wrap">
          <div class="grow"><strong>${esc(displayName)}</strong>
            <div class="small">${esc(from(item))} · ${excluded ? esc(noticeKind) : item.reason ? '已恢复 · 全局已排除' : '已恢复'}</div></div>
          ${item.id ? b(excluded ? '恢复' : '重新排除', 'toggle-notice', item.key, 'sm') : '<span class="small">无法识别节点身份</span>'}
        </div>`;
      }).join('') || '<div class="empty">当前没有自动排除的订阅公告</div>'}
      ${mergedNotices.length ? `<div class="small"><strong>合并在有效连接中的公告（${mergedNotices.length} 条）</strong><p>这些公告与其他节点使用同一连接，对应节点在节点列表中管理。</p>
        ${mergedNotices.map(item => `<div><strong>${esc(item.name)}</strong> · ${esc(item.sourceId || '未知来源')} · 对应节点 ${esc(item.representativeName)}</div>`).join('')}</div>` : ''}
    </div>`);
  } else if (nodeSub === 'sources') {
    const sources = new Map();
    const observations = project.snapshot?.nodes ?? [];
    for (const item of observations) if (item.sourceId && !sources.has(item.sourceId)) sources.set(item.sourceId, 0);
    for (const item of data.nodes) for (const s of sourceIdsOf(item)) sources.set(s, (sources.get(s) ?? 0) + 1);
    for (const s of Object.keys(project.policy.workbench?.sourceRoles ?? {})) if (!sources.has(s)) sources.set(s, 0);
    const canMigrate = project.policy.workbench?.resourceIdentity !== connectionMode && observations.length && project.template;
    const sourceRows = [...sources].map(([id, count]) => {
      const sRole = project.policy.workbench?.sourceRoles?.[id];
      const desc = `${count} 个去重节点${sRole && sRole !== 'normal' ? ' · 默认用途：' + roles[sRole] : ''}`;
      return actionRow(id, desc, 'source', `<div class="row wrap">
        ${b('查看节点', 'browse-source', id, 'ghost sm', !count)}
        ${b('默认用途', 'source-role', id, 'ghost sm')}
        ${!current && Object.hasOwn(project.sources, id) ? b('移除来源', 'source-remove', id, 'ghost danger sm') : ''}
      </div>`);
    }).join('') || '<div class="empty">暂无节点来源</div>';
    body = `<div class="stack">
      ${card('订阅与节点来源', sourceRows,
        `${current ? `<span class="small">Sub-Store 组合 · ${esc(current.active.collection)}</span>${b('同步后台节点快照', 'latest', '', 'ghost sm', busy, 'title="仅同步后台定时任务或外部生成刚更新的节点状态与 IP 报告，不重新检测，也不生成 YAML"')}` : ''}${canMigrate ? b('预览合并重复节点', 'migrate-resources', '', 'ghost sm', busy) : ''}`)}
      ${!current ? card('导入离线节点资源', `<div class="pad stack-sm">
        <p class="small">导入独立的 Mihomo 节点 YAML（仅读取 proxies），或导入不含连接密钥的脱敏节点快照。</p>
        <label class="label">来源 ID（可选，默认使用文件名）</label>
        ${input('offlineSourceId', offlineSourceId, '例如：Airport-Alpha')}
        ${fileInput('nodes', '添加或更新来源 YAML', '.yaml,.yml,.json')}
        ${fileInput('snapshot', '导入脱敏快照 JSON', '.json')}
      </div>`) : ''}
    </div>`;
  } else if (nodeSub === 'filter') {
    if (!project.template && !data.nodes.length) {
      body = '<div class="card"><div class="empty">载入节点数据后即可配置全局筛选条件。</div></div>';
    } else {
      const globalDraft = ensureFilterDraft('global');
      const evalRes = evaluateFilterDraft('global', globalDraft, data);
      const isDirtyFilter = isFilterScopeDirty('global');
      const actions = `${b('放弃暂存', 'f-cancel', 'global', 'ghost sm', !isDirtyFilter)}
        ${b('停用筛选', 'f-disable', 'global', 'ghost sm', !project.policy.workbench?.globalRule && !isDirtyFilter)}
        ${b('应用筛选', 'f-apply', 'global', 'primary sm', !isDirtyFilter || !evalRes.valid)}`;
      const allowIds = project.policy.workbench?.globalAllow ?? [];
      const allowCard = allowIds.length ? `<div data-testid="global-allow-list">${card(`跳过全局筛选的节点 <span class="badge">${allowIds.length}</span>`,
        `<div class="pad-sm stack-sm"><p class="small">这些节点跳过所有全局筛选，包括来源、地区和高风险限制。免测设置、来源限制和节点用途仍然生效。</p>${allowIds.map(allowId => {
          const found = data.byKey.get(allowId);
          const sub = found
            ? `${from(found)} · 仍保留真实 IP 质量评级`
            : '当前快照暂未出现此节点（重新出现后自动生效）';
          return actionRow(found ? named(found) : allowId, sub, 'node',
            `<div class="row wrap">${found ? b('查看', 'open', found.key, 'ghost sm') : ''}${b('恢复筛选', 'toggle-global-allow', allowId, 'ghost sm')}</div>`);
        }).join('')}</div>`)}</div>` : '';
      body = `<div class="stack">${card('全局筛选条件', `<div class="pad">${inlineFilterHTML({ scope: 'global', draft: globalDraft, ...evalRes, isGroup: false, detectionEnabled: project.policy.workbench?.engine?.enableIPLens !== false })}</div>`, actions)}${allowCard}</div>`;
    }
  } else {
    const toggleBtn = filteredCount ? b(showFiltered ? '隐藏已排除' : `显示已排除（${filteredCount}）`, 'togglefiltered', '', 'ghost sm') : '';
    const filteredList = visibleNodes.filter(item => {
      const attrs = item.attributes || {};
      const qp = attrs.qualityProfile || null;
      return match([
        named(item),
        from(item),
        item.providerName,
        ...(item.providerNames ?? []),
        item.protocol,
        attrs.vendor,
        attrs.isp,
        attrs.asn ? `AS${attrs.asn}` : '',
        formatPlaceName(qp?.city || attrs.city || ''),
        formatPlaceName(attrs.region || ''),
        attrs.country,
        attrs.dualIsp === 'yes' ? '双ISP' : '',
        attrs.ipType === 'residential' ? '家宽 residential' : attrs.ipType === 'datacenter' ? '机房 datacenter hosting' : attrs.ipType === 'mobile' ? '移动 mobile' : '',
        attrs.native === 'yes' ? '原生 native' : attrs.native === 'no' ? '广播 broadcast' : '',
      ].filter(Boolean).join(' '), nodeQuery);
    });
    const sortChoices = [
      ['alpha', '排序：首字母 / 拼音'],
      ['grade', '排序：IP 质量优先'],
      ['source', '排序：按来源分组'],
      ['original', '排序：原始顺序'],
    ];
    const listPane = `<aside class="list-pane">
      <div class="list-pane-head">
        <div class="row between"><strong>节点列表</strong>${b('批量用途', 'batch', '', 'ghost sm', !data.nodes.some(item => item.id && !item.reason))}</div>
        ${input('nodeQuery', nodeQuery, '搜索名称、城市、服务商、ASN 或家宽')}
        <div class="sort-bar">${select('nodeSort', nodeSort, '节点列表排序', sortChoices)}</div>
        <div class="row wrap">${toggleBtn}${nodeSource ? b(`来源：${nodeSource} ×`, 'clear-source', '', 'ghost sm') : ''}</div>
      </div>
      <div class="sidelist">${filteredList.map(item =>
        navigation(item, item.key === node?.key, nodeListMetaLine(item))).join('') || '<div class="empty">没有匹配节点</div>'}</div>
      <div class="list-pane-foot"><span class="small">${visibleNodes.length} 个原始节点</span></div>
    </aside>`;

    let detailHTML = `<div class="card"><div class="empty">${toggleBtn} ${!data.nodes.length
      ? (current
        ? '还没有节点数据。 ' + b('刷新订阅节点', 'refresh-nodes', '', 'primary sm', busy) + ' ' + b('查看订阅来源', 'node-sub-open', 'sources', 'ghost sm')
        : '还没有节点，请先导入本地节点。 ' + b('导入本地节点', 'node-sub-open', 'sources', 'primary sm'))
      : (nodeSource ? '此来源暂无符合条件的节点' : '暂无通过筛选的节点') + ' ' + b('查看全局筛选', 'node-sub-open', 'filter', 'ghost sm')}${nodeSource ? ' ' + b('查看全部来源', 'clear-source', '', 'ghost sm') : ''}</div></div>`;
    if (node) {
      const { directGroups: direct, landingLines: lines, frontLines } = nodeUsage(project, data, node);
      const canLand = ['landing', 'all'].includes(node.role);
      const front = data.dialers?.find(([name]) => name === named(node))?.[1] ?? node.dialer;
      const unbound = project.policy.workbench?.unbound?.[node.id];
      const rejectedSources = (node.observedSources ?? []).filter(source => !sourceIdsOf(node).includes(source));
      const roleDisabled = !node.id || node.reason === 'UPSTREAM_REJECTED';
      const isAllowlisted = Boolean(node.id && project.policy.workbench?.globalAllow?.includes(node.id));
      const filterStatusHtml = node.reason === 'UPSTREAM_REJECTED'
        ? '<span class="badge error">上游已拒绝</span>'
        : node.reason === 'GLOBAL_FILTER'
          ? `<span class="badge warn">已排除</span>${b('全局筛选', 'node-sub', 'filter', 'ghost sm')}`
          : isAllowlisted
            ? `<span class="badge info">已跳过全局筛选</span>${b('恢复筛选', 'toggle-global-allow', node.id, 'ghost sm')}`
            : node.frontTransitKept
              ? '<span class="badge good">已保留</span><span class="small muted">仅前置跳板不受出口 IP 质量预设限制</span>'
              : `<span class="badge good">已保留</span>${node.id ? b('跳过全局筛选', 'toggle-global-allow', node.id, 'ghost sm', false, 'title="对这个节点跳过所有全局筛选条件，包括高风险限制。保留 IP 评级。"') : ''}`;

      const propsHtml = `<div class="prop-grid">
        ${propRow('节点协议', `<span class="mono">${esc(node.protocol)}</span>`)}
        ${propRow('节点用途 ' + helpTip('nodeRole', 'n'),
          select('inline-node-role', node.role, '节点用途', Object.entries(roles).filter(([v]) => v !== 'blocked'), roleDisabled ? 'disabled' : ''), 'inline-node-role')}
        ${propRow('订阅来源', esc(from(node)))}
        ${rejectedSources.length ? propRow('上游未准入来源', `<span class="error">${esc(rejectedSources.join('、'))}</span>`) : ''}
        ${propRow('全局筛选结果 ' + helpTip('globalFilter', 'n'), filterStatusHtml)}
        ${node.providerName ? propRow('机场原名', esc((node.providerNames ?? [node.providerName]).join(' / '))) : ''}
        ${node.attributes?.regionCode ? propRow('地区', esc(node.attributes.regionCode)) : ''}
        ${node.attributes?.multiplier != null ? propRow('倍率', esc(node.attributes.multiplier + 'x')) : ''}
        ${named(node) !== node.name ? propRow('原始名称', `<span class="mono small">${esc(node.name)}</span>`) : ''}
        ${(() => {
          const noticeSet = new Set(node.sharedNoticeNames ?? []);
          const realObs = (node.observedNames ?? []).filter(n => !noticeSet.has(n));
          return realObs.length > 1 ? propRow('同连接原始记录', `<span class="small">${esc(realObs.join(' / '))}</span>`) : '';
        })()}
        ${node.sharedNoticeNames?.length ? propRow('同连接公告（已自动排除）', `<span class="small muted">${esc(node.sharedNoticeNames.join(' / '))}</span>`) : ''}
        ${front || unbound ? propRow('原始前置绑定', `<span>${esc(front ?? '须重新选择 · ' + unbound)}</span>${b('调整前置', 'binding', node.key, 'ghost sm', !node.id)}`) : ''}
      </div>`;

      const linesHtml = lines.length ? `<div class="pad-sm stack-sm">${lines.map(line => {
        const target = line.target?.kind === 'group' ? line.target.name : named(data.byKey.get(line.target?.id)) || node.dialer || '前置引用未出现';
        const assigned = lineDirectGroups(project, data, line);
        const pausedTag = line.paused ? ` <span class="badge warn">已暂停 · ${esc(pauseReasonLabels[line.pauseReason] ?? '前置或落地暂不可用')}</span>` : '';
        const targetEntity = line.target?.kind === 'node'
          ? (data.byKey.get(line.target.id) ? entity('node', named(data.byKey.get(line.target.id)), line.target.id) : entity('reference', target))
          : referenceEntity(data, target);
        return `<div class="panelbox landing-line">
          <div class="row between">
            <div class="grow">${entityMark(entity('line', named(line), line.key))}</div>
            ${assignmentButton(line, assigned, true)}
          </div>
          <div class="small mt1">${assigned.length ? (line.paused ? '保留分配' : '已加入') + ' · ' +
            esc(assigned.map(a => a.group.name).join('、')) : '尚未加入策略组'}</div>
          ${pausedTag ? `<div class="mt1">${pausedTag}</div>` : ''}
          <div class="path row wrap">设备 → ${targetEntity.kind === 'reference' ? esc(target) : entityMark(targetEntity)} → ${entityMark(entity('node', named(node), node.key))}</div>
          <div class="row between wrap">
            <span class="small">${line.target?.kind === 'group' ? '前置由客户端按策略组选择' : '固定前置'}</span>
            <div class="row wrap">
              ${b('查看线路', 'open-line', line.key, 'ghost sm')}
              ${b('编辑线路', 'editline', line.key, 'ghost sm')}
              ${b('删除', 'delline', line.key, 'ghost danger sm', line.legacy)}
            </div>
          </div>
        </div>`;
      }).join('')}</div>` : `<div class="pad-sm"><p class="small">暂未配置链式线路。${canLand
        ? (node.reason === 'GLOBAL_FILTER'
          ? '可先创建线路。当前落地被全局筛选排除，符合条件后线路自动恢复。'
          : '可为此落地节点创建链式线路并指定前置。')
        : '将节点用途设为「仅作为落地」或「不限制」后可创建链式线路。'}</p></div>`;

      const frontLinesHtml = frontLines.length
        ? frontLines.map(line => {
          const assigned = lineDirectGroups(project, data, line);
          const sub = `用作此线路的固定前置${line.paused ? ` · 已暂停（${pauseReasonLabels[line.pauseReason] ?? '前置或落地暂不可用'}）` : ''}${assigned.length ? ' · 已加入 ' + assigned.map(a => a.group.name).join('、') : ' · 尚未加入策略组'}`;
          return actionRow(named(line), sub, 'line', b('查看线路', 'open-line', line.key, 'ghost sm'));
        }).join('')
        : '';

      const frontGroups = data.groups.filter(g => g.role === 'front');
      const frontRoleGuide = node.role === 'front' && !node.reason
        ? (frontGroups.length === 0
          ? `<div class="path warn-banner row between wrap" data-testid="front-no-group-banner"><span>此节点为「仅前置」，目前没有可加入的前置专用组。可将目标组（如 <code>Front Proxy</code>）设为「前置专用」，或将节点改为「普通节点」。普通节点也可用作前置。</span><div class="row wrap">${b('前往策略组设置', 'view', 'group', 'ghost sm')}${node.id ? b('改为普通节点', 'node-role-normal', node.id, 'primary sm') : ''}</div></div>`
          : `<div class="path info-banner small" data-testid="front-groups-hint">「仅前置」节点可用作链式代理的前置，只能加入前置专用组（${esc(frontGroups.map(g => g.name).join('、'))}）。</div>`)
        : '';

      const detailGradePill = renderNodeListQualityBadge(node);
      detailHTML = `<div class="detail-pane">
        <div class="row between wrap">
          <div class="grow">
            <div class="detail-title-row">
              <h2>${renderDisplayNameHtml(named(node), { gradeKey: nodeGradeKey(node) || '' })}</h2>
              ${detailGradePill}
            </div>
            ${from(node) ? `<div class="small mt1">${esc(from(node))}</div>` : ''}
          </div>
          <div class="row wrap">
            ${b('编辑名称 / 影响预览', 'editnode', node.key, 'ghost sm', !node.id || node.reason === 'UPSTREAM_REJECTED')}
          </div>
        </div>
        ${node.reason === 'GLOBAL_FILTER' ? `<div class="path warn-banner row between wrap" data-testid="global-excluded-banner"><span>该节点已被全局筛选排除。仍可创建链式线路，符合条件后才会加入订阅。点「跳过全局筛选」会跳过全部条件，包括高风险限制。</span><div class="row wrap">${node.id ? b('跳过全局筛选', 'toggle-global-allow', node.id, 'ghost sm') : ''}${b('调整全局筛选', 'node-sub', 'filter', 'ghost sm')}</div></div>` : ''}
        ${!node.reason && isAllowlisted ? `<div class="path info-banner row between wrap" data-testid="global-allow-banner"><span>已跳过全局筛选。此操作不影响 IP 检测和节点用途限制。</span>${b('恢复筛选', 'toggle-global-allow', node.id, 'ghost sm')}</div>` : ''}
        ${frontRoleGuide}
        ${node.reason === 'UPSTREAM_REJECTED' ? '<div class="path error-banner">该节点已被来源排除。手动添加无法恢复，请检查订阅来源。</div>' : ''}
        ${card('节点属性', propsHtml)}
        ${card('IP 体检报告', `<div class="pad-sm">${renderNodeQualityReportHTML(node, { hideIp: engineStudio.hideIp })}</div>`,
          `<div class="row wrap">${node.detection?.status === 'ok' ? '<span class="badge good">缓存只读</span>' : (node.detection?.status === 'exempt' ? '<span class="badge info">免测保护</span>' : '')}${current && node.id && node.detection?.status !== 'exempt' && node.reason !== 'UPSTREAM_REJECTED' ? b('重测此节点', 'refresh-single-node', node.id, 'ghost sm', busy) : ''}</div>`)}
        ${card(`所在策略组 <span class="badge">${direct.length}</span>`,
          direct.length
            ? `<div class="pad-sm row wrap">${direct.map(g => b(g.name, 'open', g.key, 'sm')).join('')}</div>`
            : '<div class="pad-sm"><span class="small">当前未直接加入任何策略组。</span></div>')}
        ${frontLines.length ? card(`用作前置的链式线路 <span class="badge">${frontLines.length}</span>`, frontLinesHtml) : ''}
        ${card(`链式线路 <span class="badge">${lines.length}</span>`, linesHtml,
          b('＋ 创建链式线路', 'newline', node.key, 'sm', !canLand || !node.id ||
            (!!node.reason && !(node.reason === 'GLOBAL_FILTER' && isStandard(project.policy)))))}
      </div>`;
    }

    body = `<div class="mobilepick">
      ${select('mobilenode', node?.key ?? '', '选择节点', visibleNodes.map(item => option(item.key, named(item))))}
      ${b('批量', 'batch', '', 'sm', !visibleNodes.some(item => item.id && !item.reason))}
    </div>
    <div class="split-pane">${listPane}${detailHTML}</div>`;
  }

  return `<div class="page">
    ${navReturnBarHTML()}
    <div class="page-head"><div><h2>节点管理</h2><p>刷新订阅节点，设置全局筛选、节点用途和链式线路。</p></div></div>
    ${subnav}
    ${dataBarHTML(data)}
    ${body}
  </div>`;
}

function matrixConflict(before, after) {
  if (matrix.base !== project) return '当前方案已变化，请放弃矩阵修改并重新核对';
  return matrix.error || assignmentError(before, after);
}

const isMatrixMember = (proj, group, item) =>
  item?.kind === 'line' && isAssignablePausedLine(item)
    ? declaredLineGroupNames(proj, item.id).has(group.name)
    : isGroupMember(group, item);

function matrixPage(data) {
  const baseProj = manualBase();
  const baseline = picture(baseProj);
  const currentProj = matrix ? matrix.next : project;
  const rows = data.resources.filter(item => match([named(item), item.providerName, ...(item.providerNames ?? [])].filter(Boolean).join(' '), matrixQuery) && (
    matrixScope === 'all' || (matrixScope === 'available' &&
      data.groups.some(group => isMatrixMember(currentProj, group, item) || !memberRestriction(data, group, item))) || matrixScope === item.kind));
  const headActions = matrix
    ? b('放弃修改', 'mxcancel', '', '') + b('检查并应用', 'mxreview', '', 'primary')
    : b('分组排序', 'groupsort', '', '', data.groups.length < 2) + b('编辑分配', 'mxedit', '', 'primary', !data.groups.length);

  return `<div class="page">
    <div class="page-head">
      <div><h2>总览矩阵</h2><p>${matrix ? '勾选要加入的策略组，取消勾选即可移出。完成后点「检查并应用」。' : '查看节点、线路和其他策略组分别加入了哪些组。'}</p></div>
      <div class="row wrap">${headActions}</div>
    </div>
    ${data.namingPreviewChanged ? `<div class="path info-banner row between wrap" data-testid="matrix-naming-preview-banner">
      <span class="small">正在预览新名称。保存方案并重新生成订阅后生效。</span>
      ${b('前往命名与检测', 'view', 'engine', 'ghost sm')}
    </div>` : ''}
    <div class="toolbar">
      <div class="grow">${input('matrixQuery', matrixQuery, '搜索节点、机场原名、线路或策略组')}</div>
      ${select('matrixScope', matrixScope, '资源类型范围', [['available', '可分配资源'], ['all', '全部资源'], ['node', '原始节点'], ['line', '链式线路'], ['group', '策略组'], ['builtin', '内置出站']])}
    </div>
    ${matrix?.error ? `<div class="path error-banner" role="alert">${esc(matrix.error)}</div>` : ''}
    <div class="tablewrap">
      <table>
        <thead><tr><th>资源名称</th>${data.groups.map(group => `<th>${esc(group.name)}</th>`).join('')}</tr></thead>
        <tbody>${rows.length ? rows.map(item => {
          const isNodeItem = item.kind === 'node';
          const matrixGrade = isNodeItem ? (nodeGradeKey(item) || '') : '';
          const matrixNameHtml = isNodeItem
            ? renderDisplayNameHtml(named(item), { gradeKey: matrixGrade, fallbackIcon: matrixGrade ? '' : 'node' })
            : `${icon(item.kind)}<span>${renderDisplayNameHtml(named(item))}</span>`;
          return `<tr>
          <td title="${esc(named(item))}"><span class="entity-mark">${matrixNameHtml}${item.kind === 'line' && !item.active ? ` <span class="badge warn">${isAssignablePausedLine(item) ? '已暂停' : '未生效'}</span>` : ''}</span></td>
          ${data.groups.map(group => {
            const checked = isMatrixMember(currentProj, group, item);
            const baselineGroup = baseline.byKey.get(group.key);
            const baselineItem = baseline.byKey.get(item.key);
            const old = Boolean(baselineGroup && baselineItem && isMatrixMember(baseProj, baselineGroup, baselineItem));
            const blocked = checked ? '' : memberRestriction(data, group, item);
            const status = checked ? (old ? '✓' : '＋') : (old ? '−' : blocked ? '×' : '·');
            const css = checked !== old ? (checked ? 'pendingadd' : 'pendingremove') : (checked ? 'memberyes' : '');
            const label = named(item) + ' · ' + group.name;
            const locked = group.dynamic || !!memberIdentityLimit(item) || (item.kind === 'line' && !item.active && !isAssignablePausedLine(item)) || (!checked && !!blocked);
            const hint = blocked && item.kind === 'line' && (item.active || isAssignablePausedLine(item))
              ? group.dynamic ? '只读' : group.role === 'front' && !item.legacy ? '前置专用' : '依赖循环'
              : '';
            return `<td class="member-cell ${css}" title="${esc(blocked || label)}">${matrix
              ? `<input type="checkbox" data-cell="${esc(JSON.stringify([group.key, item.key]))}" aria-label="${esc(label)}" ${blocked ? `aria-description="${esc(blocked)}"` : ''} ${checked ? 'checked' : ''} ${locked ? 'disabled' : ''}>`
              : status}${matrix && hint ? `<span class="block small">${hint}</span>` : ''}</td>`;
          }).join('')}
        </tr>`;
        }).join('') : `<tr><td colspan="${data.groups.length + 1}" class="empty">${!project.template
          ? '尚未载入 YAML 模板。 ' + b('前往 YAML 模板', 'view-open', 'template', 'ghost sm')
          : !data.nodes.length
            ? (current
              ? '还没有节点数据。 ' + b('刷新订阅节点', 'refresh-nodes', '', 'primary sm', busy)
              : '还没有节点数据。 ' + b('导入本地节点', 'node-sub-open', 'sources', 'primary sm'))
            : '暂无符合当前筛选条件的节点。 ' + b('查看全局筛选', 'node-sub-open', 'filter', 'ghost sm')}</td></tr>`}</tbody>
      </table>
    </div>
    <div class="row between wrap small">
      <span><span class="memberyes">✓ ${project.importBaseline ? '导入基准' : '已保存'}</span> · ＋ 待应用新增 · − 待应用移出 · · 未加入 · × 不可加入</span>
      <span>显示 ${rows.length} 项资源 × ${data.groups.length} 个策略组</span>
    </div>
  </div>`;
}

function templatePage(data) {
  const currentText = currentTemplateText();
  const hasUnsavedText = hasTemplateTextEdit();
  const badge = templateMismatch
    ? '<span class="badge error">远程绑定不一致</span>'
    : needsPair()
      ? '<span class="badge warn">已应用到本页 · 待保存</span>'
      : hasUnsavedText
        ? (!currentText.trim()
          ? '<span class="badge warn">模板内容为空 · 未应用</span>'
          : '<span class="badge warn">原文已修改 · 待检查</span>')
        : !project.template
          ? '<span class="badge">尚未载入模板</span>'
          : '<span class="badge good">与当前方案一致</span>';
  const { entries: ruleEntries, unverifiable: unverifiableRules } = collectTemplateRules(project.template);
  const rulesCardHtml = project.template ? `<details class="card usage-card" data-template-rules ${templateRulesOpen || focusedRuleId ? 'open' : ''}>
    <summary>
      <div class="row"><span>已应用模板规则（只读定位）</span><span class="badge">${ruleEntries.length}</span></div>
      <div class="row"><span class="small">${ruleEntries.length ? '精确到规则路径，不修改原文' : '当前模板暂无 rules / sub-rules'}</span><span class="usage-chevron">${icon('down')}</span></div>
    </summary>
    ${hasUnsavedText ? '<div class="pad-sm"><div class="path info-banner">此处只读展示当前已应用模板中的规则；下方未应用的 YAML 原文修改已保留，不会被清空或自动应用。</div></div>' : ''}
    ${ruleEntries.length ? ruleEntries.map(entry => {
      const targetGroup = entry.target ? data?.groups?.find(g => g.name === entry.target) : null;
      const targetDesc = entry.status === 'match'
        ? `默认规则 · 目标 ${entry.target || '（空）'}`
        : entry.status === 'sub-rule'
          ? `子规则跳转 · 分支 ${entry.subRule || '（空）'}（不计为策略组出站）`
          : entry.status === 'unverifiable' || entry.status === 'invalid'
            ? '无法自动判定出站目标'
            : `目标 ${entry.target || '（空）'}`;
      const isFocused = Boolean(focusedRuleId && focusedRuleId === entry.id);
      return `<div class="item${isFocused ? ' rule-highlight' : ''}" data-rule-id="${esc(entry.id)}">
        <span class="symbol">${icon('template')}</span>
        <div class="grow">
          <div class="name mono" title="${esc(entry.text)}">${esc(entry.text)}</div>
          <div class="small">${esc(entry.label)} · ${esc(targetDesc)}</div>
        </div>
        ${targetGroup ? b('查看组', 'open', targetGroup.key, 'ghost sm') : ''}
      </div>`;
    }).join('') : '<div class="empty">当前已应用模板中未定义 rules 或 sub-rules。</div>'}
    ${unverifiableRules.length ? `<div class="pad-sm small pendingtext">包含 ${unverifiableRules.length} 条无法自动判定出站目标的条目，已原样保留。</div>` : ''}
  </details>` : '';

  return `<div class="page">
    ${navReturnBarHTML()}
    <div class="page-head">
      <div><h2>YAML 模板 ${helpTip('template', 'p')}</h2><p>在这里编辑策略组结构、分流规则、DNS 等设置。要调整组内成员，请到「策略组」。</p></div>
      <div class="row wrap">${badge}</div>
    </div>
    ${templateMismatch ? '<div class="path error-banner">Sub-Store 中的模板和方案不匹配，暂时无法生成订阅。请重新读取模板，核对后点「保存模板和方案」。</div>' : ''}
    ${project.policy.workbench?.pendingImport?.length ? `<div class="path warn-banner row wrap between">
      <span>还有 ${project.policy.workbench.pendingImport.length} 个组需配置，暂不能正式生成。</span>
      ${b('去配置成员', 'open', 'group:' + project.policy.workbench.pendingImport[0], 'sm')}</div>` : ''}
    ${card('导入 YAML', `<div class="pad-sm">
      ${fileInput('template', '选择本地文件，先预览策略组与成员的变化', '.yaml,.yml')}
      <p class="small muted">导入后会转换为 ProxyFlow 标准模板。订阅来源单独管理。客户端 YAML 只能还原已有成员，要恢复自动筛选和排序，请同时导入配套的编排方案。</p>
    </div>`)}
    ${rulesCardHtml}
    ${card(esc(project.templateLabel ?? fileLabel(remote?.templateFile) ?? (project.template ? '已载入的 YAML 模板' : '尚未载入模板')), `<div class="pad stack">
      <div class="row wrap between">
        <div class="row wrap">
          ${current ? b('重新读取 Sub-Store 模板', 'template-reload', '', '', busy) : ''}
          ${b('预览修改', 'template-check', '', 'primary', busy || !currentText.trim())}
          ${b('导出编辑中的 YAML', 'template-export-text', '', 'ghost', !currentText)}
        </div>
        ${hasUnsavedText ? b('还原到已应用的版本', 'template-reset-text', '', 'ghost sm') : ''}
      </div>
      ${templateStatus ? `<div class="small info-text" role="status">${esc(templateStatus)}</div>` : templateNextStep ? `<div class="small info-text">${esc(templateNextStep)}</div>` : ''}
      ${project.template ? (() => {
        const managedCount = data.groups.filter(g => g.members.length > 0 || g.membership?.rule).length;
        return `<div class="path info-banner row between wrap">
          <div class="grow">
            <strong>组内成员（<code>proxies</code>）在「策略组」里管理</strong>
            <p class="small mt1">当前有 ${managedCount}/${data.groups.length} 个组已设置成员或筛选条件。模板里不显示这些成员，生成订阅时会自动写回 YAML。</p>
          </div>
          ${data.groups.length ? b('查看策略组', 'open', data.groups[0].key, 'sm') : ''}
        </div>`;
      })() : '<p class="small muted">也可以粘贴包含策略组和分流规则的 YAML 再预览。</p>'}
      <div>
        <label class="label" for="template-yaml-editor">${project.template ? '编辑当前模板' : '粘贴 YAML'}</label>
        <textarea id="template-yaml-editor" class="full template-editor" data-field="templateText" aria-label="YAML 模板原文">${esc(currentText)}</textarea>
      </div>
      <div class="small">${current ? esc(singleEditor) + ' ' : ''}${esc(privateFiles)}</div>
    </div>`)}
  </div>`;
}

function issuesPage(data) {
  const cats = categorizeDiagnostics(data.diagnostics);
  const missing = project.snapshot ? missingReferences(project.policy, effectiveSnapshot(project)) : [];
  const pausedLines = data.pausedLines ?? [];
  const staleWarnings = cats.warnings.filter(w => staleWarningCodes.has(w.code));
  const activeWarnings = cats.warnings.filter(w => !staleWarningCodes.has(w.code));
  const pending = cats.errors.filter(d => d.code === 'E_STANDARD_IMPORT_PENDING');
  const activeVisible = [...cats.errors.filter(d => d.code !== 'E_STANDARD_IMPORT_PENDING'), ...activeWarnings, ...cats.infos];
  const staleTotal = missing.length + pausedLines.length;
  const hasVisible = activeVisible.length > 0 || pending.length > 0;

  const staleSection = staleTotal ? `<details class="card pad-sm stale-panel" data-stale-panel ${staleOpen ? 'open' : ''}>
    <summary class="small" style="cursor:pointer;font-weight:600">历史失效与未生效设置（${staleTotal} 项 · 默认折叠，不阻断正式保存）</summary>
    <div class="stack-sm mt2">
      <p class="small">节点暂时消失或被排除时，原设置会保留。同一节点恢复并通过筛选后，设置自动生效。也可改绑其他节点，或预览后清理。清理可以撤销。</p>
      ${pausedLines.length ? `<div class="section stack-sm">
        <h3>已暂停的链式线路（${pausedLines.length}）</h3>
        ${pausedLines.map(pl => {
          const landingPresent = data.nodes.some(n => n.id === pl.nodeId);
          return `<div class="item">
            <div class="grow">
              ${entityMark({ kind: 'line', name: pl.name })}
              <div class="small mt1">未生效原因：${esc(pauseReasonLabels[pl.reason] ?? pl.reason)}</div>
            </div>
            <div class="row wrap">
              ${b('查看线路', 'open-line', pl.id, 'ghost sm')}
              ${b('编辑前置', 'editline', pl.id, 'ghost sm')}
              ${!landingPresent ? b('重新绑定落地', 'rebind', pl.nodeId, 'ghost sm') : ''}
              ${b('删除线路', 'prune-line', pl.id, 'ghost danger sm')}
            </div>
          </div>`;
        }).join('')}
      </div>` : ''}
      ${missing.length ? `<div class="section stack-sm">
        <h3>连接身份未出现（${missing.length}）</h3>
        ${missing.map(([id, links]) => `<div class="item">
          <div class="grow">
            ${entityMark({ kind: 'node', name: project.policy.workbench?.names?.[id] ?? `旧身份 ${id.slice(0, 12)}…` })}
            ${referencesHTML(links)}
          </div>
          <div class="row wrap">
            ${b('选择对应节点', 'rebind', id, 'ghost sm')}
            ${b('预览并清理', 'prune-ref', id, 'ghost danger sm')}
          </div>
        </div>`).join('')}
      </div>` : ''}
      ${staleWarnings.length ? `<details class="small"><summary>原始暂停提示详情（${staleWarnings.length}）</summary><div class="mt1 stack-sm">${diagnosticList(staleWarnings, data)}</div></details>` : ''}
    </div>
  </details>` : '';

  return `<div class="page">
    <div class="page-head">
      <div><h2>配置检查</h2><p>请先解决「需要处理」的问题。建议和提示不影响保存。</p></div>
    </div>
    <div class="diag-summary">
      <div class="diag-stat ${cats.errors.length ? 'has-error' : ''}">
        <span class="small">需要处理</span>
        <strong>${cats.errors.length}</strong>
        <span class="small">解决后才能保存和生成</span>
      </div>
      <div class="diag-stat ${activeWarnings.length ? 'has-warn' : ''}">
        <span class="small">建议关注</span>
        <strong>${activeWarnings.length}</strong>
        <span class="small">可继续保存${staleTotal ? `（另有 ${staleTotal} 项已折叠失效设置）` : ''}</span>
      </div>
      <div class="diag-stat ${cats.infos.length ? 'has-info' : ''}">
        <span class="small">提示</span>
        <strong>${cats.infos.length}</strong>
        <span class="small">正常空组与前置空组兜底说明</span>
      </div>
    </div>
    ${card('检查结果', hasVisible ? `<div class="pad-sm stack-sm">
      ${pending.length ? `<details class="path warn-banner" data-pending-groups ${pending.length === 1 ? 'open' : ''}>
        <summary>${pending.length} 个策略组需要配置成员或核对导入条件</summary>
        <div class="row wrap mt1">${pending.map(d => b(d.detail, 'open', 'group:' + d.detail, 'sm')).join('')}</div>
      </details>` : ''}
      ${diagnosticList(activeVisible, data)}
    </div>` : !project.template ? `<div class="empty">尚未载入 YAML 模板。 ${b('前往 YAML 模板', 'view-open', 'template', 'ghost sm')}</div>`
      : !data.nodes.length ? `<div class="empty">尚未载入节点数据。 ${current ? b('刷新订阅节点', 'refresh-nodes', '', 'primary sm', busy) : b('导入本地节点', 'node-sub-open', 'sources', 'primary sm')}</div>`
      : `<div class="diag-empty">
      <div class="diag-empty-icon">${icon('check')}</div>
      <h3>未发现编排阻断问题</h3>
      <p class="small">节点、策略组成员、引用关系和用途限制均已通过检查。${staleTotal ? `另有 ${staleTotal} 项历史失效设置已折叠保留。` : ''}</p>
    </div>`)}
    ${staleSection}
    <details class="card pad-sm">
      <summary class="small" style="cursor:pointer;font-weight:600">检查范围和技术说明${cats.notes.length ? `（${cats.notes.length} 项补充说明）` : ''}</summary>
      <div class="stack-sm mt2">
        <p class="small">ProxyFlow 会检查节点、筛选条件、策略组成员和链式线路，查找缺失或循环引用。这里不测试网络连通性。请在目标 Mihomo 客户端验证完整配置。</p>
        ${cats.notes.length ? diagnosticList(cats.notes, data) : '<p class="small">暂无补充说明。</p>'}
      </div>
    </details>
  </div>`;
}

function distributionFileName(suffix) {
  const output = current?.active?.outputFile || current?.active?.policyFile || 'ProxyFlow';
  const prefix = output.replace(/-(?:Output|Policy)$/i, '') || 'ProxyFlow';
  return `${prefix.slice(0, 63 - suffix.length)}-${suffix}`;
}

function defaultOverlayFileName(mode) {
  return distributionFileName(mode === 'managed' ? 'OpenClash' : 'Platform');
}

function outputPage(data) {
  const output = previewState(data);
  const instructions = {
    'no-template': ['尚未载入 YAML 模板。', b('前往 YAML 模板', 'view', 'template', 'ghost sm')],
    'no-nodes': ['尚无节点数据。请先读取或刷新节点数据。', b('前往节点管理', 'view', 'node', 'ghost sm')],
    blocked: ['暂时无法生成订阅。请先解决「配置检查」中需要处理的问题。', b('查看配置检查', 'view', 'issues', 'ghost sm')],
    offline: ['已用本地节点和当前方案生成 YAML。'],
    generated: [`Sub-Store 已生成「${current?.active?.outputFile || 'Output'}」（修订 ${saved.policy.revision}）。可下载完整 YAML。使用 Gist 等同步服务时，还需发布到订阅地址。`],
    redacted: ['当前节点数据已脱敏，只能核对策略组和成员。请先导入含连接参数的节点 YAML，再导出完整配置。', b('导入离线来源', 'node-sub-open', 'sources', 'ghost sm')],
    draft: ['有未保存的修改。生成订阅只使用已保存的方案和模板，请先保存。'],
    unverified: ['已收到生成结果，尚未确认是否与当前方案和节点一致。请核对后再使用。'],
    stale: ['方案或节点已变更。请重新生成正式订阅。'],
    online: ['这里预览的是配置结构。点「生成正式订阅」后，Sub-Store 会生成完整 YAML。'],
  };
  const [message, recovery] = instructions[output.state];
  const groups = data.groups.filter(g => previewHidden || !g.hidden);
  const canGenerate = !!current && !dirty() && !needsPair() && !templateMismatch && !busy;

  const defaultProviderName = distributionFileName('Nodes');
  const overlayHasContent = Boolean(overlayYaml.trim());
  const overlayValidation = overlayHasContent ? validatePlatformOverlay(overlayYaml) : { ok: false, empty: true, keys: [] };
  const overlaySmartActive = Boolean(overlayValidation.ok && overlayValidation.overlay?.['proxyflow-overlay']?.['convert-url-test-to-smart']);
  const overlaidFullReady = Boolean(data.ok && (data.config || (generated?.state === 'verified' && generated.yaml)));
  const overlaidSummaryTag = overlayValidation.ok
    ? `${overlayValidation.keys.length} 项差异${overlaySmartActive ? ' + 自动转 Smart' : ''}`
    : '尚未填写差异';
  const overlaidDownloadLabel = overlaidFullReady
    ? `下载本地预览（${overlaidSummaryTag}）`
    : `导出配置模板（${overlaidSummaryTag}，不含节点）`;
  const overlaidDownloadDisabled = Boolean(!project.template || !overlayValidation.ok);
  const providerSortLabels = { grade: 'IP 质量优先', alpha: '首字母 / 拼音', source: '按来源分组', original: '原始顺序' };

  const showReadyCard = Boolean(current && pendingGeneration?.completed && pendingGeneration.kind === 'generate');
  const hideDuplicateStatusBanner = showReadyCard && output.state === 'generated';
  const isGeneratedCurrent = Boolean(current && output.state === 'generated' && output.yaml && !pendingGeneration?.inFlight);
  const isStaleGenerated = Boolean(current && output.state === 'stale' && !pendingGeneration?.inFlight);
  const generateBtnHtml = !current ? '' : isGeneratedCurrent
    ? `<button type="button" data-act="generate" data-id="" class="subtle" ${!canGenerate ? 'disabled' : ''} title="已按保存的方案生成订阅。点击可再次生成。">${icon('refresh')}<span>再生成一次</span></button>`
    : b(pendingGeneration?.inFlight ? '正在生成中…' : (isStaleGenerated ? '重新生成正式订阅' : '生成正式订阅'), 'generate', '', 'primary', !canGenerate);

  const statusCard = card('主订阅生成与状态', `<div class="pad stack-sm">
    <div class="prop-grid" style="padding:0">
      ${propRow('正式方案', current ? `修订 ${saved.policy.revision}${dirty() ? ' · <span class="pendingtext">有未保存修改</span>' : ' · <span class="good-text">已保存并核对</span>'}` : '离线模式')}
      ${propRow('当前节点数据', esc(snapshotLabel(true)))}
      ${propRow('订阅生成状态', `<span data-output-state="${esc(output.state)}">${output.state === 'generated' ? '<span class="badge good">已在 Sub-Store 生成</span>' : output.state === 'offline' ? '<span class="badge good">离线已生成 YAML</span>' : output.state === 'unverified' ? '<span class="badge warn">待核对</span>' : output.state === 'blocked' ? '<span class="badge error">已阻断</span>' : output.state === 'stale' ? '<span class="badge warn">方案已更新 · 待重新生成</span>' : '<span class="badge">结构预览</span>'}</span>`)}
    </div>
    ${pendingGenerationCardHTML(data)}
    ${hideDuplicateStatusBanner ? '' : `<div class="path ${output.state === 'blocked' ? 'error-banner' : output.state === 'generated' ? 'good-banner' : ''}" data-output-state="${esc(output.state)}">
      <div class="row between wrap"><span>${esc(message)}</span>${recovery ?? ''}</div>
    </div>`}
    ${output.issue ? diagnosticList([output.issue], data) : ''}
    <div class="row wrap">
      ${isGeneratedCurrent
        ? b('下载完整 YAML', 'download-yaml', '', 'primary', !output.yaml) + generateBtnHtml
        : generateBtnHtml + b('下载完整 YAML', 'download-yaml', '', output.yaml ? 'primary' : '', !output.yaml)}
      ${!current && isStandard(project.policy) && (!data.ok || dirty()) ? b('下载未验证草稿', 'export-draft', '', 'ghost sm') : ''}
      ${!output.yaml && current && !pendingGeneration?.inFlight ? '<span class="small muted">生成期间可在这里查看进度。网页请求超时后，工作台会继续查询后台结果。</span>' : ''}
    </div>
    <div class="delivery-panel small" data-testid="client-delivery-guide">
      <div class="guide-title">如何更新客户端订阅？</div>
      <ul>
        <li><strong>通过 Sub-Store 同步（启用 Cloudflare Access 时推荐）</strong>。在「同步」中，将主订阅文件 <code>${esc(current?.active?.outputFile || 'Output')}</code>和需要的附属订阅加入同一个任务，推送到 <strong>GitHub Secret Gist</strong> 或 <strong>GitLab Snippet</strong>。主订阅和附属订阅共用检测缓存。</li>
        <li><strong>手动同步前</strong>，先暂停定时任务，等正在上传的任务结束，以免旧文件覆盖新版本。生成成功后仍需同步。发布后请从客户端订阅地址下载文件核对。</li>
        <li><strong>直接订阅</strong>。在未启用 Access 的内网中，或使用 <code>/share/file/...</code> 分享链接时，客户端每次刷新都会按最新保存的方案生成订阅。</li>
      </ul>
      ${isGeneratedCurrent ? `<div class="row wrap">${fileInput('compare-published', '核对已发布的主订阅', '.yaml,.yml,.txt,text/plain')}<span class="muted">选择下载的原始 YAML，仅在本机比对本次生成结果。</span></div>` : ''}
      ${current && online?.generateUrl ? `<div class="row wrap">${b('复制主订阅文件链接', 'copy-output-url', '', 'subtle sm', false, 'title="含管理路径，请勿公开分享；若域名启用了 Cloudflare Access 请改用同步到 Gist/GitLab"')}<span class="muted">（仅限内网或无 Access 环境）</span></div>` : ''}
    </div>
  </div>`);

  const previewBody = `<div class="pad stack-sm">
    <div class="row between wrap">
      <div class="seg" role="tablist">
        <button type="button" data-act="preview-mode" data-id="structure" class="${!previewYaml ? 'on' : ''}">面板结构预览</button>
        <button type="button" data-act="preview-mode" data-id="yaml" class="${previewYaml ? 'on' : ''}">YAML 配置</button>
      </div>
      ${!previewYaml ? b(previewHidden ? '隐藏客户端隐藏组' : '显示客户端隐藏组', 'preview-hidden', '', 'subtle sm', !data.groups.some(g => g.hidden)) : ''}
    </div>
    ${previewYaml
      ? (output.yaml ? `<pre class="path code-preview">${esc(output.yaml)}</pre>` : '<div class="empty">点击上方「生成正式订阅」后可在此查看完整 YAML 正文。</div>')
      : groups.map(g => `<details class="panelbox"><summary>
          ${entityMark(referenceEntity(data, g.name))}
          <span class="small"> · ${g.members.length} 项实际成员${g.emptyFallback ? '（输出时 REJECT 兜底）' : ''}</span>
        </summary>
        ${!g.resolved ? '<p class="small mt1">模板中的引用，待输入齐全后核对。</p>' : ''}
        ${g.dynamic ? '<p class="small mt1">实际成员由 Mihomo 决定。这里只列出模板中直接指定的成员。</p>' : ''}
        ${g.emptyFallback ? '<p class="small mt1 info-text">当前无实际成员；生成订阅时将输出 proxies: [REJECT]，有成员后自动取消。</p>' : ''}
        ${g.members.map(name => {
          const item = data.activeByName.get(name);
          return actionRow(name, item?.description ?? '', item?.kind ?? 'reference');
        }).join('')}
      </details>`).join('') || '<div class="empty">暂无策略组</div>'}
  </div>`;

  const companionListCard = current && online ? card('已创建的附属订阅文件', `<div class="pad stack-sm">
    <p class="small muted">这些文件保存在 Sub-Store「文件」中。可复制文件链接，或在 Sub-Store「同步」中将文件加入 Gist 任务。</p>
    ${companionOutputs.length ? `<div class="stack-xs">
      ${companionOutputs.map(item => {
        const editableOverlay = Boolean(item.inlineOverlay || item.overlayFile);
        return `<div class="item">
          <div class="grow">
            <div class="row wrap">
              <strong class="mono">${esc(item.name)}</strong>
              <span class="badge ${item.mode === 'provider' ? 'info' : ''}">${item.mode === 'provider'
                ? `纯节点订阅 · ${esc(providerSortLabels[item.providerSort] ?? item.providerSort)}`
                : (item.inlineOverlay ? '完整配置' : item.overlayFile ? `完整配置 · 差异文件 ${esc(item.overlayFile)}` : '完整配置')}</span>
              <span class="badge ${item.paired ? 'good' : 'warn'}">${item.paired ? '版本已配对' : '待同步升级'}</span>
            </div>
          </div>
          <div class="row wrap">
            ${editableOverlay ? b('查看 / 编辑配置', 'edit-overlay-file', item.name, 'subtle sm', overlayCreateBusy || busy) : ''}
            ${b('复制订阅链接', 'copy-companion-url', item.name, 'subtle sm', false, 'title="含管理路径，请勿公开分享；建议在 Sub-Store「同步」将该文件推送到 Gist 使用"')}
          </div>
        </div>`;
      }).join('')}
    </div>` : '<div class="empty">暂无附属订阅文件。</div>'}
  </div>`) : '';

  const distributionActions = (name, action, id, label, disabled) => {
    const existing = companionOutputs.find(file => file.name === name);
    const taken = existing || occupiedDistributionNames.has(name);
    const editable = existing && (existing.inlineOverlay || existing.overlayFile);
    return `<div class="row wrap">
      <code>${esc(name)}</code>
      ${taken ? `<span class="small muted">${existing ? '已创建' : '名称已被占用'}</span>
        ${editable ? b('查看 / 编辑配置', 'edit-overlay-file', name, 'subtle sm', overlayCreateBusy || busy) : ''}
        ${existing ? b('复制订阅链接', 'copy-companion-url', name, 'subtle sm') : ''}
        ${b('另存为新文件', action, id + '-another', 'subtle sm', disabled)}`
        : b(label, action, id, 'primary sm', disabled)}
    </div>`;
  };
  const pureNodeTabHtml = `<div class="stack-sm">
    <p class="small">适合已有本地配置、只想通过 <code>proxy-providers</code> 更新节点的客户端。<strong>纯节点列表</strong>不含策略组和分流规则。链式线路名称末尾带 <code>【链】</code>，用于避免循环引用。「仅落地」节点不会单独列出。</p>
    ${current && online ? `<div class="stack-xs">
      <div class="row wrap">
        <select data-field="provider-create-sort" aria-label="纯节点默认排序" style="width:auto">
          ${Object.entries(providerSortLabels).map(([k, label]) => `<option value="${k}"${providerCreateSort === k ? ' selected' : ''}>排序：${label}</option>`).join('')}
        </select>
      </div>
      ${distributionActions(defaultProviderName, 'create-provider-output', 'nodes', '在 Sub-Store 创建纯节点文件', providerCreateBusy || busy)}
      <div class="small muted">文件创建后，可以复制其链接，或在 Sub-Store「同步」推送到 Gist。配套配置通过 proxy-providers 读取这个节点列表。</div>
    </div>` : ''}
    <div class="row wrap">
      <p class="small muted">${esc(TEMPLATE_EXPORT_PRIVACY_NOTE)}</p>
      ${b('导出配套 YAML 配置文件', 'export-provider-template', '', current ? '' : 'primary', !project.template, 'title="导出的配置不含节点，已按当前策略组设置筛选规则。请填入纯节点订阅链接。"')}
    </div>
    ${providerExportReport ? `<div class="path ${providerExportReport.downgrades.length ? 'warn-banner' : 'good-banner'} small" data-testid="provider-export-report">
      <div><strong>已导出配套 YAML 配置文件：</strong>共 ${providerExportReport.summary.groupCount} 个策略组（其中 ${providerExportReport.summary.providerGroupCount} 个已自动接入 <code>proxy1</code> 节点池${providerExportReport.summary.chainGroupCount ? `，含 ${providerExportReport.summary.chainGroupCount} 个链式组` : ''}）。</div>
      ${providerExportReport.downgrades.length ? `<div class="mt1"><strong>以下 ${providerExportReport.downgrades.length} 项规则无法仅靠节点名称匹配。配套 YAML 已简化这些规则，主订阅不受影响。</strong><ul class="mt1">${providerExportReport.downgrades.slice(0, 8).map(d => `<li><strong>${esc(d.group)}</strong>：${esc(d.reason)}</li>`).join('')}${providerExportReport.downgrades.length > 8 ? `<li>… 其余 ${providerExportReport.downgrades.length - 8} 项详见导出文件顶部注释</li>` : ''}</ul></div>` : '<div class="mt1">所有策略组规则均已转换为按名称筛选的正则表达式。</div>'}
    </div>` : ''}
  </div>`;

  const overlayUploadDisabled = Boolean(!project.template || (overlayEditing && !overlayEditUnlocked));
  const managedMode = Boolean(current && online && !overlayEditing && overlayMode === 'managed');
  const modePicker = current && online && !overlayEditing ? `<div class="seg" role="group" aria-label="平台运行参数">
    ${[['managed', '由 OpenClash 管理运行参数'], ['custom', '自定义平台差异']].map(([id, label]) =>
      `<button type="button" data-act="overlay-mode" data-id="${id}" aria-pressed="${overlayMode === id}" class="${overlayMode === id ? 'on' : ''}">${label}</button>`).join('')}
  </div>` : '';
  const managedTab = `<p class="small">节点、策略组和规则跟随主方案。DNS、TUN、端口和管理设置由 OpenClash 接管。</p>
    <p class="small muted">如需 Smart 转换，请在 OpenClash 中设置。</p>
    <div class="row wrap">
      ${b('下载本地配置（YAML）', 'generate-platform', 'openclash', 'primary', busy || overlayCreateBusy || !data.ok || dirty() || needsPair() || templateMismatch)}
    </div>
    <p class="small muted">按已保存的方案生成完整配置，下载后可手动导入 OpenClash。</p>`;
  const overlayFileForm = current && online && !overlayEditing ? `<div class="stack-xs">
    <div class="overlay-step-label">供客户端持续更新</div>
    ${distributionActions(defaultOverlayFileName(overlayMode), 'create-overlay-output', overlayMode,
      '在 Sub-Store 创建订阅文件', overlayCreateBusy || busy || !project.template || (!managedMode && !overlayValidation.ok))}
  </div>` : '';
  const editHeader = overlayEditing ? `<div class="path info-banner small row wrap">
    <div class="grow">
      <strong>${esc(overlayEditing.targetFileName)}</strong> · ${overlayEditUnlocked ? '编辑中' : '只读'}
    </div>
    ${!overlayEditing.managed && !overlayEditUnlocked ? b('解锁编辑', 'unlock-overlay-edit', '', 'subtle sm') : ''}
    ${b('退出查看', 'cancel-overlay-edit', '', 'ghost sm')}
  </div>` : '';
  const managedEdit = `<p class="small">该文件的运行参数由 OpenClash 管理。
    ${overlaySmartActive ? '此文件保留创建时的 Smart 转换设置。' : ''}</p>`;
  const overlayTabHtml = `<div class="stack-sm" data-testid="platform-overlay-panel">
    ${modePicker}
    ${editHeader}
    ${managedMode ? `${managedTab}${overlayFileForm}` : overlayEditing?.managed ? managedEdit : `<p class="small">上传参考 YAML 或填写差异。节点、策略组和分流规则继续跟随主方案。</p>
    ${!overlayEditing ? '<div class="small muted" data-testid="overlay-draft-banner">当前为新建草稿。</div>' : ''}
    <div class="stack-xs">
      <div class="overlay-step-label">准备平台差异</div>
      <div class="row wrap">
        <label class="btn ${!overlayHasContent && !overlayEditing ? 'primary' : 'subtle'} sm${overlayUploadDisabled ? ' is-disabled' : ''}" data-testid="overlay-upload-btn" title="浏览器会对照主模板，只提取平台差异">
          ${icon('upload')}<span>从已有 YAML 提取差异</span>
          <input type="file" data-field="overlay-ref-file" accept=".yaml,.yml,text/yaml,text/plain" style="display:none"${overlayUploadDisabled ? ' disabled' : ''}>
        </label>
        ${b('端口覆写示例', 'overlay-preset', 'openclash', 'subtle sm', Boolean(overlayEditing && !overlayEditUnlocked))}
        ${b('Smart 转换示例', 'overlay-preset', 'openclashSmart', 'subtle sm', Boolean(overlayEditing && !overlayEditUnlocked))}
        <span class="badge ${overlayValidation.ok ? 'good' : overlayHasContent ? 'error' : ''}" data-testid="overlay-validation-badge">${overlayValidation.ok
          ? `✓ 差异有效（${overlayValidation.keys.length} 项${overlaySmartActive ? ' · 含自动转 Smart' : ''}）`
          : overlayHasContent
            ? esc(feedbackText(overlayValidation.code))
            : '等待提取或填入差异'}</span>
      </div>
    </div>
    ${overlayExtractReport?.noRuntimeFields ? `<div class="path info-banner small">参考 YAML 未包含平台运行参数。
      ${current && online && !overlayEditing ? b('切换到 OpenClash 管理', 'overlay-mode', 'managed', 'subtle sm') : ''}
    </div>` : ''}
    ${overlayExtractReport ? `<div class="path ${overlayExtractReport.empty ? 'warn-banner' : 'good-banner'} small" data-testid="overlay-extract-report">
      <div><strong>已完成与主模板的自动差异提取：</strong>${overlayExtractReport.empty
        ? '没有可应用的平台差异。'
        : [
            overlayExtractReport.addedKeys.length ? `新增 ${overlayExtractReport.addedKeys.join('、')}` : '',
            overlayExtractReport.modifiedKeys.length ? `覆盖 ${overlayExtractReport.modifiedKeys.join('、')}` : '',
            overlayExtractReport.removedKeys.length ? `移除 ${overlayExtractReport.removedKeys.join('、')}` : '',
            overlayExtractReport.smartConverted ? `仅将匹配的 ${overlayExtractReport.smartConvertedCount} 个测速组转为 Smart` : '',
          ].filter(Boolean).join('；') + '。'}</div>
      ${overlayExtractReport.ignoredKeys.length ? `<div class="mt1 muted">已安全跳过 ${overlayExtractReport.ignoredKeys.map(i => esc(i.key)).join('、')}（节点与分流规则继续统一由主工作台同步）。</div>` : ''}
    </div>` : ''}
    <textarea data-field="overlay-yaml" class="mono${overlayEditing && !overlayEditUnlocked ? ' overlay-editor-locked' : ''}" rows="9" spellcheck="false" aria-label="平台差异参数 YAML"${overlayEditing && !overlayEditUnlocked ? ' readonly' : ''} placeholder="# 仅填写与主模板不同的参数。设为 null 可移除对应项。&#10;# redir-port: 7892&#10;# tun: null">${esc(overlayYaml)}</textarea>
    ${!overlaidFullReady ? `<p class="small muted">${esc(TEMPLATE_EXPORT_PRIVACY_NOTE)}</p>` : ''}
    ${current && online ? (overlayEditing ? `<div class="row wrap">
      ${b(overlayCreateBusy ? '保存中…' : `保存差异修改至 ${overlayEditing.targetFileName}`, 'save-overlay-file', '', 'primary sm', overlayCreateBusy || busy || !overlayEditUnlocked || !overlayValidation.ok)}
      ${b(overlaidDownloadLabel, 'export-overlaid-yaml', '', 'subtle sm', overlaidDownloadDisabled)}
    </div>` : `${overlayFileForm}
    <div class="row wrap">${b(overlaidDownloadLabel, 'export-overlaid-yaml', '', 'subtle sm', overlaidDownloadDisabled)}</div>`) : `<div class="row wrap">
      ${b(overlaidDownloadLabel, 'export-overlaid-yaml', '', 'primary', overlaidDownloadDisabled)}
    </div>`}`}
  </div>`;

  const multiOutputCard = card('分发配置', `<div class="pad stack-sm" data-testid="multi-output-card">
    <div class="seg" role="tablist" aria-label="多端分发类型" style="align-self:flex-start;flex-wrap:wrap">
      <button type="button" role="tab" data-act="multi-output-tab" data-id="provider" aria-selected="${multiOutputTab === 'provider'}" class="${multiOutputTab === 'provider' ? 'on' : ''}">纯节点列表</button>
      <button type="button" role="tab" data-act="multi-output-tab" data-id="overlay" aria-selected="${multiOutputTab === 'overlay'}" class="${multiOutputTab === 'overlay' ? 'on' : ''}">完整配置</button>
    </div>
    ${multiOutputTab === 'overlay' ? overlayTabHtml : pureNodeTabHtml}
  </div>`);

  const backupCard = card('导出留档与迁移', `<div class="pad stack-sm" data-testid="backup-export-card">
    <p class="small muted">这里只备份 ProxyFlow 工作区。重置前，请另存 Sub-Store 整库备份，并在配置相同的空白实例中试恢复。</p>
    ${current ? `<div class="item"><div class="grow"><strong>工作区备份 JSON</strong>
      <div class="small muted">一起备份当前 YAML 模板和编排方案。可选加密带走 API 密钥和 Bark 通知设置。不含订阅来源、节点和缓存。</div></div>
      ${b('备份工作区', 'workspace-export', '', 'primary sm', !project.template || busy)}</div>` : ''}
    <details class="panelbox">
      <summary>检查 Sub-Store 整库恢复请求大小</summary>
      <p class="small">手动恢复时，上传请求可能超过默认的 1 MiB 限制。请核对后端和反向代理的上限。这里只在本机估算大小，不上传或恢复文件。</p>
      ${fileInput('measure-restore', '选择 Sub-Store 整库 JSON', '.json')}
    </details>
    ${data.ok ? installationSize() : ''}
    <div class="item">
      <div class="grow"><strong>结构模板 YAML</strong><div class="small muted">保留组结构与分流规则。单独导入后可能需重新分配成员。${esc(TEMPLATE_EXPORT_PRIVACY_NOTE)}</div></div>
      ${b('导出结构模板', 'export-portable-template', '', current ? 'sm' : 'primary sm', !project.template)}
    </div>
    <div class="item">
      <div class="grow"><strong>编排方案 JSON</strong><div class="small muted">${data.ok
        ? '包括全局筛选、策略组成员、排序、节点用途、链式线路、命名和检测设置。不含模板正文和节点凭据。'
        : '方案还有问题，可以先导出 JSON。下次在这里导入后继续编辑。'}</div></div>
      ${b(data.ok ? '导出编排方案' : '导出编排方案（含待修项）', 'export-policy', '', 'sm', !project.policy)}
    </div>
    ${!current ? `<div class="item">
      <div class="grow"><strong>完整项目备份</strong><div class="small muted">整套离线工作区的完整恢复包（含节点、模板与编排方案），用于离线迁移或灾难恢复。</div></div>
      ${b('导出完整备份', 'export-backup', '', 'sm', !data.ok || project.snapshot?.kind !== 'production')}
    </div>` : ''}
    ${!current && isStandard(project.policy) && (!data.ok || dirty()) ? `<div class="item">
      <div class="grow"><strong>未验证草稿</strong><div class="small muted">离线模式存在未保存或待修复的编辑修改，可临时导出本地留底。</div></div>
      ${b('下载未验证草稿', 'export-draft', '', 'ghost sm')}
    </div>` : ''}
    <details class="panelbox">
      <summary>更多原始与排错文件</summary>
      <div class="stack-sm mt2">
        <div class="item">
          <div class="grow"><strong>工作区模板原文 YAML</strong><div class="small muted">标准化后的基础模板。请搭配同一工作区的编排方案 JSON 恢复。</div></div>
          ${b('导出工作区模板', 'export-template', '', 'subtle sm', !project.baseText)}
        </div>
        <div class="item">
          <div class="grow"><strong>脱敏节点快照 JSON</strong><div class="small muted">包含节点列表和 IP 质量数据，方便离线排查问题。不含连接密钥。</div></div>
          ${b('导出脱敏快照', 'export-snapshot', '', 'subtle sm', project.snapshot?.kind !== 'preview' || !project.snapshot?.nodes?.length)}
        </div>
      </div>
    </details>
    <p class="small muted">${esc(privateFiles)}</p>
  </div>`);

  const onlinePolicyImportCard = online && current ? card('从本地恢复工作区或编排方案', `<div class="pad stack-sm" data-testid="online-policy-import-card">
    <p class="small muted">工作区备份会同时恢复模板和方案。旧版草稿和编排方案只恢复方案。可先预览、载入和撤销。<strong>保存后才会写入 Sub-Store</strong>。</p>
    ${fileInput('online-policy', '选择备份或编排方案 JSON', '.json')}
  </div>`) : '';

  const tabBody = outputTab === 'multi'
    ? `${pendingGeneration?.platform ? pendingGenerationCardHTML(data) : ''}${companionListCard}${multiOutputCard}`
    : outputTab === 'backup'
      ? `${backupCard}${onlinePolicyImportCard}`
      : `${statusCard}${card('配置预览', previewBody)}`;

  return `<div class="page">
    <div class="page-head">
      <div><h2>订阅输出 ${helpTip('output', 'p')}</h2><p>生成主订阅，为其他客户端创建订阅文件，或备份工作区。</p></div>
      <div class="seg" role="tablist" aria-label="订阅输出分区">
        <button type="button" role="tab" data-act="output-tab" data-id="main" aria-selected="${outputTab === 'main'}" class="${outputTab === 'main' ? 'on' : ''}">主订阅生成</button>
        <button type="button" role="tab" data-act="output-tab" data-id="multi" aria-selected="${outputTab === 'multi'}" class="${outputTab === 'multi' ? 'on' : ''}">多端分发${companionOutputs.length ? ` (${companionOutputs.length})` : ''}</button>
        <button type="button" role="tab" data-act="output-tab" data-id="backup" aria-selected="${outputTab === 'backup'}" class="${outputTab === 'backup' ? 'on' : ''}">备份与迁移</button>
      </div>
    </div>
    ${tabBody}
  </div>`;
}

function settingsPage() {
  const canExportJournal = Boolean(pairRecovery?.journal?.previousTemplateContent && pairRecovery?.journal?.previousPolicyContent);
  const recoveryCard = pairRecovery && pairRecovery.type !== 'updating' ? card('成对更新恢复', `<div class="pad stack-sm">
    ${pairRecovery.type === 'resume'
      ? `<div class="path warn-banner">上次只保存了模板，方案尚未保存。生成已暂停，请核对后继续保存方案。</div>
         <div class="row wrap">${b('核对并继续成对更新', 'pair-resume', '', 'primary', busy)}${canExportJournal ? b('下载中断现场恢复备份', 'pair-journal-export', '', 'ghost sm', busy) : ''}</div>`
      : `<div class="path error-banner">上次保存可能只完成了一半。为防止覆盖，工作台不会自动回退或覆写远程文件；请在 Sub-Store 核对模板和方案${canExportJournal ? '，必要时可下载下方中断现场恢复备份' : '并使用私密恢复包'}。</div>
         ${canExportJournal ? `<div class="row wrap">${b('下载中断现场恢复备份', 'pair-journal-export', '', 'sm', busy)}</div>` : ''}`}
  </div>`, '<span class="badge error">优先处理</span>') : '';

  const onlineCard = online ? card('Sub-Store 工作区连接', `<div class="pad stack-sm">
    <div class="path">${esc(singleEditor)} ${esc(privateFiles)}</div>
    ${current ? `<div class="prop-grid" style="padding:0">
      ${propRow('订阅输出文件', esc(fileLabel(current.active.output)))}
      ${propRow('节点组合', esc(current.active.collection))}
      ${propRow('工作台文件', esc(location.pathname.split('/').pop()))}
      ${propRow('核心脚本文件', esc(current.active.bundleFile))}
      ${propRow('节点快照文件', esc(current.active.snapshotFile))}
      ${propRow('编排方案文件', esc(fileLabel(remote.policyFile)))}
      ${propRow('YAML 模板文件', esc(fileLabel(remote.templateFile)))}
      ${propRow('正式方案修订', `修订 ${saved.policy.revision}${dirty() ? ' · 有未保存修改' : ' · 已保存并核对'}`)}
      ${propRow('模板绑定状态', templateMismatch ? '<span class="error">不一致 · 生成受阻</span>' : needsPair() ? '<span class="pendingtext">模板修改待保存</span>' : '<span class="good-text">绑定一致</span>')}
    </div>` : '<p class="small">点击下方按钮连接 Sub-Store，读取活动入口、模板、方案与最近成功快照。</p>'}
    <div class="row wrap">
      ${b(current ? '重新连接并核对' : '连接 Sub-Store', 'connect', '', 'primary', busy)}
      ${current ? b('读取上次成功数据', 'latest', '', '', busy) : ''}
      ${current ? b('生成正式订阅', 'generate', '', !project.snapshot?.nodes?.length ? 'primary' : '', dirty() || needsPair() || templateMismatch || busy) : ''}
      ${templateMismatch ? b('前往模板页重新绑定', 'view', 'template', '') : ''}
    </div>
  </div>`) : '';

  const draftCard = '';

  const offlineCard = !current ? card('打开或恢复离线项目', `<div class="pad stack-sm">
    <p class="small">离线模式完全在本地浏览器运行，不连接任何远程服务。</p>
    ${fileInput('policy', '导入配置方案 JSON', '.json')}
    ${fileInput('backup', '恢复完整备份或未验证草稿 JSON', '.json')}
  </div>`) : '';

  const themeCard = card('外观与显示', `<div class="pad-sm stack-sm">
    <div class="prop-grid" style="padding:0">
      ${propRow('界面主题', `<div class="seg" role="group" aria-label="界面主题">
        ${[['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']].map(([mode, labelText]) =>
          `<button type="button" data-act="theme-set" data-id="${mode}" aria-pressed="${themePreference === mode ? 'true' : 'false'}" class="${themePreference === mode ? 'on' : ''}">${labelText}</button>`).join('')}
      </div>`)}
      ${propRow('截图隐私（隐藏出口 IP）', `<div class="seg" role="group" aria-label="截图隐私模式">
        ${[['no', '显示 IP'], ['yes', '隐藏 IP']].map(([mode, labelText]) =>
          `<button type="button" data-act="hide-ip-set" data-id="${mode}" aria-pressed="${(engineStudio.hideIp ? 'yes' : 'no') === mode ? 'true' : 'false'}" class="${(engineStudio.hideIp ? 'yes' : 'no') === mode ? 'on' : ''}">${labelText}</button>`).join('')}
      </div>`)}
    </div>
    ${renderEngineInstallDiagnosticsHTML(engineStudio, current?.active)}
  </div>`);

  const draft = ensureOpsDraft(settingsTab === 'upgrade' ? 'upgrade' : settingsTab === 'guide' ? 'cache' : 'schedule');
  const wbName = online ? decodeURIComponent(location.pathname.split('/').pop() || '') : '';
  const opsOpts = { online: Boolean(online && current), active: current?.active, busy, workbenchName: wbName };

  let tabBody = '';
  if (settingsTab === 'schedule') {
    const sched = renderOpsTabSection('schedule', draft, engineStudio.binding, opsOpts);
    const bark = renderOpsTabSection('bark', draft, engineStudio.binding, opsOpts);
    tabBody = `<div class="stack">
      ${card('定时同步（可选）', `<div class="pad">${sched.content}</div>`)}
      ${card('Bark 通知（可选）', `<div class="pad">${bark.content}</div>`, bark.footerActions)}
    </div>`;
  } else if (settingsTab === 'upgrade') {
    const upg = renderOpsTabSection('upgrade', draft, engineStudio.binding, opsOpts);
    tabBody = card('版本与在线升级', `<div class="pad">${upg.content}</div>`);
  } else if (settingsTab === 'guide') {
    const guide = renderOpsTabSection('cache', draft, engineStudio.binding, opsOpts);
    tabBody = card('Sub-Store 常见问题', `<div class="pad">${guide.content}</div>`);
  } else {
    tabBody = `${recoveryCard}${onlineCard}${draftCard}${offlineCard}${themeCard}`;
  }

  return `<div class="page settings-page" data-testid="settings-page">
    <div class="page-head">
      <div><h2>系统设置</h2><p>管理工作区连接、界面偏好和版本更新。</p></div>
      <div class="seg settings-tabs" role="tablist" aria-label="系统设置分区">
        <button type="button" role="tab" data-act="settings-tab" data-id="connection" aria-selected="${settingsTab === 'connection'}" class="${settingsTab === 'connection' ? 'on' : ''}">连接与偏好</button>
        <button type="button" role="tab" data-act="settings-tab" data-id="schedule" aria-selected="${settingsTab === 'schedule'}" class="${settingsTab === 'schedule' ? 'on' : ''}">定时与通知</button>
        <button type="button" role="tab" data-act="settings-tab" data-id="upgrade" aria-selected="${settingsTab === 'upgrade'}" class="${settingsTab === 'upgrade' ? 'on' : ''}">版本与升级</button>
        <button type="button" role="tab" data-act="settings-tab" data-id="guide" aria-selected="${settingsTab === 'guide'}" class="${settingsTab === 'guide' ? 'on' : ''}">使用指南</button>
      </div>
    </div>
    ${tabBody}
  </div>`;
}

/* ==================== Contextual Drawers & Centered Dialogs ==================== */

function nodeEdit(draft) {
  return changePolicy(project, (_policy, settings) => {
    const names = settings.names ??= {};
    if (draft.name.trim() === draft.original) delete names[draft.id];
    else names[draft.id] = draft.name.trim();
    const nodeRoles = settings.nodeRoles ??= {};
    if (draft.role === draft.initialRole) return;
    nodeRoles[draft.id] = draft.role;
  });
}

function lineName(draft, data) {
  if (draft.name.trim()) return draft.name.trim();
  const owner = named(data.byKey.get(draft.nodeId));
  const front = draft.target?.kind === 'node' ? named(data.byKey.get(draft.target.id)) : '';
  return derivedName(owner, front, name => nameTaken(data, name, draft.id));
}

const validName = name => !!name.trim() && /^[^,\x00-\x1f\x7f]{1,256}$/u.test(name.trim()) &&
  !builtinNames.has(name.trim()) && !['constructor', 'prototype', '__proto__'].includes(name.trim());
function validGroupIcon(value, initialIcon = '') {
  const trimmed = String(value ?? '').trim();
  if (!trimmed) return true;
  if (initialIcon && trimmed === initialIcon) return true;
  if (trimmed.length > 2048 || /[\s\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return (url.protocol === 'https:' || url.protocol === 'http:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}
function formatIconSummary(url) {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const parts = u.pathname.split('/').filter(Boolean);
    const tail = parts.length ? parts[parts.length - 1] : '';
    return tail ? `${u.host} / … / ${tail}` : u.host;
  } catch {
    return raw.length > 48 ? raw.slice(0, 45) + '…' : raw;
  }
}
const nameTaken = (data, name, key, includePausedLines = true) => data.resources.some(item =>
  item.key !== key &&
  (includePausedLines || item.kind !== 'line' || item.active) &&
  named(item).normalize('NFC') === name.trim().normalize('NFC'));

const showBlockedChoices = drawer => drawer.showBlocked ??
  (drawer.mode === 'member' && Boolean(drawer.query || drawer.scope === 'line' || drawer.scope === 'group'));

function groupHint(item) {
  return [item.base && item.base !== item.name && '原名 ' + item.base, item.hidden && '客户端隐藏'].filter(Boolean).join(' · ');
}

function picker(drawer, data) {
  const group = data.byKey.get('group:' + drawer.group);
  const choices = data.resources.filter(item =>
    (item.kind !== 'line' || item.active || (drawer.mode === 'member' && isAssignablePausedLine(item))) &&
    (drawer.mode !== 'front' || item.kind !== 'builtin') &&
    (match(named(item), drawer.query) || (item.kind === 'group' && item.base && match(item.base, drawer.query))) &&
    (drawer.scope === 'all' || drawer.scope === item.kind));
  const showBlocked = showBlockedChoices(drawer);
  let blockedCount = 0;
  const rows = choices.map(item => {
    const isPausedLine = isAssignablePausedLine(item);
    const existing = drawer.mode === 'member' && (isPausedLine
      ? declaredLineGroupNames(project, item.id).has(group.name)
      : isGroupMember(group, item));
    const hint = item.kind === 'group' ? groupHint(item) : '';
    if (existing) return actionRow(named(item),
      ['已在本组', isPausedLine ? '暂未生效（恢复后自动启用）' : group.automatic?.includes(item.id) ? '自动添加' : '手动添加', hint].filter(Boolean).join(' · '), item.kind,
      `<input type="checkbox" checked disabled aria-label="${esc(named(item))}">`);
    const rawReason = drawer.mode === 'front' ? frontChoice(item, drawer.parent, data) : memberRestriction(data, group, item);
    const reason = rawReason === '仅供前置使用'
      ? '用途限制：仅供前置使用（需先将目标组设为前置专用组，或在节点管理改回普通节点）'
      : rawReason === '仅用作落地'
        ? '用途限制：仅用作落地（请通过「链式线路」加入）'
        : rawReason;
    if (reason) blockedCount++;
    if (reason && !showBlocked) return '';
    const pending = item.reason === 'GLOBAL_FILTER' ? '已被全局筛选排除，选用后线路暂停'
      : isPausedLine ? `已暂停（${pauseReasonLabels[item.pauseReason] ?? '前置或落地暂不可用'}）· 可提前加入，恢复后自动输出`
      : '';
    const controlHtml = `<input type="${drawer.mode === 'front' ? 'radio' : 'checkbox'}" name="choice" data-choice="${esc(item.key)}" aria-label="${esc(named(item))}" ${drawer.selected.includes(item.key) ? 'checked' : ''} ${reason ? 'disabled' : ''}>`;
    return actionRow(named(item),
      reason || pending || (item.kind === 'node' ? from(item) : item.kind === 'group' ? hint || '策略组' : item.description ?? '链式线路'), item.kind,
      controlHtml);
  }).join('');
  const kinds = [['all', '全部类型'], ['node', '原始节点'], ['line', '链式线路'], ['group', '策略组']];
  if (drawer.mode !== 'front') kinds.push(['builtin', '内置出站']);
  return [drawer.mode === 'front' ? '选择前置' : '添加成员 · ' + group.name,
    `<div class="stack-sm">
      <div class="row wrap"><div class="grow">${input('query', drawer.query, drawer.mode === 'front' ? '搜索前置节点或策略组' : '搜索节点、线路、组名或原名')}</div>
        ${select('scope', drawer.scope, '资源类型', kinds)}</div>
      ${drawer.error ? `<div class="path error-banner" role="alert">${esc(drawer.error)}</div>` : ''}
      <div class="row between"><span class="small">已选 ${drawer.selected.length} 项${blockedCount && !showBlocked ? ` · ${blockedCount} 项因用途或筛选受限已隐藏` : ''}</span>
        ${b(showBlocked ? `隐藏受限项${blockedCount ? ` (${blockedCount})` : ''}` : `显示受限项${blockedCount ? ` (${blockedCount})` : ''}`, 'picker-show', '', 'ghost sm')}</div>
      <div class="card">${rows || '<div class="empty">无匹配资源</div>'}</div>
    </div>`,
    b('取消', 'close', '', 'ghost') + b(drawer.mode === 'front' ? '使用所选前置' : `加入所选成员${drawer.selected.length ? ` (${drawer.selected.length})` : ''}`,
      'picker-apply', '', 'primary', !drawer.selected.length)];
}

async function copyValue(value, label, success, link = false) {
  const parent = panel;
  try {
    await navigator.clipboard.writeText(value);
    setNotice(success, 'good');
  } catch {
    notice = null;
    panel = { type: 'manual-copy', value, label, link, parent };
  }
}

function drawPanel(draft, data) {
  const cancel = b('取消', 'close', '', 'ghost');
  switch (draft.type) {
    case 'restore-size': return ['整库恢复请求大小',
      `<p>预计发送 <strong>${draft.bytes.toLocaleString('zh-CN')} 字节</strong>（约 ${(draft.bytes / nativeDefaultBytes).toFixed(2)} MiB）。</p>
       ${draft.bytes > nativeDefaultBytes
         ? '<p class="path warn-banner">超过默认 1 MiB，手动恢复可能返回 HTTP 413。请让维护者核对 SUB_STORE_BODY_JSON_LIMIT 和代理上限，均需覆盖此请求。</p>'
         : '<p>未超过默认 1 MiB。实际限制取决于部署。</p>'}
       <p class="small muted">仅估算所选文件的手动导入请求大小，未校验备份内容。请先在空白实例试恢复，再清空原数据。</p>`,
      b('关闭', 'close', '', 'primary')];
    case 'manual-copy': return ['请手动复制' + draft.label,
      `<p>浏览器未允许自动复制。请选择下方内容后复制。${draft.link ? '链接含管理路径，请勿公开分享。' : ''}</p>
       <textarea aria-label="手动复制内容" class="mono" rows="3" spellcheck="false" readonly>${esc(draft.value)}</textarea>`,
      b('关闭', 'close', '', 'primary')];
    case 'picker': return picker(draft, data);
    case 'migration': {
      const { policy: nextPolicy, conflicts, retainedMissing = [] } = draft;
      const next = nextPolicy && { ...project, policy: nextPolicy };
      const result = next && evaluate(next);
      const addedErrors = result ? newErrorDiagnostics(data, result) : [];
      const canApply = Boolean(nextPolicy && !conflicts.length && !addedErrors.length);
      const remainingErrors = result ? result.diagnostics.filter(d => d.severity === 'error') : [];
      return ['合并重复节点 · 迁移预览', conflicts.length
        ? `<p>当前方案保留。请先在原方案中处理以下设置，再重新预览。</p>${diagnosticList(conflicts, data)}`
        : `<p>${data.nodes.length} → ${resourceView(next, result).nodes.length} 个原始节点。迁移先应用到当前编辑。</p>` +
          (retainedMissing.length ? `<div class="path info-banner">已保留 ${retainedMissing.length} 项暂未出现的历史连接身份设置，迁移后可在「配置检查」中重绑或清理。</div>` : '') +
          (addedErrors.length ? `<div class="path error-banner">本次迁移会引入新的阻断错误，请先处理：</div>${diagnosticList(addedErrors, data)}` : '') +
          (!addedErrors.length && remainingErrors.length ? `<div class="path info-banner">方案中仍有 ${remainingErrors.length} 项与本次迁移无关的阻断项，可先应用本次迁移再逐步处理。</div>` : '') +
          changesHTML(changeSummary(project, next)) + diagnosticList(result.diagnostics, data),
      cancel + b('应用迁移', 'migrate-apply', '', 'primary', !canApply)];
    }
    case 'source-role': return ['来源默认用途 · ' + draft.id,
      `<p class="small">为这个来源的节点设置默认用途。如果与单个节点的用途冲突，请先解决冲突。</p>
      <label class="label">默认用途</label>${select('role', draft.role, '来源默认用途', Object.entries(roles).filter(([value]) => value !== 'blocked'))}`,
      cancel + b('应用修改', 'source-apply', '', 'primary')];
    case 'template-review': {
      const mappings = new Map(draft.plan.renamedGroups);
      const origins = [...draft.plan.removedSettings, ...mappings.keys()];
      const targets = name => mappings.has(name) ? [mappings.get(name), ...draft.plan.addedGroups] : draft.plan.addedGroups;
      return [project.template ? '应用 YAML 模板' : '确认模板导入',
      `<div class="stack-sm">
        <p class="small import-review"><strong>${esc(draft.options.label)}</strong> · ${draft.plan.groupCount} 个策略组 · 只应用到草稿，不会写入或同步订阅</p>
        ${memberDecision(draft.plan, true)}
        ${importOverview(draft.plan)}
        ${hasTemplateTextEdit() && draft.options.intent === 'import' ? '<div class="path warn-banner">应用此文件会替换编辑框内尚未应用的文字。取消可保留原文。</div>' : ''}
        ${draft.extracted
          ? '<div class="path warn-banner">提取顶层节点会新增离线来源，并清空本页的编辑历史。应用后无法撤销。</div>'
          : dirty() && project.template ? '<div class="path info-banner">当前已有未保存编排。应用后可在「编辑历史」或撤销中恢复。</div>' : ''}
        ${draft.remoteBaseline ? '<div class="path warn-banner">这是从 Sub-Store 重新读取的模板。应用后，请点「保存模板和方案」。</div>' : ''}
        ${draft.plan.removedSettings.length ? `<div class="path warn-banner">将移除「${esc(draft.plan.removedSettings.join('」、「'))}」的设置或引用。若只是改名，请先核对新旧组的对应关系。</div>` : ''}
        ${origins.length && (draft.plan.addedGroups.length || mappings.size) ? `<div class="section stack-sm"><strong>匹配改名前后的策略组</strong><p class="small">只有手动选择后才迁移旧组设置。</p>
          ${origins.map(name => `<label class="row between"><span>${esc(name)} →</span><select data-field="templateMap" data-name="${esc(name)}" aria-label="迁移 ${esc(name)} 到新策略组">
            ${[['', '不迁移'], ...targets(name).map(target => option(target))].map(([value, labelText]) =>
              `<option value="${esc(value)}" ${value === (mappings.get(name) ?? '') ? 'selected' : ''}>${esc(labelText)}</option>`).join('')}</select></label>`).join('')}</div>` : ''}
        ${!current && draft.plan.staticCount ? select('extract', draft.extracted ? 'yes' : 'no', '顶层节点处理方式',
          [['no', '只导入模板'], ['yes', '同时提取到独立离线来源']]) : ''}
        ${templateImpact({ ...draft.plan, extracted: draft.extracted })}
      </div>`,
      cancel + b('应用到草稿', 'template-apply', '', 'primary', busy || (draft.plan.conflicts.length && !draft.options.members))];
    }
    case 'import-report': return ['导入时的影响', memberDecision(project.importSummary) + importOverview(project.importSummary) + templateImpact(project.importSummary), b('关闭', 'close', '', 'primary')];
    case 'import-references': return ['核对原成员 · ' + draft.group,
      draft.refs.map(ref => {
        const node = resolveImportReference(ref, data.nodes);
        return actionRow(ref.name, node ? '可绑定 · ' + from(node) : '待补来源、连接身份不符或候选有歧义', 'node');
      }).join(''), cancel + b('绑定已核对节点', 'import-bind', '', 'primary', !draft.refs.some(ref => resolveImportReference(ref, data.nodes)))];
    case 'group': {
      const iconText = String(draft.icon ?? '').trim();
      const iconInvalid = !validGroupIcon(iconText, draft.initialIcon);
      const invalid = !validName(draft.name) || nameTaken(data, draft.name, draft.key) || iconInvalid;
      const roleConflict = draft.original && draft.role === 'front' && data.byKey.get(draft.key)?.role !== 'front' &&
        hasDerivedMember(data, draft.original);
      const isDynamicOriginal = Boolean(draft.original && data.byKey.get(draft.key)?.dynamic);
      const next = invalid ? null : updateGroup(project, draft.original, { name: draft.name.trim(), type: draft.kind,
        hidden: draft.hidden === 'yes', role: draft.role, icon: iconText });
      const issues = next ? evaluate(next).diagnostics.filter(item => item.severity === 'error' && item.code !== 'E_EMPTY_GROUP') : [];
      const canRestoreTemplateIcon = Boolean(draft.templateIcon && iconText !== draft.templateIcon);
      return [draft.original ? '重命名与高级设置' : '新建策略组', `<div class="stack-sm">
        <label class="label">策略组名称</label>${input('name', draft.name, '策略组名称')}
        ${!isDynamicOriginal
          ? field('策略组类型', select('kind', draft.kind, '策略组类型', Object.entries(groupTypes)))
          : field('策略组类型', `${esc(groupTypes[draft.kind] ?? draft.kind)} · ${esc(draft.kind)}（原生动态组在 YAML 模板维护）`)}
        ${field('出站用途', select('role', draft.role, '出站用途', [['normal', '不限制'], ['front', '前置专用']]))}
        ${field('客户端显示', select('hidden', draft.hidden, '客户端显示', [['no', '显示'], ['yes', '隐藏']]))}
        <div class="stack-xs">
          <div class="row between wrap">
            <label class="label" style="margin:0">客户端图标 URL（可选）</label>
            <div class="row">
              ${canRestoreTemplateIcon ? b('恢复模板图标', 'group-icon-restore', '', 'ghost sm') : ''}
              ${iconText ? b('清空', 'group-icon-clear', '', 'ghost sm') : ''}
            </div>
          </div>
          ${input('icon', draft.icon ?? '', 'https://.../icon.svg（留空不输出图标）')}
          ${iconInvalid
            ? '<div class="small errtext">请输入有效的 http:// 或 https:// 图标链接（不含空格），或留空清除。</div>'
            : '<div class="small muted">写入生成 YAML 的 icon 字段供客户端展示；工作台本身不加载任何外链图片。</div>'}
        </div>
        ${issues.length ? diagnosticList(issues, data) : ''}
        ${draft.original ? `<div class="section">${b('删除策略组', 'delgroup', draft.original, 'danger')}</div>` : ''}
      </div>`, cancel + b('应用修改', 'group-apply', '', 'primary', invalid || roleConflict)];
    }
    case 'node': {
      const invalid = !validName(draft.name) || nameTaken(data, draft.name, draft.id, false);
      const next = invalid ? null : nodeEdit(draft);
      const proposed = next ? picture(next) : null;
      const oldNode = data.byKey.get(draft.id);
      const item = proposed?.byKey.get(draft.id);
      const influence = item && oldNode ? data.groups.filter(group => isGroupMember(group, oldNode) &&
        !isGroupMember(proposed.byKey.get(group.key), item)).map(group => group.name) : [];
      return ['编辑节点名称与用途', `<div class="stack-sm">
        <label class="label">当前生效名称</label>${input('name', draft.name, '当前生效名称')}
        ${field('节点用途', select('role', draft.role, '节点用途', Object.entries(roles).filter(([value]) => value !== 'blocked')))}
        ${item?.reason === 'GLOBAL_FILTER' ? '<div class="path warn-banner">应用后该节点将被全局筛选排除；原始资源仍保留。</div>' : ''}
        ${influence.length ? `<div class="path"><strong>将从 ${influence.length} 个策略组移出</strong><div class="row wrap mt1">${influence.map(name => entityMark(referenceEntity(data, name))).join('')}</div></div>` : ''}
        ${proposed ? diagnosticList(proposed.diagnostics.filter(issue => issue.severity === 'error'), proposed) : ''}
      </div>`, cancel + b('应用修改', 'node-apply', '', 'primary', invalid)];
    }
    case 'batch': {
      const choices = data.nodes.filter(item => item.id && !item.reason && match([named(item), from(item), item.providerName, ...(item.providerNames ?? [])].filter(Boolean).join(' '), draft.query));
      return ['批量编辑节点用途', `<div class="stack-sm">
        ${input('query', draft.query, '搜索节点、机场原名或来源')}
        ${field('目标用途', select('role', draft.role, '节点用途', Object.entries(roles).filter(([value]) => value !== 'blocked')))}
        <div class="row between"><span class="small">已选 ${draft.selected.length} 个节点</span>${b('选择全部匹配项', 'batch-all', '', 'ghost sm', !choices.length)}</div>
        <div class="card">${choices.map(item => actionRow(named(item), from(item), 'node', `<input type="checkbox" data-batch="${esc(item.id)}" aria-label="${esc(named(item))}" ${draft.selected.includes(item.id) ? 'checked' : ''}>`)).join('') || '<div class="empty">无匹配节点</div>'}</div>
      </div>`, cancel + b('检查变更', 'batch-review', '', 'primary', !draft.selected.length)];
    }
    case 'batch-review': return ['检查批量用途变更', changesHTML(changeSummary(project, draft.proposed)) +
      diagnosticList(evaluate(draft.proposed).diagnostics.filter(item => item.severity === 'error')),
      cancel + b('应用修改', 'batch-apply', '', 'primary')];
    case 'line':
    case 'binding': {
      const target = draft.target?.kind === 'group' ? draft.target.name : named(data.byKey.get(draft.target?.id));
      const label = draft.type === 'binding' ? '编辑原始资源的前置绑定' : '编辑链式线路';
      const name = lineName(draft, data);
      const frontNode = draft.target?.kind === 'node' ? data.byKey.get(draft.target.id) : null;
      const canPromoteFront = Boolean(frontNode && frontNode.id && frontNode.role !== 'front' && frontNode.reason === 'GLOBAL_FILTER' && (() => {
        const testProj = changePolicy(project, (_p, s) => { (s.nodeRoles ??= {})[frontNode.id] = 'front'; });
        const testPic = picture(testProj);
        return !testPic.byKey.get(frontNode.id)?.reason && !newErrorDiagnostics(data, testPic).length;
      })());
      const frontFiltered = Boolean(frontNode?.reason === 'GLOBAL_FILTER' && !(canPromoteFront && draft.promoteFront));
      const pending = [
        data.byKey.get(draft.nodeId)?.reason === 'GLOBAL_FILTER' && '落地',
        frontFiltered && '前置',
      ].filter(Boolean).join('和');
      const invalid = !draft.target || (draft.type === 'line' && (!validName(name) || nameTaken(data, name, draft.id)));
      return [label, `<div class="stack-sm">
        <p class="small">落地节点 · <strong>${esc(named(data.byKey.get(draft.nodeId)) || '暂未出现的落地节点')}</strong></p>
        ${draft.type === 'line' ? `<label class="label">线路名称（留空则自动生成）</label>${input('name', draft.name, name)}<div>${b('恢复自动名称', 'line-auto', '', 'ghost sm')}</div>` : ''}
        ${field('前置目标', `<span>${esc(target || '尚未选择')}</span> ${b('选择前置', 'choosefront', '', 'sm')}`)}
        ${canPromoteFront ? `<label class="toggle-wrap small"><input type="checkbox" data-field="line-promote-front" ${draft.promoteFront ? 'checked' : ''}><span>将该前置节点设为「仅前置」用途（不进入普通策略组，不受出口 IP 质量筛选限制）</span></label>` : ''}
        ${pending && draft.type === 'line' && !draft.legacy ? `<div class="path warn-banner" data-testid="line-paused-preview">${pending}已被全局筛选排除。可以先创建线路并分配策略组。通过筛选前，订阅中不会包含这条线路。创建线路不会修改筛选规则。</div>` : ''}
        ${draft.target?.kind === 'group' ? '<p class="small">实际前置由 Mihomo 客户端按所选策略组决定。</p>' : ''}
      </div>`, cancel + b('应用修改', 'line-apply', '', 'primary', invalid)];
    }
    case 'sort': return [draft.group ? '批量调整组内成员顺序' : '调整策略组顺序',
      `${draft.group ? `<div class="stack-sm mb2">
        <p class="small muted">保存后使用「自定义顺序」，可混排策略组和节点。要让新节点自动排序，请在成员列表右上角选择排序方式。</p>
        <div class="row wrap">
          ${b('置顶策略组', 'sort-quick', 'groups-first', 'ghost sm')}
          ${b('节点按首字母', 'sort-quick', 'alpha', 'ghost sm')}
          ${b('节点按 IP 质量', 'sort-quick', 'grade', 'ghost sm')}
          ${b('节点按来源', 'sort-quick', 'source', 'ghost sm')}
        </div>
      </div>` : ''}
      <div class="card">${draft.order.map((name, index) => actionRow(name, '', draft.group ? referenceEntity(data, name).kind : 'group',
        `<div class="row">${b('上移', 'up', String(index), 'sm', !index)}${b('下移', 'down', String(index), 'sm', index === draft.order.length - 1)}</div>`)).join('')}</div>`,
      cancel + b('应用顺序', 'sort-apply', '', 'primary')];
    case 'changes': return ['查看当前变更', workspaceReview(), b('关闭', 'close', '', 'primary')];
    case 'mxreview': {
      const conflict = matrixConflict(picture(), data);
      const errors = data.diagnostics.filter(d => d.severity === 'error');
      return ['检查并应用矩阵修改', `<div class="stack-sm">
        ${conflict ? `<div class="path error-banner" role="alert">${esc(conflict)}，整批未写入。</div>` : ''}
        ${changesHTML(changeSummary(project, matrix.next))}
        ${errors.length ? section('编排阻断提醒', diagnosticList(errors, data)) : ''}
      </div>`, cancel + b('应用修改', 'mxapply', '', 'primary', !!conflict)];
    }
    case 'save-pair': {
      const preSnapOk = Boolean(current && canSaveOnlineBeforeSnapshot(project, data));
      const canSave = ((data.ok || data.startingDetection) && !!project.snapshot?.nodes.length && (current || project.snapshot.kind === 'production')) || preSnapOk;
      const errs = data.diagnostics.filter(d => d.severity === 'error');
      return ['保存模板和方案', `<div class="stack-sm">
        <div class="path info-banner">
          <strong>模板与方案将按顺序更新</strong>
          <p class="small mt1">工作台会依次保存并核对模板和方案。出错时会尝试恢复原文件。请等核对完成后再关闭页面。</p>
        </div>
        ${templateMismatch ? '<div class="path error-banner">Sub-Store 中的模板和方案不匹配，可能无法生成订阅。上次成功的数据仍保留。</div>' : ''}
        <p class="small">${esc(singleEditor)}</p>
        <div class="panelbox row between wrap">
          <div class="grow">
            <strong class="small">私密恢复备份（可选）</strong>
            <p class="small muted mt1">${pairDownloadIssued ? '已发起更新前后的备份文件下载，请妥善保存在私密位置。' : '如需留档，可下载更新前后的完整文件。跳过下载也能保存。'}</p>
          </div>
          ${b('下载恢复备份（可选）', 'pair-export', '', 'ghost sm', !canSave || busy)}
        </div>
        ${canSave ? installationSize(true) : ''}
        ${workspaceReview()}
        ${errs.length ? section('需先处理的阻断项', diagnosticList(errs, data)) : ''}
      </div>`, cancel + b('更新模板和方案', 'pair-apply', '', 'primary', !canSave || busy)];
    }
    case 'history': {
      const entries = editHistory.entries;
      const rows = [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const entry = entries[i];
        const isCurrent = i === entries.length - 1;
        rows.push(`<div class="history-row ${isCurrent ? 'current' : ''}">
          <span class="history-step">${i + 1}</span>
          <div class="grow">
            <strong>${esc(entry.title)}</strong>
            <div class="small">${esc([entry.target, entry.detail].filter(Boolean).join(' · ') || '编排修改')}</div>
            <div class="small">${esc(entry.at)}</div>
          </div>
          ${isCurrent ? '<span class="badge good">当前</span>' : b('回到此步', 'history-pick', String(i), 'sm', busy || !!pairRecovery)}
        </div>`);
      }
      rows.push(`<div class="history-row ${entries.length === 0 ? 'current' : ''}">
        <span class="history-step">·</span>
        <div class="grow">
          <strong>${editHistory.dropped ? '最早保留状态' : '初始编辑基线'}</strong>
          <div class="small">${esc(editHistory.baselineLabel)}</div>
        </div>
        ${entries.length === 0 ? '<span class="badge good">当前</span>' : b('回到此步', 'history-pick', '-1', 'sm', busy || !!pairRecovery)}
      </div>`);

      const confirmBox = historyRollbackTarget !== null ? (() => {
        const count = entries.length - 1 - historyRollbackTarget;
        const labelText = historyRollbackTarget === -1 ? '最早保留基线' : entries[historyRollbackTarget]?.title;
        return `<div class="path warn-banner mt2 stack-sm">
          <div><strong>确认回到「${esc(labelText)}」？</strong></div>
          <div class="small">将撤销其后的 ${count} 条编辑记录并移除对应分支；当前最新节点数据、远程方案与成功生成快照不受影响。</div>
          <div class="row">
            ${b('取消', 'history-pick-cancel', '', 'sm')}
            ${b('确认回退', 'history-restore-confirm', String(historyRollbackTarget), 'primary sm')}
          </div>
        </div>`;
      })() : '';

      return ['编辑历史', `<div class="stack-sm">
        <p class="small">本次会话 · 最近 ${editHistory.limit} 次有效编排修改 · 已记录 ${entries.length} 次${editHistory.dropped ? `（另有 ${editHistory.dropped} 条更早记录已淘汰）` : ''}</p>
        <p class="small">回到某一步后，会按最新节点重新计算。旧节点不会恢复，已保存的方案和订阅不受影响。</p>
        ${pairRecovery ? '<div class="path error-banner">当前存在待处理的成对更新恢复，请先完成恢复后再执行历史回退。</div>' : ''}
        <div class="history-list">${rows.join('')}</div>
        ${confirmBox}
      </div>`, b('关闭', 'close', '', 'primary')];
    }
    case 'rebind': {
      const candidates = data.nodes.filter(item => item.id && !item.reason);
      let preview;
      let addedErrors = [];
      let error;
      try {
        if (draft.target) {
          preview = evaluate({ ...project, policy: rebind(project.policy, effectiveSnapshot(project), draft.id, draft.target) });
          addedErrors = newErrorDiagnostics(data, preview);
        }
      } catch (failure) {
        error = diagnosticList([userFailure(failure)]);
      }
      const canApply = Boolean(preview && !error && !addedErrors.length);
      const remainingErrors = preview ? preview.diagnostics.filter(d => d.severity === 'error') : [];
      return ['确认节点连接变化', `<div class="stack-sm">
        <p class="small">请根据来源与连接信息核对对应关系。确认后将一次迁移旧身份的用途、分组与前置引用。</p>
        ${select('target', draft.target, '对应节点', [['', '选择已准入的节点'], ...candidates.map(item => option(item.id, named(item) + ' · ' + from(item)))])}
        ${error ? `<div class="dialog-error">${error}</div>` : ''}
        ${addedErrors.length ? `<div class="path error-banner">本次重绑会引入新的阻断错误：</div>${diagnosticList(addedErrors, data)}` : ''}
        ${canApply && remainingErrors.length ? `<div class="path info-banner">本次重绑自身有效且无新增风险；方案中仍有 ${remainingErrors.length} 项其他阻断项，可逐步处理。</div>` : ''}
        ${preview ? diagnosticList(preview.diagnostics, data) : ''}
      </div>`, cancel + b('确认对应并应用', 'rebind-apply', '', 'primary', !canApply)];
    }
    case 'line-assign': {
      const lineObj = data.lines.find(l => l.id === draft.lineId);
      if (!lineObj) {
        return ['调整策略组分配', '<div class="path error-banner">该链式线路已不存在。</div>', cancel];
      }
      const before = declaredLineGroupNames(project, lineObj.id);
      const chosen = draft.chosen instanceof Set ? draft.chosen : new Set(draft.chosen ?? []);
      const query = draft.query ?? '';
      const eligibilityMap = new Map(data.groups.map(g => [g.name, lineGroupEligibility(project, data, lineObj, g)]));
      const eligibleCount = data.groups.filter(g => !eligibilityMap.get(g.name) || before.has(g.name)).length;
      const visibleGroups = data.groups.filter(g => match(g.name, query));
      const plan = planLineGroupAssignment(project, data, lineObj.id, [...chosen]);

      const choiceRows = visibleGroups.map(g => {
        const isBefore = before.has(g.name);
        const isChecked = chosen.has(g.name);
        const lockedReason = isBefore ? (g.dynamic ? '原生动态组（只读）' : '') : eligibilityMap.get(g.name);
        const locked = Boolean(lockedReason);
        const delta = !locked && isChecked !== isBefore
          ? (isChecked ? '<span class="badge good">将加入</span>' : '<span class="badge warn">将移出</span>')
          : '';
        const desc = lockedReason || (isBefore && eligibilityMap.get(g.name) ?
          eligibilityMap.get(g.name) + '，可取消勾选移出' : `${groupTypes[g.type] ?? g.type} · ${g.members.length} 项实际成员`);
        return `<label class="assign-choice${locked ? ' locked' : ''}${isChecked ? ' checked' : ''}" data-assign-row="${esc(g.name)}">
          <input type="checkbox" data-assign-group="${esc(g.name)}" aria-label="${esc(g.name)}" ${isChecked ? 'checked' : ''} ${locked ? 'disabled' : ''}>
          <span class="grow"><strong>${esc(g.name)}</strong><span class="small block">${esc(desc)}</span></span>
          ${delta}
        </label>`;
      }).join('');

      const listNames = arr => arr.slice(0, 3).map(n => `「${esc(n)}」`).join('、') + (arr.length > 3 ? ` 等 ${arr.length} 个组` : '');
      const impactLines = [`已选 ${chosen.size} 个组`];
      if (lineObj.paused) {
        impactLines.push(`线路已暂停（${esc(pauseReasonLabels[lineObj.pauseReason] ?? '前置或落地暂不可用')}）。可以先分配策略组，线路恢复后自动生效。`);
      }
      if (plan.ok) {
        if (plan.addedGroups.length) impactLines.push(`将加入：${listNames(plan.addedGroups)}`);
        if (plan.removedGroups.length) impactLines.push(`将移出：${listNames(plan.removedGroups)}`);
        if (!chosen.size && plan.removedGroups.length) impactLines.push('将取消全部分配，链式线路、前置与落地仍会保留。');
        if (plan.emptiedGroups.length) {
          impactLines.push(`${plan.emptiedGroups.map(g => `「${esc(g.name)}」`).join('、')}将变为空组，生成时按契约使用 REJECT 兜底。`);
        }
        if (plan.healthCheckGroups.length) {
          impactLines.push(`所选自动测速/切换组（${listNames(plan.healthCheckGroups)}）可能由客户端发起健康检查。`);
        }
        if (plan.frontEmptyRejected) impactLines.push('前置策略组当前为空，这条线路将拒绝连接。');
      }
      const noEligibleBanner = !eligibleCount
        ? '<div class="path warn-banner">暂无可加入的策略组。可以先保留线路，等有合适的普通策略组后再分配。</div>'
        : '';
      const titleText = before.size ? '调整分配' : '加入策略组';
      const applyDisabled = !!draft.error || !plan.ok || !plan.changed;
      return [titleText, `<div class="stack-sm">
        <div class="row wrap">
          ${entityMark({ kind: 'line', name: named(lineObj) })}
        </div>
        <p class="small">可多选，也可不选。这里只调整线路所属的策略组，前置和落地不变。</p>
        ${noEligibleBanner}
        ${input('assignQuery', query, '搜索策略组')}
        <div class="assign-choices">${choiceRows || '<div class="empty">没有匹配的策略组，清空搜索可恢复全部列表。</div>'}</div>
        ${draft.error ? `<div class="path error-banner" role="alert">${esc(draft.error)}</div>` : ''}
        ${!plan.ok && !draft.error ? `<div class="path error-banner" role="alert">${esc(plan.error)}</div>` : ''}
        <div class="path info-banner" role="status">${impactLines.join('<br>')}</div>
      </div>`, cancel + b('应用', 'line-assign-apply', '', 'primary', applyDisabled)];
    }
    case 'api-secrets':
      if (draft.loading) return ['管理 API', '<p role="status">正在读取已保存的 API 设置…</p>', cancel];
      if (draft.loadFailed) return ['管理 API', '<p role="alert">未能读取 API 设置，请检查连接后重试。</p>',
        cancel + b('重试', 'engine-secrets-open', '', 'primary')];
      return renderApiSecretsModal(draft, engineStudio.binding, { online: Boolean(online && current), busy, nodes: data.nodes });
    case 'ops-center':
      return renderOpsCenterModal(draft, engineStudio.binding, {
        online: Boolean(online && current),
        active: current?.active ?? null,
        busy,
        workbenchName: online ? decodeURIComponent(location.pathname.split('/').pop() || '') : '',
      });
    case 'staged-review': {
      const items = stagedEntries(data);
      const canApplyAll = items.length > 0 && items.every(e => e.valid);
      const actionLabel = draft.actionLabel || '继续操作';
      const rowsHtml = items.map(e => `<div class="item">
        <div class="grow">
          <div class="name">${esc(e.label)}</div>
          <div class="small muted">${e.valid ? '修改内容有效，可直接应用或跳转核对' : '需前往对应页面完成检查后应用，或直接放弃此暂存'}</div>
        </div>
        <div class="row wrap">
          ${b('去查看', 'staged-jump', e.id, 'ghost sm')}
          ${b('放弃', 'staged-discard-one', e.id, 'ghost danger sm')}
        </div>
      </div>`).join('') || '<div class="empty">当前已无待应用的暂存修改。</div>';
      const footerBtns = items.length
        ? `${b('取消', 'close', '', 'ghost')}${b(`放弃暂存并${actionLabel}`, 'staged-resolve-discard', '', 'ghost danger')}${canApplyAll ? b(`应用全部并${actionLabel}`, 'staged-resolve-apply', '', 'primary') : ''}`
        : b('关闭', 'close', '', 'primary');
      return ['有待应用的暂存修改', `<div class="stack-sm" data-testid="staged-review-modal">
        <p class="small muted">以下修改尚未应用到方案。可以逐项查看，也可以一起应用或放弃。</p>
        <div class="card">${rowsHtml}</div>
      </div>`, footerBtns];
    }
    case 'workspace-export':
    case 'workspace-unlock': {
      const unlock = draft.type === 'workspace-unlock';
      const title = unlock ? '解锁工作区备份' : '备份工作区';
      return [title, `<div class="stack-sm">
        ${unlock ? esc(draft.fileName) : `<p>备份当前编辑的模板和方案。模板可能含认证信息，请妥善保管。</p>
          <label><input type="checkbox" id="workspace-private" ${draft.include ? 'checked' : ''}> 加密备份并包含已保存的 API 密钥与 Bark 通知设置</label>`}
        ${!unlock && data.diagnostics.some(item => item.code === 'E_TEMPLATE_GROUP_BINDING') ? '<p class="path warn-banner">当前策略组与模板不匹配。仍可下载备份留存，恢复时请核对组名和成员。</p>' : ''}
        ${unlock || draft.include ? `<label>备份密码<input type="password" id="workspace-password" autocomplete="${unlock ? 'current-password' : 'new-password'}"></label>
          ${unlock ? '' : '<label>再次输入密码<input type="password" id="workspace-repeat" autocomplete="new-password"></label><p class="small muted">至少 10 个字符。整个文件都会加密，忘记密码将无法恢复。</p>'}` : ''}
        ${draft.error ? `<p role="alert" class="path error-banner">${esc(draft.error)}</p>` : ''}
      </div>`, busy ? '正在处理，请稍候…' : cancel + b(unlock ? '解锁并预览' : '下载备份', 'workspace-submit', '', 'primary')];
    }
    case 'workspace-private': return ['补齐私密设置？', `<p>备份中有 ${Object.keys(draft.privateData.providers).length} 个 API 来源${draft.privateData.notify.bark ? '和 Bark 通知' : ''}。只补齐尚未配置的来源和通知，已有设置保持不变。</p>
      <p class="small muted">确认后立即写入当前 Sub-Store，撤销方案不会撤销密钥。模板和方案仍需单独保存。</p>
      ${draft.error ? `<p role="alert" class="path error-banner">${esc(draft.error)}</p>` : ''}`,
      busy ? '正在写入并核对，请保持页面打开…' : b('跳过', 'close') + b('确认写入', 'workspace-fill', '', 'primary')];
    case 'policy-import-review': {
      const blocking = (draft.diagnostics ?? []).filter(issue => issue.severity === 'error');
      const kindLabel = draft.sourceKind === 'workspace' ? '工作区备份 · 模板和方案' : draft.sourceKind === 'draft'
        ? '历史草稿 JSON（已提取编排方案）'
        : draft.sourceKind === 'backup'
          ? '备份文件 JSON（已提取编排方案）'
          : '标准编排方案 JSON';
      const hasChanges = draft.changes.length > 0;
      return [draft.sourceKind === 'workspace' ? '核对工作区备份' : '核对导入的编排方案', `<div class="stack-sm" data-testid="policy-import-review-modal">
        <div class="row between wrap">
          <strong>${esc(draft.fileName)}</strong>
          <span class="badge">${esc(kindLabel)}</span>
        </div>
        ${draft.privateData ? '<p class="small">载入后可另行选择是否补齐 API 密钥和 Bark 通知。</p>' : ''}
        ${draft.realigned ? '<p class="path info-banner">模板已包含改名后的策略组。载入时将按当前组名重新关联，请核对组成员。</p>' : ''}
        ${draft.hasDifferentTemplate ? '<div class="path warn-banner small">该编排方案对应的模板与当前线上模板不一致；在线导入仅恢复编排方案，不会覆盖当前线上模板。如需更换模板，请先前往「YAML 模板」导入对应模板。</div>' : ''}
        ${hasChanges
          ? `<div class="small muted">以下变更将载入到当前编辑态（共 ${draft.changes.length} 项）：</div>${changesHTML(draft.changes)}`
          : draft.realigned ? '' : '<div class="path good-banner small">导入的编排方案与当前编辑完全一致，无需变更。</div>'}
        ${blocking.length ? `<div class="path warn-banner small">检测到 ${blocking.length} 项配置检查问题（例如引用了当前模板中不存在的策略组）。载入后可在「配置检查」逐项修复，修复前不会允许保存到 Sub-Store。</div>${diagnosticList(blocking, picture(draft.proposed))}` : ''}
        <p class="small muted">「载入到当前编辑」只更新本页。可点底部「撤销」还原。确认无误后，点「保存方案」写入 Sub-Store。</p>
      </div>`, cancel + b(!hasChanges && draft.privateData ? '继续核对私密设置' : '载入到当前编辑', 'policy-import-apply', '', 'primary', !hasChanges && !draft.realigned && !draft.privateData)];
    }
    case 'confirm': return [draft.title, `<div class="stack-sm">
      ${draft.subject ? `<div class="item">${entityMark(draft.subject)}</div>` : ''}
      <p>${esc(draft.text)}</p>
      ${draft.proposed ? changesHTML(changeSummary(project, draft.proposed)) + diagnosticList(
        evaluate(draft.proposed).diagnostics.filter(issue => !data.diagnostics.some(old => JSON.stringify(issue) === JSON.stringify(old))), data) : ''}
    </div>`, cancel + b('确认', 'confirm', '', 'primary')];
    default: return ['配置', '', cancel];
  }
}

/* ==================== Main Render ==================== */

function render() {
  applyTheme();
  const data = picture(matrix?.next ?? project);
  const group = data.byKey.get(groupKey) ?? data.groups[0];
  const visibleNodes = sortNodesForList(
    data.nodes.filter(item => item.reason !== 'AUTO_EXCLUDED' && (showFiltered || !item.reason) && (!nodeSource || sourceIdsOf(item).includes(nodeSource))),
    nodeSort,
    named,
    from,
  );
  const node = visibleNodes.find(item => item.key === nodeKey) ?? visibleNodes[0];
  const activeLine = data.lines.find(item => item.key === lineKey) ?? data.lines[0];
  groupKey = group?.key ?? '';
  nodeKey = node?.key ?? '';
  lineKey = activeLine?.key ?? '';

  const isDirty = dirty();
  const recoveryNeeded = pairRecovery && pairRecovery.type !== 'updating';
  const cats = categorizeDiagnostics(data.diagnostics);
  const stagedList = stagedEntries(data);
  const staged = stagedList.map(e => e.label);
  const activeEl = document.activeElement;
  const engineTabFocused = activeEl?.dataset?.act === 'engine-tab';
  const isTextEditable = activeEl instanceof HTMLTextAreaElement ||
    (activeEl instanceof HTMLInputElement && !['checkbox', 'radio', 'file', 'button', 'submit', 'reset'].includes(activeEl.type));
  const activeField = isTextEditable ? activeEl?.dataset?.field : '';
  const cursor = isTextEditable ? activeEl?.selectionStart : null;
  const prevCtx = lastRenderContext;
  const viewChanged = Boolean(prevCtx && (prevCtx.view !== view || prevCtx.nodeSub !== nodeSub || prevCtx.outputTab !== outputTab || prevCtx.engineTab !== engineTab || prevCtx.settingsTab !== settingsTab));
  const entityChanged = Boolean(prevCtx && !viewChanged && (
    (view === 'group' && prevCtx.groupKey !== groupKey) ||
    (view === 'node' && nodeSub === 'list' && prevCtx.nodeKey !== nodeKey) ||
    (view === 'node' && nodeSub === 'lines' && prevCtx.lineKey !== lineKey)
  ));
  lastRenderContext = { view, nodeSub, outputTab, engineTab, settingsTab, groupKey, nodeKey, lineKey };
  if (viewChanged || entityChanged) pendingScrollAnchor = null;

  const scrolling = ['.primary-nav', '.sidelist', '.workspace-main', '.drawerbody', '.tablewrap', '.preview-list', '.assign-choices', '#template-yaml-editor'].map(selector => {
    const el = root.querySelector(selector);
    return [selector, el?.scrollLeft ?? 0, el?.scrollTop ?? 0];
  });

  const oldLog = root.querySelector('.run-log-list');
  if (oldLog && pendingGeneration && oldLog.dataset.runId === pendingGeneration.requestId) {
    const details = oldLog.closest('details');
    if (details) pendingGeneration.logsOpen = details.open;
    if (!details || details.open) {
      const anchor = [...oldLog.children].find(row => row.offsetTop + row.offsetHeight > oldLog.scrollTop);
      pendingGeneration.logPosition = oldLog.scrollHeight - oldLog.clientHeight - oldLog.scrollTop <= 4
        ? null : { top: oldLog.scrollTop, text: anchor?.textContent, offset: anchor ? anchor.offsetTop - oldLog.scrollTop : 0 };
    }
  }

  let dialog = '';
  if (panel) {
    const [heading, body, footer] = drawPanel(panel, data);
    const largeTypes = new Set(['history', 'changes', 'api-secrets', 'template-review', 'ops-center']);
    const smallTypes = new Set(['confirm', 'group', 'node', 'source-role', 'line', 'binding', 'staged-review']);
    const sizeClass = largeTypes.has(panel.type) ? ' modal-lg' : smallTypes.has(panel.type) ? ' modal-sm' : ' modal-md';
    const extraDialogClass = `${panel.type === 'history' ? ' history-dialog' : ''}${panel.type === 'api-secrets' ? ' secrets-dialog' : ''}${panel.type === 'ops-center' ? ' ops-dialog' : ''}${panel.backdropPulse ? ' modal-pulse' : ''}`;
    const dialogClass = `drawer dialog${sizeClass}${extraDialogClass}`;
    const closeBtn = panel.parent
      ? b('返回', 'close', '', 'ghost sm')
      : iconButton('close', '关闭', 'close', '', 'ghost icon-only modal-close-btn', panel.type === 'api-secrets' && panel.saving);
    dialog = `<div class="overlay center" data-overlay-backdrop="1"><aside class="${dialogClass}" role="dialog" aria-modal="true" aria-label="${esc(heading)}">
      <div class="drawerhead"><div class="grow"><h3>${esc(heading)}</h3></div>${closeBtn}</div>
      <div class="drawerbody">${body}</div>
      ${panel.backdropHint ? `<div class="modal-backdrop-hint" role="status">${esc(panel.backdropHint)}</div>` : ''}
      <div class="drawerfoot">${footer}</div></aside></div>`;
  }

  const activeIssueCount = cats.errors.length + cats.warnings.filter(w => !staleWarningCodes.has(w.code)).length + cats.infos.length;
  const issueBadgeClass = cats.errors.length ? 'has-error' : cats.warnings.filter(w => !staleWarningCodes.has(w.code)).length ? 'has-warn' : cats.infos.length ? 'has-info' : '';


  const navHtml = `<nav class="primary-nav" aria-label="主导航" ${panel ? 'inert' : ''}>
    ${navItems.map(item => `
      ${item.section ? `<div class="nav-section-label">${esc(item.section)}</div>` : ''}
      <button type="button" class="nav-btn ${view === item.id ? 'on' : ''}${item.bottom ? ' nav-bottom' : ''}" data-act="view" data-id="${item.id}" ${item.id === 'settings' ? 'data-testid="sidebar-settings-btn"' : ''} ${view === item.id ? 'aria-current="page"' : ''} ${matrix && view !== item.id ? 'disabled' : ''}>
        ${icon(item.icon)}<span>${esc(item.label)}</span>
        ${item.id === 'issues' && activeIssueCount ? `<span class="nav-count ${issueBadgeClass}">${activeIssueCount}</span>` : ''}
        ${item.id === 'settings' && recoveryNeeded ? '<span class="nav-count has-error" title="上次保存需要核对">!</span>' : ''}
      </button>`).join('')}
  </nav>`;

  let pageHtml = '';
  if (view === 'group') pageHtml = groupPage(data, group);
  else if (view === 'node') pageHtml = nodePage(data, node, visibleNodes);
  else if (view === 'matrix') pageHtml = matrixPage(data);
  else if (view === 'template') pageHtml = templatePage(data);
  else if (view === 'issues') pageHtml = issuesPage(data);
  else if (view === 'output') pageHtml = outputPage(data);
  else if (view !== 'engine') pageHtml = settingsPage();

  const awayStaged = stagedList.filter(e => !isStagedOnCurrentScreen(e));
  const stagedAwayBarHtml = awayStaged.length ? `<div class="staged-away-bar" role="status" data-testid="staged-away-bar">
    <div class="grow"><strong>待应用暂存：</strong>${esc(awayStaged[0].label)}${awayStaged.length > 1 ? ` 等 ${awayStaged.length} 项` : ''}</div>
    <div class="row wrap">
      ${b('去查看', 'staged-jump', awayStaged[0].id, 'sm')}
      ${awayStaged[0].valid ? b('立即应用', 'staged-apply-one', awayStaged[0].id, 'primary sm') : ''}
      ${b('放弃', 'staged-discard-one', awayStaged[0].id, 'ghost danger sm')}
      ${awayStaged.length > 1 ? b(`查看全部 (${awayStaged.length})`, 'staged-open-review', '', 'ghost sm') : ''}
    </div>
  </div>` : '';

  const draftSavedCurrent = Boolean(current && localDraftState === 'ready' && localDraftSignature && localDraftSignature === comparable(project));
  const localDraftBarHtml = (() => {
    if (!online || !current) return '';
    if (localDraftState === 'ready' && localDraft && (!isDirty || localDraftSignature !== comparable(project))) {
      const timeText = (() => {
        try { return new Date(localDraft.savedAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
        catch { return ''; }
      })();
      return `<div class="staged-away-bar local-draft-bar" role="status" data-testid="local-draft-recovery-bar">
        <div class="grow"><strong>检测到本机上次未提交的编辑</strong><span class="small">${timeText ? ` · 暂存于 ${esc(timeText)}` : ''}（当前显示的是云端正式方案）</span></div>
        <div class="row wrap">
          ${b('恢复到当前编辑', 'draft-restore', '', 'primary sm', busy)}
          ${b('忽略并清除', 'draft-discard', '', 'ghost sm', busy)}
        </div>
      </div>`;
    }
    if (localDraftState === 'conflict') {
      return `<div class="staged-away-bar local-draft-bar is-warn" role="status" data-testid="local-draft-recovery-bar">
        <div class="grow"><strong>本机有一份旧版未提交暂存（未应用）</strong><span class="small"> · 远端正式方案已在别处更新，为防覆盖已跳过恢复</span></div>
        <div class="row wrap">${b('清除旧暂存', 'draft-discard', '', 'ghost sm', busy)}</div>
      </div>`;
    }
    if (localDraftState === 'template-candidate' && !localDraftSignature) {
      return `<div class="staged-away-bar local-draft-bar is-warn" role="status" data-testid="local-draft-recovery-bar">
        <div class="grow"><strong>本机有未保存的编排和命名设置</strong><span class="small"> · 未存储模板正文，请重新选择上次导入的 YAML。</span></div>
        <div class="row wrap">${fileInput('draft-template', '选择原 YAML 并恢复编排', '.yaml,.yml,.json')}${b('清除记录', 'draft-discard', '', 'ghost sm', busy)}</div>
      </div>`;
    }
    return '';
  })();

  const pairNeeded = needsPair();
  const canAutoApplyFilterOnSave = stagedList.length > 0 && stagedList.every(e => e.valid && e.kind === 'filter');
  const effectiveSaveProject = canAutoApplyFilterOnSave ? previewStagedProject(project, stagedList) : project;
  const effectiveSaveData = effectiveSaveProject === project ? data : picture(effectiveSaveProject);
  const preSnapCanSave = Boolean(current && canSaveOnlineBeforeSnapshot(effectiveSaveProject, effectiveSaveData));
  const noOutput = Boolean(project.snapshot?.nodes?.length && !effectiveSaveData.startingDetection &&
    effectiveSaveData.diagnostics.some(d => d.code === 'E_NO_ACCEPTED_NODES'));
  const canOfflineOrOnlineSave = current || project.snapshot?.kind === 'production';
  const hasPendingChanges = isDirty || pairNeeded || canAutoApplyFilterOnSave;
  const canPersistSave = preSnapCanSave ||
    ((effectiveSaveData.ok || effectiveSaveData.startingDetection) && !!project.snapshot?.nodes?.length && canOfflineOrOnlineSave);

  if (view === 'engine') {
    pageHtml = renderEngineStudioPage(
      engineStudio,
      project.policy,
      { ...data, snapshot: project.snapshot },
      {
        online: Boolean(online && current),
        busy,
        dirty: hasPendingChanges,
        needsPair: pairNeeded,
        canSave: canPersistSave && !matrix,
        progressHtml: pendingGenerationCardHTML(data),
        tab: engineTab,
      },
    );
  }

  const awaitingBackup = !current && pendingOfflineBackup === project;
  const genStateText = generated?.state === 'verified' ? '正式订阅已生成' : generated?.state === 'stale' ? '生成已过期' : generated?.state === 'unverified' ? '生成待核对' : '未重新生成';
  const {
    label: primarySaveLabel,
    disabled: primarySaveDisabled,
    mainClass: footMainClass,
    mainText: footMainText,
  } = describeFooterSaveState({
    current,
    online,
    connectionStatus,
    hasTemplate: Boolean(project.template),
    awaitingBackup,
    pairNeeded,
    pairRecovery,
    recoveryNeeded,
    hasPendingChanges,
    canPersistSave,
    noOutput,
    startingDetection: Boolean(effectiveSaveData.startingDetection),
    importBaseline: Boolean(project.importBaseline),
    matrix,
    busy,
  });
  const blockedSaveHint = hasPendingChanges && !noOutput && !canPersistSave && cats.errors.length
    ? `还有 ${cats.errors.length} 项问题需要处理，请先查看「配置检查」${online && current && draftSavedCurrent ? '（本机已自动暂存）' : ''}` : '';
  const footMetaParts = [
    current ? `正式方案 修订 ${saved.policy.revision}` : '离线工作区',
    ...(online && current && isDirty && draftSavedCurrent ? ['本机已自动暂存'] : []),
    ...(isDirty && localDraftState === 'template-candidate' && localDraftSignature === comparable(project)
      ? ['编排已暂存 · 刷新后须重选原 YAML'] : []),
    ...(isDirty && localDraftState === 'unavailable' ? ['本机暂存不可用，请先保存再刷新'] : []),
    genStateText,
    `${data.nodes.length} 节点 / ${data.groups.length} 组`,
  ];
  const connBadge = current
    ? `<span class="badge ${recoveryNeeded || templateMismatch ? 'error' : 'good'}"><span class="badge-dot"></span>${esc(connectionStatus)}</span>`
    : online
      ? `<span class="badge warn"><span class="badge-dot"></span>${esc(connectionStatus)}</span>`
      : '<span class="badge"><span class="badge-dot"></span>离线模式</span>';

  const noticeMeta = notice ?? { tone: 'info', autoHideMs: 0 };
  const noticeIconKind = noticeMeta.tone === 'good' ? 'check' : noticeMeta.tone === 'error' || noticeMeta.tone === 'warn' ? 'issues' : 'refresh';
  const noticeHtml = notice
    ? `<div class="notice tone-${noticeMeta.tone}" data-notice-tone="${noticeMeta.tone}" role="${noticeMeta.tone === 'error' ? 'alert' : 'status'}"><span class="notice-icon" aria-hidden="true">${icon(noticeIconKind)}</span><div class="notice-body">${typeof notice.content === 'string' ? esc(notice.content) : diagnosticList(notice.content, data)}</div>${iconButton('close', '关闭提示', 'dismiss-notice', '', 'ghost icon-only notice-close')}</div>`
    : '';

  root.innerHTML = `<div class="shell">
    <header class="head" ${panel ? 'inert' : ''}>
      <div class="brand">
        <span class="logo">${icon('logo')}</span>
        <span class="brand-name">ProxyFlow</span>
      </div>
      <div class="head-workspace">
        <span class="small statusline">${current ? esc(fileLabel(current.active.output)) + ' · ' + esc(snapshotLabel()) : esc(snapshotLabel())}</span>
      </div>
      <div class="row">
        ${connBadge}
        <div class="seg head-theme-seg" role="group" aria-label="界面主题切换" data-testid="topbar-theme-seg">
          ${[['auto', '自动', 'themeAuto', '跟随系统深浅色'], ['light', '浅色', 'sun', '固定白天模式'], ['dark', '深色', 'moon', '固定黑夜模式']].map(([mode, labelText, svgKind, tip]) =>
            `<button type="button" data-act="theme-set" data-id="${mode}" aria-pressed="${themePreference === mode ? 'true' : 'false'}" title="${tip}" class="${themePreference === mode ? 'on' : ''}">${icon(svgKind)}<span class="head-theme-lbl">${labelText}</span></button>`).join('')}
        </div>
      </div>
    </header>
    <div class="body-frame" ${panel ? 'inert' : ''}>
      ${navHtml}
      <main class="workspace-main">${localDraftBarHtml}${stagedAwayBarHtml}${pageHtml}</main>
    </div>
    ${noticeHtml ? `<div class="notice-anchor">${noticeHtml}</div>` : ''}
    <footer class="foot" ${panel ? 'inert' : ''}>
      <div class="foot-status">
        <div class="foot-main ${footMainClass}">${esc(footMainText)}</div>
        ${blockedSaveHint ? `<div class="small error">${esc(blockedSaveHint)}</div>` : ''}
        ${staged.length ? `<div class="small pendingtext"><button type="button" class="staged-link-btn" data-act="staged-open-review" data-id="">${esc(staged.join(' · '))}（点击处理）</button></div>` : ''}
        <div class="small">${esc(footMetaParts.join(' · '))}</div>
      </div>
      <div class="foot-actions">
        ${b('查看变更', 'changes', '', 'ghost sm', !!matrix)}
        ${b('撤销', 'undo', '', 'ghost sm', !editHistory.entries.length || !!matrix || busy || !!pairRecovery)}
        ${b(`编辑历史${editHistory.entries.length ? ' (' + editHistory.entries.length + ')' : ''}`, 'history-open', '', 'ghost sm', !!matrix)}
        ${awaitingBackup ? b('已收到备份', 'backup-confirm', '', 'sm', busy || !!matrix) : ''}
        ${b(primarySaveLabel, pairNeeded ? 'save' : 'save-direct', '', 'primary', primarySaveDisabled)}
      </div>
    </footer>
    ${dialog}
  </div>`;

  const noticeEl = root.querySelector('.notice');
  if (noticeEl) {
    noticeEl.addEventListener('mouseenter', () => { noticeHovered = true; });
    noticeEl.addEventListener('mouseleave', () => {
      noticeHovered = false;
      if (notice && !noticeTimer && noticeMeta.autoHideMs > 0) {
        const activeKey = lastNoticeKey;
        noticeTimer = setTimeout(() => {
          noticeTimer = null;
          if (!noticeHovered && lastNoticeKey === activeKey) {
            notice = null;
            lastNoticeKey = null;
            render();
          }
        }, 2500);
      }
    });
  } else {
    noticeHovered = false;
  }
  syncNoticeTimer(noticeMeta.autoHideMs);

  const runLog = root.querySelector('.run-log-list');
  if (runLog && pendingGeneration) {
    const pg = pendingGeneration;
    const details = runLog.closest('details');
    const latest = root.querySelector('[data-act="latest-run-log"]');
    const restoreLogPosition = () => {
      const pos = pg.logPosition;
      const anchor = pos && [...runLog.children].find(row => row.textContent === pos.text);
      runLog.scrollTop = pos ? (anchor ? anchor.offsetTop - pos.offset : pos.top) : runLog.scrollHeight;
      syncJump();
    };
    const syncJump = () => {
      latest.hidden = runLog.scrollHeight - runLog.clientHeight - runLog.scrollTop <= 4;
    };
    runLog.addEventListener('scroll', syncJump, { passive: true });
    if (details) {
      details.open = pg.logsOpen ?? Boolean(pg.logPosition);
      details.addEventListener('toggle', () => { if (details.open) restoreLogPosition(); });
    }
    if (!details || details.open) restoreLogPosition();
  }

  let savedMainScrollY = null;
  for (const [selector, x, y] of scrolling) {
    if (selector === '.workspace-main') savedMainScrollY = y;
    if (selector === '.workspace-main' && (viewChanged || entityChanged)) continue;
    if (selector === '.sidelist' && viewChanged) continue;
    root.querySelector(selector)?.scrollTo(x, y);
  }
  if (viewChanged) {
    const nav = root.querySelector('.primary-nav');
    const selected = nav?.querySelector('.nav-btn.on');
    if (selected && nav.scrollWidth > nav.clientWidth) {
      const box = nav.getBoundingClientRect(), item = selected.getBoundingClientRect(), pad = 8;
      nav.scrollLeft += Math.max(0, item.right + pad - box.right) + Math.min(0, item.left - pad - box.left);
    }
  }
  if (entityChanged && !viewChanged) {
    const mainEl = root.querySelector('.workspace-main');
    const splitEl = mainEl?.querySelector('.split-pane');
    if (mainEl && splitEl) {
      const splitTop = splitEl.getBoundingClientRect().top - mainEl.getBoundingClientRect().top + mainEl.scrollTop;
      const targetTop = Math.max(0, Math.round(splitTop - 12));
      const prevY = savedMainScrollY ?? 0;
      const nextY = prevY > targetTop ? targetTop : prevY;
      if (nextY > 0) mainEl.scrollTop = nextY;
    }
  }
  if (pendingScrollAnchor && !viewChanged && !entityChanged) {
    const mainEl = root.querySelector('.workspace-main');
    const anchorEl = mainEl?.querySelector(pendingScrollAnchor.selector);
    if (mainEl && anchorEl) {
      const nextOffset = anchorEl.getBoundingClientRect().top - mainEl.getBoundingClientRect().top;
      const delta = nextOffset - pendingScrollAnchor.offsetTop;
      if (Math.abs(delta) > 1) mainEl.scrollTop = Math.max(0, mainEl.scrollTop + delta);
    }
  }
  pendingScrollAnchor = null;
  if (pendingRestoreScroll !== null) {
    root.querySelector('.workspace-main')?.scrollTo(0, pendingRestoreScroll);
    pendingRestoreScroll = null;
  }
  if (pendingRuleScroll && focusedRuleId) {
    root.querySelector('[data-rule-id="' + CSS.escape(focusedRuleId) + '"]')?.scrollIntoView({ block: 'center' });
    pendingRuleScroll = false;
  }
  const focusTargetField = pendingFocusField || activeField;
  pendingFocusField = '';
  const restore = focusTargetField && root.querySelector('[data-field="' + CSS.escape(focusTargetField) + '"]');
  if (restore && !restore.closest('[inert]')) {
    restoringFocus = true;
    restore.focus({ preventScroll: true });
    restoringFocus = false;
    if (cursor !== null && cursor !== undefined && focusTargetField === activeField &&
        (restore instanceof HTMLTextAreaElement || (restore instanceof HTMLInputElement && restore.type === 'text'))) {
      restore.setSelectionRange(cursor, cursor);
    }
  } else if (panel) {
    root.querySelector('.drawerhead button')?.focus({ preventScroll: true });
  } else if (engineTabFocused) {
    root.querySelector('[data-act="engine-tab"][aria-pressed="true"]')?.focus({ preventScroll: true });
  }
}

function hideApiProvider(draft) {
  if (!draft.viewing) return;
  clearTimeout(draft.viewing.timer);
  draft.viewing = null;
}

function concealApiSecrets() {
  if (panel?.type === 'api-secrets') {
    hideApiProvider(panel);
    panel.revealed = {};
    render();
  }
  const activeOps = activeOpsDraft();
  if (activeOps && (activeOps.viewing || activeOps.revealInput)) {
    hideApiProvider(activeOps);
    activeOps.revealInput = false;
    render();
  }
}

function isPanelDirtyOrBusy(p) {
  if (!p) return false;
  if (busy || p.saving || p.testing || p.upgradeApplying || p.upgradeRollingBack) return true;
  if (p.type === 'picker' || p.type === 'batch') return Array.isArray(p.selected) && p.selected.length > 0;
  if (p.type === 'group') {
    return p.name !== (p.original ?? '') ||
      p.kind !== (p.initialKind ?? 'select') ||
      p.role !== (p.initialRole ?? 'normal') ||
      p.hidden !== (p.initialHidden ?? 'no') ||
      String(p.icon ?? '').trim() !== String(p.initialIcon ?? '').trim();
  }
  if (p.type === 'node') return p.name !== (p.original ?? '');
  if (p.type === 'source-role') return p.role !== (p.initialRole ?? 'normal');
  if (p.type === 'line') return Boolean(p.nodeId || p.front || (p.name && !p.autoName));
  if (p.type === 'sort') return Boolean(p.touched);
  if (p.type === 'api-secrets') return hasApiSecretsPendingChanges(p);
  if (p.type === 'ops-center') return hasBarkPendingChanges(p, engineStudio.binding);
  if (['save-pair', 'template-review', 'batch-review', 'mxreview', 'rebind', 'policy-import-review'].includes(p.type)) return true;
  return false;
}

function handleBackdropClick() {
  if (!panel) return;
  if (!isPanelDirtyOrBusy(panel)) {
    close();
    return;
  }
  panel.backdropHint = panel.type === 'api-secrets' && panel.saving
    ? '正在加密写入并核验 API 密钥，通常需数秒，完成后会自动关闭，请稍候。'
    : busy || panel.saving || panel.testing
      ? '当前正在执行操作，请稍候完成。'
      : '当前有未提交的选择或修改，请点击下方「取消」放弃或点击主按钮确认。';
  panel.backdropPulse = true;
  render();
  setTimeout(() => {
    if (panel?.backdropPulse) {
      panel.backdropPulse = false;
      root.querySelector('.drawer.modal-pulse')?.classList.remove('modal-pulse');
    }
  }, 260);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    concealApiSecrets();
    if (autoDraftTimer) void persistAutoLocalDraft();
  } else syncVisibleRun();
});
function syncVisibleRun() {
  if (!document.hidden && pendingGeneration?.autoPoll) void checkBackgroundGeneration({ silent: true });
}
window.addEventListener('online', syncVisibleRun);
window.addEventListener('pageshow', syncVisibleRun);
window.addEventListener('pagehide', concealApiSecrets);

function close() {
  if ((busy && panel?.type.startsWith('workspace-')) || (panel?.type === 'api-secrets' && panel.saving)) return;
  historyRollbackTarget = null;
  if (panel?.type === 'api-secrets') {
    hideApiProvider(panel);
    panel.values = {};
    panel.revealed = {};
  } else if (panel?.type === 'ops-center') {
    hideApiProvider(panel);
    panel.barkUrlInput = '';
    panel.revealInput = false;
  }
  panel = panel?.parent ?? null;
  render();
  if (!panel && returnFocus) {
    root.querySelector(returnFocus)?.focus({ preventScroll: true });
    returnFocus = null;
  }
}

function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = datedDownload(name);
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportBackup(state, draft = false) {
  download(draft ? 'proxyflow-draft.json' : 'proxyflow-backup.json', await backupForSave(state, draft));
}

/* ==================== Lifecycle & Online Operations (Preserved from 0.4.5-B) ==================== */

async function loadEngineBinding(active, loadedPolicy) {
  const prevHideIp = engineStudio.hideIp;
  Object.assign(engineStudio, createEngineStudioState(), { hideIp: prevHideIp });
  try {
    engineStudio.binding = await online.readEngineBinding(active);
    if (!loadedPolicy?.workbench?.engine && engineStudio.binding.configFile) {
      const legacy = await online.readEngineConfig(active, engineStudio.binding.configFile);
      if (legacy?.file && legacy?.config) {
        engineStudio.legacyConfigRecord = { fileName: legacy.file.name, config: legacy.config };
      }
    }
  } catch {
    // Non-fatal: binding diagnostics stay best-effort and never block opening the workspace.
  }
}

async function connect(replace = true) {
  if (!online) return;
  busy = true;
  connectionStatus = '正在连接';
  setNotice('正在核对活动入口、方案、模板和成功快照…', 'progress');
  render();
  try {
    const loaded = await online.load();
    const loadedPolicy = parsePolicy(loaded.policyFile.content);
    requirePolicy(loadedPolicy);
    const loadedTemplate = parseTemplate(loaded.templateFile.content);
    let mismatch = false;
    try { await verifyTemplate(loadedPolicy, loadedTemplate); }
    catch (error) {
      if (error.message !== 'E_POLICY_TEMPLATE') throw error;
      mismatch = true;
    }
    loaded.configDigest = await digestIdentity([loadedTemplate, loadedPolicy]);
    if (loadedPolicy.profileId !== loaded.active.profileId || !Array.isArray(loadedTemplate['proxy-groups'])) throw new Error('E_ONLINE_BINDING');
    let snapshot = null;
    if (loaded.snapshotError?.code === 'E_ONLINE_SIZE') {
      loaded.snapshotError = userFailure(new Error('E_SNAPSHOT_TOO_LARGE'));
    }
    if (loaded.snapshotText) {
      try { snapshot = readSnapshot(loaded.snapshotText, loaded.active); }
      catch (error) {
        if (!['E_INPUT_LIMIT', 'E_ONLINE_SIZE', 'E_ONLINE_SNAPSHOT_FORMAT'].includes(error.message)) throw error;
        loaded.snapshotError = userFailure(
          ['E_INPUT_LIMIT', 'E_ONLINE_SIZE'].includes(error.message) ? new Error('E_SNAPSHOT_TOO_LARGE') : error,
        );
      }
    }
    connectionStatus = '已连接';
    if (snapshot && snapshot.revision > loadedPolicy.revision) throw new Error('E_SNAPSHOT_NEWER');
    if (replace && dirty()) {
      if (remote && JSON.stringify(loaded.active) === JSON.stringify(remote.active) &&
          loaded.policyFile.content === remote.policyFile.content && loaded.templateFile.content === remote.templateFile.content) {
        if (snapshot) acceptSnapshot(snapshot);
        else invalidateGenerated();
        setNotice(loaded.snapshotError ? [loaded.snapshotError] : '已连接，保留未保存修改。', 'good');
        panel = null;
        return;
      }
      if (!confirm('活动工作区或文件有变化。要用已保存内容替换未保存的修改吗？')) {
        connectionStatus = '连接待核对';
        invalidateGenerated();
        setNotice('远端输入有变化，已保留未保存修改。', 'warn');
        return;
      }
    }
    if (!remote || comparable({ policy: loadedPolicy, baseText: loaded.templateFile.content, sources: {} }) !== comparable(saved) ||
        JSON.stringify(loaded.active) !== JSON.stringify(current.active) ||
        JSON.stringify(project.snapshot) !== JSON.stringify(snapshot)) invalidateGenerated();
    remote = loaded;
    current = { active: loaded.active };
    pendingOfflineBackup = null;
    await loadEngineBinding(loaded.active, loadedPolicy);
    project = { policy: loadedPolicy, template: loadedTemplate, baseText: loaded.templateFile.content, sources: {}, snapshot };
    saved = project;
    if (snapshot) nodeOperation = null;
    templateMismatch = mismatch;
    templateText = null;
    templateStatus = '';
    templateNextStep = '';
    templateCandidateBaseline = null;
    pairDownloadConfirmed = false;
    pairDownloadIssued = false;
    groupKey = '';
    nodeKey = '';
    lineKey = '';
    clearNavigationContext();
    resetStagedInputs();
    editHistory = createHistory(project, `正式方案 修订 ${loadedPolicy.revision}`);
    localDraftKey = await localWorkspaceKey(workspaceScope(loaded.active));
    await inspectLocalDraft(loaded, localDraftKey);
    try { pairRecovery = await pairJournalState(loaded, localDraftKey); }
    catch (error) { pairRecovery = { type: 'unknown', error }; }
    const snapWarn = Boolean(loaded.snapshotError && loaded.snapshotError.code !== 'E_NO_SNAPSHOT');
    setNotice(loaded.snapshotError ? [loaded.snapshotError] :
      pairRecovery?.type === 'resume' ? '上次保存中断，模板已写入。请核对恢复记录，继续保存方案。' :
      pairRecovery ? '上次保存可能只完成了一半。请在系统设置中核对模板和方案。' :
      mismatch ? '检测到远程 YAML 模板与正式方案的绑定摘要不一致。原成功快照保留；请在模板页检查并重新绑定。' :
      '已读取活动方案 · 修订 ' + loadedPolicy.revision, snapWarn || pairRecovery ? 'warn' : mismatch ? 'error' : 'good');
    if (!replace && !mismatch && !pairRecovery && localDraftState === 'ready') {
      try { await restoreLocalDraft(undefined, loaded); }
      catch (error) { setNotice([userFailure(error)]); }
    }
    if (!replace && !mismatch && !pairRecovery) resumeRun();
    if ((loaded.snapshotError && !pendingGeneration) || mismatch || pairRecovery) {
      view = 'settings';
    }
    panel = null;
    companionOutputs = [];
    void online?.listCompanionOutputs?.(loaded.active)
      .then(list => { if (current?.active?.outputFile === loaded.active.outputFile) { companionOutputs = list; render(); } })
      .catch(() => {});
  } catch (error) {
    connectionStatus = '连接待核对';
    invalidateGenerated();
    throw error;
  } finally {
    busy = false;
  }
}

function acceptSnapshot(snapshot) {
  const changed = JSON.stringify(project.snapshot) !== JSON.stringify(snapshot);
  if (changed) invalidateGenerated();
  project = { ...project, snapshot, ...(changed ? { nodeImpact: project.snapshot } : {}) };
  saved = { ...saved, snapshot };
  if (nodeOperation?.state === 'failed' || nodeOperation?.state === 'loading' || nodeOperation?.state === 'background') nodeOperation = null;
  return changed;
}

async function refresh() {
  if (!current) return;
  busy = true;
  nodeOperation = { state: 'loading', type: 'last-success' };
  render();
  try {
    const snapshot = readSnapshot(await online.latest(current.active, remote.policyFile, remote.templateFile.content), current.active);
    if (snapshot.revision > project.policy.revision) throw new Error('E_SNAPSHOT_NEWER');
    if (project.snapshot?.kind === 'preview' && !project.snapshot.generation &&
        JSON.stringify(project.snapshot.nodes) !== JSON.stringify(snapshot.nodes) &&
        !confirm('要用上次成功生成的节点数据替换本页列表吗？未保存的方案修改会保留。')) {
      nodeOperation = { state: 'cancelled', type: 'last-success' };
      setNotice('已取消读取上次成功节点数据，保留当前节点数据。', 'good');
      return;
    }
    const changed = acceptSnapshot(snapshot);
    nodeOperation = { state: 'success', type: 'last-success', capturedAt: snapshot.capturedAt };
    setNotice(changed ? '已读取最近成功的节点数据。' : '已核对，仍是当前显示的节点数据。', 'good');
  } catch (error) {
    nodeOperation = { state: 'failed', type: 'last-success' };
    throw error;
  } finally {
    busy = false;
    render();
  }
}

// Keep only the ticket in this tab. A reload may read the result but must never start another job.
function rememberRun(pg) {
  if (!localDraftKey) return;
  try {
    const key = 'pf-run:' + localDraftKey;
    if (!pg || pg.platform) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({
      kind: pg.kind, requestId: pg.requestId, startedAt: pg.startedAt, revision: saved.policy.revision,
    }));
  } catch { /* Storage can be disabled. In-page tracking still works. */ }
}

function resumeRun() {
  if (!localDraftKey || pendingGeneration) return;
  let ticket;
  try { ticket = JSON.parse(sessionStorage.getItem('pf-run:' + localDraftKey)); }
  catch { return; }
  if (!ticket) return;
  rememberRun(null);
  const { kind, requestId, startedAt, revision } = ticket;
  if (!['refresh-nodes', 'generate'].includes(kind) || revision !== saved.policy.revision ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requestId) ||
      !Number.isSafeInteger(startedAt) || startedAt > Date.now() || Date.now() - startedAt > 86400000) return;
  pendingGeneration = { kind, requestId, startedAt, resumed: true, logs: [], inFlight: false };
  if (kind === 'refresh-nodes') {
    view = 'node';
    nodeSub = 'sources';
    nodeOperation = { state: 'background', type: 'refresh' };
  } else {
    view = 'output';
    outputTab = 'main';
  }
  startLiveRunPoll();
  setTimeout(syncVisibleRun, 0);
}

function stopPendingPoll() {
  if (pendingGeneration) rememberRun(null);
  if (pendingGeneration?.pollTimer) {
    clearTimeout(pendingGeneration.pollTimer);
    pendingGeneration.pollTimer = null;
  }
  if (pendingGeneration) pendingGeneration.autoPoll = false;
}

function clearPendingGeneration() {
  stopPendingPoll();
  pendingGeneration = null;
}

function formatRunStateProgress(st) {
  if (!st || !st.running) return '';
  const sec = Math.max(0, Math.round((Date.now() - (st.startedAt || Date.now())) / 1000));
  const dur = sec >= 60 ? `${Math.floor(sec / 60)} 分 ${sec % 60} 秒` : `${sec} 秒`;
  const phaseLabel = runPhaseText(st.phase, st.done, st.total);
  const latest = st.updatedAt ? ' · 上次进度更新 ' + new Date(st.updatedAt).toLocaleTimeString('zh-CN') : '';
  const hint = st.phase === 'intel' ? '。首次检测或缓存过期时，部分服务需按调用频率排队，可能需要十几分钟。' : '';
  return `${phaseLabel} · 已用时 ${dur}${latest}${hint}`;
}

function computeAdaptivePollInterval(pg, baseIntervalMs) {
  const elapsedMs = Math.max(0, Date.now() - (pg.startedAt || Date.now()));
  if ((pg.consecutiveErrors || 0) > 0) return Math.min(30_000, baseIntervalMs * 2 ** Math.min(pg.consecutiveErrors, 3));
  if (pg.idleSince) return Math.min(30_000, Math.max(baseIntervalMs, 5000 + Math.floor((Date.now() - pg.idleSince) / 15_000) * 5000));
  if (elapsedMs >= 10 * 60 * 1000) return 10_000;
  if (elapsedMs >= 2 * 60 * 1000) return Math.max(baseIntervalMs, 6000);
  return baseIntervalMs;
}

function scheduleNextPoll(pg, baseIntervalMs) {
  if (pendingGeneration !== pg || pg.completed || pg.failed || !pg.autoPoll) return;
  if (pg.pollTimer) { clearTimeout(pg.pollTimer); pg.pollTimer = null; }
  const delay = computeAdaptivePollInterval(pg, baseIntervalMs);
  pg.pollIntervalMs = delay;
  pg.pollTimer = setTimeout(async () => {
    pg.pollTimer = null;
    if (pendingGeneration !== pg || pg.completed || pg.failed || !pg.autoPoll) return;
    if (typeof document !== 'undefined' && document.hidden) {
      scheduleNextPoll(pg, baseIntervalMs);
      return;
    }
    pg.pollCount = (pg.pollCount || 0) + 1;
    await checkBackgroundGeneration({ silent: true });
    if (pendingGeneration === pg && pg.autoPoll && !pg.completed && !pg.failed) {
      scheduleNextPoll(pg, baseIntervalMs);
    }
  }, delay);
}

function startLiveRunPoll(intervalMs = 4000) {
  if (!pendingGeneration) return;
  stopPendingPoll();
  const pg = pendingGeneration;
  pg.autoPoll = true;
  rememberRun(pg);
  pg.pollCount = 0;
  pg.basePollIntervalMs = intervalMs;
  pg.pollIntervalMs = intervalMs;
  pg.consecutiveErrors = 0;
  pg.idleSince = 0;
  scheduleNextPoll(pg, intervalMs);
}

async function checkBackgroundGeneration({ silent = false } = {}) {
  if (!current || !remote || !pendingGeneration || pendingGeneration.checking) return;
  const pg = pendingGeneration;
  // While foreground HTTP request is still open (`inFlight === true`), ONLY read live progress & logs!
  if (!pg.inFlight && busy) return;
  pg.checking = true;
  if (!silent) render();
  const stopWithFailure = (code, message) => {
    stopPendingPoll();
    pg.failed = true;
    pg.errorCode = code;
    pg.message = message;
    if (pg.kind === 'refresh-nodes') nodeOperation = null;
  };
  try {
    const startedCheckingAt = Date.now();
    const bind = await online.readRunStatus(current.active, pg.requestId);
    if (pendingGeneration !== pg || pg.completed || pg.failed) return;
    pg.trackingUnavailable = false;
    const st = bind?.runState || bind?.inspectState || null;
    const expectedKind = pg.kind === 'refresh-nodes' ? 'inspect' : 'generate';
    const matchesRun = Boolean(st && (!st.kind || st.kind === expectedKind) && (
      st.requestId ? st.requestId === pg.requestId : !pg.resumed && Math.abs(st.startedAt - pg.startedAt) <= 10_000
    ));

    if (matchesRun && st) {
      pg.lastCheckedAt = Date.now();
      if (st.phase) pg.phase = st.phase;
      if (Number.isInteger(st.done)) pg.done = st.done;
      if (Number.isInteger(st.total)) pg.total = st.total;
      // The server keeps milestones. Rebuild one live tail from the same sample as the heading.
      if (Array.isArray(st.logs) && st.logs.length) pg.logs = [...st.logs];
      else if (pg.logs.at(-1)?.live) pg.logs.pop();
      if (st.running) {
        const text = runPhaseText(st.phase, st.done, st.total);
        if (pg.logs.at(-1)?.text === text) pg.logs.pop();
        pg.logs.push({ t: st.updatedAt, text, live: true });
      }
    }

    if (matchesRun && st.running) {
      pg.idleSince = 0;
      pg.message = pg.progressText = formatRunStateProgress(st);
      return;
    }
    if (pg.inFlight) return;

    if (matchesRun && st.ok === false) {
      const failedSources = st.errorCode === 'E_COLLECTION_READ' && Array.isArray(st.failedSources) && st.failedSources.join('、');
      stopWithFailure(st.errorCode || '', failedSources ? '请在 Sub-Store 单独预览出错来源「' + failedSources + '」。' : st.errorCode
        ? `Sub-Store 后台执行中止：${feedbackText(st.errorCode)}`
        : 'Sub-Store 后台执行返回异常，请检查订阅来源或「配置检查」。');
      return;
    }
    // Use elapsed durations so the browser and server do not need synchronized clocks.
    if (!matchesRun && Number.isFinite(bind.uptimeMs) && bind.uptimeMs + 5000 < startedCheckingAt - pg.startedAt) {
      stopWithFailure('服务已重启', pg.kind === 'refresh-nodes'
        ? '本次节点刷新已中断。可重新刷新节点，已写入的检测缓存仍可复用。'
        : '本次订阅生成已中断。可重新生成，原有订阅仍可使用。');
      return;
    }
    if (!matchesRun || st.ok !== true || bind.resultReady === false) {
      if (matchesRun && st.ok === true && bind.resultReady === false) {
        stopWithFailure('结果不可用', '后台已处理完成，当前已无法取回本次结果。可重新发起任务。');
        return;
      }
      if (pg.resumed && !matchesRun && Date.now() - pg.startedAt > 600000) {
        stopWithFailure('未找到任务', '后台已查不到上次任务。请先核对最近结果，再决定是否重试。');
        return;
      }
      pg.idleSince ||= Date.now();
      pg.message = pg.kind === 'refresh-nodes'
        ? '正在确认 Sub-Store 后台刷新状态，完成后将自动同步到本页…'
        : '正在确认 Sub-Store 后台生成状态，完成后将自动同步到本页…';
      return;
    }

    if (pg.kind === 'refresh-nodes') {
      const raw = await online.fetchCompletedInspection(current.active, remote.policyFile, remote.templateFile.content, pg.requestId);
      if (pendingGeneration !== pg) return;
      const snapshot = readInspectionSnapshot(raw, current.active);
      acceptSnapshot(snapshot);
      stopPendingPoll();
      nodeOperation = { state: 'success', type: 'refresh', capturedAt: snapshot.capturedAt, count: snapshot.nodes.length };
      pg.completed = true;
      pg.nodesReady = true;
      if (!pg.logs.length) pg.logs.push({ t: Date.now(), text: '节点已更新到本页' });
      pg.completedAt = Date.now();
      pg.message = `本页已更新 ${snapshot.nodes.length} 条节点记录。未保存的修改已保留，本次未生成 YAML。`;
      setNotice(`已更新本页的 ${snapshot.nodes.length} 条节点记录。`, 'good');
      return;
    }

    if (pg.platform) {
      try {
        await finishPlatformDownload(pg, await online.fetchCompletedGeneration(current.active, pg.requestId));
      } catch (error) {
        if (pendingGeneration !== pg) return;
        if (['E_GEN_FETCH_EXPIRED', 'E_GENERATED_FILE'].includes(error?.message)) {
          stopWithFailure('结果不可用', '当前无法核对本次 OpenClash YAML。可重新生成。');
        } else throw error;
      }
      return;
    }

    const text = await online.latest(current.active, remote.policyFile, remote.templateFile.content);
    const snapshot = readSnapshot(text, current.active);
    if (pendingGeneration !== pg) return;
    const nowMs = Date.now();
    pg.consecutiveErrors = 0;
    const capturedMs = Date.parse(snapshot.capturedAt);
    // A matching request and verified snapshot can predate the browser clock.
    let verifiedYaml;
    if (pg.requestId && online.fetchCompletedGeneration) {
      try {
        const fetched = await online.fetchCompletedGeneration(current.active, pg.requestId);
        const full = parseTemplate(fetched.yaml);
        if (fetched.receipt === 'advanced:' + pg.requestId + ':' + await digestIdentity(snapshot) &&
            Array.isArray(full?.proxies) && Array.isArray(full?.['proxy-groups']) &&
            await generationMatches(fetched.yaml, snapshot, savedConfig())) verifiedYaml = fetched.yaml;
      } catch (error) {
        if (error?.message === 'E_GEN_FETCH_EXPIRED') {
          if (pendingGeneration === pg) stopWithFailure('结果不可用', feedbackText(userFailure(error)));
          return;
        }
        throw error;
      }
      if (pendingGeneration !== pg) return;
    }
    if (verifiedYaml) {
      acceptSnapshot(snapshot);
      stopPendingPoll();
      pg.completed = true;
      pg.completedAt = capturedMs;
      pg.yamlReady = true;
      if (!pg.logs.length) pg.logs.push({ t: Date.now(), text: '正式订阅已生成' });
      generated = { state: 'verified', yaml: verifiedYaml };
      pg.message = `正式订阅已生成（${snapshot.nodes.length} 条记录，修订 ${snapshot.revision ?? saved.policy.revision}）。完整 YAML 已同步到本页，可直接下载。`;
      setNotice('后台正式生成已完成，完整 YAML 已自动就绪！', 'good', 10000);
    } else {
      pg.idleSince ||= nowMs;
      pg.message = '尚未核对本次生成回执，最新快照可能来自另一项任务。正在继续追踪…';
    }
  } catch (error) {
    if (pendingGeneration === pg) {
      if (!pg.inFlight && error?.message === 'E_INSPECT_FETCH_EXPIRED') {
        stopWithFailure('结果不可用', '当前已无法取回本次刷新结果。可重新刷新节点。');
      } else if (!pg.inFlight && ['E_ONLINE_BINDING', 'E_ONLINE_CONFLICT'].includes(error?.message)) {
        stopWithFailure('工作区已更新', '当前配置或模板已变化。重新打开工作台后，再发起新的任务。');
      } else {
        pg.trackingUnavailable = true;
        pg.consecutiveErrors = (pg.consecutiveErrors || 0) + 1;
        pg.message = '只读检查暂未完成：' + feedbackText(userFailure(error));
      }
    }
  } finally {
    if (pendingGeneration === pg) {
      pg.checking = false;
      if (!pg.trackingUnavailable) pg.consecutiveErrors = 0;
    }
    render();
  }
}

function togglePendingPoll() {
  if (!pendingGeneration || pendingGeneration.completed || pendingGeneration.failed) return;
  if (pendingGeneration.autoPoll) {
    stopPendingPoll();
    return;
  }
  startLiveRunPoll(5000);
  void checkBackgroundGeneration({ silent: false });
}

async function syncFinalLogs(pg) {
  try {
    const { runState } = await online.readRunStatus(current.active, pg.requestId);
    if (pendingGeneration !== pg || runState?.requestId !== pg.requestId || !runState.logs?.length) return;
    pg.logs = [...runState.logs, pg.logs.at(-1)];
    render();
  } catch { /* The verified result is usable even if its history expired. */ }
}

async function refreshNodes(refreshOpts = {}) {
  if (!current || !remote) return;
  const scope = refreshOpts?.scope || '';
  const engCfg = project.policy.workbench?.engine;
  const engineExpected = !engCfg || engCfg.enableIPLens !== false || engCfg.enableNodeForm !== false;
  if (!refreshOpts?.skipPendingConfirm && engineExpected && engineStudio.binding?.hasEngineOperator === false) {
    const repairHint = engineStudio.binding?.canRepairEngine
      ? '建议先取消并点上方红色横幅里的「一键修复组合引擎脚本」恢复。'
      : '建议先恢复组合中的 ProxyFlow 引擎脚本后再刷新。';
    if (!confirm(`组合中的命名与检测脚本未生效。刷新后只能获取没有 IP 评级的原始节点，可能被全局筛选排除。${repairHint}确定仍要继续刷新吗？`)) return;
  }
  if (!refreshOpts?.skipPendingConfirm && pendingGeneration && !pendingGeneration.completed && !pendingGeneration.failed &&
      !confirm('上次请求已断开，后台可能还在运行。建议先点「立即刷新进度」。仍要重新刷新节点吗？')) return;
  if (scope === 'eip' &&
      !confirm('要重测所有节点的出口 IP 吗？免测节点会跳过。已有的 IP 情报会优先使用缓存，缓存缺失时可能消耗 API 额度。')) return;
  if (scope === 'full' &&
      !confirm('要跳过缓存，重新检测所有非免测节点吗？可能消耗 API 额度，仍受每日预算限制。')) return;
  const startedAt = Date.now();
  const reqId = crypto.randomUUID();
  busy = true;
  nodeOperation = { state: 'loading', type: 'refresh' };
  const targetLabel = refreshOpts.batch ? ' ' + refreshOpts.targetLabel : `节点「${refreshOpts.targetLabel || refreshOpts.targetNodeId || ''}」`;
  stopPendingPoll();
  pendingGeneration = {
    startedAt,
    kind: 'refresh-nodes',
    requestId: reqId,
    inFlight: true,
    gatewayTimedOut: false,
    checking: false,
    lastCheckedAt: 0,
    completed: false,
    completedAt: 0,
    yamlReady: false,
    nodesReady: false,
    failed: false,
    errorCode: '',
    phase: 'reading_subs',
    done: 0,
    total: 0,
    logs: [{ t: startedAt, text: scope === 'node' ? `开始重测${targetLabel}` : '正在向 Sub-Store 发起节点刷新与检测…' }],
    autoPoll: true,
    pollCount: 0,
    pollTimer: null,
    message: '',
  };
  startLiveRunPoll(4000);
  setNotice(scope === 'node'
    ? `正在重测${targetLabel}的出口与 IP 情报，其他节点复用缓存…`
    : scope === 'eip'
      ? '正在重测出口 IP，跳过免测节点。优先使用 IP 情报缓存，本次不生成 YAML。'
      : scope === 'full'
        ? '正在全量强制重测所有非免测节点（含出口与 IP 情报），请勿重复点击…'
        : '正在按 Sub-Store 缓存设置获取订阅节点。正在实时同步进度…', 'progress');
  render();
  try {
    const snapshot = readInspectionSnapshot(
      await online.inspect(current.active, remote.policyFile, remote.templateFile.content, {
        ...(scope ? { scope, targetNodeId: refreshOpts.targetNodeId } : {}),
        requestId: reqId,
      }),
      current.active);
    if (!scope && project.snapshot?.kind === 'preview' && !project.snapshot.generation &&
        JSON.stringify(project.snapshot.nodes) !== JSON.stringify(snapshot.nodes) &&
        !confirm('要用新节点列表替换本页的列表吗？未保存的方案修改会保留。')) {
      clearPendingGeneration();
      nodeOperation = { state: 'cancelled', type: 'refresh' };
      setNotice('已取消节点刷新，保留当前节点数据。', 'good');
      return;
    }
    const changed = acceptSnapshot(snapshot);
    stopPendingPoll();
    pendingGeneration = { ...pendingGeneration, completed: true, nodesReady: true, inFlight: false,
      completedAt: Date.now(), message: '', logs: [...pendingGeneration.logs, { t: Date.now(), text: '节点已更新到本页' }] };
    syncFinalLogs(pendingGeneration);
    nodeOperation = { state: 'success', type: 'refresh', capturedAt: snapshot.capturedAt, count: snapshot.nodes.length };
    setNotice(scope === 'node'
      ? `已完成${targetLabel}的重新检测（其余节点已复用缓存）· 仅保留在本页会话。`
      : scope === 'eip'
        ? `已完成 ${snapshot.nodes.length} 个节点的出口重测（未变 IP 已复用情报缓存）· 仅保留在本页会话。`
        : scope === 'full'
          ? `已完成 ${snapshot.nodes.length} 个节点的全量强制重测 · 仅保留在本页会话。`
          : (changed ? `已获取 ${snapshot.nodes.length} 个节点（按 Sub-Store 缓存设置）· 仅保留在本页会话，不生成 YAML。` :
            `已核对 ${snapshot.nodes.length} 个节点（按 Sub-Store 缓存设置）· 仅保留在本页会话。`), 'good');
  } catch (error) {
    if (error?.message === 'E_ONLINE_PROCESSING_INTERRUPTED') {
      nodeOperation = { state: 'background', type: 'refresh' };
      if (pendingGeneration) {
        pendingGeneration.inFlight = false;
        pendingGeneration.gatewayTimedOut = true;
        pendingGeneration.logs = [...(pendingGeneration.logs || []), { t: Date.now(), text: '网页请求已断开，开始查询本次刷新进度' }];
      }
      startLiveRunPoll(5000);
      setNotice('正在确认本次节点刷新结果。', 'progress');
      return;
    }
    nodeOperation = { state: 'failed', type: 'refresh' };
    clearPendingGeneration();
    if (error?.message === 'E_COLLECTION_READ') {
      const status = await online.readRunStatus(current.active, reqId).catch(() => null);
      const run = status?.runState;
      if (run?.requestId === reqId && run.kind === 'inspect' && run.errorCode === error.message &&
          Array.isArray(run.failedSources)) error.detail = run.failedSources.join('、');
    }
    if (error instanceof Error) error.operation = 'refresh-nodes';
    throw error;
  } finally {
    busy = false;
    render();
  }
}

async function persistAutoLocalDraft(manual = false) {
  if (autoDraftTimer) {
    clearTimeout(autoDraftTimer);
    autoDraftTimer = null;
  }
  if (!online || !current || !localDraftKey || !dirty()) return;
  const key = localDraftKey;
  const candidate = project.baseText !== remote.templateFile.content;
  const sig = comparable(project);
  if (!manual && localDraftSignature === sig) return;
  try {
    const record = await createLocalDraft({
      policy: project.policy,
      workspace: workspaceScope(current.active),
      template: remote.templateFile.content,
      templateCandidate: candidate ? project.template : undefined,
      baselinePolicyContent: remote.policyFile.content,
    });
    if (key !== localDraftKey || !dirty() || comparable(project) !== sig) return;
    writeLocalDraft(localStorage, key, record);
    if (manual) {
      if (readLocalDraft(localStorage, key)?.savedAt !== record.savedAt) throw new Error('E_LOCAL_DRAFT_STORAGE');
      setNotice('草稿已保存在此浏览器。' + (candidate ? '刷新后，请重新选择原 YAML 恢复。' : '刷新后会自动恢复。'), 'warn');
    }
    localDraft = record;
    localDraftState = candidate ? 'template-candidate' : 'ready';
    localDraftSignature = sig;
  } catch {
    if (key !== localDraftKey || comparable(project) !== sig) return;
    localDraftState = 'unavailable';
    localDraftSignature = '';
    if (manual) setNotice('草稿保存失败，请保留当前页面，检查浏览器存储空间和权限。', 'error');
  }
  if (!document.activeElement?.matches?.('input, textarea, select')) render();
}

function scheduleAutoLocalDraft() {
  if (autoDraftTimer) {
    clearTimeout(autoDraftTimer);
    autoDraftTimer = null;
  }
  if (!online || !current || !localDraftKey) return;
  if (!dirty()) {
    if (localDraftSignature) {
      try { clearLocalDraft(localStorage, localDraftKey); } catch {}
      localDraft = null;
      localDraftState = 'none';
      localDraftSignature = '';
    }
    return;
  }
  void persistAutoLocalDraft();
}

function pairBaseline() {
  return templateCandidateBaseline ?? { policyFile: remote.policyFile, templateFile: remote.templateFile };
}

async function pairRevision() {
  const baseline = pairBaseline();
  return Math.max(parsePolicy(baseline.policyFile.content).revision, project.policy.revision) + 1;
}

async function exportPairRecovery(fromConflict = false) {
  if (!current || !needsPair()) throw new Error('E_TEMPLATE_PAIR_CONTRACT');
  const baseline = pairBaseline();
  const next = await prepareProject(project, await pairRevision());
  const candidatePolicy = stringify(next.policy);
  const candidateTemplate = project.baseText;
  const recovery = {
    kind: 'proxyflow-template-pair-recovery',
    schemaVersion: 1,
    createdAt: new Date().toISOString(),
    binding: {
      profileId: current.active.profileId,
      outputFile: current.active.outputFile,
      policyFile: current.active.policyFile,
      templateFile: current.active.templateFile,
    },
    previous: { policy: baseline.policyFile.content, template: baseline.templateFile.content },
    candidate: { policy: candidatePolicy, template: candidateTemplate },
  };
  download('proxyflow-template-pair-recovery.json', JSON.stringify(recovery, null, 2) + '\n');
  if (fromConflict) {
    setNotice('已发起私密备份下载，包含本页的模板和方案。请确认文件已下载，再重新读取工作区。', 'info');
    return;
  }
  pairDownloadIssued = true;
  pairDownloadConfirmed = true;
  // The download status is shown inside the dialog, clear of its action buttons.
  setNotice(null);
}

function exportPairJournalRecovery() {
  const j = pairRecovery?.journal;
  if (!j?.previousTemplateContent || !j?.previousPolicyContent) return;
  const recovery = {
    kind: 'proxyflow-template-pair-recovery',
    schemaVersion: 1,
    createdAt: j.startedAt || new Date().toISOString(),
    binding: {
      profileId: j.profileId,
      outputFile: current?.active?.outputFile ?? '',
      policyFile: j.policyFile,
      templateFile: j.templateFile,
    },
    previous: { policy: j.previousPolicyContent, template: j.previousTemplateContent },
    candidate: { policy: j.targetPolicyContent, template: j.targetTemplateContent ?? '' },
  };
  download('proxyflow-template-pair-recovery.json', JSON.stringify(recovery, null, 2) + '\n');
  setNotice('已发起中断现场的私密恢复备份下载。', 'good');
}

async function updateTemplatePair() {
  if (!current || !localDraftKey || !needsPair()) throw new Error('E_TEMPLATE_PAIR_CONTRACT');
  if (!isStandard(project.policy) || project.policy.workbench?.contract !== 'explicit-members-v1') {
    throw new Error('E_TEMPLATE_PAIR_CONTRACT');
  }
  const baseline = pairBaseline();
  const next = await prepareProject(project, await pairRevision());
  await verifyTemplate(next.policy, next.template);
  const policyContent = policyForSave(next, saved.policy, { allowPreSnapshot: true });
  const templateContent = project.baseText;
  if (await digestIdentity(parseTemplate(templateContent)) !== await digestIdentity(next.template)) throw new Error('E_TEMPLATE_PAIR_CONTRACT');
  const journal = {
    stage: 'prepared',
    startedAt: new Date().toISOString(),
    profileId: current.active.profileId,
    policyFile: current.active.policyFile,
    templateFile: current.active.templateFile,
    baselinePolicyDigest: await digestIdentity(parsePolicy(baseline.policyFile.content)),
    baselineTemplateDigest: await digestIdentity(parseTemplate(baseline.templateFile.content)),
    targetPolicyDigest: await digestIdentity(policyForLocalDraft(next.policy)),
    targetTemplateDigest: await digestIdentity(next.template),
    targetPolicyContent: policyContent,
    previousTemplateContent: baseline.templateFile.content,
    previousPolicyContent: baseline.policyFile.content,
    targetTemplateContent: templateContent,
  };
  // The first journal write belongs to template-writing, after the lock and baseline check.
  busy = true;
  pairRecovery = { type: 'updating', journal };
  connectionStatus = '正在更新模板和方案';
  setNotice('正在保存模板和方案，核对完成前请勿刷新页面或生成订阅。', 'progress');
  render();
  try {
    const result = await online.updatePair(current.active, baseline.policyFile, baseline.templateFile,
      templateContent, policyContent, stage => {
        if (['complete', 'aborted', 'rolled-back'].includes(stage)) {
          clearPairJournal(localStorage, localDraftKey);
          return;
        }
        writePairJournal(localStorage, localDraftKey, { ...journal, stage });
      });
    remote.policyFile = result.policyFile;
    remote.templateFile = result.templateFile;
    remote.configDigest = await digestIdentity([next.template, next.policy]);
    templateCandidateBaseline = null;
    templateMismatch = false;
    pairRecovery = null;
    saved = project = baselineOf(next);
    templateText = null;
    templateStatus = '';
    templateNextStep = '';
    focusedRuleId = '';
    invalidateGenerated();
    resetStagedInputs();
    editHistory = createHistory(project, `正式方案 修订 ${next.policy.revision}`);
    try { clearLocalDraft(localStorage, localDraftKey); } catch {}
    localDraft = null;
    localDraftState = 'none';
    localDraftSignature = '';
    connectionStatus = '已连接';
    setNotice('模板和方案已保存到 Sub-Store，并已核对。重新生成后，订阅才会更新。', 'good');
    pairDownloadIssued = false;
    pairDownloadConfirmed = false;
    panel = null;
  } catch (error) {
    if (error.message === 'E_ONLINE_CONFLICT') panel = null;
    if (error.message === 'E_TEMPLATE_PAIR_UNKNOWN') {
      templateMismatch = true;
      connectionStatus = '远程配对待核对';
      try {
        const currentPair = await online.refreshTemplate(current.active);
        pairRecovery = await pairJournalState({ active: current.active, ...currentPair }, localDraftKey) ?? { type: 'unknown', journal };
      } catch { pairRecovery = { type: 'unknown', journal }; }
    } else {
      try {
        const stored = readPairJournal(localStorage, localDraftKey);
        pairRecovery = stored ? { type: 'unknown', journal: stored } : null;
      }
      catch { pairRecovery = { type: 'unknown', journal }; }
      if (!pairRecovery) connectionStatus = '已连接';
    }
    throw error;
  } finally {
    busy = false;
    render();
  }
}

async function resumeTemplatePair() {
  if (!current || !localDraftKey || pairRecovery?.type !== 'resume') throw new Error('E_PAIR_JOURNAL_FORMAT');
  const journal = readPairJournal(localStorage, localDraftKey);
  const pair = await online.refreshTemplate(current.active);
  const remotePolicy = parsePolicy(pair.policyFile.content);
  const remoteTemplate = parseTemplate(pair.templateFile.content);
  if (!journal || journal.profileId !== current.active.profileId || journal.policyFile !== current.active.policyFile ||
      journal.templateFile !== current.active.templateFile ||
      await digestIdentity(remotePolicy) !== journal.baselinePolicyDigest || await digestIdentity(remoteTemplate) !== journal.targetTemplateDigest) {
    pairRecovery = { type: 'unknown', journal };
    throw new Error('E_TEMPLATE_PAIR_UNKNOWN');
  }
  const targetPolicy = parsePolicy(journal.targetPolicyContent);
  if (await digestIdentity(targetPolicy) !== journal.targetPolicyDigest) {
    pairRecovery = { type: 'unknown', journal };
    throw new Error('E_TEMPLATE_PAIR_UNKNOWN');
  }
  await verifyTemplate(targetPolicy, remoteTemplate);
  const targetProject = { ...project, policy: targetPolicy, template: remoteTemplate, baseText: pair.templateFile.content };
  policyForSave(targetProject, remotePolicy, { allowPreSnapshot: true });
  const result = await online.resumePair(current.active, pair.policyFile, pair.templateFile, journal.targetPolicyContent);
  remote.policyFile = result.policyFile;
  remote.templateFile = result.templateFile;
  remote.configDigest = await digestIdentity([remoteTemplate, targetPolicy]);
  clearPairJournal(localStorage, localDraftKey);
  pairRecovery = null;
  templateMismatch = false;
  templateCandidateBaseline = null;
  pairDownloadIssued = false;
  pairDownloadConfirmed = false;
  saved = project = baselineOf(targetProject);
  templateText = null;
  focusedRuleId = '';
  resetStagedInputs();
  editHistory = createHistory(project, `正式方案 修订 ${targetPolicy.revision}`);
  invalidateGenerated();
  connectionStatus = '已连接';
  setNotice('已恢复并核对编排方案。请重新生成订阅并检查结果。', 'good');
}

async function restoreLocalDraft(candidate, loadedPair) {
  if (!current || !localDraftKey || localDraftState !== (candidate ? 'template-candidate' : 'ready')) throw new Error('E_LOCAL_DRAFT_CONFLICT');
  const record = readLocalDraft(localStorage, localDraftKey);
  const pair = loadedPair ?? await online.refreshTemplate(current.active);
  if (!record || Boolean(record.candidateTemplateId) !== Boolean(candidate) || !localDraftMatchesWorkspace(record, workspaceScope(current.active)) ||
      record.baselinePolicyDigest !== await digestIdentity(pair.policyFile.content) ||
      record.workspace.templateId !== await digestIdentity(parseTemplate(pair.templateFile.content))) {
    localDraftState = 'conflict';
    throw new Error('E_LOCAL_DRAFT_CONFLICT');
  }
  const draftPolicy = parsePolicy(JSON.stringify(record.policy));
  if (draftPolicy.profileId !== current.active.profileId ||
      (draftPolicy.workbench?.templateId !== undefined && draftPolicy.workbench.templateId !== (record.candidateTemplateId ?? record.workspace.templateId))) {
    localDraftState = 'conflict';
    throw new Error('E_LOCAL_DRAFT_CONFLICT');
  }
  let restoredProject = { ...project, policy: draftPolicy };
  if (candidate) {
    const { next, ...summary } = await planTemplateImport(project, parseTemplate(candidate.text), { ...candidate, online: true });
    if (await digestIdentity(next.template) !== record.candidateTemplateId) throw new Error('E_LOCAL_DRAFT_TEMPLATE');
    const restoredSummary = { ...summary, pending: [...(draftPolicy.workbench?.pendingImport ?? [])] };
    const base = summary.conflicts.length ? { ...next, policy: draftPolicy } : next;
    restoredProject = { ...next, policy: draftPolicy, importBaseline: baselineOf(base), importDetails: summary.details, importSummary: restoredSummary };
    templateCandidateBaseline = pair;
  }
  resetStagedInputs();
  localDraftSignature = comparable(restoredProject);
  commitEdit(restoredProject, { title: '恢复本机暂存编辑', detail: '恢复浏览器自动暂存的编排设置' }, '已恢复上次未提交的本机编辑 · 尚未保存到 Sub-Store', 'warn');
}

function discardLocalDraft() {
  if (!localDraftKey) return;
  if (autoDraftTimer) {
    clearTimeout(autoDraftTimer);
    autoDraftTimer = null;
  }
  try { clearLocalDraft(localStorage, localDraftKey); } catch {}
  localDraft = null;
  localDraftState = 'none';
  localDraftSignature = '';
  setNotice('已清除本机未提交暂存；Sub-Store 云端方案未变化。', 'good');
}

function openPairSave() {
  setNotice(null);
  panel = { type: 'save-pair', center: true };
}

async function save({ quiet = false } = {}) {
  if (needsPair()) {
    openPairSave();
    render();
    return false;
  }
  if (guardStaged('保存方案', 'save')) return false;
  const check = picture();
  const preSnapOk = Boolean(current && canSaveOnlineBeforeSnapshot(project, check));
  const validWithNodes = (check.ok || check.startingDetection) && !!project.snapshot?.nodes?.length && (current || project.snapshot?.kind === 'production');
  if (!validWithNodes && !preSnapOk) {
    setNotice((!current && project.snapshot?.kind !== 'production')
      ? '完整备份需要包含连接数据的本地节点 YAML；脱敏快照仅支持导出配置方案 JSON。'
      : (current && project.snapshot?.nodes?.length && check.diagnostics.some(d => d.code === 'E_NO_ACCEPTED_NODES'))
        ? '筛选后没有可用节点，正式方案未更改。请先调整筛选或完成检测，再保存方案。'
        : '当前配置存在阻断项或缺少节点数据，请先在「配置检查」中处理。', 'error');
    if (!check.ok && !check.diagnostics.some(d => d.code === 'E_NO_ACCEPTED_NODES')) view = 'issues';
    render();
    return false;
  }
  busy = true;
  if (current) setNotice('正在保存并核对方案，请保持页面打开。', 'progress');
  render();
  try {
    const original = project;
    const revision = current ? Math.max(remote.policyFile.content
      ? parsePolicy(remote.policyFile.content).revision : 0, project.policy.revision) + 1 : project.policy.revision;
    const next = await prepareProject(original, revision);
    if (current) {
      const content = policyForSave(next, saved.policy, { allowPreSnapshot: true });
      const configDigest = await digestIdentity([next.template, next.policy]);
      remote.policyFile = await online.save(current.active, remote.policyFile, remote.templateFile.content, content);
      remote.configDigest = configDigest;
      if (!quiet) {
        setNotice(check.startingDetection
          ? '已保存 IP 检测设置。请刷新订阅节点，获取首次评级。'
          : '方案已保存到 Sub-Store，并已核对 · 修订 ' + next.policy.revision, 'good');
      }
    } else {
      await exportBackup(next);
      if (project !== original) {
        setNotice('已发起下载。之后的修改未包含在备份中，请重新下载。', 'warn');
        return false;
      }
      pendingOfflineBackup = original;
      setNotice('已发起备份下载，请在浏览器中确认文件已下载，再点「已收到备份」。未下载成功可以重试。', 'info');
      return false;
    }
    saved = project = baselineOf(next);
    invalidateGenerated();
    resetStagedInputs();
    editHistory = createHistory(project, `正式方案 修订 ${next.policy.revision}`);
    if (current && localDraftKey) {
      if (autoDraftTimer) {
        clearTimeout(autoDraftTimer);
        autoDraftTimer = null;
      }
      try { clearLocalDraft(localStorage, localDraftKey); }
      catch { if (!quiet) setNotice(notice.content + '；本机旧暂存未能清理', 'warn'); }
      localDraft = null;
      localDraftState = 'none';
      localDraftSignature = '';
    }
    panel = null;
    return true;
  } finally {
    busy = false;
  }
}

async function saveAndRefreshFromEngine() {
  if (!current || !remote || busy) return;
  if (guardStaged('保存并立即检测', 'save-and-refresh')) return;
  if (dirty() || needsPair()) {
    const ok = await save({ quiet: true });
    if (!ok) return;
  }
  await refreshNodes();
}

async function finishPlatformDownload(pg, { yaml, receipt }) {
  const full = parseTemplate(yaml);
  if (!Array.isArray(full.proxies) || !Array.isArray(full['proxy-groups']) ||
      receipt !== `platform:${pg.requestId}:${pg.platform}:${await digestIdentity(yaml.trim())}`) {
    throw new Error('E_GENERATED_FILE');
  }
  if (pendingGeneration !== pg) return;
  stopPendingPoll();
  Object.assign(pg, { inFlight: false, completed: true, completedAt: Date.now(), yamlReady: true, yaml, phase: 'done' });
  download(`${pg.platform}.yaml`, yaml, 'application/yaml');
  setNotice('已生成并下载 OpenClash YAML。', 'good');
}

async function generate({ skipConfirm = false, platform = '' } = {}) {
  if (!current || busy || dirty() || needsPair() || templateMismatch) return;
  if (!skipConfirm) {
    const msg = pendingGeneration && !pendingGeneration.completed && !pendingGeneration.failed
      ? '上一次任务仍在后台追踪。确定要发起新的生成吗？'
      : platform ? '将按已保存的方案和平台设置生成 OpenClash YAML。是否继续？'
      : '要生成正式订阅吗？Sub-Store 会按缓存设置获取组合订阅中的节点，再用已保存的方案和模板生成完整 YAML。';
    if (!confirm(msg)) return;
  }
  const startedAt = Date.now();
  const reqId = crypto.randomUUID();
  if (!platform) invalidateGenerated();
  busy = true;
  view = 'output';
  outputTab = platform ? 'multi' : 'main';
  stopPendingPoll();
  pendingGeneration = {
    startedAt,
    kind: 'generate',
    platform,
    requestId: reqId,
    inFlight: true,
    gatewayTimedOut: false,
    checking: false,
    lastCheckedAt: 0,
    completed: false,
    completedAt: 0,
    yamlReady: false,
    failed: false,
    errorCode: '',
    phase: 'reading_subs',
    done: 0,
    total: 0,
    logs: [{ t: startedAt, text: skipConfirm ? '正在复用热缓存拉取完整 YAML…' : '已向 Sub-Store 发起正式订阅生成，正在同步实时进度…' }],
    autoPoll: true,
    pollCount: 0,
    pollTimer: null,
    message: '',
  };
  const pg = pendingGeneration;
  startLiveRunPoll(4000);
  setNotice(skipConfirm
    ? '正在直接复用热缓存获取完整 YAML…'
    : '正在生成正式订阅，进度与阶段日志将在下方实时更新。', 'progress');
  render();
  try {
    const { yaml, receipt, requestId } = await online.generate(current.active, remote.policyFile, remote.templateFile.content, reqId, platform);
    if (platform) {
      await finishPlatformDownload(pg, { yaml, receipt });
      return;
    }
    let full;
    try { full = parseTemplate(yaml); }
    catch { throw new Error('E_GENERATED_FILE'); }
    if (!Array.isArray(full.proxies) || !Array.isArray(full['proxy-groups'])) throw new Error('E_GENERATED_FILE');
    view = 'output';
    outputTab = platform ? 'multi' : 'main';
    previewYaml = true;
    try {
      if (receipt === 'skipped') throw new Error('W_SNAPSHOT_NOT_ADVANCED');
      if (receipt === 'failed') throw new Error('W_SNAPSHOT_CACHE_WRITE');
      const prefix = 'advanced:' + requestId + ':';
      if (!receipt?.startsWith(prefix)) throw new Error('E_SNAPSHOT_OUTPUT_MISMATCH');
      const text = await online.confirmGeneration(current.active, remote.policyFile, remote.templateFile.content);
      const snapshot = readSnapshot(text, current.active);
      if (receipt !== prefix + await digestIdentity(snapshot) ||
          !await generationMatches(yaml, snapshot, savedConfig())) throw new Error('E_SNAPSHOT_OUTPUT_MISMATCH');
      acceptSnapshot(snapshot);
      stopPendingPoll();
      pendingGeneration = {
        ...pendingGeneration,
        inFlight: false,
        completed: true,
        completedAt: Date.now(),
        yamlReady: true,
        phase: 'done',
        logs: [...(pendingGeneration?.logs || []), { t: Date.now(), text: `生成完成（${full.proxies.length} 个节点、${full['proxy-groups'].length} 个策略组），完整 YAML 已就绪` }],
        message: '已生成完整 YAML 并核对结果。可以在下方预览，或点「下载完整 YAML」。',
      };
      syncFinalLogs(pendingGeneration);
      generated = { state: 'verified', yaml };
      setNotice('已生成完整 YAML 并核对结果。使用 Gist 等同步服务时，还需在 Sub-Store 中同步。', 'good', 10000);
    } catch (error) {
      clearPendingGeneration();
      generated = { state: 'unverified', issue: userFailure(error, '核对生成结果') };
      setNotice(
        ['W_SNAPSHOT_NOT_ADVANCED', 'W_SNAPSHOT_CACHE_WRITE'].includes(error?.message)
          ? 'YAML 已生成，最近成功节点数据未更新（当前结果待核对）。'
          : '已收到订阅 YAML，当前结果待核对。',
        'warn',
      );
    }
  } catch (error) {
    if (error?.message === 'E_ONLINE_PROCESSING_INTERRUPTED') {
      if (pendingGeneration) {
        pendingGeneration.inFlight = false;
        pendingGeneration.gatewayTimedOut = true;
        pendingGeneration.logs = [...(pendingGeneration.logs || []), { t: Date.now(), text: '网页请求已断开，开始查询本次生成进度' }];
      }
      startLiveRunPoll(5000);
      view = 'output';
      outputTab = platform ? 'multi' : 'main';
      setNotice('网页请求已断开，正在确认本次生成结果。', 'progress');
      return;
    }
    stopPendingPoll();
    if (pendingGeneration) {
      pendingGeneration.inFlight = false;
      pendingGeneration.failed = true;
      pendingGeneration.errorCode = error?.message || '';
      pendingGeneration.message = feedbackText(userFailure(error));
    }
    throw error;
  } finally {
    busy = false;
  }
}

async function reviewImport(parsed, fileName, password) {
  const workspace = [workspaceKind, encryptedKind].includes(parsed?.kind) ? await readWorkspace(parsed, password) : null;
  let sourceKind = workspace ? 'workspace' : 'policy';
  let rawPolicy = workspace?.policy ?? parsed;
  let hasDifferentTemplate = false;
  if (parsed && typeof parsed === 'object' && (parsed.kind === 'proxy-workflow-standard-draft' || parsed.kind === 'proxy-workflow-backup') && parsed.policy) {
    sourceKind = parsed.kind === 'proxy-workflow-standard-draft' ? 'draft' : 'backup';
    rawPolicy = parsed.policy;
    hasDifferentTemplate = typeof parsed.baseText === 'string' && parsed.baseText.trim() !== project.baseText.trim();
  }
  const original = asWorkbench(rawPolicy);
  requirePolicy(original);
  const candidate = alignAppliedLayout(original, workspace?.template ?? project.template);
  const liveTemplateId = await digestIdentity(workspace?.template ?? project.template);
  if (candidate.workbench?.templateId && candidate.workbench.templateId !== liveTemplateId) hasDifferentTemplate = true;
  const aligned = {
    ...candidate,
    profileId: project.policy.profileId,
    revision: saved.policy.revision,
    workbench: {
      ...(candidate.workbench ?? {}),
      ...(project.policy.workbench?.contract ? { contract: project.policy.workbench.contract } : {}),
      ...(project.policy.workbench?.resourceIdentity ? { resourceIdentity: project.policy.workbench.resourceIdentity } : {}),
      templateId: liveTemplateId,
    },
  };
  requirePolicy(aligned);
  const proposed = { ...project, policy: aligned };
  if (workspace) {
    proposed.template = workspace.template;
    proposed.baseText = workspace.baseText;
    proposed.templateLabel = fileName;
    delete proposed.importDetails;
    delete proposed.importSummary;
    proposed.importBaseline = baselineOf(proposed);
  }
  const evalRes = evaluate(proposed);
  const changes = changeSummary(project, proposed);
  panel = {
    type: 'policy-import-review',
    center: true,
    fileName,
    privateData: workspace?.privateData,
    sourceKind,
    hasDifferentTemplate,
    realigned: original !== candidate && JSON.stringify(project.policy.workbench?.layout) !== JSON.stringify(aligned.workbench.layout),
    proposed,
    changes,
    diagnostics: evalRes.diagnostics,
  };
}

async function loadLocal(action, file) {
  if (action === 'measure-restore') {
    // Mirror the native POST body without retaining a second copy of a private database.
    let bytes = byteSize(JSON.stringify({ content: '' }));
    const reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += byteSize(JSON.stringify(value)) - 2;
    }
    panel = { type: 'restore-size', bytes };
    return;
  }
  if (current && ['nodes', 'snapshot'].includes(action)) throw new Error('E_RESTRICTED');
  const acceptsBackup = action === 'backup' || action === 'online-policy';
  if (file.size > (acceptsBackup ? maxBackupBytes : maxInputBytes)) {
    throw new Error(acceptsBackup ? 'E_BACKUP_SIZE' : 'E_IMPORT_SIZE');
  }
  const text = await file.text();
  if (action === 'draft-template') return restoreLocalDraft({ text, label: file.name });
  if (action === 'compare-published') {
    const output = previewState(picture());
    if (output.state !== 'generated' || pendingGeneration?.inFlight) {
      setNotice('当前没有可核对的正式生成结果，请生成后重试。', 'warn');
    } else {
      const normalized = yaml => yaml.trim().replaceAll('\r\n', '\n');
      const matches = normalized(text) === normalized(output.yaml);
      setNotice(matches
        ? '核对通过，所选文件与本次生成的主订阅一致。'
        : '所选文件与本次生成的主订阅不一致。请确认下载的是原始主订阅，等待旧任务结束后重新同步并核对。', matches ? 'good' : 'warn');
    }
    return;
  }
  if (action === 'nodes') {
    const sourceId = offlineSourceId.trim() || file.name;
    if (sourceId.length > 256 || ['__proto__', 'constructor', 'prototype'].includes(sourceId)) throw new Error('E_SOURCE_ID');
    const nodes = await parseNodeFile(text, sourceId);
    const next = await addNodeSource(project, sourceId, nodes);
    if (Object.hasOwn(project.sources, sourceId) && project.sources[sourceId] !== next.sources[sourceId]) {
      const impact = changeSummary({ ...project, sources: next.sources }, next).length;
      if (!confirm(`要替换「${sourceId}」的节点吗？将影响 ${impact} 项编排，替换后无法撤销。`)) return;
    }
    offlineSourceId = '';
    applyResourceUpdate(
      { ...next, importBaseline: { ...manualBase(), sources: next.sources }, nodeImpact: project.snapshot },
      '已载入节点来源 · ' + sourceId,
    );
  }
  if (action === 'snapshot') {
    if (dirty() && project.snapshot.nodes.length && !confirm('替换当前节点输入？')) return;
    const snapshot = readSnapshot(text);
    if (project.policy.profileId !== snapshot.profileId && comparable(project) !== comparable(saved)) {
      throw new Error('E_SNAPSHOT_PROFILE');
    }
    const profileChanged = project.policy.profileId !== snapshot.profileId;
    const nextPolicy = profileChanged ? freshPolicy(snapshot.profileId) : project.policy;
    if (profileChanged) {
      clearNavigationContext();
      groupKey = '';
      nodeKey = '';
      lineKey = '';
    }
    applyResourceUpdate(
      { ...project, policy: nextPolicy, snapshot, sources: {}, nodeImpact: project.snapshot },
      profileChanged ? '已导入脱敏快照（工作区身份已变更，编辑历史已重置）' : '已导入脱敏快照',
      profileChanged ? '导入脱敏快照后的基线' : null,
    );
  }
  if (action === 'template') {
    const raw = readMainTemplate(text);
    if (!current && !project.template && project.policyImported) {
      await verifyTemplate(project.policy, raw);
      panel = null;
      templateText = null;
      focusedRuleId = '';
      const next = { ...project, template: raw, baseText: text, templateLabel: file.name };
      commitEdit({ ...next, importBaseline: baselineOf(next) },
        { title: '载入配套模板', target: file.name }, '已载入配套模板 · 尚未保存', 'warn');
      return;
    }
    await stageTemplateText(text, file.name, null, 'import', raw);
  }
  if (action === 'online-policy') {
    if (!current || !project.template) throw new Error('E_ONLINE_BINDING');
    let parsed;
    try { parsed = parseBackup(text); }
    catch { parsed = parsePolicy(text); }
    if (parsed?.kind === encryptedKind) {
      panel = { type: 'workspace-unlock', center: true, parsed, fileName: file.name };
      return;
    }
    return reviewImport(parsed, file.name);
  }
  if (action === 'policy') {
    if (current) throw new Error('E_RESTRICTED');
    if (dirty() && !confirm('用导入的配置方案替换草稿？')) return;
    const nextPolicy = parsePolicy(text);
    requirePolicy(nextPolicy);
    if (project.template) await verifyTemplate(nextPolicy, project.template);
    if (project.snapshot.kind === 'preview' && project.snapshot.profileId !== nextPolicy.profileId) throw new Error('E_SNAPSHOT_PROFILE');
    const profileChanged = nextPolicy.profileId !== project.policy.profileId;
    const next = { ...project, policy: nextPolicy, policyImported: true, snapshot: { ...project.snapshot, profileId: nextPolicy.profileId } };
    if (profileChanged) {
      clearNavigationContext();
      groupKey = '';
      nodeKey = '';
      lineKey = '';
      applyResourceUpdate(
        { ...next, importBaseline: baselineOf(next) },
        '已导入配置方案（工作区身份已变更，编辑历史已重置）',
        '导入配置方案后的基线',
      );
      return;
    }
    commitEdit({ ...next, importBaseline: baselineOf(next) }, { title: '导入配置方案' }, '已导入配置方案');
  }
  if (action === 'backup') {
    if (current || (dirty() && !confirm('恢复备份会替换当前未保存项目。继续？'))) return;
    const { project: restored, draft } = await restoreProject(text);
    clearNavigationContext();
    groupKey = '';
    nodeKey = '';
    lineKey = '';
    templateStatus = '';
    templateNextStep = '';
    pendingOfflineBackup = null;
    if (draft) {
      panel = null;
      applyResourceUpdate(
        { ...restored, importBaseline: baselineOf(restored) },
        '已恢复未验证草稿（编辑历史已重置）· 尚未保存',
        '恢复未验证草稿后的基线',
        'warn',
      );
      return;
    }
    saved = project = restored;
    templateText = null;
    resetStagedInputs();
    editHistory = createHistory(project, '恢复的离线项目基线');
    panel = null;
    setNotice('已恢复离线项目', 'good');
  }
}

function openPicker(mode, group, parent = null) {
  panel = { type: 'picker', mode, group, parent, query: '', scope: 'all', selected: [] };
}

function renameOrRemoveGroup(name, data) {
  return changePolicy(project, (nextPolicy, settings) => {
    settings.layout = groupLayout(project).filter(group => group.name !== name);
    if (settings.groupRoles) settings.groupRoles = settings.groupRoles.filter(value => value !== name);
    delete nextPolicy.groups[name];
    if (settings.memberships) delete settings.memberships[name];
    const memberships = settings.memberships ??= {};
    for (const parent of data?.groups ?? []) {
      if (parent.name === name || parent.dynamic) continue;
      const spec = Object.hasOwn(memberships, parent.name) ? memberships[parent.name] : null;
      const hasFixed = spec ? Array.isArray(spec.fixed) && spec.fixed.includes(name) : (parent.fixed ?? []).includes(name);
      const hasOrder = Boolean(spec && Array.isArray(spec.order) && spec.order.includes(name));
      if (!hasFixed && !hasOrder) continue;
      const target = spec ?? (memberships[parent.name] = { fixed: [...(parent.fixed ?? [])] });
      if (Array.isArray(target.fixed)) target.fixed = target.fixed.filter(ref => ref !== name);
      if (Array.isArray(target.order)) target.order = target.order.filter(ref => ref !== name);
    }
    if (!Object.keys(memberships).length) delete settings.memberships;
    if (settings.pendingImport?.includes(name)) resolvePending(settings, name);
  });
}

function commitEngineUpdate(res, coalesceKey = '') {
  if (!res.policyChanged) {
    if (res.notice) setNotice(res.notice, 'warn');
    render();
    return;
  }
  const next = changePolicy(project, (_policy, settings) => {
    if (res.nextEngine) settings.engine = res.nextEngine;
    else delete settings.engine;
  });
  const top = coalesceKey ? editHistory.entries.at(-1) : null;
  if (top && top.coalesceKey === coalesceKey) {
    project = next;
    top.after = extractEditState(next);
    if (res.notice) setNotice(res.notice, 'good');
    invalidateGenerated();
    render();
    return;
  }
  commitEdit(next, { title: res.title || '修改命名与检测', target: '命名与检测' }, res.notice || '');
  if (coalesceKey && editHistory.entries.length) {
    editHistory.entries.at(-1).coalesceKey = coalesceKey;
  }
}

/* ==================== Unified Action Dispatcher ==================== */

async function runAction(action, id) {
  if (action === 'toggle-hide-ip') {
    engineStudio.hideIp = !engineStudio.hideIp;
    setNotice(engineStudio.hideIp ? '已开启截图隐私保护：隐藏出口 IP 与外链' : '已显示出口 IP', 'good');
    render();
    return;
  }
  if (action === 'hide-ip-set') {
    engineStudio.hideIp = id === 'yes';
    render();
    return;
  }
  if (action === 'copy-exit-ip') {
    if (id) await copyValue(id, '出口 IP', `已复制出口 IP：${id}`);
    render();
    return;
  }
  if (action === 'copy-output-url') {
    if (online?.generateUrl) await copyValue(online.generateUrl, '主订阅链接',
      '已复制 Sub-Store 输出文件链接（含管理路径，请勿公开分享，启用了 Access 时请改用 Gist 同步）。', true);
    render();
    return;
  }
  if (action === 'engine-secrets-open') {
    if (online && current) {
      const pending = panel = { type: 'api-secrets', loading: true };
      render();
      try {
        const binding = await online.readEngineBinding(current.active);
        if (panel !== pending) return;
        engineStudio.binding = binding;
      } catch {
        if (panel !== pending) return;
        panel = { type: 'api-secrets', loadFailed: true };
        render();
        return;
      }
    }
    panel = createApiSecretsDraft(engineStudio.binding, current?.active);
    render();
    return;
  }
  if (panel?.type === 'api-secrets' && action.startsWith('sec-')) {
    const draft = panel;
    if (draft.saving) return;
    const wasViewing = draft.viewing?.id === id;
    hideApiProvider(draft);
    if (action === 'sec-test') {
      if (!online || !current || draft.saving || draft.testing || draft.editing[id] || draft.cleared[id] ||
          !engineStudio.binding?.configuredApis?.includes(id)) return;
      if (!confirm('使用已保存的密钥，由 Sub-Store 向该服务查询一次公共 IP 1.1.1.1。可能消耗一次额度，不会重测节点。继续吗？')) return;
      draft.testing = id;
      draft.revealed = {};
      draft.results ??= {};
      render();
      try {
        const fresh = await online.readEngineBinding(current.active, undefined, id);
        if (panel !== draft) return;
        engineStudio.binding = fresh;
        draft.results[id] = fresh.testResult ?? 'unavailable';
      } catch {
        draft.results[id] = 'failed';
      } finally {
        draft.testing = '';
      }
      return;
    }
    if (action === 'sec-view') {
      if (!online || !current || wasViewing || draft.saving) return;
      draft.error = '';
      draft.revealed = {};
      const view = draft.viewing = { id };
      render();
      try {
        const fields = await online.viewApiProvider(current.active, id);
        if (panel !== draft || draft.viewing !== view) return;
        view.fields = fields;
        view.timer = setTimeout(() => {
          if (panel === draft && draft.viewing === view) concealApiSecrets();
        }, 30000);
      } catch (error) {
        if (panel !== draft || draft.viewing !== view) return;
        hideApiProvider(draft);
        draft.error = userFailure(error).message;
      }
      return;
    }
    if (action === 'sec-edit' || action === 'sec-clear') {
      draft.revealed = {};
      draft.editing[id] = action === 'sec-edit' && !draft.editing[id];
      delete draft.values[id];
      draft.error = '';
      if (action === 'sec-edit') return;
    }
  }
  if (action === 'sec-clear' && panel?.type === 'api-secrets' && id) {
    panel.cleared[id] = true;
    render();
    return;
  }
  if (action === 'sec-unclear' && panel?.type === 'api-secrets' && id) {
    delete panel.cleared[id];
    panel.error = '';
    render();
    return;
  }
  if (action === 'sec-reveal' && panel?.type === 'api-secrets' && id) {
    panel.revealed[id] = !panel.revealed[id];
    render();
    return;
  }
  if (action === 'sec-copy-template' && panel?.type === 'api-secrets') {
    const jsonText = buildApiSecretsTemplate(panel);
    try {
      await navigator.clipboard.writeText(jsonText);
      setNotice('已复制占位模板，请在 Sub-Store 私有文件中填写密钥', 'good');
    } catch {
      if (panel?.type === 'api-secrets') panel.error = '复制失败，请检查浏览器剪贴板权限。';
    }
    render();
    return;
  }
  if (action === 'settings-tab') {
    const nextTab = ['connection', 'schedule', 'upgrade', 'guide'].includes(id) ? id : 'connection';
    if (opsDraft) hideApiProvider(opsDraft);
    settingsTab = nextTab;
    const draft = ensureOpsDraft(nextTab === 'upgrade' ? 'upgrade' : nextTab === 'guide' ? 'cache' : 'schedule');
    draft.tab = nextTab === 'upgrade' ? 'upgrade' : nextTab === 'guide' ? 'cache' : 'schedule';
    render();
    refreshOpsStatusAsync(draft, nextTab === 'upgrade');
    return;
  }
  if (activeOpsDraft() && action.startsWith('ops-')) {
    const draft = activeOpsDraft();
    if (action === 'ops-tab') {
      hideApiProvider(draft);
      if (panel?.type === 'ops-center') {
        draft.tab = ['schedule', 'bark', 'cache', 'upgrade'].includes(id) ? id : 'schedule';
      } else {
        settingsTab = id === 'upgrade' ? 'upgrade' : (id === 'cache' || id === 'guide') ? 'guide' : 'schedule';
        draft.tab = id;
      }
      draft.error = '';
      render();
      if (id === 'upgrade') refreshOpsStatusAsync(draft, true);
      return;
    }
    if (action === 'ops-upgrade-reload') {
      location.reload();
      return;
    }
    if (action === 'ops-upgrade-check') {
      if (!online || !current || draft.upgradeChecking || draft.upgradeApplying || draft.upgradeRollingBack) return;
      const repo = draft.upgradeRepo.trim();
      if (!repo) {
        draft.upgradeError = '请先输入 GitHub 仓库地址（如 owner/ProxyFlow）。';
        render();
        return;
      }
      saveUpgradePref({ repo, mirror: draft.upgradeMirror });
      draft.upgradeChecking = true;
      draft.upgradeError = '';
      draft.upgradeStage = '正在通过 Sub-Store 后端查询 GitHub 最新 Release…';
      draft.upgradeDone = null;
      render();
      try {
        const res = await online.checkUpgrade(current.active, { repo, mirror: draft.upgradeMirror });
        if (activeOpsDraft() !== draft) return;
        draft.upgradeChecking = false;
        draft.upgradeStage = '';
        if (res?.ok) {
          draft.upgradeResult = res;
          if (res.rollback) draft.rollbackInfo = res.rollback;
        } else {
          draft.upgradeResult = null;
          draft.upgradeError = res?.error || '检查更新失败，请确认仓库地址与网络连接。';
        }
      } catch (err) {
        if (activeOpsDraft() !== draft) return;
        draft.upgradeChecking = false;
        draft.upgradeStage = '';
        draft.upgradeError = userFailure(err).message;
      }
      render();
      return;
    }
    if (action === 'ops-upgrade-apply') {
      if (!online || !current || !draft.upgradeResult?.latestTag || draft.upgradeApplying || draft.upgradeRollingBack) return;
      const targetTag = draft.upgradeResult.latestTag;
      const targetVer = draft.upgradeResult.latestVersion || targetTag;
      const actionLabel = draft.upgradeResult.repair ? '修复为发布版' : '升级至';
      if (!confirm(`确认将当前工作区${actionLabel} v${targetVer}？请先备份整库，暂停同步并等上传结束。`)) return;
      draft.upgradeApplying = true;
      draft.upgradeError = '';
      draft.upgradeStage = '正在启动安全升级…';
      render();
      try {
        const res = await online.applyUpgrade(current.active, {
          repo: draft.upgradeResult.repo || draft.upgradeRepo,
          tag: targetTag,
          mirror: draft.upgradeMirror,
          onStage: msg => {
            if (activeOpsDraft() === draft) { draft.upgradeStage = msg; render(); }
          },
        });
        if (activeOpsDraft() !== draft) return;
        draft.upgradeApplying = false;
        draft.upgradeStage = '';
        draft.upgradeDone = { kind: 'upgraded', version: res.version || targetVer };
        if (res.rollback) draft.rollbackInfo = res.rollback;
      } catch (err) {
        if (activeOpsDraft() !== draft) return;
        draft.upgradeApplying = false;
        draft.upgradeStage = '';
        draft.upgradeError = err?.message || userFailure(err).message;
      }
      render();
      return;
    }
    if (action === 'ops-upgrade-rollback') {
      if (!online || !current || draft.upgradeApplying || draft.upgradeRollingBack) return;
      const verLabel = draft.rollbackInfo?.version || '上一版本';
      if (!confirm(`确认将工作区程序回退至 ${verLabel}？请先备份整库，暂停同步并等上传结束。`)) return;
      draft.upgradeRollingBack = true;
      draft.upgradeError = '';
      draft.upgradeStage = '正在读取旧版本备份…';
      render();
      try {
        const res = await online.rollbackUpgrade(current.active, {
          onStage: msg => {
            if (activeOpsDraft() === draft) { draft.upgradeStage = msg; render(); }
          },
        });
        if (activeOpsDraft() !== draft) return;
        draft.upgradeRollingBack = false;
        draft.upgradeStage = '';
        draft.upgradeDone = { kind: 'rolled-back', version: res.restoredVersion || verLabel };
      } catch (err) {
        if (activeOpsDraft() !== draft) return;
        draft.upgradeRollingBack = false;
        draft.upgradeStage = '';
        draft.upgradeError = err?.message || userFailure(err).message;
      }
      render();
      return;
    }
    if (action === 'ops-copy-cmd') {
      const wbName = online ? decodeURIComponent(location.pathname.split('/').pop() || '') : '';
      const text = buildOpsUpgradeCopyText(id, draft, { workbenchName: wbName });
      try {
        await navigator.clipboard.writeText(text);
        draft.copiedCmd = id;
        setNotice(id === 'link' ? '已复制远程引擎链接。' : '已复制部署/核验命令。', 'good');
      } catch {
        setNotice('请手动选中复制上方命令或链接。', 'warn');
      }
      render();
      return;
    }
    if (action === 'ops-copy-cron') {
      try {
        await navigator.clipboard.writeText(id);
        draft.copiedCron = id;
        setNotice(`已复制定时表达式：${id}`, 'good');
      } catch {
        setNotice(`请手动复制定时表达式：${id}`, 'warn');
      }
      render();
      return;
    }
    if (action === 'ops-bark-mode') {
      draft.barkMode = id;
      draft.error = '';
      draft.feedback = null;
      render();
      return;
    }
    if (action === 'ops-bark-reveal') {
      draft.revealInput = !draft.revealInput;
      render();
      return;
    }
    if (action === 'ops-bark-clear') {
      hideApiProvider(draft);
      draft.clearBark = true;
      draft.barkUrlInput = '';
      draft.error = '';
      draft.feedback = null;
      render();
      return;
    }
    if (action === 'ops-bark-unclear') {
      draft.clearBark = false;
      draft.error = '';
      render();
      return;
    }
    if (action === 'ops-bark-view') {
      if (draft.viewing) {
        hideApiProvider(draft);
        render();
        return;
      }
      if (!online || !current || draft.saving || draft.testing) return;
      draft.error = '';
      const viewState = draft.viewing = { url: '读取中…' };
      render();
      try {
        const url = await online.viewBarkUrl(current.active);
        if (activeOpsDraft() !== draft || draft.viewing !== viewState) return;
        viewState.url = url;
        viewState.timer = setTimeout(() => {
          if (activeOpsDraft() === draft && draft.viewing === viewState) concealApiSecrets();
        }, 30000);
      } catch (error) {
        if (activeOpsDraft() !== draft || draft.viewing !== viewState) return;
        hideApiProvider(draft);
        draft.error = userFailure(error).message;
      }
      render();
      return;
    }
    if (action === 'ops-bark-save' || action === 'ops-bark-test') {
      if (!online || !current || draft.saving || draft.testing) return;
      const runTest = action === 'ops-bark-test';
      const pending = hasBarkPendingChanges(draft, engineStudio.binding);
      const trimmedUrl = draft.barkUrlInput.trim();
      if (trimmedUrl && !isValidBarkUrl(trimmedUrl)) {
        draft.error = 'Bark 推送地址格式无效，请填写完整的 http:// 或 https:// 地址并包含设备 Key。';
        render();
        return;
      }
      draft.error = '';
      draft.feedback = null;
      if (pending) {
        draft.saving = true;
        render();
        try {
          const savedNotify = await online.saveNotifyConfig(current.active, {
            url: trimmedUrl,
            mode: draft.barkMode,
            clearBark: draft.clearBark,
            targetFileName: draft.targetFileName,
          });
          if (activeOpsDraft() !== draft) return;
          engineStudio.binding = savedNotify.binding;
          draft.barkUrlInput = '';
          draft.clearBark = false;
          draft.revealInput = false;
          hideApiProvider(draft);
          draft.saving = false;
          if (!runTest) {
            draft.feedback = {
              ok: true,
              text: savedNotify.notify.barkConfigured
                ? `已加密保存 Bark 通知设置（目标：${savedNotify.notify.barkHost}）。`
                : '已清除 Bark 推送地址。',
            };
            setNotice(draft.feedback.text, 'good');
            render();
            return;
          }
        } catch (error) {
          if (activeOpsDraft() === draft) {
            draft.saving = false;
            draft.error = userFailure(error).message;
            render();
          }
          return;
        }
      }
      if (runTest) {
        draft.testing = true;
        render();
        try {
          const res = await online.testBarkNotify(current.active);
          if (activeOpsDraft() !== draft) return;
          draft.testing = false;
          draft.feedback = res.ok
            ? { ok: true, text: `测试通知已成功发送至 ${res.host || 'Bark'}（HTTP ${res.status}），请在手机查收。` }
            : { ok: false, text: res.error || '发送测试通知失败，请检查 Bark 地址与服务器网络。' };
        } catch (error) {
          if (activeOpsDraft() === draft) {
            draft.testing = false;
            draft.feedback = { ok: false, text: userFailure(error).message };
          }
        }
        render();
        return;
      }
      return;
    }
  }
  if (action === 'sec-save' && panel?.type === 'api-secrets') {
    if (!online || !current || panel.saving) return;
    if (!hasApiSecretsPendingChanges(panel)) {
      panel.error = '请至少填写一个新密钥或标记要移除的来源。';
      render();
      return;
    }
    const draft = panel;
    const submission = collectApiSecretsSubmission(draft);
    hideApiProvider(draft);
    draft.revealed = {};
    panel.saving = true;
    panel.saveStage = '正在准备加密并写入 Sub-Store…';
    panel.backdropHint = '';
    panel.error = '';
    render();
    try {
      const result = await online.saveApiSecrets(current.active, submission, {
        onStage: msg => {
          if (panel === draft && draft.saving) {
            draft.saveStage = msg;
            render();
          }
        },
      });
      engineStudio.binding = result.binding;
      draft.values = {};
      draft.revealed = {};
      draft.saveStage = '';
      if (panel !== draft) return;
      panel = null;
      setNotice(result.autoBound
        ? `已创建并绑定 Sub-Store 私有密钥文件，当前共配置 ${result.configuredApiCount}/15 个官方数据源`
        : `已更新 Sub-Store 私有密钥文件，当前共配置 ${result.configuredApiCount}/15 个官方数据源`, 'good');
    } catch (error) {
      if (panel === draft) {
        panel.saving = false;
        panel.saveStage = '';
        panel.error = userFailure(error).message;
      }
    }
    render();
    return;
  }
  if (action.startsWith('engine-')) {
    const res = applyEngineActionToPolicy(project.policy, engineStudio, action, id);
    if (res.handled) {
      commitEngineUpdate(res);
      return;
    }
  }
  const draft = panel;
  const data = picture();
  const item = data.byKey.get(id);
  const group = data.byKey.get(groupKey);
  switch (action) {
    case 'view-open':
    case 'view': {
      if (view === 'settings' && id !== 'settings' && opsDraft) {
        hideApiProvider(opsDraft);
        opsDraft.revealInput = false;
      }
      view = id;
      if (id !== 'template') focusedRuleId = '';
      if (id === 'settings') {
        if (pairRecovery && pairRecovery.type !== 'updating') settingsTab = 'connection';
        const d = ensureOpsDraft(settingsTab === 'upgrade' ? 'upgrade' : settingsTab === 'guide' ? 'cache' : 'schedule');
        refreshOpsStatusAsync(d, settingsTab === 'upgrade');
      }
      break;
    }
    case 'node-sub': view = 'node'; nodeSub = id; break;
    case 'toggle-notice': {
      if (!item?.id || !item.autoReason || item.reason === 'UPSTREAM_REJECTED') return;
      const restore = item.reason === 'AUTO_EXCLUDED';
      const next = changePolicy(project, (_policy, settings) => {
        const ids = new Set(settings.restored);
        if (restore) ids.add(item.id);
        else ids.delete(item.id);
        if (ids.size) settings.restored = [...ids];
        else delete settings.restored;
      });
      return commitEdit(next, { title: restore ? '恢复自动排除节点' : '重新排除节点', target: named(item) });
    }
    case 'node-role-normal': {
      const targetId = id || item?.id;
      if (!targetId) return;
      const next = changePolicy(project, (_policy, settings) => {
        const nodeRoles = settings.nodeRoles ??= {};
        delete nodeRoles[targetId];
      });
      const label = item ? named(item) : targetId;
      return commitEdit(next, { title: '将节点改回普通用途', target: label }, `已将「${label}」用途改为普通节点，现可在任意策略组中选择（仍可作链式前置）。`);
    }
    case 'toggle-global-allow': {
      const targetId = id || item?.id;
      if (!targetId) return;
      const currentAllowed = new Set(project.policy.workbench?.globalAllow ?? []);
      const allow = !currentAllowed.has(targetId);
      if (allow && (!item?.id || item.reason === 'UPSTREAM_REJECTED' || item.reason === 'AUTO_EXCLUDED')) return;
      const next = changePolicy(project, (_policy, settings) => {
        const ids = new Set(settings.globalAllow ?? []);
        if (allow) ids.add(targetId);
        else ids.delete(targetId);
        if (ids.size) settings.globalAllow = [...ids];
        else delete settings.globalAllow;
      });
      const label = item ? named(item) : targetId;
      const wasExcluded = item?.reason === 'GLOBAL_FILTER';
      return commitEdit(next, {
        title: allow ? (wasExcluded ? '恢复节点并跳过全局筛选' : '跳过全局筛选') : '恢复节点的全局筛选',
        target: label,
      }, allow
        ? `已将「${label}」设为跳过全局筛选。IP 评级仍会保留，可随时撤销。`
        : `「${label}」已重新参与全局筛选。`);
    }
    case 'node-sub-open': view = 'node'; nodeSub = id; break;
    case 'navgroup': groupKey = id; memberQuery = ''; memberTab = 'all'; break;
    case 'navnode': nodeKey = id; break;
    case 'navline': lineKey = id; break;
    case 'member-tab': memberTab = id; break;
    case 'dismiss-notice':
      notice = null;
      lastNoticeKey = null;
      if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
      break;
    case 'theme-set': setThemePreference(id); break;
    case 'theme-cycle': setThemePreference(resolvedThemeMode() === 'dark' ? 'light' : 'dark'); break;
    case 'usage-rules-more': groupRulesExpanded[id] = true; break;
    case 'usage-rules-less': groupRulesExpanded[id] = false; break;
    case 'locate-rule':
      pushNav(data);
      panel = null;
      view = 'template';
      focusedRuleId = id;
      templateRulesOpen = true;
      pendingRuleScroll = true;
      break;
    case 'view-template-rules':
      pushNav(data);
      panel = null;
      view = 'template';
      focusedRuleId = '';
      templateRulesOpen = true;
      break;
    case 'open-line': {
      const targetLine = data.lines.find(l => l.key === id || l.id === id);
      if (!targetLine) break;
      pushNav(data);
      panel = null;
      focusedRuleId = '';
      view = 'node';
      nodeSub = 'lines';
      lineKey = targetLine.key;
      break;
    }
    case 'nav-back': {
      const prev = navHistory.pop();
      if (!prev) break;
      panel = null;
      view = prev.view;
      nodeSub = prev.nodeSub;
      if (prev.groupKey && data.byKey.has(prev.groupKey)) groupKey = prev.groupKey;
      if (prev.nodeKey && data.byKey.has(prev.nodeKey)) nodeKey = prev.nodeKey;
      if (prev.lineKey && data.lines.some(l => l.key === prev.lineKey)) lineKey = prev.lineKey;
      groupUsageOpen = { ...groupUsageOpen, ...prev.groupUsageOpen };
      groupRulesExpanded = { ...groupRulesExpanded, ...prev.groupRulesExpanded };
      if (prev.view === 'template') {
        const restoredRuleId = prev.templateBaseText === project.baseText
          ? resolveTemplateRuleSnapshot(project.template, prev.focusedRule)
          : '';
        focusedRuleId = restoredRuleId;
        templateRulesOpen = Boolean(prev.templateRulesOpen || restoredRuleId);
        if (restoredRuleId) pendingRuleScroll = true;
        else pendingRestoreScroll = prev.scrollTop ?? 0;
      } else {
        focusedRuleId = '';
        pendingRestoreScroll = prev.scrollTop ?? 0;
      }
      break;
    }
    case 'line-assign': {
      const targetLine = data.lines.find(l => l.key === id || l.id === id);
      if (!targetLine || (!targetLine.active && !isAssignablePausedLine(targetLine)) || targetLine.legacy) break;
      panel = {
        type: 'line-assign',
        center: true,
        lineId: targetLine.id,
        query: '',
        chosen: declaredLineGroupNames(project, targetLine.id),
        error: '',
      };
      break;
    }
    case 'unassign-paused-line': {
      if (!group || group.dynamic || !id) break;
      const targetLine = data.lines.find(l => l.id === id);
      if (!targetLine) break;
      return commitEdit(adjustMember(project, group, targetLine, 'restore'),
        { title: '移除暂未生效线路', target: group.name, detail: named(targetLine) },
        `已从「${group.name}」移出线路「${named(targetLine)}」（线路本身仍保留）。`);
    }
    case 'line-assign-apply': {
      if (draft?.type !== 'line-assign' || draft.error) break;
      const plan = planLineGroupAssignment(project, data, draft.lineId, [...(draft.chosen ?? [])]);
      if (!plan.ok) {
        draft.error = plan.error;
        break;
      }
      if (!plan.changed) break;
      panel = null;
      const summaryText = plan.totalSelected
        ? `已更新「${named(plan.line)}」分配 · 共 ${plan.totalSelected} 个策略组`
        : `已取消「${named(plan.line)}」全部分配，链式线路已保留`;
      const detailParts = [
        plan.addedGroups.length ? '+' + plan.addedGroups.join('、') : '',
        plan.removedGroups.length ? '-' + plan.removedGroups.join('、') : '',
      ].filter(Boolean).join(' ');
      return commitEdit(plan.next, { title: '调整链式线路分配', target: named(plan.line), detail: detailParts }, summaryText);
    }
    case 'open':
      if (!canOpen(item)) break;
      pushNav(data);
      panel = null;
      focusedRuleId = '';
      if (item.kind === 'group') { view = 'group'; groupKey = id; memberQuery = ''; memberTab = 'all'; }
      else if (item.kind === 'line') { view = 'node'; nodeSub = 'lines'; lineKey = item.key; }
      else { view = 'node'; nodeSub = 'list'; nodeKey = item.nodeId ?? id; nodeSource = ''; showFiltered = true; }
      break;
    case 'open-stale':
      panel = null;
      view = 'issues';
      staleOpen = true;
      break;
    case 'resolve-role-conflict': {
      const sep = id.indexOf('\x1f');
      if (sep < 0) break;
      const gName = id.slice(0, sep);
      const memberName = id.slice(sep + 1);
      const owner = data.byKey.get('group:' + gName);
      if (!owner) break;
      const targetMember = data.activeByName.get(memberName) ?? { kind: 'group', name: memberName };
      const proposed = adjustMember(project, owner, targetMember, 'restore');
      panel = {
        type: 'confirm',
        center: true,
        parent: draft,
        title: `从「${gName}」移出前置专用引用`,
        subject: { kind: 'group', name: gName },
        text: `将从普通策略组「${gName}」的固定成员中移出「${memberName}」。不会删除「${memberName}」本身，也不会影响链式线路的前置绑定（支持撤销）。`,
        proposed,
        run: () => commitEdit(proposed, { title: '移出前置专用引用', target: gName, detail: memberName }, `已从「${gName}」移出「${memberName}」`),
      };
      break;
    }
    case 'prune-line': {
      const lineObj = data.lines.find(l => l.id === id);
      const lineTitle = lineObj?.name ?? id;
      const proposed = { ...project, policy: pruneLine(project.policy, id) };
      panel = {
        type: 'confirm',
        center: true,
        parent: draft,
        title: `删除失效链式线路「${lineTitle}」`,
        subject: { kind: 'line', name: lineTitle },
        text: '将删除此线路及相关的策略组和前置引用。其他线路和节点设置不变。此操作可以撤销。',
        proposed,
        run: () => commitEdit(proposed, { title: '删除失效链式线路', target: lineTitle }, `已删除失效线路「${lineTitle}」`),
      };
      break;
    }
    case 'prune-ref': {
      const info = describePruneReference(project.policy, id);
      const label = project.policy.workbench?.names?.[id] ?? `旧身份 ${id.slice(0, 12)}…`;
      const proposed = { ...project, policy: pruneMissingReference(project.policy, id) };
      const summaryParts = [];
      if (info.lines.length) summaryParts.push(`依赖此身份的线路 ${info.lines.length} 条（${info.lines.map(l => l.name).join('、')}）`);
      if (info.groups.length) summaryParts.push(`策略组引用 ${info.groups.length} 个（${info.groups.join('、')}）`);
      if (info.hasRole) summaryParts.push('节点用途设置');
      if (info.hasOverride) summaryParts.push('单独前置设置');
      if (info.hasUnbound) summaryParts.push('待重新选定前置记录');
      if (info.hasName) summaryParts.push('自定义名称');
      panel = {
        type: 'confirm',
        center: true,
        parent: draft,
        title: `清理失效身份「${label}」`,
        subject: { kind: 'node', name: label },
        text: `将仅清理该未出现身份关联的${summaryParts.join('、') || '历史引用'}，不影响其他线路或仍生效的节点（支持撤销）。`,
        proposed,
        run: () => commitEdit(proposed, { title: '清理失效节点引用', target: label }, `已清理失效身份「${label}」的关联设置`),
      };
      break;
    }
    case 'browse-source': view = 'node'; nodeSub = 'list'; nodeSource = id; nodeQuery = ''; panel = null; break;
    case 'clear-source': nodeSource = ''; break;
    case 'close': close(); return;
    case 'staged-open-review': {
      panel = { type: 'staged-review', center: true, actionLabel: '继续操作', afterAction: null };
      break;
    }
    case 'staged-jump': {
      const target = stagedEntries(data).find(e => e.id === id) ?? stagedEntries(data)[0];
      if (target) jumpToStaged(target);
      break;
    }
    case 'staged-apply-one': {
      const target = stagedEntries(data).find(e => e.id === id);
      if (target && applySingleStaged(target)) {
        setNotice(`已应用「${target.label.replace(/待应用$/, '')}」。`, 'good');
      }
      break;
    }
    case 'staged-discard-one': {
      const target = stagedEntries(data).find(e => e.id === id);
      if (target) {
        discardSingleStaged(target);
        setNotice(`已放弃「${target.label}」。`, 'good');
        if (panel?.type === 'staged-review' && !stagedEntries().length) panel = null;
      }
      break;
    }
    case 'staged-resolve-apply': {
      const after = draft?.afterAction;
      const items = stagedEntries(data);
      if (!items.every(e => e.valid)) break;
      for (const entry of items) applySingleStaged(entry);
      panel = null;
      if (after === 'save') { await save(); return; }
      if (after === 'save-and-refresh') { await saveAndRefreshFromEngine(); return; }
      setNotice('已应用全部暂存修改。', 'good');
      break;
    }
    case 'staged-resolve-discard': {
      const after = draft?.afterAction;
      for (const entry of stagedEntries(data)) discardSingleStaged(entry);
      panel = null;
      if (after === 'save') { await save(); return; }
      if (after === 'save-and-refresh') { await saveAndRefreshFromEngine(); return; }
      setNotice('已放弃全部暂存修改。', 'good');
      break;
    }
    case 'changes': panel = { type: 'changes' }; break;
    case 'save': openPairSave(); break;
    case 'backup-confirm':
      if (!online && pendingOfflineBackup === project && !busy && !matrix) {
        saved = project = baselineOf(project);
        pendingOfflineBackup = null;
        setNotice('已确认本次备份。后续修改需要重新下载。', 'good');
      }
      break;
    case 'save-direct': await save(); break;
    case 'history-open':
      historyRollbackTarget = null;
      panel = { type: 'history', center: true };
      break;
    case 'history-pick':
      if (guardStaged('回退历史')) return;
      historyRollbackTarget = Number(id);
      break;
    case 'history-pick-cancel': historyRollbackTarget = null; break;
    case 'history-restore-confirm': {
      if (busy || pairRecovery || guardStaged('回退历史')) return;
      const targetIndex = Number(id);
      const res = restoreToStep(editHistory, project, targetIndex);
      if (res) {
        const baseChanged = res.project.baseText !== project.baseText;
        project = res.project;
        templateText = null;
        if (baseChanged) focusedRuleId = '';
        invalidateGenerated();
        pairDownloadIssued = false;
        pairDownloadConfirmed = false;
        resetStagedInputs();
        scheduleAutoLocalDraft();
        panel = null;
        setNotice(`已回到「${res.label}」（撤销后续 ${res.revertedCount} 条编辑），并按当前节点重算。`, 'good');
      }
      break;
    }
    case 'undo': {
      if (busy || pairRecovery || guardStaged('撤销修改')) return;
      const res = undoLast(editHistory, project);
      if (res) {
        const baseChanged = res.project.baseText !== project.baseText;
        project = res.project;
        templateText = null;
        if (baseChanged) focusedRuleId = '';
        invalidateGenerated();
        pairDownloadIssued = false;
        pairDownloadConfirmed = false;
        resetStagedInputs();
        scheduleAutoLocalDraft();
        setNotice(`已撤销：${res.entry.title}`, 'good');
      }
      break;
    }

    /* --- Inline Group Properties --- */
    case 'inline-group-hidden': {
      if (!group) break;
      const hidden = id === 'yes';
      if (Boolean(group.hidden) === hidden) break;
      return commitEdit(updateGroup(project, group.name, { name: group.name, type: group.type, role: group.role, hidden }),
        { title: '修改客户端显示', target: group.name, detail: hidden ? '隐藏' : '显示' });
    }
    case 'g-filter-toggle': {
      groupFilterOpen[id] = !groupFilterOpen[id];
      if (groupFilterOpen[id]) {
        const gObj = data.byKey.get('group:' + id);
        ensureFilterDraft('group:' + id, gObj);
      }
      break;
    }

    /* --- Unified Inline Filter Actions --- */
    case 'f-quality-preset': {
      const fd = ensureFilterDraft('global');
      applyQualityPresetToDraft(fd, id);
      break;
    }
    case 'quick-exempt-source': {
      const src = String(id || '').trim();
      if (!src) break;
      const prevRaw = String(project.policy.workbench?.engine?.iplens?.exemptSources || '');
      const list = prevRaw.split(/[,，\n|]+/).map(s => s.trim()).filter(Boolean);
      if (list.includes(src)) break;
      const joined = [...list, src].join(',');
      if (joined.length > 512) {
        setNotice('免测保护来源列表已超过 512 字符上限，请前往「命名与检测」精简后再添加。', 'warn');
        break;
      }
      const next = changePolicy(project, (_policy, settings) => {
        settings.engine = {
          ...(settings.engine && typeof settings.engine === 'object' ? settings.engine : {}),
          iplens: {
            ...(settings.engine?.iplens && typeof settings.engine.iplens === 'object' ? settings.engine.iplens : {}),
            exemptSources: joined,
          },
        };
      });
      return commitEdit(next, {
        title: '将订阅来源加入免测保护',
        target: src,
      }, `已将「${src}」设为免测。保存方案后，下次检测会跳过该来源。全局筛选和用途限制仍然生效。`);
    }
    case 'quick-unexempt-source': {
      const src = String(id || '').trim();
      if (!src) break;
      const prevRaw = String(project.policy.workbench?.engine?.iplens?.exemptSources || '');
      const list = prevRaw.split(/[,，\n|]+/).map(s => s.trim()).filter(Boolean).filter(s => s !== src);
      const next = changePolicy(project, (_policy, settings) => {
        if (!settings.engine?.iplens) return;
        const nextIp = { ...settings.engine.iplens };
        if (list.length) nextIp.exemptSources = list.join(',');
        else delete nextIp.exemptSources;
        settings.engine = { ...settings.engine, iplens: nextIp };
      });
      return commitEdit(next, {
        title: '移出免测保护来源',
        target: src,
      }, `已将「${src}」移出免测保护来源（保存方案后生效），可随时撤销。`);
    }
    case 'browse-excluded-source': {
      view = 'node';
      nodeSub = 'list';
      nodeSource = id;
      showFiltered = true;
      nodeKey = '';
      break;
    }
    case 'f-source-toggle': {
      const idx = id.lastIndexOf(':');
      const scope = id.slice(0, idx);
      const sourceId = id.slice(idx + 1);
      const fd = ensureFilterDraft(scope);
      fd.sources = fd.sources.includes(sourceId) ? fd.sources.filter(v => v !== sourceId) : [...fd.sources, sourceId];
      break;
    }
    case 'f-chip-add': {
      const idx = id.lastIndexOf(':');
      const scope = id.slice(0, idx);
      const key = id.slice(idx + 1);
      const fd = ensureFilterDraft(scope);
      const val = fd.pendingInputs?.[key] ?? '';
      if (!val.length) break;
      if (fd[key].length >= 50) break;
      fd[key] = [...fd[key], val];
      fd.pendingInputs[key] = '';
      fd.lastRemoved = null;
      break;
    }
    case 'f-chip-del': {
      const parts = id.split(':');
      const idx = Number(parts.pop());
      const key = parts.pop();
      const scope = parts.join(':');
      const fd = ensureFilterDraft(scope);
      const [removed] = fd[key].splice(idx, 1);
      if (removed !== undefined) fd.lastRemoved = { key, index: idx, value: removed };
      break;
    }
    case 'f-chip-undo': {
      const fd = ensureFilterDraft(id);
      if (fd.lastRemoved) {
        const { key, index, value } = fd.lastRemoved;
        fd[key].splice(Math.min(index, fd[key].length), 0, value);
        fd.lastRemoved = null;
      }
      break;
    }
    case 'f-quick-add': {
      const parts = id.split(':');
      const op = parts.pop();
      const field = parts.pop();
      const path = parts.pop();
      const scope = parts.join(':');
      const fd = ensureFilterDraft(scope);
      const groupNode = conditionAt(activeConditionTree(fd), path);
      const newIdx = groupNode.items.length;
      groupNode.items.push({ field, op, values: [] });
      const newPath = path === 'root' ? String(newIdx) : `${path}.${newIdx}`;
      const isChoiceField = !['name', 'riskScore', 'multiplier'].includes(field);
      fd.comboOpen = isChoiceField ? `${scope}:${newPath}` : '';
      pendingFocusField = `f-tentry:${scope}:${newPath}`;
      break;
    }
    case 'f-combo-toggle': {
      const idx = id.lastIndexOf(':');
      const scope = id.slice(0, idx);
      const fd = ensureFilterDraft(scope);
      fd.comboOpen = fd.comboOpen === id ? '' : id;
      if (fd.comboOpen) pendingFocusField = `f-tentry:${id}`;
      break;
    }
    case 'f-tval-quick': {
      const parts = id.split(':');
      const val = parts.pop();
      const path = parts.pop();
      const scope = parts.join(':');
      const fd = ensureFilterDraft(scope);
      const leaf = conditionAt(activeConditionTree(fd), path);
      if (leaf.values.includes(val)) leaf.values = leaf.values.filter(v => v !== val);
      else if (leaf.values.length < 50) leaf.values.push(val);
      fd.lastRemoved = null;
      break;
    }
    case 'f-tval-undo': {
      const fd = ensureFilterDraft(id);
      if (fd.lastRemoved?.path !== undefined) {
        const leaf = conditionAt(activeConditionTree(fd), fd.lastRemoved.path);
        if (leaf && Array.isArray(leaf.values) && !leaf.values.includes(fd.lastRemoved.value)) {
          leaf.values.splice(Math.min(fd.lastRemoved.index, leaf.values.length), 0, fd.lastRemoved.value);
        }
        fd.lastRemoved = null;
      }
      break;
    }
    case 'f-attribute': {
      const fd = ensureFilterDraft(id);
      const rootNode = activeConditionTree(fd);
      const newIdx = rootNode.items.length;
      rootNode.items.push({ field: 'regionCode', op: 'equals', values: [] });
      fd.comboOpen = `${id}:${newIdx}`;
      pendingFocusField = `f-tentry:${id}:${newIdx}`;
      break;
    }
    case 'f-adv-toggle': {
      const fd = ensureFilterDraft(id);
      toggleAdvancedFilter(fd);
      break;
    }
    case 'f-cond-add': {
      const idx = id.lastIndexOf(':');
      const scope = id.slice(0, idx);
      const path = id.slice(idx + 1);
      const fd = ensureFilterDraft(scope);
      const groupNode = conditionAt(activeConditionTree(fd), path);
      const newIdx = groupNode.items.length;
      groupNode.items.push({ field: 'name', op: 'contains', values: [] });
      const newPath = path === 'root' ? String(newIdx) : `${path}.${newIdx}`;
      pendingFocusField = `f-tentry:${scope}:${newPath}`;
      break;
    }
    case 'f-cond-group': {
      const idx = id.lastIndexOf(':');
      const scope = id.slice(0, idx);
      const path = id.slice(idx + 1);
      const fd = ensureFilterDraft(scope);
      const groupNode = conditionAt(activeConditionTree(fd), path);
      const newIdx = groupNode.items.length;
      groupNode.items.push({ op: 'or', items: [{ field: 'name', op: 'contains', values: [] }] });
      const newPath = path === 'root' ? `${newIdx}.0` : `${path}.${newIdx}.0`;
      pendingFocusField = `f-tentry:${scope}:${newPath}`;
      break;
    }
    case 'f-cond-remove': {
      const idx = id.lastIndexOf(':');
      const scope = id.slice(0, idx);
      const path = id.slice(idx + 1);
      const fd = ensureFilterDraft(scope);
      const parts = path.split('.');
      const removeIdx = Number(parts.pop());
      conditionAt(activeConditionTree(fd), parts.join('.') || 'root').items.splice(removeIdx, 1);
      fd.comboOpen = '';
      fd.treeInputs = {};
      fd.lastRemoved = null;
      break;
    }
    case 'f-tval-add': {
      const idx = id.lastIndexOf(':');
      const scope = id.slice(0, idx);
      const path = id.slice(idx + 1);
      const fd = ensureFilterDraft(scope);
      const val = fd.treeInputs?.[path] ?? '';
      if (!val.length) break;
      const leaf = conditionAt(activeConditionTree(fd), path);
      if (leaf.values.length >= 50) break;
      if (!leaf.values.includes(val)) leaf.values.push(val);
      fd.treeInputs[path] = '';
      fd.lastRemoved = null;
      pendingFocusField = `f-tentry:${scope}:${path}`;
      break;
    }
    case 'f-tval-del': {
      const parts = id.split(':');
      const valIdx = Number(parts.pop());
      const path = parts.pop();
      const scope = parts.join(':');
      const fd = ensureFilterDraft(scope);
      const leaf = conditionAt(activeConditionTree(fd), path);
      const [removed] = leaf.values.splice(valIdx, 1);
      if (removed !== undefined) fd.lastRemoved = { path, index: valIdx, value: removed };
      break;
    }
    case 'f-cancel': {
      delete filterDrafts[id];
      if (id.startsWith('group:')) delete groupAutoEnabledDraft[id.slice(6)];
      setNotice('已放弃未应用的筛选修改', 'good');
      break;
    }
    case 'f-disable': {
      delete filterDrafts[id];
      if (id.startsWith('group:')) delete groupAutoEnabledDraft[id.slice(6)];
      const existing = scopeExistingRule(id);
      if (!existing) break;
      return commitEdit(filteredProject(id, null), {
        title: id === 'global' ? '停用全局筛选' : '停用自动添加',
        target: id === 'global' ? '全局筛选' : id.slice(6),
      });
    }
    case 'f-replace':
    case 'f-apply': {
      const groupName = id.startsWith('group:') ? id.slice(6) : null;
      if (groupName && groupAutoEnabledDraft[groupName] === false) {
        delete filterDrafts[id];
        delete groupAutoEnabledDraft[groupName];
        if (!scopeExistingRule(id)) break;
        return commitEdit(filteredProject(id, null), { title: '关闭自动添加', target: groupName });
      }
      const fd = ensureFilterDraft(id);
      const rule = filterTree(fd);
      if (hasIncompleteTree(rule)) throw new Error('E_FILTER_CONDITION');
      conditionPredicate(rule);
      delete filterDrafts[id];
      if (groupName) delete groupAutoEnabledDraft[groupName];
      const existing = scopeExistingRule(id);
      if (JSON.stringify(rule) === JSON.stringify(existing)) break;
      const next = filteredProject(id, rule);
      if (action === 'f-replace' && pendingFilterReplacement(data.byKey.get(id))) resolvePending(next.policy.workbench, groupName);
      return commitEdit(next, {
        title: id === 'global' ? '修改全局筛选' : '修改自动添加筛选',
        target: id === 'global' ? '全局筛选' : groupName,
      });
    }

    /* --- Member Inline Actions --- */
    case 'member-move': {
      if (!group || group.dynamic) break;
      const [indexStr, deltaStr] = id.split(':');
      const index = Number(indexStr);
      const target = index + Number(deltaStr);
      if (target < 0 || target >= group.members.length) break;
      const reordered = [...group.members];
      const movedName = reordered[index];
      [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
      const wasAuto = Boolean(group.membership?.autoOrder) || !(Array.isArray(group.membership?.order) && group.membership.order.some(ref => !(group.fixed ?? []).includes(ref)));
      const next = changePolicy(project, (_policy, settings) => {
        const spec = membership(settings, group.name);
        const order = reordered.map(name => data.activeByName.get(name)?.id ?? name);
        spec.order = [...order, ...(spec.order ?? []).filter(value => !order.includes(value))];
        delete spec.autoOrder;
        delete spec.pinned;
      });
      return commitEdit(next, { title: '调整成员顺序', target: group.name, detail: movedName },
        wasAuto ? '已切换为「自定义」排序，可自由微调全部成员顺序。' : undefined);
    }
    case 'pin-top':
    case 'unpin-top': {
      if (!group || group.dynamic || !id) break;
      const resource = data.byKey.get(id);
      const label = resource ? named(resource) : id;
      const pin = action === 'pin-top';
      const next = changePolicy(project, (_policy, settings) => {
        const spec = membership(settings, group.name);
        const list = Array.isArray(spec.pinned) ? spec.pinned.filter(item => item !== id) : [];
        if (pin) list.push(id);
        if (list.length) spec.pinned = list;
        else delete spec.pinned;
      });
      const autoLabel = { alpha: '首字母 / 拼音', name: '首字母 / 拼音', grade: 'IP 质量优先', source: '按来源分组' }[group.membership?.autoOrder] ?? '原始顺序';
      return commitEdit(next, { title: pin ? '置顶节点' : '取消置顶', target: group.name, detail: label },
        pin ? `已置顶「${label}」；其余与新增节点将继续按「${autoLabel}」自动排列。` : `已取消置顶「${label}」，已按当前排序规则自动归位。`);
    }
    case 'pin-top-move': {
      if (!group || group.dynamic) break;
      const [indexStr, deltaStr] = id.split(':');
      const index = Number(indexStr);
      const target = index + Number(deltaStr);
      const pinnedOrder = Array.isArray(group.membership?.pinned) ? group.membership.pinned : [];
      const pinnedSet = new Set(pinnedOrder);
      const activePinnedIds = group.members
        .map(name => data.activeByName.get(name)?.id)
        .filter(rid => rid && pinnedSet.has(rid));
      if (target < 0 || target >= activePinnedIds.length) break;
      const reordered = [...activePinnedIds];
      const movedId = reordered[index];
      [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
      const label = data.byKey.get(movedId) ? named(data.byKey.get(movedId)) : movedId;
      const next = changePolicy(project, (_policy, settings) => {
        const spec = membership(settings, group.name);
        spec.pinned = [...reordered, ...(spec.pinned ?? []).filter(value => !reordered.includes(value))];
      });
      return commitEdit(next, { title: '调整置顶顺序', target: group.name, detail: label });
    }
    case 'member-move-fixed': {
      if (!group || group.dynamic) break;
      const [indexStr, deltaStr] = id.split(':');
      const index = Number(indexStr);
      const target = index + Number(deltaStr);
      const isFixedMember = name => {
        const res = data.activeByName.get(name);
        return res?.kind === 'group' || res?.kind === 'builtin';
      };
      const fixedNames = group.members.filter(isFixedMember);
      if (target < 0 || target >= fixedNames.length) break;
      const reorderedFixed = [...fixedNames];
      const movedName = reorderedFixed[index];
      [reorderedFixed[index], reorderedFixed[target]] = [reorderedFixed[target], reorderedFixed[index]];
      const next = changePolicy(project, (_policy, settings) => {
        const spec = membership(settings, group.name);
        spec.fixed = [...reorderedFixed, ...(spec.fixed ?? []).filter(value => !reorderedFixed.includes(value))];
        delete spec.order;
      });
      return commitEdit(next, { title: '调整策略组引用顺序', target: group.name, detail: movedName });
    }
    case 'pin-member':
    case 'unpin-member': {
      if (!group || group.dynamic) break;
      const resource = data.activeByName.get(id);
      if (!resource?.id || memberIdentityLimit(resource)) break;
      const pin = action === 'pin-member';
      return commitEdit(adjustMember(project, group, resource, pin ? 'add' : 'restore'),
        { title: pin ? '固定在此组' : '取消固定在此组', target: group.name, detail: id });
    }
    case 'clean-missing-refs': {
      const targetGroup = data.groups.find(g => g.name === id) ?? group;
      if (!targetGroup || targetGroup.dynamic) break;
      const missingNames = targetGroup.members.filter(name => !data.activeByName.get(name) && (targetGroup.fixed ?? []).includes(name));
      if (!missingNames.length) break;
      const next = changePolicy(project, (_policy, settings) => {
        const spec = membership(settings, targetGroup.name);
        const drop = new Set(missingNames);
        const baseFixed = spec.fixed ?? targetGroup.fixed ?? [];
        spec.fixed = baseFixed.filter(ref => !drop.has(ref));
        if (Array.isArray(spec.order)) spec.order = spec.order.filter(ref => !drop.has(ref));
      });
      return commitEdit(next, { title: '清理失效引用', target: targetGroup.name, detail: missingNames.join('、') },
        `已从「${targetGroup.name}」清理 ${missingNames.length} 项失效引用（${missingNames.join('、')}）。`);
    }
    case 'removemember': {
      if (!group || group.dynamic) break;
      const resource = data.activeByName.get(id) ?? { name: id };
      if (memberIdentityLimit(resource)) break;
      const isAuto = Boolean(resource.id && group.automatic.includes(resource.id));
      return commitEdit(adjustMember(project, group, resource, isAuto ? 'remove' : 'restore'),
        { title: isAuto ? '排除成员' : '移除成员', target: group.name, detail: id });
    }
    case 'unexclude':
      if (!group) break;
      return commitEdit(adjustMember(project, group, { id }, 'restore'),
        { title: '取消人工排除', target: group.name, detail: named(data.byKey.get(id)) || id });

    /* --- Template & Import Actions --- */
    case 'template-reload': await reloadOnlineTemplate(); break;
    case 'template-reset-text': templateText = null; templateStatus = '已还原为当前已应用的正文'; break;
    case 'template-check': {
      const candidate = currentTemplateText();
      if (!candidate.trim()) {
        templateStatus = '模板内容为空。请粘贴 YAML 后再预览。';
        break;
      }
      await stageTemplateText(candidate, project.templateLabel ?? fileLabel(remote?.templateFile) ?? '工作区模板', null, 'edit');
      break;
    }
    case 'template-members':
      await updateReview(draft, { ...draft.options, members: id });
      break;
    case 'template-apply': await applyTemplate(draft); break;
    case 'template-export-text': {
      const candidate = currentTemplateText();
      if (!candidate) {
        templateStatus = '模板内容为空，未导出文件。';
        break;
      }
      download('proxyflow-template-candidate.yaml', candidate, 'application/yaml');
      templateStatus = '已开始下载编辑中的 YAML，请在浏览器中确认文件已保存。';
      break;
    }
    case 'import-report': panel = { type: 'import-report', parent: draft }; break;
    case 'import-references': {
      const detail = project.importDetails.find(d => d.group === (item.base ?? item.name));
      panel = { type: 'import-references', detail, group: item.name, refs: detail.missing };
      break;
    }
    case 'import-bind': {
      const owner = data.byKey.get('group:' + draft.group);
      const matches = new Map(draft.refs.map(ref => [ref.name, resolveImportReference(ref, data.nodes)]).filter(([, node]) => node));
      const detail = {
        ...draft.detail,
        missing: draft.refs.filter(ref => !matches.has(ref.name)),
        importOrder: draft.detail.importOrder.map(ref => typeof ref === 'string' ? ref : matches.get(ref.name)?.id ?? ref),
      };
      const changed = [...matches.values()].reduce((next, resource) => adjustMember(next, owner, resource, 'add'), project);
      const next = changePolicy(changed, (_policy, settings) => {
        const spec = membership(settings, owner.name);
        const imported = draft.detail.importOrder.filter(ref => typeof ref === 'string');
        const order = (JSON.stringify(imported) === JSON.stringify(spec.order ?? []) ? detail.importOrder :
          [...(spec.order ?? []), ...[...matches.values()].map(node => node.id)]).filter(ref => typeof ref === 'string');
        spec.order = [...new Set(order)];
        if (!detail.missing.length && !detail.reason) resolvePending(settings, owner.name);
      });
      panel = null;
      return commitEdit({ ...next, importDetails: project.importDetails.map(row => row === draft.detail ? detail : row) },
        { title: '绑定原成员节点', target: owner.name });
    }
    case 'import-keep-empty': {
      if (item.members.length || item.membership?.rule || !project.policy.workbench.pendingImport?.includes(item.name)) return;
      return commitEdit(changePolicy(project, (_policy, settings) => resolvePending(settings, item.name)),
        { title: '暂留空组（自动兜底）', target: item.name });
    }
    case 'import-reject': {
      if (item.members.length || item.membership?.rule || !project.policy.workbench.pendingImport?.includes(item.name)) return;
      if (builtinMemberRestriction(item, 'REJECT')) return;
      const next = adjustMember(project, item, { name: 'REJECT' }, 'add');
      resolvePending(next.policy.workbench, item.name);
      return commitEdit(next, { title: '明确使用拒绝', target: item.name });
    }
    case 'import-resolve':
      if ((!item.members.length && !item.membership?.rule) || !project.policy.workbench.pendingImport?.includes(item.name)) return;
      return commitEdit(changePolicy(project, (_policy, settings) => resolvePending(settings, item.name)),
        { title: '确认成员设置', target: item.name });

    /* --- Rebind & Migration --- */
    case 'rebind': panel = { type: 'rebind', id, target: '', parent: draft }; break;
    case 'rebind-apply': {
      const nextPolicy = rebind(project.policy, effectiveSnapshot(project), draft.id, draft.target);
      const next = { ...project, policy: nextPolicy };
      if (newErrorDiagnostics(data, evaluate(next)).length) throw new Error('E_REBIND_CONFLICT');
      panel = draft.parent;
      return commitEdit(next, { title: '重新绑定节点身份', detail: named(data.byKey.get(draft.target)) });
    }
    case 'migrate-resources':
      panel = { type: 'migration', parent: draft, ...previewConnectionMigration(project.policy, project.snapshot) };
      break;
    case 'migrate-apply': {
      const next = { ...project, policy: draft.policy };
      if (!draft.policy || draft.conflicts?.length || newErrorDiagnostics(data, evaluate(next)).length) {
        throw new Error('E_MIGRATION_BLOCKED');
      }
      panel = draft.parent;
      return commitEdit(next, { title: '迁移连接身份' }, '已应用迁移，待保存方案', 'warn');
    }

    /* --- Sources --- */
    case 'export-snapshot':
      if (project.snapshot?.kind === 'preview') download('proxyflow-nodes.json', stringify(stripSnapshotExitIps(project.snapshot)));
      break;
    case 'source-remove':
      panel = {
        type: 'confirm',
        center: true,
        parent: draft,
        title: '移除节点来源',
        subject: { kind: 'source', name: id },
        text: '移除该来源后按其他资源重新计算。已有保护仍需满足；节点来源变更不进入编辑历史，无法通过撤销恢复。',
        run: async () => {
          const sources = { ...project.sources };
          delete sources[id];
          const nodes = await withNativePaths(project.snapshot.nodes.filter(node => node.sourceId !== id));
          applyResourceUpdate({
            ...project,
            sources,
            snapshot: { ...project.snapshot, capturedAt: new Date().toISOString(), nodes },
            nodeImpact: project.snapshot,
            ...(project.importBaseline ? { importBaseline: { ...manualBase(), sources } } : {}),
          }, '已移除来源 · ' + id);
        },
      };
      break;
    case 'source-role': {
      const curRole = project.policy.workbench?.sourceRoles?.[id] ?? 'normal';
      panel = { type: 'source-role', id, parent: draft, role: curRole, initialRole: curRole };
      break;
    }
    case 'source-apply':
      panel = draft.parent;
      return commitEdit(changePolicy(project, (_policy, settings) => {
        (settings.sourceRoles ??= {})[draft.id] = draft.role;
      }), { title: '修改来源默认用途', target: draft.id, detail: roles[draft.role] });

    /* --- Group Create / Edit / Sort --- */
    case 'newgroup': panel = { type: 'group', name: '', kind: 'select', role: 'normal', hidden: 'no', icon: '', initialKind: 'select', initialRole: 'normal', initialHidden: 'no', initialIcon: '', templateIcon: '' }; break;
    case 'editgroup':
    case 'editgroup-type':
    case 'editgroup-icon': {
      const hiddenVal = item.hidden ? 'yes' : 'no';
      const iconVal = typeof item.icon === 'string' ? item.icon : '';
      panel = {
        type: 'group', key: id, original: item.name, name: item.name, kind: item.type, role: item.role, hidden: hiddenVal, icon: iconVal,
        initialKind: item.type, initialRole: item.role, initialHidden: hiddenVal, initialIcon: iconVal, templateIcon: item.templateIcon ?? '',
      };
      if (action === 'editgroup-icon') pendingFocusField = 'icon';
      break;
    }
    case 'group-icon-clear': {
      if (panel?.type === 'group') {
        panel.icon = '';
        pendingFocusField = 'icon';
      }
      break;
    }
    case 'group-icon-restore': {
      if (panel?.type === 'group' && panel.templateIcon) {
        panel.icon = panel.templateIcon;
        pendingFocusField = 'icon';
      }
      break;
    }
    case 'group-apply': {
      const targetName = draft.name.trim();
      const iconText = String(draft.icon ?? '').trim();
      if (!validGroupIcon(iconText, draft.initialIcon)) break;
      const values = { name: targetName, type: draft.kind, role: draft.role, hidden: draft.hidden === 'yes', icon: iconText };
      const wasFront = draft.original && data.byKey.get('group:' + draft.original)?.role === 'front';
      if (draft.original && draft.role === 'front' && !wasFront && hasDerivedMember(data, draft.original)) break;
      const affected = draft.original && draft.role === 'front' && !wasFront ? normalGroupsReferencing(data, draft.original) : [];
      if (affected.length) {
        const proposed = affected.reduce((state, normalGroup) =>
          adjustMember(state, normalGroup, { kind: 'group', name: targetName }, 'restore'),
          updateGroup(project, draft.original, values));
        panel = {
          type: 'confirm',
          center: true,
          parent: draft,
          title: `将「${targetName}」改为前置专用`,
          subject: { kind: 'group', name: targetName },
          text: `普通策略组 ${affected.map(g => `「${g.name}」`).join('、')} 当前直接引用了该组。前置专用组不能作为普通出口成员；确认后将从上述普通策略组移出该引用，并保留其余成员及所有链式前置绑定（支持撤销）。`,
          proposed,
          run: () => {
            if (draft.original && draft.original !== targetName) {
              for (const h of navHistory) if (h.groupKey === 'group:' + draft.original) {
                h.groupKey = 'group:' + targetName;
                if (h.view === 'group') h.label = `策略组「${targetName}」`;
              }
            }
            groupKey = 'group:' + targetName;
            commitEdit(proposed, { title: '修改出站用途并移出受影响普通出口', target: targetName, detail: affected.map(g => g.name).join('、') });
          },
        };
        break;
      }
      if (draft.original && draft.original !== targetName) {
        for (const h of navHistory) if (h.groupKey === 'group:' + draft.original) {
          h.groupKey = 'group:' + targetName;
          if (h.view === 'group') h.label = `策略组「${targetName}」`;
        }
      }
      groupKey = 'group:' + targetName;
      panel = null;
      return commitEdit(updateGroup(project, draft.original, values),
        { title: draft.original ? '编辑策略组属性' : '新建策略组', target: targetName });
    }
    case 'delgroup': {
      const usage = groupUsage(project, data, id);
      const proposed = renameOrRemoveGroup(id, data);
      const parentNames = usage.parentGroups.filter(g => !g.dynamic).map(g => g.name);
      const parts = [];
      if (parentNames.length) {
        const sample = parentNames.slice(0, 6).join('、') + (parentNames.length > 6 ? ` 等 ${parentNames.length} 个上级组` : '');
        parts.push(`将自动从 ${sample} 移除对「${id}」的引用（支持撤销）。`);
      }
      if (usage.frontLines.length) {
        parts.push(`有 ${usage.frontLines.length} 条链式线路正使用「${id}」作为前置，删除后需重新指定前置。`);
      }
      if (usage.rules.length) {
        parts.push(`YAML 模板中有 ${usage.rules.length} 条分流规则仍指向「${id}」，保存前需在「YAML 模板」调整对应规则。`);
      }
      if (!parts.length) parts.push('删除将应用到当前草稿，可随时通过「撤销」或「编辑历史」恢复。');
      panel = {
        type: 'confirm',
        center: true,
        parent: draft,
        title: '删除策略组',
        subject: referenceEntity(data, id),
        proposed,
        text: parts.join(' '),
        run: () => commitEdit(proposed, { title: '删除策略组', target: id },
          parentNames.length ? `已删除策略组「${id}」，并自动从 ${parentNames.length} 个上级组移除引用（可撤销）。` : `已删除策略组「${id}」（可撤销）。`),
      };
      break;
    }
    case 'groupsort': panel = { type: 'sort', order: data.groups.map(g => g.name) }; break;
    case 'membersort': panel = { type: 'sort', group: item.name, order: [...item.members] }; break;
    case 'up':
    case 'down': {
      const index = Number(id);
      const other = index + (action === 'up' ? -1 : 1);
      [draft.order[index], draft.order[other]] = [draft.order[other], draft.order[index]];
      draft.touched = true;
      break;
    }
    case 'sort-quick': {
      if (!draft?.group) break;
      draft.touched = true;
      const isFixedName = name => {
        const kind = referenceEntity(data, name).kind;
        return kind === 'group' || kind === 'builtin';
      };
      const fixedPart = draft.order.filter(isFixedName);
      const nodePart = draft.order.filter(name => !isFixedName(name));
      const sortedNodes = id === 'groups-first'
        ? nodePart
        : sortMemberNames(nodePart, id, name => data.activeByName.get(name));
      draft.order = [...fixedPart, ...sortedNodes];
      break;
    }
    case 'sort-apply': {
      panel = null;
      if (draft.group && JSON.stringify(draft.order) === JSON.stringify(data.byKey.get('group:' + draft.group)?.members)) break;
      const next = changePolicy(project, (_policy, settings) => {
        if (draft.group) {
          const spec = membership(settings, draft.group);
          const order = draft.order.map(name => data.activeByName.get(name)?.id ?? name);
          spec.order = [...order, ...(spec.order ?? []).filter(value => !order.includes(value))];
          delete spec.autoOrder;
          delete spec.pinned;
        } else settings.layout = draft.order.map(name => groupLayout(project).find(g => g.name === name));
      });
      return commitEdit(next, { title: draft.group ? '批量调整成员顺序' : '调整策略组顺序', target: draft.group || '策略组' });
    }

    /* --- Node Edit / Batch / Chain --- */
    case 'editnode': panel = { type: 'node', id, name: named(item), original: item.name, initialRole: item.role, role: item.role }; break;
    case 'node-apply': {
      const proposed = nodeEdit(draft);
      const nextNode = picture(proposed).byKey.get(draft.id);
      if (nextNode.reason === 'GLOBAL_FILTER' && !data.byKey.get(draft.id).reason) {
        panel = {
          type: 'confirm',
          center: true,
          parent: draft,
          title: '确认应用节点修改',
          text: '新名称将被全局筛选排除。原始资源仍保留，可再次编辑或撤销。',
          run: () => { showFiltered = true; commitEdit(proposed, { title: '修改节点属性', target: draft.name.trim() }); },
        };
        break;
      }
      panel = null;
      return commitEdit(proposed, { title: '修改节点属性', target: draft.name.trim() });
    }
    case 'togglefiltered': showFiltered = !showFiltered; break;
    case 'batch': panel = { type: 'batch', role: 'normal', query: '', selected: [] }; break;
    case 'batch-all':
      draft.selected = [...new Set([...draft.selected, ...data.nodes.filter(n =>
        n.id && !n.reason && match(named(n) + ' ' + from(n), draft.query)).map(n => n.id)])];
      break;
    case 'batch-review':
      panel = {
        type: 'batch-review',
        parent: draft,
        proposed: changePolicy(project, (_policy, settings) => {
          const overrides = settings.nodeRoles ??= {};
          for (const nodeId of draft.selected) overrides[nodeId] = draft.role;
        }),
      };
      break;
    case 'batch-apply':
      panel = null;
      return commitEdit(draft.proposed, { title: '批量修改节点用途', detail: `${draft.parent.selected.length} 个节点 → ${roles[draft.parent.role]}` });
    case 'newline': panel = { type: 'line', nodeId: id, name: '', target: null }; break;
    case 'editline': panel = { type: 'line', id, nodeId: item.nodeId, name: item.autoName ? '' : item.name, target: item.target, legacy: item.legacy }; break;
    case 'binding': panel = { type: 'binding', id, nodeId: id, name: '', target: project.policy.chains?.overrides?.[id] }; break;
    case 'line-auto': draft.name = ''; break;
    case 'choosefront': openPicker('front', null, draft); break;
    case 'line-apply': {
      panel = null;
      const key = draft.id ?? 'i1-' + crypto.randomUUID();
      const computedName = draft.type === 'line' ? lineName(draft, data) : named(data.byKey.get(draft.nodeId));
      return commitEdit(changePolicy(project, (nextPolicy, settings) => {
        if (draft.type === 'line') {
          const table = draft.legacy ? (nextPolicy.instances ??= {}) : (settings.derived ??= {});
          table[key] = {
            name: computedName,
            nodeId: draft.nodeId,
            ...(!draft.legacy && !draft.name.trim() ? { autoName: true } : {}),
          };
        }
        if (draft.promoteFront && draft.target?.kind === 'node' && draft.target.id) {
          (settings.nodeRoles ??= {})[draft.target.id] = 'front';
        }
        const chains = nextPolicy.chains ??= {};
        (chains.overrides ??= {})[key] = draft.target;
        if (settings.unbound) delete settings.unbound[key];
      }), { title: draft.type === 'binding' ? '调整前置绑定' : '保存链式线路', target: computedName });
    }
    case 'delline':
      panel = {
        type: 'confirm',
        center: true,
        parent: draft,
        title: '删除链式线路',
        subject: entity('line', named(item), item.key),
        text: '这条线路及其分组和待恢复的关联将一并删除。保存前请处理模板中剩余的引用。',
        run: () => commitEdit({ ...project, policy: pruneLine(project.policy, id) }, { title: '删除链式线路', target: named(item) }),
      };
      break;

    /* --- Member Picker & Matrix --- */
    case 'addmember': openPicker('member', item.name); break;
    case 'picker-show': draft.showBlocked = !showBlockedChoices(draft); break;
    case 'picker-apply': {
      if (draft?.type !== 'picker' || !draft.selected.length) break;
      const picked = draft.selected.map(key => data.byKey.get(key));
      if (draft.mode === 'front') {
        const chosen = picked[0];
        if (!chosen || frontChoice(chosen, draft.parent, data)) break;
        draft.parent.target = chosen.kind === 'group' ? { kind: 'group', name: chosen.name } : { kind: 'node', id: chosen.id };
        draft.parent.promoteFront = false;
        panel = draft.parent;
        break;
      }
      const owner = data.byKey.get('group:' + draft.group);
      const batch = diagnosePickerBatch(project, data, owner, picked);
      if (!batch.ok) {
        draft.selected = batch.validKeys;
        draft.error = batch.error;
        break;
      }
      panel = null;
      return commitEdit(batch.next, { title: '手动添加成员', target: owner.name, detail: `${picked.length} 项` });
    }
    case 'mxedit': matrix = { base: project, next: project }; break;
    case 'mxcancel': matrix = null; break;
    case 'mxreview': if (matrix) panel = { type: 'mxreview', center: true }; break;
    case 'mxapply': {
      if (draft?.type !== 'mxreview' || !matrix || matrixConflict(data, evaluate(matrix.next))) break;
      const next = matrix.next;
      const diffCount = changeSummary(project, next).length;
      panel = null;
      matrix = null;
      return commitEdit(next, { title: '应用矩阵修改', detail: `${diffCount} 项变更` });
    }

    /* --- Output, Export & Online Lifecycle --- */
    case 'preview-mode': previewYaml = id === 'yaml'; break;
    case 'preview-hidden': previewHidden = !previewHidden; break;
    case 'export-template': download('proxyflow-template.yaml', project.baseText, 'application/yaml'); break;
    case 'export-portable-template': {
      if (!project.template) break;
      const baked = buildPortableTemplate({ template: project.template, policy: project.policy });
      download('proxyflow-portable-template.yaml', baked.yaml, 'application/yaml');
      setNotice(describeTemplateExportNotice('portable', { groupCount: baked.summary.groupCount }), 'good');
      break;
    }
    case 'export-provider-template': {
      if (!project.template) break;
      const built = buildProviderTemplate({ template: project.template, policy: project.policy });
      if (built.downgrades.length) {
        const affected = [...new Set(built.downgrades.map(item => item.group))];
        const changes = built.downgrades.slice(0, 2).map(item => `「${item.group}」${item.reason}`).join('\n');
        if (!confirm(`有 ${affected.length} 处配置无法完整保留，成员可能增减或变为 REJECT。\n${changes}\n\n仍要导出配套 YAML 吗？要保留原规则，请改用完整 YAML。`)) break;
      }
      download('proxyflow-provider-template.yaml', built.yaml, 'application/yaml');
      providerExportReport = { summary: built.summary, downgrades: built.downgrades };
      setNotice(describeTemplateExportNotice('provider'), 'good');
      break;
    }
    case 'create-provider-output': {
      if (!current || !online || providerCreateBusy) break;
      const targetName = distributionFileName('Nodes');
      const another = id === 'nodes-another';
      providerCreateBusy = true;
      render();
      try {
        const created = await online.createProviderOutput(current.active, { name: targetName, sort: providerCreateSort, another });
        companionOutputs = await online.listCompanionOutputs(current.active).catch(() => [...companionOutputs, created]);
        setNotice(`已在 Sub-Store 创建纯节点文件「${created.name}」。可在上方文件列表复制链接。`, 'good');
      } catch (err) {
        if (err?.message === 'E_PROVIDER_FILE_EXISTS' && !another) {
          occupiedDistributionNames.add(targetName);
          companionOutputs = await online.listCompanionOutputs(current.active).catch(() => companionOutputs);
        }
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        setNotice(err?.message === 'E_PROVIDER_FILE_EXISTS'
          ? `Sub-Store 中已存在同名文件「${targetName}」，已取消创建以免覆盖。`
          : err?.message === 'E_PROVIDER_NAME_INVALID'
            ? '文件名格式无效（仅支持字母、数字及 ._ -，且须以字母或数字开头）。'
            : `创建纯节点订阅失败：${feedbackText(f)}（${tech}）`, 'error');
      } finally {
        providerCreateBusy = false;
      }
      break;
    }
    case 'engine-tab':
      engineTab = id === 'detection' ? 'detection' : 'naming';
      break;
    case 'output-tab': {
      view = 'output';
      outputTab = ['main', 'multi', 'backup'].includes(id) ? id : 'main';
      break;
    }
    case 'multi-output-tab': {
      multiOutputTab = id === 'overlay' ? 'overlay' : 'provider';
      break;
    }
    case 'overlay-mode': {
      overlayMode = id === 'custom' ? 'custom' : 'managed';
      break;
    }
    case 'overlay-preset': {
      const preset = PLATFORM_OVERLAY_PRESETS[id];
      if (!preset) break;
      overlayYaml = preset.yaml;
      overlayExtractReport = null;
      setNotice('已填入示例，可在创建文件前调整参数。', 'good');
      break;
    }
    case 'unlock-overlay-edit': {
      if (overlayEditing && !overlayEditing.managed) {
        overlayEditUnlocked = true;
        setNotice(`已解锁「${overlayEditing.targetFileName}」，现在可编辑差异参数并保存。`, 'good');
      }
      break;
    }
    case 'cancel-overlay-edit': {
      if (overlayEditing) {
        overlayYaml = overlayEditing.draftYaml;
        overlayExtractReport = overlayEditing.draftReport;
      }
      overlayEditing = null;
      overlayEditUnlocked = false;
      notice = null;

      break;
    }
    case 'edit-overlay-file': {
      if (!current || !online || overlayCreateBusy) break;
      const target = companionOutputs.find(c => c.name === id && (c.inlineOverlay || c.overlayFile));
      if (!target) break;
      const targetFileName = target.inlineOverlay ? target.name : target.overlayFile;
      overlayCreateBusy = true;
      render();
      try {
        const loaded = await online.readOverlayFile(current.active, targetFileName);
        const directive = validatePlatformOverlay(loaded.content).overlay?.['proxyflow-overlay'];
        overlayEditing = {
          outputName: target.name, targetFileName, expectedFile: loaded.file,
          managed: directive?.['runtime-owner'] === 'openclash',
          draftYaml: overlayEditing?.draftYaml ?? overlayYaml,
          draftReport: overlayEditing ? overlayEditing.draftReport : overlayExtractReport,
        };
        overlayEditUnlocked = false;
        overlayYaml = loaded.content;
        overlayExtractReport = null;
        outputTab = 'multi';
        multiOutputTab = 'overlay';
        notice = null;
      } catch (err) {
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        setNotice(`读取平台差异参数失败：${feedbackText(f)}（${tech}）`, 'error');
      } finally {
        overlayCreateBusy = false;
      }
      break;
    }
    case 'save-overlay-file': {
      if (!current || !online || !overlayEditing || overlayEditing.managed || !overlayEditUnlocked || overlayCreateBusy) break;
      const check = validatePlatformOverlay(overlayYaml);
      if (!check.ok) { setNotice(feedbackText(check.code), 'error'); break; }
      overlayCreateBusy = true;
      render();
      try {
        const savedFile = await online.saveOverlayFile(current.active, overlayEditing.targetFileName, overlayEditing.expectedFile, overlayYaml);
        overlayEditing = { ...overlayEditing, expectedFile: savedFile };
        overlayEditUnlocked = false;
        setNotice(`已保存「${overlayEditing.targetFileName}」的配置，下次拉取「${overlayEditing.outputName}」时生效。`, 'good');
      } catch (err) {
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        setNotice(`保存平台差异参数失败：${feedbackText(f)}（${tech}）`, 'error');
      } finally {
        overlayCreateBusy = false;
      }
      break;
    }
    case 'create-overlay-output': {
      if (!current || !online || overlayCreateBusy) break;
      const managed = id === 'managed' || id === 'managed-another';
      const another = id.endsWith('-another');
      const content = managed ? stringify(openClashOverlay()) : overlayYaml;
      const check = validatePlatformOverlay(content);
      if (!check.ok) { setNotice(feedbackText(check.code), 'error'); break; }
      const targetName = defaultOverlayFileName(managed ? 'managed' : 'custom');
      overlayCreateBusy = true;
      render();
      try {
        const created = await online.createInlineOverlayOutput(current.active, {
          name: targetName,
          overlayContent: content,
          another,
        });
        companionOutputs = await online.listCompanionOutputs(current.active).catch(() => [...companionOutputs, created]);
        setNotice(`已在 Sub-Store 创建订阅文件「${created.name}」。可在上方文件列表复制链接。`, 'good');
      } catch (err) {
        if (err?.message === 'E_OVERLAY_FILE_EXISTS' && !another) {
          occupiedDistributionNames.add(targetName);
          companionOutputs = await online.listCompanionOutputs(current.active).catch(() => companionOutputs);
        }
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        setNotice(`创建平台差异订阅失败：${feedbackText(f)}（${tech}）`, 'error');
      } finally {
        overlayCreateBusy = false;
      }
      break;
    }
    case 'export-overlaid-yaml': {
      if (!project.template) break;
      const check = validatePlatformOverlay(overlayYaml);
      if (!check.ok) { setNotice(feedbackText(check.code), 'error'); break; }
      let baseDoc = null;
      let fileName = 'proxyflow-overlaid.yaml';
      if (data.ok && data.config) {
        baseDoc = data.config;
      } else if (data.ok && generated?.state === 'verified' && generated.yaml) {
        baseDoc = parseTemplate(generated.yaml);
      } else {
        baseDoc = buildPortableTemplate({ template: project.template, policy: project.policy }).config;
        fileName = 'proxyflow-overlaid-template.yaml';
      }
      const merged = applyPlatformOverlay(baseDoc, check.overlay);
      const yamlText = writeConfig(merged);
      download(fileName, yamlText, 'application/yaml');
      setNotice(fileName === 'proxyflow-overlaid.yaml'
        ? `已导出应用平台覆写后的完整 Mihomo YAML（已合并 ${check.keys.length} 项平台参数）。`
        : describeTemplateExportNotice('overlaid-template', { keyCount: check.keys.length }), 'good');
      break;
    }
    case 'copy-companion-url': {
      const target = companionOutputs.find(c => c.name === id);
      if (target?.url) await copyValue(target.url, '附属订阅链接',
        `已复制「${target.name}」的 Sub-Store 文件链接（含管理路径，请勿公开分享，启用了 Access 时请改用 Gist 同步）。`, true);
      break;
    }
    case 'export-conflict':
    case 'export-policy': {
      if (action === 'export-conflict' && needsPair()) {
        await exportPairRecovery(true);
        break;
      }
      const prepared = await prepareProject(project);
      download('proxyflow-policy.json', policyForExport(prepared));
      setNotice(data.ok
        ? '已导出编排方案 JSON（不含模板正文与节点凭据）。'
        : '已导出当前编排方案 JSON（含待修复项，后续可通过导入继续编辑）。', data.ok ? 'good' : 'warn');
      break;
    }
    case 'workspace-export':
      panel = { type: 'workspace-export', center: true, include: false };
      break;
    case 'workspace-submit':
    case 'workspace-fill': {
      if (!current || !draft?.type.startsWith('workspace-') || busy) break;
      const password = root.querySelector('#workspace-password')?.value;
      const repeat = root.querySelector('#workspace-repeat')?.value;
      busy = true;
      draft.error = '';
      render();
      try {
        if (draft.type === 'workspace-private') {
          const result = await online.saveApiSecrets(current.active, { restoreMissing: draft.privateData });
          if (result.binding) engineStudio.binding = result.binding;
          panel = null;
          setNotice(result.skipped ? '已有对应私密设置，未写入。' : '私密设置已补齐。模板和方案如有更改，请另行保存。', 'good');
        } else if (draft.type === 'workspace-unlock') {
          await reviewImport(draft.parsed, draft.fileName, password);
        } else {
          if (draft.include && (!password || password.trim().length < 10)) throw new Error('E_BACKUP_WEAK_PASSWORD');
          if (draft.include && password !== repeat) { draft.error = '两次输入的密码不一致，请重新输入。'; break; }
          const secrets = draft.include ? await online.readBackupSecrets(current.active) : undefined;
          const text = await exportWorkspace(project, secrets, password);
          download(draft.include ? 'ProxyFlow-Workspace-encrypted.json' : 'ProxyFlow-Workspace.json', text);
          panel = null;
          setNotice('已发起工作区备份下载，请确认文件已保存。', 'good');
        }
      } catch (error) {
        draft.error = feedbackText(userFailure(error));
      } finally {
        busy = false;
      }
      break;
    }
    case 'policy-import-apply': {
      if (panel?.type !== 'policy-import-review' || !panel.proposed) break;
      const { proposed, fileName, privateData, sourceKind } = panel;
      panel = privateData ? { type: 'workspace-private', center: true, privateData } : null;
      resetStagedInputs();
      if (sourceKind === 'workspace') {
        templateText = null;
        focusedRuleId = '';
        commitEdit(proposed, { title: '载入工作区备份', target: fileName }, '已载入模板和方案。请核对后保存，可撤销。', 'warn');
        break;
      }
      commitEdit(proposed, { title: '导入编排方案 JSON', target: fileName }, '已将编排方案载入当前编辑（尚未保存到 Sub-Store，可随时撤销）', 'warn');
      break;
    }
    case 'export-backup': await exportBackup(await prepareProject(project)); break;
    case 'export-draft': await exportBackup(await prepareProject(project), true); break;
    case 'download-yaml': {
      const { yaml } = previewState(data);
      if (yaml) download('proxyflow.yaml', yaml, 'application/yaml');
      break;
    }
    case 'connect': await connect(); break;
    case 'latest': await refresh(); break;
    case 'refresh-nodes': await refreshNodes(); break;
    case 'repair-engine-operator': {
      if (!current || !online?.repairEngineOperator) break;
      busy = true;
      setNotice(`正在从服务端安全恢复组合「${current.active.collection}」中的 ProxyFlow 引擎脚本…`, 'progress');
      render();
      try {
        const res = await online.repairEngineOperator(current.active);
        const refreshed = await online.readEngineBinding(current.active);
        engineStudio.binding = refreshed;
        engineStudio.bindingError = '';
        setNotice(res.mode === 're-enabled'
          ? `已重新启用组合「${current.active.collection}」中的 ProxyFlow 引擎脚本（保留全部 ${res.subscriptionsCount} 个订阅来源），现在可直接刷新订阅节点或生成正式订阅。`
          : `已恢复组合「${current.active.collection}」中的 ProxyFlow 引擎脚本与密钥绑定（保留全部 ${res.subscriptionsCount} 个订阅来源），现在可直接刷新订阅节点或生成正式订阅。`, 'good');
      } finally {
        busy = false;
        render();
      }
      break;
    }
    case 'refresh-nodes-fast': await refreshNodes({ skipPendingConfirm: true }); break;
    case 'refresh-single-node': {
      const targetNode = data.byKey.get(id);
      if (!id || !targetNode || targetNode.detection?.status === 'exempt' || targetNode.reason === 'UPSTREAM_REJECTED') break;
      await refreshNodes({ scope: 'node', targetNodeId: effectiveNodeId(targetNode), targetLabel: named(targetNode) });
      break;
    }
    case 'retry-failed': {
      const ids = data.nodes.filter(n => n.detection?.status === 'failed' && n.id &&
        !['UPSTREAM_REJECTED', 'AUTO_EXCLUDED'].includes(n.reason)).map(effectiveNodeId);
      const start = Number(id) || 0;
      const targets = ids.slice(start, start + 50);
      if (!targets.length || !confirm(`只重测这 ${targets.length} 个节点，可能消耗 API 额度。其余节点复用缓存，未保存的编辑会保留。本次不会生成正式订阅。继续吗？`)) break;
      await refreshNodes({ scope: 'node', targetNodeId: targets.join(','), targetLabel: `${targets.length} 个探测未通节点`, batch: true });
      break;
    }
    case 'refresh-eip-all': await refreshNodes({ scope: 'eip' }); break;
    case 'refresh-full-all': await refreshNodes({ scope: 'full' }); break;
    case 'engine-save-and-refresh': await saveAndRefreshFromEngine(); break;
    case 'draft-restore': await restoreLocalDraft(); break;
    case 'draft-discard': discardLocalDraft(); break;
    case 'pair-export': await exportPairRecovery(); break;
    case 'pair-journal-export': exportPairJournalRecovery(); break;
    case 'pair-apply': await updateTemplatePair(); break;
    case 'pair-resume': await resumeTemplatePair(); break;
    case 'generate': await generate(); break;
    case 'generate-platform': await generate({ platform: id === 'openclash-smart' ? id : 'openclash' }); break;
    case 'download-platform':
      if (pendingGeneration?.platform && pendingGeneration.yaml) download(`${pendingGeneration.platform}.yaml`, pendingGeneration.yaml, 'application/yaml');
      break;
    case 'generate-fast': await generate({ skipConfirm: true }); break;
    case 'latest-run-log': {
      const log = root.querySelector('.run-log-list');
      if (log) log.scrollTop = log.scrollHeight;
      if (pendingGeneration) pendingGeneration.logPosition = null;
      return;
    }
    case 'check-bg-generation': await checkBackgroundGeneration(); break;
    case 'toggle-bg-poll': togglePendingPoll(); break;
    case 'dismiss-bg-generation': clearPendingGeneration(); break;
    case 'confirm': panel = draft.parent?.parent ?? null; await draft.run(); break;
  }
  render();
}

async function handle(action) {
  const assigning = panel?.type === 'line-assign';
  try {
    await action();
  } catch (error) {
    const failure = userFailure(error);
    setNotice(failure.code === 'E_POLICY_SCHEMA' && error?.issues?.length ? error.issues :
      [failure, ...(error?.issues ?? [])]);
  }
  render();
  if (panel?.type === 'manual-copy') root.querySelector('.dialog textarea')?.select();
  if (assigning && !panel && returnFocus) {
    root.querySelector(returnFocus)?.focus({ preventScroll: true });
    returnFocus = null;
  }
}

/* ==================== DOM Event Listeners ==================== */

root.addEventListener('toggle', event => {
  if (event.target?.matches?.('[data-stale-panel]')) staleOpen = Boolean(event.target.open);
  const secTier = event.target?.dataset?.secDetails;
  if (secTier && panel?.type === 'api-secrets') {
    if (secTier === 'extra') panel.extraOpen = Boolean(event.target.open);
    else if (secTier === 'scarce') panel.scarceOpen = Boolean(event.target.open);
  }
}, true);

root.addEventListener('mousedown', event => {
  const opt = event.target.closest?.('[data-combo-opt]');
  if (opt) {
    event.preventDefault();
    const comboKey = opt.dataset.comboOpt;
    const val = opt.dataset.optVal;
    const idx = comboKey.lastIndexOf(':');
    const scope = comboKey.slice(0, idx);
    const path = comboKey.slice(idx + 1);
    const fd = ensureFilterDraft(scope);
    const leaf = conditionAt(activeConditionTree(fd), path);
    if (leaf && Array.isArray(leaf.values)) {
      if (leaf.values.includes(val)) leaf.values = leaf.values.filter(v => v !== val);
      else if (leaf.values.length < 50) leaf.values.push(val);
      fd.treeInputs[path] = '';
      fd.lastRemoved = null;
      fd.comboOpen = '';
      pendingFocusField = `f-tentry:${comboKey}`;
      render();
    }
    return;
  }
});

function openCombo(event) {
  if (restoringFocus) return;
  const comboInput = event.target.closest?.('[data-combo-input]');
  if (!comboInput) return;
  const comboKey = comboInput.dataset.comboInput;
  const idx = comboKey.lastIndexOf(':');
  const scope = comboKey.slice(0, idx);
  const fd = ensureFilterDraft(scope);
  if (fd.comboOpen !== comboKey) {
    fd.comboOpen = comboKey;
    pendingFocusField = `f-tentry:${comboKey}`;
    render();
  }
}
root.addEventListener('focusin', openCombo);
root.addEventListener('click', openCombo);

root.addEventListener('click', event => {
  if (panel && event.target?.dataset?.overlayBackdrop === '1') {
    handleBackdropClick();
    return;
  }
  const helpBtn = event.target.closest('button[data-help-toggle]');
  if (helpBtn) {
    const wrap = helpBtn.closest('.help-wrap');
    const isOpen = wrap.classList.toggle('open');
    helpBtn.setAttribute('aria-expanded', String(isOpen));
    for (const other of root.querySelectorAll('.help-wrap.open')) {
      if (other !== wrap) {
        other.classList.remove('open');
        other.querySelector('button[data-help-toggle]')?.setAttribute('aria-expanded', 'false');
      }
    }
    return;
  }
  for (const openTip of root.querySelectorAll('.help-wrap.open')) {
    openTip.classList.remove('open');
    openTip.querySelector('button[data-help-toggle]')?.setAttribute('aria-expanded', 'false');
  }
  const comboBox = event.target.closest?.('[data-combo-box]');
  if (comboBox && !event.target.closest('button, input')) {
    comboBox.querySelector('input')?.focus();
    return;
  }
  if (!event.target.closest?.('.combo-wrap, .rule-row-head select')) {
    let closedAny = false;
    for (const fd of Object.values(filterDrafts)) {
      if (fd?.comboOpen) { fd.comboOpen = ''; closedAny = true; }
    }
    if (closedAny && !event.target.closest('[data-act]')) {
      render();
      return;
    }
  }
  const control = event.target.closest('[data-act]');
  if (!control || control.disabled || control.getAttribute('aria-disabled') === 'true' || (busy && control.dataset.act !== 'close')) return;
  if (!panel) {
    captureScrollAnchor(control);
    returnFocus = '[data-act="' + CSS.escape(control.dataset.act) + '"][data-id="' + CSS.escape(control.dataset.id) + '"]';
  }
  void handle(() => runAction(control.dataset.act, control.dataset.id));
});

root.addEventListener('change', event => {
  const control = event.target;
  // On iPadOS/iOS Safari, calling focus() on a replaced <select> during a change turn
  // re-opens the native picker popover; blur immediately before any state-driven re-render.
  if (control instanceof HTMLSelectElement) {
    control.blur();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }
  if (!panel) captureScrollAnchor(control);
  const { field: fieldName, cell, choice, batch, file, assignGroup } = control.dataset;
  if (activeOpsDraft() && fieldName === 'ops-upgrade-engine-mode' && control instanceof HTMLSelectElement) {
    const ops = activeOpsDraft();
    ops.upgradeEngineMode = control.value;
    ops.copiedCmd = '';
    render();
    return;
  }
  if (panel?.type === 'api-secrets' && fieldName?.startsWith('sec-val:') && control instanceof HTMLSelectElement) {
    const [, provId, key] = fieldName.split(':');
    panel.values[provId] = { ...(panel.values[provId] || {}), [key]: control.value };
    render();
    return;
  }
  if (fieldName?.startsWith('eng-') && (control instanceof HTMLSelectElement || control.type === 'checkbox')) {
    // A select can change before the first details toggle event reaches the root.
    if (control.closest('details[data-eng-details="ip"][open]')) engineStudio.ipAdvancedOpen = true;
    if (control.closest('details[data-eng-details="nf"][open]')) engineStudio.nfAdvancedOpen = true;
    const res = applyEngineFieldToPolicy(project.policy, engineStudio, fieldName, control.value, control.checked);
    if (res.handled) {
      commitEngineUpdate(res);
      return;
    }
  }
  if (control.id === 'workspace-private' && panel?.type === 'workspace-export') {
    panel.include = control.checked;
    render();
    root.querySelector('#workspace-password')?.focus();
    return;
  }
  if (fieldName === 'pairBackupSaved') {
    pairDownloadConfirmed = pairDownloadIssued && control.checked;
    render();
    return;
  }
  if (file && control.files[0]) {
    void handle(() => loadLocal(file, control.files[0]));
    return;
  }
  if (fieldName === 'line-promote-front' && (panel?.type === 'line' || panel?.type === 'binding')) {
    panel.promoteFront = Boolean(control.checked);
    render();
    return;
  }
  if (fieldName === 'provider-create-sort') {
    providerCreateSort = ['grade', 'alpha', 'source', 'original'].includes(control.value) ? control.value : 'grade';
    render();
    return;
  }
  if (fieldName === 'overlay-ref-file' && control.files?.[0]) {
    const uploaded = control.files[0];
    control.value = '';
    if (!project.template) return;
    void handle(async () => {
      if (uploaded.size > maxInputBytes) throw new Error('E_IMPORT_SIZE');
      const refText = await uploaded.text();
      const extracted = extractPlatformOverlay(project.template, refText);
      overlayYaml = extracted.yaml;
      overlayExtractReport = extracted.summary;
      outputTab = 'multi';
      multiOutputTab = 'overlay';
      setNotice(extracted.summary.empty
        ? `已比对「${uploaded.name}」，未发现与主模板不同的平台参数。`
        : `已从「${uploaded.name}」自动提取 ${Object.keys(extracted.overlay).length} 项平台覆写差异（节点与分流规则已自动跳过，主模板未改动）。`, 'good');
    });
    return;
  }
  if (fieldName === 'inline-group-sort') {
    const data = picture();
    const g = data.byKey.get(groupKey);
    const val = control.value;
    if (!g || g.dynamic || !['original', 'alpha', 'grade', 'source'].includes(val)) return;
    const isFixedMember = name => {
      const res = data.activeByName.get(name);
      return res?.kind === 'group' || res?.kind === 'builtin';
    };
    const currentFixed = g.members.filter(isFixedMember);
    const sortLabels = { original: '原始顺序', alpha: '首字母 / 拼音', grade: 'IP 质量优先', source: '按来源分组' };
    const next = changePolicy(project, (_policy, settings) => {
      const spec = membership(settings, g.name);
      if (currentFixed.length && (Array.isArray(spec.order) || Array.isArray(spec.fixed))) {
        spec.fixed = [...currentFixed, ...(spec.fixed ?? []).filter(value => !currentFixed.includes(value))];
      }
      delete spec.order;
      if (val === 'original') delete spec.autoOrder;
      else spec.autoOrder = val;
    });
    const pinnedCount = Array.isArray(g.membership?.pinned) ? g.membership.pinned.length : 0;
    commitEdit(next, { title: '切换成员排序方式', target: g.name, detail: sortLabels[val] },
      pinnedCount
        ? `已切换为「${sortLabels[val]}」；已置顶的 ${pinnedCount} 个节点保持优先，其余与新增节点按此规则自动排列。`
        : `已切换为「${sortLabels[val]}」；后续新增节点也将按此规则自动排列。`);
    return;
  }
  if (fieldName?.startsWith('g-auto-enabled:')) {
    const groupName = fieldName.slice('g-auto-enabled:'.length);
    groupAutoEnabledDraft[groupName] = control.checked;
    if (control.checked) ensureFilterDraft('group:' + groupName, picture().byKey.get('group:' + groupName));
    render();
    return;
  }
  if (fieldName === 'inline-group-role') {
    const data = picture();
    const g = data.byKey.get(groupKey);
    if (g && g.role !== control.value) {
      if (control.value === 'front' && hasDerivedMember(data, g.name)) {
        setNotice('前置专用组不能包含链式线路。请先从该组移除链式线路，再调整用途。', 'error');
        return render();
      }
      const affected = control.value === 'front' ? normalGroupsReferencing(data, g.name) : [];
      if (affected.length) {
        const proposed = affected.reduce((state, normalGroup) =>
          adjustMember(state, normalGroup, { kind: 'group', name: g.name }, 'restore'),
          updateGroup(project, g.name, { name: g.name, type: g.type, role: 'front', hidden: g.hidden }));
        panel = {
          type: 'confirm',
          center: true,
          title: `将「${g.name}」改为前置专用`,
          subject: { kind: 'group', name: g.name },
          text: `普通策略组 ${affected.map(x => `「${x.name}」`).join('、')} 当前直接引用了「${g.name}」。前置专用组不能作为普通出口成员；确认后将从上述普通策略组移出该引用，并保留其余成员及所有链式前置绑定（支持撤销）。`,
          proposed,
          run: () => commitEdit(proposed, { title: '修改出站用途并移出受影响普通出口', target: g.name, detail: affected.map(x => x.name).join('、') }),
        };
        render();
        return;
      }
      commitEdit(updateGroup(project, g.name, { name: g.name, type: g.type, role: control.value, hidden: g.hidden }),
        { title: '修改出站用途', target: g.name, detail: control.value === 'front' ? '前置专用' : '不限制' });
    }
    return;
  }
  if (fieldName === 'inline-node-role') {
    const data = picture();
    const n = data.byKey.get(nodeKey);
    if (n && n.id && n.reason !== 'UPSTREAM_REJECTED' && n.role !== control.value) {
      const next = changePolicy(project, (_p, settings) => {
        (settings.nodeRoles ??= {})[n.id] = control.value;
      });
      commitEdit(next, { title: '修改节点用途', target: named(n), detail: roles[control.value] },
        control.value === 'landing' && n.reason === 'GLOBAL_FILTER'
          ? `已将「${named(n)}」设为仅作为落地。可先创建线路，通过全局筛选后自动恢复输出。`
          : undefined);
    }
    return;
  }
  if (fieldName === 'extract' && panel?.type === 'template-review') {
    const review = panel;
    const extracted = control.value === 'yes';
    const stem = review.options.label.slice(0, 235) + ' · 节点';
    let sourceId = stem;
    for (let index = 2; Object.hasOwn(project.sources, sourceId); index++) sourceId = `${stem} ${index}`;
    void handle(() => updateReview(review, { ...review.options, members: undefined, extractedSource: extracted ? sourceId : undefined }));
    return;
  }
  if (fieldName === 'templateMap' && panel?.type === 'template-review') {
    const review = panel;
    const groupMappings = { ...review.options.groupMappings };
    if (control.value) groupMappings[control.dataset.name] = control.value;
    else delete groupMappings[control.dataset.name];
    void handle(() => updateReview(review, { ...review.options, members: undefined, groupMappings }));
    return;
  }
  if (assignGroup && panel?.type === 'line-assign') {
    const data = picture();
    const lineObj = data.lines.find(l => l.id === panel.lineId);
    const targetGroup = data.groups.find(g => g.name === assignGroup);
    if (!lineObj || !targetGroup || targetGroup.dynamic) return;
    if (control.checked) {
      const reason = lineGroupEligibility(project, data, lineObj, targetGroup);
      if (reason && !declaredLineGroupNames(project, lineObj.id).has(assignGroup)) {
        panel.error = reason + '，整批未写入。请重新选择。';
        return render();
      }
      panel.chosen.add(assignGroup);
    } else {
      panel.chosen.delete(assignGroup);
    }
    panel.error = '';
  } else if (choice || batch) {
    const key = choice ?? batch;
    if (choice) panel.error = '';
    panel.selected = panel.mode === 'front' ? [key] :
      control.checked ? [...new Set([...panel.selected, key])] : panel.selected.filter(id => id !== key);
  } else if (cell && matrix) {
    const [gKey, rKey] = JSON.parse(cell);
    const data = picture(matrix.next);
    const target = data.byKey.get(gKey);
    const item = data.byKey.get(rKey);
    if (target?.kind !== 'group' || !item || target.dynamic || memberIdentityLimit(item) ||
        (item.kind === 'line' && !item.active && !isAssignablePausedLine(item))) return render();
    matrix.error = control.checked ? memberRestriction(data, target, item) : '';
    if (!matrix.error && control.checked !== isMatrixMember(matrix.next, target, item)) {
      const isAuto = Boolean(item.id && target.automatic.includes(item.id));
      matrix.next = adjustMember(matrix.next, target, item, control.checked ? 'add' : (isAuto ? 'remove' : 'restore'));
      // A check followed by an uncheck within one matrix edit is not a configuration.
      const pending = matrix.next.policy.workbench.pendingImport ?? [];
      if (!control.checked && target.members.length === 1 && !pending.includes(target.name) &&
          matrix.base.policy.workbench?.pendingImport?.includes(target.name)) {
        matrix.next.policy.workbench.pendingImport = [...pending, target.name];
      }
    }
  } else if (control instanceof HTMLSelectElement) {
    if (fieldName === 'mobilegroup') { groupKey = control.value; memberQuery = ''; memberTab = 'all'; }
    else if (fieldName === 'mobilenode') nodeKey = control.value;
    else if (fieldName === 'nodeSort') nodeSort = control.value;
    else if (fieldName === 'mobileline') lineKey = control.value;
    else if (fieldName === 'matrixScope') matrixScope = control.value;
    else if (fieldName === 'groupType') groupType = control.value;
    else if (fieldName?.startsWith('f-source-mode:')) {
      const scope = fieldName.slice('f-source-mode:'.length);
      ensureFilterDraft(scope).sourceMode = control.value;
    } else if (fieldName?.startsWith('f-basic-mode:')) {
      const rest = fieldName.slice('f-basic-mode:'.length);
      const idx = rest.lastIndexOf(':');
      ensureFilterDraft(rest.slice(0, idx))[rest.slice(idx + 1) + 'Mode'] = control.value;
    } else if (fieldName?.startsWith('f-show:')) {
      ensureFilterDraft(fieldName.slice('f-show:'.length)).show = control.value;
    } else if (fieldName?.startsWith('f-logic:') || fieldName?.startsWith('f-field:') || fieldName?.startsWith('f-op:')) {
      const [prefix, ...restParts] = fieldName.split(':');
      const path = restParts.pop();
      const scope = restParts.join(':');
      const fd = ensureFilterDraft(scope);
      const tree = activeConditionTree(fd);
      const mapped = prefix === 'f-logic' ? 'logic' : prefix === 'f-field' ? 'field' : 'operation';
      updateCondition(tree, `${mapped}:${path}`, control.value, scope === 'global');
      if (prefix === 'f-op') fd.comboOpen = '';
      if (prefix === 'f-field') {
        fd.treeInputs[path] = '';
        const isChoiceField = !['name', 'riskScore', 'multiplier'].includes(control.value);
        fd.comboOpen = isChoiceField ? `${scope}:${path}` : '';
        pendingFocusField = `f-tentry:${scope}:${path}`;
      }
    } else if (fieldName?.startsWith('f-tentry:')) {
      const rest = fieldName.slice('f-tentry:'.length);
      const idx = rest.lastIndexOf(':');
      const fd = ensureFilterDraft(rest.slice(0, idx));
      const path = rest.slice(idx + 1);
      const leaf = conditionAt(activeConditionTree(fd), path);
      if (control instanceof HTMLSelectElement) {
        if (control.value && leaf.values.length < 50 && !leaf.values.includes(control.value)) leaf.values.push(control.value);
      } else fd.treeInputs[path] = control.value;
    } else if (panel && fieldName) {
      panel[fieldName] = control.value;
    }
  } else return;
  render();
});

root.addEventListener('input', event => {
  const { field: fieldName } = event.target.dataset;
  if (event.target.hasAttribute('data-choice-search')) {
    const query = event.target.value.trim().toLowerCase();
    for (const option of event.target.parentElement.querySelector('select').options) {
      option.hidden = Boolean(option.value && !option.text.toLowerCase().includes(query));
    }
    return;
  }
  if (!fieldName || event.isComposing || event.target instanceof HTMLSelectElement ||
      event.target.type === 'checkbox' || event.target.type === 'radio' || event.target.type === 'file') return;
  const value = event.target.value;
  if (fieldName === 'templateText') {
    const prevText = currentTemplateText();
    const prevEdited = hasTemplateTextEdit();
    const prevEmpty = !prevText;
    const prevTrimEmpty = !prevText.trim();
    templateText = value;
    const nextEdited = hasTemplateTextEdit();
    const nextEmpty = !value;
    const nextTrimEmpty = !value.trim();
    templateStatus = nextEdited
      ? (nextTrimEmpty ? '模板原文为空 · 尚未检查或应用' : '模板原文已修改 · 尚未检查或应用')
      : '';
    if (prevEdited !== nextEdited || prevEmpty !== nextEmpty || prevTrimEmpty !== nextTrimEmpty) {
      render();
    }
    return;
  }
  if (fieldName === 'groupQuery') groupQuery = value;
  else if (activeOpsDraft() && (fieldName === 'ops-upgrade-repo' || fieldName === 'ops-upgrade-mirror')) {
    const ops = activeOpsDraft();
    if (fieldName === 'ops-upgrade-repo') ops.upgradeRepo = value;
    else ops.upgradeMirror = value;
    ops.upgradeError = '';
    ops.copiedCmd = '';
    const checkBtn = root.querySelector('button[data-act="ops-upgrade-check"]');
    if (checkBtn) checkBtn.disabled = Boolean(ops.upgradeChecking || ops.upgradeApplying || ops.upgradeRollingBack || busy || !ops.upgradeRepo.trim());
    const wbName = online ? decodeURIComponent(location.pathname.split('/').pop() || '') : '';
    const upEl = root.querySelector('[data-testid="ops-cmd-upgrade"] code');
    if (upEl) upEl.textContent = buildOpsUpgradeCopyText('upgrade', ops, { workbenchName: wbName });
    const linkEl = root.querySelector('[data-testid="ops-cmd-link"] code');
    if (linkEl) linkEl.textContent = buildOpsUpgradeCopyText('link', ops, { workbenchName: wbName });
    return;
  }
  else if (activeOpsDraft() && fieldName === 'ops-bark-filename') {
    const ops = activeOpsDraft();
    ops.targetFileName = value;
    ops.error = '';
    return;
  } else if (activeOpsDraft() && fieldName === 'ops-bark-url') {
    const ops = activeOpsDraft();
    ops.barkUrlInput = value;
    if (value.trim()) ops.clearBark = false;
    ops.error = '';
    ops.feedback = null;
    const control = event.target;
    const reveal = control.parentElement?.querySelector('.sec-eye-btn');
    if (reveal) {
      reveal.hidden = !value;
      if (!value) {
        ops.revealInput = false;
        control.type = 'password';
        reveal.textContent = '显示';
      }
    }
    const invalid = Boolean(value.trim() && !isValidBarkUrl(value.trim()));
    const pending = hasBarkPendingChanges(ops, engineStudio.binding);
    const saveBtn = root.querySelector('button[data-act="ops-bark-save"]');
    if (saveBtn) saveBtn.disabled = Boolean(ops.saving || ops.testing || busy || !pending || invalid);
    const testBtn = root.querySelector('button[data-act="ops-bark-test"]');
    if (testBtn) {
      const configured = Boolean(engineStudio.binding?.notify?.barkConfigured);
      testBtn.disabled = Boolean(ops.saving || ops.testing || busy || invalid || ops.clearBark || (!configured && !value.trim()));
    }
    return;
  }
  else if (panel?.type === 'api-secrets' && fieldName === 'sec-filename') {
    panel.targetFileName = value;
    panel.error = '';
    return;
  } else if (panel?.type === 'api-secrets' && fieldName.startsWith('sec-val:')) {
    const [, provId, key] = fieldName.split(':');
    panel.values[provId] = { ...(panel.values[provId] || {}), [key]: value };
    const control = event.target;
    const reveal = control.parentElement.querySelector('.sec-eye-btn');
    if (reveal) {
      reveal.hidden = !value;
      const preview = control.closest('.field').querySelector('[data-sec-preview]');
      if (!preview.hidden) {
        const meta = preview.querySelector('[data-sec-preview-meta]');
        if (meta) meta.textContent = formatSecPreviewMeta(value);
        preview.querySelector('code').textContent = value;
      }
      if (!value) {
        delete panel.revealed[provId + ':' + key];
        preview.hidden = true;
        reveal.textContent = '核对';
        reveal.setAttribute('aria-expanded', 'false');
      }
    }
    if (value.trim()) delete panel.cleared[provId];
    control.closest('[data-sec-provider]').querySelector('[data-sec-check]').textContent = apiInputCheck(panel, engineStudio.binding, provId);
    panel.error = '';
    const saveBtn = root.querySelector('button[data-act="sec-save"]');
    if (saveBtn) saveBtn.disabled = Boolean(panel.saving || busy || !hasApiSecretsPendingChanges(panel));
    return;
  } else if (fieldName === 'eng-nf-newKey' || fieldName === 'eng-nf-newKw') {
    applyEngineFieldToPolicy(project.policy, engineStudio, fieldName, value, false);
    return;
  } else if (fieldName.startsWith('eng-')) {
    const res = applyEngineFieldToPolicy(project.policy, engineStudio, fieldName, value, event.target.checked);
    if (res.handled) {
      commitEngineUpdate(res, fieldName);
      return;
    }
  }
  else if (fieldName === 'overlay-yaml') {
    overlayYaml = value;
    const hasText = Boolean(overlayYaml.trim());
    const check = hasText ? validatePlatformOverlay(overlayYaml) : { ok: false, empty: true, keys: [] };
    const smartOn = Boolean(check.ok && check.overlay?.['proxyflow-overlay']?.['convert-url-test-to-smart']);
    const badge = root.querySelector('[data-testid="overlay-validation-badge"]');
    if (badge) {
      badge.className = `badge ${check.ok ? 'good' : hasText ? 'error' : ''}`;
      badge.textContent = check.ok
        ? `✓ 差异有效（${check.keys.length} 项${smartOn ? ' · 含自动转 Smart' : ''}）`
        : hasText ? feedbackText(check.code) : '等待提取或填入差异';
    }
    const exportBtn = root.querySelector('button[data-act="export-overlaid-yaml"]');
    if (exportBtn) {
      const fullReady = Boolean(picture().ok && (picture().config || (generated?.state === 'verified' && generated.yaml)));
      const tag = check.ok ? `${check.keys.length} 项差异${smartOn ? ' + 自动转 Smart' : ''}` : '尚未填写差异';
      exportBtn.textContent = fullReady ? `下载本地预览（${tag}）` : `导出配置模板（${tag}，不含节点）`;
    }
    for (const act of ['create-overlay-output', 'save-overlay-file', 'export-overlaid-yaml']) {
      const btn = root.querySelector(`button[data-act="${act}"]`);
      if (btn) {
        const locked = act === 'save-overlay-file' && !overlayEditUnlocked;
        btn.disabled = Boolean(overlayCreateBusy || busy || locked || !check.ok || (act === 'export-overlaid-yaml' && !project.template));
      }
    }
    return;
  }
  else if (fieldName === 'nodeQuery') nodeQuery = value;
  else if (fieldName === 'lineQuery') lineQuery = value;
  else if (fieldName === 'memberQuery') memberQuery = value;
  else if (fieldName === 'matrixQuery') matrixQuery = value;
  else if (fieldName === 'assignQuery' && panel?.type === 'line-assign') panel.query = value;
  else if (fieldName === 'offlineSourceId') { offlineSourceId = value; return; }
  else if (fieldName.startsWith('f-chip-input:')) {
    const rest = fieldName.slice('f-chip-input:'.length);
    const idx = rest.lastIndexOf(':');
    const fd = ensureFilterDraft(rest.slice(0, idx));
    fd.pendingInputs[rest.slice(idx + 1)] = value;
  } else if (fieldName.startsWith('f-tentry:')) {
    const rest = fieldName.slice('f-tentry:'.length);
    const idx = rest.lastIndexOf(':');
    const scope = rest.slice(0, idx);
    const path = rest.slice(idx + 1);
    const fd = ensureFilterDraft(scope);
    fd.treeInputs[path] = value;
    if (event.target.hasAttribute('data-combo-input')) {
      const comboKey = `${scope}:${path}`;
      const field = event.target.dataset.comboField;
      fd.comboOpen = comboKey;
      const menu = root.querySelector('[data-combo-menu="' + CSS.escape(comboKey) + '"]');
      if (menu) {
        const data = picture();
        const evalRes = evaluateFilterDraft(scope, fd, data);
        const rawChoices = getChoicesForField(field, evalRes.choicesFor, evalRes.sources) ?? [];
        const leaf = conditionAt(activeConditionTree(fd), path);
        menu.innerHTML = comboMenuItemsHTML({ scope, path, field, values: leaf?.values ?? [], rawChoices, query: value });
        return;
      }
    }
  } else if (panel) {
    panel[fieldName] = value;
  }
  render();
});

root.addEventListener('keydown', event => {
  if ((event.key === 'Enter' || event.key === ' ') && !event.isComposing && event.target.matches?.('[role="radio"][data-act]')) {
    event.preventDefault();
    void handle(() => runAction(event.target.dataset.act, event.target.dataset.id));
    return;
  }
  if (event.target.hasAttribute?.('data-combo-input') && !event.isComposing) {
    const comboKey = event.target.dataset.comboInput;
    const idx = comboKey.lastIndexOf(':');
    const scope = comboKey.slice(0, idx);
    const path = comboKey.slice(idx + 1);
    const fd = ensureFilterDraft(scope);
    const menu = root.querySelector('[data-combo-menu="' + CSS.escape(comboKey) + '"]');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!menu) {
        fd.comboOpen = comboKey;
        pendingFocusField = `f-tentry:${comboKey}`;
        render();
        return;
      }
      const opts = [...menu.querySelectorAll('.combo-option')];
      if (!opts.length) return;
      const cur = opts.findIndex(el => el.classList.contains('active'));
      const next = event.key === 'ArrowDown' ? (cur + 1) % opts.length : (cur <= 0 ? opts.length - 1 : cur - 1);
      opts.forEach((el, i) => el.classList.toggle('active', i === next));
      opts[next].scrollIntoView({ block: 'nearest' });
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const targetOpt = menu?.querySelector('.combo-option.active') ?? menu?.querySelector('.combo-option');
      if (targetOpt) {
        const val = targetOpt.dataset.optVal;
        const leaf = conditionAt(activeConditionTree(fd), path);
        if (leaf && Array.isArray(leaf.values)) {
          if (leaf.values.includes(val)) leaf.values = leaf.values.filter(v => v !== val);
          else if (leaf.values.length < 50) leaf.values.push(val);
          fd.treeInputs[path] = '';
          fd.lastRemoved = null;
          fd.comboOpen = '';
          pendingFocusField = `f-tentry:${comboKey}`;
          render();
        }
      }
      return;
    }
    if (event.key === 'Escape') {
      if (fd.comboOpen) {
        event.preventDefault();
        fd.comboOpen = '';
        render();
      }
      return;
    }
    if (event.key === 'Backspace' && !event.target.value) {
      const leaf = conditionAt(activeConditionTree(fd), path);
      if (leaf?.values?.length) {
        event.preventDefault();
        const valIdx = leaf.values.length - 1;
        const [removed] = leaf.values.splice(valIdx, 1);
        fd.lastRemoved = { path, index: valIdx, value: removed };
        pendingFocusField = `f-tentry:${comboKey}`;
        render();
      }
      return;
    }
  }
  if (event.key === 'Enter' && !event.isComposing && event.target.dataset?.chipEnter) {
    event.preventDefault();
    const spec = event.target.dataset.chipEnter;
    const colon = spec.indexOf(':');
    const act = spec.slice(0, colon);
    const id = spec.slice(colon + 1);
    void handle(() => runAction(act, id));
  }
});

root.addEventListener('toggle', event => {
  const target = event.target;
  if (!(target instanceof HTMLDetailsElement)) return;
  if (Object.hasOwn(target.dataset, 'groupUsage')) groupUsageOpen[target.dataset.groupUsage] = target.open;
  if (Object.hasOwn(target.dataset, 'templateRules')) templateRulesOpen = target.open;
  if (Object.hasOwn(target.dataset, 'stalePanel')) staleOpen = target.open;
  if (target.dataset.engDetails === 'nf') engineStudio.nfAdvancedOpen = target.open;
  if (target.dataset.engDetails === 'ip') engineStudio.ipAdvancedOpen = target.open;
}, true);

root.addEventListener('compositionend', event => event.target.dispatchEvent(new Event('input', { bubbles: true })));

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    const openTips = root.querySelectorAll('.help-wrap.open');
    const focusedHelp = document.activeElement?.closest?.('.help-wrap');
    if ((openTips.length || focusedHelp) && !panel) {
      for (const tip of openTips) {
        tip.classList.remove('open');
        tip.querySelector('button[data-help-toggle]')?.setAttribute('aria-expanded', 'false');
      }
      if (focusedHelp) document.activeElement.blur();
      return;
    }
    if (panel) {
      event.preventDefault();
      if (panel.type === 'api-secrets' && panel.saving) handleBackdropClick();
      else close();
    }
    return;
  }
  if (panel && event.key === 'Tab') {
    const controls = [...root.querySelectorAll('.drawer :is(button, input, select, summary, textarea):not(:disabled)')];
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    if (document.activeElement === boundary) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  }
});

window.addEventListener('pagehide', () => {
  if (autoDraftTimer) void persistAutoLocalDraft();
});
window.addEventListener('beforeunload', event => {
  if (autoDraftTimer) void persistAutoLocalDraft();
  const opActive = Boolean((panel?.type === 'api-secrets' && panel.saving) || activeOpsDraft()?.saving || activeOpsDraft()?.upgradeApplying || activeOpsDraft()?.upgradeRollingBack);
  if (busy || dirty() || stagedReasons().length || needsPair() || opActive) {
    event.preventDefault();
    event.returnValue = '';
  }
});

render();
if (online) void handle(() => connect(false));
