// NodeForm Machine-Readable Configuration Schema & Sub-Store Argument Parser
// Product-first general design: clean modern defaults, progressive disclosure, full V2.1.6 legacy preset compatibility.
import {
  AUTO_DISABLE_VALUES,
  TAG_DICTIONARY,
} from './dictionaries.mjs';

export const NODEFORM_VERSION = '2.3.0';

export const NODEFORM_PRESETS = Object.freeze({
  modern: Object.freeze({
    id: 'modern',
    label: '简洁',
    badge: '默认',
    example: '🇯🇵 JP 东京 01 CN2 1x',
    description: '优先对齐实测落地地区，单空格紧凑展示精简名称、线路与倍率。',
    template: '{gradeDot}{flag} {region}{sep}{tail}{tagsSep}',
    tagSeparator: ' ',
    defaultSmartClean: true,
  }),
  numbered: Object.freeze({
    id: 'numbered',
    label: '编号',
    badge: '极简',
    example: '🇯🇵 JP 01 / 🇺🇸 US 02',
    description: '只保留国旗、落地国家码与按稳定连接指纹生成的序号。',
    template: '{gradeDot}{flag} {region} {index}',
    tagSeparator: ' ',
    defaultSmartClean: false,
  }),
  rich: Object.freeze({
    id: 'rich',
    label: '详细',
    badge: '全信息',
    example: '🇯🇵 JP 东京 DMIT CN2 1x 01',
    description: '依次展示落地国家、城市、服务商、线路倍率与序号。',
    template: '{gradeDot}{flag} {region}{citySep}{vendorSep}{tagsSep}{sep}{index}',
    tagSeparator: ' ',
    defaultSmartClean: true,
  }),
  keep: Object.freeze({
    id: 'keep',
    label: '保持原名',
    badge: '无侵入',
    example: '保持机场原始名称不变',
    description: '不修改节点名称，仅提取地区、线路与倍率写入内部属性供筛选使用。',
    template: '{rawTail}',
    tagSeparator: ' ',
    defaultSmartClean: false,
  }),
  minimal: Object.freeze({
    id: 'minimal',
    label: '极简旗标',
    badge: '简洁',
    example: '🇺🇸 US 洛杉矶 01',
    description: '只保留国旗、地区代码与精简名称，不含线路倍率标签。',
    template: '{gradeDot}{flag} {region}{sep}{tail}',
    tagSeparator: ' ',
    defaultSmartClean: true,
  }),
  compact: Object.freeze({
    id: 'compact',
    label: '紧凑短 ID',
    badge: '隐私',
    example: '🇺🇸 US CN2 #A1B2C3',
    description: '隐藏机场原始命名，展示基于稳定连接身份的短 ID。',
    template: '{gradeDot}{flag} {region}{tagsSep}{sep}{shortId}',
    tagSeparator: ' ',
    defaultSmartClean: false,
  }),
  v21: Object.freeze({
    id: 'v21',
    label: '兼容 V2.1.6 协议',
    badge: '历史兼容',
    example: 'JP @Source BGP·1x｜原名',
    description: '100% 兼容历史 Node Standardizer V2.1.6 与 Mihomo V5.0.1 名称正则模板。',
    template: '{region} {sourceAt}{tagsSpace}｜{tail}',
    tagSeparator: '·',
    defaultSmartClean: false,
  }),
});

export const NODEFORM_SEPARATORS = Object.freeze([
  { value: ' ', label: '空格（默认）' },
  { value: '·', label: '·' },
  { value: '|', label: '|' },
  { value: '-', label: '-' },
]);

