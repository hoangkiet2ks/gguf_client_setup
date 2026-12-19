import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastedImages, copyPrompt } from '../src/features/chat/clipboard.js';

test('plain text paste is not consumed', () => {
  assert.deepEqual(pastedImages({ items: [{ kind: 'string', type: 'text/plain' }] }), []);
  assert.deepEqual(pastedImages(null), []);
});
test('clipboard image items have uploadable names and are not duplicated by files', () => {
  const image = new File(['pixels'], 'image', { type: 'image/png' });
  const result = pastedImages({ items: [{ kind: 'file', type: 'image/png', getAsFile: () => image }], files: [image] });
  assert.equal(result.length, 1);
  assert.match(result[0].name, /^clipboard-\d+\.png$/);
  assert.equal(result[0].size, image.size);
  assert.equal(result[0].type, 'image/png');
});
test('files fallback preserves named images and reports multiple images', () => {
  const first = new File(['a'], 'a.jpg', { type: 'image/jpeg' });
  const second = new File(['b'], 'b.webp', { type: 'image/webp' });
  assert.deepEqual(pastedImages({ files: [first, second] }), [first, second]);
});
test('unsupported images remain unchanged for upload validation to reject', () => {
  const image = new File(['gif'], 'a.gif', { type: 'image/gif' });
  assert.deepEqual(pastedImages({ files: [image] }), [image]);
});
test('copy preserves Vietnamese, newlines and spaces exactly', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let written;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => { written = text; } } } });
  try {
    const prompt = '  Giữ nguyên khuôn mặt\nĐổi màu áo.  ';
    await copyPrompt(prompt);
    assert.equal(written, prompt);
  } finally { if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator; }
});
test('LAN fallback cleans up and restores focus; failed copy is not reported as success', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let removed = 0;
  let focused = 0;
  let success = true;
  const field = { style: {}, select() {}, remove() { removed++; } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  globalThis.window = { getSelection: () => null };
  globalThis.document = {
    activeElement: { focus() { focused++; } },
    createElement: () => field,
    body: { appendChild() {} },
    execCommand: command => { assert.equal(command, 'copy'); return success; },
  };
  try {
    await copyPrompt('prompt cũ');
    assert.equal(field.value, 'prompt cũ');
    success = false;
    await assert.rejects(copyPrompt('thử lại'), /Không sao chép được/);
    assert.equal(removed, 2);
    assert.equal(focused, 2);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'navigator', previous); else delete globalThis.navigator;
    delete globalThis.window; delete globalThis.document;
  }
});
