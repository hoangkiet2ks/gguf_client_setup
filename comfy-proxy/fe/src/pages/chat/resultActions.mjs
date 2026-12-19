// The chat service archives the source separately and assigns a new seed per turn.
export function replayForm(turn, turnId) {
  if (!turn.source || !turn.prompt || !Number.isFinite(turn.meta?.denoise)) {
    throw new Error('Lượt này thiếu ảnh nguồn, prompt hoặc thông số để chỉnh lại.');
  }
  const form = new FormData();
  form.set('turnId', turnId);
  form.set('source', turn.source);
  form.set('prompt', turn.prompt);
  form.set('denoise', String(turn.meta.denoise));
  for (const key of ['unet', 'clip', 'vae']) {
    const value = turn.models?.[key + 'Name'];
    if (value) form.set(key, value);
  }
  return form;
}

// Gallery names use SaveImage's counter, unlike the chat's archived *-result.png.
export function chatFavorites({ images, favorites = [] }) {
  const liked = new Set(favorites);
  const index = {};
  for (const { filename } of images) {
    const match = /^Chat_([a-zA-Z0-9-]+)_\d+_?\.png$/i.exec(filename);
    if (match) index[match[1]] ??= { filename, liked: liked.has(filename) };
  }
  return index;
}
