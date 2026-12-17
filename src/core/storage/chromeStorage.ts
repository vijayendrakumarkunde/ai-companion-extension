import { nowIso } from '@/core/utils/date';
import type {
  ExtensionSettings,
  PendingJumpState,
  UserPreferences,
} from '@/types/models';
import { StorageError, type KeyValueDriver, type StoreName } from './types';

export const CHROME_STORAGE_KEYS = {
  SETTINGS: 'ai_companion_settings',
  PREFERENCES: 'ai_companion_preferences',
  PENDING_JUMP: 'ai_companion_pending_jump',
} as const;

export function createDefaultSettings(): ExtensionSettings {
  return {
    enableFloatingPageControls: true,
    autoHighlightOnJump: true,
    confirmBeforeInsert: true,
    defaultCapsuleDetailLevel: 'standard',
    updatedAt: nowIso(),
  };
}

export function createDefaultPreferences(): UserPreferences {
  return {
    notesSortField: 'updatedAt',
    notesSortDirection: 'desc',
    notesEditorMode: 'rich',
    lastNoteCategoryFilter: 'all',
    updatedAt: nowIso(),
  };
}

export class MemoryKeyValueDriver implements KeyValueDriver {
  private readonly store = new Map<string, unknown>();

  async get<T>(key: string): Promise<T | null> {
    return (this.store.get(key) as T | undefined) ?? null;
  }

  async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, structuredClone(value));
  }

  async remove(key: string): Promise<void> {
    this.store.delete(key);
  }
}

export class ChromeLocalKeyValueDriver implements KeyValueDriver {
  private readonly memoryFallback = new MemoryKeyValueDriver();

  private hasChromeStorage(): boolean {
    return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
  }

  async get<T>(key: string): Promise<T | null> {
    if (this.hasChromeStorage()) {
      return new Promise((resolve, reject) => {
        chrome.storage.local.get([key], (result) => {
          const lastError = chrome.runtime?.lastError;
          if (lastError) {
            reject(new StorageError(`Failed to read chrome.storage.local key "${key}": ${lastError.message}`));
            return;
          }
          resolve((result[key] as T | undefined) ?? null);
        });
      });
    }

    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = window.localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) : null;
      } catch (error) {
        throw new StorageError(`Failed to read localStorage fallback key "${key}".`, error);
      }
    }

    return this.memoryFallback.get<T>(key);
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (this.hasChromeStorage()) {
      return new Promise((resolve, reject) => {
        chrome.storage.local.set({ [key]: value }, () => {
          const lastError = chrome.runtime?.lastError;
          if (lastError) {
            reject(new StorageError(`Failed to write chrome.storage.local key "${key}": ${lastError.message}`));
            return;
          }
          resolve();
        });
      });
    }

    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
        return;
      } catch (error) {
        throw new StorageError(`Failed to write localStorage fallback key "${key}".`, error);
      }
    }

    await this.memoryFallback.set(key, value);
  }

  async remove(key: string): Promise<void> {
    if (this.hasChromeStorage()) {
      return new Promise((resolve, reject) => {
        chrome.storage.local.remove([key], () => {
          const lastError = chrome.runtime?.lastError;
          if (lastError) {
            reject(new StorageError(`Failed to remove chrome.storage.local key "${key}": ${lastError.message}`));
            return;
          }
          resolve();
        });
      });
    }

    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
      return;
    }

    await this.memoryFallback.remove(key);
  }
}

export class SettingsRepository {
  constructor(private readonly driver: KeyValueDriver = new ChromeLocalKeyValueDriver()) {}

  async getSettings(): Promise<ExtensionSettings> {
    const stored = await this.driver.get<Partial<ExtensionSettings>>(CHROME_STORAGE_KEYS.SETTINGS);
    const defaults = createDefaultSettings();
    if (!stored) return defaults;
    return {
      enableFloatingPageControls:
        typeof stored.enableFloatingPageControls === 'boolean'
          ? stored.enableFloatingPageControls
          : defaults.enableFloatingPageControls,
      autoHighlightOnJump:
        typeof stored.autoHighlightOnJump === 'boolean'
          ? stored.autoHighlightOnJump
          : defaults.autoHighlightOnJump,
      confirmBeforeInsert:
        typeof stored.confirmBeforeInsert === 'boolean'
          ? stored.confirmBeforeInsert
          : defaults.confirmBeforeInsert,
      defaultCapsuleDetailLevel:
        stored.defaultCapsuleDetailLevel === 'quick' ||
        stored.defaultCapsuleDetailLevel === 'standard' ||
        stored.defaultCapsuleDetailLevel === 'detailed'
          ? stored.defaultCapsuleDetailLevel
          : defaults.defaultCapsuleDetailLevel,
      updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : defaults.updatedAt,
    };
  }

  async updateSettings(patch: Partial<Omit<ExtensionSettings, 'updatedAt'>>): Promise<ExtensionSettings> {
    const current = await this.getSettings();
    const updated: ExtensionSettings = {
      ...current,
      ...patch,
      updatedAt: nowIso(),
    };
    await this.driver.set(CHROME_STORAGE_KEYS.SETTINGS, updated);
    broadcastDataChange('settings');
    return updated;
  }

