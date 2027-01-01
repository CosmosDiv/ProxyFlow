import { initialWorkspace } from '../src/install/initial.mjs';
import { NODEFORM_VERSION } from '../src/nodeform/schema.mjs';
import { IPLENS_VERSION } from '../src/iplens/schema.mjs';
import { buildReleaseManifest, planFreshInstall, verifyReleaseBundle } from '../src/release.mjs';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import {
  generationFetchParameter,
  generationIdPattern,
  inspectionFetchParameter,
  inspectionParameter,
  notifyTestParameter,
  platformDownloadParameter,
  refreshScopeParameter,
  refreshScopePattern,
  refreshTargetParameter,
  refreshTargetPattern,
  upgradeActionHeader,
  upgradeActionParameter,
  upgradeActionPattern,
  upgradeMirrorParameter,
  upgradeRepoParameter,
  upgradeTagParameter,
} from '../src/snapshots.mjs';

const output = new URL('../dist/', import.meta.url);
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
await mkdir(output, { recursive: true });
const vendors = await Promise.all(['yaml', 'ajv', 'fast-deep-equal', 're2js'].map(async name => {
  const dir = new URL(`../node_modules/${name}/`, import.meta.url);
  const { version, license } = JSON.parse(await readFile(new URL('package.json', dir), 'utf8'));
  const text = await readFile(new URL('LICENSE', dir), 'utf8');
  return `${name} ${version} (${license})\n\n${text.trim()}\n`;
}));
const attribution = await readFile(new URL('../NOTICE.md', import.meta.url), 'utf8');
const notices = [attribution, ...vendors].join('\n----------------------------------------\n\n');
const copyright = `/*\nThird-party notices for bundled code\n\n${notices.replaceAll('*/', '* /')}*/\n`;
await writeFile(new URL('THIRD-PARTY-NOTICES.txt', output), notices);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/substore.mjs', import.meta.url))],
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'ProxyWorkflow',
  target: 'es2022', charset: 'utf8', minifyWhitespace: true,
  minifyIdentifiers: true,
  minifySyntax: true,
  legalComments: 'inline',
});
const invoke = `
if ($arguments?.validation === 'mihomo' && ($arguments?.mode ?? 'generate') === 'generate' && $file?.process?.length !== 1) {
  throw new Error('E_MIHOMO_FILE_OPERATIONS');
}
const request = $options?._req;
const requestId = request?.method === 'GET' && request.params?.name === $file?.name
  ? request.query?.[ProxyWorkflow.generationParameter] : undefined;
const rawGenFetchId = request?.method === 'GET' && request.params?.name === $file?.name
  ? request.query?.[${JSON.stringify(generationFetchParameter)}] : undefined;
const genFetchId = typeof rawGenFetchId === 'string' && new RegExp(${JSON.stringify(generationIdPattern.source)}).test(rawGenFetchId)
  ? rawGenFetchId : '';
const rawInspectFetchId = !genFetchId && request?.method === 'GET' && request.params?.name === $file?.name
  ? request.query?.[${JSON.stringify(inspectionFetchParameter)}] : undefined;
const inspectFetchId = typeof rawInspectFetchId === 'string' && new RegExp(${JSON.stringify(generationIdPattern.source)}).test(rawInspectFetchId)
  ? rawInspectFetchId : '';
const inspectionId = !genFetchId && !inspectFetchId && request?.method === 'GET' && request.params?.name === $file?.name
  ? request.query?.[${JSON.stringify(inspectionParameter)}] : undefined;
const inspect = typeof inspectionId === 'string' && new RegExp(${JSON.stringify(generationIdPattern.source)}).test(inspectionId);
const notifyTestId = !genFetchId && !inspectFetchId && request?.method === 'GET' && request.params?.name === $file?.name
  ? request.query?.[${JSON.stringify(notifyTestParameter)}] : undefined;
const notifyTest = !inspect && typeof notifyTestId === 'string' && new RegExp(${JSON.stringify(generationIdPattern.source)}).test(notifyTestId);
const rawUpgradeAction = !genFetchId && !inspectFetchId && !inspect && !notifyTest && request?.method === 'GET' && request.params?.name === $file?.name
  ? request.query?.[${JSON.stringify(upgradeActionParameter)}] : undefined;
const upgradeAction = typeof rawUpgradeAction === 'string' && new RegExp(${JSON.stringify(upgradeActionPattern.source)}).test(rawUpgradeAction)
  ? rawUpgradeAction : '';
const upgradeHeaderVal = String(request?.headers?.[${JSON.stringify(upgradeActionHeader)}] ?? request?.headers?.['X-ProxyFlow-Action'] ?? '').toLowerCase();
const upgradeAllowed = upgradeAction && ((upgradeAction === 'status' || upgradeAction === 'check') || upgradeHeaderVal === 'upgrade');
const rawRefreshScope = inspect ? request?.query?.[${JSON.stringify(refreshScopeParameter)}] : undefined;
const rawRefreshTarget = inspect ? request?.query?.[${JSON.stringify(refreshTargetParameter)}] : undefined;
const refreshScope = typeof rawRefreshScope === 'string' && new RegExp(${JSON.stringify(refreshScopePattern.source)}).test(rawRefreshScope) ? rawRefreshScope : undefined;
const refreshTarget = refreshScope === 'node' && typeof rawRefreshTarget === 'string' && new RegExp(${JSON.stringify(refreshTargetPattern.source)}).test(rawRefreshTarget) ? rawRefreshTarget : undefined;
const effectiveRequestId = genFetchId || inspectFetchId || (inspect ? inspectionId : '') || requestId;
const platform = request?.method === 'GET' && request.params?.name === $file?.name
  ? request.query?.[${JSON.stringify(platformDownloadParameter)}] : undefined;
$arguments = genFetchId
  ? { ...$arguments, mode: 'gen-fetch' }
  : inspectFetchId
    ? { ...$arguments, mode: 'inspect-fetch' }
    : inspect
      ? { ...$arguments, mode: 'inspect', ...(refreshScope && (refreshScope !== 'node' || refreshTarget) ? { refreshScope, ...(refreshTarget ? { refreshTarget } : {}) } : {}) }
  : notifyTest
    ? { ...$arguments, mode: 'test-bark' }
    : upgradeAllowed
      ? {
        ...$arguments,
        mode: 'upgrade-' + upgradeAction,
        ...(typeof request?.query?.[${JSON.stringify(upgradeRepoParameter)}] === 'string' ? { upgradeRepo: request.query[${JSON.stringify(upgradeRepoParameter)}] } : {}),
        ...(typeof request?.query?.[${JSON.stringify(upgradeTagParameter)}] === 'string' ? { upgradeTag: request.query[${JSON.stringify(upgradeTagParameter)}] } : {}),
        ...(typeof request?.query?.[${JSON.stringify(upgradeMirrorParameter)}] === 'string' ? { upgradeMirror: request.query[${JSON.stringify(upgradeMirrorParameter)}] } : {}),
      }
      : platform !== undefined ? { ...$arguments, platformDownload: platform } : $arguments;
$content = await ProxyWorkflow.generate({
  args: $arguments,
  fileName: $file?.name,
  inlineContent: typeof $content === 'string' ? $content : '',
  produceArtifact,
  cache: scriptResourceCache,
  store: $substore,
  requestId: effectiveRequestId,
  warn: message => $substore.warn(message),
  reportSnapshot: receipt => {
    if (!$options) return;
    const response = $options._res ??= {};
    const headers = response.headers ??= {};
    headers[ProxyWorkflow.snapshotHeader] = receipt;
    if (typeof effectiveRequestId === 'string' && effectiveRequestId) headers['Cache-Control'] = 'no-store';
  }
});
if ((inspect || inspectFetchId || notifyTest || upgradeAllowed) && $options) {
  const response = $options._res ??= {};
  const headers = response.headers ??= {};
  headers['Content-Type'] = 'application/json; charset=utf-8';
  headers['Cache-Control'] = 'no-store';
}
`;
const marker = `// Proxy Workflow ${version} file bundle\n`;
const pack = text => gzipSync(text, { level: 9 }).toString('base64').match(/.{1,100}/g).map(line => JSON.stringify(line)).join(' +\n');
const policyScript = marker + copyright + `const unpack = process.getBuiltinModule('node:zlib').gunzipSync;
const bundled = unpack(Buffer.from(\n${pack(bundle.outputFiles[0].text + invoke)}\n, 'base64')).toString('utf8');
const Run = Object.getPrototypeOf(async function () {}).constructor;
const execute = new Run('$arguments', '$file', 'produceArtifact', 'ProxyUtils', 'scriptResourceCache', '$substore', '$content', '$options',
  bundled + '\\nreturn $content;');
$content = await execute($arguments, $file, produceArtifact, ProxyUtils, scriptResourceCache, $substore, $content,
  typeof $options === 'undefined' ? undefined : $options);
`;
const bundleDigest = createHash('sha256').update(policyScript.trim()).digest('hex');
await writeFile(new URL('policy.js', output), policyScript);
const entry = `const args = $arguments ?? {};
let parts = $files;
if (args.bundleFile !== undefined || args.mode === 'snapshot' || args.mode === 'inspect' || args.mode === 'provider') {
  if (typeof args.bundleFile !== 'string' || !args.bundleFile.trim() || args.bundleFile.includes('/') ||
      args.bundleFile === $file?.name) throw new Error('E_BUNDLE_FILE');
  try {
    parts = JSON.parse(await produceArtifact({ type: 'file', name: args.bundleFile, produceType: 'raw' }));
  } catch {
    throw new Error('E_BUNDLE_FILE');
  }
}
if (!Array.isArray(parts) || parts.length !== 1 || typeof parts[0] !== 'string' ||
    !parts[0].startsWith(${JSON.stringify(marker)})) throw new Error('E_BUNDLE_VERSION');
const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts[0].trim()));
const digest = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
if (digest !== ${JSON.stringify(bundleDigest)}) throw new Error('E_BUNDLE_DIGEST');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('$arguments', '$file', 'produceArtifact', 'ProxyUtils', 'scriptResourceCache',
  '$substore', '$content', '$options', parts[0] + '\\nreturn $content;');
$content = await run(args, $file, produceArtifact, ProxyUtils, scriptResourceCache, $substore, $content,
  typeof $options === 'undefined' ? undefined : $options);
`;
await writeFile(new URL('entry.js', output), entry);

