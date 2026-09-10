import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../api';
import ModelSelector from './ModelSelector';
import './ImageChat.css';

async function request(route, options) {
  const response = await fetch(`${API_BASE}/api/chats${route}`, { ...options, signal: AbortSignal.timeout(30000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Không kết nối được lịch sử chat.');
  return data;
}
const makeId = () => globalThis.crypto?.randomUUID?.() || `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const pending = turn => ['submitting', 'queued', 'processing'].includes(turn.status);
const media = (id, name) => `${API_BASE}/api/chats/${id}/media/${encodeURIComponent(name)}`;

export default function ImageChat() {
  const [list, setList] = useState([]);
  const [id, setId] = useState(() => localStorage.getItem('image-chat:last-id') || '');
  const [chat, setChat] = useState(null);
  const [showLibrary, setShowLibrary] = useState(!id);
  const [gallery, setGallery] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [source, setSource] = useState('');
  const [denoise, setDenoise] = useState(0.75);
  const [model, setModel] = useState({ unet: '', clip: '', vae: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState('');
  const inFlight = useRef(false);
  const requestId = useRef(null);
  const currentId = useRef(id);
  currentId.current = id;
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    let disposed = false;
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      try {
        const [items, record] = await Promise.all([request(''), id ? request(`/${id}`) : null]);
        if (!disposed) { setList(items); setChat(record); }
      } catch (err) { if (!disposed) setError(err.message); }
      finally { refreshing = false; }
    }
    void refresh();
    const timer = setInterval(refresh, 4000);
    const resume = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', refresh);
    return () => { disposed = true; clearInterval(timer); document.removeEventListener('visibilitychange', resume); window.removeEventListener('focus', refresh); };
  }, [id]);
  const select = record => {
    setId(record.id); localStorage.setItem('image-chat:last-id', record.id);
    setChat(null); setShowLibrary(false); setGallery(false); setSource(''); setFile(null); setPrompt(''); setError(''); requestId.current = null;
  };
  async function create() {
    if (inFlight.current) return;
    inFlight.current = true; setSending(true);
    try { select(await request('', { method: 'POST' })); }
    catch (err) { setError(err.message); }
    finally { inFlight.current = false; setSending(false); }
  }
  const latest = chat?.turns?.filter(turn => turn.output).at(-1)?.output;
  const base = source || latest;
  const busy = sending || chat?.turns?.some(pending);
  async function submit(event) {
    event.preventDefault();
    if (busy || inFlight.current || !prompt.trim() || (!file && !base)) return;
    inFlight.current = true; setSending(true); setError('');
    const targetId = id;
    requestId.current ||= makeId();
    const form = new FormData();
    form.append('turnId', requestId.current);
    form.append('prompt', prompt.trim()); form.append('denoise', String(denoise));
    if (file) form.append('image', file);
    else form.append('source', base);
    for (const [key, value] of Object.entries(model)) if (value) form.append(key, value);
    try {
      const record = await request(`/${targetId}/turns`, { method: 'POST', body: form });
      if (currentId.current === targetId) { setChat(record); setPrompt(''); setFile(null); setSource(''); }
      requestId.current = null;
    } catch (err) {
      // The id remains stable: a second send acknowledges the original request.
      if (currentId.current === targetId) setError(`${err.message} Bạn có thể gửi lại để kiểm tra lượt vừa gửi.`);
    } finally { inFlight.current = false; setSending(false); }
  }
  function editFrom(name) { setSource(name); setFile(null); setGallery(false); document.querySelector('.chat-composer textarea')?.focus(); }
  return <section className="image-chat">
    <div className="chat-header">
      <button type="button" onClick={() => setShowLibrary(value => !value)} aria-expanded={showLibrary}>Lịch sử</button>
      <strong>Chat chỉnh ảnh</strong>
      <button type="button" onClick={create} disabled={sending}>＋ Mới</button>
    </div>
    {error && <p className="chat-error" role="alert">{error}<button onClick={() => setError('')} type="button">Đóng</button></p>}
    {showLibrary && <div className="chat-library">
      <p>Lưu trên máy AI · Mở lại cuộc trò chuyện để xem ảnh</p>
      {!list.length && <p>Chưa có cuộc trò chuyện. Bấm “＋ Mới” để bắt đầu.</p>}
      {list.map(item => <button type="button" key={item.id} onClick={() => select(item)} className={id === item.id ? 'selected' : ''}>
        <strong>{item.title}</strong><small>{item.count} lượt · {item.busy ? 'Đang tạo ảnh' : new Date(item.updatedAt).toLocaleString('vi-VN')}</small>
      </button>)}
    </div>}
    {!showLibrary && chat && <>
      <div className="chat-title"><h2>{chat.title}</h2><button type="button" onClick={() => setGallery(value => !value)}>{gallery ? 'Tin nhắn' : 'Kho ảnh'}</button></div>
      <p className="chat-note">Ảnh kết quả gần nhất được dùng để chỉnh tiếp. Bạn cũng có thể chọn ảnh cũ hoặc tải ảnh mới.</p>
      {gallery ? <div className="chat-gallery">
        {chat.turns.flatMap(turn => [turn.source, turn.output].filter(Boolean)).filter((name, index, all) => all.indexOf(name) === index).map(name => <div key={name}>
          <button type="button" className="chat-photo" onClick={() => setLightbox(media(id, name))}><img loading="lazy" src={media(id, name)} alt="Ảnh trong cuộc trò chuyện" /></button>
          <button type="button" onClick={() => editFrom(name)}>Chỉnh từ ảnh này</button>
        </div>)}
        {!chat.turns.length && <p>Ảnh đầu vào và kết quả sẽ xuất hiện ở đây.</p>}
      </div> : <div className="chat-messages">
        {!chat.turns.length && <div className="chat-empty"><h3>Bắt đầu với một bức ảnh</h3><p>Thêm ảnh, mô tả điều muốn thay đổi. Sau khi nhận kết quả, tiếp tục nhập yêu cầu để chỉnh ảnh đó.</p></div>}
        {chat.turns.map(turn => <article key={turn.id} className="chat-turn">
          <div className="chat-user"><button type="button" className="chat-photo" onClick={() => setLightbox(media(id, turn.source))}><img loading="lazy" src={media(id, turn.source)} alt="Ảnh dùng cho yêu cầu này" /></button><p>{turn.prompt}</p></div>
          <div className="chat-assistant">
            {turn.output ? <><button type="button" className="chat-photo" onClick={() => setLightbox(media(id, turn.output))}><img loading="lazy" src={media(id, turn.output)} alt="Kết quả chỉnh ảnh" /></button>
              <div className="chat-image-actions"><button type="button" onClick={() => editFrom(turn.output)}>Chỉnh tiếp ảnh này</button><a href={`${media(id, turn.output)}?download=1`} download>Tải ảnh</a></div></>
              : <p role="status">{turn.status === 'failed' ? turn.error : turn.status === 'processing' ? 'AI đang chỉnh ảnh… Bạn có thể rời màn hình và quay lại.' : 'Đã nhận yêu cầu, đang chờ xử lý…'}</p>}
          </div>
        </article>)}
      </div>}
      <form className="chat-composer" onSubmit={submit}>
        <div className="chat-source">
          {(preview || base) && <img src={preview || media(id, base)} alt="Ảnh sẽ chỉnh tiếp" />}
          <span>{file ? file.name : source ? 'Ảnh bạn đã chọn' : latest ? 'Tiếp tục từ kết quả gần nhất' : 'Chọn ảnh để bắt đầu'}</span>
          {(file || source) && <button type="button" onClick={() => { setFile(null); setSource(''); }}>Bỏ chọn</button>}
        </div>
        <textarea aria-label="Yêu cầu chỉnh ảnh" placeholder="Bạn muốn chỉnh gì ở ảnh này?" value={prompt} maxLength={4000} onChange={event => setPrompt(event.target.value)} rows={3} disabled={sending} />
        <details><summary>Tùy chọn tạo ảnh</summary>
          <label>Cường độ thay đổi: {denoise}<input type="range" min="0.1" max="1" step="0.01" value={denoise} onChange={event => setDenoise(Number(event.target.value))} /></label>
          <ModelSelector value={model} onChange={setModel} />
        </details>
        <div className="chat-send-row"><label className="chat-attach">＋ Thêm ảnh<input type="file" accept="image/png,image/jpeg,image/webp,image/bmp" disabled={sending} onChange={event => { setFile(event.target.files?.[0] || null); event.target.value = ''; }} /></label>
          <button className="chat-send" type="submit" disabled={busy || !prompt.trim() || (!file && !base)}>{busy ? 'Đang xử lý…' : 'Gửi yêu cầu ↑'}</button></div>
      </form>
    </>}
    {lightbox && <div className="chat-lightbox" role="dialog" aria-modal="true" aria-label="Xem ảnh"><button type="button" onClick={() => setLightbox('')}>Đóng ảnh</button><img src={lightbox} alt="Ảnh phóng lớn" /></div>}
  </section>;
}
