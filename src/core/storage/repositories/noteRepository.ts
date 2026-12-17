import { broadcastDataChange } from '@/core/storage/chromeStorage';
import { createStoreDriver } from '@/core/storage/indexedDb';
import { STORE_NAMES, StorageError, type StoreDriver } from '@/core/storage/types';
import {
  buildNoteImageMarkdown,
  extractReferencedImageIds,
} from '@/core/utils/richText';
import { nowIso } from '@/core/utils/date';
import { generateId } from '@/core/utils/id';
import {
  DEFAULT_NOTE_CATEGORIES,
  type Note,
  type NoteCategory,
  type NoteImageRecord,
  type NotesSortField,
  type SortDirection,
} from '@/types/models';
import { NoteImageRepository } from './noteImageRepository';

export interface CreateNoteInput {
  title?: string;
  content?: string;
  category?: string;
  tags?: string[];
  pinned?: boolean;
}

export interface UpdateNoteInput {
  title?: string;
  content?: string;
  category?: string;
  tags?: string[];
  pinned?: boolean;
}

export interface ListNotesFilter {
  query?: string;
  category?: string;
  tag?: string;
  pinnedOnly?: boolean;
  sortBy?: NotesSortField;
  sortDirection?: SortDirection;
  pinnedFirst?: boolean;
}

export function normalizeTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const clean = raw.trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(clean);
  }

  return normalized;
}

function normalizeCategoryName(category: string | undefined): string {
  const trimmed = (category ?? '').trim().slice(0, 40);
  return trimmed || 'Personal';
}

export class NoteRepository {
  public readonly imageRepository: NoteImageRepository;

  constructor(
    private readonly noteStore: StoreDriver<Note> = createStoreDriver<Note>(STORE_NAMES.NOTES),
    private readonly categoryStore: StoreDriver<NoteCategory> = createStoreDriver<NoteCategory>(
      STORE_NAMES.NOTE_CATEGORIES,
    ),
    imageStore: StoreDriver<NoteImageRecord> = createStoreDriver<NoteImageRecord>(
      STORE_NAMES.NOTE_IMAGES,
    ),
  ) {
    this.imageRepository = new NoteImageRepository(imageStore);
  }

