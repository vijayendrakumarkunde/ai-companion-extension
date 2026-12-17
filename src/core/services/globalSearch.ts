import {
  CapsuleRepository,
  defaultCapsuleRepository,
} from '@/core/storage/repositories/capsuleRepository';
import {
  CheckpointRepository,
  defaultCheckpointRepository,
} from '@/core/storage/repositories/checkpointRepository';
import {
  defaultNoteRepository,
  NoteRepository,
} from '@/core/storage/repositories/noteRepository';
import { stripImageTokensForSnippet } from '@/core/utils/richText';
import type {
  Capsule,
  Checkpoint,
  MessageRole,
  Project,
} from '@/types/models';
import type { AIPlatform } from '@/types/platform';

export type SearchContentType = 'all' | 'checkpoint' | 'note' | 'capsule';
export type SearchDatePreset = 'all' | 'today' | '7d' | '30d' | 'custom';
export type SearchSortBy = 'relevance' | 'updatedAt' | 'createdAt';

export interface GlobalSearchQuery {
  query?: string;
  contentType?: SearchContentType;
  platform?: AIPlatform | 'manual' | 'all';
  tag?: string;
  projectId?: string | 'all' | 'unassigned';
  datePreset?: SearchDatePreset;
  dateFrom?: string;
  dateTo?: string;
  pinnedOnly?: boolean;
  sortBy?: SearchSortBy;
}

export interface GlobalSearchItem {
  id: string;
  type: Exclude<SearchContentType, 'all'>;
  title: string;
  snippet: string;
  platform: AIPlatform | 'manual' | null;
  role?: MessageRole;
  category?: string;
  projectId?: string | null;
  projectName?: string;
  conversationTitle?: string;
  conversationUrl?: string | null;
  version?: number;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  route: string;
  score: number;
  checkpointRef?: Checkpoint;
}

export interface GlobalSearchResponse {
  results: GlobalSearchItem[];
  countsByType: {
    all: number;
    checkpoint: number;
    note: number;
    capsule: number;
  };
  availableTags: string[];
  projects: Project[];
}

export interface SearchRepositories {
  checkpoints: CheckpointRepository;
  notes: NoteRepository;
  capsules: CapsuleRepository;
}

export function buildMatchSnippet(content: string, rawQuery: string, maxLen = 190): string {
  const clean = content.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Empty item';

  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
  }

  const idx = clean.toLowerCase().indexOf(q);
  if (idx === -1 || clean.length <= maxLen) {
    return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
  }

  const lead = Math.max(0, idx - 55);
  const tail = Math.min(clean.length, lead + maxLen);
  const slice = clean.slice(lead, tail);
  return `${lead > 0 ? '…' : ''}${slice}${tail < clean.length ? '…' : ''}`;
}

function resolveDateBounds(filter: GlobalSearchQuery): { startMs: number | null; endMs: number | null } {
  const preset = filter.datePreset ?? 'all';
  if (preset === 'all') {
    return { startMs: null, endMs: null };
  }

  const now = new Date();
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return { startMs: start, endMs: null };
  }

  if (preset === '7d') {
    return { startMs: Date.now() - 7 * 24 * 60 * 60 * 1000, endMs: null };
  }

  if (preset === '30d') {
    return { startMs: Date.now() - 30 * 24 * 60 * 60 * 1000, endMs: null };
  }

  // Custom date range (`YYYY-MM-DD`)
  let startMs: number | null = null;
  let endMs: number | null = null;
  if (filter.dateFrom) {
    const parsed = Date.parse(`${filter.dateFrom}T00:00:00`);
    if (!Number.isNaN(parsed)) startMs = parsed;
  }
  if (filter.dateTo) {
    const parsed = Date.parse(`${filter.dateTo}T23:59:59.999`);
    if (!Number.isNaN(parsed)) endMs = parsed;
  }
  return { startMs, endMs };
}

