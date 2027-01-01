import { readFile } from 'node:fs/promises';
import { parseTemplate } from '../data.mjs';
import { digestIdentity } from '../identity.mjs';

export async function initialWorkspace() {
  const [templateContent, rawPolicy] = await Promise.all([
    readFile(new URL('mini.yaml', import.meta.url), 'utf8'),
    readFile(new URL('mini.policy.json', import.meta.url), 'utf8'),
  ]);
  const template = parseTemplate(templateContent);
  const initial = JSON.parse(rawPolicy);
  initial.workbench.templateId = await digestIdentity(template);
  return { templateContent, policyContent: JSON.stringify(initial, null, 2) };
}