  async createNote(input: CreateNoteInput = {}): Promise<Note> {
    const timestamp = nowIso();
    const title = (input.title ?? '').trim().slice(0, 200) || 'Untitled Note';
    const content = typeof input.content === 'string' ? input.content : '';
    const category = normalizeCategoryName(input.category);
    const tags = normalizeTags(input.tags);
    const imageIds = extractReferencedImageIds(content);

    const note: Note = {
      id: generateId('note'),
      title,
      content,
      imageIds,
      category,
      tags,
      pinned: Boolean(input.pinned),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await this.noteStore.put(note);
    if (imageIds.length > 0) {
      await this.imageRepository.assignImagesToNote(imageIds, note.id);
    }
    broadcastDataChange(STORE_NAMES.NOTES);
    return note;
  }

  async getNoteById(id: string): Promise<Note | null> {
    if (!id.trim()) return null;
    return this.noteStore.getById(id);
  }

  async updateNote(id: string, patch: UpdateNoteInput): Promise<Note> {
    const existing = await this.noteStore.getById(id);
    if (!existing) {
      throw new StorageError(`Note "${id}" was not found.`);
    }

    const nextContent = patch.content !== undefined ? patch.content : existing.content;
    const prevImageIds = existing.imageIds ?? extractReferencedImageIds(existing.content);
    const nextImageIds = extractReferencedImageIds(nextContent);

    const updated: Note = {
      ...existing,
      title:
        patch.title !== undefined
          ? patch.title.trim().slice(0, 200) || 'Untitled Note'
          : existing.title,
      content: nextContent,
      imageIds: nextImageIds,
      category:
        patch.category !== undefined
          ? normalizeCategoryName(patch.category)
          : existing.category,
      tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
      pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : existing.pinned,
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };

    await this.noteStore.put(updated);
    if (nextImageIds.length > 0) {
      await this.imageRepository.assignImagesToNote(nextImageIds, updated.id);
    }

    // Delete any previously attached image Blobs removed from this note and unused elsewhere
    const removedIds = prevImageIds.filter((imgId) => !nextImageIds.includes(imgId));
    if (removedIds.length > 0) {
      await this.pruneUnreferencedImages(removedIds);
    }

    broadcastDataChange(STORE_NAMES.NOTES);
    return updated;
  }

  private async pruneUnreferencedImages(candidateIds: string[]): Promise<void> {
    if (candidateIds.length === 0) return;
    const allNotes = await this.noteStore.getAll();
    const activeIds = new Set<string>();
    for (const note of allNotes) {
      for (const id of note.imageIds ?? extractReferencedImageIds(note.content)) {
        activeIds.add(id);
      }
    }
    for (const candidateId of candidateIds) {
      if (!activeIds.has(candidateId)) {
        await this.imageRepository.deleteImage(candidateId);
      }
    }
  }

  async togglePinNote(id: string): Promise<Note> {
    const existing = await this.noteStore.getById(id);
    if (!existing) {
      throw new StorageError(`Note "${id}" was not found.`);
    }
    return this.updateNote(id, { pinned: !existing.pinned });
  }

  async deleteNote(id: string): Promise<void> {
    const existing = await this.noteStore.getById(id);
    const attachedIds = existing
      ? existing.imageIds ?? extractReferencedImageIds(existing.content)
      : [];
    await this.noteStore.delete(id);
    if (attachedIds.length > 0) {
      await this.pruneUnreferencedImages(attachedIds);
    }
    broadcastDataChange(STORE_NAMES.NOTES);
  }

  async appendImageToNote(params: {
    noteId?: string;
    newNoteTitle?: string;
    newNoteCategory?: string;
    imageId: string;
    caption?: string;
  }): Promise<Note> {
    const snippet = buildNoteImageMarkdown(params.imageId, params.caption);
    if (params.noteId) {
      const target = await this.getNoteById(params.noteId);
      if (!target) {
        throw new StorageError(`Selected note "${params.noteId}" no longer exists.`);
      }
      const nextContent = target.content.trim()
        ? `${target.content.trim()}\n\n${snippet}`
        : snippet;
      return this.updateNote(target.id, { content: nextContent });
    }

    return this.createNote({
      title: params.newNoteTitle?.trim() || 'Visual Note',
      content: snippet,
      category: params.newNoteCategory || 'Research',
    });
  }

  async listNotes(filter: ListNotesFilter = {}): Promise<Note[]> {
    const all = await this.noteStore.getAll();
    const query = (filter.query ?? '').trim().toLowerCase();
    const categoryFilter = (filter.category ?? 'all').trim();
    const tagFilter = (filter.tag ?? '').trim().toLowerCase();

    const filtered = all.filter((note) => {
      if (filter.pinnedOnly && !note.pinned) return false;

      if (categoryFilter && categoryFilter !== 'all') {
        if (note.category.toLowerCase() !== categoryFilter.toLowerCase()) {
          return false;
        }
      }

      if (tagFilter) {
        const hasTag = note.tags.some((t) => t.toLowerCase() === tagFilter);
        if (!hasTag) return false;
      }

      if (query) {
        const inTitle = note.title.toLowerCase().includes(query);
        const inContent = note.content.toLowerCase().includes(query);
        const inTags = note.tags.some((t) => t.toLowerCase().includes(query));
        const inCategory = note.category.toLowerCase().includes(query);
        if (!inTitle && !inContent && !inTags && !inCategory) return false;
      }

      return true;
    });

    const sortBy = filter.sortBy ?? 'updatedAt';
    const sortDir = filter.sortDirection ?? 'desc';
    const pinnedFirst = filter.pinnedFirst ?? true;

    filtered.sort((a, b) => {
      if (pinnedFirst && a.pinned !== b.pinned) {
        return a.pinned ? -1 : 1;
      }
      const timeA = Date.parse(a[sortBy]);
      const timeB = Date.parse(b[sortBy]);
      const diff = (Number.isNaN(timeA) ? 0 : timeA) - (Number.isNaN(timeB) ? 0 : timeB);
      return sortDir === 'asc' ? diff : -diff;
    });

    return filtered;
  }

  async countNotes(): Promise<number> {
    return this.noteStore.count();
  }

  async listCategories(): Promise<NoteCategory[]> {
    const defaults: NoteCategory[] = DEFAULT_NOTE_CATEGORIES.map((name) => ({
      id: `default_${name.toLowerCase()}`,
      name,
      isDefault: true,
      createdAt: '1970-01-01T00:00:00.000Z',
    }));

    const custom = await this.categoryStore.getAll();
    const defaultNames = new Set(defaults.map((c) => c.name.toLowerCase()));
    const filteredCustom = custom
      .filter((c) => !defaultNames.has(c.name.toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name));

    return [...defaults, ...filteredCustom];
  }

  async createCustomCategory(rawName: string): Promise<NoteCategory> {
    const name = rawName.trim().slice(0, 40);
    if (!name) {
      throw new StorageError('Category name cannot be empty.');
    }

    const existing = await this.listCategories();
    const duplicate = existing.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (duplicate) {
      throw new StorageError(`Category "${duplicate.name}" already exists.`);
    }

    const category: NoteCategory = {
      id: generateId('cat'),
      name,
      isDefault: false,
      createdAt: nowIso(),
    };

    await this.categoryStore.put(category);
    broadcastDataChange(STORE_NAMES.NOTE_CATEGORIES);
    return category;
  }

  async deleteCustomCategory(categoryId: string): Promise<void> {
    const existing = await this.categoryStore.getById(categoryId);
    if (!existing) return;
    if (existing.isDefault) {
      throw new StorageError('Default categories cannot be deleted.');
    }

    // Reassign notes in deleted custom category to "Other"
    const allNotes = await this.noteStore.getAll();
    const affected = allNotes.filter(
      (n) => n.category.toLowerCase() === existing.name.toLowerCase(),
    );
    for (const note of affected) {
      await this.noteStore.put({
        ...note,
        category: 'Other',
        updatedAt: nowIso(),
      });
    }

    await this.categoryStore.delete(categoryId);
    broadcastDataChange(STORE_NAMES.NOTE_CATEGORIES);
    if (affected.length > 0) {
      broadcastDataChange(STORE_NAMES.NOTES);
    }
  }

  exportNoteAsMarkdown(note: Note): string {
    const lines = [
      `# ${note.title}`,
      '',
      `- **Category:** ${note.category}`,
      `- **Tags:** ${note.tags.length > 0 ? note.tags.join(', ') : 'None'}`,
      `- **Pinned:** ${note.pinned ? 'Yes' : 'No'}`,
      `- **Created:** ${note.createdAt}`,
      `- **Updated:** ${note.updatedAt}`,
      '',
      '---',
      '',
      note.content,
    ];
    return lines.join('\n');
  }

  exportNotesCollectionAsMarkdown(notes: Note[]): string {
    if (notes.length === 0) return '';
    return notes.map((note) => this.exportNoteAsMarkdown(note)).join('\n\n---\n\n');
  }
}

export const defaultNoteRepository = new NoteRepository();
