import { broadcastDataChange } from '@/core/storage/chromeStorage';
import { createStoreDriver } from '@/core/storage/indexedDb';
import { STORE_NAMES, StorageError, type StoreDriver } from '@/core/storage/types';
import { nowIso } from '@/core/utils/date';
import { generateId } from '@/core/utils/id';
import type { AllowedImageMimeType, NoteImageRecord } from '@/types/models';
import type { AIPlatform } from '@/types/platform';

export const ALLOWED_IMAGE_MIME_TYPES: readonly AllowedImageMimeType[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
] as const;

export const MAX_NOTE_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB

export function normalizeAllowedImageMime(
  rawMime: string | undefined,
  fileName?: string,
): AllowedImageMimeType | null {
  const mime = (rawMime ?? '').trim().toLowerCase();
  if (mime === 'image/png') return 'image/png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'image/jpeg';
  if (mime === 'image/webp') return 'image/webp';

  const ext = (fileName ?? '').trim().toLowerCase().split('.').pop();
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';

  return null;
}

export function dataUrlToImageBlob(dataUrl: string): {
  blob: Blob;
  mimeType: AllowedImageMimeType;
} {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) {
    throw new StorageError(
      'Invalid image data URL. Only PNG, JPG, JPEG, and WEBP base64 payloads are allowed.',
    );
  }

  const mimeType = normalizeAllowedImageMime(match[1]);
  if (!mimeType) {
    throw new StorageError('Unsupported image format.');
  }

  const binaryStr = atob(match[2]!);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i += 1) {
    bytes[i] = binaryStr.charCodeAt(i);
  }

  return {
    blob: new Blob([bytes], { type: mimeType }),
    mimeType,
  };
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    const mime = normalizeAllowedImageMime(blob.type) ?? 'image/png';
    return `data:${mime};base64,${btoa(binary)}`;
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new StorageError('Failed to encode image Blob as data URL.'));
    reader.readAsDataURL(blob);
  });
}

export interface SaveImageBlobInput {
  blob: Blob;
  fileName?: string;
  noteId?: string | null;
  width?: number;
  height?: number;
  sourceUrl?: string | null;
  sourcePlatform?: AIPlatform | 'upload' | 'capture';
}

export interface SaveImageDataUrlInput {
  dataUrl: string;
  fileName?: string;
  noteId?: string | null;
  width?: number;
  height?: number;
  sourceUrl?: string | null;
  sourcePlatform?: AIPlatform | 'upload' | 'capture';
}

export class NoteImageRepository {
  constructor(
    private readonly imageStore: StoreDriver<NoteImageRecord> = createStoreDriver<NoteImageRecord>(
      STORE_NAMES.NOTE_IMAGES,
    ),
  ) {}

  async saveImageBlob(input: SaveImageBlobInput): Promise<NoteImageRecord> {
    const mimeType = normalizeAllowedImageMime(input.blob.type, input.fileName);
    if (!mimeType) {
      throw new StorageError('Unsupported image format. Please use PNG, JPG, JPEG, or WEBP.');
    }

    if (input.blob.size <= 0) {
      throw new StorageError('Image file is empty.');
    }

    if (input.blob.size > MAX_NOTE_IMAGE_BYTES) {
      throw new StorageError('Image exceeds the 15 MB per-image storage limit.');
    }

    const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1];
    const cleanName = (input.fileName ?? '').trim().slice(0, 120) || `image.${ext}`;
    const storedBlob =
      input.blob.type === mimeType
        ? input.blob
        : input.blob.slice(0, input.blob.size, mimeType);

    const record: NoteImageRecord = {
      id: generateId('img'),
      noteId: input.noteId ?? null,
      mimeType,
      fileName: cleanName,
      sizeBytes: storedBlob.size,
      width: input.width,
      height: input.height,
      sourceUrl: input.sourceUrl?.trim().slice(0, 500) || null,
      sourcePlatform: input.sourcePlatform ?? 'upload',
      blob: storedBlob,
      createdAt: nowIso(),
    };

    await this.imageStore.put(record);
    broadcastDataChange(STORE_NAMES.NOTE_IMAGES);
    return record;
  }

  async saveImageFromDataUrl(input: SaveImageDataUrlInput): Promise<NoteImageRecord> {
    const { blob } = dataUrlToImageBlob(input.dataUrl);
    return this.saveImageBlob({
      blob,
      fileName: input.fileName,
      noteId: input.noteId,
      width: input.width,
      height: input.height,
      sourceUrl: input.sourceUrl,
      sourcePlatform: input.sourcePlatform,
    });
  }

  async getImageById(id: string): Promise<NoteImageRecord | null> {
    if (!id.trim()) return null;
    return this.imageStore.getById(id);
  }

  async listAllImages(): Promise<NoteImageRecord[]> {
    return this.imageStore.getAll();
  }

  async listImagesForIds(ids: string[]): Promise<Map<string, NoteImageRecord>> {
    const map = new Map<string, NoteImageRecord>();
    const unique = Array.from(new Set(ids.filter(Boolean)));
    await Promise.all(
      unique.map(async (id) => {
        const rec = await this.imageStore.getById(id);
        if (rec) map.set(id, rec);
      }),
    );
    return map;
  }

  async assignImagesToNote(imageIds: string[], noteId: string): Promise<void> {
    for (const id of imageIds) {
      const existing = await this.imageStore.getById(id);
      if (existing && existing.noteId !== noteId) {
        await this.imageStore.put({ ...existing, noteId });
      }
    }
  }

  async deleteImage(id: string): Promise<void> {
    await this.imageStore.delete(id);
    broadcastDataChange(STORE_NAMES.NOTE_IMAGES);
  }

  async countImages(): Promise<number> {
    return this.imageStore.count();
  }

  async clearAll(): Promise<void> {
    await this.imageStore.clear();
    broadcastDataChange(STORE_NAMES.NOTE_IMAGES);
  }
}

export const defaultNoteImageRepository = new NoteImageRepository();
