const zhPinyinCollator = new Intl.Collator('zh-Hans-CN', { sensitivity: 'base', numeric: true });
const LEADING_NODE_DECOR_RE = /^(?:[\u{1F1E6}-\u{1F1FF}]{2}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]|[\s·|｜\-_•●○◆◇★☆])+/u;
const PINYIN_ANCHORS = [
  ['A', '阿'], ['B', '芭'], ['C', '擦'], ['D', '搭'], ['E', '蛾'], ['F', '发'],
  ['G', '噶'], ['H', '哈'], ['J', '击'], ['K', '喀'], ['L', '垃'], ['M', '妈'],
  ['N', '拿'], ['O', '哦'], ['P', '啪'], ['Q', '期'], ['R', '然'], ['S', '撒'],
  ['T', '塌'], ['W', '挖'], ['X', '昔'], ['Y', '压'], ['Z', '匝'],
];

export const GRADE_SORT_RANK = Object.freeze({
  exempt: 0,
  clean: 1,
  moderate: 2,
  elevated: 3,
  high_risk: 4,
  unknown: 5,
});

export function nodeSortKey(name) {
  const raw = String(name ?? '').normalize('NFKC').trim();
  if (!raw) return '';
  const stripped = raw.replace(LEADING_NODE_DECOR_RE, '').trim();
  return stripped || raw;
}

export function sortInitialLetter(text) {
  const ch = [...String(text ?? '')][0] ?? '';
  if (!ch) return '~';
  if (/^[A-Za-z]$/.test(ch)) return ch.toUpperCase();
  if (/^[0-9]$/.test(ch)) return '0';
  if (/^[\u4E00-\u9FFF]$/.test(ch)) {
    let letter = 'A';
    for (const [l, anchor] of PINYIN_ANCHORS) {
      if (zhPinyinCollator.compare(ch, anchor) >= 0) letter = l;
      else break;
    }
    return letter;
  }
  return '~';
}

export function compareAlphaNames(nameA, nameB, keyA = '', keyB = '') {
  const na = String(nameA ?? '');
  const nb = String(nameB ?? '');
  const ka = nodeSortKey(na);
  const kb = nodeSortKey(nb);
  const la = sortInitialLetter(ka);
  const lb = sortInitialLetter(kb);
  if (la !== lb) return la < lb ? -1 : 1;
  const primary = zhPinyinCollator.compare(ka, kb);
  if (primary !== 0) return primary;
  const secondary = zhPinyinCollator.compare(na, nb);
  if (secondary !== 0) return secondary;
  return String(keyA ?? '').localeCompare(String(keyB ?? ''));
}

export function gradeSortRank(item) {
  if (item?.detection?.status === 'exempt' || item?.attributes?.grade === 'exempt') return GRADE_SORT_RANK.exempt;
  const g = item?.attributes?.grade;
  return Object.hasOwn(GRADE_SORT_RANK, g) ? GRADE_SORT_RANK[g] : GRADE_SORT_RANK.unknown;
}

export function sortNodesForList(
  nodes,
  mode = 'alpha',
  nameOf = item => item?.currentName ?? item?.name ?? '',
  sourceOf = item => item?.sourceId ?? '',
) {
  const list = Array.isArray(nodes) ? [...nodes] : [];
  if (mode === 'original' || list.length < 2) return list;
  const compareAlpha = (a, b) => compareAlphaNames(nameOf(a), nameOf(b), a?.key ?? a?.id ?? '', b?.key ?? b?.id ?? '');
  if (mode === 'grade') {
    return list.sort((a, b) => {
      const dr = gradeSortRank(a) - gradeSortRank(b);
      if (dr !== 0) return dr;
      const sa = Number.isFinite(a?.attributes?.riskScore) ? a.attributes.riskScore : 999;
      const sb = Number.isFinite(b?.attributes?.riskScore) ? b.attributes.riskScore : 999;
      if (sa !== sb) return sa - sb;
      return compareAlpha(a, b);
    });
  }
  if (mode === 'source') {
    return list.sort((a, b) => {
      const ds = zhPinyinCollator.compare(String(sourceOf(a) ?? ''), String(sourceOf(b) ?? ''));
      return ds !== 0 ? ds : compareAlpha(a, b);
    });
  }
  return list.sort(compareAlpha);
}

const compareCodePoints = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function sortMemberNames(names, mode, resolveNode = () => null) {
  const list = Array.isArray(names) ? [...names] : [];
  if (!mode || mode === 'original' || list.length < 2) return list;
  if (mode === 'name') return list.sort(compareCodePoints);
  if (mode === 'alpha') {
    return list.sort((a, b) => compareAlphaNames(a, b, resolveNode(a)?.id ?? a, resolveNode(b)?.id ?? b));
  }
  if (mode === 'grade') {
    return list.sort((a, b) => {
      const na = resolveNode(a);
      const nb = resolveNode(b);
      const dr = gradeSortRank(na) - gradeSortRank(nb);
      if (dr !== 0) return dr;
      const sa = Number.isFinite(na?.attributes?.riskScore) ? na.attributes.riskScore : 999;
      const sb = Number.isFinite(nb?.attributes?.riskScore) ? nb.attributes.riskScore : 999;
      if (sa !== sb) return sa - sb;
      return compareAlphaNames(a, b, na?.id ?? a, nb?.id ?? b);
    });
  }
  if (mode === 'source') {
    return list.sort((a, b) => {
      const na = resolveNode(a);
      const nb = resolveNode(b);
      const sa = String(na?.sourceId ?? na?.sourceIds?.[0] ?? '');
      const sb = String(nb?.sourceId ?? nb?.sourceIds?.[0] ?? '');
      const ds = zhPinyinCollator.compare(sa, sb);
      return ds !== 0 ? ds : compareAlphaNames(a, b, na?.id ?? a, nb?.id ?? b);
    });
  }
  return list;
}
