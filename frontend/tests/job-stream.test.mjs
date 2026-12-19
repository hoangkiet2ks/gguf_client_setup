import test from 'node:test';
import assert from 'node:assert/strict';
import { readJobStream, progressPercent } from '../src/shared/jobs/jobStream.mjs';

test('SSE parser: split UTF-8, CRLF, ping, invalid JSON and multiple events', async () => {
  const source = ':ping\r\n\r\ndata: {"type":"connection","online":true}\r\n\r\ndata: invalid\n\ndata: {"type":"progress","promptId":"ảnh","value":2,"max":4}\n\n';
  const bytes = new TextEncoder().encode(source);
  const body = new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(Uint8Array.of(byte)); controller.close(); } });
  const events = [];
  await readJobStream(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }), event => events.push(event), new AbortController().signal);
  assert.equal(events.length, 2);
  assert.equal(events[1].promptId, 'ảnh');
  assert.equal(progressPercent(events[1]), 50);
  assert.equal(progressPercent({ value: 9, max: 4 }), 100);
  assert.equal(progressPercent({ value: 1, max: 0 }), null);
});
test('old backend/auth/HTML response falls back instead of treating it as SSE', async () => {
  await assert.rejects(readJobStream(new Response('{}', { status: 401 }), () => {}, new AbortController().signal));
  await assert.rejects(readJobStream(new Response('<html/>'), () => {}, new AbortController().signal));
});
