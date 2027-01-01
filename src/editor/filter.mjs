import { legacyQualityPresetId, qualityClause, qualityOptions } from '../quality-filter.mjs';
import { extractStructuredTokens } from '../conditions.mjs';
import { REGION_ALPHA2_TO_CANONICAL } from '../nodeform/dictionaries.mjs';
import { button as b, esc, select } from './draw.mjs';

const nameOps = [
  ['contains', '包含关键词'], ['not-contains', '不包含关键词'], ['regex', '正则匹配'],
  ['not-regex', '正则不匹配'], ['equals', '完全相同'], ['not-equals', '不完全相同'],
];
const sourceOps = [['equals', '是 / 包含任一'], ['not-equals', '不是 / 排除']];
const scoreOps = [['lte', '小于等于（≤）'], ['gte', '大于等于（≥）']];
const modes = [['words', '关键词'], ['regex', '正则']];
const term = (field, op, values) => ({ field, op, values });

const FIELD_OPTIONS = [
  ['regionCode', '地区'],
  ['name', '名称'],
  ['source', '来源'],
  ['grade', 'IP 质量'],
  ['ipType', '网络类型'],
  ['lineType', '线路标签'],
  ['multiplier', '倍率'],
  ['aiSuitability', 'AI 使用建议'],
  ['native', '原生 / 广播 IP'],
  ['dualIsp', '双 ISP 属性'],
  ['riskFlag', '风险信号'],
  ['riskScore', '风险评分（0–100）'],
  ['status', '检测状态'],
  ['asn', 'ASN'],
  ['isp', '运营商'],
  ['protocol', '协议'],
  ['vendor', '托管商 / 供应商'],
];

export const QUICK_CONDITION_PRESETS = Object.freeze([
  { id: 'region', label: '＋ 地区', field: 'regionCode', op: 'equals' },
  { id: 'name-inc', label: '＋ 名称包含', field: 'name', op: 'contains' },
  { id: 'name-exc', label: '＋ 名称排除', field: 'name', op: 'not-contains' },
  { id: 'grade', label: '＋ IP 质量', field: 'grade', op: 'equals' },
  { id: 'line', label: '＋ 线路标签', field: 'lineType', op: 'equals' },
  { id: 'multiplier', label: '＋ 倍率', field: 'multiplier', op: 'lte' },
  { id: 'source', label: '＋ 来源', field: 'source', op: 'equals' },
  { id: 'more', label: '＋ 更多属性', field: 'ipType', op: 'equals' },
]);

export const VALUE_QUICK_PRESETS = Object.freeze({
  multiplier: [['0.5', '≤ 0.5x'], ['1', '≤ 1x'], ['1.5', '≤ 1.5x'], ['2', '≤ 2x']],
  riskScore: [['20', '20'], ['35', '35'], ['50', '50'], ['70', '70']],
});

const REGION_SEARCH_ALIASES = Object.freeze({
  HK: 'xianggang xg hongkong 港',
  TW: 'taiwan tw taipei 台北 台',
  SG: 'xinjiapo xjp singapore shicheng 狮城 坡',
  JP: 'riben rb japan tokyo osaka 东京 大阪 日',
  US: 'meiguo mg usa america unitedstates la 美',
  KR: 'hanguo hg korea seoul 首尔 韩',
  DE: 'deguo dg germany frankfurt 法兰克福 德',
  GB: 'yingguo yg uk britain london 伦敦 英',
  FR: 'faguo fg france paris 巴黎 法',
  CA: 'jianada jnd canada 加',
  AU: 'aodaliya aozhou adly australia sydney 悉尼 澳',
  NL: 'helan hl netherlands amsterdam 荷',
  IN: 'yindu yd india 印',
  RU: 'eluosi els russia 俄',
  BR: 'baxi bx brazil 巴',
  IT: 'yidali ydl italy 意',
  TR: 'tuerqi teq turkey 土',
  AR: 'agenting agt argentina 阿',
  PH: 'feilvbin flb philippines 菲',
  MY: 'malaixiya mlxy malaysia 马',
  TH: 'taiguo tg thailand 泰',
  VN: 'yuenan yn vietnam 越',
  ID: 'yinni yindunixiya indonesia 印尼',
  CH: 'ruishi rs switzerland 瑞士',
  SE: 'ruidian rd sweden 瑞典',
  FI: 'fenlan fl finland 芬兰',
  NO: 'nuowei nw norway 挪威',
  PL: 'bolan bl poland 波兰',
  UA: 'wukelan wkl ukraine 乌克兰',
  IE: 'aierlan ael ireland 爱尔兰',
  ES: 'xibanya xby spain 西班牙',
  MX: 'moxige mxg mexico 墨西哥',
  ZA: 'nanfei nf southafrica 南非',
  NG: 'niriliya nrly nigeria 尼日利亚',
  IL: 'yiselie ysl israel 以色列',
  AE: 'alianqiu dibai uae dubai 阿联酋 迪拜',
  CN: 'zhongguo zg china 大陆',
});

const legacyRegions = [['country', '实测地区（旧规则）'], ['declaredCountry', '声明地区（旧规则）']];
const FIELD_LABELS = Object.fromEntries([...FIELD_OPTIONS, ...legacyRegions]);
const regionNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' });
const regions = Object.keys(REGION_ALPHA2_TO_CANONICAL).filter(code => code !== 'UK').map(code => [
  code, String.fromCodePoint(...[...code].map(c => c.charCodeAt(0) + 127397)) + ' ' + regionNames.of(code) + ' · ' + code,
]);

