import { classifyEngineOperator, isTruthySubStoreFlag } from './engine-operator.mjs';
import { parsePlatformOverlay } from './platform-overlay.mjs';
import { trimmedSha256Text } from './upgrade.mjs';

function requireMatch(ok, label) {
  if (!ok) throw new Error('回退前无法核对' + label + '，已停止写入。请检查文件归属、版本与绑定。');
}

function script(record, label) {
  const op = record?.process?.[0];
  requireMatch(op?.type === 'Script Operator' && op.args?.mode === 'script' &&
    typeof op.args.content === 'string' && op.args.content.trim() && op.args.arguments, label);
  return op.args;
}

// An upgrade changes code. User edits, including keys added later, live on the current operators.
function restoreEngines(previous, current, policyFile) {
  const engines = list => list.map((op, index) => ({
    op, index, info: classifyEngineOperator({ ...op, disabled: false }, { activePolicyFile: policyFile }),
  })).filter(({ info }) => info.matched);
  const saved = engines(previous);
  const live = engines(current);
  requireMatch(saved.length === live.length, '组合引擎数量');
  const restored = current.slice();
  for (const { op, info, index } of live) {
    const matches = saved.filter(item => item.info.kind === info.kind && (!item.op.id || item.op.id === op.id));
    requireMatch(matches.length === 1, '组合引擎标识');
    const old = matches[0].op.args;
    saved.splice(saved.indexOf(matches[0]), 1);
    const args = op.args.arguments ?? {};
    requireMatch(old.arguments?.policyFile === args.policyFile &&
      (!args.policyFile || args.policyFile === policyFile), '组合引擎绑定');
    if (args.secretsKey && !old.arguments?.secretsKey) {
      requireMatch(old.mode === 'script' && old.content.includes('proxyflow-secrets-aes-gcm-v1'), '旧引擎的密钥支持');
    }
    restored[index] = { ...op, args: { ...op.args, mode: old.mode, content: old.content } };
  }
  return restored;
}

