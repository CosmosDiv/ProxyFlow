export const HISTORY_LIMIT = 30;

/**
 * Extract only editable authoring state from a project.
 * Deliberately excludes `snapshot` and `sources` (node resources), `nodeImpact`,
 * remote binding, saved baseline, and generated output receipts so history rollback
 * ALWAYS recomputes against the latest node resources and never creates split-brain
 * divergence between `sources`, `snapshot`, and backup restoration.
 */
export function extractEditState(project) {
  const importBaseline = project.importBaseline ? {
    policy: project.importBaseline.policy,
    template: project.importBaseline.template,
    baseText: project.importBaseline.baseText,
    templateLabel: project.importBaseline.templateLabel ?? null,
  } : null;
  return structuredClone({
    policy: project.policy,
    template: project.template,
    baseText: project.baseText,
    templateLabel: project.templateLabel ?? null,
    importBaseline,
    importDetails: project.importDetails ?? null,
    importSummary: project.importSummary ?? null,
    policyImported: Boolean(project.policyImported),
  });
}

export function editSignature(state) {
  return JSON.stringify([state.policy, state.baseText]);
}

export function applyEditState(currentProject, state) {
  const restored = structuredClone(state);
  const next = {
    ...currentProject,
    policy: restored.policy,
    template: restored.template,
    baseText: restored.baseText,
  };
  if (restored.templateLabel) next.templateLabel = restored.templateLabel;
  else delete next.templateLabel;
  if (restored.importBaseline) {
    next.importBaseline = {
      ...restored.importBaseline,
      sources: currentProject.sources ?? {},
      snapshot: currentProject.snapshot,
    };
  } else delete next.importBaseline;
  if (restored.importDetails) next.importDetails = restored.importDetails;
  else delete next.importDetails;
  if (restored.importSummary) next.importSummary = restored.importSummary;
  else delete next.importSummary;
  if (restored.policyImported) next.policyImported = true;
  else delete next.policyImported;
  return next;
}

export function createHistory(initialProject, baselineLabel = '上次正式保存后的编辑基线') {
  return {
    limit: HISTORY_LIMIT,
    baseline: extractEditState(initialProject),
    baselineLabel,
    entries: [],
    dropped: 0,
    seq: 0,
  };
}

export function pushHistory(store, beforeProject, afterProject, meta = {}) {
  const before = extractEditState(beforeProject);
  const after = extractEditState(afterProject);
  if (editSignature(before) === editSignature(after)) return false;
  const at = meta.at ?? new Date().toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  store.seq += 1;
  store.entries.push({
    id: store.seq,
    title: meta.title || '修改编排',
    target: meta.target || '',
    detail: meta.detail || '',
    at,
    before,
    after,
  });
  while (store.entries.length > store.limit) {
    const evicted = store.entries.shift();
    // Advance earliest reachable baseline to the evicted step's post-state
    // so we never claim the user can still jump back to an unreachable baseline.
    store.baseline = evicted.after;
    store.baselineLabel = `已保留的最早状态（之前 ${store.dropped + 1} 条已超出 ${store.limit} 条上限）`;
    store.dropped += 1;
  }
  return true;
}

export function undoLast(store, currentProject) {
  if (!store.entries.length) return null;
  const entry = store.entries.pop();
  return {
    entry,
    project: applyEditState(currentProject, entry.before),
  };
}

/**
 * Restore to a specific step index in `store.entries`, or `-1` for `store.baseline`.
 * Truncates all subsequent entries after the restored point.
 */
export function restoreToStep(store, currentProject, targetIndex) {
  if (targetIndex < -1 || targetIndex >= store.entries.length) return null;
  if (targetIndex === store.entries.length - 1) return null;
  const revertedCount = store.entries.length - 1 - targetIndex;
  const targetState = targetIndex === -1 ? store.baseline : store.entries[targetIndex].after;
  const label = targetIndex === -1 ? '最早保留基线' : store.entries[targetIndex].title;
  store.entries = targetIndex === -1 ? [] : store.entries.slice(0, targetIndex + 1);
  return {
    revertedCount,
    label,
    project: applyEditState(currentProject, targetState),
  };
}
