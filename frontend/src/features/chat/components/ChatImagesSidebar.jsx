import { useEffect, useRef } from 'react';
import { addQuery } from '../../../shared/network/api';
import './ChatImagesSidebar.css';
import PrivateImage, { ImageRevealButton } from '../../../shared/privacy/PrivateImage';

export default function ChatImagesSidebar({ images, imageUrl, onPreview, onEdit, onClose }) {
  const dialogRef = useRef(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={dialogRef} id="chat-images-sidebar" className="chat-images-sidebar" aria-labelledby="chat-images-title"
    onClose={event => { if (!event.currentTarget.open) onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) dialogRef.current.close(); }}>
    <div className="chat-images-panel">
      <header><h2 id="chat-images-title">Ảnh đã tạo <small>{images.length}</small></h2><button type="button" autoFocus title="Đóng sidebar ảnh" aria-label="Đóng sidebar ảnh" onClick={() => dialogRef.current.close()}>✕</button></header>
      <div className="chat-images-list">
        {!images.length && <p>Chưa có ảnh đã tạo trong cuộc trò chuyện này.</p>}
        {images.map((name, index) => <article key={name}>
          <button className="chat-images-thumb" type="button" aria-label={`Xem ảnh đã tạo ${images.length - index}`} onClick={() => onPreview(name)}>
            <PrivateImage src={addQuery(imageUrl(name), "size=320")} loading="lazy" alt={`Ảnh đã tạo ${images.length - index}`}/>
          </button>
          <ImageRevealButton src={imageUrl(name)} />
          <div className="chat-images-actions">
            <button type="button" title="Chỉnh tiếp ảnh này" aria-label="Chỉnh tiếp ảnh này" onClick={() => { dialogRef.current.close(); onEdit(name); }}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg>
            </button>
            <a href={addQuery(imageUrl(name), 'download=1')} download title="Tải ảnh" aria-label="Tải ảnh">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4"/></svg>
            </a>
          </div>
        </article>)}
      </div>
    </div>
  </dialog>;
}
