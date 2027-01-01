// Native installations can still supply plain JSON. Workbench saves use an
// independent key in the collection, so a file alone cannot disclose credentials.
import { isValidBarkUrl, maskBarkHost, normalizeBarkUrl, NOTIFY_MODE_IDS } from '../notify.mjs';

export const SECRETS_SEALED_FORMAT = 'proxyflow-secrets-aes-gcm-v1';

// All 15 official API providers grouped by practical recommendation & quota profile.
export const API_PROVIDER_CATALOG = Object.freeze([
  // Tier 1: Core recommended
  Object.freeze({
    id: 'scamalytics',
    name: 'Scamalytics',
    tier: 'core',
    role: '欺诈风险评分，与 IPQS 合并判断。单独达到 90 分时列为存疑。',
    signupUrl: 'https://scamalytics.com/ip/api/pricing',
    fields: Object.freeze([
      Object.freeze({ key: 'username', label: 'Username', placeholder: '注册账号名（如 yourname）', secret: false }),
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 Scamalytics API Key', secret: true }),
      Object.freeze({ key: 'node', label: 'API 节点', placeholder: 'api11 或 api12', secret: false, options: ['api11', 'api12'], defaultValue: 'api11' }),
    ]),
  }),
  Object.freeze({
    id: 'abuseipdb',
    name: 'AbuseIPDB',
    tier: 'core',
    role: '社区黑名单举报次数与滥用置信度评分',
    signupUrl: 'https://www.abuseipdb.com/pricing',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 AbuseIPDB API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'proxycheck',
    name: 'ProxyCheck',
    tier: 'core',
    role: '识别代理、VPN 和机房。风险分达到 67 才影响评级。',
    signupUrl: 'https://proxycheck.io/api/',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 ProxyCheck API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'ipapi',
    name: 'ipapi.is',
    tier: 'core',
    role: '识别网络类型与滥用标记。网段评级仅供参考。',
    signupUrl: 'https://ipapi.is/',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 ipapi.is API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'maxmind',
    name: 'MaxMind GeoLite2',
    tier: 'core',
    role: '权威 RIR 注册国家（判定原生 IP / 广播 IP 的核心依据）',
    signupUrl: 'https://www.maxmind.com/en/geolite2/signup',
    fields: Object.freeze([
      Object.freeze({ key: 'account_id', label: 'Account ID', placeholder: '纯数字账号 ID（如 123456）', secret: false }),
      Object.freeze({ key: 'license_key', label: 'License Key', placeholder: '填入 MaxMind License Key', secret: true }),
    ]),
  }),

  // Tier 2: Extra fast free sources (7 providers, Stage 1)
  Object.freeze({
    id: 'iphub',
    name: 'IPHub',
    tier: 'extra',
    role: '住宅 vs 机房/代理三档分类（Block 0/1/2）',
    signupUrl: 'https://iphub.info/api',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 IPHub API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'ipinfo',
    name: 'IPinfo Lite API',
    tier: 'extra',
    role: '高精度 ASN、地理位置与运营商归属',
    signupUrl: 'https://ipinfo.io/signup',
    fields: Object.freeze([
      Object.freeze({ key: 'access_token', label: 'Access Token', placeholder: '填入 IPinfo Access Token', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'ip2location',
    name: 'IP2Location',
    tier: 'extra',
    role: '地理定位、ASN 与代理/机房类型交叉验证',
    signupUrl: 'https://www.ip2location.io/pricing',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 IP2Location API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'iplocate',
    name: 'IPLocate',
    tier: 'extra',
    role: '隐私代理、机房/住宅类型与归属地验证',
    signupUrl: 'https://www.iplocate.io/',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 IPLocate API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'ipdata',
    name: 'IPData',
    tier: 'extra',
    role: '威胁情报黑名单（Tor/恶意攻击/匿名者）与 ASN',
    signupUrl: 'https://ipdata.co/pricing.html',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 IPData API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'vpnapi',
    name: 'VPNAPI',
    tier: 'extra',
    role: 'VPN / Proxy / Tor / Relay 四维专项识别',
    signupUrl: 'https://vpnapi.io/',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 VPNAPI Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'otx',
    name: 'AlienVault OTX',
    tier: 'extra',
    role: '开源威胁情报脉冲计数（恶意主机/僵尸网络预警）',
    signupUrl: 'https://otx.alienvault.com/',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'OTX API Key', placeholder: '填入 AlienVault OTX Key', secret: true }),
    ]),
  }),

  // Tier 3: Scarce / Slow Stage 2 sources (3 providers)
  Object.freeze({
    id: 'ipqs',
    name: 'IPQualityScore',
    tier: 'scarce',
    role: '增强检测仅在一组核心证据提示风险时补查。与 Scamalytics 合并判断。',
    signupUrl: 'https://www.ipqualityscore.com/create-account',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 IPQS API Key', secret: true }),
    ]),
  }),
  Object.freeze({
    id: 'abstract',
    name: 'Abstract API',
    tier: 'scarce',
    role: 'IP Intelligence 安全标志与公司归属（限 1 次/秒，按需复核）',
    signupUrl: 'https://www.abstractapi.com/api/ip-geolocation-api',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 Abstract IP Intelligence Key', secret: true }),
      Object.freeze({ key: 'product', label: 'Product', placeholder: '固定 ip_intelligence', secret: false, defaultValue: 'ip_intelligence', hidden: true }),
    ]),
  }),
  Object.freeze({
    id: 'virustotal',
    name: 'VirusTotal',
    tier: 'scarce',
    role: '至少 3 个引擎报毒才计入风险，与 OTX 同属威胁情报。每分钟最多查询 4 次。',
    signupUrl: 'https://www.virustotal.com/gui/join-us',
    fields: Object.freeze([
      Object.freeze({ key: 'api_key', label: 'API Key', placeholder: '填入 VirusTotal API Key', secret: true }),
    ]),
  }),
]);

