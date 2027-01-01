// IPLens Multi-Source Request Adapters (15 Official APIs + 3 Verified Web Channels + EIP Endpoints)
// Web demo formats adapted from IPQuality Next P3-v03/v06 & xykt/IPQuality (AGPL-3.0 reference).
// Ipregistry Web is permanently MANUAL_ONLY per ipquality-p3-v06 ToS compliance.
import { canonicalIP } from './parser.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';
const COMMON_WEB = { 'User-Agent': UA, Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9' };
const FETCH_WEB = {
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
};

const esc = encodeURIComponent;
const withQuery = (url, params) => url + '?' + Object.entries(params).map(([k, v]) => `${esc(k)}=${esc(v)}`).join('&');
const bearer = key => ({ Authorization: `Bearer ${key}` });

const isCred = v => typeof v === 'string' && v.length > 0 && v.length <= 4096 && v === v.trim()
  && !/^FILL_/i.test(v) && !/[\x00-\x1f\x7f]/.test(v);

const API_REQUIRED_FIELDS = Object.freeze({
  scamalytics: ['api_key', 'username', 'node'],
  maxmind: ['account_id', 'license_key'],
  ipinfo: ['access_token'],
  abstract: ['api_key', 'product'],
});

export const CHANNEL_HOST_ALLOWLIST = Object.freeze({
  maxmind_api: ['geolite.info'],
  ipinfo_api: ['api.ipinfo.io'],
  scamalytics_api: ['api11.scamalytics.com', 'api12.scamalytics.com'],
  ipapi_api: ['api.ipapi.is'],
  abuseipdb_api: ['api.abuseipdb.com'],
  ip2location_api: ['api.ip2location.io'],
  proxycheck_api: ['proxycheck.io'],
  ipqs_api: ['www.ipqualityscore.com'],
  ipdata_api: ['api.ipdata.co'],
  iphub_api: ['v2.api.iphub.info'],
  iplocate_api: ['iplocate.io'],
  vpnapi_api: ['vpnapi.io'],
  abstract_api: ['ip-intelligence.abstractapi.com'],
  virustotal_api: ['www.virustotal.com'],
  otx_api: ['otx.alienvault.com'],
  ipinfo_web: ['ipinfo.io'],
  dbip_web: ['db-ip.com', 'api.db-ip.com'],
  ipwhois_web: ['ipwhois.io'],
  ipok_web: ['ipok.io'],
  ipxal_web: ['ipx.al'],
});

export const EIP_ENDPOINTS = Object.freeze({
  4: Object.freeze({
    fast: Object.freeze([
      ['ipify4', 'https://api.ipify.org'],
      ['ican4', 'https://ipv4.icanhazip.com'],
      ['ident4', 'https://4.ident.me'],
    ]),
    recovery: Object.freeze([
      ['ipinfo-http', 'http://ipinfo.io/ip'],
      ['ipsb-http', 'http://ip.sb'],
      ['ican-http', 'http://icanhazip.com'],
      ['ipify64-http', 'http://api64.ipify.org'],
      ['ifconfig-http', 'http://ifconfig.co'],
      ['ident-http', 'http://ident.me'],
    ]),
    recoveryHttps: Object.freeze([
      ['ipinfo-https', 'https://ipinfo.io/ip'],
      ['ipsb-https', 'https://ip.sb'],
      ['ican-https', 'https://icanhazip.com'],
      ['ipify64-https', 'https://api64.ipify.org'],
    ]),
  }),
  6: Object.freeze({
    fast: Object.freeze([
      ['ipify6', 'https://api6.ipify.org'],
      ['ican6', 'https://ipv6.icanhazip.com'],
      ['ident6', 'https://6.ident.me'],
    ]),
    recovery: Object.freeze([]),
    recoveryHttps: Object.freeze([]),
  }),
});

export function defaultBase64Encode(s) {
  if (typeof Buffer !== 'undefined') return Buffer.from(String(s), 'utf8').toString('base64');
  return globalThis.btoa(String(s));
}

export function defaultBase64Decode(s) {
  if (typeof Buffer !== 'undefined') return Buffer.from(String(s), 'base64').toString('utf8');
  return new TextDecoder().decode(Uint8Array.from(globalThis.atob(String(s)), c => c.charCodeAt(0)));
}

export function createSecretScrubber(providersConfig = {}, base64 = defaultBase64Encode) {
  const secrets = [];
  for (const cfg of Object.values(providersConfig || {})) {
    if (!cfg || typeof cfg !== 'object') continue;
    for (const key of ['api_key', 'license_key', 'access_token', 'username', 'account_id']) {
      if (isCred(cfg[key])) secrets.push(cfg[key]);
    }
    if (isCred(cfg.account_id) && isCred(cfg.license_key)) {
      try { secrets.push(base64(`${cfg.account_id}:${cfg.license_key}`)); } catch {}
    }
  }
  return {
    add(value) {
      if (isCred(value)) secrets.push(value);
    },
    clean(value) {
      if (typeof value === 'string') {
        let out = value;
        for (const s of secrets) {
          if (out === s) return '[REDACTED]';
          if (s.length >= 4) out = out.split(s).join('[REDACTED]').split(esc(s)).join('[REDACTED]');
        }
        return out.replace(/([?&](?:key|api[_-]?key|token|access_token)=)[^&\s"']+/gi, '$1[REDACTED]');
      }
      if (Array.isArray(value)) return value.map(x => this.clean(x));
      if (value && typeof value === 'object') {
        return Object.fromEntries(
          Object.entries(value).map(([k, x]) => [
            k,
            /^(?:key|api[_-]?key|token|authorization|password|secret|cookie|access[_-]?token|license[_-]?key)$/i.test(k)
              ? '[REDACTED]'
              : this.clean(x),
          ])
        );
      }
      return value;
    },
  };
}

export function hasApiCredentials(channelKey, providersConfig = {}) {
  const name = channelKey.replace(/_api$/, '');
  const cfg = providersConfig?.[name];
  if (!cfg || typeof cfg !== 'object') return false;
  const req = API_REQUIRED_FIELDS[name] || ['api_key'];
  if (!req.every(k => isCred(cfg[k]))) return false;
  if (name === 'scamalytics' && (!['api11', 'api12'].includes(cfg.node) || !/^[A-Za-z0-9_.@+-]+$/.test(cfg.username))) return false;
  if (name === 'abstract' && cfg.product !== 'ip_intelligence') return false;
  if (name === 'maxmind' && !/^\d+$/.test(cfg.account_id)) return false;
  return true;
}

export function selectActiveChannels(contract, config) {
  const all = Object.keys(contract.providers);
  const automated = all.filter(k => contract.providers[k].automation === 'automated');
  const apiReady = automated.filter(k => contract.providers[k].channel === 'api' && hasApiCredentials(k, config.providers));
  const webAutomated = automated.filter(k => contract.providers[k].channel === 'web');

  if (config.channelProfile === 'api15') return apiReady;
  if (config.channelProfile === 'web3') return webAutomated;
  if (config.channelProfile === 'custom') {
    const requested = new Set(config.enabledChannels || []);
    return automated.filter(k => requested.has(k) && (contract.providers[k].channel === 'web' || hasApiCredentials(k, config.providers)));
  }
  // 'auto': all configured official APIs + verified Web3 channels
  return [...apiReady, ...webAutomated];
}

export function buildApiRequest(channelKey, providersConfig, ip, base64 = defaultBase64Encode) {
  const name = channelKey.replace(/_api$/, '');
  const c = providersConfig?.[name];
  if (!hasApiCredentials(channelKey, providersConfig)) {
    throw Object.assign(new Error('MISSING_CONFIG'), { safeCode: 'MISSING_CONFIG' });
  }
  const make = (url, headers = {}) => ({ url, method: 'GET', headers: { Accept: 'application/json', ...headers } });
  const p = esc(ip).replace(/%3A/gi, ':');
  const k = c.api_key;
  switch (name) {
    case 'scamalytics': return make(withQuery(`https://${c.node}.scamalytics.com/v3/${esc(c.username)}/`, { key: k, ip }));
    case 'ipqs': return make(withQuery('https://www.ipqualityscore.com/api/json/ip', { ip, strictness: 0 }), { 'IPQS-KEY': k });
    case 'ipapi': return make(withQuery('https://api.ipapi.is/', { q: ip }), bearer(k));
    case 'proxycheck': return make(withQuery('https://proxycheck.io/v3/' + p, { key: k }));
    case 'abuseipdb': return make(withQuery('https://api.abuseipdb.com/api/v2/check', { ipAddress: ip, maxAgeInDays: 90 }), { Key: k });
    case 'ip2location': return make(withQuery('https://api.ip2location.io/', { ip }), bearer(k));
    case 'maxmind': return make('https://geolite.info/geoip/v2.1/city/' + p, { Authorization: 'Basic ' + base64(`${c.account_id}:${c.license_key}`) });
    case 'ipinfo': return make('https://api.ipinfo.io/lite/' + p, bearer(c.access_token));
    case 'virustotal': return make('https://www.virustotal.com/api/v3/ip_addresses/' + p, { 'x-apikey': k });
    case 'ipdata': return make(withQuery('https://api.ipdata.co/' + p, { 'api-key': k }));
    case 'iphub': return make('https://v2.api.iphub.info/ip/' + p, { 'X-Key': k, 'Accept-Version': '2.2' });
    case 'iplocate': return make('https://iplocate.io/api/lookup/' + p, { 'X-API-Key': k });
    case 'vpnapi': return make(withQuery('https://vpnapi.io/api/' + p, { key: k }));
    case 'otx': return make(`https://otx.alienvault.com/api/v1/indicators/IPv${ip.includes(':') ? 6 : 4}/${p}/general`, { 'X-OTX-API-KEY': k });
    case 'abstract': return make(withQuery('https://ip-intelligence.abstractapi.com/v1/', { ip_address: ip }), bearer(k));
    default: throw Object.assign(new Error('UNKNOWN_ADAPTER'), { safeCode: 'UNKNOWN_ADAPTER' });
  }
}

export function assertAllowedDestination(channelKey, urlStr) {
  const u = new URL(urlStr);
  const allowed = CHANNEL_HOST_ALLOWLIST[channelKey] || [];
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !allowed.includes(u.hostname)) {
    throw Object.assign(new Error('DESTINATION_DENIED'), { safeCode: 'DESTINATION_DENIED' });
  }
}

export function parseJsonBody(body) {
  if (typeof body !== 'string' || body.length > 2_000_000) {
    throw Object.assign(new Error('BODY_INVALID'), { safeCode: 'BODY_INVALID' });
  }
  let parsed;
  try { parsed = JSON.parse(body); }
  catch {
    throw Object.assign(new Error(/^\s*</.test(body) ? 'HTML_RESPONSE' : 'INVALID_JSON'), {
      safeCode: /^\s*</.test(body) ? 'HTML_RESPONSE' : 'INVALID_JSON',
    });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('INVALID_SCHEMA'), { safeCode: 'INVALID_SCHEMA' });
  }
  return parsed;
}

export function parseIpwhoisHtmlResponse(body, decode64 = defaultBase64Decode) {
  const outer = parseJsonBody(body);
  if (typeof outer.html !== 'string' || !outer.html.length) {
    throw Object.assign(new Error('DEMO_HTML_MISSING'), { safeCode: 'DEMO_HTML_MISSING' });
  }
  const cleanB64 = outer.html.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64) || cleanB64.length % 4 === 1) {
    throw Object.assign(new Error('INVALID_BASE64'), { safeCode: 'INVALID_BASE64' });
  }
  let h = decode64(cleanB64);
  h = h.replace(/<\/?(?:span|pre|code|div)\b[^>]*>/gi, '').replace(/<[^>]+>[^<]*<\/[^>]+>/g, '');
  const ents = {
    '&quot;': '"', '&apos;': "'", '&amp;': '&', '&lt;': '<', '&gt;': '>',
    '&#34;': '"', '&#39;': "'", '&#x22;': '"', '&#x27;': "'",
  };
  h = h.replace(/&(?:quot|apos|amp|lt|gt|#34|#39|#x22|#x27);/gi, m => ents[m.toLowerCase()] ?? m)
    .replace(/^([ \t]*)([a-z_]+)[ \t]*\{/gm, '$1"$2": {')
    .trim();
  return parseJsonBody(h);
}

export function normalizeIpokResponse(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('INVALID_SCHEMA'), { safeCode: 'INVALID_SCHEMA' });
  }
  const geo = raw.geo && typeof raw.geo === 'object' ? raw.geo : {};
  const signals = new Set(Array.isArray(raw.signals) ? raw.signals.map(s => String(s || '').trim().toLowerCase()) : []);
  const ipTypeRaw = typeof raw.ipType === 'string' ? raw.ipType.trim().toLowerCase() : '';
  const usageRaw = typeof raw.usageType === 'string' ? raw.usageType.trim().toLowerCase() : '';
  const usageType = usageRaw === 'dual_isp' ? 'isp' : (usageRaw && usageRaw !== 'unknown' ? usageRaw : null);
  const ipType = ipTypeRaw && ipTypeRaw !== 'unknown' ? ipTypeRaw : null;
  const hasContributors = (Array.isArray(raw.riskBreakdown?.contributors) && raw.riskBreakdown.contributors.length > 0)
    || (Array.isArray(raw.sources) && raw.sources.some(s => s?.ok && typeof s?.risk === 'number'));
  const scoreAvailable = raw.riskAssessment?.scoreAvailable === true || hasContributors;
  const risk = scoreAvailable && typeof raw.risk === 'number' && Number.isFinite(raw.risk)
    ? Math.max(0, Math.min(100, Math.round(raw.risk)))
    : null;
  const blListed = Array.isArray(raw.blocklist?.listed) ? raw.blocklist.listed.length : 0;
  return {
    ip: typeof geo.ip === 'string' ? geo.ip : null,
    country: typeof geo.countryCode === 'string' ? geo.countryCode : null,
    region: typeof geo.region === 'string' ? geo.region : null,
    city: typeof geo.city === 'string' ? geo.city : null,
    asn: typeof geo.asn === 'string' || typeof geo.asn === 'number' ? geo.asn : null,
    org: typeof geo.org === 'string' && geo.org.trim() ? geo.org : (typeof geo.asName === 'string' ? geo.asName : null),
    isp: typeof geo.isp === 'string' ? geo.isp : null,
    ipType,
    usageType,
    risk,
    is_proxy: signals.has('proxy'),
    is_vpn: signals.has('vpn'),
    is_tor: signals.has('tor'),
    is_hosting: signals.has('hosting') || ipType === 'hosting',
    is_residential_proxy: signals.has('residential_proxy'),
    is_mobile: ipType === 'mobile' || usageRaw === 'mobile',
    is_spam: blListed >= 2,
    is_abuse: signals.has('abuser') || signals.has('abuse'),
    is_bot: signals.has('bot'),
    is_attacker: signals.has('attacker'),
  };
}