function computeRelevanceScore(
  title: string,
  content: string,
  tags: string[],
  extraFields: string[],
  pinned: boolean,
  updatedAt: string,
  queryLower: string,
): number {
  let score = pinned ? 15 : 0;

  if (!queryLower) {
    const ageHours = Math.max(0, (Date.now() - Date.parse(updatedAt)) / (1000 * 60 * 60));
    return score + Math.max(0, 100 - Math.min(100, ageHours * 0.25));
  }

  const titleLower = title.toLowerCase();
  const contentLower = content.toLowerCase();

  if (titleLower === queryLower) score += 120;
  else if (titleLower.startsWith(queryLower)) score += 90;
  else if (titleLower.includes(queryLower)) score += 65;

  if (tags.some((t) => t.toLowerCase() === queryLower)) score += 55;
  else if (tags.some((t) => t.toLowerCase().includes(queryLower))) score += 35;

  if (extraFields.some((f) => f.toLowerCase().includes(queryLower))) score += 30;
  if (contentLower.includes(queryLower)) score += 25;

  // Support multi-word keyword matching cleanly when full phrase isn't adjacent
  const tokens = queryLower.split(/\s+/).filter((tok) => tok.length >= 2);
  if (tokens.length > 1) {
    const combined = `${titleLower} ${contentLower} ${tags.join(' ').toLowerCase()} ${extraFields.join(' ').toLowerCase()}`;
    const matchedTokens = tokens.filter((tok) => combined.includes(tok));
    score += matchedTokens.length * 10;
  }

  return score;
}

function matchesTextQuery(
  title: string,
  content: string,
  tags: string[],
  extraFields: string[],
  queryLower: string,
): boolean {
  if (!queryLower) return true;

  const combined = `${title} ${content} ${tags.join(' ')} ${extraFields.join(' ')}`.toLowerCase();
  if (combined.includes(queryLower)) return true;

  const tokens = queryLower.split(/\s+/).filter(Boolean);
  return tokens.length > 1 && tokens.every((tok) => combined.includes(tok));
}

export class GlobalSearchService {
  private readonly repos: SearchRepositories;

  constructor(repos?: Partial<SearchRepositories>) {
    this.repos = {
      checkpoints: repos?.checkpoints ?? defaultCheckpointRepository,
      notes: repos?.notes ?? defaultNoteRepository,
      capsules: repos?.capsules ?? defaultCapsuleRepository,
    };
  }

