import { useEffect, useRef } from 'react';
import { requestThumbnail } from '../storage/thumbnailCache.mjs';
import PrivateImage from '../privacy/PrivateImage';
import { API_BASE, mediaUrl } from '../network/api';

export default function GalleryThumbnail({ image, alt = image.filename }) {
  const element = useRef(null);
  const src = mediaUrl(API_BASE + '/api/gallery/' + encodeURIComponent(image.filename) + '?thumbnail=1');
  const version = String(image.modifiedAt) + ':' + image.bytes;
  useEffect(() => {
    const node = element.current;
    let release, objectUrl, visible = false;
    function unload() {
      release?.();
      release = null;
      node.removeAttribute('src');
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
    }
    function show() {
      release ??= requestThumbnail(src, version, blob => {
        objectUrl = URL.createObjectURL(blob);
        node.src = objectUrl;
      });
    }
    function retry() {
      if (visible && !objectUrl) { unload(); show(); }
    }
    if (!window.IntersectionObserver) { show(); return unload; }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) show();
      else unload();
    }, { rootMargin: '450px 0px' });
    observer.observe(node);
    window.addEventListener('online', retry);
    return () => {
      window.removeEventListener('online', retry);
      observer.disconnect();
      unload();
    };
  }, [src, version]);
  return <PrivateImage ref={element} privacySrc={src} alt={alt} decoding="async"/>;
}
