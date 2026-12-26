function operator(proxies) {
  const samples = {
    '192.0.2.11': { country: 'JP', riskScore: 12 },
    '192.0.2.12': { country: 'JP', riskScore: 90 },
    '192.0.2.13': { country: 'US', riskScore: 35 },
  };
  if (proxies.some(proxy => proxy.type !== 'socks5' || proxy.port !== 1080 || !Object.hasOwn(samples, proxy.server))) {
    throw new Error('只可在独立组合中使用随包附带的练习订阅 A、B、C');
  }

  // Simulate a detector and reuse its original observation time on cache hits.
  const cacheKey = 'proxy-workflow:quality-practice:v1';
  const ttl = 5 * 60 * 1000;
  let observation = scriptResourceCache.get(cacheKey);
  if (!observation || Date.parse(observation.expiresAt) <= Date.now()) {
    const checkedAt = Date.now();
    observation = { checkedAt: new Date(checkedAt).toISOString(), expiresAt: new Date(checkedAt + ttl).toISOString() };
    scriptResourceCache.set(cacheKey, observation, ttl);
  }

  return proxies.map(proxy => {
    const attributes = samples[proxy.server];
    const name = proxy.name.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    return { ...proxy, name: `${name} · ${attributes.country}`, _pw: {
      ...observation, simulated: true, status: 'ok', accepted: attributes.riskScore <= 50, attributes,
    } };
  });
}
