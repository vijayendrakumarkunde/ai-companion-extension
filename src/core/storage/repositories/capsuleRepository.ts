import {
  validateCapsuleJsonImport,
  validateCapsuleMarkdownImport,
} from '@/core/security/importValidation';
import { broadcastDataChange } from '@/core/storage/chromeStorage';
import { createStoreDriver } from '@/core/storage/indexedDb';
import { normalizeTags } from '@/core/storage/repositories/noteRepository';
import { STORE_NAMES, StorageError, type StoreDriver } from '@/core/storage/types';
import { nowIso } from '@/core/utils/date';
import { generateId } from '@/core/utils/id';
import type {
  Capsule,
  CapsuleDetailLevel,
  CapsuleVersion,
  Project,
  SortDirection,
} from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

export interface CreateCapsuleInput {
  title: string;
  content: string;
  sourcePlatform?: AIPlatform | 'manual';
  sourceConversationUrl?: string | null;
  projectId?: string | null;
  tags?: string[];
  pinned?: boolean;
  detailLevel?: CapsuleDetailLevel;
  partialDisclosure?: string | null;
  changeNote?: string;
}

export interface UpdateCapsuleInput {
  title?: string;
  content?: string;
  projectId?: string | null;
  tags?: string[];
  pinned?: boolean;
  detailLevel?: CapsuleDetailLevel;
  partialDisclosure?: string | null;
}

export interface ListCapsulesFilter {
  query?: string;
  projectId?: string | 'all' | 'unassigned';
  sourcePlatform?: AIPlatform | 'manual' | 'all';
  detailLevel?: CapsuleDetailLevel | 'all';
  pinnedOnly?: boolean;
  sortBy?: 'createdAt' | 'updatedAt';
  sortDirection?: SortDirection;
  pinnedFirst?: boolean;
}

export interface CapsuleJsonExportBundle {
  schemaVersion: 1;
  exportedAt: string;
  capsule: Capsule;
  versions: CapsuleVersion[];
}

export class CapsuleRepository {
  constructor(
    private readonly capsuleStore: StoreDriver<Capsule> = createStoreDriver<Capsule>(
      STORE_NAMES.CAPSULES,
    ),
    private readonly versionStore: StoreDriver<CapsuleVersion> = createStoreDriver<CapsuleVersion>(
      STORE_NAMES.CAPSULE_VERSIONS,
    ),
    private readonly projectStore: StoreDriver<Project> = createStoreDriver<Project>(
      STORE_NAMES.PROJECTS,
    ),
  ) {}

  // --- Projects ---

  async listProjects(): Promise<Project[]> {
    const all = await this.projectStore.getAll();
    return all.sort((a, b) => a.name.localeCompare(b.name));
  }

