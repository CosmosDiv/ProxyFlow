import { digestIdentity, stableNodeId } from './identity.mjs';

// Input is the native Mihomo representation. Internal Sub-Store id is never identity.
export function describePaths(nodes, ids) {
  const names = new Map();
  for (const [index, node] of nodes.entries()) {
    names.set(node.name, names.has(node.name) ? null : index);
  }
  return nodes.map(async (node, index) => {
    const seen = new Set();
    const route = [];
    let cursor = index;
    while (cursor != null && ids[cursor] && !seen.has(cursor)) {
      seen.add(cursor);
      route.push(ids[cursor]);
      const front = nodes[cursor]['dialer-proxy'];
      if (!front) return { kind: route.length === 1 ? 'direct' : 'chain', id: await digestIdentity(route), indices: [...seen] };
      cursor = names.get(front);
    }
    return null;
  });
}

export async function qualityInputs(proxies, produce) {
  return Promise.all(proxies.map(async proxy => {
    if (!proxy?.type) return { native: {}, id: null };
    try {
      // Convert a copy using the same platform producer as the workflow; maintain positional correspondence.
      const [native] = produce([structuredClone(proxy)], 'mihomo', 'internal') ?? [];
      return { native: native ?? {}, id: native ? await stableNodeId(native) : null };
    } catch {
      return { native: {}, id: null };
    }
  }));
}
