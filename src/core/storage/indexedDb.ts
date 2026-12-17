import {
  DB_NAME,
  DB_VERSION,
  STORE_NAMES,
  StorageError,
  type StoreDriver,
  type StoreName,
} from './types';

function createSchema(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains(STORE_NAMES.CHECKPOINTS)) {
    const store = db.createObjectStore(STORE_NAMES.CHECKPOINTS, { keyPath: 'id' });
    store.createIndex('platform', 'platform', { unique: false });
    store.createIndex('conversationUrl', 'conversationUrl', { unique: false });
    store.createIndex('messageFingerprint', 'messageFingerprint', { unique: false });
    store.createIndex('pinned', 'pinned', { unique: false });
    store.createIndex('updatedAt', 'updatedAt', { unique: false });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.NOTES)) {
    const store = db.createObjectStore(STORE_NAMES.NOTES, { keyPath: 'id' });
    store.createIndex('category', 'category', { unique: false });
    store.createIndex('pinned', 'pinned', { unique: false });
    store.createIndex('createdAt', 'createdAt', { unique: false });
    store.createIndex('updatedAt', 'updatedAt', { unique: false });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.NOTE_CATEGORIES)) {
    const store = db.createObjectStore(STORE_NAMES.NOTE_CATEGORIES, { keyPath: 'id' });
    store.createIndex('name', 'name', { unique: true });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.NOTE_IMAGES)) {
    const store = db.createObjectStore(STORE_NAMES.NOTE_IMAGES, { keyPath: 'id' });
    store.createIndex('noteId', 'noteId', { unique: false });
    store.createIndex('createdAt', 'createdAt', { unique: false });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.CAPSULES)) {
    const store = db.createObjectStore(STORE_NAMES.CAPSULES, { keyPath: 'id' });
    store.createIndex('sourcePlatform', 'sourcePlatform', { unique: false });
    store.createIndex('projectId', 'projectId', { unique: false });
    store.createIndex('pinned', 'pinned', { unique: false });
    store.createIndex('updatedAt', 'updatedAt', { unique: false });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.CAPSULE_VERSIONS)) {
    const store = db.createObjectStore(STORE_NAMES.CAPSULE_VERSIONS, { keyPath: 'id' });
    store.createIndex('capsuleId', 'capsuleId', { unique: false });
    store.createIndex('versionNumber', 'versionNumber', { unique: false });
    store.createIndex('createdAt', 'createdAt', { unique: false });
  }

  if (!db.objectStoreNames.contains(STORE_NAMES.PROJECTS)) {
    const store = db.createObjectStore(STORE_NAMES.PROJECTS, { keyPath: 'id' });
    store.createIndex('name', 'name', { unique: true });
  }
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function resetDbConnectionForTest(): void {
  dbPromise = null;
}

export function openAICompanionDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new StorageError('IndexedDB is not available in this environment.'));
  }

  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      createSchema(request.result);
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(new StorageError('Failed to open IndexedDB database.', request.error));
    };

    request.onblocked = () => {
      reject(new StorageError('IndexedDB open request was blocked by another open tab.'));
    };
  });

  return dbPromise;
}

export class IndexedDbStoreDriver<T extends { id: string }> implements StoreDriver<T> {
  constructor(private readonly storeName: StoreName) {}

  private async withStore<R>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> {
    const db = await openAICompanionDb();
    return new Promise<R>((resolve, reject) => {
      const tx = db.transaction(this.storeName, mode);
      const store = tx.objectStore(this.storeName);
      let req: IDBRequest<R>;
      try {
        req = fn(store);
      } catch (err) {
        reject(new StorageError(`IndexedDB operation failed on "${this.storeName}".`, err));
        return;
      }

      req.onsuccess = () => resolve(req.result);
      req.onerror = () =>
        reject(new StorageError(`IndexedDB request error on "${this.storeName}".`, req.error));
      tx.onerror = () =>
        reject(new StorageError(`IndexedDB transaction error on "${this.storeName}".`, tx.error));
    });
  }

  async getAll(): Promise<T[]> {
    return this.withStore<T[]>('readonly', (store) => store.getAll() as IDBRequest<T[]>);
  }

  async getById(id: string): Promise<T | null> {
    const result = await this.withStore<T | undefined>(
      'readonly',
      (store) => store.get(id) as IDBRequest<T | undefined>,
    );
    return result ?? null;
  }

  async put(item: T): Promise<T> {
    await this.withStore('readwrite', (store) => store.put(item));
    return item;
  }

  async putMany(items: T[]): Promise<void> {
    if (items.length === 0) return;
    const db = await openAICompanionDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(this.storeName, 'readwrite');
      const store = tx.objectStore(this.storeName);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(new StorageError(`IndexedDB bulk write failed on "${this.storeName}".`, tx.error));
    });
  }

  async delete(id: string): Promise<void> {
    await this.withStore('readwrite', (store) => store.delete(id));
  }

  async clear(): Promise<void> {
    await this.withStore('readwrite', (store) => store.clear());
  }

  async count(): Promise<number> {
    return this.withStore<number>('readonly', (store) => store.count());
  }
}

function cloneRecordPreservingBlobs<T>(item: T): T {
  const rec = item as Record<string, unknown>;
  if (rec && typeof rec === 'object' && rec.blob instanceof Blob) {
    const { blob, ...rest } = rec;
    const clonedRest = structuredClone(rest) as Record<string, unknown>;
    clonedRest.blob = blob.slice(0, blob.size, blob.type);
    return clonedRest as unknown as T;
  }
  return structuredClone(item);
}

export class MemoryStoreDriver<T extends { id: string }> implements StoreDriver<T> {
  private readonly records = new Map<string, T>();

  async getAll(): Promise<T[]> {
    return Array.from(this.records.values()).map((item) => cloneRecordPreservingBlobs(item));
  }

  async getById(id: string): Promise<T | null> {
    const found = this.records.get(id);
    return found ? cloneRecordPreservingBlobs(found) : null;
  }

  async put(item: T): Promise<T> {
    const cloned = cloneRecordPreservingBlobs(item);
    this.records.set(item.id, cloned);
    return cloneRecordPreservingBlobs(cloned);
  }

  async putMany(items: T[]): Promise<void> {
    for (const item of items) {
      this.records.set(item.id, cloneRecordPreservingBlobs(item));
    }
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }

  async clear(): Promise<void> {
    this.records.clear();
  }

  async count(): Promise<number> {
    return this.records.size;
  }
}

export function createStoreDriver<T extends { id: string }>(
  storeName: StoreName,
): StoreDriver<T> {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDbStoreDriver<T>(storeName);
  }
  return new MemoryStoreDriver<T>();
}
