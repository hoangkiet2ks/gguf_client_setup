import { useLayoutEffect, useRef, useState } from 'react';

const items = [
  ['pool', 'Thêm vào Pool', 'M4 8h12v12H4z M8 4h12v12 M7 14h6 M10 11v6'],
  ['inpaint', 'Tô vùng', 'M9 15 19 3a1.5 1.5 0 0 1 2 2L12 17 M12 17c0 4-4 5-9 4 3-1 1-6 6-6Z'],
  ['studio', 'Studio cắt ghép', 'M6 3v15h15 M3 6h15v15 M10 14l4-4'],
];

export default function ResultMenu({ anchor, close, addToPool, edit }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const dialog = ref.current;
    function position() {
      const rect = anchor.getBoundingClientRect();
      const { offsetWidth: w, offsetHeight: h } = dialog;
      const y = rect.bottom + 6 + h <= innerHeight - 8 ? rect.bottom + 6 : rect.top - h - 6;
      dialog.style.left = Math.max(8, Math.min(rect.left, innerWidth - w - 8)) + 'px';
      dialog.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
    }
    dialog.showModal();
    position();
    const observer = new ResizeObserver(position);
    observer.observe(dialog);
    window.addEventListener('resize', position);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      dialog.close();
    };
  }, [anchor]);
  async function choose(key) {
    if (busy) return;
    setBusy(key);
    setError('');
    try {
      if (key === 'pool') await addToPool();
      else await edit(key);
      close();
    } catch (err) { setError(err.message); setBusy(''); }
  }
  return <dialog className="chat-result-menu" ref={ref} aria-label="Thao tác ảnh"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    onClick={e => { if (e.target === ref.current && !busy) close(); }}
    onKeyDown={e => {
      if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const buttons = Array.from(ref.current.querySelectorAll('button'));
      const i = buttons.indexOf(document.activeElement);
      buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
    }}>
    {items.map(([key, label, path]) => <button type="button" key={key} disabled={!!busy} onClick={() => choose(key)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={path}/></svg>
      {busy === key ? 'Đang xử lý…' : label}
    </button>)}
    {error && <p role="alert">{error}</p>}
  </dialog>;
}