const ENUM_VALUE_CHOICES = {
  regionCode: regions, country: regions, declaredCountry: regions,
  protocol: ['ss', 'socks5', 'trojan', 'vless', 'vmess', 'hysteria2', 'anytls'].map(p => [p, p]),
  lineType: ['IEPL', 'IPLC', '专线', 'CN2', 'GIA', 'CMIN2', 'CMI', 'CU9929', '4837', '三网', 'BGP', 'Anycast', 'IPv6', 'Relay'].map(v => [v, v]),
  aiSuitability: [['high', '推荐'], ['standard', '一般'], ['caution', '谨慎'], ['restricted', '不推荐']],
  status: [['ok', '成功'], ['exempt', '免测'], ['failed', '失败'], ['expired', '已过期']],
  grade: [
    ['clean', '🟢 纯净'],
    ['moderate', '🔵 正常'],
    ['elevated', '🟠 存疑'],
    ['high_risk', '🔴 高风险'],
  ],
  ipType: [
    ['residential', '住宅 / 家宽（Residential）'],
    ['mobile', '移动网络（Mobile）'],
    ['datacenter', '机房（Datacenter）'],
    ['other', '其他（Other）'],
  ],
  native: [
    ['yes', '原生 IP（注册地与实测一致）'],
    ['no', '广播 IP（跨区广播）'],
  ],
  dualIsp: [
    ['yes', '双 ISP（高权重住宅/商用宽带）'],
    ['no', '非双 ISP（机房/单属性）'],
  ],
  riskFlag: [
    ['tor', 'Tor（洋葱网络）'],
    ['abuse', '滥用记录（Abuse）'],
    ['spam', '垃圾邮件源（Spam）'],
    ['bot', '恶意机器人（Bot）'],
    ['attacker', '攻击源（Attacker）'],
    ['threat', '威胁情报（Threat）'],
    ['proxy', '公开代理（Proxy）'],
    ['vpn', 'VPN'],
    ['residential_proxy', '住宅代理池（Residential Proxy）'],
    ['hosting', '机房托管（Hosting）'],
    ['crawler', '爬虫（Crawler）'],
  ],
};

const FIELD_PLACEHOLDERS = {
  name: '输入关键词，按 Enter 添加…',
  multiplier: '输入倍率数值，如 1 或 0.5，按 Enter 添加',
  riskScore: '请输入 0–100 的分数，按 Enter 添加',
};

const COMBO_PLACEHOLDERS = {
  regionCode: '搜索或选择地区（如 HK / 香港 / riben）…',
  source: '搜索或选择订阅来源…',
  grade: '选择 IP 质量评级…',
  ipType: '选择网络类型…',
  lineType: '搜索或选择线路标签…',
  aiSuitability: '选择 AI 使用建议…',
  native: '选择原生 / 广播属性…',
  dualIsp: '选择双 ISP 属性…',
  riskFlag: '搜索或选择风险信号…',
  status: '选择检测状态…',
  protocol: '选择节点协议…',
  asn: '搜索或选择 ASN…',
  isp: '搜索或选择运营商…',
  vendor: '搜索或选择托管商…',
};

function opsForField(field) {
  if (field === 'name') return nameOps;
  if (field === 'riskScore' || field === 'multiplier') return scoreOps;
  return sourceOps;
}

function defaultOpForField(field) {
  if (field === 'name') return 'contains';
  if (field === 'riskScore' || field === 'multiplier') return 'lte';
  return 'equals';
}

export const GLOBAL_QUALITY_PRESETS = Object.freeze([
  {
    id: 'none',
    label: '不按质量筛选',
    badge: '',
    desc: '只看报告，不因 IP 评级排除节点',
    clause: null,
  },
  {
    id: 'known-risk',
    label: '仅排除已知高风险',
    badge: '轻量',
    desc: '保留未评级、检测失败和免测节点',
    clause: qualityClause('exclude-high-risk', { allowUnknown: true, allowFailed: true }),
  },
  {
    id: 'exclude-high-risk',
    label: '排除高风险和未评级',
    badge: '推荐',
    desc: '保留纯净、正常、存疑和免测节点。排除检测失败的节点',
    clause: qualityClause('exclude-high-risk'),
  },
  {
    id: 'clean-moderate',
    label: '只保留纯净和正常',
    badge: '严格',
    desc: '保留纯净、正常和免测节点',
    clause: qualityClause('clean-moderate'),
  },
]);

// Keep old trees byte-for-byte until the user changes a quality setting.
const legacyWithFailures = JSON.stringify({ op: 'or', items: [
  term('grade', 'equals', ['clean', 'moderate']), term('status', 'equals', ['exempt', 'failed']),
] });

export function matchQualityPresetClause(node) {
  if (node?.op !== 'or') return null;
  const current = qualityOptions(node);
  if (current) return current.id;
  return legacyQualityPresetId(node);
}

function presetIn(tree) {
  if (matchQualityPresetClause(tree)) return tree;
  if (tree?.op === 'and') return tree.items.find(matchQualityPresetClause);
}

export function retentionOptions(tree) {
  const clause = presetIn(tree);
  const current = qualityOptions(clause);
  if (current) return current;
  // Older presets implicitly retained unmeasured nodes except in strict mode.
  const permissive = matchQualityPresetClause(clause) !== 'clean-moderate';
  return { id: matchQualityPresetClause(clause) || 'none', allowExempt: true, allowUnknown: permissive,
    allowFailed: permissive || JSON.stringify(clause) === legacyWithFailures };
}