  async resetSettings(): Promise<ExtensionSettings> {
    const defaults = createDefaultSettings();
    await this.driver.set(CHROME_STORAGE_KEYS.SETTINGS, defaults);
    broadcastDataChange('settings');
    return defaults;
  }

  async getPreferences(): Promise<UserPreferences> {
    const stored = await this.driver.get<Partial<UserPreferences>>(CHROME_STORAGE_KEYS.PREFERENCES);
    const defaults = createDefaultPreferences();
    if (!stored) return defaults;
    return {
      notesSortField:
        stored.notesSortField === 'createdAt' || stored.notesSortField === 'updatedAt'
          ? stored.notesSortField
          : defaults.notesSortField,
      notesSortDirection:
        stored.notesSortDirection === 'asc' || stored.notesSortDirection === 'desc'
          ? stored.notesSortDirection
          : defaults.notesSortDirection,
      notesEditorMode:
        stored.notesEditorMode === 'rich' ||
        stored.notesEditorMode === 'split' ||
        stored.notesEditorMode === 'edit' ||
        stored.notesEditorMode === 'preview'
          ? stored.notesEditorMode
          : defaults.notesEditorMode,
      lastNoteCategoryFilter:
        typeof stored.lastNoteCategoryFilter === 'string'
          ? stored.lastNoteCategoryFilter
          : defaults.lastNoteCategoryFilter,
      updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : defaults.updatedAt,
    };
  }

  async updatePreferences(
    patch: Partial<Omit<UserPreferences, 'updatedAt'>>,
  ): Promise<UserPreferences> {
    const current = await this.getPreferences();
    const updated: UserPreferences = {
      ...current,
      ...patch,
      updatedAt: nowIso(),
    };
    await this.driver.set(CHROME_STORAGE_KEYS.PREFERENCES, updated);
    return updated;
  }

  async setPendingJump(jump: PendingJumpState | null): Promise<void> {
    if (!jump) {
      await this.driver.remove(CHROME_STORAGE_KEYS.PENDING_JUMP);
      return;
    }
    await this.driver.set(CHROME_STORAGE_KEYS.PENDING_JUMP, jump);
  }

  async getPendingJump(): Promise<PendingJumpState | null> {
    return this.driver.get<PendingJumpState>(CHROME_STORAGE_KEYS.PENDING_JUMP);
  }
}

export const defaultSettingsRepository = new SettingsRepository();

export const SYNC_CHANNEL_NAME = 'ai_companion_sync';

export interface DataSyncEvent {
  collection: StoreName | 'settings';
  timestamp: number;
}

const localSyncListeners = new Set<(event: DataSyncEvent) => void>();

function canUseBroadcastChannel(): boolean {
  if (typeof BroadcastChannel === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom')) {
    return false;
  }
  return true;
}

export function broadcastDataChange(collection: StoreName | 'settings'): void {
  const payload: DataSyncEvent = { collection, timestamp: Date.now() };
  for (const listener of localSyncListeners) {
    try {
      listener(payload);
    } catch {
      // Ignore subscriber errors
    }
  }

  if (canUseBroadcastChannel()) {
    try {
      const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.postMessage(payload);
      channel.close();
    } catch {
      // Ignore broadcast errors in restricted contexts
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime.sendMessage) {
    try {
      const maybePromise = chrome.runtime.sendMessage({
        type: 'DATA_CHANGED',
        collection,
      });
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
        (maybePromise as Promise<unknown>).catch(() => {});
      }
    } catch {
      // Ignore when no other extension page listener is open
    }
  }
}

export function subscribeDataChanges(
  handler: (event: DataSyncEvent) => void,
): () => void {
  localSyncListeners.add(handler);

  let runtimeListener:
    | ((message: { type?: string; collection?: StoreName | 'settings' }) => void)
    | null = null;
  if (typeof chrome !== 'undefined' && chrome.runtime?.id && chrome.runtime.onMessage) {
    runtimeListener = (message) => {
      if (message?.type === 'DATA_CHANGED' && message.collection) {
        handler({ collection: message.collection, timestamp: Date.now() });
      }
    };
    chrome.runtime.onMessage.addListener(runtimeListener);
  }

  if (!canUseBroadcastChannel()) {
    return () => {
      localSyncListeners.delete(handler);
      if (runtimeListener && typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
        chrome.runtime.onMessage.removeListener(runtimeListener);
      }
    };
  }

  const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
  const listener = (message: MessageEvent<DataSyncEvent>) => {
    if (message.data?.collection) {
      handler(message.data);
    }
  };
  channel.addEventListener('message', listener);
  return () => {
    localSyncListeners.delete(handler);
    if (runtimeListener && typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.removeListener(runtimeListener);
    }
    channel.removeEventListener('message', listener);
    channel.close();
  };
}
