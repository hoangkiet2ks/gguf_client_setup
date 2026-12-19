import { useEffect, useRef, useState } from 'react';

export function useHold() {
  const press = useRef({});
  function cancel() { clearTimeout(press.current.timer); }
  useEffect(() => cancel, []);
  return open => ({
    onPointerDown(e) {
      cancel();
      press.current = {};
      if (!e.isPrimary || e.pointerType === 'mouse') return;
      const p = { x:e.clientX, y:e.clientY };
      press.current = p;
      p.timer = setTimeout(() => { p.held = true; open(); }, 520);
    },
    onPointerMove(e) {
      if (Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancel();
    },
    onPointerUp: cancel, onPointerCancel: cancel,
    onContextMenu(e) { e.preventDefault(); cancel(); open(); },
    onClickCapture(e) {
      if (press.current.held && e.detail) { e.preventDefault(); e.stopPropagation(); press.current.held = false; }
    }
  });
}

export default function ImageActions({ close, edit, actions, children, info }) {
  const ref = useRef(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function run(name, fn) {
    setBusy(name); setError('');
    try { await fn(); close(); }
    catch (err) { setError(err.message); setBusy(''); }
  }
  const options = { ...actions, ...(edit && {
    'Chỉnh sửa': () => edit('edit'), 'Tô vùng': () => edit('inpaint'), 'Studio cắt ghép': () => edit('studio')
  }) };
  return <dialog ref={ref} className="action-sheet" aria-label="Thao tác ảnh"
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}
    onClick={e => { if (!busy && e.target === ref.current) close(); }}>
    <div><header>Thao tác ảnh<button disabled={!!busy} aria-label="Đóng" onClick={close}>×</button></header>
      {error && <p role="alert">{error}</p>}
      <section>{Object.entries(options).filter(([,fn]) => fn).map(([name,fn]) =>
        <button type="button" key={name} disabled={!!busy} onClick={() => run(name,fn)}>{busy === name ? 'Đang xử lý…' : name}</button>)}</section>
      <details><summary>Thông tin ảnh</summary>{info}</details>
      <fieldset disabled={!!busy}>{children}</fieldset>
    </div>
  </dialog>;
}
