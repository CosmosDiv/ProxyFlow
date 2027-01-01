import { isRecord } from './data.mjs';
import { effectiveNodeId } from './resources.mjs';

export function applyChains({ nodes, ids, groups, policy, report, inactive = new Set(), pauseMissing = false, renameDialer = name => name }) {
  const dialers = new Map();
  const { defaults = [], overrides = {} } = policy.chains ?? {};
  const reportedMissingGroups = new Set();
  if (defaults.length) report('E_CHAIN_DEFAULT_REQUIRES_BINDING', 'chains.defaults');
  for (const [id, target] of Object.entries(overrides)) {
    // Structural check: a deleted target group MUST always block, even if the owning line/node is currently paused or absent.
    if (target?.kind === 'group' && !groups.has(target.name)) {
      reportedMissingGroups.add(id);
      report('E_CHAIN_TARGET', 'chains', target.name);
    }
    if (inactive.has(id)) continue;
    if (!ids.get(id)?.eligibility.accepted) {
      if (target.kind === 'none' || (pauseMissing && !ids.has(id))) report('W_CHAIN_NODE_MISSING', 'chains.overrides', id, 'warning');
      else report('E_CHAIN_BINDING_OWNER', 'chains.overrides', id);
    }
  }
  for (const [id, line] of Object.entries(policy.workbench?.derived ?? {})) {
    if (!inactive.has(id)) continue;
    const manual = overrides[id];
    if ((!manual || manual.kind === 'none') && !Object.hasOwn(policy.workbench?.unbound ?? {}, id)) {
      report('E_INSTANCE_DIALER_REQUIRED', 'chains', line.name ?? id);
    }
  }
  for (const node of nodes.values()) {
    const manual = overrides[node.id];
    const parentBinding = node.instanceOf && overrides[node.instanceOf];
    const protectedParent = parentBinding && parentBinding.kind !== 'none';
    if (node.instanceOf && !node.derived && manual && manual.kind !== 'none' && !protectedParent && !node.dialer) {
      report('E_CHAIN_INSTANCE_OWNER', 'chains.overrides', node.name);
    }
    if ((protectedParent || node.dialer) && manual?.kind === 'none') {
      report('E_CHAIN_REQUIRED', 'chains.overrides', node.name);
    }
    const target = manual ?? (protectedParent ? parentBinding : undefined);
    if (node.instanceOf && (!target || target.kind === 'none') && !node.dialer) {
      report('E_INSTANCE_DIALER_REQUIRED', 'chains', node.name);
    }
    if (!target && node.dialer && !node.derived) dialers.set(node.name, renameDialer(node.dialer));
    if (node.derived && (!manual || manual.kind === 'none')) report('E_INSTANCE_DIALER_REQUIRED', 'chains', node.name);
    if (target?.kind === 'group') {
      if (groups.has(target.name)) dialers.set(node.name, target.name);
      else if (!reportedMissingGroups.has(node.id)) report('E_CHAIN_TARGET', 'chains', target.name);
    }
    if (target?.kind === 'node') {
      const entry = ids.get(target.id);
      if (entry?.eligibility.accepted && nodes.has(entry.name) && !(node.derived && entry.instanceOf)) dialers.set(node.name, entry.name);
      else report('E_CHAIN_TARGET', 'chains', target.id);
    }
  }
  return dialers;
}

export function unverifiedPaths(nodes, groups, dialers, renameDialer = name => name) {
  const pending = [];
  for (const [name, node] of nodes) {
    if (dialers.get(name) !== (node.dialer ? renameDialer(node.dialer) : undefined)) pending.push(name);
  }
  const dependents = new Map();
  for (const [name, target] of dialers) {
    // The saved group name does not identify the member Mihomo will select.
    if (groups.has(target)) pending.push(name);
    if (!dependents.has(target)) dependents.set(target, []);
    dependents.get(target).push(name);
  }
  const visited = new Set();
  while (pending.length) {
    const name = pending.pop();
    if (visited.has(name)) continue;
    visited.add(name);
    for (const dependent of dependents.get(name) ?? []) pending.push(dependent);
  }
  return visited;
}

