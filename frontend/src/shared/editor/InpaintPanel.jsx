import ImageUpload from '../components/ImageUpload';
import PromptInput from '../components/PromptInput';
import DenoiseSlider from '../components/DenoiseSlider';
import MaskEditor from '../components/MaskEditor';
import SavedPromptsManager from '../components/SavedPromptsManager';
import ModelSelector from '../components/ModelSelector';

/**
 * Combined panel for the Inpaint workflow.
 *  1. Choose image
 *  2. Paint mask on the image
 *  3. Describe what to change
 *  4. Adjust denoise
 */
export default function InpaintPanel({
  mode = 'inpaint',
  image,
  mask,
  brushSize,
  growMask,
  steps,
  skinToneMatch,
  poseReference,
  faceReference,
  protectionMask,
  onProtectionChange,
  onFaceReferenceChange,
  referenceSlot,
  selectedModel,
  onImageChange,
  onImageClear,
  onMaskChange,
  onBrushSizeChange,
  onGrowMaskChange,
  onSkinToneMatchChange,
  sceneFixes = [],
  onSceneFixesChange,
  onStepsChange,
  onModelChange,
  prompt,
  onPromptChange,
  denoise,
  onDenoiseChange,
  onLoadPrompt,
  intentSlot,
  resultSlot
}) {
  const isReconstruction = mode === 'reconstruct';
  const isSceneIntegration = mode === 'scene';
  const isPose = mode === 'pose';
  const isFaceUncover = mode === 'uncover-face';
  const title = isFaceUncover ? 'Xoá vật thể che mặt' : isPose ? 'Đổi tư thế theo ảnh ref' : isSceneIntegration ? 'Hòa ảnh ghép vào nền' : isReconstruction ? 'Tái tạo vùng lớn' : 'Tô vùng cần sửa';
  const description = isFaceUncover
    ? 'Chọn ảnh gốc và ảnh mặt tham chiếu, nhập yêu cầu rồi bấm chạy. App tự tìm điện thoại che mặt, sửa vùng nhỏ và giữ phần còn lại của ảnh gốc. Hiện hỗ trợ một người với một điện thoại; không cần căn mặt hay tô vùng.'
    : isSceneIntegration
    ? 'Làm cho nhân vật và môi trường cùng một cảnh: khớp viền, ánh sáng, bóng và texture.'
    : isPose
    ? 'Chọn một tư thế REF-02 và tô vùng cơ thể cần dựng lại trên ảnh gốc.'
    : isReconstruction
    ? 'Tô vùng trang phục hoặc vật thể lớn cần tái tạo. Vùng ngoài nét tô được ưu tiên giữ nguyên.'
    : 'Chỉ vùng tô màu sẽ được AI thay đổi. Phần còn lại được giữ nguyên.';
  const stepOptions = isReconstruction
    ? [[4, 'Ít'], [6, 'Trung bình'], [8, 'Nhiều']]
    : [[4, 'Ít'], [6, 'Trung bình'], [8, 'Nhiều']];
  const sceneFixOptions = [
    ['edge', 'Viền & tóc', 'Mép nhân vật hòa tự nhiên với nền'],
    ['lighting', 'Ánh sáng & màu', 'Khớp tông và hướng sáng của cảnh'],
    ['shadow', 'Bóng tiếp xúc', 'Không bị cảm giác lơ lửng'],
    ['texture', 'Độ nét & texture', 'Khớp hạt ảnh và chi tiết bề mặt']
  ];

  const toggleSceneFix = (value) => {
    if (!onSceneFixesChange) return;
    onSceneFixesChange(sceneFixes.includes(value)
      ? sceneFixes.filter(item => item !== value)
      : [...sceneFixes, value]);
  };

  return (
    <div className="inpaint-panel">
      <div className={`inpaint-header ${isReconstruction ? 'reconstruction-header' : ''}`}>
        <div>
          <span className="inpaint-badge">{title}</span>
          <p>{description}</p>
        </div>
        <span className="inpaint-shield" aria-hidden="true">✦</span>
      </div>

      <ol className="inpaint-steps" aria-label="Các bước tạo ảnh">
        <li className={image ? 'done' : 'active'}><span>1</span> Chọn ảnh</li>
        {isPose && <li className={poseReference ? 'done' : image ? 'active' : ''}><span>2</span> Chọn tư thế</li>}
        <li className={mask ? 'done' : image ? 'active' : ''}><span>{isPose ? 3 : 2}</span> {isFaceUncover ? 'Nhập yêu cầu' : 'Tô vùng'}</li>
        <li className={(isFaceUncover ? image : mask) && prompt.trim() && (!isPose || poseReference) ? 'done' : (isFaceUncover ? image : mask) ? 'active' : ''}><span>{isPose ? 4 : 3}</span> Tạo ảnh</li>
      </ol>

      {isPose && referenceSlot}
      {isFaceUncover && <ImageUpload
        image={faceReference}
        onImageChange={onFaceReferenceChange}
        onClear={() => onFaceReferenceChange(null)}
        label="Ảnh mặt tham chiếu (tuỳ chọn)"
        hint="Chọn ảnh mặt rõ nét. AI dùng ảnh này làm tham chiếu, không cần căn chỉnh thủ công."
      />}

      {!image ? (
        <ImageUpload
          image={image}
          onImageChange={onImageChange}
          onClear={() => {
            onImageClear();
          }}
          label="Ảnh cần chỉnh sửa"
        />
      ) : (
        <>
          <div className="inpaint-image-bar">
            <span className="section-label">Vùng cần chỉnh sửa</span>
          <div className="inpaint-image-bar-row">
            <img
              src={URL.createObjectURL(image)}
              alt="source"
              className="inpaint-image-thumb"
            />
            <button
              type="button"
              className="secondary-btn"
              onClick={() => {
                onImageClear();
              }}
            >
              Đổi ảnh
            </button>
          </div>
          </div>

          {!isFaceUncover && <>
          <MaskEditor
            image={image}
            mask={mask}
            onMaskChange={onMaskChange}
            brushSize={brushSize}
            onBrushSize={onBrushSizeChange}
          />

          {isFaceUncover && <div className="reconstruction-guide" role="note">
            <span aria-hidden="true">i</span>
            <p><strong>Tô kín điện thoại, cả mép trên và đáy, cùng phần mặt cần dựng lại.</strong> Khi dùng mặt mẫu, tô cả những nét mặt cũ muốn thay để tránh trộn hai khuôn mặt. Vùng chưa tô sẽ không được xoá. Không tô tóc, cổ hoặc trang phục nếu không muốn đổi. Trong vùng bảo vệ, chỉ tô sát bàn tay và ngón tay, tránh giữ nhầm viền điện thoại.</p>
          </div>}

          {isFaceUncover && <details className="advanced-options">
            <summary>Bảo vệ bàn tay / chi tiết gốc{protectionMask ? ' · Đã tô' : ''}</summary>
            <p>Trong khung này, tô phần bàn tay và ngón tay đang nhìn thấy mà bạn muốn giữ nguyên. Vùng bảo vệ được ưu tiên hơn vùng sửa, kể cả khi mở rộng mép. Phần tay bị điện thoại che khuất vẫn cần AI tái tạo.</p>
            <MaskEditor image={image} mask={protectionMask} onMaskChange={onProtectionChange}
              brushSize={brushSize} onBrushSize={onBrushSizeChange} />
          </details>}

          {isReconstruction && (
            <div className="reconstruction-guide" role="note">
              <span aria-hidden="true">i</span>
              <p><strong>Mẹo để giữ dáng tự nhiên:</strong> tô trùm toàn bộ chi tiết cần thay, nhưng tránh lấn sang mặt, bàn tay hoặc mép cơ thể nếu các vùng đó không cần đổi. Dùng “Phóng to để tô chi tiết” để xử lý phần giáp ranh.</p>
            </div>
          )}

          {isPose && <div className="reconstruction-guide" role="note">
            <span aria-hidden="true">i</span>
            <p>Tô toàn bộ thân và các chi cần đổi tư thế, kể cả vị trí mới dự kiến. Nếu muốn giữ nguyên khuôn mặt, để mặt ngoài vùng tô. Đổi vị trí đầu có thể cần tô cả đầu và chỉnh lại mặt ở lượt sau.</p>
          </div>}

          {isSceneIntegration && (
            <section className="scene-integration-guide" aria-label="Thiết lập hòa ảnh ghép">
              <div>
                <strong>AI cần xử lý gì?</strong>
                <small>Chọn các lỗi bạn đang thấy trong ảnh ghép.</small>
              </div>
              <div className="scene-fix-grid">
                {sceneFixOptions.map(([value, label, help]) => (
                  <button
                    key={value}
                    type="button"
                    className={sceneFixes.includes(value) ? 'active' : ''}
                    onClick={() => toggleSceneFix(value)}
                    aria-pressed={sceneFixes.includes(value)}
                  >
                    <strong>{label}</strong>
                    <small>{help}</small>
                  </button>
                ))}
              </div>
              <p><b>Cách tô:</b> tô một dải hẹp ôm theo viền nhân vật và vùng chạm nền. Chỉ tô toàn thân khi cần AI chỉnh cả tư thế hoặc cấu trúc.</p>
            </section>
          )}

          <div className={`inpaint-mask-status ${mask ? 'ready' : ''}`}>
            <span>{mask ? '✓' : '!'}</span>
            <p>{mask
              ? (isSceneIntegration ? 'Đã chọn vùng cần hòa vào nền. Chọn lỗi cần sửa và mô tả ngắn bên dưới.' : 'Đã chọn vùng sửa. Mô tả điều bạn muốn thay đổi bên dưới.')
              : (isSceneIntegration ? 'Dùng cọ tô dải viền và vùng tiếp xúc giữa nhân vật với nền.' : 'Dùng cọ để tô đúng vùng bạn muốn AI thay đổi.')}
            </p>
          </div>

          <label className="mask-growth-control">
            <span>
              <strong>Mở rộng mép vùng tô</strong>
              <small>{growMask}px · giúp mép ghép tự nhiên hơn</small>
            </span>
            <input
              type="range"
              min="0"
              max="32"
              value={growMask}
              onChange={(event) => onGrowMaskChange(parseInt(event.target.value, 10))}
            />
          </label>

          {!isFaceUncover && <label className="skin-tone-match-control">
            <span>
              <strong>Khớp màu da với mặt gốc</strong>
              <small>Chỉ cân tông da vùng AI tạo để gần với mặt được giữ lại.</small>
            </span>
            <input
              type="checkbox"
              checked={skinToneMatch}
              onChange={(event) => onSkinToneMatchChange(event.target.checked)}
            />
          </label>}

          </>}
          {resultSlot}
        </>
      )}

      {image && (
        <>
          <PromptInput prompt={prompt} onPromptChange={onPromptChange} />
          <details className="settings-accordion">
            <summary>
              <span className="settings-summary-left">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 15a3 3 0 100-6 3 3 0 000 6z"/><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 010 2.83 2 2 0 01-2.83 0l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-2 2 2 2 0 01-2-2v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83 0 2 2 0 010-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 01-2-2 2 2 0 012-2h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 010-2.83 2 2 0 012.83 0l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 012-2 2 2 0 012 2v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 0 2 2 0 010 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 012 2 2 2 0 01-2 2h-.09a1.65 1.65 0 00-1.51 1z"/></svg>
                Tùy chỉnh & Cấu hình AI
              </span>
              <span className="settings-summary-badge">Denoise: {denoise} · {steps} bước</span>
            </summary>
            <div className="settings-accordion-content">
              {intentSlot}
              <DenoiseSlider denoise={denoise} onDenoiseChange={onDenoiseChange} />
              <section className="inpaint-quality" aria-label="Chất lượng inpaint">
                <div><strong>Chất lượng tạo ảnh</strong><small>Ảnh chi tiết hơn sẽ mất thời gian lâu hơn</small></div>
                <div className="step-choice" role="group" aria-label="Số bước tạo ảnh">
                  {stepOptions.map(([value, label]) => (
                    <button key={value} type="button" className={steps === value ? 'active' : ''} onClick={() => onStepsChange(value)}>
                      <strong>{label}</strong><small>{value} bước</small>
                    </button>
                  ))}
                </div>
              </section>
              <ModelSelector value={selectedModel} onChange={onModelChange} />
              {denoise > 0.88 && (
                <p className="inpaint-denoise-warning">
                  Cường độ trên 0.88 dễ làm AI vẽ lại chi tiết mạnh hơn cần thiết. Với vùng lớn, 0.72–0.82 thường giữ hình dáng tốt hơn.
                </p>
              )}
              <SavedPromptsManager
                currentPrompt={prompt}
                currentDenoise={denoise}
                onLoad={onLoadPrompt}
              />
            </div>
          </details>
        </>
      )}
    </div>
  );
}
