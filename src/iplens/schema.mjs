// IPLens v2.0 Machine-Readable Configuration Schema, Quota Tiers & Strategy Presets
// Designed for general Sub-Store + ProxyFlow users: quota-aware tiered caching (4h EIP / 7d Risk / 14d Static)
// and Smart Waterfall querying that stops early once a high-confidence verdict is reached.
export const IPLENS_VERSION = '3.0.0';
export const RISK_MODEL = 'iplens.v3';

export const IPLENS_RISK_POLICY_MODES = Object.freeze({
  'tag-only': Object.freeze({
    id: 'tag-only',
    label: '分级标记（配合 ProxyFlow 推荐）',
    badge: '不误删',
    description: '不删除风险节点（仅滤二次确认断网），完整画像写入 _pw；交由 ProxyFlow 策略组按 AI / 日常 / 下载分别筛选。',
  }),
  balanced: Object.freeze({
    id: 'balanced',
    label: '均衡防护（独立脚本默认）',
    badge: '通用推荐',
    description: '只拦截高风险 IP。发现 Tor、攻击源，或至少两组核心证据提示风险时拦截。',
  }),
  strict: Object.freeze({
    id: 'strict',
    label: '严格洁癖',
    badge: '一票否决',
    description: '任一有效来源命中已选高风险因子或高分阈值即全局拦截，适合极高洁净度要求。',
  }),
  custom: Object.freeze({
    id: 'custom',
    label: '自定义规则',
    badge: '完全可控',
    description: '自由组合风险分上限、禁止的风险类型（Tor/邮件滥用/Bot/代理等）、最少触发来源数与最低质量评级。',
  }),
});

// Per-channel data volatility tier, waterfall stage, and conservative free-tier daily soft caps.
// tier: 'static' (14d default TTL) | 'risk' (7d default TTL) | 'scarce' (7d default TTL + Stage 2 waterfall escalation)
export const CHANNEL_QUOTA_PROFILES = Object.freeze({
  maxmind_api:     { tier: 'static', stage: 1, dailySoftCap: 800,  label: 'MaxMind GeoLite2' },
  ipinfo_api:      { tier: 'static', stage: 1, dailySoftCap: 1200, label: 'IPinfo Lite API' },
  ipwhois_web:     { tier: 'static', stage: 1, dailySoftCap: 200,  label: 'IPWHOIS Web (免密钥)' },
  ip2location_api: { tier: 'static', stage: 1, dailySoftCap: 800,  label: 'IP2Location API' },

  // Mixed / Risk channels (TTL bound to volatile risk window, 7d default)
  ipinfo_web:      { tier: 'risk',   stage: 1, dailySoftCap: 200,  label: 'IPinfo Web (免密钥·含隐私标记)' },
  iplocate_api:    { tier: 'risk',   stage: 1, dailySoftCap: 800,  label: 'IPLocate API (含风险与原生属性)' },

  scamalytics_api: { tier: 'risk',   stage: 1, dailySoftCap: 150,  label: 'Scamalytics API' },
  ipapi_api:       { tier: 'risk',   stage: 1, dailySoftCap: 800,  label: 'ipapi.is API' },
  proxycheck_api:  { tier: 'risk',   stage: 1, dailySoftCap: 800,  label: 'ProxyCheck API' },
  ipdata_api:      { tier: 'risk',   stage: 1, dailySoftCap: 1200, label: 'IPData API' },
  iphub_api:       { tier: 'risk',   stage: 1, dailySoftCap: 800,  label: 'IPHub API' },
  vpnapi_api:      { tier: 'risk',   stage: 1, dailySoftCap: 800,  label: 'VPNAPI' },
  abuseipdb_api:   { tier: 'risk',   stage: 1, dailySoftCap: 800,  label: 'AbuseIPDB API (日重置·社区举报)' },
  otx_api:         { tier: 'risk',   stage: 1, dailySoftCap: 800,  label: 'AlienVault OTX (威胁脉冲)' },
  dbip_web:        { tier: 'risk',   stage: 1, dailySoftCap: 120,  label: 'DB-IP Self (免密钥)' },
  ipok_web:        { tier: 'risk',   stage: 1, dailySoftCap: 300,  minIntervalMs: 600, label: 'IPOK Web (免密钥·多源风险分)' },
  ipxal_web:       { tier: 'risk',   stage: 1, dailySoftCap: 300,  minIntervalMs: 800, label: 'ipx.al Web (免密钥·健康分/原生/蜜罐)' },

  // Slow / tight-monthly-quota channels: only escalated in Stage 2 under `smart` waterfall (already-cached entries still merge for free)!
  ipqs_api:        { tier: 'scarce', stage: 2, dailySoftCap: 30,   label: 'IPQualityScore (月额紧·按需升级)' },
  abstract_api:    { tier: 'scarce', stage: 2, dailySoftCap: 25,   minIntervalMs: 1500,  label: 'Abstract API (1 req/s·按需升级)' },
  virustotal_api:  { tier: 'scarce', stage: 2, dailySoftCap: 80,   minIntervalMs: 15500, label: 'VirusTotal (4 req/min·按需升级)' },
  ipregistry_web:  { tier: 'static', stage: 0, dailySoftCap: 0,    label: 'Ipregistry Web (仅人工只读)' },
});

