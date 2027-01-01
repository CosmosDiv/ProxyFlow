import { policyDiagnostics } from '../compile.mjs';
import { byteSize, isRecord, maxInputBytes, parseBackup, parsePolicy, parseTemplate } from '../data.mjs';
import { digestIdentity } from '../identity.mjs';
import { effectiveGlobalRule, isUnmeasuredSnapshot } from '../quality-filter.mjs';
import { withNativePaths } from '../resources.mjs';
import { isStandard } from '../standard.mjs';
import { emptySnapshot, evaluate, parseNodeFile, readSnapshot, verifyTemplate } from './project.mjs';

export const stringify = value => JSON.stringify(value, null, 2) + '\n';

function checkBytes(text, code) {
  if (typeof text !== 'string' || text.length > maxInputBytes || byteSize(text) > maxInputBytes) throw new Error(code);
}

export function requirePolicy(policy) {
  const issues = policyDiagnostics(policy);
  if (issues.length) throw Object.assign(new Error('E_POLICY_SCHEMA'), { issues });
}

// The first probe runs on the saved policy. Validate the old, unmeasured
// snapshot without the new preset, but always serialize the real policy.
export function canStartDetection(project, previousPolicy, result) {
  const wb = project.policy?.workbench;
  if (result.ok || previousPolicy?.workbench?.engine?.enableIPLens !== false || wb?.engine?.enableIPLens === false ||
      !wb?.globalRule || !project.snapshot?.nodes.length ||
      !result.diagnostics.some(d => d.code === 'E_NO_ACCEPTED_NODES') ||
      result.diagnostics.some(d => d.severity === 'error' && d.code !== 'E_NO_ACCEPTED_NODES') ||
      !isUnmeasuredSnapshot(project.snapshot)) return false;
  const globalRule = effectiveGlobalRule({ ...wb, engine: { enableIPLens: false } });
  if (globalRule === wb.globalRule) return false;
  return evaluate({ ...project, policy: { ...project.policy, workbench: { ...wb, globalRule } } }).ok;
}

export function canSaveOnlineBeforeSnapshot(project, result = evaluate(project)) {
  return Boolean(
    project?.template &&
    !project?.snapshot?.nodes?.length &&
    isStandard(project.policy ?? {}) &&
    !result.diagnostics.some(d => d.severity === 'error'),
  );
}

function requireOutput(project, code, previousPolicy, allowPreSnapshot = false) {
  const result = evaluate(project);
  if (!result.ok && !canStartDetection(project, previousPolicy, result) &&
      !(allowPreSnapshot && canSaveOnlineBeforeSnapshot(project, result))) {
    throw Object.assign(new Error(code), { issues: result.diagnostics });
  }
}

export async function prepareProject(project, revision = project.policy.revision) {
  const policy = { ...project.policy, revision };
  if (policy.workbench) policy.workbench = { ...policy.workbench, templateId: await digestIdentity(project.template) };
  return { ...project, policy };
}

export function policyForSave(project, previousPolicy, { allowPreSnapshot = false } = {}) {
  requirePolicy(project.policy);
  const content = stringify(project.policy);
  checkBytes(content, 'E_POLICY_INPUT');
  parsePolicy(content);
  requireOutput(project, 'E_SAVE_CHECK', previousPolicy, allowPreSnapshot);
  return content;
}

export function policyForExport(project) {
  requirePolicy(project.policy);
  const content = stringify(project.policy);
  checkBytes(content, 'E_POLICY_INPUT');
  parsePolicy(content);
  return content;
}

export async function restoreProject(text) {
  const data = parseBackup(text);
  const draft = data?.kind === 'proxy-workflow-standard-draft' && isStandard(data.policy ?? {});
  if (!data || (!draft && data.kind !== 'proxy-workflow-backup') || data.schemaVersion !== 1 || !isRecord(data.sources)) {
    throw new Error('E_BACKUP_FORMAT');
  }
  requirePolicy(data.policy);
  checkBytes(data.baseText, 'E_TEMPLATE_INPUT');
  const template = parseTemplate(data.baseText);
  if (!Array.isArray(template['proxy-groups'])) throw new Error('E_BACKUP_FORMAT');
  await verifyTemplate(data.policy, template);
  const nodes = [];
  for (const [id, body] of Object.entries(data.sources)) {
    checkBytes(body, 'E_TEMPLATE_INPUT');
    nodes.push(...await parseNodeFile(body, id));
    if (nodes.length > 5000) throw new Error('E_BACKUP_FORMAT');
  }
  const snapshot = draft && data.snapshot && !nodes.length ? readSnapshot(JSON.stringify(data.snapshot)) :
    { ...emptySnapshot(data.policy), nodes: await withNativePaths(nodes) };
  if (snapshot.profileId !== data.policy.profileId) throw new Error('E_BACKUP_FORMAT');
  const project = { policy: data.policy, template, baseText: data.baseText, sources: data.sources, snapshot };
  if (draft) {
    project.importDetails = Array.isArray(data.importDetails) ? data.importDetails.filter(detail => isRecord(detail) &&
      typeof detail.group === 'string' && Array.isArray(detail.missing) && detail.missing.every(ref =>
        isRecord(ref) && typeof ref.name === 'string' && (!Object.hasOwn(ref, 'identity') || ref.identity === null ||
        /^n1-[a-f0-9]{64}$/.test(ref.identity))) && Array.isArray(detail.importOrder)) : [];
  } else {
    requireOutput(project, 'E_BACKUP_CHECK');
  }
  return { project, draft };
}

export function stripSnapshotExitIps(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.nodes)) return snapshot;
  let changed = false;
  const nodes = snapshot.nodes.map(node => {
    const qp = node?.attributes?.qualityProfile;
    if (!qp || typeof qp !== 'object' || !Object.hasOwn(qp, 'exitIp')) return node;
    changed = true;
    const { exitIp: _drop, ...restQp } = qp;
    const attrs = { ...node.attributes };
    if (Object.keys(restQp).length) attrs.qualityProfile = restQp;
    else delete attrs.qualityProfile;
    return { ...node, attributes: attrs };
  });
  return changed ? { ...snapshot, nodes } : snapshot;
}

export async function backupForSave(project, draft = false) {
  if (!project.template || !draft && (project.snapshot?.kind !== 'production' || !project.snapshot.nodes.length)) {
    throw new Error('E_BACKUP_NODES');
  }
  requirePolicy(project.policy);
  if (!draft) requireOutput(project, 'E_SAVE_CHECK');
  const safeSnapshot = draft && project.snapshot?.kind === 'preview' ? stripSnapshotExitIps(project.snapshot) : undefined;
  const content = stringify({
    kind: draft ? 'proxy-workflow-standard-draft' : 'proxy-workflow-backup', schemaVersion: 1, policy: project.policy,
    baseText: project.baseText, sources: project.sources,
    ...(safeSnapshot ? { snapshot: safeSnapshot } : {}),
    ...(draft && project.importDetails ? { importDetails: project.importDetails } : {}),
  });
  await restoreProject(content);
  return content;
}
