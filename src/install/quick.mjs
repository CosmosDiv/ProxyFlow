const { version, plan, pins, offline } = PF_INSTALL;
const $ = id => document.getElementById(id);
const api = new URL('../', location.href);
const name = location.pathname.split('/').at(-1);
const selected = () => [...$('sources').querySelectorAll(':checked')].map(box => box.value);
const prefix = () => $('prefix').value.trim();
const validPrefix = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;
const rename = value => value.replace(/^ProxyFlow-/, prefix() + '-');
const local = () => $('local').files[0];
let inventory, storageKey, resume;
let downloadFailed = false;
const createdSources = new Map();

function writeProgress(value) {
  try {
    if (value === null) sessionStorage.removeItem(storageKey);
    else sessionStorage.setItem(storageKey, JSON.stringify(value));
  } catch { /* Server readback remains authoritative if storage becomes unavailable mid-install. */ }
}

function say(message, kind = '') {
  $('state').textContent = message;
  $('state').className = kind;
}

async function digest(value) {
  const raw = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const bytes = await crypto.subtle.digest('SHA-256', raw);
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

function request(path, options = {}) {
  return fetch(new URL(path, api), {
    mode: 'same-origin', redirect: 'error', cache: 'no-store', referrerPolicy: 'strict-origin',
    signal: AbortSignal.timeout(35000), ...options,
  });
}

async function fromHost(query) {
  const response = await request('file/' + name + '?' + query, { headers: { 'X-ProxyFlow-Action': 'install' } });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

async function list() {
  const data = await (await fromHost('pfList=1')).json();
  if (![data.sources, data.used, data.workspaces].every(Array.isArray)) throw new Error('Invalid inventory');
  return data;
}

async function programs() {
  if (local()) {
    const file = local();
    if (file.size > 8 * 1024 * 1024 || await digest(await file.arrayBuffer()) !== offline) {
      throw new Error('离线包与安装入口不匹配，请选择同一版本发布包里的 ProxyFlow-Offline.pfpack。');
    }
    const decoded = file.stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(decoded).json();
  }
  const parts = new Map();
  for (const [file, hash] of Object.entries(pins)) {
    say('正在下载并校验程序 ' + (parts.size + 1) + ' / ' + Object.keys(pins).length);
    let content;
    try {
      content = await (await fromHost('pfAsset=' + file)).arrayBuffer();
    } catch {
      downloadFailed = true;
      throw new Error('下载失败，本次尚未写入文件。请重试，或在「改用本地安装包」中选择同版本的 ProxyFlow-Offline.pfpack。');
    }
    if (await digest(content) !== hash) throw new Error(file + ' 校验失败，请改用同一安装包内的「ProxyFlow-Offline.pfpack」。');
    parts.set(file, new TextDecoder().decode(content));
  }
  return JSON.parse(JSON.stringify(plan), (key, value) => key === 'content' && parts.has(value) ? parts.get(value) : value);
}

function bind(entries, sources, snapshotId, installedAt, installMethod) {
  for (const entry of entries) {
    entry.name = rename(entry.name);
    if (entry.name === prefix() + '-Policy') {
      const policy = JSON.parse(entry.content);
      policy.profileId = prefix().toLowerCase();
      entry.content = JSON.stringify(policy, null, 2);
    }
    for (const op of entry.process) {
      const args = op.args?.arguments ?? {};
      if (entry.subscriptions || args.mode === 'snapshot' || (args.snapshotFile && args.policyFile)) args.snapshotId = snapshotId;
      if (args.snapshotFile && args.policyFile) Object.assign(args, { installedAt, installMethod });
      for (const [key, value] of Object.entries(args)) {
        if (typeof value === 'string') args[key] = key === 'profileId' ? prefix().toLowerCase() : rename(value);
      }
    }
    if (entry.subscriptions) entry.subscriptions = sources;
  }
}

function issue(data, names, count) {
  if (!validPrefix.test(prefix())) return '请填写工作区前缀，例如 ProxyFlow 或 Home-01。';
  const used = new Set(data.used.map(n => n.toLowerCase()));
  const targets = [...plan.slice(count).map(step => rename(step.name)), prefix() + '-Secrets'];
  const conflict = targets.find(n => used.has(n.toLowerCase()));
  if (conflict) return conflict + ' 已被占用。请检查已有文件和归档，或更换前缀另建工作区。';
  if (!data.sources.length) return '请先添加一条订阅。如果已在 Sub-Store 添加，请点「重新读取」。';
  if (!names.length) return '请选择至少一个订阅来源。';
  if (names.some(n => !data.sources.includes(n))) return '订阅来源已变化，请重新读取。';
  return '';
}

function showWorkbench(message) {
  say(message, 'ok');
  $('open').href = new URL('file/' + prefix() + '-Workbench', api);
  $('open').hidden = false;
  $('install').hidden = true;
  $('install').disabled = true;
}

function update() {
  const names = selected(), total = inventory.sources.length;
  const current = inventory.workspaces.find(item => item.prefix === prefix());
  const prefixHint = !prefix() ? '请输入工作区前缀。' : !validPrefix.test(prefix())
    ? '首位请用英文字母或数字。其余位置还可用短横线和下划线。' : '';
  $('prefixHint').textContent = prefixHint;
  $('prefix').setAttribute('aria-invalid', String(Boolean(prefixHint)));
  $('count').textContent = '已选 ' + names.length + ' / ' + total;
  $('toggle').disabled = !total;
  $('toggle').textContent = names.length && names.length === total ? '清空选择' : '全选';
  $('target').textContent = prefixHint ? '' : prefix() + '-Collection';
  if (!total) $('addSource').open = true;
  $('mode').textContent = local() ? '已选择本地安装包' : '改用本地安装包';
  $('reset').hidden = !local();
  $('open').hidden = true;
  $('install').hidden = false;
  $('package').hidden = !!current;
  $('summary').hidden = !!current;
  $('target').hidden = !!current;
  $('selection').hidden = !!current;
  $('advanced').querySelector('summary').textContent = current ? '另建独立工作区' : '更换工作区前缀';
  $('title').textContent = current ? '已找到工作区' : '选择要使用的订阅';
  $('intro').textContent = current ? '要另建独立工作区，请更换前缀。' : '勾选要合并的订阅。安装时会新建组合订阅和工作区文件，保留原有订阅和设置。';
  if (current) {
    $('note').textContent = '在「系统设置 → 版本与升级」中检查更新或回退。';
    showWorkbench(prefix() + ' 已安装 v' + current.version + (current.version === version ? '，请进入工作台检查更新。' : '，安装助手不会替换已有版本。'));
    return;
  }
  const count = resume?.prefix === prefix() ? resume.count : 0;
  const problem = issue(inventory, names, confirmedOrPending(inventory));
  $('install').disabled = !!problem;
  $('progress').hidden = true;
  updateInstallAction();
  say(problem || (count ? '已核对 ' + count + ' 项。继续前会再次核对。' : '准备就绪，已选 ' + names.length + ' 个订阅来源。'));
}

function updateInstallAction() {
  const continuing = resume?.prefix === prefix();
  $('install').textContent = local() ? (continuing ? '使用本地包继续安装' : '使用本地包安装')
    : downloadFailed ? '重试在线下载' : continuing ? '继续安装' : '在线安装';
  $('note').textContent = $('install').disabled ? '' : local() ? '已选择本地文件，安装前会校验版本和内容。'
    : downloadFailed ? '也可以改用本地安装包。' : '在线安装时，Sub-Store 需要从 GitHub 下载对应版本的程序。';
}

async function load(added = '') {
  const prior = selected();
  if (added) prior.push(added);
  $('controls').disabled = $('install').disabled = true;
  $('retry').hidden = $('open').hidden = true;
  say('正在读取订阅…');
  try {
    const first = !inventory;
    inventory = await list();
    let saved;
    try { saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null'); }
    catch {
      $('retry').hidden = false;
      say('无法读取本页安装进度。请允许浏览器存储网站数据，核对已创建的文件后重试。', 'error');
      return;
    }
    if (first && !saved && inventory.workspaces.length && !inventory.workspaces.some(item => item.prefix === prefix())) {
      $('prefix').value = inventory.workspaces[0].prefix;
    }
    if (saved && !resume) {
      $('prefix').value = saved.prefix;
      $('advanced').open = prefix() !== 'ProxyFlow';
      const restored = saved.indices.map(i => inventory.sources[i]);
      if (await digest(JSON.stringify(restored)) === saved.selection) prior.push(...restored);
    }
    resume = saved;
    $('sources').replaceChildren(...inventory.sources.map(source => {
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = source;
      box.checked = prior.includes(source);
      label.append(box, source);
      const row = document.createElement('div');
      row.className = 'source-row';
      row.append(label);
      if (createdSources.has(source) && !inventory.referenced.includes(source)) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'link';
        remove.textContent = '移除';
        remove.setAttribute('aria-label', '移除订阅「' + source + '」');
        remove.onclick = () => archiveSource(source);
        row.append(remove);
      }
      return row;
    }));
    update();
    $('controls').disabled = false;
  } catch {
    $('retry').hidden = false;
    say('无法读取 Sub-Store。请检查网络和登录状态，再用安装程序的普通文件链接打开。', 'error');
  }
}

async function archiveSource(source) {
  if (!confirm('将「' + source + '」从 Sub-Store 移到「已归档」？可在 Sub-Store 中恢复。')) return;
  const status = $('removeStatus');
  $('controls').disabled = $('install').disabled = true;
  $('addStatus').textContent = '';
  status.textContent = '正在核对订阅…';
  const path = 'sub/' + encodeURIComponent(source);
  try {
    const latest = await list();
    const record = await (await request(path)).json();
    if (latest.referenced.includes(source) || record.status !== 'success' ||
        !record.data || await digest(JSON.stringify(record.data)) !== createdSources.get(source)) {
      createdSources.delete(source);
      status.textContent = '订阅已变更或被其他配置使用。请到 Sub-Store 核对。';
    } else {
      status.textContent = '正在移除…';
      const response = await request(path + '?mode=archive', { method: 'DELETE' });
      if (!response.ok || (await response.json()).status !== 'success') throw new Error();
      createdSources.delete(source);
      status.textContent = '「' + source + '」已移到 Sub-Store 的「已归档」。';
    }
  } catch {
    status.textContent = '移除结果待确认，请核对订阅列表和「已归档」。';
  } finally {
    await load();
  }
}

// Treat an interrupted POST as tentative. Every such record must still match the full expected payload.
function confirmedOrPending(data) {
  if (resume?.prefix !== prefix()) return 0;
  return resume.count + (resume.pending && data.used.includes(resume.pending) ? 1 : 0);
}

async function verify(entry) {
  const path = (entry.subscriptions ? 'collection/' : 'wholeFile/') + entry.name;
  let actual;
  try {
    const response = await request(path);
    if (response.ok) actual = (await response.json()).data;
  } catch { /* An unreadable record cannot be accepted. */ }
  if (!actual || Object.keys(entry).some(k => JSON.stringify(actual[k]) !== JSON.stringify(entry[k]))) {
    throw new Error(entry.name + ' 保存后核对失败，请在 Sub-Store 检查该文件。');
  }
}

async function create(entry) {
  let response;
  try {
    response = await request(entry.subscriptions ? 'collections' : 'files', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry),
    });
  } catch { /* A lost acknowledgement is safe to accept only after a full readback. */ }
  if (response?.status === 413) throw new Error(entry.name + ' 超过服务器请求上限（413），请联系管理员。');
  if (response && !response.ok && response.status < 500) throw new Error(entry.name + ' 创建失败，请检查权限或重名。');
  await verify(entry);
}

