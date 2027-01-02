// IPLens v2.0 Tiered Layered Cache, Daily Quota Soft-Cap Guard, In-Flight Coalescing & Circuit Breaker
// Layer 2: Node+Path -> Exit IP (default 4h)
// Layer 3a: Static IP Metadata (ASN/Geo/Org, default 14d, shared across nodes)
// Layer 3b: Risk/Reputation Scores (default 7d, shared across nodes)
// Layer 3c: Self-Route Evidence (DB-IP /self, strictly isolated per nodeId+pathId)
import { CHANNEL_QUOTA_PROFILES } from './schema.mjs';

// Bounded grace window (7d) for retaining valid cached evidence past logical expiry
// so quota/rate-limit/cooldown blocks can honestly fall back to recent history instead
// of abruptly dropping a channel and whipsawing scores.
export const EVIDENCE_STALE_GRACE_HOURS = 168;

export function createMemoryCache() {
  const map = new Map();
  return {
    get(key) {
      const item = map.get(key);
      if (!item) return undefined;
      if (item.expireAt && Date.now() >= item.expireAt) {
        map.delete(key);
        return undefined;
      }
      return item.value;
    },
    set(key, value, ttlMs) {
      const expireAt = ttlMs > 0 ? Date.now() + ttlMs : 0;
      map.set(key, { value, expireAt });
    },
    delete(key) {
      map.delete(key);
    },
    size() {
      return map.size;
    },
  };
}

