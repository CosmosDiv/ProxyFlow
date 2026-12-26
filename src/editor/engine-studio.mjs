// ProxyFlow HTML Workbench — Unified Resource Engine (NodeForm & IPLens) & Visual Node IP Health Report
// Single-page two-card UX bound directly to `policy.workbench.engine`, with unified 5-tier + exempt ratings,
// visual SVG score gauge, exit IP privacy controls, and zero per-module export sprawl.
import {
  IPLENS_CONFIG_SCHEMA,
  IPLENS_QUERY_STRATEGIES,
  IPLENS_VERSION,
  combinedRiskDefaults,
  defaultIPLensConfigObject,
  parseIPLensConfig,
  serializeIPLensArgs,
} from '../iplens/schema.mjs';
import {
  API_PROVIDER_BY_ID,
  API_PROVIDER_CATALOG,
  buildSecretsTemplateJson,
} from '../iplens/secrets.mjs';
import { previewNodeForm } from '../nodeform/engine.mjs';
import { formatPlaceName, regionToFlag, regionToZh } from '../nodeform/dictionaries.mjs';
import {
  NODEFORM_CONFIG_SCHEMA,
  NODEFORM_PRESETS,
  NODEFORM_SEPARATORS,
  NODEFORM_TEMPLATE_BLOCKS,
  NODEFORM_VERSION,
  defaultNodeFormConfigObject,
  parseNodeFormConfig,
  parseTemplateToBlocks,
  serializeBlocksToTemplate,
  serializeNodeFormArgs,
} from '../nodeform/schema.mjs';
import { button as b, esc, renderDisplayNameHtml } from './draw.mjs';
import { detectQualityPreset } from './filter.mjs';

export const GRADE_META = Object.freeze({
  clean: Object.freeze({ key: 'clean', dot: '🟢', label: '纯净', color: '#10b981', cls: 'clean', badgeCls: 'good' }),
  moderate: Object.freeze({ key: 'moderate', dot: '🔵', label: '正常', color: '#3b82f6', cls: 'moderate', badgeCls: 'info' }),
  elevated: Object.freeze({ key: 'elevated', dot: '🟠', label: '存疑', color: '#f59e0b', cls: 'elevated', badgeCls: 'warn' }),
  high_risk: Object.freeze({ key: 'high_risk', dot: '🔴', label: '高风险', color: '#ef4444', cls: 'high-risk', badgeCls: 'error' }),
  unknown: Object.freeze({ key: 'unknown', dot: '⚪', label: '证据不足', color: '#94a3b8', cls: 'unknown', badgeCls: '' }),
  exempt: Object.freeze({ key: 'exempt', dot: '🛡', label: '免测', color: '#6366f1', cls: 'exempt', badgeCls: 'info' }),
});

const CONFIDENCE_ZH = Object.freeze({
  high: '高',
  medium: '中',
  low: '低',
  none: '无',
});

const SOURCE_FRIENDLY_NAME = Object.freeze({
  SC: 'Scamalytics',
  PC: 'ProxyCheck',
  AB: 'AbuseIPDB',
  IA: 'ipapi.is',
  IH: 'IPHub',
  IQ: 'IPQualityScore',
  DB: 'DB-IP',
  I2: 'IP2Location',
  IL: 'IPLocate',
  ID: 'IPData',
  VA: 'VPNAPI',
  MM: 'MaxMind',
  VT: 'VirusTotal',
  OTX: 'AlienVault OTX',
  ABS: 'Abstract API',
  II: 'IPinfo Web',
  II_API: 'IPinfo API',
  IW: 'IPWHOIS',
  OK: 'IPOK',
  IX: 'ipx.al',
});

const LEVEL_ZH = Object.freeze({
  Clean: { label: '干净', cls: 'clean' },
  Caution: { label: '注意', cls: 'caution' },
  Risk: { label: '风险', cls: 'risk' },
});

const CHANNEL_STATE_ZH = Object.freeze({
  parsed: { label: '已解析', cls: 'good' },
  cached_quota: { label: '沿用缓存（额度上限）', cls: 'info' },
  stale_quota: { label: '历史缓存（超期沿用）', cls: 'warn' },
  skipped: { label: '已跳过', cls: '' },
  rejected: { label: '未返回', cls: 'warn' },
  DAILY_SOFT_CAP: { label: '今日保护上限', cls: '' },
  DAILY_QUOTA_EXCEEDED: { label: '源站额度耗尽', cls: 'warn' },
  RATE_LIMIT: { label: '触发限流', cls: 'warn' },
  CIRCUIT_OPEN: { label: '冷却中已跳过', cls: '' },
  CREDITS_EXHAUSTED: { label: '账户额度耗尽', cls: 'warn' },
  WATERFALL_EARLY_STOP: { label: '已收敛跳过', cls: '' },
  SELF_IPV6_SKIPPED: { label: '仅支持 IPv4', cls: '' },
  QUOTA_READ_FAILED: { label: '额度记录不可读，已跳过', cls: 'warn' },
});

const SIGNAL_ZH = Object.freeze({
  tor: 'Tor 出口',
  abuse: '滥用记录',
  spam: '垃圾邮件源',
  bot: '恶意 Bot',
  attacker: '攻击源',
  threat: '威胁情报命中',
  proxy: '公开代理',
  vpn: 'VPN 标记',
  residential_proxy: '住宅代理池',
  hosting: '机房托管',
  crawler: '爬虫 / 扫描器',
});

const AI_SUITABILITY_LABELS = Object.freeze({
  high: { label: '推荐', cls: 'good' },
  standard: { label: '一般', cls: '' },
  caution: { label: '谨慎', cls: 'warn' },
  restricted: { label: '受限', cls: 'error' },
  unknown: { label: '证据不足', cls: '' },
});

const IP_TYPE_CHIPS = Object.freeze({
  residential: { icon: '🏠', label: '住宅 / 家宽', cls: 'good' },
  mobile: { icon: '📱', label: '移动网络', cls: 'good' },
  datacenter: { icon: '🏢', label: '机房', cls: '' },
  other: { icon: '🌐', label: '运营商', cls: 'info' },
  unknown: { icon: '❓', label: '类型未知', cls: '' },
});

const DEMO_NODES = Object.freeze([
  {
    id: 'n1-1111111111111111111111111111111111111111111111111111111111111111',
    name: '🇯🇵 JP-日本东京 01 CN2 1x',
    sourceId: 'DemoSubA',
    attributes: {
      country: 'JP', declaredCountry: 'JP', regionCode: 'JP', region: 'Tokyo', asn: 64511, isp: 'KDDI Fiber ISP',
      ipType: 'residential', native: 'yes', dualIsp: 'yes', grade: 'clean', riskScore: 6, riskFlags: [],
      vendor: 'DMIT', routes: ['CN2'],
      qualityProfile: {
        exitIp: '198.51.100.11',
        city: 'Tokyo', registeredCountry: 'JP', asnCountry: 'JP',
        asnType: 'isp', companyType: 'isp', usageType: 'residential', confidence: 'high', sourceCount: 3,
        aiSuitability: 'high',
        breakdown: [
          { source: 'SC', score: 6, level: 'Clean' },
          { source: 'AB', score: 0, level: 'Clean' },
          { source: 'PC', score: 12, level: 'Clean' },
        ],
        indicators: { vtMalicious: 0, vtSuspicious: 0, otxPulses: 0, abuseReports: 0 },
        byChannel: [
          { source: 'SC', channel: 'scamalytics_api', state: 'parsed', country: 'JP', score: '6 (Clean)' },
          { source: 'AB', channel: 'abuseipdb_api', state: 'parsed', country: 'JP', type: 'fixed line isp', score: '0 (Clean)' },
          { source: 'PC', channel: 'proxycheck_api', state: 'parsed', country: 'JP', score: '12 (Clean)' },
          { source: 'MM', channel: 'maxmind_api', state: 'parsed', country: 'JP', regCountry: 'JP' },
          { source: 'VT', channel: 'virustotal_api', state: 'parsed', country: 'JP', score: 'Mal:0' },
          { source: 'II', channel: 'ipinfo_web', state: 'parsed', country: 'JP', type: 'isp' },
        ],
        channelStates: { scamalytics_api: 'parsed', abuseipdb_api: 'parsed', proxycheck_api: 'parsed', maxmind_api: 'parsed', virustotal_api: 'parsed', ipinfo_web: 'parsed' },
      },
    },
    detection: { status: 'ok', provider: 'iplens', path: 'direct', checkedAt: '2026-12-20T10:00:00.000Z', expiresAt: '2026-12-27T10:00:00.000Z' },
    eligibility: { accepted: true },
  },
  {
    id: 'n1-2222222222222222222222222222222222222222222222222222222222222222',
    name: '🇺🇸 US 洛杉矶 02 CMI 0.5x',
    sourceId: 'DemoSubA',
    attributes: {
      country: 'US', declaredCountry: 'US', regionCode: 'US', region: 'California', asn: 64512, isp: 'Cloud Hosting LLC',
      ipType: 'datacenter', native: 'no', dualIsp: 'no', grade: 'moderate', riskScore: 34, riskFlags: ['vpn'],
      routes: ['CMI'],
      qualityProfile: {
        exitIp: '198.51.100.22',
        city: 'Los Angeles', registeredCountry: 'GB', asnCountry: 'GB',
        asnType: 'hosting', companyType: 'hosting', usageType: 'hosting', confidence: 'medium', sourceCount: 2,
        aiSuitability: 'caution',
        breakdown: [
          { source: 'SC', score: 34, level: 'Caution' },
          { source: 'AB', score: 0, level: 'Clean' },
        ],
        signals: [{ category: 'vpn', kind: 'trait', sources: ['SC'] }],
        channelStates: { scamalytics_api: 'parsed', abuseipdb_api: 'parsed', ipinfo_web: 'parsed' },
      },
    },
    detection: { status: 'ok', provider: 'iplens', path: 'direct', checkedAt: '2026-12-20T10:00:00.000Z', expiresAt: '2026-12-27T10:00:00.000Z' },
    eligibility: { accepted: true },
  },
  {
    id: 'n1-3333333333333333333333333333333333333333333333333333333333333333',
    name: '🇧🇷 巴西 圣保罗 ☁-01 中转',
    sourceId: 'DemoSubB',
    attributes: {
      country: 'BR', declaredCountry: 'BR', regionCode: 'BR', region: 'Sao Paulo', asn: 64514, isp: 'Shared Cloud BR',
      ipType: 'datacenter', native: 'no', dualIsp: 'no', grade: 'elevated', riskScore: 58, riskFlags: ['spam'],
      routes: ['Relay'],
      qualityProfile: {
        exitIp: '198.51.100.33',
        city: 'Sao Paulo', registeredCountry: 'US', asnCountry: 'US',
        asnType: 'hosting', companyType: 'hosting', confidence: 'medium', sourceCount: 2,
        aiSuitability: 'caution',
        breakdown: [
          { source: 'SC', score: 58, level: 'Caution' },
          { source: 'IA', score: 50, level: 'Caution' },
        ],
        signals: [{ category: 'spam', kind: 'malicious', sources: ['SC'] }],
        channelStates: { scamalytics_api: 'parsed', ipapi_api: 'parsed' },
      },
    },
    detection: { status: 'ok', provider: 'iplens', path: 'direct', checkedAt: '2026-12-20T10:00:00.000Z', expiresAt: '2026-12-27T10:00:00.000Z' },
    eligibility: { accepted: true },
  },
  {
    id: 'n1-4444444444444444444444444444444444444444444444444444444444444444',
    name: 'US-Risky-Tor-Exit-04',
    sourceId: 'DemoSubB',
    attributes: {
      country: 'US', declaredCountry: 'US', regionCode: 'US', region: 'New York', asn: 64513, isp: 'Bulletproof Hosting',
      ipType: 'datacenter', native: 'yes', dualIsp: 'no', grade: 'high_risk', riskScore: 92, riskFlags: ['tor', 'abuse', 'spam'],
      qualityProfile: {
        exitIp: '198.51.100.44',
        city: 'New York', registeredCountry: 'US', asnCountry: 'US',
        asnType: 'hosting', companyType: 'hosting', confidence: 'high', sourceCount: 3,
        aiSuitability: 'restricted',
        breakdown: [
          { source: 'SC', score: 96, level: 'Risk' },
          { source: 'AB', score: 88, level: 'Risk' },
          { source: 'IQ', score: 92, level: 'Risk' },
        ],
        signals: [
          { category: 'tor', kind: 'malicious', sources: ['SC', 'IQ'] },
          { category: 'abuse', kind: 'malicious', sources: ['AB'] },
          { category: 'spam', kind: 'malicious', sources: ['SC'] },
        ],
        channelStates: { scamalytics_api: 'parsed', abuseipdb_api: 'parsed', ipqs_api: 'parsed' },
      },
    },
    detection: { status: 'ok', provider: 'iplens', path: 'direct', checkedAt: '2026-12-20T10:00:00.000Z', expiresAt: '2026-12-27T10:00:00.000Z' },
    eligibility: { accepted: true },
  },
  {
    id: 'n1-5555555555555555555555555555555555555555555555555555555555555555',
    name: 'US Home Residential 01',
    sourceId: '美国家宽 免测',
    attributes: { regionCode: 'US', declaredCountry: 'US' },
    detection: { status: 'exempt' },
    eligibility: { accepted: true },
  },
]);

function parseModuleToggle(val, fallback = true) {
  if (val === undefined || val === null || val === '') return fallback;
  if (val === true || val === 1) return true;
  if (val === false || val === 0) return false;
  return ['1', 'true', 'yes', 'on', '是'].includes(String(val).trim().toLowerCase());
}

export function nodeGradeKey(node) {
  if (!node) return null;
  const det = node.detection || {};
  const attrs = node.attributes || {};
  if (det.status === 'exempt' || attrs.grade === 'exempt') return 'exempt';
  if (attrs.grade && Object.hasOwn(GRADE_META, attrs.grade)) return attrs.grade;
  if (det.status === 'ok' || det.status === 'expired') return 'unknown';
  return null;
}

export function renderNodeListQualityBadge(node) {
  const key = nodeGradeKey(node);
  if (!key) return '';
  const meta = GRADE_META[key];
  const score = node?.attributes?.riskScore;
  const scoreText = key === 'exempt'
    ? '免测'
    : (Number.isFinite(score) ? `${Math.round(score)}分` : meta.label);
  return `<span class="node-q-pill grade-${meta.cls}" title="${esc(meta.label)}${Number.isFinite(score) ? ` · 风险分 ${score}/100` : ''}">${esc(scoreText)}</span>`;
}

