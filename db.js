/* db.js — IndexedDB persistence for samples */

const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('song-studio', 1);
      r.onupgradeneeded = e => {
        e.target.result.createObjectStore('samples', { keyPath: 'id' });
      };
      r.onsuccess = e => { this.db = e.target.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  put(rec) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction('samples', 'readwrite');
      tx.objectStore('samples').put(rec);
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
  },
  putMany(records) {
    return new Promise((res, rej) => {
      const tx = this.db.transaction('samples', 'readwrite');
      const store = tx.objectStore('samples');
      records.forEach(rec => store.put(rec));
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
      tx.onabort = () => rej(tx.error || new Error('Sample import was aborted'));
    });
  },
  get(id) {
    return new Promise(res => {
      const tx = this.db.transaction('samples', 'readonly');
      const rq = tx.objectStore('samples').get(id);
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => res(null);
    });
  },
  all() {
    return new Promise(res => {
      const tx = this.db.transaction('samples', 'readonly');
      const rq = tx.objectStore('samples').getAll();
      rq.onsuccess = () => res(rq.result || []);
      rq.onerror = () => res([]);
    });
  },
  del(id) {
    return new Promise(res => {
      const tx = this.db.transaction('samples', 'readwrite');
      tx.objectStore('samples').delete(id);
      tx.oncomplete = res;
    });
  },
};