async function install() {
  const names = selected();
  const saved = resume?.prefix === prefix() ? resume : null;
  let done = saved?.count ?? 0;
  $('controls').disabled = $('install').disabled = true;
  $('progress').hidden = true;
  try {
    const selection = await digest(JSON.stringify(names));
    if (saved && selection !== saved.selection) throw new Error('继续安装时，请勾选上次选择的订阅。要改用其他订阅，请更换工作区前缀。');
    const entries = await programs();
    const snapshotId = saved?.snapshotId ?? crypto.randomUUID();
    const installedAt = saved?.installedAt ?? new Date().toISOString();
    const installMethod = saved?.installMethod ?? (local() ? 'offline' : 'online');
    bind(entries, names, snapshotId, installedAt, installMethod);
    inventory = await list();
    const expected = confirmedOrPending(inventory);
    const problem = issue(inventory, names, expected);
    if (problem) throw new Error(problem);
    const indices = names.map(n => inventory.sources.indexOf(n));
    for (const entry of entries.slice(0, expected)) await verify(entry);
    done = expected;
    $('progress').max = entries.length;
    $('progress').value = done;
    $('progress').hidden = false;
    while (done < entries.length) {
      const entry = entries[done];
      say('正在创建并核对 ' + entry.name + '（' + (done + 1) + ' / ' + entries.length + '）');
      resume = { prefix: prefix(), selection, indices, snapshotId, installedAt, installMethod, count: done, pending: entry.name };
      writeProgress(resume);
      await create(entry);
      $('progress').value = ++done;
      resume.count = done;
      resume.pending = null;
      writeProgress(resume);
    }
    for (const entry of entries) await verify(entry);
    const archived = await request('file/' + prefix() + '-Workbench?pwEngine=binding');
    if (!archived.ok || !(await archived.json()).installRecorded) throw new Error('安装档案未核对，请重试。');
    writeProgress(null);
    $('controls').hidden = true;
    $('title').textContent = '工作区已就绪';
    $('intro').textContent = '已创建 ' + prefix() + '-Collection 和 6 个文件，已选 ' + names.length + ' 个订阅来源。';
    $('note').textContent = '可在 Sub-Store 预览 ' + prefix() + '-Output，核对节点。';
    $('cleanup').hidden = false;
    showWorkbench('安装完成，已逐项核对。');
  } catch (error) {
    if (/下载|安装包|校验失败/.test(error.message)) $('package').open = true;
    say((error.name === 'Error' ? error.message : '连接中断，请检查登录状态后重试。') +
      (done ? ' 已核对 ' + done + ' 项。请保留此页面，在这里继续安装。' : ' 未覆盖已有配置。'), 'error');
    $('controls').disabled = $('install').disabled = false;
    updateInstallAction();
  }
}

