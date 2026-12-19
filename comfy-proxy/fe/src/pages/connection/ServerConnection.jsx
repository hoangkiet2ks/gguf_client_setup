import { useState } from 'react';
import { queryClient } from '../../shared/queryClient';
import { enableIndex, disableIndex, supportsIndex, indexEnabled } from '../../shared/deviceIndex';
import { API_BASE, USE_BROWSER_PROXY, getAccessToken, resetApiBase, saveAccess, saveApiBase, verifyAccessToken } from '../../shared/api';

export default function ServerConnection({ onClose }) {
  const [url, setUrl] = useState(API_BASE);
  const [token, setToken] = useState(getAccessToken);
  const [showToken, setShowToken] = useState(false);
  const [status, setStatus] = useState(getAccessToken() ? '' : 'Nhập mã truy cập (APP_TOKEN trong file comfy-proxy\\.env trên PC). Chỉ cần nhập một lần.');
  const [checking, setChecking] = useState(false);
  const [probe, setProbe] = useState(null);
  const [cached, setCached] = useState(indexEnabled);
  async function toggleIndex() {
    setChecking(true);
    try {
      if (cached) await disableIndex();
      else await enableIndex(queryClient);
      setStatus(cached ? 'Đã xóa danh sách lưu trên máy.' : 'Đã bật lưu danh sách trên máy.');
    } catch { setStatus('Không cập nhật được bộ nhớ đệm. Vui lòng thử lại.'); }
    finally { setCached(indexEnabled()); setChecking(false); }
  }
  async function testSpeed() {
    const controller = new AbortController();
    setProbe(controller);
    setStatus('Đang đo trên kết nối đã lưu…');
    const signal = controller.signal;
    const endpoint = API_BASE + '/api/transfer-test';
    try {
      const start = performance.now();
      const response = await fetch(endpoint, { signal, cache: 'no-store' });
      if (!response.ok) throw Error();
      const bytes = await response.arrayBuffer();
      const mid = performance.now();
      const result = await fetch(endpoint, { method: 'POST', signal, body: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
      if (!result.ok || (await result.json()).bytes !== bytes.byteLength) throw Error();
      const rate = ms => (bytes.byteLength / 1000 / ms).toFixed(2);
      setStatus('Tải xuống ' + rate(mid - start) + ' MB/s · Tải lên ' + rate(performance.now() - mid) + ' MB/s');
    } catch { setStatus(signal.aborted ? 'Đã dừng đo.' : 'Không đo được. Kiểm tra kết nối và phiên bản máy AI.'); }
    finally { setProbe(null); }
  }

  const normalize = value => {
    const trimmed = value.trim().replace(/\/+$/, '');
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  };
  const target = () => USE_BROWSER_PROXY ? '' : normalize(url);

  function connectionError(error) {
    if (!navigator.onLine) return 'Thiết bị đang ngoại tuyến. Kiểm tra kết nối mạng.';
    if (error.name === 'TimeoutError') return 'Máy chủ phản hồi quá chậm. Thử lại khi kết nối ổn định.';
    if (error.name === 'TypeError') return USE_BROWSER_PROXY
      ? 'Không truy cập được máy chủ. Kiểm tra địa chỉ web và backend.'
      : 'Không truy cập được máy chủ. Kiểm tra URL, Tailscale và backend trên PC.';
    return error.message;
  }

  const check = async () => {
    if (!USE_BROWSER_PROXY && !url.trim()) return setStatus('Nhập URL máy AI trước.');
    setChecking(true);
    setStatus('Đang kiểm tra…');
    try {
      const base = target();
      const access = await verifyAccessToken(token, base);
      setStatus('Mã đúng. Đang kiểm tra ComfyUI…');
      const response = await fetch(base + '/api/queue', {
        headers: { Authorization: 'Bearer ' + access.token },
        signal: AbortSignal.timeout(8000), cache: 'no-store',
      });
      if (!response.ok) {
        setStatus(response.status === 500 ? 'Đã kết nối backend. ComfyUI chưa phản hồi trên PC.'
          : 'Không kiểm tra được hàng đợi (HTTP ' + response.status + ').');
        return;
      }
      const queue = await response.json();
      setStatus(queue.running || queue.pending ? 'Đã kết nối. Máy AI đang bận.' : 'Đã kết nối. Máy AI sẵn sàng.');

    } catch (error) {
      setStatus(connectionError(error));
    } finally {
      setChecking(false);
    }
  };

  const save = async () => {
    setChecking(true);
    setStatus('Đang kiểm tra…');
    try {
      const access = await verifyAccessToken(token, target());
      if (supportsIndex && (target() !== API_BASE || access.token !== getAccessToken())) await disableIndex();
      if (!USE_BROWSER_PROXY) saveApiBase(url);
      saveAccess(access);
      window.location.reload();
    } catch (error) {
      setStatus(connectionError(error));
      setChecking(false);
    }
  };

  const useDefault = async () => {
    try { await disableIndex(); }
    catch { setStatus('Không xóa được bộ nhớ đệm.'); return; }
    resetApiBase();
    window.location.reload();
  };

  return (
    <div className="server-connection-overlay" role="presentation" onPointerDown={onClose}>
      <section className="server-connection-sheet" role="dialog" aria-modal="true" aria-labelledby="server-connection-title" onPointerDown={event => event.stopPropagation()}>
        <div className="server-connection-handle" />
        <h2 id="server-connection-title">Kết nối máy AI</h2>
        <p>{USE_BROWSER_PROXY
          ? 'Web tự kết nối tới máy AI. Chỉ cần nhập mã truy cập một lần trên trình duyệt này.'
          : 'Nhập URL HTTPS của máy AI qua Tailscale và mã truy cập. Chỉ cần lưu một lần.'}</p>
        {!USE_BROWSER_PROXY && <label>
          URL máy AI
          <input value={url} onChange={event => setUrl(event.target.value)} inputMode="url" autoCapitalize="none" placeholder="https://ten-may.tailnet.ts.net" />
        </label>}
        <label>
          Mã truy cập
          <input value={token} onChange={event => setToken(event.target.value)} type={showToken ? 'text' : 'password'}
            autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="current-password" placeholder="APP_TOKEN trong comfy-proxy\.env" />
        </label>
        <label className="server-connection-show-token">
          <input type="checkbox" checked={showToken} onChange={event => setShowToken(event.target.checked)} /> Hiện mã
        </label>
        {supportsIndex && <>
          <label className="server-connection-show-token">
            <input type="checkbox" checked={cached} disabled={checking} onChange={toggleIndex} /> Lưu danh sách trên máy
          </label>
          <p>Dùng lại tên chat, tên album và thông tin tệp trong 24 giờ. Tắt để xóa bản lưu. Ảnh gốc vẫn ở máy AI.</p>
        </>}
        {status && <p className="server-connection-status" role="status">{status}</p>}
        <button type="button" className="secondary-btn" onClick={() => probe ? probe.abort() : testSpeed()}>{probe ? 'Dừng đo' : 'Đo tốc độ kết nối đã lưu · 2 MiB'}</button>
        <div className="server-connection-actions">
          <button type="button" className="secondary-btn" onClick={check} disabled={checking}>{checking ? 'Đang kiểm tra…' : 'Kiểm tra'}</button>
          <button type="button" className="primary-btn" onClick={save} disabled={checking}>Lưu</button>
        </div>
        {!USE_BROWSER_PROXY && <button type="button" className="server-connection-reset" onClick={useDefault}>Dùng URL Tailscale mặc định</button>}
      </section>
    </div>
  );
}
