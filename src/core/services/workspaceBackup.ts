import {
  validateWorkspaceBackupJson,
  type SerializedNoteImage,
  type WorkspaceBackupBundle,
} from '@/core/security/importValidation';
import { extractConversationId, normalizeConversationUrl } from '@/core/services/fingerprint';
import {
  broadcastDataChange,
  defaultSettingsRepository,
  SettingsRepository,
} from '@/core/storage/chromeStorage';
import { createStoreDriver } from '@/core/storage/indexedDb';
import {
  blobToDataUrl,
  dataUrlToImageBlob,
} from '@/core/storage/repositories/noteImageRepository';
import { STORE_NAMES, type StoreDriver } from '@/core/storage/types';
import { nowIso } from '@/core/utils/date';
import type {
  Capsule,
  CapsuleVersion,
  Checkpoint,
  Note,
  NoteCategory,
  NoteImageRecord,
  Project,
} from '@/types/models';
import { SUPPORTED_PLATFORMS } from '@/types/platform';

export type BackupImportMode = 'merge' | 'replace';
export type ClearCollectionTarget = 'checkpoints' | 'notes' | 'capsules' | 'all';

export interface WorkspaceStores {
  checkpoints: StoreDriver<Checkpoint>;
  notes: StoreDriver<Note>;
  noteCategories: StoreDriver<NoteCategory>;
  noteImages: StoreDriver<NoteImageRecord>;
  capsules: StoreDriver<Capsule>;
  capsuleVersions: StoreDriver<CapsuleVersion>;
  projects: StoreDriver<Project>;
  settingsRepo: SettingsRepository;
}

export interface WorkspaceStorageStats {
  checkpoints: number;
  notes: number;
  noteCategories: number;
  noteImages: number;
  capsules: number;
  capsuleVersions: number;
  projects: number;
  totalItems: number;
  estimatedBytes: number;
}

export interface WorkspaceImportSummary {
  mode: BackupImportMode;
  importedCounts: {
    checkpoints: number;
    notes: number;
    noteCategories: number;
    noteImages: number;
    capsules: number;
    capsuleVersions: number;
    projects: number;
  };
  skippedDuplicates: number;
  settingsRestored: boolean;
}

function createDefaultWorkspaceStores(): WorkspaceStores {
  return {
    checkpoints: createStoreDriver<Checkpoint>(STORE_NAMES.CHECKPOINTS),
    notes: createStoreDriver<Note>(STORE_NAMES.NOTES),
    noteCategories: createStoreDriver<NoteCategory>(STORE_NAMES.NOTE_CATEGORIES),
    noteImages: createStoreDriver<NoteImageRecord>(STORE_NAMES.NOTE_IMAGES),
    capsules: createStoreDriver<Capsule>(STORE_NAMES.CAPSULES),
    capsuleVersions: createStoreDriver<CapsuleVersion>(STORE_NAMES.CAPSULE_VERSIONS),
    projects: createStoreDriver<Project>(STORE_NAMES.PROJECTS),
    settingsRepo: defaultSettingsRepository,
  };
}

function checkpointDuplicateKey(cp: Pick<Checkpoint, 'platform' | 'conversationUrl' | 'messageFingerprint'>): string {
  const convId = extractConversationId(cp.conversationUrl, cp.platform);
  const convKey = convId ?? normalizeConversationUrl(cp.conversationUrl);
  return `${cp.platform}::${convKey}::${cp.messageFingerprint}`;
}

export class WorkspaceBackupService {
  private readonly stores: WorkspaceStores;

  constructor(stores?: Partial<WorkspaceStores>) {
    const defaults = createDefaultWorkspaceStores();
    this.stores = {
      checkpoints: stores?.checkpoints ?? defaults.checkpoints,
      notes: stores?.notes ?? defaults.notes,
      noteCategories: stores?.noteCategories ?? defaults.noteCategories,
      noteImages: stores?.noteImages ?? defaults.noteImages,
      capsules: stores?.capsules ?? defaults.capsules,
      capsuleVersions: stores?.capsuleVersions ?? defaults.capsuleVersions,
      projects: stores?.projects ?? defaults.projects,
      settingsRepo: stores?.settingsRepo ?? defaults.settingsRepo,
    };
  }

