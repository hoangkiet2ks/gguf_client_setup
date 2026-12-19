import { useSyncExternalStore } from 'react';

export const privacyKey = 'imagegen:privacy:v1';
export function imageIdentity(src) {
  // Ignore thumbnail/auth query parameters, but retain server and full path.
  try { const url = new URL(src, window.location.href); return `${url.origin}${url.pathname}`; }
  catch { return src || ''; }
}
function readEnabled() {
  try { return localStorage.getItem(privacyKey) === 'true'; }
  catch { return false; }
}
let state = { enabled: readEnabled(), revealed: new Set() };
const listeners = new Set();
function publish(next) { state = next; listeners.forEach(listener => listener()); }
export function setPrivacyEnabled(enabled) {
  publish({ enabled, revealed: new Set() });
  try { localStorage.setItem(privacyKey, String(enabled)); } catch { /* Session still works. */ }
}
export function toggleImage(src) {
  const key = imageIdentity(src);
  const revealed = new Set(state.revealed);
  if (revealed.has(key)) revealed.delete(key); else revealed.add(key);
  publish({ ...state, revealed });
}
window.addEventListener('storage', event => {
  if (event.key === privacyKey || event.key === null) publish({ enabled: readEnabled(), revealed: new Set() });
});
// Returning to the app never leaves previously revealed images exposed.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.revealed.size) publish({ ...state, revealed: new Set() });
});
const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const getPrivacySnapshot = () => state;
export const isImageHidden = (snapshot, src) => snapshot.enabled && !snapshot.revealed.has(imageIdentity(src));
export function useImagePrivacy(src) {
  const snapshot = useSyncExternalStore(subscribe, getPrivacySnapshot);
  return { enabled: snapshot.enabled, hidden: isImageHidden(snapshot, src) };
}
