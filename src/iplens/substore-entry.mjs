// Standalone Sub-Store Native Entry for IPLens (supports optional configFile & secretsFile)
import { runIPLens } from './engine.mjs';
import { extractSecretsProviders } from './secrets.mjs';

async function loadJsonFile(produceArtifact, fileName) {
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

export async function runSubStoreIPLens(proxies, { args, cache, produce, produceArtifact, $ }) {
  const rawArgs = (args && typeof args === 'object') ? { ...args } : {};
  let merged = {};
  if (rawArgs.configFile) {
    const cfg = await loadJsonFile(produceArtifact, rawArgs.configFile);
    if (!cfg) throw new Error('E_ENGINE_CONFIG_FILE');
    const ipPart = cfg.iplens && typeof cfg.iplens === 'object' && !Array.isArray(cfg.iplens) ? cfg.iplens : {};
    merged = { ...merged, ...cfg, ...ipPart };
  }
  if (rawArgs.secretsFile) {
    const secrets = await loadJsonFile(produceArtifact, rawArgs.secretsFile);
    if (secrets) {
      merged = {
        ...merged,
        providers: {
          ...(merged.providers || {}),
          ...await extractSecretsProviders(secrets, rawArgs.secretsKey),
        },
      };
    }
  }
  const res = await runIPLens(proxies, { args: { ...merged, ...rawArgs }, cache, produce, $ });
  return res.proxies;
}
