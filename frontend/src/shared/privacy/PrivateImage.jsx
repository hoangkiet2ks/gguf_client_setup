import { setPrivacyEnabled, toggleImage, useImagePrivacy } from './imagePrivacy';
import './imagePrivacy.css';

export function EyeIcon({ closed }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {closed ? <path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.8 5.2A11 11 0 0 1 12 5c7 0 10 7 10 7a18 18 0 0 1-3.1 4.1M6.1 6.1A18 18 0 0 0 2 12s3 7 10 7a11 11 0 0 0 5.1-1.3"/> : <><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>}
  </svg>;
}
export function PrivacyModeButton() {
  const { enabled } = useImagePrivacy();
  const label = enabled ? 'Đang che ảnh · Tắt chế độ riêng tư' : 'Bật chế độ riêng tư · Che ảnh';
  return <button className="privacy-mode-button" type="button" title={label} aria-label={label} aria-pressed={enabled} onClick={() => setPrivacyEnabled(!enabled)}><EyeIcon closed={enabled}/></button>;
}
export function ImageRevealButton({ src }) {
  const { enabled, hidden } = useImagePrivacy(src);
  if (!enabled) return null;
  const label = hidden ? 'Hiện ảnh này' : 'Che lại ảnh này';
  return <button className="image-reveal-button" type="button" aria-label={label} title={label} aria-pressed={!hidden} onClick={event => { event.preventDefault(); event.stopPropagation(); toggleImage(src); }}><EyeIcon closed={hidden}/></button>;
}
export default function PrivateImage({ src, privacySrc = src, className = '', alt, ...props }) {
  const { hidden } = useImagePrivacy(privacySrc);
  return <img {...props} src={src} className={`${className}${hidden ? ' privacy-image-hidden' : ''}`} alt={hidden ? 'Ảnh đang được che' : alt} draggable={hidden ? false : props.draggable} onContextMenu={hidden ? event => event.preventDefault() : props.onContextMenu} />;
}