export function createLayeredCache(backing, {
  scope = 'default',
  quotaScope = scope,
  now = Date.now,
  eipSuccessMinutes = 240,
  eipFailMinutes = 30,
  riskTtlHours = 168,
  staticTtlHours = 336,
  providerFailHours = 4,
  dailyQuotaGuard = true,
  maxIndexEntries = 2500,
} = {}) {
  const store = (backing && typeof backing.get === 'function' && typeof backing.set === 'function')
    ? backing
    : null;

  const inflight = new Map();
  const channelCircuitOpen = new Map();
  const quotaThisRun = new Map();

  const stats = {
    eipHit: 0,
    eipFailHit: 0,
    eipMiss: 0,
    eipCoalesced: 0,
    providerHit: 0,
    providerFailHit: 0,
    providerMiss: 0,
    providerCoalesced: 0,
    providerCircuitSkipped: 0,
    quotaCapSkipped: 0,
    quotaFallbackHit: 0,
    waterfallSkipped: 0,
    readErrors: 0,
    writeErrors: 0,
  };

  const eipKey = (nodeId, pathId) => `pw:iplens:v2:${scope}:eip:${nodeId}:${pathId}`;
  const evidenceKey = (channel, lookupMode, canonicalIp, nodeId, pathId) => (
    lookupMode === 'self'
      ? `pw:iplens:v2:${scope}:ev-self:${channel}:${nodeId}:${pathId}:${canonicalIp}`
      : `pw:iplens:v2:${scope}:ev:${channel}:${canonicalIp}`
  );
  const utcDay = () => new Date(now()).toISOString().slice(0, 10);
  const quotaKey = channel => `pw:iplens:v2:${quotaScope}:quota:${utcDay()}:${channel}`;
  const indexKey = `pw:iplens:v2:${scope}:index`;

  function getChannelSuccessTtlHours(channel) {
    const profile = CHANNEL_QUOTA_PROFILES[channel];
    if (profile?.tier === 'static') return staticTtlHours;
    return riskTtlHours;
  }

  function safeGet(key) {
    if (!store) return null;
    try {
      return store.get(key) ?? null;
    } catch {
      stats.readErrors++;
      return null;
    }
  }

  function safeSet(key, value, ttlMs) {
    if (!store || !(ttlMs > 0)) return;
    try {
      store.set(key, value, Math.max(1000, Math.round(ttlMs)));
      // Sub-Store 2.44.46 persists its entire cache on every set. Without
      // delete(), an eviction index cannot reclaim entries. Use native TTL.
      if (typeof store.delete === 'function') trackIndexKey(key, now() + ttlMs);
    } catch {
      stats.writeErrors++;
    }
  }

  function trackIndexKey(key, expiresAt) {
    if (!store || key === indexKey) return;
    try {
      const idx = store.get(indexKey);
      const entries = (idx && typeof idx === 'object' && !Array.isArray(idx)) ? { ...idx } : {};
      const t = now();
      entries[key] = expiresAt;
      const keys = Object.keys(entries);
      if (keys.length > maxIndexEntries) {
        for (const k of keys) if (entries[k] <= t) delete entries[k];
        const remaining = Object.entries(entries).sort((a, b) => a[1] - b[1]);
        while (remaining.length > maxIndexEntries) {
          const [evictKey] = remaining.shift();
          delete entries[evictKey];
          if (typeof store.delete === 'function') {
            try { store.delete(evictKey); } catch {}
          }
        }
      }
      store.set(indexKey, entries, 30 * 24 * 3600 * 1000);
    } catch { stats.writeErrors++; }
  }

  function checkAndConsumeDailyQuota(channel, { checkOnly = false } = {}) {
    if (!dailyQuotaGuard) return { allowed: true, used: 0, cap: Infinity };
    const cap = CHANNEL_QUOTA_PROFILES[channel]?.dailySoftCap ?? 500;
    if (cap <= 0) return { allowed: false, used: 0, cap: 0 };
    const k = quotaKey(channel);
    let value;
    try {
      value = store?.get(k);
    } catch {
      stats.readErrors++;
      return { allowed: false, reason: 'QUOTA_READ_FAILED' };
    }
    const stored = value == null ? 0 : Number(value.count);
    if (!Number.isSafeInteger(stored) || stored < 0 || (value != null && (value.count === null || value.count === ''))) {
      stats.readErrors++;
      return { allowed: false, reason: 'QUOTA_READ_FAILED' };
    }
    const used = Math.max(stored, quotaThisRun.get(k) || 0);
    if (used >= cap) {
      stats.quotaCapSkipped++;
      return { allowed: false, used, cap };
    }
    if (checkOnly) return { allowed: true, used, cap };
    quotaThisRun.set(k, used + 1);
    safeSet(k, { count: used + 1, day: utcDay() }, 36 * 3600 * 1000);
    return { allowed: true, used: used + 1, cap };
  }

  function readEipFamily(nodeId, pathId, family, force = false, allowStale = false) {
    if (force || !nodeId || !pathId) return { hit: false };
    const record = safeGet(eipKey(nodeId, pathId));
    const slot = record?.[family === 6 ? 'ipv6' : 'ipv4'];
    if (!slot || !slot.ts) return { hit: false };
    const slotFailMin = Number.isFinite(slot.failTtlMinutes) && slot.failTtlMinutes > 0
      ? Math.max(eipFailMinutes, Number(slot.failTtlMinutes))
      : eipFailMinutes;
    const ttlMin = slot.ok ? eipSuccessMinutes : slotFailMin;
    if (!allowStale && !(ttlMin > 0)) return { hit: false };
    const age = now() - Number(slot.ts);
    if (!allowStale && (age < 0 || age >= ttlMin * 60 * 1000)) return { hit: false };
    if (slot.ok) stats.eipHit++;
    else stats.eipFailHit++;
    return {
      hit: true,
      stale: allowStale && (ttlMin <= 0 || age < 0 || age >= ttlMin * 60 * 1000),
      ok: Boolean(slot.ok),
      ip: slot.ok ? String(slot.ip || '') : '',
      reason: slot.ok ? '' : String(slot.reason || 'CachedFail'),
      deadConfirmed: !slot.ok && slot.deadConfirmed === true,
      source: String(slot.source || 'cache'),
      checkedAt: Number(slot.ts),
      expiresAt: Number(slot.ts) + ttlMin * 60 * 1000,
    };
  }

  function writeEipResults(nodeId, pathId, results, checkedAt = now()) {
    if (!nodeId || !pathId) return;
    const key = eipKey(nodeId, pathId);
    const next = { ...safeGet(key) };
    let changed = false;
    let maxSlotTtlMin = Math.max(eipSuccessMinutes, eipFailMinutes);
    for (const { family, res } of results) {
      const customFailMin = !res.ok && Number.isFinite(res.failTtlMinutes) && res.failTtlMinutes > 0
        ? Math.max(eipFailMinutes, Math.round(Number(res.failTtlMinutes)))
        : eipFailMinutes;
      const ttlMin = res.ok ? eipSuccessMinutes : customFailMin;
      if (!(ttlMin > 0)) continue;
      if (ttlMin > maxSlotTtlMin) maxSlotTtlMin = ttlMin;
      next[family === 6 ? 'ipv6' : 'ipv4'] = {
        ts: checkedAt,
        ok: Boolean(res.ok),
        ip: res.ok ? String(res.ip || '') : '',
        reason: res.ok ? '' : String(res.reason || 'ProbeFail'),
        ...(!res.ok && res.deadConfirmed ? { deadConfirmed: true } : {}),
        ...(!res.ok && customFailMin > eipFailMinutes ? { failTtlMinutes: customFailMin } : {}),
        source: String(res.source || ''),
      };
      changed = true;
    }
    if (!changed) return;
    // Retain physical EIP entry longer than logical TTL so single-node refresh
    // can reuse non-targeted nodes' last-known EIP without triggering a full sweep.
    const maxTtlMs = maxSlotTtlMin * 60 * 1000;
    const physicalTtlMs = Math.max(maxTtlMs, 7 * 24 * 3600 * 1000);
    safeSet(key, next, physicalTtlMs);
  }

  async function coalesce(key, kind, task) {
    if (inflight.has(key)) {
      if (kind === 'eip') stats.eipCoalesced++;
      else stats.providerCoalesced++;
      return inflight.get(key);
    }
    const promise = Promise.resolve().then(task).finally(() => {
      inflight.delete(key);
    });
    inflight.set(key, promise);
    return promise;
  }

  function readEvidence(channel, lookupMode, canonicalIp, nodeId, pathId, force = false, allowStale = false) {
    if (force || !canonicalIp) return { hit: false };
    const key = evidenceKey(channel, lookupMode, canonicalIp, nodeId, pathId);
    const entry = safeGet(key);
    if (!entry || !entry.ts || !entry.parsed) return { hit: false };
    const ttlHours = entry.ok ? getChannelSuccessTtlHours(channel) : providerFailHours;
    if (!(ttlHours > 0)) return { hit: false };
    const age = now() - Number(entry.ts);
    const isFresh = age >= 0 && age < ttlHours * 3600 * 1000;
    const graceHours = entry.ok ? (ttlHours + EVIDENCE_STALE_GRACE_HOURS) : ttlHours;
    const withinGrace = entry.ok && age >= 0 && age < graceHours * 3600 * 1000;
    if (!isFresh && !(allowStale && withinGrace)) return { hit: false };
    if (entry.ok) stats.providerHit++;
    else stats.providerFailHit++;
    return {
      hit: true,
      ok: Boolean(entry.ok),
      stale: !isFresh,
      parsed: { ...entry.parsed, cached: true },
      checkedAt: Number(entry.ts),
      expiresAt: Number(entry.ts) + ttlHours * 3600 * 1000,
    };
  }

  function readQuotaFallbackEvidence(channel, lookupMode, canonicalIp, nodeId, pathId) {
    if (!canonicalIp) return { hit: false };
    const key = evidenceKey(channel, lookupMode, canonicalIp, nodeId, pathId);
    const entry = safeGet(key);
    if (!entry || !entry.ts || !entry.ok || entry.parsed?.state !== 'parsed') return { hit: false };
    const ttlHours = getChannelSuccessTtlHours(channel);
    if (!(ttlHours > 0)) return { hit: false };
    const age = now() - Number(entry.ts);
    if (age < 0 || age >= (ttlHours + EVIDENCE_STALE_GRACE_HOURS) * 3600 * 1000) return { hit: false };
    const stale = age >= ttlHours * 3600 * 1000;
    stats.quotaFallbackHit++;
    return {
      hit: true,
      ok: true,
      stale,
      parsed: { ...entry.parsed, cached: true },
      checkedAt: Number(entry.ts),
      expiresAt: Number(entry.ts) + ttlHours * 3600 * 1000,
    };
  }

  function writeEvidence(channel, lookupMode, canonicalIp, nodeId, pathId, parsed) {
    if (!canonicalIp || !parsed) return;
    const ok = parsed.state === 'parsed';
    const ttlHours = ok ? getChannelSuccessTtlHours(channel) : providerFailHours;
    if (!(ttlHours > 0)) return;
    const key = evidenceKey(channel, lookupMode, canonicalIp, nodeId, pathId);
    const ts = now();
    // Field-by-field parser diagnostics stay in the audit result. Replay needs
    // their count and the original evidence, not a second copy of each field.
    const { fieldChecks, quotaFallback: _qf, fallbackReason: _fr, ...record } = parsed;
    record.fieldCount = fieldChecks?.length ?? record.fieldCount ?? 0;
    record.cached = false;
    // Retain valid evidence physically through the bounded grace window so quota/cooldown
    // blocks can transparently fall back to recent history; failure caches never extend.
    const physicalHours = ok ? (ttlHours + EVIDENCE_STALE_GRACE_HOURS) : ttlHours;
    safeSet(key, { ts, ok, parsed: record }, physicalHours * 3600 * 1000);
  }

  // Do not extend history on a cache hit. A different route or exit starts independently.
  function geoHistory(pathId, ip, country, observedAt) {
    const key = `pw:iplens:v2:${scope}:geo:${pathId}:${ip}`;
    const previous = safeGet(key);
    const ttl = staticTtlHours * 3600000;
    const age = now() - previous?.ts;
    if (country && observedAt > (previous?.ts ?? 0) && observedAt <= now()) {
      safeSet(key, { country, ts: observedAt }, ttl - (now() - observedAt));
    }
    return age >= 0 && age < ttl ? previous.country : null;
  }

  function circuitKey(channel) {
    return `pw:iplens:v2:${scope}:circuit:${channel}`;
  }

  function isChannelTripped(channel) {
    const mem = channelCircuitOpen.get(channel);
    if (mem) return mem;
    const persisted = safeGet(circuitKey(channel));
    if (persisted && persisted.reason && persisted.until > now()) {
      channelCircuitOpen.set(channel, persisted.reason);
      return persisted.reason;
    }
    return null;
  }

  function tripChannel(channel, reason) {
    if (channelCircuitOpen.has(channel)) return;
    channelCircuitOpen.set(channel, reason);
    const r = String(reason || 'CIRCUIT_OPEN');
    // Persist cooldown across Sub-Store refreshes so exhausted quotas (e.g. dbip_web DAILY_QUOTA_EXCEEDED)
    // do not re-launch HTTP-META on every refresh!
    // IPQS does not provide a reliable renewal timestamp in this response.
    const cooldownMs = (r === 'CREDITS_EXHAUSTED' ? 24 : /QUOTA/i.test(r) ? 2 : 0.5) * 3600 * 1000;
    safeSet(circuitKey(channel), { reason: r, until: now() + cooldownMs }, cooldownMs);
  }

  function recordMiss(kind) {
    if (kind === 'eip') stats.eipMiss++;
    else stats.providerMiss++;
  }

  function recordCircuitSkip() {
    stats.providerCircuitSkipped++;
  }

  function recordWaterfallSkip(n = 1) {
    stats.waterfallSkipped += n;
  }

  return {
    available: Boolean(store),
    stats,
    eipKey,
    evidenceKey,
    geoHistory,
    getChannelSuccessTtlHours,
    checkAndConsumeDailyQuota,
    readEipFamily,
    writeEipResults,
    writeEipFamily: (nodeId, pathId, family, res, ts) => writeEipResults(nodeId, pathId, [{ family, res }], ts),
    readEvidence,
    readQuotaFallbackEvidence,
    writeEvidence,
    coalesce,
    clearCreditPause(channel) {
      if (isChannelTripped(channel) !== 'CREDITS_EXHAUSTED') return;
      channelCircuitOpen.delete(channel);
      safeSet(circuitKey(channel), { until: 0 }, 1000);
    },
    isChannelTripped,
    tripChannel,
    recordMiss,
    recordCircuitSkip,
    recordWaterfallSkip,
  };
}
