import { GenerationProgress } from '../jobs/JobEvents';
export default function GenerationActions({ editor }) {
    const { image, mask, poseReference, prompt, isLoading, serverOnline, refreshServerStatus, isMaskFeature, isReconstruction, isFaceUncover, isPose, handleSubmit } = editor;
    return (<div className="mobile-action-dock">
            {isLoading && <GenerationProgress promptId={editor.activePromptId} />}
            <button className={`submit-btn ${isLoading ? 'loading' : ''}`} onClick={handleSubmit} disabled={isLoading || serverOnline === false || !image || !prompt.trim() || (isMaskFeature && !isFaceUncover && !mask) || (isPose && !poseReference)} type="button">
              {isLoading ? (<>
                  <span className="btn-spinner"/>
                  Đang xử lý…
                </>) : (<>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polygon points="5 3 19 12 5 21 5 3" fill="currentColor" stroke="none"/>
                  </svg>
                  {isMaskFeature ? (isPose ? 'Đổi tư thế' : isFaceUncover ? 'Xoá vật thể che mặt' : isReconstruction ? 'Tái tạo vùng đã tô' : 'Tô vùng & tạo ảnh') : 'Tạo ảnh'}
                </>)}
            </button>
            <button className="server-status" onClick={refreshServerStatus} type="button" aria-label="Kiểm tra kết nối máy AI">
              <span className={`server-status-dot ${serverOnline === true ? 'online' : serverOnline === false ? 'offline' : 'checking'}`}/>
              {serverOnline === true ? 'Đã kết nối máy AI' : serverOnline === false ? 'Máy AI chưa phản hồi · Thử lại' : 'Đang kiểm tra máy AI…'}
            </button>
          </div>);
}
