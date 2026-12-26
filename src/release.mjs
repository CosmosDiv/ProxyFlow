// Pure release manifest, integrity verification, workspace discovery, and Sub-Store upgrade planning.
// Used by:
// - scripts/build.mjs (deterministic dist/release-manifest.json generation)
// - scripts/deploy-substore.mjs (install / upgrade / verify / rollback CLI)
// - test/release-and-link-mode.test.mjs (unit and mock Sub-Store regression tests)
//
// Zero network or filesystem side effects in this module: all I/O stays in the adapter/CLI layer.

import { createHash } from 'node:crypto';
import {
  classifyEngineOperator,
  ensureOperatorIdentity,
  ensureProcessOperatorIds,
  isTruthySubStoreFlag,
} from './engine-operator.mjs';

export const RELEASE_MANIFEST_SCHEMA_VERSION = 1;
export const MIN_SUBSTORE_VERSION = '2.44.41';
export const MIN_NODE_VERSION = '22.3.0';

export const RELEASE_ARTIFACT_ROLES = Object.freeze({
  'policy.js': 'core',
  'entry.js': 'entry',
  'editor.html': 'workbench-html',
  'host-editor.js': 'workbench-host',
  'proxyflow-pipeline.js': 'engine-pipeline',
  'iplens.js': 'engine-iplens',
  'nodeform.js': 'engine-nodeform',
  'THIRD-PARTY-NOTICES.txt': 'notices',
});

export const ENGINE_SCRIPT_FILES = Object.freeze({
  pipeline: 'proxyflow-pipeline.js',
  iplens: 'iplens.js',
  nodeform: 'nodeform.js',
});

export const WORKSPACE_CORE_ARTIFACTS = Object.freeze([
  'policy.js',
  'entry.js',
  'editor.html',
  'host-editor.js',
]);

const REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,98}[A-Za-z0-9])?$/;
const TAG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const PROFILE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

export function trimmedSha256Hex(text) {
  return createHash('sha256').update(String(text ?? '').trim(), 'utf8').digest('hex');
}

export function isValidWorkspaceFileName(name) {
  return typeof name === 'string' && FILE_NAME_PATTERN.test(name);
}

export function isValidProfileId(profileId) {
  return typeof profileId === 'string' && PROFILE_ID_PATTERN.test(profileId);
}

export function isValidGitHubRepo(repo) {
  if (typeof repo !== 'string') return false;
  const trimmed = repo.trim();
  return REPO_PATTERN.test(trimmed) && !trimmed.includes('..');
}

export function isValidReleaseTag(tag) {
  if (typeof tag !== 'string') return false;
  const trimmed = tag.trim();
  return TAG_PATTERN.test(trimmed) && !trimmed.includes('..');
}

/**
 * Construct an immutable GitHub Release asset download URL (optionally prefixed with a proxy mirror).
 * Note: Every downloaded file MUST still pass SHA-256 verification against release-manifest.json,
 * so even an untrusted mirror cannot tamper with a single byte.
 */
export function buildPinnedReleaseUrl({ repo, tag, file, mirror = '' }) {
  const cleanRepo = String(repo ?? '').trim();
  const cleanTag = String(tag ?? '').trim();
  const cleanFile = String(file ?? '').trim();
  if (!isValidGitHubRepo(cleanRepo)) throw new Error('E_INVALID_REPO');
  if (!isValidReleaseTag(cleanTag)) throw new Error('E_INVALID_RELEASE_TAG');
  if (!cleanFile || cleanFile.includes('/') || cleanFile.includes('..')) throw new Error('E_INVALID_ARTIFACT_NAME');
  const direct = `https://github.com/${cleanRepo}/releases/download/${encodeURIComponent(cleanTag)}/${encodeURIComponent(cleanFile)}`;
  const cleanMirror = String(mirror ?? '').trim();
  if (!cleanMirror) return direct;
  let parsed;
  try {
    parsed = new URL(cleanMirror);
  } catch {
    throw new Error('E_INVALID_MIRROR_URL');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('E_INVALID_MIRROR_URL');
  }
  const normalizedMirror = cleanMirror.endsWith('/') ? cleanMirror : `${cleanMirror}/`;
  return `${normalizedMirror}${direct}`;
}

