import {
  buildContextSnippet,
  computeMessageFingerprint,
  extractConversationId,
  normalizeConversationUrl,
  normalizeMessageText,
} from '@/core/services/fingerprint';
import { broadcastDataChange } from '@/core/storage/chromeStorage';
import { createStoreDriver } from '@/core/storage/indexedDb';
import { normalizeTags } from '@/core/storage/repositories/noteRepository';
import { STORE_NAMES, StorageError, type StoreDriver } from '@/core/storage/types';
import { nowIso } from '@/core/utils/date';
import { generateId } from '@/core/utils/id';
import type {
  Checkpoint,
  CheckpointContext,
  MessageRole,
  SortDirection,
} from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

export interface CreateCheckpointInput {
  title?: string;
  content: string;
  role: MessageRole;
  platform: AIPlatform;
  conversationTitle?: string;
  conversationUrl: string;
  messageIndex: number;
  context?: CheckpointContext;
  tags?: string[];
  pinned?: boolean;
}

export interface UpdateCheckpointInput {
  title?: string;
  tags?: string[];
  pinned?: boolean;
}

export interface ListCheckpointsFilter {
  query?: string;
  platform?: AIPlatform | 'all';
  tag?: string;
  pinnedOnly?: boolean;
  sortBy?: 'createdAt' | 'updatedAt';
  sortDirection?: SortDirection;
  pinnedFirst?: boolean;
}

export interface SaveCheckpointResult {
  checkpoint: Checkpoint;
  status: 'created' | 'duplicate';
}

function buildDefaultCheckpointTitle(content: string, role: MessageRole): string {
  const firstLine = normalizeMessageText(content.split('\n')[0] ?? content);
  if (!firstLine) {
    return role === 'user' ? 'User Prompt Checkpoint' : 'AI Response Checkpoint';
  }
  return firstLine.length > 72 ? `${firstLine.slice(0, 72)}…` : firstLine;
}

function sameConversationTarget(
  aUrl: string,
  aPlatform: AIPlatform,
  bUrl: string,
  bPlatform: AIPlatform,
): boolean {
  if (aPlatform !== bPlatform) return false;
  const aId = extractConversationId(aUrl, aPlatform);
  const bId = extractConversationId(bUrl, bPlatform);
  if (aId && bId) return aId === bId;
  return normalizeConversationUrl(aUrl) === normalizeConversationUrl(bUrl);
}

export class CheckpointRepository {
  constructor(
    private readonly checkpointStore: StoreDriver<Checkpoint> = createStoreDriver<Checkpoint>(
      STORE_NAMES.CHECKPOINTS,
    ),
  ) {}

