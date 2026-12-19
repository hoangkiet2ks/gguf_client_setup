import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../../shared/network/api';
import GalleryThumbnail from '../../shared/media/GalleryThumbnail';
import useAutoMore from '../../shared/useAutoMore';

export default function AlbumImagePicker({ album, images, onSaved, onClose }) {
  const dialogRef = useRef(null);
  const [chosen, setChosen] = useState([]);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(60);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const candidates = images.filter(image => !album.images.includes(image.filename));
  const visible = candidates.filter(image => image.filename.toLowerCase().includes(query.toLowerCase()));
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function save() {
    if (busy || !chosen.length) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`${API_BASE}/api/gallery/albums/${album.id}/images`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filenames: chosen, included: true }), signal: AbortSignal.timeout(20000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Không thêm được ảnh vào album.');
      onSaved(data); onClose();
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  const moreRef = useAutoMore(() => setLimit(value => value + 60), visible.length > limit, limit);
  return <dialog className="album-image-picker" ref={dialogRef} aria-labelledby="album-picker-title"
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
    onCancel={event => { if (busy) event.preventDefault(); }}
    onClose={event => { if (!event.currentTarget.open) onClose(); }}>
    <div className="album-picker-heading"><h2 id="album-picker-title">Thêm ảnh vào “{album.name}”</h2><button type="button" disabled={busy} onClick={onClose} aria-label="Đóng chọn ảnh">✕</button></div>
    <input aria-label="Tìm ảnh để thêm vào album" placeholder="Tìm ảnh trong kho…" value={query} onChange={event => { setQuery(event.target.value); setLimit(60); }} />
    <div className="album-picker-options"><span>{chosen.length} ảnh đã chọn</span><button type="button" disabled={busy || !visible.length} onClick={() => setChosen(previous => [...new Set([...previous, ...visible.map(image => image.filename)])])}>Chọn tất cả kết quả</button><button type="button" disabled={busy || !chosen.length} onClick={() => setChosen([])}>Bỏ chọn</button></div>
    {error && <p className="library-error" role="alert">{error}</p>}
    <div className="album-picker-scroll">
      {!visible.length && <p>{candidates.length ? 'Không có ảnh khớp tìm kiếm.' : 'Tất cả ảnh trong kho đã nằm trong album này.'}</p>}
      <div className="library-grid">{visible.slice(0, limit).map(image => <button type="button" key={image.filename} disabled={busy} className="album-picker-photo" aria-pressed={chosen.includes(image.filename)}
        onClick={() => setChosen(previous => previous.includes(image.filename) ? previous.filter(name => name !== image.filename) : [...previous, image.filename])}>
        <GalleryThumbnail image={image}/>
        <span>{chosen.includes(image.filename) ? '✓ ' : ''}{image.filename}</span>
      </button>)}</div>
      {visible.length > limit && <button ref={moreRef} type="button" onClick={() => setLimit(value => value + 60)}>Xem thêm ảnh</button>}
    </div>
    <footer><button type="button" disabled={busy} onClick={onClose}>Huỷ</button><button className="album-picker-save" type="button" disabled={busy || !chosen.length} onClick={save}>{busy ? 'Đang thêm…' : `Thêm ${chosen.length} ảnh vào album`}</button></footer>
  </dialog>;
}
