import { isRecord, writeConfig } from './data.mjs';
import { builtinNames } from './outbounds.mjs';
import { parseRuleEntry } from './references.mjs';
import { resolveLayout } from './workbench.mjs';

const PROVIDER_CHAIN_REGEX = '【链】$';
const PROVIDER_FRONT_REGEX = '【前】$';
const PROVIDER_CHAIN_AND_FRONT_REGEX = '【(?:链|前)】$';

const neutralizeProviderTagText = text => String(text ?? '')
  .replaceAll('【链】', '(链)')
  .replaceAll('【前】', '(前)')
  .replace(/,/g, '，');

const GRADE_EMOJI = Object.freeze({
  clean: '🟢',
  moderate: '🔵',
  elevated: '🟠',
  high_risk: '🔴',
  unknown: '⚪',
  exempt: '🛡',
});

const FIELD_ZH = Object.freeze({
  ipType: 'IP 类型（机房/家宽）',
  native: '原生/广播 IP',
  dualIsp: '双 ISP 属性',
  riskFlag: '具体风控信号',
  riskScore: '数值风控分',
  multiplier: '数值倍率范围',
  protocol: '代理协议类型',
  asn: 'ASN 编号',
  isp: 'ISP 组织全称',
  aiSuitability: 'AI 推荐度',
  status: '检测状态',
  grade: 'IP 质量评级',
  source: '订阅来源',
});

const escRe = value => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function boundaryAlt(tokens) {
  const clean = [...new Set(tokens.map(t => String(t ?? '').trim()).filter(Boolean))];
  if (!clean.length) return '';
  const needsBoundary = clean.every(t => /^[A-Za-z0-9._-]+$/.test(t));
  const body = clean.map(escRe).join('|');
  const inner = clean.length > 1 ? `(?:${body})` : body;
  return needsBoundary ? `(?:^|[\\s·|\\-/])${inner}(?:$|[\\s·|\\-/])` : inner;
}

function normalizeCountryTokens(values) {
  const out = [];
  for (const raw of values || []) {
    const code = String(raw || '').trim().toUpperCase();
    if (!code) continue;
    if (code === 'GB' || code === 'UK') out.push('UK', 'GB');
    else out.push(code);
  }
  return [...new Set(out)];
}

function translateLeaf(term, { nodeform, groupName, downgrades }) {
  const { field, op, values = [] } = term || {};
  if (!field || !Array.isArray(values) || !values.length) return null;
  const negative = String(op || '').startsWith('not-');
  const mode = negative ? String(op).slice(4) : String(op || '');

  const noteDowngrade = reason => downgrades.push({ group: groupName, reason });

  if (field === 'regionCode' || field === 'country' || field === 'declaredCountry') {
    const pat = boundaryAlt(normalizeCountryTokens(values));
    return pat ? { negative, pattern: pat } : null;
  }
  if (field === 'grade') {
    if (nodeform?.gradeDot === false) {
      noteDowngrade('未开启「名字前加评级色点」，无法按色点正则筛选 IP 质量评级');
      return null;
    }
    const emojis = values.map(v => GRADE_EMOJI[String(v || '').trim().toLowerCase()]).filter(Boolean);
    if (!emojis.length) {
      noteDowngrade('包含无法映射为色点的评级条件');
      return null;
    }
    return { negative, pattern: emojis.length > 1 ? `(?:${emojis.join('|')})` : emojis[0] };
  }
  if (field === 'lineType' || field === 'vendor') {
    const pat = boundaryAlt(values);
    return pat ? { negative, pattern: pat } : null;
  }
  if (field === 'source') {
    if (!nodeform?.showSource) {
      noteDowngrade('未开启「显示来源机场标识」，无法在 Provider 模板按订阅来源筛选');
      return null;
    }
    const aliases = nodeform.sourceAliases || {};
    const style = nodeform.sourceStyle || 'brackets';
    const pats = [];
    for (const src of values) {
      const alias = Object.hasOwn(aliases, src) ? aliases[src] : '';
      if (alias === '-') {
        noteDowngrade(`订阅「${src}」已设为隐藏标识（-），无法靠名称正则匹配`);
        continue;
      }
      const rawLabel = alias || nodeform.source || src;
      const label = neutralizeProviderTagText(rawLabel).trim();
      if (!label) continue;
      if (style === 'at') pats.push(escRe(`@${label}`));
      else if (style === 'plain') pats.push(boundaryAlt([label]));
      else pats.push(escRe(`[${label}]`));
    }
    if (!pats.length) return null;
    return { negative, pattern: pats.length > 1 ? `(?:${pats.join('|')})` : pats[0] };
  }
  if (field === 'name') {
    if (mode === 'contains') {
      const body = values.map(escRe).join('|');
      return { negative, pattern: values.length > 1 ? `(?:${body})` : body };
    }
    if (mode === 'equals') {
      const body = values.map(v => `^${escRe(v)}$`).join('|');
      return { negative, pattern: values.length > 1 ? `(?:${body})` : body };
    }
    if (mode === 'regex') {
      const body = values.map(v => `(?:${v})`).join('|');
      return { negative, pattern: values.length > 1 ? `(?:${body})` : `(?:${values[0]})` };
    }
  }
  noteDowngrade(`条件「${FIELD_ZH[field] ?? field}」不显示在节点名中，Provider 端无法用正则精确筛选`);
  return null;
}