export function detectQualityAllowFailed(tree) {
  return retentionOptions(tree).allowFailed;
}

export function detectQualityPreset(tree) {
  if (!presetIn(tree)) return 'none';
  const opts = retentionOptions(tree);
  if (opts.allowExempt) {
    if (opts.id === 'exclude-high-risk' && opts.allowUnknown && opts.allowFailed) return 'known-risk';
    if (opts.id === 'exclude-high-risk' && !opts.allowUnknown && !opts.allowFailed) return 'exclude-high-risk';
    if (opts.id === 'clean-moderate' && !opts.allowUnknown && !opts.allowFailed) return 'clean-moderate';
  }
  return 'custom';
}

export function qualityFilterSummary(tree) {
  const preset = presetIn(tree);
  if (preset) return describeRule(preset);
  return tree && (tree.op !== 'and' || tree.items.length)
    ? '未启用质量预设，自定义条件仍会生效'
    : '仅查看检测结果，未按 IP 质量筛选';
}

export function applyQualityPresetToDraft(draft, presetId, options) {
  const spec = GLOBAL_QUALITY_PRESETS.find(p => p.id === presetId) || GLOBAL_QUALITY_PRESETS[0];
  const tree = filterTree(draft);
  // Selecting a card restores its defaults. A checkbox edits just that exception.
  const targetClause = options
    ? qualityClause(spec.id === 'known-risk' ? 'exclude-high-risk' : spec.id, { ...retentionOptions(tree), ...options })
    : structuredClone(spec.clause);
  draft.qualityPreset = spec.id;
  draft.qualityClause = targetClause;
  draft.qualityAllowFailed = detectQualityAllowFailed(targetClause);
  const updateTree = root => {
    const items = root.op === 'and' ? [...root.items] : [root];
    const index = items.findIndex(matchQualityPresetClause);
    items.splice(index < 0 ? items.length : index, index < 0 ? 0 : 1, ...(targetClause ? [targetClause] : []));
    return { op: 'and', items };
  };
  if (draft.advanced && draft.advTree) {
    draft.advTree = updateTree(draft.advTree);
    draft.advRootLeaf = false;
  } else if (draft.tree) {
    draft.tree = updateTree(draft.tree);
  }
}

function formatFieldValue(field, value, sources = []) {
  if (field === 'source') return sources.find(([id]) => id === value)?.[1] ?? value;
  if (field === 'grade' && value === 'unknown') return '⚪ 未评级';
  if (field === 'grade' && value === 'exempt') return '🛡 免测';
  if (value === 'unknown' && field !== 'name') return '未知';
  if (field === 'multiplier') return value + 'x';
  const choices = ENUM_VALUE_CHOICES[field];
  if (choices) return choices.find(([id]) => id === value)?.[1] ?? value;
  return value;
}

export function openFilter(tree, group, legacy, parent) {
  const draft = {
    type: 'filter',
    group,
    legacy,
    parent,
    qualityPreset: 'none',
    qualityClause: null,
    qualityAllowFailed: detectQualityAllowFailed(tree),
    include: [],
    exclude: [],
    includeMode: 'words',
    excludeMode: 'words',
    sources: [],
    sourceMode: 'all',
    show: 'matched',
    advanced: false,
    pendingInputs: { include: '', exclude: '' },
    treeInputs: {},
    lastRemoved: null,
  };
  if (!tree) return draft;
  const directQuality = matchQualityPresetClause(tree);
  if (directQuality) {
    return { ...draft, qualityPreset: directQuality, qualityClause: tree, originalRule: structuredClone(tree) };
  }
  const source = tree.items?.find(item => item.field === 'source' && item.op === 'equals');
  const inc = tree.items?.find(item => item.field === 'name' && ['contains', 'regex'].includes(item.op));
  const exc = tree.items?.find(item => item.field === 'name' && ['not-contains', 'not-regex'].includes(item.op));
  const qualityItem = tree.items?.find(item => matchQualityPresetClause(item));
  const qualityPreset = qualityItem ? matchQualityPresetClause(qualityItem) : 'none';
  const qualityClause = qualityItem ?? null;
  if (tree.op !== 'and' || tree.items.length !== [source, inc, exc, qualityItem].filter(Boolean).length) {
    return { ...draft, qualityPreset, qualityClause, tree: structuredClone(tree) };
  }
  const basic = {
    ...draft,
    qualityPreset,
    qualityClause,
    sourceMode: source ? 'selected' : 'all',
    sources: [...(source?.values ?? [])],
    include: [...(inc?.values ?? [])],
    exclude: [...(exc?.values ?? [])],
    includeMode: inc?.op === 'regex' ? 'regex' : 'words',
    excludeMode: exc?.op === 'not-regex' ? 'regex' : 'words',
  };
  return { ...basic, originalRule: structuredClone(tree) };
}