/**
 * Build a 100% deterministic, machine-readable release-manifest.json object.
 * Contains NO wall-clock timestamps or host paths so reproducible tarball checks remain byte-for-byte identical.
 */
export function buildReleaseManifest({ version, nodeformVersion, iplensVersion, files }) {
  if (typeof version !== 'string' || !version.trim()) throw new Error('E_MANIFEST_VERSION');
  const artifacts = {};
  for (const [name, role] of Object.entries(RELEASE_ARTIFACT_ROLES)) {
    const content = files?.[name];
    if (typeof content !== 'string' || !content.length) {
      throw new Error(`E_MANIFEST_MISSING_ARTIFACT: ${name}`);
    }
    artifacts[name] = {
      file: name,
      role,
      bytes: Buffer.byteLength(content, 'utf8'),
      sha256: sha256Hex(content),
      trimmedSha256: trimmedSha256Hex(content),
    };
  }
  return {
    schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION,
    product: 'ProxyFlow',
    version: version.trim(),
    engineVersions: {
      nodeform: String(nodeformVersion ?? ''),
      iplens: String(iplensVersion ?? ''),
    },
    minSubStoreVersion: MIN_SUBSTORE_VERSION,
    minNodeVersion: MIN_NODE_VERSION,
    artifacts,
    pairings: {
      workbenchHostToHtmlTrimmedSha256: artifacts['editor.html'].trimmedSha256,
      entryToCoreTrimmedSha256: artifacts['policy.js'].trimmedSha256,
    },
  };
}

/**
 * Independently verify a release manifest and downloaded/local artifact texts before touching Sub-Store.
 * Checks:
 * 1. Manifest structure and schemaVersion
 * 2. Every required file's exact sha256, trimmedSha256, and byte length
 * 3. Internal cross-file pairing invariants inside host-editor.js and entry.js
 *
 * @param {object} manifest Parsed release-manifest.json
 * @param {Record<string, string>} files Map of artifact filename -> UTF-8 string
 * @param {object} [options]
 * @param {string[]} [options.requiredArtifacts] Artifacts that must be present and verified
 */
