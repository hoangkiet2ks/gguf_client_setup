import { useEffect, useRef, useState } from 'react';
import './ImagePreviewDialog.css';
import ZoomImage from '../../../shared/components/ZoomImage';
import PrivateImage, { ImageRevealButton } from '../../../shared/privacy/PrivateImage';

export default function ImagePreviewDialog({ src, onClose, step }) {
  const dialogRef = useRef(null);
  const [originalSize, setOriginalSize] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog className="chat-image-preview" ref={dialogRef} aria-label="Xem ảnh" onClose={event => {
      // Ignore a queued close event when StrictMode has already reopened it.
      if (!event.currentTarget.open) onClose();
    }}>
      <header className="chat-preview-toolbar">
        <span>{originalSize ? 'Kích thước gốc · Cuộn để xem chi tiết' : 'Vừa màn hình'}</span>
        <button type="button" aria-pressed={originalSize} onClick={() => setOriginalSize(value => !value)}>
          {originalSize ? 'Vừa màn hình' : 'Xem 100%'}
        </button>
        <button type="button" autoFocus onClick={() => dialogRef.current?.close()} aria-label="Đóng ảnh">Đóng ảnh ✕</button>
      </header>
      {!originalSize && !failed ? <ZoomImage className="chat-preview-stage" step={step} src={src} alt="Ảnh đang xem" onError={() => setFailed(true)}/> : <div className={`chat-preview-stage${originalSize ? ' is-original-size' : ''}`}>
        {failed ? <p role="alert">Không tải được ảnh. Đóng rồi mở lại để thử lại.</p> : (
          <PrivateImage src={src} alt="Ảnh đang xem" draggable={false} onError={() => setFailed(true)} />
        )}
        <ImageRevealButton src={src} />
      </div>}
    </dialog>
  );
}
