import { useEffect, useRef, useState } from 'react';
import { copyPrompt } from '../clipboard';

export default function CopyPromptButton({ text }) {
  const [status, setStatus] = useState('');
  const timer = useRef();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearTimeout(timer.current); };
  }, []);
  async function copy() {
    clearTimeout(timer.current);
    try { await copyPrompt(text); if (mounted.current) setStatus('copied'); }
    catch { if (mounted.current) setStatus('failed'); }
    if (mounted.current) timer.current = setTimeout(() => setStatus(''), 2500);
  }
  return <div className="chat-prompt-actions">
    <button className="chat-copy-prompt" type="button" title={status === 'copied' ? 'Đã sao chép' : 'Sao chép prompt'} aria-label="Sao chép prompt" onClick={copy}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {status === 'copied' ? <path d="m5 12 4 4L19 6"/> : <><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>}
      </svg>
    </button>
    <span role="status">{status === 'copied' ? 'Đã sao chép' : status === 'failed' ? 'Không copy được. Chọn prompt rồi nhấn Ctrl+C.' : ''}</span>
  </div>;
}