function findCycle(graph) {
  const complete = new Set();
  for (const start of graph.keys()) {
    if (complete.has(start)) continue;
    const path = [{ name: start, edges: graph.get(start).values() }];
    const active = new Map([[start, 0]]);
    while (path.length) {
      const last = path.at(-1);
      const { value: next, done } = last.edges.next();
      if (done) {
        complete.add(last.name);
        active.delete(last.name);
        path.pop();
      } else if (active.has(next)) {
        return [...path.slice(active.get(next)).map(frame => frame.name), next];
      } else if (graph.has(next) && !complete.has(next)) {
        active.set(next, path.length);
        path.push({ name: next, edges: graph.get(next).values() });
      }
    }
  }
}

const simpleRules = new Set([
  'DOMAIN', 'DOMAIN-SUFFIX', 'DOMAIN-KEYWORD', 'DOMAIN-WILDCARD', 'GEOSITE',
  'GEOIP', 'SRC-GEOIP', 'IP-ASN', 'SRC-IP-ASN', 'IP-CIDR', 'IP-CIDR6', 'SRC-IP-CIDR',
  'IP-SUFFIX', 'SRC-IP-SUFFIX', 'SRC-PORT', 'DST-PORT', 'IN-PORT', 'DSCP',
  'PROCESS-NAME', 'PROCESS-PATH', 'PROCESS-NAME-WILDCARD', 'PROCESS-PATH-WILDCARD',
  'NETWORK', 'UID', 'IN-TYPE', 'IN-USER', 'IN-NAME', 'REMATCH-NAME', 'RULE-SET',
]);
const commaRules = new Set([
  'AND', 'OR', 'NOT', 'SUB-RULE', 'DOMAIN-REGEX', 'PROCESS-NAME-REGEX', 'PROCESS-PATH-REGEX',
]);
export const groupTypes = new Set(['select', 'url-test', 'fallback', 'load-balance', 'smart']);
const nonProxyEntries = new Set(['direct', 'reject', 'dns', 'rematch']);
const terminalOutbounds = new Set(['DIRECT', 'REJECT', 'REJECT-DROP']);
const passingOutbounds = new Set(['PASS', 'PASS-RULE']);
const modes = new Set(['rule', 'direct', 'global']);

export function parseRuleEntry(rule) {
  if (typeof rule !== 'string') return { kind: null, payload: '', target: null, subRule: null, status: 'invalid' };
  const [type, ...fields] = rule.split(',').map(value => value.trim());
  const kind = type.toUpperCase();
  if (kind === 'MATCH') {
    return { kind: 'MATCH', payload: '', target: fields[0] ?? '', subRule: null, status: 'match' };
  }
  const withCommas = commaRules.has(kind);
  if (!withCommas && !simpleRules.has(kind)) {
    return { kind, payload: '', target: null, subRule: null, status: 'unverifiable' };
  }
  // The supported Mihomo parser takes the last field as the target for
  // logical rules and regex rules. Other rule types may have trailing options.
  const payload = withCommas ? fields.slice(0, -1).join(',') : (fields[0] ?? '');
  const target = withCommas ? (fields.at(-1) ?? '') : (fields[1] ?? '');
  if (kind === 'SUB-RULE') {
    return { kind, payload, target: null, subRule: target, status: 'sub-rule' };
  }
  return { kind, payload, target, subRule: null, status: 'rule' };
}

