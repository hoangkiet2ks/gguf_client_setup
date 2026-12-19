import { Capacitor, registerPlugin } from '@capacitor/core';
import { API_BASE, getAccessToken, getMediaKey } from '../network/api';
import { restoreIndex, snapshot } from './indexData.mjs';

const native = registerPlugin('DeviceIndex');
export const supportsIndex = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('DeviceIndex');
const preference = 'imagegen:index:v1';
const names = ['chats', 'gallery'];
export function indexEnabled() {
  try { return supportsIndex && localStorage.getItem(preference) === '1'; }
  catch { return false; }
}

let epoch = 0;
let scope;
const last = new Map();
async function partition() {
  const bytes = new TextEncoder().encode(JSON.stringify([API_BASE, getMediaKey(), getAccessToken()]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

async function save(name, data) {
  if (!indexEnabled() || !data || last.get(name) === data) return;
  const version = epoch;
  const key = await (scope ??= partition());
  if (version !== epoch) return;
  const payload = JSON.stringify(snapshot(name, data));
  // Clear a superseded index if the replacement exceeds the bridge budget.
  await native.access({ name, scope: key, payload: new TextEncoder().encode(payload).length > 1048576 ? '' : payload });
  if (version === epoch) last.set(name, data);
}

export async function disableIndex() {
  if (!supportsIndex) return;
  epoch++;
  last.clear();
  scope = undefined;
  localStorage.removeItem(preference);
  await native.clear();
}

export async function enableIndex(client) {
  if (!supportsIndex) return;
  await disableIndex();
  localStorage.setItem(preference, '1');
  try {
    await Promise.all(names.map(name => save(name, client.getQueryData([name]))));
  } catch (error) {
    await disableIndex();
    throw error;
  }
}

export function connectIndex(client) {
  if (!supportsIndex) return;
  window.addEventListener('qwen-auth-required', () => {
    void disableIndex().catch(() => {});
    client.removeQueries({ predicate: q => names.includes(q.queryKey[0]) });
  });
  client.getQueryCache().subscribe(({ type, action, query }) => {
    const [name] = query.queryKey;
    if (type === 'removed') last.delete(name);
    if (type !== 'updated' || action.type !== 'success' || !names.includes(name)
      || query.state.dataUpdatedAt === 1) return;
    void save(name, query.state.data).catch(() => {});
  });
  if (!indexEnabled()) return;
  const version = epoch;
  scope = partition();
  for (const name of names) {
    void restoreIndex(client, name, async () => {
      const key = await scope;
      if (epoch !== version) return;
      const result = await native.access({ name, scope: key });
      return epoch === version && result.payload;
    }).catch(() => {});
  }
}