export function verifyReleaseBundle(manifest, files, { requiredArtifacts = Object.keys(RELEASE_ARTIFACT_ROLES) } = {}) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { ok: false, errors: ['manifest is not a JSON object'] };
  }
  if (manifest.schemaVersion !== RELEASE_MANIFEST_SCHEMA_VERSION) {
    errors.push(`unsupported manifest schemaVersion: ${String(manifest.schemaVersion)}`);
  }
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    errors.push('manifest.version is missing');
  }
  if (!manifest.artifacts || typeof manifest.artifacts !== 'object' || Array.isArray(manifest.artifacts)) {
    errors.push('manifest.artifacts is missing');
    return { ok: false, errors };
  }

  for (const name of requiredArtifacts) {
    const spec = manifest.artifacts[name];
    if (!spec || typeof spec !== 'object') {
      errors.push(`manifest missing artifact entry: ${name}`);
      continue;
    }
    const content = files?.[name];
    if (typeof content !== 'string' || !content.length) {
      errors.push(`missing artifact content: ${name}`);
      continue;
    }
    const actualBytes = Buffer.byteLength(content, 'utf8');
    const actualSha = sha256Hex(content);
    const actualTrimmed = trimmedSha256Hex(content);
    if (typeof spec.bytes === 'number' && actualBytes !== spec.bytes) {
      errors.push(`${name}: byte size mismatch (expected ${spec.bytes}, got ${actualBytes})`);
    }
    if (typeof spec.sha256 !== 'string' || actualSha !== spec.sha256) {
      errors.push(`${name}: sha256 mismatch (expected ${String(spec.sha256).slice(0, 12)}, got ${actualSha.slice(0, 12)})`);
    }
    if (typeof spec.trimmedSha256 === 'string' && actualTrimmed !== spec.trimmedSha256) {
      errors.push(`${name}: trimmedSha256 mismatch`);
    }
  }

  // Independent internal pairing checks (never blindly trust manifest alone)
  if (typeof files?.['editor.html'] === 'string' && typeof files?.['host-editor.js'] === 'string') {
    const htmlDigest = trimmedSha256Hex(files['editor.html']);
    if (!files['host-editor.js'].includes(htmlDigest)) {
      errors.push(`pairing mismatch: host-editor.js does not embed editor.html digest (${htmlDigest.slice(0, 12)})`);
    }
    if (manifest.pairings?.workbenchHostToHtmlTrimmedSha256 &&
        manifest.pairings.workbenchHostToHtmlTrimmedSha256 !== htmlDigest) {
      errors.push('manifest pairing workbenchHostToHtmlTrimmedSha256 does not match editor.html');
    }
  }

  if (typeof files?.['policy.js'] === 'string' && typeof files?.['entry.js'] === 'string') {
    const coreDigest = trimmedSha256Hex(files['policy.js']);
    const expectedMarker = `// Proxy Workflow ${manifest.version} file bundle\n`;
    if (!files['policy.js'].startsWith(expectedMarker)) {
      errors.push(`policy.js does not start with expected version banner (${manifest.version})`);
    }
    if (!files['entry.js'].includes(coreDigest)) {
      errors.push(`pairing mismatch: entry.js does not embed policy.js digest (${coreDigest.slice(0, 12)})`);
    }
    if (!files['entry.js'].includes(JSON.stringify(expectedMarker))) {
      errors.push(`pairing mismatch: entry.js does not expect policy.js version banner (${manifest.version})`);
    }
    if (manifest.pairings?.entryToCoreTrimmedSha256 &&
        manifest.pairings.entryToCoreTrimmedSha256 !== coreDigest) {
      errors.push('manifest pairing entryToCoreTrimmedSha256 does not match policy.js');
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    version: manifest.version || '',
    engineVersions: manifest.engineVersions || {},
  };
}

/**
 * Default Sub-Store Quick Setting Operator preserved at collection.process[0]
 * so official Sub-Store frontend edits never shift indices and overwrite Script Operator args.
 */
export function defaultQuickSettingOperator() {
  return {
    type: 'Quick Setting Operator',
    args: {
      useless: 'DISABLED',
      udp: 'DEFAULT',
      scert: 'DEFAULT',
      tfo: 'DEFAULT',
      'vmess aead': 'DEFAULT',
      reuse: 'DEFAULT',
      'block-quic': 'DEFAULT',
      ecn: 'DEFAULT',
      'ip-version': 'DEFAULT',
      arguments: {},
    },
  };
}

/**
 * Discover the full bound workspace topology from Sub-Store file & collection records.
 * Starting from Workbench (preferred) or Output, follows the real runtime arguments so
 * custom non-prefixed file names work seamlessly.
 */
