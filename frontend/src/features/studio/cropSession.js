function database() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('imagegen-crop-studio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('sessions');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function sessionStorage(action, value) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('sessions', action === 'read' ? 'readonly' : 'readwrite');
      const store = transaction.objectStore('sessions');
      const request = action === 'read' ? store.get('current') : action === 'delete' ? store.delete('current') : store.put(value, 'current');
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error || new Error('Không lưu được phiên.'));
      transaction.onerror = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
