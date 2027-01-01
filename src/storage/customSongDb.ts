import type { CustomSongRecord, SongMeta } from '../types/game';

const DB_NAME = 'jubeat_ipad_custom_songs_v1';
const DB_VERSION = 1;
const STORE_NAME = 'songs';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB.'));
  });
}

export async function saveCustomSong(record: CustomSongRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save custom song.'));
    };
  });
}

export async function listCustomSongs(): Promise<CustomSongRecord[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        db.close();
        const items = (req.result as CustomSongRecord[]) ?? [];
        items.sort((a, b) => b.createdAt - a.createdAt);
        resolve(items);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to list custom songs.'));
      };
    });
  } catch {
    return [];
  }
}

/**
 * Streams only lightweight SongMeta objects via an IndexedDB cursor without retaining
 * all full binary audioData ArrayBuffers in memory simultaneously (saves ~100MB+ on iPad).
 */
export async function listCustomSongMetas(): Promise<SongMeta[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      const rows: { meta: SongMeta; createdAt: number }[] = [];
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const rec = cursor.value as CustomSongRecord;
          if (rec?.meta) {
            rows.push({ meta: rec.meta, createdAt: rec.createdAt ?? 0 });
          }
          cursor.continue();
        } else {
          db.close();
          rows.sort((a, b) => b.createdAt - a.createdAt);
          resolve(rows.map((r) => r.meta));
        }
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to list custom song metadata.'));
      };
    });
  } catch {
    return [];
  }
}

export async function getCustomSong(id: string): Promise<CustomSongRecord | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as CustomSongRecord | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        reject(req.error ?? new Error('Failed to get custom song.'));
      };
    });
  } catch {
    return null;
  }
}

export async function deleteCustomSong(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to delete custom song.'));
    };
  });
}