export function filterTree(draft) {
  if (draft.type === 'complex' && draft.parent?.tree && !draft.parent.tree.items &&
      draft.tree.op === 'and' && draft.tree.items.length === 1 && !draft.tree.items[0].items) {
    return draft.tree.items[0];
  }
  if (draft.advanced && draft.advTree) {
    if (draft.advRootLeaf && draft.advTree.op === 'and' &&
        draft.advTree.items.length === 1 && !draft.advTree.items[0].items) {
      return draft.advTree.items[0];
    }
    return draft.advTree;
  }
  if (draft.tree) return draft.tree;
  if (draft.sourceMode === 'selected' && !draft.sources.length) throw new Error('E_FILTER_SOURCE');
  const original = matchQualityPresetClause(draft.originalRule) ? [draft.originalRule] : draft.originalRule?.items ?? [];
  const source = original.find(item => item.field === 'source');
  const sourceLeaf = draft.sourceMode !== 'selected' ? null : JSON.stringify(source?.values) === JSON.stringify(draft.sources)
    ? source : term('source', 'equals', draft.sources);
  const beforeQuality = original.find(item => matchQualityPresetClause(item));
  const targetClause = draft.qualityClause;
  const qualityLeaf = !targetClause
    ? null
    : (beforeQuality && JSON.stringify(beforeQuality) === JSON.stringify(targetClause) ? beforeQuality : structuredClone(targetClause));
  const replacements = [[source, sourceLeaf], [beforeQuality, qualityLeaf]];
  for (const [key, wordOp, regexOp] of [['include', 'contains', 'regex'], ['exclude', 'not-contains', 'not-regex']]) {
    const before = original.find(item => item.op === wordOp || item.op === regexOp);
    const regex = draft[key + 'Mode'] === 'regex';
    const op = regex ? regexOp : wordOp;
    const terms = draft[key].length === 1 && draft[key][0] === '' ? [] : draft[key];
    replacements.push([before, before?.op === op && JSON.stringify(before.values) === JSON.stringify(terms) ? before :
      terms.length ? term('name', op, terms) : null]);
  }
  const items = original.map(item => replacements.find(([before]) => before === item)[1]);
  items.push(...replacements.filter(([before]) => !before).map(([, after]) => after));
  const active = items.filter(Boolean);
  if (draft.originalRule && matchQualityPresetClause(draft.originalRule) &&
      active.length === 1 && active[0] === beforeQuality) {
    return draft.originalRule;
  }
  return draft.originalRule && Array.isArray(draft.originalRule.items) && active.length === original.length &&
    active.every((item, index) => item === original[index])
    ? draft.originalRule : { op: 'and', items: active };
}

export function openComplexFilter(draft) {
  const rule = structuredClone(filterTree(draft));
  return {
    ...structuredClone({ ...draft, parent: null, advanced: false, advTree: null }),
    type: 'complex',
    tree: rule.items ? rule : { op: 'and', items: [rule] },
    parent: draft,
  };
}

export function toggleAdvancedFilter(draft) {
  if (!draft.advanced) {
    let rule;
    try {
      rule = structuredClone(filterTree(draft));
    } catch {
      // If selected source mode has 0 sources selected, open empty AND tree so user can edit freely.
      rule = { op: 'and', items: [] };
    }
    draft.advRootLeaf = !rule.items;
    draft.advTree = rule.items && (draft.group || !matchQualityPresetClause(rule)) ? rule : { op: 'and', items: [rule] };
    draft.advanced = true;
    return;
  }
  const rule = structuredClone(filterTree(draft));
  draft.advanced = false;
  draft.advTree = null;
  draft.advRootLeaf = false;
  draft.treeInputs = {};
  const roundtrip = openFilter(rule, draft.group, draft.legacy, draft.parent);
  if (!roundtrip.tree) {
    try {
      if (JSON.stringify(filterTree(roundtrip)) === JSON.stringify(rule)) {
        Object.assign(draft, {
          tree: undefined,
          qualityPreset: roundtrip.qualityPreset,
          qualityClause: roundtrip.qualityClause,
          qualityAllowFailed: roundtrip.qualityAllowFailed,
          sourceMode: roundtrip.sourceMode,
          sources: roundtrip.sources,
          include: roundtrip.include,
          exclude: roundtrip.exclude,
          includeMode: roundtrip.includeMode,
          excludeMode: roundtrip.excludeMode,
          originalRule: roundtrip.originalRule,
        });
        return;
      }
    } catch {}
  }
  draft.tree = rule;
}

export function ensureUnifiedDraft(draft) {
  if (!draft) return draft;
  if (!draft.advanced || !draft.advTree) {
    toggleAdvancedFilter(draft);
  }
  if (!draft.advTree || !draft.advTree.items) {
    draft.advTree = draft.advTree ? { op: 'and', items: [draft.advTree] } : { op: 'and', items: [] };
  }
  return draft;
}

export function filterChoicesByQuery(choices, field, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return choices;
  const tokens = q.split(/\s+/).filter(Boolean);
  return choices.filter(([key, label]) => {
    const alias = (field === 'regionCode' || field === 'country' || field === 'declaredCountry')
      ? (REGION_SEARCH_ALIASES[key] ?? '')
      : '';
    const hay = `${key} ${label} ${alias}`.toLowerCase();
    return tokens.every(tok => hay.includes(tok));
  });
}

export function activeConditionTree(draft) {
  if (draft.type === 'complex') return draft.tree;
  if (draft.advanced && draft.advTree) return draft.advTree;
  return draft.tree ?? null;
}

export function leafCount(tree) {
  if (!tree) return 0;
  return tree.items ? tree.items.reduce((sum, child) => sum + leafCount(child), 0) : 1;
}

export function hasIncompleteTree(tree) {
  if (!tree) return false;
  if (tree.items) {
    return tree.items.some(child => child.items ? !child.items.length || hasIncompleteTree(child) : hasIncompleteTree(child));
  }
  return !Array.isArray(tree.values) || !tree.values.length || tree.values.some(value => value === '');
}

