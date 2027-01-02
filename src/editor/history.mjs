export const HISTORY_LIMIT = 10;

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

export function createHistory() {
  return { entries: [] };
}

export function pushHistory(store, before, after, meta = {}) {
  if (editSignature(before) === editSignature(after)) return false;
  store.entries.push({ title: meta.title || '修改编排', before: extractEditState(before) });
  if (store.entries.length > HISTORY_LIMIT) store.entries.shift();
  return true;
}

export function undoLast(store, currentProject) {
  const entry = store.entries.pop();
  return entry ? { entry, project: applyEditState(currentProject, entry.before) } : null;
}