export const NODEFORM_TEMPLATE_BLOCKS = Object.freeze([
  { id: 'gradeDot', token: '{gradeDot}', sepToken: '{gradeDot}', label: '评级色点', kind: 'prefix' },
  { id: 'flag', token: '{flag}', sepToken: '{flag}', label: '国旗', kind: 'prefix' },
  { id: 'region', token: '{region}', sepToken: '{regionSep}', label: '落地国家码', kind: 'content' },
  { id: 'regionZh', token: '{regionZh}', sepToken: '{regionZhSep}', label: '中文国家', kind: 'content' },
  { id: 'city', token: '{city}', sepToken: '{citySep}', label: '城市', kind: 'content' },
  { id: 'vendor', token: '{vendor}', sepToken: '{vendorSep}', label: '服务商', kind: 'content' },
  { id: 'tags', token: '{allTags}', sepToken: '{tagsSep}', label: '线路与倍率', kind: 'content' },
  { id: 'source', token: '{sourceBadge}', sepToken: '{sourceSep}', label: '机场来源', kind: 'content' },
  { id: 'index', token: '{index}', sepToken: '{indexSep}', label: '地区序号 (01)', kind: 'content' },
  { id: 'tail', token: '{tail}', sepToken: '{tailSep}', label: '精简原名', kind: 'content' },
  { id: 'shortId', token: '{shortId}', sepToken: '{shortIdSep}', label: '稳定短ID', kind: 'content' },
]);

const BLOCK_BY_ID = new Map(NODEFORM_TEMPLATE_BLOCKS.map(b => [b.id, b]));
const TOKEN_TO_BLOCK_ID = Object.freeze({
  '{gradeDot}': 'gradeDot',
  '{flag}': 'flag',
  '{region}': 'region',
  '{regionSep}': 'region',
  '{regionZh}': 'regionZh',
  '{regionZhSep}': 'regionZh',
  '{city}': 'city',
  '{citySep}': 'city',
  '{cityDot}': 'city',
  '{vendor}': 'vendor',
  '{vendorSep}': 'vendor',
  '{vendorDot}': 'vendor',
  '{allTags}': 'tags',
  '{tags}': 'tags',
  '{tagsSep}': 'tags',
  '{tagsDot}': 'tags',
  '{tagsSpace}': 'tags',
  '{tagsPipe}': 'tags',
  '{source}': 'source',
  '{sourceAt}': 'source',
  '{sourceBadge}': 'source',
  '{sourceSep}': 'source',
  '{index}': 'index',
  '{indexSep}': 'index',
  '{tail}': 'tail',
  '{tailSep}': 'tail',
  '{rawTail}': 'tail',
  '{shortId}': 'shortId',
  '{shortIdSep}': 'shortId',
});

/**
 * Parse a block-based template string into ordered unique block IDs for visual editing.
 * Returns null if the template contains arbitrary literal text/delimiters that must remain in raw mode.
 */