export function hasPendingEntryText(draft) {
  if (!draft) return false;
  const basic = Object.values(draft.pendingInputs ?? {}).some(value => value.length > 0);
  const tree = Object.values(draft.treeInputs ?? {}).some(value => value.length > 0);
  return basic || tree;
}

export function describeRule(tree, sources = []) {
  if (!tree) return '未启用 · 仅手动添加';
  const qualityId = matchQualityPresetClause(tree);
  if (qualityId) {
    const opts = retentionOptions(tree);
    if (detectQualityPreset(tree) === 'known-risk') return 'IP 质量：仅排除已知高风险' + (opts.allowExempt ? '' : '及免测节点');
    const extras = [opts.allowExempt && '免测', opts.allowFailed && '探测未通', opts.allowUnknown && '未评级'].filter(Boolean);
    const label = qualityId === 'none' ? '保留所有已评级节点' : GLOBAL_QUALITY_PRESETS.find(p => p.id === qualityId).label;
    return 'IP 质量：' + label + (extras.length ? '（含' + extras.join('与') + '）' : '');
  }
  if (tree.items) return tree.items.length
    ? '(' + tree.items.map(item => describeRule(item, sources)).join(tree.op === 'and' ? ' 且 ' : ' 或 ') + ')'
    : tree.op === 'and' ? '全部符合资格的节点' : '没有匹配条件';
  const operation = opsForField(tree.field).find(([op]) => op === tree.op)?.[1] ?? tree.op;
  const terms = tree.values.map(value => formatFieldValue(tree.field, value, sources));
  return (FIELD_LABELS[tree.field] ?? tree.field) + ' ' + operation + ' ' + terms.map(term => '「' + term + '」').join('、');
}

export function conditionAt(root, path) {
  return path === 'root' ? root : path.split('.').reduce((current, index) => current.items[Number(index)], root);
}

const valueInput = (field, value, label) =>
  `<textarea class="condition-input" rows="1" data-field="${field}" aria-label="${esc(label)}">\n${esc(value)}</textarea>`;

function valuesEditor(values, key, field, label, sources) {
  const visible = values.length ? values : [''];
  return visible.map((value, index) => {
    const control = field + (index ? ':' + index : '');
    const title = label + ' ' + (index + 1);
    const choices = sources && value && !sources.some(([id]) => id === value) ? [...sources, [value, value + '（未出现）']] : sources;
    return `<div class="row wrap">${choices ? select(control, value, title, [['', '选择来源'], ...choices])
      : valueInput(control, value, title)}
      ${b('删除此值', 'value-remove', key + ':' + index, 'ghost', !values.length)}</div>`;
  }).join('') + b('＋ 添加值', 'value-add', key, 'ghost', !values.length || values.length >= 50);
}

function conditions(tree, sources, path = 'root', depth = 0) {
  return `<div class="panelbox">
    <div class="row wrap">${select('logic:' + path, tree.op, '组合条件', [['and', '全部条件（AND）'], ['or', '任意条件（OR）']])}</div>
    ${tree.items.map((item, index) => {
      const key = path === 'root' ? String(index) : path + '.' + index;
      const choices = item.field === 'source' ? sources : (ENUM_VALUE_CHOICES[item.field] ?? null);
      const edit = item.items ? conditions(item, sources, key, depth + 1) :
        `<div class="row wrap my2">
          ${select('field:' + key, item.field, '条件字段', FIELD_OPTIONS)}
          ${select('operation:' + key, item.op, '匹配方式', opsForField(item.field))}
          <div class="grow">${valuesEditor(item.values, key, 'value:' + key, '匹配值', choices)}</div>
        </div>`;
      return `<div class="section">${edit}${b('删除条件', 'condition-remove', key, 'ghost')}</div>`;
    }).join('')}
    <div class="row wrap">${b('＋ 添加条件', 'condition-add', path, 'ghost')}
      ${depth < 2 ? b('＋ 添加条件组', 'condition-group', path, 'ghost') : ''}</div>
  </div>`;
}

export function filterContent(draft, sources, rows, error, impacts, diagnostics) {
  const matching = rows.filter(row => !row.reason).length;
  const displayed = rows.filter(row => draft.show === 'all' || (draft.show === 'matched' ? !row.reason : row.reason));
  const form = draft.type === 'complex' ? conditions(draft.tree, sources) : draft.tree
    ? `<div class="path">${esc(describeRule(draft.tree, sources))}</div>${b('编辑复杂条件', 'complex')}`
    : `<div class="section">
       <label class="label">节点来源</label>
       ${select('sourceMode', draft.sourceMode, '节点来源', [['all', '全部来源'], ['selected', '指定来源']])}
       ${draft.sourceMode === 'selected' ? `<div class="row wrap my2">${sources.map(([id, name]) =>
         b((draft.sources.includes(id) ? '✓ ' : '') + name, 'source-toggle', id, draft.sources.includes(id) ? 'on' : '')).join('')}</div>` : ''}
       <label class="label">名称包含</label>${select('includeMode', draft.includeMode, '包含匹配方式', modes)}
       ${valuesEditor(draft.include, 'include', 'include', '名称包含')}
       <label class="label">名称排除</label>${select('excludeMode', draft.excludeMode, '排除匹配方式', modes)}
       ${valuesEditor(draft.exclude, 'exclude', 'exclude', '名称排除')}
       <p class="small">按当前生效名称匹配，每个关键词或正则单独填写。</p>${b('编辑复杂条件', 'complex', '', 'ghost')}
       </div>`;
  return `${draft.legacy ? '<p class="path">当前使用旧方案的自动选择器。应用本面板的条件会替换该组的旧自动选择器。</p>' : ''}
    ${form}
    ${error ? `<div role="alert">${error}</div>` : ''}
    <div class="section"><div class="row wrap between"><h3>匹配结果</h3>
      ${select('show', draft.show, '筛选结果范围', [['matched', '符合条件'], ['unmatched', '未匹配'], ['all', '全部']])}</div>
      <p class="small">${matching} / ${rows.length} 个节点</p>
      ${displayed.map(row => `<div class="item"><span class="grow name">${esc(row.name)}</span><span class="small">${esc(row.reason || '符合条件')}</span></div>`).join('') || '<div class="empty">没有符合所选范围的节点</div>'}
    </div>
    ${impacts ? `<details class="refs" open><summary>分配与引用影响</summary>${impacts}</details>` : ''}
    ${diagnostics ? `<div class="section"><h3>配置检查</h3>${diagnostics}</div>` : ''}`;
}