export const API_PROVIDER_BY_ID = Object.freeze(
  Object.fromEntries(API_PROVIDER_CATALOG.map(p => [p.id, p]))
);

const REQUIRED_FIELDS = Object.freeze({
  scamalytics: ['api_key', 'username', 'node'],
  maxmind: ['account_id', 'license_key'],
  ipinfo: ['access_token'],
  abstract: ['api_key', 'product'],
});

const isValidCred = v => typeof v === 'string' && v.length > 0 && v.length <= 4096 && v === v.trim()
  && !/^FILL_/i.test(v) && !/[\x00-\x1f\x7f]/.test(v);

const encUtf8 = s => new TextEncoder().encode(String(s));
const decUtf8 = b => new TextDecoder().decode(b);

export function bytesToBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return globalThis.btoa(bin);
}

export function base64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = globalThis.atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const webCrypto = () => globalThis.crypto?.subtle ? globalThis.crypto : globalThis.process?.getBuiltinModule?.('node:crypto')?.webcrypto;

export function newSecretsKey() {
  return bytesToBase64(webCrypto().getRandomValues(new Uint8Array(32)));
}

async function importKey(key) {
  return webCrypto().subtle.importKey('raw', base64ToBytes(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export function normalizeProvidersMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = (raw.providers && typeof raw.providers === 'object' && !Array.isArray(raw.providers))
    ? raw.providers
    : raw;
  const out = {};
  for (const [rawKey, val] of Object.entries(source)) {
    const id = String(rawKey || '').trim().toLowerCase().replace(/_api$/, '');
    if (!API_PROVIDER_BY_ID[id]) continue;
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const cleaned = {};
    for (const [fk, fv] of Object.entries(val)) {
      if (typeof fv === 'string' && fv.trim()) cleaned[fk] = fv.trim();
    }
    if (id === 'abstract' && cleaned.api_key && !cleaned.product) {
      cleaned.product = 'ip_intelligence';
    }
    if (id === 'scamalytics' && cleaned.api_key && cleaned.username && !cleaned.node) {
      cleaned.node = 'api11';
    }
    if (Object.keys(cleaned).length) out[id] = cleaned;
  }
  return out;
}

export function normalizeNotifyConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = (raw.notify && typeof raw.notify === 'object' && !Array.isArray(raw.notify))
    ? raw.notify
    : raw;
  const barkRaw = source?.bark;
  if (!barkRaw || typeof barkRaw !== 'object' || Array.isArray(barkRaw)) return {};
  const url = normalizeBarkUrl(barkRaw.url);
  if (!url) return {};
  const mode = typeof barkRaw.mode === 'string' && NOTIFY_MODE_IDS.has(barkRaw.mode.trim())
    ? barkRaw.mode.trim()
    : 'alerts';
  return { bark: { url, mode } };
}

export function inspectNotifyStatus(notifyInput) {
  const norm = normalizeNotifyConfig(notifyInput);
  if (!norm.bark) {
    return { barkConfigured: false, barkMode: 'alerts', barkHost: '' };
  }
  return {
    barkConfigured: true,
    barkMode: norm.bark.mode,
    barkHost: maskBarkHost(norm.bark.url),
  };
}

export function mergeSecretsNotify(existingNotify, patch = {}) {
  const current = normalizeNotifyConfig(existingNotify);
  if (patch?.clearBark) return {};
  const nextUrl = typeof patch?.url === 'string' && patch.url.trim()
    ? normalizeBarkUrl(patch.url)
    : (current.bark?.url ?? '');
  if (typeof patch?.url === 'string' && patch.url.trim() && !isValidBarkUrl(patch.url)) {
    throw new Error('E_NOTIFY_BARK_URL_INVALID');
  }
  if (!nextUrl) return {};
  const nextMode = typeof patch?.mode === 'string' && NOTIFY_MODE_IDS.has(patch.mode.trim())
    ? patch.mode.trim()
    : (current.bark?.mode ?? 'alerts');
  return { bark: { url: nextUrl, mode: nextMode } };
}

export async function extractSecretsEnvelope(parsed, key) {
  if (!parsed?.format) {
    return {
      providers: normalizeProvidersMap(parsed),
      notify: normalizeNotifyConfig(parsed),
    };
  }
  try {
    if (parsed.format !== SECRETS_SEALED_FORMAT || !key) throw new Error();
    const plain = await webCrypto().subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(parsed.nonce) }, await importKey(key), base64ToBytes(parsed.payload));
    const decoded = JSON.parse(decUtf8(plain));
    return {
      providers: normalizeProvidersMap(decoded),
      notify: normalizeNotifyConfig(decoded),
    };
  } catch {
    throw new Error('E_SECRETS_UNREADABLE');
  }
}