const editorDir = new URL('../src/editor/', import.meta.url);
const editor = await build({
  entryPoints: [fileURLToPath(new URL('editor.mjs', editorDir))],
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2022', charset: 'utf8', minifyWhitespace: true,
  minifyIdentifiers: true,
  minifySyntax: true,
  loader: { '.yaml': 'text' },
  define: {
    PW_ENTRY_SOURCE: JSON.stringify(entry),
    PW_VERSION: JSON.stringify(version),
    PW_NODEFORM_VERSION: JSON.stringify(NODEFORM_VERSION),
    PW_IPLENS_VERSION: JSON.stringify(IPLENS_VERSION),
  },
  legalComments: 'inline',
});
const [html, css] = await Promise.all(['index.html', 'style.css'].map(name => readFile(new URL(name, editorDir), 'utf8')));
const inline = editor.outputFiles[0].text.replace(/\r\n?/g, '\n');
const bootstrap = `(async () => {
  try {
    const bytes = Uint8Array.from(atob(\n${pack(inline)}\n), char => char.charCodeAt(0));
    const decoded = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')));
    const script = document.createElement('script');
    script.textContent = await decoded.text();
    document.body.append(script);
  } catch {
    document.querySelector('#app').textContent = '无法打开工作台，请使用支持 GZIP 压缩流的浏览器。';
  }
})();`;
const editorHTML = html
  .replace('<!-- STYLE -->', () => `<!-- Third-party notices are included in the distribution. --><style>${css}</style>`)
  .replace('<!-- SCRIPT -->', () => `<script>${bootstrap}</script>`);
