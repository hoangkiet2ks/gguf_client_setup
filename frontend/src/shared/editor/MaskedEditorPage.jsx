import InpaintPanel from './InpaintPanel';
import ResultViewer from '../components/ResultViewer';
import { API_BASE } from '../network/api';

export default function MaskedEditorPage({ editor, mode, referenceSlot }) {
  const {
    image, setImage, mask, setMask, brushSize, setBrushSize,
    growMask, setGrowMask, skinToneMatch, setSkinToneMatch,
    poseReference, faceReference, setFaceReference, faceProtection, setFaceProtection,
    inpaintSteps, setInpaintSteps, reconstructionSteps, setReconstructionSteps,
    prompt, denoise, setDenoise, isLoading, error, selectedModel, setSelectedModel,
    handleClearImage, handleDelete, handleLoadPrompt, handlePromptChange,
    intentSlot, enrichedResults,
  } = editor;
  const isReconstruction = mode === 'reconstruct';
  const isFaceUncover = mode === 'uncover-face';

  return (
    <InpaintPanel
      mode={mode}
      image={image}
      mask={mask}
      brushSize={brushSize}
      growMask={growMask}
      steps={isReconstruction ? reconstructionSteps : inpaintSteps}
      skinToneMatch={skinToneMatch}
      poseReference={poseReference}
      referenceSlot={referenceSlot}
      faceReference={faceReference}
      protectionMask={faceProtection}
      onProtectionChange={setFaceProtection}
      onFaceReferenceChange={setFaceReference}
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
      onPromptChange={handlePromptChange}
      denoise={denoise}
      onDenoiseChange={setDenoise}
      onLoadPrompt={handleLoadPrompt}
      intentSlot={isFaceUncover ? null : intentSlot}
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
  );
}
