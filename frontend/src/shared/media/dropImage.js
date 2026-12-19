const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp' };

export function dragHasImage(dataTransfer) {
  const types = [...(dataTransfer?.types || [])];
  // Ảnh kéo từ trang web luôn kèm text/uri-list; kéo chữ thì không, nên ô nhập chữ vẫn kéo thả bình thường.
  return types.includes('Files') || types.includes('text/uri-list');
}

// Lấy ảnh từ thao tác kéo thả: file từ máy, hoặc ảnh kéo từ tab/cửa sổ trình duyệt khác (kể cả ảnh trong chính app)
// mà không cần lưu về máy trước. Ảnh thu nhỏ của app được đổi sang ảnh gốc.
export async function droppedImageFile(dataTransfer) {
  const file = [...(dataTransfer?.files || [])].find(item => item.type.startsWith('image/'));
  if (file) return file;
  let url = (dataTransfer?.getData('text/uri-list') || '').split(/\r?\n/).find(line => line && !line.startsWith('#')) || '';
  if (!url) {
    const match = (dataTransfer?.getData('text/html') || '').match(/<img[^>]+src="([^"]+)"/i);
    if (match) url = match[1].replace(/&amp;/g, '&');
  }
  if (!url) throw new Error('Không nhận được ảnh từ thao tác kéo thả.');
  const parsed = new URL(url, window.location.href);
  if (/\/api\/(gallery|chats|output)\//.test(parsed.pathname)) parsed.searchParams.delete('thumbnail');
  let response;
  try { response = await fetch(parsed.href, { signal: AbortSignal.timeout(60000) }); }
  catch { throw new Error('Trang nguồn không cho lấy ảnh trực tiếp. Hãy kéo ảnh từ app này, từ thư mục máy, hoặc dùng "Chọn từ kho".'); }
  if (!response.ok) throw new Error('Không tải được ảnh vừa kéo thả.');
  const blob = await response.blob();
  const last = decodeURIComponent(parsed.pathname.split('/').pop() || '');
  const extension = (last.split('.').pop() || '').toLowerCase();
  const type = /^image\//.test(blob.type) ? blob.type : TYPES[extension] || '';
  if (!type) throw new Error('Thứ vừa kéo thả không phải ảnh.');
  const name = /\.(png|jpe?g|webp|bmp)$/i.test(last) ? last : `anh-keo-tha.${type.split('/')[1] === 'jpeg' ? 'jpg' : type.split('/')[1]}`;
  return new File([blob], name, { type });
}