await writeFile(new URL('editor.html', output), editorHTML);


const processors = [
  ['rename', '../src/rename.mjs', "return Rename.renameNodes(proxies, { args: $arguments, produce: ProxyUtils.produce });", 'Rename',
    '// ProxyFlow Reference Renamer\n'],
  ['quality-reference', '../src/quality-reference.mjs', `return Reference.runReference(proxies, {
  args: $arguments, cache: scriptResourceCache, produce: ProxyUtils.produce,
  probe: Reference.referenceProbe, query: Reference.referenceQuery,
  report: stats => $substore.info('PW quality simulation ' + JSON.stringify(stats))
});`, 'Reference',
    '// ProxyFlow Offline Quality Reference Fixture\n'],
  ['nodeform', '../src/nodeform/substore-entry.mjs', `return NodeFormEntry.runSubStoreNodeForm(proxies, {
  args: typeof $arguments === 'object' && $arguments ? $arguments : {},
  produce: typeof ProxyUtils !== 'undefined' ? ProxyUtils.produce : undefined,
  produceArtifact: typeof produceArtifact === 'function' ? produceArtifact : undefined,
  $: typeof $substore !== 'undefined' ? $substore : undefined,
});`, 'NodeFormEntry',
    `// ProxyFlow NodeForm v${NODEFORM_VERSION} — Sub-Store Native Node Standardization Operator (build ${version})\n// Supports V2.1.6 Chinese & canonical English $arguments, plus optional configFile JSON.\n`],
  ['iplens', '../src/iplens/substore-entry.mjs', `return IPLensEntry.runSubStoreIPLens(proxies, {
  args: typeof $arguments === 'object' && $arguments ? $arguments : {},
  cache: typeof scriptResourceCache !== 'undefined' ? scriptResourceCache : undefined,
  produce: typeof ProxyUtils !== 'undefined' ? ProxyUtils.produce : undefined,
  produceArtifact: typeof produceArtifact === 'function' ? produceArtifact : undefined,
  $: typeof $substore !== 'undefined' ? $substore : undefined,
});`, 'IPLensEntry',
    `// ProxyFlow IPLens v${IPLENS_VERSION} — Sub-Store Native IP Quality & Attribution Operator (build ${version})\n// Multi-source API15 + verified Web3 (Ipregistry MANUAL_ONLY), layered cache & exempt-first protection.\n// Web demo adapters adapted from xykt/IPQuality (AGPL-3.0 reference).\n`],
  ['proxyflow-pipeline', '../src/pipeline/substore-entry.mjs', `return PipelineEntry.runSubStorePipeline(proxies, {
  args: typeof $arguments === 'object' && $arguments ? $arguments : {},
  cache: typeof scriptResourceCache !== 'undefined' ? scriptResourceCache : undefined,
  produce: typeof ProxyUtils !== 'undefined' ? ProxyUtils.produce : undefined,
  produceArtifact: typeof produceArtifact === 'function' ? produceArtifact : undefined,
  $: typeof $substore !== 'undefined' ? $substore : undefined,
});`, 'PipelineEntry',
    `// ProxyFlow Unified Pipeline v${version} — NodeForm + IPLens Combined Sub-Store Operator (build ${version})\n// Toggles: enableNodeForm=1, enableIPLens=1, optional policyFile / configFile & secretsFile.\n`],
];
const builtProcessorTexts = {};
for (const [name, entryPath, invokeOperator, namespace, banner] of processors) {
  const outputFile = await build({
    entryPoints: [fileURLToPath(new URL(entryPath, import.meta.url))],
    bundle: true, write: false, format: 'iife', globalName: namespace, target: 'es2022', charset: 'utf8', minifyWhitespace: true,
    minifyIdentifiers: true, minifySyntax: true,
  });
  const text = banner + outputFile.outputFiles[0].text + `
async function operator(proxies) {
${invokeOperator}
}
`;
  builtProcessorTexts[`${name}.js`] = text;
  await writeFile(new URL(`${name}.js`, output), text);
}
const host = await readFile(new URL('host.js', editorDir), 'utf8');
const apiHelper = await build({
  entryPoints: [fileURLToPath(new URL('../src/iplens/api-check.mjs', import.meta.url))],
  bundle: true, write: false, format: 'iife', globalName: 'PFChecks', target: 'es2022', charset: 'utf8', minify: true,
});
const hostEditorScript = host
  .replace('/*__API_DIAGNOSTICS__*/ {}', () => `await (async () => { ${apiHelper.outputFiles[0].text}
    return PFChecks.apiDiagnostics(apiOptions);
  })()`)
  .replace('__EDITOR_DIGEST__', createHash('sha256').update(editorHTML.trim()).digest('hex'))
  .replace('__EDITOR_SCRIPT_DIGESTS__', [bootstrap, inline]
    .map(script => `'sha256-${createHash('sha256').update(script).digest('base64')}'`).join(' '));
