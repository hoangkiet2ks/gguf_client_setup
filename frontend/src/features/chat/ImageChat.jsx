import { defaultEditModel } from '../../shared/editModel';
import deletedGif from './deleted.gif';
import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useJobEvents, GenerationProgress } from '../../shared/jobs/JobEvents';
import { API_BASE, addQuery, mediaUrl } from '../../shared/network/api';
import { favoriteChange } from '../../shared/storage/indexData.mjs';
import { chatListQuery, fetchJson, galleryQuery, updateGallery } from '../../shared/network/queryClient';
import { replayForm, chatFavorites } from './resultActions.mjs';
import ModelSelector, { isQwen21 } from '../../shared/components/ModelSelector';
import ImagePreviewDialog from './components/ImagePreviewDialog';
import ChatImagesSidebar from './components/ChatImagesSidebar';
import CopyPromptButton from './components/CopyPromptButton';
import ResultMenu from './components/ResultMenu';
import { useHold } from '../../shared/components/ImageActions';
import { Capacitor } from '@capacitor/core';
import { hasFile, readDownload } from '../../shared/transfers/transfers.mjs';
import { downloadAndroid } from '../../shared/transfers/downloadAndroid';
import { pastedImages } from './clipboard';
import './ImageChat.css';
import './chat-theme.css';
import PrivateImage, { ImageRevealButton } from '../../shared/privacy/PrivateImage';
import GalleryPick from '../../shared/components/GalleryPick';
import QuickPresets from '../../shared/components/QuickPresets';
import { dragHasImage, droppedImageFile } from '../../shared/media/dropImage';