export function collectTemplateRules(template) {
  const entries = [];
  const unverifiable = [];
  const collectList = (list, section, branch = null) => {
    if (!Array.isArray(list)) {
      if (list !== undefined) {
        unverifiable.push({
          id: branch ? `sub-rules:${branch}` : section,
          section,
          branch,
          path: branch ? `sub-rules.${branch}` : section,
          label: branch ? `sub-rules · ${branch}` : section,
          text: '',
          reason: 'structure',
        });
      }
      return;
    }
    for (const [index, rule] of list.entries()) {
      const parsed = parseRuleEntry(rule);
      const id = branch !== null ? `sub-rules:${branch}:${index}` : `rules:${index}`;
      const path = branch !== null ? `sub-rules.${branch}[${index}]` : `rules[${index}]`;
      const label = branch !== null ? `sub-rules · ${branch} 第 ${index + 1} 条` : `rules 第 ${index + 1} 条`;
      const entry = {
        id, section, branch, index, path, label,
        text: typeof rule === 'string' ? rule : String(rule),
        ...parsed,
      };
      entries.push(entry);
      if (parsed.status === 'unverifiable' || parsed.status === 'invalid') {
        unverifiable.push(entry);
      }
    }
  };
  if (isRecord(template)) {
    if (Object.hasOwn(template, 'rules')) collectList(template.rules, 'rules');
    const subRules = template['sub-rules'];
    if (isRecord(subRules)) {
      for (const [branch, list] of Object.entries(subRules)) collectList(list, 'sub-rules', branch);
    } else if (subRules !== undefined) {
      unverifiable.push({ id: 'sub-rules', section: 'sub-rules', branch: null, path: 'sub-rules', label: 'sub-rules', text: '', reason: 'structure' });
    }
  }
  return { entries, unverifiable };
}

function checkRules(rules, path, known, subRules, ruleProviders, report) {
  const linkedSubRules = [];
  const defaults = [];
  if (!Array.isArray(rules)) {
    report('E_RULES_STRUCTURE', path);
    return { linkedSubRules, defaults };
  }
  for (const [index, rule] of rules.entries()) {
    const at = `${path}[${index}]`;
    const parsed = parseRuleEntry(rule);
    if (parsed.status === 'invalid') {
      report('E_RULES_STRUCTURE', at);
      continue;
    }
    if (parsed.status === 'match') {
      if (!known(parsed.target)) report('E_RULE_TARGET', at);
      else if (!passingOutbounds.has(parsed.target)) defaults.push(parsed.target);
      continue;
    }
    if (parsed.status === 'unverifiable') {
      report('E_RULE_REFERENCE_UNVERIFIABLE', at, parsed.kind);
      continue;
    }
    if (!parsed.payload) report('E_RULE_PAYLOAD', at);
    if (parsed.status === 'sub-rule') {
      if (!parsed.subRule || !Object.hasOwn(subRules, parsed.subRule)) report('E_SUB_RULE_TARGET', at);
      else linkedSubRules.push(parsed.subRule);
      continue;
    }
    if (!known(parsed.target)) report('E_RULE_TARGET', at);
    if (parsed.kind === 'RULE-SET' && (!parsed.payload || !Object.hasOwn(ruleProviders, parsed.payload))) report('E_RULE_PROVIDER', at);
  }
  return { linkedSubRules, defaults };
}

function canFallThrough(target, groups, active = new Set(), uncertainGroups = new Set()) {
  if (passingOutbounds.has(target) || uncertainGroups.has(target)) return true;
  const group = groups.get(target);
  if (!group) return false;
  if (active.has(target)) return true;
  const next = new Set(active).add(target);
  return [...(group.proxies ?? []), group['empty-fallback']].some(reference =>
    typeof reference === 'string' && canFallThrough(reference, groups, next, uncertainGroups));
}

function checkListeners(listeners, known, subRules, guardedSubRules, ruleMode, report) {
  if (!Array.isArray(listeners)) {
    report('E_LISTENERS_STRUCTURE', 'listeners');
    return;
  }
  for (const [index, listener] of listeners.entries()) {
    const path = `listeners[${index}]`;
    if (!isRecord(listener)) {
      report('E_LISTENERS_STRUCTURE', path);
      continue;
    }
    const { proxy, rule } = listener;
    const hasProxy = proxy != null && proxy !== '';
    if (hasProxy && !known(proxy)) report('E_LISTENER_PROXY', `${path}.proxy`);
    if (rule == null || rule === '') continue;
    // A sub-rule can also be reached through SUB-RULE. Adding a default here
    // could change how that caller falls through to the rest of its rules.
    if (typeof rule !== 'string' || !Object.hasOwn(subRules, rule)) report('E_LISTENER_RULE', `${path}.rule`);
    else if (ruleMode && !hasProxy && !guardedSubRules.has(rule)) report('E_LISTENER_FALLBACK', `${path}.rule`);
  }
}

