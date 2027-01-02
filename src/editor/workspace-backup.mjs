import { parseBackup, parseTemplate } from '../data.mjs';
import { base64ToBytes, bytesToBase64, normalizeNotifyConfig, normalizeProvidersMap } from '../iplens/secrets.mjs';
import { isStandard, verifyTemplate } from '../standard.mjs';
import { policyForExport, prepareProject } from './persistence.mjs';

export const workspaceKind = 'proxyflow-workspace';
export const encryptedKind = 'proxyflow-workspace-encrypted';

export function datedDownload(name, date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  const day = date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate());
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(pad).join('');
  return name.replace(/(\.[^.]+)$/, '-' + day + '-' + time + '$1');
}

// Only rebind a fully materialized layout. Partial matches may refer to another template.
export function alignAppliedLayout(policy, template) {
  const layout = policy.workbench?.layout;
  const groups = template['proxy-groups'];
  if (!layout || layout.length !== groups.length ||
      layout.some((row, i) => row.name !== groups[i].name || (row.type && row.type !== groups[i].type))) return policy;
  const names = new Set(groups.map(group => group.name));
  const renamed = layout.filter(row => row.base !== undefined && row.base !== row.name);
  if (!renamed.length || names.size !== groups.length || renamed.some(row => names.has(row.base)) ||
      new Set(renamed.map(row => row.base)).size !== renamed.length) return policy;
  return { ...policy, workbench: { ...policy.workbench,
    layout: layout.map(row => row.base === undefined ? row : { ...row, base: row.name }) } };
}

async function passwordKey(password, salt) {
  if (!globalThis.crypto?.subtle) throw new Error('E_BACKUP_CRYPTO');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function readWorkspace(data, password) {
  if (data?.schemaVersion !== 1) throw new Error('E_BACKUP_FORMAT');
  const encrypted = data.kind === encryptedKind;
  if (encrypted) {
    if (!password) throw new Error('E_BACKUP_PASSWORD');
    try {
      const salt = base64ToBytes(data.salt);
      const iv = base64ToBytes(data.iv);
      if (salt.length !== 16 || iv.length !== 12) throw new Error();
      const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv },
        await passwordKey(password, salt), base64ToBytes(data.payload));
      data = parseBackup(new TextDecoder().decode(raw));
    } catch (error) {
      if (error.message === 'E_BACKUP_CRYPTO') throw error;
      throw new Error('E_BACKUP_PASSWORD');
    }
  }
  if (data?.kind !== workspaceKind || data.schemaVersion !== 1 || !isStandard(data.policy ?? {}) ||
      typeof data.baseText !== 'string' || (!encrypted && data.privateData)) throw new Error('E_BACKUP_FORMAT');
  policyForExport(data);
  const template = parseTemplate(data.baseText);
  if (!Array.isArray(template['proxy-groups']) || template.proxies?.length ||
      Object.keys(template['proxy-providers'] ?? {}).length) throw new Error('E_BACKUP_FORMAT');
  await verifyTemplate(data.policy, template);
  const providers = normalizeProvidersMap(data.privateData?.providers);
  const notify = normalizeNotifyConfig(data.privateData?.notify);
  const privateData = Object.keys(providers).length || notify.bark ? { providers, notify } : null;
  return { policy: data.policy, baseText: data.baseText, template, privateData };
}

export async function exportWorkspace(project, privateData, password) {
  if (privateData && !password) throw new Error('E_BACKUP_PASSWORD');
  const { policy, baseText } = await prepareProject(project);
  const bundle = { kind: workspaceKind, schemaVersion: 1, baseText, policy };
  await readWorkspace(bundle);
  const text = JSON.stringify({ ...bundle, privateData });
  if (!password) {
    parseBackup(text);
    return text;
  }
  if (password.trim().length < 10) throw new Error('E_BACKUP_WEAK_PASSWORD');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = await crypto.subtle.encrypt({ name: 'AES-GCM', iv },
    await passwordKey(password, salt), new TextEncoder().encode(text));
  const result = JSON.stringify({ kind: encryptedKind, schemaVersion: 1,
    salt: bytesToBase64(salt), iv: bytesToBase64(iv), payload: bytesToBase64(new Uint8Array(payload)) });
  parseBackup(result);
  return result;
}