export function parseTemplateToBlocks(template) {
  const raw = String(template || '').trim();
  if (!raw) return [];
  const tokenRe = /\{[A-Za-z]+\}/g;
  const residual = raw.replace(tokenRe, '').replace(/\s+/g, '');
  if (residual) return null;
  const matches = raw.match(tokenRe) || [];
  const ids = [];
  const seen = new Set();
  for (const tok of matches) {
    if (tok === '{sep}') continue;
    const id = TOKEN_TO_BLOCK_ID[tok];
    if (!id) return null;
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

/**
 * Serialize ordered block IDs into a clean NodeForm template string whose empty/hidden fields
 * collapse automatically without stray or duplicate separators.
 */
export function serializeBlocksToTemplate(blockIds) {
  const uniqueIds = [];
  const seen = new Set();
  for (const id of blockIds || []) {
    if (BLOCK_BY_ID.has(id) && !seen.has(id)) {
      seen.add(id);
      uniqueIds.push(id);
    }
  }
  if (!uniqueIds.length) return '';
  let out = '';
  let hasContent = false;
  let lastWasPrefix = false;
  for (const id of uniqueIds) {
    const blk = BLOCK_BY_ID.get(id);
    if (blk.kind === 'prefix') {
      out += hasContent && !lastWasPrefix ? ` ${blk.token}` : blk.token;
      lastWasPrefix = true;
    } else {
      if (!hasContent) {
        out += out ? ` ${blk.token}` : blk.token;
        hasContent = true;
      } else {
        out += blk.sepToken;
      }
      lastWasPrefix = false;
    }
  }
  return out;
}

export const NODEFORM_CONFIG_SCHEMA = Object.freeze([
  {
    key: 'preset',
    label: '命名风格',
    category: 'basic',
    type: 'enum',
    options: [
      { value: 'modern', label: '现代清爽（默认）' },
      { value: 'numbered', label: '极简序号 (JP 01)' },
      { value: 'rich', label: '完整信息 (城市+厂商+线路)' },
      { value: 'minimal', label: '极简旗标' },
      { value: 'compact', label: '紧凑短 ID' },
      { value: 'keep', label: '仅提取不改名' },
      { value: 'v21', label: '兼容 V2.1.6 协议' },
      { value: 'custom', label: '自定义模板' },
    ],
    default: 'modern',
    legacyAliases: ['模板预设', '风格'],
    description: '默认现代清爽风格；需要兼容旧版名称正则 YAML 时切换为 v21。',
  },
  {
    key: 'smartCleanTail',
    label: '智能清理原名冗余词',
    category: 'basic',
    type: 'boolean',
    default: true,
    legacyAliases: ['智能精简', '去重尾名'],
    description: '自动去掉原名中已提取过的国旗、地区码与重复标签（如 🇺🇸 US IEPL 1x 洛杉矶 01 → 洛杉矶 01），原始名称仍完整保存在 _pw.display.originalName。',
  },
  {
    key: 'excludeKeywords',
    label: '过滤信息/伪节点关键词',
    category: 'basic',
    type: 'string',
    default: '',
    legacyAliases: ['排除'],
    description: '原名命中关键词时过滤（| 分隔），例如：官网|公告|过期|剩余流量。若会删空全部节点自动取消。',
  },
  {
    key: 'gradeDot',
    label: '名字前加评级色点',
    category: 'basic',
    type: 'boolean',
    default: false,
    legacyAliases: ['评级色点', '质量色点'],
    description: '开启后在名称最前面添加统一评级色点（如 🟢🇯🇵 JP 东京 01），默认关闭以保持名称干净。',
  },
  {
    key: 'measuredTags',
    label: '展示 IPLens 实测标记',
    category: 'advanced',
    type: 'enum',
    options: [
      { value: 'none', label: '不展示实测文字标签（默认）' },
      { value: 'grade-dot', label: '名字前加评级色点 (🟢/🔵/🟠/🔴/🛡)' },
      { value: 'preserve', label: '仅保留已有实测标签' },
      { value: 'quality', label: '兼容旧文字质量等级' },
      { value: 'quality+identity', label: '兼容旧质量与网络身份文字' },
    ],
    default: 'none',
    legacyAliases: ['实测标签'],
    advanced: true,
    description: '默认不在名称中拼接旧实测文字标签；需要标识时推荐使用「名字前加评级色点」。',
  },
  {
    key: 'regionSource',
    label: '地区展示优先级',
    category: 'basic',
    type: 'enum',
    options: [
      { value: 'measured-consensus', label: '优先使用 IPLens 多源实测共识国家（推荐）' },
      { value: 'measured-fallback', label: '仅在名称未知时回退 IPLens 实测国家' },
      { value: 'declared', label: '仅使用名称/人工声明地区' },
    ],
    default: 'measured-consensus',
    legacyAliases: ['地区来源'],
    description: '与 IPLens 联用时优先展示经多源复核的真实出口国家；单独运行 NodeForm 时自然使用名称声明地区。',
  },
  {
    key: 'template',
    label: '自定义模板',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['命名模板'],
    advanced: true,
    description: '仅 preset=custom 时生效。可用：{flag} {region} {regionZh} {city} {source} {sourceAt} {measured} {tags} {allTags} {tagsDot} {tagsSpace} {multiplier} {tail} {rawTail} {shortId}',
  },
  {
    key: 'tagSeparator',
    label: '标签分隔符',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['标签分隔'],
    advanced: true,
    description: '留空跟随所选预设默认分隔符（modern 为 " · "，v21 为 "·"）。',
  },
  {
    key: 'source',
    label: '来源名称覆盖',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['机场'],
    advanced: true,
    description: '留空自动读取 Sub-Store 订阅名 (_subName)。',
  },
  {
    key: 'showFlag',
    label: '显示国旗图标',
    category: 'basic',
    type: 'boolean',
    default: true,
    legacyAliases: ['显示国旗', '国旗'],
    description: '默认在地区前附加国旗 Emoji；若主要在 Windows 客户端使用且不希望看到两字母国旗代码，可关闭此项。',
  },
  {
    key: 'showSource',
    label: '显示来源机场标识',
    category: 'basic',
    type: 'boolean',
    default: false,
    legacyAliases: ['显示来源', '机场标识'],
    description: '在节点名中附带 Sub-Store 订阅名（或自定义简称），方便按机场切换排查。',
  },
  {
    key: 'sourcePosition',
    label: '机场标识位置',
    category: 'basic',
    type: 'enum',
    options: [
      { value: 'suffix', label: '尾部' },
      { value: 'prefix', label: '开头（色点后）' },
    ],
    default: 'suffix',
    legacyAliases: ['来源位置'],
    description: '控制来源机场标识显示在节点名尾部还是开头。',
  },
  {
    key: 'sourceStyle',
    label: '机场标识样式',
    category: 'basic',
    type: 'enum',
    options: [
      { value: 'brackets', label: '[简称]' },
      { value: 'plain', label: '简称' },
      { value: 'at', label: '@简称' },
    ],
    default: 'brackets',
    legacyAliases: ['来源样式'],
    description: '控制来源机场标识的视觉包裹形式。',
  },
  {
    key: 'keepOriginal',
    label: '保留原始名称尾段',
    category: 'advanced',
    type: 'boolean',
    default: true,
    legacyAliases: ['保留原名'],
    advanced: true,
    description: '关闭时尾段改为基于稳定连接身份的短 ID (#XXXXXX)。',
  },
  {
    key: 'defaultTags',
    label: '默认附加标签',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['默认标签'],
    advanced: true,
    description: '给本订阅全部节点附加标准标签（逗号分隔），如：大流量,稳定 或 Bulk,1x。',
  },
  {
    key: 'ignoreKeywords',
    label: '忽略自动识别词',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['忽略关键词'],
    advanced: true,
    description: '不参与自动识别但不删节点、不影响人工映射的词（| 分隔）。',
  },
  {
    key: 'protectKeywords',
    label: '原名保护规则',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['原名保护', '保护原名'],
    advanced: true,
    description: '命中关键词的节点保持原名不变，仅提取声明属性到 _pw.declared（| 分隔）。',
  },
  {
    key: 'disableAuto',
    label: '关闭自动识别类别',
    category: 'advanced',
    type: 'string',
    default: '',
    legacyAliases: ['关闭自动识别'],
    advanced: true,
    description: '逗号分隔：region,network,route,capability,multiplier,all（兼容中文）。',
  },
  {
    key: 'fieldOrder',
    label: '标签分组顺序',
    category: 'advanced',
    type: 'string',
    default: 'measured,network,capability,route,multiplier',
    legacyAliases: ['标签顺序'],
    advanced: true,
    description: '标签区展示顺序。',
  },
  {
    key: 'debug',
    label: '调试日志',
    category: 'advanced',
    type: 'boolean',
    default: false,
    legacyAliases: ['调试'],
    advanced: true,
    description: '输出解析、冲突与诊断摘要。',
  },
]);

const RESERVED_CONFIG_KEYS = new Set(
  NODEFORM_CONFIG_SCHEMA.flatMap(item => [item.key, ...(item.legacyAliases || [])]).concat([
    'manualMappings',
    'sourceAliases',
    'configFile',
    'enableNodeForm',
    'enableIPLens',
    'mode',
    'phase',
    '_allowExtraKeys',
  ])
);

const AUTO_DISABLE_EN_MAP = Object.freeze({
  region: '地区',
  network: '网络',
  route: '线路',
  capability: '能力',
  multiplier: '倍率',
  all: '全部',
});

const ENGLISH_CANONICAL_LOOKUP = Object.freeze(
  Object.fromEntries(
    Object.values(TAG_DICTIONARY).map(canonical => [canonical.toLowerCase(), canonical])
  )
);

const DISPLAY_ALIAS_LOOKUP = Object.freeze({
  resip: 'Residential',
  staticip: 'StaticIP',
  dynip: 'DynamicIP',
  dediip: 'DedicatedIP',
  nativeip: 'NativeIP',
  isp: 'ISP',
  mobile: 'Mobile',
  satnet: 'Satellite',
  ipv6: 'IPv6',
  dedisrv: 'DedicatedServer',
  iepl: 'IEPL',
  iplc: 'IPLC',
  cn2: 'CN2',
  gia: 'GIA',
  bgp: 'BGP',
  anycast: 'Anycast',
  relay: 'Relay',
  directrt: 'DirectRoute',
  fast: 'Fast',
  stable: 'Stable',
  highbw: 'HighBandwidth',
  bulk: 'BulkTraffic',
  stream: 'Streaming',
  gaming: 'Gaming',
  egress: 'Egress',
  multi: 'MultiRegion',
  unknown: 'UnknownRegion',
});

export function splitKeywordList(value) {
  if (Array.isArray(value)) return value.map(v => String(v ?? '').trim()).filter(Boolean);
  if (value == null || value === '') return [];
  return String(value).split(/[|｜]/).map(v => v.trim()).filter(Boolean);
}

export function splitStandardList(value) {
  if (Array.isArray(value)) return value.map(v => String(v ?? '').trim()).filter(Boolean);
  if (value == null || value === '') return [];
  return String(value).split(/[,，]/).map(v => v.trim()).filter(Boolean);
}

export function normalizeMultiplier(numberText) {
  const n = Number(numberText);
  if (!Number.isFinite(n) || n <= 0) return null;
  const normalizedNumber = Number.isInteger(n)
    ? String(n)
    : String(n).replace(/0+$/, '').replace(/\.$/, '');
  return `${normalizedNumber}x`;
}

export function normalizeMultiplierTag(value) {
  const m = String(value ?? '').trim().match(/^(\d+(?:\.\d+)?)x$/i);
  return m ? normalizeMultiplier(m[1]) : null;
}

export function resolveStandardTag(rawItem) {
  const item = String(rawItem ?? '').trim();
  if (!item) return null;
  if (Object.prototype.hasOwnProperty.call(TAG_DICTIONARY, item)) {
    return { canonical: TAG_DICTIONARY[item], multiplier: null };
  }
  const lower = item.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(DISPLAY_ALIAS_LOOKUP, lower)) {
    return { canonical: DISPLAY_ALIAS_LOOKUP[lower], multiplier: null };
  }
  if (Object.prototype.hasOwnProperty.call(ENGLISH_CANONICAL_LOOKUP, lower)) {
    return { canonical: ENGLISH_CANONICAL_LOOKUP[lower], multiplier: null };
  }
  const mult = normalizeMultiplierTag(item);
  if (mult) return { canonical: null, multiplier: mult };
  return null;
}

function parseBoolArg(value, fallback, key, diagnostics) {
  if (value == null || value === '') return fallback;
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  const s = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on', '是'].includes(s)) return true;
  if (['0', 'false', 'no', 'off', '否'].includes(s)) return false;
  diagnostics.push({ severity: 'warning', code: 'W_NODEFORM_ARG', message: `${key} 仅接受布尔或 0/1，已回退默认值。` });
  return fallback;
}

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

export function cleanSource(value) {
  if (value == null) return '';
  let text = String(value).normalize ? String(value).normalize('NFKC') : String(value);
  text = text
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/[\s@·｜|#]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .trim();
  return text;
}

export function parseTagList(value, context, diagnostics) {
  const tags = [];
  const multipliers = [];
  if (value == null || value === '' || value === false) return { tags, multiplier: null };

  for (const item of splitStandardList(value)) {
    const resolved = resolveStandardTag(item);
    if (!resolved) {
      diagnostics.push({
        severity: 'warning',
        code: 'W_NODEFORM_UNKNOWN_TAG',
        message: `${context} 使用了未定义的标准值“${item}”，已忽略。`,
      });
      continue;
    }
    if (resolved.canonical) tags.push(resolved.canonical);
    if (resolved.multiplier) multipliers.push(resolved.multiplier);
  }

  const uniqueMultipliers = [...new Set(multipliers)];
  let multiplier = null;
  if (uniqueMultipliers.length === 1) {
    multiplier = uniqueMultipliers[0];
  } else if (uniqueMultipliers.length > 1) {
    diagnostics.push({
      severity: 'warning',
      code: 'W_NODEFORM_MULTI_CONFLICT',
      message: `${context} 同时填写多个倍率（${uniqueMultipliers.join(', ')}），已忽略倍率。`,
    });
  }

  return { tags: [...new Set(tags)], multiplier };
}

function parseDisabledAuto(value, diagnostics) {
  const set = new Set();
  for (const raw of splitStandardList(value)) {
    const mapped = AUTO_DISABLE_EN_MAP[raw.toLowerCase()] || raw;
    if (AUTO_DISABLE_VALUES.has(mapped)) set.add(mapped);
    else {
      diagnostics.push({
        severity: 'warning',
        code: 'W_NODEFORM_DISABLE_AUTO',
        message: `关闭自动识别存在未知类别“${raw}”，已忽略。`,
      });
    }
  }
  return set;
}

export function parseFieldOrder(value) {
  const allowed = ['measured', 'network', 'capability', 'route', 'multiplier'];
  const items = splitStandardList(value).map(v => v.toLowerCase()).filter(v => allowed.includes(v));
  const out = [...new Set(items)];
  for (const k of allowed) if (!out.includes(k)) out.push(k);
  return out;
}

export function parseNodeFormConfig(rawArgs = {}, diagnostics = []) {
  const args = (rawArgs && typeof rawArgs === 'object') ? rawArgs : {};
  const byKey = Object.fromEntries(NODEFORM_CONFIG_SCHEMA.map(d => [d.key, d]));

  const presetRaw = String(readRawArg(args, byKey.preset) ?? 'modern').trim().toLowerCase();
  const preset = ['modern', 'numbered', 'rich', 'minimal', 'compact', 'keep', 'v21', 'custom'].includes(presetRaw) ? presetRaw : 'modern';
  const presetSpec = NODEFORM_PRESETS[preset] || NODEFORM_PRESETS.modern;

  const customTemplate = String(readRawArg(args, byKey.template) ?? '').trim();
  const template = preset === 'custom' && customTemplate ? customTemplate : presetSpec.template;
  const tagSeparatorRaw = readRawArg(args, byKey.tagSeparator);
  const tagSeparator = tagSeparatorRaw !== undefined && String(tagSeparatorRaw) !== ''
    ? String(tagSeparatorRaw)
    : presetSpec.tagSeparator;

  const smartCleanRaw = readRawArg(args, byKey.smartCleanTail);
  const smartCleanTail = smartCleanRaw !== undefined
    ? parseBoolArg(smartCleanRaw, presetSpec.defaultSmartClean, 'smartCleanTail', diagnostics)
    : presetSpec.defaultSmartClean;

  const source = cleanSource(readRawArg(args, byKey.source) ?? '');
  const keepOriginal = parseBoolArg(readRawArg(args, byKey.keepOriginal), true, 'keepOriginal', diagnostics);
  const debug = parseBoolArg(readRawArg(args, byKey.debug), false, 'debug', diagnostics);

  const defaultTagRaw = readRawArg(args, byKey.defaultTags);
  const defaultParsed = parseTagList(defaultTagRaw, '默认标签', diagnostics);

  const excludeKeywords = splitKeywordList(readRawArg(args, byKey.excludeKeywords));
  const ignoreKeywords = splitKeywordList(readRawArg(args, byKey.ignoreKeywords));
  const protectKeywords = splitKeywordList(readRawArg(args, byKey.protectKeywords));
  const disabledAuto = parseDisabledAuto(readRawArg(args, byKey.disableAuto), diagnostics);

  const defaultRegionSource = preset === 'v21' ? 'declared' : 'measured-consensus';
  const regionSourceRaw = String(readRawArg(args, byKey.regionSource) ?? defaultRegionSource).trim().toLowerCase();
  const regionSource = ['declared', 'measured-fallback', 'measured-consensus'].includes(regionSourceRaw)
    ? regionSourceRaw
    : defaultRegionSource;

  const defaultMeasuredTags = preset === 'v21' ? 'preserve' : 'none';
  const measuredTagsRaw = String(readRawArg(args, byKey.measuredTags) ?? defaultMeasuredTags).trim().toLowerCase();
  const measuredTags = ['none', 'grade-dot', 'preserve', 'quality+identity', 'quality'].includes(measuredTagsRaw)
    ? measuredTagsRaw
    : defaultMeasuredTags;
  const gradeDot = parseBoolArg(readRawArg(args, byKey.gradeDot), false, 'gradeDot', diagnostics)
    || measuredTags === 'grade-dot';
  const showFlag = parseBoolArg(readRawArg(args, byKey.showFlag), true, 'showFlag', diagnostics);

  const showSource = parseBoolArg(readRawArg(args, byKey.showSource), false, 'showSource', diagnostics);
  const sourcePositionRaw = String(readRawArg(args, byKey.sourcePosition) ?? 'suffix').trim().toLowerCase();
  const sourcePosition = ['suffix', 'prefix'].includes(sourcePositionRaw) ? sourcePositionRaw : 'suffix';
  const sourceStyleRaw = String(readRawArg(args, byKey.sourceStyle) ?? 'brackets').trim().toLowerCase();
  const sourceStyle = ['brackets', 'plain', 'at'].includes(sourceStyleRaw) ? sourceStyleRaw : 'brackets';
  const sourceAliases = {};
  if (args.sourceAliases && typeof args.sourceAliases === 'object' && !Array.isArray(args.sourceAliases)) {
    let count = 0;
    for (const [k, v] of Object.entries(args.sourceAliases)) {
      if (count >= 100) break;
      const cleanKey = String(k || '').trim();
      const cleanVal = String(v ?? '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 48);
      if (cleanKey && cleanVal) {
        sourceAliases[cleanKey] = cleanVal;
        count++;
      }
    }
  }

  const fieldOrder = parseFieldOrder(readRawArg(args, byKey.fieldOrder) ?? byKey.fieldOrder.default);
  const phaseRaw = String(args.phase || 'full').trim().toLowerCase();
  const phase = ['full', 'parse-only', 'render-only'].includes(phaseRaw) ? phaseRaw : 'full';

  const manualMappings = [];
  const structuredMappings = Array.isArray(args.manualMappings)
    ? args.manualMappings
    : (args.manualMappings && typeof args.manualMappings === 'object'
      ? Object.entries(args.manualMappings).map(([key, keywords]) => ({ key, keywords }))
      : []);

  const isSafeCustomTag = name => /^[A-Za-z0-9\u4e00-\u9fa5][A-Za-z0-9\u4e00-\u9fa5._-]{0,23}$/.test(name);

  for (const entry of structuredMappings) {
    const key = String(entry?.key || '').trim();
    const keywords = splitKeywordList(entry?.keywords);
    if (!key || !keywords.length) continue;
    const resolved = resolveStandardTag(key);
    if (resolved) {
      manualMappings.push({ key, canonical: resolved.canonical, multiplier: resolved.multiplier, customTag: null, keywords });
    } else if (isSafeCustomTag(key)) {
      manualMappings.push({ key, canonical: null, multiplier: null, customTag: key, keywords });
    } else {
      diagnostics.push({
        severity: 'warning',
        code: 'W_NODEFORM_MANUAL_KEY',
        message: `人工映射使用不合法的标签名 “${key}”，已忽略。`,
      });
    }
  }

  for (const [rawKey, rawValue] of Object.entries(args)) {
    const key = String(rawKey || '').trim();
    if (!key || RESERVED_CONFIG_KEYS.has(key)) continue;
    const keywords = splitKeywordList(rawValue);
    if (!keywords.length) continue;
    if (key.startsWith('tag:')) {
      const customTag = key.slice(4).trim();
      if (isSafeCustomTag(customTag)) {
        manualMappings.push({ key: customTag, canonical: null, multiplier: null, customTag, keywords });
      } else {
        diagnostics.push({
          severity: 'warning',
          code: 'W_NODEFORM_MANUAL_KEY',
          message: `自定义标签 “${customTag}” 格式不合法，已忽略。`,
        });
      }
      continue;
    }
    const resolved = resolveStandardTag(key);
    if (!resolved) {
      if (!args._allowExtraKeys) {
        diagnostics.push({
          severity: 'warning',
          code: 'W_NODEFORM_UNKNOWN_KEY',
          message: `忽略未定义参数 Key “${key}”。`,
        });
      }
      continue;
    }
    manualMappings.push({ key, canonical: resolved.canonical, multiplier: resolved.multiplier, customTag: null, keywords });
  }

  return {
    preset,
    template,
    tagSeparator,
    smartCleanTail,
    source,
    keepOriginal,
    defaultTags: defaultParsed.tags,
    defaultMultiplier: defaultParsed.multiplier,
    defaultTagsRaw: String(defaultTagRaw ?? ''),
    excludeKeywords,
    ignoreKeywords,
    protectKeywords,
    disabledAuto,
    regionSource,
    measuredTags,
    gradeDot,
    showFlag,
    showSource,
    sourcePosition,
    sourceStyle,
    sourceAliases,
    fieldOrder,
    manualMappings,
    phase,
    debug,
  };
}

export function defaultNodeFormConfigObject() {
  return {
    preset: 'modern',
    smartCleanTail: true,
    excludeKeywords: '',
    gradeDot: false,
    showFlag: true,
    showSource: false,
    sourcePosition: 'suffix',
    sourceStyle: 'brackets',
    sourceAliases: {},
    measuredTags: 'none',
    regionSource: 'measured-consensus',
    template: '',
    tagSeparator: '',
    source: '',
    keepOriginal: true,
    defaultTags: '',
    ignoreKeywords: '',
    protectKeywords: '',
    disableAuto: '',
    fieldOrder: 'measured,network,capability,route,multiplier',
    manualMappings: [],
    debug: false,
  };
}

export function serializeNodeFormArgs(config = {}, { chineseKeys = false } = {}) {
  const defaults = defaultNodeFormConfigObject();
  const out = {};
  const mapKey = key => {
    if (!chineseKeys) return key;
    const d = NODEFORM_CONFIG_SCHEMA.find(item => item.key === key);
    return d?.legacyAliases?.[0] || key;
  };
  for (const d of NODEFORM_CONFIG_SCHEMA) {
    const val = config[d.key];
    if (val === undefined || val === defaults[d.key]) continue;
    if (d.type === 'boolean') out[mapKey(d.key)] = val ? '1' : '0';
    else if (String(val).trim() !== '') out[mapKey(d.key)] = String(val).trim();
  }
  for (const m of config.manualMappings || []) {
    const k = String(m?.key || '').trim();
    const kws = splitKeywordList(m?.keywords).join('|');
    if (!k || !kws) continue;
    out[resolveStandardTag(k) ? k : `tag:${k}`] = kws;
  }
  return out;
}
