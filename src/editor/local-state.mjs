import { policyDiagnostics } from '../compile.mjs';
import { byteSize, parseTemplate } from '../data.mjs';
import { digestIdentity } from '../identity.mjs';

export const localDraftSchemaVersion = 1;
export const maxLocalDraftBytes = 512 * 1024;

const policyFields = ['groups', 'nodeTags', 'instances', 'chains'];
const workbenchFields = ['contract', 'resourceIdentity', 'templateId', 'pendingImport', 'nativeBindings', 'globalRule', 'restored', 'globalAllow', 'names',
  'nodeRoles', 'sourceRoles', 'derived', 'unbound', 'groupRoles', 'layout', 'memberships', 'engine'];
const scopeFields = ['origin', 'profileId', 'outputFile', 'bundleFile', 'policyFile', 'templateFile', 'collection',
  'snapshotFile', 'snapshotId', 'admission'];

export function localDraftMatchesWorkspace(draft, workspace) {
  return scopeFields.every(field => (draft.workspace?.[field] ?? '') === (workspace[field] ?? ''));
}

export function policyForLocalDraft(policy) {
  const value = { schemaVersion: policy.schemaVersion, profileId: policy.profileId,
    identityVersion: policy.identityVersion, revision: policy.revision };
  for (const key of policyFields) if (Object.hasOwn(policy, key)) value[key] = structuredClone(policy[key]);
  if (policy.workbench && typeof policy.workbench === 'object' && !Array.isArray(policy.workbench)) {
    value.workbench = Object.fromEntries(workbenchFields.filter(key => Object.hasOwn(policy.workbench, key))
      .map(key => [key, structuredClone(policy.workbench[key])]));
  }
  const errors = policyDiagnostics(value);
  if (errors.length) throw Object.assign(new Error('E_LOCAL_DRAFT_POLICY'), { issues: errors });
  return value;
}

export async function localWorkspaceKey(workspace) {
  const identity = {
    origin: workspace.origin, profileId: workspace.profileId, outputFile: workspace.outputFile, bundleFile: workspace.bundleFile,
    policyFile: workspace.policyFile, templateFile: workspace.templateFile, collection: workspace.collection,
    snapshotFile: workspace.snapshotFile, ...(workspace.snapshotId ? { snapshotId: workspace.snapshotId } : {}), admission: workspace.admission,
  };
  return 'proxyflow-local-v1:' + await digestIdentity(identity);
}

export async function createLocalDraft({ policy, workspace, template, baselinePolicyContent, templateCandidate,
  savedAt = new Date().toISOString() }) {
  const parsedTemplate = typeof template === 'string' ? parseTemplate(template) : template;
  const baseTemplateId = await digestIdentity(parsedTemplate);
  const candidateTemplateId = templateCandidate
    ? await digestIdentity(typeof templateCandidate === 'string' ? parseTemplate(templateCandidate) : templateCandidate)
    : undefined;
  const draft = {
    kind: 'proxyflow-local-draft', schemaVersion: localDraftSchemaVersion,
    savedAt, workspace: {
      origin: workspace.origin, profileId: workspace.profileId, outputFile: workspace.outputFile,
      bundleFile: workspace.bundleFile,
      policyFile: workspace.policyFile, templateFile: workspace.templateFile,
      collection: workspace.collection, snapshotFile: workspace.snapshotFile, ...(workspace.snapshotId ? { snapshotId: workspace.snapshotId } : {}), admission: workspace.admission,
      templateId: baseTemplateId,
    },
    baselinePolicyDigest: await digestIdentity(baselinePolicyContent),
    policy: policyForLocalDraft(policy),
    ...(candidateTemplateId ? { candidateTemplateId } : {}),
  };
  const bytes = byteSize(JSON.stringify(draft));
  if (bytes > maxLocalDraftBytes) throw new Error('E_LOCAL_DRAFT_SIZE');
  return draft;
}

export function writeLocalDraft(storage, key, draft) {
  const text = JSON.stringify(draft);
  if (byteSize(text) > maxLocalDraftBytes) throw new Error('E_LOCAL_DRAFT_SIZE');
  try { storage.setItem(key + ':draft', text); }
  catch (error) { throw new Error('E_LOCAL_DRAFT_STORAGE', { cause: error }); }
  return byteSize(text);
}

