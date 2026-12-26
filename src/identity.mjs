export const identityVersion = 'native-sha256-v1';

const testedTypes = new Set(['socks5', 'ss', 'trojan', 'vless', 'vmess', 'hysteria2', 'anytls']);
const hopPorts = /^\d+(?:-\d+)?(?:[,/]\d+(?:-\d+)?)*$/;
const headerFields = new Set(['headers', 'ws-headers']);

export function cleanNative(value, headerMap = false) {
  if (Array.isArray(value)) return value.map(item => cleanNative(item, headerMap));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, item]) => item != null && (headerMap || !key.startsWith('_')))
        .map(([key, item]) => [key, cleanNative(item, headerFields.has(key))]),
    );
  }
  return value;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

export async function digestIdentity(value) {
  if (!globalThis.crypto?.subtle) throw new Error('E_IDENTITY_CRYPTO');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical(value))));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function stableNodeId(node) {
  if (!testedTypes.has(node.type)) return null;
  const { name, 'dialer-proxy': dialer, ...connection } = cleanNative(node);
  if (typeof connection.server !== 'string' || !Number.isInteger(Number(connection.port))) {
    throw new Error('E_IDENTITY_ENDPOINT');
  }
  connection.server = connection.server.trim().toLowerCase();
  connection.port = Number(connection.port);
  if (connection.type === 'hysteria2' && typeof connection.ports === 'string' && hopPorts.test(connection.ports.trim())) {
    // Mihomo chooses from ports for the initial connection and later hops; Sub-Store's port can vary on each parse.
    delete connection.port;
  }
  return 'n1-' + await digestIdentity([identityVersion, connection]);
}