function checkTunnels(tunnels, known, report) {
  if (!Array.isArray(tunnels)) {
    report('E_TUNNELS_STRUCTURE', 'tunnels');
    return;
  }
  for (const [index, tunnel] of tunnels.entries()) {
    const path = `tunnels[${index}]`;
    let proxy;
    if (typeof tunnel === 'string') {
      const fields = tunnel.split(',');
      if (fields.length !== 3 && fields.length !== 4) {
        report('E_TUNNELS_STRUCTURE', path);
        continue;
      }
      proxy = fields[3]?.trim();
    } else if (isRecord(tunnel)) proxy = tunnel.proxy;
    else {
      report('E_TUNNELS_STRUCTURE', path);
      continue;
    }
    if (proxy != null && proxy !== '' && !known(proxy)) report('E_TUNNEL_PROXY', `${path}.proxy`);
  }
}

const dnsLists = ['default-nameserver', 'nameserver', 'fallback', 'proxy-server-nameserver', 'direct-nameserver'];
const dnsPolicies = ['nameserver-policy', 'proxy-server-nameserver-policy'];
function checkDns(dns, knownOutbound, knownBeforeCompile, standard, report) {
  const check = (value, path) => {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => check(entry, `${path}[${index}]`));
      return;
    }
    if (typeof value !== 'string' || !value.includes('#')) return;
    const fragment = value.slice(value.indexOf('#') + 1);
    let selector;
    try { selector = decodeURIComponent(fragment).split('&').filter(part => !part.includes('=')).at(-1); }
    catch { report('W_DNS_SELECTOR_UNVERIFIED', path, undefined, 'warning'); return; }
    if (selector && selector !== 'RULES') {
      if (knownOutbound(selector)) return;
      if (knownBeforeCompile.has(selector)) {
        report(standard ? 'E_STANDARD_DNS_OUTBOUND' : 'E_DNS_OUTBOUND_REFERENCE', path, selector);
      }
      else report('W_DNS_SELECTOR_UNVERIFIED', path, selector, 'warning');
    }
  };
  for (const field of dnsLists) check(dns?.[field], `dns.${field}`);
  for (const field of dnsPolicies) {
    for (const [index, value] of Object.values(dns?.[field] ?? {}).entries()) check(value, `dns.${field}[${index}]`);
  }
}