  async exportBackupBundle(): Promise<WorkspaceBackupBundle> {
    const [
      checkpoints,
      notes,
      noteCategories,
      rawImages,
      projects,
      capsules,
      capsuleVersions,
      settings,
      preferences,
    ] = await Promise.all([
      this.stores.checkpoints.getAll(),
      this.stores.notes.getAll(),
      this.stores.noteCategories.getAll(),
      this.stores.noteImages.getAll(),
      this.stores.projects.getAll(),
      this.stores.capsules.getAll(),
      this.stores.capsuleVersions.getAll(),
      this.stores.settingsRepo.getSettings(),
      this.stores.settingsRepo.getPreferences(),
    ]);

    const noteImages: SerializedNoteImage[] = [];
    for (const img of rawImages) {
      if (!(img.blob instanceof Blob)) continue;
      const dataUrl = await blobToDataUrl(img.blob);
      noteImages.push({
        id: img.id,
        noteId: img.noteId,
        mimeType: img.mimeType,
        fileName: img.fileName,
        sizeBytes: img.sizeBytes,
        width: img.width,
        height: img.height,
        sourceUrl: img.sourceUrl,
        sourcePlatform: img.sourcePlatform,
        dataUrl,
        createdAt: img.createdAt,
      });
    }

    return {
      schemaVersion: 1,
      app: 'ai-companion-extension',
      exportedAt: nowIso(),
      checkpoints,
      notes,
      noteCategories,
      noteImages,
      projects,
      capsules,
      capsuleVersions,
      settings,
      preferences,
    };
  }

  async exportBackupJson(): Promise<string> {
    const bundle = await this.exportBackupBundle();
    return JSON.stringify(bundle, null, 2);
  }

  async exportWorkspaceMarkdown(): Promise<string> {
    const bundle = await this.exportBackupBundle();
    const projectMap = new Map(bundle.projects.map((p) => [p.id, p.name]));

    const sections: string[] = [
      '# AI Companion Workspace Export',
      '',
      `- **Exported At:** ${bundle.exportedAt}`,
      `- **Checkpoints:** ${bundle.checkpoints.length}`,
      `- **Independent Notes:** ${bundle.notes.length}`,
      `- **Conversation Capsules:** ${bundle.capsules.length}`,
      '',
      '---',
      '',
      '## 1. Message Checkpoints',
      '',
    ];

    if (bundle.checkpoints.length === 0) {
      sections.push('_No checkpoints saved._', '');
    } else {
      for (const cp of bundle.checkpoints) {
        sections.push(
          `### ${cp.title}`,
          `- **Platform:** ${SUPPORTED_PLATFORMS[cp.platform].name} (${cp.role})`,
          `- **Conversation:** ${cp.conversationTitle}`,
          `- **URL:** ${cp.conversationUrl}`,
          `- **Tags:** ${cp.tags.length > 0 ? cp.tags.join(', ') : 'None'}`,
          `- **Updated:** ${cp.updatedAt}`,
          '',
          cp.content,
          '',
          '---',
          '',
        );
      }
    }

    sections.push('## 2. Independent Notes', '');
    if (bundle.notes.length === 0) {
      sections.push('_No notes saved._', '');
    } else {
      for (const note of bundle.notes) {
        sections.push(
          `### ${note.title}`,
          `- **Category:** ${note.category}`,
          `- **Tags:** ${note.tags.length > 0 ? note.tags.join(', ') : 'None'}`,
          `- **Updated:** ${note.updatedAt}`,
          '',
          note.content,
          '',
          '---',
          '',
        );
      }
    }

    sections.push('## 3. Conversation Capsules', '');
    if (bundle.capsules.length === 0) {
      sections.push('_No capsules saved._', '');
    } else {
      for (const cap of bundle.capsules) {
        const sourceLabel =
          cap.sourcePlatform === 'manual' ? 'Manual' : SUPPORTED_PLATFORMS[cap.sourcePlatform].name;
        const projName = cap.projectId ? projectMap.get(cap.projectId) ?? 'Unknown' : 'None';
        sections.push(
          `### ${cap.title}`,
          `- **Source Platform:** ${sourceLabel}`,
          `- **Project:** ${projName}`,
          `- **Detail Level:** ${cap.detailLevel} (v${cap.version})`,
          `- **Tags:** ${cap.tags.length > 0 ? cap.tags.join(', ') : 'None'}`,
          `- **Updated:** ${cap.updatedAt}`,
          '',
          cap.content,
          '',
          '---',
          '',
        );
      }
    }

    return sections.join('\n');
  }