// Shared preflight for the workbench and CLI. Do not PATCH until every target is known.
export async function planCodeRollback(names, records, listing, read) {
  const steps = [];
  const readFile = async name => {
    const file = await read('file', name);
    requireMatch(file?.name === name && file.source === 'local', '工作区文件');
    return file;
  };
  const oldOut = script(records.output, '备份主入口');
  const binding = oldOut.arguments;
  const keys = ['profileId', 'bundleFile', 'collection', 'templateFile', 'policyFile'];
  const owns = args => keys.every(k => binding[k] && args[k] === binding[k]);
  const reserved = [names.core, names.output, names.snapshot, names.workbench, binding.policyFile, binding.templateFile];
  requireMatch(owns(binding) && binding.bundleFile === names.core && binding.collection === names.collection &&
    new Set(reserved).size === reserved.length && Array.isArray(listing) &&
    reserved.slice(0, 4).every(name => listing.some(file => file.name === name)), '工作区清单');
  const oldHost = script(records.workbench, '备份工作台');
  const oldSnap = script(records.snapshot, '备份快照');
  requireMatch(oldHost.arguments.outputFile === names.output && oldHost.arguments.snapshotFile === names.snapshot &&
    oldSnap.arguments.bundleFile === names.core && oldSnap.arguments.profileId === binding.profileId &&
    oldSnap.arguments.mode === 'snapshot' && (!binding.snapshotFile || oldSnap.arguments.outputFile === names.output),
    '备份入口绑定');
  requireMatch(records.core?.content && records.workbench?.content &&
    oldOut.content.includes(await trimmedSha256Text(records.core.content)) &&
    oldHost.content.includes(await trimmedSha256Text(records.workbench.content)) &&
    oldSnap.content.trim() === oldOut.content.trim(), '备份程序配对');

  const output = await readFile(names.output);
  const live = script(output, '主入口');
  const core = await readFile(names.core);
  requireMatch(owns(live.arguments) && live.arguments.snapshotFile === binding.snapshotFile &&
    (!binding.snapshotFile || binding.snapshotFile === names.snapshot) &&
    live.content.includes(await trimmedSha256Text(core.content)), '当前主入口与核心');
  steps.push({ kind: 'file', role: 'core', name: names.core, before: core, payload: { content: records.core.content } });
  function replaceCode(role, before, source, fields = {}) {
    const [first, ...tail] = before.process;
    const saved = (role === 'extra-output' ? records.extraOutputs?.[before.name] : records[role])?.process?.[0];
    requireMatch(!saved?.id || saved.id === first.id, '文件「' + before.name + '」的入口标识');
    const updated = { ...first, args: { ...first.args, content: source } };
    // Undo only a default label supplied during upgrade, never a user's later rename.
    const defaults = { output: 'ProxyFlow 订阅生成', snapshot: 'ProxyFlow 节点快照', workbench: 'ProxyFlow 工作台',
      'extra-output': first.args.arguments.mode === 'provider' ? 'ProxyFlow 纯节点输出' : 'ProxyFlow 平台差异输出' };
    if (saved && !saved.customName && updated.customName === defaults[role]) {
      if (Object.hasOwn(saved, 'customName')) updated.customName = saved.customName;
      else delete updated.customName;
    }
    const process = [updated, ...tail];
    steps.push({ kind: 'file', role, name: before.name, before, payload: { ...fields, process } });
  }
  replaceCode('output', output, oldOut.content);
  const snapshot = await readFile(names.snapshot);
  const snap = script(snapshot, '快照入口');
  requireMatch(snap.content.trim() === live.content.trim() && snap.arguments.mode === 'snapshot' &&
    snap.arguments.bundleFile === names.core && snap.arguments.profileId === binding.profileId &&
    snap.arguments.outputFile === oldSnap.arguments.outputFile, '快照绑定');
  replaceCode('snapshot', snapshot, oldSnap.content);

  const version = /^\/\/ Proxy Workflow (\d+)\.(\d+)\.(\d+)/.exec(records.core.content);
  const supportsScopedSmart = version && (+version[1] > 0 || +version[2] > 5 || (+version[2] === 5 && +version[3] >= 1));
  const extras = new Set(names.extraOutputs ?? []);
  for (const file of listing) {
    if (reserved.includes(file.name)) continue;
    if (Array.isArray(file.process) && file.process.some(op => op?.args?.arguments?.bundleFile === names.core)) extras.add(file.name);
  }
  for (const name of extras) {
    requireMatch(typeof name === 'string' && name && !name.includes('/') && !reserved.includes(name), '附属文件名');
    const before = await readFile(name);
    const entry = script(before, '附属入口 ' + name);
    const args = entry.arguments;
    const mode = args.mode ?? 'generate';
    requireMatch(owns(args) && ['generate', 'provider'].includes(mode) &&
      entry.content.trim() === live.content.trim(), '附属文件 ' + name);
    if (names.extraOutputs?.includes(name)) {
      const saved = script(records.extraOutputs?.[name], '附属备份 ' + name);
      requireMatch(owns(saved.arguments) && (saved.arguments.mode ?? 'generate') === mode &&
        saved.content.trim() === oldOut.content.trim(), '附属备份 ' + name);
    }
    if (isTruthySubStoreFlag(args.inlineOverlay) || args.overlayFile) {
      const overlay = args.overlayFile ? await readFile(args.overlayFile) : before;
      const options = parsePlatformOverlay(overlay.content)['proxyflow-overlay'];
      if (options?.['smart-groups'] && !supportsScopedSmart) {
        throw new Error('旧版本不支持「' + name + '」按组转换 Smart。请先在平台差异中移除该转换，已停止回退。');
      }
    }
    replaceCode('extra-output', before, oldOut.content);
  }
  const host = await readFile(names.workbench);
  const wb = script(host, '工作台');
  requireMatch(wb.arguments.outputFile === names.output && wb.arguments.snapshotFile === names.snapshot &&
    wb.content.includes(await trimmedSha256Text(host.content)), '工作台绑定');
  replaceCode('workbench', host, oldHost.content, { content: records.workbench.content });
  if (records.collection) {
    const before = await read('collection', names.collection);
    requireMatch(before?.name === names.collection && Array.isArray(before.process) &&
      Array.isArray(records.collection.process), '组合操作');
    const process = restoreEngines(records.collection.process, before.process, binding.policyFile);
    steps.push({ kind: 'collection', role: 'collection', name: names.collection, before, payload: { process } });
  }
  return steps;
}
