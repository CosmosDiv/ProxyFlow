// A preset is a regular condition tree. Only this exact shape is suspended
// with detection, so upgrades leave legacy rules and custom conditions intact.
const grades = {
  none: ['clean', 'moderate', 'elevated', 'high_risk'],
  'exclude-high-risk': ['clean', 'moderate', 'elevated'],
  'clean-moderate': ['clean', 'moderate'],
};

const term = (field, op, values) => ({ field, op, values });
const legacyPermissive = JSON.stringify({ op: 'or', items: [
  term('grade', 'not-equals', ['high_risk']), term('grade', 'equals', ['unknown']),
] });
const legacyStrict = values => JSON.stringify({ op: 'or', items: [
  term('grade', 'equals', ['clean', 'moderate']), term('status', 'equals', values),
] });
const legacyClean = legacyStrict(['exempt']);
const legacyWithFailures = legacyStrict(['exempt', 'failed']);

export function legacyQualityPresetId(node) {
  if (node?.op !== 'or') return null;
  const serialized = JSON.stringify(node);
  if (serialized === legacyPermissive) return 'exclude-high-risk';
  return serialized === legacyClean || serialized === legacyWithFailures ? 'clean-moderate' : null;
}

export function isQualityPresetClause(node) {
  return Boolean(qualityOptions(node) || legacyQualityPresetId(node));
}

export function qualityClause(id, { allowFailed = false, allowUnknown = false, allowExempt = true } = {}) {
  if (id === 'none' && allowFailed && allowUnknown && allowExempt) return null;
  const accepted = [...grades[id]];
  if (allowUnknown) accepted.push('unknown');
  const items = [{ op: 'and', items: [
    { field: 'status', op: 'not-equals', values: ['failed', 'exempt'] },
    { field: 'grade', op: 'equals', values: accepted },
  ] }];
  const exceptions = [];
  if (allowExempt) exceptions.push('exempt');
  if (allowFailed) exceptions.push('failed');
  if (exceptions.length) items.push({ field: 'status', op: 'equals', values: exceptions });
  return { op: 'or', items };
}

export function qualityOptions(clause) {
  if (clause?.op !== 'or') return;
  const accepted = clause.items?.[0]?.items?.[1]?.values;
  if (!Array.isArray(accepted)) return;
  const exceptions = clause.items[1]?.values ?? [];
  if (!Array.isArray(exceptions)) return;
  const id = accepted.includes('high_risk') ? 'none' : accepted.includes('elevated') ? 'exclude-high-risk' : 'clean-moderate';
  const options = { id, allowFailed: exceptions.includes('failed'), allowExempt: exceptions.includes('exempt'),
    allowUnknown: accepted.includes('unknown') };
  if (JSON.stringify(qualityClause(id, options)) === JSON.stringify(clause)) return options;
}

export function isUnmeasuredSnapshot(snapshot) {
  const nodes = snapshot?.nodes;
  if (!Array.isArray(nodes) || !nodes.length) return false;
  const measurable = nodes.filter(n => !n?.autoReason && n?.detection?.status !== 'exempt');
  return measurable.length > 0 && measurable.every(n => !n?.detection?.status || n.detection.status === 'unknown');
}

export function effectiveGlobalRule(settings) {
  const rule = settings?.globalRule;
  if (!rule || settings.engine?.enableIPLens !== false) return rule;
  if (qualityOptions(rule)) return;
  if (rule.op !== 'and' || !Array.isArray(rule.items)) return rule;
  const items = rule.items.filter(item => !qualityOptions(item));
  if (items.length === rule.items.length) return rule;
  return items.length ? { op: 'and', items } : undefined;
}

// Front-only transit hops (`role === 'front'`) never serve as final exit IPs;
// they obey custom global filters (source, name, region, etc.) without being
// dropped by exit-IP quality presets.
export function frontGlobalRule(settings) {
  const rule = effectiveGlobalRule(settings);
  if (!rule) return rule;
  if (isQualityPresetClause(rule)) return undefined;
  if (rule.op !== 'and' || !Array.isArray(rule.items)) return rule;
  const items = rule.items.filter(item => !isQualityPresetClause(item));
  if (items.length === rule.items.length) return rule;
  return items.length ? { op: 'and', items } : undefined;
}