export function normalizeIpxalResponse(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('INVALID_SCHEMA'), { safeCode: 'INVALID_SCHEMA' });
  }
  const loc = raw.location && typeof raw.location === 'object' ? raw.location : {};
  const nat = raw.native && typeof raw.native === 'object' ? raw.native : {};
  const typ = raw.type && typeof raw.type === 'object' ? raw.type : {};
  const ipdb = raw.ipdb && typeof raw.ipdb === 'object' ? raw.ipdb : {};
  const health = raw.health && typeof raw.health === 'object' ? raw.health : {};
  const verdictRaw = typeof typ.verdict === 'string' ? typ.verdict.trim().toLowerCase() : '';
  const typeMap = { isp: 'isp', mobile: 'mobile', hosting: 'hosting', business: 'business', edu: 'education', pseudo: 'hosting' };
  const ipType = typeMap[verdictRaw] ?? null;

  const dnsblList = Array.isArray(raw.dnsbl?.list) ? raw.dnsbl.list : [];
  const dnsblListed = dnsblList.filter(item => String(item?.status || '').toLowerCase() === 'listed').length;
  const hasHealthEvidence = health.coverage?.low !== true
    || (typeof health.coverage?.intel === 'number' && health.coverage.intel >= 1)
    || (Array.isArray(health.items) && health.items.length >= 2)
    || dnsblList.length > 0;

  // Normalize ipx.al health.score (0..ceiling, higher=healthier) relative to its type ceiling
  // so clean hosting IPs (ceiling=55, score=55, 0 deductions) normalize to risk=0 instead of 45.
  let risk = null;
  if (hasHealthEvidence && typeof health.score === 'number' && Number.isFinite(health.score)) {
    const ceiling = typeof health.ceiling === 'number' && health.ceiling > 0 ? health.ceiling : 100;
    const deduction = Math.max(0, ceiling - health.score);
    risk = Math.max(0, Math.min(100, Math.round((deduction / ceiling) * 100)));
  }

  // ipdb.vpn.cat === 2 is privacy relay (e.g. Apple iCloud Private Relay) — do not mark as VPN risk!
  const isVpn = Boolean(ipdb.vpn && ipdb.vpn.cat !== 2);
  const isPseudo = verdictRaw === 'pseudo' || typ.pseudoResi === true;
  return {
    ip: typeof raw.ip === 'string' ? raw.ip : null,
    country: typeof loc.country === 'string' ? loc.country : null,
    city: typeof loc.city === 'string' ? loc.city : null,
    regCountry: typeof nat.regCountry === 'string' ? nat.regCountry : null,
    asn: typeof raw.asn === 'number' || typeof raw.asn === 'string' ? raw.asn : null,
    org: typeof raw.org === 'string' ? raw.org : null,
    ipType,
    risk,
    is_proxy: Boolean(ipdb.corp_proxy),
    is_hosting: Boolean(ipdb.datacenter) || verdictRaw === 'hosting' || isPseudo,
    is_vpn: isVpn,
    is_tor: Boolean(ipdb.tor_relay),
    is_crawler: Boolean(ipdb.crawler || ipdb.scanner),
    is_attacker: Boolean(ipdb.honeypot),
    is_residential_proxy: isPseudo,
    is_spam: dnsblListed >= 2,
  };
}