  async search(filter: GlobalSearchQuery = {}): Promise<GlobalSearchResponse> {
    const [checkpoints, notes, capsules, projects] = await Promise.all([
      this.repos.checkpoints.listCheckpoints({ pinnedFirst: false }),
      this.repos.notes.listNotes({ pinnedFirst: false }),
      this.repos.capsules.listCapsules({ pinnedFirst: false }),
      this.repos.capsules.listProjects(),
    ]);

    const projectMap = new Map(projects.map((p) => [p.id, p.name]));
    const tagSet = new Map<string, string>();

    const collectTags = (tags: string[]) => {
      for (const tag of tags) {
        const key = tag.toLowerCase();
        if (!tagSet.has(key)) tagSet.set(key, tag);
      }
    };

    const queryRaw = (filter.query ?? '').trim();
    const queryLower = queryRaw.toLowerCase();
    const platformFilter = filter.platform ?? 'all';
    const tagFilter = (filter.tag ?? 'all').trim().toLowerCase();
    const projectFilter = filter.projectId ?? 'all';
    const pinnedOnly = Boolean(filter.pinnedOnly);
    const { startMs, endMs } = resolveDateBounds(filter);

    const unified: GlobalSearchItem[] = [];

    const checkDate = (iso: string): boolean => {
      const time = Date.parse(iso);
      if (Number.isNaN(time)) return startMs === null && endMs === null;
      if (startMs !== null && time < startMs) return false;
      if (endMs !== null && time > endMs) return false;
      return true;
    };

    const checkCommon = (
      tags: string[],
      pinned: boolean,
      updatedAt: string,
      platform: AIPlatform | 'manual' | null,
      itemProjectId: string | null | undefined,
      isCapsule: boolean,
    ): boolean => {
      if (pinnedOnly && !pinned) return false;
      if (platformFilter !== 'all' && platform !== platformFilter) return false;
      if (tagFilter !== 'all' && tagFilter !== '') {
        if (!tags.some((t) => t.toLowerCase() === tagFilter)) return false;
      }
      if (projectFilter !== 'all') {
        if (!isCapsule) return false;
        if (projectFilter === 'unassigned') {
          if (itemProjectId) return false;
        } else if (itemProjectId !== projectFilter) {
          return false;
        }
      }
      return checkDate(updatedAt);
    };

    for (const cp of checkpoints) {
      collectTags(cp.tags);
      if (!checkCommon(cp.tags, cp.pinned, cp.updatedAt, cp.platform, null, false)) continue;
      if (!matchesTextQuery(cp.title, cp.content, cp.tags, [cp.conversationTitle], queryLower)) {
        continue;
      }
      unified.push({
        id: cp.id,
        type: 'checkpoint',
        title: cp.title,
        snippet: buildMatchSnippet(cp.content, queryRaw),
        platform: cp.platform,
        role: cp.role,
        conversationTitle: cp.conversationTitle,
        conversationUrl: cp.conversationUrl,
        tags: cp.tags,
        pinned: cp.pinned,
        createdAt: cp.createdAt,
        updatedAt: cp.updatedAt,
        route: `/checkpoints?id=${encodeURIComponent(cp.id)}`,
        score: computeRelevanceScore(
          cp.title,
          cp.content,
          cp.tags,
          [cp.conversationTitle],
          cp.pinned,
          cp.updatedAt,
          queryLower,
        ),
        checkpointRef: cp,
      });
    }

    for (const note of notes) {
      collectTags(note.tags);
      if (!checkCommon(note.tags, note.pinned, note.updatedAt, null, null, false)) continue;
      if (!matchesTextQuery(note.title, note.content, note.tags, [note.category], queryLower)) {
        continue;
      }
      unified.push({
        id: note.id,
        type: 'note',
        title: note.title,
        snippet: buildMatchSnippet(stripImageTokensForSnippet(note.content), queryRaw),
        platform: null,
        category: note.category,
        tags: note.tags,
        pinned: note.pinned,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
        route: `/notes?id=${encodeURIComponent(note.id)}`,
        score: computeRelevanceScore(
          note.title,
          note.content,
          note.tags,
          [note.category],
          note.pinned,
          note.updatedAt,
          queryLower,
        ),
      });
    }

    for (const cap of capsules as Capsule[]) {
      collectTags(cap.tags);
      const projectName = cap.projectId ? projectMap.get(cap.projectId) : undefined;
      if (!checkCommon(cap.tags, cap.pinned, cap.updatedAt, cap.sourcePlatform, cap.projectId, true)) {
        continue;
      }
      if (!matchesTextQuery(cap.title, cap.content, cap.tags, [projectName ?? ''], queryLower)) {
        continue;
      }
      unified.push({
        id: cap.id,
        type: 'capsule',
        title: cap.title,
        snippet: buildMatchSnippet(cap.content, queryRaw),
        platform: cap.sourcePlatform,
        projectId: cap.projectId,
        projectName,
        conversationUrl: cap.sourceConversationUrl,
        version: cap.version,
        tags: cap.tags,
        pinned: cap.pinned,
        createdAt: cap.createdAt,
        updatedAt: cap.updatedAt,
        route: `/capsules?id=${encodeURIComponent(cap.id)}`,
        score: computeRelevanceScore(
          cap.title,
          cap.content,
          cap.tags,
          [projectName ?? ''],
          cap.pinned,
          cap.updatedAt,
          queryLower,
        ),
      });
    }

    const countsByType = {
      all: unified.length,
      checkpoint: unified.filter((i) => i.type === 'checkpoint').length,
      note: unified.filter((i) => i.type === 'note').length,
      capsule: unified.filter((i) => i.type === 'capsule').length,
    };

    const contentTypeFilter = filter.contentType ?? 'all';
    const finalResults =
      contentTypeFilter === 'all'
        ? unified
        : unified.filter((i) => i.type === contentTypeFilter);

    const sortBy = filter.sortBy ?? 'relevance';
    finalResults.sort((a, b) => {
      if (sortBy === 'relevance') {
        if (b.score !== a.score) return b.score - a.score;
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      }
      const field = sortBy === 'createdAt' ? 'createdAt' : 'updatedAt';
      return Date.parse(b[field]) - Date.parse(a[field]);
    });

    const availableTags = Array.from(tagSet.values()).sort((a, b) => a.localeCompare(b));

    return {
      results: finalResults,
      countsByType,
      availableTags,
      projects,
    };
  }
}

export const defaultGlobalSearchService = new GlobalSearchService();
