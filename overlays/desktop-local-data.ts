'use client';

const DATABASE = 'jackyun-local-data-v1';
const STORE = 'values';

function openLocalData(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('本机 IndexedDB 打开超时，请刷新或重试。'));
    }, 8000);
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'key' });
    };
    request.onsuccess = () => done(() => { request.result.onversionchange = () => request.result.close(); resolve(request.result); });
    request.onerror = () => done(() => reject(request.error ?? new Error('本机 IndexedDB 无法打开。')));
    request.onblocked = () => done(() => reject(new Error('本机 IndexedDB 正在被其他页面占用。')));
  });
}

export type LocalDataRow = { key: string; value: string };

export async function readLocalData(): Promise<LocalDataRow[]> {
  const db = await openLocalData();
  try { return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly'), request = tx.objectStore(STORE).getAll();
    request.onsuccess = () => resolve(request.result as LocalDataRow[]);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error ?? new Error('本机数据读取失败。'));
  }); } finally { db.close(); }
}

export async function writeLocalData(key: string, value: string | null): Promise<void> {
  const db = await openLocalData();
  try { await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
    if (value === null) store.delete(key); else store.put({ key, value });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('本机数据保存失败。'));
  }); } finally { db.close(); }
}

/** Atomic insert avoids replacing a preference saved by another tab during recovery. */
export async function importLocalDataIfMissing(key: string, value: string): Promise<boolean> {
  const db = await openLocalData();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const read = store.get(key);
      let inserted = false;
      read.onsuccess = () => {
        if (read.result === undefined) {
          store.add({ key, value });
          inserted = true;
        }
      };
      tx.oncomplete = () => resolve(inserted);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? Error('本机数据导入失败。'));
    });
  } finally {
    db.close();
  }
}
