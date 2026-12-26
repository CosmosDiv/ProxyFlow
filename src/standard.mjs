import { isRecord } from './data.mjs';
import { digestIdentity } from './identity.mjs';
import { dynamicFields } from './outbounds.mjs';

export const standardContract = 'explicit-members-v1';
export const isStandard = policy => policy.workbench?.contract === standardContract;

export async function verifyTemplate(policy, template) {
  const templateId = policy.workbench?.templateId;
  if (isStandard(policy) && !templateId || templateId && templateId !== await digestIdentity(template)) {
    throw new Error('E_POLICY_TEMPLATE');
  }
}

export function checkStandardInputs(template, policy, report) {
  if (template.proxies?.length) report('E_STANDARD_TEMPLATE_NODES', 'proxies');
  if (Object.hasOwn(template, 'proxy-providers') &&
      (!isRecord(template['proxy-providers']) || Object.keys(template['proxy-providers']).length)) {
    report('E_STANDARD_NODE_PROVIDERS', 'proxy-providers');
  }
  for (const [index, group] of template['proxy-groups'].entries()) {
    if (!isRecord(group)) continue;
    const path = `proxy-groups[${index}]`;
    if (Object.hasOwn(group, 'proxies') && (!Array.isArray(group.proxies) || group.proxies.length)) {
      report('E_STANDARD_TEMPLATE_MEMBERS', `${path}.proxies`, group.name);
    }
    for (const key of dynamicFields.filter(key => Object.hasOwn(group, key))) {
      report('E_STANDARD_DYNAMIC_FIELD', `${path}.${key}`, group.name);
    }
  }
  for (const [name, setting] of Object.entries(policy.groups)) {
    if (setting.match?.anyOf.length) report('E_STANDARD_LEGACY_MATCH', `groups.${name}.match`);
  }
  for (const name of policy.workbench.pendingImport ?? []) {
    report('E_STANDARD_IMPORT_PENDING', `groups.${name}`, name);
  }
}