export async function extractSecretsProviders(parsed, key) {
  const { providers } = await extractSecretsEnvelope(parsed, key);
  return providers;
}

export async function parseSecretsFileContent(rawText, key) {
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    if (!parsed.format) {
      const map = parsed.providers ?? parsed;
      if (!map || typeof map !== 'object' || Array.isArray(map)) throw new Error();
      const seen = new Set();
      for (const [k, v] of Object.entries(map)) {
        if (k === 'notify' && !parsed.providers) continue;
        const id = k.toLowerCase().replace(/_api$/, '');
        if (!Object.hasOwn(API_PROVIDER_BY_ID, id) || seen.has(id) || !v || typeof v !== 'object' ||
            Array.isArray(v) || Object.values(v).some(value => typeof value !== 'string')) throw new Error();
        seen.add(id);
      }
    }
    const { providers, notify } = await extractSecretsEnvelope(parsed, key);
    return { format: parsed.format ? 'sealed' : 'plain', providers, notify };
  } catch {
    throw new Error('E_SECRETS_UNREADABLE');
  }
}

export async function serializeSecretsFile(providers, key, notify = {}) {
  const iv = webCrypto().getRandomValues(new Uint8Array(12));
  const normNotify = normalizeNotifyConfig(notify);
  const envelope = {
    providers: normalizeProvidersMap({ providers }),
    ...(Object.keys(normNotify).length ? { notify: normNotify } : {}),
  };
  const bytes = encUtf8(JSON.stringify(envelope));
  const payload = await webCrypto().subtle.encrypt({ name: 'AES-GCM', iv }, await importKey(key), bytes);
  return JSON.stringify({ format: SECRETS_SEALED_FORMAT, nonce: bytesToBase64(iv),
    payload: bytesToBase64(new Uint8Array(payload)) });
}