  async createProject(rawName: string, description = ''): Promise<Project> {
    const name = rawName.trim().slice(0, 80);
    if (!name) {
      throw new StorageError('Project name cannot be empty.');
    }

    const existing = await this.projectStore.getAll();
    if (existing.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
      throw new StorageError(`Project "${name}" already exists.`);
    }

    const timestamp = nowIso();
    const project: Project = {
      id: generateId('proj'),
      name,
      description: description.trim().slice(0, 300),
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await this.projectStore.put(project);
    broadcastDataChange(STORE_NAMES.PROJECTS);
    return project;
  }

  async renameProject(id: string, rawName: string): Promise<Project> {
    const existing = await this.projectStore.getById(id);
    if (!existing) {
      throw new StorageError(`Project "${id}" was not found.`);
    }
    const name = rawName.trim().slice(0, 80);
    if (!name) {
      throw new StorageError('Project name cannot be empty.');
    }
    const all = await this.projectStore.getAll();
    if (all.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) {
      throw new StorageError(`Project "${name}" already exists.`);
    }
    const updated: Project = {
      ...existing,
      name,
      updatedAt: nowIso(),
    };
    await this.projectStore.put(updated);
    broadcastDataChange(STORE_NAMES.PROJECTS);
    return updated;
  }

  async deleteProject(id: string): Promise<void> {
    const allCapsules = await this.capsuleStore.getAll();
    const affected = allCapsules.filter((c) => c.projectId === id);
    for (const capsule of affected) {
      await this.capsuleStore.put({
        ...capsule,
        projectId: null,
        updatedAt: nowIso(),
      });
    }
    await this.projectStore.delete(id);
    broadcastDataChange(STORE_NAMES.PROJECTS);
    if (affected.length > 0) {
      broadcastDataChange(STORE_NAMES.CAPSULES);
    }
  }

  // --- Capsules & Versioning ---

  async createCapsule(input: CreateCapsuleInput): Promise<Capsule> {
    const title = input.title.trim().slice(0, 200);
    const content = input.content.trim();
    if (!title) {
      throw new StorageError('Capsule title cannot be empty.');
    }
    if (!content) {
      throw new StorageError('Capsule content cannot be empty.');
    }

    const timestamp = nowIso();
    const detailLevel: CapsuleDetailLevel = input.detailLevel ?? 'standard';

    const capsule: Capsule = {
      id: generateId('cap'),
      title,
      content,
      sourcePlatform: input.sourcePlatform ?? 'manual',
      sourceConversationUrl: input.sourceConversationUrl?.trim() || null,
      projectId: input.projectId ?? null,
      tags: normalizeTags(input.tags),
      pinned: Boolean(input.pinned),
      detailLevel,
      version: 1,
      partialDisclosure: input.partialDisclosure?.trim() || null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    const initialVersion: CapsuleVersion = {
      id: generateId('capv'),
      capsuleId: capsule.id,
      versionNumber: 1,
      title: capsule.title,
      content: capsule.content,
      detailLevel: capsule.detailLevel,
      changeNote: input.changeNote?.trim() || 'Initial version',
      createdAt: timestamp,
    };

    await this.capsuleStore.put(capsule);
    await this.versionStore.put(initialVersion);
    broadcastDataChange(STORE_NAMES.CAPSULES);
    broadcastDataChange(STORE_NAMES.CAPSULE_VERSIONS);
    return capsule;
  }

  async getCapsuleById(id: string): Promise<Capsule | null> {
    if (!id.trim()) return null;
    return this.capsuleStore.getById(id);
  }

  async updateCapsule(
    id: string,
    patch: UpdateCapsuleInput,
    changeNote?: string,
  ): Promise<Capsule> {
    const existing = await this.capsuleStore.getById(id);
    if (!existing) {
      throw new StorageError(`Capsule "${id}" was not found.`);
    }

    const nextTitle =
      patch.title !== undefined ? patch.title.trim().slice(0, 200) : existing.title;
    const nextContent =
      patch.content !== undefined ? patch.content.trim() : existing.content;
    const nextDetailLevel = patch.detailLevel ?? existing.detailLevel;

    if (!nextTitle) {
      throw new StorageError('Capsule title cannot be empty.');
    }
    if (!nextContent) {
      throw new StorageError('Capsule content cannot be empty.');
    }

    const contentChanged =
      nextTitle !== existing.title ||
      nextContent !== existing.content ||
      nextDetailLevel !== existing.detailLevel;

    const timestamp = nowIso();
    const nextVersion = contentChanged ? existing.version + 1 : existing.version;

    const updated: Capsule = {
      ...existing,
      title: nextTitle,
      content: nextContent,
      detailLevel: nextDetailLevel,
      projectId: patch.projectId !== undefined ? patch.projectId : existing.projectId,
      tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
      pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : existing.pinned,
      partialDisclosure:
        patch.partialDisclosure !== undefined
          ? patch.partialDisclosure
          : existing.partialDisclosure,
      version: nextVersion,
      createdAt: existing.createdAt,
      updatedAt: timestamp,
    };

    if (contentChanged) {
      const snapshot: CapsuleVersion = {
        id: generateId('capv'),
        capsuleId: updated.id,
        versionNumber: nextVersion,
        title: updated.title,
        content: updated.content,
        detailLevel: updated.detailLevel,
        changeNote: changeNote?.trim() || `Updated to v${nextVersion}`,
        createdAt: timestamp,
      };
      await this.versionStore.put(snapshot);
      broadcastDataChange(STORE_NAMES.CAPSULE_VERSIONS);
    }

    await this.capsuleStore.put(updated);
    broadcastDataChange(STORE_NAMES.CAPSULES);
    return updated;
  }

  async togglePinCapsule(id: string): Promise<Capsule> {
    const existing = await this.capsuleStore.getById(id);
    if (!existing) {
      throw new StorageError(`Capsule "${id}" was not found.`);
    }
    return this.updateCapsule(id, { pinned: !existing.pinned });
  }

  async duplicateCapsule(id: string): Promise<Capsule> {
    const existing = await this.capsuleStore.getById(id);
    if (!existing) {
      throw new StorageError(`Capsule "${id}" was not found.`);
    }
    return this.createCapsule({
      title: `${existing.title} (Copy)`.slice(0, 200),
      content: existing.content,
      sourcePlatform: existing.sourcePlatform,
      sourceConversationUrl: existing.sourceConversationUrl,
      projectId: existing.projectId,
      tags: existing.tags,
      pinned: false,
      detailLevel: existing.detailLevel,
      partialDisclosure: existing.partialDisclosure,
      changeNote: `Duplicated from "${existing.title}" (v${existing.version})`,
    });
  }

  async deleteCapsule(id: string): Promise<void> {
    const versions = await this.listVersions(id);
    for (const v of versions) {
      await this.versionStore.delete(v.id);
    }
    await this.capsuleStore.delete(id);
    broadcastDataChange(STORE_NAMES.CAPSULES);
    broadcastDataChange(STORE_NAMES.CAPSULE_VERSIONS);
  }

  async listCapsules(filter: ListCapsulesFilter = {}): Promise<Capsule[]> {
    const all = await this.capsuleStore.getAll();
    const query = (filter.query ?? '').trim().toLowerCase();
    const projectFilter = filter.projectId ?? 'all';
    const platformFilter = filter.sourcePlatform ?? 'all';
    const levelFilter = filter.detailLevel ?? 'all';

    const filtered = all.filter((cap) => {
      if (filter.pinnedOnly && !cap.pinned) return false;

      if (projectFilter === 'unassigned') {
        if (cap.projectId !== null) return false;
      } else if (projectFilter !== 'all') {
        if (cap.projectId !== projectFilter) return false;
      }

      if (platformFilter !== 'all' && cap.sourcePlatform !== platformFilter) {
        return false;
      }

      if (levelFilter !== 'all' && cap.detailLevel !== levelFilter) {
        return false;
      }

      if (query) {
        const inTitle = cap.title.toLowerCase().includes(query);
        const inContent = cap.content.toLowerCase().includes(query);
        const inTags = cap.tags.some((t) => t.toLowerCase().includes(query));
        if (!inTitle && !inContent && !inTags) return false;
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

  async countCapsules(): Promise<number> {
    return this.capsuleStore.count();
  }

  async listVersions(capsuleId: string): Promise<CapsuleVersion[]> {
    const all = await this.versionStore.getAll();
    return all
      .filter((v) => v.capsuleId === capsuleId)
      .sort((a, b) => b.versionNumber - a.versionNumber);
  }

  async restoreVersion(capsuleId: string, versionId: string): Promise<Capsule> {
    const version = await this.versionStore.getById(versionId);
    if (!version || version.capsuleId !== capsuleId) {
      throw new StorageError('Selected version snapshot was not found.');
    }

    return this.updateCapsule(
      capsuleId,
      {
        title: version.title,
        content: version.content,
        detailLevel: version.detailLevel,
      },
      `Restored from v${version.versionNumber}`,
    );
  }

  // --- Export & Import ---

  exportCapsuleAsMarkdown(capsule: Capsule): string {
    const sourceLabel =
      capsule.sourcePlatform === 'manual'
        ? 'Manual'
        : SUPPORTED_PLATFORMS[capsule.sourcePlatform].name;

    return [
      `# ${capsule.title}`,
      '',
      `- **Source Platform:** ${sourceLabel}`,
      `- **Detail Level:** ${capsule.detailLevel}`,
      `- **Version:** v${capsule.version}`,
      `- **Tags:** ${capsule.tags.length > 0 ? capsule.tags.join(', ') : 'None'}`,
      `- **Created:** ${capsule.createdAt}`,
      `- **Updated:** ${capsule.updatedAt}`,
      capsule.sourceConversationUrl ? `- **Source URL:** ${capsule.sourceConversationUrl}` : null,
      capsule.partialDisclosure ? `- **Visibility Note:** ${capsule.partialDisclosure}` : null,
      '',
      '---',
      '',
      capsule.content,
    ]
      .filter((l): l is string => l !== null)
      .join('\n');
  }

  async exportCapsuleAsJson(capsuleId: string): Promise<string> {
    const capsule = await this.getCapsuleById(capsuleId);
    if (!capsule) {
      throw new StorageError('Capsule not found for export.');
    }
    const versions = await this.listVersions(capsuleId);
    const bundle: CapsuleJsonExportBundle = {
      schemaVersion: 1,
      exportedAt: nowIso(),
      capsule,
      versions,
    };
    return JSON.stringify(bundle, null, 2);
  }

  async importCapsulesFromJson(rawJson: string): Promise<Capsule[]> {
    const items = validateCapsuleJsonImport(rawJson);
    const created: Capsule[] = [];
    for (const item of items) {
      const cap = await this.createCapsule({
        title: item.title,
        content: item.content,
        sourcePlatform: item.sourcePlatform,
        sourceConversationUrl: item.sourceConversationUrl,
        tags: item.tags,
        detailLevel: item.detailLevel,
        partialDisclosure: item.partialDisclosure,
        changeNote: 'Imported from JSON',
      });
      created.push(cap);
    }
    return created;
  }

  async importCapsuleFromMarkdown(rawMd: string, filename?: string): Promise<Capsule> {
    const validated = validateCapsuleMarkdownImport(rawMd, filename);
    return this.createCapsule({
      title: validated.title,
      content: validated.content,
      sourcePlatform: validated.sourcePlatform,
      tags: validated.tags,
      detailLevel: validated.detailLevel,
      partialDisclosure: validated.partialDisclosure,
      changeNote: 'Imported from Markdown',
    });
  }
}

export const defaultCapsuleRepository = new CapsuleRepository();