export function renderNodeListGradeDot(node) {
  const key = nodeGradeKey(node);
  if (!key) return '';
  const meta = GRADE_META[key];
  if (key === 'exempt') {
    return `<span class="node-q-dot grade-exempt" title="免测保护" aria-label="免测保护"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4.5 6.2v5.3c0 4.6 3.2 8.5 7.5 9.8 4.3-1.3 7.5-5.2 7.5-9.8V6.2L12 3Z"/><path d="m9.2 12 2 2 3.8-4"/></svg></span>`;
  }
  return `<span class="node-q-dot grade-${meta.cls}" title="${esc(meta.label)}" aria-label="${esc(meta.label)}"></span>`;
}

// ==================== Policy <-> Engine Config Converters ====================

const POLICY_NF_KEYS = [
  'preset', 'tagSeparator', 'gradeDot', 'showFlag', 'showSource', 'sourcePosition', 'sourceStyle', 'sourceAliases',
  'smartCleanTail', 'keepOriginal',
  'template', 'source', 'defaultTags', 'ignoreKeywords', 'protectKeywords',
  'regionSource', 'measuredTags', 'disableAuto', 'fieldOrder', 'manualMappings',
];

const POLICY_IP_KEYS = [
  'queryStrategy', 'channelProfile', 'enabledChannels', 'geoMode', 'geoMinVotes',
  'eipSuccessMinutes', 'riskTtlHours', 'staticTtlHours', 'addressFamily', 'primaryFamily',
  'filterDead', 'deadRecheck', 'dailyQuotaGuard', 'detectChain',
  'exemptSources', 'exemptNameKeywords', 'exemptIds',
];

const POLICY_ENGINE_DEFAULTS = Object.freeze({
  enableNodeForm: true,
  enableIPLens: true,
  nodeform: Object.freeze({
    preset: 'modern',
    tagSeparator: '',
    gradeDot: false,
    showFlag: true,
    showSource: false,
    sourcePosition: 'suffix',
    sourceStyle: 'brackets',
    sourceAliases: Object.freeze({}),
    smartCleanTail: true,
    keepOriginal: true,
    template: '',
    source: '',
    defaultTags: '',
    ignoreKeywords: '',
    protectKeywords: '',
    regionSource: 'measured-consensus',
    measuredTags: 'none',
    disableAuto: '',
    fieldOrder: 'measured,network,capability,route,multiplier',
    manualMappings: [],
  }),
  iplens: Object.freeze({
    queryStrategy: 'smart',
    channelProfile: 'auto',
    enabledChannels: '',
    geoMode: 'correct',
    geoMinVotes: 2,
    eipSuccessMinutes: 240,
    riskTtlHours: 168,
    staticTtlHours: 336,
    addressFamily: 'Auto',
    primaryFamily: 'IPv4',
    filterDead: false,
    deadRecheck: false,
    dailyQuotaGuard: true,
    detectChain: false,
    exemptSources: '',
    exemptNameKeywords: '',
    exemptIds: '',
  }),
});

export function readPolicyEngineConfig(policy) {
  const raw = policy?.workbench?.engine;
  const eng = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const nfRaw = (eng.nodeform && typeof eng.nodeform === 'object' && !Array.isArray(eng.nodeform)) ? eng.nodeform : {};
  const ipRaw = (eng.iplens && typeof eng.iplens === 'object' && !Array.isArray(eng.iplens)) ? eng.iplens : {};
  const strategy = ['eco', 'smart', 'full'].includes(ipRaw.queryStrategy) ? ipRaw.queryStrategy : 'smart';
  const stratSpec = IPLENS_QUERY_STRATEGIES[strategy];

  return {
    enableNodeForm: eng.enableNodeForm !== false,
    enableIPLens: eng.enableIPLens !== false,
    nodeform: {
      ...POLICY_ENGINE_DEFAULTS.nodeform,
      ...nfRaw,
      sourceAliases: (nfRaw.sourceAliases && typeof nfRaw.sourceAliases === 'object' && !Array.isArray(nfRaw.sourceAliases))
        ? Object.fromEntries(Object.entries(nfRaw.sourceAliases)
          .map(([k, v]) => [String(k || '').trim(), String(v ?? '').trim().slice(0, 48)])
          .filter(([k, v]) => k && v))
        : {},
      manualMappings: Array.isArray(nfRaw.manualMappings)
        ? nfRaw.manualMappings.map(m => ({ key: String(m.key || ''), keywords: String(m.keywords || '') })).filter(m => m.key && m.keywords)
        : [],
    },
    iplens: {
      ...POLICY_ENGINE_DEFAULTS.iplens,
      queryStrategy: strategy,
      channelProfile: ipRaw.channelProfile ?? stratSpec.defaultProfile,
      eipSuccessMinutes: Number.isInteger(ipRaw.eipSuccessMinutes) ? ipRaw.eipSuccessMinutes : stratSpec.eipSuccessMinutes,
      riskTtlHours: Number.isInteger(ipRaw.riskTtlHours) ? ipRaw.riskTtlHours : stratSpec.riskTtlHours,
      staticTtlHours: Number.isInteger(ipRaw.staticTtlHours) ? ipRaw.staticTtlHours : stratSpec.staticTtlHours,
      ...ipRaw,
      addressFamily: ipRaw.addressFamily ?? (ipRaw.primaryFamily === 'IPv6' ? 'Dual' : 'Auto'),
    },
  };
}

export function buildPolicyEnginePatch(cfg) {
  const out = {};
  if (cfg.enableNodeForm === false) out.enableNodeForm = false;
  if (cfg.enableIPLens === false) out.enableIPLens = false;

  const nfOut = {};
  const nf = cfg.nodeform || {};
  const nfDef = POLICY_ENGINE_DEFAULTS.nodeform;
  for (const key of POLICY_NF_KEYS) {
    if (key === 'sourceAliases') {
      const map = (nf.sourceAliases && typeof nf.sourceAliases === 'object' && !Array.isArray(nf.sourceAliases)) ? nf.sourceAliases : {};
      const cleaned = {};
      let count = 0;
      for (const [k, v] of Object.entries(map)) {
        if (count >= 100) break;
        const ck = String(k || '').trim();
        const cv = String(v ?? '').trim().slice(0, 48);
        if (ck && cv) { cleaned[ck] = cv; count++; }
      }
      if (Object.keys(cleaned).length) nfOut.sourceAliases = cleaned;
      continue;
    }
    if (key === 'manualMappings') {
      const list = (Array.isArray(nf.manualMappings) ? nf.manualMappings : [])
        .map(m => ({ key: String(m?.key || '').trim().slice(0, 32), keywords: String(m?.keywords || '').trim().slice(0, 256) }))
        .filter(m => m.key && m.keywords)
        .slice(0, 100);
      if (list.length) nfOut.manualMappings = list;
      continue;
    }
    const val = nf[key];
    if (key === 'template' && nf.preset !== 'custom') continue;
    if (val === undefined || val === nfDef[key]) continue;
    if (key === 'tagSeparator' && String(val).trim() === '') continue;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed !== nfDef[key]) nfOut[key] = trimmed;
    } else if (typeof val === 'boolean') {
      nfOut[key] = val;
    }
  }
  if (Object.keys(nfOut).length) out.nodeform = nfOut;

  const ipOut = {};
  const ip = cfg.iplens || {};
  const ipDef = POLICY_ENGINE_DEFAULTS.iplens;
  const strategy = ['eco', 'smart', 'full'].includes(ip.queryStrategy) ? ip.queryStrategy : 'smart';
  const stratSpec = IPLENS_QUERY_STRATEGIES[strategy];
  for (const key of POLICY_IP_KEYS) {
    if (key === 'primaryFamily' && ip.addressFamily !== 'Dual') continue;
    const val = ip[key];
    if (val === undefined) continue;
    if (key === 'queryStrategy') {
      if (strategy !== ipDef.queryStrategy) ipOut.queryStrategy = strategy;
      continue;
    }
    if (key === 'channelProfile') {
      if (val !== stratSpec.defaultProfile && ['auto', 'api15', 'web3', 'custom'].includes(val)) ipOut.channelProfile = val;
      continue;
    }
    if (key === 'eipSuccessMinutes') {
      const n = Math.round(Number(val));
      if (Number.isInteger(n) && n >= 0 && n <= 1440 && n !== stratSpec.eipSuccessMinutes) ipOut.eipSuccessMinutes = n;
      continue;
    }
    if (key === 'riskTtlHours') {
      const n = Math.round(Number(val));
      if (Number.isInteger(n) && n >= 0 && n <= 720 && n !== stratSpec.riskTtlHours) ipOut.riskTtlHours = n;
      continue;
    }
    if (key === 'staticTtlHours') {
      const n = Math.round(Number(val));
      if (Number.isInteger(n) && n >= 0 && n <= 720 && n !== stratSpec.staticTtlHours) ipOut.staticTtlHours = n;
      continue;
    }
    if (key === 'geoMinVotes') {
      const n = Math.round(Number(val));
      if (Number.isInteger(n) && n >= 2 && n <= 7 && n !== ipDef.geoMinVotes) ipOut.geoMinVotes = n;
      continue;
    }
    if (typeof val === 'boolean') {
      if (val !== ipDef[key]) ipOut[key] = val;
    } else if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed !== ipDef[key]) ipOut[key] = trimmed;
    }
  }
  if (Object.keys(ipOut).length) out.iplens = ipOut;

  return Object.keys(out).length ? out : undefined;
}

export function normalizeLegacyConfigToPolicyEngine(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const nfRaw = parsed.nodeform && typeof parsed.nodeform === 'object' ? parsed.nodeform : parsed;
  const ipRaw = parsed.iplens && typeof parsed.iplens === 'object' ? parsed.iplens : parsed;
  const nfParsed = parseNodeFormConfig(nfRaw);
  const ipParsed = parseIPLensConfig(combinedRiskDefaults(ipRaw));
  const merged = {
    enableNodeForm: parseModuleToggle(parsed.enableNodeForm ?? parsed['启用NodeForm'], true),
    enableIPLens: parseModuleToggle(parsed.enableIPLens ?? parsed['启用IPLens'], true),
    nodeform: {
      preset: nfParsed.preset,
      tagSeparator: nfRaw.tagSeparator !== undefined ? String(nfRaw.tagSeparator) : '',
      gradeDot: Boolean(nfParsed.gradeDot),
      smartCleanTail: Boolean(nfParsed.smartCleanTail),
      keepOriginal: Boolean(nfParsed.keepOriginal),
      template: nfParsed.preset === 'custom' ? (nfParsed.template || '') : '',
      source: nfParsed.source || '',
      defaultTags: nfParsed.defaultTagsRaw || '',
      ignoreKeywords: (nfParsed.ignoreKeywords || []).join('|'),
      protectKeywords: (nfParsed.protectKeywords || []).join('|'),
      regionSource: nfParsed.regionSource,
      measuredTags: nfParsed.measuredTags === 'quality+identity' ? 'none' : nfParsed.measuredTags,
      manualMappings: (nfParsed.manualMappings || []).map(r => ({
        key: r.customTag || r.key,
        keywords: (r.keywords || []).join('|'),
      })),
    },
    iplens: {
      queryStrategy: ipParsed.queryStrategy,
      channelProfile: ipParsed.channelProfile,
      enabledChannels: (ipParsed.enabledChannels || []).join(','),
      geoMode: ipParsed.geoMode,
      geoMinVotes: ipParsed.geoMinVotes,
      eipSuccessMinutes: ipParsed.eipSuccessMinutes,
      riskTtlHours: ipParsed.riskTtlHours,
      staticTtlHours: ipParsed.staticTtlHours,
      addressFamily: ipParsed.addressFamily,
      primaryFamily: ipParsed.primaryFamily === 6 ? 'IPv6' : 'IPv4',
      filterDead: Boolean(ipParsed.filterDead),
      deadRecheck: Boolean(ipParsed.deadRecheck),
      dailyQuotaGuard: Boolean(ipParsed.dailyQuotaGuard),
      detectChain: Boolean(ipParsed.detectChain),
      exemptSources: (ipParsed.exemptSources || []).join(','),
      exemptNameKeywords: (ipParsed.exemptNameKeywords || []).join('|'),
      exemptIds: (ipParsed.exemptIds || []).join(','),
    },
  };
  return buildPolicyEnginePatch(merged);
}

// ==================== Legacy / Standalone Compatibility Exports ====================

export function createEngineStudioState() {
  return {
    // UI-only transient state for Resource Engine page
    nfFilter: 'retained', // 'retained' | 'all'
    nfAdvancedOpen: false,
    ipAdvancedOpen: false,
    newMappingKey: '',
    newMappingKeywords: '',
    hideIp: false,
    // Host binding summary (non-secret metadata from ?pwEngine=binding)
    binding: {
      collection: '',
      configFile: '',
      hasEngineOperator: null,
      usesPolicyEngine: false,
      hasSecretsFile: false,
      secretsFileBound: false,
      configuredApiCount: 0,
      configuredApis: [],
      incompleteApis: {},
    },
    legacyConfigRecord: null, // Loaded legacy configFile content for optional one-click migration
    // Standalone/legacy state kept for compatibility helpers & unit tests
    enableNodeForm: true,
    enableIPLens: true,
    onlineConfigFile: '',
    boundConfigFile: '',
    onlineConfigBaseline: null,
    nodeform: defaultNodeFormConfigObject(),
    iplens: {
      ...defaultIPLensConfigObject(),
      riskPolicyMode: 'tag-only', filterRisk: false, admissionMode: 'mark',
    },
  };
}

export function buildEngineConfigObject(state) {
  return {
    schemaVersion: 2,
    ...(state.enableNodeForm === false ? { enableNodeForm: false } : {}),
    ...(state.enableIPLens === false ? { enableIPLens: false } : {}),
    nodeform: serializeNodeFormArgs(state.nodeform, { chineseKeys: false }),
    iplens: serializeIPLensArgs(state.iplens, { chineseKeys: false }),
  };
}

export function buildEngineConfigJson(state) {
  return JSON.stringify(buildEngineConfigObject(state), null, 2);
}

