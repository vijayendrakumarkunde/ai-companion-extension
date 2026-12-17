import { computeMessageFingerprint } from '@/core/services/fingerprint';
import type {
  Capsule,
  CapsuleDetailLevel,
  CapsuleVersion,
  Checkpoint,
  ExtensionSettings,
  MessageRole,
  Note,
  NoteCategory,
  Project,
  UserPreferences,
} from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_WORKSPACE_BACKUP_BYTES = 10 * 1024 * 1024; // 10 MB

export interface ValidatedCapsuleImport {
  title: string;
  content: string;
  sourcePlatform: AIPlatform | 'manual';
  sourceConversationUrl: string | null;
  tags: string[];
  detailLevel: CapsuleDetailLevel;
  partialDisclosure: string | null;
}

export class ImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportValidationError';
  }
}

function isValidDetailLevel(val: unknown): val is CapsuleDetailLevel {
  return val === 'quick' || val === 'standard' || val === 'detailed';
}

function isValidPlatformOrManual(val: unknown): val is AIPlatform | 'manual' {
  if (val === 'manual') return true;
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(SUPPORTED_PLATFORMS, val);
}

function validateSafeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validateCapsuleJsonImport(rawText: string): ValidatedCapsuleImport[] {
  if (!rawText || !rawText.trim()) {
    throw new ImportValidationError('Import file is empty.');
  }
  if (rawText.length > MAX_IMPORT_BYTES) {
    throw new ImportValidationError('Import file exceeds the 2 MB safety limit.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ImportValidationError('Invalid JSON syntax. Please select a valid AI Companion JSON export.');
  }

  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (typeof parsed === 'object' && parsed !== null) {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.capsules)) {
      items = obj.capsules;
    } else if (typeof obj.capsule === 'object' && obj.capsule !== null) {
      items = [obj.capsule];
    } else {
      items = [obj];
    }
  } else {
    throw new ImportValidationError('JSON root must be a capsule object or array.');
  }

  if (items.length === 0) {
    throw new ImportValidationError('No capsules were found in the JSON file.');
  }

  const validated: ValidatedCapsuleImport[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const entry = items[i];
    if (typeof entry !== 'object' || entry === null) {
      throw new ImportValidationError(`Invalid capsule entry at index ${i}.`);
    }
    const record = entry as Record<string, unknown>;
    const title = typeof record.title === 'string' ? record.title.trim().slice(0, 200) : '';
    const content = typeof record.content === 'string' ? record.content.trim() : '';

    if (!title) {
      throw new ImportValidationError(`Capsule at index ${i} is missing a valid title.`);
    }
    if (!content) {
      throw new ImportValidationError(`Capsule "${title}" has empty content.`);
    }

    const tags = Array.isArray(record.tags)
      ? record.tags.filter((t): t is string => typeof t === 'string').slice(0, 30)
      : [];

    validated.push({
      title,
      content,
      sourcePlatform: isValidPlatformOrManual(record.sourcePlatform)
        ? record.sourcePlatform
        : 'manual',
      sourceConversationUrl: validateSafeUrl(record.sourceConversationUrl),
      tags,
      detailLevel: isValidDetailLevel(record.detailLevel) ? record.detailLevel : 'standard',
      partialDisclosure:
        typeof record.partialDisclosure === 'string'
          ? record.partialDisclosure.trim().slice(0, 500) || null
          : null,
    });
  }

  return validated;
}

