import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../../shared/network/api';
import './FacePlacement.css';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const load = src => new Promise((resolve, reject) => {
  const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('Không đọc được ảnh.')); image.src = src;
});

export default function FacePlacement({ source, reference, protectionMask, value, onChange }) {
  const [assets, setAssets] = useState(null);
  const [error, setError] = useState('');
  const [opacity, setOpacity] = useState(0.75);
  const [zoom, setZoom] = useState(1);
  const [retry, setRetry] = useState(0);
  const canvasRef = useRef(null);
  const drag = useRef(null);
  const updateRef = useRef(onChange);
  updateRef.current = onChange;
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const sourceUrl = URL.createObjectURL(source);
    setAssets(null); setError(''); updateRef.current(null);
    const timer = setTimeout(() => controller.abort(), 60000);
    (async () => {
      try {
        const form = new FormData(); form.append('image', reference);
        const response = await fetch(`${API_BASE}/api/face-reference/preview`, { method: 'POST', body: form, signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Không cắt được mặt mẫu.');
        const [base, face] = await Promise.all([load(sourceUrl), load(data.image)]);
        if (!active) return;
        setAssets({ base, face, nativeWidth: data.width, nativeHeight: data.height });
        const width = 0.18;
        updateRef.current({ x: 0.5, y: 0.3, width, height: clamp(width * base.width / base.height * data.height / data.width, 0.01, 1), angle: 0 });
      } catch (err) { if (active) setError(err.name === 'AbortError' ? 'Chuẩn bị mặt mẫu quá lâu. Kiểm tra máy AI rồi thử lại.' : err.message); }
      finally { clearTimeout(timer); }
    })();
    return () => { active = false; clearTimeout(timer); controller.abort(); URL.revokeObjectURL(sourceUrl); };
  }, [source, reference, retry]);

  useEffect(() => {
    if (!assets || !value) return;
    let active = true;
    const protectionUrl = protectionMask ? URL.createObjectURL(protectionMask) : null;
    (async () => {
      const protection = protectionUrl ? await load(protectionUrl) : null;
      if (!active || !canvasRef.current) return;
      const canvas = canvasRef.current, ctx = canvas.getContext('2d');
      const scale = Math.min(1, 1200 / assets.base.width);
      canvas.width = Math.round(assets.base.width * scale); canvas.height = Math.round(assets.base.height * scale);
      ctx.drawImage(assets.base, 0, 0, canvas.width, canvas.height);
      ctx.save(); ctx.translate(value.x * canvas.width, value.y * canvas.height); ctx.rotate(value.angle * Math.PI / 180);
      const w = value.width * canvas.width, h = value.height * canvas.height;
      ctx.beginPath(); ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.clip();
      ctx.globalAlpha = opacity; ctx.drawImage(assets.face, -w / 2, -h / 2, w, h); ctx.restore();
      if (protection) {
        const overlay = document.createElement('canvas'); overlay.width = canvas.width; overlay.height = canvas.height;
        const oc = overlay.getContext('2d'); oc.drawImage(assets.base, 0, 0, canvas.width, canvas.height);
        oc.globalCompositeOperation = 'destination-in'; oc.drawImage(protection, 0, 0, canvas.width, canvas.height);
        ctx.drawImage(overlay, 0, 0);
      }
      ctx.save(); ctx.translate(value.x * canvas.width, value.y * canvas.height); ctx.rotate(value.angle * Math.PI / 180);
      ctx.strokeStyle = '#c4b5fd'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(-w / 2, -h / 2, w, h); ctx.restore();
    })().catch(() => { if (active) setError('Không hiển thị được vùng bảo vệ.'); });
    return () => { active = false; if (protectionUrl) URL.revokeObjectURL(protectionUrl); };
  }, [assets, value, opacity, protectionMask]);

  const changeSize = width => {
    const ratio = value.height / value.width;
    const next = clamp(width, 0.02, Math.min(0.8, 0.95 / ratio));
    onChange({ ...value, width: next, height: next * ratio });
  };
  return <section className="face-placement" aria-label="Căn mặt mẫu">
    <h3>Căn mặt mẫu trước khi tạo</h3>
    <p>Kéo mặt vào đúng vị trí. Căn mắt, cằm và góc nghiêng theo đầu trong ảnh gốc. Đây là xem trước bố cục, chưa phải kết quả AI.</p>
    {error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(v => v + 1)}>Thử lại</button></p>
      : !assets || !value ? <p role="status">Đang tách khuôn mặt mẫu…</p> : <>
        <label>Phóng to khung xem <input aria-label="Phóng to khung căn mặt" type="range" min="1" max="4" step="0.25" value={zoom} onChange={e => setZoom(Number(e.target.value))} /></label>
        <div className="face-placement-viewport">
          <canvas ref={canvasRef} style={{ width: `${zoom * 100}%` }} aria-label="Kéo mặt mẫu trên ảnh gốc"
            onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, value }; }}
            onPointerMove={e => { if (!drag.current) return; const rect = e.currentTarget.getBoundingClientRect(); const start = drag.current;
              onChange({ ...start.value, x: clamp(start.value.x + (e.clientX - start.x) / rect.width, 0, 1), y: clamp(start.value.y + (e.clientY - start.y) / rect.height, 0, 1) }); }}
            onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
        </div>
        <div className="face-placement-controls">
          <label>Kích thước {Math.round(value.width * assets.base.width)} px<input aria-label="Kích thước mặt mẫu" type="range" min="0.02" max={Math.min(0.8, 0.95 * value.width / value.height)} step="0.002" value={value.width} onChange={e => changeSize(Number(e.target.value))} /></label>
          <label>Xoay {value.angle}°<input aria-label="Góc xoay mặt mẫu" type="range" min="-90" max="90" step="1" value={value.angle} onChange={e => onChange({ ...value, angle: Number(e.target.value) })} /></label>
          <label>Ngang<input aria-label="Vị trí ngang mặt mẫu" type="range" min="0" max="1" step="0.001" value={value.x} onChange={e => onChange({ ...value, x: Number(e.target.value) })} /></label>
          <label>Dọc<input aria-label="Vị trí dọc mặt mẫu" type="range" min="0" max="1" step="0.001" value={value.y} onChange={e => onChange({ ...value, y: Number(e.target.value) })} /></label>
          <label>Độ rõ lớp xem trước<input aria-label="Độ rõ mặt mẫu trong bản xem trước" type="range" min="0" max="1" step="0.05" value={opacity} onChange={e => setOpacity(Number(e.target.value))} /></label>
        </div>
        {value.width * assets.base.width > assets.nativeWidth * 1.5 && <p role="note">Mặt mẫu gốc chỉ rộng {assets.nativeWidth} px. Phóng lớn có thể mờ; nên chọn ảnh rõ hơn.</p>}
        <p>Góc xoay chỉ chỉnh độ nghiêng, không đổi hướng nhìn trái/phải. AI vẫn có thể làm lệch nét ở cường độ cao. Tô vùng cần sửa và vùng bảo vệ tay ở bên dưới.</p>
      </>}
  </section>;
}