export function inspectGraph({ graph = new Map(), template, builtins, nodes, staticNodes, groups, dialers, policy, report, restricted = new Set(),
  derivedRejectGroups = new Set(), derivedRejectFrontGroups = new Set(), standard, protectedFallback, ambiguousNames, obsolete, knownBeforeCompile, onNativeReference }) {
  const known = name => builtins.has(name) || nodes.has(name) || staticNodes.has(name) || groups.has(name);
  const unambiguous = name => !standard || !obsolete.has(name) && !ambiguousNames.has(name);
  const bound = name => {
    onNativeReference?.(name);
    const bindings = policy.workbench?.nativeBindings;
    if (!standard || !Object.hasOwn(bindings ?? {}, name)) return true;
    const node = nodes.get(name);
    return !!bindings[name] && !!node && (!node.dialer || !!node.nativePathId) &&
      effectiveNodeId(node) === bindings[name] && !node.instanceOf && (node.dialer ?? undefined) === dialers.get(name);
  };
  const knownOutbound = name => bound(name) && known(name) && !restricted.has(name) && unambiguous(name);
  const runtime = new Set();
  const uncertainGroups = new Set();
  const dialerTargets = new Set();
  const criticalTargets = new Set();
  const providers = template['proxy-providers'] ?? {};

  for (const [name, group] of groups) {
    const path = `proxy-groups.${name}`;
    if (!groupTypes.has(group.type)) {
      const managed = Object.hasOwn(policy.groups ?? {}, name) ||
        Object.hasOwn(policy.workbench?.memberships ?? {}, name);
      if (managed) report('E_PROXYFLOW_GROUP_TYPE', path, group.type);
      else {
        uncertainGroups.add(name);
        report('W_PROXYFLOW_GROUP_TYPE_UNVERIFIED', path, group.type, 'warning');
      }
    }
    const links = [...(group.proxies ?? [])];
    const use = group.use ?? [];
    if (!Array.isArray(use) || use.some(provider => typeof provider !== 'string' || !Object.hasOwn(providers, provider))) {
      report('E_PROXY_PROVIDER', path);
    }
    if (group['include-all'] || group['include-all-providers'] || group['include-all-proxies'] || use.length ||
        group.filter || group['exclude-filter'] || group['exclude-type']) {
      runtime.add(name);
    }
    if (group['dialer-proxy'] !== undefined) report('E_GROUP_DIALER', path);
    const hasProviders = group['include-all-providers'] ? Object.keys(providers).length > 0 : Array.isArray(use) && use.length > 0;
    if (!links.length && !group['include-all'] && !group['include-all-proxies'] && !hasProviders) {
      report('E_EMPTY_GROUP', path);
    }
    let fallback = group['empty-fallback'];
    if (fallback === undefined && runtime.has(name)) {
      fallback = 'REJECT';
      groups.set(name, { ...group, 'empty-fallback': fallback });
      report('W_GROUP_REJECT_FALLBACK', path, undefined, 'warning');
    }
    if (fallback !== undefined) {
      if (!bound(fallback) || !known(fallback) || !unambiguous(fallback) || fallback === 'GLOBAL' || groups.has(fallback)) report('E_GROUP_FALLBACK', path);
      if (runtime.has(name)) links.push(fallback);
    }
    if (group.type === 'select' && group['default-selected'] !== undefined) {
      if (runtime.has(name)) report('W_DEFAULT_SELECTED_RUNTIME', path, undefined, 'warning');
      else if (!bound(group['default-selected']) || !(group.proxies ?? []).includes(group['default-selected']) || !unambiguous(group['default-selected'])) {
        report('W_DEFAULT_SELECTED_MISSING', path, group['default-selected'], 'warning');
      }
    }
    for (const ref of links) {
      if (ref === 'GLOBAL') report('E_GLOBAL_GROUP_MEMBER', path, ref);
      else if (!known(ref)) report('E_GROUP_REFERENCE', path, ref);
    }
    graph.set(name, links);
  }

  for (const [name, target] of dialers) {
    dialerTargets.add(target);
    if (typeof target !== 'string' || !known(target)) report('E_CHAIN_TARGET', 'dialer-proxy', name);
    graph.set(name, [target]);
  }
  for (const [name, setting] of Object.entries(policy.groups)) {
    if (setting.critical && groups.has(name)) criticalTargets.add(name);
  }

  const cycle = findCycle(graph);
  if (cycle) report('E_DEPENDENCY_CYCLE', 'references', cycle);
  const isDerivedRejectGroup = name =>
    standard &&
    (derivedRejectGroups.has(name) || derivedRejectFrontGroups.has(name)) &&
    !runtime.has(name) && !uncertainGroups.has(name) &&
    groups.get(name)?.proxies?.length === 1 && groups.get(name).proxies[0] === 'REJECT';
  const reportedUnverified = new Set();
  const reportUnverified = name => {
    if (reportedUnverified.has(name)) return;
    reportedUnverified.add(name);
    report('E_UNVERIFIED_ENTRY', 'dialer-proxy', name);
  };
  const checkEntryTargets = (roots, allowDerivedReject) => {
    const inspected = new Set();
    const pending = [...roots];
    while (pending.length) {
      const name = pending.pop();
      if (inspected.has(name)) continue;
      inspected.add(name);
      const outboundType = nodes.get(name)?.protocol ?? staticNodes.get(name)?.type;
      // Allow Mihomo-verified system-derived REJECT for static empty groups on non-critical dialer paths
      // (both direct empty front groups and nested empty child groups such as Front Proxy -> Mine / Fallback -> TW Auto).
      // Manual REJECT / DIRECT / COMPATIBLE / dynamic groups / critical paths remain strictly blocked.
      if (allowDerivedReject && isDerivedRejectGroup(name)) {
        continue;
      }
      if (runtime.has(name) || uncertainGroups.has(name) || builtins.has(name) || !known(name) || nonProxyEntries.has(outboundType) ||
          (groups.has(name) && !groups.get(name).proxies?.length)) {
        reportUnverified(name);
        continue;
      }
      for (const ref of graph.get(name) ?? []) pending.push(ref);
    }
  };
  checkEntryTargets(dialerTargets, true);
  checkEntryTargets(criticalTargets, false);

  const subRules = template['sub-rules'] ?? {};
  const ruleProviders = template['rule-providers'] ?? {};
  if (!isRecord(subRules) || !isRecord(ruleProviders)) {
    report('E_RULES_STRUCTURE', 'sub-rules / rule-providers');
    return;
  }
  const uncertainTerminals = uncertainGroups;
  for (const [kind, entries] of [['proxy-providers', providers], ['rule-providers', ruleProviders]]) {
    for (const [name, provider] of Object.entries(entries)) {
      if (provider?.type === 'http' && provider.proxy != null && provider.proxy !== '' && !knownOutbound(provider.proxy)) {
        report('E_PROVIDER_PROXY', `${kind}.${name}.proxy`);
      }
    }
  }
  const rules = template.rules ?? [];
  const { defaults } = checkRules(rules, 'rules', knownOutbound, subRules, ruleProviders, report);
  const subRuleGraph = new Map();
  const guardedSubRules = new Set();
  for (const [name, rules] of Object.entries(subRules)) {
    const { linkedSubRules, defaults } = checkRules(rules, `sub-rules.${name}`, knownOutbound, subRules, ruleProviders, report);
    subRuleGraph.set(name, linkedSubRules);
    if (defaults.some(target => !canFallThrough(target, groups, new Set(), uncertainTerminals))) guardedSubRules.add(name);
  }
  const subRuleCycle = findCycle(subRuleGraph);
  if (subRuleCycle) report('E_SUB_RULE_CYCLE', 'sub-rules', subRuleCycle);

  const requestedMode = template.mode ?? 'rule';
  const mode = typeof requestedMode === 'string' ? requestedMode.toLowerCase() : '';
  if (typeof requestedMode !== 'string') report('E_TEMPLATE_MODE_STRUCTURE', 'mode');
  else if (!modes.has(mode)) report('W_TARGET_MODE_UNVERIFIED', 'mode', requestedMode, 'warning');
  checkListeners(template.listeners ?? [], knownOutbound, subRules, guardedSubRules, mode === 'rule', report);
  checkTunnels(template.tunnels ?? [], knownOutbound, report);
  checkDns(template.dns, knownOutbound, knownBeforeCompile, standard, report);
  if (mode !== 'rule') return template.rules;
  if (!defaults.length) {
    report('E_RULE_FALLBACK', 'rules');
    return template.rules;
  }
  if (defaults.some(target => terminalOutbounds.has(target))) return template.rules;
  const mayFallThrough = defaults.some(target => canFallThrough(target, groups, new Set(), uncertainTerminals));
  if (!standard) {
    if (mayFallThrough) {
      report('E_RULE_FALLBACK', 'rules');
      return template.rules;
    }
    // Preserve the legacy warning, but never add a terminal rule that was not
    // present in the user's template.
    report('W_RULE_REJECT_FALLBACK', 'rules', undefined, 'warning');
    return template.rules;
  }
  if (!mayFallThrough) return template.rules;
  report(protectedFallback ? 'E_STANDARD_RULE_PROTECTION' : 'W_STANDARD_RULE_FALLTHROUGH', 'rules', undefined,
    protectedFallback ? 'error' : 'warning');
  return template.rules;
}