export function readLocalDraft(storage, key) {
  let text;
  try { text = storage.getItem(key + ':draft'); }
  catch (error) { throw new Error('E_LOCAL_DRAFT_STORAGE', { cause: error }); }
  if (text === null) return null;
  if (byteSize(text) > maxLocalDraftBytes) throw new Error('E_LOCAL_DRAFT_SIZE');
  let value;
  try { value = JSON.parse(text); }
  catch { throw new Error('E_LOCAL_DRAFT_FORMAT'); }
  if (value?.kind !== 'proxyflow-local-draft' || value.schemaVersion !== localDraftSchemaVersion ||
      typeof value.savedAt !== 'string' || typeof value.workspace?.profileId !== 'string' ||
      !/^[a-f0-9]{64}$/.test(value.workspace.templateId ?? '') || !/^[a-f0-9]{64}$/.test(value.baselinePolicyDigest ?? '') ||
      value.candidateTemplateId !== undefined && !/^[a-f0-9]{64}$/.test(value.candidateTemplateId ?? '')) {
    throw new Error('E_LOCAL_DRAFT_FORMAT');
  }
  value.policy = policyForLocalDraft(value.policy);
  return value;
}

export function clearLocalDraft(storage, key) {
  try { storage.removeItem(key + ':draft'); }
  catch (error) { throw new Error('E_LOCAL_DRAFT_STORAGE', { cause: error }); }
}

export function writePairJournal(storage, key, journal) {
  if (!['prepared', 'template-writing', 'template-written', 'policy-writing', 'complete'].includes(journal.stage) ||
      !['baselinePolicyDigest', 'baselineTemplateDigest', 'targetPolicyDigest', 'targetTemplateDigest']
        .every(field => /^[a-f0-9]{64}$/.test(journal[field] ?? '')) ||
      ![journal.profileId, journal.policyFile, journal.templateFile].every(value => typeof value === 'string' && value.length)) {
    throw new Error('E_PAIR_JOURNAL_FORMAT');
  }
  let targetPolicy;
  try { targetPolicy = policyForLocalDraft(JSON.parse(journal.targetPolicyContent)); }
  catch (error) { throw new Error('E_PAIR_JOURNAL_POLICY', { cause: error }); }
  const base = {
    kind: 'proxyflow-pair-journal', schemaVersion: 1, stage: journal.stage,
    startedAt: journal.startedAt, profileId: journal.profileId,
    policyFile: journal.policyFile, templateFile: journal.templateFile,
    baselinePolicyDigest: journal.baselinePolicyDigest, baselineTemplateDigest: journal.baselineTemplateDigest,
    targetPolicyDigest: journal.targetPolicyDigest, targetTemplateDigest: journal.targetTemplateDigest,
    targetPolicyContent: JSON.stringify(targetPolicy),
  };
  const optional = {};
  for (const field of ['previousTemplateContent', 'previousPolicyContent', 'targetTemplateContent']) {
    if (typeof journal[field] === 'string' && journal[field].length) optional[field] = journal[field];
  }
  const fullText = JSON.stringify({ ...base, ...optional });
  const text = byteSize(fullText) <= maxLocalDraftBytes ? fullText : JSON.stringify(base);
  if (byteSize(text) > maxLocalDraftBytes) throw new Error('E_LOCAL_DRAFT_SIZE');
  try { storage.setItem(key + ':pair', text); }
  catch (error) { throw new Error('E_LOCAL_DRAFT_STORAGE', { cause: error }); }
}

export function readPairJournal(storage, key) {
  let text;
  try { text = storage.getItem(key + ':pair'); }
  catch (error) { throw new Error('E_LOCAL_DRAFT_STORAGE', { cause: error }); }
  if (text === null) return null;
  if (byteSize(text) > maxLocalDraftBytes) throw new Error('E_LOCAL_DRAFT_SIZE');
  let value;
  try { value = JSON.parse(text); }
  catch { throw new Error('E_PAIR_JOURNAL_FORMAT'); }
  if (value?.kind !== 'proxyflow-pair-journal' || value.schemaVersion !== 1 ||
      !['prepared', 'template-writing', 'template-written', 'policy-writing', 'complete'].includes(value.stage) ||
      typeof value.profileId !== 'string' || typeof value.policyFile !== 'string' || typeof value.templateFile !== 'string' ||
      typeof value.startedAt !== 'string' || typeof value.targetPolicyContent !== 'string' ||
      !['baselinePolicyDigest', 'baselineTemplateDigest', 'targetPolicyDigest', 'targetTemplateDigest']
        .every(field => /^[a-f0-9]{64}$/.test(value[field] ?? ''))) throw new Error('E_PAIR_JOURNAL_FORMAT');
  for (const field of ['previousTemplateContent', 'previousPolicyContent', 'targetTemplateContent']) {
    if (value[field] !== undefined && typeof value[field] !== 'string') throw new Error('E_PAIR_JOURNAL_FORMAT');
  }
  value.targetPolicyContent = JSON.stringify(policyForLocalDraft(JSON.parse(value.targetPolicyContent)));
  return value;
}

export function clearPairJournal(storage, key) {
  try { storage.removeItem(key + ':pair'); }
  catch (error) { throw new Error('E_LOCAL_DRAFT_STORAGE', { cause: error }); }
}