  async createCheckpoint(input: CreateCheckpointInput): Promise<SaveCheckpointResult> {
    const trimmedContent = input.content.trim();
    if (!trimmedContent) {
      throw new StorageError('Cannot create a checkpoint from an empty message.');
    }

    if (!input.conversationUrl.trim()) {
      throw new StorageError('Conversation URL is required to save a checkpoint.');
    }

    const messageFingerprint = computeMessageFingerprint(input.role, trimmedContent);
    const normalizedUrl = normalizeConversationUrl(input.conversationUrl);

    // Prevent duplicate bookmarks for the same message in the same conversation
    const existingAll = await this.checkpointStore.getAll();
    const duplicate = existingAll.find(
      (cp) =>
        cp.role === input.role &&
        cp.messageFingerprint === messageFingerprint &&
        sameConversationTarget(cp.conversationUrl, cp.platform, normalizedUrl, input.platform),
    );

    if (duplicate) {
      return {
        checkpoint: duplicate,
        status: 'duplicate',
      };
    }

    const timestamp = nowIso();
    const title =
      (input.title ?? '').trim().slice(0, 200) ||
      buildDefaultCheckpointTitle(trimmedContent, input.role);
    const conversationTitle =
      (input.conversationTitle ?? '').trim().slice(0, 200) ||
      `${SUPPORTED_PLATFORMS[input.platform].shortName} Conversation`;

    const checkpoint: Checkpoint = {
      id: generateId('cp'),
      title,
      content: trimmedContent,
      role: input.role,
      platform: input.platform,
      conversationTitle,
      conversationUrl: normalizedUrl,
      messageIndex: Math.max(0, Math.floor(input.messageIndex)),
      messageFingerprint,
      context: {
        before: buildContextSnippet(input.context?.before),
        after: buildContextSnippet(input.context?.after),
      },
      tags: normalizeTags(input.tags),
      pinned: Boolean(input.pinned),
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await this.checkpointStore.put(checkpoint);
    broadcastDataChange(STORE_NAMES.CHECKPOINTS);
    return {
      checkpoint,
      status: 'created',
    };
  }

  async getCheckpointById(id: string): Promise<Checkpoint | null> {
    if (!id.trim()) return null;
    return this.checkpointStore.getById(id);
  }

  async updateCheckpoint(id: string, patch: UpdateCheckpointInput): Promise<Checkpoint> {
    const existing = await this.checkpointStore.getById(id);
    if (!existing) {
      throw new StorageError(`Checkpoint "${id}" was not found.`);
    }

    const updated: Checkpoint = {
      ...existing,
      title:
        patch.title !== undefined
          ? patch.title.trim().slice(0, 200) ||
            buildDefaultCheckpointTitle(existing.content, existing.role)
          : existing.title,
      tags: patch.tags !== undefined ? normalizeTags(patch.tags) : existing.tags,
      pinned: patch.pinned !== undefined ? Boolean(patch.pinned) : existing.pinned,
      createdAt: existing.createdAt,
      updatedAt: nowIso(),
    };

    await this.checkpointStore.put(updated);
    broadcastDataChange(STORE_NAMES.CHECKPOINTS);
    return updated;
  }

  async togglePinCheckpoint(id: string): Promise<Checkpoint> {
    const existing = await this.checkpointStore.getById(id);
    if (!existing) {
      throw new StorageError(`Checkpoint "${id}" was not found.`);
    }
    return this.updateCheckpoint(id, { pinned: !existing.pinned });
  }

  async deleteCheckpoint(id: string): Promise<void> {
    await this.checkpointStore.delete(id);
    broadcastDataChange(STORE_NAMES.CHECKPOINTS);
  }

  async listCheckpoints(filter: ListCheckpointsFilter = {}): Promise<Checkpoint[]> {
    const all = await this.checkpointStore.getAll();
    const query = (filter.query ?? '').trim().toLowerCase();
    const platformFilter = filter.platform ?? 'all';
    const tagFilter = (filter.tag ?? '').trim().toLowerCase();

    const filtered = all.filter((cp) => {
      if (filter.pinnedOnly && !cp.pinned) return false;

      if (platformFilter !== 'all' && cp.platform !== platformFilter) {
        return false;
      }

      if (tagFilter) {
        const hasTag = cp.tags.some((t) => t.toLowerCase() === tagFilter);
        if (!hasTag) return false;
      }

      if (query) {
        const inTitle = cp.title.toLowerCase().includes(query);
        const inContent = cp.content.toLowerCase().includes(query);
        const inConvTitle = cp.conversationTitle.toLowerCase().includes(query);
        const inTags = cp.tags.some((t) => t.toLowerCase().includes(query));
        if (!inTitle && !inContent && !inConvTitle && !inTags) return false;
      }

      return true;
    });

    const sortBy = filter.sortBy ?? 'createdAt';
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

  async findForConversation(url: string, platform: AIPlatform): Promise<Checkpoint[]> {
    const all = await this.checkpointStore.getAll();
    return all.filter((cp) =>
      sameConversationTarget(cp.conversationUrl, cp.platform, url, platform),
    );
  }

  async countCheckpoints(): Promise<number> {
    return this.checkpointStore.count();
  }

  async getPlatformCounts(): Promise<Record<AIPlatform, number>> {
    const counts: Record<AIPlatform, number> = {
      chatgpt: 0,
      gemini: 0,
      claude: 0,
      perplexity: 0,
    };
    const all = await this.checkpointStore.getAll();
    for (const cp of all) {
      counts[cp.platform] += 1;
    }
    return counts;
  }
}

export const defaultCheckpointRepository = new CheckpointRepository();
