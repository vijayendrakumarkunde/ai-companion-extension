export const DB_NAME = 'ai_companion_db';
export const DB_VERSION = 2;

export const STORE_NAMES = {
  CHECKPOINTS: 'checkpoints',
  NOTES: 'notes',
  NOTE_CATEGORIES: 'note_categories',
  NOTE_IMAGES: 'note_images',
  CAPSULES: 'capsules',
  CAPSULE_VERSIONS: 'capsule_versions',
  PROJECTS: 'projects',
} as const;

export type StoreName = (typeof STORE_NAMES)[keyof typeof STORE_NAMES];

export class StorageError extends Error {
  constructor(
    message: string,
    public readonly causeError?: unknown,
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

export interface StoreDriver<T extends { id: string }> {
  getAll(): Promise<T[]>;
  getById(id: string): Promise<T | null>;
  put(item: T): Promise<T>;
  putMany(items: T[]): Promise<void>;
  delete(id: string): Promise<void>;
  clear(): Promise<void>;
  count(): Promise<number>;
}

export interface KeyValueDriver {
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T): Promise<void>;
  remove(key: string): Promise<void>;
}
