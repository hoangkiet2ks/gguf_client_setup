import { useEffect, useRef } from 'react';

// Tự tải thêm khi cuộn gần cuối danh sách (thay cho bấm "Xem thêm"). Nút vẫn giữ làm phương án dự phòng.
// `step` đổi sau mỗi lần tải thêm để quan sát lại: nếu cuối danh sách vẫn trong tầm nhìn thì tải tiếp.
export default function useAutoMore(onMore, enabled, step) {
  const ref = useRef(null);
  const callback = useRef(onMore);
  callback.current = onMore;
  useEffect(() => {
    const node = ref.current;
    if (!enabled || !node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) callback.current(); }, { rootMargin: '800px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled, step]);
  return ref;
}