function translateRuleToFilters(rule, { nodeform, groupName, downgrades }) {
  if (!rule || typeof rule !== 'object') return { filter: '', exclude: '' };
  const positives = [];
  const negatives = [];

  const handleGroup = (node, combineOp) => {
    if (!node) return;
    if (node.op === 'and' || node.op === 'or') {
      const items = Array.isArray(node.items) ? node.items : [];
      if (!items.length) return;
      if (node.op === 'and' && combineOp === 'and') {
        for (const child of items) handleGroup(child, 'and');
        return;
      }
      if (node.op === 'or') {
        const branchPats = [];
        let ok = true;
        for (const child of items) {
          if (child?.op === 'and' || child?.op === 'or') {
            ok = false;
            continue;
          }
          const leaf = translateLeaf(child, { nodeform, groupName, downgrades });
          if (!leaf || leaf.negative) {
            ok = false;
            continue;
          }
          branchPats.push(leaf.pattern);
        }
        if (!ok) {
          downgrades.push({ group: groupName, reason: '包含嵌套或负向 OR 组合条件，已按可识别分支近似翻译' });
        }
        if (branchPats.length) {
          positives.push(branchPats.length > 1 ? `(?:${branchPats.join('|')})` : branchPats[0]);
        }
        return;
      }
      downgrades.push({ group: groupName, reason: '包含多层嵌套条件组，已降级忽略该分支' });
      return;
    }
    const leaf = translateLeaf(node, { nodeform, groupName, downgrades });
    if (!leaf) return;
    if (leaf.negative) negatives.push(leaf.pattern);
    else positives.push(leaf.pattern);
  };

  handleGroup(rule, 'and');

  let filter = '';
  if (positives.length === 1) {
    filter = `(?i)${positives[0]}`;
  } else if (positives.length > 1) {
    // Mihomo supports lookahead. Wrap each branch so alternations/anchors stay isolated.
    filter = `(?i)${positives.map(p => `(?=.*(?:${p}))`).join('')}.+`;
  }
  const exclude = negatives.length
    ? `(?i)${negatives.length > 1 ? `(?:${negatives.join('|')})` : negatives[0]}`
    : '';
  return { filter, exclude };
}

