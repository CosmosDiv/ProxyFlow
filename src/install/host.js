// Sub-Store Files operator. Never accept a URL or send the management path to GitHub.
const req = $options?._req;
const name = $file?.name;
const query = Object.entries(req?.query ?? {}).filter(([k, v]) => k !== 'share' || v !== 'true');
if (req?.method !== 'GET' || !/^ProxyFlow-Install(_\d+)?$/.test(name) ||
    req.params?.name !== name || !req.path?.endsWith('/api/file/' + name) ||
    query.length > 1 || (query.length && req.headers?.['x-proxyflow-action'] !== 'install')) {
  throw new Error('E_INSTALL_ROUTE');
}
const sha = value => process.getBuiltinModule('node:crypto').createHash('sha256').update(value.trim()).digest('hex');
const pins = __PINS__;
if (sha($content) !== '__HTML_HASH__') throw new Error('E_INSTALL_CONTENT');
const headers = {
  'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src 'sha256-__SCRIPT_HASH__'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};
if (!query.length) {
  headers['Content-Type'] = 'text/html; charset=utf-8';
  headers['Content-Disposition'] = 'inline';
} else if (query[0][0] === 'pfAsset' && typeof query[0][1] === 'string' && Object.hasOwn(pins, query[0][1])) {
  const response = await fetch('https://github.com/CosmosDiv/ProxyFlow/releases/download/v__VERSION__/' + query[0][1],
    { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error('E_INSTALL_DOWNLOAD');
  const bytes = await response.arrayBuffer();
  if (process.getBuiltinModule('node:crypto').createHash('sha256').update(new Uint8Array(bytes)).digest('hex') !== pins[query[0][1]]) {
    throw new Error('E_INSTALL_INTEGRITY');
  }
  $content = new TextDecoder().decode(bytes);
  headers['Content-Type'] = 'text/plain; charset=utf-8';
} else if (query[0][0] === 'pfList' && query[0][1] === '1') {
  const files = $substore.read('files') ?? [];
  const groups = $substore.read('collections') ?? [];
  const subs = $substore.read('subs') ?? [];
  const archives = $substore.read('archives') ?? [];
  const byName = new Map(files.map(file => [file.name, file]));
  const script = file => {
    const op = file?.process?.[0];
    return file?.source === 'local' && file.process?.length === 1 && op.type === 'Script Operator' &&
      !op.disabled && op.args?.mode === 'script' ? op.args : null;
  };
  // Match bindings and pinned content, never identify an installation by the prefix alone.
  const workspaces = [];
  for (const file of files) {
    const prefix = /^([A-Za-z0-9][A-Za-z0-9_-]{0,47})-Workbench$/.exec(file.name)?.[1];
    if (!prefix) continue;
    const get = suffix => byName.get(prefix + '-' + suffix);
    const host = script(file), output = script(get('Output')), snapshot = script(get('Snapshot'));
    const args = output?.arguments, snap = snapshot?.arguments, links = host?.arguments;
    const core = get('Core')?.content;
    const version = /^\/\/ Proxy Workflow (\d+\.\d+\.\d+(?:-[\w.-]+)?) file bundle/.exec(core)?.[1];
    if (!version || !args || !snap || !links || !get('Template') || !get('Policy') ||
        (args.mode ?? 'generate') !== 'generate' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(args.collection) ||
        links.outputFile !== prefix + '-Output' || links.snapshotFile !== prefix + '-Snapshot' ||
        args.snapshotFile !== links.snapshotFile || snap.outputFile !== links.outputFile || snap.mode !== 'snapshot' ||
        args.profileId !== prefix.toLowerCase() || snap.profileId !== args.profileId || snap.snapshotId !== args.snapshotId ||
        args.bundleFile !== prefix + '-Core' || snap.bundleFile !== args.bundleFile ||
        args.templateFile !== prefix + '-Template' || args.policyFile !== prefix + '-Policy' ||
        !groups.some(group => group.name === args.collection) ||
        !output.content?.includes(sha(core)) || snapshot.content !== output.content ||
        !file.content || !host.content?.includes(sha(file.content))) continue;
    workspaces.push({ prefix, version });
  }
  // Keep subscription bodies, URLs, scripts, settings and credentials out of the response.
  const referenced = new Set(groups.flatMap(group => group.subscriptions ?? []));
  for (const file of files) if (file.sourceType === 'subscription') referenced.add(file.sourceName);
  for (const task of $substore.read('artifacts') ?? []) if (task.type === 'subscription') referenced.add(task.source);
  $content = JSON.stringify({
    referenced: subs.filter(sub => referenced.has(sub.name)).map(sub => sub.name),
    sources: subs.map(sub => sub.name),
    used: [...files, ...groups, ...subs, ...archives].map(item => item.name)
      .filter(n => typeof n === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}-(Core|Template|Policy|Output|Snapshot|Workbench|Collection|Secrets)$/i.test(n)),
    workspaces,
  });
  headers['Content-Type'] = 'application/json; charset=utf-8';
} else throw new Error('E_INSTALL_ROUTE');
$options._res = { headers };
