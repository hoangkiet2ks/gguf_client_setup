// SSE parser accepts arbitrary UTF-8 chunk boundaries (including CRLF).
export async function readJobStream(response, onEvent, signal) {
  if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream') || !response.body) throw new Error('Stream unavailable');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 65536) throw new Error('Stream frame too large');
      let match;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const frame = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (data) { let event; try { event = JSON.parse(data); } catch { continue; } onEvent(event); }
      }
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function progressPercent(event) {
  return event?.max > 0 && Number.isFinite(event.value) && Number.isFinite(event.max)
    ? Math.round(Math.max(0, Math.min(1, event.value / event.max)) * 100) : null;
}
