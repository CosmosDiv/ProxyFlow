import { sourceIdsOf } from './resources.mjs';

const text = value => value.normalize('NFC').toLowerCase();

export function matchIndex(selector, node, tags = []) {
  const a = node.attributes ?? {};
  return selector.anyOf.findIndex(condition =>
    (!condition.countryIn || condition.countryIn.includes(a.country)) &&
    (!condition.ipTypeIn || condition.ipTypeIn.includes(a.ipType ?? 'unknown')) &&
    (condition.riskModel === undefined || a.riskModel === condition.riskModel) &&
    (condition.maxRisk === undefined || (a.riskModel === condition.riskModel &&
      Number.isFinite(a.riskScore) && a.riskScore <= condition.maxRisk)) &&
    (!condition.lineTypeIn || condition.lineTypeIn.includes(a.lineType)) &&
    (!condition.sourceIdIn || sourceIdsOf(node).some(source => condition.sourceIdIn.includes(source))) &&
    (!condition.protocolIn || condition.protocolIn.some(value => text(value) === text(node.protocol))) &&
    (!condition.nameContains || condition.nameContains.some(value => text(node.name).includes(text(value)))) &&
    (!condition.nameContainsExact || condition.nameContainsExact.some(value => node.name.includes(value))) &&
    (!condition.native || condition.native === (a.native ?? 'unknown')) &&
    (!condition.dualIsp || condition.dualIsp === (a.dualIsp ?? 'unknown')) &&
    (!condition.tagsAny || condition.tagsAny.some(value => tags.includes(value))) &&
    (!condition.tagsAll || condition.tagsAll.every(value => tags.includes(value))) &&
    (!condition.riskFlagsNone ||
      (Array.isArray(a.riskFlags) && condition.riskFlagsNone.every(value => !a.riskFlags.includes(value)))),
  );
}
