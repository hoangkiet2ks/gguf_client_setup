import { createContext, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { API_BASE } from '../network/api';
import { readJobStream, progressPercent } from './jobStream.mjs';
import './JobEvents.css';

const Context = createContext({ connected: false, progress: {} });
export const useJobEvents = () => useContext(Context);

export function JobEventsProvider({ children }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState({ connected: false, progress: {} });
  useEffect(() => {
    let disposed = false, controller, retry, deadline;
    const invalidate = key => void queryClient.invalidateQueries({ queryKey: key });
    const offline = () => setState({ connected: false, progress: {} });
    const stop = () => { clearTimeout(retry); clearTimeout(deadline); controller?.abort(); offline(); };
    async function connect() {
      if (disposed || document.visibilityState === 'hidden') return;
      controller = new AbortController();
      const current = controller;
      const arm = () => { clearTimeout(deadline); deadline = setTimeout(() => current.abort(), 45000); };
      arm();
      try {
        const response = await fetch(`${API_BASE}/api/jobs/events`, { signal: current.signal, cache: 'no-store', headers: { Accept: 'text/event-stream' } });
        // Activity includes :ping comments, not only JSON events.
        const body = response.body?.pipeThrough(new TransformStream({ transform(chunk, target) { arm(); target.enqueue(chunk); } }));
        const stream = { ok: response.ok, headers: response.headers, body };
        await readJobStream(stream, event => {
          if (disposed || current.signal.aborted) return;
          if (event.type === 'connection') {
            setState({ connected: event.online === true, progress: {} });
            invalidate(['generation-poll']); invalidate(['chat']); invalidate(['chats']); invalidate(['batch']);
          } else if (event.type === 'progress' && typeof event.promptId === 'string' && progressPercent(event) !== null) {
            setState(previous => ({ ...previous, progress: Object.fromEntries([...Object.entries(previous.progress).filter(([id]) => id !== event.promptId), [event.promptId, event]].slice(-100)) }));
          } else if (event.type === 'execution') {
            setState(previous => { const progress = { ...previous.progress }; delete progress[event.promptId]; return { ...previous, progress }; });
          } else if (event.type === 'job') {
            invalidate(['generation-poll']); invalidate(['gallery']);
          } else if (event.type === 'chat') {
            invalidate(['chat', event.id]); invalidate(['chats']); invalidate(['gallery']);
          }
        }, current.signal);
      } catch { /* Old backend, network interruption or auth failure: polling remains available. */ }
      finally {
        if (controller === current) {
          clearTimeout(deadline); offline();
          if (!disposed && document.visibilityState !== 'hidden') retry = setTimeout(connect, 10000);
        }
      }
    }
    const resume = () => {
      stop(); controller = null;
      if (document.visibilityState === 'hidden' || !navigator.onLine) return;
      for (const key of ['generation-poll', 'chat', 'chats', 'batch', 'server-status', 'gallery']) invalidate([key]);
      void connect();
    };
    void connect();
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    window.addEventListener('offline', resume);
    return () => { disposed = true; stop(); document.removeEventListener('visibilitychange', resume); window.removeEventListener('online', resume); window.removeEventListener('offline', resume); };
  }, [queryClient]);
  return <Context.Provider value={state}>{children}</Context.Provider>;
}

export function GenerationProgress({ promptId }) {
  const { connected, progress } = useJobEvents();
  const event = progress[promptId];
  const percent = connected ? progressPercent(event) : null;
  if (percent === null) return null;
  return <div className="generation-progress" role="status">
    <span>{percent === 100 ? 'Hoàn thiện ảnh' : `Bước ${event.value}/${event.max}`}</span>
    <progress aria-label="Tiến độ lấy mẫu" max="100" value={percent} />
    <strong>{percent}%</strong>
  </div>;
}