export function validateCapsuleMarkdownImport(
  rawText: string,
  fallbackFilename?: string,
): ValidatedCapsuleImport {
  if (!rawText || !rawText.trim()) {
    throw new ImportValidationError('Markdown file is empty.');
  }
  if (rawText.length > MAX_IMPORT_BYTES) {
    throw new ImportValidationError('Markdown file exceeds the 2 MB safety limit.');
  }

  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  let title = '';
  let contentStart = 0;

  if (lines[0]?.startsWith('# ')) {
    title = lines[0].slice(2).trim().slice(0, 200);
    contentStart = 1;
  }

  if (!title && fallbackFilename) {
    title = fallbackFilename.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim().slice(0, 200);
  }
  if (!title) {
    title = 'Imported Capsule';
  }

  const body = lines.slice(contentStart).join('\n').trim() || rawText.trim();

  return {
    title,
    content: body,
    sourcePlatform: 'manual',
    sourceConversationUrl: null,
    tags: ['imported'],
    detailLevel: 'standard',
    partialDisclosure: 'Imported from external Markdown file.',
  };
}

export interface SerializedNoteImage {
  id: string;
  noteId: string | null;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  fileName: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  sourceUrl?: string | null;
  sourcePlatform?: AIPlatform | 'upload' | 'capture';
  dataUrl: string;
  createdAt: string;
}

export interface WorkspaceBackupBundle {
  schemaVersion: 1;
  app: 'ai-companion-extension';
  exportedAt: string;
  checkpoints: Checkpoint[];
  notes: Note[];
  noteCategories: NoteCategory[];
  noteImages?: SerializedNoteImage[];
  projects: Project[];
  capsules: Capsule[];
  capsuleVersions: CapsuleVersion[];
  settings?: ExtensionSettings;
  preferences?: UserPreferences;
}

function isValidSupportedPlatform(val: unknown): val is AIPlatform {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(SUPPORTED_PLATFORMS, val);
}

function isValidMessageRole(val: unknown): val is MessageRole {
  return val === 'user' || val === 'assistant';
}

function sanitizeIsoString(val: unknown, fallback: string): string {
  if (typeof val !== 'string' || !val.trim()) return fallback;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? fallback : new Date(parsed).toISOString();
}

function sanitizeTags(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of val) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}

function validateCheckpointRecord(raw: unknown, idx: number, now: string): Checkpoint {
  if (typeof raw !== 'object' || raw === null) {
    throw new ImportValidationError(`Invalid checkpoint entry at index ${idx}.`);
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
  const content = typeof r.content === 'string' ? r.content.trim() : '';
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 200) : '';
  if (!id || !content) {
    throw new ImportValidationError(`Checkpoint at index ${idx} is missing a valid id or content.`);
  }
  if (!isValidMessageRole(r.role)) {
    throw new ImportValidationError(`Checkpoint "${id}" has an invalid message role.`);
  }
  if (!isValidSupportedPlatform(r.platform)) {
    throw new ImportValidationError(`Checkpoint "${id}" has an unsupported AI platform.`);
  }
  const safeUrl = validateSafeUrl(r.conversationUrl);
  if (!safeUrl) {
    throw new ImportValidationError(`Checkpoint "${id}" has an invalid or unsafe conversation URL.`);
  }

  const ctxRaw = typeof r.context === 'object' && r.context !== null ? (r.context as Record<string, unknown>) : {};
  const fingerprint =
    typeof r.messageFingerprint === 'string' && r.messageFingerprint.trim()
      ? r.messageFingerprint.trim().slice(0, 80)
      : computeMessageFingerprint(r.role, content);

  return {
    id,
    title: title || content.slice(0, 72),
    content,
    role: r.role,
    platform: r.platform,
    conversationTitle:
      typeof r.conversationTitle === 'string'
        ? r.conversationTitle.trim().slice(0, 200) || 'Saved Conversation'
        : 'Saved Conversation',
    conversationUrl: safeUrl,
    messageIndex:
      typeof r.messageIndex === 'number' && Number.isFinite(r.messageIndex) && r.messageIndex >= 0
        ? Math.floor(r.messageIndex)
        : 0,
    messageFingerprint: fingerprint,
    context: {
      before: typeof ctxRaw.before === 'string' ? ctxRaw.before.slice(0, 300) : undefined,
      after: typeof ctxRaw.after === 'string' ? ctxRaw.after.slice(0, 300) : undefined,
    },
    tags: sanitizeTags(r.tags),
    pinned: Boolean(r.pinned),
    createdAt: sanitizeIsoString(r.createdAt, now),
    updatedAt: sanitizeIsoString(r.updatedAt, now),
  };
}

