import { stagePoolFile } from '../../shared/transfers/backgroundTransfers';
import { batchInterval } from '../../shared/transfers/transfers.mjs';
import { refreshGallery } from '../../shared/network/queryClient';
import { OMNI } from '../../shared/editModel';
import { useLayoutEffect, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { API_BASE, mediaUrl } from '../../shared/network/api';
import { GenerationProgress } from '../../shared/jobs/JobEvents';
import PrivateImage, { ImageRevealButton } from '../../shared/privacy/PrivateImage';
import GalleryPick from '../../shared/components/GalleryPick';
import QuickPresets from '../../shared/components/QuickPresets';
import ModelSelector, { isQwen21 } from '../../shared/components/ModelSelector';
import './BatchPage.css';

async function request(route = '', method = 'GET', body, signal) {
  const form = body instanceof FormData;
  const response = await fetch(API_BASE + '/api/batch' + route, {
    method, signal, headers: body && !form ? { 'Content-Type': 'application/json' } : undefined,
    body: form ? body : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 || response.status === 403) throw Error('Kiểm tra mã truy cập trong Kết nối máy AI.');
    throw Error(data.error || (response.status === 404 ? 'Máy AI chưa có chức năng chỉnh sửa liên tiếp.' : 'Không kết nối được hàng chờ.'));
  }
  return response.status === 204 ? null : response.json();
}
function Thumb({ src, name }) {
  return <span className="batch-thumb"><PrivateImage src={src} alt={name} loading="lazy" /><ImageRevealButton src={src}/></span>;
}
const inputThumb = id => mediaUrl(API_BASE + '/api/batch/thumb/' + id);

function Settings({ value, count, save, close }) {
  const dialog = useRef(null);
  const [draft, setDraft] = useState(() => !value.prompt && !value.unetName ? { ...value, unetName: OMNI } : value);
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  useEffect(() => { const el = dialog.current; el.showModal(); return () => el.close(); }, []);
  const field = (key, v) => setDraft(d => ({ ...d, [key]: v }));
  return <dialog ref={dialog} className="batch-dialog" aria-labelledby="batch-settings-heading" onCancel={e => { e.preventDefault(); if (!saving) close(); }}>
    <form onSubmit={async event => {
      event.preventDefault(); setSaving(true); setError('');
      try { await save(draft); close(); } catch (err) { setError(err.message); setSaving(false); }
    }}>
      <header><h2 id="batch-settings-heading">Cấu hình chỉnh sửa</h2><button type="button" aria-label="Đóng cấu hình" disabled={saving} onClick={close}>×</button></header>
      <label>Prompt<textarea required maxLength={8000} rows={4} value={draft.prompt} onChange={e => field('prompt', e.target.value)} autoFocus/></label>
      <ModelSelector value={{ unet: draft.unetName }} onChange={m => field('unetName', m.unet)}/>
      <QuickPresets value={draft} apply={p => setDraft({ ...draft, ...p })}/>
      {!isQwen21(draft.unetName) && <label>Cường độ chỉnh sửa · {Math.round(draft.denoise * 100)}%<input type="range" min="0" max="1" step=".01" value={draft.denoise} onChange={e => field('denoise', Number(e.target.value))}/></label>}
      <div className="batch-fields">{!isQwen21(draft.unetName) && <label>Số bước<input type="number" min="1" max="100" required value={draft.steps} onChange={e => field('steps', e.target.value === '' ? '' : Number(e.target.value))}/></label>}
        <label>Nghỉ giữa hai ảnh (giây)<input type="number" min="1" max="86400" required value={draft.rest} onChange={e => field('rest', e.target.value === '' ? '' : Number(e.target.value))}/></label></div>
      {error && <p role="alert">{error}</p>}
      <button className="batch-primary" disabled={saving || !draft.prompt.trim()}>{saving ? 'Đang lưu…' : count ? 'Áp dụng cho ' + count + ' ảnh đang chờ' : 'Lưu cấu hình'}</button>
    </form>
  </dialog>;
}
function RestTime({ until }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (until <= Date.now()) return;
    const id = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (time >= until) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [until]);
  const seconds = Math.max(0, Math.ceil((until - now) / 1000));
  return seconds ? <>Nghỉ giữa lượt · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</> : <>Đang đợi lượt tiếp theo</>;
}
export default function BatchPage({ onOpenGallery }) {
  const query = useQuery({ queryKey: ['batch'], queryFn: ({ signal }) => request('', 'GET', undefined, signal), refetchInterval: q => batchInterval(q.state.data) });
  const data = query.data;
  const recent = data?.recent;
  const previous = useRef();
  useEffect(() => {
    if (!recent) return;
    if (previous.current && previous.current !== recent) void refreshGallery();
    previous.current = recent;
  }, [recent]);
  const listRef = useRef(null);
  const offsets = useRef(new Map());
  useLayoutEffect(() => {
    const rows = Array.from(listRef.current?.children || []);
    const next = new Map();
    for (const row of rows) {
      const top = row.offsetTop;
      const old = offsets.current.get(row.dataset.id);
      next.set(row.dataset.id, top);
      if (old != null && old !== top && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
        row.animate([{ transform:'translateY(' + (old - top) + 'px)' }, { transform:'none' }], { duration:180, easing:'ease-out' });
      }
    }
    offsets.current = next;
  }, [data?.items]);
  const [settings, setSettings] = useState(false), [gallery, setGallery] = useState(false);
  const [busy, setBusy] = useState(false), [uploading, setUploading] = useState(''), [error, setError] = useState('');
  const fileInput = useRef(null), uploadLock = useRef(false), pending = useRef([]);
  const [retryFiles, setRetryFiles] = useState([]);
  async function action(path, method, body) {
    setBusy(true); setError('');
    try { await request(path, method, body); await query.refetch(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function upload(files, retry = false) {
    pending.current.push(...(retry ? files : files.map(file => ({ file, id: crypto.randomUUID() }))));
    if (retry) setRetryFiles([]);
    if (uploadLock.current || !files.length) return;
    uploadLock.current = true; setError('');
    const failures = [];
    let done = 0;
    function failed(file, id, err) {
      failures.push(file.name + ': ' + err.message);
      setRetryFiles(old => [...old, { file, id }]);
    }
    try {
      do {
        const background = [];
        while (pending.current.length) {
          const { file, id } = pending.current.shift();
          setUploading('Đang thêm ' + (++done) + '/' + (done + pending.current.length) + ' · ' + file.name);
          try {
            if (file.size > 50 * 1024 * 1024) throw Error('Ảnh vượt quá 50 MB.');
            const task = await stagePoolFile(file, id);
            if (task) {
              background.push(task.completion.catch(err => failed(file, id, err)));
              continue;
            }
            const form = new FormData(); form.append('name', file.name); form.append('image', file);
            form.append('uploadId', id);
            await request('/items', 'POST', form, AbortSignal.timeout(180000));
          } catch (err) { failed(file, id, err); }
        }
        if (background.length) {
          setUploading('Đã xếp hàng · Có thể chuyển app ra nền');
          await Promise.all(background);
        }
      } while (pending.current.length);
      void query.refetch();
      if (failures.length) setError(failures.join(' · '));
    } finally { uploadLock.current = false; setUploading(''); }
  }
  if (!data) return <section className="batch-page"><h1>Chỉnh sửa liên tiếp</h1><p role="status">{query.error instanceof TypeError ? 'Mất kết nối với máy AI.' : query.error?.message || 'Đang mở hàng chờ…'}</p>{query.isError && <button onClick={() => query.refetch()}>Thử lại</button>}</section>;
  const active = data.items.find(i => i.status === 'active');
  const waiting = data.items.filter(i => i.status === 'waiting'), failed = data.items.filter(i => i.status === 'failed');
  const status = data.notice || (active ? (data.enabled ? 'Đang xử lý' : 'Sẽ dừng sau ảnh này') : !data.settings.prompt ? 'Đặt prompt để bắt đầu' : !data.enabled ? 'Đã tạm dừng' : !waiting.length ? 'Đang chờ ảnh' : <RestTime until={data.nextAt || 0}/>);
  return <section className="batch-page" onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
    onDrop={e => { if (e.dataTransfer.files.length) { e.preventDefault(); void upload(Array.from(e.dataTransfer.files)); } }}>
    <header><h1>Chỉnh sửa liên tiếp</h1><button onClick={() => setSettings(true)}>⚙ Cấu hình</button></header>
    {query.isError && <p role="alert">Chưa cập nhật được hàng chờ. {query.error instanceof TypeError ? 'Kiểm tra kết nối mạng.' : query.error.message}</p>}
    <div className="batch-bar"><strong className={data.enabled ? 'live' : ''}>{data.enabled ? 'Tự động đang bật' : 'Tự động đang tắt'}</strong>
      <span>Nghỉ {data.settings.rest} giây giữa hai ảnh</span>
      <button disabled={busy} onClick={() => !data.settings.prompt ? setSettings(true) : action('/enabled', 'PUT', { enabled: !data.enabled })}>{data.enabled ? 'Tạm dừng' : data.settings.prompt ? 'Bật tự động' : 'Đặt prompt'}</button></div>
    {(error || query.error) && <p className="batch-error" role="alert">{error || query.error.message}</p>}
    <div className="batch-columns"><section><h2>Đang xử lý</h2>
      <div className="batch-current">{active && <Thumb src={inputThumb(active.id)} name={active.name}/>}<div>
        {active && <strong>{active.name}</strong>}<p role="status">{status}</p>{active && <GenerationProgress promptId={active.promptId}/>}
        
      </div></div></section>
      <section><header><h2>Hàng chờ · {waiting.length}</h2><div className="batch-actions">
        <button disabled={!!uploading} onClick={() => setGallery(true)}>Từ kho ảnh</button>
        <button className="batch-primary" onClick={() => fileInput.current.click()}>＋ Thêm ảnh</button></div></header>
        <input type="file" hidden ref={fileInput} multiple accept="image/png,image/jpeg,image/webp" onChange={e => { void upload(Array.from(e.target.files)); e.target.value = ''; }}/>
        <div className="batch-list" ref={listRef}>{waiting.map((item, i) => <div data-id={item.id} className="batch-row" key={item.id}><small>{i + 1}</small><Thumb src={inputThumb(item.id)} name={item.name}/><span>{item.name}</span>
          {i > 0 && <button title="Đưa lên đầu hàng" aria-label="Đưa lên đầu hàng" disabled={busy} onClick={() => action('/items/' + item.id, 'PATCH', { first: true })}>↑</button>}
          <button title="Prompt riêng" aria-label="Prompt riêng" disabled={busy} onClick={() => {
            const prompt = window.prompt('Prompt riêng cho ảnh này. Để trống để dùng cấu hình chung.', item.override || '');
            if (prompt !== null) action('/items/' + item.id, 'PATCH', { prompt });
          }}>{item.override ? '✎ ✓' : '✎'}</button>
          <button aria-label={'Gỡ ' + item.name} disabled={busy} onClick={() => action('/items/' + item.id, 'DELETE')}>×</button></div>)}</div>
        {retryFiles.length > 0 && <button disabled={!!uploading} onClick={() => upload(retryFiles, true)}>Tải lại {retryFiles.length} tệp lỗi</button>}
        <p className="batch-drop">{uploading || 'Kéo thả ảnh vào đây để thêm vào cuối hàng'}</p>
      </section></div>
    {failed.length > 0 && <section><h2>Cần thử lại · {failed.length}</h2>{failed.map(item => <div className="batch-row" key={item.id}><Thumb src={inputThumb(item.id)} name={item.name}/><span>{item.name}<small>{item.error}</small></span>
      <button disabled={busy} onClick={() => action('/items/' + item.id + '/retry', 'POST')}>Thử lại</button><button disabled={busy} aria-label={'Gỡ ' + item.name} onClick={() => action('/items/' + item.id, 'DELETE')}>×</button></div>)}</section>}
    <section className="batch-results"><header><h2>Kết quả gần nhất</h2><button onClick={onOpenGallery}>Mở kho ảnh →</button></header>
      {!data.recent.length && <p>Chưa có kết quả.</p>}
      <div>{data.recent.map(item => <figure key={item.id}><Thumb src={mediaUrl(API_BASE + '/api/gallery/' + encodeURIComponent(item.filename) + '?thumbnail=1')} name={item.name}/><figcaption>{item.name}</figcaption></figure>)}</div>
    </section>
    {settings && <Settings value={data.settings} count={waiting.length} close={() => setSettings(false)} save={async draft => { await request('/settings', 'PUT', draft); await query.refetch(); }}/>}
    {gallery && <GalleryPick title="Thêm ảnh vào hàng chờ" onClose={() => setGallery(false)} onPickNames={async filenames => {
      await request('/items', 'POST', { filenames }); await query.refetch();
    }}/>}
  </section>;
}