async function request(route, options) {
  const timeout = hasFile(options?.body) ? 180000 : 30000;
  const response = await fetch(`${API_BASE}/api/chats${route}`, { ...options, signal: AbortSignal.timeout(timeout) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Không kết nối được lịch sử chat.');
  return data;
}
const makeId = () => globalThis.crypto?.randomUUID?.() || `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const pending = turn => ['submitting', 'queued', 'processing'].includes(turn.status);
const media = (id, name) => mediaUrl(`${API_BASE}/api/chats/${id}/media/${encodeURIComponent(name)}`);
const CHAT_LIMIT_MB = 25;
const ALLOWED_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|bmp)$/i;

export default function ImageChat({ selection, onChatSelected, onEdit, onPool }) {
  const [menu, setMenu] = useState(null);
  const target = menu?.turn;
  const [undo, setUndo] = useState(null);
  const [feedback, setFeedback] = useState('');
  const presets = useRef(null);
  const hold = useHold();
  useEffect(() => {
    if (!feedback) return;
    const timeout = setTimeout(() => setFeedback(''), 2400);
    return () => clearTimeout(timeout);
  }, [feedback]);
  async function actionFile() {
    const response = await fetch(media(id, target.output), { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw Error('Không tải được ảnh.');
    const blob = await response.blob();
    return new File([blob], target.output, { type: blob.type });
  }
  async function downloadResult(name) {
    const url = addQuery(media(id, name), 'download=1');
    if (Capacitor.getPlatform() === 'android') {
      const folder = await downloadAndroid(url, name);
      setFeedback('Đã lưu vào ' + folder);
    } else {
      const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!response.ok) throw Error('Không tải được ảnh gốc.');
      const link = document.createElement('a');
      const objectUrl = URL.createObjectURL(await readDownload(response));
      link.href = objectUrl; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
    }
  }
  async function addToPool() {
    const form = new FormData();
    form.append('image', await actionFile());
    const response = await fetch(API_BASE + '/api/batch/items', { method:'POST', body:form });
    if (!response.ok) throw Error((await response.json()).error || 'Không thêm được ảnh.');
    setFeedback('Đã thêm vào Pool');
  }
  const queryClient = useQueryClient();
  const { connected: liveProgress } = useJobEvents();
  const [pickingGallery, setPickingGallery] = useState(false);
  const [id, setId] = useState(() => selection?.id || localStorage.getItem('image-chat:last-id') || '');
  const [chat, setChat] = useState(null);
  const [showLibrary, setShowLibrary] = useState(!id);
  const [gallery, setGallery] = useState(false);
  const [imagesSidebarOpen, setImagesSidebarOpen] = useState(false);
  const [savingHeart, setSavingHeart] = useState(false);
  const heartLock = useRef(false);
  const replayIds = useRef(new Map());
  const [prompt, setPrompt] = useState(() => sessionStorage.getItem('draft:' + id) || '');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [source, setSource] = useState('');
  const [denoise, setDenoise] = useState(0.75);
  const [model, setModel] = useState(defaultEditModel);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState('');
  const [draggingImage, setDraggingImage] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(64);
  const [scrollEdges, setScrollEdges] = useState({ atTop: true, atBottom: true });
  const chatSection = useRef(null);
  const inFlight = useRef(false);
  const requestId = useRef(null);
  const dragDepth = useRef(0);
  const uploadInput = useRef(null);
  const composerInput = useRef(null);
  const conversationEnd = useRef(null);
  const chatHeader = useRef(null);
  const functionsDialog = useRef(null);
  const currentId = useRef(id);
  currentId.current = id;
  const hasChat = Boolean(chat);
  useEffect(() => {
    const header = chatHeader.current;
    if (!header) return;
    const measure = () => setHeaderHeight(header.getBoundingClientRect().height);
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    measure();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (showLibrary || gallery || !hasChat) return;
    let following = true;
    let frame = 0;
    const section = chatSection.current;
    const schedule = () => {
      if (!following || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (following && section?.getClientRects().length) conversationEnd.current?.scrollIntoView({ block: 'end', behavior: 'instant' });
      });
    };
    const stopFollowing = () => { following = false; cancelAnimationFrame(frame); frame = 0; };
    const onKey = event => {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) stopFollowing();
    };
    const observer = new ResizeObserver(schedule);
    if (section) observer.observe(section);
    section?.addEventListener('load', schedule, true);
    window.addEventListener('wheel', stopFollowing, { passive: true });
    window.addEventListener('touchstart', stopFollowing, { passive: true });
    window.addEventListener('pointerdown', stopFollowing);
    window.addEventListener('keydown', onKey);
    schedule();
    return () => {
      stopFollowing();
      observer.disconnect();
      section?.removeEventListener('load', schedule, true);
      window.removeEventListener('wheel', stopFollowing);
      window.removeEventListener('touchstart', stopFollowing);
      window.removeEventListener('pointerdown', stopFollowing);
      window.removeEventListener('keydown', onKey);
    };
  }, [id, showLibrary, gallery, hasChat, selection]);
  useEffect(() => {
    if (showLibrary || gallery || !hasChat) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const start = chatSection.current;
      const end = conversationEnd.current;
      if (!start || !end) return;
      const atTop = start.getBoundingClientRect().top >= -4;
      const atBottom = end.getBoundingClientRect().bottom <= window.innerHeight + 4;
      setScrollEdges(previous => previous.atTop === atTop && previous.atBottom === atBottom
        ? previous : { atTop, atBottom });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const section = chatSection.current;
    const observer = new ResizeObserver(schedule);
    if (section) observer.observe(section);
    section?.addEventListener('load', schedule, true);
    window.addEventListener('scroll', schedule, { passive: true, capture: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      section?.removeEventListener('load', schedule, true);
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [id, showLibrary, gallery, hasChat, headerHeight]);
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    if (file.galleryName) { setPreview(mediaUrl(API_BASE + '/api/gallery/' + encodeURIComponent(file.galleryName) + '?thumbnail=1')); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    const input = composerInput.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [prompt, chat, showLibrary]);
  // Danh sách chat dùng chung cache với sidebar. Chat đang mở: hỏi nhanh (3 s) khi còn lượt đang chạy, chậm (20 s) khi rảnh;
  // TanStack Query tự dừng khi app ẩn và hỏi lại ngay khi quay lại.
  const listQuery = useQuery(chatListQuery);
  const list = listQuery.data || [];
  const chatQuery = useQuery({
    queryKey: ['chat', id],
    queryFn: () => request(`/${id}`),
    enabled: Boolean(id),
    refetchInterval: query => query.state.data?.turns?.some(pending) ? (liveProgress ? 30000 : 3000) : 20000,
  });
  useEffect(() => { if (chatQuery.data) setChat(chatQuery.data); }, [chatQuery.data]);
  useEffect(() => {
    const failure = chatQuery.error || listQuery.error;
    if (failure) setError(failure.message);
  }, [chatQuery.error, listQuery.error]);
  const select = record => {
    setImagesSidebarOpen(false);
    if (record.id === id && chat) { setShowLibrary(false); setGallery(false); return; }
    setId(record.id); localStorage.setItem('image-chat:last-id', record.id);
    setChat(null); setShowLibrary(false); setGallery(false); setSource(''); setFile(null); setPrompt(sessionStorage.getItem('draft:' + record.id) || ''); setError(''); requestId.current = null;
  };
  useEffect(() => {
    if (selection?.id) select(selection);
    if (selection?.galleryName) selectUploadFile({ name: selection.galleryName, galleryName: selection.galleryName });
  }, [selection]);
  useEffect(() => {
    if (id) onChatSelected?.(id);
  }, [id, onChatSelected]);
  useEffect(() => { setUndo(null); setMenu(null); setLightbox(''); replayIds.current.clear(); }, [id]);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(timer);
  }, [undo]);
  const latest = chat?.turns?.filter(turn => turn.output).at(-1)?.output;
  const hearts = useQuery({
    ...galleryQuery,
    enabled: Boolean(latest && !showLibrary),
    select: chatFavorites,
  });
  const heartLabel = turn => hearts.data?.[turn.id]?.liked ? 'Bỏ yêu thích' : 'Thêm vào yêu thích';
  // A completed turn may arrive while the shared gallery index is still fresh.
  const latestTurn = latest && chat.turns.find(turn => turn.output === latest)?.id;
  useEffect(() => {
    if (!latestTurn) return;
    const cached = queryClient.getQueryData(galleryQuery.queryKey);
    if (cached && !chatFavorites(cached)[latestTurn]) void queryClient.invalidateQueries({ queryKey: galleryQuery.queryKey });
  }, [latestTurn, queryClient]);
  async function toggleHeart(turn) {
    if (heartLock.current) return;
    heartLock.current = true;
    setSavingHeart(true);
    try {
      const entry = hearts.data?.[turn.id] || (await hearts.refetch({ throwOnError: true })).data?.[turn.id];
      if (!entry) throw Error('Ảnh này không còn trong kho ảnh.');
      const included = !entry.liked;
      await fetchJson(API_BASE + '/api/gallery/favorites', 'Không lưu được yêu thích.', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: entry.filename, included }),
      });
      await updateGallery(favoriteChange(entry.filename, included));
      if (currentId.current === id) setFeedback(included ? 'Đã thêm vào Yêu thích' : 'Đã bỏ yêu thích');
    } finally { heartLock.current = false; setSavingHeart(false); }
  }
  const base = source && chat?.turns.some(t => t.output === source || t.source === source) ? source : latest;
  const busy = sending || chat?.turns?.some(pending);
  function selectUploadFile(candidate) {
    if (!candidate) return;
    if (!ALLOWED_IMAGE_EXTENSIONS.test(candidate.name || '') || (candidate.type && !candidate.type.startsWith('image/'))) {
      setError('Chỉ nhận ảnh PNG, JPG/JPEG, WebP hoặc BMP.');
      return;
    }
    if (!candidate.galleryName && candidate.size >= CHAT_LIMIT_MB * 1024 * 1024) {
      setError(`Chọn ảnh dưới ${CHAT_LIMIT_MB} MB để gửi trong Chat.`);
      return;
    }
    if (candidate.galleryName !== selection?.galleryName || !candidate.galleryName) setUndo({file, source});
    setFile(candidate);
    setSource('');
    setGallery(false);
    setError('');
  }
  function hasDraggedFiles(event) {
    return dragHasImage(event.dataTransfer);
  }
  function handlePaste(event) {
    const images = pastedImages(event.clipboardData);
    // Leave normal text paste (including copied prompts) untouched.
    if (!images.length) return;
    event.preventDefault();
    if (busy) { setError('AI đang xử lý ảnh. Hãy dán ảnh mới sau khi lượt hiện tại hoàn tất.'); return; }
    if (images.length !== 1) { setError('Mỗi lần chỉ dán một ảnh.'); return; }
    selectUploadFile(images[0]);
  }
  function resetDragState() {
    dragDepth.current = 0;
    setDraggingImage(false);
  }
  function handleDragEnter(event) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    if (busy || !chat || showLibrary) return;
    dragDepth.current += 1;
    setDraggingImage(true);
  }
  function handleDragOver(event) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy || !chat || showLibrary ? 'none' : 'copy';
  }
  function handleDragLeave(event) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDraggingImage(false);
  }
  function handleDrop(event) {
    if (!hasDraggedFiles(event)) return;
    event.preventDefault();
    const droppedFiles = Array.from(event.dataTransfer.files || []);
    resetDragState();
    if (!chat || showLibrary) {
      setError('Mở hoặc tạo cuộc trò chuyện trước khi thêm ảnh.');
      return;
    }
    if (busy) {
      setError('AI đang xử lý ảnh. Hãy thả ảnh mới sau khi lượt hiện tại hoàn tất.');
      return;
    }
    if (droppedFiles.length > 1) {
      setError('Mỗi lần chỉ kéo thả một ảnh.');
      return;
    }
    if (droppedFiles.length === 1) { selectUploadFile(droppedFiles[0]); return; }
    // Ảnh kéo từ tab/cửa sổ khác (không cần lưu về máy trước).
    droppedImageFile(event.dataTransfer).then(selectUploadFile, err => setError(err.message));
  }
  async function submit(event, replay) {
    event?.preventDefault();
    if (busy || inFlight.current || (!replay && (!prompt.trim() || (!file && !base)))) return;
    inFlight.current = true; setSending(true); setError('');
    const targetId = id;
    try {
      let form;
      if (replay) {
        const nextId = replayIds.current.get(replay.id) || makeId();
        form = replayForm(replay, nextId);
        replayIds.current.set(replay.id, nextId);
      } else {
        requestId.current ||= makeId();
        form = new FormData();
        form.append('turnId', requestId.current);
        form.append('prompt', prompt.trim()); form.append('denoise', String(denoise));
        if (file?.galleryName) form.append('galleryName', file.galleryName);
        else if (file) form.append('image', file);
        else form.append('source', base);
        for (const [key, value] of Object.entries(model)) if (value) form.append(key, value);
      }
      const record = await request(`/${targetId}/turns`, { method: 'POST', body: form });
      if (!replay) sessionStorage.removeItem('draft:' + targetId);
      queryClient.setQueryData(['chat', targetId], record);
      void queryClient.invalidateQueries({ queryKey: chatListQuery.queryKey });
      if (currentId.current === targetId) {
        setChat(record);
        if (replay) {
          replayIds.current.delete(replay.id);
          requestAnimationFrame(scrollToBottom);
        } else {
          setUndo(null); setPrompt(''); setFile(null); setSource(''); requestId.current = null;
        }
      }
    } catch (err) {
      // The id remains stable: a second send acknowledges the original request.
      if (currentId.current === targetId) setError(`${err.message} Bạn có thể gửi lại để kiểm tra lượt vừa gửi.`);
    } finally { inFlight.current = false; setSending(false); }
  }
  function editFrom(name) { setUndo({ file, source }); setSource(name === latest ? '' : name); setFile(null); setGallery(false); document.querySelector('.chat-composer textarea')?.focus(); }
  function backToConversations() {
    setImagesSidebarOpen(false);
    setShowLibrary(true);
    setGallery(false);
    resetDragState();
    chatSection.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function scrollToBottom() {
    conversationEnd.current?.scrollIntoView({
      block: 'end',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  function scrollToTop() {
    chatSection.current?.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  }
  function useFunction(action) {
    functionsDialog.current?.close();
    action();
  }
  return <section
    ref={chatSection}
    className={`image-chat${draggingImage ? ' is-dragging-image' : ''}`}
    style={{ '--chat-header-offset': `${headerHeight + 12}px` }}
    onDragEnter={handleDragEnter}
    onDragOver={handleDragOver}
    onDragLeave={handleDragLeave}
    onDrop={handleDrop}
    onDragEnd={resetDragState}
  >
    {draggingImage && <div className="chat-drop-overlay" aria-hidden="true"><strong>Thả ảnh vào đây để chỉnh sửa</strong><span>PNG, JPG, WebP hoặc BMP · dưới {CHAT_LIMIT_MB} MB</span></div>}
    <div className="chat-header" ref={chatHeader}>
      {!showLibrary && <button type="button" onClick={backToConversations} aria-label="Quay về danh sách các đoạn chat">← Danh sách chat</button>}
      {showLibrary ? <div className="chat-heading"><strong>Danh sách chat</strong></div> : <button className="chat-images-trigger" type="button" disabled={!chat} aria-label="Mở sidebar ảnh đã tạo" title="Ảnh đã tạo trong đoạn chat" aria-haspopup="dialog" aria-expanded={imagesSidebarOpen} aria-controls="chat-images-sidebar" onClick={() => setImagesSidebarOpen(true)}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 3v18M5 16l3-4 5 6"/><circle cx="8" cy="8" r="1"/></svg></button>}
    </div>
    {error && <p className="chat-error" role="alert">{error}<button onClick={() => setError('')} type="button">Đóng</button></p>}
    {showLibrary && <div className="chat-library">
      <p>Lưu trên máy AI · Mở lại cuộc trò chuyện để xem ảnh</p>
      {!list.length && <p>Chưa có cuộc trò chuyện. Tạo cuộc trò chuyện mới trong sidebar.</p>}
      {list.map(item => <button type="button" key={item.id} onClick={() => select(item)} className={id === item.id ? 'selected' : ''}>
        <strong>{item.title}</strong><small>{item.count} lượt · {item.busy ? 'Đang tạo ảnh' : new Date(item.updatedAt).toLocaleString('vi-VN')}</small>
      </button>)}
    </div>}
    {!showLibrary && chat && <>
      {!gallery && <div className="chat-scroll-top-bar"><button className="chat-scroll-arrow" style={{ visibility: scrollEdges.atTop ? 'hidden' : 'visible' }} type="button" onClick={scrollToTop} aria-label="Cuộn lên đầu cuộc trò chuyện" title="Lên đầu cuộc trò chuyện"><span aria-hidden="true">↑</span></button></div>}
      {gallery && <div className="chat-title"><button type="button" onClick={() => setGallery(false)}>Về hội thoại</button></div>}
      {gallery ? <div className="chat-gallery">
        {chat.turns.flatMap(turn => [turn.source, turn.output].filter(Boolean)).filter((name, index, all) => all.indexOf(name) === index).map(name => <div key={name}>
          <div className="privacy-image-frame"><button type="button" className="chat-photo" onClick={() => setLightbox(media(id, name))}><PrivateImage loading="lazy" src={addQuery(media(id, name), "size=320")} alt="Ảnh trong cuộc trò chuyện" /></button><ImageRevealButton src={media(id, name)} /></div>
          <button type="button" onClick={() => editFrom(name)}>Chỉnh từ ảnh này</button>
        </div>)}
        {!chat.turns.length && <p>Ảnh đầu vào và kết quả sẽ xuất hiện ở đây.</p>}
      </div> : <div className="chat-messages">
        {!chat.turns.length && <div className="chat-empty">
          <h3>Bạn muốn chỉnh ảnh thế nào?</h3>
          <p>Kéo thả ảnh vào đây hoặc thêm ảnh trong Chức năng.</p>
        </div>}
        {chat.turns.map(turn => <article key={turn.id} className="chat-turn">
          <div className="chat-user">{turn.sourceDeleted ? <small>Ảnh nguồn đã bị xoá</small> : <div className="privacy-image-frame"><button type="button" className="chat-photo" onClick={() => setLightbox(media(id, turn.source))}><PrivateImage loading="lazy" src={addQuery(media(id, turn.source), "size=320")} alt="Ảnh dùng cho yêu cầu này" /></button><ImageRevealButton src={media(id, turn.source)} /></div>}<div className="chat-prompt-text" data-text={turn.prompt}><textarea readOnly rows={1} aria-label="Prompt đã gửi" value={turn.prompt} /></div><CopyPromptButton text={turn.prompt} /></div>
          <div className="chat-assistant">
            {pending(turn) && <GenerationProgress promptId={turn.promptId} />}
            {turn.outputDeleted ? <div className="chat-removed"><img src={deletedGif} alt="" width="64" height="77" loading="lazy"/><span>ảnh đã bị xoá khỏi hệ thống</span></div> : turn.output ? <><div className="privacy-image-frame"><button type="button" className="chat-photo" {...hold(() => setMenu({ turn, anchor: document.getElementById('more-' + turn.id) }))} onClick={() => setLightbox(media(id, turn.output))}><PrivateImage loading="lazy" src={addQuery(media(id, turn.output), "size=960")} alt="Kết quả chỉnh ảnh" /></button><ImageRevealButton src={media(id, turn.output)} /></div>
              <div className="chat-image-actions">
                <button type="button" id={'more-' + turn.id} aria-label="Thao tác ảnh" aria-haspopup="dialog" aria-expanded={target?.id === turn.id} onClick={event => setMenu({ turn, anchor: event.currentTarget })}>⋯</button>
                <button type="button" title={heartLabel(turn)} aria-label={heartLabel(turn)} aria-pressed={!!hearts.data?.[turn.id]?.liked}
                  disabled={savingHeart || hearts.isLoading} onClick={() => toggleHeart(turn).catch(err => setFeedback(err.message))}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d="M12 21 3.7 12.7A5.7 5.7 0 0 1 12 4.9a5.7 5.7 0 0 1 8.3 7.8Z"/></svg>
                </button>
                <button type="button" title="Chỉnh lại từ ảnh đầu vào với cùng prompt và thiết lập" aria-label="Chỉnh lại" disabled={busy || !turn.source} onClick={() => submit(null, turn)}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 4v6h6M3.5 10a8.5 8.5 0 1 1 .8 6"/></svg>
                </button>
                <button type="button" onClick={() => editFrom(turn.output)} aria-label="Chỉnh tiếp ảnh này" title="Chỉnh tiếp ảnh này"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z"/></svg></button>
                <a onClick={event => {
                  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
                  event.preventDefault();
                  downloadResult(turn.output).catch(err => setError(err.message));
                }} href={addQuery(media(id, turn.output), 'download=1')} download aria-label="Tải ảnh" title="Tải ảnh"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M5 17v4h14v-4"/></svg></a>
              </div></>
              : <p role="status">{turn.status === 'failed' ? turn.error : turn.status === 'processing' ? 'AI đang chỉnh ảnh… Bạn có thể rời màn hình và quay lại.' : 'Đã nhận yêu cầu, đang chờ xử lý…'}</p>}
          </div>
        </article>)}
      </div>}
      {menu && <ResultMenu anchor={menu.anchor} close={() => setMenu(null)}
        addToPool={addToPool} edit={async tool => onEdit(await actionFile(), tool)} />}
      <dialog className="action-sheet" aria-label="Preset" ref={presets}>
        <div><header>Preset<button type="button" aria-label="Đóng" onClick={() => presets.current.close()}>×</button></header>
          <QuickPresets expanded maxLength={4000} value={{ prompt, denoise, unetName: model.unet }} apply={p => {
                presets.current.close(); setPrompt(p.prompt); sessionStorage.setItem('draft:' + id, p.prompt);
                setDenoise(p.denoise); setModel({ ...model, unet: p.unetName || '' });
              }}/>
        </div>
      </dialog>
      <form className="chat-composer" onSubmit={submit} onPaste={handlePaste}>
        {!gallery && <button className="chat-scroll-arrow chat-scroll-bottom" style={{ visibility: scrollEdges.atBottom ? 'hidden' : 'visible' }} type="button" onClick={scrollToBottom} aria-label="Cuộn xuống cuối cuộc trò chuyện" title="Xuống cuối cuộc trò chuyện"><span aria-hidden="true">↓</span></button>}
        {feedback && <span className="chat-feedback" role="status">{feedback} {feedback.includes('Pool') && <button type="button" onClick={onPool}>Mở Pool →</button>}</span>}
        {undo && <button className="source-undo" type="button" onClick={() => { setFile(undo.file); setSource(undo.source); setUndo(null); }}>Hoàn tác chọn ảnh</button>}
        {(file || source) && <div className="chat-source">
          {(preview || base) && <button type="button" className="chat-source-zoom" title="Bấm để xem rõ ảnh đã chọn" aria-label="Xem rõ ảnh đã chọn" onClick={() => setLightbox(file?.galleryName ? mediaUrl(API_BASE + '/api/gallery/' + encodeURIComponent(file.galleryName)) : preview || media(id, base))}><PrivateImage src={preview || addQuery(media(id, base), "size=320")} alt="Ảnh sẽ chỉnh tiếp" /></button>}
          <span>{file ? file.name : 'Ảnh bạn đã chọn'}</span>
          {(file || source) && <button type="button" onClick={() => { setUndo({file,source}); setFile(null); setSource(''); }}>Bỏ chọn</button>}
        </div>}
        <textarea ref={composerInput} id="chat-prompt" aria-label="Yêu cầu chỉnh ảnh" placeholder="Mô tả điều bạn muốn chỉnh…" value={prompt} maxLength={4000} onChange={event => { setPrompt(event.target.value); sessionStorage.setItem('draft:' + id, event.target.value); }} rows={2} disabled={sending}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              if (!busy && prompt.trim() && (file || base)) event.currentTarget.form.requestSubmit();
            }
          }} />
        <div className="chat-send-row">
          <button className="chat-functions-trigger" type="button" aria-haspopup="dialog" onClick={() => functionsDialog.current?.showModal()}><span aria-hidden="true">＋</span> Chức năng</button>
          {isQwen21(model.unet) && <small>2.1</small>}<button type="button" className="preset-trigger" onClick={() => presets.current.showModal()}>☆ Preset</button>
          <button className="chat-send" type="submit" aria-label={busy ? 'Đang xử lý ảnh' : 'Gửi yêu cầu'} title={busy ? 'Đang xử lý ảnh' : 'Gửi yêu cầu'} disabled={busy || !prompt.trim() || (!file && !base)}>{busy ? <span className="chat-send-spinner" aria-hidden="true" /> : <span aria-hidden="true">↑</span>}</button>
        </div>
      </form>
      <div ref={conversationEnd} className="chat-end-anchor" aria-hidden="true" />
      {pickingGallery && <GalleryPick title="Chọn ảnh để chỉnh trong chat" onPickName={name => selectUploadFile({ name, galleryName: name })} onClose={() => setPickingGallery(false)} />}
      <input className="chat-file-input" ref={uploadInput} type="file" accept="image/png,image/jpeg,image/webp,image/bmp" disabled={busy} onChange={event => { selectUploadFile(event.target.files?.[0]); event.target.value = ''; }} />
      <dialog className="chat-functions-dialog" ref={functionsDialog} aria-labelledby="chat-functions-title" onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
        <div className="chat-functions-content">
          <header><h3 id="chat-functions-title">Chức năng</h3><button type="button" aria-label="Đóng chức năng" onClick={() => functionsDialog.current?.close()}>✕</button></header>
          <div className="chat-function-actions">
            <button type="button" disabled={busy} onClick={() => useFunction(() => uploadInput.current?.click())}><span aria-hidden="true">＋</span><span>Thêm ảnh<small>PNG, JPG, WebP, BMP · dưới {CHAT_LIMIT_MB} MB</small></span></button>
            <button type="button" disabled={busy} onClick={() => useFunction(() => setPickingGallery(true))}><span aria-hidden="true">▤</span><span>Chọn từ Kho ảnh<small>Ảnh AI hoặc ảnh cắt từ Studio</small></span></button>
            <button type="button" onClick={() => useFunction(() => setGallery(value => !value))}><span aria-hidden="true">▧</span><span>{gallery ? 'Về hội thoại' : 'Kho ảnh cuộc trò chuyện'}<small>Chọn ảnh cũ để chỉnh tiếp</small></span></button>
          </div>
          <div className="chat-settings">
            <h4>Thiết lập tạo ảnh</h4>
            <fieldset disabled={busy}>
              {!isQwen21(model.unet) && <><label htmlFor="chat-strength">Cường độ chỉnh sửa <output>{Math.round(denoise * 100)}%</output></label>
              <input id="chat-strength" type="range" min="0.1" max="1" step="0.01" value={denoise} onChange={event => setDenoise(Number(event.target.value))} />
              <div className="chat-strength-scale"><span>Thay đổi nhẹ</span><span>Thay đổi nhiều</span></div>
              </>}<span className="chat-model-label">Model tạo ảnh</span>
              <ModelSelector value={model} onChange={setModel} />

            </fieldset>
            {busy && <p>Thiết lập có thể đổi sau khi lượt hiện tại hoàn tất.</p>}
          </div>
          <button className="chat-functions-done" type="button" onClick={() => functionsDialog.current?.close()}>Xong</button>
        </div>
      </dialog>
    </>}
    {imagesSidebarOpen && !showLibrary && chat && <ChatImagesSidebar
      images={[...new Set(chat.turns.map(turn => turn.output).filter(Boolean))].reverse()}
      imageUrl={name => media(id, name)}
      onPreview={name => setLightbox(media(id, name))}
      onEdit={editFrom}
      onClose={() => setImagesSidebarOpen(false)}
    />}
    {lightbox && <ImagePreviewDialog step={direction => {
      const urls = chat?.turns?.filter(t => t.output).map(t => media(id,t.output)) || [];
      const index = urls.indexOf(lightbox);
      if (index >= 0 && urls[index + direction]) setLightbox(urls[index + direction]);
    }} key={lightbox} src={lightbox} onClose={() => setLightbox('')} />}
  </section>;
}