function validateNoteRecord(raw: unknown, idx: number, now: string): Note {
  if (typeof raw !== 'object' || raw === null) {
    throw new ImportValidationError(`Invalid note entry at index ${idx}.`);
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
  if (!id) {
    throw new ImportValidationError(`Note at index ${idx} is missing a valid id.`);
  }
  const title =
    typeof r.title === 'string' ? r.title.trim().slice(0, 200) || 'Untitled Note' : 'Untitled Note';
  const content = typeof r.content === 'string' ? r.content : '';
  const category =
    typeof r.category === 'string' ? r.category.trim().slice(0, 40) || 'Personal' : 'Personal';

  const imageIds = Array.isArray(r.imageIds)
    ? r.imageIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 100)
    : undefined;

  return {
    id,
    title,
    content,
    ...(imageIds ? { imageIds } : {}),
    category,
    tags: sanitizeTags(r.tags),
    pinned: Boolean(r.pinned),
    createdAt: sanitizeIsoString(r.createdAt, now),
    updatedAt: sanitizeIsoString(r.updatedAt, now),
  };
}

function validateSerializedNoteImage(
  raw: unknown,
  idx: number,
  now: string,
): SerializedNoteImage {
  if (typeof raw !== 'object' || raw === null) {
    throw new ImportValidationError(`Invalid note image entry at index ${idx}.`);
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
  const dataUrl = typeof r.dataUrl === 'string' ? r.dataUrl.trim() : '';
  if (!id || !/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(dataUrl)) {
    throw new ImportValidationError(`Note image at index ${idx} has invalid id or image payload.`);
  }
  const rawMime = typeof r.mimeType === 'string' ? r.mimeType.toLowerCase() : 'image/png';
  const mimeType: 'image/png' | 'image/jpeg' | 'image/webp' =
    rawMime === 'image/jpeg' || rawMime === 'image/jpg'
      ? 'image/jpeg'
      : rawMime === 'image/webp'
        ? 'image/webp'
        : 'image/png';

  return {
    id,
    noteId: typeof r.noteId === 'string' && r.noteId.trim() ? r.noteId.trim() : null,
    mimeType,
    fileName:
      typeof r.fileName === 'string' && r.fileName.trim()
        ? r.fileName.trim().slice(0, 120)
        : 'image.png',
    sizeBytes:
      typeof r.sizeBytes === 'number' && Number.isFinite(r.sizeBytes) && r.sizeBytes > 0
        ? Math.floor(r.sizeBytes)
        : dataUrl.length,
    width: typeof r.width === 'number' && r.width > 0 ? Math.floor(r.width) : undefined,
    height: typeof r.height === 'number' && r.height > 0 ? Math.floor(r.height) : undefined,
    sourceUrl: validateSafeUrl(r.sourceUrl),
    sourcePlatform:
      r.sourcePlatform === 'upload' ||
      r.sourcePlatform === 'capture' ||
      isValidSupportedPlatform(r.sourcePlatform)
        ? r.sourcePlatform
        : 'upload',
    dataUrl,
    createdAt: sanitizeIsoString(r.createdAt, now),
  };
}

function validateCategoryRecord(raw: unknown, idx: number, now: string): NoteCategory {
  if (typeof raw !== 'object' || raw === null) {
    throw new ImportValidationError(`Invalid category entry at index ${idx}.`);
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 40) : '';
  if (!id || !name) {
    throw new ImportValidationError(`Note category at index ${idx} is missing id or name.`);
  }
  return {
    id,
    name,
    isDefault: Boolean(r.isDefault),
    createdAt: sanitizeIsoString(r.createdAt, now),
  };
}

function validateProjectRecord(raw: unknown, idx: number, now: string): Project {
  if (typeof raw !== 'object' || raw === null) {
    throw new ImportValidationError(`Invalid project entry at index ${idx}.`);
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 80) : '';
  if (!id || !name) {
    throw new ImportValidationError(`Project at index ${idx} is missing id or name.`);
  }
  return {
    id,
    name,
    description: typeof r.description === 'string' ? r.description.trim().slice(0, 300) : '',
    createdAt: sanitizeIsoString(r.createdAt, now),
    updatedAt: sanitizeIsoString(r.updatedAt, now),
  };
}

function validateCapsuleRecord(raw: unknown, idx: number, now: string): Capsule {
  if (typeof raw !== 'object' || raw === null) {
    throw new ImportValidationError(`Invalid capsule entry at index ${idx}.`);
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 200) : '';
  const content = typeof r.content === 'string' ? r.content.trim() : '';
  if (!id || !title || !content) {
    throw new ImportValidationError(`Capsule at index ${idx} is missing id, title, or content.`);
  }

  let sourceUrl: string | null = null;
  if (typeof r.sourceConversationUrl === 'string' && r.sourceConversationUrl.trim()) {
    sourceUrl = validateSafeUrl(r.sourceConversationUrl);
    if (!sourceUrl) {
      throw new ImportValidationError(`Capsule "${title}" has an unsafe source URL.`);
    }
  }

  return {
    id,
    title,
    content,
    sourcePlatform: isValidPlatformOrManual(r.sourcePlatform) ? r.sourcePlatform : 'manual',
    sourceConversationUrl: sourceUrl,
    projectId: typeof r.projectId === 'string' && r.projectId.trim() ? r.projectId.trim() : null,
    tags: sanitizeTags(r.tags),
    pinned: Boolean(r.pinned),
    detailLevel: isValidDetailLevel(r.detailLevel) ? r.detailLevel : 'standard',
    version:
      typeof r.version === 'number' && Number.isFinite(r.version) && r.version >= 1
        ? Math.floor(r.version)
        : 1,
    partialDisclosure:
      typeof r.partialDisclosure === 'string' ? r.partialDisclosure.trim().slice(0, 500) || null : null,
    createdAt: sanitizeIsoString(r.createdAt, now),
    updatedAt: sanitizeIsoString(r.updatedAt, now),
  };
}

function validateCapsuleVersionRecord(raw: unknown, idx: number, now: string): CapsuleVersion {
  if (typeof raw !== 'object' || raw === null) {
    throw new ImportValidationError(`Invalid capsule version entry at index ${idx}.`);
  }
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim().slice(0, 120) : '';
  const capsuleId = typeof r.capsuleId === 'string' ? r.capsuleId.trim().slice(0, 120) : '';
  const title = typeof r.title === 'string' ? r.title.trim().slice(0, 200) : '';
  const content = typeof r.content === 'string' ? r.content.trim() : '';
  if (!id || !capsuleId || !title || !content) {
    throw new ImportValidationError(`Capsule version at index ${idx} is missing required fields.`);
  }

  return {
    id,
    capsuleId,
    versionNumber:
      typeof r.versionNumber === 'number' && Number.isFinite(r.versionNumber) && r.versionNumber >= 1
        ? Math.floor(r.versionNumber)
        : 1,
    title,
    content,
    detailLevel: isValidDetailLevel(r.detailLevel) ? r.detailLevel : 'standard',
    changeNote:
      typeof r.changeNote === 'string' ? r.changeNote.trim().slice(0, 200) || 'Restored' : 'Restored',
    createdAt: sanitizeIsoString(r.createdAt, now),
  };
}

function validateSettingsObject(raw: unknown, now: string): ExtensionSettings | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  return {
    enableFloatingPageControls:
      typeof r.enableFloatingPageControls === 'boolean' ? r.enableFloatingPageControls : true,
    autoHighlightOnJump: typeof r.autoHighlightOnJump === 'boolean' ? r.autoHighlightOnJump : true,
    confirmBeforeInsert: typeof r.confirmBeforeInsert === 'boolean' ? r.confirmBeforeInsert : true,
    defaultCapsuleDetailLevel: isValidDetailLevel(r.defaultCapsuleDetailLevel)
      ? r.defaultCapsuleDetailLevel
      : 'standard',
    updatedAt: sanitizeIsoString(r.updatedAt, now),
  };
}

