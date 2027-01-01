import { createSubStoreTransport, fetchChannelJson, hasApiCredentials } from './adapters.mjs';
import { createLayeredCache } from './cache.mjs';
import { IPLENS_CONTRACT } from './contract.mjs';
import { parseProviderResponse } from './parser.mjs';
import { quotaSettings } from './schema.mjs';

// The caller supplies a single saved credential. Never return HTTP payloads or errors.
async function checkOne(id, credential, cache, transport) {
  const channelKey = id + '_api';
  const providersConfig = { [id]: credential };
  if (IPLENS_CONTRACT.providers[channelKey]?.channel !== 'api' || !hasApiCredentials(channelKey, providersConfig)) return 'unavailable';
  const ip = '1.1.1.1';
  try {
    const quota = cache.checkAndConsumeDailyQuota(channelKey);
    if (!quota.allowed) return quota.reason ? 'unavailable' : 'limit';
    const response = await fetchChannelJson({
      channelKey, contract: IPLENS_CONTRACT, ip, providersConfig, transport, budget: { used: 0, max: 1 },
    });
    const result = parseProviderResponse(IPLENS_CONTRACT, {
      source: channelKey, target: ip, observedAt: new Date().toISOString(), transportStatus: 'DATA_OK', ...response,
    });
    if (result.state !== 'parsed') return 'invalid';
    cache.clearCreditPause(channelKey);
    return 'parsed';
  } catch (err) {
    if (err?.safeCode === 'CREDITS_EXHAUSTED') {
      cache.tripChannel(channelKey, err.safeCode);
      return 'credits';
    }
    if (['INVALID_KEY', 'ACCESS_DENIED'].includes(err?.safeCode)) return 'denied';
    return err?.safeCode === 'RATE_LIMIT' ? 'rate' : 'failed';
  }
}

export async function apiDiagnostics({ store, configured, settings, testId, credential, $, transport }) {
  const available = typeof store?.get === 'function' && typeof store?.set === 'function';
  const { scope, dailyQuotaGuard } = quotaSettings(settings);
  const cache = createLayeredCache(store, { scope, dailyQuotaGuard });
  const summary = { apiUsage: {} };
  if (testId) {
    summary.testResult = available && configured.includes(testId)
      ? await checkOne(testId, credential, cache, transport ?? createSubStoreTransport($))
      : 'unavailable';
  }
  if (available && dailyQuotaGuard) for (const id of configured) {
    const { used, cap } = cache.checkAndConsumeDailyQuota(id + '_api', { checkOnly: true });
    if (Number.isSafeInteger(used) && Number.isSafeInteger(cap)) summary.apiUsage[id] = { used, cap };
  }
  if (configured.includes('ipqs') && cache.isChannelTripped('ipqs_api') === 'CREDITS_EXHAUSTED') {
    summary.ipqsCreditsExhausted = true;
  }
  return summary;
}