function rewriteRuleTarget(rule, renames) {
  if (typeof rule !== 'string' || !renames.size) return rule;
  const parsed = parseRuleEntry(rule);
  if (!parsed.target || !renames.has(parsed.target)) return rule;
  const nextTarget = renames.get(parsed.target);
  const fields = rule.split(',');
  if (parsed.status === 'match') {
    if (fields.length >= 2) {
      fields[1] = fields[1].replace(parsed.target, nextTarget);
      return fields.join(',');
    }
    return `MATCH,${nextTarget}`;
  }
  if (parsed.status === 'rule') {
    // For commaRules (AND/OR/NOT/REGEX) target is the last field; for simpleRules target is field index 2 (after type,payload).
    const commaKinds = new Set(['AND', 'OR', 'NOT', 'SUB-RULE', 'DOMAIN-REGEX', 'PROCESS-NAME-REGEX', 'PROCESS-PATH-REGEX']);
    const targetIdx = commaKinds.has(parsed.kind) ? fields.length - 1 : 2;
    if (targetIdx >= 0 && targetIdx < fields.length && fields[targetIdx].trim() === parsed.target) {
      fields[targetIdx] = fields[targetIdx].replace(parsed.target, nextTarget);
      return fields.join(',');
    }
  }
  return rule;
}

function rewriteTunnels(tunnels, renames) {
  if (!Array.isArray(tunnels) || !renames.size) return tunnels;
  return tunnels.map(entry => {
    if (typeof entry === 'string') {
      const fields = entry.split(',');
      if (fields.length === 4 && renames.has(fields[3].trim())) {
        fields[3] = fields[3].replace(fields[3].trim(), renames.get(fields[3].trim()));
        return fields.join(',');
      }
      return entry;
    }
    if (isRecord(entry) && typeof entry.proxy === 'string' && renames.has(entry.proxy)) {
      return { ...entry, proxy: renames.get(entry.proxy) };
    }
    return entry;
  });
}

function rewriteListeners(listeners, renames) {
  if (!Array.isArray(listeners) || !renames.size) return listeners;
  return listeners.map(entry => {
    if (isRecord(entry) && typeof entry.proxy === 'string' && renames.has(entry.proxy)) {
      return { ...entry, proxy: renames.get(entry.proxy) };
    }
    return entry;
  });
}

