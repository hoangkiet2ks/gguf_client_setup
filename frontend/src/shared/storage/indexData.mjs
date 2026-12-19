export function galleryIndex(data) {
  if (!Array.isArray(data.images)) throw Error('Dữ liệu kho ảnh không hợp lệ.');
  const files = (items = []) => items.map(({ filename, bytes, modifiedAt, meta }) => ({
    filename, bytes, modifiedAt, meta: { part: meta?.part, unet: meta?.unet },
  }));
  return {
    images: files(data.images), crops: files(data.crops), chatgpt: files(data.chatgpt),
    albums: (data.albums || []).map(({ id, name, images }) => ({ id, name, images })),
    favorites: data.favorites || [],
  };
}

export function snapshot(name, data) {
  if (name === 'gallery') return galleryIndex(data);
  if (name === 'chats') return data.map(({ id, title, pinned, count, updatedAt }) =>
    ({ id, title, pinned, count, updatedAt }));
  throw Error('Không hỗ trợ lưu dữ liệu này.');
}

export function favoriteChange(filename, included) {
  return old => old && ({ ...old, favorites: included
    ? [...new Set([...old.favorites, filename])] : old.favorites.filter(name => name !== filename) });
}

export function removeImage(filename) {
  const omit = items => items.filter(item => item.filename !== filename);
  const names = list => list.filter(name => name !== filename);
  return old => old && ({
    images: omit(old.images), crops: omit(old.crops), chatgpt: omit(old.chatgpt),
    favorites: names(old.favorites),
    albums: old.albums.map(album => ({ ...album, images: names(album.images) })),
  });
}

// Data received during the asynchronous disk read always wins.
export async function restoreIndex(client, name, read) {
  const key = [name];
  if (client.getQueryData(key) !== undefined) return;
  const payload = await read();
  if (!payload || client.getQueryData(key) !== undefined) return;
  const data = snapshot(name, JSON.parse(payload));
  client.setQueryData(key, data, { updatedAt: 1 });
}
