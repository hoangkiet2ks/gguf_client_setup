import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../shared/network/api';

const incoming = registerPlugin('SharedImages');
export default function ReceiveImages({ editor, openChat }) {
  const dialog = useRef(null);
  const [urls, setUrls] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const listener = incoming.addListener('images', event => {
      setUrls(old => old.concat(event.urls));
      setError(event.urls.length ? '' : 'Hãy chia sẻ tệp ảnh từ ứng dụng nguồn.');
      dialog.current.showModal();
    });
    return () => { listener.then(handle => handle.remove()); };
  }, []);
  function close() { setUrls([]); setError(''); dialog.current.close(); }
  async function receive(target) {
    setBusy(true); setError('');
    try {
      for (const uri of urls) {
        const image = await fetch(Capacitor.convertFileSrc(uri));
        if (!image.ok) throw Error('Không đọc được ảnh chia sẻ.');
        const form = new FormData();
        form.append('id', crypto.randomUUID());
        form.append('image', await image.blob(), 'shared.png');
        const result = await fetch(API_BASE + '/api/chatgpt-images', { method: 'POST', body: form });
        const data = await result.json();
        if (!result.ok || !data.filename) throw Error(data.error || 'Không lưu được ảnh.');
        if (target === 'batch') {
          const queued = await fetch(API_BASE + '/api/batch/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filenames: [data.filename] }) });
          if (!queued.ok) throw Error('Ảnh đã lưu trong kho. Không thêm được vào Pool.');
        }
        if (target === 'chat') {
          const response = await fetch(API_BASE + '/api/chats', { method: 'POST' });
          if (!response.ok) throw Error('Không tạo được chat.');
          openChat(await response.json(), data.filename);
        }
        setUrls(old => old.slice(1));
      }
      if (target === 'batch') editor.selectFeature('batch');
      if (target === 'gallery') editor.setLibraryOpen(true);
      dialog.current.close();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <dialog className="batch-dialog" ref={dialog} onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <h2>Nhận {urls.length} ảnh vào kho Ảnh nhập</h2>
    {error && <p role="alert">{error}</p>}
    <fieldset disabled={busy || !urls.length}>
      <button onClick={() => receive('gallery')}>Lưu vào kho</button>
      <button onClick={() => receive('batch')}>Lưu và thêm vào Pool</button>
      {urls.length === 1 && <button onClick={() => receive('chat')}>Lưu và mở chat mới</button>}
    </fieldset>
    <button disabled={busy} onClick={close}>Huỷ</button>
  </dialog>;
}
