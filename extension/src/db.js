// IndexedDB storage shared by the service worker and the Sub page.
let opening;
const open = () => opening ||= new Promise((ok, no) => {
  const r = indexedDB.open('sub', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('listings', { keyPath: 'id' });
    r.result.createObjectStore('blobs');
    r.result.createObjectStore('jobs', { keyPath: 'id' });
    r.result.createObjectStore('logs', { autoIncrement: true });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { opening = null; no(r.error); };
});
async function tx(store, mode, fn) {
  const t = (await open()).transaction(store, mode);
  return new Promise((ok, no) => {
    let out;
    t.oncomplete = () => ok(out);
    t.onerror = t.onabort = () => no(t.error || new Error('Storage failed'));
    fn(t.objectStore(store), v => { out = v; });
  });
}
const read = (store, run) => tx(store, 'readonly', (s, set) => { const r = run(s); r.onsuccess = () => set(r.result); });

export const get = (store, key) => read(store, s => s.get(key));
export const all = store => read(store, s => s.getAll());
export const put = (store, value, key) => tx(store, 'readwrite', s => { key === undefined ? s.put(value) : s.put(value, key); });
export const del = (store, key) => tx(store, 'readwrite', s => { s.delete(key); });
/** Atomic read-change-write of one record. */
export const update = (store, key, change) => tx(store, 'readwrite', (s, set) => {
  const r = s.get(key);
  r.onsuccess = () => { if (!r.result) return; const v = change(r.result) || r.result; s.put(v); set(v); };
});
const range = id => IDBKeyRange.bound(id + '/', id + '0', false, true);
export const deleteBlobs = id => tx('blobs', 'readwrite', s => { s.delete(range(id)); });
export async function removeListing(id) { await del('listings', id); await deleteBlobs(id); }

const MAX_LOGS = 10000;
export async function log(area, message, extra) {
  const entry = { at: new Date().toISOString(), area, message: String(message).slice(0, 1500), ...(extra ? { extra } : {}) };
  console.log(`[${area}]`, entry.message, extra || '');
  try {
    await tx('logs', 'readwrite', s => {
      const r = s.add(entry);
      r.onsuccess = () => { if (r.result % 200 === 0) s.delete(IDBKeyRange.upperBound(r.result - MAX_LOGS)); };
    });
  } catch { /* logging never breaks a job */ }
}