export const IPLENS_QUERY_STRATEGIES = Object.freeze({
  smart: Object.freeze({
    id: 'smart',
    label: '全维度智能瀑布流（默认）',
    badge: '推荐',
    description: '出口缓存 4 小时，风险数据 7 天，静态数据 14 天。优先复用缓存，仅在一组核心证据提示风险时补查 IPQS。',
    defaultProfile: 'auto',
    eipSuccessMinutes: 240,
    riskTtlHours: 168,
    staticTtlHours: 336,
  }),
  eco: Object.freeze({
    id: 'eco',
    label: '零密钥省流模式',
    badge: '免 API Key',
    description: '开箱即用，仅调用已验证的 5 个免费免密钥 Web 渠道（IPinfo / IPWHOIS / DB-IP / IPOK / ipx.al），配合 6 小时出口缓存与 7–14 天情报缓存，零费用、低请求。',
    defaultProfile: 'web3',
    eipSuccessMinutes: 360,
    riskTtlHours: 168,
    staticTtlHours: 336,
  }),
  full: Object.freeze({
    id: 'full',
    label: '全渠道无省略审计（最多 20 源）',
    badge: '完整证据',
    description: '对每个唯一出口 IP 调用全部已启用渠道（最多 15 家官方 API + 5 家免费源，含 IPQS/Abstract/VT 不早停）；VirusTotal 限速 15.5 秒/次，大批量补查会超过 Cloudflare 100 秒网关限制，后台会继续写入缓存并在一周内秒出；日常推荐智能瀑布流。',
    defaultProfile: 'auto',
    eipSuccessMinutes: 120,
    riskTtlHours: 168,
    staticTtlHours: 336,
  }),
});

export const IPLENS_RISK_FACTOR_CATALOG = Object.freeze([
  { id: 'tor', label: 'Tor 洋葱出口', group: 'malicious', defaultEnabled: true, description: '任一有效来源报告 Tor / Tor Exit 节点' },
  { id: 'abuse', label: '滥用 / 黑名单', group: 'malicious', defaultEnabled: true, description: '已知滥用者、外部黑名单或高危举报' },
  { id: 'spam', label: '邮件 / 垃圾滥用', group: 'malicious', defaultEnabled: true, description: '垃圾邮件源、Spambot 或 Spamhaus DROP 黑名单' },
  { id: 'bot', label: '僵尸网络 / 恶意 Bot', group: 'malicious', defaultEnabled: true, description: 'Botnet、恶意自动化机器人或被入侵主机' },
  { id: 'attacker', label: '攻击源', group: 'malicious', defaultEnabled: true, description: '已知网络攻击者' },
  { id: 'threat', label: '综合威胁', group: 'malicious', defaultEnabled: true, description: '综合 Threat 威胁标志或 VirusTotal 多引擎报毒' },
  { id: 'proxy', label: '公开代理', group: 'trait', defaultEnabled: false, description: '中性特征：普通代理出口常被标记为 Proxy' },
  { id: 'vpn', label: 'VPN 标记', group: 'trait', defaultEnabled: false, description: '中性特征：商业机房出口常被标记为 VPN' },
  { id: 'residential_proxy', label: '住宅代理池', group: 'trait', defaultEnabled: false, description: '被识别为共享住宅代理池的出口' },
  { id: 'hosting', label: '机房 / IDC', group: 'trait', defaultEnabled: false, description: '仅在要求严格排除机房 IP 时勾选' },
  { id: 'crawler', label: '爬虫 / 扫描器', group: 'trait', defaultEnabled: false, description: '爬虫或自动化抓取标识' },
]);

export const IPLENS_CHANNEL_PROFILES = Object.freeze({
  auto: {
    id: 'auto',
    label: '自动（已配置 API + 已验证免费 Web）',
    description: '优先使用已配置密钥的官方 API，辅以已验证免费 Web 渠道（IPinfo / IPWHOIS / DB-IP Self / IPOK / ipx.al）',
  },
  api15: {
    id: 'api15',
    label: '仅官方 API（最多 15 渠道）',
    description: '只调用已配置凭据的官方注册 API，不访问免费 Web 渠道',
  },
  web3: {
    id: 'web3',
    label: '仅免密钥免费源（5 渠道）',
    description: '无需 API Key，使用 5 个已验证免费渠道（IPinfo / IPWHOIS / DB-IP Self / IPOK / ipx.al；Ipregistry 保持人工只读）',
  },
  custom: {
    id: 'custom',
    label: '自定义渠道列表',
    description: '按 enabledChannels 精确指定启用的数据源',
  },
});

