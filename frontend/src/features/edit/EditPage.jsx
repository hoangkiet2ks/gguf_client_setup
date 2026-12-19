import ImageUpload from '../../shared/components/ImageUpload';
import QuickPresets from '../../shared/components/QuickPresets';
import ResultViewer from '../../shared/components/ResultViewer';
import PromptInput from '../../shared/components/PromptInput';
import DenoiseSlider from '../../shared/components/DenoiseSlider';
import ModelSelector, { isQwen21 } from '../../shared/components/ModelSelector';
import SavedPromptsManager from '../../shared/components/SavedPromptsManager';
import { API_BASE } from '../../shared/network/api';
export default function EditPage({ editor }) {
    const { image, setImage, prompt, denoise, setDenoise, preserveFace, setPreserveFace, isLoading, error, selectedModel, setSelectedModel, handleClearImage, handleDelete, handleLoadPrompt, handlePromptChange, intentSlot, enrichedResults } = editor;
    return (<>
              <div className="workflow-heading">
                <span>Chỉnh sửa ảnh</span>
                <small>Chọn ảnh, mô tả thay đổi, rồi tạo kết quả.</small>
              </div>
              <div className="visual-stage" aria-label="Ảnh đầu vào và ảnh tạo ra">
                <div className="source-stage">
                  <ImageUpload image={image} onImageChange={setImage} onClear={handleClearImage}/>
                </div>
                <section className="result-panel embedded-result" aria-label="Ảnh tạo ra">
                  <div className="stage-label">Ảnh tạo ra</div>
                  <ResultViewer results={enrichedResults} isLoading={isLoading} error={error} apiBase={API_BASE} onDelete={handleDelete} comparison={false}/>
                </section>
              </div>
              <PromptInput prompt={prompt} onPromptChange={handlePromptChange}/>
              <QuickPresets value={{ prompt, denoise, unetName: selectedModel.unet }} apply={p => {
                handlePromptChange(p.prompt); setDenoise(p.denoise); setSelectedModel({ ...selectedModel, unet: p.unetName || '' });
              }}/>
              <details className="settings-accordion">
                <summary>
                  <div className="settings-summary-left">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="3"/>
                      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>
                    </svg>
                    <span>Cài đặt & Tùy chỉnh thông số</span>
                  </div>
                  <span className="settings-summary-badge">{isQwen21(selectedModel.unet) ? 'Qwen 2.1 · Turbo 4' : 'Cường độ: ' + Math.round(denoise * 100) + '%'}{preserveFace ? ' · Giữ mặt ON' : ''}</span>
                </summary>
                <div className="settings-accordion-content">
                  {!isQwen21(selectedModel.unet) && <DenoiseSlider denoise={denoise} onDenoiseChange={setDenoise}/>}
                  {intentSlot}
                  <label className="face-preserve-control">
                    <input type="checkbox" checked={preserveFace} onChange={(event) => setPreserveFace(event.target.checked)}/>
                    <span className="face-preserve-switch" aria-hidden="true"/>
                    <span>
                      <strong>Giữ khuôn mặt gần đúng</strong>
                      <small>Ưu tiên giữ nhận diện khuôn mặt từ ảnh gốc</small>
                    </span>
                  </label>
                  <details className="advanced-options">
                    <summary>Tùy chọn mô hình</summary>
                    <ModelSelector value={selectedModel} onChange={setSelectedModel}/>
                  </details>
                  <SavedPromptsManager currentPrompt={prompt} currentDenoise={denoise} onLoad={handleLoadPrompt}/>
                </div>
              </details>
            </>);
}