export function discoverWorkspace({
  files = [],
  collections = [],
  prefix = '',
  workbenchFile = '',
  outputFile = '',
  snapshotFile = '',
  coreFile = '',
  collectionName = '',
} = {}) {
  const byFile = new Map((Array.isArray(files) ? files : []).filter(f => f?.name).map(f => [f.name, f]));
  const byCol = new Map((Array.isArray(collections) ? collections : []).filter(c => c?.name).map(c => [c.name, c]));

  const wbName = workbenchFile || (prefix ? `${prefix}-Workbench` : '');
  const wbRec = wbName ? byFile.get(wbName) : null;
  const wbArgs = wbRec?.process?.[0]?.args?.arguments ?? {};

  const outName = outputFile || wbArgs.outputFile || (prefix ? `${prefix}-Output` : '');
  const outRec = outName ? byFile.get(outName) : null;
  const outArgs = outRec?.process?.[0]?.args?.arguments ?? {};

  const snapName = snapshotFile || wbArgs.snapshotFile || outArgs.snapshotFile || (prefix ? `${prefix}-Snapshot` : '');
  const snapRec = snapName ? byFile.get(snapName) : null;

  const bundleName = coreFile || outArgs.bundleFile || (prefix ? `${prefix}-Core` : '');
  const coreRec = bundleName ? byFile.get(bundleName) : null;

  const colName = collectionName || outArgs.collection || (prefix ? `${prefix}-Collection` : '');
  const colRec = colName ? byCol.get(colName) : null;

  const policyName = outArgs.policyFile || (prefix ? `${prefix}-Policy` : '');
  const templateName = outArgs.templateFile || (prefix ? `${prefix}-Template` : '');

  const colProcess = Array.isArray(colRec?.process) ? colRec.process : [];
  const engineOps = colProcess
    .map((op, index) => ({ index, op, info: classifyEngineOperator(op, { activePolicyFile: policyName }) }))
    .filter(item => item.info.matched);

  const reserved = new Set([wbName, outName, snapName, bundleName, policyName, templateName].filter(Boolean));
  const extraOutputs = [];
  if (bundleName) {
    for (const rec of byFile.values()) {
      if (reserved.has(rec.name)) continue;
      const op = rec.process?.[0];
      const opArgs = op?.args?.arguments;
      if (op?.type !== 'Script Operator' || op.args?.mode !== 'script' || !opArgs) continue;
      if (opArgs.bundleFile !== bundleName) continue;
      if (policyName && opArgs.policyFile !== policyName) continue;
      const opMode = opArgs.mode ?? 'generate';
      if (!['provider', 'generate'].includes(opMode)) continue;
      const overlayFile = typeof opArgs.overlayFile === 'string' && opArgs.overlayFile.trim() ? opArgs.overlayFile.trim() : null;
      const inlineOverlay = isTruthySubStoreFlag(opArgs.inlineOverlay);
      extraOutputs.push({
        name: rec.name,
        mode: opMode,
        providerSort: opArgs.providerSort ?? null,
        overlayFile,
        inlineOverlay,
        record: rec,
      });
    }
    extraOutputs.sort((a, b) => a.name.localeCompare(b.name));
  }

  const secretNames = [...new Set(
    engineOps.map(item => item.op?.args?.arguments?.secretsFile?.trim?.()).filter(Boolean)
  )];
  const overlayNames = [...new Set(
    extraOutputs.map(item => item.overlayFile).filter(Boolean)
  )];
  const protectedFileNames = [...new Set([
    policyName,
    templateName,
    ...secretNames,
    ...overlayNames,
  ].filter(n => n && byFile.has(n)))];

  const protectedDigests = {};
  for (const name of protectedFileNames) {
    const rec = byFile.get(name);
    if (rec && typeof rec.content === 'string') {
      protectedDigests[name] = sha256Hex(rec.content);
    }
  }

  return {
    workbench: { name: wbName, record: wbRec ?? null },
    output: { name: outName, record: outRec ?? null },
    snapshot: { name: snapName, record: snapRec ?? null },
    core: { name: bundleName, record: coreRec ?? null },
    collection: { name: colName, record: colRec ?? null },
    extraOutputs,
    policyFile: policyName,
    templateFile: templateName,
    profileId: outArgs.profileId || '',
    secretFileNames: secretNames,
    engineOps,
    protectedFileNames,
    protectedDigests,
  };
}

/**
 * Build an ordered, non-destructive upgrade plan for an existing ProxyFlow workspace.
 * - Never touches Policy, Template, or Secrets files.
 * - Preserves every existing script argument (profileId, collection, bundleFile, templateFile,
 *   policyFile, snapshotFile, secretsFile, secretsKey, admission, validation, etc.).
 * - Updates Workbench HTML + host-editor.js in ONE single atomic PATCH body.
 * - Preserves Quick Setting Operator at collection.process[0] and all other user operators.
 */
