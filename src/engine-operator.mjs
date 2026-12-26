// Shared recognition and safety classification for ProxyFlow Sub-Store Script Operators.
// Supports both local inline scripts (`mode: 'script'`) and remote URL scripts (`mode: 'link'`).
//
// Security note:
// Remote link URLs may contain private mirror hostnames or query tokens.
// Callers MUST NOT serialize or return raw URLs to browser-facing responses (such as ?pwEngine=binding);
// only expose the safe summary enums (`engineMode`, `engineLinkPinned`).

const LOCAL_BANNER_RE = /^\/\/ ProxyFlow (Unified Pipeline|NodeForm|IPLens) v/;
const LINK_FILE_RE = /(?:^|\/)(proxyflow-pipeline|iplens|nodeform)(?:[-_.][A-Za-z0-9.-]+)?\.m?js$/i;
const PINNED_REF_PATTERNS = [
  /\/releases\/download\/[^/]+\//i,
  /\/refs\/tags\/[^/]+\//i,
  /@v?\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?(?:\/|$)/i,
  /\/v\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?\//i,
  /@[0-9a-f]{40}(?:\/|$)/i,
  /\/[0-9a-f]{40}\//i,
];
const MUTABLE_REF_PATTERNS = [
  /\/refs\/heads\/[^/]+\//i,
  /\/(?:main|master|dev|develop|beta|next|latest)\//i,
  /@(?:main|master|dev|develop|beta|next|latest)(?:\/|$)/i,
  /\/releases\/latest\/download\//i,
];

/**
 * Strip Sub-Store hash parameters (`#noCache`, `#cacheKey=...`) and query string,
 * returning the normalized pathname of an http(s) URL (or empty string if invalid).
 */
export function extractRemoteScriptPath(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\x00-\x1f\x7f]/.test(trimmed)) return '';
  const withoutFragment = trimmed.split('#')[0];
  try {
    const u = new URL(withoutFragment);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    // Handle common GitHub proxy mirrors such as https://mirror.example/https://raw.githubusercontent.com/...
    const rawPath = decodeURIComponent(u.pathname || '');
    const nested = rawPath.match(/^\/https?:\/\/[^/]+(\/.*)$/i);
    return nested ? nested[1] : rawPath;
  } catch {
    return '';
  }
}

/**
 * Determine whether a remote script URL is pinned to an immutable release tag / commit SHA
 * (`true`), points to a mutable branch / floating `latest` URL (`false`), or is indeterminate (`null`).
 */
export function inspectEngineLinkPinning(rawUrl) {
  const path = extractRemoteScriptPath(rawUrl);
  if (!path) return null;
  if (MUTABLE_REF_PATTERNS.some(re => re.test(path))) return false;
  if (PINNED_REF_PATTERNS.some(re => re.test(path))) return true;
  return null;
}

/**
 * Classify a single Sub-Store collection `process` item.
 *
 * @param {object} op Sub-Store operator object
 * @param {object} [options]
 * @param {string} [options.activePolicyFile] Active workspace policyFile name (enables fallback match for custom-renamed remote URLs)
 * @returns {{ matched: boolean, mode: 'script'|'link'|null, kind: 'pipeline'|'iplens'|'nodeform'|null, supportsSecrets: boolean, pinned: boolean|null }}
 */
export function classifyEngineOperator(op, { activePolicyFile = '' } = {}) {
  const none = { matched: false, mode: null, kind: null, supportsSecrets: false, pinned: null };
  if (!op || typeof op !== 'object' || op.disabled || op.type !== 'Script Operator') return none;
  const args = op.args;
  if (!args || typeof args !== 'object') return none;
  const mode = args.mode;
  const content = typeof args.content === 'string' ? args.content : '';

  if (mode === 'script') {
    const match = content.trimStart().match(LOCAL_BANNER_RE);
    if (!match) return none;
    const kind = match[1] === 'Unified Pipeline' ? 'pipeline' : match[1].toLowerCase();
    return {
      matched: true,
      mode: 'script',
      kind,
      supportsSecrets: kind !== 'nodeform',
      pinned: true,
    };
  }

  if (mode === 'link') {
    const path = extractRemoteScriptPath(content);
    if (!path) return none;
    const fileMatch = path.match(LINK_FILE_RE);
    let kind = null;
    if (fileMatch) {
      const token = fileMatch[1].toLowerCase();
      kind = token === 'proxyflow-pipeline' ? 'pipeline' : token;
    } else if (activePolicyFile) {
      // Fallback: allow custom-renamed remote script URLs when explicitly bound to the active policyFile.
      const opPolicy = args.arguments?.policyFile?.trim?.();
      if (opPolicy && opPolicy === activePolicyFile) {
        kind = 'pipeline';
      }
    }
    if (!kind) return none;
    return {
      matched: true,
      mode: 'link',
      kind,
      supportsSecrets: kind !== 'nodeform',
      pinned: inspectEngineLinkPinning(content),
    };
  }

  return none;
}

