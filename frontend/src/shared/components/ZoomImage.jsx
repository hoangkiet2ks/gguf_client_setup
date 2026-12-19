import { useRef, useState } from 'react';
import PrivateImage, { ImageRevealButton } from '../privacy/PrivateImage';
import { useImagePrivacy } from '../privacy/imagePrivacy';

const fit = { zoom:1, x:0, y:0 };
export default function ZoomImage({ src, alt, className, step, onError }) {
  const [view, setView] = useState(fit);
  const { hidden } = useImagePrivacy(src);
  const points = useRef(new Map()).current;
  const gesture = useRef({}), lastTap = useRef(0);
  function measure() {
    const [a,b = a] = points.values();
    return { x:(a.x+b.x)/2, y:(a.y+b.y)/2, dist:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)) };
  }
  function down(e) {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    points.set(e.pointerId, { x:e.clientX, y:e.clientY });
    gesture.current = { ...measure(), view, pinch:points.size > 1 };
  }
  function move(e) {
    if (!points.has(e.pointerId) || hidden) return;
    points.set(e.pointerId, { x:e.clientX, y:e.clientY });
    const g = gesture.current, m = measure();
    const z = Math.min(5, Math.max(1, g.view.zoom * m.dist/g.dist));
    const box = e.currentTarget.getBoundingClientRect();
    const clamp = (n, size) => Math.max(-size*(z-1)/2, Math.min(n, size*(z-1)/2));
    const shift = (start, end, center, offset) => end-center-(start-center-offset)*z/g.view.zoom;
    if (z !== 1 || view.zoom !== 1) setView({ zoom:z,
      x:clamp(shift(g.x,m.x,box.left+box.width/2,g.view.x),box.width),
      y:clamp(shift(g.y,m.y,box.top+box.height/2,g.view.y),box.height) });
  }
  function up(e) {
    if (!points.delete(e.pointerId)) return;
    const g = gesture.current;
    if (points.size) { gesture.current = { ...measure(), view, pinch:true }; return; }
    if (g.pinch || e.type !== 'pointerup') { lastTap.current = 0; return; }
    const dx = e.clientX-g.x, dy = e.clientY-g.y;
    if (view.zoom === 1 && Math.abs(dx) > Math.max(55, Math.abs(dy)*1.4)) step?.(dx < 0 ? 1 : -1);
    else if (!hidden && Math.hypot(dx,dy) < 9) {
      if (Date.now()-lastTap.current < 320) {
        setView(view.zoom === 1 ? { ...fit, zoom:2 } : fit);
        lastTap.current = 0;
      } else lastTap.current = Date.now();
    }
  }
  return <div className={className + ' zoom-stage'} onPointerDown={down} onPointerMove={move}
    onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up}>
    <PrivateImage src={src} alt={alt} draggable={false} onError={onError}
      style={hidden ? undefined : { transform:'translate('+view.x+'px,'+view.y+'px) scale('+view.zoom+')' }}/>
    <ImageRevealButton src={src}/>
    {!hidden && view.zoom > 1 && <button className="zoom-reset" onClick={() => setView(fit)}>Vừa màn hình</button>}
  </div>;
}
