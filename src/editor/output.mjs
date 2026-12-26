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