await writeFile(new URL('host-editor.js', output), hostEditorScript);

// Emit a 100% deterministic machine-readable release manifest for GitHub Releases & CLI upgrades.
const releaseFiles = {
  'policy.js': policyScript,
  'entry.js': entry,
  'editor.html': editorHTML,
  'host-editor.js': hostEditorScript,
  'proxyflow-pipeline.js': builtProcessorTexts['proxyflow-pipeline.js'],
  'iplens.js': builtProcessorTexts['iplens.js'],
  'nodeform.js': builtProcessorTexts['nodeform.js'],
  'THIRD-PARTY-NOTICES.txt': notices,
};
const manifest = buildReleaseManifest({
  version,
  nodeformVersion: NODEFORM_VERSION,
  iplensVersion: IPLENS_VERSION,
  files: releaseFiles,
});
const selfCheck = verifyReleaseBundle(manifest, releaseFiles);
if (!selfCheck.ok) {
  throw new Error(`Build self-verification failed: ${selfCheck.errors.join('; ')}`);
}
await writeFile(new URL('release-manifest.json', output), JSON.stringify(manifest, null, 2) + '\n');

const { templateContent, policyContent } = await initialWorkspace();
const { steps } = planFreshInstall({
  prefix: 'ProxyFlow', profileId: 'proxyflow', collectionName: 'ProxyFlow-Collection',
  templateContent, policyContent, files: releaseFiles,
});
const installer = (await readFile(new URL('../src/install/index.html', import.meta.url), 'utf8'))
  .replace('__VERSION__', version)
  .replace('__DATA__', () => JSON.stringify(steps).replaceAll('<', '\\u003c'));