export function planWorkspaceUpgrade({
  workspace,
  files,
  engineMode = 'preserve', // 'preserve' | 'script' | 'link'
  engineScript = 'auto',   // 'auto' | 'pipeline' | 'iplens' | 'nodeform'
  releaseUrlForEngine = null, // (artifactFileName) => string
  skipEngine = false,
} = {}) {
  const errors = [];
  if (!workspace?.core?.record) errors.push(`missing Core file: ${workspace?.core?.name || '(unspecified)'}`);
  if (!workspace?.output?.record) errors.push(`missing Output file: ${workspace?.output?.name || '(unspecified)'}`);
  if (!workspace?.snapshot?.record) errors.push(`missing Snapshot file: ${workspace?.snapshot?.name || '(unspecified)'}`);
  if (!workspace?.workbench?.record) errors.push(`missing Workbench file: ${workspace?.workbench?.name || '(unspecified)'}`);
  if (!skipEngine && !workspace?.collection?.record) {
    errors.push(`missing Collection: ${workspace?.collection?.name || '(unspecified)'}`);
  }
  if (errors.length) {
    throw new Error(`E_WORKSPACE_INCOMPLETE: ${errors.join('; ')}`);
  }

  const outOp = workspace.output.record.process?.[0];
  const snapOp = workspace.snapshot.record.process?.[0];
  const wbOp = workspace.workbench.record.process?.[0];
  if (!outOp || outOp.type !== 'Script Operator') throw new Error('E_OUTPUT_OPERATOR_MISSING');
  if (!snapOp || snapOp.type !== 'Script Operator') throw new Error('E_SNAPSHOT_OPERATOR_MISSING');
  if (!wbOp || wbOp.type !== 'Script Operator') throw new Error('E_WORKBENCH_OPERATOR_MISSING');

  const steps = [
    {
      kind: 'file',
      role: 'core',
      name: workspace.core.name,
      method: 'PATCH',
      payload: {
        content: files['policy.js'],
      },
      before: workspace.core.record,
      expectedContentSha256: sha256Hex(files['policy.js']),
    },
    {
      kind: 'file',
      role: 'output',
      name: workspace.output.name,
      method: 'PATCH',
      payload: {
        process: ensureProcessOperatorIds([
          ensureOperatorIdentity({
            ...outOp,
            args: {
              ...outOp.args,
              mode: 'script',
              content: files['entry.js'],
              arguments: { ...(outOp.args?.arguments ?? {}) },
            },
          }, { fallbackId: 'pw-op-output', defaultName: 'ProxyFlow 订阅生成' }),
          ...workspace.output.record.process.slice(1),
        ], { prefix: 'pw-op-output' }),
      },
      before: workspace.output.record,
      expectedOperatorSha256: sha256Hex(files['entry.js']),
    },
    {
      kind: 'file',
      role: 'snapshot',
      name: workspace.snapshot.name,
      method: 'PATCH',
      payload: {
        process: ensureProcessOperatorIds([
          ensureOperatorIdentity({
            ...snapOp,
            args: {
              ...snapOp.args,
              mode: 'script',
              content: files['entry.js'],
              arguments: { ...(snapOp.args?.arguments ?? {}) },
            },
          }, { fallbackId: 'pw-op-snapshot', defaultName: 'ProxyFlow 节点快照' }),
          ...workspace.snapshot.record.process.slice(1),
        ], { prefix: 'pw-op-snapshot' }),
      },
      before: workspace.snapshot.record,
      expectedOperatorSha256: sha256Hex(files['entry.js']),
    },
    ...(workspace.extraOutputs ?? []).map(extra => {
      const extraOp = extra.record.process?.[0];
      const isProv = extra.mode === 'provider';
      return {
        kind: 'file',
        role: 'extra-output',
        name: extra.name,
        method: 'PATCH',
        payload: {
          process: ensureProcessOperatorIds([
            ensureOperatorIdentity({
              ...extraOp,
              args: {
                ...extraOp.args,
                mode: 'script',
                content: files['entry.js'],
                arguments: { ...(extraOp.args?.arguments ?? {}) },
              },
            }, {
              fallbackId: isProv ? 'pw-op-provider' : 'pw-op-overlay',
              defaultName: isProv ? 'ProxyFlow 纯节点输出' : 'ProxyFlow 平台差异输出',
            }),
            ...extra.record.process.slice(1),
          ], { prefix: isProv ? 'pw-op-provider' : 'pw-op-overlay' }),
        },
        before: extra.record,
        expectedOperatorSha256: sha256Hex(files['entry.js']),
      };
    }),
    {
      // Single atomic PATCH for editor.html + host-editor.js prevents any E_EDITOR_HOST_CONTENT 500 window.
      kind: 'file',
      role: 'workbench',
      name: workspace.workbench.name,
      method: 'PATCH',
      payload: {
        content: files['editor.html'],
        process: ensureProcessOperatorIds([
          ensureOperatorIdentity({
            ...wbOp,
            args: {
              ...wbOp.args,
              mode: 'script',
              content: files['host-editor.js'],
              arguments: { ...(wbOp.args?.arguments ?? {}) },
            },
          }, { fallbackId: 'pw-op-workbench', defaultName: 'ProxyFlow 工作台' }),
          ...workspace.workbench.record.process.slice(1),
        ], { prefix: 'pw-op-workbench' }),
      },
      before: workspace.workbench.record,
      expectedContentSha256: sha256Hex(files['editor.html']),
      expectedOperatorSha256: sha256Hex(files['host-editor.js']),
    },
  ];

  let engineSummary = { skipped: true, mode: null, script: null };
  if (!skipEngine) {
    const colRec = workspace.collection.record;
    const origProcess = Array.isArray(colRec.process) ? colRec.process : [];
    const matched = workspace.engineOps;

    let nextProcess;
    let resolvedMode;
    let resolvedScript;

    if (matched.length > 0) {
      const firstInfo = matched[0].info;
      resolvedScript = engineScript === 'auto' ? (firstInfo.kind || 'pipeline') : engineScript;
      resolvedMode = engineMode === 'preserve' ? firstInfo.mode : engineMode;
      const artifactFile = ENGINE_SCRIPT_FILES[resolvedScript];
      if (!artifactFile) throw new Error(`E_INVALID_ENGINE_SCRIPT: ${resolvedScript}`);
      const nextContent = resolvedMode === 'link'
        ? (typeof releaseUrlForEngine === 'function' ? releaseUrlForEngine(artifactFile) : '')
        : files[artifactFile];
      if (!nextContent) throw new Error('E_ENGINE_LINK_URL_REQUIRED');

      const matchedIndices = new Set(matched.map(m => m.index));
      nextProcess = origProcess.map((op, idx) => {
        if (!matchedIndices.has(idx)) return op;
        const itemKind = engineScript === 'auto'
          ? (matched.find(m => m.index === idx)?.info?.kind || resolvedScript)
          : resolvedScript;
        const itemFile = ENGINE_SCRIPT_FILES[itemKind] || artifactFile;
        const itemContent = resolvedMode === 'link'
          ? releaseUrlForEngine(itemFile)
          : files[itemFile];
        return ensureOperatorIdentity({
          ...op,
          args: {
            ...(op.args ?? {}),
            mode: resolvedMode,
            content: itemContent,
            arguments: { ...(op.args?.arguments ?? {}) },
          },
        }, { fallbackId: `pw-op-engine-${itemKind}`, defaultName: 'ProxyFlow 命名与检测引擎' });
      });
    } else {
      // Collection had no ProxyFlow engine operator yet: append one cleanly bound to policyFile.
      resolvedScript = engineScript === 'auto' ? 'pipeline' : engineScript;
      resolvedMode = engineMode === 'preserve' ? 'script' : engineMode;
      const artifactFile = ENGINE_SCRIPT_FILES[resolvedScript];
      if (!artifactFile) throw new Error(`E_INVALID_ENGINE_SCRIPT: ${resolvedScript}`);
      const nextContent = resolvedMode === 'link'
        ? (typeof releaseUrlForEngine === 'function' ? releaseUrlForEngine(artifactFile) : '')
        : files[artifactFile];
      if (!nextContent) throw new Error('E_ENGINE_LINK_URL_REQUIRED');
      const newOp = ensureOperatorIdentity({
        type: 'Script Operator',
        args: {
          mode: resolvedMode,
          content: nextContent,
          arguments: workspace.policyFile ? { policyFile: workspace.policyFile } : {},
        },
      }, { fallbackId: `pw-op-engine-${resolvedScript}`, defaultName: 'ProxyFlow 命名与检测引擎' });
      nextProcess = [...origProcess, newOp];
    }

    // Always keep Quick Setting Operator at process[0] and ensure every non-Quick-Setting
    // operator has a unique string `id` so official Sub-Store frontend edits never collide on undefined.
    const quickIdx = nextProcess.findIndex(op => op?.type === 'Quick Setting Operator');
    if (quickIdx === -1) {
      nextProcess = [defaultQuickSettingOperator(), ...nextProcess];
    } else if (quickIdx > 0) {
      const [quickOp] = nextProcess.splice(quickIdx, 1);
      nextProcess = [quickOp, ...nextProcess];
    }
    nextProcess = ensureProcessOperatorIds(nextProcess, { prefix: 'pw-op-col' });

    steps.push({
      kind: 'collection',
      role: 'collection',
      name: workspace.collection.name,
      method: 'PATCH',
      payload: { process: nextProcess },
      before: colRec,
      expectedEngineMode: resolvedMode,
      expectedEngineScript: resolvedScript,
    });
    engineSummary = { skipped: false, mode: resolvedMode, script: resolvedScript };
  }

  return {
    steps,
    engineSummary,
    protectedFileNames: workspace.protectedFileNames,
    protectedDigests: workspace.protectedDigests,
  };
}