// ==================== Strict Validation & Delta Merging ====================

export function inspectSecretsStatus(providersInput) {
  const providers = normalizeProvidersMap(providersInput);
  const configuredApis = [];
  const incompleteApis = {};

  for (const spec of API_PROVIDER_CATALOG) {
    const entry = providers[spec.id];
    if (!entry || !Object.keys(entry).length) continue;
    const req = REQUIRED_FIELDS[spec.id] || ['api_key'];
    const missing = [];
    for (const fk of req) {
      const val = entry[fk];
      if (!isValidCred(val)) {
        missing.push(fk);
      } else if (spec.id === 'scamalytics' && fk === 'node' && !['api11', 'api12'].includes(val)) {
        missing.push('node');
      } else if (spec.id === 'scamalytics' && fk === 'username' && !/^[A-Za-z0-9_.@+-]+$/.test(val)) {
        missing.push('username');
      } else if (spec.id === 'maxmind' && fk === 'account_id' && !/^\d+$/.test(val)) {
        missing.push('account_id');
      } else if (spec.id === 'abstract' && fk === 'product' && val !== 'ip_intelligence') {
        missing.push('product');
      }
    }
    if (!missing.length) {
      configuredApis.push(spec.id);
    } else {
      incompleteApis[spec.id] = missing;
    }
  }

  return {
    configuredApis,
    incompleteApis,
    configuredApiCount: configuredApis.length,
  };
}

export function mergeSecretsProviders(existingProviders, patchProviders = {}, clearIds = []) {
  const merged = normalizeProvidersMap({ providers: existingProviders });
  const clears = new Set((clearIds || []).map(x => String(x || '').trim().toLowerCase()));
  for (const id of clears) delete merged[id];

  for (const [rawId, rawPatch] of Object.entries(patchProviders || {})) {
    const id = String(rawId || '').trim().toLowerCase();
    if (!API_PROVIDER_BY_ID[id] || clears.has(id)) continue;
    if (!rawPatch || typeof rawPatch !== 'object') continue;
    const nonEmpty = {};
    for (const [fk, fv] of Object.entries(rawPatch)) {
      if (typeof fv === 'string' && fv.trim()) nonEmpty[fk] = fv.trim();
    }
    if (!Object.keys(nonEmpty).length) continue;
    merged[id] = { ...(merged[id] || {}), ...nonEmpty };
    if (id === 'abstract' && merged[id].api_key && !merged[id].product) {
      merged[id].product = 'ip_intelligence';
    }
    if (id === 'scamalytics' && merged[id].api_key && merged[id].username && !merged[id].node) {
      merged[id].node = 'api11';
    }
  }
  return normalizeProvidersMap({ providers: merged });
}

export function buildSecretsTemplateJson(selectedIds = ['scamalytics', 'abuseipdb', 'proxycheck', 'ipapi', 'maxmind'], draftValues = {}) {
  const providers = {};
  const ids = selectedIds.length ? selectedIds : ['scamalytics', 'abuseipdb', 'proxycheck', 'ipapi', 'maxmind'];
  for (const id of ids) {
    const spec = API_PROVIDER_BY_ID[id];
    if (!spec) continue;
    const row = {};
    const draft = draftValues?.[id] || {};
    for (const f of spec.fields) {
      const typed = typeof draft[f.key] === 'string' ? draft[f.key].trim() : '';
      row[f.key] = typed || f.defaultValue || `FILL_${id.toUpperCase()}_${f.key.toUpperCase()}`;
    }
    providers[id] = row;
  }
  return JSON.stringify({ schemaVersion: 1, providers }, null, 2);
}