  async getStorageStats(): Promise<WorkspaceStorageStats> {
    const [
      checkpoints,
      notes,
      noteCategories,
      noteImages,
      projects,
      capsules,
      capsuleVersions,
    ] = await Promise.all([
      this.stores.checkpoints.getAll(),
      this.stores.notes.getAll(),
      this.stores.noteCategories.getAll(),
      this.stores.noteImages.getAll(),
      this.stores.projects.getAll(),
      this.stores.capsules.getAll(),
      this.stores.capsuleVersions.getAll(),
    ]);

    const json = JSON.stringify({
      checkpoints,
      notes,
      noteCategories,
      projects,
      capsules,
      capsuleVersions,
    });
    const textBytes =
      typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length;
    const imageBytes = noteImages.reduce((sum, img) => sum + (img.sizeBytes || 0), 0);

    return {
      checkpoints: checkpoints.length,
      notes: notes.length,
      noteCategories: noteCategories.length,
      noteImages: noteImages.length,
      capsules: capsules.length,
      capsuleVersions: capsuleVersions.length,
      projects: projects.length,
      totalItems: checkpoints.length + notes.length + capsules.length,
      estimatedBytes: textBytes + imageBytes,
    };
  }

  private deserializeNoteImages(serialized: SerializedNoteImage[] | undefined): NoteImageRecord[] {
    if (!serialized || serialized.length === 0) return [];
    const records: NoteImageRecord[] = [];
    for (const img of serialized) {
      const { blob, mimeType } = dataUrlToImageBlob(img.dataUrl);
      records.push({
        id: img.id,
        noteId: img.noteId,
        mimeType,
        fileName: img.fileName,
        sizeBytes: blob.size,
        width: img.width,
        height: img.height,
        sourceUrl: img.sourceUrl,
        sourcePlatform: img.sourcePlatform,
        blob,
        createdAt: img.createdAt,
      });
    }
    return records;
  }

