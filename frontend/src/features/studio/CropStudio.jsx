import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../../shared/network/api';
import { refreshGallery } from '../../shared/network/queryClient';
import { clamp, MIN_PART, PART_LABELS, SPLIT_PARTS, sameRatio, splitPosition, splitRects } from './cropGeometry.mjs';
import { dragHasImage, droppedImageFile } from '../../shared/media/dropImage';
import { composeBlob, cropBlob, decodeImage, drawReplacement } from './cropImages';
import { sessionStorage } from './cropSession';
import { useImagePrivacy } from '../../shared/privacy/imagePrivacy';
import { ImageRevealButton } from '../../shared/privacy/PrivateImage';
import GalleryPick from '../../shared/components/GalleryPick';
import './CropStudio.css';

const FITS = [['contain', 'Vừa khung, chỗ trống giữ ảnh gốc'], ['cover', 'Phủ kín, cắt bớt mép ảnh sửa'], ['none', 'Giữ kích thước gốc, căn giữa']];

async function postForm(route, form) {
  const response = await fetch(`${API_BASE}${route}`, { method: 'POST', body: form, signal: AbortSignal.timeout(120000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Máy AI không lưu được ảnh.');
  void refreshGallery();
  return data;
}

// Studio cắt ghép (thủ công, không gọi AI):
// 1) chọn ảnh gốc → 2) cắt đôi, hai nửa lưu vào Kho ảnh › Ảnh cắt → 3) sửa từng nửa ở trang khác
// → 4) chọn ảnh đã sửa cho từng nửa → 5) lưu ảnh ghép vào Kho ảnh. Không tải file xuống máy.
export default function CropStudio({ incoming, onConsumed }) {
  const [session, setSession] = useState(null), [images, setImages] = useState(null);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [saveStatus, setSaveStatus] = useState('');
  const [showEdited, setShowEdited] = useState(true), [picking, setPicking] = useState(null);
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 }), [draftPos, setDraftPos] = useState(null), [dropTarget, setDropTarget] = useState('');
  const [size, setSize] = useState({ width: 600, height: 480 });
  const stage = useRef(null), canvas = useRef(null), uploadInput = useRef(null), uploadTarget = useRef('original');
  const pointers = useRef(new Map()), gesture = useRef(null);
  const queue = useRef(Promise.resolve()), version = useRef(0), alive = useRef(true);
  const privacySrc = `studio-preview:${session?.id || 'empty'}`;
  const { hidden } = useImagePrivacy(privacySrc);
  const original = images?.original;
  const mode = session?.mode || 'tb';
  const replacements = session?.replacements || {};
  const axisSize = original ? (mode === 'lr' ? original.naturalWidth : original.naturalHeight) : 0;
  const position = original ? splitPosition(mode, original.naturalWidth, original.naturalHeight, draftPos ?? session?.position) : 0;
  const rects = original ? splitRects(mode, original.naturalWidth, original.naturalHeight, position) : null;
  // Đã chọn ảnh để ghép thì khoá đường cắt (đổi vị trí sẽ làm ảnh ghép lệch chỗ).
  const positionLocked = Object.keys(replacements).length > 0;
  const scale = original ? Math.min(size.width / original.naturalWidth, size.height / original.naturalHeight) * view.zoom : 1;
  const ox = original ? (size.width - original.naturalWidth * scale) / 2 + view.x : 0;
  const oy = original ? (size.height - original.naturalHeight * scale) / 2 + view.y : 0;

  useEffect(() => {
    alive.current = true; let cancelled = false;
    (async () => {
      try {
        const saved = await sessionStorage('read');
        if (saved?.original && saved.replacements) {
          const restored = { original: await decodeImage(saved.original), parts: {} };
          for (const [part, item] of Object.entries(saved.replacements)) restored.parts[part] = await decodeImage(item.file);
          if (!cancelled) { setImages(restored); setSession(saved); }
        } else if (saved) await sessionStorage('delete'); // phiên của bản Studio cũ
      } catch { if (!cancelled) setError('Không khôi phục được phiên. Bạn vẫn có thể mở ảnh mới.'); }
      finally { if (!cancelled) setReady(true); }
    })();
    return () => { cancelled = true; alive.current = false; };
  }, []);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(stage.current); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!session || !ready) return;
    const current = ++version.current;
    setSaveStatus('Đang lưu phiên…');
    queue.current = queue.current.catch(() => {}).then(() => sessionStorage('write', session)).then(() => {
      if (alive.current && current === version.current) setSaveStatus('Đã lưu phiên trên thiết bị');
    }).catch(() => { if (alive.current && current === version.current) setSaveStatus('Không lưu được phiên trên thiết bị.'); });
  }, [session, ready]);
  useEffect(() => {
    const node = canvas.current, ctx = node.getContext('2d');
    node.width = Math.round(size.width); node.height = Math.round(size.height);
    if (!original || !ctx) return;
    ctx.save(); ctx.translate(ox, oy); ctx.scale(scale, scale); ctx.drawImage(original, 0, 0);
    if (showEdited) for (const [part, item] of Object.entries(replacements)) {
      if (images.parts[part] && item.fit && rects[part]) drawReplacement(ctx, images.parts[part], rects[part], item.fit);
    }
    ctx.restore();
  }, [images, session, scale, ox, oy, size, showEdited, position]);
  // Lăn chuột để phóng to/thu nhỏ quanh con trỏ, không làm cuộn trang (listener không passive để chặn cuộn).
  useEffect(() => {
    const node = stage.current;
    if (!node || !original) return;
    const onWheel = event => {
      event.preventDefault();
      const rect = node.getBoundingClientRect();
      const px = event.clientX - rect.left, py = event.clientY - rect.top;
      const anchor = { x: (px - ox) / scale, y: (py - oy) / scale };
      const zoom = clamp(view.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15), 1, 8), s = scale / view.zoom * zoom;
      setView({ zoom, x: px - anchor.x * s - (size.width - original.naturalWidth * s) / 2, y: py - anchor.y * s - (size.height - original.naturalHeight * s) / 2 });
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [original, ox, oy, scale, view.zoom, size]);

  useEffect(() => {
    if (ready && incoming && !busy) {
      onConsumed();
      void openOriginal(incoming);
    }
  }, [ready, incoming, busy]);

  async function openOriginal(file) {
    if (session && Object.keys(replacements).length && !window.confirm('Mở ảnh gốc mới sẽ bỏ các ảnh đã chọn để ghép. Tiếp tục?')) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const image = await decodeImage(file); if (!alive.current) return;
      setImages({ original: image, parts: {} });
      setSession({ id: globalThis.crypto?.randomUUID?.() || String(Date.now()), name: file.name, original: file, mode: 'tb', saved: null, replacements: {} });
      setView({ zoom: 1, x: 0, y: 0 });
    } catch (err) { setError(err.message || 'Không đọc được ảnh.'); }
    finally { if (alive.current) setBusy(false); }
  }
  async function setReplacement(part, file) {
    setBusy(true); setError(''); setNotice('');
    try {
      const image = await decodeImage(file); if (!alive.current) return;
      const rect = rects[part];
      setImages(previous => ({ ...previous, parts: { ...previous.parts, [part]: image } }));
      setSession(previous => ({ ...previous, replacements: { ...previous.replacements, [part]: { file, name: file.name, fit: sameRatio(image.naturalWidth, image.naturalHeight, rect) ? 'contain' : '' } } }));
      setShowEdited(true);
    } catch (err) { setError(err.message || 'Không đọc được ảnh.'); }
    finally { if (alive.current) setBusy(false); }
  }
  function removeReplacement(part) {
    setImages(previous => { const parts = { ...previous.parts }; delete parts[part]; return { ...previous, parts }; });
    setSession(previous => { const next = { ...previous.replacements }; delete next[part]; return { ...previous, replacements: next }; });
  }
  function changeMode(next) {
    if (next === mode) return;
    if (Object.keys(replacements).length && !window.confirm('Đổi cách cắt sẽ bỏ các ảnh đã chọn để ghép. Tiếp tục?')) return;
    setImages(previous => ({ ...previous, parts: {} }));
    setSession(previous => ({ ...previous, mode: next, position: null, saved: null, replacements: {} }));
  }
  function commitPosition(value) {
    setDraftPos(null);
    if (positionLocked || !original) return;
    const next = splitPosition(mode, original.naturalWidth, original.naturalHeight, value);
    setSession(previous => previous.position === next ? previous : { ...previous, position: next, saved: null });
  }
  async function handleDrop(event, part) {
    event.preventDefault(); event.stopPropagation(); setDropTarget('');
    if (busy) return;
    let target = part;
    if (!target) {
      // Thả lên khung xem: chưa có ảnh gốc thì mở làm ảnh gốc; có rồi thì thay cho nửa nằm dưới con trỏ.
      if (!original) target = 'original';
      else {
        const p = point(event), x = (p.x - ox) / scale, y = (p.y - oy) / scale;
        target = SPLIT_PARTS[mode].find(name => { const r = rects[name]; return x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height; });
        if (!target) { setError('Thả ảnh lên đúng nửa cần thay, hoặc lên ô của nửa đó bên dưới.'); return; }
      }
    }
    try {
      const file = await droppedImageFile(event.dataTransfer);
      await (target === 'original' ? openOriginal(file) : setReplacement(target, file));
    } catch (err) { setError(err.message); }
  }
  const dragProps = target => ({
    onDragOver: event => { if (dragHasImage(event.dataTransfer)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropTarget(target); } },
    onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropTarget(''); },
    onDrop: event => handleDrop(event, target === 'stage' ? undefined : target),
  });
  async function splitAndSave() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const [first, second] = SPLIT_PARTS[mode];
      const form = new FormData();
      form.append('mode', mode); form.append('source', session.name || 'anh');
      form.append('width', String(original.naturalWidth)); form.append('height', String(original.naturalHeight)); form.append('position', String(position));
      form.append('first', await cropBlob(original, rects[first]), `${first}.png`);
      form.append('second', await cropBlob(original, rects[second]), `${second}.png`);
      const result = await postForm('/api/studio/split', form);
      if (!alive.current) return;
      setSession(previous => ({ ...previous, saved: { mode, position, files: result.parts.map(part => part.filename) } }));
      setNotice(`Đã lưu ${PART_LABELS[first].toLowerCase()} và ${PART_LABELS[second].toLowerCase()} vào Kho ảnh › Ảnh cắt.`);
    } catch (err) { if (alive.current) setError(err.message); }
    finally { if (alive.current) setBusy(false); }
  }
  async function mergeAndSave() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const list = Object.entries(replacements).map(([part, item]) => ({ image: images.parts[part], rect: rects[part], fit: item.fit }));
      const form = new FormData();
      form.append('source', session.name || 'anh');
      form.append('image', await composeBlob(original, list), 'ghep.png');
      const result = await postForm('/api/studio/merge', form);
      if (alive.current) setNotice(`Đã lưu ảnh ghép vào Kho ảnh: ${result.filename}`);
    } catch (err) { if (alive.current) setError(err.message); }
    finally { if (alive.current) setBusy(false); }
  }
  function upload(target) { uploadTarget.current = target; uploadInput.current.click(); }

  function point(event) { const rect = stage.current.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }
  function begin(event) {
    if (!original || busy || hidden || event.button > 0 || event.target.closest('button')) return;
    event.preventDefault(); stage.current.setPointerCapture(event.pointerId);
    const p = point(event); pointers.current.set(event.pointerId, p);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = { type: 'pinch', distance: Math.hypot(a.x - b.x, a.y - b.y), zoom: view.zoom, anchor: { x: ((a.x + b.x) / 2 - ox) / scale, y: ((a.y + b.y) / 2 - oy) / scale } };
    } else if (pointers.current.size === 1) {
      // Bấm gần đường cắt thì kéo đường cắt; chỗ khác thì kéo khung nhìn.
      const line = mode === 'lr' ? ox + position * scale : oy + position * scale;
      const near = Math.abs((mode === 'lr' ? p.x : p.y) - line) < 18;
      gesture.current = near && !positionLocked ? { type: 'split', start: p, position } : { type: 'pan', start: p, view };
    }
  }
  function move(event) {
    if (!pointers.current.has(event.pointerId)) return;
    const p = point(event); pointers.current.set(event.pointerId, p); const g = gesture.current;
    if (!g) return;
    if (g.type === 'pinch' && pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const zoom = clamp(g.zoom * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, g.distance), 1, 8), s = scale / view.zoom * zoom;
      setView({ zoom, x: (a.x + b.x) / 2 - g.anchor.x * s - (size.width - original.naturalWidth * s) / 2, y: (a.y + b.y) / 2 - g.anchor.y * s - (size.height - original.naturalHeight * s) / 2 });
    } else if (g.type === 'pan') setView({ ...g.view, x: g.view.x + p.x - g.start.x, y: g.view.y + p.y - g.start.y });
    else if (g.type === 'split') setDraftPos(g.position + ((mode === 'lr' ? p.x - g.start.x : p.y - g.start.y) / scale));
  }
  function end(event) {
    if (gesture.current?.type === 'split') commitPosition(draftPos ?? gesture.current.position);
    gesture.current = null; pointers.current.delete(event.pointerId);
    if (stage.current.hasPointerCapture(event.pointerId)) stage.current.releasePointerCapture(event.pointerId);
  }

  const parts = SPLIT_PARTS[mode];
  const ready2merge = Object.keys(replacements).length > 0 && Object.values(replacements).every(item => item.fit);
  return <section className="crop-studio" aria-label="Studio cắt ghép">
    <header><h2>Studio cắt ghép</h2><small>Thủ công · Không gọi AI</small></header>
    <input ref={uploadInput} type="file" accept="image/png,image/jpeg,image/webp,image/bmp" hidden onChange={e => {
      const file = e.target.files[0]; e.target.value = '';
      if (file) void (uploadTarget.current === 'original' ? openOriginal(file) : setReplacement(uploadTarget.current, file));
    }}/>
    <div className="crop-layout">
      <div className="crop-main">
      <div ref={stage} className={`crop-stage${dropTarget === 'stage' ? ' crop-drop' : ''}`} onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} {...dragProps('stage')}>
        <canvas ref={canvas} className={hidden ? 'crop-concealed' : ''} aria-label="Bản xem trước cắt ghép"/>
        {!original && <p>{ready ? 'Kéo thả ảnh vào đây, chọn từ kho hoặc tải ảnh lên để bắt đầu.' : 'Đang khôi phục phiên…'}</p>}
        {original && <ImageRevealButton src={privacySrc}/>}
        {rects && !hidden && parts.map(part => <div key={part} className="crop-part" style={{ left: ox + rects[part].x * scale, top: oy + rects[part].y * scale, width: rects[part].width * scale, height: rects[part].height * scale }}><span>{PART_LABELS[part]}{replacements[part] ? ' · đã thay' : ''}</span></div>)}
        {rects && !hidden && <div className={`crop-split-line ${mode}${positionLocked ? ' locked' : ''}`} style={mode === 'lr' ? { left: ox + position * scale, top: oy, height: original.naturalHeight * scale } : { top: oy + position * scale, left: ox, width: original.naturalWidth * scale }}><i/></div>}
      </div>
        {session && original && <>
        <div className="crop-toolbar">
          <button onClick={() => setView({ zoom: 1, x: 0, y: 0 })}>Vừa màn hình</button>
          <label>Zoom <input aria-label="Zoom khung nhìn" type="range" min="1" max="8" step="0.1" value={view.zoom} onChange={e => setView(previous => ({ ...previous, zoom: Number(e.target.value) }))}/></label>
          <small>{original.naturalWidth} × {original.naturalHeight} px · lăn chuột hoặc hai ngón để zoom, kéo để di chuyển, kéo đường cắt để chỉnh</small>
        </div>
        </>}
      </div>
      <aside className="crop-side" aria-label="Tuỳ chọn cắt ghép">
      {error && <p role="alert" className="crop-error">{error}</p>}
      {notice && <p role="status" className="crop-notice">{notice}</p>}
      <div className="crop-toolbar">
        <button disabled={!ready || busy} onClick={() => setPicking('original')}>Chọn ảnh gốc từ kho</button>
        <button disabled={!ready || busy} onClick={() => upload('original')}>Tải ảnh gốc lên</button>
        <button disabled={!session || busy} onClick={async () => {
          if (!window.confirm('Xoá phiên trên thiết bị này? Ảnh đã lưu trong Kho ảnh vẫn giữ nguyên.')) return;
          setBusy(true);
          try { await queue.current.catch(() => {}); await sessionStorage('delete'); setSession(null); setImages(null); setSaveStatus(''); setNotice('Đã xoá phiên trên thiết bị.'); }
          catch { setError('Không xoá được phiên.'); } finally { setBusy(false); }
        }}>Xoá phiên</button>
      </div>
        {session && original && <>
        <fieldset disabled={busy}><legend>1. Cắt đôi và lưu vào Kho ảnh</legend>
          <div className="crop-toolbar">
            <button aria-pressed={mode === 'tb'} onClick={() => changeMode('tb')}>Trên / Dưới</button>
            <button aria-pressed={mode === 'lr'} onClick={() => changeMode('lr')}>Trái / Phải</button>
            <button className="crop-primary" onClick={splitAndSave}>Cắt đôi & lưu 2 nửa</button>
          </div>
          <div className="crop-split-control">
            <label htmlFor="crop-split-range">Vị trí đường cắt ({mode === 'lr' ? 'tính từ trái' : 'tính từ trên'})</label>
            <input id="crop-split-range" type="range" min={MIN_PART} max={axisSize - MIN_PART} step="1" value={position} disabled={positionLocked}
              onChange={e => setDraftPos(Number(e.target.value))} onPointerUp={e => commitPosition(Number(e.currentTarget.value))} onKeyUp={e => commitPosition(Number(e.currentTarget.value))} onBlur={e => { if (draftPos !== null) commitPosition(Number(e.currentTarget.value)); }}/>
            <span><input key={position} type="number" aria-label="Vị trí cắt (px)" min={MIN_PART} max={axisSize - MIN_PART} defaultValue={position} disabled={positionLocked}
              onBlur={e => { if (Number.isFinite(e.target.valueAsNumber)) commitPosition(e.target.valueAsNumber); }} onKeyDown={e => { if (e.key === 'Enter' && Number.isFinite(e.currentTarget.valueAsNumber)) commitPosition(e.currentTarget.valueAsNumber); }}/> px · {Math.round(position / axisSize * 100)}%</span>
            <button disabled={positionLocked} onClick={() => commitPosition(Math.floor(axisSize / 2))}>Về giữa</button>
          </div>
          {positionLocked && <small>Đường cắt đang khoá vì đã chọn ảnh để ghép. Bỏ các ảnh đã chọn ở bước 2 để chỉnh lại.</small>}
          <small>{session.saved?.mode === mode && session.saved.position === position ? `Đã lưu: ${session.saved.files.join(', ')}` : 'Hai nửa sẽ nằm trong Kho ảnh › Ảnh cắt, có nhãn nửa trên/dưới (hoặc trái/phải).'}</small>
        </fieldset>
        <fieldset disabled={busy}><legend>2. Ghép ảnh đã sửa vào đúng vị trí</legend>
          {parts.map(part => {
            const item = replacements[part], image = images.parts[part];
            const mismatch = image && !sameRatio(image.naturalWidth, image.naturalHeight, rects[part]);
            return <div key={part} className={`crop-part-row${dropTarget === part ? ' crop-drop' : ''}`} {...dragProps(part)}>
              <strong>{PART_LABELS[part]}</strong>
              <span className="crop-part-file">{item ? `${item.name} (${image.naturalWidth}×${image.naturalHeight})` : `Giữ nguyên ảnh gốc (${rects[part].width}×${rects[part].height})`}</span>
              <div className="crop-toolbar">
                <button onClick={() => setPicking(part)}>Chọn ảnh đã sửa từ kho</button>
                <button onClick={() => upload(part)}>Tải lên</button>
                <small>hoặc kéo thả ảnh vào đây</small>
                {item && <button onClick={() => removeReplacement(part)}>Bỏ</button>}
              </div>
              {item && mismatch && <label className="crop-fit">Ảnh khác tỉ lệ nửa này, chọn cách căn (không kéo méo):
                <select value={item.fit} onChange={e => setSession(previous => ({ ...previous, replacements: { ...previous.replacements, [part]: { ...item, fit: e.target.value } } }))}>
                  <option value="" disabled>Chọn cách căn…</option>{FITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select></label>}
            </div>;
          })}
          <div className="crop-toolbar">
            {Object.keys(replacements).length > 0 && <button aria-pressed={!showEdited} onClick={() => setShowEdited(value => !value)}>{showEdited ? 'Xem ảnh gốc' : 'Xem bản ghép'}</button>}
            <button className="crop-primary" disabled={!ready2merge} onClick={mergeAndSave}>Lưu ảnh ghép vào Kho ảnh</button>
          </div>
        </fieldset>
        <small role="status">{busy ? 'Đang xử lý…' : saveStatus}</small>
        </>}
      </aside>
    </div>
    {picking && <GalleryPick title={picking === 'original' ? 'Chọn ảnh gốc' : `Chọn ảnh đã sửa cho ${PART_LABELS[picking].toLowerCase()}`} initialTab="images"
      onPick={file => picking === 'original' ? openOriginal(file) : setReplacement(picking, file)} onClose={() => setPicking(null)}/>}
  </section>;
}