await writeFile(new URL('install.html', output), installer);

// The Files import carries the same fresh-install plan, with large programs replaced by pinned asset names.
const programs = ['policy.js', 'entry.js', 'editor.html', 'host-editor.js', 'proxyflow-pipeline.js'];
const pins = Object.fromEntries(programs.map(name => [name, manifest.artifacts[name].sha256]));
const plan = steps.map(({ payload }) => JSON.parse(JSON.stringify(payload, (key, value) =>
  key === 'content' ? programs.find(name => releaseFiles[name] === value) ?? value : value)));
const digest = (text, format = 'hex') => createHash('sha256').update(text).digest(format);
const offline = gzipSync(JSON.stringify(steps.map(step => step.payload)), { level: 9 });
await writeFile(new URL('ProxyFlow-Offline.pfpack', output), offline);
const installDir = new URL('../src/install/', import.meta.url);
const quick = await build({
  entryPoints: [fileURLToPath(new URL('quick.mjs', installDir))],
  bundle: true, write: false, format: 'iife', target: 'es2022', charset: 'utf8', minify: true,
  define: { PF_INSTALL: JSON.stringify({ version, plan, pins, offline: digest(offline) }) },
});
const script = quick.outputFiles[0].text.replace(/\r\n?/g, '\n');
if (/<\/script/i.test(script)) throw new Error('Unsafe installation script boundary');
const content = (await readFile(new URL('quick.html', installDir), 'utf8')).trim()
  .replace('__VERSION__', version)
  .replace('<!-- SCRIPT -->', () => '<script>' + script + '</script>');
const operator = (await readFile(new URL('host.js', installDir), 'utf8'))
  .replace('__HTML_HASH__', digest(content))
  .replace('__SCRIPT_HASH__', digest(script, 'base64'))
  .replace('__VERSION__', version)
  .replace('__PINS__', JSON.stringify(pins));
const record = {
  name: 'ProxyFlow-Install', displayName: 'ProxyFlow 安装程序', source: 'local', content,
  process: [{ id: 'pw-install', type: 'Script Operator', args: { mode: 'script', content: operator, arguments: {} } }],
};
await writeFile(new URL('ProxyFlow-Install.json', output), JSON.stringify(record) + '\n');