  async importBackupJson(
    rawJson: string,
    mode: BackupImportMode = 'merge',
  ): Promise<WorkspaceImportSummary> {
    const bundle = validateWorkspaceBackupJson(rawJson);
    const decodedImages = this.deserializeNoteImages(bundle.noteImages);

    if (mode === 'replace') {
      await Promise.all([
        this.stores.checkpoints.clear(),
        this.stores.notes.clear(),
        this.stores.noteCategories.clear(),
        this.stores.noteImages.clear(),
        this.stores.projects.clear(),
        this.stores.capsules.clear(),
        this.stores.capsuleVersions.clear(),
      ]);

      await Promise.all([
        this.stores.checkpoints.putMany(bundle.checkpoints),
        this.stores.notes.putMany(bundle.notes),
        this.stores.noteCategories.putMany(bundle.noteCategories),
        this.stores.noteImages.putMany(decodedImages),
        this.stores.projects.putMany(bundle.projects),
        this.stores.capsules.putMany(bundle.capsules),
        this.stores.capsuleVersions.putMany(bundle.capsuleVersions),
      ]);

      let settingsRestored = false;
      if (bundle.settings) {
        const { updatedAt: _u, ...rest } = bundle.settings;
        await this.stores.settingsRepo.updateSettings(rest);
        settingsRestored = true;
      }
      if (bundle.preferences) {
        const { updatedAt: _u, ...rest } = bundle.preferences;
        await this.stores.settingsRepo.updatePreferences(rest);
      }

      broadcastDataChange(STORE_NAMES.CHECKPOINTS);
      broadcastDataChange(STORE_NAMES.NOTES);
      broadcastDataChange(STORE_NAMES.NOTE_CATEGORIES);
      broadcastDataChange(STORE_NAMES.NOTE_IMAGES);
      broadcastDataChange(STORE_NAMES.PROJECTS);
      broadcastDataChange(STORE_NAMES.CAPSULES);
      broadcastDataChange(STORE_NAMES.CAPSULE_VERSIONS);
      if (settingsRestored) broadcastDataChange('settings');

      return {
        mode: 'replace',
        importedCounts: {
          checkpoints: bundle.checkpoints.length,
          notes: bundle.notes.length,
          noteCategories: bundle.noteCategories.length,
          noteImages: decodedImages.length,
          capsules: bundle.capsules.length,
          capsuleVersions: bundle.capsuleVersions.length,
          projects: bundle.projects.length,
        },
        skippedDuplicates: 0,
        settingsRestored,
      };
    }

    // Merge mode: preserve existing items and skip duplicate IDs / fingerprints
    const [
      existingCheckpoints,
      existingNotes,
      existingCategories,
      existingImages,
      existingProjects,
      existingCapsules,
    ] = await Promise.all([
      this.stores.checkpoints.getAll(),
      this.stores.notes.getAll(),
      this.stores.noteCategories.getAll(),
      this.stores.noteImages.getAll(),
      this.stores.projects.getAll(),
      this.stores.capsules.getAll(),
    ]);

    let skippedDuplicates = 0;

    const existingCpIds = new Set(existingCheckpoints.map((c) => c.id));
    const existingCpKeys = new Set(existingCheckpoints.map(checkpointDuplicateKey));
    const newCheckpoints: Checkpoint[] = [];
    for (const cp of bundle.checkpoints) {
      const dupKey = checkpointDuplicateKey(cp);
      if (existingCpIds.has(cp.id) || existingCpKeys.has(dupKey)) {
        skippedDuplicates += 1;
        continue;
      }
      existingCpIds.add(cp.id);
      existingCpKeys.add(dupKey);
      newCheckpoints.push(cp);
    }

    const existingNoteIds = new Set(existingNotes.map((n) => n.id));
    const newNotes: Note[] = [];
    for (const note of bundle.notes) {
      if (existingNoteIds.has(note.id)) {
        skippedDuplicates += 1;
        continue;
      }
      existingNoteIds.add(note.id);
      newNotes.push(note);
    }

    const existingCatIds = new Set(existingCategories.map((c) => c.id));
    const existingCatNames = new Set(existingCategories.map((c) => c.name.toLowerCase()));
    const newCategories: NoteCategory[] = [];
    for (const cat of bundle.noteCategories) {
      if (existingCatIds.has(cat.id) || existingCatNames.has(cat.name.toLowerCase())) {
        skippedDuplicates += 1;
        continue;
      }
      existingCatIds.add(cat.id);
      existingCatNames.add(cat.name.toLowerCase());
      newCategories.push(cat);
    }

    const existingProjectIds = new Set(existingProjects.map((p) => p.id));
    const projectNameToId = new Map(existingProjects.map((p) => [p.name.toLowerCase(), p.id]));
    const projectIdRemap = new Map<string, string>();
    const newProjects: Project[] = [];
    for (const proj of bundle.projects) {
      const nameMatchId = projectNameToId.get(proj.name.toLowerCase());
      if (existingProjectIds.has(proj.id)) {
        skippedDuplicates += 1;
        continue;
      }
      if (nameMatchId) {
        projectIdRemap.set(proj.id, nameMatchId);
        skippedDuplicates += 1;
        continue;
      }
      existingProjectIds.add(proj.id);
      projectNameToId.set(proj.name.toLowerCase(), proj.id);
      newProjects.push(proj);
    }

    const existingCapsuleIds = new Set(existingCapsules.map((c) => c.id));
    const newCapsuleIds = new Set<string>();
    const newCapsules: Capsule[] = [];
    for (const cap of bundle.capsules) {
      if (existingCapsuleIds.has(cap.id)) {
        skippedDuplicates += 1;
        continue;
      }
      const mappedProjectId =
        cap.projectId && projectIdRemap.has(cap.projectId)
          ? projectIdRemap.get(cap.projectId)!
          : cap.projectId;
      existingCapsuleIds.add(cap.id);
      newCapsuleIds.add(cap.id);
      newCapsules.push({
        ...cap,
        projectId: mappedProjectId ?? null,
      });
    }

    const newVersions = bundle.capsuleVersions.filter((v) => newCapsuleIds.has(v.capsuleId));

    const existingImgIds = new Set(existingImages.map((img) => img.id));
    const newImages: NoteImageRecord[] = [];
    for (const img of decodedImages) {
      if (existingImgIds.has(img.id)) {
        skippedDuplicates += 1;
        continue;
      }
      existingImgIds.add(img.id);
      newImages.push(img);
    }

    await Promise.all([
      this.stores.checkpoints.putMany(newCheckpoints),
      this.stores.notes.putMany(newNotes),
      this.stores.noteCategories.putMany(newCategories),
      this.stores.noteImages.putMany(newImages),
      this.stores.projects.putMany(newProjects),
      this.stores.capsules.putMany(newCapsules),
      this.stores.capsuleVersions.putMany(newVersions),
    ]);

    if (newCheckpoints.length > 0) broadcastDataChange(STORE_NAMES.CHECKPOINTS);
    if (newNotes.length > 0) broadcastDataChange(STORE_NAMES.NOTES);
    if (newCategories.length > 0) broadcastDataChange(STORE_NAMES.NOTE_CATEGORIES);
    if (newImages.length > 0) broadcastDataChange(STORE_NAMES.NOTE_IMAGES);
    if (newProjects.length > 0) broadcastDataChange(STORE_NAMES.PROJECTS);
    if (newCapsules.length > 0) broadcastDataChange(STORE_NAMES.CAPSULES);
    if (newVersions.length > 0) broadcastDataChange(STORE_NAMES.CAPSULE_VERSIONS);

    return {
      mode: 'merge',
      importedCounts: {
        checkpoints: newCheckpoints.length,
        notes: newNotes.length,
        noteCategories: newCategories.length,
        noteImages: newImages.length,
        capsules: newCapsules.length,
        capsuleVersions: newVersions.length,
        projects: newProjects.length,
      },
      skippedDuplicates,
      settingsRestored: false,
    };
  }

