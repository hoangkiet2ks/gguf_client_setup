import { test } from 'node:test';
import assert from 'node:assert/strict';

// Browser storage/events are simulated here; these are logic tests, not UI tests.
const values = new Map();
const windowEvents = new Map();
const documentEvents = new Map();
globalThis.localStorage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
};
globalThis.window = {
  location: { href: 'https://imagegen.test/' },
  addEventListener: (name, handler) => windowEvents.set(name, handler),
};
globalThis.document = {
  hidden: false,
  addEventListener: (name, handler) => documentEvents.set(name, handler),
};
const privacy = await import('../src/shared/privacy/imagePrivacy.js');
const hidden = src => privacy.isImageHidden(privacy.getPrivacySnapshot(), src);

test('default mode leaves images visible; enabled mode hides existing and future images', () => {
  assert.equal(hidden('/a.png'), false);
  privacy.setPrivacyEnabled(true);
  assert.equal(hidden('/a.png'), true);
  assert.equal(hidden('/new.png'), true);
  assert.equal(values.get(privacy.privacyKey), 'true');
});
test('reveal is per image and toggles back; thumbnails and auth keys share identity', () => {
  privacy.setPrivacyEnabled(true);
  privacy.toggleImage('/a.png?k=secret&thumbnail=1');
  assert.equal(hidden('/a.png?k=changed'), false);
  assert.equal(hidden('/b.png'), true);
  assert.equal(hidden('https://another-server.test/a.png'), true);
  privacy.toggleImage('/a.png');
  assert.equal(hidden('/a.png?thumbnail=1'), true);
});
test('turning privacy off then on resets all revealed images', () => {
  privacy.toggleImage('/a.png');
  privacy.setPrivacyEnabled(false);
  assert.equal(hidden('/b.png'), false);
  privacy.setPrivacyEnabled(true);
  assert.equal(hidden('/a.png'), true);
});
test('leaving the app immediately re-conceals revealed images', () => {
  privacy.toggleImage('/a.png');
  document.hidden = true;
  documentEvents.get('visibilitychange')();
  assert.equal(hidden('/a.png'), true);
  document.hidden = false;
});
test('preference synchronizes across tabs without sharing revealed images', () => {
  values.set(privacy.privacyKey, 'false');
  windowEvents.get('storage')({ key: privacy.privacyKey });
  assert.equal(hidden('/a.png'), false);
  values.set(privacy.privacyKey, 'true');
  windowEvents.get('storage')({ key: privacy.privacyKey });
  assert.equal(hidden('/a.png'), true);
});
test('reload preserves privacy mode but not individual reveals', async () => {
  privacy.toggleImage('/a.png');
  const reloaded = await import('../src/shared/privacy/imagePrivacy.js?reload-test');
  assert.equal(reloaded.getPrivacySnapshot().enabled, true);
  assert.equal(reloaded.isImageHidden(reloaded.getPrivacySnapshot(), '/a.png'), true);
});
test('blocked storage does not prevent in-session protection', () => {
  const save = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('Storage denied'); };
  try {
    assert.doesNotThrow(() => privacy.setPrivacyEnabled(true));
    assert.equal(hidden('/a.png'), true);
  } finally { localStorage.setItem = save; }
});
