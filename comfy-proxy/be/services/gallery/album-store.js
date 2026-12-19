const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');

function albumStore(file) {
  let pending = Promise.resolve();
  async function read() {
    try {
      const data = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!Array.isArray(data.albums)) throw new Error('Dữ liệu album không hợp lệ.');
      if (data.favorites === undefined) data.favorites = [];
      if (!Array.isArray(data.favorites) || data.favorites.some(name => typeof name !== 'string')) throw new Error('Dữ liệu yêu thích không hợp lệ.');
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return { albums: [], favorites: [] };
      throw error;
    }
  }
  function update(change) {
    const operation = pending.then(async () => {
      const data = await read();
      const result = await change(data);
      await fs.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, JSON.stringify(data, null, 2));
        await fs.rename(temporary, file);
      } finally { await fs.unlink(temporary).catch(() => {}); }
      return result;
    });
    pending = operation.catch(() => {});
    return operation;
  }
  return { read: async () => { await pending; return read(); }, update };
}
module.exports = { albumStore };
