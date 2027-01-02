const boundFields = ['profileId', 'templateFile', 'policyFile', 'collection', 'bundleFile', 'snapshotFile', 'snapshotId', 'admission', 'validation'];
export const snapshotHeader = 'X-ProxyFlow-Snapshot';
export const generationParameter = 'pwGeneration';
export const platformDownloadParameter = 'pwPlatform';
export const generationFetchParameter = 'pwGenFetch';
export const inspectionParameter = 'pwInspect';
export const inspectionFetchParameter = 'pwInspectFetch';
export const notifyTestParameter = 'pwNotifyTest';
export const upgradeActionParameter = 'pwUpgrade';
export const upgradeRepoParameter = 'pwRepo';
export const upgradeTagParameter = 'pwTag';
export const upgradeMirrorParameter = 'pwMirror';
export const upgradeActionHeader = 'x-proxyflow-action';
export const refreshScopeParameter = 'pwRefresh';
export const refreshTargetParameter = 'pwTarget';
export const generationIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const refreshScopePattern = /^(?:node|eip|full)$/;
export const refreshTargetPattern = /^(?:[A-Za-z0-9_.:-]{4,128}|n1-[a-f0-9]{64}(?:,n1-[a-f0-9]{64}){1,49})$/;
export const upgradeActionPattern = /^(?:status|check|fetch|backup)$/;

export function persistentSnapshots(store, key, snapshotId) {
  if (typeof store?.read !== 'function' || typeof store?.write !== 'function') return undefined;
  return {
    read() {
      const record = store.read(key);
      return record?.snapshotId === snapshotId ? record?.snapshot : undefined;
    },
    remember(snapshot, startedAt, args, templateText, policyText) {
      const files = store.read('files');
      const byName = name => files?.find(file => file.name === name);
      const output = byName(snapshot.generation.fileName);
      const [operation] = output?.process ?? [];
      // Native previews can carry unsaved drafts under the real file name.
      // Only the active bound inputs may advance the durable checkpoint.
      if (output?.process?.length !== 1 || operation?.type !== 'Script Operator' ||
          operation.disabled || operation?.args?.mode !== 'script' ||
          (operation.args.arguments?.mode ?? 'generate') !== 'generate' ||
          boundFields.some(field => operation.args.arguments?.[field] !== args[field]) ||
          byName(args.templateFile)?.content?.trim() !== templateText.trim() ||
          byName(args.policyFile)?.content?.trim() !== policyText.trim()) return false;
      if (new TextEncoder().encode(JSON.stringify(snapshot)).length > 1_900_000) return false;
      const previous = store.read(key);
      if (previous && previous.snapshotId === snapshotId && previous.startedAt >= startedAt) return false;
      // HTTP-META returns undefined on a normal write. Some stores report false.
      if (store.write({ startedAt, snapshot, snapshotId }, key) === false) throw new Error('W_SNAPSHOT_CACHE_WRITE');
      return true;
    },
  };
}