function validatePreferencesObject(raw: unknown, now: string): UserPreferences | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  return {
    notesSortField: r.notesSortField === 'createdAt' ? 'createdAt' : 'updatedAt',
    notesSortDirection: r.notesSortDirection === 'asc' ? 'asc' : 'desc',
    notesEditorMode:
      r.notesEditorMode === 'rich' ||
      r.notesEditorMode === 'split' ||
      r.notesEditorMode === 'edit' ||
      r.notesEditorMode === 'preview'
        ? r.notesEditorMode
        : 'rich',
    lastNoteCategoryFilter:
      typeof r.lastNoteCategoryFilter === 'string' && r.lastNoteCategoryFilter.trim()
        ? r.lastNoteCategoryFilter.trim().slice(0, 40)
        : 'all',
    updatedAt: sanitizeIsoString(r.updatedAt, now),
  };
}

export function validateWorkspaceBackupJson(rawText: string): WorkspaceBackupBundle {
  if (!rawText || !rawText.trim()) {
    throw new ImportValidationError('Backup file is empty.');
  }
  if (rawText.length > MAX_WORKSPACE_BACKUP_BYTES) {
    throw new ImportValidationError('Backup file exceeds the 10 MB safety limit.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ImportValidationError('Invalid JSON syntax in backup file.');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ImportValidationError('Workspace backup root must be a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'ai-companion-extension' || obj.schemaVersion !== 1) {
    throw new ImportValidationError(
      'Unrecognized backup format. Expected an AI Companion v1 workspace backup.',
    );
  }

  if (
    !Array.isArray(obj.checkpoints) &&
    !Array.isArray(obj.notes) &&
    !Array.isArray(obj.capsules)
  ) {
    throw new ImportValidationError(
      'Workspace backup must include checkpoints, notes, or capsules collections.',
    );
  }

  const now = new Date().toISOString();

  const checkpoints = Array.isArray(obj.checkpoints)
    ? obj.checkpoints.map((item, idx) => validateCheckpointRecord(item, idx, now))
    : [];
  const notes = Array.isArray(obj.notes)
    ? obj.notes.map((item, idx) => validateNoteRecord(item, idx, now))
    : [];
  const noteCategories = Array.isArray(obj.noteCategories)
    ? obj.noteCategories.map((item, idx) => validateCategoryRecord(item, idx, now))
    : [];
  const noteImages = Array.isArray(obj.noteImages)
    ? obj.noteImages.map((item, idx) => validateSerializedNoteImage(item, idx, now))
    : [];
  const projects = Array.isArray(obj.projects)
    ? obj.projects.map((item, idx) => validateProjectRecord(item, idx, now))
    : [];
  const capsules = Array.isArray(obj.capsules)
    ? obj.capsules.map((item, idx) => validateCapsuleRecord(item, idx, now))
    : [];
  const capsuleVersions = Array.isArray(obj.capsuleVersions)
    ? obj.capsuleVersions.map((item, idx) => validateCapsuleVersionRecord(item, idx, now))
    : [];

  return {
    schemaVersion: 1,
    app: 'ai-companion-extension',
    exportedAt: sanitizeIsoString(obj.exportedAt, now),
    checkpoints,
    notes,
    noteCategories,
    noteImages,
    projects,
    capsules,
    capsuleVersions,
    settings: validateSettingsObject(obj.settings, now),
    preferences: validatePreferencesObject(obj.preferences, now),
  };
}