function rewriteProviders(providers, renames) {
  if (!isRecord(providers) || !renames.size) return providers;
  const out = {};
  for (const [key, value] of Object.entries(providers)) {
    if (isRecord(value) && typeof value.proxy === 'string' && renames.has(value.proxy)) {
      out[key] = { ...value, proxy: renames.get(value.proxy) };
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Bake current ProxyFlow workbench structural group edits (layout, group additions/deletions/renames,
 * type/hidden overrides, and group/builtin fixed memberships) onto the base template, producing a
 * portable template without the static proxy list. Other template fields may contain credentials.
 */
export function buildPortableTemplate({ template, policy }) {
  if (!isRecord(template)) throw new Error('E_TEMPLATE_OBJECT');
  const baked = structuredClone(template);
  const hadStaticProxies = Array.isArray(baked.proxies) && baked.proxies.length > 0;
  delete baked.proxies;

  const workbench = policy?.workbench;
  const baseGroups = Array.isArray(template['proxy-groups']) ? template['proxy-groups'] : [];
  const layout = resolveLayout(baseGroups, workbench?.layout, () => {});
  const renames = layout.renames;
  const validGroupNames = new Set(layout.groups.map(group => group.name));
  const isStructuralRef = ref => typeof ref === 'string' && (validGroupNames.has(ref) || builtinNames.has(ref));

  let strippedNodeRefs = 0;
  let renamedCount = 0;
  for (const [from, to] of renames) {
    if (from !== to) renamedCount++;
  }

  const mapRef = ref => (typeof ref === 'string' ? (renames.get(ref) ?? ref) : ref);
  const bakedGroups = layout.groups.map(group => {
    const next = { ...group };
    const membership = workbench?.memberships?.[group.name];
    const sourceRefs = Array.isArray(membership?.fixed)
      ? membership.fixed
      : (Array.isArray(group.proxies) ? group.proxies : []);

    const structural = [];
    const seen = new Set();
    for (const rawRef of sourceRefs) {
      const mapped = mapRef(rawRef);
      if (isStructuralRef(mapped) && mapped !== group.name) {
        if (!seen.has(mapped)) {
          seen.add(mapped);
          structural.push(mapped);
        }
      } else if (typeof rawRef === 'string') {
        strippedNodeRefs++;
      }
    }

    // Respect relative ordering of structural refs if the user customized order in workbench.
    if (Array.isArray(membership?.order) && membership.order.length && structural.length > 1) {
      const ranks = new Map(membership.order.map((ref, idx) => [mapRef(ref), idx]));
      structural.sort((a, b) => {
        const ra = ranks.get(a) ?? Infinity;
        const rb = ranks.get(b) ?? Infinity;
        return ra === rb ? 0 : ra - rb;
      });
    }

    if (structural.length) next.proxies = structural;
    else delete next.proxies;

    if (typeof next['default-selected'] === 'string') {
      const mappedDefault = mapRef(next['default-selected']);
      if (structural.includes(mappedDefault)) next['default-selected'] = mappedDefault;
      else delete next['default-selected'];
    }
    if (typeof next['empty-fallback'] === 'string') {
      const mappedFallback = mapRef(next['empty-fallback']);
      if (builtinNames.has(mappedFallback)) next['empty-fallback'] = mappedFallback;
      else delete next['empty-fallback'];
    }
    if (next.hidden === false) delete next.hidden;
    return next;
  });

  baked['proxy-groups'] = bakedGroups;

  if (renames.size) {
    if (Array.isArray(baked.rules)) {
      baked.rules = baked.rules.map(rule => rewriteRuleTarget(rule, renames));
    }
    if (isRecord(baked['sub-rules'])) {
      const nextSub = {};
      for (const [branch, list] of Object.entries(baked['sub-rules'])) {
        nextSub[branch] = Array.isArray(list) ? list.map(rule => rewriteRuleTarget(rule, renames)) : list;
      }
      baked['sub-rules'] = nextSub;
    }
    if (Array.isArray(baked.listeners)) baked.listeners = rewriteListeners(baked.listeners, renames);
    if (Array.isArray(baked.tunnels)) baked.tunnels = rewriteTunnels(baked.tunnels, renames);
    if (isRecord(baked['rule-providers'])) baked['rule-providers'] = rewriteProviders(baked['rule-providers'], renames);
    if (isRecord(baked['proxy-providers'])) baked['proxy-providers'] = rewriteProviders(baked['proxy-providers'], renames);
  }

  const header = [
    '# ProxyFlow 结构模板 YAML（已合并当前策略组结构与引用）',
    '# 已移除节点列表。原模板可能含密钥、认证信息和地址，分享前请检查。',
    '',
  ].join('\n');

  return {
    config: baked,
    yaml: header + writeConfig(baked),
    summary: {
      groupCount: bakedGroups.length,
      renamedCount,
      strippedNodeRefs,
      hadStaticProxies,
    },
  };
}

function combineOrRegex(parts) {
  const clean = parts.map(p => String(p || '').trim()).filter(Boolean);
  if (!clean.length) return '';
  const hasCaseInsensitive = clean.some(p => p.startsWith('(?i)'));
  const stripped = clean.map(p => (p.startsWith('(?i)') ? p.slice(4) : p));
  const body = stripped.length > 1 ? stripped.map(p => `(?:${p})`).join('|') : stripped[0];
  return hasCaseInsensitive ? `(?i)${body}` : body;
}

function collectRegionPatterns(rule, out = []) {
  if (!rule || typeof rule !== 'object') return out;
  if (rule.op === 'and' || rule.op === 'or') {
    for (const child of Array.isArray(rule.items) ? rule.items : []) collectRegionPatterns(child, out);
    return out;
  }
  const mode = String(rule.mode || rule.op || '').toLowerCase();
  if (mode === 'not_in' || mode === 'not_equals' || mode === 'not_contains' || rule.negate === true) return out;
  if (['regionCode', 'country', 'declaredCountry'].includes(rule.field)) {
    const rawValues = Array.isArray(rule.values) ? rule.values : (rule.value !== undefined ? [rule.value] : []);
    const tokens = normalizeCountryTokens(rawValues);
    if (tokens.length) {
      const pat = boundaryAlt(tokens);
      if (pat) out.push(pat);
    }
  }
  return out;
}

function testProviderOverlap(rePattern, sampleText) {
  try {
    return new RegExp(rePattern, 'i').test(sampleText);
  } catch {
    return false;
  }
}

/**
 * Build a portable Mihomo Provider Template YAML (e.g. for Surfing Magisk / fixed-config clients
 * that pull a single `mode=provider` pure `proxies:` YAML via `proxy-providers`).
 * - Preserves all base template DNS/TUN/rules and workbench structural group edits.
 * - Translates ProxyFlow group rules (country, gradeDot, lineType, vendor, source, name) into
 *   Mihomo `use` / `filter` / `exclude-filter`, isolating `【链】$` chain lines & `【前】$`
 *   front-only nodes to eliminate dependency cycles and prevent collisions with user `[简称]`.
 * - Transparently reports any non-translatable hidden attributes, per-group manual node overrides,
 *   or naming-vs-regex semantic overlaps in `downgrades` and the YAML header comment.
 */
export function buildProviderTemplate({
  template,
  policy,
  providerName = 'proxy1',
  providerUrl = 'https://gist.githubusercontent.com/YOUR_USER/YOUR_GIST_ID/raw/proxyflow-provider.yaml',
  providerPath = './proxies/proxyflow-provider.yaml',
  interval = 86400,
}) {
  const base = buildPortableTemplate({ template, policy });
  const baked = structuredClone(base.config);
  const workbench = policy?.workbench ?? {};
  const nodeform = workbench.engine?.nodeform ?? {};
  const derivedIds = new Set(Object.keys(workbench.derived ?? {}));
  const frontGroups = new Set(Array.isArray(workbench.groupRoles) ? workbench.groupRoles : []);
  const groupsPolicy = policy?.groups ?? {};
  const memberships = workbench.memberships ?? {};

  const downgrades = [];
  const seenOverlap = new Set();
  const namingLabels = [];
  if (nodeform?.showSource) {
    const style = nodeform.sourceStyle || 'brackets';
    const wrap = label => (style === 'at' ? `@${label}` : style === 'plain' ? label : `[${label}]`);
    for (const [src, rawAlias] of Object.entries(nodeform.sourceAliases || {})) {
      const alias = String(rawAlias || '').trim();
      if (!alias || alias === '-') continue;
      namingLabels.push({ kind: '来源简称', label: alias, sample: ` ${wrap(alias)} `, src });
    }
    if (typeof nodeform.source === 'string' && nodeform.source.trim()) {
      const alias = nodeform.source.trim();
      namingLabels.push({ kind: '来源覆盖名', label: alias, sample: ` ${wrap(alias)} ` });
    }
  }
  if (Array.isArray(nodeform?.manualMappings)) {
    for (const entry of nodeform.manualMappings) {
      const cleanTag = String(entry?.key || '').trim();
      if (cleanTag) namingLabels.push({ kind: '自定义标签', label: cleanTag, sample: ` ${cleanTag} ` });
    }
  }
  if (typeof nodeform?.defaultTags === 'string' && nodeform.defaultTags.trim()) {
    for (const part of nodeform.defaultTags.split(/[,，|\s]+/)) {
      const cleanTag = part.trim();
      if (cleanTag) namingLabels.push({ kind: '默认标签', label: cleanTag, sample: ` ${cleanTag} ` });
    }
  }
  const manualRenameCount = Object.values(workbench.names || {}).filter(v => typeof v === 'string' && v.trim()).length;
  if (manualRenameCount > 0) {
    downgrades.push({
      group: '全局命名',
      reason: `存在 ${manualRenameCount} 个单节点手工改名：若改名后不含地区或色点特征，纯节点端可能无法靠正则归入对应组（完整 YAML 端不受影响）`,
    });
  }
  let providerGroupCount = 0;
  let chainGroupCount = 0;

  baked['proxy-providers'] = {
    [providerName]: {
      type: 'http',
      url: providerUrl,
      path: providerPath,
      interval,
      'health-check': {
        enable: true,
        url: 'https://cp.cloudflare.com/generate_204',
        interval: 300,
      },
    },
  };

  baked['proxy-groups'] = (baked['proxy-groups'] ?? []).map(group => {
    const next = { ...group };
    const name = next.name;
    const isFrontGroup = frontGroups.has(name);
    const setting = Object.hasOwn(groupsPolicy, name) ? groupsPolicy[name] : null;
    const membership = Object.hasOwn(memberships, name) ? memberships[name] : null;
    const rule = membership?.rule ?? null;
    const manualIncludes = [...(setting?.include ?? []), ...(setting?.members ?? [])];
    const manualExcludes = setting?.exclude ?? [];
    const pinnedList = membership?.pinned ?? [];

    const hasDerivedManual = manualIncludes.some(id => derivedIds.has(id));
    const hasNormalManual = manualIncludes.some(id => !derivedIds.has(id));
    const hasRule = Boolean(rule && typeof rule === 'object');
    const hasStructural = Array.isArray(next.proxies) && next.proxies.length > 0;

    if (manualExcludes.length) {
      downgrades.push({ group: name, reason: `组内单点人工排除了 ${manualExcludes.length} 个特定节点（仅完整 YAML 端生效）` });
    }
    if (pinnedList.length) {
      downgrades.push({ group: name, reason: `组内置顶了 ${pinnedList.length} 个节点（Provider 端统一按 IP 质量顺序排列）` });
    }
    if (hasNormalManual && !hasRule && !hasDerivedManual && !isFrontGroup) {
      // Dynamic providers cannot select a stable node ID. Never silently widen a manual allowlist.
      downgrades.push({ group: name, reason: '无法按节点 ID 保留手选成员，仅保留固定成员，空组使用 REJECT' });
      if (!hasStructural) next.proxies = ['REJECT'];
      return next;
    }
    if (hasNormalManual && !isFrontGroup) {
      downgrades.push({ group: name, reason: `包含 ${manualIncludes.filter(id => !derivedIds.has(id)).length} 个单点手动加入节点（配套配置仅保留筛选规则匹配的成员，仅完整 YAML 端精确保留）` });
    }

    // Pure composite group (only fixed child groups/builtins, no auto-rule, no manual nodes/lines)
    if (!hasRule && !hasDerivedManual && !hasNormalManual && !isFrontGroup && hasStructural) {
      return next;
    }

    // Intentionally empty group (no auto-rule, no manual nodes/lines, no structural fixed members):
    // emit explicit REJECT to stay consistent with Full YAML instead of pulling all provider nodes unfiltered.
    if (!hasRule && !hasDerivedManual && !hasNormalManual && !hasStructural) {
      next.proxies = ['REJECT'];
      if (setting?.critical || setting?.emptyAction === 'fail') {
        downgrades.push({ group: name, reason: '动态节点池无法阻止客户端更新，空组将使用 REJECT 拒绝连接' });
      }
      return next;
    }

    // With no provider matches Mihomo otherwise selects COMPATIBLE (direct).
    next['empty-fallback'] = 'REJECT';
    if (setting?.critical || setting?.emptyAction === 'fail') {
      downgrades.push({ group: name, reason: '动态节点池无法阻止客户端更新，空组将使用 REJECT 拒绝连接' });
    }

    // Chain group (holds derived chain lines without auto-rule)
    if (hasDerivedManual && !hasRule && !isFrontGroup) {
      downgrades.push({ group: name, reason: '配套配置会匹配全部链式线路，无法只保留手选线路' });
      next.use = [providerName];
      next.filter = PROVIDER_CHAIN_REGEX;
      providerGroupCount++;
      chainGroupCount++;
      return next;
    }

    // Front-only group
    if (isFrontGroup) {
      if (hasNormalManual) downgrades.push({ group: name, reason: hasRule
        ? '前置组只按名称筛选，无法保留手选成员'
        : '配套配置会匹配全部前置专用节点，无法只保留手选成员' });
      next.use = [providerName];
      const translated = hasRule ? translateRuleToFilters(rule, { nodeform, groupName: name, downgrades }) : { filter: '', exclude: '' };
      next.filter = translated.filter || PROVIDER_FRONT_REGEX;
      next['exclude-filter'] = combineOrRegex([PROVIDER_CHAIN_REGEX, translated.exclude]);
      providerGroupCount++;
      return next;
    }

    // Normal node-holding group (auto-rule, or manual normal nodes, or empty node-shell group)
    next.use = [providerName];
    const translated = hasRule ? translateRuleToFilters(rule, { nodeform, groupName: name, downgrades }) : { filter: '', exclude: '' };
    if (hasRule && namingLabels.length) {
      const regionPats = collectRegionPatterns(rule);
      for (const pat of regionPats) {
        for (const item of namingLabels) {
          const dedupKey = `${name}\0${item.kind}\0${item.label}`;
          if (seenOverlap.has(dedupKey)) continue;
          if (testProviderOverlap(pat, item.sample)) {
            seenOverlap.add(dedupKey);
            downgrades.push({
              group: name,
              reason: `${item.kind}「${item.label}」与本组地区正则重叠，纯节点端可能把含该标识的其他地区节点也纳入本组（完整 YAML 端不受影响）`,
            });
          }
        }
      }
    }
    if (hasRule && !translated.filter && !translated.exclude && rule.items?.length !== 0) {
      delete next.use;
      if (!hasStructural) next.proxies = ['REJECT'];
      downgrades.push({ group: name, reason: '无法转换筛选条件，已停用该组的动态节点，空组使用 REJECT' });
      return next;
    }
    if (translated.filter) next.filter = translated.filter;
    next['exclude-filter'] = combineOrRegex([PROVIDER_CHAIN_AND_FRONT_REGEX, translated.exclude]);
    providerGroupCount++;
    return next;
  });

  const headerLines = [
    '# ProxyFlow Provider 离线模板 YAML（适用于 Surfing Magisk 等固定配置拉取节点客户端）',
    '# 使用方法：将下方 proxy-providers.proxy1.url 替换为你的 ProxyFlow Provider（mode=provider）Gist 订阅链接。',
    '# 已移除节点列表。原模板可能含密钥、认证信息和地址，分享前请检查。',
    '# 链式线路通过末尾 【链】 隔离，普通组自动排除末尾 【链】 与 【前】 防止循环且不与 [简称] 冲突。',
  ];
  if (downgrades.length) {
    headerLines.push('#');
    headerLines.push(`# 注意：以下 ${downgrades.length} 项精细设置无法仅靠名称正则表达，已在 Provider 端自动降级（完整 YAML 端仍 100% 生效）：`);
    for (const item of downgrades.slice(0, 20)) {
      headerLines.push(`# - [${item.group}] ${item.reason}`);
    }
    if (downgrades.length > 20) headerLines.push(`# - ... 其余 ${downgrades.length - 20} 项`);
  }
  headerLines.push('');

  return {
    config: baked,
    yaml: headerLines.join('\n') + writeConfig(baked),
    downgrades,
    summary: {
      ...base.summary,
      providerGroupCount,
      chainGroupCount,
      downgradeCount: downgrades.length,
    },
  };
}
