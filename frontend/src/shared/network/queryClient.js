import { QueryClient } from '@tanstack/react-query';
import { API_BASE } from './api';

import { connectIndex } from '../storage/deviceIndex';
import { galleryIndex } from '../storage/indexData.mjs';
import { clearThumbnails } from '../storage/thumbnailCache.mjs';

// TanStack Query tự gộp các request trùng, dừng hỏi định kỳ khi tab/app bị ẩn và hỏi lại khi quay lại.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 2000, retry: 1, refetchOnWindowFocus: true, refetchIntervalInBackground: false },
  },
});

connectIndex(queryClient);
window.addEventListener('qwen-auth-required', clearThumbnails);

export const galleryQuery = {
  queryKey: ['gallery'],
  staleTime: 15000,
  gcTime: 300000,
  queryFn: async ({ signal }) => galleryIndex(await fetchJson(API_BASE + '/api/gallery',
    'Không tải được kho ảnh.', { signal: AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : signal })),
};

export async function updateGallery(update) {
  await queryClient.cancelQueries({ queryKey: galleryQuery.queryKey });
  queryClient.setQueryData(galleryQuery.queryKey, update);
}

export function refreshGallery() {
  return queryClient.invalidateQueries({ queryKey: galleryQuery.queryKey });
}

export async function fetchJson(url, errorMessage, options = {}) {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(30000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || errorMessage);
  return data;
}

// Danh sách chat dùng chung cho sidebar và trang Chat: một request cho cả hai.
export const chatListQuery = {
  queryKey: ['chats'],
  queryFn: ({ signal }) => fetchJson(`${API_BASE}/api/chats`, 'Không tải được danh sách chat.', { signal: AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : signal }),
  refetchInterval: 10000,
};