export const IPLENS_CONFIG_SCHEMA = Object.freeze([
  {
    key: 'queryStrategy',
    label: '检测与省额策略',
    category: 'basic',
    type: 'enum',
    options: [
      { value: 'smart', label: '省额智能瀑布流（默认：7/14 天缓存 + 提前停止）' },
      { value: 'eco', label: '零密钥省流模式（仅 Web3）' },
      { value: 'full', label: '全渠道深度审计（全量查询）' },
    ],
    default: 'smart',
    legacyAliases: ['检测策略', '查询模式'],
    description: '智能模式先用高额度基础渠道裁决，仅在结果不明确时才升级调用月额紧张的 API。',
  },
  {
    key: 'riskPolicyMode',
    label: '风险处置档位',
    category: 'basic',
    type: 'enum',
    options: [
      { value: 'balanced', label: '均衡防护（默认：防单源误杀）' },
      { value: 'tag-only', label: '分级标记（不删节点，配合 ProxyFlow）' },
      { value: 'strict', label: '严格洁癖（任一源一票否决）' },
      { value: 'custom', label: '自定义规则（分数上限 + 风险项 + 来源数）' },
    ],
    default: 'balanced',
    legacyAliases: ['风险策略', '风控模式'],
    description: '支持 3 套一键默认档位及第 4 档完全自定义规则。',
  },
  {
    key: 'maxRiskScore',
    label: '自定义允许最高风险分 (0-100)',
    category: 'basic',
    type: 'number',
    min: 0,
    max: 100,
    default: 79,
    legacyAliases: ['最高风险分', '风险分上限'],
    description: '仅 custom 档位生效：综合风险分超过此值时拦截。',
  },
  {
    key: 'minRiskSources',
    label: '自定义最少风险来源数 (1-5)',
    category: 'basic',
    type: 'number',
    min: 1,
    max: 5,
    default: 1,
    legacyAliases: ['最少风险来源'],
    description: '仅 custom 档位生效：1=任一来源命中即拦截，2=至少两家独立来源同时报风险才拦截。',
  },
  {
    key: 'minAllowedGrade',
    label: '自定义最低允许质量评级',
    category: 'basic',
    type: 'enum',
    options: [
      { value: 'any', label: '不按评级额外拦截' },
      { value: 'elevated', label: '至少 Elevated（拦截 HighRisk）' },
      { value: 'moderate', label: '至少 Moderate（只留 Clean + Moderate）' },
      { value: 'clean', label: '仅保留 Clean（极高洁净度）' },
    ],
    default: 'any',
    legacyAliases: ['最低质量评级'],
    description: '仅 custom 档位生效：按综合评级筛除低于门槛的节点。',
  },
  {
    key: 'filterRisk',
    label: '拦截高风险节点',
    category: 'basic',
    type: 'boolean',
    default: true,
    legacyAliases: ['过滤Risk'],
    description: '关闭或选择 tag-only 时只标记不移除节点。',
  },
  {
    key: 'riskFactors',
    label: '禁止的风险因子',
    category: 'basic',
    type: 'string',
    default: 'tor,abuse,spam,bot,attacker,threat',
    legacyAliases: ['风险因子'],
    description: '逗号分隔：勾选不想保留的风险类型（支持 tor,abuse,spam,bot,attacker,threat,proxy,vpn,residential_proxy,hosting,crawler）。',
  },
  {
    key: 'exemptSources',
    label: '免测保护来源',
    category: 'protection',
    type: 'string',
    default: '',
    legacyAliases: ['免测来源', '保护来源'],
    description: '逗号分隔的订阅来源名（如 HomeRes,Mine）。最高优先级，先于缓存与任何探测跳过。',
  },
  {
    key: 'exemptIds',
    label: '免测保护节点 ID',
    category: 'protection',
    type: 'string',
    default: '',
    legacyAliases: ['免测ID', '保护ID'],
    advanced: true,
    description: '逗号分隔的 native-sha256-v1 稳定节点 ID（n1-...）。',
  },
  {
    key: 'exemptNameKeywords',
    label: '免测名称关键词',
    category: 'protection',
    type: 'string',
    default: '',
    legacyAliases: ['免测关键词'],
    description: '逗号或 | 分隔：辅助保护含指定关键词的家宽或私有节点。',
  },
  {
    key: 'detectChain',
    label: '检测链式节点',
    category: 'protection',
    type: 'boolean',
    default: false,
    legacyAliases: ['检测Chain'],
    advanced: true,
    description: '默认旁路链式节点，避免误触受保护落地或前置。',
  },
  {
    key: 'admissionMode',
    label: '风险节点处置方式',
    category: 'advanced',
    type: 'enum',
    options: [
      { value: 'drop', label: '直接移除（Sub-Store 独立模式默认）' },
      { value: 'mark', label: '保留并标记 _pw.accepted=false（供 ProxyFlow 诊断）' },
    ],
    default: 'drop',
    legacyAliases: ['准入处置'],
    advanced: true,
    description: '两种方式均保证被拒绝节点无法被下游编排复活。',
  },
  {
    key: 'stage',
    label: '执行阶段',
    category: 'advanced',
    type: 'enum',
    options: [
      { value: 'Full', label: '完整流程 (EIP + 数据源 + 裁决)' },
      { value: 'EIP', label: '仅出口 IP 探测' },
      { value: 'Provider', label: '仅复用缓存 EIP 查询数据源' },
      { value: 'Reevaluate', label: '纯缓存重评（零网络请求）' },
    ],
    default: 'Full',
    legacyAliases: ['阶段'],
    advanced: true,
    description: '调整风险规则时可用 Reevaluate 零请求重算。',
  },
  {
    key: 'channelProfile',
    label: '数据源集合',
    category: 'advanced',
    type: 'enum',
    options: [
      { value: 'auto', label: '自动（已配置 API + Web3）' },
      { value: 'api15', label: '仅已配置官方 API' },
      { value: 'web3', label: '仅免密钥 Web3' },
      { value: 'custom', label: '自定义渠道列表' },
    ],
    default: 'auto',
    legacyAliases: ['渠道模式'],
    advanced: true,
    description: 'Ipregistry Web 遵循服务条款保持 MANUAL_ONLY。',
  },
  {
    key: 'enabledChannels',
    label: '自定义启用渠道',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['启用渠道'],
    advanced: true,
    description: '仅 channelProfile=custom 时生效。',
  },
  {
    key: 'minTrustSources',
    label: '判为纯净所需的核心证据组数',
    category: 'advanced',
    type: 'number',
    min: 2,
    max: 10,
    default: 2,
    legacyAliases: ['信任最少来源'],
    advanced: true,
    description: '同组只计一次。无风险或注意提示且达到此组数才判为纯净。最多有 3 组支持纯净评级，设为 4 或更高将无法评为纯净。',
  },
  {
    key: 'geoMode',
    label: 'GeoIP 国家复核',
    category: 'advanced',
    type: 'enum',
    options: [
      { value: 'correct', label: '校正（多源严格多数一致时更新地区）' },
      { value: 'observe', label: '仅观察（记录建议不改名）' },
      { value: 'off', label: '关闭' },
    ],
    default: 'correct',
    legacyAliases: ['地理模式'],
    advanced: true,
    description: '原始名称只做比对，不计入公开 GeoIP 投票。',
  },
  {
    key: 'geoMinVotes',
    label: 'GeoIP 最少同意票数',
    category: 'advanced',
    type: 'number',
    min: 2,
    max: 7,
    default: 2,
    legacyAliases: ['地理最少同意'],
    advanced: true,
    description: '默认 2，且须严格超过有效公开票数半数。',
  },
  {
    key: 'geoNameTags',
    label: '追加 Geo 诊断标签',
    category: 'advanced',
    type: 'boolean',
    default: false,
    legacyAliases: ['地理标签'],
    advanced: true,
    description: '开启后在名称追加 Geo-US-3of4 诊断标记。',
  },
  {
    key: 'filterDead',
    label: '过滤二次确认失效节点',
    category: 'advanced',
    type: 'boolean',
    default: true,
    legacyAliases: ['过滤失效'],
    advanced: true,
    description: '仅过滤经 Fresh META + Control 节点二次复检的 DeadConfirmed。',
  },
  {
    key: 'deadRecheck',
    label: '失效二次复检',
    category: 'advanced',
    type: 'boolean',
    default: true,
    legacyAliases: ['失效复检'],
    advanced: true,
    description: '关闭时不直接判 DeadConfirmed。',
  },
  {
    key: 'eipSuccessMinutes',
    label: '出口 IP 缓存（分钟）',
    category: 'cache',
    type: 'number',
    min: 0,
    max: 1440,
    default: 240,
    legacyAliases: ['出口缓存分钟'],
    advanced: true,
    description: '默认 240 分钟（4 小时），避免频繁触发 HTTP-META 探测。',
  },
  {
    key: 'eipFailMinutes',
    label: '出口失败负缓存（分钟）',
    category: 'cache',
    type: 'number',
    min: 0,
    max: 120,
    default: 30,
    legacyAliases: ['出口失败缓存分钟'],
    advanced: true,
    description: '出口探测失败后的短期负缓存窗口（默认 30 分钟；单节点重测随时可绕过）。',
  },
  {
    key: 'riskTtlHours',
    label: '风险与信誉缓存（小时）',
    category: 'cache',
    type: 'number',
    min: 0,
    max: 720,
    default: 168,
    legacyAliases: ['成功缓存小时', 'providerSuccessHours'],
    advanced: true,
    description: '默认 168 小时（7 天），大幅节省第三方风险 API 月额度。',
  },
  {
    key: 'staticTtlHours',
    label: '静态属性缓存（小时，ASN/Geo/类型）',
    category: 'cache',
    type: 'number',
    min: 0,
    max: 720,
    default: 336,
    legacyAliases: ['静态缓存小时'],
    advanced: true,
    description: '默认 336 小时（14 天），ASN、机房归属与国家级 GeoIP 长期稳定。',
  },
  {
    key: 'providerFailHours',
    label: '数据源失败负缓存（小时）',
    category: 'cache',
    type: 'number',
    min: 0,
    max: 48,
    default: 4,
    legacyAliases: ['失败缓存小时'],
    advanced: true,
    description: '接口超时或限流后的负缓存时长。',
  },
  {
    key: 'dailyQuotaGuard',
    label: '启用单渠道每日额度软保护',
    category: 'cache',
    type: 'boolean',
    default: true,
    legacyAliases: ['每日额度保护'],
    advanced: true,
    description: '达到各免费渠道保守日上限时自动暂停该渠道直至次日，防止意外耗尽月额度。',
  },
  {
    key: 'scope',
    label: '缓存命名空间',
    category: 'cache',
    type: 'string',
    default: 'default',
    legacyAliases: ['缓存作用域'],
    advanced: true,
    description: '同实例多组合共用 scope 可跨组合共享出口 IP 情报缓存。',
  },
  {
    key: 'forceRefresh',
    label: '强制刷新缓存',
    category: 'cache',
    type: 'boolean',
    default: false,
    legacyAliases: ['强制刷新'],
    advanced: true,
    description: '忽略现有缓存重新检测（免测保护节点仍严格跳过）。',
  },
  {
    key: 'addressFamily',
    label: '出口探测方式',
    category: 'network',
    type: 'enum',
    options: [
      { value: 'Auto', label: 'IPv4 优先，失败再测 IPv6（推荐）' },
      { value: 'Dual', label: '双栈同时探测' },
      { value: 'IPv4', label: '仅 IPv4' },
      { value: 'IPv6', label: '仅 IPv6' },
    ],
    default: 'Auto',
    legacyAliases: ['地址族'],
    advanced: true,
    description: '自动模式仅在无法取得 IPv4 出口时探测 IPv6。评分缺失或风险高不会触发切换。',
  },
  {
    key: 'primaryFamily',
    label: '主评分地址族',
    category: 'network',
    type: 'enum',
    options: [
      { value: 'IPv4', label: 'IPv4 优先' },
      { value: 'IPv6', label: 'IPv6 优先' },
    ],
    default: 'IPv4',
    legacyAliases: ['主地址族'],
    advanced: true,
    description: '双栈均成功时优先用于情报查询的地址族。',
  },
  {
    key: 'allowDirectFallback',
    label: '显式 IP 接口允许直连回退',
    category: 'network',
    type: 'boolean',
    default: true,
    legacyAliases: ['Provider直连回退'],
    advanced: true,
    description: '仅限显式传目标 IP 的接口；DB-IP /self 严禁直连回退。',
  },
  {
    key: 'writeNameTags',
    label: '独立运行时写入名称标签',
    category: 'display',
    type: 'boolean',
    default: true,
    legacyAliases: ['写入名称标签'],
    advanced: true,
    description: '联合管线模式下由 NodeForm 统一在终态渲染名称，不重复改名。',
  },
  {
    key: 'diagnostic',
    label: '诊断模式',
    category: 'display',
    type: 'boolean',
    default: false,
    legacyAliases: ['诊断'],
    advanced: true,
    description: '输出详细诊断信息，未显式设置过滤时默认不移除节点。',
  },
  {
    key: 'exitConcurrency',
    label: '出口探测并发',
    category: 'network',
    type: 'number',
    min: 1,
    max: 12,
    default: 4,
    legacyAliases: ['出口并发'],
    advanced: true,
    description: '同时探测的路由数。IPv4、IPv6 和复查共用请求上限，最多同时发出并发路由数的 3 倍请求。',
  },
  {
    key: 'dataConcurrency',
    label: '数据源查询并发',
    category: 'network',
    type: 'number',
    min: 1,
    max: 6,
    default: 2,
    legacyAliases: ['数据并发'],
    advanced: true,
    description: '数据源查询并发上限。DB-IP 路径查询先完成一条，再按此上限并行，最多两条。',
  },
  {
    key: 'maxRequestsPerIp',
    label: '单 IP 最大请求预算',
    category: 'network',
    type: 'number',
    min: 1,
    max: 25,
    default: 18,
    legacyAliases: ['单IP请求上限'],
    advanced: true,
    description: '单次运行中每个唯一出口 IP 的最大外部请求数上限。',
  },
  {
    key: 'logEnabled',
    label: '运行日志',
    category: 'display',
    type: 'boolean',
    default: true,
    legacyAliases: ['日志'],
    advanced: true,
    description: '输出运行统计与缓存命中摘要。',
  },
  {
    key: 'logDetails',
    label: '详细诊断日志',
    category: 'display',
    type: 'boolean',
    default: false,
    legacyAliases: ['日志详情'],
    advanced: true,
    description: '输出逐节点失败统计（始终脱敏凭据）。',
  },
]);

