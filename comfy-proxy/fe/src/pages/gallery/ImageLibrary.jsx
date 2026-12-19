import { useEffectEvent, useMemo, useEffect, useRef, useState } from 'react';
import { API_BASE, mediaUrl } from '../../shared/api';
import { favoriteChange, removeImage } from '../../shared/indexData.mjs';
import { queryClient, fetchJson, galleryQuery, updateGallery } from '../../shared/queryClient';
import { useQuery } from '@tanstack/react-query';
import { Capacitor } from '@capacitor/core';
import { readDownload } from '../../shared/transfers.mjs';
import { downloadAndroid } from '../../shared/downloadAndroid';
import './ImageLibrary.css';
import AlbumImagePicker from './AlbumImagePicker';
import './LibraryCollections.css';
import PrivateImage, { ImageRevealButton } from '../../shared/privacy/PrivateImage';
import LibraryGrid from './LibraryGrid';
import GalleryThumbnail from '../../shared/GalleryThumbnail';
import { forgetThumbnail } from '../../shared/thumbnailCache.mjs';
import ImageActions, { useHold } from '../../shared/components/ImageActions';
import ZoomImage from '../../shared/components/ZoomImage';
import { galleryFile } from '../../shared/galleryFile';

const downloadKey = `image-library:downloads:v1:${API_BASE || 'browser-proxy'}`;
function readDownloads() {
  try { const value = JSON.parse(localStorage.getItem(downloadKey) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
const PART_LABELS = { top: 'Nửa trên', bottom: 'Nửa dưới', left: 'Nửa trái', right: 'Nửa phải' };
const imageKey = image => `${image.filename}:${image.bytes}:${image.modifiedAt}`;
function recordDownload(image) {
  const next = { ...readDownloads(), [imageKey(image)]: Date.now() };
  localStorage.setItem(downloadKey, JSON.stringify(next));
  return next;
}

function useLibraryFilter({ albums, favorites, images, crops, chatgpt }, requestedAlbum, view, query, downloadFilter, downloaded) {
  const currentAlbum = albums.find(album => album.id === requestedAlbum);
  const albumId = currentAlbum || requestedAlbum === 'unfiled' ? requestedAlbum : '';
  const likedFiles = useMemo(() => new Set(favorites), [favorites]);
  const filed = useMemo(() => new Set(albums.flatMap(album => album.images)), [albums]);
  const source = view === 'crops' ? crops : view === 'chatgpt' ? chatgpt : images;
  const filtered = useMemo(() => {
    const search = query.toLowerCase();
    const members = currentAlbum && new Set(currentAlbum.images);
    return source.filter(image => {
      if (search && !image.filename.toLowerCase().includes(search) && !image.meta?.unet?.toLowerCase().includes(search)) return false;
      if (view === 'favorites' && !likedFiles.has(image.filename)) return false;
      if (view === 'albums' && (albumId === 'unfiled' ? filed.has(image.filename) : members && !members.has(image.filename))) return false;
      return downloadFilter === 'all' || Boolean(downloaded[imageKey(image)]) === (downloadFilter === 'downloaded');
    });
  }, [source, query, view, likedFiles, currentAlbum, albumId, filed, downloadFilter, downloaded]);
  return { likedFiles, filed, filtered, albumId, currentAlbum };
}

function DownloadIcon() {
  return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5" /></svg>;
}

export default function ImageLibrary({ onClose, onDeleted, onEdit, onChat, onPool, embedded = false, navigationOpen = false }) {
  const gallery = useQuery(galleryQuery);
  const { images = [], crops = [], chatgpt = [], albums = [], favorites = [] } = gallery.data || {};
  const loading = gallery.isPending;
  const refresh = () => gallery.refetch();
  const setAlbums = update => updateGallery(old => old && ({ ...old, albums: update(old.albums) }));
  const [view, setView] = useState('all');
  const inTrash = view === 'trash';
  const [restoring, setRestoring] = useState('');
  const [undoId, setUndoId] = useState('');
  const trash = useQuery({
    queryKey: ['trash'], enabled: inTrash, gcTime: 0, refetchInterval: 60000,
    queryFn: ({ signal }) => fetchJson(API_BASE + '/api/trash', 'Không tải được thùng rác.', { signal }),
  });
  function syncChat() {
    void queryClient.invalidateQueries({ queryKey: ['chat'] });
  }
  async function restore(id) {
    if (restoring) return;
    setRestoring(id); setError('');
    try {
      await fetchJson(API_BASE + '/api/trash/' + encodeURIComponent(id) + '/restore', 'Không khôi phục được ảnh.', { method: 'POST' });
      syncChat();
      setUndoId(''); setNotice('Đã khôi phục ảnh.');
      await refresh();
    } catch (err) { setError(err.message); }
    finally { setRestoring(''); void queryClient.invalidateQueries({ queryKey: ['trash'] }); }
  }
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const favoriteRequest = useRef(false);
  const [error, setError] = useState('');
  const [selected, selectImage] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [notice, setNotice] = useState('');
  const [marked, setMarked] = useState(null);
  const [adding, setAdding] = useState(false);
  async function enqueue(filenames) {
    setAdding(true); setError(''); setNotice('');
    try {
      let count = 0;
      for (let i = 0; i < filenames.length; i += 100) {
        const response = await fetch(API_BASE + '/api/batch/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filenames: filenames.slice(i, i + 100) }) });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Không thêm được ảnh.');
        count += data.count;
        if (filenames.length > 100) setMarked(filenames.slice(i + 100));
        setNotice('Đã thêm ' + count + ' ảnh vào hàng chờ chỉnh sửa liên tiếp.');
      }
      setMarked(null);
    } catch (err) { setError(err.message); }
    finally { setAdding(false); }
  }
  const [query, setQuery] = useState('');
  const [requestedAlbum, selectAlbum] = useState('');
  const [albumName, setAlbumName] = useState('');
  const [creatingAlbum, setCreatingAlbum] = useState(false);
  const [albumBusy, setAlbumBusy] = useState(false);
  const [addingAlbum, setAddingAlbum] = useState(null);
  const [downloaded, setDownloaded] = useState(readDownloads);
  const [downloadFilter, setDownloadFilter] = useState('all');
  const [moreOpen, setMoreOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const hold = useHold();
  const target = moreOpen || null;
  function setSelected(image) {
    setMoreOpen(false);
    selectImage(image);
  }
  const url = (image, thumb = false) => mediaUrl(`${API_BASE}/api/gallery/${encodeURIComponent(image.filename)}${thumb ? '?thumbnail=1' : ''}`);
  useEffect(() => {
    if (embedded) return;
    const old = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = old; };
  }, [embedded]);
  useEffect(() => {
    const sync = event => { if (event.key === downloadKey || event.key === null) setDownloaded(readDownloads()); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, []);
  async function changeAlbum(route, method, body) {
    if (albumBusy) return;
    setAlbumBusy(true); setError('');
    try {
      const response = await fetch(`${API_BASE}/api/gallery/albums${route}`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Không cập nhật được album.');
      if (method === 'DELETE') {
        await setAlbums(previous => previous.filter(album => album.id !== data.deleted));
        setAlbumId('');
      } else {
        await setAlbums(previous => [...previous.filter(album => album.id !== data.id), data]);
        if (method === 'POST') { setAlbumName(''); setAlbumId(data.id); setCreatingAlbum(false); }
      }
    } catch (err) { setError(err.message); }
    finally { setAlbumBusy(false); }
  }
  function downloadButton(image) {
    return <button className="library-download-icon" type="button" onClick={() => download(image)} disabled={!!downloading}
      title={downloaded[imageKey(image)] ? 'Tải lại ảnh gốc' : 'Tải ảnh gốc'} aria-label={`Tải ảnh ${image.filename}`}>
      {downloading === image.filename ? <span className="library-download-spinner" aria-hidden="true" /> : <DownloadIcon />}
    </button>;
  }
  async function toggleFavorite(image) {
    if (favoriteRequest.current) return;
    favoriteRequest.current = true; setFavoriteBusy(true); setError('');
    const included = !likedFiles.has(image.filename);
    try {
      const response = await fetch(`${API_BASE}/api/gallery/favorites`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: image.filename, included }), signal: AbortSignal.timeout(15000),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Không lưu được yêu thích.');
      await updateGallery(favoriteChange(image.filename, included));
    } catch (err) { setError(err.message); }
    finally { favoriteRequest.current = false; setFavoriteBusy(false); }
  }
  function favoriteButton(image) {
    const liked = likedFiles.has(image.filename);
    return <button className="library-favorite-icon" type="button" disabled={favoriteBusy || loading} aria-pressed={liked} title={liked ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'} aria-label={liked ? 'Bỏ yêu thích' : 'Thêm vào yêu thích'} onClick={() => toggleFavorite(image)}>
      <svg viewBox="0 0 24 24" fill={liked ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg>
    </button>;
  }
  function setAlbumId(id) {
    setMarked(null);
    selectAlbum(id);
  }
  function chooseView(next) {
    setUndoId(''); setNotice(''); setError('');
    setView(next); setAlbumId(''); setQuery(''); setCreatingAlbum(false);
  }
  async function editImage(image) {
    if (editing || !onEdit) return;
    setEditing(true); setError('');
    try { onEdit(await galleryFile(image.filename)); }
    catch (err) { setError(err.message || 'Không mở được ảnh để chỉnh sửa.'); setEditing(false); }
  }
  async function remove(selected) {
    if (!selected || deleting) return;
    if (!window.confirm('Chuyển ảnh vào Thùng rác? Bạn có thể khôi phục trong 14 ngày.')) return;
    setDeleting(true); setError('');
    const name = selected.filename;
    try {
      const response = await fetch(`${API_BASE}/api/gallery/${encodeURIComponent(name)}`, { method: 'DELETE' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Không xóa được ảnh.');
      syncChat();
      setUndoId(data.id); setNotice('Đã chuyển vào Thùng rác.');
      forgetThumbnail(url(selected, true), String(selected.modifiedAt) + ':' + selected.bytes);
      await updateGallery(removeImage(name));
      setMoreOpen(false); onDeleted(name); setSelected(null);
    } catch (err) { setError(err.message); }
    finally { setDeleting(false); }
  }
  async function download(image) {
    if (downloading) return;
    setDownloading(image.filename); setError(''); setNotice('');
    try {
      if (Capacitor.getPlatform() === 'android') {
        const folder = await downloadAndroid(url(image), image.filename, image.bytes);
        setNotice(`Đã lưu vào ${folder}/${image.filename}`);
      } else {
        const response = await fetch(url(image), { signal: AbortSignal.timeout(60000) });
        if (!response.ok) throw new Error('Không tải được ảnh gốc. Vui lòng thử lại.');
        const blob = await readDownload(response);
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl; link.download = image.filename;
        document.body.appendChild(link); link.click(); link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
        setNotice('Đã gửi ảnh gốc tới trình tải xuống của trình duyệt.');
      }
      try { setDownloaded(recordDownload(image)); }
      catch { setError('Không lưu được dấu tải về trên thiết bị này.'); }
    } catch (err) { setError(err.message || 'Không lưu được ảnh. Kiểm tra kết nối và quyền lưu tệp.'); }
    finally { setDownloading(''); }
  }
  const { likedFiles, filed, filtered, albumId, currentAlbum } = useLibraryFilter(
    { albums, favorites, images, crops, chatgpt }, requestedAlbum, view, query, downloadFilter, downloaded);
  const albumOverview = view === 'albums' && !albumId;

  const selectedIndex = selected ? filtered.findIndex(image => image.filename === selected.filename) : -1;
  // Chuyển qua lại trong đúng danh sách đang xem (Tất cả / Yêu thích / album / Ảnh cắt / Ảnh ChatGPT, kể cả bộ lọc tìm kiếm).
  const step = direction => {
    const next = filtered[selectedIndex + direction];
    if (next) setSelected(next);
  };
  const onKey = useEffectEvent(event => {
    if (addingAlbum || navigationOpen || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape') {
      if (selected) setSelected(null);
      else if (inTrash) chooseView('all');
      else onClose();
    } else if (selected && ['ArrowLeft', 'ArrowRight'].includes(event.key) && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) {
      step(event.key === 'ArrowRight' ? 1 : -1);
    }
  });
  useEffect(() => {
    const listener = event => onKey(event);
    document.addEventListener('keydown', listener);
    return () => document.removeEventListener('keydown', listener);
  }, []);
  return <section className={`image-library${embedded ? ' library-embedded' : ''}`} role={embedded ? 'region' : 'dialog'} aria-modal={embedded ? undefined : true} aria-label="Kho ảnh đã tạo">
    <header className="library-heading">
      <div className="library-heading-title"><button className="library-toolbar-icon" type="button" title={selected || inTrash ? 'Về kho ảnh' : 'Đóng kho ảnh'} aria-label={selected || inTrash ? 'Về kho ảnh' : 'Đóng kho ảnh'} onClick={() => selected ? setSelected(null) : inTrash ? chooseView('all') : onClose()}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m14 6-6 6 6 6M8 12h12"/></svg></button><strong>Kho ảnh</strong><small>{images.length} ảnh · {(images.reduce((sum, item) => sum + item.bytes, 0) / 1048576).toFixed(1)} MB</small></div>
      {!selected && <button className="library-toolbar-icon trash-toggle" type="button" title="Thùng rác" aria-label="Thùng rác" aria-pressed={inTrash} onClick={() => chooseView(inTrash ? 'all' : 'trash')}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7"/></svg>
      </button>}
      <button className="library-toolbar-icon" type="button" title="Làm mới kho ảnh" aria-label="Làm mới kho ảnh" onClick={() => inTrash ? trash.refetch() : refresh()} disabled={gallery.isFetching}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M20 7v5h-5M20 12a8 8 0 1 0-2 5"/></svg></button>
    </header>
    <div className="library-content">
    {target && <ImageActions close={() => setMoreOpen(false)}
      info={<p>{target.filename} · {(target.bytes / 1048576).toFixed(2)} MB {target.meta?.unet}</p>}
      edit={onEdit && (async tool => onEdit(await galleryFile(target.filename), tool))}
      actions={{
        'Chỉnh bằng Chat': onChat && (() => onChat(target.filename)),
        'Thêm vào Pool': !adding && (() => enqueue([target.filename])),
        'Tải ảnh': () => download(target)
      }}>
      <fieldset className="library-album-membership" disabled={albumBusy}>
          <legend>Lưu trong album</legend>
          {!albums.length && <p>Tạo album ở kho ảnh để phân loại ảnh này.</p>}
          {albums.map(album => <label key={album.id}><input type="checkbox" checked={album.images.includes(target.filename)}
            onChange={event => changeAlbum(`/${album.id}/images`, 'PUT', { filename: target.filename, included: event.target.checked })} />{album.name}</label>)}
        </fieldset>
        <button className="library-delete" type="button" onClick={() => remove(target)} disabled={deleting}>{deleting ? 'Đang chuyển…' : 'Chuyển vào Thùng rác'}</button>
    </ImageActions>}
    {error && <p className="library-error" role="alert">{error}</p>}
    {notice && <p className="library-notice" role="status">{notice} {undoId && notice.startsWith('Đã chuyển') && <button type="button" disabled={!!restoring} onClick={() => restore(undoId)}>Hoàn tác</button>} {onPool && notice.startsWith('Đã thêm') && <button onClick={onPool}>Mở Pool →</button>}</p>}
    {inTrash ? <section className="trash-panel">
      <h2>Thùng rác</h2>
      <p>Ảnh sẽ bị xoá vĩnh viễn sau 14 ngày. Khôi phục để đưa ảnh về kho và đoạn chat ban đầu.</p>
      {trash.isLoading && <p>Đang tải…</p>}
      {trash.error && <p role="alert">{trash.error.message}</p>}
      {trash.data?.length === 0 && <p>Thùng rác trống.</p>}
      <div className="library-grid">{trash.data?.map(item => {
        const src = mediaUrl(API_BASE + '/api/trash/' + item.id + '/thumbnail');
        return <article key={item.id} className="trash-entry">
          <div className="privacy-image-frame"><PrivateImage loading="lazy" src={src} alt={item.filename}/><ImageRevealButton src={src}/></div>
          <small>Xoá lúc {new Date(item.expiresAt).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</small>
          <button type="button" disabled={!!restoring} onClick={() => restore(item.id)}>{restoring === item.id ? 'Đang khôi phục…' : 'Khôi phục'}</button>
        </article>;
      })}</div>
    </section> : selected ? <div className="library-preview">
      <div className="library-viewer">
        <button className="library-nav" type="button" disabled={selectedIndex <= 0} onClick={() => step(-1)} aria-label="Ảnh trước" title="Ảnh trước (←)">‹</button>
        <ZoomImage key={selected.filename} className="library-preview-image" step={step} src={url(selected)} alt={selected.filename}/>
        <button className="library-nav" type="button" disabled={selectedIndex < 0 || selectedIndex >= filtered.length - 1} onClick={() => step(1)} aria-label="Ảnh sau" title="Ảnh sau (→)">›</button>
      </div>
      <div className="library-preview-actions">
        {favoriteButton(selected)}
        {downloadButton(selected)}
        <button className="library-edit" type="button" disabled={editing || !onEdit} onClick={() => editImage(selected)}>{editing ? 'Đang mở…' : 'Chỉnh sửa'}</button>
        <button className="library-more" type="button" aria-expanded={!!moreOpen} onClick={() => setMoreOpen(selected)} title="Album, xoá ảnh" aria-label="Thêm tuỳ chọn">⋯</button>
        {selectedIndex >= 0 && <small className="library-position">{selectedIndex + 1} / {filtered.length}</small>}
      </div>

    </div> : <>
      <div className="library-toolbar">
      <input aria-label={albumOverview ? 'Tìm album' : 'Tìm ảnh theo tên'} placeholder={albumOverview ? 'Tìm album…' : 'Tìm trong thư viện…'} value={query} onChange={event => { setMarked(null); setQuery(event.target.value); }} />
      {!albumOverview && <label className="library-download-filter" data-filter={downloadFilter}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M3 6h18M6 12h12M10 18h4"/></svg>
        <select aria-label="Lọc trạng thái tải ảnh" value={downloadFilter} onChange={event => { setMarked(null); setDownloadFilter(event.target.value); }}>
        <option value="all">Tất cả trạng thái</option><option value="downloaded">Đã tải trên máy này</option><option value="pending">Chưa tải trên máy này</option>
      </select></label>}
      {!albumOverview && <button type="button" className="library-select-mode" disabled={adding} aria-pressed={!!marked}
        title={marked ? 'Huỷ chọn' : 'Chọn nhiều ảnh'} aria-label={marked ? 'Huỷ chọn' : 'Chọn nhiều ảnh'} onClick={() => setMarked(marked ? null : [])}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="6" y="3" width="15" height="15" rx="4"/><path d="m10 10 2.5 2.5 5-5M3 8v10a3 3 0 0 0 3 3h10"/></svg>
        <span>{marked ? 'Huỷ chọn' : 'Chọn nhiều ảnh'}</span>
      </button>}
      {view === 'albums' && <button className="library-new-album" type="button" aria-expanded={creatingAlbum} aria-controls="library-create-album" onClick={() => setCreatingAlbum(value => !value)}>＋ Album</button>}
      </div>
      <div className="library-album-row">
      <div className="library-album-bar library-view-tabs" role="group" aria-label="Mục thư viện">
        <button type="button" aria-pressed={view === 'all'} onClick={() => chooseView('all')}>Tất cả</button>
        <button type="button" aria-pressed={view === 'favorites'} onClick={() => chooseView('favorites')}>Yêu thích</button>
        <button type="button" aria-pressed={view === 'albums'} onClick={() => chooseView('albums')}>Album</button>
        <button type="button" aria-pressed={view === 'crops'} onClick={() => chooseView('crops')} title="Ảnh cắt đôi từ Studio">Ảnh cắt</button>
        <button type="button" aria-pressed={view === 'chatgpt'} onClick={() => chooseView('chatgpt')} title="Ảnh lưu từ Thư viện ChatGPT qua extension Chrome">Ảnh ChatGPT</button>
      </div>
      </div>
      {view === 'albums' && creatingAlbum && <form id="library-create-album" className="library-album-create" onSubmit={event => { event.preventDefault(); if (albumName.trim()) void changeAlbum('', 'POST', { name: albumName }); }}>
        <input autoFocus aria-label="Tên album mới" placeholder="Tên album mới…" maxLength={80} value={albumName} onChange={event => setAlbumName(event.target.value)} />
        <button type="submit" disabled={albumBusy || !albumName.trim()}>Tạo</button>
        <button type="button" disabled={albumBusy} onClick={() => setCreatingAlbum(false)}>Huỷ</button>
      </form>}
      {view === 'albums' && albumId && <div className="library-album-breadcrumb"><button type="button" onClick={() => { setAlbumId(''); setQuery(''); }}>← Album</button><strong>{currentAlbum?.name || 'Chưa vào album'}</strong></div>}
      {view === 'albums' && currentAlbum && <div className="library-album-manage">
        <button type="button" disabled={albumBusy || loading} onClick={() => setAddingAlbum(currentAlbum)}>＋ Thêm ảnh</button>
        <button type="button" disabled={albumBusy} onClick={() => { const name = window.prompt('Đổi tên album', currentAlbum.name); if (name?.trim()) void changeAlbum(`/${currentAlbum.id}`, 'PATCH', { name }); }}>Đổi tên</button>
        <button type="button" disabled={albumBusy} onClick={() => { if (window.confirm(`Xoá album “${currentAlbum.name}”? Các ảnh vẫn được giữ trong kho ảnh.`)) void changeAlbum(`/${currentAlbum.id}`, 'DELETE'); }}>Xoá album</button>
      </div>}
      {gallery.error && <p role="alert">{gallery.error.message}</p>}
      {gallery.data && (gallery.dataUpdatedAt === 1 || gallery.isPaused) && <p role="status">{gallery.isFetching ? 'Danh sách đã lưu · Đang đồng bộ…' : 'Đang xem danh sách đã lưu · Chưa đồng bộ'}</p>}
      {loading && <p role="status">Đang đọc kho ảnh…</p>}
      {albumOverview ? <div className="library-album-grid">
        {!query && <button type="button" className="library-album-tile" onClick={() => { setAlbumId('unfiled'); setQuery(''); setDownloadFilter('all'); }}><div className="library-album-cover"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M3 5h7l2 2h9v13H3z"/></svg></div><strong>Chưa vào album</strong><small>{images.filter(image => !filed.has(image.filename)).length} ảnh</small></button>}
        {albums.filter(album => album.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(album => {
          const cover = images.find(image => album.images.includes(image.filename));
          return <button key={album.id} type="button" className="library-album-tile" onClick={() => { setAlbumId(album.id); setQuery(''); setDownloadFilter('all'); }}>
            <div className="library-album-cover">{cover ? <GalleryThumbnail image={cover} alt=""/> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><path d="M3 5h7l2 2h9v13H3z"/></svg>}</div>
            <strong>{album.name}</strong><small>{album.images.length} ảnh</small>
          </button>;
        })}
        {!loading && !albums.some(album => album.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())) && <p>{query ? 'Không tìm thấy album.' : 'Chưa có album.'}</p>}
      </div> : <>
      {!loading && !filtered.length && <p>{view === 'favorites' && !favorites.length ? 'Chưa có ảnh yêu thích.' : view === 'crops' && !crops.length ? 'Chưa có ảnh cắt. Vào Studio cắt ghép để cắt đôi ảnh.' : view === 'chatgpt' && !chatgpt.length ? 'Chưa có ảnh ChatGPT. Mở Thư viện ChatGPT trên Chrome và bấm nút “Lưu ảnh mới vào ImageGen” của extension.' : 'Chưa có ảnh phù hợp.'}</p>}
      {marked && <div className="pool-select">
        <button disabled={adding} onClick={() => setMarked(filtered.map(item => item.filename))}>Chọn tất cả ({filtered.length})</button>
        <button disabled={adding || !marked.length} onClick={() => enqueue(marked)}>{adding ? 'Đang thêm…' : 'Thêm vào Pool (' + marked.length + ')'}</button>
      </div>}
      <LibraryGrid items={filtered}>{image => <div className="library-card" key={image.filename}><button type="button" {...(!marked && hold(() => setMoreOpen(image)))} aria-pressed={marked?.includes(image.filename)} disabled={adding} onClick={() => {
        if (!marked) return setSelected(image);
        setMarked(marked.includes(image.filename) ? marked.filter(n => n !== image.filename) : [...marked, image.filename]);
      }}>
        <GalleryThumbnail image={image} />{image.meta?.part && <b className="library-part-badge">{PART_LABELS[image.meta.part]}</b>}<span>{image.filename}</span>
      </button>{!marked && !adding && <button className="tile-more" aria-label="Thao tác ảnh" onClick={() => setMoreOpen(image)}>⋯</button>}<ImageRevealButton src={url(image)} />{downloadButton(image)}{favoriteButton(image)}{downloaded[imageKey(image)] && <span className="library-downloaded-badge" title="Đã gửi tải trên thiết bị này; mở ảnh để thay đổi dấu">✓ Đã tải</span>}</div>}</LibraryGrid>
      </>}
    </>}
    </div>
    {addingAlbum && <AlbumImagePicker album={addingAlbum} images={images} onClose={() => setAddingAlbum(null)} onSaved={album => {
      setAlbums(previous => previous.map(item => item.id === album.id ? album : item));
      setQuery(''); setDownloadFilter('all');
      setNotice(`Đã thêm ảnh vào album “${album.name}”.`);
    }} />}
  </section>;
}