$('refresh').onclick = $('retry').onclick = () => load();
$('sourceType').onchange = () => {
  $('remoteFields').hidden = $('sourceType').value === 'local';
  $('localFields').hidden = !$('remoteFields').hidden;
  $('addStatus').textContent = '';
};
const cacheHint = $('cacheHint').textContent;
$('sourceUrl').oninput = () => {
  const custom = $('sourceUrl').value.includes('#');
  $('cacheOption').hidden = custom;
  $('cacheHint').textContent = custom ? '已保留链接自带的 # 参数，不再添加缓存设置。' : cacheHint;
};
$('add').onclick = async () => {
  const source = $('sourceName').value.trim();
  const url = $('sourceUrl').value.trim();
  const remote = $('sourceType').value === 'remote';
  const content = $('sourceContent').value.trim();
  const status = $('addStatus');
  if (!source || source === '.' || source === '..' || /[/?#\\\x00-\x1f]/.test(source)) {
    status.textContent = '请填写订阅名称，名称中不能含有 /、\\、? 或 #。';
    return;
  }
  if (!remote && !content) {
    status.textContent = '请粘贴本地节点内容。';
    return;
  }
  if (remote && (!/^https?:\/\/\S+$/i.test(url) || !URL.canParse(url))) {
    status.textContent = '请填写完整的 HTTP 或 HTTPS 订阅链接。';
    return;
  }
  $('install').disabled = $('controls').disabled = true;
  status.textContent = '正在保存到 Sub-Store…';
  try {
    const latest = await list();
    if (latest.sources.some(n => n.toLowerCase() === source.toLowerCase())) {
      status.textContent = '已有同名订阅，请重新读取列表或更换名称。';
      return;
    }
    const cache = remote && $('optimistic').checked && !url.includes('#');
    const cacheKey = cache
      ? Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => byte.toString(16).padStart(2, '0')).join('')
      : '';
    const data = remote ? { source: 'remote', url: cache ? url + '#cacheKey=' + cacheKey : url }
      : { source: 'local', content };
    const response = await request('subs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: source, ...data, process: [] }),
    });
    const saved = await response.json();
    if (!response.ok || saved.status !== 'success') throw new Error();
    if (saved.data?.name === source) createdSources.set(source, await digest(JSON.stringify(saved.data)));
    $('removeStatus').textContent = '';
    $('sourceName').value = '';
    $(remote ? 'sourceUrl' : 'sourceContent').value = '';
    $('sourceUrl').oninput();
    await load(source);
    status.textContent = selected().includes(source) ? '已勾选「' + source + '」，可继续添加。' : '已保存，请重新读取列表。';
  } catch {
    status.textContent = '暂时无法确认是否保存成功。请先点「重新读取」，以免重复添加。';
  } finally {
    if ($('retry').hidden) {
      $('controls').disabled = false;
      update();
    }
  }
};
$('toggle').onclick = () => {
  const all = selected().length === inventory.sources.length;
  for (const box of $('sources').querySelectorAll('input')) box.checked = !all;
  update();
};
$('sources').onchange = $('prefix').oninput = $('local').onchange = update;
$('reset').onclick = () => { $('local').value = ''; update(); };
$('install').onclick = install;
if (!isSecureContext || !crypto.subtle || top !== self || location.search || location.hash ||
    !/\/api\/file\/ProxyFlow-Install(_\d+)?$/.test(location.pathname)) {
  say('请用已登录 Sub-Store 的浏览器打开安装程序的普通文件链接。请使用 HTTPS 或本机地址（如 127.0.0.1）。', 'error');
} else {
  digest(location.pathname + offline).then(key => { storageKey = 'pf-install-' + key; return load(); });
}