export function engineSaveContent(state) {
  const baseline = state.onlineConfigBaseline;
  const previous = JSON.parse(baseline.json);
  const next = buildEngineConfigObject(state);
  const original = JSON.parse(baseline.fileRecord.content.trim() || '{}');
  if (!Object.keys(original).length) return JSON.stringify(next, null, 2);
  const toggleAliases = { enableNodeForm: ['启用NodeForm'], enableIPLens: ['启用IPLens'] };
  for (const key of ['enableNodeForm', 'enableIPLens']) {
    if (previous[key] === next[key]) continue;
    for (const alias of toggleAliases[key]) delete original[alias];
    if (next[key] === undefined) delete original[key];
    else original[key] = next[key];
  }
  for (const [part, schema] of [['nodeform', NODEFORM_CONFIG_SCHEMA], ['iplens', IPLENS_CONFIG_SCHEMA]]) {
    for (const key of new Set([...Object.keys(previous[part]), ...Object.keys(next[part])])) {
      if (previous[part][key] === next[part][key]) continue;
      const target = original.schemaVersion === 2 || original.nodeform || original.iplens
        ? (original[part] ??= {}) : original;
      for (const alias of schema.find(item => item.key === key)?.legacyAliases ?? []) delete target[alias];
      if (next[part][key] === undefined) delete target[key];
      else target[key] = next[part][key];
    }
  }
  return JSON.stringify(original, null, 2);
}

export function isEngineConfigDirty(state) {
  if (!state.onlineConfigBaseline) return false;
  return buildEngineConfigJson(state) !== state.onlineConfigBaseline.json;
}

export function applyEngineConfigObject(state, parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  state.enableNodeForm = parseModuleToggle(parsed.enableNodeForm ?? parsed['启用NodeForm'], true);
  state.enableIPLens = parseModuleToggle(parsed.enableIPLens ?? parsed['启用IPLens'], true);
  const nfRaw = parsed.nodeform && typeof parsed.nodeform === 'object' ? parsed.nodeform : parsed;
  const ipRaw = parsed.iplens && typeof parsed.iplens === 'object' ? parsed.iplens : parsed;
  const nfParsed = parseNodeFormConfig(nfRaw);
  const ipParsed = parseIPLensConfig(combinedRiskDefaults(ipRaw));
  state.nodeform = {
    ...defaultNodeFormConfigObject(),
    preset: nfParsed.preset,
    template: nfParsed.template || '',
    gradeDot: Boolean(nfParsed.gradeDot),
    smartCleanTail: nfParsed.smartCleanTail,
    keepOriginal: nfParsed.keepOriginal,
    source: nfParsed.source || '',
    defaultTags: nfParsed.defaultTagsRaw,
    tagSeparator: nfRaw.tagSeparator !== undefined ? String(nfRaw.tagSeparator) : '',
    excludeKeywords: (nfParsed.excludeKeywords || []).join('|'),
    ignoreKeywords: (nfParsed.ignoreKeywords || []).join('|'),
    protectKeywords: (nfParsed.protectKeywords || []).join('|'),
    regionSource: nfParsed.regionSource,
    measuredTags: nfParsed.measuredTags,
    manualMappings: nfParsed.manualMappings.map(r => ({ key: r.customTag || r.key, keywords: r.keywords.join('|') })),
  };
  state.iplens = {
    ...defaultIPLensConfigObject(),
    queryStrategy: ipParsed.queryStrategy,
    riskPolicyMode: ipParsed.riskPolicyMode,
    maxRiskScore: ipParsed.maxRiskScore,
    minRiskSources: ipParsed.minRiskSources,
    minAllowedGrade: ipParsed.minAllowedGrade,
    stage: ipParsed.stage,
    admissionMode: ipParsed.admissionMode,
    filterRisk: ipParsed.filterRisk,
    filterDead: ipParsed.filterDead,
    riskFactors: (ipParsed.riskFactors || []).join(','),
    minTrustSources: ipParsed.minTrustSources,
    geoMode: ipParsed.geoMode,
    geoMinVotes: ipParsed.geoMinVotes,
    geoNameTags: ipParsed.geoNameTags,
    channelProfile: ipParsed.channelProfile,
    enabledChannels: (ipParsed.enabledChannels || []).join(','),
    addressFamily: ipParsed.addressFamily,
    primaryFamily: ipParsed.primaryFamily === 6 ? 'IPv6' : 'IPv4',
    exemptIds: ipParsed.exemptIds.join(','),
    exemptSources: (ipParsed.exemptSources || []).join(','),
    exemptNameKeywords: (ipParsed.exemptNameKeywords || []).join('|'),
    detectChain: ipParsed.detectChain,
    deadRecheck: ipParsed.deadRecheck,
    dailyQuotaGuard: ipParsed.dailyQuotaGuard,
    eipSuccessMinutes: ipParsed.eipSuccessMinutes,
    riskTtlHours: ipParsed.riskTtlHours,
    staticTtlHours: ipParsed.staticTtlHours,
  };
}

// ==================== Visual Node IP Health Report ====================

function formatRemainingDuration(expiresAt, nowMs = Date.now()) {
  if (!expiresAt) return '';
  const diffMs = Date.parse(expiresAt) - nowMs;
  if (!Number.isFinite(diffMs)) return '';
  if (diffMs <= 0) return '已到期';
  const hours = Math.round(diffMs / 3_600_000);
  if (hours >= 24) return `剩余约 ${Math.max(1, Math.round(hours / 24))} 天`;
  if (hours >= 1) return `剩余约 ${hours} 小时`;
  return '剩余不足 1 小时';
}

function formatRemainingCache(expiresAt, nowMs = Date.now()) {
  const dur = formatRemainingDuration(expiresAt, nowMs);
  return dur ? (dur === '已到期' ? '缓存已到期' : `缓存${dur}`) : '';
}

function buildCacheSummaryText(det, qp, nowMs = Date.now()) {
  const parts = [];
  if (det?.checkedAt) parts.push(`检测于 ${det.checkedAt.slice(5, 16).replace('T', ' ')}`);
  const intel = formatRemainingDuration(qp?.intelExpiresAt, nowMs);
  const eip = formatRemainingDuration(qp?.eipExpiresAt, nowMs);
  if (intel) parts.push(`情报缓存${intel}`);
  if (eip) parts.push(`出口映射${eip}`);
  if (!intel && !eip) {
    const legacy = formatRemainingCache(det?.expiresAt, nowMs);
    if (legacy) parts.push(legacy);
  }
  return parts.join(' · ');
}

function isParsedChannelState(state) {
  return state === 'parsed' || state === 'cached_quota' || state === 'stale_quota';
}

function buildSourceBreakdownSummary(byChannel, breakdown, indicators, fallbackCount, confText) {
  const parsedChannels = Array.isArray(byChannel)
    ? byChannel.filter(row => isParsedChannelState(row?.state))
    : [];
  const totalSources = parsedChannels.length;
  const scoringCount = breakdown.length || fallbackCount || 0;
  const threatChannels = parsedChannels.filter(r => r.channel === 'virustotal_api' || r.channel === 'otx_api').length;
  const threatCount = threatChannels || (
    (Number.isInteger(indicators?.vtMalicious) ? 1 : 0) +
    (Number.isInteger(indicators?.otxPulses) ? 1 : 0)
  );
  const attrCount = Math.max(0, totalSources - scoringCount - threatCount);
  const confSuffix = confText ? ` · 置信度${confText}` : '';

  if (!totalSources && !scoringCount) return '';
  if (totalSources > scoringCount) {
    const roleParts = [];
    if (scoringCount > 0) roleParts.push(`${scoringCount} 家给分`);
    if (threatCount > 0) roleParts.push(`${threatCount} 家威胁情报`);
    if (attrCount > 0) roleParts.push(`${attrCount} 家归属与特征`);
    return `成功解析 ${totalSources} 家数据源（${roleParts.join(' · ')}）${confSuffix}`;
  }
  return `基于 ${scoringCount} 家评分来源${confSuffix}`;
}

function buildScoreRationale(breakdown, maliciousSignals, isExempt, scoreBasis = '') {
  if (isExempt || !breakdown.length) return '';
  const riskItems = breakdown.filter(item => item.level === 'Risk');
  const cautionItems = breakdown.filter(item => item.level === 'Caution');
  const cleanCount = breakdown.filter(item => item.level === 'Clean').length;
  const friendlyNames = list => list.map(item => SOURCE_FRIENDLY_NAME[item.source] || item.source).join('、');

  const parts = [];
  if (riskItems.length) {
    parts.push(`${riskItems.length} 家报风险（${friendlyNames(riskItems)}）`);
    if (cautionItems.length) parts.push(`${cautionItems.length} 家提示注意（${friendlyNames(cautionItems)}）`);
    if (cleanCount) parts.push(`${cleanCount} 家正常`);
  } else if (cautionItems.length > 0) {
    parts.push(`无高危评分，${cautionItems.length} 家提示注意（${friendlyNames(cautionItems)}）`);
  } else if (cleanCount >= 2 && !maliciousSignals.length) {
    parts.push(`全部 ${cleanCount} 家评分来源均显示干净`);
  }

  if (maliciousSignals.length) {
    const labels = maliciousSignals.map(s => SIGNAL_ZH[s.category] || s.category).slice(0, 3).join('、');
    const uniqueSrc = new Set(maliciousSignals.flatMap(s => s.sources || []));
    parts.push(`${uniqueSrc.size <= 1 ? '含单源恶意信号' : '含多源恶意信号'}（${labels}）`);
  }
  const basisNote = {
    severe_floor: '规则归因：命中高危硬信号（Tor / 攻击源），触发最低 88 分下限',
    multi_hard_floor: '规则归因：≥2 家独立恶意源共振，触发最低 88 分下限',
    single_hard_floor: cleanCount >= 3
      ? `规则归因：仅单源报风险信号、其余 ${cleanCount} 家清白，触发单源信号下限 62（存疑），如知情留用可在节点页点「豁免全局排除」`
      : '规则归因：单源硬恶意信号，触发最低 62 分下限（存疑）',
    outlier_damped: '规则归因：多源加权（已对单源异常高分阻尼）',
  }[scoreBasis];
  if (basisNote) parts.push(basisNote);
  return parts.join('；');
}

function renderQuotaFallbackNoticeHTML(quotaFallback) {
  if (!Array.isArray(quotaFallback) || !quotaFallback.length) return '';
  const hasStale = quotaFallback.some(item => item?.mode === 'stale_cache');
  const names = quotaFallback.map(item => SOURCE_FRIENDLY_NAME[item.source] || item.source).join('、');
  const times = quotaFallback
    .map(item => item?.observedAt)
    .filter(ts => typeof ts === 'string' && Number.isFinite(Date.parse(ts)))
    .sort();
  const earliest = times.length ? times[0].slice(5, 16).replace('T', ' ') : '';
  const timeNote = earliest ? `（历史采样于 ${earliest}）` : '';
  const text = hasStale
    ? `<strong>历史缓存沿用提示：</strong>${esc(names)} 当前触及额度上限，本次评分已沿用其超期缓冲内的历史缓存数据${esc(timeNote)}以保持分数稳定，并非实时新测结果；待额度重置后重新检测即可自动更新。`
    : `<strong>额度保护 · 已沿用有效缓存：</strong>${esc(names)} 当前触及额度上限，本次刷新未丢弃已有记录，继续沿用其仍在有效期内的历史缓存数据${esc(timeNote)}参与评分，待额度重置后再按需刷新。`;
  return `<div class="path ${hasStale ? 'warn-banner' : 'info-banner'} small" data-testid="node-ip-quota-fallback">${text}</div>`;
}

function renderScoreGaugeSvg(gradeKey, riskScore) {
  const meta = GRADE_META[gradeKey] || GRADE_META.unknown;
  const r = 27;
  const c = 2 * Math.PI * r;

  if (gradeKey === 'exempt') {
    return `<div class="ip-gauge grade-exempt" aria-label="免测保护">
      <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true">
        <circle cx="34" cy="34" r="${r}" fill="none" stroke="var(--line)" stroke-width="5"/>
        <circle cx="34" cy="34" r="${r}" fill="none" stroke="${meta.color}" stroke-width="5" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="0" opacity="0.35"/>
      </svg>
      <div class="ip-gauge-center"><span class="ip-gauge-emoji">🛡</span><span class="ip-gauge-sub">免测</span></div>
    </div>`;
  }

  if (!Number.isFinite(riskScore)) {
    return `<div class="ip-gauge grade-unknown" aria-label="暂无风险分">
      <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true">
        <circle cx="34" cy="34" r="${r}" fill="none" stroke="var(--line)" stroke-width="5" stroke-dasharray="4 4"/>
      </svg>
      <div class="ip-gauge-center"><span class="ip-gauge-num">—</span><span class="ip-gauge-sub">未评分</span></div>
    </div>`;
  }

  const clamped = Math.max(0, Math.min(100, Math.round(riskScore)));
  // Visual arc: show at least a crisp 6% dot for score 0 so the ring reads alive and clean
  const visualPct = Math.max(6, clamped) / 100;
  const dashOffset = c * (1 - visualPct);

  return `<div class="ip-gauge grade-${meta.cls}" aria-label="风险分 ${clamped} 分（满分 100）">
    <svg viewBox="0 0 68 68" width="68" height="68" aria-hidden="true">
      <circle cx="34" cy="34" r="${r}" fill="none" stroke="var(--line)" stroke-width="5"/>
      <circle cx="34" cy="34" r="${r}" fill="none" stroke="${meta.color}" stroke-width="5" stroke-linecap="round"
        stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${dashOffset.toFixed(1)}" transform="rotate(-90 34 34)"/>
    </svg>
    <div class="ip-gauge-center"><span class="ip-gauge-num">${clamped}</span><span class="ip-gauge-sub">/100</span></div>
  </div>`;
}

function buildRedactedNodeJson(det, attrs) {
  const cleanAttrs = { ...attrs };
  if (cleanAttrs.qualityProfile && typeof cleanAttrs.qualityProfile === 'object') {
    const { exitIp: _drop, legacyQuality: _dropLegacy, identity: _dropId, ...restQp } = cleanAttrs.qualityProfile;
    cleanAttrs.qualityProfile = restQp;
  }
  return JSON.stringify({ detection: det, attributes: cleanAttrs }, null, 2);
}