/**
 * Filter and summarize all active ProxyFlow engine Script Operators on a Sub-Store collection.
 *
 * @param {Array<object>} operators Collection `process` array
 * @param {object} [options]
 * @param {string} [options.activePolicyFile]
 * @param {boolean} [options.secretsCapableOnly] Exclude standalone NodeForm-only operators
 */
export function inspectCollectionEngineOperators(operators, { activePolicyFile = '', secretsCapableOnly = false } = {}) {
  const list = Array.isArray(operators) ? operators : [];
  const matched = [];
  for (const op of list) {
    const info = classifyEngineOperator(op, { activePolicyFile });
    if (!info.matched) continue;
    if (secretsCapableOnly && !info.supportsSecrets) continue;
    matched.push({ op, info });
  }
  const modes = new Set(matched.map(item => item.info.mode));
  const engineMode = modes.size === 0 ? 'none' : (modes.size === 1 ? [...modes][0] : 'mixed');
  const linkItems = matched.filter(item => item.info.mode === 'link');
  let engineLinkPinned = null;
  if (linkItems.length > 0) {
    if (linkItems.some(item => item.info.pinned === false)) engineLinkPinned = false;
    else if (linkItems.every(item => item.info.pinned === true)) engineLinkPinned = true;
    else engineLinkPinned = null;
  }
  return {
    items: matched,
    ops: matched.map(item => item.op),
    engineMode,
    engineLinkPinned,
  };
}

/**
 * Sub-Store's official frontend Script parameters form turns boolean argument values
 * into strings (e.g. `true` -> `"true"`) when edited and saved. Accept both forms safely.
 */
export function isTruthySubStoreFlag(value) {
  return value === true || value === 'true';
}

/**
 * Ensure a single Sub-Store operator (other than Quick Setting Operator) carries a non-empty
 * string `id` (required by Sub-Store official frontend's `actionsToPorcess.wa()` lookup
 * `process.find(op => op.id === item.id)`) and an optional readable `customName`.
 */
export function ensureOperatorIdentity(op, { fallbackId = 'pw-op-script', defaultName = '' } = {}) {
  if (!op || typeof op !== 'object' || op.type === 'Quick Setting Operator') return op;
  const existingId = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : '';
  const existingName = typeof op.customName === 'string' && op.customName.trim() ? op.customName.trim() : '';
  return {
    ...op,
    id: existingId || fallbackId,
    ...(existingName ? { customName: existingName } : (defaultName ? { customName: defaultName } : {})),
  };
}

/**
 * Guarantee every non-Quick-Setting operator in a Sub-Store `process` array has a unique,
 * non-empty string `id` so opening & saving the collection/file in Sub-Store's official
 * frontend never collides on `undefined === undefined` and overwrites Script Operator args.
 */
export function ensureProcessOperatorIds(process, { prefix = 'pw-op' } = {}) {
  if (!Array.isArray(process)) return [];
  const seen = new Set();
  return process.map((op, index) => {
    if (!op || typeof op !== 'object' || op.type === 'Quick Setting Operator') return op;
    let nextId = typeof op.id === 'string' && op.id.trim() ? op.id.trim() : '';
    if (!nextId || seen.has(nextId)) {
      let candidate = `${prefix}-${index + 1}`;
      let suffix = 2;
      while (seen.has(candidate)) {
        candidate = `${prefix}-${index + 1}-${suffix++}`;
      }
      nextId = candidate;
    }
    seen.add(nextId);
    return op.id === nextId ? op : { ...op, id: nextId };
  });
}

/**
 * Verify that every non-Quick-Setting operator in a Sub-Store `process` array has a unique,
 * non-empty string `id`.
 */
export function hasValidProcessOperatorIds(process) {
  if (!Array.isArray(process)) return true;
  const seen = new Set();
  for (const op of process) {
    if (!op || typeof op !== 'object' || op.type === 'Quick Setting Operator') continue;
    const id = typeof op.id === 'string' ? op.id.trim() : '';
    if (!id || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}
