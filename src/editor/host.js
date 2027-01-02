// Sub-Store Files script for an explicitly installed, private workspace.
const name = $file?.name;
const { outputFile, snapshotFile } = $arguments ?? {};
const validName = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value);
if (![name, outputFile, snapshotFile].every(validName) || new Set([name, outputFile, snapshotFile]).size !== 3) {
  throw new Error('E_EDITOR_HOST_ARGUMENT');
}

const request = $options?._req;
const query = Object.entries(request?.query ?? {}).filter(([key, value]) => key !== 'share' || value !== 'true');
const runStatus = query.length === 1 && query[0][0] === 'pwEngine' && query[0][1] === 'status';
const engineBinding = query.length === 1 && query[0][0] === 'pwEngine' && query[0][1] === 'binding';
const repairActionHeader = String(request?.headers?.['x-proxyflow-action'] ?? request?.headers?.['X-ProxyFlow-Action'] ?? '').toLowerCase();
const maintenance = query.length === 1 && query[0][0] === 'pwMaintenance' &&
  ['finish', 'recover'].includes(query[0][1]) && repairActionHeader === 'maintenance' ? query[0][1] : '';
const apiTest = query.length === 1 && query[0][0] === 'pwEngine' && query[0][1] === 'test-api' && repairActionHeader === 'test-api';
const engineRepair = query.length === 1 && query[0][0] === 'pwEngine' && query[0][1] === 'repair' && repairActionHeader === 'repair';
if (request?.method !== 'GET' || request.params?.name !== name ||
    !request.path?.endsWith('/api/file/' + name) ||
    (!maintenance && !engineBinding && !apiTest && !engineRepair && !runStatus && query.length > 0)) {
  throw new Error('E_EDITOR_HOST_ROUTE');
}
const createHash = typeof process === 'object' && process.getBuiltinModule?.('node:crypto')?.createHash;
const html = typeof $content === 'string' ? $content.trim() : '';
if (!createHash || createHash('sha256').update(html).digest('hex') !== '__EDITOR_DIGEST__') {
  throw new Error('E_EDITOR_HOST_CONTENT');
}

const files = typeof $substore === 'undefined' ? [] : $substore.read('files') ?? [];
const source = files.find(file => file.name === outputFile)?.process?.[0]?.args?.arguments ?? {};
const instance = source.snapshotId;
const journalKey = `pw.updating.v1:${instance || source.profileId}:${outputFile}`;
const pending = typeof $substore === 'undefined' ? null : $substore.read(journalKey);
const marker = 'id="online-config">null</script>';
$content = runStatus ? '' : html.replace(marker, 'id="online-config">' + JSON.stringify({ outputFile, snapshotFile, engineBinding: true, runStatus: true, ...(typeof pending?.savedAt === 'string' && /^[0-9T:.Z-]+$/.test(pending.savedAt) ? { pendingUpgrade: pending.savedAt } : {}) }) + '</script>');
$options._res = { headers: {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Disposition': 'inline',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; script-src __EDITOR_SCRIPT_DIGESTS__; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
} };

function summarizeRun(rawRunState) {
  return rawRunState && typeof rawRunState === 'object'
    ? {
      running: Boolean(rawRunState.running),
      kind: typeof rawRunState.kind === 'string' ? rawRunState.kind.slice(0, 16) : '',
      phase: typeof rawRunState.phase === 'string' ? rawRunState.phase.slice(0, 24) : '',
      done: Number.isInteger(rawRunState.done) ? rawRunState.done : 0,
      total: Number.isInteger(rawRunState.total) ? rawRunState.total : 0,
      startedAt: Number.isFinite(rawRunState.startedAt) ? rawRunState.startedAt : null,
      updatedAt: Number.isFinite(rawRunState.updatedAt) ? rawRunState.updatedAt : null,
      finishedAt: Number.isFinite(rawRunState.finishedAt) ? rawRunState.finishedAt : null,
      ok: typeof rawRunState.ok === 'boolean' ? rawRunState.ok : null,
      ...(Array.isArray(rawRunState.failedSources) ? { failedSources: rawRunState.failedSources } : {}),
      requestId: typeof rawRunState.requestId === 'string' ? rawRunState.requestId.slice(0, 64) : '',
      errorCode: typeof rawRunState.errorCode === 'string' ? rawRunState.errorCode.slice(0, 64) : '',
      logs: Array.isArray(rawRunState.logs)
        ? rawRunState.logs.slice(-25).filter(l => l && typeof l.text === 'string').map(l => ({
          t: Number.isFinite(l.t) ? l.t : 0,
          text: l.text.slice(0, 160),
        }))
        : [],
    }
    : null;
}

