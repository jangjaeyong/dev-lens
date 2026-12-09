import type { ScreenshotMode } from '../types/screenshot';

const DB_NAME = 'devlens-captures-db';
const DB_VERSION = 1;
const STORE_NAME = 'captures';
const MAX_STORED_CAPTURES = 12;

interface StoredCaptureRecord {
  id: string;
  blob: Blob;
  createdAt: number;
}

function openCaptureDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('Failed to open capture IndexedDB.'));
  });
}

/**
 * Persists a stitched PNG Blob in extension-origin IndexedDB so the Offscreen Document
 * can hand off multi-megabyte lossless PNGs to the Side Panel without JSON/base64 IPC bloat.
 */
export async function saveCaptureBlob(
  captureId: string,
  blob: Blob,
  createdAt = Date.now(),
): Promise<void> {
  const db = await openCaptureDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredCaptureRecord = { id: captureId, blob, createdAt };
      store.put(record);

      // Prune older captures beyond MAX_STORED_CAPTURES to keep disk footprint bounded
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const all = (getAllReq.result as StoredCaptureRecord[]).sort(
          (a, b) => b.createdAt - a.createdAt,
        );
        for (let i = MAX_STORED_CAPTURES; i < all.length; i += 1) {
          store.delete(all[i].id);
        }
      };

      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Failed to store capture blob.'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('Capture store transaction aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function loadCaptureBlob(captureId: string): Promise<Blob | null> {
  const db = await openCaptureDb();
  try {
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(captureId);
      req.onsuccess = () => {
        const record = req.result as StoredCaptureRecord | undefined;
        resolve(record?.blob ?? null);
      };
      req.onerror = () =>
        reject(req.error ?? new Error('Failed to load capture blob.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteCaptureBlob(captureId: string): Promise<void> {
  const db = await openCaptureDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(captureId);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('Failed to delete capture blob.'));
    });
  } finally {
    db.close();
  }
}

export function buildScreenshotFilename(
  rawUrl: string,
  mode: ScreenshotMode,
  capturedAt: number,
): string {
  let hostPart = 'page';
  try {
    const parsed = new URL(rawUrl);
    hostPart = parsed.hostname
      .replace(/^www\./i, '')
      .replace(/[^a-zA-Z0-9.-]+/g, '-')
      .replace(/^-+|-+$/g, '');
  } catch {
    hostPart = 'page';
  }
  if (!hostPart) hostPart = 'page';

  const date = new Date(capturedAt);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');

  const modeTag = mode === 'full-page' ? 'fullpage' : 'viewport';
  return `devlens-${modeTag}-${hostPart}-${stamp}.png`;
}