function readRawArg(args, descriptor) {
  if (Object.prototype.hasOwnProperty.call(args, descriptor.key) && args[descriptor.key] !== undefined) {
    return args[descriptor.key];
  }
  for (const alias of descriptor.legacyAliases || []) {
    if (Object.prototype.hasOwnProperty.call(args, alias) && args[alias] !== undefined) {
      return args[alias];
    }
  }
  return undefined;
}

function isTruthy(value) {
  if (value === true || value === 1) return true;
  return ['1', 'true', 'yes', 'on', '是'].includes(String(value ?? '').trim().toLowerCase());
}

function clampNum(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function splitList(value, sep = /[,，]/) {
  if (Array.isArray(value)) return value.map(v => String(v ?? '').trim()).filter(Boolean);
  if (value == null || value === '') return [];
  return String(value).split(sep).map(v => v.trim()).filter(Boolean);
}

function parseStage(val) {
  const s = String(val ?? 'Full').trim().toLowerCase();
  if (['eip', '出口', '出口ip', 'ip'].includes(s)) return 'EIP';
  if (['provider', 'providers', '数据', '数据库'].includes(s)) return 'Provider';
  if (['reevaluate', 're-evaluate', 'simulate', '重评', '纯重评'].includes(s)) return 'Reevaluate';
  return 'Full';
}

export function parseGeoMode(val) {
  const s = String(val ?? 'correct').trim().toLowerCase();
  if (['关闭', 'off', '0', 'false', 'disable'].includes(s)) return 'off';
  if (['观察', '观测', 'observe', 'dry-run', 'dryrun', 'check'].includes(s)) return 'observe';
  return 'correct';
}

function parseAddressFamily(val) {
  const s = String(val ?? 'Auto').trim().toLowerCase();
  if (['', 'auto', '自动'].includes(s)) return { want4: true, want6: true, label: 'Auto' };
  if (['4', 'v4', 'ipv4', '仅ipv4', '只ipv4'].includes(s)) return { want4: true, want6: false, label: 'IPv4' };
  if (['6', 'v6', 'ipv6', '仅ipv6', '只ipv6'].includes(s)) return { want4: false, want6: true, label: 'IPv6' };
  return { want4: true, want6: true, label: 'Dual' };
}

export function defaultIPLensConfigObject() {
  return Object.fromEntries(IPLENS_CONFIG_SCHEMA.map(d => [d.key, d.default]));
}

export function combinedRiskDefaults(args) {
  const out = { ...args };
  if (!['riskPolicyMode', '风险策略', '风控模式', 'filterRisk', '过滤Risk'].some(key => out[key] != null)) {
    out.riskPolicyMode = 'tag-only';
  }
  if (!['filterDead', '过滤失联', '过滤死链'].some(key => out[key] != null)) {
    out.filterDead = false;
  }
  if (!['deadRecheck', '失效复查', '死链复查'].some(key => out[key] != null)) {
    out.deadRecheck = false;
  }
  return out;
}

const byKey = Object.fromEntries(IPLENS_CONFIG_SCHEMA.map(d => [d.key, d]));

export function quotaSettings(args = {}) {
  const rawScope = String(readRawArg(args, byKey.scope) ?? 'default').trim();
  const scope = /^[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/.test(rawScope) ? rawScope : 'default';
  const dailyQuotaGuardRaw = readRawArg(args, byKey.dailyQuotaGuard);
  return { scope, dailyQuotaGuard: dailyQuotaGuardRaw !== undefined ? isTruthy(dailyQuotaGuardRaw) : true };
}

export function parseIPLensConfig(rawArgs = {}) {
  const args = (rawArgs && typeof rawArgs === 'object') ? rawArgs : {};

  const strategyRaw = String(readRawArg(args, byKey.queryStrategy) ?? 'smart').trim().toLowerCase();
  const queryStrategy = ['smart', 'eco', 'full'].includes(strategyRaw) ? strategyRaw : 'smart';
  const strategySpec = IPLENS_QUERY_STRATEGIES[queryStrategy];

  const diagnosticRaw = readRawArg(args, byKey.diagnostic);
  const diagnostic = diagnosticRaw !== undefined ? isTruthy(diagnosticRaw) : false;

  const riskPolicyRaw = readRawArg(args, byKey.riskPolicyMode);
  const riskPolicyStr = String(riskPolicyRaw ?? '').trim().toLowerCase();
  const hasExplicitFilterRisk = readRawArg(args, byKey.filterRisk) !== undefined && String(readRawArg(args, byKey.filterRisk)).trim() !== '';
  let riskPolicyMode = ['tag-only', 'balanced', 'strict', 'custom'].includes(riskPolicyStr) ? riskPolicyStr : '';
  if (!riskPolicyMode) {
    // Preserve backward compatibility when legacy callers only pass `filterRisk=0` or `diagnostic=1`
    if (diagnostic && !hasExplicitFilterRisk) riskPolicyMode = 'tag-only';
    else if (hasExplicitFilterRisk && !isTruthy(readRawArg(args, byKey.filterRisk))) riskPolicyMode = 'tag-only';
    else riskPolicyMode = 'balanced';
  }

  const filterRiskRaw = readRawArg(args, byKey.filterRisk);
  const filterRisk = riskPolicyMode === 'tag-only'
    ? false
    : (filterRiskRaw !== undefined && String(filterRiskRaw).trim() !== '' ? isTruthy(filterRiskRaw) : !diagnostic);

  const maxRiskScore = Math.round(clampNum(readRawArg(args, byKey.maxRiskScore), 79, 0, 100));
  const minRiskSources = Math.round(clampNum(
    readRawArg(args, byKey.minRiskSources),
    riskPolicyMode === 'balanced' ? 2 : 1,
    1,
    5
  ));
  const minGradeRaw = String(readRawArg(args, byKey.minAllowedGrade) ?? 'any').trim().toLowerCase();
  const minAllowedGrade = ['any', 'elevated', 'moderate', 'clean'].includes(minGradeRaw) ? minGradeRaw : 'any';

  const filterDeadRaw = readRawArg(args, byKey.filterDead);
  const filterDead = filterDeadRaw !== undefined && String(filterDeadRaw).trim() !== ''
    ? isTruthy(filterDeadRaw)
    : !diagnostic;

  const deadRecheckRaw = readRawArg(args, byKey.deadRecheck);
  const deadRecheck = deadRecheckRaw !== undefined ? isTruthy(deadRecheckRaw) : true;

  const admissionRaw = String(readRawArg(args, byKey.admissionMode) ?? 'drop').trim().toLowerCase();
  const admissionMode = admissionRaw === 'mark' ? 'mark' : 'drop';

  const allowedFactorIds = new Set(IPLENS_RISK_FACTOR_CATALOG.map(f => f.id));
  const rawRiskFactors = readRawArg(args, byKey.riskFactors);
  const riskFactors = rawRiskFactors !== undefined
    ? splitList(rawRiskFactors).map(s => s.toLowerCase()).filter(s => allowedFactorIds.has(s))
    : IPLENS_RISK_FACTOR_CATALOG.filter(f => f.defaultEnabled).map(f => f.id);

  const minTrustSources = Math.round(clampNum(readRawArg(args, byKey.minTrustSources), 2, 2, 10));
  const geoMode = parseGeoMode(readRawArg(args, byKey.geoMode));
  const geoMinVotes = Math.round(clampNum(readRawArg(args, byKey.geoMinVotes), 2, 2, 7));
  const geoNameTags = isTruthy(readRawArg(args, byKey.geoNameTags));

  const stage = parseStage(readRawArg(args, byKey.stage));
  const primaryRaw = String(readRawArg(args, byKey.primaryFamily) ?? 'IPv4').trim().toLowerCase();
  const prefer6 = ['6', 'v6', 'ipv6'].includes(primaryRaw);
  // Legacy scripts could request IPv6 scoring without explicitly specifying Dual.
  const family = parseAddressFamily(readRawArg(args, byKey.addressFamily) ?? (prefer6 ? 'Dual' : 'Auto'));
  const primaryFamily = prefer6 && family.label !== 'Auto' ? 6 : 4;

  const { scope, dailyQuotaGuard } = quotaSettings(args);

  const forceRefresh = isTruthy(readRawArg(args, byKey.forceRefresh));
  const forceEipRefresh = forceRefresh || isTruthy(args['出口强制刷新'] ?? args.forceEipRefresh);
  const forceProviderRefresh = forceRefresh || isTruthy(args['Provider强制刷新'] ?? args.forceProviderRefresh);
  const refreshTargetNodeIds = splitList(args.refreshTargetNodeIds).slice(0, 50);

  const eipSuccessRaw = readRawArg(args, byKey.eipSuccessMinutes);
  const eipSuccessMinutes = eipSuccessRaw !== undefined
    ? clampNum(eipSuccessRaw, strategySpec.eipSuccessMinutes, 0, 1440)
    : strategySpec.eipSuccessMinutes;
  const eipFailMinutes = clampNum(readRawArg(args, byKey.eipFailMinutes), 30, 0, 120);

  const riskTtlRaw = readRawArg(args, byKey.riskTtlHours);
  const riskTtlHours = riskTtlRaw !== undefined
    ? clampNum(riskTtlRaw, strategySpec.riskTtlHours, 0, 720)
    : strategySpec.riskTtlHours;
  const staticTtlRaw = readRawArg(args, byKey.staticTtlHours);
  const staticTtlHours = staticTtlRaw !== undefined
    ? clampNum(staticTtlRaw, strategySpec.staticTtlHours, 0, 720)
    : strategySpec.staticTtlHours;
  const providerFailHours = clampNum(readRawArg(args, byKey.providerFailHours), 4, 0, 48);

  const channelProfileRaw = readRawArg(args, byKey.channelProfile);
  const channelProfileStr = String(channelProfileRaw ?? strategySpec.defaultProfile).trim().toLowerCase();
  const channelProfile = ['auto', 'api15', 'web3', 'custom'].includes(channelProfileStr)
    ? channelProfileStr
    : strategySpec.defaultProfile;
  const enabledChannels = splitList(readRawArg(args, byKey.enabledChannels));

  const allowDirectFallbackRaw = readRawArg(args, byKey.allowDirectFallback);
  const allowDirectFallback = allowDirectFallbackRaw !== undefined ? isTruthy(allowDirectFallbackRaw) : true;

  const writeNameTagsRaw = readRawArg(args, byKey.writeNameTags);
  const writeNameTags = writeNameTagsRaw !== undefined ? isTruthy(writeNameTagsRaw) : true;

  const logEnabledRaw = readRawArg(args, byKey.logEnabled);
  const logEnabled = logEnabledRaw !== undefined ? isTruthy(logEnabledRaw) : true;
  const logDetails = isTruthy(readRawArg(args, byKey.logDetails));

  const exitConcurrency = Math.round(clampNum(readRawArg(args, byKey.exitConcurrency), 4, 1, 12));
  const dataConcurrency = Math.round(clampNum(readRawArg(args, byKey.dataConcurrency), 2, 1, 6));
  const maxRequestsPerIp = Math.round(clampNum(readRawArg(args, byKey.maxRequestsPerIp), 18, 1, 25));

  const exitTimeoutMs = Math.round(clampNum(args['出口timeout'] ?? args.exitTimeoutMs, 2500, 1200, 15000));
  const exitRecoveryTimeoutMs = Math.round(clampNum(args['出口恢复timeout'] ?? args.exitRecoveryTimeoutMs, 4500, exitTimeoutMs, 20000));
  const dataTimeoutMs = Math.round(clampNum(args['数据timeout'] ?? args.dataTimeoutMs, 10000, 3000, 30000));

  const exemptSources = splitList(readRawArg(args, byKey.exemptSources));
  const exemptIds = splitList(readRawArg(args, byKey.exemptIds));
  const exemptNameKeywords = splitList(readRawArg(args, byKey.exemptNameKeywords), /[,，|｜]/);
  const detectChain = isTruthy(readRawArg(args, byKey.detectChain));

  const scoreThresholds = {
    scamalyticsRisk: clampNum(args.scamalyticsRisk, 90, 1, 100),
    scamalyticsCaution: clampNum(args.scamalyticsCaution, 60, 0, 99),
    abuseipdbRisk: clampNum(args.abuseipdbRisk, 80, 1, 100),
    ip2locationRisk: clampNum(args.ip2locationRisk, 66, 1, 100),
    ip2locationCaution: clampNum(args.ip2locationCaution, 33, 0, 99),
    ipqsRisk: clampNum(args.ipqsRisk, 90, 1, 100),
    ipqsCaution: clampNum(args.ipqsCaution, 85, 0, 99),
    proxycheckRisk: clampNum(args.proxycheckRisk, 67, 1, 100),
  };

  const httpMeta = {
    host: String(args.http_meta_host || '127.0.0.1'),
    port: String(args.http_meta_port || '9876'),
    protocol: String(args.http_meta_protocol || 'http'),
    authorization: String(args.http_meta_authorization || ''),
    startDelayMs: Math.round(clampNum(args.http_meta_start_delay, 1800, 0, 30000)),
    perProxyTimeoutMs: Math.round(clampNum(args.http_meta_proxy_timeout, 15000, 6000, 60000)),
  };

  return {
    queryStrategy,
    riskPolicyMode,
    maxRiskScore,
    minRiskSources,
    minAllowedGrade,
    stage,
    admissionMode,
    filterRisk,
    riskFactors,
    minTrustSources,
    geoMode,
    geoMinVotes,
    geoNameTags,
    filterDead,
    deadRecheck,
    exemptSources,
    exemptIds,
    exemptNameKeywords,
    detectChain,
    channelProfile,
    enabledChannels,
    addressFamily: family.label,
    family,
    primaryFamily,
    scope,
    eipSuccessMinutes,
    eipFailMinutes,
    riskTtlHours,
    staticTtlHours,
    // Backward-compatible alias for downstream callers reading providerSuccessHours
    providerSuccessHours: riskTtlHours,
    providerFailHours,
    dailyQuotaGuard,
    forceRefresh,
    forceEipRefresh,
    forceProviderRefresh,
    refreshTargetNodeIds,
    allowDirectFallback,
    writeNameTags,
    diagnostic,
    exitConcurrency,
    dataConcurrency,
    maxRequestsPerIp,
    exitTimeoutMs,
    exitRecoveryTimeoutMs,
    dataTimeoutMs,
    logEnabled,
    logDetails,
    scoreThresholds,
    httpMeta,
    providers: extractProviderSecrets(args),
  };
}

function extractProviderSecrets(args) {
  const providers = (args.providers && typeof args.providers === 'object') ? { ...args.providers } : {};
  const mapSingleKey = (argKey, provKey, field = 'api_key') => {
    const val = String(args[argKey] || '').trim();
    if (val) providers[provKey] = { ...(providers[provKey] || {}), [field]: val };
  };
  mapSingleKey('proxycheck_key', 'proxycheck');
  mapSingleKey('ipqs_key', 'ipqs');
  mapSingleKey('ipapi_key', 'ipapi');
  mapSingleKey('abuseipdb_key', 'abuseipdb');
  mapSingleKey('ip2location_key', 'ip2location');
  mapSingleKey('ipdata_key', 'ipdata');
  mapSingleKey('iphub_key', 'iphub');
  mapSingleKey('iplocate_key', 'iplocate');
  mapSingleKey('vpnapi_key', 'vpnapi');
  mapSingleKey('virustotal_key', 'virustotal');
  mapSingleKey('otx_key', 'otx');
  mapSingleKey('ipinfo_token', 'ipinfo', 'access_token');
  if (args.abstract_key) {
    providers.abstract = {
      ...(providers.abstract || {}),
      api_key: String(args.abstract_key).trim(),
      product: String(args.abstract_product || 'ip_intelligence').trim(),
    };
  }
  if (args.maxmind_account_id && args.maxmind_license_key) {
    providers.maxmind = {
      ...(providers.maxmind || {}),
      account_id: String(args.maxmind_account_id).trim(),
      license_key: String(args.maxmind_license_key).trim(),
    };
  }
  if (args.scamalytics_key && args.scamalytics_username && args.scamalytics_node) {
    providers.scamalytics = {
      ...(providers.scamalytics || {}),
      api_key: String(args.scamalytics_key).trim(),
      username: String(args.scamalytics_username).trim(),
      node: String(args.scamalytics_node).trim(),
    };
  }
  return providers;
}

export function serializeIPLensArgs(config = {}, { chineseKeys = false } = {}) {
  const defaults = defaultIPLensConfigObject();
  const out = {};
  const mapKey = key => {
    if (!chineseKeys) return key;
    const d = IPLENS_CONFIG_SCHEMA.find(item => item.key === key);
    return d?.legacyAliases?.[0] || key;
  };
  for (const d of IPLENS_CONFIG_SCHEMA) {
    const val = config[d.key];
    if (val === undefined || (val === defaults[d.key] && d.key !== 'riskPolicyMode')) continue;
    if (d.type === 'boolean') out[mapKey(d.key)] = val ? '1' : '0';
    else if (d.type === 'number') out[mapKey(d.key)] = String(val);
    else if (String(val).trim() !== '') out[mapKey(d.key)] = String(val).trim();
  }
  return out;
}

// Pure quota cost estimator for HTML Workbench UX (no network calls)
export function estimateMonthlyQuotaUsage({ nodeCount, exemptCount = 0, uniqueExitRatio = 0.25, config = {} }) {
  const cfg = parseIPLensConfig(config);
  const activeNodes = Math.max(0, nodeCount - exemptCount);
  const estimatedIps = activeNodes === 0 ? 0 : Math.max(1, Math.round(activeNodes * uniqueExitRatio));
  const riskRefreshesPerMonth = cfg.riskTtlHours > 0 ? Math.max(1, Math.ceil((30 * 24) / cfg.riskTtlHours)) : 30;
  const staticRefreshesPerMonth = cfg.staticTtlHours > 0 ? Math.max(1, Math.ceil((30 * 24) / cfg.staticTtlHours)) : 30;
  const baseChannelsPerIp = cfg.channelProfile === 'web3' ? 3 : (cfg.queryStrategy === 'full' ? 12 : 5);
  const scarceEscalationRate = cfg.queryStrategy === 'smart' ? 0.2 : (cfg.queryStrategy === 'full' ? 1.0 : 0);
  const estMonthlyPerRiskChannel = estimatedIps * riskRefreshesPerMonth;
  const estMonthlyPerStaticChannel = estimatedIps * staticRefreshesPerMonth;
  const estMonthlyPerScarceChannel = Math.ceil(estimatedIps * riskRefreshesPerMonth * scarceEscalationRate);
  return {
    activeNodes,
    estimatedIps,
    riskDays: Number((cfg.riskTtlHours / 24).toFixed(1)),
    staticDays: Number((cfg.staticTtlHours / 24).toFixed(1)),
    eipHours: Number((cfg.eipSuccessMinutes / 60).toFixed(1)),
    baseChannelsPerIp,
    estMonthlyPerRiskChannel,
    estMonthlyPerStaticChannel,
    estMonthlyPerScarceChannel,
  };
}
