import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { galleryQuery } from '../network/queryClient';
import GalleryThumbnail from '../media/GalleryThumbnail';
import useAutoMore from '../useAutoMore';
import './GalleryPick.css';

import { galleryFile } from '../media/galleryFile';
const PART_LABELS = { top: 'Nửa trên', bottom: 'Nửa dưới', left: 'Nửa trái', right: 'Nửa phải' };

export default function GalleryPick({ title = 'Chọn ảnh từ kho', initialTab = 'images', onPick, onPickName, onPickNames, onClose }) {
  const dialog = useRef(null);
  const { data, error: loadError } = useQuery(galleryQuery);
  const [tab, setTab] = useState(initialTab);
  const [query, setQuery] = useState(''), [limit, setLimit] = useState(60);
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  const [selected, setSelected] = useState([]);
  useEffect(() => {
    const node = dialog.current; node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);
  async function pick(name) {
    if (busy) return;
    if (onPickName) { onPickName(name); onClose(); return; }
    if (onPickNames) {
      setSelected(previous => previous.includes(name) ? previous.filter(n => n !== name) : [...previous, name]);
      return;
    }
    setBusy(name); setError('');
    try {
      const file = await galleryFile(name);
      onClose();
      await onPick(file);
    } catch (err) { setError(err.message || 'Không tải được ảnh từ kho.'); setBusy(''); }
  }
  const list = data?.[tab] || [];
  const visible = list.filter(image => image.filename.toLowerCase().includes(query.trim().toLowerCase()));
  const moreRef = useAutoMore(() => setLimit(value => value + 60), visible.length > limit, limit);
  return <dialog ref={dialog} className="gallery-pick" aria-labelledby="gallery-pick-title"
    onCancel={event => { if (busy) event.preventDefault(); }}
    onClose={() => { if (!dialog.current?.open) onClose(); }}>
    <div className="gallery-pick-head"><h3 id="gallery-pick-title">{title}</h3><button type="button" onClick={onClose} disabled={Boolean(busy)} aria-label="Đóng">✕</button></div>
    <div className="gallery-pick-tabs" role="group" aria-label="Mục kho ảnh">
      <button type="button" aria-pressed={tab === 'images'} onClick={() => { setTab('images'); setLimit(60); }}>Ảnh AI {data ? `(${data.images.length})` : ''}</button>
      <button type="button" aria-pressed={tab === 'crops'} onClick={() => { setTab('crops'); setLimit(60); }}>Ảnh cắt {data ? `(${data.crops.length})` : ''}</button>
      <button type="button" aria-pressed={tab === 'chatgpt'} onClick={() => { setTab('chatgpt'); setLimit(60); }}>Ảnh nhập {data ? `(${data.chatgpt.length})` : ''}</button>
    </div>
    <input aria-label="Tìm ảnh" placeholder="Tìm theo tên ảnh…" value={query} onChange={event => { setQuery(event.target.value); setLimit(60); }}/>
    {(error || loadError) && <p role="alert" className="gallery-pick-error">{error || loadError.message}</p>}
    <div className="gallery-pick-scroll">
      {!data && !error && !loadError && <p>Đang tải kho ảnh…</p>}
      {data && !visible.length && <p>{list.length ? 'Không có ảnh khớp tìm kiếm.' : tab === 'crops' ? 'Chưa có ảnh cắt. Cắt đôi ảnh trong Studio để tạo.' : tab === 'chatgpt' ? 'Chưa có ảnh nhập.' : 'Kho ảnh đang trống.'}</p>}
      <div className="gallery-pick-grid">{visible.slice(0, limit).map(image => <button type="button" key={image.filename} aria-pressed={onPickNames ? selected.includes(image.filename) : undefined} disabled={Boolean(busy)} onClick={() => pick(image.filename)}>
        <GalleryThumbnail image={image}/>
        {image.meta?.part && <b>{PART_LABELS[image.meta.part]}</b>}
        <span>{busy === image.filename ? 'Đang tải…' : image.filename}</span>
      </button>)}</div>
      {visible.length > limit && <button ref={moreRef} type="button" onClick={() => setLimit(value => value + 60)}>Xem thêm ảnh</button>}
    </div>
    {onPickNames && <button type="button" disabled={Boolean(busy) || !selected.length} onClick={async () => {
      setBusy('saving'); setError('');
      try { await onPickNames(selected); onClose(); }
      catch (err) { setError(err.message); setBusy(''); }
    }}>{busy ? 'Đang thêm…' : 'Thêm vào hàng chờ (' + selected.length + ')'}</button>}
  </dialog>;
}
