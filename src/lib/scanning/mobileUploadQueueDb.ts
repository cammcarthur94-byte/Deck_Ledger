const DB_NAME = 'deckledger_mobile_upload_queue';
const DB_VERSION = 1;
const STORE_NAME = 'pending_uploads';

export interface PersistedUploadJob {
  id: string;
  idempotencyKey: string;
  sessionId: string;
  pairingToken: string;
  createdAt: number;
  retryCount: number;
  nextRetryAt: number;
  mimeType: 'image/webp' | 'image/jpeg';
  blob: Blob;
  bottomStripBlob?: Blob;
  bottomStripMimeType?: 'image/webp' | 'image/jpeg';
  backBlob?: Blob;
  backMimeType?: 'image/webp' | 'image/jpeg';
  backRoiStripBlob?: Blob;
  backRoiStripMimeType?: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  byteLength: number;
  lastError?: string;
}

function openQueueDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, {keyPath: 'id'});
          store.createIndex('sessionId', 'sessionId', {unique: false});
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putPendingUpload(job: PersistedUploadJob): Promise<void> {
  const db = await openQueueDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(job);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function deletePendingUpload(id: string): Promise<void> {
  const db = await openQueueDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function listPendingUploads(
  sessionId?: string,
): Promise<PersistedUploadJob[]> {
  const db = await openQueueDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = sessionId
        ? store.index('sessionId').getAll(sessionId)
        : store.getAll();
      req.onsuccess = () => {
        db.close();
        const rows = Array.isArray(req.result)
          ? (req.result as PersistedUploadJob[])
          : [];
        rows.sort((a, b) => b.createdAt - a.createdAt);
        resolve(rows);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function clearSessionPendingUploads(sessionId: string): Promise<void> {
  const rows = await listPendingUploads(sessionId);
  await Promise.all(rows.map((r) => deletePendingUpload(r.id)));
}

export function computeRetryDelayMs(retryCount: number): number {
  const base = 1500;
  const max = 20000;
  return Math.min(max, base * Math.pow(2, Math.max(0, retryCount - 1)));
}