export function httpCircuitReason(status, channel, body) {
  if (status === 200 && channel === 'ipqs_api' && /insufficient credits/i.test(body)) {
    try {
      const data = JSON.parse(body);
      if (data?.success === false && /insufficient credits/i.test(data.message)) return 'CREDITS_EXHAUSTED';
    } catch { /* The adapter handles malformed JSON. */ }
  }
  return status === 429 ? 'RATE_LIMIT' : status === 401 ? 'INVALID_KEY' : null;
}

export function createSubStoreTransport($) {
  return async req => {
    const method = String(req.method || 'GET').toLowerCase();
    const opt = {
      url: req.url,
      headers: req.headers || {},
      timeout: req.timeoutMs || 10000,
      ...(req.proxy ? { proxy: req.proxy } : {}),
      ...(req.body !== undefined ? { body: req.body } : {}),
    };
    const r = await $.http[method](opt);
    return {
      status: Number(r?.statusCode ?? r?.status ?? r?.response?.statusCode ?? 0),
      body: String(r?.body ?? ''),
    };
  };
}

export async function fetchChannelJson({
  channelKey,
  contract,
  ip,
  providersConfig,
  transport,
  localProxy = '',
  allowDirectFallback = true,
  timeoutMs = 10000,
  scrubber,
  budget,
  base64 = defaultBase64Encode,
  decode64 = defaultBase64Decode,
}) {
  const meta = contract.providers[channelKey];
  if (!meta) throw Object.assign(new Error('UNKNOWN_SOURCE'), { safeCode: 'UNKNOWN_SOURCE' });
  if (meta.automation === 'manual_only') {
    throw Object.assign(new Error('MANUAL_ONLY'), { safeCode: 'MANUAL_ONLY' });
  }

  const sendRaw = async (req, useProxy) => {
    assertAllowedDestination(channelKey, req.url);
    if (budget.used >= budget.max) {
      throw Object.assign(new Error('RUN_BUDGET_EXHAUSTED'), { safeCode: 'RUN_BUDGET_EXHAUSTED' });
    }
    budget.used++;
    const res = await transport({
      ...req,
      channel: channelKey,
      proxy: useProxy ? localProxy : '',
      timeoutMs,
    });
    const status = Number(res?.status ?? res?.statusCode ?? 0);
    const code = httpCircuitReason(status, channelKey, res?.body);
    if (code) throw Object.assign(new Error(code), { safeCode: code, http: status });
    if ([402, 403, 451].includes(status)) {
      throw Object.assign(new Error('ACCESS_DENIED'), { safeCode: 'ACCESS_DENIED', http: status });
    }
    if (status !== 200) throw Object.assign(new Error('HTTP_ERROR'), { safeCode: `HTTP${status}`, http: status });
    return { status, body: String(res?.body ?? '') };
  };

  const execute = async useProxy => {
    if (meta.channel === 'api') {
      const req = buildApiRequest(channelKey, providersConfig, ip, base64);
      const res = await sendRaw(req, useProxy);
      return { http: res.status, data: parseJsonBody(res.body) };
    }
    if (channelKey === 'ipinfo_web') {
      const res = await sendRaw({
        url: `https://ipinfo.io/widget/demo/${esc(ip)}`,
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': 'curl/8.5.0' },
      }, useProxy);
      return { http: res.status, data: parseJsonBody(res.body) };
    }
    if (channelKey === 'ipwhois_web') {
      const res = await sendRaw({
        url: withQuery('https://ipwhois.io/documentation', { do: 'live_demo', ip, lang: 'en' }),
        method: 'GET',
        headers: { ...COMMON_WEB, ...FETCH_WEB, Referer: 'https://ipwhois.io/', 'sec-fetch-site': 'same-origin' },
      }, useProxy);
      return { http: res.status, data: parseIpwhoisHtmlResponse(res.body, decode64) };
    }
    if (channelKey === 'ipok_web') {
      const headers = { Accept: 'application/json', 'User-Agent': 'ProxyFlow-IPLens/2.3' };
      // When querying through the node's own proxy, IPOK's self-IP route is exempt from
      // the third-party daily lookup quota; fall back to ?ip= only on dual-stack family mismatch.
      if (useProxy) {
        const selfRes = await sendRaw({ url: 'https://ipok.io/api/ip', method: 'GET', headers }, true);
        const selfData = normalizeIpokResponse(parseJsonBody(selfRes.body));
        if (canonicalIP(selfData.ip) === canonicalIP(ip)) return { http: selfRes.status, data: selfData };
      }
      const res = await sendRaw({
        url: withQuery('https://ipok.io/api/ip', { ip }),
        method: 'GET',
        headers,
      }, useProxy);
      return { http: res.status, data: normalizeIpokResponse(parseJsonBody(res.body)) };
    }
    if (channelKey === 'ipxal_web') {
      const res = await sendRaw({
        url: `https://ipx.al/api/report/${esc(ip)}`,
        method: 'GET',
        headers: { Accept: 'application/json', 'User-Agent': 'ProxyFlow-IPLens/2.3' },
      }, useProxy);
      return { http: res.status, data: normalizeIpxalResponse(parseJsonBody(res.body)) };
    }
    if (channelKey === 'dbip_web') {
      // DB-IP /self MUST NEVER use direct fallback and NEVER run on IPv6 without explicit self route.
      if (!useProxy || !localProxy) {
        throw Object.assign(new Error('SELF_ROUTE_UNAVAILABLE'), { safeCode: 'SELF_ROUTE_UNAVAILABLE' });
      }
      if (canonicalIP(ip)?.includes(':')) {
        throw Object.assign(new Error('SELF_IPV6_SKIPPED'), { safeCode: 'SELF_IPV6_SKIPPED' });
      }
      const page = await sendRaw({
        url: 'https://db-ip.com/api/core/',
        method: 'GET',
        headers: { ...COMMON_WEB, 'content-type': 'text/html;charset=UTF-8', dnt: '1' },
      }, true);
      const key = page.body.match(/data-api-key=["']([^"'\s]+)["']/i)?.[1];
      if (!isCred(key)) throw Object.assign(new Error('DEMO_KEY_MISSING'), { safeCode: 'DEMO_KEY_MISSING' });
      if (scrubber) scrubber.add(key);
      const res = await sendRaw({
        url: `https://api.db-ip.com/v2/${esc(key)}/self?convertCurrencies`,
        method: 'POST',
        headers: {
          ...COMMON_WEB, ...FETCH_WEB,
          'content-type': 'text/plain;charset=UTF-8',
          dnt: '1',
          origin: 'https://db-ip.com',
          referer: 'https://db-ip.com/',
          'sec-fetch-site': 'same-site',
        },
        body: '[["11.49","EUR"],["139.90","EUR"],["699.90","EUR"]]',
      }, true);
      const data = parseJsonBody(res.body);
      if (String(data?.errorCode || '').toUpperCase() === 'OVER_QUERY_LIMIT') {
        throw Object.assign(new Error('DAILY_QUOTA_EXCEEDED'), { safeCode: 'DAILY_QUOTA_EXCEEDED', http: res.status });
      }
      return { http: res.status, data };
    }
    throw Object.assign(new Error('UNKNOWN_ADAPTER'), { safeCode: 'UNKNOWN_ADAPTER' });
  };

  // For `self` channels (DB-IP), proxy route is mandatory and direct fallback is strictly forbidden.
  if (meta.lookupMode === 'self') {
    return await execute(true);
  }

  const NON_TRANSPORT_CODES = new Set([
    'RATE_LIMIT', 'DAILY_QUOTA_EXCEEDED', 'CREDITS_EXHAUSTED',
    'INVALID_KEY', 'ACCESS_DENIED', 'RUN_BUDGET_EXHAUSTED',
    'MISSING_CONFIG', 'DESTINATION_DENIED', 'CHANNEL_SKIPPED',
  ]);

  // For registered official APIs (`meta.channel === 'api'`):
  // Direct-first from host server (fast, stable, keeps API keys off third-party airport nodes),
  // with automatic proxy fallback ONLY on transport/network failure (supports mainland China local setups).
  if (meta.channel === 'api') {
    if (!allowDirectFallback && localProxy) {
      return await execute(true);
    }
    try {
      return await execute(false);
    } catch (err) {
      const code = err?.safeCode || '';
      if (!localProxy || NON_TRANSPORT_CODES.has(code)) {
        throw err;
      }
      return await execute(true);
    }
  }

  // For keyless Web demo channels (`ipinfo_web`, `ipwhois_web`):
  // Proxy-first when available to distribute per-IP rate limits, with optional direct fallback.
  if (localProxy) {
    try {
      return await execute(true);
    } catch (err) {
      const code = err?.safeCode || '';
      if (!allowDirectFallback || NON_TRANSPORT_CODES.has(code)) {
        throw err;
      }
      return await execute(false);
    }
  }
  return await execute(false);
}

export function extractPlainIp(body) {
  const raw = String(body ?? '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      const candidate = canonicalIP(String(parsed.ip || parsed.query || parsed.address || '').trim());
      if (candidate) return candidate;
    }
  } catch {}
  return canonicalIP(raw.split(/\s+/)[0]);
}

export function classifyTransportError(err) {
  const s = String(err?.safeCode || err?.message || err || '').toLowerCase();
  if (/timeout|timed out|etimedout|abort/.test(s)) return 'Timeout';
  if (/tls|ssl|certificate|handshake/.test(s)) return 'TLS';
  if (/dns|resolve|enotfound|eai_again/.test(s)) return 'DNS';
  if (/connect|econnrefused|econnreset|socket|network/.test(s)) return 'Connect';
  return 'RequestErr';
}
