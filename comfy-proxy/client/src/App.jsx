import { useState, useEffect, useRef, useCallback } from 'react';
import ImageUpload from './components/ImageUpload';
import PromptInput from './components/PromptInput';
import DenoiseSlider from './components/DenoiseSlider';
import SavedPromptsManager from './components/SavedPromptsManager';
import ResultViewer from './components/ResultViewer';
import ModelSelector from './components/ModelSelector';
import MaskEditor from './components/MaskEditor';
import InpaintPanel from './components/InpaintPanel';
import ImageChat from './components/ImageChat';
import ImageLibrary from './components/ImageLibrary';
import ServerConnection from './components/ServerConnection';
import { API_BASE, checkServerStatus, queueEditJob, queueInpaintJob, getGenerationJob, fetchOutputImage, shutdownServer } from './api';
import './App.css';

const JOB_STORAGE_KEY = 'qwen-image-editor:generation-jobs:v1';

function readStoredJobs() {
  try {
    const jobs = JSON.parse(localStorage.getItem(JOB_STORAGE_KEY) || '[]');
    return Array.isArray(jobs) ? jobs : [];
  } catch {
    return [];
  }
}

function writeStoredJobs(jobs) {
  try { localStorage.setItem(JOB_STORAGE_KEY, JSON.stringify(jobs)); } catch {}
}