/**
 * Plan a brand-new ProxyFlow workspace installation in Sub-Store.
 * Refuses to overwrite existing files so user workspaces are never clobbered accidentally.
 */
export function planFreshInstall({
  prefix,
  profileId,
  collectionName,
  templateContent,
  policyContent,
  files,
  engineMode = 'script', // 'script' | 'link'
  engineScript = 'pipeline',
  releaseUrlForEngine = null,
  existingFileNames = [],
  existingCollection = null,
} = {}) {
  if (!isValidWorkspaceFileName(prefix)) throw new Error('E_INVALID_PREFIX');
  if (!isValidProfileId(profileId)) throw new Error('E_INVALID_PROFILE_ID');
  if (!collectionName || typeof collectionName !== 'string' || !collectionName.trim()) {
    throw new Error('E_INVALID_COLLECTION_NAME');
  }
  if (typeof templateContent !== 'string' || !templateContent.trim()) throw new Error('E_TEMPLATE_CONTENT_REQUIRED');
  if (typeof policyContent !== 'string' || !policyContent.trim()) throw new Error('E_POLICY_CONTENT_REQUIRED');
  if (!['script', 'link'].includes(engineMode)) throw new Error(`E_INVALID_ENGINE_MODE: ${engineMode}`);
  const artifactFile = ENGINE_SCRIPT_FILES[engineScript];
  if (!artifactFile) throw new Error(`E_INVALID_ENGINE_SCRIPT: ${engineScript}`);
  const engineContent = engineMode === 'link'
    ? (typeof releaseUrlForEngine === 'function' ? releaseUrlForEngine(artifactFile) : '')
    : files[artifactFile];
  if (!engineContent) throw new Error('E_ENGINE_LINK_URL_REQUIRED');

  const names = {
    core: `${prefix}-Core`,
    template: `${prefix}-Template`,
    policy: `${prefix}-Policy`,
    output: `${prefix}-Output`,
    snapshot: `${prefix}-Snapshot`,
    workbench: `${prefix}-Workbench`,
  };
  for (const name of Object.values(names)) {
    if (!isValidWorkspaceFileName(name)) throw new Error(`E_INVALID_WORKSPACE_FILE_NAME: ${name}`);
  }
  const existing = new Set(existingFileNames);
  const collisions = Object.values(names).filter(n => existing.has(n));
  if (collisions.length) {
    throw new Error(`E_INSTALL_FILE_EXISTS: ${collisions.join(', ')}`);
  }

  const steps = [
    {
      kind: 'file',
      role: 'core',
      name: names.core,
      method: 'POST',
      payload: { name: names.core, source: 'local', content: files['policy.js'], process: [] },
    },
    {
      kind: 'file',
      role: 'template',
      name: names.template,
      method: 'POST',
      payload: { name: names.template, source: 'local', content: templateContent, process: [] },
    },
    {
      kind: 'file',
      role: 'policy',
      name: names.policy,
      method: 'POST',
      payload: { name: names.policy, source: 'local', content: policyContent, process: [] },
    },
    {
      kind: 'file',
      role: 'output',
      name: names.output,
      method: 'POST',
      payload: {
        name: names.output,
        source: 'local',
        content: 'generate',
        process: [{
          id: 'pw-op-output',
          customName: 'ProxyFlow 订阅生成',
          type: 'Script Operator',
          args: {
            mode: 'script',
            content: files['entry.js'],
            arguments: {
              profileId,
              collection: collectionName,
              bundleFile: names.core,
              templateFile: names.template,
              policyFile: names.policy,
              snapshotFile: names.snapshot,
            },
          },
        }],
      },
    },
    {
      kind: 'file',
      role: 'snapshot',
      name: names.snapshot,
      method: 'POST',
      payload: {
        name: names.snapshot,
        source: 'local',
        content: 'snapshot',
        process: [{
          id: 'pw-op-snapshot',
          customName: 'ProxyFlow 节点快照',
          type: 'Script Operator',
          args: {
            mode: 'script',
            content: files['entry.js'],
            arguments: {
              profileId,
              mode: 'snapshot',
              outputFile: names.output,
              bundleFile: names.core,
            },
          },
        }],
      },
    },
    {
      kind: 'file',
      role: 'workbench',
      name: names.workbench,
      method: 'POST',
      payload: {
        name: names.workbench,
        source: 'local',
        content: files['editor.html'],
        process: [{
          id: 'pw-op-workbench',
          customName: 'ProxyFlow 工作台',
          type: 'Script Operator',
          args: {
            mode: 'script',
            content: files['host-editor.js'],
            arguments: {
              outputFile: names.output,
              snapshotFile: names.snapshot,
            },
          },
        }],
      },
    },
  ];

  // Attach engine operator to existing collection (or create an empty collection ready for subscriptions)
  const engineOp = {
    id: `pw-op-engine-${engineScript}`,
    customName: 'ProxyFlow 命名与检测引擎',
    type: 'Script Operator',
    args: {
      mode: engineMode,
      content: engineContent,
      arguments: { policyFile: names.policy },
    },
  };
  if (existingCollection) {
    const origProcess = Array.isArray(existingCollection.process) ? existingCollection.process : [];
    const withoutOld = origProcess.filter(op => !classifyEngineOperator(op, { activePolicyFile: names.policy }).matched);
    const hasQuick = withoutOld.some(op => op?.type === 'Quick Setting Operator');
    const nextProcess = ensureProcessOperatorIds(
      hasQuick ? [...withoutOld, engineOp] : [defaultQuickSettingOperator(), ...withoutOld, engineOp],
      { prefix: 'pw-op-col' },
    );
    steps.push({
      kind: 'collection',
      role: 'collection',
      name: collectionName,
      method: 'PATCH',
      payload: { process: nextProcess },
      before: existingCollection,
    });
  } else {
    steps.push({
      kind: 'collection',
      role: 'collection',
      name: collectionName,
      method: 'POST',
      payload: {
        name: collectionName,
        subscriptions: [],
        process: [defaultQuickSettingOperator(), engineOp],
      },
    });
  }

  return { names, steps, engineMode, engineScript };
}