if (maintenance) {
  const collections = $substore.read('collections') ?? [];
  const digest = text => createHash('sha256').update(text).digest('hex');
  const records = JSON.parse(JSON.stringify({ files, collections }));
  const check = () => {
    const edits = (pending?.changes ?? []).map(change => {
      const item = records[change.kind].find(record => record.name === change.name);
      const field = change.index === null ? item : item?.process?.[change.index]?.args;
      if (typeof field?.content !== 'string' || (field.content !== change.old && digest(field.content) !== change.next)) {
        throw new Error('E_UPGRADE_CONFLICT');
      }
      return { field, change };
    });
    const changed = edits.filter(({ field, change }) => field.content !== change.old);
    if (changed.length && changed.length !== edits.length) {
      if (maintenance !== 'recover') throw new Error('E_UPGRADE_INCOMPLETE');
      for (const { field, change } of changed) field.content = change.old;
      for (const kind of new Set(changed.map(({ change }) => change.kind))) {
        if ($substore.write(records[kind], kind) === false ||
            JSON.stringify($substore.read(kind)) !== JSON.stringify(records[kind])) throw new Error('E_UPGRADE_RECOVERY');
      }
    }
    if (pending && ($substore.write(null, journalKey) === false || $substore.read(journalKey))) throw new Error('E_UPGRADE_RECOVERY');
  };
  if (pending && request.headers?.['x-proxyflow-journal'] !== pending.savedAt) throw new Error('E_UPGRADE_CONFLICT');
  check();
  $content = JSON.stringify({ ok: true });
  $options._res.headers['Content-Type'] = 'application/json; charset=utf-8';
} else if (runStatus) {
  const requestId = request.headers?.['x-proxyflow-request-id'];
  if (typeof requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(requestId)) {
    throw new Error('E_EDITOR_HOST_ROUTE');
  }
  const output = ($substore.read('files') ?? []).find(file => file.name === outputFile);
  const { collection, profileId } = output?.process?.[0]?.args?.arguments ?? {};
  let state = globalThis.__pwRunsByRequest?.get(JSON.stringify([collection, outputFile, requestId]));
  if (!state && instance) {
    const record = ['inspect', 'generate'].map(kind => $substore.read(`pw.run.v1:${instance}:${outputFile}:${kind}`))
      .find(item => item?.requestId === requestId && typeof item.ok === 'boolean');
    if (record) state = { ...record, running: false, phase: record.ok ? 'done' : 'failed' };
  }
  const results = state?.kind === 'inspect' ? globalThis.__pwLastInspectResult : globalThis.__pwLastGenResult;
  const result = state && results?.get(`${profileId}:${outputFile}:${requestId}`);
  $content = JSON.stringify({
    collection,
    outputFile,
    uptimeMs: Math.floor(process.uptime() * 1000),
    runState: summarizeRun(state),
    resultReady: Boolean(result && Date.now() - result.finishedAt <= 10 * 60 * 1000),
  });
  $options._res.headers['Content-Type'] = 'application/json; charset=utf-8';
} else if (engineBinding || apiTest || engineRepair) {
  const allFiles = files;
  const output = allFiles.find(file => file.name === outputFile);
  const outArgs = output?.process?.[0]?.args?.arguments ?? {};
  const collection = outArgs.collection;
  const activePolicyFile = outArgs.policyFile;
  const allCollections = $substore.read('collections') ?? [];
  const colIndex = allCollections.findIndex(item => item?.name === collection);
  const group = colIndex >= 0 ? allCollections[colIndex] : null;
  const allScriptOperators = Array.isArray(group?.process) ? group.process.filter(op => op && op.type === 'Script Operator') : [];
  const operators = allScriptOperators.filter(op => !op.disabled);
  let installRecorded = false;
  // Only the installer can establish ownership. Manual collections are always user-owned.
  if (engineBinding && !pending && typeof instance === 'string' && /^[a-f0-9-]{36}$/i.test(instance) && group) {
    const key = 'pw.install.v1:' + instance;
    const previous = $substore.read(key);
    const core = allFiles.find(file => file.name === outArgs.bundleFile);
    const version = /^\/\/ Proxy Workflow ([^\n]+) file bundle/.exec(core?.content ?? '')?.[1];
    const snap = allFiles.find(file => file.name === snapshotFile)?.process?.[0]?.args?.arguments;
    const main = [outArgs.bundleFile, outArgs.templateFile, activePolicyFile, outputFile, snapshotFile, name];
    if (version && snap?.snapshotId === instance && snap.outputFile === outputFile &&
        main.every(n => validName(n) && allFiles.some(file => file.name === n))) {
      const extras = allFiles.filter(file => {
        const args = file.process?.[0]?.args?.arguments;
        return args?.snapshotId === instance && args.policyFile === activePolicyFile &&
          args.collection === collection && !main.includes(file.name);
      }).map(file => file.name).sort();
      const method = ['online', 'offline'].includes(outArgs.installMethod) ? outArgs.installMethod : 'manual';
      const archive = {
        schemaVersion: 1, instance, method, collection, collectionCreated: method !== 'manual',
        installedAt: previous?.installedAt ?? outArgs.installedAt ?? new Date().toISOString(),
        initialVersion: previous?.initialVersion ?? version, version, main, extras,
        secrets: [...new Set(allScriptOperators.filter(op => op.args?.arguments?.policyFile === activePolicyFile)
          .map(op => op.args.arguments.secretsFile).filter(validName))],
        updatedAt: previous && previous.version !== version ? new Date().toISOString() : previous?.updatedAt ?? null,
      };
      const expected = JSON.stringify(archive);
      if (expected !== JSON.stringify(previous) && ($substore.write(archive, key) === false ||
          JSON.stringify($substore.read(key)) !== expected)) throw new Error('E_INSTALL_RECORD');
      installRecorded = true;
    }
  }
  const UrlCtor = typeof URL === 'function' ? URL : process.getBuiltinModule?.('node:url')?.URL;
  // Recognize both local inline scripts (`mode: 'script'`) and remote URL scripts (`mode: 'link'`).
  // Never expose remote URLs, hosts, or query tokens in the response; emit only safe enums (`engineMode`, `engineLinkPinned`).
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
  const extractLinkPath = rawUrl => {
    if (typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 2048 || /[\s\x00-\x1f\x7f]/.test(trimmed)) return '';
    try {
      const u = new UrlCtor(trimmed.split('#')[0]);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
      const rawPath = decodeURIComponent(u.pathname || '');
      const nested = rawPath.match(/^\/https?:\/\/[^/]+(\/.*)$/i);
      return nested ? nested[1] : rawPath;
    } catch { return ''; }
  };
  const classifyEngineOp = op => {
    const mode = op.args?.mode;
    const content = typeof op.args?.content === 'string' ? op.args.content : '';
    if (mode === 'script') {
      const m = content.trimStart().match(LOCAL_BANNER_RE);
      return m ? { mode: 'script', pinned: true } : null;
    }
    if (mode === 'link') {
      const path = extractLinkPath(content);
      if (!path) return null;
      const matched = LINK_FILE_RE.test(path) ||
        Boolean(activePolicyFile && op.args?.arguments?.policyFile?.trim?.() === activePolicyFile);
      if (!matched) return null;
      const pinned = MUTABLE_REF_PATTERNS.some(re => re.test(path))
        ? false
        : (PINNED_REF_PATTERNS.some(re => re.test(path)) ? true : null);
      return { mode: 'link', pinned };
    }
    return null;
  };
  const classifiedOps = operators.map(op => ({ op, info: classifyEngineOp(op) })).filter(x => x.info);
  const engineOps = classifiedOps.map(x => x.op);
  const disabledEngineOps = allScriptOperators
    .filter(op => op.disabled && classifyEngineOp(op));
  const opBackupKey = collection ? `pw.engine-op-backup.v1:${collection}${outArgs.snapshotId ? ':' + outArgs.snapshotId : ''}` : '';
  const normalizeEngineOp = op => ({
    ...JSON.parse(JSON.stringify(op)),
    id: (typeof op?.id === 'string' && op.id.trim()) ? op.id.trim() : 'pw-op-engine-pipeline',
    customName: (typeof op?.customName === 'string' && op.customName.trim()) ? op.customName.trim() : 'ProxyFlow 命名与检测引擎',
    disabled: false,
  });
  const boundToPolicy = op => Boolean(activePolicyFile && op?.args?.arguments?.policyFile === activePolicyFile);
  const digestOp = op => createHash('sha256').update(JSON.stringify(op)).digest('hex');
  const orderedOps = (Array.isArray(group?.process) ? group.process : []).filter(op => op?.type !== 'Quick Setting Operator');
  const anchor = op => op ? digestOp(op.id ? [op.type, op.id] : op) : null;
  if (engineOps.length === 1 && boundToPolicy(engineOps[0]) && opBackupKey && typeof $substore.write === 'function') {
    try {
      const normalized = normalizeEngineOp(engineOps[0]);
      const index = orderedOps.indexOf(engineOps[0]);
      const position = { left: anchor(orderedOps[index - 1]), right: anchor(orderedOps[index + 1]) };
      const digest = digestOp([normalized, position]);
      const prevBackup = $substore.read(opBackupKey);
      if (!prevBackup || prevBackup.digest !== digest) {
        $substore.write({ digest, savedAt: Date.now(), operator: normalized, position }, opBackupKey);
      }
    } catch { /* never break binding read if backup persistence fails */ }
  }
  const storedBackup = opBackupKey ? $substore.read(opBackupKey) : null;
  const backup = storedBackup?.operator;
  const validBackupOp = backup?.type === 'Script Operator' && boundToPolicy(backup) &&
    classifyEngineOp(backup) && digestOp(storedBackup.position ? [backup, storedBackup.position] : backup) === storedBackup.digest
    ? normalizeEngineOp(backup) : null;
  // Restore only when there is a unique slot. A colliding user script must never be removed.
  function repairSlot() {
    if (!validBackupOp || engineOps.length || disabledEngineOps.length) return null;
    const empty = op => op?.type === 'Script Operator' && !op.args?.content?.trim?.();
    const sameId = orderedOps.filter(op => op?.id === validBackupOp.id);
    if (sameId.length) {
      if (sameId.length !== 1 || !empty(sameId[0])) return null;
      return { index: orderedOps.indexOf(sameId[0]), replace: 1 };
    }
    if (!orderedOps.length) return { index: 0, replace: 0 };
    const pos = storedBackup.position;
    if (!pos) return null;
    const slots = [];
    for (let i = 0; i <= orderedOps.length; i++) {
      if (anchor(orderedOps[i - 1]) !== pos.left) continue;
      const wiped = empty(orderedOps[i]) && !orderedOps[i].id;
      if (wiped && (!pos.right || anchor(orderedOps[i + 1]) === pos.right)) {
        slots.push({ index: i, replace: 1 });
      } else if (anchor(orderedOps[i]) === pos.right) {
        slots.push({ index: i, replace: 0 });
      }
    }
    return slots.length === 1 ? slots[0] : null;
  }
  const slot = repairSlot();
  const repairReason = engineOps.length ? '' : disabledEngineOps.length
    ? (disabledEngineOps.length === 1 && boundToPolicy(disabledEngineOps[0]) ? 'disabled' : '')
    : (slot ? 'backup' : '');
  const canRepairEngine = Boolean(group && repairReason);

  if (engineRepair) {
    if (!group || typeof $substore.write !== 'function') {
      throw new Error('E_ENGINE_REPAIR_UNAVAILABLE');
    }
    const currentProcess = Array.isArray(group.process) ? group.process : [];
    const defaultQuickSetting = {
      type: 'Quick Setting Operator',
      args: {
        useless: 'DISABLED', udp: 'DEFAULT', scert: 'DEFAULT', tfo: 'DEFAULT',
        'vmess aead': 'DEFAULT', reuse: 'DEFAULT', 'block-quic': 'DEFAULT',
        ecn: 'DEFAULT', 'ip-version': 'DEFAULT', arguments: {},
      },
    };
    let nextProcess = null;
    let modeUsed = 'noop';
    if (engineOps.length > 0) {
      if (engineOps.length !== 1 || !boundToPolicy(engineOps[0])) throw new Error('E_ENGINE_REPAIR_UNAVAILABLE');
      modeUsed = 'already-healthy';
    } else if (repairReason === 'disabled') {
      const quick = currentProcess.find(op => op?.type === 'Quick Setting Operator');
      nextProcess = [quick || defaultQuickSetting, ...currentProcess.filter(op => op !== quick)
        .map(op => op === disabledEngineOps[0] ? normalizeEngineOp(op) : op)];
      modeUsed = 're-enabled';
    } else if (repairReason === 'backup') {
      const quickOp = currentProcess.find(op => op?.type === 'Quick Setting Operator') || defaultQuickSetting;
      const otherOps = orderedOps.slice();
      otherOps.splice(slot.index, slot.replace, validBackupOp);
      nextProcess = [quickOp, ...otherOps];
      modeUsed = 'restored-backup';
    } else {
      throw new Error('E_ENGINE_REPAIR_UNAVAILABLE');
    }
    if (nextProcess) {
      const nextCollections = allCollections.slice();
      nextCollections[colIndex] = { ...group, process: nextProcess };
      if ($substore.write(nextCollections, 'collections') === false ||
          JSON.stringify($substore.read('collections')?.[colIndex]) !== JSON.stringify(nextCollections[colIndex])) {
        throw new Error('E_ENGINE_REPAIR_UNAVAILABLE');
      }
    }
    $content = JSON.stringify({
      ok: true,
      repaired: modeUsed !== 'already-healthy',
      mode: modeUsed,
      collection,
      subscriptionsCount: Array.isArray(group.subscriptions) ? group.subscriptions.length : 0,
    });
    $options._res.headers['Content-Type'] = 'application/json; charset=utf-8';
  } else {
  const modeSet = new Set(classifiedOps.map(x => x.info.mode));
  const engineMode = modeSet.size === 0 ? 'none' : (modeSet.size === 1 ? [...modeSet][0] : 'mixed');
  const linkInfos = classifiedOps.filter(x => x.info.mode === 'link').map(x => x.info);
  const engineLinkPinned = linkInfos.length === 0
    ? null
    : (linkInfos.some(x => x.pinned === false) ? false : (linkInfos.every(x => x.pinned === true) ? true : null));
  const secretNames = [...new Set(engineOps.map(op => op.args?.arguments?.secretsFile?.trim?.()).filter(Boolean))];
  const reserved = new Set([name, outputFile, snapshotFile, ...secretNames]);
  const names = new Set(engineOps.map(op => op.args?.arguments?.configFile?.trim?.()).filter(Boolean));
  const [candidate] = names;
  const configFile = !group || names.size > 1 || (candidate && (!validName(candidate) || reserved.has(candidate)))
    ? null : candidate ?? '';
  const usesPolicyEngine = Boolean(activePolicyFile && engineOps.some(op =>
    op.args.arguments?.policyFile?.trim?.() === activePolicyFile ||
    op.args.arguments?.configFile?.trim?.() === activePolicyFile));

  // Inspect configured official API sources strictly server-side; never expose key values or secret file names.
  const KNOWN_PROVIDERS = new Set([
    'scamalytics', 'abuseipdb', 'proxycheck', 'ipapi', 'maxmind', 'iphub', 'ipinfo',
    'ip2location', 'iplocate', 'ipdata', 'vpnapi', 'otx', 'ipqs', 'abstract', 'virustotal',
  ]);
  const REQ_FIELDS = {
    scamalytics: ['api_key', 'username', 'node'],
    maxmind: ['account_id', 'license_key'],
    ipinfo: ['access_token'],
    abstract: ['api_key', 'product'],
  };
  const NOTIFY_MODES = new Set(['alerts', 'always', 'errors', 'off']);
  const validCred = v => typeof v === 'string' && v.length > 0 && v.length <= 4096 &&
    v === v.trim() && !/^FILL_/i.test(v) && !/[\x00-\x1f\x7f]/.test(v);
  const normalizeBarkUrl = raw => {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!trimmed || trimmed.length > 512 || /[\s\x00-\x1f\x7f]/.test(trimmed) || /^FILL_/i.test(trimmed)) return '';
    try {
      const u = new UrlCtor(trimmed);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
      const p = u.pathname.replace(/^\/+|\/+$/g, '');
      return u.hostname && p ? `${u.origin}/${p}` : '';
    } catch { return ''; }
  };
  const BufferCtor = typeof Buffer === 'function' ? Buffer : process.getBuiltinModule?.('node:buffer')?.Buffer;
  const decodeSecretsEnvelope = parsed => {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { providers: {}, notify: {} };
    if (parsed.format) {
      if (parsed.format !== 'proxyflow-secrets-aes-gcm-v1') return { providers: {}, notify: {} };
      const args = engineOps.find(op => op.args.arguments?.secretsFile === secretNames[0])?.args.arguments;
      const crypto = process.getBuiltinModule('node:crypto');
      const decode = s => BufferCtor.from(s, 'base64');
      const bytes = decode(parsed.payload);
      const decipher = crypto.createDecipheriv('aes-256-gcm', decode(args.secretsKey), decode(parsed.nonce));
      decipher.setAuthTag(bytes.subarray(-16));
      const plain = BufferCtor.concat([decipher.update(bytes.subarray(0, -16)), decipher.final()]);
      const obj = JSON.parse(plain.toString('utf8'));
      return {
        providers: obj.providers && typeof obj.providers === 'object' && !Array.isArray(obj.providers) ? obj.providers : {},
        notify: obj.notify && typeof obj.notify === 'object' && !Array.isArray(obj.notify) ? obj.notify : {},
      };
    }
    return {
      providers: parsed.providers && typeof parsed.providers === 'object' && !Array.isArray(parsed.providers) ? parsed.providers : parsed,
      notify: parsed.notify && typeof parsed.notify === 'object' && !Array.isArray(parsed.notify) ? parsed.notify : {},
    };
  };

  const secretsFileBound = secretNames.length === 1;
  let hasSecretsFile = false;
  const testId = apiTest ? request.headers?.['x-proxyflow-provider'] : '';
  if (apiTest && (!KNOWN_PROVIDERS.has(testId) || !secretsFileBound || !usesPolicyEngine || engineOps.length !== 1)) {
    throw new Error('E_ENGINE_CONFIG_BINDING');
  }
  let credential;
  const configuredApis = new Set();
  const incompleteApis = {};
  let resolvedBark = null;
  for (const sName of secretNames) {
    const fileRec = allFiles.find(f => f.name === sName);
    if (!fileRec || typeof fileRec.content !== 'string' || !fileRec.content.trim()) continue;
    hasSecretsFile = true;
    try {
      const { providers: prov, notify: rawNotify } = decodeSecretsEnvelope(JSON.parse(fileRec.content));
      const barkUrl = normalizeBarkUrl(rawNotify?.bark?.url);
      if (barkUrl) {
        const barkMode = NOTIFY_MODES.has(rawNotify?.bark?.mode) ? rawNotify.bark.mode : 'alerts';
        resolvedBark = { url: barkUrl, mode: barkMode, host: new UrlCtor(barkUrl).host };
      }
      if (prov && typeof prov === 'object' && !Array.isArray(prov)) {
        for (const [rawKey, v] of Object.entries(prov)) {
          const id = String(rawKey || '').trim().toLowerCase().replace(/_api$/, '');
          if (!KNOWN_PROVIDERS.has(id) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
          const entry = {};
          for (const [fk, fv] of Object.entries(v)) {
            if (typeof fv === 'string' && fv.trim()) entry[fk] = fv.trim();
          }
          if (!Object.keys(entry).length) continue;
          if (id === 'abstract' && entry.api_key && !entry.product) entry.product = 'ip_intelligence';
          if (id === 'scamalytics' && entry.api_key && entry.username && !entry.node) entry.node = 'api11';
          const req = REQ_FIELDS[id] || ['api_key'];
          const missing = [];
          for (const fk of req) {
            const val = entry[fk];
            if (!validCred(val)) missing.push(fk);
            else if (id === 'scamalytics' && fk === 'node' && !['api11', 'api12'].includes(val)) missing.push('node');
            else if (id === 'scamalytics' && fk === 'username' && !/^[A-Za-z0-9_.@+-]+$/.test(val)) missing.push('username');
            else if (id === 'maxmind' && fk === 'account_id' && !/^\d+$/.test(val)) missing.push('account_id');
            else if (id === 'abstract' && fk === 'product' && val !== 'ip_intelligence') missing.push('product');
          }
          if (!missing.length) {
            if (id === testId) credential = entry;
            configuredApis.add(id);
            delete incompleteApis[id];
          } else if (!configuredApis.has(id)) {
            incompleteApis[id] = missing;
          }
        }
      }
    } catch { /* ignore malformed secrets file in metadata summary */ }
  }

  const engineArgs = engineOps[0]?.args?.arguments ?? {};
  let ipSettings;
  try {
    ipSettings = JSON.parse(allFiles.find(f => f.name === activePolicyFile)?.content)?.workbench?.engine?.iplens;
  } catch { /* Missing policy has no saved settings. */ }
  const apiOptions = {
    configured: [...configuredApis], testId, credential, $: $substore,
    store: typeof scriptResourceCache === 'undefined' ? null : scriptResourceCache,
    settings: { ...ipSettings, ...engineArgs },
  };
  const diagnostics = /*__API_DIAGNOSTICS__*/ {};
  const requestedRun = request.headers?.['x-proxyflow-request-id'];
  const rawRunState = requestedRun
    ? globalThis.__pwRunsByRequest?.get(JSON.stringify([collection, outputFile, requestedRun]))
    : globalThis.__pwRunState?.get(collection);
  const runState = summarizeRun(rawRunState);
  const rawInspectState = !requestedRun && globalThis.__pwInspectState instanceof Map
    ? globalThis.__pwInspectState.get(collection) : null;
  const inspectState = rawInspectState && typeof rawInspectState === 'object'
    ? {
      running: Boolean(rawInspectState.running),
      startedAt: Number.isFinite(rawInspectState.startedAt) ? rawInspectState.startedAt : null,
      finishedAt: Number.isFinite(rawInspectState.finishedAt) ? rawInspectState.finishedAt : null,
      ok: typeof rawInspectState.ok === 'boolean' ? rawInspectState.ok : null,
    }
    : null;

  $content = JSON.stringify({
    collection,
    ...(installRecorded ? { installRecorded } : {}),
    configFile,
    hasEngineOperator: engineOps.length > 0,
    ...(canRepairEngine ? { canRepairEngine: true, repairReason } : {}),
    engineMode,
    engineLinkPinned,
    usesPolicyEngine,
    hasSecretsFile,
    secretsFileBound,
    configuredApiCount: configuredApis.size,
    ...diagnostics,
    configuredApis: [...configuredApis].sort(),
    incompleteApis,
    notify: resolvedBark
      ? { barkConfigured: true, barkMode: resolvedBark.mode, barkHost: resolvedBark.host }
      : { barkConfigured: false, barkMode: 'alerts', barkHost: '' },
    ...(runState ? { runState } : {}),
    ...(instance && engineBinding ? { lastGeneration: $substore.read(`pw.run.v1:${instance}:${outputFile}:generate`) } : {}),
    ...(inspectState ? { inspectState } : {}),
  });
  $options._res.headers['Content-Type'] = 'application/json; charset=utf-8';
  }
}
