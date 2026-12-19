import { defaultEditModel, OMNI } from '../shared/editModel';
import { useState, useEffect, useRef, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { refreshGallery } from '../shared/network/queryClient';
import { useJobEvents } from '../shared/jobs/JobEvents';
import PromptIntentPlan from '../shared/components/PromptIntentPlan';
import { API_BASE, checkServerStatus, queueEditJob, queueInpaintJob, getGenerationJob, fetchOutputImage, resolvePromptIntent, shutdownServer } from '../shared/network/api';
import { buildFaceUncoverPrompt } from '../features/face-uncover/faceUncover.mjs';

const JOB_STORAGE_KEY = 'qwen-image-editor:generation-jobs:v1';
const ACTIVE_JOB_STATUSES = ['submitting', 'queued', 'processing'];
const POLLABLE_JOB_STATUSES = [...ACTIVE_JOB_STATUSES, 'waiting_connection'];
const JOB_LOOKUP_GRACE_MS = 30 * 1000;
const JOB_RECOVERY_TIMEOUT_MS = 10 * 60 * 1000;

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

export default function useEditorController() {
  const { connected: liveProgress } = useJobEvents();
  const [image, setImage] = useState(null);
  const [mask, setMask] = useState(null);
  const [brushSize, setBrushSize] = useState(20);
  const [growMask, setGrowMask] = useState(6);
  const [skinToneMatch, setSkinToneMatch] = useState(true);
  const [poseReference, setPoseReference] = useState(null);
  const [faceReference, setFaceReference] = useState(null);
  const [faceProtection, setFaceProtection] = useState(null);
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
  const [intentPlan, setIntentPlan] = useState(null);
  const [appliedIntentPlan, setAppliedIntentPlan] = useState(null);
  const [isResolvingIntent, setIsResolvingIntent] = useState(false);
  const [targetScope, setTargetScope] = useState('single');
  useEffect(() => {
    if (!isFeatureMenuOpen) return;
    const closeOutside = event => {
      if (!event.target.closest('.sidebar-drawer, .sidebar-toggle')) setIsFeatureMenuOpen(false);
    };
    const closeEscape = event => { if (event.key === 'Escape') setIsFeatureMenuOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeEscape); };
  }, [isFeatureMenuOpen]);
  const [selectedModel, setSelectedModel] = useState(defaultEditModel);
  const [serverOnline, setServerOnline] = useState(null);
  const [generationJobs, setGenerationJobs] = useState(readStoredJobs);

  const prevImageRef = useRef(null);
  const generationJobsRef = useRef(generationJobs);
  const renderedJobRef = useRef('');

  useEffect(() => {
    generationJobsRef.current = generationJobs;
    writeStoredJobs(generationJobs);
    // A job waiting for the PC/server to reconnect must not lock the create
    // button forever. It remains pollable in the background and can recover.
    setIsLoading(generationJobs.some(job => ACTIVE_JOB_STATUSES.includes(job.status)));
  }, [generationJobs]);

  // Trạng thái máy AI: hỏi mỗi 15 s khi app đang hiển thị (TanStack Query tự dừng khi ẩn).
  const serverStatus = useQuery({ queryKey: ['server-status'], queryFn: checkServerStatus, refetchInterval: 15000 });
  const refetchServerStatus = serverStatus.refetch;
  useEffect(() => {
    if (serverStatus.data !== undefined) setServerOnline(serverStatus.data);
  }, [serverStatus.data, serverStatus.dataUpdatedAt]);
  const refreshServerStatus = useCallback(async () => {
    const result = await refetchServerStatus();
    if (result.data !== undefined) setServerOnline(result.data);
  }, [refetchServerStatus]);

  // Clear results only when a NEW image file replaces the old one,
  // NOT when the user presses X (which sets image to null).
  useEffect(() => {
    if (image !== null && prevImageRef.current !== image) {
      setResults([]);
      setError(null);
      setMeta(null);
      setMask(null);
      setFaceProtection(null);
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
      void refreshGallery();
      setMeta(job.meta || null);
      setError(null);
    } catch {
      // Keep the completed record. Network access can be unavailable while the
      // WebView wakes up; visibility/focus will retry without losing the job.
    }
  }, []);

  const pollGenerationQueue = useCallback(async () => {
    const pending = generationJobsRef.current.filter(job => POLLABLE_JOB_STATUSES.includes(job.status));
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
        // server was still accepting the upload. After the grace period, keep
        // polling without leaving the main action button spinning forever.
        const jobAge = Date.now() - (localJob.createdAt || localJob.updatedAt || Date.now());
        if (jobAge >= JOB_RECOVERY_TIMEOUT_MS) {
          replaceGenerationJob(localJob.id, {
            status: 'failed',
            error: 'Tác vụ cũ không còn phản hồi. Bạn có thể tạo ảnh lại.'
          });
          setError('Tác vụ cũ không còn phản hồi. Bạn có thể tạo ảnh lại.');
          continue;
        }

        const connectionFailed = !err.status || err.status !== 404;
        if (connectionFailed) setServerOnline(false);
        if (connectionFailed || jobAge >= JOB_LOOKUP_GRACE_MS) {
          if (localJob.status !== 'waiting_connection') {
            replaceGenerationJob(localJob.id, {
              status: 'waiting_connection',
              error: connectionFailed
                ? 'Mất kết nối máy AI. Tác vụ sẽ được kiểm tra lại khi kết nối trở lại.'
                : 'Không tìm thấy tác vụ trên server. App vẫn đang kiểm tra lại.'
            });
          }
          if (connectionFailed) {
            setError(`Mất kết nối máy AI tại ${API_BASE}. Nút tạo ảnh đã được mở lại.`);
          }
        }
      }
    }
    const latestCompleted = [...generationJobsRef.current]
      .filter(job => job.status === 'completed')
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    if (latestCompleted) await loadCompletedJobImages(latestCompleted);
  }, [loadCompletedJobImages, replaceGenerationJob]);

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
    window.addEventListener('focus', restore);
    window.addEventListener('pageshow', restore);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('focus', restore);
      window.removeEventListener('pageshow', restore);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadCompletedJobImages, pollGenerationQueue]);

  // Hỏi tiến độ tạo ảnh mỗi 4 s chỉ khi còn tác vụ đang chạy; không còn gì thì không gửi request nào.
  // Khi quay lại app, listener focus/visibility ở trên đã hỏi ngay nên tắt refetchOnWindowFocus để khỏi hỏi đôi.
  const hasPollableJobs = generationJobs.some(job => POLLABLE_JOB_STATUSES.includes(job.status));
  useQuery({
    queryKey: ['generation-poll'],
    queryFn: async () => { await pollGenerationQueue(); return Date.now(); },
    enabled: hasPollableJobs,
    refetchInterval: liveProgress ? 30000 : 4000,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  });

  const handleClearImage = () => {
    setImage(null);
    setError(null);
    setMeta(null);
  };

  const handleShutdown = async () => {
    if (!window.confirm('Dừng máy chủ ImageGen? ComfyUI vẫn chạy.')) return;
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
    setIntentPlan(null);
    setAppliedIntentPlan(null);
    if (loadedDenoise != null) setDenoise(loadedDenoise);
  };

  const selectFeature = (feature) => {
    setLibraryOpen(false);
    setActiveFeature(feature);
    setIntentPlan(null);
    setAppliedIntentPlan(null);
    if (feature === 'uncover-face') {
      setPrompt('Xoá toàn bộ điện thoại. Dựng khuôn mặt rõ nét theo ảnh mặt mẫu nếu có, giữ phong cách ảnh chụp và bàn tay gốc.');
      setDenoise(0.72);
      setInpaintSteps(4);
      setGrowMask(6);
    }
    if (feature === 'pose' && !prompt.trim()) setPrompt('Đổi tư thế nhân vật theo ảnh tham chiếu, giữ khuôn mặt, trang phục và bối cảnh gốc.');
    setIsFeatureMenuOpen(false);
  };

  const isMaskFeature = activeFeature === 'inpaint' || activeFeature === 'reconstruct' || activeFeature === 'uncover-face' || activeFeature === 'pose';
  const isReconstruction = activeFeature === 'reconstruct';
  const isFaceUncover = activeFeature === 'uncover-face';
  const isPose = activeFeature === 'pose';

  const handlePromptChange = (value) => {
    setPrompt(value);
    setIntentPlan(null);
    setAppliedIntentPlan(null);
  };

  const handleResolveIntent = async () => {
    if (!prompt.trim()) {
      setError('Nhập mô tả chỉnh sửa trước khi phân tích.');
      return;
    }
    setIsResolvingIntent(true);
    try {
      const plan = await resolvePromptIntent(prompt, activeFeature, targetScope);
      setIntentPlan(plan);
      setAppliedIntentPlan(null);
      setError(null);
    } catch (err) {
      setError(err.message || 'Không thể phân tích yêu cầu chỉnh sửa.');
    } finally {
      setIsResolvingIntent(false);
    }
  };

  const handleApplyIntent = () => {
    if (!intentPlan) return;
    const { parameters } = intentPlan;
    // Màn hình 'Tái tạo vùng lớn' đã bỏ: gợi ý reconstruct/scene đều chuyển sang Tô vùng.
    const recommendedFeature = ['scene', 'reconstruct'].includes(intentPlan.recommendedFeature) ? 'inpaint' : intentPlan.recommendedFeature;
    setDenoise(parameters.denoise);
    setGrowMask(parameters.growMask);
    setSkinToneMatch(Boolean(parameters.skinToneMatch));
    if (recommendedFeature === 'inpaint') setInpaintSteps(parameters.steps);
    if (recommendedFeature && recommendedFeature !== activeFeature) setActiveFeature(recommendedFeature);
    setAppliedIntentPlan(intentPlan);
  };

  const handleTargetScopeChange = (scope) => {
    setTargetScope(scope);
    setIntentPlan(null);
    setAppliedIntentPlan(null);
  };

  const intentSlot = (
    <PromptIntentPlan
      plan={intentPlan}
      targetScope={targetScope}
      isApplied={appliedIntentPlan === intentPlan}
      loading={isResolvingIntent}
      onScopeChange={handleTargetScopeChange}
      onResolve={handleResolveIntent}
      onApply={handleApplyIntent}
    />
  );

  const submitGeneration = async ({ inputImage, inputMask, inputPrompt, feature = activeFeature, sceneIntegration = [], denoiseOverride, stepsOverride, growMaskOverride, skinToneMatchOverride, negativePromptOverride }) => {
    const usesMask = feature === 'inpaint' || feature === 'reconstruct' || feature === 'studio' || feature === 'pose';
    const usesReconstruction = feature === 'reconstruct';
    const usesSceneIntegration = feature === 'studio';
    if (serverOnline === false) {
      setError(`Không kết nối được máy AI tại ${API_BASE}. Kiểm tra máy chủ và kết nối riêng.`);
      return;
    }
    if (!inputImage) {
      setError(usesMask ? 'Vui lòng chọn ảnh cần chỉnh sửa.' : 'Vui lòng chọn một ảnh đầu vào.');
      return;
    }
    if (usesMask && !inputMask) {
      setError('Vui lòng tô vùng cần chỉnh sửa trên ảnh.');
      return;
    }
    if (feature === 'pose' && !poseReference?.file) {
      setError('Chọn một tư thế tham chiếu trước khi tạo ảnh.');
      return;
    }
    if (!inputPrompt.trim()) { setError('Vui lòng nhập chỉ dẫn chỉnh sửa.'); return; }

    // Mask-only tools use the existing Rapid workflow, without changing the edit selection.
    const requestModel = feature !== 'edit' && selectedModel.unet === OMNI ? {} : selectedModel;
    const job = {
      id: makeJobId(),
      feature,
      status: 'submitting',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      images: [],
      meta: { denoise: denoiseOverride ?? denoise, seed: null, steps: null, cfg: null }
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
      const useAppliedPlan = feature !== 'studio' && feature !== 'pose' && feature !== 'uncover-face' && inputPrompt === prompt && Boolean(appliedIntentPlan);
      const finalPrompt = feature === 'uncover-face' ? buildFaceUncoverPrompt(inputPrompt, Boolean(faceReference)) : useAppliedPlan ? appliedIntentPlan.expandedPrompt : inputPrompt.trim();
      const negativePrompt = negativePromptOverride ?? (useAppliedPlan ? appliedIntentPlan.negativePrompt : '');
      const requestDenoise = denoiseOverride ?? denoise;
      const requestSteps = stepsOverride ?? (usesReconstruction ? reconstructionSteps : inpaintSteps);
      const requestGrowMask = growMaskOverride ?? growMask;
      const requestSkinToneMatch = feature === 'uncover-face' ? false : skinToneMatchOverride ?? skinToneMatch;
      const remoteJob = usesMask
        ? await queueInpaintJob({ image: inputImage, mask: inputMask, editMode: feature, protectionMask: feature === 'uncover-face' ? faceProtection : null, faceReference: feature === 'uncover-face' ? faceReference : null, poseReference: feature === 'pose' ? poseReference.file : null, poseLabel: feature === 'pose' ? poseReference.label : '', prompt: finalPrompt, negativePrompt, denoise: requestDenoise, steps: requestSteps, growMask: requestGrowMask, skinToneMatch: requestSkinToneMatch, sceneIntegration: usesSceneIntegration ? sceneIntegration : [], jobId: job.id, ...requestModel })
        : await queueEditJob({ image: inputImage, editMode: feature, faceReference: feature === 'uncover-face' ? faceReference : null, steps: feature === 'uncover-face' ? requestSteps : undefined, prompt: finalPrompt, negativePrompt, denoise: requestDenoise, preserveFace: feature === 'uncover-face' ? false : preserveFace, jobId: job.id, ...requestModel });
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
      const connectionFailed = !err.status;
      replaceGenerationJob(job.id, {
        status: connectionFailed ? 'waiting_connection' : 'failed',
        error: connectionFailed
          ? 'Máy AI chưa phản hồi. App sẽ tự kiểm tra lại tác vụ này.'
          : (err.message || 'Không thể gửi yêu cầu tạo ảnh.')
      });
      if (connectionFailed) setServerOnline(false);
      setError(connectionFailed
        ? `Máy AI chưa phản hồi tại ${API_BASE}. Nút tạo ảnh đã được mở lại.`
        : (err.message || `Kết nối thất bại. Kiểm tra proxy tại ${API_BASE} đang chạy.`));
    }
  };

  const handleSubmit = () => submitGeneration({
    inputImage: image,
    inputMask: mask,
    inputPrompt: prompt,
    feature: activeFeature
  });

  const handleStudioApply = ({ image: composedImage, mask: composedMask, prompt: studioPrompt, sceneFixes: selectedFixes, strength = 0.55 }) => {
    setImage(composedImage);
    setMask(composedMask);
    setPrompt(studioPrompt);
    setActiveFeature('studio');
    return submitGeneration({
      inputImage: composedImage,
      inputMask: composedMask,
      inputPrompt: studioPrompt,
      feature: 'studio',
      sceneIntegration: selectedFixes,
      denoiseOverride: strength,
      stepsOverride: 6,
      growMaskOverride: 5,
      skinToneMatchOverride: false,
      negativePromptOverride: 'pasted cutout, unchanged foreground lighting, hard edge, halo, bright fringe, floating object, flat black shadow, visible text, watermark'
    });
  };

  const enrichedResults = results.map((r, i) => ({
    ...r,
    seed:    (i === 0 && meta?.seed)    ? meta.seed    : null,
    denoise: (i === 0 && meta?.denoise) ? meta.denoise : null,
    steps:   (i === 0 && meta?.steps)   ? meta.steps   : null,
    cfg:     (i === 0 && meta?.cfg)     ? meta.cfg     : null,
  }));

  const pendingJob = generationJobs.find(job => POLLABLE_JOB_STATUSES.includes(job.status));
  return {
    activeJobFeature: pendingJob?.feature,
    activePromptId: pendingJob?.promptId,
    image,
    setImage,
    prompt,
    denoise,
    setDenoise,
    preserveFace,
    setPreserveFace,
    isLoading,
    error,
    selectedModel,
    setSelectedModel,
    handleClearImage,
    handleDelete,
    handleLoadPrompt,
    handlePromptChange,
    intentSlot,
    enrichedResults,
    serverOnline,
    handleStudioApply,
    mask,
    setMask,
    brushSize,
    setBrushSize,
    growMask,
    setGrowMask,
    skinToneMatch,
    setSkinToneMatch,
    poseReference,
    setPoseReference,
    faceReference,
    setFaceReference,
    faceProtection,
    setFaceProtection,
    inpaintSteps,
    setInpaintSteps,
    reconstructionSteps,
    setReconstructionSteps,
    isReconstruction,
    isFaceUncover,
    refreshServerStatus,
    isMaskFeature,
    isPose,
    handleSubmit,
    activeFeature,
    isShuttingDown,
    isFeatureMenuOpen,
    setIsFeatureMenuOpen,
    setLibraryOpen,
    setConnectionOpen,
    handleShutdown,
    selectFeature,
    libraryOpen,
    connectionOpen
  };
}
