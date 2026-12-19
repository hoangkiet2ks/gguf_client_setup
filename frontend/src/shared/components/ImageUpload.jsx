import PrivateImage, { ImageRevealButton } from '../privacy/PrivateImage';
import { useEffect, useRef, useState } from 'react';
import GalleryPick from './GalleryPick';
import { droppedImageFile } from '../media/dropImage';
import './ImageUpload.css';

export default function ImageUpload({ image, onImageChange, onClear, label = 'Ảnh đầu vào', hint = 'PNG · JPG · WebP · BMP · dưới 50 MB' }) {
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!image) { setPreview(null); return; }
    const src = URL.createObjectURL(image);
    setPreview({ image, src });
    return () => URL.revokeObjectURL(src);
  }, [image]);
  const inputRef = useRef(null);
  const [picking, setPicking] = useState(false);

  const [dropError, setDropError] = useState('');
  function chooseImage(file) {
    if (!file) return;
    if (file.size >= 50 * 1024 * 1024) {
      setDropError('Chọn ảnh dưới 50 MB.');
      return;
    }
    setDropError('');
    onImageChange(file);
  }
  // Nhận cả file từ máy lẫn ảnh kéo từ tab/cửa sổ trình duyệt khác (không cần lưu về máy trước).
  const handleDrop = (e) => {
    e.preventDefault();
    setDropError('');
    droppedImageFile(e.dataTransfer).then(chooseImage, err => setDropError(err.message));
  };

  const handleDragOver = (e) => e.preventDefault();

  const handleClick = () => inputRef.current?.click();

  return (
    <div className="image-upload">
      <label className="section-label">{label}</label>

      {image ? (
        <div className="image-preview">
          {preview?.image === image && <><PrivateImage src={preview.src} alt="Ảnh đầu vào"/><ImageRevealButton src={preview.src}/></>}
          <button
            className="clear-btn"
            onClick={onClear}
            type="button"
            aria-label="Xóa ảnh"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      ) : (
        <div
          className="drop-zone"
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onClick={handleClick}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && handleClick()}
        >
          <svg className="upload-icon" viewBox="0 0 64 64" fill="none">
            <rect x="8" y="16" width="48" height="40" rx="4" stroke="currentColor" strokeWidth="2" />
            <path d="M8 40l16-16 10 10 12-12 10 10" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
            <circle cx="22" cy="28" r="4" stroke="currentColor" strokeWidth="2" />
            <path d="M32 8v12M28 12l4-4 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <p className="drop-text">Kéo thả ảnh hoặc <span>bấm để chọn</span></p>
          <p className="drop-hint">{hint}</p>
        </div>
      )}
      {dropError && <p className="drop-error" role="alert">{dropError}</p>}
      {!image && <button type="button" className="pick-from-gallery" onClick={() => setPicking(true)}>Chọn từ Kho ảnh (ảnh AI hoặc ảnh cắt)</button>}
      {picking && <GalleryPick title="Chọn ảnh đầu vào" onPick={chooseImage} onClose={() => setPicking(false)} />}

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp"
        onChange={e => { chooseImage(e.target.files[0]); e.target.value = ''; }}
        style={{ display: 'none' }}
      />
    </div>
  );
}