export function renderNodeQualityReportHTML(node, { closable = false, hideIp = false } = {}) {
  if (!node) return '';
  const attrs = node.attributes || {};
  const det = node.detection || {};
  const qp = attrs.qualityProfile || null;
  const isExempt = det.status === 'exempt' || attrs.grade === 'exempt';
  const gradeKey = isExempt ? 'exempt' : (attrs.grade && Object.hasOwn(GRADE_META, attrs.grade) ? attrs.grade : 'unknown');
  const meta = GRADE_META[gradeKey];

  const hasAnyInfo = isExempt || det.status === 'ok' || det.status === 'expired' || attrs.country ||
    attrs.declaredCountry || attrs.asn || attrs.isp || attrs.vendor || (attrs.routes?.length) ||
    Number.isFinite(attrs.riskScore) || Boolean(qp);

  if (det.status === 'failed') {
    const PROBE_ERROR_ZH = {
      timeout: '连接超时（服务器未在限定时间内收到响应）',
      connect: '连接被拒绝或中断（节点故障，或国内中转入口限制海外服务器连入）',
      tls: 'TLS / 协议握手失败',
      dns: '节点域名解析失败',
      http: '出口探测目标返回异常状态码',
      invalid_response: '探测返回内容无法解析为有效出口 IP',
      probe_failed: '出口探测未能建立有效链路',
    };
    const causeText = det.errorReason ? PROBE_ERROR_ZH[det.errorReason] : '';
    const detailText = node.reason === 'GLOBAL_FILTER'
      ? '从当前 Sub-Store 服务器未能通过此节点获取出口 IP，可能是节点维护/故障，也可能是国内中转或优化入口限制了海外服务器连入。此状态不会归为订阅公告强制删除，也不代表你的客户端无法直连；当前被排除是因为全局筛选开启了严格模式且该节点缺少有效评级。若确认本地可用，可点击上方「豁免全局排除」，或在「全局筛选」中勾选同时保留探测未通节点。'
      : '从当前 Sub-Store 服务器未能通过此节点获取出口 IP，可能是节点维护/故障，也可能是国内中转或优化入口限制了海外服务器连入。此状态不会归为订阅公告强制删除，也不代表你的客户端无法直连；如需主动排除，可在「全局筛选」中切换严格模式，或在筛选规则中排除「检测状态 = 失败」。';
    return `<div class="ip-report-v2" data-testid="node-ip-report">
      <div class="row between wrap">
        <strong>IP 体检报告</strong>
        <span class="badge warn">探测未通（服务器视角）</span>
      </div>
      ${causeText ? `<div class="small" style="margin-top:4px"><strong>失败归类：</strong>${esc(causeText)}</div>` : ''}
      <div class="small muted">${detailText}</div>
    </div>`;
  }

  if (!hasAnyInfo) {
    return `<div class="ip-report-v2" data-testid="node-ip-report">
      <div class="row between wrap">
        <strong>IP 体检报告</strong>
        <span class="badge">尚无检测证据</span>
      </div>
      <div class="small muted">当前节点尚未经过 IP 质量检测；开启「命名与检测 → IP 质量检测」并生成订阅后将自动展示完整体检报告。</div>
    </div>`;
  }

  const breakdown = Array.isArray(qp?.breakdown) ? qp.breakdown : [];
  const sourceCount = qp?.sourceCount ?? breakdown.length;
  const confText = qp?.confidence ? (CONFIDENCE_ZH[qp.confidence] || qp.confidence) : '';
  const cacheHint = buildCacheSummaryText(det, qp);

  // Build visual attribute chips (distinct icon + semantic tint; old Trust/Normal/HostIP/ISPIP never shown!)
  const chips = [];
  const countryCode = attrs.country || attrs.regionCode || null;
  if (countryCode) {
    const flag = regionToFlag(countryCode);
    const zh = regionToZh(countryCode);
    const locParts = [zh && zh !== '未知地区' ? zh : countryCode, formatPlaceName(qp?.city || attrs.region || '')].filter(Boolean);
    const mismatch = attrs.declaredCountry && attrs.country && attrs.declaredCountry !== attrs.country
      ? `（原名声明 ${attrs.declaredCountry}）` : '';
    chips.push({ icon: flag, text: `${locParts.join(' · ')}${mismatch}`, cls: '' });
  }
  if (attrs.ipType && attrs.ipType !== 'unknown') {
    const t = IP_TYPE_CHIPS[attrs.ipType] || IP_TYPE_CHIPS.unknown;
    chips.push({ icon: t.icon, text: t.label, cls: t.cls });
  }
  if (attrs.native === 'yes') {
    const regNote = qp?.registeredCountry ? `（注册 ${qp.registeredCountry}）` : qp?.asnCountry ? `（ASN ${qp.asnCountry}）` : '';
    chips.push({ icon: '✅', text: `原生 IP${regNote}`, cls: 'good' });
  } else if (attrs.native === 'no') {
    const regNote = qp?.registeredCountry ? `（注册 ${qp.registeredCountry}）` : qp?.asnCountry ? `（ASN ${qp.asnCountry}）` : '';
    chips.push({ icon: '📡', text: `广播 IP${regNote}`, cls: 'warn' });
  }
  if (attrs.dualIsp === 'yes') {
    chips.push({ icon: '📶', text: '双 ISP', cls: 'info' });
  }
  if (attrs.asn || attrs.isp) {
    const asnText = [attrs.asn ? `AS${attrs.asn}` : '', attrs.isp || ''].filter(Boolean).join(' · ');
    chips.push({ icon: '🌐', text: asnText, cls: '' });
  }
  if (qp?.aiSuitability && qp.aiSuitability !== 'unknown') {
    const ai = AI_SUITABILITY_LABELS[qp.aiSuitability] || AI_SUITABILITY_LABELS.unknown;
    chips.push({ icon: '🤖', text: `AI 友好度参考：${ai.label}`, cls: ai.cls });
  }
  if (qp?.privacyRelay) {
    chips.push({ icon: '🔒', text: 'iCloud 隐私中继', cls: 'info' });
  }
  if (qp?.pseudoResidential) {
    chips.push({ icon: '⚠️', text: '疑似伪家宽', cls: 'warn' });
  }
  if (attrs.routes?.length || attrs.lineType) {
    const routeText = (attrs.routes?.length ? attrs.routes : [attrs.lineType]).join(' · ');
    chips.push({ icon: '⚡', text: routeText, cls: '' });
  }

  // Exit IP bar with one-click copy, external checkers, and screenshot privacy mode
  const exitIp = qp?.exitIp || '';
  const maskedIp = exitIp.includes(':') ? '••••:••••:••••:••••' : '•••.•••.•••.•••';
  const exitIpBar = exitIp ? `
    <div class="ip-exit-bar" data-testid="node-ip-exit">
      <div class="row wrap grow">
        <span class="small muted">评分出口 · ${exitIp.includes(':') ? 'IPv6' : 'IPv4'}</span>
        <code class="ip-exit-addr">${esc(hideIp ? maskedIp : exitIp)}</code>
        ${hideIp
          ? '<span class="badge">截图隐私已隐藏</span>'
          : b('复制 IP', 'copy-exit-ip', exitIp, 'sm')}
      </div>
      ${hideIp ? '' : `<div class="ip-ext-links" aria-label="外部 IP 检测站">
        <a class="ip-ext-link" href="https://ping0.cc/ip/${encodeURIComponent(exitIp)}" target="_blank" rel="noopener noreferrer">ping0.cc ↗</a>
        <a class="ip-ext-link" href="https://ippure.com/" target="_blank" rel="noopener noreferrer">IPPure ↗</a>
        <a class="ip-ext-link" href="https://ipok.io/?ip=${encodeURIComponent(exitIp)}" target="_blank" rel="noopener noreferrer">IPOK ↗</a>
        <a class="ip-ext-link" href="https://ipx.al/${encodeURIComponent(exitIp)}" target="_blank" rel="noopener noreferrer">ipx.al ↗</a>
        <a class="ip-ext-link" href="https://scamalytics.com/ip/${encodeURIComponent(exitIp)}" target="_blank" rel="noopener noreferrer">Scamalytics ↗</a>
        <a class="ip-ext-link" href="https://ipinfo.io/${encodeURIComponent(exitIp)}" target="_blank" rel="noopener noreferrer">IPinfo ↗</a>
        <a class="ip-ext-link" href="https://www.abuseipdb.com/check/${encodeURIComponent(exitIp)}" target="_blank" rel="noopener noreferrer">AbuseIPDB ↗</a>
      </div>`}
    </div>` : '';

  // Source score horizontal bars
  const scoreBarsHtml = breakdown.length ? `
    <div class="ip-section" data-testid="node-ip-bars">
      <div class="row between wrap">
        <div class="ip-section-title">各来源风险评分</div>
        <span class="small muted">仅列出参与评分的来源，分数统一换算为 0–100</span>
      </div>
      <div class="ip-bars">
        ${breakdown.map(item => {
          const pct = Math.max(0, Math.min(100, Math.round(item.score)));
          const lvl = LEVEL_ZH[item.level] || { label: item.level, cls: '' };
          const friendly = SOURCE_FRIENDLY_NAME[item.source] || item.source;
          return `<div class="ip-bar-row">
            <span class="ip-bar-name" title="${esc(item.source)}">${esc(friendly)}</span>
            <div class="ip-bar-track" aria-hidden="true">
              <div class="ip-bar-fill level-${lvl.cls}" style="width:${Math.max(3, pct)}%"></div>
            </div>
            <span class="ip-bar-val mono">${pct}</span>
            <span class="ip-bar-lvl level-${lvl.cls}">${esc(lvl.label)}</span>
          </div>`;
        }).join('')}
      </div>
    </div>` : '';

  // Threat intelligence indicators + risk signals
  const indicators = qp?.indicators || null;
  const indicatorChips = [];
  if (indicators) {
    if (Number.isInteger(indicators.vtMalicious)) {
      indicatorChips.push({ label: `VirusTotal 报毒 ${indicators.vtMalicious}`, cls: indicators.vtMalicious >= 2 ? 'error' : indicators.vtMalicious === 1 ? 'warn' : 'good' });
    }
    if (Number.isInteger(indicators.vtSuspicious) && indicators.vtSuspicious > 0) {
      indicatorChips.push({ label: `VT 可疑 ${indicators.vtSuspicious}`, cls: 'warn' });
    }
    if (Number.isInteger(indicators.otxPulses)) {
      indicatorChips.push({ label: `OTX 威胁脉冲 ${indicators.otxPulses}`, cls: indicators.otxPulses >= 3 ? 'error' : indicators.otxPulses > 0 ? 'warn' : 'good' });
    }
    if (Number.isInteger(indicators.abuseReports)) {
      indicatorChips.push({ label: `AbuseIPDB 举报 ${indicators.abuseReports} 次`, cls: indicators.abuseReports >= 10 ? 'error' : indicators.abuseReports > 0 ? 'warn' : 'good' });
    }
  }
  const signals = Array.isArray(qp?.signals) ? qp.signals : [];
  const maliciousSignals = signals.filter(s => s.kind === 'malicious');
  const traitSignals = signals.filter(s => s.kind !== 'malicious');
  const rawFlags = Array.isArray(attrs.riskFlags) ? attrs.riskFlags : [];
  const byChannel = Array.isArray(qp?.byChannel) ? qp.byChannel : [];
  const quotaFallbackHtml = isExempt ? '' : renderQuotaFallbackNoticeHTML(qp?.quotaFallback);
  const compactJson = buildRedactedNodeJson(det, attrs);
  const sourceSummaryText = buildSourceBreakdownSummary(byChannel, breakdown, indicators, sourceCount, confText);
  const scoreRationale = buildScoreRationale(breakdown, maliciousSignals, isExempt, qp?.scoreBasis);

  return `<div class="ip-report-v2" data-testid="node-ip-report">
    <div class="ip-hero">
      ${renderScoreGaugeSvg(gradeKey, attrs.riskScore)}
      <div class="ip-hero-meta grow">
        <div class="row wrap">
          <span class="ip-grade-pill grade-${meta.cls}">${meta.dot} ${esc(meta.label)}</span>
          ${!isExempt && sourceSummaryText ? `<span class="small" data-testid="node-ip-source-summary">${esc(sourceSummaryText)}</span>` : ''}
          ${!isExempt && !sourceSummaryText ? '<span class="small muted">暂无数值评分来源</span>' : ''}
        </div>
        ${isExempt
          ? '<div class="small muted mt1">该节点已设置免测保护，跳过主动探测与外部 API 查询（免测不代表低风险）。</div>'
          : (scoreRationale
            ? `<div class="small mt1" data-testid="node-ip-rationale">${esc(scoreRationale)}</div>`
            : (!isExempt && (qp?.confidence === 'low' || sourceCount < 2)
              ? '<div class="small muted mt1">当前仅由少量免密钥源评估，配置官方 API 后可获得更完整的多源交叉评分。</div>'
              : ''))}
        ${cacheHint ? `<div class="small muted mt1">${esc(cacheHint)}</div>` : ''}
      </div>
      <div class="row wrap ip-hero-actions">
        ${exitIp ? b(hideIp ? '显示 IP' : '隐藏 IP', 'toggle-hide-ip', '', 'ghost sm', false, `aria-pressed="${hideIp ? 'true' : 'false'}"`) : ''}
        ${closable ? b('收起', 'engine-inspect-close', '', 'ghost sm') : ''}
      </div>
    </div>

    ${quotaFallbackHtml}

    ${exitIpBar}

    ${chips.length ? `<div class="ip-attr-chips" data-testid="node-ip-attrs">
      ${chips.map(ch => `<span class="ip-attr-chip ${ch.cls}">${ch.icon} ${esc(ch.text)}</span>`).join('')}
    </div>` : ''}

    ${scoreBarsHtml}

    ${indicatorChips.length ? `<div class="ip-section" data-testid="node-ip-indicators">
      <div class="ip-section-title">威胁情报指标</div>
      <div class="ip-report-sources">
        ${indicatorChips.map(c => `<span class="badge ${esc(c.cls)}">${esc(c.label)}</span>`).join('')}
      </div>
    </div>` : ''}

    ${(signals.length || rawFlags.length) ? `<div class="ip-section">
      <div class="ip-section-title">检测到的信号与特征</div>
      <div class="ip-report-sources">
        ${maliciousSignals.map(s => `<span class="badge error">⚠ ${esc(SIGNAL_ZH[s.category] || s.category)}${s.sources?.length ? ` (${esc(s.sources.join('/'))})` : ''}</span>`).join('')}
        ${traitSignals.map(s => `<span class="badge warn">${esc(SIGNAL_ZH[s.category] || s.category)}${s.sources?.length ? ` (${esc(s.sources.join('/'))})` : ''}</span>`).join('')}
        ${!signals.length ? rawFlags.map(f => `<span class="badge warn">${esc(SIGNAL_ZH[f] || f)}</span>`).join('') : ''}
      </div>
    </div>` : (!isExempt ? '<div class="small muted">未检出高危恶意信号。</div>' : '')}

    ${byChannel.length ? `<details class="engine-advanced" data-testid="node-ip-bychannel">
      <summary class="small">查看逐家数据源明细（${byChannel.length} 家）</summary>
      <div class="ip-channel-wrap mt1">
        <table class="ip-channel-table">
          <thead>
            <tr><th>数据源</th><th>状态</th><th>地区 / 注册地</th><th>网络类型</th><th>评分 / 指标</th><th>信号</th></tr>
          </thead>
          <tbody>
            ${byChannel.map(row => {
              const st = CHANNEL_STATE_ZH[row.state] || { label: row.state, cls: '' };
              const friendly = SOURCE_FRIENDLY_NAME[row.source] || row.source;
              return `<tr>
                <td><strong>${esc(friendly)}</strong> <span class="small muted">${esc(row.source)}</span></td>
                <td><span class="badge ${st.cls}">${esc(st.label)}</span></td>
                <td>${esc(row.country || '—')}${row.regCountry ? ` <span class="small muted">/ ${esc(row.regCountry)}</span>` : ''}</td>
                <td>${esc(row.type || '—')}</td>
                <td>${esc(row.score || '—')}</td>
                <td>${row.flags?.length ? row.flags.map(f => `<span class="badge">${esc(SIGNAL_ZH[f] || f)}</span>`).join(' ') : '<span class="small muted">—</span>'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </details>` : ''}

    <details class="engine-advanced">
      <summary class="small">查看原始诊断 JSON（已自动隐藏出口 IP 与密钥）</summary>
      <pre class="engine-code mt1">${esc(compactJson)}</pre>
    </details>
  </div>`;
}

// ==================== One-Page Two-Card Resource Engine ====================

function getPreviewNodes(data) {
  const realNodes = (data?.snapshot?.nodes || []).length
    ? data.snapshot.nodes
    : (data?.nodes || []).map(n => ({
      id: n.id,
      name: n.name,
      providerName: n.providerName,
      sourceId: n.sourceId || '',
      attributes: n.attributes || {},
      detection: n.detection || { status: 'unknown' },
      eligibility: n.eligibility || { accepted: true },
      dialer: n.dialer,
    }));
  if (realNodes.length > 0) return { nodes: realNodes, isDemo: false };
  return { nodes: DEMO_NODES, isDemo: true };
}

function summarizeSnapshotQuality(nodes) {
  const counts = { total: nodes.length, clean: 0, moderate: 0, elevated: 0, high_risk: 0, unknown: 0, exempt: 0 };
  let maxIntelExpires = 0;
  let maxAnyExpires = 0;
  const exemptNodes = [];
  for (const n of nodes) {
    const g = nodeGradeKey(n);
    if (g && Object.hasOwn(counts, g)) counts[g]++;
    else counts.unknown++;
    if (g === 'exempt') exemptNodes.push(n);
    const intelExp = Date.parse(n?.attributes?.qualityProfile?.intelExpiresAt || '');
    if (Number.isFinite(intelExp) && intelExp > maxIntelExpires) maxIntelExpires = intelExp;
    const exp = Date.parse(n?.detection?.expiresAt || '');
    if (Number.isFinite(exp) && exp > maxAnyExpires) maxAnyExpires = exp;
  }
  const cacheHint = maxIntelExpires
    ? `最晚到期的情报缓存${formatRemainingDuration(new Date(maxIntelExpires).toISOString())}`
    : (maxAnyExpires ? `最晚到期的${formatRemainingCache(new Date(maxAnyExpires).toISOString())}` : '');
  return {
    counts,
    exemptNodes,
    cacheHint,
  };
}

const PRIMARY_NAMING_STYLES = ['modern', 'numbered', 'rich', 'keep'];

const DEPTH_CARDS = Object.freeze([
  {
    id: 'eco',
    label: '基础（免密钥 · 5 源）',
    badge: '零配置',
    desc: '调用 5 个免费公开源（IPinfo / IPWHOIS / DB-IP / IPOK / ipx.al），无需 API 密钥即可获取地区、运营商与多源评分。',
  },
  {
    id: 'smart',
    label: '标准',
    badge: '推荐',
    desc: '12 家快速官方源 + 5 家免费源全量交叉验证，3 家慢速源（IPQS / Abstract / VT）按需复核，7/14 天缓存省额度。',
  },
  {
    id: 'full',
    label: '完整（最多 20 源）',
    badge: '全量',
    desc: '全部已启用数据源（最多 15 家官方 API + 5 家免费源）完整交叉检测并归并，缓存填满后一周内零请求秒出。',
  },
]);

export function renderEngineStudioPage(uiState, policy, data, onlineMeta = {}) {
  const cfg = readPolicyEngineConfig(policy);
  const nf = cfg.nodeform;
  const ip = cfg.iplens;
  const { nodes, isDemo } = getPreviewNodes(data);
  const usesName = rule => rule?.field === 'name' || rule?.items?.some(usesName);
  const nameGroups = Object.entries(policy?.workbench?.memberships ?? {})
    .filter(([, settings]) => usesName(settings.rule)).map(([name]) => name);
  const nameScopes = [
    usesName(policy?.workbench?.globalRule) && '全局筛选',
    nameGroups.length && (nameGroups.length === 1 ? `策略组「${nameGroups[0]}」` : `${nameGroups.length} 个策略组`),
  ].filter(Boolean);

  // Instant zero-network naming preview (defaults to retained nodes that actually passed Global Filter & Auto-Exclude)
  const evaluatedById = new Map((data?.nodes || []).filter(n => n?.id).map(n => [n.id, n]));
  const isRetainedNode = n => {
    if (n?.autoReason || n?.eligibility?.accepted === false) return false;
    const ev = n?.id ? evaluatedById.get(n.id) : null;
    if (ev) return !ev.reason && !ev.autoReason;
    return !n?.reason;
  };
  const retainedNodes = nodes.filter(isRetainedNode);
  const previewScope = uiState.nfFilter === 'all' ? 'all' : (retainedNodes.length ? 'retained' : 'all');
  const targetPreviewNodes = previewScope === 'retained' ? retainedNodes : nodes;
  const preview = previewNodeForm(
    targetPreviewNodes.map(n => (n.providerName ? { ...n, name: n.providerName } : n)),
    {
      ...nf,
      excludeKeywords: '',
      regionSource: ip.geoMode === 'correct' ? nf.regionSource : 'declared',
    }
  );
  const { records } = preview;
  const filteredRecords = records;

  const activeSep = String(nf.tagSeparator || '').trim() || ' ';
  const showSeparator = !['numbered', 'keep', 'v21'].includes(nf.preset);
  const isAdvancedPreset = !PRIMARY_NAMING_STYLES.includes(nf.preset);
  const customBlocks = nf.preset === 'custom' ? parseTemplateToBlocks(nf.template) : null;
  const customHasSource = nf.preset === 'custom' && /\{source(?:At|Sep|Badge)?\}/.test(String(nf.template || ''));
  const blockLabelMap = new Map(NODEFORM_TEMPLATE_BLOCKS.map(b => [b.id, b.label]));

  // Quality overview & global filter link summary
  const overview = summarizeSnapshotQuality(nodes);
  const globalQualityPreset = detectQualityPreset(policy?.workbench?.globalRule);
  const globalFilterSummary = globalQualityPreset === 'exclude-high-risk'
    ? '当前全局筛选：排除 🔴 高风险'
    : globalQualityPreset === 'clean-moderate'
      ? '当前全局筛选：只保留 🟢 纯净和 🔵 正常'
      : '当前全局筛选：不按 IP 质量排除';

  // API key hint based on safe server-side binding status (never shows keys or filenames)
  const apiCount = uiState.binding?.configuredApiCount ?? 0;
  const hasSecrets = Boolean(uiState.binding?.hasSecretsFile);
  const secretsBound = Boolean(uiState.binding?.secretsFileBound);
  const incompleteCount = Object.keys(uiState.binding?.incompleteApis || {}).length;
  let apiHintHtml = '';
  if (onlineMeta.online) {
    if (apiCount > 0) {
      apiHintHtml = `<div class="engine-key-hint good row between wrap" data-testid="engine-api-hint">
        <span class="grow">✓ 已配置 <strong>${apiCount}/15</strong> 个官方数据源密钥${incompleteCount ? `（另有 ${incompleteCount} 家字段不完整）` : ''}，按检测模式和缓存决定是否查询。</span>
        ${b('管理 API 密钥', 'engine-secrets-open', '', 'ghost sm', onlineMeta.busy)}
      </div>`;
    } else if (hasSecrets || secretsBound) {
      apiHintHtml = `<div class="engine-key-hint warn row between wrap" data-testid="engine-api-hint">
        <span class="grow">已绑定私有密钥文件，但尚未识别到字段完整的来源${incompleteCount ? `（${incompleteCount} 家字段不完整）` : ''}，未命中缓存的节点将回退免密钥源。</span>
        ${b('配置 API 密钥', 'engine-secrets-open', '', 'primary sm', onlineMeta.busy)}
      </div>`;
    } else {
      apiHintHtml = `<div class="engine-key-hint warn row between wrap" data-testid="engine-api-hint">
        <span class="grow">尚未配置官方 API 密钥。仍可使用公开来源和有效缓存。</span>
        ${b('配置 API 密钥', 'engine-secrets-open', '', 'primary sm', onlineMeta.busy)}
      </div>`;
    }
  } else {
    apiHintHtml = `<div class="engine-key-hint row between wrap" data-testid="engine-api-hint">
      <span class="grow">离线预览模式；连接 Sub-Store 后可一键直写私有密钥文件，也可先生成 JSON 模板备用。</span>
      ${b('配置 / 生成模板', 'engine-secrets-open', '', 'ghost sm')}
    </div>`;
  }

  // Optional one-time migration banner from legacy configFile
  const showMigration = Boolean(
    onlineMeta.online &&
    uiState.legacyConfigRecord &&
    !policy?.workbench?.engine
  );
  const migrationBanner = showMigration ? `
    <div class="path info-banner row between wrap" data-testid="engine-legacy-migration">
      <div class="grow">
        <strong>发现旧版独立引擎配置文件「${esc(uiState.legacyConfigRecord.fileName)}」</strong>
        <div class="small mt1">命名与 IP 检测设置现在已并入 ProxyFlow 方案统一管理与保存。点击右侧按钮可把旧配置导入当前方案（原文件保持不动）。</div>
      </div>
      ${b('导入旧配置到方案', 'engine-migrate-legacy', '', 'primary sm')}
    </div>` : '';

  const namingCard = `
    <section class="card engine-card" data-testid="engine-card-naming">
      <div class="card-head">
        <div class="row wrap">
          <h3>节点命名</h3>
          <span class="badge ${cfg.enableNodeForm ? 'good' : ''}">${cfg.enableNodeForm ? '已启用' : '已关闭'}</span>
        </div>
        <label class="pf-switch" aria-label="启用节点命名">
          <input type="checkbox" data-field="eng-enable-nodeform" ${cfg.enableNodeForm ? 'checked' : ''}>
          <span class="pf-switch-track"></span>
          <span class="pf-switch-text">${cfg.enableNodeForm ? '开' : '关'}</span>
        </label>
      </div>
      ${cfg.enableNodeForm ? `<div class="pad stack">
        <div class="stack-sm">
          <div class="row between wrap">
            <strong>命名风格</strong>
            ${isAdvancedPreset ? `<span class="badge info">当前使用进阶模式：${esc(nf.preset === 'custom' ? '自定义模板' : nf.preset)}（在下方更多设置中调整）</span>` : ''}
          </div>
          <div class="choice-cards cols-4" role="radiogroup" aria-label="节点命名风格">
            ${PRIMARY_NAMING_STYLES.map(id => {
              const p = NODEFORM_PRESETS[id];
              const active = nf.preset === id;
              return `<div role="radio" tabindex="0" aria-checked="${active ? 'true' : 'false'}"
                class="choice-card ${active ? 'active' : ''}" data-act="engine-nf-preset" data-id="${id}">
                <div class="row between wrap">
                  <strong class="choice-title">${esc(p.label)}</strong>
                  ${p.badge ? `<span class="badge ${id === 'modern' ? 'good' : ''}">${esc(p.badge)}</span>` : ''}
                </div>
                <code class="choice-example">${esc(p.example)}</code>
                <div class="choice-desc small muted">${esc(p.description)}</div>
              </div>`;
            }).join('')}
          </div>
        </div>

        <div class="row between wrap engine-inline-bar">
          ${showSeparator ? `<div class="row wrap">
            <span class="small"><strong>分隔符</strong></span>
            <div class="seg" role="radiogroup" aria-label="命名分隔符">
              ${NODEFORM_SEPARATORS.map(s => {
                const on = activeSep === s.value;
                return `<button type="button" role="radio" aria-checked="${on ? 'true' : 'false'}"
                  class="${on ? 'on' : ''}" data-act="engine-nf-sep" data-id="${esc(s.value)}">${esc(s.label)}</button>`;
              }).join('')}
            </div>
          </div>` : '<span></span>'}
          ${nf.preset !== 'keep' ? `<div class="stack-sm">
            <div class="row wrap">
              <label class="toggle-wrap">
                <input type="checkbox" data-field="eng-nf-gradeDot" ${nf.gradeDot ? 'checked' : ''}>
                <span class="small">名字前加评级色点 <span class="muted">（供客户端列表展示）</span></span>
              </label>
              ${nf.preset !== 'v21' ? `<label class="toggle-wrap">
                <input type="checkbox" data-field="eng-nf-showFlag" ${nf.showFlag !== false ? 'checked' : ''}>
                <span class="small">名字包含国旗 <span class="muted">（Windows 客户端若显字母可关）</span></span>
              </label>
              <label class="toggle-wrap">
                <input type="checkbox" data-field="eng-nf-showSource" ${nf.showSource ? 'checked' : ''}>
                <span class="small">显示来源机场标识 <span class="muted">（默认读 Sub-Store 订阅名，支持改简称）</span></span>
              </label>` : ''}
            </div>
            ${nf.showSource && nf.preset !== 'v21' ? (() => {
              const sourceNames = [...new Set([
                ...nodes.map(n => String(n?.sourceId || '').trim()).filter(Boolean),
                ...Object.keys(nf.sourceAliases || {}),
              ])].sort((a, b) => a.localeCompare(b, 'zh-CN'));
              return `<div class="engine-source-panel stack-sm" data-testid="engine-source-aliases-panel">
                <div class="row wrap">
                  ${customHasSource
                    ? '<span class="small muted">位置：由下方自定义积木顺序决定</span>'
                    : `<div class="row wrap">
                    <span class="small muted">位置</span>
                    <div class="seg">
                      <button type="button" class="${nf.sourcePosition === 'suffix' ? 'on' : ''}" data-act="engine-nf-src-pos" data-id="suffix">尾部</button>
                      <button type="button" class="${nf.sourcePosition === 'prefix' ? 'on' : ''}" data-act="engine-nf-src-pos" data-id="prefix">开头</button>
                    </div>
                  </div>`}
                  <div class="row wrap">
                    <span class="small muted">样式</span>
                    <div class="seg">
                      <button type="button" class="${nf.sourceStyle === 'brackets' ? 'on' : ''}" data-act="engine-nf-src-style" data-id="brackets">[简称]</button>
                      <button type="button" class="${nf.sourceStyle === 'plain' ? 'on' : ''}" data-act="engine-nf-src-style" data-id="plain">简称</button>
                      <button type="button" class="${nf.sourceStyle === 'at' ? 'on' : ''}" data-act="engine-nf-src-style" data-id="at">@简称</button>
                    </div>
                  </div>
                </div>
                ${sourceNames.length ? `<div class="stack-xs">
                  <div class="small muted">各 Sub-Store 订阅简称映射（留空直接用原订阅名；填 <code>-</code> 可单独隐藏该订阅标识）</div>
                  <div class="engine-source-alias-list">
                    ${sourceNames.map(src => `<div class="engine-source-alias-row">
                      <span class="small engine-source-orig" title="${esc(src)}">${esc(src)}</span>
                      <input type="text" data-field="eng-nf-src-alias:${esc(src)}" value="${esc(nf.sourceAliases?.[src] ?? '')}" placeholder="默认用原名（如填 DMIT；填 - 隐藏）" maxlength="48" autocomplete="off">
                    </div>`).join('')}
                  </div>
                </div>` : '<div class="small muted">载入快照后将自动列出所有 Sub-Store 订阅来源供自定义简称。</div>'}
              </div>`;
            })() : ''}
          </div>` : ''}
        </div>

        <div class="stack-sm">
          <div class="row between wrap">
            <div class="row wrap">
              <strong>实时预览</strong>
              <span class="badge ${isDemo ? 'warn' : 'good'}">${isDemo ? '示例节点' : (previewScope === 'retained' ? `当前保留 ${retainedNodes.length} 个` : `快照全部 ${nodes.length} 个`)}</span>
            </div>
            ${!isDemo && retainedNodes.length !== nodes.length && retainedNodes.length > 0 ? `<div class="row wrap">
              <div class="seg" role="group" aria-label="实时预览节点范围">
                <button type="button" class="${previewScope === 'retained' ? 'on' : ''}" data-act="engine-nf-filter" data-id="retained">仅看保留 (${retainedNodes.length})</button>
                <button type="button" class="${previewScope === 'all' ? 'on' : ''}" data-act="engine-nf-filter" data-id="all">全部快照 (${nodes.length})</button>
              </div>
            </div>` : ''}
          </div>
          ${nameScopes.length ? `<p class="small muted">${esc(nameScopes.join('和'))}按新名称匹配。改名后若有节点不再匹配，请更新关键词，或改用地区等属性筛选。</p>` : ''}
          <div class="engine-preview-wrap" data-testid="engine-naming-preview">
            <table class="engine-preview-table">
              <thead>
                <tr><th>原始名称</th><th class="engine-arrow-col"></th><th>命名效果</th></tr>
              </thead>
              <tbody>
                ${filteredRecords.slice(0, 30).map(r => `<tr>
                  <td class="small muted engine-orig-col">${renderDisplayNameHtml(r.oldName)}</td>
                  <td class="engine-arrow-col muted">→</td>
                  <td class="engine-new-col"><code>${renderDisplayNameHtml(r.newName)}</code></td>
                </tr>`).join('') || '<tr><td colspan="3" class="small muted">当前范围内无节点</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <details class="engine-advanced" ${uiState.nfAdvancedOpen ? 'open' : ''} data-eng-details="nf">
          <summary class="small"><strong>更多设置</strong>（自定义模板、关键词映射、原名保护、兼容 V2.1.6）</summary>
          <div class="engine-advanced-body">
            <div class="row wrap">
              <label class="toggle-wrap">
                <input type="checkbox" data-field="eng-nf-smartCleanTail" ${nf.smartCleanTail ? 'checked' : ''}>
                <span class="small">智能清理原名冗余词与装饰符号（默认开启）</span>
              </label>
              <label class="toggle-wrap">
                <input type="checkbox" data-field="eng-nf-keepOriginal" ${nf.keepOriginal ? 'checked' : ''}>
                <span class="small">保留精简原名（关闭则改为短 ID #XXXXXX）</span>
              </label>
            </div>
            <div class="engine-form-grid">
              <label class="field">
                <span class="small">进阶模板模式</span>
                <select data-field="eng-nf-preset">
                  <option value="modern" ${nf.preset === 'modern' ? 'selected' : ''}>简洁（默认）</option>
                  <option value="numbered" ${nf.preset === 'numbered' ? 'selected' : ''}>编号</option>
                  <option value="rich" ${nf.preset === 'rich' ? 'selected' : ''}>详细</option>
                  <option value="keep" ${nf.preset === 'keep' ? 'selected' : ''}>保持原名</option>
                  <option value="minimal" ${nf.preset === 'minimal' ? 'selected' : ''}>极简旗标（不含线路标签）</option>
                  <option value="compact" ${nf.preset === 'compact' ? 'selected' : ''}>紧凑短 ID（隐藏原名）</option>
                  <option value="v21" ${nf.preset === 'v21' ? 'selected' : ''}>兼容 V2.1.6 历史正则格式</option>
                  <option value="custom" ${nf.preset === 'custom' ? 'selected' : ''}>自定义模板</option>
                </select>
              </label>
              <label class="field">
                <span class="small">原名保护（| 分隔，命中保持原名）</span>
                <input type="text" data-field="eng-nf-protectKeywords" value="${esc(nf.protectKeywords || '')}" placeholder="例如 自建专线|家宽">
              </label>
              <label class="field">
                <span class="small">忽略自动识别词（| 分隔）</span>
                <input type="text" data-field="eng-nf-ignoreKeywords" value="${esc(nf.ignoreKeywords || '')}" placeholder="例如 香港入口|测试">
              </label>
              <label class="field">
                <span class="small">来源名称覆盖（留空读取订阅名）</span>
                <input type="text" data-field="eng-nf-source" value="${esc(nf.source || '')}" placeholder="可选">
              </label>
            </div>

            ${nf.preset === 'custom' ? `
            <div class="engine-custom-builder" data-testid="engine-custom-builder">
              <div class="row between wrap">
                <span class="small"><strong>当前命名顺序</strong> <span class="muted">（左右移动调整顺序，点 × 直接关闭）</span></span>
                ${b('恢复默认积木', 'engine-nf-block-reset', '', 'ghost sm')}
              </div>
              ${Array.isArray(customBlocks) ? `
              <div class="engine-custom-tray" data-testid="engine-custom-active-blocks">
                ${customBlocks.length ? customBlocks.map((blkId, idx) => `<span class="engine-active-chip" data-custom-block="${esc(blkId)}">
                  <span>${esc(blockLabelMap.get(blkId) || blkId)}</span>
                  <button type="button" class="engine-chip-btn" data-act="engine-nf-block-move" data-id="${idx}:-1" aria-label="向左移动 ${esc(blockLabelMap.get(blkId) || blkId)}" title="左移" ${idx === 0 ? 'disabled' : ''}>‹</button>
                  <button type="button" class="engine-chip-btn" data-act="engine-nf-block-move" data-id="${idx}:1" aria-label="向右移动 ${esc(blockLabelMap.get(blkId) || blkId)}" title="右移" ${idx === customBlocks.length - 1 ? 'disabled' : ''}>›</button>
                  <button type="button" class="engine-chip-btn del" data-act="engine-nf-block-remove" data-id="${esc(blkId)}" aria-label="关闭 ${esc(blockLabelMap.get(blkId) || blkId)}" title="关闭">×</button>
                </span>`).join('') : '<span class="small muted">尚未启用任何字段，点击下方标签添加</span>'}
              </div>
              <div class="stack-xs">
                <span class="small muted">点击开关字段（机场来源自动遵循上方 [简称] / 简称 / @简称 样式与隐藏规则）</span>
                <div class="engine-factor-pills" data-testid="engine-custom-block-pool">
                  ${NODEFORM_TEMPLATE_BLOCKS.map(blk => {
                    const active = customBlocks.includes(blk.id);
                    return `<button type="button" class="engine-pill${active ? ' is-active' : ''}" data-act="engine-nf-block-toggle" data-id="${esc(blk.id)}" aria-pressed="${active ? 'true' : 'false'}">
                      ${active ? '✓' : '＋'} ${esc(blk.label)}
                    </button>`;
                  }).join('')}
                </div>
              </div>` : `
              <div class="path info-banner small">
                当前模板包含手写固定字符，已切换为原文编辑模式；若想改用可视化标签排序，可点击右上角「恢复默认积木」。
              </div>`}
              <details class="engine-raw-tpl-details" ${customBlocks === null ? 'open' : ''}>
                <summary class="small">进阶：查看或手写原始模板语法</summary>
                <input type="text" data-field="eng-nf-template" value="${esc(nf.template || '')}" placeholder="{gradeDot}{flag} {region}{vendorSep}{tagsSep}{sourceSep}{indexSep}" aria-label="原始自定义命名模板">
              </details>
            </div>` : ''}

            <div class="stack-sm">
              <div class="small"><strong>自定义关键词映射</strong>（把机场独有词映射为标签，例如 <code>FrontOpt = 三网优|大陆优化</code>）</div>
              <div class="engine-mapping-list">
                ${(nf.manualMappings || []).map((m, idx) => `
                  <div class="row between engine-mapping-row">
                    <code>${esc(m.key)} = ${esc(m.keywords)}</code>
                    ${b('移除', 'engine-nf-del-map', String(idx), 'ghost sm')}
                  </div>`).join('') || '<div class="small muted">暂无自定义映射</div>'}
              </div>
              <div class="row engine-add-map">
                <input type="text" data-field="eng-nf-newKey" value="${esc(uiState.newMappingKey)}" placeholder="标签名（如 FrontOpt）">
                <input type="text" data-field="eng-nf-newKw" value="${esc(uiState.newMappingKeywords)}" placeholder="关键词（如 三网优|大陆优化）">
                ${b('添加', 'engine-nf-add-map', '', 'sm')}
              </div>
            </div>
          </div>
        </details>
      </div>` : `<div class="pad-sm">
        <p class="small muted" data-testid="nodeform-disabled-banner">已关闭节点命名，生成订阅时节点将保持机场原名；你的命名偏好已保留，随时可在右上角重新开启。</p>
      </div>`}
    </section>`;

  const iplensCard = `
    <section class="card engine-card" data-testid="engine-card-iplens">
      <div class="card-head">
        <div class="row wrap">
          <h3>IP 质量检测</h3>
          <span class="badge ${cfg.enableIPLens ? 'good' : ''}">${cfg.enableIPLens ? '已启用' : '已关闭'}</span>
        </div>
        <label class="pf-switch" aria-label="启用 IP 质量检测">
          <input type="checkbox" data-field="eng-enable-iplens" ${cfg.enableIPLens ? 'checked' : ''}>
          <span class="pf-switch-track"></span>
          <span class="pf-switch-text">${cfg.enableIPLens ? '开' : '关'}</span>
        </label>
      </div>
      ${cfg.enableIPLens ? `<div class="pad stack">
        <div class="engine-overview-strip" data-testid="engine-ip-overview">
          <div class="row between wrap">
            <div class="row wrap">
              <strong>${overview.counts.total} 个节点：</strong>
              <span class="ov-item">🟢 ${overview.counts.clean} 纯净</span>
              <span class="ov-item">🔵 ${overview.counts.moderate} 正常</span>
              <span class="ov-item">🟠 ${overview.counts.elevated} 存疑</span>
              <span class="ov-item">🔴 ${overview.counts.high_risk} 高风险</span>
              ${overview.counts.unknown ? `<span class="ov-item">⚪ ${overview.counts.unknown} 证据不足</span>` : ''}
              <span class="ov-item">🛡 ${overview.counts.exempt} 免测</span>
            </div>
            ${overview.cacheHint ? `<span class="small muted">${esc(overview.cacheHint)}</span>` : ''}
          </div>
        </div>

        <div class="stack-sm">
          <strong>检测深度</strong>
          <div class="choice-cards cols-3" role="radiogroup" aria-label="IP 质量检测深度">
            ${DEPTH_CARDS.map(card => {
              const active = ip.queryStrategy === card.id;
              return `<div role="radio" tabindex="0" aria-checked="${active ? 'true' : 'false'}"
                class="choice-card ${active ? 'active' : ''}" data-act="engine-ip-strategy" data-id="${card.id}">
                <div class="row between wrap">
                  <strong class="choice-title">${esc(card.label)}</strong>
                  ${card.badge ? `<span class="badge ${card.id === 'smart' ? 'good' : ''}">${esc(card.badge)}</span>` : ''}
                </div>
                <div class="choice-desc small muted">${esc(card.desc)}</div>
              </div>`;
            }).join('')}
          </div>
          ${apiHintHtml}
        </div>

        <div class="engine-shield-box" data-testid="engine-ip-exempt">
          <div class="row between wrap">
            <strong>🛡 免测保护节点（${overview.exemptNodes.length}）</strong>
            <span class="small muted">在 Sub-Store 订阅名中包含「免测」即可自动保护</span>
          </div>
          ${overview.exemptNodes.length
            ? `<div class="row wrap">${overview.exemptNodes.slice(0, 10).map(n => `<span class="badge info">🛡 ${esc(n.name)}</span>`).join('')}${overview.exemptNodes.length > 10 ? `<span class="small muted">等共 ${overview.exemptNodes.length} 个</span>` : ''}</div>`
            : '<div class="small muted">当前快照暂无免测节点。把家宽或自建订阅名称加上「免测」（如“美国家宽 免测”），即可跳过主动探测。</div>'}
          ${(() => {
            const exemptSrcList = String(ip.exemptSources || '').split(/[,，\n|]+/).map(s => s.trim()).filter(Boolean);
            return exemptSrcList.length
              ? `<div class="row wrap mt1" data-testid="exempt-sources-chips"><span class="small muted">已配置免测来源：</span>${exemptSrcList.map(src =>
                `<button type="button" class="ghost sm" data-act="quick-unexempt-source" data-id="${esc(src)}" title="点击移出免测保护">🛡 ${esc(src)} ×</button>`).join('')}</div>`
              : '';
          })()}
          ${(ip.exemptNameKeywords || ip.exemptIds) ? '<div class="small muted">已保留历史免测规则配置，保存方案不会清除。</div>' : ''}
        </div>

        <div class="engine-filter-link row between wrap">
          <div class="grow">
            <strong>节点去留规则</strong>
            <div class="small muted">IP 质量检测只负责评分和评级，不删节点；${esc(globalFilterSummary)}。</div>
          </div>
          ${b('前往全局筛选设置 →', 'node-sub-open', 'filter', 'sm')}
        </div>

        <details class="engine-advanced" ${uiState.ipAdvancedOpen ? 'open' : ''} data-eng-details="ip">
          <summary class="small"><strong>更多设置</strong>（地区纠偏、缓存时长、失效复检）</summary>
          <div class="engine-advanced-body">
            <div class="engine-form-grid">
              <label class="field">
                <span class="small">实测地区纠偏</span>
                <select data-field="eng-ip-geoMode">
                  <option value="correct" ${ip.geoMode === 'correct' ? 'selected' : ''}>多源一致时自动校正地区（推荐）</option>
                  <option value="observe" ${ip.geoMode === 'observe' ? 'selected' : ''}>仅记录参考，不改名</option>
                  <option value="off" ${ip.geoMode === 'off' ? 'selected' : ''}>关闭地区纠偏</option>
                </select>
              </label>
              <label class="field">
                <span class="small">出口 IP 缓存（小时，默认 4 小时）</span>
                <input type="number" min="0" max="24" step="1" data-field="eng-ip-eipHours" value="${esc(String(Math.round((ip.eipSuccessMinutes ?? 240) / 60)))}">
              </label>
              <label class="field">
                <span class="small">风险评分缓存（天，默认 7 天）</span>
                <input type="number" min="0" max="30" step="1" data-field="eng-ip-riskDays" value="${esc(String(Math.round((ip.riskTtlHours ?? 168) / 24)))}">
              </label>
              <label class="field">
                <span class="small">静态属性缓存（天，默认 14 天）</span>
                <input type="number" min="0" max="30" step="1" data-field="eng-ip-staticDays" value="${esc(String(Math.round((ip.staticTtlHours ?? 336) / 24)))}">
              </label>
            </div>
            <label class="toggle-wrap">
              <input type="checkbox" data-field="eng-ip-filterDead" ${ip.filterDead ? 'checked' : ''}>
              <span class="small">自动隔离二次复检确认无法连通的节点（可在节点管理「自动排除」中恢复）</span>
            </label>
          </div>
        </details>
      </div>` : `<div class="pad-sm">
        <p class="small muted" data-testid="iplens-disabled-banner">已关闭 IP 质量检测，生成订阅时不发起出口探测或外部 API 查询（0 检测流量）；你的检测配置已保留，随时可在右上角重新开启。</p>
      </div>`}
    </section>`;

  return `<div class="page">
    <div class="page-head">
      <div class="grow">
        <h2>命名与检测</h2>
        <p>设置节点标准化命名与 IP 质量检测；所有修改随底部「保存方案」统一保存与备份。</p>
      </div>
    </div>
    ${migrationBanner}
    <div class="stack">
      ${namingCard}
      ${iplensCard}
    </div>
  </div>`;
}

export function renderEngineInstallDiagnosticsHTML(uiState, active) {
  const bInfo = uiState.binding || {};
  const policyFile = active?.policyFile || 'ProxyFlow-Policy';
  return `<details class="engine-advanced" data-testid="settings-install-diag">
    <summary class="small"><strong>安装与诊断（高级）</strong> · 引擎版本 NodeForm v${NODEFORM_VERSION} / IPLens v${IPLENS_VERSION}</summary>
    <div class="engine-advanced-body">
      ${active ? `<div class="prop-grid" style="padding:0">
        <span class="prop-label">组合配置模式</span>
        <div class="prop-value">${bInfo.usesPolicyEngine
          ? `<span class="badge good">统一方案文件（${esc(policyFile)}）</span>`
          : (bInfo.configFile ? `<span class="badge warn">旧版独立文件（${esc(bInfo.configFile)}）</span>` : '<span class="badge">未绑定或使用默认</span>')}</div>
        <span class="prop-label">官方 API 密钥状态</span>
        <div class="prop-value">${bInfo.configuredApiCount > 0
          ? `<span class="badge good">已识别 ${bInfo.configuredApiCount} 个官方数据源</span>`
          : '<span class="badge">未配置（免密钥模式）</span>'}</div>
      </div>` : ''}
      <div class="small muted">
        <p><strong>ProxyFlow 联合安装（推荐）：</strong>在 Sub-Store 组合订阅中添加脚本 <code>dist/proxyflow-pipeline.js</code>，脚本参数填 <code>policyFile=${esc(policyFile)}</code>（可选加 <code>secretsFile=你的私有密钥文件名</code>），即可与工作台完全共享同一份方案文件。</p>
        <p class="mt1"><strong>独立脚本使用（无需 ProxyFlow）：</strong>单独在 Sub-Store 中安装 <code>dist/nodeform.js</code> 或 <code>dist/iplens.js</code> 即可运行；独立 <code>iplens.js</code> 保留完整四档风险拦截（<code>tag-only / balanced / strict / custom</code>）。</p>
      </div>
    </div>
  </details>`;
}

// ==================== Policy Engine Mutators ====================

export function mutateEngineDraft(policy, mutator) {
  const cfg = readPolicyEngineConfig(policy);
  mutator(cfg);
  return buildPolicyEnginePatch(cfg);
}

export function applyEngineFieldToPolicy(policy, uiState, fieldName, value, checked) {
  if (!fieldName.startsWith('eng-')) return { handled: false };

  // Transient UI-only input fields (new manual mapping draft)
  if (fieldName === 'eng-nf-newKey') { uiState.newMappingKey = value; return { handled: true, policyChanged: false }; }
  if (fieldName === 'eng-nf-newKw') { uiState.newMappingKeywords = value; return { handled: true, policyChanged: false }; }

  let title = '调整命名与检测';
  const nextEngine = mutateEngineDraft(policy, cfg => {
    if (fieldName === 'eng-enable-nodeform') {
      cfg.enableNodeForm = Boolean(checked);
      title = cfg.enableNodeForm ? '启用节点命名' : '关闭节点命名';
      return;
    }
    if (fieldName === 'eng-enable-iplens') {
      cfg.enableIPLens = Boolean(checked);
      title = cfg.enableIPLens ? '启用 IP 质量检测' : '关闭 IP 质量检测';
      return;
    }
    if (fieldName.startsWith('eng-nf-src-alias:')) {
      const srcName = fieldName.slice('eng-nf-src-alias:'.length);
      title = '设置机场来源简称';
      const nextMap = { ...(cfg.nodeform.sourceAliases || {}) };
      const cleaned = String(value ?? '').trim().slice(0, 48);
      if (cleaned) nextMap[srcName] = cleaned;
      else delete nextMap[srcName];
      cfg.nodeform.sourceAliases = nextMap;
      return;
    }
    if (fieldName.startsWith('eng-nf-')) {
      const key = fieldName.slice('eng-nf-'.length);
      title = '修改节点命名设置';
      if (['smartCleanTail', 'keepOriginal', 'gradeDot', 'showFlag', 'showSource'].includes(key)) {
        cfg.nodeform[key] = Boolean(checked);
      } else if (key === 'preset') {
        const prevPreset = cfg.nodeform.preset;
        cfg.nodeform.preset = value;
        const spec = NODEFORM_PRESETS[value];
        if (spec) cfg.nodeform.smartCleanTail = spec.defaultSmartClean;
        if (value === 'custom' && !String(cfg.nodeform.template || '').trim()) {
          const baseSpec = NODEFORM_PRESETS[prevPreset] || NODEFORM_PRESETS.modern;
          const seeded = parseTemplateToBlocks(baseSpec?.template || '') || ['gradeDot', 'flag', 'region', 'tags', 'index'];
          if (cfg.nodeform.showSource && !seeded.includes('source')) seeded.push('source');
          cfg.nodeform.template = serializeBlocksToTemplate(seeded);
        }
      } else {
        cfg.nodeform[key] = value;
      }
      return;
    }
    if (fieldName.startsWith('eng-ip-')) {
      const key = fieldName.slice('eng-ip-'.length);
      title = '修改 IP 检测设置';
      if (key === 'filterDead') {
        cfg.iplens.filterDead = Boolean(checked);
      } else if (key === 'eipHours') {
        const h = Number(value);
        if (Number.isFinite(h)) cfg.iplens.eipSuccessMinutes = Math.max(0, Math.min(1440, Math.round(h * 60)));
      } else if (key === 'riskDays') {
        const d = Number(value);
        if (Number.isFinite(d)) cfg.iplens.riskTtlHours = Math.max(0, Math.min(720, Math.round(d * 24)));
      } else if (key === 'staticDays') {
        const d = Number(value);
        if (Number.isFinite(d)) cfg.iplens.staticTtlHours = Math.max(0, Math.min(720, Math.round(d * 24)));
      } else {
        cfg.iplens[key] = value;
      }
    }
  });

  return { handled: true, policyChanged: true, nextEngine, title };
}

export function applyEngineActionToPolicy(policy, uiState, action, id) {
  switch (action) {
    case 'engine-nf-filter':
      uiState.nfFilter = id;
      return { handled: true, policyChanged: false };
    case 'engine-nf-preset': {
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.preset = id;
        const spec = NODEFORM_PRESETS[id];
        if (spec) cfg.nodeform.smartCleanTail = spec.defaultSmartClean;
      });
      return { handled: true, policyChanged: true, nextEngine, title: '切换命名风格' };
    }
    case 'engine-nf-sep': {
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.tagSeparator = id === ' ' ? '' : id;
      });
      return { handled: true, policyChanged: true, nextEngine, title: '切换命名分隔符' };
    }
    case 'engine-nf-src-pos': {
      if (!['suffix', 'prefix'].includes(id)) return { handled: true, policyChanged: false };
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.sourcePosition = id;
      });
      return { handled: true, policyChanged: true, nextEngine, title: '切换机场标识位置' };
    }
    case 'engine-nf-src-style': {
      if (!['brackets', 'plain', 'at'].includes(id)) return { handled: true, policyChanged: false };
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.sourceStyle = id;
        // Automatically upgrade legacy `{source}` in block-based custom templates to `{sourceBadge}`/`{sourceSep}`
        // so switching [简称] / 简称 / @简称 immediately takes effect without manual edits.
        if (cfg.nodeform.preset === 'custom') {
          const blocks = parseTemplateToBlocks(cfg.nodeform.template);
          if (Array.isArray(blocks) && blocks.includes('source')) {
            cfg.nodeform.template = serializeBlocksToTemplate(blocks);
          }
        }
      });
      return { handled: true, policyChanged: true, nextEngine, title: '切换机场标识样式' };
    }
    case 'engine-nf-block-toggle': {
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.preset = 'custom';
        const cur = parseTemplateToBlocks(cfg.nodeform.template) ?? ['gradeDot', 'flag', 'region', 'tags', 'index'];
        const has = cur.includes(id);
        const nextBlocks = has ? cur.filter(x => x !== id) : [...cur, id];
        if (!has) {
          if (id === 'gradeDot') cfg.nodeform.gradeDot = true;
          if (id === 'flag') cfg.nodeform.showFlag = true;
          if (id === 'source') cfg.nodeform.showSource = true;
          if (id === 'tail') cfg.nodeform.keepOriginal = true;
        }
        cfg.nodeform.template = serializeBlocksToTemplate(nextBlocks);
      });
      return { handled: true, policyChanged: true, nextEngine, title: '调整自定义命名字段' };
    }
    case 'engine-nf-block-remove': {
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.preset = 'custom';
        const cur = parseTemplateToBlocks(cfg.nodeform.template);
        if (!Array.isArray(cur)) return;
        cfg.nodeform.template = serializeBlocksToTemplate(cur.filter(x => x !== id));
      });
      return { handled: true, policyChanged: true, nextEngine, title: '移除自定义命名字段' };
    }
    case 'engine-nf-block-move': {
      const [idxStr, deltaStr] = String(id).split(':');
      const idx = Number(idxStr);
      const target = idx + Number(deltaStr);
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.preset = 'custom';
        const cur = parseTemplateToBlocks(cfg.nodeform.template);
        if (!Array.isArray(cur) || idx < 0 || target < 0 || idx >= cur.length || target >= cur.length) return;
        const reordered = [...cur];
        [reordered[idx], reordered[target]] = [reordered[target], reordered[idx]];
        cfg.nodeform.template = serializeBlocksToTemplate(reordered);
      });
      return { handled: true, policyChanged: true, nextEngine, title: '调整自定义命名字段顺序' };
    }
    case 'engine-nf-block-reset': {
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.preset = 'custom';
        const defaults = ['gradeDot', 'flag', 'region', 'vendor', 'tags', ...(cfg.nodeform.showSource ? ['source'] : []), 'index'];
        cfg.nodeform.template = serializeBlocksToTemplate(defaults);
      });
      return { handled: true, policyChanged: true, nextEngine, title: '恢复默认自定义积木' };
    }
    case 'engine-nf-add-block': {
      const nextEngine = mutateEngineDraft(policy, cfg => {
        const cur = String(cfg.nodeform.template || '').trim();
        cfg.nodeform.preset = 'custom';
        cfg.nodeform.template = cur ? `${cur} ${id}` : id;
      });
      return { handled: true, policyChanged: true, nextEngine, title: '插入自定义模板积木' };
    }
    case 'engine-nf-add-map': {
      const k = uiState.newMappingKey.trim();
      const kw = uiState.newMappingKeywords.trim();
      if (!k || !kw) return { handled: true, policyChanged: false, notice: '请同时填写标签名与关键词' };
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.manualMappings = [...(cfg.nodeform.manualMappings || []), { key: k, keywords: kw }];
      });
      uiState.newMappingKey = '';
      uiState.newMappingKeywords = '';
      return { handled: true, policyChanged: true, nextEngine, title: '添加关键词映射', notice: `已添加关键词映射：${k} = ${kw}` };
    }
    case 'engine-nf-del-map': {
      const idx = Number(id);
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.nodeform.manualMappings = (cfg.nodeform.manualMappings || []).filter((_, i) => i !== idx);
      });
      return { handled: true, policyChanged: true, nextEngine, title: '移除关键词映射' };
    }
    case 'engine-ip-strategy': {
      const spec = IPLENS_QUERY_STRATEGIES[id];
      if (!spec) return { handled: true, policyChanged: false };
      const nextEngine = mutateEngineDraft(policy, cfg => {
        cfg.iplens.queryStrategy = id;
        cfg.iplens.channelProfile = spec.defaultProfile;
        cfg.iplens.eipSuccessMinutes = spec.eipSuccessMinutes;
        cfg.iplens.riskTtlHours = spec.riskTtlHours;
        cfg.iplens.staticTtlHours = spec.staticTtlHours;
      });
      return { handled: true, policyChanged: true, nextEngine, title: '切换 IP 检测深度' };
    }
    case 'engine-migrate-legacy': {
      if (!uiState.legacyConfigRecord?.config) return { handled: true, policyChanged: false };
      const nextEngine = normalizeLegacyConfigToPolicyEngine(uiState.legacyConfigRecord.config) || {};
      return {
        handled: true,
        policyChanged: true,
        nextEngine,
        title: '从旧配置文件导入引擎设置',
        notice: `已将「${uiState.legacyConfigRecord.fileName}」的命名与 IP 检测设置导入方案，请点击底部「保存方案」生效。`,
      };
    }
    default:
      return { handled: false };
  }
}

// ==================== API Secrets Configuration Modal (Write-Only Privacy UX) ====================

const SECRET_TIER_SECTIONS = Object.freeze([
  { id: 'core', title: '核心推荐（5 家）', desc: '可按需选填，申请条件和额度以各自账户为准。', defaultOpen: true },
  { id: 'extra', title: '补充来源（7 家）', desc: '补充归属信息与网络特征。', defaultOpen: false },
  { id: 'scarce', title: '按需复核（3 家 · 慢速或月额较紧）', desc: '标准模式下仅对灰区节点按需调用，避免拖慢订阅生成与浪费额度。', defaultOpen: false },
]);

export function createApiSecretsDraft(binding = {}, active = null) {
  const prefix = String(active?.policyFile || active?.collection || 'ProxyFlow')
    .replace(/[-_.]?Policy$/i, '')
    .replace(/[^A-Za-z0-9_.-]/g, '') || 'ProxyFlow';
  const incomplete = binding?.incompleteApis || {};
  return {
    type: 'api-secrets',
    values: {},
    cleared: {},
    revealed: {},
    editing: {},
    viewing: null,
    targetFileName: `${prefix.slice(0, 55)}-Secrets`,
    extraOpen: API_PROVIDER_CATALOG.some(p => p.tier === 'extra' && incomplete[p.id]),
    scarceOpen: API_PROVIDER_CATALOG.some(p => p.tier === 'scarce' && incomplete[p.id]),
    saving: false,
    error: '',
  };
}

export function hasApiSecretsPendingChanges(draft) {
  if (!draft) return false;
  if (Object.values(draft.cleared || {}).some(Boolean)) return true;
  for (const row of Object.values(draft.values || {})) {
    if (!row || typeof row !== 'object') continue;
    for (const [k, v] of Object.entries(row)) {
      if (k === 'node' || k === 'product') continue;
      if (typeof v === 'string' && v.trim()) return true;
    }
  }
  return false;
}

export function collectApiSecretsSubmission(draft) {
  const patchProviders = {};
  const clearIds = Object.entries(draft?.cleared || {})
    .filter(([, on]) => Boolean(on))
    .map(([id]) => id);
  const clearSet = new Set(clearIds);

  for (const spec of API_PROVIDER_CATALOG) {
    if (clearSet.has(spec.id)) continue;
    const rawRow = draft?.values?.[spec.id];
    if (!rawRow || typeof rawRow !== 'object') continue;
    const filled = {};
    let hasMainSecret = false;
    for (const f of spec.fields) {
      if (f.hidden && f.defaultValue) continue;
      const v = typeof rawRow[f.key] === 'string' ? rawRow[f.key].trim() : '';
      if (v) {
        filled[f.key] = v;
        if (f.key !== 'node' && f.key !== 'product') hasMainSecret = true;
      }
    }
    if (!hasMainSecret) continue;
    for (const f of spec.fields) {
      if (f.hidden && !filled[f.key] && f.defaultValue) filled[f.key] = f.defaultValue;
    }
    patchProviders[spec.id] = filled;
  }
  return {
    patchProviders,
    clearIds,
    targetFileName: String(draft?.targetFileName || '').trim(),
  };
}

export function buildApiSecretsTemplate(draft) {
  const { patchProviders } = collectApiSecretsSubmission(draft);
  const filledIds = Object.keys(patchProviders);
  const ids = filledIds.length
    ? filledIds
    : API_PROVIDER_CATALOG.filter(p => p.tier === 'core').map(p => p.id);
  return buildSecretsTemplateJson(ids);
}

export function renderApiSecretsModal(draft, binding = {}, { online = false, busy = false } = {}) {
  const configuredSet = new Set(Array.isArray(binding?.configuredApis) ? binding.configuredApis : []);
  const incompleteMap = (binding?.incompleteApis && typeof binding.incompleteApis === 'object')
    ? binding.incompleteApis : {};
  const secretsBound = Boolean(binding?.secretsFileBound);
  const pending = hasApiSecretsPendingChanges(draft);

  const renderProviderCard = spec => {
    const isConfigured = configuredSet.has(spec.id);
    const missingFields = incompleteMap[spec.id];
    const isCleared = Boolean(draft.cleared?.[spec.id]);
    const rowVals = draft.values?.[spec.id] || {};
    const hasTyped = spec.fields.some(f => !f.hidden && f.key !== 'node' && typeof rowVals[f.key] === 'string' && rowVals[f.key].trim().length > 0);

    let statusBadge = '<span class="badge">未启用</span>';
    if (isCleared) statusBadge = '<span class="badge warn">保存后移除</span>';
    else if (hasTyped) statusBadge = '<span class="badge info">待保存</span>';
    else if (isConfigured) statusBadge = '<span class="badge good">✓ 已配置</span>';
    else if (missingFields?.length) statusBadge = `<span class="badge warn">⚠ 缺 ${esc(missingFields.join('/'))}</span>`;

    const clearBtn = (isConfigured || missingFields?.length)
      ? (isCleared
        ? b('撤销移除', 'sec-unclear', spec.id, 'ghost sm', draft.saving)
        : b('移除', 'sec-clear', spec.id, 'ghost danger sm', draft.saving))
      : '';

    const visibleFields = spec.fields.filter(f => !f.hidden);
    const viewing = draft.viewing?.id === spec.id ? draft.viewing : null;
    const editing = draft.editing[spec.id];
    const controls = online && isConfigured && !isCleared ? `
      ${b(viewing ? '隐藏' : '查看密钥', 'sec-view', spec.id, 'ghost sm', draft.saving)}
      ${b(editing ? '取消更换' : '更换密钥', 'sec-edit', spec.id, 'ghost sm', draft.saving)}` : '';
    const saved = !viewing ? '' : !viewing.fields
      ? '<div class="small muted" role="status">正在读取已保存的密钥…</div>'
      : `<div class="sec-saved stack-sm">
          <div class="small muted">已保存的凭据 · 30 秒后自动隐藏</div>
          ${visibleFields.filter(f => viewing.fields[f.key]).map(f => `<div>
            <span class="small">${esc(f.label)}</span>
            <code dir="ltr">${esc(viewing.fields[f.key])}</code>
          </div>`).join('')}
        </div>`;
    const fieldsHtml = isCleared || (isConfigured && !editing) ? '' : `<div class="sec-fields-grid ${visibleFields.length > 1 ? 'multi' : ''}">
      ${visibleFields.map(f => {
        const val = rowVals[f.key] ?? (f.options && !isConfigured ? (f.defaultValue || f.options[0]) : '');
        const fieldId = `sec-val:${spec.id}:${f.key}`;
        if (f.options) {
          return `<label class="field">
            <span class="small">${esc(f.label)}</span>
            <select data-field="${esc(fieldId)}" ${draft.saving ? 'disabled' : ''}>
              ${isConfigured ? '<option value="">保留现有节点</option>' : ''}
              ${f.options.map(opt => `<option value="${esc(opt)}" ${val === opt ? 'selected' : ''}>${esc(opt)}</option>`).join('')}
            </select>
          </label>`;
        }
        const revealKey = `${spec.id}:${f.key}`;
        const isShown = Boolean(draft.revealed?.[revealKey]);
        const placeholder = isConfigured ? '留空保留原值' : f.placeholder;
        return `<label class="field">
          <span class="small">${esc(f.label)}</span>
          <div class="sec-input-row">
            <input type="${f.secret && !isShown ? 'password' : 'text'}"
              data-field="${esc(fieldId)}"
              value="${esc(val)}"
              placeholder="${esc(placeholder)}"
              autocomplete="new-password"
              autocapitalize="off"
              spellcheck="false"
              data-lpignore="true"
              data-1p-ignore="true"
              ${draft.saving ? 'disabled' : ''}>
            ${f.secret ? `<button type="button" class="ghost sm sec-eye-btn" ${val ? '' : 'hidden'} data-act="sec-reveal" data-id="${esc(revealKey)}" title="${isShown ? '隐藏本次输入' : '显示本次输入'}">${isShown ? '隐藏' : '显示'}</button>` : ''}
          </div>
        </label>`;
      }).join('')}
    </div>`;

    return `<div class="sec-provider-card ${isConfigured && !isCleared ? 'configured' : ''} ${hasTyped ? 'pending' : ''}" data-sec-provider="${esc(spec.id)}">
      <div class="row between wrap">
        <div class="row wrap">
          <strong>${esc(spec.name)}</strong>
          ${statusBadge}
        </div>
        <div class="row wrap">
          ${controls}
          ${isConfigured && !editing ? '' : `<a class="ip-ext-link" href="${esc(spec.signupUrl)}" target="_blank" rel="noopener noreferrer">申请 ↗</a>`}
          ${clearBtn}
        </div>
      </div>
      <div class="small muted">${esc(spec.role)}</div>
      ${saved}
      ${fieldsHtml}
    </div>`;
  };

  const storageBox = online ? `<div class="sec-storage-box stack-sm">
    <div class="row between wrap">
      <strong>Sub-Store 私有存储位置</strong>
      ${secretsBound ? '<span class="badge good">✓ 已绑定私有文件</span>' : '<span class="badge info">首次保存将自动创建并绑定</span>'}
    </div>
    ${secretsBound
      ? '<div class="small muted">保存后将增量合并写入当前组合已绑定的私有 secretsFile，未填写的新框保持原密钥不变。</div>'
      : `<label class="field">
          <span class="small">新建私有密钥文件名（将自动绑定到当前组合的引擎脚本参数）</span>
          <input type="text" data-field="sec-filename" value="${esc(draft.targetFileName || '')}" placeholder="例如 ProxyFlow-Secrets" ${draft.saving ? 'disabled' : ''}>
        </label>`}
    <p class="small muted">保存时用 AES-GCM 加密，解密密钥保存在组合脚本参数中。请勿分享私有文件或组合参数。能读取两者的管理员仍可解密。查看或保存时，浏览器会临时读取并解密整个私有文件。</p>
  </div>` : `<div class="sec-storage-box stack-sm">
    <strong>离线模板生成模式</strong>
    <div class="small muted">当前未连接 Sub-Store。复制的模板只含占位符，输入仅用于选择来源。请在 Sub-Store 私有本地文件中替换占位符，再在组合脚本参数中绑定 <code>secretsFile</code> 即可。</div>
  </div>`;

  const sectionsHtml = SECRET_TIER_SECTIONS.map(sec => {
    const items = API_PROVIDER_CATALOG.filter(p => p.tier === sec.id);
    const activeInTier = items.filter(p => configuredSet.has(p.id)).length;
    if (sec.defaultOpen) {
      return `<div class="stack-sm" data-sec-tier="${sec.id}">
        <div class="row between wrap">
          <strong>${esc(sec.title)}</strong>
          <span class="small muted">已配置 ${activeInTier}/${items.length}</span>
        </div>
        <div class="small muted">${esc(sec.desc)}</div>
        <div class="sec-provider-list">${items.map(renderProviderCard).join('')}</div>
      </div>`;
    }
    const open = sec.id === 'extra' ? Boolean(draft.extraOpen) : Boolean(draft.scarceOpen);
    return `<details class="engine-advanced" data-sec-details="${sec.id}" ${open ? 'open' : ''}>
      <summary class="small"><strong>${esc(sec.title)}</strong> <span class="muted">· 已配置 ${activeInTier}/${items.length}</span></summary>
      <div class="engine-advanced-body">
        <div class="small muted">${esc(sec.desc)}</div>
        <div class="sec-provider-list">${items.map(renderProviderCard).join('')}</div>
      </div>
    </details>`;
  }).join('');

  const body = `<div class="stack sec-modal-body" data-testid="api-secrets-modal">
    <div class="path info-banner small">
      ${online ? '<strong>填全的来源可用于标准或完整检测。留空保留旧值，点「移除」停用。</strong>保存会单独生效，不发起验证请求。<strong>绝不写入配置方案、本机草稿或项目备份</strong>。查看密钥时请注意周围环境，切换标签页会自动隐藏。' : '离线时请勿输入真实密钥。'}
    </div>
    ${storageBox}
    ${draft.error ? `<div class="path error-banner" role="alert">${esc(draft.error)}</div>` : ''}
    ${sectionsHtml}
  </div>`;

  const cancel = b('关闭', 'close', '', 'ghost', draft.saving);
  const foot = online
    ? `${cancel}
       ${b(draft.saving ? '正在保存…' : '保存到 Sub-Store', 'sec-save', '', 'primary', draft.saving || busy || !pending)}`
    : `${cancel}
       ${b('复制 JSON 模板', 'sec-copy-template', '', 'primary')}`;

  return ['配置官方 IP 数据源 API 密钥', body, foot];
}