  async clearCollection(target: ClearCollectionTarget): Promise<void> {
    if (target === 'checkpoints' || target === 'all') {
      await this.stores.checkpoints.clear();
      broadcastDataChange(STORE_NAMES.CHECKPOINTS);
    }

    if (target === 'notes' || target === 'all') {
      await Promise.all([
        this.stores.notes.clear(),
        this.stores.noteCategories.clear(),
        this.stores.noteImages.clear(),
      ]);
      broadcastDataChange(STORE_NAMES.NOTES);
      broadcastDataChange(STORE_NAMES.NOTE_CATEGORIES);
      broadcastDataChange(STORE_NAMES.NOTE_IMAGES);
    }

    if (target === 'capsules' || target === 'all') {
      await Promise.all([
        this.stores.capsules.clear(),
        this.stores.capsuleVersions.clear(),
        this.stores.projects.clear(),
      ]);
      broadcastDataChange(STORE_NAMES.CAPSULES);
      broadcastDataChange(STORE_NAMES.CAPSULE_VERSIONS);
      broadcastDataChange(STORE_NAMES.PROJECTS);
    }

    if (target === 'all') {
      await this.stores.settingsRepo.resetSettings();
      await this.stores.settingsRepo.setPendingJump(null);
      broadcastDataChange('settings');
    }
  }
}

export const defaultWorkspaceBackupService = new WorkspaceBackupService();
