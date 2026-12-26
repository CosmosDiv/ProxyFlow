import { collectTemplateRules } from '../references.mjs';
import { byteSize, maxBackupBytes, maxInputBytes, parseBackup, parsePolicy, parseTemplate, writeConfig } from '../data.mjs';
import { digestIdentity } from '../identity.mjs';
import { builtinNames, builtinResources } from '../outbounds.mjs';
import { conditionPredicate } from '../conditions.mjs';
import { connectionMode, sourceIdsOf, withNativePaths } from '../resources.mjs';
import { derivedName } from '../workbench.mjs';
import { isStandard } from '../standard.mjs';
import { classifyNotice } from '../quality.mjs';
import { sortMemberNames } from '../sort.mjs';
import { nativeDefaultBytes, nativeFileRequestBytes, nativeWorkspace } from './substore.mjs';
import { asWorkbench, effectiveSnapshot, emptySnapshot, evaluate, freshPolicy, mergedNoticeObservations, parseNodeFile, readInspectionSnapshot, readSnapshot, resourceView, sortNodesForList, verifyTemplate } from './project.mjs';
import { adjustMember, changePolicy, groupLayout, membership, updateGroup } from './actions.mjs';
import { backupForSave, policyForExport, policyForSave, prepareProject, requirePolicy, restoreProject, stringify, stripSnapshotExitIps } from './persistence.mjs';
import { addNodeSource, planTemplateImport, resolveImportReference } from './standard-import.mjs';
import { buildPortableTemplate, buildProviderTemplate } from '../portable-template.mjs';
import {
  PLATFORM_OVERLAY_PRESETS,
  applyPlatformOverlay,
  extractPlatformOverlay,
  openClashOverlay,
  validatePlatformOverlay,
} from '../platform-overlay.mjs';
import { button as b, card, entityMark, esc, field, fileInput, icon, iconButton, input, propRow, renderDisplayNameHtml, section, select, textarea, title } from './draw.mjs';
import { activeConditionTree, applyQualityPresetToDraft, comboMenuItemsHTML, conditionAt, describeRule, detectQualityPreset, ensureUnifiedDraft, filterChoicesByQuery, filterTree, getChoicesForField, hasIncompleteTree, hasPendingEntryText, inlineFilterHTML, openFilter, toggleAdvancedFilter, updateCondition } from './filter.mjs';
import { describePruneReference, missingReferences, previewConnectionMigration, pruneLine, pruneMissingReference, rebind } from './rebind.mjs';
import { changesHTML, entity, isEffectiveResource, isGroupMember, referenceEntity, resourceName, workspaceChanges } from './changes.mjs';
import { categorizeDiagnostics, diagnosticHTML, referencesHTML, feedbackText, userFailure } from './feedback.mjs';
import { generationMatches, outputPreview, snapshotState } from './output.mjs';
import { clearLocalDraft, clearPairJournal, createLocalDraft, localDraftMatchesWorkspace, localWorkspaceKey,
  policyForLocalDraft, readLocalDraft, readPairJournal, writeLocalDraft, writePairJournal } from './local-state.mjs';
import { createHistory, extractEditState, pushHistory, restoreToStep, undoLast } from './history.mjs';
import { helpTip } from './terms.mjs';
import { assignmentError, diagnosePickerBatch, memberIdentityLimit, memberRestriction, newBlockingErrors as newErrorDiagnostics,
  declaredLineGroupNames, groupUsage, lineDirectGroups, lineFrontGroup, lineGroupEligibility, nodeUsage, pausedMembersInGroup, pauseReasonLabels, planLineGroupAssignment, resolveTemplateRuleSnapshot, templateRuleSnapshot } from './usage.mjs';
import {
  applyEngineActionToPolicy,
  applyEngineFieldToPolicy,
  buildApiSecretsTemplate,
  collectApiSecretsSubmission,
  createApiSecretsDraft,
  createEngineStudioState,
  hasApiSecretsPendingChanges,
  nodeGradeKey,
  renderApiSecretsModal,
  renderEngineInstallDiagnosticsHTML,
  renderEngineStudioPage,
  renderNodeListQualityBadge,
  renderNodeQualityReportHTML,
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
let notice = '';
let busy = false;
let generated = null;
let pendingGeneration = null;
let pendingFocusField = '';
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
let lastNoticeKey = '';
let noticeTimer = null;
let noticeHovered = false;
const engineStudio = createEngineStudioState();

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
  else if (item.globalAllowed) parts.push('豁免全局');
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

function commitEdit(next, meta = {}, message = '已应用修改，待保存') {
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
  notice = message;
  render();
}

function applyResourceUpdate(next, message, resetBaselineLabel = null) {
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
  notice = message;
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
  notice = `已定位到「${entry.label}」，请点击应用或放弃修改。`;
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
  } else if (entry.kind === 'node-name') {
    delete inlineNodeNameDraft[entry.nodeKey];
  }
}

function stagedReasons() {
  return stagedEntries().map(e => e.label);
}

function guardStaged(actionLabel = '继续操作', afterAction = null) {
  const pending = stagedEntries();
  if (!pending.length) return false;
  notice = `请先应用或放弃当前暂存编辑（${pending.map(e => e.label).join('、')}），再${actionLabel}。`;
  if (afterAction === 'save' || afterAction === 'draft-save') {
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
    notice = [userFailure(error)];
  }
}

function resolvePending(settings, name) {
  const remaining = settings.pendingImport?.filter(group => group !== name) ?? [];
  if (remaining.length) settings.pendingImport = remaining;
  else delete settings.pendingImport;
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
    (project.importSummary ? `<div class="mt2">${b('查看模板导入影响', 'import-report', '', 'sm')}</div>` : '') +
    (saved.template && pending.length && project.importBaseline
      ? `<details class="panelbox"><summary>相对已保存输入的影响</summary>${changesHTML(changeSummary(saved, project))}</details>` : '');
}

const baselineOf = ({ policy, template, baseText, sources, snapshot, templateLabel }) =>
  ({ policy, template, baseText, sources, snapshot, templateLabel });

async function applyTemplate(review) {
  const { next, ...summary } = review.plan;
  const previous = manualBase();
  const baseline = JSON.stringify(previous.policy) === JSON.stringify(project.policy) ? next :
    (await planTemplateImport({ ...project, policy: previous.policy }, review.raw, review.options)).next;
  panel = null;
  templateCandidateBaseline = review.remoteBaseline ?? null;
  templateText = null;
  focusedRuleId = '';
  templateStatus = current ? '已应用为当前会话候选 · 需成对保存至远程后生效' : '已应用为当前编辑模板 · 可在订阅输出导出';
  pairDownloadConfirmed = false;
  resetStagedInputs();
  const applied = {
    ...next,
    importBaseline: baselineOf(baseline),
    importDetails: summary.details,
    importSummary: { ...summary, extracted: review.extracted },
  };
  if (review.extracted) {
    applyResourceUpdate(
      applied,
      '已应用基础 YAML 候选并提取离线来源（编辑历史基线已重置）· 尚未保存',
      '导入模板并提取节点来源后的基线',
    );
    return;
  }
  commitEdit(applied, {
    title: '应用 YAML 模板候选',
    target: review.options.label || 'YAML 模板',
    detail: `新增 ${summary.addedGroups.length} 组 · 移除 ${summary.removedGroups.length} 组`,
  }, '已应用基础 YAML 候选 · 尚未保存');
}

async function stageTemplateText(text, label = '在线模板编辑', remoteBaseline = null, groupMappings = {}) {
  const raw = parseTemplate(text);
  if (!Array.isArray(raw?.['proxy-groups'])) throw new Error('E_TEMPLATE_STRUCTURE');
  const options = { label, text, online: !!current, groupMappings };
  const plan = await planTemplateImport(project, raw, options);
  panel = {
    type: 'template-review',
    center: true,
    raw,
    options,
    same: project.template && await digestIdentity(project.template) === await digestIdentity(raw),
    plan,
    remoteBaseline,
    parent: null,
  };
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
    notice = templateStatus;
    return;
  }
  templateStatus = '发现 Sub-Store 外部模板修改 · 等待兼容性检查';
  await stageTemplateText(pair.templateFile.content, fileLabel(pair.templateFile), pair);
}

function templateImpact(plan) {
  return `<div class="stack-sm"><p><b>${plan.addedGroups.length}</b> 个新增组 · <b>${plan.removedGroups.length}</b> 个移除组 · <b>${plan.clearedSettings}</b> 个组的原方案设置待重建</p>` +
    (plan.addedGroups.length ? `<p class="small">新增组 · ${esc(plan.addedGroups.join('、'))}</p>` : '') +
    (plan.removedGroups.length ? `<p class="small">移除 · ${esc(plan.removedGroups.join('、'))}</p>` : '') +
    (plan.renamedGroups?.length ? `<p class="small">明确迁移 · ${plan.renamedGroups.map(([a, bName]) => esc(a) + ' → ' + esc(bName)).join('、')}</p>` : '') +
    (plan.referenceChanges ?? []).map(({ parent, child, target }) =>
      `<p class="small">${target === null ? '移除子组引用' : '迁移子组引用'} · ${esc(parent)} → ${esc(child)}${target === null ? '' :
        target === child ? '（保留别名）' : '，改为 ' + esc(target)}</p>`).join('') +
    (plan.referenceWarnings ?? []).map(text => `<p class="small pendingtext">${esc(text)}</p>`).join('') +
    (plan.unbound.length ? `<p class="small pendingtext">组前置需重新绑定 · ${esc([...new Set(plan.unbound)].join('、'))}</p>` : '') +
    (plan.providers ? `<p class="small">移除 ${plan.providers} 个节点 Provider 的声明及独立更新、覆盖和健康检查。按组处置受影响的成员。</p>` : '') +
    (plan.staticCount ? `<p class="small">${plan.staticCount} 个原始节点从模板移除。${plan.extracted ? '已选为独立离线来源。' : '使用工作区独立资源核对。'}</p>` : '') +
    (plan.legacyRules ? '<p class="small">旧工作流曾自动追加 MATCH,REJECT。当前候选保留模板规则原文，不会自动追加；需要拒绝兜底时，请在模板中明确设置。</p>' : '') +
    (plan.nativeNames.length ? `<p class="small">原生字段按名称引用 · ${esc(plan.nativeNames.join('、'))}。</p>` : '') +
    plan.details.map(detail => `<details class="panelbox"><summary>${esc(detail.group)} · ${detail.reason || detail.missing.length ? '待处置' :
      detail.converted ? '可转换为自动条件' : detail.count ? detail.count + ' 项显式成员' : '清理未生效字段'}</summary>
      ${detail.automatic.length ? `<p class="small mt1">${esc(detail.automatic.join('、'))}</p>` : ''}
      ${detail.reason ? `<p class="small mt1">${esc(detail.reason)}</p>` : ''}
      ${detail.converted ? '<p class="small mt1">按当前独立资源更新，保持区分大小写及原名称顺序规则。</p>' : ''}
      ${detail.bound.map(ref => `<p class="small mt1">将绑定 ${esc(ref.name)} · ${esc(ref.sources.join('、') || '来源未知')}</p>`).join('')}
      ${detail.missing.length ? `<p class="small mt1">待绑定 · ${esc(detail.missing.map(ref => ref.name).join('、'))}</p>` : ''}</details>`).join('') + '</div>';
}

const diagnosticList = (items, data) => diagnosticHTML(items, data).trim();
const canOpen = resource => ['node', 'line', 'group'].includes(resource?.kind);
const privateFiles = '完整 YAML、备份、草稿及原生文件可能包含订阅地址、连接凭据、DNS 配置或管理密钥，请私密保管。';
const singleEditor = '同一工作区请由一人使用一个页面编辑，期间停用其他写入工具。预检和读回无法防止并发覆盖。';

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

function frontChoice(item, owner, data) {
  if (item.reason || item.role === 'landing' || item.id && item.id === owner || item.kind === 'line' || item.kind === 'builtin') return '不可作为固定前置';
  if (item.kind === 'node' && !item.id) return '此协议缺少稳定身份';
  const seen = new Set();
  const dialers = new Map(data.dialers);
  const queue = [{ member: item, path: [named(item)] }];
  for (let i = 0; i < queue.length; i++) {
    const { member, path } = queue[i];
    if (!member) return `前置路径含不可用成员（路径：${path.join(' → ')}）`;
    if (member.kind === 'builtin') {
      const prev = path.length >= 2 ? data.activeByName.get(path[path.length - 2]) : null;
      if (prev?.kind === 'group' && prev.emptyFallback === member.name) {
        return `前置路径含空组兜底「${member.name}」（路径：${path.join(' → ')}）`;
      }
      return `前置路径含内置出站「${member.name}」（路径：${path.join(' → ')}）`;
    }
    if (member.reason || ['direct', 'reject', 'dns', 'rematch'].includes(member.protocol) || (member.id && member.id === owner)) {
      return `前置路径含不可用成员「${named(member)}」（路径：${path.join(' → ')}）`;
    }
    if (seen.has(member.key)) continue;
    seen.add(member.key);
    if (member.kind === 'group') {
      if (member.dynamic) return `前置路径含动态策略组「${member.name}」（路径：${path.join(' → ')}）`;
      if (!member.members.length) {
        if (path.length > 1 && member.emptyFallback) {
          return `前置路径含空组兜底「${member.emptyFallback}」（路径：${path.join(' → ')} → ${member.emptyFallback}）`;
        }
        return path.length === 1
          ? '前置组需要可核对的固定成员'
          : `前置路径含空策略组「${member.name}」（路径：${path.join(' → ')}）`;
      }
      for (const nextName of member.members) {
        queue.push({ member: data.activeByName.get(nextName), path: [...path, nextName] });
      }
    } else {
      const target = dialers.get(named(member));
      if (target) queue.push({ member: data.activeByName.get(target), path: [...path, target] });
    }
  }
  return '';
}