function choicesForField(field, nodes, sources) {
  if (field === 'name' || field === 'riskScore' || field === 'multiplier') return null;
  if (field === 'source') {
    const counts = new Map();
    for (const node of nodes) {
      const list = Array.isArray(node.sources) && node.sources.length ? node.sources : (node.sourceId ? [node.sourceId] : []);
      for (const s of new Set(list)) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    return sources.map(([key, label]) => [key, label, counts.get(key) ?? 0]);
  }
  const choices = new Map(ENUM_VALUE_CHOICES[field]);
  const counts = new Map();
  for (const node of nodes) {
    const tokens = extractStructuredTokens(node, field);
    if (field === 'grade' && tokens?.includes('exempt')) continue;
    for (const value of new Set(tokens?.length ? tokens : field === 'riskFlag' ? [] : ['unknown'])) {
      if (!choices.has(value)) choices.set(value, formatFieldValue(field, value));
      counts.set(value, (counts.get(value) ?? 0) + 1);
    }
  }
  if (field !== 'riskFlag') choices.set('unknown', field === 'grade' ? '⚪ 未评级' : '未知');
  return [...choices].sort(([a], [b]) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
    .map(([key, label]) => [key, label, counts.get(key) ?? 0]);
}

export function comboMenuItemsHTML({ scope, path, field, values, rawChoices, query }) {
  const filtered = filterChoicesByQuery(rawChoices, field, query);
  if (!filtered.length) {
    return '<div class="combo-empty small">没有匹配的选项</div>';
  }
  return filtered.map(([id, label, count]) => {
    const selected = values.includes(id);
    return `<button type="button" class="combo-option${selected ? ' selected' : ''}" role="option" aria-selected="${selected ? 'true' : 'false'}"
      data-combo-opt="${esc(`${scope}:${path}`)}" data-opt-val="${esc(id)}">
      <span class="combo-check" aria-hidden="true">${selected ? '✓' : ''}</span>
      <span class="combo-label grow">${esc(label)}</span>
      ${count > 0 ? `<span class="combo-count">${count}</span>` : ''}
    </button>`;
  }).join('');
}

function unifiedTreeHTML(tree, scope, sources, treeInputs, nodes, { path = 'root', depth = 0, isGroup = false, openCombo = '', hidePresetClause = false } = {}) {
  if (tree.items) {
    const visibleEntries = tree.items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !(hidePresetClause && path === 'root' && matchQualityPresetClause(item)));
    const isRoot = path === 'root';
    const showLogic = !isRoot || visibleEntries.length >= 2 || tree.op === 'or';
    return `<div class="${isRoot ? 'rule-root' : 'tree-group rule-nested'}" data-rule-group="${esc(`${scope}:${path}`)}">
      ${showLogic ? `<div class="rule-group-head row between wrap">
        <div class="row wrap">
          <span class="small muted">${isRoot ? '以下条件' : '子条件组'}</span>
          ${select(`f-logic:${scope}:${path}`, tree.op, '条件组合逻辑', [['and', '全部满足（且）'], ['or', '满足任一（或）']])}
        </div>
        ${!isRoot ? b('移除条件组', 'f-cond-remove', `${scope}:${path}`, 'ghost danger sm') : ''}
      </div>` : ''}
      <div class="rule-list">
        ${visibleEntries.map(({ item, index }) => {
          const nextPath = isRoot ? String(index) : `${path}.${index}`;
          return unifiedTreeHTML(item, scope, sources, treeInputs, nodes, { path: nextPath, depth: depth + 1, isGroup, openCombo, hidePresetClause: false });
        }).join('')}
        ${!visibleEntries.length ? (isRoot
          ? `<div class="rule-empty small">${isGroup
            ? '未设置条件，默认匹配所有符合本组用途的节点。可按地区、名称或属性缩小范围。'
            : '还没有自定义条件。可按地区、名称或来源继续筛选。'}</div>`
          : '<div class="small pendingtext">空条件组：请添加条件或移除此条件组</div>') : ''}
      </div>
      ${isRoot ? `<div class="quick-add-bar" aria-label="快捷添加条件">
        ${QUICK_CONDITION_PRESETS.map(p => b(p.label, 'f-quick-add', `${scope}:${path}:${p.field}:${p.op}`, 'quick-pill sm')).join('')}
        ${b('＋ 嵌套条件组', 'f-cond-group', `${scope}:${path}`, 'ghost sm')}
      </div>` : `<div class="row wrap">
        ${b('＋ 添加条件', 'f-cond-add', `${scope}:${path}`, 'sm')}
        ${depth < 2 ? b('＋ 嵌套条件组', 'f-cond-group', `${scope}:${path}`, 'ghost sm') : ''}
      </div>`}
    </div>`;
  }

  const ops = opsForField(tree.field);
  const entryKey = path;
  const entryVal = treeInputs[entryKey] ?? '';
  const values = tree.values ?? [];
  const rawChoices = choicesForField(tree.field, nodes, sources);
  const fields = FIELD_OPTIONS.concat(legacyRegions.filter(([id]) => id === tree.field));
  const isNameRegex = tree.field === 'name' && (tree.op === 'regex' || tree.op === 'not-regex');
  const placeholder = rawChoices
    ? (COMBO_PLACEHOLDERS[tree.field] ?? '输入搜索或点击选择…')
    : (isNameRegex ? '输入 RE2JS 正则，按 Enter 添加…' : (FIELD_PLACEHOLDERS[tree.field] ?? '输入条件值，按 Enter 添加…'));
  const comboKey = `${scope}:${path}`;
  const isMenuOpen = Boolean(rawChoices && openCombo === comboKey);
  const quickNums = VALUE_QUICK_PRESETS[tree.field] ?? null;

  return `<div class="rule-row" data-rule-path="${esc(path)}">
    <div class="rule-row-head row wrap">
      ${select(`f-field:${scope}:${path}`, tree.field, '条件字段', fields, 'class="rule-field-select"')}
      ${select(`f-op:${scope}:${path}`, tree.op, '匹配关系', ops, 'class="rule-op-select"')}
      <span class="grow"></span>
      ${b('移除', 'f-cond-remove', `${scope}:${path}`, 'ghost danger sm')}
    </div>
    <div class="combo-wrap${isMenuOpen ? ' open' : ''}" data-combo-wrap="${esc(comboKey)}">
      <div class="chips-box combo-box" data-combo-box="${esc(comboKey)}">
        ${values.map((val, idx) => {
          const display = tree.field === 'source'
            ? (sources.find(([id]) => id === val)?.[1] ?? val + '（未出现）')
            : formatFieldValue(tree.field, val, sources);
          return `<span class="chip"><span class="mono">${esc(display)}</span><button type="button" data-act="f-tval-del" data-id="${esc(`${scope}:${path}:${idx}`)}" aria-label="移除 ${esc(display)}" title="移除">×</button></span>`;
        }).join('')}
        <div class="chip-entry">
          <input ${rawChoices ? 'type="text" role="combobox" aria-autocomplete="list" aria-expanded="' + (isMenuOpen ? 'true' : 'false') + '"' : (tree.field === 'name' ? 'type="text"' : 'type="number" min="0" step="any"')}
            data-field="f-tentry:${esc(scope)}:${esc(path)}"
            ${rawChoices ? `data-combo-input="${esc(comboKey)}" data-combo-field="${esc(tree.field)}"` : `data-chip-enter="f-tval-add:${esc(scope)}:${esc(path)}"`}
            value="${esc(entryVal)}"
            placeholder="${esc(values.length ? (rawChoices ? '继续搜索添加…' : '继续添加…') : placeholder)}"
            aria-label="${esc((FIELD_LABELS[tree.field] ?? tree.field) + '条件值')}"
            autocomplete="off">
          ${rawChoices
            ? `<button type="button" class="combo-caret" data-act="f-combo-toggle" data-id="${esc(comboKey)}" aria-label="展开或收起选项" tabindex="-1">${isMenuOpen ? '▴' : '▾'}</button>`
            : b('添加', 'f-tval-add', `${scope}:${path}`, 'ghost sm', !entryVal.length || values.length >= 50)}
        </div>
      </div>
      ${rawChoices && isMenuOpen ? `<div class="combo-menu" role="listbox" aria-multiselectable="true" data-combo-menu="${esc(comboKey)}">
        ${comboMenuItemsHTML({ scope, path, field: tree.field, values, rawChoices, query: entryVal })}
      </div>` : ''}
    </div>
    ${quickNums ? `<div class="row wrap small">
      <span class="muted">常用值：</span>
      ${quickNums.map(([val, label]) => b(label, 'f-tval-quick', `${scope}:${path}:${val}`, `ghost sm${values.includes(val) ? ' on' : ''}`)).join('')}
    </div>` : ''}
    ${!values.length && !entryVal.length ? '<span class="small pendingtext">请选择或输入至少一个值</span>' : ''}
  </div>`;
}

/**
 * Unified Condition Builder + Single-Box Searchable Multi-Select Combobox.
 * Eliminates the split between "basic text filter" and "advanced attribute filter" while
 * sharing the exact same underlying real condition tree and RE2JS / Core evaluation.
 */
export function inlineFilterHTML({ scope, draft, sources, choicesFor = [], rows, summaryNote = '', error, impacts, diagnostics, isGroup = false, detectionEnabled = true }) {
  ensureUnifiedDraft(draft);
  const matching = rows.filter(row => !row.reason).length;
  const displayed = rows.filter(row => draft.show === 'all' || (draft.show === 'matched' ? !row.reason : row.reason));
  const treeInputs = draft.treeInputs ?? {};
  const activeTree = activeConditionTree(draft);
  const currentQualityPreset = detectQualityPreset(activeTree);
  const hidePresetClause = !isGroup && presetIn(activeTree) && activeTree?.op === 'and';

  const qualityPresetBlock = !isGroup ? `
    <div class="filter-block" data-testid="global-quality-presets">
      <div class="row between wrap">
        <strong>按出口 IP 质量排除节点</strong>
        <span class="small muted">这些选项只筛选出口节点。「仅前置」节点仍需满足自定义条件。</span>
      </div>
      <div class="choice-cards cols-4" role="radiogroup" aria-label="按出口 IP 质量排除节点">
        ${GLOBAL_QUALITY_PRESETS.map(preset => {
          const active = currentQualityPreset === preset.id;
          return `<div role="radio" tabindex="0" aria-checked="${active ? 'true' : 'false'}"
            class="choice-card ${active ? 'active' : ''}" data-act="f-quality-preset" data-id="${esc(preset.id)}">
            <div class="row between wrap">
              <strong class="choice-title">${esc(preset.label)}</strong>
              ${preset.badge ? `<span class="badge ${preset.id === 'exclude-high-risk' ? 'good' : ''}">${esc(preset.badge)}</span>` : ''}
            </div>
            <div class="choice-desc small muted">${esc(preset.desc)}</div>
          </div>`;
        }).join('')}
      </div>
      ${currentQualityPreset === 'custom' && presetIn(activeTree) ? `<p class="small mt1">当前沿用旧版设置（${esc(describeRule(presetIn(activeTree)))}）。选择上方任一选项即可替换。</p>` : ''}
      ${!detectionEnabled && presetIn(activeTree) ? `<p class="small mt1">${!qualityOptions(presetIn(activeTree))
        ? 'IP 检测已关闭。旧版筛选仍按原规则执行，重新选择后将使用新设置。'
        : 'IP 检测已关闭。以上质量条件已暂停，开启检测后生效。'} 自定义条件仍会执行。</p>` : ''}
    </div>` : '';

  const previewCard = `<div class="card">
    <div class="card-head">
      <h3>匹配预览 · ${matching} / ${rows.length}</h3>
      ${select(`f-show:${scope}`, draft.show, '预览列表范围', [['matched', isGroup ? '仅匹配' : '仅保留'], ['unmatched', '仅排除'], ['all', '全部']])}
    </div>
    <div class="pad-sm stack-sm">
      <p class="small">${esc(summaryNote || (isGroup ? '仅统计符合当前组出站用途的可用节点；实际成员数还会受「固定在此组」与人工排除影响。' : '按当前暂存条件通过共享 Core 实时计算；应用后才更新当前编辑。'))}</p>
      <div class="preview-list">
        ${displayed.map(row => `<div class="preview-row">
          <span class="grow name">${esc(row.name)}${row.meta ? ` <span class="small">（${esc(row.meta)}）</span>` : ''}${row.source ? ` <span class="small">· ${esc(row.source)}</span>` : ''}</span>
          <span class="small ${row.reason ? 'pendingtext' : 'good-text'}">${esc(row.reason || row.keepLabel || (isGroup ? '匹配' : '保留'))}</span>
        </div>`).join('') || '<div class="empty">当前范围暂无节点</div>'}
      </div>
      ${impacts ? `<details class="refs"><summary>分配与引用影响</summary>${impacts}</details>` : ''}
    </div>
  </div>`;

  const lastUndo = draft.lastRemoved ? `<div class="filter-feedback" role="status">
    <span>已移除「${esc(draft.lastRemoved.display ?? draft.lastRemoved.value)}」</span>
    ${b('撤销移除', 'f-tval-undo', scope, 'ghost sm')}
  </div>` : '';

  return `<div class="filter-layout">
    <div class="stack">
      ${draft.legacy ? '<div class="path warn-banner">本组仍在使用旧版筛选规则。应用后，新条件会替换旧规则。</div>' : ''}
      ${qualityPresetBlock}
      <div class="filter-block">
        ${!isGroup ? '<div class="row between wrap"><strong>自定义筛选条件</strong><span class="small muted">可组合地区、名称、来源、检测状态等条件</span></div>' : ''}
        ${unifiedTreeHTML(activeTree, scope, sources, treeInputs, choicesFor, { isGroup, openCombo: draft.comboOpen || '', hidePresetClause })}
        ${lastUndo}
      </div>
      ${error ? `<div role="alert">${error}</div>` : ''}
      ${diagnostics ? `<div class="stack-sm">${diagnostics}</div>` : ''}
    </div>
    ${previewCard}
  </div>`;
}

export function getChoicesForField(field, nodes, sources) {
  return choicesForField(field, nodes, sources);
}

export function updateCondition(tree, field, value, global = false) {
  const [action, path, index] = field.split(':');
  const node = conditionAt(tree, path);
  if (global && action === 'logic' && path === 'root' && value === 'or' && presetIn(tree)) {
    // The visible selector controls only the custom conditions, never the hidden quality gate.
    const preset = presetIn(tree);
    tree.items = [preset, { op: 'or', items: tree.items.filter(item => item !== preset) }];
    return;
  }
  if (action === 'logic' || action === 'operation') node.op = value;
  if (action === 'field') Object.assign(node, { field: value, op: defaultOpForField(value), values: [] });
  if (action === 'value') node.values[Number(index ?? 0)] = value;
}
