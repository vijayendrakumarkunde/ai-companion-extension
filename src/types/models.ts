import type { AIPlatform } from './platform';

export type MessageRole = 'user' | 'assistant';

export interface CheckpointContext {
  before?: string;
  after?: string;
}

export interface Checkpoint {
  id: string;
  title: string;
  content: string;
  role: MessageRole;
  platform: AIPlatform;
  conversationTitle: string;
  conversationUrl: string;
  messageIndex: number;
  messageFingerprint: string;
  context: CheckpointContext;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_NOTE_CATEGORIES = [
  'Personal',
  'College',
  'Projects',
  'Programming',
  'Ideas',
  'Research',
  'Other',
] as const;

export interface NoteCategory {
  id: string;
  name: string;
  isDefault: boolean;
  createdAt: string;
}

export type AllowedImageMimeType = 'image/png' | 'image/jpeg' | 'image/webp';

export interface NoteImageRecord {
  id: string;
  noteId: string | null;
  mimeType: AllowedImageMimeType;
  fileName: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  sourceUrl?: string | null;
  sourcePlatform?: AIPlatform | 'upload' | 'capture';
  blob: Blob;
  createdAt: string;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  imageIds?: string[];
  category: string;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type CapsuleDetailLevel = 'quick' | 'standard' | 'detailed';

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Capsule {
  id: string;
  title: string;
  content: string;
  sourcePlatform: AIPlatform | 'manual';
  sourceConversationUrl: string | null;
  projectId: string | null;
  tags: string[];
  pinned: boolean;
  detailLevel: CapsuleDetailLevel;
  version: number;
  partialDisclosure: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CapsuleVersion {
  id: string;
  capsuleId: string;
  versionNumber: number;
  title: string;
  content: string;
  detailLevel: CapsuleDetailLevel;
  changeNote: string;
  createdAt: string;
}

export interface ExtensionSettings {
  enableFloatingPageControls: boolean;
  autoHighlightOnJump: boolean;
  confirmBeforeInsert: boolean;
  defaultCapsuleDetailLevel: CapsuleDetailLevel;
  updatedAt: string;
}

export type NotesSortField = 'updatedAt' | 'createdAt';
export type SortDirection = 'desc' | 'asc';
export type NotesEditorMode = 'rich' | 'split' | 'edit' | 'preview';

export interface UserPreferences {
  notesSortField: NotesSortField;
  notesSortDirection: SortDirection;
  notesEditorMode: NotesEditorMode;
  lastNoteCategoryFilter: string;
  updatedAt: string;
}

export interface PendingJumpState {
  checkpointId: string;
  conversationUrl: string;
  platform: AIPlatform;
  role: MessageRole;
  messageIndex: number;
  messageFingerprint: string;
  contentPreview: string;
  fullContent: string;
  context: CheckpointContext;
  requestedAt: number;
}
