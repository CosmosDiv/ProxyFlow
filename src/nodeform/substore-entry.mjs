// Standalone Sub-Store Native Entry for NodeForm (zero IPLens code bundled)
import { runNodeForm } from './engine.mjs';

async function loadConfigFile(produceArtifact, fileName) {
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.includes('/') || typeof produceArtifact !== 'function') {
    return null;
  }
  try {
    const parts = JSON.parse(await produceArtifact({ type: 'file', name: fileName.trim(), produceType: 'raw' }));
    if (Array.isArray(parts) && parts.length === 1 && typeof parts[0] === 'string') {
      const parsed = JSON.parse(parts[0]);
      return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
    }
  } catch {}
  return null;
}

export async function runSubStoreNodeForm(proxies, { args, produce, produceArtifact, $ }) {
  const rawArgs = (args && typeof args === 'object') ? { ...args } : {};
  const fileCfg = rawArgs.configFile ? await loadConfigFile(produceArtifact, rawArgs.configFile) : null;
  if (rawArgs.configFile && !fileCfg) throw new Error('E_ENGINE_CONFIG_FILE');
  const nfPart = fileCfg?.nodeform && typeof fileCfg.nodeform === 'object' && !Array.isArray(fileCfg.nodeform) ? fileCfg.nodeform : {};
  const merged = fileCfg ? { ...fileCfg, ...nfPart, ...rawArgs } : rawArgs;
  const res = await runNodeForm(proxies, { args: merged, produce });
  if ($ && typeof $.info === 'function' && merged.debug) {
    $.info(`[NodeForm] in=${res.summary.inputCount} out=${res.summary.outputCount} changed=${res.summary.changedCount} excluded=${res.summary.excludedCount}`);
  }
  return res.proxies;
}