function filteredProject(scope, rule) {
  return changePolicy(project, (_policy, settings) => {
    if (scope.startsWith('group:')) {
      const groupName = scope.slice(6);
      if (rule) membership(settings, groupName).rule = rule;
      else if (settings.memberships?.[groupName]) delete settings.memberships[groupName].rule;
    } else if (rule) settings.globalRule = rule;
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
          keepLabel: obs.globalAllowed ? '保留（例外放行）' : obs.mergedSourceMatch ? '保留（合并来源命中）' : '保留',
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

function classifyToastNotice(msg) {
  if (!msg) return { tone: 'info', autoHideMs: 0 };
  if (Array.isArray(msg)) {
    const hasError = msg.some(item => item?.severity === 'error');
    return { tone: hasError ? 'error' : 'warn', autoHideMs: 0 };
  }
  const text = String(msg);
  if (/失败|错误|阻断|冲突|拒绝|不能|无法|403|未通过|不匹配|中止|中断/.test(text)) {
    return { tone: 'error', autoHideMs: 0 };
  }
  if (/超时|后台仍在|待核对|请先|尚未|暂停|已跳过|暂存|需保存/.test(text)) {
    return { tone: 'warn', autoHideMs: 0 };
  }
  if (/^正在/.test(text)) {
    return { tone: 'info', autoHideMs: 0 };
  }
  if (/后台正式生成已完成|后台节点检测已完成|已生成完整 YAML|已同步至 Sub-Store/.test(text)) {
    return { tone: 'good', autoHideMs: 10000 };
  }
  if (/已完成|已就绪|已生成|已保存|已创建|新建独立|已同步|已恢复|已应用|已更新|已切换|已置顶|已取消置顶|已加入|已将|已复制|已导出|已清除|已卸载|已撤销|已回到|已读取|已连接|已载入/.test(text)) {
    return { tone: 'good', autoHideMs: 6000 };
  }
  return { tone: 'info', autoHideMs: 6000 };
}

function syncNoticeTimer(autoHideMs) {
  const key = notice ? (typeof notice === 'string' ? notice : JSON.stringify(notice)) : '';
  if (key === lastNoticeKey) return;
  lastNoticeKey = key;
  if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
  if (key && autoHideMs > 0) {
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      if (!noticeHovered && lastNoticeKey === key) {
        notice = '';
        lastNoticeKey = '';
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
    ? `<div class="run-log-list" data-testid="run-log-list" data-run-id="${esc(pg.requestId)}" tabindex="0" aria-label="本次运行日志">${pg.logs.map(entry => {
      const t = entry.t ? new Date(entry.t).toLocaleTimeString('zh-CN') : '';
      return `<div class="run-log-item"><span class="run-log-time">${esc(t)}</span><span>${esc(entry.text)}</span></div>`;
    }).join('')}</div><button type="button" class="btn ghost sm mt1" hidden data-act="latest-run-log">跳到最新日志</button>`
    : '';
  const pct = pg.completed ? 100
    : pg.phase === 'compiling' ? 92
    : pg.phase === 'intel' ? (pg.total > 0 ? Math.min(88, 55 + Math.round((pg.done / pg.total) * 33)) : 65)
    : pg.phase === 'eip' ? (pg.total > 0 ? Math.min(54, 15 + Math.round((pg.done / pg.total) * 39)) : 25)
    : 10;

  if (pg.failed) {
    return `<div class="bg-wait-card failed" data-testid="bg-generation-card" role="alert">
      <div class="row between wrap">
        <strong>${pg.kind === 'refresh-nodes' ? '后台节点刷新未成功' : '正式订阅生成未成功'}</strong>
        <span class="badge error">${esc(pg.errorCode || '执行失败')}</span>
      </div>
      <p class="small">${esc(pg.message || (pg.errorCode ? feedbackText(pg.errorCode) : 'Sub-Store 后台执行中止，请核对订阅来源与配置检查。'))}</p>
      ${logsHtml}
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
      ? (pg.nodesReady ? `节点刷新已于 ${doneClock} 自动同步至本页` : `节点刷新已于 ${doneClock} 完成并写入缓存`)
      : '正式订阅已同步至 Sub-Store，立即可用';
    const readyDesc = pg.platform ? '已生成完整配置，可导入 OpenClash。' : pg.kind === 'refresh-nodes'
      ? (pg.message || (pg.nodesReady
        ? '后台检测已完成，最新节点数据已自动同步到当前页面（未保存的编排修改已保留）。'
        : '后台检测已落盘缓存；点击下方按钮即可从缓存读取最新节点到当前页面。'))
      : `修订 ${saved.policy.revision}${countText} · 已于 ${doneClock} 写入 Sub-Store 输出文件「${outFileName}」。现在可直接去 Sub-Store「同步」推送，或在客户端刷新订阅${pg.yamlReady ? '；完整 YAML 也已同步到本页，可直接下载或预览' : ''}。`;
    const collapsedLogsHtml = logCount
      ? `<details class="run-log-details"><summary>查看本次运行日志（${logCount} 条）▾</summary>${logsHtml}</details>`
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
        <strong>${pg.kind === 'refresh-nodes' ? '正在执行节点刷新与 IP 检测…' : '正在生成正式订阅…'}</strong>
        <span class="badge info">实时同步进度中</span>
      </div>
      <div class="run-progress-track"><div class="run-progress-fill" style="width:${pct}%"></div></div>
      <p class="small">${esc(pg.message || `于 ${startedLabel} 发起，正在向 Sub-Store 读取进度与日志（每 4 秒自动刷新）…`)}</p>
      ${logsHtml}
    </div>`;
  }
  return `<div class="bg-wait-card" data-testid="bg-generation-card" role="status">
    <div class="row between wrap">
      <strong>${pg.trackingUnavailable ? '正在重新连接 Sub-Store' : '等待确认后台结果'}</strong>
      <span class="badge warn">${pg.autoPoll ? '持续自动追踪中' : '已暂停自动追踪'}</span>
    </div>
    <div class="run-progress-track"><div class="run-progress-fill" style="width:${pct}%"></div></div>
    <p class="small">于 ${esc(startedLabel)} 发起的${pg.kind === 'refresh-nodes' ? '节点刷新' : '正式生成'}的网页请求已断开（例如网关等待超时）。核实后台结果后会自动更新。</p>
    ${pg.message ? `<p class="small"><strong>最新进度${lastCheckLabel ? '（' + esc(lastCheckLabel) + ' 同步）' : ''}：</strong>${esc(pg.message)}</p>` : ''}
    ${logsHtml}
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
          <div class="small mt1">当前 Sub-Store 组合「${esc(current.active.collection)}」缺少启用中的 ProxyFlow 脚本操作（可能未安装、已禁用，或在未刷新的 Sub-Store 前端编辑组合时被覆盖）。节点将缺少 IP 质量评分、命名标准化与免测标记。${canRepair ? ' 点击右侧按钮可从服务端备份无损恢复（严格保留当前全部订阅来源与密钥绑定）。' : ''}</div>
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
  const acceptedCount = pool.filter(item => !item.reason).length;
  const ratedCount = pool.filter(item =>
    item.detection?.status === 'exempt' ||
    (item.detection?.status === 'ok' && item.attributes?.grade && item.attributes.grade !== 'unknown')
  ).length;
  const globalRule = project.policy.workbench?.globalRule;
  const preset = detectQualityPreset(globalRule);
  if (pool.length > 0 && acceptedCount === 0 && ratedCount === 0 && globalRule) {
    const canRelax = preset === 'clean-moderate';
    banners.push(`<div class="path warn-banner" data-testid="zero-rated-filter-banner" role="alert">
      <div class="row between wrap">
        <div class="grow">
          <strong>全部 ${pool.length} 个节点均无 IP 质量评分，已被当前全局筛选全部排除</strong>
          <div class="small mt1">这通常是因为组合中的命名与检测脚本未执行、尚未完成首次检测，或脚本在 Sub-Store 前端被覆盖。系统不会静默放行未检测节点；请先检查组合脚本并重新生成，或临时切回「排除高风险」（保留未检测节点）以便继续编排。</div>
        </div>
        <div class="row wrap">
          ${canRelax ? b('一键切回「排除高风险」', 'quick-relax-quality', '', 'primary sm') : b('调整全局筛选', 'node-sub', 'filter', 'sm')}
          ${b('前往命名与检测', 'view', 'engine', 'ghost sm')}
        </div>
      </div>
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
    const moreText = failingSources.length > 1 ? `（另有 ${failingSources.length - 1} 个来源同理）` : '';
    banners.push(`<div class="path warn-banner" data-testid="source-timeout-banner" role="status">
      <div class="row between wrap">
        <div class="grow">
          <strong>订阅来源「${esc(topSrc)}」大面积出口探测未通（${topStat.failed} / ${topStat.total} 个节点未取得出口 IP）${moreText}</strong>
          <div class="small mt1">常见原因：该机场为国内中转或限制海外服务器连接，Sub-Store 所在服务器无法与节点建立探测通道（您在本地客户端通常仍可正常使用）；系统已启用跨区抽样熔断与 6 小时退避缓存避免反复空等。若确认该来源本地可用，可一键加入免测保护（跳过主动探测并允许进入策略组）。</div>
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
  const statusShowingError = Array.isArray(notice) && notice.length > 0;
  const opHint = nodeOperation?.state === 'loading' ? '正在获取订阅节点…' :
    nodeOperation?.state === 'background' ? '网页请求已断开，正在确认后台刷新结果' :
      nodeOperation?.state === 'failed' && !statusShowingError ? '最近一次获取失败，已保留当前节点和未保存的修改' : '';
  return `<div class="stack-sm">
    <div class="data-bar">
      <div class="grow">
        <div class="data-bar-title">当前编辑节点 · ${isRefresh ? '本页刷新获取' : '上次成功快照'}${current ? ' ' + helpTip('nodeRefresh', 'bar') : ''}</div>
        <div class="small mt1">${observations} 条来源记录 · ${data.nodes.length} 个去重节点 · ${acceptedCount} 个已保留 · ${esc(snapshotLabel())}${isRefresh ? ' · 关闭页面后不保留' : ''}</div>
        ${data.namingPreviewChanged ? '<div class="small mt1 info-text" data-testid="naming-preview-banner">当前显示「命名与检测」最新命名预览 · 保存方案并生成正式订阅后生效</div>' : ''}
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
        <span class="small">日常刷新默认复用 L1–L3 缓存；仅当怀疑批量换 IP 或需要彻底重算时按需使用（单个节点可在详情「IP 体检报告」右上角点「重测此节点」）。</span>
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
    <span class="small">查看完可一键返回原位置</span>
  </div>`;
}

function groupPage(data, group) {
  const filteredGroups = data.groups.filter(item =>
    match(item.name, groupQuery) && (groupType === 'all' || item.type === groupType));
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
        item.frontEmptyFallback ? '空前置组 · REJECT 兜底' : item.role === 'front' ? '前置专用' : item.emptyFallback ? '空组 · 生成兜底' : '',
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
      <div class="page-head"><div><h2>策略组</h2><p>维护策略组成员、自动筛选、排序与出站用途。</p></div></div>
      <div class="card"><div class="empty">请先在「YAML 模板」导入模板或在「系统设置」连接 Sub-Store 工作区。</div></div>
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
    const inAuto = Boolean(resource?.id && autoIds.has(resource.id));
    const inManual = resource?.id ? manualNodeIds.has(resource.id) : fixedSet.has(name);
    const kindLabel = resource?.kind === 'builtin' ? '内置出站' : resource?.kind === 'group' ? '策略组' : resource?.kind === 'line' ? '链式线路' : '节点';
    const sourceTag = inAuto && inManual ? '自动匹配 · 已固定在此组' : inAuto ? '自动添加' : '手动添加';
    const extra = resource?.kind === 'node' ? from(resource) : resource?.description ?? '';
    return { resource, inAuto, inManual, kindLabel, sourceTag, extra, limit: memberIdentityLimit(resource) };
  };

  const allEntries = group.members.map((name, index) => ({ name, index, ...memberInfo(name) }));
  const autoCount = allEntries.filter(entry => entry.inAuto).length;
  const manualCount = allEntries.filter(entry => entry.inManual).length;
  const isFixedKind = resource => resource?.kind === 'group' || resource?.kind === 'builtin';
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
  const fixedAllEntries = allEntries.filter(entry => isFixedKind(entry.resource));
  const nodeAllEntries = allEntries.filter(entry => !isFixedKind(entry.resource));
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
    grade: '按 IP 质量优先自动排列（新增节点自动归位）· 点置顶可固定前排而不破坏自动排序',
    source: '按来源分组自动排列（新增节点自动归位）· 点置顶可固定前排而不破坏自动排序',
  };
  const visibleEntries = allEntries.filter(entry => {
    const searchHaystack = [entry.name, entry.resource?.providerName, ...(entry.resource?.providerNames ?? [])].filter(Boolean).join(' ');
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
      ? `前置专用组用于隔离「仅前置」节点，组内仅允许放节点或其他前置专用组。若需在组内嵌套 Proxy / HK 等普通策略组作为前置，请切回「不限制（普通策略组）」（普通策略组同样可被链式线路选作前置）。${group.type !== 'select' ? ' 当前为自动测速/智能优选类型，会向测速地址发起探测；若前置为无法联网的封闭内网专线，建议改用「手动选择」。' : ''}`
      : '普通策略组同样可被链式线路选作前置（含自动优选与智能优选），且可自由嵌套 Proxy / 地区等其他普通策略组；仅在需要隔离「仅前置」节点时才切为「前置专用」。'}</div>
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
  const usageOpen = Object.hasOwn(groupUsageOpen, group.name) ? groupUsageOpen[group.name] : usage.total <= 8;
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
        ? `<span class="badge warn">已暂停 · ${esc(pauseReasonLabels[line.pauseReason] ?? '依赖未生效')}</span>`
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
    ? `<div class="pad-sm small pendingtext">注意：模板中有 ${usage.unverifiable.length} 条无法自动判定出站目标的规则（如非受支持规则类型），未计入以上直接引用统计；以上仅统计 rules 与 sub-rules 中的已确认直接目标，不推断 DNS 或运行期流量走向。</div>`
    : `<div class="pad-sm small">仅统计当前已应用编排中的直接引用（rules、sub-rules、上级策略组与前置绑定线路），不代表客户端当前选择或实际流量连通性。</div>`;
  const usageCardHtml = `<details class="card usage-card" data-group-usage="${esc(group.name)}" ${usageOpen ? 'open' : ''}>
    <summary>
      <div class="row"><span>使用位置</span><span class="badge">${usage.total}</span></div>
      <div class="row"><span class="small">${esc(usageParts.join(' · ') || '暂无直接引用')}</span><span class="usage-chevron">${icon('down')}</span></div>
    </summary>
    ${usageRowsHtml}
    ${usageNoteHtml}
  </details>`;

  const autoSummary = group.dynamic ? '由 Mihomo 原生筛选执行' :
    currentRule ? `已启用 · 预计匹配 ${autoIds.size} 个节点${autoIds.size !== autoCount ? ` · 实际自动成员 ${autoCount} 个` : ''}` :
    group.setting?.match?.anyOf.length ? '旧版属性选择器' : '未启用 · 仅手动添加';

  const autoPanelBody = `<div class="pad-sm stack">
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
          ? '<div class="path info-banner">当前未限制匹配范围：将加入全部符合本组出站用途的节点（不含内置出站及其他策略组）。</div>' : ''}
      ` : '<p class="small">关闭自动添加后仅解除自动匹配关系；已固定在此组的成员与人工排除记录不受影响。</p>'}
      <div class="row between wrap">
        <span class="small">应用后更新下方实际成员，不写入远端。</span>
        <div class="row wrap">
          ${b('放弃修改', 'f-cancel', scope, 'ghost', !filterDirty)}
          ${b('应用设置', 'f-apply', scope, 'primary', !filterDirty || (autoEnabled && !evalFilter?.valid))}
        </div>
      </div>
    </div>` : ''}
  </div>`;

  const renderMemberRow = (entry, { moveAction = 'member-move', moveIndex = entry.index, moveMax = group.members.length - 1, disableUp = moveIndex <= 0, disableDown = moveIndex >= moveMax, pinMode = 'auto' } = {}) => {
    const canReorder = !group.dynamic && !unstableOrder && moveMax > 0;
    const isNodeLike = !isFixedKind(entry.resource) && Boolean(entry.resource?.id);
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
    return `<div class="item" data-anchor="member:${esc(entry.name)}">
      <span class="member-index">${entry.index + 1}</span>
      ${memberSymbol ? `<span class="symbol">${memberSymbol}</span>` : ''}
      <div class="grow">
        <div class="name" title="${esc(entry.name)}">${canOpen(entry.resource)
          ? `<button type="button" class="name-link" data-act="open" data-id="${esc(entry.resource.key)}" title="点击查看详情：${esc(entry.name)}">${nameHtml}</button>`
          : nameHtml}</div>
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
  const fixedVisibleEntries = partitionedMembers ? visibleEntries.filter(entry => isFixedKind(entry.resource)) : [];
  const pinnedVisibleEntries = partitionedMembers ? visibleEntries.filter(entry => entry.resource?.id && pinnedSet.has(entry.resource.id)) : [];
  const unpinnedVisibleEntries = partitionedMembers ? visibleEntries.filter(entry => !isFixedKind(entry.resource) && !(entry.resource?.id && pinnedSet.has(entry.resource.id))) : [];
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
    ${allEntries.length ? '当前筛选范围没有匹配成员' : `
      <strong>暂无成员</strong>
      <p class="small mt1">${groupDiagErrors.length
        ? '该策略组存在编排阻断问题，请先前往「配置检查」处理。'
        : group.frontEmptyFallback
          ? '当前无可用前置成员；生成订阅时将派生唯一 REJECT 拒绝新流量，有效前置恢复后自动取消。'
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
    ${currentSortMode === 'custom' && fixedAllEntries.length && nodeAllEntries.length ? '<div class="small muted">当前为自定义顺序（支持策略组与节点自由混排）；在上方排序下拉切换为自动排序可恢复分组置顶并让新增节点自动归位。</div>' : ''}
    ${unstableOrder ? '<p class="small pendingtext">组内有无稳定身份的节点，无法保存该组人工排序。</p>' : ''}
  </div>
  ${membersListHtml}
  ${pausedInGroup.length ? `<div class="pad-sm section"><details class="refs" open><summary>暂未生效（${pausedInGroup.length}）· 不计入实际成员</summary>
    <div class="mt1">${pausedInGroup.map(line => actionRow(named(line),
      `${pauseReasonLabels[line.pauseReason] ?? '依赖未生效'} · 原身份恢复后自动加入`, 'line',
      b('查看线路', 'open-line', line.key, 'ghost sm'))).join('')}</div>
  </details></div>` : ''}
  ${group.setting?.exclude?.length ? `<div class="pad-sm section"><details class="refs"><summary>人工排除（${group.setting.exclude.length}）</summary>
    <div class="mt1">${group.setting.exclude.map(id => actionRow(named(data.byKey.get(id)) || '暂未出现的节点', '已从自动匹配排除', 'node', b('取消排除', 'unexclude', id, 'ghost sm'))).join('')}</div>
  </details></div>` : ''}`;

  return `<div class="page">
    ${navReturnBarHTML()}
    <div class="page-head">
      <div><h2>策略组</h2><p>维护策略组属性、使用位置、自动添加条件、手动成员与统一排序。</p></div>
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
        ${usageCardHtml}
        ${pendingImport ? card('原成员待处置', `<div class="pad-sm stack-sm">
          <p class="small">${esc(originalDetail?.reason ?? '请核对原模板成员与当前成员设置。')}</p>
          ${originalDetail?.missing?.length ? `<p class="small">待绑定 · ${esc(originalDetail.missing.map(ref => ref.name).join('、'))}</p>` : ''}
          <div class="row wrap">
            ${originalDetail?.missing?.length ? b('核对待绑定节点', 'import-references', group.key, 'sm') : ''}
            ${b('确认使用当前成员设置', 'import-resolve', group.key, 'primary sm', !group.members.length)}
          </div>
        </div>`, '<span class="badge warn">待处置</span>') : ''}
        ${card('成员设置', autoPanelBody)}
        ${card(`实际成员 <span class="badge">${group.members.length}</span>`, membersBody)}
      </div>
    </div>
  </div>`;
}

function assignmentButton(line, assigned, compact = false) {
  if (!line.active || line.paused || line.legacy) return '';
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
      const sub = `${assigned.length ? `已加入 ${assigned.length} 个组` : '未分配'}${stateText ? ' · ' + stateText : ''}`;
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
        ? `<span class="badge warn">已暂停 · ${esc(pauseReasonLabels[selectedLine.pauseReason] ?? '依赖未生效')}</span>`
        : !selectedLine.active
          ? '<span class="badge warn">未生效</span>'
          : isFrontEmpty
            ? '<span class="badge warn">前置空组 · REJECT</span>'
            : '<span class="badge good">依赖齐全</span>';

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

    const modeDesc = selectedLine.target?.kind === 'group' ? '按前置策略组连接（前置与所属策略组独立）'
      : selectedLine.target?.kind === 'node' ? '使用固定前置节点连接（前置与所属策略组独立）' : '待重新指定前置';

    const statusBanner = frontGroupDeleted
      ? `<div class="path error-banner row between wrap"><span>前置策略组「${esc(selectedLine.target.name)}」已不存在，当前阻断正式保存与生成。</span>${b('编辑前置', 'editline', selectedLine.key, 'ghost sm')}</div>`
      : unboundTarget
        ? `<div class="path error-banner row between wrap"><span>模板迁移后原前置「${esc(unboundTarget)}」已移除，需重新选定前置或移除此线路。</span>${b('编辑前置', 'editline', selectedLine.key, 'ghost sm')}</div>`
        : selectedLine.paused
          ? `<div class="path warn-banner">${esc(pauseReasonLabels[selectedLine.pauseReason] ?? '依赖未生效')}，本次生成会跳过此线路；原前置绑定与策略组分配均保留，原有效连接身份恢复后自动启用。不会取消前置直接连接落地。</div>`
          : isFrontEmpty
            ? '<div class="path warn-banner">前置策略组当前暂无可用成员；生成时保留该前置绑定并由系统派生唯一 REJECT 拒绝新流量，有效前置恢复后自动撤销。</div>'
            : selectedLine.target?.kind === 'group'
              ? '<div class="path info-banner">客户端从前置策略组中选择节点。前置组控制连接路径，下方「所在策略组」决定哪些策略组可以选用这条线路，二者完全独立。</div>'
              : '<div class="path info-banner">此线路仅使用指定固定前置节点；该节点缺失时会暂停线路而不会自动改用其他前置或裸连落地。</div>';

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
        <p class="small mt1">${isPaused ? '线路暂停中，恢复后可分配到策略组。' : '可以同时加入多个策略组，也可以先留作备用。'}</p>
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
      <p class="small">自动识别并排除机场订阅中的配额、到期、官网、社群等公告信息条目；探测未通的代理节点保留在节点列表中，可在全局或策略组筛选中按需控制。恢复后仍按全局条件筛选，保存方案后会记住选择。</p>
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
    const substoreGuideCard = `<div class="card pad-sm ops-shortcut-card" data-testid="substore-cache-log-guide">
      <div class="grow">
        <strong class="small">定时自动运行、Bark 推送与 Sub-Store 缓存/日志建议</strong>
        <div class="small muted mt1">已统一收口至左侧「系统设置」，随时管理每日定时同步、加密 Bark 告警与缓存建议。</div>
      </div>
      <div class="row wrap">
        ${b('定时与通知', 'ops-open', 'schedule', 'sm')}
        ${b('使用指南', 'ops-open', 'guide', 'ghost sm')}
      </div>
    </div>`;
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
      ${substoreGuideCard}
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
      const allowCard = allowIds.length ? `<div data-testid="global-allow-list">${card(`豁免全局排除 <span class="badge">${allowIds.length}</span>`,
        `<div class="pad-sm stack-sm"><p class="small">以下节点已加入全局豁免名单：无论当前或未来是否符合上方全局筛选条件，都不会被自动排除（适合固定前置或主力节点）；它们仍会正常进行 IP 体检并保留真实评级。</p>${allowIds.map(allowId => {
          const found = data.byKey.get(allowId);
          const sub = found
            ? `${from(found)} · 仍保留真实 IP 质量评级`
            : '当前快照暂未出现此节点（重新出现后自动生效）';
          return actionRow(found ? named(found) : allowId, sub, 'node',
            `<div class="row wrap">${found ? b('查看', 'open', found.key, 'ghost sm') : ''}${b('取消豁免', 'toggle-global-allow', allowId, 'ghost sm')}</div>`);
        }).join('')}</div>`)}</div>` : '';
      body = `<div class="stack">${card('全局筛选条件', `<div class="pad">${inlineFilterHTML({ scope: 'global', draft: globalDraft, ...evalRes, isGroup: false })}</div>`, actions)}${allowCard}</div>`;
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

    let detailHTML = `<div class="card"><div class="empty">${toggleBtn} ${nodeSource ? '此来源暂无符合条件的节点' : '暂无通过筛选的节点'}${nodeSource ? ' ' + b('查看全部来源', 'clear-source', '', 'ghost sm') : ''}</div></div>`;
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
            ? `<span class="badge info">已豁免全局排除</span>${b('取消豁免', 'toggle-global-allow', node.id, 'ghost sm')}`
            : `<span class="badge good">已保留</span>${node.id ? b('豁免全局排除', 'toggle-global-allow', node.id, 'ghost sm', false, 'title="提前豁免全局排除：不受未来全局筛选或 IP 评分波动影响，仍保留真实 IP 评级"') : ''}`;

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
        const pausedTag = line.paused ? ` <span class="badge warn">已暂停 · ${esc(pauseReasonLabels[line.pauseReason] ?? '依赖未生效')}</span>` : '';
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
      }).join('')}</div>` : `<div class="pad-sm"><p class="small">暂未配置链式线路。${canLand ? '可为此落地节点创建链式线路并指定前置。' : '将节点用途设为「仅作为落地」或「不限制」后可创建链式线路。'}</p></div>`;

      const frontLockTip = frontLines.length && !node.reason && !isAllowlisted && node.id &&
        project.policy.workbench?.globalRule && node.detection?.status !== 'exempt'
        ? `<div class="pad-sm"><div class="path warn-banner row between wrap" data-testid="front-lock-tip"><span>此节点正用作链式固定前置；若未来 IP 评分波动被全局筛选排除，下列链式线路将自动暂停。建议提前加入全局豁免。</span>${b('豁免全局排除', 'toggle-global-allow', node.id, 'primary sm')}</div></div>`
        : '';
      const frontLinesHtml = frontLines.length
        ? frontLockTip + frontLines.map(line => {
          const assigned = lineDirectGroups(project, data, line);
          const sub = `用作此线路的固定前置${line.paused ? ` · 已暂停（${pauseReasonLabels[line.pauseReason] ?? '依赖未生效'}）` : ''}${assigned.length ? ' · 已加入 ' + assigned.map(a => a.group.name).join('、') : ' · 尚未加入策略组'}`;
          return actionRow(named(line), sub, 'line', b('查看线路', 'open-line', line.key, 'ghost sm'));
        }).join('')
        : '';

      const frontGroups = data.groups.filter(g => g.role === 'front');
      const frontRoleGuide = node.role === 'front' && !node.reason
        ? (frontGroups.length === 0
          ? `<div class="path warn-banner row between wrap" data-testid="front-no-group-banner"><span>此节点用途为「仅前置」，但当前工作区尚无「前置专用组」，因此在所有策略组中均不可选。可将目标策略组（如 <code>Front Proxy</code>）用途设为「前置专用组」，或将此节点改为「普通节点」（普通节点同样可作链式前置）。</span><div class="row wrap">${b('前往策略组设置', 'view', 'group', 'ghost sm')}${node.id ? b('改为普通节点', 'node-role-normal', node.id, 'primary sm') : ''}</div></div>`
          : `<div class="path info-banner small" data-testid="front-groups-hint">此节点用途为「仅前置」，仅可加入前置专用组（${esc(frontGroups.map(g => g.name).join('、'))}）或被链式线路选作前置，不会出现在普通策略组可选列表中。</div>`)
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
        ${node.reason === 'GLOBAL_FILTER' ? `<div class="path warn-banner row between wrap" data-testid="global-excluded-banner"><span>该节点已被全局筛选排除，当前不会加入策略组。</span><div class="row wrap">${node.id ? b('豁免全局排除', 'toggle-global-allow', node.id, 'primary sm') : ''}${b('调整全局筛选', 'node-sub', 'filter', 'ghost sm')}</div></div>` : ''}
        ${!node.reason && isAllowlisted ? `<div class="path info-banner row between wrap" data-testid="global-allow-banner"><span>已豁免全局排除：即使未来 IP 评分或全局筛选条件变化，也不会排除此节点；仍保留真实 IP 体检与评级。</span>${b('取消豁免', 'toggle-global-allow', node.id, 'ghost sm')}</div>` : ''}
        ${frontRoleGuide}
        ${node.reason === 'UPSTREAM_REJECTED' ? '<div class="path error-banner">该节点未通过上游准入筛选，无法通过编排或手动添加恢复。</div>' : ''}
        ${card('节点属性', propsHtml)}
        ${card('IP 体检报告', `<div class="pad-sm">${renderNodeQualityReportHTML(node, { hideIp: engineStudio.hideIp })}</div>`,
          `<div class="row wrap">${node.detection?.status === 'ok' ? '<span class="badge good">缓存只读</span>' : (node.detection?.status === 'exempt' ? '<span class="badge info">免测保护</span>' : '')}${current && node.id && node.detection?.status !== 'exempt' && node.reason !== 'UPSTREAM_REJECTED' ? b('重测此节点', 'refresh-single-node', node.id, 'ghost sm', busy) : ''}</div>`)}
        ${card(`所在策略组 <span class="badge">${direct.length}</span>`,
          direct.length
            ? `<div class="pad-sm row wrap">${direct.map(g => b(g.name, 'open', g.key, 'sm')).join('')}</div>`
            : '<div class="pad-sm"><span class="small">当前未直接加入任何策略组。</span></div>')}
        ${frontLines.length ? card(`用作前置的链式线路 <span class="badge">${frontLines.length}</span>`, frontLinesHtml) : ''}
        ${card(`链式线路 <span class="badge">${lines.length}</span>`, linesHtml,
          b('＋ 创建链式线路', 'newline', node.key, 'sm', !canLand || !!node.reason || !node.id))}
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
    <div class="page-head"><div><h2>节点管理</h2><p>管理节点数据、订阅来源、全局筛选、节点用途与链式线路。</p></div></div>
    ${subnav}
    ${dataBarHTML(data)}
    ${body}
  </div>`;
}

function matrixConflict(before, after) {
  if (matrix.base !== project) return '当前方案已变化，请放弃矩阵修改并重新核对';
  return matrix.error || assignmentError(before, after);
}

function matrixPage(data) {
  const baseline = picture(manualBase());
  const rows = data.resources.filter(item => match([named(item), item.providerName, ...(item.providerNames ?? [])].filter(Boolean).join(' '), matrixQuery) && (
    matrixScope === 'all' || (matrixScope === 'available' &&
      data.groups.some(group => isGroupMember(group, item) || !memberRestriction(data, group, item))) || matrixScope === item.kind));
  const headActions = matrix
    ? b('放弃修改', 'mxcancel', '', '') + b('检查并应用', 'mxreview', '', 'primary')
    : b('分组排序', 'groupsort', '', '', data.groups.length < 2) + b('编辑分配', 'mxedit', '', 'primary', !data.groups.length);

  return `<div class="page">
    <div class="page-head">
      <div><h2>总览矩阵</h2><p>${matrix ? '编辑模式：勾选或取消后统一检查应用，共享同一真实编排模型。' : '查看所有资源与策略组的直接成员分配关系。'}</p></div>
      <div class="row wrap">${headActions}</div>
    </div>
    ${data.namingPreviewChanged ? `<div class="path info-banner row between wrap" data-testid="matrix-naming-preview-banner">
      <span class="small">当前已按「命名与检测」最新设置实时预览新节点名称；保存方案并生成正式订阅后生效。</span>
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
          <td title="${esc(named(item))}"><span class="entity-mark">${matrixNameHtml}${item.kind === 'line' && !item.active ? ' <span class="badge warn">未生效</span>' : ''}</span></td>
          ${data.groups.map(group => {
            const checked = isGroupMember(group, item);
            const baselineGroup = baseline.byKey.get(group.key);
            const baselineItem = baseline.byKey.get(item.key);
            const old = Boolean(baselineGroup && baselineItem && isGroupMember(baselineGroup, baselineItem));
            const blocked = checked ? '' : memberRestriction(data, group, item);
            const status = checked ? (old ? '✓' : '＋') : (old ? '−' : blocked ? '×' : '·');
            const css = checked !== old ? (checked ? 'pendingadd' : 'pendingremove') : (checked ? 'memberyes' : '');
            const label = named(item) + ' · ' + group.name;
            const locked = group.dynamic || !!memberIdentityLimit(item) || (item.kind === 'line' && !item.active) || (!checked && !!blocked);
            const hint = blocked && item.kind === 'line' && item.active
              ? group.dynamic ? '只读' : group.role === 'front' && !item.legacy ? '前置专用' : '依赖循环'
              : '';
            return `<td class="member-cell ${css}" title="${esc(blocked || label)}">${matrix
              ? `<input type="checkbox" data-cell="${esc(JSON.stringify([group.key, item.key]))}" aria-label="${esc(label)}" ${blocked ? `aria-description="${esc(blocked)}"` : ''} ${checked ? 'checked' : ''} ${locked ? 'disabled' : ''}>`
              : status}${matrix && hint ? `<span class="block small">${hint}</span>` : ''}</td>`;
          }).join('')}
        </tr>`;
        }).join('') : `<tr><td colspan="${data.groups.length + 1}" class="empty">暂无匹配资源</td></tr>`}</tbody>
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
      ? '<span class="badge warn">已应用本地候选 · 待成对保存</span>'
      : hasUnsavedText
        ? (!currentText.trim()
          ? '<span class="badge warn">候选为空 · 未应用</span>'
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
      <div><h2>YAML 模板 ${helpTip('template', 'p')}</h2><p>维护基础策略组结构、策略组类型、分流规则、DNS 与运行参数；在线更新须与编排方案成对保存。</p></div>
      <div class="row wrap">${badge}</div>
    </div>
    ${templateMismatch ? '<div class="path error-banner">检测到远程 YAML 模板与正式方案的绑定摘要不一致。原生订阅生成将保持阻断；请重新读取并检查兼容性后成对保存。</div>' : ''}
    ${rulesCardHtml}
    ${card(esc(project.templateLabel ?? fileLabel(remote?.templateFile) ?? (project.template ? '已载入的 YAML 模板' : '尚未载入模板')), `<div class="pad stack">
      <div class="row wrap between">
        <div class="row wrap">
          ${current ? b('重新读取 Sub-Store 模板', 'template-reload', '', '', busy) : ''}
          ${b('检查并应用候选', 'template-check', '', 'primary', busy || !currentText.trim())}
          ${b('导出当前候选', 'template-export-text', '', 'ghost', !currentText)}
        </div>
        ${hasUnsavedText ? b('还原为已应用正文', 'template-reset-text', '', 'ghost sm') : ''}
      </div>
      ${templateStatus ? `<div class="small info-text" role="status">${esc(templateStatus)}</div>` : ''}
      ${fileInput('template', '或从本地导入 YAML 文件作为候选', '.yaml,.yml')}
      <div>
        <label class="label" for="template-yaml-editor">YAML 模板原文</label>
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
  const activeVisible = [...cats.errors, ...activeWarnings, ...cats.infos];
  const staleTotal = missing.length + pausedLines.length;
  const hasVisible = activeVisible.length > 0;

  const staleSection = staleTotal ? `<details class="card pad-sm stale-panel" data-stale-panel ${staleOpen ? 'open' : ''}>
    <summary class="small" style="cursor:pointer;font-weight:600">历史失效与未生效设置（${staleTotal} 项 · 默认折叠，不阻断正式保存）</summary>
    <div class="stack-sm mt2">
      <p class="small">节点从订阅暂时消失或被筛选排除后，已有编排关系会暂停生效并保留；原有效连接身份恢复后自动启用。也可在此明确重绑或预览后清理指定条目（支持撤销）。</p>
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
              ${b('移除线路', 'prune-line', pl.id, 'ghost danger sm')}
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
      <div><h2>配置检查</h2><p>展示共享 Core 的真实编排检查结果，按阻断、建议与提示分类。</p></div>
    </div>
    <div class="diag-summary">
      <div class="diag-stat ${cats.errors.length ? 'has-error' : ''}">
        <span class="small">需要处理</span>
        <strong>${cats.errors.length}</strong>
        <span class="small">阻断正式保存与生成</span>
      </div>
      <div class="diag-stat ${activeWarnings.length ? 'has-warn' : ''}">
        <span class="small">建议关注</span>
        <strong>${activeWarnings.length}</strong>
        <span class="small">非阻断警告，可继续保存${staleTotal ? `（另有 ${staleTotal} 项已折叠失效设置）` : ''}</span>
      </div>
      <div class="diag-stat ${cats.infos.length ? 'has-info' : ''}">
        <span class="small">提示</span>
        <strong>${cats.infos.length}</strong>
        <span class="small">正常空组与前置空组兜底说明</span>
      </div>
    </div>
    ${card('检查结果', hasVisible ? `<div class="pad-sm stack-sm">
      ${diagnosticList(activeVisible, data)}
    </div>` : `<div class="diag-empty">
      <div class="diag-empty-icon">${icon('check')}</div>
      <h3>未发现编排阻断问题</h3>
      <p class="small">当前节点准入、策略组成员、引用关系与角色保护检查均通过。${staleTotal ? `另有 ${staleTotal} 项历史失效设置已折叠保留。` : ''}</p>
    </div>`)}
    ${staleSection}
    <details class="card pad-sm">
      <summary class="small" style="cursor:pointer;font-weight:600">检查范围与技术保留说明${cats.notes.length ? `（${cats.notes.length} 项保留语义说明）` : ''}</summary>
      <div class="stack-sm mt2">
        <p class="small">ProxyFlow 检查自身管理的节点身份、全局与组筛选、显式成员、链式依赖、无循环及跨字段已知引用；不探测实际网络连通性，也不替代目标 Mihomo 内核的完整运行时校验。</p>
        ${cats.notes.length ? diagnosticList(cats.notes, data) : '<p class="small">当前无额外的技术保留说明。</p>'}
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
    blocked: ['当前编辑存在阻断性问题，修复「配置检查」中的错误后才能正式生成 YAML。', b('查看配置检查', 'view', 'issues', 'ghost sm')],
    offline: ['已按当前离线输入通过共享 Core 生成配置。'],
    generated: [`正式订阅已同步至 Sub-Store（修订 ${saved.policy.revision} · 输出文件「${current?.active?.outputFile || 'Output'}」），可直接同步至客户端或点击下方下载运行 YAML。`],
    redacted: ['当前为脱敏快照，仅可核对策略组与成员结构；导入含完整连接参数的离线节点 YAML 后可导出完整 YAML。', b('导入离线来源', 'node-sub-open', 'sources', 'ghost sm')],
    draft: ['存在尚未正式保存的编辑修改。正式生成只读取已保存的方案和模板，不会暗中混入未保存草稿。'],
    unverified: ['已收到生成响应，但尚未完成快照与摘要核对，请核对后再使用。'],
    stale: ['上次生成的 YAML 已落后于当前修改或快照。请重新执行正式生成。'],
    online: ['当前展示的是静态结构预览；点击「生成正式订阅」由 Sub-Store 按已保存输入生成完整 YAML。'],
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
    ? `<button type="button" data-act="generate" data-id="" class="subtle" ${!canGenerate ? 'disabled' : ''} title="当前正式订阅已与已保存方案同步；如需重新执行一次可点击">${icon('refresh')}<span>再生成一次</span></button>`
    : b(pendingGeneration?.inFlight ? '正在生成中…' : (isStaleGenerated ? '重新生成正式订阅' : '生成正式订阅'), 'generate', '', 'primary', !canGenerate);

  const statusCard = card('主订阅生成与状态', `<div class="pad stack-sm">
    <div class="prop-grid" style="padding:0">
      ${propRow('正式方案', current ? `修订 ${saved.policy.revision}${dirty() ? ' · <span class="pendingtext">有未保存修改</span>' : ' · <span class="good-text">已保存读回</span>'}` : '离线模式')}
      ${propRow('当前节点数据', esc(snapshotLabel(true)))}
      ${propRow('订阅生成状态', `<span data-output-state="${esc(output.state)}">${output.state === 'generated' ? '<span class="badge good">已同步至 Sub-Store · 立即可用</span>' : output.state === 'offline' ? '<span class="badge good">离线已生成 YAML</span>' : output.state === 'unverified' ? '<span class="badge warn">待核对</span>' : output.state === 'blocked' ? '<span class="badge error">已阻断</span>' : output.state === 'stale' ? '<span class="badge warn">方案已更新 · 待重新生成</span>' : '<span class="badge">结构预览</span>'}</span>`)}
    </div>
    ${pendingGenerationCardHTML(data)}
    ${hideDuplicateStatusBanner ? '' : `<div class="path ${output.state === 'blocked' ? 'error-banner' : output.state === 'generated' ? 'good-banner' : ''}" data-output-state="${esc(output.state)}">
      <div class="row between wrap"><span>${esc(message)}</span>${recovery ?? ''}</div>
    </div>`}
    ${output.issue ? diagnosticList([output.issue], data) : ''}
    <div class="row wrap">
      ${isGeneratedCurrent
        ? b('下载运行 YAML', 'download-yaml', '', 'primary', !output.yaml) + generateBtnHtml
        : generateBtnHtml + b('下载运行 YAML', 'download-yaml', '', output.yaml ? 'primary' : '', !output.yaml)}
      ${!current && isStandard(project.policy) && (!data.ok || dirty()) ? b('下载未验证草稿', 'export-draft', '', 'ghost sm') : ''}
      ${!output.yaml && current && !pendingGeneration?.inFlight ? '<span class="small muted">点击「生成正式订阅」完成后将同步写入 Sub-Store 输出文件，并自动支持实时进度与超时后取回。</span>' : ''}
    </div>
    <div class="delivery-panel small" data-testid="client-delivery-guide">
      <div class="guide-title">如何让客户端拉取与定时同步？</div>
      <ul>
        <li><strong>Sub-Store 同步（推荐 · 适用于 Cloudflare Access / 公网安全部署）</strong>：在 Sub-Store「同步」中将主输出文件 <code>${esc(current?.active?.outputFile || 'Output')}</code>（以及你在「多端分发」新建的附属文件）一并加入同一同步任务推送至 <strong>GitHub Secret Gist</strong> 或 <strong>GitLab Snippet</strong>；以后每次定时或手动同步都会自动串联推送，且共享同一份 IP 检测缓存（附属文件 0 额外额度）。</li>
        <li><strong>内网直连 / 分享令牌</strong>：未启用 Access 的内网环境或已签发 <code>/share/file/...</code> 分享链接时，客户端每次刷新都会按最新已保存方案实时生成。</li>
      </ul>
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
        ${g.dynamic ? '<p class="small mt1">实际成员由 Mihomo 运行时计算，仅展示显式引用。</p>' : ''}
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
    <p class="small">只输出筛选、命名并按 IP 质量排好序的<strong>纯节点列表</strong>，不含策略组和分流规则。适用于本地使用固定配置文件、通过 <code>proxy-providers</code> 仅拉取节点列表的客户端（如 Surfing Magisk 等）。链式线路末尾自动标 <code>【链】</code> 隔离防循环，与 <code>[简称]</code> 零冲突且绝不裸露仅落地节点。</p>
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
      ${b('导出配套 YAML 配置文件', 'export-provider-template', '', current ? '' : 'primary', !project.template, 'title="自动生成不含私人节点的固定配置框架，已按你当前策略组写好筛选规则与末尾 【链】 防循环隔离，填入纯节点订阅链接即可使用"')}
    </div>
    ${providerExportReport ? `<div class="path ${providerExportReport.downgrades.length ? 'warn-banner' : 'good-banner'} small" data-testid="provider-export-report">
      <div><strong>已导出配套 YAML 配置文件：</strong>共 ${providerExportReport.summary.groupCount} 个策略组（其中 ${providerExportReport.summary.providerGroupCount} 个已自动接入 <code>proxy1</code> 节点池${providerExportReport.summary.chainGroupCount ? `，含 ${providerExportReport.summary.chainGroupCount} 个链式组` : ''}）。</div>
      ${providerExportReport.downgrades.length ? `<div class="mt1"><strong>以下 ${providerExportReport.downgrades.length} 项精细规则无法仅靠名称正则表达（已自动降级，完整订阅端仍 100% 生效）：</strong><ul class="mt1">${providerExportReport.downgrades.slice(0, 8).map(d => `<li><strong>${esc(d.group)}</strong>：${esc(d.reason)}</li>`).join('')}${providerExportReport.downgrades.length > 8 ? `<li>… 其余 ${providerExportReport.downgrades.length - 8} 项详见导出文件顶部注释</li>` : ''}</ul></div>` : '<div class="mt1">全部策略组规则已无损翻译为通用筛选正则，零降级项。</div>'}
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
            overlayExtractReport.smartConverted ? `自动启用 url-test → smart 转换${overlayExtractReport.smartConvertedCount ? `（命中 ${overlayExtractReport.smartConvertedCount} 组）` : ''}` : '',
          ].filter(Boolean).join('；') + '。'}</div>
      ${overlayExtractReport.ignoredKeys.length ? `<div class="mt1 muted">已安全跳过 ${overlayExtractReport.ignoredKeys.map(i => esc(i.key)).join('、')}（节点与分流规则继续统一由主工作台同步）。</div>` : ''}
    </div>` : ''}
    <textarea data-field="overlay-yaml" class="mono${overlayEditing && !overlayEditUnlocked ? ' overlay-editor-locked' : ''}" rows="9" spellcheck="false" aria-label="平台差异参数 YAML"${overlayEditing && !overlayEditUnlocked ? ' readonly' : ''} placeholder="# 仅填写与主模板不同的参数。设为 null 可移除对应项。&#10;# redir-port: 7892&#10;# tun: null">${esc(overlayYaml)}</textarea>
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
    <p class="small muted">以下文件均在当前浏览器本地生成并下载，不含外部上传；按实际需要选择即可：</p>
    ${data.ok ? installationSize() : ''}
    <div class="item">
      <div class="grow"><strong>便携纯净模板 YAML</strong><div class="small muted">已合并你在工作台增删改过的策略组结构与引用，自动剥离全部私人节点与凭据；适合留档、分享、导入其他前端或重新打平回 ProxyFlow。</div></div>
      ${b('导出便携纯净模板', 'export-portable-template', '', 'primary sm', !project.template)}
    </div>
    <div class="item">
      <div class="grow"><strong>编排方案 JSON</strong><div class="small muted">${data.ok
        ? '导出全部全局筛选、策略组分配、置顶顺序、节点用途、链式绑定与命名/检测设置（纯配置，不含模板正文与节点凭据）。'
        : '当前存在待修复的配置检查项，仍可导出当前编排方案 JSON 本地留底，后续可通过下方导入继续调整。'}</div></div>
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
          <div class="grow"><strong>原始主模板底板 YAML</strong><div class="small muted">最初导入/保存的未烘焙主 YAML 底板原文。</div></div>
          ${b('导出原始底板', 'export-template', '', 'subtle sm', !project.baseText)}
        </div>
        <div class="item">
          <div class="grow"><strong>脱敏节点快照 JSON</strong><div class="small muted">仅包含不含连接密钥的节点列表与 IP 质量元数据，供离线复现或排错使用。</div></div>
          ${b('导出脱敏快照', 'export-snapshot', '', 'subtle sm', project.snapshot?.kind !== 'preview' || !project.snapshot?.nodes?.length)}
        </div>
      </div>
    </details>
    <p class="small muted">${esc(privateFiles)}</p>
  </div>`);

  const onlinePolicyImportCard = online && current ? card('从本地恢复编排方案', `<div class="pad stack-sm" data-testid="online-policy-import-card">
    <p class="small muted">支持导入之前导出的「编排方案 JSON」（也兼容历史「未验证草稿 JSON」中的编排设置）。上传后先弹出变更对比核对，仅载入到当前编辑态，支持一键撤销，<strong>绝不会自动写入 Sub-Store</strong>。</p>
    ${fileInput('online-policy', '选择编排方案 JSON', '.json')}
  </div>`) : '';

  const tabBody = outputTab === 'multi'
    ? `${pendingGeneration?.platform ? pendingGenerationCardHTML(data) : ''}${companionListCard}${multiOutputCard}`
    : outputTab === 'backup'
      ? `${backupCard}${onlinePolicyImportCard}`
      : `${statusCard}${card('配置预览', previewBody)}`;

  return `<div class="page">
    <div class="page-head">
      <div><h2>订阅输出 ${helpTip('output', 'p')}</h2><p>生成主订阅并查看实时进度、按需创建多端附属订阅，或导出迁移备份。</p></div>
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
  const recoveryCard = pairRecovery ? card('成对更新恢复', `<div class="pad stack-sm">
    ${pairRecovery.type === 'resume'
      ? `<div class="path warn-banner">发现一次中断的模板和方案更新：Template 已写入，Policy 尚未完成。原生生成当前保持阻断；请核对后继续写入 Policy。</div>
         <div class="row">${b('核对并继续成对更新', 'pair-resume', '', 'primary', busy)}</div>`
      : '<div class="path error-banner">成对更新状态不明。为防止覆盖，工作台不会自动回退或覆写远程文件；请在 Sub-Store 核对两个文件并使用私密恢复包。</div>'}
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
      ${propRow('正式方案修订', `修订 ${saved.policy.revision}${dirty() ? ' · 有未保存修改' : ' · 已保存读回'}`)}
      ${propRow('模板绑定状态', templateMismatch ? '<span class="error">不一致 · 生成受阻</span>' : needsPair() ? '<span class="pendingtext">有待保存的模板候选</span>' : '<span class="good-text">绑定一致</span>')}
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
  const barkActive = Boolean(engineStudio.binding?.notify?.barkConfigured && engineStudio.binding.notify.barkMode !== 'off');

  let tabBody = '';
  if (settingsTab === 'schedule') {
    const sched = renderOpsTabSection('schedule', draft, engineStudio.binding, opsOpts);
    const bark = renderOpsTabSection('bark', draft, engineStudio.binding, opsOpts);
    tabBody = `<div class="stack">
      ${card('每日定时自动同步', `<div class="pad">${sched.content}</div>`)}
      ${card('Bark 推送告警', `<div class="pad">${bark.content}</div>`, bark.footerActions)}
    </div>`;
  } else if (settingsTab === 'upgrade') {
    const upg = renderOpsTabSection('upgrade', draft, engineStudio.binding, opsOpts);
    tabBody = card('版本与在线升级', `<div class="pad">${upg.content}</div>`);
  } else if (settingsTab === 'guide') {
    const guide = renderOpsTabSection('cache', draft, engineStudio.binding, opsOpts);
    tabBody = card('Sub-Store 缓存与日志最佳实践', `<div class="pad">${guide.content}</div>`);
  } else {
    tabBody = `${recoveryCard}${onlineCard}${draftCard}${offlineCard}${themeCard}`;
  }

  return `<div class="page" data-testid="settings-page">
    <div class="page-head">
      <div><h2>系统设置</h2><p>统一管理工作区连接、定时同步、Bark 推送、在线升级与 Sub-Store 调优指南。</p></div>
      <div class="seg" role="tablist" aria-label="系统设置分区">
        <button type="button" role="tab" data-act="settings-tab" data-id="connection" aria-selected="${settingsTab === 'connection'}" class="${settingsTab === 'connection' ? 'on' : ''}">连接与偏好</button>
        <button type="button" role="tab" data-act="settings-tab" data-id="schedule" aria-selected="${settingsTab === 'schedule'}" class="${settingsTab === 'schedule' ? 'on' : ''}">定时与通知${barkActive ? ' · 已开启' : ''}</button>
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

function picker(drawer, data) {
  const group = data.byKey.get('group:' + drawer.group);
  const choices = data.resources.filter(item =>
    (item.kind !== 'line' || item.active) &&
    (drawer.mode !== 'front' || item.kind !== 'builtin') && match(named(item), drawer.query) &&
    (drawer.scope === 'all' || drawer.scope === item.kind) && (drawer.mode === 'front' || !isGroupMember(group, item)));
  const showBlocked = showBlockedChoices(drawer);
  let blockedCount = 0;
  const rows = choices.map(item => {
    const rawReason = drawer.mode === 'front' ? frontChoice(item, drawer.parent.nodeId, data) : memberRestriction(data, group, item);
    const reason = rawReason === '仅供前置使用'
      ? '用途限制：仅供前置使用（需先将目标组设为前置专用组，或在节点管理改回普通节点）'
      : rawReason === '仅用作落地'
        ? '用途限制：仅用作落地（请通过「链式线路」加入）'
        : rawReason;
    if (reason) blockedCount++;
    if (reason && !showBlocked) return '';
    return actionRow(named(item),
      reason || (item.kind === 'node' ? from(item) : item.kind === 'group' ? '策略组' : item.description ?? '链式线路'), item.kind,
      `<input type="${drawer.mode === 'front' ? 'radio' : 'checkbox'}" name="choice" data-choice="${esc(item.key)}" aria-label="${esc(named(item))}" ${drawer.selected.includes(item.key) ? 'checked' : ''} ${reason ? 'disabled' : ''}>`);
  }).join('');
  const kinds = [['all', '全部类型'], ['node', '原始节点'], ['line', '链式线路'], ['group', '策略组']];
  if (drawer.mode !== 'front') kinds.push(['builtin', '内置出站']);
  return [drawer.mode === 'front' ? '选择前置' : '添加成员 · ' + group.name,
    `<div class="stack-sm">
      <div class="row wrap"><div class="grow">${input('query', drawer.query, drawer.mode === 'front' ? '搜索前置节点或策略组' : '搜索未加入的节点、线路或组')}</div>
        ${select('scope', drawer.scope, '资源类型', kinds)}</div>
      ${drawer.error ? `<div class="path error-banner" role="alert">${esc(drawer.error)}</div>` : ''}
      <div class="row between"><span class="small">已选 ${drawer.selected.length} 项${blockedCount && !showBlocked ? ` · ${blockedCount} 项因用途或筛选受限已隐藏` : ''}</span>
        ${b(showBlocked ? `隐藏受限项${blockedCount ? ` (${blockedCount})` : ''}` : `显示受限项${blockedCount ? ` (${blockedCount})` : ''}`, 'picker-show', '', 'ghost sm')}</div>
      <div class="card">${rows || '<div class="empty">无匹配资源</div>'}</div>
    </div>`,
    b('取消', 'close', '', 'ghost') + b(drawer.mode === 'front' ? '使用所选前置' : `加入所选成员${drawer.selected.length ? ` (${drawer.selected.length})` : ''}`,
      'picker-apply', '', 'primary', !drawer.selected.length)];
}

function drawPanel(draft, data) {
  const cancel = b('取消', 'close', '', 'ghost');
  switch (draft.type) {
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
      `<p class="small">设置此来源下节点的默认用途限制；单个节点的用途冲突仍会由共享 Core 拦截。</p>
      <label class="label">默认用途</label>${select('role', draft.role, '来源默认用途', Object.entries(roles).filter(([value]) => value !== 'blocked'))}`,
      cancel + b('应用修改', 'source-apply', '', 'primary')];
    case 'template-review': {
      const mappings = new Map(draft.plan.renamedGroups);
      const origins = [...draft.plan.removedSettings, ...mappings.keys()];
      const targets = name => mappings.has(name) ? [mappings.get(name), ...draft.plan.addedGroups] : draft.plan.addedGroups;
      return [project.template ? '应用 YAML 模板候选' : '确认模板导入',
      `<div class="stack-sm">
        ${draft.same ? '<div class="path">模板与当前内容相同。继续会按此文件重建策略组。</div>' : ''}
        ${draft.extracted
          ? '<div class="path warn-banner">同时提取顶层节点会新增离线节点来源并重置本次会话的编辑历史基线；应用后无法通过撤销回到提取前状态。</div>'
          : dirty() && project.template ? '<div class="path info-banner">当前已有未保存编排。应用后可在「编辑历史」或撤销中恢复。</div>' : ''}
        ${draft.remoteBaseline ? '<div class="path warn-banner">这是从 Sub-Store 重新读取的远程模板。应用后仍须通过「保存模板和方案」完成成对更新。</div>' : ''}
        ${draft.plan.removedSettings.length ? `<div class="path warn-banner">将移除「${esc(draft.plan.removedSettings.join('」、「'))}」的设置或引用。若只是改名，请先核对新旧组的对应关系。</div>` : ''}
        ${origins.length && (draft.plan.addedGroups.length || mappings.size) ? `<div class="section stack-sm"><strong>明确映射改名策略组</strong><p class="small">只有手动选择后才迁移旧组设置。</p>
          ${origins.map(name => `<label class="row between"><span>${esc(name)} →</span><select data-field="templateMap" data-name="${esc(name)}" aria-label="迁移 ${esc(name)} 到新策略组">
            ${[['', '不迁移'], ...targets(name).map(target => option(target))].map(([value, labelText]) =>
              `<option value="${esc(value)}" ${value === (mappings.get(name) ?? '') ? 'selected' : ''}>${esc(labelText)}</option>`).join('')}</select></label>`).join('')}</div>` : ''}
        ${!current && draft.plan.staticCount ? select('extract', draft.extracted ? 'yes' : 'no', '顶层节点处理方式',
          [['no', '只导入模板'], ['yes', '同时提取到独立离线来源']]) : ''}
        ${templateImpact({ ...draft.plan, extracted: draft.extracted })}
      </div>`,
      cancel + b(draft.same ? '按同一模板重建' : '应用为模板候选', 'template-apply', '', 'primary', busy)];
    }
    case 'import-report': return ['模板导入影响', templateImpact(project.importSummary), b('关闭', 'close', '', 'primary')];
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
      const invalid = !draft.target || (draft.type === 'line' && (!validName(name) || nameTaken(data, name, draft.id)));
      return [label, `<div class="stack-sm">
        <p class="small">落地节点 · <strong>${esc(named(data.byKey.get(draft.nodeId)) || '暂未出现的落地节点')}</strong></p>
        ${draft.type === 'line' ? `<label class="label">线路名称（留空则自动生成）</label>${input('name', draft.name, name)}<div>${b('恢复自动名称', 'line-auto', '', 'ghost sm')}</div>` : ''}
        ${field('前置目标', `<span>${esc(target || '尚未选择')}</span> ${b('选择前置', 'choosefront', '', 'sm')}`)}
        ${draft.target?.kind === 'group' ? '<p class="small">实际前置由 Mihomo 客户端按所选策略组决定。</p>' : ''}
      </div>`, cancel + b('应用修改', 'line-apply', '', 'primary', invalid)];
    }
    case 'sort': return [draft.group ? '批量调整组内成员顺序' : '调整策略组顺序',
      `${draft.group ? `<div class="stack-sm mb2">
        <p class="small muted">保存后将设为「自定义顺序」（允许策略组与节点自由混排）；如需新增节点也自动归位，请直接在成员列表右上角选择自动排序方式。</p>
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
      const canSave = data.ok && !!project.snapshot?.nodes.length && (current || project.snapshot.kind === 'production');
      const errs = data.diagnostics.filter(d => d.severity === 'error');
      return ['保存模板和方案', `<div class="stack-sm">
        <div class="path warn-banner">
          <strong>模板与方案将按顺序更新</strong>
          <p class="small mt1">YAML 模板保存基础结构与分流规则，编排方案保存筛选、成员、用途与链式关系。Sub-Store Files 不提供跨文件事务或 CAS；先写 Template、再写 Policy，两者摘要不一致时原生 Output 会拒绝生成。</p>
        </div>
        ${templateMismatch ? '<div class="path error-banner">当前远程配对已不一致，原生输出可能已受阻；成功快照仍保留。</div>' : ''}
        <p class="small">${esc(singleEditor)}</p>
        <p class="small">${esc(privateFiles)}</p>
        <div class="panelbox stack-sm">
          <div>${b('下载更新前后的私密恢复备份', 'pair-export', '', '', !canSave || busy)}</div>
          <label class="row"><input type="checkbox" data-field="pairBackupSaved" ${pairDownloadConfirmed ? 'checked' : ''} ${!pairDownloadIssued || busy ? 'disabled' : ''}>
            <span class="small">我已确认恢复备份已保存到私密位置</span></label>
        </div>
        ${canSave ? installationSize(true) : ''}
        ${workspaceReview()}
        ${errs.length ? section('需先处理的阻断项', diagnosticList(errs, data)) : ''}
      </div>`, cancel + b('更新模板和方案', 'pair-apply', '', 'primary', !canSave || !pairDownloadConfirmed || busy)];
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
        <p class="small">回到某一步完成后的编辑状态，并基于当前最新节点重新计算；不会恢复旧节点数据、写入远端或修改成功生成记录。</p>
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
        const lockedReason = isBefore ? (g.dynamic ? '原生动态组（只读）' : (lineObj.paused || !lineObj.active ? eligibilityMap.get(g.name) : '')) : eligibilityMap.get(g.name);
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
        ? '<div class="path warn-banner">当前方案中没有可供该线路加入的策略组（如仅有前置专用组、动态只读组或依赖冲突组）；可先保留线路，待新建合适策略组后再分配。</div>'
        : '';
      const titleText = before.size ? '调整分配' : '加入策略组';
      const applyDisabled = !!draft.error || !plan.ok || !plan.changed;
      return [titleText, `<div class="stack-sm">
        <div class="row wrap">
          ${entityMark({ kind: 'line', name: named(lineObj) })}
        </div>
        <p class="small">可多选，支持零到多个策略组。仅调整所属策略组，前置绑定与落地节点保持不变。</p>
        ${noEligibleBanner}
        ${input('assignQuery', query, '搜索策略组')}
        <div class="assign-choices">${choiceRows || '<div class="empty">没有匹配的策略组，清空搜索可恢复全部列表。</div>'}</div>
        ${draft.error ? `<div class="path error-banner" role="alert">${esc(draft.error)}</div>` : ''}
        ${!plan.ok && !draft.error ? `<div class="path error-banner" role="alert">${esc(plan.error)}</div>` : ''}
        <div class="path info-banner" role="status">${impactLines.join('<br>')}</div>
      </div>`, cancel + b('应用', 'line-assign-apply', '', 'primary', applyDisabled)];
    }
    case 'api-secrets':
      return renderApiSecretsModal(draft, engineStudio.binding, { online: Boolean(online && current), busy });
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
        <p class="small muted">以下编辑尚停留在页面暂存态，还未合并到当前方案。你可以一键应用或放弃，也可以逐项跳转查看：</p>
        <div class="card">${rowsHtml}</div>
      </div>`, footerBtns];
    }
    case 'policy-import-review': {
      const blocking = (draft.diagnostics ?? []).filter(issue => issue.severity === 'error');
      const kindLabel = draft.sourceKind === 'draft'
        ? '历史草稿 JSON（已提取编排方案）'
        : draft.sourceKind === 'backup'
          ? '备份文件 JSON（已提取编排方案）'
          : '标准编排方案 JSON';
      const hasChanges = Array.isArray(draft.changes) && draft.changes.length > 0;
      return ['核对导入的编排方案', `<div class="stack-sm" data-testid="policy-import-review-modal">
        <div class="row between wrap">
          <strong>${esc(draft.fileName)}</strong>
          <span class="badge">${esc(kindLabel)}</span>
        </div>
        ${draft.hasDifferentTemplate ? '<div class="path info-banner small">该文件附带了不同的 YAML 模板正文；在线导入仅恢复编排方案，不会覆盖当前线上模板。如需更换模板，请先前往「YAML 模板」导入对应模板。</div>' : ''}
        ${hasChanges
          ? `<div class="small muted">以下变更将载入到当前编辑态（共 ${draft.changes.length} 项）：</div>${changesHTML(draft.changes)}`
          : '<div class="path good-banner small">导入的编排方案与当前编辑完全一致，无需变更。</div>'}
        ${blocking.length ? `<div class="path warn-banner small">检测到 ${blocking.length} 项配置检查问题（例如引用了当前模板中不存在的策略组）。载入后可在「配置检查」逐项修复，修复前不会允许保存到 Sub-Store。</div>${diagnosticList(blocking, picture(draft.proposed))}` : ''}
        <p class="small muted">点击「载入到当前编辑」仅更新本页编辑态，不会写入 Sub-Store；载入后可随时点底栏「撤销」回退，确认无误后再点「保存方案」提交。</p>
      </div>`, cancel + b('载入到当前编辑', 'policy-import-apply', '', 'primary', !hasChanges)];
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
  const cats = categorizeDiagnostics(data.diagnostics);
  const stagedList = stagedEntries(data);
  const staged = stagedList.map(e => e.label);
  const activeEl = document.activeElement;
  const activeField = activeEl?.dataset?.field;
  const cursor = activeEl?.selectionStart;
  const prevCtx = lastRenderContext;
  const viewChanged = Boolean(prevCtx && (prevCtx.view !== view || prevCtx.nodeSub !== nodeSub || prevCtx.outputTab !== outputTab || prevCtx.settingsTab !== settingsTab));
  const entityChanged = Boolean(prevCtx && !viewChanged && (
    (view === 'group' && prevCtx.groupKey !== groupKey) ||
    (view === 'node' && nodeSub === 'list' && prevCtx.nodeKey !== nodeKey) ||
    (view === 'node' && nodeSub === 'lines' && prevCtx.lineKey !== lineKey)
  ));
  lastRenderContext = { view, nodeSub, outputTab, settingsTab, groupKey, nodeKey, lineKey };
  if (viewChanged || entityChanged) pendingScrollAnchor = null;

  const scrolling = ['.sidelist', '.workspace-main', '.drawerbody', '.tablewrap', '.preview-list', '.assign-choices', '#template-yaml-editor'].map(selector => {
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
      : iconButton('close', '关闭', 'close', '', 'ghost icon-only modal-close-btn');
    dialog = `<div class="overlay center" data-overlay-backdrop="1"><aside class="${dialogClass}" role="dialog" aria-modal="true" aria-label="${esc(heading)}">
      <div class="drawerhead"><div class="grow"><h3>${esc(heading)}</h3></div>${closeBtn}</div>
      <div class="drawerbody">${body}</div>
      ${panel.backdropHint ? `<div class="modal-backdrop-hint" role="status">${esc(panel.backdropHint)}</div>` : ''}
      <div class="drawerfoot">${footer}</div></aside></div>`;
  }

  const activeIssueCount = cats.errors.length + cats.warnings.filter(w => !staleWarningCodes.has(w.code)).length + cats.infos.length;
  const issueBadgeClass = cats.errors.length ? 'has-error' : cats.warnings.filter(w => !staleWarningCodes.has(w.code)).length ? 'has-warn' : cats.infos.length ? 'has-info' : '';

  const barkReady = Boolean(engineStudio.binding?.notify?.barkConfigured && engineStudio.binding.notify.barkMode !== 'off');

  const navHtml = `<nav class="primary-nav" aria-label="主导航" ${panel ? 'inert' : ''}>
    ${navItems.map(item => `
      ${item.section ? `<div class="nav-section-label">${esc(item.section)}</div>` : ''}
      <button type="button" class="nav-btn ${view === item.id ? 'on' : ''}${item.bottom ? ' nav-bottom' : ''}" data-act="view" data-id="${item.id}" ${item.id === 'settings' ? 'data-testid="sidebar-settings-btn"' : ''} ${view === item.id ? 'aria-current="page"' : ''} ${matrix && view !== item.id ? 'disabled' : ''}>
        ${icon(item.icon)}<span>${esc(item.label)}</span>
        ${item.id === 'issues' && activeIssueCount ? `<span class="nav-count ${issueBadgeClass}">${activeIssueCount}</span>` : ''}
        ${item.id === 'settings' && pairRecovery ? '<span class="nav-count has-error">!</span>' : (item.id === 'settings' && online && current && !barkReady ? '<span class="nav-ops-dot pending" title="可在「系统设置 → 定时与通知」开启定时与 Bark 告警" aria-hidden="true"></span>' : '')}
      </button>`).join('')}
  </nav>`;

  let pageHtml = '';
  if (view === 'group') pageHtml = groupPage(data, group);
  else if (view === 'node') pageHtml = nodePage(data, node, visibleNodes);
  else if (view === 'matrix') pageHtml = matrixPage(data);
  else if (view === 'template') pageHtml = templatePage(data);
  else if (view === 'engine') pageHtml = renderEngineStudioPage(engineStudio, project.policy, { ...data, snapshot: project.snapshot }, { online: Boolean(online && current), busy });
  else if (view === 'issues') pageHtml = issuesPage(data);
  else if (view === 'output') pageHtml = outputPage(data);
  else pageHtml = settingsPage();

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
    if (localDraftState === 'template-candidate') {
      return `<div class="staged-away-bar local-draft-bar is-warn" role="status" data-testid="local-draft-recovery-bar">
        <div class="grow"><strong>本机有一份旧模板候选暂存记录（不含模板正文）</strong><span class="small"> · 如需恢复请导入对应 YAML 模板或清除此记录</span></div>
        <div class="row wrap">${b('清除记录', 'draft-discard', '', 'ghost sm', busy)}</div>
      </div>`;
    }
    return '';
  })();

  const pairNeeded = needsPair();
  const primarySaveLabel = pairNeeded ? '保存模板和方案' : current ? '保存方案' : '下载并保存';
  const canOfflineOrOnlineSave = current || project.snapshot?.kind === 'production';
  const primarySaveDisabled = (!isDirty && !pairNeeded) || !!matrix || busy ||
    (!pairNeeded && (!data.ok || !project.snapshot?.nodes.length || !canOfflineOrOnlineSave));
  const genStateText = generated?.state === 'verified' ? '正式订阅已生成' : generated?.state === 'stale' ? '生成已过期' : generated?.state === 'unverified' ? '生成待核对' : '未重新生成';
  const footMainClass = pairRecovery ? 'error' : (pairNeeded || isDirty) ? 'pendingtext' : 'good-text';
  const footMainText = pairRecovery ? '存在中断的成对更新待恢复'
    : pairNeeded ? '模板候选已应用 · 需保存模板和方案'
    : isDirty
      ? (project.importBaseline ? '已导入，尚未正式保存' : '有未保存修改 · 尚未提交至 Sub-Store')
      : '正式方案已保存';
  const blockedSaveHint = !data.ok && cats.errors.length
    ? `存在 ${cats.errors.length} 项阻断问题，修复后即可正式保存${online && current && draftSavedCurrent ? '（本机已自动暂存，刷新不丢）' : ''}` : '';
  const footMetaParts = [
    current ? `正式方案 修订 ${saved.policy.revision}` : '离线工作区',
    ...(online && current && isDirty && draftSavedCurrent ? ['本机已自动暂存'] : []),
    genStateText,
    `${data.nodes.length} 节点 / ${data.groups.length} 组`,
  ];
  const connBadge = current
    ? `<span class="badge ${pairRecovery || templateMismatch ? 'error' : 'good'}"><span class="badge-dot"></span>${esc(connectionStatus)}</span>`
    : online
      ? `<span class="badge warn"><span class="badge-dot"></span>${esc(connectionStatus)}</span>`
      : '<span class="badge"><span class="badge-dot"></span>离线模式</span>';

  const noticeMeta = classifyToastNotice(notice);
  const noticeIconKind = noticeMeta.tone === 'good' ? 'check' : noticeMeta.tone === 'error' || noticeMeta.tone === 'warn' ? 'issues' : 'refresh';
  const noticeHtml = notice
    ? `<div class="notice tone-${noticeMeta.tone}" data-notice-tone="${noticeMeta.tone}" role="${noticeMeta.tone === 'error' ? 'alert' : 'status'}"><span class="notice-icon" aria-hidden="true">${icon(noticeIconKind)}</span><div class="notice-body">${typeof notice === 'string' ? esc(notice) : diagnosticList(notice, data)}</div>${iconButton('close', '关闭提示', 'dismiss-notice', '', 'ghost icon-only notice-close')}</div>`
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
    ${noticeHtml}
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
            notice = '';
            lastNoticeKey = '';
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
    restore.focus({ preventScroll: true });
    if (cursor !== null && cursor !== undefined && focusTargetField === activeField &&
        (restore instanceof HTMLTextAreaElement || (restore instanceof HTMLInputElement && restore.type === 'text'))) {
      restore.setSelectionRange(cursor, cursor);
    }
  } else if (panel) {
    root.querySelector('.drawerhead button')?.focus({ preventScroll: true });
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
  panel.backdropHint = busy || panel.saving || panel.testing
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
  } else if (pendingGeneration && pendingGeneration.autoPoll && !pendingGeneration.completed && !pendingGeneration.failed) {
    void checkBackgroundGeneration({ silent: true });
  }
});
window.addEventListener('pagehide', concealApiSecrets);

function close() {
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
  link.download = name;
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
  notice = '正在核对活动入口、方案、模板和成功快照…';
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
    const snapshot = loaded.snapshotText ? readSnapshot(loaded.snapshotText, loaded.active) : null;
    connectionStatus = '已连接';
    if (snapshot && snapshot.revision > loadedPolicy.revision) throw new Error('E_ONLINE_SNAPSHOT_BINDING');
    if (replace && dirty()) {
      if (remote && JSON.stringify(loaded.active) === JSON.stringify(remote.active) &&
          loaded.policyFile.content === remote.policyFile.content && loaded.templateFile.content === remote.templateFile.content) {
        if (snapshot) acceptSnapshot(snapshot);
        else invalidateGenerated();
        notice = loaded.snapshotError ? [loaded.snapshotError] : '已连接，保留未保存修改。';
        panel = null;
        return;
      }
      if (!confirm('活动工作区或文件有变化。要用已保存内容替换未保存的修改吗？')) {
        connectionStatus = '连接待核对';
        invalidateGenerated();
        notice = '远端输入有变化，已保留未保存修改。';
        return;
      }
    }
    if (!remote || comparable({ policy: loadedPolicy, baseText: loaded.templateFile.content, sources: {} }) !== comparable(saved) ||
        JSON.stringify(loaded.active) !== JSON.stringify(current.active) ||
        JSON.stringify(project.snapshot) !== JSON.stringify(snapshot)) invalidateGenerated();
    remote = loaded;
    current = { active: loaded.active };
    await loadEngineBinding(loaded.active, loadedPolicy);
    project = { policy: loadedPolicy, template: loadedTemplate, baseText: loaded.templateFile.content, sources: {}, snapshot };
    saved = project;
    if (snapshot) nodeOperation = null;
    templateMismatch = mismatch;
    templateText = null;
    templateStatus = '';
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
    notice = loaded.snapshotError ? [loaded.snapshotError] :
      pairRecovery?.type === 'resume' ? '发现一次未完成的成对更新。远程生成仍应失败关闭；请核对恢复记录后继续。' :
      pairRecovery ? '发现成对更新状态不明。请核对远程文件和私密恢复包。' :
      mismatch ? '检测到远程 YAML 模板与正式方案的绑定摘要不一致。原成功快照保留；请在模板页检查并重新绑定。' :
      '已读取活动方案 · 修订 ' + loadedPolicy.revision;
    if (loaded.snapshotError || mismatch || pairRecovery) {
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
    if (snapshot.revision > project.policy.revision) throw new Error('E_ONLINE_CONFLICT');
    if (project.snapshot?.kind === 'preview' && !project.snapshot.generation &&
        JSON.stringify(project.snapshot.nodes) !== JSON.stringify(snapshot.nodes) &&
        !confirm('读取上次成功节点数据会替换本页当前获取的节点列表；未保存的编排方案会保留。继续？')) {
      nodeOperation = { state: 'cancelled', type: 'last-success' };
      notice = '已取消读取上次成功节点数据，保留当前节点数据。';
      return;
    }
    const changed = acceptSnapshot(snapshot);
    nodeOperation = { state: 'success', type: 'last-success', capturedAt: snapshot.capturedAt };
    notice = changed ? '已读取最近成功的节点数据。' : '已核对，仍是当前显示的节点数据。';
  } catch (error) {
    nodeOperation = { state: 'failed', type: 'last-success' };
    throw error;
  } finally {
    busy = false;
    render();
  }
}

function stopPendingPoll() {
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
  const countText = st.total > 0 ? `（${st.done}/${st.total}）` : '';
  const phaseLabel = {
    reading_subs: '正在读取订阅来源',
    eip: `正在探测节点出口 IP${countText}`,
    intel: `正在查询第三方 IP 情报${st.total > 0 ? `（${st.done}/${st.total} 个出口 IP）` : ''}`,
    compiling: '检测已完成，正在编译 YAML 并写入快照',
  }[st.phase] || '正在后台执行中';
  return `Sub-Store 后台运行中：${phaseLabel}，已耗时 ${dur}。`;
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
    if (pendingGeneration !== pg) return;
    pg.trackingUnavailable = false;
    pg.lastCheckedAt = Date.now();
    const st = bind?.runState || bind?.inspectState || null;
    const expectedKind = pg.kind === 'refresh-nodes' ? 'inspect' : 'generate';
    const matchesRun = Boolean(st && (!st.kind || st.kind === expectedKind) && (
      st.requestId ? st.requestId === pg.requestId : Math.abs(st.startedAt - pg.startedAt) <= 10_000
    ));

    if (matchesRun && st) {
      if (st.phase) pg.phase = st.phase;
      if (Number.isInteger(st.done)) pg.done = st.done;
      if (Number.isInteger(st.total)) pg.total = st.total;
      if (Array.isArray(st.logs) && st.logs.length) pg.logs = st.logs;
    }

    if (matchesRun && st.running) {
      pg.idleSince = 0;
      pg.message = formatRunStateProgress(st);
      return;
    }
    if (pg.inFlight) return;

    if (matchesRun && st.ok === false) {
      stopWithFailure(st.errorCode || '', st.errorCode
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
      pg.completedAt = Date.now();
      pg.message = `后台节点刷新已完成（共 ${snapshot.nodes.length} 条记录），已自动同步到当前页面（未保存的编排修改已保留，不生成 YAML）。`;
      notice = `后台节点刷新已完成，本页 ${snapshot.nodes.length} 条节点已自动更新！`;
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
    pg.lastCheckedAt = nowMs;
    pg.consecutiveErrors = 0;
    const capturedMs = Date.parse(snapshot.capturedAt);
    // A concurrent sync may also advance the snapshot. Bind the receipt before
    // accepting a timestamp or marking the user's own generation complete.
    let verifiedYaml;
    if (capturedMs >= pg.startedAt - 2000 && pg.requestId && online.fetchCompletedGeneration) {
      try {
        const fetched = await online.fetchCompletedGeneration(current.active, pg.requestId);
        const full = parseTemplate(fetched.yaml);
        if (fetched.receipt === 'advanced:' + pg.requestId + ':' + await digestIdentity(snapshot) &&
            Array.isArray(full?.proxies) && Array.isArray(full?.['proxy-groups']) &&
            await generationMatches(fetched.yaml, snapshot, savedConfig())) verifiedYaml = fetched.yaml;
      } catch { /* a newer snapshot can arrive before the request's RAM result */ }
      if (pendingGeneration !== pg) return;
    }
    if (verifiedYaml) {
      acceptSnapshot(snapshot);
      stopPendingPoll();
      pg.completed = true;
      pg.completedAt = capturedMs;
      pg.yamlReady = true;
      generated = { state: 'verified', yaml: verifiedYaml };
      pg.message = `正式订阅已完成（${snapshot.nodes.length} 条记录，修订 ${snapshot.revision ?? saved.policy.revision}），完整 YAML 已自动同步到本页（零重复运行），可直接点击「下载运行 YAML」。`;
      notice = '后台正式生成已完成，完整 YAML 已自动就绪！';
    } else {
      pg.idleSince ||= nowMs;
      const latestLabel = Number.isFinite(capturedMs) ? new Date(capturedMs).toLocaleTimeString('zh-CN') : '未知';
      pg.message = capturedMs >= pg.startedAt - 2000
        ? '快照已更新，尚未核对本次生成回执，继续追踪中…'
        : `快照尚未更新（当前最新为 ${latestLabel}），后台可能仍在继续检测或刚收尾，自动继续追踪中…`;
    }
  } catch (error) {
    if (pendingGeneration === pg) {
      if (!pg.inFlight && error?.message === 'E_INSPECT_FETCH_EXPIRED') {
        stopWithFailure('结果不可用', '当前已无法取回本次刷新结果。可重新刷新节点。');
      } else if (!pg.inFlight && ['E_ONLINE_BINDING', 'E_ONLINE_CONFLICT'].includes(error?.message)) {
        stopWithFailure('工作区已更新', '当前配置或模板已变化。重新打开工作台后，再发起新的任务。');
      } else {
        pg.trackingUnavailable = true;
        pg.lastCheckedAt = Date.now();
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

async function refreshNodes(refreshOpts = {}) {
  if (!current || !remote) return;
  const scope = refreshOpts?.scope || '';
  const engCfg = project.policy.workbench?.engine;
  const engineExpected = !engCfg || engCfg.enableIPLens !== false || engCfg.enableNodeForm !== false;
  if (!refreshOpts?.skipPendingConfirm && engineExpected && engineStudio.binding?.hasEngineOperator === false) {
    const repairHint = engineStudio.binding?.canRepairEngine
      ? '建议先取消并点上方红色横幅里的「一键修复组合引擎脚本」无损恢复。'
      : '建议先恢复组合中的 ProxyFlow 引擎脚本后再刷新。';
    if (!confirm(`当前组合缺少有效的 ProxyFlow 命名与检测脚本，此时刷新只能读回无 IP 评分的原始节点（在严格全局筛选下会被大面积排除）。${repairHint}确定仍要继续刷新吗？`)) return;
  }
  if (!refreshOpts?.skipPendingConfirm && pendingGeneration && !pendingGeneration.completed && !pendingGeneration.failed &&
      !confirm('上一次长任务被网关断开，后台可能仍在执行。建议先点「检查后台是否完成」；确定仍要重新刷新订阅节点吗？')) return;
  if (scope === 'eip' &&
      !confirm('将重新探测全部非免测节点的出口 IP，但继续复用 7–14 天 IP 情报缓存（出口未变的节点 0 API 消耗）。预计耗时 1–2 分钟，确定继续吗？')) return;
  if (scope === 'full' &&
      !confirm('全量强制重测将绕过出口缓存与 IP 情报缓存，重新查询已启用的第三方数据源（仍受每日额度软上限与免测保护约束）。预计耗时 2–4 分钟，可能触发网关超时并转入后台运行。确定继续吗？')) return;
  const startedAt = Date.now();
  const reqId = crypto.randomUUID();
  busy = true;
  nodeOperation = { state: 'loading', type: 'refresh' };
  const targetLabel = refreshOpts?.targetLabel || refreshOpts?.targetNodeId || '';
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
    logs: [{ t: startedAt, text: scope === 'node' ? `开始单独重测节点「${targetLabel}」` : '正在向 Sub-Store 发起节点刷新与检测…' }],
    autoPoll: true,
    pollCount: 0,
    pollTimer: null,
    message: '',
  };
  startLiveRunPoll(4000);
  notice = scope === 'node'
    ? `正在单独重测节点「${targetLabel}」的出口与 IP 情报（其余节点复用缓存，预计 3–8 秒）…`
    : scope === 'eip'
      ? '正在重测全部非免测节点的出口 IP（继续复用已有 IP 情报缓存，此操作不生成 YAML）…'
      : scope === 'full'
        ? '正在全量强制重测所有非免测节点（含出口与 IP 情报），请勿重复点击…'
        : '正在按 Sub-Store 缓存设置获取订阅节点。正在实时同步进度…';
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
        !confirm('本次刷新会替换本页当前的节点列表；未保存的编排方案会保留。继续？')) {
      clearPendingGeneration();
      nodeOperation = { state: 'cancelled', type: 'refresh' };
      notice = '已取消节点刷新，保留当前节点数据。';
      return;
    }
    const changed = acceptSnapshot(snapshot);
    clearPendingGeneration();
    nodeOperation = { state: 'success', type: 'refresh', capturedAt: snapshot.capturedAt, count: snapshot.nodes.length };
    notice = scope === 'node'
      ? `已完成节点「${targetLabel}」的重新检测（其余节点已复用缓存）· 仅保留在本页会话。`
      : scope === 'eip'
        ? `已完成 ${snapshot.nodes.length} 个节点的出口重测（未变 IP 已复用情报缓存）· 仅保留在本页会话。`
        : scope === 'full'
          ? `已完成 ${snapshot.nodes.length} 个节点的全量强制重测 · 仅保留在本页会话。`
          : (changed ? `已获取 ${snapshot.nodes.length} 个节点（按 Sub-Store 缓存设置）· 仅保留在本页会话，不生成 YAML。` :
            `已核对 ${snapshot.nodes.length} 个节点（按 Sub-Store 缓存设置）· 仅保留在本页会话。`);
  } catch (error) {
    if (error?.message === 'E_ONLINE_PROCESSING_INTERRUPTED') {
      nodeOperation = { state: 'background', type: 'refresh' };
      if (pendingGeneration) {
        pendingGeneration.inFlight = false;
        pendingGeneration.gatewayTimedOut = true;
        pendingGeneration.logs = [...(pendingGeneration.logs || []), { t: Date.now(), text: '网页请求已断开，开始查询本次刷新进度' }];
      }
      startLiveRunPoll(5000);
      notice = '正在确认本次节点刷新结果。';
      return;
    }
    nodeOperation = { state: 'failed', type: 'refresh' };
    clearPendingGeneration();
    if (error instanceof Error) error.operation = 'refresh-nodes';
    throw error;
  } finally {
    busy = false;
    render();
  }
}

async function persistAutoLocalDraft() {
  if (autoDraftTimer) {
    clearTimeout(autoDraftTimer);
    autoDraftTimer = null;
  }
  if (!online || !current || !localDraftKey) return;
  if (!dirty()) {
    if (localDraftState === 'ready') {
      try { clearLocalDraft(localStorage, localDraftKey); } catch {}
      localDraft = null;
      localDraftState = 'none';
      localDraftSignature = '';
    }
    return;
  }
  if (project.baseText !== remote?.templateFile?.content) return;
  const sig = comparable(project);
  if (localDraftState === 'ready' && localDraftSignature === sig) return;
  try {
    const record = await createLocalDraft({
      policy: project.policy,
      workspace: workspaceScope(current.active),
      template: project.template,
      baselinePolicyContent: remote.policyFile.content,
    });
    writeLocalDraft(localStorage, localDraftKey, record);
    if (comparable(project) === sig) {
      localDraft = record;
      localDraftState = 'ready';
      localDraftSignature = sig;
      const focused = document.activeElement;
      if (!focused || !focused.matches?.('input, textarea, select')) render();
    }
  } catch {
    // Silent best-effort local crash recovery; never interrupts editing.
  }
}

function scheduleAutoLocalDraft() {
  if (autoDraftTimer) {
    clearTimeout(autoDraftTimer);
    autoDraftTimer = null;
  }
  if (!online || !current || !localDraftKey) return;
  if (!dirty()) {
    if (localDraftState === 'ready') {
      try { clearLocalDraft(localStorage, localDraftKey); } catch {}
      localDraft = null;
      localDraftState = 'none';
      localDraftSignature = '';
    }
    return;
  }
  if (project.baseText !== remote?.templateFile?.content) return;
  autoDraftTimer = setTimeout(() => { void persistAutoLocalDraft(); }, 500);
}

async function saveLocalDraft() {
  if (!current || !localDraftKey) throw new Error('E_ONLINE_BINDING');
  if (project.baseText !== remote.templateFile.content) throw new Error('E_LOCAL_DRAFT_PAIR');
  if (guardStaged('保存本机草稿', 'draft-save')) return;
  const record = await createLocalDraft({
    policy: project.policy,
    workspace: workspaceScope(current.active),
    template: project.template,
    baselinePolicyContent: remote.policyFile.content,
  });
  const size = writeLocalDraft(localStorage, localDraftKey, record);
  localDraft = record;
  localDraftState = 'ready';
  localDraftSignature = comparable(project);
  notice = `本机暂存已更新 · ${new Date(record.savedAt).toLocaleString('zh-CN')} · ${size.toLocaleString()} 字节。未写入 Sub-Store。`;
}

function pairBaseline() {
  return templateCandidateBaseline ?? { policyFile: remote.policyFile, templateFile: remote.templateFile };
}

async function pairRevision() {
  const baseline = pairBaseline();
  return Math.max(parsePolicy(baseline.policyFile.content).revision, project.policy.revision) + 1;
}

async function exportPairRecovery() {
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
  pairDownloadIssued = true;
  pairDownloadConfirmed = false;
  notice = '已发起私密恢复备份下载。请确认文件已保存，再勾选确认后更新远程模板和方案。';
}

async function updateTemplatePair() {
  if (!current || !localDraftKey || !needsPair()) throw new Error('E_TEMPLATE_PAIR_CONTRACT');
  if (!pairDownloadIssued || !pairDownloadConfirmed) throw new Error('E_PAIR_BACKUP_REQUIRED');
  if (!isStandard(project.policy) || project.policy.workbench?.contract !== 'explicit-members-v1') {
    throw new Error('E_TEMPLATE_PAIR_CONTRACT');
  }
  const baseline = pairBaseline();
  const next = await prepareProject(project, await pairRevision());
  await verifyTemplate(next.policy, next.template);
  const policyContent = policyForSave(next);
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
  };
  writePairJournal(localStorage, localDraftKey, journal);
  busy = true;
  pairRecovery = { type: 'updating', journal };
  connectionStatus = '正在更新模板和方案';
  notice = '正在依次更新 Template 与 Policy。中间阶段原生生成应因 templateId 不一致而失败关闭。';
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
    focusedRuleId = '';
    invalidateGenerated();
    resetStagedInputs();
    editHistory = createHistory(project, `正式方案 修订 ${next.policy.revision}`);
    try { clearLocalDraft(localStorage, localDraftKey); } catch {}
    localDraft = null;
    localDraftState = 'none';
    localDraftSignature = '';
    connectionStatus = '已连接';
    notice = 'Template 与 Policy 已分别写入并读回核对。Sub-Store Files 不提供跨文件事务或 CAS。';
    pairDownloadIssued = false;
    pairDownloadConfirmed = false;
    panel = null;
  } catch (error) {
    if (error.message === 'E_TEMPLATE_PAIR_UNKNOWN') {
      templateMismatch = true;
      connectionStatus = '远程配对待核对';
      try {
        const currentPair = await online.refreshTemplate(current.active);
        pairRecovery = await pairJournalState({ active: current.active, ...currentPair }, localDraftKey) ?? { type: 'unknown', journal };
      } catch { pairRecovery = { type: 'unknown', journal }; }
    } else {
      try { pairRecovery = readPairJournal(localStorage, localDraftKey) ? { type: 'unknown', journal } : null; }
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
  policyForSave(targetProject);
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
  notice = '已根据恢复记录完成 Policy 写入并读回核对。原生生成仍须单独执行验证。';
}

async function restoreLocalDraft() {
  if (!current || !localDraftKey || localDraftState !== 'ready') throw new Error('E_LOCAL_DRAFT_CONFLICT');
  const record = readLocalDraft(localStorage, localDraftKey);
  const pair = await online.refreshTemplate(current.active);
  if (!record || !localDraftMatchesWorkspace(record, workspaceScope(current.active)) ||
      record.baselinePolicyDigest !== await digestIdentity(pair.policyFile.content) ||
      record.workspace.templateId !== await digestIdentity(parseTemplate(pair.templateFile.content))) {
    localDraftState = 'conflict';
    throw new Error('E_LOCAL_DRAFT_CONFLICT');
  }
  const draftPolicy = parsePolicy(JSON.stringify(record.policy));
  if (draftPolicy.profileId !== current.active.profileId ||
      (draftPolicy.workbench?.templateId !== undefined && draftPolicy.workbench.templateId !== record.workspace.templateId)) {
    localDraftState = 'conflict';
    throw new Error('E_LOCAL_DRAFT_CONFLICT');
  }
  resetStagedInputs();
  const restoredProject = { ...project, policy: draftPolicy };
  localDraftSignature = comparable(restoredProject);
  commitEdit(restoredProject, { title: '恢复本机暂存编辑', detail: '恢复浏览器自动暂存的编排设置' }, '已恢复上次未提交的本机编辑 · 尚未保存到 Sub-Store');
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
  notice = '已清除本机未提交暂存；Sub-Store 云端方案未变化。';
}

async function save() {
  if (needsPair()) {
    panel = { type: 'save-pair', center: true };
    render();
    return;
  }
  if (guardStaged('保存方案', 'save')) return;
  const check = picture();
  if (!check.ok || !project.snapshot?.nodes.length || (!current && project.snapshot?.kind !== 'production')) {
    notice = (!current && project.snapshot?.kind !== 'production')
      ? '完整备份需要包含连接数据的本地节点 YAML；脱敏快照仅支持导出配置方案 JSON。'
      : '当前配置存在阻断项或缺少节点数据，请先在「配置检查」中处理。';
    if (!check.ok) view = 'issues';
    render();
    return;
  }
  busy = true;
  render();
  try {
    const revision = current ? Math.max(remote.policyFile.content
      ? parsePolicy(remote.policyFile.content).revision : 0, project.policy.revision) + 1 : project.policy.revision;
    const next = await prepareProject(project, revision);
    if (current) {
      const content = policyForSave(next);
      const configDigest = await digestIdentity([next.template, next.policy]);
      remote.policyFile = await online.save(current.active, remote.policyFile, remote.templateFile.content, content);
      remote.configDigest = configDigest;
      notice = '已保存并读回配置方案 · 修订 ' + next.policy.revision;
    } else {
      await exportBackup(next);
      notice = '已发起可恢复备份下载。请在浏览器中确认文件已下载。';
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
      catch { notice += '；本机旧暂存未能清理'; }
      localDraft = null;
      localDraftState = 'none';
      localDraftSignature = '';
    }
    panel = null;
  } finally {
    busy = false;
  }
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
  notice = '已生成并下载 OpenClash YAML。';
}

async function generate({ skipConfirm = false, platform = '' } = {}) {
  if (!current || busy || dirty() || needsPair() || templateMismatch) return;
  if (!skipConfirm) {
    const msg = pendingGeneration && !pendingGeneration.completed && !pendingGeneration.failed
      ? '上一次任务仍在后台追踪。确定要发起新的生成吗？'
      : platform ? '将按已保存的方案和平台设置生成 OpenClash YAML。是否继续？'
      : '正式生成会按当前 Sub-Store 组合及其缓存策略采集节点，并使用已保存的方案和模板生成完整 YAML。是否继续？';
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
  notice = skipConfirm
    ? '正在直接复用热缓存获取完整 YAML…'
    : '正在生成正式订阅，进度与阶段日志将在下方实时更新。';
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
        message: '已生成完整 YAML 并核对回执，可直接点击「下载运行 YAML」或在下方预览。',
      };
      generated = { state: 'verified', yaml };
      notice = '已生成完整 YAML 并核对回执，可直接下载或同步至客户端。';
    } catch (error) {
      clearPendingGeneration();
      generated = { state: 'unverified', issue: userFailure(error, '核对生成结果') };
      notice = '已收到订阅 YAML，当前结果待核对。';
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
      notice = '网页请求已断开，正在确认本次生成结果。';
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

async function loadLocal(action, file) {
  if (current && ['nodes', 'snapshot'].includes(action)) throw new Error('E_RESTRICTED');
  if (file.size > (action === 'backup' ? maxBackupBytes : maxInputBytes)) {
    throw new Error(action === 'backup' ? 'E_BACKUP_SIZE' : 'E_IMPORT_SIZE');
  }
  const text = await file.text();
  if (action === 'nodes') {
    const sourceId = offlineSourceId.trim() || file.name;
    if (sourceId.length > 256 || ['__proto__', 'constructor', 'prototype'].includes(sourceId)) throw new Error('E_SOURCE_ID');
    const nodes = await parseNodeFile(text, sourceId);
    const next = await addNodeSource(project, sourceId, nodes);
    if (Object.hasOwn(project.sources, sourceId) && project.sources[sourceId] !== next.sources[sourceId]) {
      const impact = changeSummary({ ...project, sources: next.sources }, next).length;
      if (!confirm(`替换节点来源 ${sourceId}？当前预览有 ${impact} 项编排影响；节点来源更新不进入编辑历史，无法通过撤销恢复旧来源。`)) return;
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
      profileChanged ? '已导入脱敏快照（工作区身份已变更，编辑历史基线已重置）' : '已导入脱敏快照',
      profileChanged ? '导入脱敏快照后的基线' : null,
    );
  }
  if (action === 'template') {
    const raw = parseTemplate(text);
    if (!Array.isArray(raw?.['proxy-groups'])) throw new Error('E_TEMPLATE_STRUCTURE');
    templateText = text;
    templateStatus = '已读取本地 YAML · 等待检查';
    if (!current && !project.template && project.policyImported) {
      await verifyTemplate(project.policy, raw);
      panel = null;
      templateText = null;
      focusedRuleId = '';
      const next = { ...project, template: raw, baseText: text, templateLabel: file.name };
      commitEdit({ ...next, importBaseline: baselineOf(next) },
        { title: '载入配套模板', target: file.name }, '已载入配套模板 · 尚未保存');
      return;
    }
    await stageTemplateText(text, file.name);
  }
  if (action === 'online-policy') {
    if (!current || !project.template) throw new Error('E_ONLINE_BINDING');
    let parsed;
    try { parsed = parseBackup(text); }
    catch { parsed = parsePolicy(text); }
    let sourceKind = 'policy';
    let rawPolicy = parsed;
    let hasDifferentTemplate = false;
    if (parsed && typeof parsed === 'object' && (parsed.kind === 'proxy-workflow-standard-draft' || parsed.kind === 'proxy-workflow-backup') && parsed.policy) {
      sourceKind = parsed.kind === 'proxy-workflow-standard-draft' ? 'draft' : 'backup';
      rawPolicy = parsed.policy;
      hasDifferentTemplate = typeof parsed.baseText === 'string' && parsed.baseText.trim() !== project.baseText.trim();
    }
    const candidate = asWorkbench(rawPolicy);
    requirePolicy(candidate);
    const liveTemplateId = await digestIdentity(project.template);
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
    const evalRes = evaluate(proposed);
    const changes = changeSummary(project, proposed);
    panel = {
      type: 'policy-import-review',
      center: true,
      fileName: file.name,
      sourceKind,
      hasDifferentTemplate,
      proposed,
      changes,
      diagnostics: evalRes.diagnostics,
    };
    return;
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
        '已导入配置方案（工作区身份已变更，编辑历史基线已重置）',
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
    if (draft) {
      panel = null;
      applyResourceUpdate(
        { ...restored, importBaseline: baselineOf(restored) },
        '已恢复未验证草稿（编辑历史基线已重置）· 尚未保存',
        '恢复未验证草稿后的基线',
      );
      return;
    }
    saved = project = restored;
    templateText = null;
    resetStagedInputs();
    editHistory = createHistory(project, '恢复的离线项目基线');
    panel = null;
    notice = '已恢复离线项目';
  }
}

function openPicker(mode, group, parent = null) {
  panel = { type: 'picker', mode, group, parent, query: '', scope: 'all', selected: [] };
}

function renameOrRemoveGroup(name) {
  return changePolicy(project, (nextPolicy, settings) => {
    settings.layout = groupLayout(project).filter(group => group.name !== name);
    if (settings.groupRoles) settings.groupRoles = settings.groupRoles.filter(value => value !== name);
    delete nextPolicy.groups[name];
    if (settings.memberships) delete settings.memberships[name];
    if (settings.pendingImport?.includes(name)) resolvePending(settings, name);
  });
}

function commitEngineUpdate(res, coalesceKey = '') {
  if (!res.policyChanged) {
    if (res.notice) notice = res.notice;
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
    if (res.notice) notice = res.notice;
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
    notice = engineStudio.hideIp ? '已开启截图隐私保护：隐藏出口 IP 与外链' : '已显示出口 IP';
    render();
    return;
  }
  if (action === 'hide-ip-set') {
    engineStudio.hideIp = id === 'yes';
    render();
    return;
  }
  if (action === 'copy-exit-ip') {
    if (id) {
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(id).catch(() => {});
      notice = `已复制出口 IP：${id}`;
    }
    render();
    return;
  }
  if (action === 'copy-output-url') {
    if (online?.generateUrl) {
      if (navigator.clipboard?.writeText) void navigator.clipboard.writeText(online.generateUrl).catch(() => {});
      notice = '已复制 Sub-Store 输出文件链接（含管理路径，请勿公开分享；若启用了 Cloudflare Access 或局域网部署，请在 Sub-Store 同步到 Gist 后订阅）。';
    }
    render();
    return;
  }
  if (action === 'engine-secrets-open') {
    if (online && current) {
      try {
        engineStudio.binding = await online.readEngineBinding(current.active);
      } catch { /* keep cached binding status if transient read fails */ }
    }
    panel = createApiSecretsDraft(engineStudio.binding, current?.active);
    render();
    return;
  }
  if (panel?.type === 'api-secrets' && action.startsWith('sec-')) {
    const draft = panel;
    const wasViewing = draft.viewing?.id === id;
    hideApiProvider(draft);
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
      notice = '已复制占位模板，请在 Sub-Store 私有文件中填写密钥';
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
  if (action === 'ops-open') {
    const mappedTab = id === 'upgrade' ? 'upgrade' : (id === 'cache' || id === 'guide') ? 'guide' : 'schedule';
    panel = null;
    view = 'settings';
    settingsTab = mappedTab;
    const draft = ensureOpsDraft(mappedTab === 'upgrade' ? 'upgrade' : mappedTab === 'guide' ? 'cache' : 'schedule');
    draft.tab = mappedTab === 'upgrade' ? 'upgrade' : mappedTab === 'guide' ? 'cache' : 'schedule';
    render();
    refreshOpsStatusAsync(draft, mappedTab === 'upgrade');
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
      if (!confirm(`确认将当前工作区升级至 v${targetVer}（${targetTag}）？\n\n升级前会自动校验全部文件 SHA-256 并保存旧版备份，你的策略（Policy）、模板与密钥保持零改动。`)) return;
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
      if (!confirm(`确认将工作区代码回退至 ${verLabel}？\n\n仅恢复旧版核心、入口、工作台与引擎脚本，不会改动你已保存的策略（Policy）、模板与密钥。`)) return;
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
        notice = id === 'link' ? '已复制远程引擎链接。' : '已复制部署/核验命令。';
      } catch {
        notice = '请手动选中复制上方命令或链接。';
      }
      render();
      return;
    }
    if (action === 'ops-copy-cron') {
      try {
        await navigator.clipboard.writeText(id);
        draft.copiedCron = id;
        notice = `已复制定时表达式：${id}`;
      } catch {
        notice = `请手动复制定时表达式：${id}`;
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
            notice = draft.feedback.text;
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
    panel.saving = true;
    panel.error = '';
    render();
    try {
      const result = await online.saveApiSecrets(current.active, submission);
      engineStudio.binding = result.binding;
      draft.values = {};
      draft.revealed = {};
      if (panel !== draft) return;
      panel = null;
      notice = result.autoBound
        ? `已创建并绑定 Sub-Store 私有密钥文件，当前共配置 ${result.configuredApiCount}/15 个官方数据源`
        : `已更新 Sub-Store 私有密钥文件，当前共配置 ${result.configuredApiCount}/15 个官方数据源`;
    } catch (error) {
      if (panel === draft) {
        panel.saving = false;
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
    case 'view': {
      if (view === 'settings' && id !== 'settings' && opsDraft) {
        hideApiProvider(opsDraft);
        opsDraft.revealInput = false;
      }
      view = id;
      if (id !== 'template') focusedRuleId = '';
      if (id === 'settings') {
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
        title: allow ? (wasExcluded ? '加入全局豁免放行' : '加入豁免全局排除') : '取消豁免全局排除',
        target: label,
      }, allow
        ? `已将「${label}」豁免全局排除（不受未来全局筛选波动影响，保留真实 IP 评分），可随时撤销。`
        : `已取消「${label}」的全局豁免。`);
    }
    case 'node-sub-open': view = 'node'; nodeSub = id; break;
    case 'navgroup': groupKey = id; memberQuery = ''; memberTab = 'all'; break;
    case 'navnode': nodeKey = id; break;
    case 'navline': lineKey = id; break;
    case 'member-tab': memberTab = id; break;
    case 'dismiss-notice':
      notice = '';
      lastNoticeKey = '';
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
      if (!targetLine || targetLine.paused || !targetLine.active || targetLine.legacy) break;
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
        title: `移除失效链式线路「${lineTitle}」`,
        subject: { kind: 'line', name: lineTitle },
        text: '仅移除该条失效线路及其在策略组和前置绑定中的引用，不影响其他线路或仍生效的节点设置（支持撤销）。',
        proposed,
        run: () => commitEdit(proposed, { title: '移除失效链式线路', target: lineTitle }, `已移除失效线路「${lineTitle}」`),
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
        notice = `已应用「${target.label.replace(/待应用$/, '')}」。`;
      }
      break;
    }
    case 'staged-discard-one': {
      const target = stagedEntries(data).find(e => e.id === id);
      if (target) {
        discardSingleStaged(target);
        notice = `已放弃「${target.label}」。`;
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
      if (after === 'draft-save') { await saveLocalDraft(); return; }
      notice = '已应用全部暂存修改。';
      break;
    }
    case 'staged-resolve-discard': {
      const after = draft?.afterAction;
      for (const entry of stagedEntries(data)) discardSingleStaged(entry);
      panel = null;
      if (after === 'save') { await save(); return; }
      if (after === 'draft-save') { await saveLocalDraft(); return; }
      notice = '已放弃全部暂存修改。';
      break;
    }
    case 'changes': panel = { type: 'changes' }; break;
    case 'save': panel = { type: 'save-pair', center: true }; break;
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
        notice = `已回到「${res.label}」（撤销后续 ${res.revertedCount} 条编辑），并按当前节点重算。`;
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
        notice = `已撤销：${res.entry.title}`;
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
    case 'quick-relax-quality': {
      const fd = ensureUnifiedDraft(openFilter(scopeExistingRule('global'), null, false, null));
      applyQualityPresetToDraft(fd, 'exclude-high-risk');
      const nextRule = filterTree(fd);
      delete filterDrafts.global;
      return commitEdit(filteredProject('global', nextRule), {
        title: '临时切回「排除高风险」',
        target: '全局筛选',
        detail: '保留未检测节点，待引擎检测恢复后可切回',
      }, '已切回「排除高风险」（保留未检测节点），可随时撤销。');
    }
    case 'quick-exempt-source': {
      const src = String(id || '').trim();
      if (!src) break;
      const prevRaw = String(project.policy.workbench?.engine?.iplens?.exemptSources || '');
      const list = prevRaw.split(/[,，\n|]+/).map(s => s.trim()).filter(Boolean);
      if (list.includes(src)) break;
      const joined = [...list, src].join(',');
      if (joined.length > 512) {
        notice = '免测保护来源列表已超过 512 字符上限，请前往「命名与检测」精简后再添加。';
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
      }, `已将「${src}」加入免测保护（保存方案并重新生成后生效，将跳过探测并直接放行），可随时撤销。`);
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
      notice = '已放弃未应用的筛选修改';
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
      return commitEdit(filteredProject(id, rule), {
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
        templateStatus = '模板候选为空或仅包含空白字符，无法检查或应用。';
        break;
      }
      templateStatus = '正在检查模板结构与现有编排兼容性…';
      render();
      await stageTemplateText(candidate, project.templateLabel ?? fileLabel(remote?.templateFile) ?? '工作区模板');
      templateStatus = '检查完成 · 请确认影响后应用';
      break;
    }
    case 'template-apply': await applyTemplate(draft); break;
    case 'template-export-text': {
      const candidate = currentTemplateText();
      if (!candidate) {
        templateStatus = '当前模板候选为空，未导出文件。';
        break;
      }
      download('proxyflow-template-candidate.yaml', candidate, 'application/yaml');
      templateStatus = '已发起模板候选下载，请在浏览器确认文件已保存。';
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
    case 'import-resolve':
      return commitEdit(changePolicy(project, (_policy, settings) => resolvePending(settings, item.name)),
        { title: '确认待处置成员设置', target: item.name });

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
      return commitEdit(next, { title: '迁移连接身份' }, '已应用迁移，待保存方案');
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
      const proposed = renameOrRemoveGroup(id);
      panel = {
        type: 'confirm',
        center: true,
        parent: draft,
        title: '删除策略组',
        subject: referenceEntity(data, id),
        proposed,
        text: '删除会应用到当前编辑。规则、前置及其他组的剩余引用需在保存前处理。',
        run: () => commitEdit(proposed, { title: '删除策略组', target: id }),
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
        text: '将删除链式线路、附属待重绑记录及方案内的人工分组关系。模板中的剩余引用需在保存前处理。',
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
        if (!chosen || frontChoice(chosen, draft.parent.nodeId, data)) break;
        draft.parent.target = chosen.kind === 'group' ? { kind: 'group', name: chosen.name } : { kind: 'node', id: chosen.id };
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
      notice = `已导出便携纯净模板（含 ${baked.summary.groupCount} 个策略组，已剥离全部节点与凭据，可直接给其他前端使用或留档）。`;
      break;
    }
    case 'export-provider-template': {
      if (!project.template) break;
      const built = buildProviderTemplate({ template: project.template, policy: project.policy });
      download('proxyflow-provider-template.yaml', built.yaml, 'application/yaml');
      providerExportReport = { summary: built.summary, downgrades: built.downgrades };
      notice = built.downgrades.length
        ? `已导出 Provider 离线模板（含 ${built.summary.providerGroupCount} 个节点池策略组，其中 ${built.downgrades.length} 项精细条件已标注降级说明）。`
        : `已导出 Provider 离线模板（含 ${built.summary.providerGroupCount} 个节点池策略组，零降级、零隐私泄露）。`;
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
        notice = `已在 Sub-Store 创建纯节点文件「${created.name}」。可在上方文件列表复制链接。`;
      } catch (err) {
        if (err?.message === 'E_PROVIDER_FILE_EXISTS' && !another) {
          occupiedDistributionNames.add(targetName);
          companionOutputs = await online.listCompanionOutputs(current.active).catch(() => companionOutputs);
        }
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        notice = err?.message === 'E_PROVIDER_FILE_EXISTS'
          ? `Sub-Store 中已存在同名文件「${targetName}」，已取消创建以免覆盖。`
          : err?.message === 'E_PROVIDER_NAME_INVALID'
            ? '文件名格式无效（仅支持字母、数字及 ._ -，且须以字母或数字开头）。'
            : `创建纯节点订阅失败：${feedbackText(f)}（${tech}）`;
      } finally {
        providerCreateBusy = false;
      }
      break;
    }
    case 'output-tab': {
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
      notice = '已填入示例，可在创建文件前调整参数。';
      break;
    }
    case 'unlock-overlay-edit': {
      if (overlayEditing && !overlayEditing.managed) {
        overlayEditUnlocked = true;
        notice = `已解锁「${overlayEditing.targetFileName}」，现在可编辑差异参数并保存。`;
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
      notice = '';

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
        notice = '';
      } catch (err) {
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        notice = `读取平台差异参数失败：${feedbackText(f)}（${tech}）`;
      } finally {
        overlayCreateBusy = false;
      }
      break;
    }
    case 'save-overlay-file': {
      if (!current || !online || !overlayEditing || overlayEditing.managed || !overlayEditUnlocked || overlayCreateBusy) break;
      const check = validatePlatformOverlay(overlayYaml);
      if (!check.ok) { notice = feedbackText(check.code); break; }
      overlayCreateBusy = true;
      render();
      try {
        const savedFile = await online.saveOverlayFile(current.active, overlayEditing.targetFileName, overlayEditing.expectedFile, overlayYaml);
        overlayEditing = { ...overlayEditing, expectedFile: savedFile };
        overlayEditUnlocked = false;
        notice = `已保存「${overlayEditing.targetFileName}」的配置，下次拉取「${overlayEditing.outputName}」时生效。`;
      } catch (err) {
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        notice = `保存平台差异参数失败：${feedbackText(f)}（${tech}）`;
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
      if (!check.ok) { notice = feedbackText(check.code); break; }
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
        notice = `已在 Sub-Store 创建订阅文件「${created.name}」。可在上方文件列表复制链接。`;
      } catch (err) {
        if (err?.message === 'E_OVERLAY_FILE_EXISTS' && !another) {
          occupiedDistributionNames.add(targetName);
          companionOutputs = await online.listCompanionOutputs(current.active).catch(() => companionOutputs);
        }
        const f = userFailure(err);
        const tech = f.detail ? `${f.code} · ${f.detail}` : f.code;
        notice = `创建平台差异订阅失败：${feedbackText(f)}（${tech}）`;
      } finally {
        overlayCreateBusy = false;
      }
      break;
    }
    case 'export-overlaid-yaml': {
      if (!project.template) break;
      const check = validatePlatformOverlay(overlayYaml);
      if (!check.ok) { notice = feedbackText(check.code); break; }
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
      notice = fileName === 'proxyflow-overlaid.yaml'
        ? `已导出应用平台覆写后的完整 Mihomo YAML（已合并 ${check.keys.length} 项平台参数）。`
        : `已导出应用平台覆写后的纯净模板 YAML（不含私人节点；完整带节点订阅请由 Sub-Store 附属输出文件生成）。`;
      break;
    }
    case 'copy-companion-url': {
      const target = companionOutputs.find(c => c.name === id);
      if (target?.url && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(target.url).catch(() => {});
        notice = `已复制「${target.name}」的 Sub-Store 文件链接（含管理路径，请勿公开分享；启用了 Access 时请改用 Gist 同步）。`;
      }
      break;
    }
    case 'export-policy': {
      const prepared = await prepareProject(project);
      download('proxyflow-policy.json', policyForExport(prepared));
      notice = data.ok
        ? '已导出编排方案 JSON（不含模板正文与节点凭据）。'
        : '已导出当前编排方案 JSON（含待修复项，后续可通过导入继续编辑）。';
      break;
    }
    case 'policy-import-apply': {
      if (panel?.type !== 'policy-import-review' || !panel.proposed) break;
      const { proposed, fileName } = panel;
      panel = null;
      resetStagedInputs();
      commitEdit(proposed, { title: '导入编排方案 JSON', target: fileName }, '已将编排方案载入当前编辑（尚未保存到 Sub-Store，可随时撤销）');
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
      notice = `正在从服务端安全恢复组合「${current.active.collection}」中的 ProxyFlow 引擎脚本…`;
      render();
      try {
        const res = await online.repairEngineOperator(current.active);
        const refreshed = await online.readEngineBinding(current.active);
        engineStudio.binding = refreshed;
        engineStudio.bindingError = '';
        notice = res.mode === 're-enabled'
          ? `已重新启用组合「${current.active.collection}」中的 ProxyFlow 引擎脚本（保留全部 ${res.subscriptionsCount} 个订阅来源），现在可直接刷新订阅节点或生成正式订阅。`
          : `已无损恢复组合「${current.active.collection}」中的 ProxyFlow 引擎脚本与密钥绑定（保留全部 ${res.subscriptionsCount} 个订阅来源），现在可直接刷新订阅节点或生成正式订阅。`;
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
      await refreshNodes({ scope: 'node', targetNodeId: id, targetLabel: named(targetNode) });
      break;
    }
    case 'refresh-eip-all': await refreshNodes({ scope: 'eip' }); break;
    case 'refresh-full-all': await refreshNodes({ scope: 'full' }); break;
    case 'draft-save': await saveLocalDraft(); break;
    case 'draft-restore': await restoreLocalDraft(); break;
    case 'draft-discard': discardLocalDraft(); break;
    case 'pair-export': await exportPairRecovery(); break;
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
    notice = failure.code === 'E_POLICY_SCHEMA' && error?.issues?.length ? error.issues :
      [failure, ...(error?.issues ?? [])];
  }
  render();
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
      fd.justSelected = true;
      pendingFocusField = `f-tentry:${comboKey}`;
      render();
    }
    return;
  }
});

root.addEventListener('focusin', event => {
  const comboInput = event.target.closest?.('[data-combo-input]');
  if (!comboInput) return;
  const comboKey = comboInput.dataset.comboInput;
  const idx = comboKey.lastIndexOf(':');
  const scope = comboKey.slice(0, idx);
  const fd = ensureFilterDraft(scope);
  if (fd.comboOpen !== comboKey && !fd.justSelected) {
    fd.comboOpen = comboKey;
    pendingFocusField = `f-tentry:${comboKey}`;
    render();
  }
  if (fd.justSelected) fd.justSelected = false;
});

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
  if (!event.target.closest?.('.combo-wrap')) {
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
  if (fieldName === 'pairBackupSaved') {
    pairDownloadConfirmed = pairDownloadIssued && control.checked;
    render();
    return;
  }
  if (file && control.files[0]) {
    void handle(() => loadLocal(file, control.files[0]));
    return;
  }
  if (fieldName === 'f-quality-allow-failed') {
    const fd = ensureFilterDraft('global');
    applyQualityPresetToDraft(fd, 'clean-moderate', { allowFailed: control.checked });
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
      notice = extracted.summary.empty
        ? `已比对「${uploaded.name}」，未发现与主模板不同的平台参数。`
        : `已从「${uploaded.name}」自动提取 ${Object.keys(extracted.overlay).length} 项平台覆写差异（节点与分流规则已自动跳过，主模板未改动）。`;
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
        notice = '前置专用组不能包含链式线路。请先从该组移除链式线路，再调整用途。';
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
      commitEdit(next, { title: '修改节点用途', target: named(n), detail: roles[control.value] });
    }
    return;
  }
  if (fieldName === 'extract' && panel?.type === 'template-review') {
    const review = panel;
    const extracted = control.value === 'yes';
    const stem = review.options.label.slice(0, 235) + ' · 节点';
    let sourceId = stem;
    for (let index = 2; Object.hasOwn(project.sources, sourceId); index++) sourceId = `${stem} ${index}`;
    const options = { ...review.options, extractedSource: extracted ? sourceId : undefined };
    void handle(async () => {
      busy = true;
      render();
      try {
        const plan = await planTemplateImport(project, review.raw, options);
        if (panel === review) Object.assign(review, { plan, options, extracted });
      } finally { busy = false; }
    });
    return;
  }
  if (fieldName === 'templateMap' && panel?.type === 'template-review') {
    const review = panel;
    void handle(async () => {
      busy = true;
      render();
      try {
        const groupMappings = { ...(review.options.groupMappings ?? {}) };
        if (control.value) groupMappings[control.dataset.name] = control.value;
        else delete groupMappings[control.dataset.name];
        const options = { ...review.options, groupMappings };
        const plan = await planTemplateImport(project, review.raw, options);
        if (panel === review) Object.assign(review, { options, plan });
      } finally { busy = false; }
    });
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
        (item.kind === 'line' && !item.active)) return render();
    matrix.error = control.checked ? memberRestriction(data, target, item) : '';
    if (!matrix.error && control.checked !== isGroupMember(target, item)) {
      const isAuto = Boolean(item.id && target.automatic.includes(item.id));
      matrix.next = adjustMember(matrix.next, target, item, control.checked ? 'add' : (isAuto ? 'remove' : 'restore'));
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
      updateCondition(tree, `${mapped}:${path}`, control.value);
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
      if (!value) {
        delete panel.revealed[provId + ':' + key];
        control.type = 'password';
        reveal.textContent = '显示';
        reveal.title = '显示本次输入';
      }
    }
    if (value.trim()) delete panel.cleared[provId];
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
          fd.justSelected = true;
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
    if (panel) { event.preventDefault(); close(); }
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
  if (dirty() || stagedReasons().length || needsPair()) {
    event.preventDefault();
    event.returnValue = '';
  }
});

render();
if (online) void handle(() => connect(false));