function makeJobId() {
  return globalThis.crypto?.randomUUID?.()
    || `job-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function App() {
  const [image, setImage] = useState(null);
  const [mask, setMask] = useState(null);
  const [brushSize, setBrushSize] = useState(20);
  const [growMask, setGrowMask] = useState(6);
  const [skinToneMatch, setSkinToneMatch] = useState(true);
  const [inpaintSteps, setInpaintSteps] = useState(8);
  const [reconstructionSteps, setReconstructionSteps] = useState(6);
  const [activeFeature, setActiveFeature] = useState('edit');
  const [prompt, setPrompt] = useState('');
  const [denoise, setDenoise] = useState(0.85);
  const [preserveFace, setPreserveFace] = useState(true);
  const [results, setResults] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [meta, setMeta] = useState(null);
  const [isShuttingDown, setIsShuttingDown] = useState(false);
  const [isFeatureMenuOpen, setIsFeatureMenuOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [connectionOpen, setConnectionOpen] = useState(false);
  useEffect(() => {
    if (!isFeatureMenuOpen) return;
    const closeOutside = event => {
      if (!event.target.closest('.feature-menu-wrap')) setIsFeatureMenuOpen(false);
    };
    const closeEscape = event => { if (event.key === 'Escape') setIsFeatureMenuOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeEscape); };
  }, [isFeatureMenuOpen]);
  const [selectedModel, setSelectedModel] = useState({ unet: '', clip: '', vae: '' });
  const [serverOnline, setServerOnline] = useState(null);
  const [generationJobs, setGenerationJobs] = useState(readStoredJobs);

  const prevImageRef = useRef(null);
  const generationJobsRef = useRef(generationJobs);
  const renderedJobRef = useRef('');

  useEffect(() => {
    generationJobsRef.current = generationJobs;
    writeStoredJobs(generationJobs);
    setIsLoading(generationJobs.some(job => ['submitting', 'queued', 'processing'].includes(job.status)));
  }, [generationJobs]);

  const refreshServerStatus = useCallback(async () => {
    setServerOnline(await checkServerStatus());
  }, []);

  useEffect(() => {
    refreshServerStatus();
    const interval = window.setInterval(refreshServerStatus, 15000);
    return () => window.clearInterval(interval);
  }, [refreshServerStatus]);

  // Clear results only when a NEW image file replaces the old one,
  // NOT when the user presses X (which sets image to null).
  useEffect(() => {
    if (image !== null && prevImageRef.current !== image) {
      setResults([]);
      setError(null);
      setMeta(null);
      setMask(null);
    }
    prevImageRef.current = image;
  }, [image]);

  const replaceGenerationJob = useCallback((id, patch) => {
    setGenerationJobs(previous => previous.map(job => (
      job.id === id ? { ...job, ...patch, updatedAt: Date.now() } : job
    )));
  }, []);

  const loadCompletedJobImages = useCallback(async (job) => {
    const filenames = (job.images || []).map(image => image.filename).filter(Boolean);
    if (!filenames.length) return;
    const signature = `${job.id}:${filenames.join('|')}`;
    if (renderedJobRef.current === signature) return;

    try {
      const loaded = await Promise.all(filenames.map(async filename => ({
        url: URL.createObjectURL(await fetchOutputImage(filename)),
        filename,
        kind: 'result'
      })));
      renderedJobRef.current = signature;
      setResults(loaded);
      setMeta(job.meta || null);
      setError(null);
    } catch {
      // Keep the completed record. Network access can be unavailable while the
      // WebView wakes up; visibility/focus will retry without losing the job.
    }
  }, []);

  const pollGenerationQueue = useCallback(async () => {
    const pending = generationJobsRef.current.filter(job => ['submitting', 'queued', 'processing'].includes(job.status));
    for (const localJob of pending) {
      try {
        const remoteJob = await getGenerationJob(localJob.id, localJob.promptId);
        const updatedJob = {
          ...localJob,
          ...remoteJob,
          images: remoteJob.images || [],
          meta: { ...(localJob.meta || {}), ...(remoteJob.meta || {}) },
          updatedAt: Date.now()
        };
        setGenerationJobs(previous => previous.map(job => job.id === localJob.id ? updatedJob : job));
        if (updatedJob.status === 'completed') await loadCompletedJobImages(updatedJob);
        if (updatedJob.status === 'failed') setError(updatedJob.error || 'Tạo ảnh không thành công.');
      } catch (err) {
        // 404 can occur briefly if the request was backgrounded while the
        // server was still accepting the upload. Retain and retry this job.
        if (err.status && err.status !== 404) setServerOnline(false);
      }
    }
    const latestCompleted = [...generationJobsRef.current]
      .filter(job => job.status === 'completed')
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (latestCompleted) await loadCompletedJobImages(latestCompleted);
  }, [loadCompletedJobImages]);

  useEffect(() => {
    const restore = () => {
      const latest = [...generationJobsRef.current]
        .filter(job => job.status === 'completed')
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
      if (latest) void loadCompletedJobImages(latest);
      void pollGenerationQueue();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') restore();
    };
    restore();
    const interval = window.setInterval(pollGenerationQueue, 4000);
    window.addEventListener('focus', restore);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', restore);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadCompletedJobImages, pollGenerationQueue]);

  const handleClearImage = () => {
    setImage(null);
    setError(null);
    setMeta(null);
  };

  const handleShutdown = async () => {
    if (!window.confirm('Tắt ComfyUI và proxy server?')) return;
    setIsShuttingDown(true);
    try {
      await shutdownServer();
      // Show success then close
      setTimeout(() => {
        try { window.close(); } catch {}
      }, 1000);
    } catch {
      setIsShuttingDown(false);
      setError('Không thể tắt server.');
    }
  };

  const handleDelete = (filename) => {
    setResults(prev => prev.filter(r => r.filename !== filename));
    setGenerationJobs(previous => previous.map(job => ({
      ...job,
      images: (job.images || []).filter(image => image.filename !== filename)
    })));
  };

  const handleLoadPrompt = ({ prompt: loadedPrompt, denoise: loadedDenoise }) => {
    setPrompt(loadedPrompt);
    if (loadedDenoise != null) setDenoise(loadedDenoise);
  };

  const selectFeature = (feature) => {
    setActiveFeature(feature);
    setIsFeatureMenuOpen(false);
  };

  const isMaskFeature = activeFeature === 'inpaint' || activeFeature === 'reconstruct';
  const isReconstruction = activeFeature === 'reconstruct';

  const handleSubmit = async () => {
    if (serverOnline === false) {
      setError(`Không kết nối được máy AI tại ${API_BASE}. Kiểm tra máy chủ và kết nối riêng.`);
      return;
    }
    if (!image) {
      setError(isMaskFeature ? 'Vui lòng chọn ảnh cần chỉnh sửa.' : 'Vui lòng chọn một ảnh đầu vào.');
      return;
    }
    if (isMaskFeature && !mask) {
      setError('Vui lòng tô vùng cần chỉnh sửa trên ảnh.');
      return;
    }
    if (!prompt.trim()) { setError('Vui lòng nhập chỉ dẫn chỉnh sửa.'); return; }

    const job = {
      id: makeJobId(),
      feature: activeFeature,
      status: 'submitting',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      images: [],
      meta: { denoise, seed: null, steps: null, cfg: null }
    };

    // Persist before upload: if Android backgrounds the app while the server
    // accepts the request, the app can resume polling this same job id.
    setGenerationJobs(previous => {
      const next = [...previous.filter(item => item.status !== 'submitting'), job];
      writeStoredJobs(next);
      return next;
    });
    setError(null);
    setResults([]);
    setMeta(null);

    try {
      const remoteJob = isMaskFeature
        ? await queueInpaintJob({ image, mask, prompt: prompt.trim(), denoise, steps: isReconstruction ? reconstructionSteps : inpaintSteps, growMask, skinToneMatch, jobId: job.id, ...selectedModel })
        : await queueEditJob({ image, prompt: prompt.trim(), denoise, preserveFace, jobId: job.id, ...selectedModel });
      const updatedJob = {
        ...job,
        ...remoteJob,
        images: remoteJob.images || [],
        meta: { ...job.meta, ...(remoteJob.meta || {}) },
        updatedAt: Date.now()
      };
      setGenerationJobs(previous => previous.map(item => item.id === job.id ? updatedJob : item));
      setServerOnline(true);
      if (updatedJob.status === 'completed') await loadCompletedJobImages(updatedJob);
    } catch (err) {
      replaceGenerationJob(job.id, { status: 'failed', error: err.message || 'Không thể gửi yêu cầu tạo ảnh.' });
      setServerOnline(false);
      setError(err.message || `Kết nối thất bại. Kiểm tra proxy tại ${API_BASE} đang chạy.`);
    }
  };

  const enrichedResults = results.map((r, i) => ({
    ...r,
    seed:    (i === 0 && meta?.seed)    ? meta.seed    : null,
    denoise: (i === 0 && meta?.denoise) ? meta.denoise : null,
    steps:   (i === 0 && meta?.steps)   ? meta.steps   : null,
    cfg:     (i === 0 && meta?.cfg)     ? meta.cfg     : null,
  }));

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <svg className="brand-icon" viewBox="0 0 32 32" fill="none">
              <rect x="2" y="2" width="28" height="28" rx="6" stroke="currentColor" strokeWidth="2" />
              <circle cx="11" cy="11" r="3" stroke="currentColor" strokeWidth="1.8" />
              <path d="M2 22l9-9 6 6 7-7 6 6" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
            </svg>
            <div className="brand-text">
              <span className="brand-name">Qwen Image Editor</span>
              <span className="brand-sub">ComfyUI Proxy Interface</span>
            </div>
          </div>
          <div className="header-actions">
            <button type="button" className="gallery-header-btn" onClick={() => { setLibraryOpen(true); setIsFeatureMenuOpen(false); }}>Kho ảnh</button>
            <div className="feature-menu-wrap">
              <button
                className="feature-menu-btn"
                onClick={() => setIsFeatureMenuOpen(open => !open)}
                aria-label="Mở danh sách chức năng"
                aria-expanded={isFeatureMenuOpen}
                aria-controls="feature-menu"
                type="button"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="4" y1="6" x2="20" y2="6" />
                  <line x1="4" y1="12" x2="20" y2="12" />
                  <line x1="4" y1="18" x2="20" y2="18" />
                </svg>
              </button>
              {isFeatureMenuOpen && (
                <div className="feature-menu" id="feature-menu">
                  <button className={`feature-menu-item ${activeFeature === 'edit' ? 'active' : ''}`} onClick={() => selectFeature('edit')} type="button">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="3" width="18" height="18" rx="2" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <path d="m21 15-5-5L5 21" />
                    </svg>
                    <span><strong>Chỉnh sửa ảnh</strong><small>Img2img</small></span>
                    {activeFeature === 'edit' && <span className="feature-current">Đang dùng</span>}
                  </button>
                  <button className={`feature-menu-item ${activeFeature === 'inpaint' ? 'active' : ''}`} onClick={() => selectFeature('inpaint')} type="button">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 19l7-7 3 3-7 7-3-3z" />
                      <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                      <path d="M2 2l7.586 7.586" />
                      <circle cx="11" cy="11" r="2" />
                    </svg>
                    <span><strong>Tô vùng cần sửa</strong><small>Inpaint</small></span>
                    {activeFeature === 'inpaint' && <span className="feature-current">Đang dùng</span>}
                  </button>
                  <button className={`feature-menu-item ${activeFeature === 'reconstruct' ? 'active' : ''}`} onClick={() => selectFeature('reconstruct')} type="button">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M4 8V5a1 1 0 0 1 1-1h3" />
                      <path d="M20 8V5a1 1 0 0 0-1-1h-3" />
                      <path d="M4 16v3a1 1 0 0 0 1 1h3" />
                      <path d="M20 16v3a1 1 0 0 1-1 1h-3" />
                      <path d="M8 12h8M12 8v8" />
                    </svg>
                    <span><strong>Tái tạo vùng lớn</strong><small>Vùng trang phục, vật thể lớn</small></span>
                    {activeFeature === 'reconstruct' && <span className="feature-current">Đang dùng</span>}
                  </button>
                  <button type="button" className={`feature-menu-item ${activeFeature === 'chat' ? 'active' : ''}`} onClick={() => selectFeature('chat')}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 4h16v12H9l-5 4z" /></svg>
                    <span><strong>Chat chỉnh ảnh</strong><small>Lịch sử và kho ảnh</small></span>
                    {activeFeature === 'chat' && <span className="feature-current">Đang dùng</span>}
                  </button>
                  <button className="feature-menu-item" type="button" onClick={() => { setConnectionOpen(true); setIsFeatureMenuOpen(false); }}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 20h.01M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M9 7h6" /></svg>
                    <span><strong>Kết nối máy AI</strong><small>URL Tailscale riêng tư</small></span>
                  </button>
                  <div className="feature-menu-item disabled" aria-disabled="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="5" y="5" width="14" height="14" rx="2" />
                      <path d="M9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M17 9h4M3 15h4M17 15h4" />
                    </svg>
                    <span><strong>Mở rộng ảnh</strong><small>Outpainting</small></span>
                    <span className="feature-soon">Sắp có</span>
                  </div>
                </div>
              )}
            </div>
            <button
              className="shutdown-btn"
              onClick={handleShutdown}
              disabled={isShuttingDown}
              type="button"
            >
              {isShuttingDown ? 'Đang tắt…' : 'Tắt server'}
            </button>
          </div>
        </div>
      </header>

      {libraryOpen && <ImageLibrary onClose={() => setLibraryOpen(false)} onDeleted={handleDelete} />}
      {connectionOpen && <ServerConnection onClose={() => setConnectionOpen(false)} />}
      <main className="app-main">
        {activeFeature === 'chat' ? <ImageChat /> : <aside className="control-panel">
          {isMaskFeature ? (
            <InpaintPanel
              mode={isReconstruction ? 'reconstruct' : 'inpaint'}
              image={image}
              mask={mask}
              brushSize={brushSize}
              growMask={growMask}
              steps={isReconstruction ? reconstructionSteps : inpaintSteps}
              skinToneMatch={skinToneMatch}
              selectedModel={selectedModel}
              onImageChange={setImage}
              onImageClear={handleClearImage}
              onMaskChange={setMask}
              onBrushSizeChange={setBrushSize}
              onGrowMaskChange={setGrowMask}
              onSkinToneMatchChange={setSkinToneMatch}
              onStepsChange={isReconstruction ? setReconstructionSteps : setInpaintSteps}
              onModelChange={setSelectedModel}
              prompt={prompt}
              onPromptChange={setPrompt}
              denoise={denoise}
              onDenoiseChange={setDenoise}
              onLoadPrompt={handleLoadPrompt}
              resultSlot={(isLoading || error || enrichedResults.length > 0) ? (
                <section className="result-panel inpaint-result" aria-label="Kết quả chỉnh sửa vùng tô">
                  <div className="stage-label">Kết quả chỉnh sửa</div>
                  <ResultViewer
                    results={enrichedResults}
                    isLoading={isLoading}
                    error={error}
                    apiBase={API_BASE}
                    onDelete={handleDelete}
                    comparison={false}
                  />
                </section>
              ) : null}
            />
          ) : (
            <>
              <div className="workflow-heading">
                <span>Chỉnh sửa ảnh</span>
                <small>Chọn ảnh, mô tả thay đổi, rồi tạo kết quả.</small>
              </div>
              <div className="visual-stage" aria-label="Ảnh đầu vào và ảnh tạo ra">
                <div className="source-stage">
                  <ImageUpload image={image} onImageChange={setImage} onClear={handleClearImage} />
                </div>
                <section className="result-panel embedded-result" aria-label="Ảnh tạo ra">
                  <div className="stage-label">Ảnh tạo ra</div>
                  <ResultViewer
                    results={enrichedResults}
                    isLoading={isLoading}
                    error={error}
                    apiBase={API_BASE}
                    onDelete={handleDelete}
                    comparison={false}
                  />
                </section>
              </div>
              <PromptInput prompt={prompt} onPromptChange={setPrompt} />
              <DenoiseSlider denoise={denoise} onDenoiseChange={setDenoise} />
              <label className="face-preserve-control">
                <input
                  type="checkbox"
                  checked={preserveFace}
                  onChange={(event) => setPreserveFace(event.target.checked)}
                />
                <span className="face-preserve-switch" aria-hidden="true" />
                <span>
                  <strong>Giữ khuôn mặt gần đúng</strong>
                  <small>Ưu tiên giữ nhận diện khuôn mặt từ ảnh gốc</small>
                </span>
              </label>
              <details className="advanced-options">
                <summary>Tùy chọn mô hình</summary>
                <ModelSelector value={selectedModel} onChange={setSelectedModel} />
              </details>
              <SavedPromptsManager currentPrompt={prompt} currentDenoise={denoise} onLoad={handleLoadPrompt} />
            </>
          )}
          <div className="mobile-action-dock">
            <button
              className={`submit-btn ${isLoading ? 'loading' : ''}`}
              onClick={handleSubmit}
              disabled={isLoading || serverOnline === false || !image || !prompt.trim() || (isMaskFeature && !mask)}
              type="button"
            >
              {isLoading ? (
                <>
                  <span className="btn-spinner" />
                  Đang xử lý…
                </>
              ) : (
                <>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polygon points="5 3 19 12 5 21 5 3" fill="currentColor" stroke="none" />
                  </svg>
                  {isMaskFeature ? (isReconstruction ? 'Tái tạo vùng đã tô' : 'Tô vùng & tạo ảnh') : 'Tạo ảnh'}
                </>
              )}
            </button>
            <button className="server-status" onClick={refreshServerStatus} type="button" aria-label="Kiểm tra kết nối máy AI">
              <span className={`server-status-dot ${serverOnline === true ? 'online' : serverOnline === false ? 'offline' : 'checking'}`} />
              {serverOnline === true ? 'Máy AI đã sẵn sàng' : serverOnline === false ? `Không kết nối ${API_BASE}` : 'Đang kiểm tra máy AI…'}
            </button>
          </div>
        </aside>}

      </main>
    </div>
  );
}
