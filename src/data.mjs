import { isAlias, isNode, parseAllDocuments, stringify, visit } from 'yaml';

export const maxInputBytes = 2_000_000;
export const maxBackupBytes = 3 * 1024 * 1024;
const encoder = new TextEncoder();
export const byteSize = text => encoder.encode(text).length;
const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);

export function isRecord(input) {
  return input !== null && typeof input === 'object' && !Array.isArray(input);
}

function checkData(value, depth, remaining) {
  if (depth > 50 || --remaining.entries < 0) throw new Error('E_INPUT_LIMIT');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('E_INPUT_NUMBER');
  if (Array.isArray(value)) {
    for (const item of value) checkData(item, depth + 1, remaining);
  } else if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (forbiddenKeys.has(key)) throw new Error('E_INPUT_KEY');
      checkData(item, depth + 1, remaining);
    }
  }
  return value;
}

function parseJSON(text, entries = 100_000, syntaxError = 'E_POLICY_JSON') {
  try {
    return checkData(JSON.parse(text), 0, { entries });
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(syntaxError);
    throw error;
  }
}

// A compact snapshot carries many small values per node. Keep the byte and depth limits.
export function parseSnapshot(text) {
  if (typeof text !== 'string' || text.length > maxInputBytes || byteSize(text) > maxInputBytes) throw new Error('E_ONLINE_SIZE');
  return parseJSON(text, maxInputBytes / 2, 'E_ONLINE_SNAPSHOT_FORMAT');
}

export function parsePolicy(text) {
  if (typeof text !== 'string' || text.length > maxInputBytes) throw new Error('E_POLICY_INPUT');
  return parseJSON(text);
}

export function parseBackup(text) {
  if (typeof text !== 'string' || text.length > maxBackupBytes) throw new Error('E_BACKUP_SIZE');
  const size = byteSize(text);
  if (size > maxBackupBytes) throw new Error('E_BACKUP_SIZE');
  const backup = parseJSON(text);
  if (size > maxInputBytes && !['proxy-workflow-backup', 'proxyflow-workspace', 'proxyflow-workspace-encrypted'].includes(backup?.kind)) throw new Error('E_IMPORT_SIZE');
  return backup;
}

export function parseTemplate(text) {
  if (typeof text !== 'string' || text.length > maxInputBytes) throw new Error('E_TEMPLATE_INPUT');
  const documents = parseAllDocuments(text, { merge: true, uniqueKeys: true, strict: true });
  if (documents.length !== 1 || documents[0].errors.length || documents[0].warnings.length) {
    throw new Error('E_TEMPLATE_YAML');
  }
  const document = documents[0];
  visit(document, (_key, node, path) => {
    if (path.length > 50) throw new Error('E_INPUT_LIMIT');
    if (isNode(node) && node.tag) throw new Error('E_TEMPLATE_TAG');
    if (isAlias(node) && path.some(ancestor => ancestor?.anchor === node.source)) {
      throw new Error('E_TEMPLATE_ALIAS_CYCLE');
    }
  });
  let template;
  try {
    template = document.toJS({ maxAliasCount: 100 });
  } catch (error) {
    if (error instanceof ReferenceError && error.message.startsWith('Excessive alias count')) {
      throw new Error('E_TEMPLATE_ALIAS_LIMIT');
    }
    throw error;
  }
  if (!isRecord(template)) throw new Error('E_TEMPLATE_OBJECT');
  return checkData(template, 0, { entries: 100_000 });
}

export function writeConfig(config) {
  return stringify(config, { aliasDuplicateObjects: false, lineWidth: 0 });
}

export function diagnosticField(value) {
  // Report names and paths are user-controlled. Never show URL, credential or ID shaped fields.
  if (typeof value !== 'string') return '';
  return value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').replace(
    /(?:[a-z][\w+.-]*:\/\/)[^\s]+|\b(?:[ni]1-[a-f\d-]{20,}|[a-f\d]{32,})\b|\b(?:password|passwd|secret|token|authorization|uuid|credential)\s*[:=]\s*[^\s]+|(?:^|\s)(?:\/Users\/|\/home\/|\/var\/|[A-Za-z]:\\)[^\s]+/gi,
    '［已隐藏］').slice(0, 256);
}
