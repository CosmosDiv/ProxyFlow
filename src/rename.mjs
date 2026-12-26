import { cleanNative, digestIdentity } from './identity.mjs';
import { readQuality } from './quality.mjs';
import { describePaths, qualityInputs } from './quality-path.mjs';

const cleanName = value => String(value ?? '').normalize('NFC')
  .replace(/[,\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const styles = new Set(['original', 'prefix', 'suffix']);

export async function renameNodes(proxies, { args = {}, produce, now = Date.now() }) {
  const { style = 'suffix' } = args;
  if (!styles.has(style)) throw new Error('E_RENAME_STYLE');
  const inputs = proxies.some(node => node._pw?.schemaVersion === 1 && node._pw.status === 'ok')
    ? await qualityInputs(proxies, produce) : null;
  const paths = inputs ? await Promise.all(describePaths(inputs.map(item => item.native), inputs.map(item => item.id))) : [];
  const names = new Map();
  const output = proxies.map((node, index) => {
    const raw = node._pw && typeof node._pw === 'object' && !Array.isArray(node._pw) ? node._pw : {};
    const original = cleanName(raw.display?.originalName ?? node.name).slice(0, 210) || '未命名节点';
    const { attributes, detection } = readQuality(node, now, paths[index] ?? null);
    const usable = attributes.country && (raw.schemaVersion === 1 || detection.simulated);
    const tag = usable ? `[${detection.simulated ? '模拟' : '实测'} ${attributes.country}]`
      : attributes.declaredCountry ? `[声明 ${attributes.declaredCountry}]` : '';
    const name = !tag || style === 'original' ? original
      : style === 'prefix' ? `${tag} ${original}` : `${original} ${tag}`;
    if (!names.has(name)) names.set(name, []);
    names.get(name).push(index);
    return { ...node, name, _pw: { ...raw, display: { ...raw.display, originalName: original } } };
  });
  const duplicates = [...names].filter(([, indices]) => indices.length > 1);
  for (const [name, indices] of duplicates) {
    const ranked = inputs ? indices.map(index => inputs[index]) : await qualityInputs(indices.map(index => proxies[index]), produce);
    await Promise.all(indices.map(async (index, offset) => {
      const { id } = ranked[offset];
      const { name: _, id: _nativeId, ...connection } = cleanNative(proxies[index]);
      const suffix = await digestIdentity([proxies[index]._subName ?? '', id ?? connection]);
      output[index].name = `${name} · ${suffix.slice(0, 12)}`;
    }));
  }
  if (new Set(output.map(node => node.name)).size !== output.length) throw new Error('E_RENAME_DUPLICATE');
  const oldNames = new Map();
  for (const [index, node] of proxies.entries()) {
    oldNames.set(node.name, oldNames.has(node.name) ? null : output[index].name);
  }
  for (const node of output) {
    // Sub-Store parsers can expose the native dialer under the underlying-proxy alias.
    for (const field of ['underlying-proxy', 'dialer-proxy']) {
      const previous = node[field];
      if (!previous || !oldNames.has(previous)) continue;
      const next = oldNames.get(previous);
      if (next) node[field] = next;
      else if (output.some(candidate => candidate.name === previous)) throw new Error('E_RENAME_DIALER_AMBIGUOUS');
    }
  }
  return output;
}
