import { RE2JS } from 're2js';
import { sourceIdsOf } from './resources.mjs';

const folded = value => value.normalize('NFC').toLowerCase();
const only = (object, keys) => Object.keys(object).every(key => keys.includes(key));

const ALL_FIELDS = new Set([
  'name', 'source', 'regionCode', 'country', 'declaredCountry', 'protocol', 'status', 'aiSuitability', 'isp', 'asn',
  'grade', 'ipType', 'native', 'dualIsp', 'riskFlag', 'lineType', 'vendor', 'riskScore', 'multiplier',
]);
const STRUCTURED_TAG_FIELDS = new Set([
  'regionCode', 'country', 'declaredCountry', 'protocol', 'status', 'aiSuitability', 'isp', 'asn', 'grade', 'ipType', 'native', 'dualIsp', 'riskFlag', 'lineType', 'vendor',
]);

export function extractStructuredTokens(node, field) {
  const attrs = node?.attributes ?? {};
  const det = node?.detection;
  switch (field) {
    case 'regionCode': {
      const code = Object.hasOwn(attrs, 'regionCode') ? attrs.regionCode : attrs.country ?? attrs.declaredCountry;
      return code ? [code === 'UK' ? 'GB' : code] : [];
    }
    case 'protocol': return node.protocol ? [node.protocol] : [];
    case 'status': return [det?.status ?? 'unknown'];
    case 'asn': return attrs.asn ? [String(attrs.asn)] : [];
    case 'isp': return attrs.isp ? [attrs.isp] : [];
    case 'aiSuitability': return attrs.qualityProfile?.aiSuitability ? [attrs.qualityProfile.aiSuitability] : [];
    case 'country': {
      const c = typeof attrs.country === 'string' && attrs.country ? attrs.country : null;
      return c ? [c] : [];
    }
    case 'declaredCountry': {
      const c = typeof attrs.declaredCountry === 'string' && attrs.declaredCountry ? attrs.declaredCountry : null;
      return c ? [c] : [];
    }
    case 'grade': {
      if (det?.status === 'exempt') return ['exempt'];
      if (typeof attrs.grade === 'string' && attrs.grade) return [attrs.grade];
      return [];
    }
    case 'ipType': {
      const t = typeof attrs.ipType === 'string' && attrs.ipType && attrs.ipType !== 'unknown' ? attrs.ipType : null;
      return t ? [t] : [];
    }
    case 'native': {
      const n = attrs.native === 'yes' || attrs.native === 'no' ? attrs.native : null;
      return n ? [n] : [];
    }
    case 'dualIsp': {
      const d = attrs.dualIsp === 'yes' || attrs.dualIsp === 'no' ? attrs.dualIsp : null;
      return d ? [d] : [];
    }
    case 'riskFlag': {
      // Risk flags only establish a known (potentially empty) set when detection succeeded.
      if (det && det.status !== 'ok') return null;
      if (!Array.isArray(attrs.riskFlags)) return det?.status === 'ok' && Number.isFinite(attrs.riskScore) ? [] : null;
      return attrs.riskFlags.filter(v => typeof v === 'string' && v);
    }
    case 'lineType': {
      const out = [];
      if (typeof attrs.lineType === 'string' && attrs.lineType) out.push(attrs.lineType);
      if (Array.isArray(attrs.routes)) {
        for (const r of attrs.routes) if (typeof r === 'string' && r) out.push(r);
      }
      return out;
    }
    case 'vendor': {
      const v = typeof attrs.vendor === 'string' && attrs.vendor ? attrs.vendor : null;
      return v ? [v] : [];
    }
    default:
      return [];
  }
}

export function conditionPredicate(tree) {
  let remaining = 100;
  function visit(term, depth = 0) {
    if (!term || depth > 3 || --remaining < 0) throw new Error('E_FILTER_LIMIT');
    const { op, items, field, values } = term;
    if (op === 'and' || op === 'or') {
      if (!Array.isArray(items) || !only(term, ['op', 'items'])) throw new Error('E_FILTER_CONDITION');
      const children = items.map(child => visit(child, depth + 1));
      return node => op === 'and' ? children.every(child => child(node)) : children.some(child => child(node));
    }
    if (!only(term, ['field', 'op', 'values']) || !ALL_FIELDS.has(field) ||
        !Array.isArray(values) || !values.length || values.some(value => typeof value !== 'string' || !value.trim())) {
      throw new Error('E_FILTER_CONDITION');
    }
    if (field === 'riskScore' || field === 'multiplier') {
      if (op !== 'lte' && op !== 'gte') throw new Error('E_FILTER_CONDITION');
      const nums = values.map(v => Number(v.trim()));
      if (nums.some(n => !Number.isFinite(n) || n < 0 || (field === 'riskScore' && n > 100))) throw new Error('E_FILTER_CONDITION');
      return node => {
        const score = node.attributes?.[field];
        if (!Number.isFinite(score)) return false;
        return op === 'lte' ? nums.some(n => score <= n) : nums.some(n => score >= n);
      };
    }
    const negative = op.startsWith('not-');
    const mode = negative ? op.slice(4) : op;
    let test;
    if (mode === 'equals') {
      const keys = STRUCTURED_TAG_FIELDS.has(field)
        ? new Set(values.map(v => folded(v.trim())))
        : new Set(values);
      test = STRUCTURED_TAG_FIELDS.has(field)
        ? value => keys.has(folded(String(value)))
        : value => keys.has(value);
    } else if (field === 'name' && mode === 'contains') {
      const terms = values.map(folded);
      test = value => terms.some(term => folded(value).includes(term));
    } else if (field === 'name' && mode === 'regex') {
      let patterns;
      try {
        if (values.some(value => value.includes(String.fromCharCode(96)))) throw new Error();
        patterns = values.map(value => RE2JS.compile(value));
      } catch {
        throw new Error('E_FILTER_REGEX_UNSUPPORTED');
      }
      test = value => patterns.some(pattern => pattern.test(value));
    } else {
      throw new Error('E_FILTER_CONDITION');
    }
    return node => {
      if (field === 'source') {
        const sources = sourceIdsOf(node);
        // A negative claim needs known provenance for every admitted observation.
        return sources.length > 0 && (!negative || !node.sourceUnknown) && sources.some(test) !== negative;
      }
      if (STRUCTURED_TAG_FIELDS.has(field)) {
        const tokens = extractStructuredTokens(node, field);
        if (field === 'riskFlag') {
          // Unknown detection never establishes a positive or negative riskFlag claim.
          if (tokens === null) return false;
          return tokens.some(test) !== negative;
        }
        // Missing evidence matches only an explicit positive request for unknown.
        if (!tokens?.length) return !negative && test('unknown');
        return tokens.some(test) !== negative;
      }
      const value = node.name;
      // Unknown provenance never establishes either a positive or a negative source claim.
      return typeof value === 'string' && test(value) !== negative;
    };
  }
  return visit(tree);
}
