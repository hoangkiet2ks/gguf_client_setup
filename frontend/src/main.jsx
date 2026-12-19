import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
// Cài bộ gắn mã truy cập cho fetch trước khi bất kỳ component nào gọi API.
import './shared/network/api.js'
import './shared/registerPwa.js'
import './styles/index.css'
import App from './app/App.jsx'
import { queryClient } from './shared/network/queryClient.js'
import { JobEventsProvider } from './shared/jobs/JobEvents.jsx'
import './styles/night-workspace.css'
import './styles/motion.css'
import './styles/workspace.css'

// Sau mỗi lần build lại, tab đang mở có thể còn trỏ tới file JS cũ đã bị thay → mở màn hình khác bị trắng.
// Khi đó tự tải lại trang một lần để lấy bản mới (chặn lặp vô hạn trong 30 giây).
window.addEventListener('vite:preloadError', event => {
  try {
    const last = Number(sessionStorage.getItem('imagegen:reload-after-build') || 0)
    if (Date.now() - last < 30000) return
    sessionStorage.setItem('imagegen:reload-after-build', String(Date.now()))
  } catch { /* trình duyệt chặn sessionStorage: vẫn tải lại */ }
  event.preventDefault()
  window.location.reload()
})

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <JobEventsProvider><App /></JobEventsProvider>
    </QueryClientProvider>
  </StrictMode>,
)
