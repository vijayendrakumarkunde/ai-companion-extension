import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Navigation,
  Pin,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  PlatformBadge,
  SectionHeader,
  Select,
  StatusBanner,
  TagInput,
} from '@/components/ui';
import { subscribeDataChanges } from '@/core/storage/chromeStorage';
import {
  CheckpointRepository,
  defaultCheckpointRepository,
} from '@/core/storage/repositories/checkpointRepository';
import { STORE_NAMES } from '@/core/storage/types';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import { formatRelativeTime, formatTimestamp } from '@/core/utils/date';
import { isExtensionContext } from '@/core/utils/extension';
import type { JumpToCheckpointResponse } from '@/types/messages';
import type { Checkpoint, SortDirection } from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

export interface CheckpointsPageProps {
  repository?: CheckpointRepository;
  onJumpOverride?: (checkpoint: Checkpoint) => Promise<JumpToCheckpointResponse>;
}

interface FallbackState {
  checkpoint: Checkpoint;
  reason: string;
}

export function CheckpointsPage({
  repository = defaultCheckpointRepository,
  onJumpOverride,
}: CheckpointsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();

  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<AIPlatform | 'all'>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'createdAt' | 'updatedAt'>('createdAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Selected checkpoint detail & editing
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [titleDirty, setTitleDirty] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [jumpingId, setJumpingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Checkpoint | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [fallbackModal, setFallbackModal] = useState<FallbackState | null>(null);

  const selectedCheckpoint = useMemo(
    () => checkpoints.find((c) => c.id === selectedId) ?? null,
    [checkpoints, selectedId],
  );

  const loadCheckpoints = useCallback(async () => {
    try {
      const list = await repository.listCheckpoints({
        query: searchQuery,
        platform: platformFilter,
        pinnedOnly,
        sortBy,
        sortDirection,
        pinnedFirst: true,
      });
      setCheckpoints(list);
    } catch (error) {
      setStatusMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to load checkpoints.',
      });
    } finally {
      setLoading(false);
    }
  }, [repository, searchQuery, platformFilter, pinnedOnly, sortBy, sortDirection]);

  useEffect(() => {
    void loadCheckpoints();
  }, [loadCheckpoints]);

  useEffect(() => {
    return subscribeDataChanges((evt) => {
      if (evt.collection === STORE_NAMES.CHECKPOINTS) {
        void loadCheckpoints();
      }
    });
  }, [loadCheckpoints]);

  useEffect(() => {
    const targetId = searchParams.get('id');
    if (targetId && !loading) {
      const match = checkpoints.find((c) => c.id === targetId);
      if (match) {
        setSelectedId(match.id);
        setSearchParams({}, { replace: true });
      }
    }
  }, [searchParams, setSearchParams, loading, checkpoints]);

  useEffect(() => {
    if (!loading && !selectedId && checkpoints.length > 0) {
      setSelectedId(checkpoints[0]!.id);
    }
  }, [loading, selectedId, checkpoints]);

  useEffect(() => {
    if (selectedCheckpoint) {
      setEditingTitle(selectedCheckpoint.title);
      setTitleDirty(false);
    } else {
      setEditingTitle('');
      setTitleDirty(false);
    }
  }, [selectedCheckpoint]);

  const handleSaveTitle = async () => {
    if (!selectedCheckpoint || !titleDirty) return;
    try {
      const updated = await repository.updateCheckpoint(selectedCheckpoint.id, {
        title: editingTitle,
      });
      setCheckpoints((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      setTitleDirty(false);
      setStatusMessage({ tone: 'success', text: 'Checkpoint title updated.' });
    } catch (error) {
      setStatusMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to update title.',
      });
    }
  };

  const handleTagsChange = async (nextTags: string[]) => {
    if (!selectedCheckpoint) return;
    try {
      const updated = await repository.updateCheckpoint(selectedCheckpoint.id, {
        tags: nextTags,
      });
      setCheckpoints((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    } catch (error) {
      setStatusMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to update tags.',
      });
    }
  };

  const handleTogglePin = async (cp: Checkpoint) => {
    try {
      await repository.togglePinCheckpoint(cp.id);
      await loadCheckpoints();
    } catch (error) {
      setStatusMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to toggle pin.',
      });
    }
  };

  const handleCopy = async (cp: Checkpoint) => {
    const res = await copyTextToClipboard(cp.content);
    if (!res.ok) {
      setStatusMessage({ tone: 'error', text: res.error ?? 'Failed to copy checkpoint text.' });
      return;
    }
    setCopiedId(cp.id);
    setTimeout(() => {
      setCopiedId((curr) => (curr === cp.id ? null : curr));
    }, 1800);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await repository.deleteCheckpoint(deleteTarget.id);
      const remaining = await repository.listCheckpoints({
        query: searchQuery,
        platform: platformFilter,
        pinnedOnly,
        sortBy,
        sortDirection,
      });
      setCheckpoints(remaining);
      if (selectedId === deleteTarget.id) {
        setSelectedId(remaining[0]?.id ?? null);
      }
      setDeleteTarget(null);
    } catch (error) {
      setStatusMessage({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to delete checkpoint.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleJumpToMessage = async (cp: Checkpoint) => {
    setJumpingId(cp.id);
    setStatusMessage(null);
    try {
      if (onJumpOverride) {
        const res = await onJumpOverride(cp);
        if (!res.ok) {
          setFallbackModal({
            checkpoint: cp,
            reason:
              res.message ??
              res.error ??
              'Could not verify the original message. Showing saved checkpoint content.',
          });
        } else {
          setStatusMessage({
            tone: 'success',
            text: res.message ?? 'Located checkpoint in conversation.',
          });
        }
        return;
      }

      if (!isExtensionContext() || !chrome.runtime?.sendMessage) {
        setFallbackModal({
          checkpoint: cp,
          reason:
            'Automatic Jump-to-Message requires running inside the Chrome extension. You can review or copy the saved message below, or open the conversation URL directly.',
        });
        return;
      }

      const res = (await chrome.runtime.sendMessage({
        type: 'JUMP_TO_CHECKPOINT',
        checkpointId: cp.id,
      })) as JumpToCheckpointResponse | undefined;

      if (res?.ok) {
        setStatusMessage({
          tone: 'success',
          text:
            res.message ??
            (res.located
              ? 'Located and highlighted message in conversation tab.'
              : 'Opening original conversation tab and locating message...'),
        });
      } else {
        setFallbackModal({
          checkpoint: cp,
          reason:
            res?.message ??
            res?.error ??
            'The original conversation or exact message could not be verified automatically.',
        });
      }
    } catch (error) {
      setFallbackModal({
        checkpoint: cp,
        reason:
          error instanceof Error
            ? error.message
            : 'Unable to communicate with the target conversation tab.',
      });
    } finally {
      setJumpingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Message Checkpoints"
        description="Bookmarked prompts and AI answers with fingerprint verification and Jump-to-Message."
      />

      {statusMessage ? (
        <StatusBanner
          tone={statusMessage.tone}
          message={statusMessage.text}
          action={
            <Button variant="ghost" size="xs" onClick={() => setStatusMessage(null)}>
              Dismiss
            </Button>
          }
        />
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* Left List */}
        <div className="lg:col-span-5 rounded-xl border border-border bg-surface shadow-xs overflow-hidden">
          <div className="p-3 border-b border-border-subtle space-y-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-ink-muted"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search checkpoints, chats, or tags..."
                aria-label="Search checkpoints"
                className="h-8 w-full rounded-lg border border-border bg-surface-subtle pl-8 pr-2.5 text-xs text-ink-primary placeholder:text-ink-subtle focus:bg-surface focus:border-accent focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Select
                aria-label="Filter by AI platform"
                value={platformFilter}
                onChange={(e) => setPlatformFilter(e.target.value as AIPlatform | 'all')}
                className="h-8 text-xs px-2"
              >
                <option value="all">All Platforms</option>
                {Object.values(SUPPORTED_PLATFORMS).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Sort checkpoints"
                value={`${sortBy}:${sortDirection}`}
                onChange={(e) => {
                  const [field, dir] = e.target.value.split(':') as [
                    'createdAt' | 'updatedAt',
                    SortDirection,
                  ];
                  setSortBy(field);
                  setSortDirection(dir);
                }}
                className="h-8 text-xs px-2"
              >
                <option value="createdAt:desc">Saved (newest)</option>
                <option value="createdAt:asc">Saved (oldest)</option>
                <option value="updatedAt:desc">Updated (newest)</option>
                <option value="updatedAt:asc">Updated (oldest)</option>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setPinnedOnly((p) => !p)}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                  pinnedOnly
                    ? 'bg-accent-soft border-accent-border text-accent-text'
                    : 'bg-surface-subtle border-border text-ink-secondary hover:text-ink-primary'
                }`}
              >
                <Pin className="h-3 w-3" />
                Pinned only
              </button>
              <span className="text-[11px] text-ink-muted">
                {checkpoints.length} {checkpoints.length === 1 ? 'checkpoint' : 'checkpoints'}
              </span>
            </div>
          </div>

          <div className="max-h-[560px] overflow-y-auto divide-y divide-border-subtle">
            {loading ? (
              <div className="p-6 text-center text-xs text-ink-muted">Loading checkpoints...</div>
            ) : checkpoints.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <Bookmark className="mx-auto h-5 w-5 text-ink-muted" aria-hidden="true" />
                <p className="text-xs font-medium text-ink-primary">No matching checkpoints</p>
                <p className="text-[11px] text-ink-muted">
                  Open a ChatGPT, Gemini, Claude, or Perplexity conversation and click Checkpoint beside any message.
                </p>
              </div>
            ) : (
              checkpoints.map((cp) => {
                const isSelected = cp.id === selectedId;
                return (
                  <button
                    key={cp.id}
                    type="button"
                    onClick={() => setSelectedId(cp.id)}
                    className={`w-full text-left px-3.5 py-3 transition-colors ${
                      isSelected
                        ? 'bg-accent-soft/60 border-l-2 border-l-accent'
                        : 'hover:bg-surface-subtle'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-ink-primary">{cp.title}</p>
                      {cp.pinned ? (
                        <Pin
                          className="h-3 w-3 text-accent shrink-0 mt-0.5 fill-current"
                          aria-label="Pinned checkpoint"
                        />
                      ) : null}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-ink-secondary">
                      {cp.content}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <PlatformBadge platform={cp.platform} />
                        <Badge variant={cp.role === 'user' ? 'neutral' : 'accent'}>
                          {cp.role === 'user' ? 'User' : 'AI'}
                        </Badge>
                      </div>
                      <span className="text-[10px] text-ink-muted">
                        {formatRelativeTime(cp.createdAt)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-7">
          {!selectedCheckpoint ? (
            <EmptyState
              icon={<Bookmark className="h-5 w-5" />}
              title="No checkpoint selected"
              description="Save a checkpoint from ChatGPT, Gemini, Claude, or Perplexity using the on-page Checkpoint button or the extension popup, then search, organize, and jump back anytime."
            />
          ) : (
            <div className="rounded-xl border border-border bg-surface shadow-xs overflow-hidden">
              {/* Top Action Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-subtle px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <PlatformBadge platform={selectedCheckpoint.platform} />
                  <Badge variant={selectedCheckpoint.role === 'user' ? 'neutral' : 'accent'}>
                    {selectedCheckpoint.role === 'user' ? 'User Prompt' : 'AI Response'}
                  </Badge>
                  <span className="text-[11px] text-ink-muted">
                    Msg #{selectedCheckpoint.messageIndex + 1}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="xs"
                    loading={jumpingId === selectedCheckpoint.id}
                    icon={<Navigation className="h-3 w-3" />}
                    onClick={() => void handleJumpToMessage(selectedCheckpoint)}
                  >
                    Jump to Message
                  </Button>

                  <Button
                    variant={selectedCheckpoint.pinned ? 'primary' : 'secondary'}
                    size="xs"
                    icon={<Pin className="h-3 w-3" />}
                    onClick={() => void handleTogglePin(selectedCheckpoint)}
                  >
                    {selectedCheckpoint.pinned ? 'Pinned' : 'Pin'}
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    icon={
                      copiedId === selectedCheckpoint.id ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )
                    }
                    onClick={() => void handleCopy(selectedCheckpoint)}
                  >
                    {copiedId === selectedCheckpoint.id ? 'Copied' : 'Copy'}
                  </Button>

                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    icon={<Trash2 className="h-3 w-3" />}
                    onClick={() => setDeleteTarget(selectedCheckpoint)}
                    aria-label="Delete checkpoint"
                  >
                    Delete
                  </Button>
                </div>
              </div>

              {/* Editable Title & Metadata */}
              <div className="p-4 space-y-3 border-b border-border-subtle">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editingTitle}
                    onChange={(e) => {
                      setEditingTitle(e.target.value);
                      setTitleDirty(true);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSaveTitle();
                      }
                    }}
                    onBlur={() => {
                      if (titleDirty) void handleSaveTitle();
                    }}
                    aria-label="Checkpoint title"
                    className="flex-1 text-base font-semibold text-ink-primary bg-transparent border-b border-transparent focus:border-accent focus:outline-none py-0.5"
                  />
                  {titleDirty ? (
                    <Button variant="primary" size="xs" onClick={() => void handleSaveTitle()}>
                      Save Title
                    </Button>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
                  <span className="truncate font-medium">
                    Conversation: {selectedCheckpoint.conversationTitle}
                  </span>
                  <a
                    href={selectedCheckpoint.conversationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline shrink-0"
                  >
                    Open URL <ExternalLink className="h-3 w-3" />
                  </a>
                </div>

                <div className="flex items-center gap-1.5">
                  <Tag className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                  <div className="flex-1">
                    <TagInput
                      tags={selectedCheckpoint.tags}
                      onChange={(next) => void handleTagsChange(next)}
                    />
                  </div>
                </div>
              </div>

              {/* Saved Message Content */}
              <div className="p-4 space-y-3">
                {selectedCheckpoint.context.before ? (
                  <div className="rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-[11px] text-ink-muted">
                    <span className="font-semibold text-ink-secondary">Previous context: </span>
                    {selectedCheckpoint.context.before}
                  </div>
                ) : null}

                <div className="rounded-lg border border-border bg-surface-subtle/50 p-3.5 max-h-[340px] overflow-y-auto whitespace-pre-wrap text-xs leading-6 text-ink-primary">
                  {selectedCheckpoint.content}
                </div>

                {selectedCheckpoint.context.after ? (
                  <div className="rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-[11px] text-ink-muted">
                    <span className="font-semibold text-ink-secondary">Following context: </span>
                    {selectedCheckpoint.context.after}
                  </div>
                ) : null}
              </div>

              {/* Footer */}
              <div className="border-t border-border-subtle bg-surface-subtle px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Saved {formatTimestamp(selectedCheckpoint.createdAt)}
                </span>
                <span className="font-mono text-[10px]">
                  ID: {selectedCheckpoint.messageFingerprint}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        title="Delete this checkpoint?"
        description={`"${deleteTarget?.title ?? 'Checkpoint'}" will be permanently removed from local storage. The original AI conversation itself is never altered.`}
        confirmLabel="Delete Checkpoint"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Graceful Jump Fallback Modal */}
      {fallbackModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Checkpoint Fallback"
        >
          <div className="w-full max-w-lg rounded-xl border border-border bg-surface shadow-sm overflow-hidden">
            <div className="flex items-center justify-between border-b border-border-subtle bg-surface-subtle px-4 py-3">
              <div className="flex items-center gap-2">
                <Bookmark className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-semibold text-ink-primary">
                  Saved Checkpoint Fallback
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setFallbackModal(null)}
                aria-label="Close fallback dialog"
                className="rounded-md p-1 text-ink-muted hover:bg-surface-muted hover:text-ink-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              <StatusBanner tone="warning" message={fallbackModal.reason} />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <PlatformBadge platform={fallbackModal.checkpoint.platform} />
                <Badge variant="neutral">
                  {fallbackModal.checkpoint.role === 'user' ? 'User Prompt' : 'AI Response'}
                </Badge>
                <span className="text-ink-secondary truncate">
                  {fallbackModal.checkpoint.conversationTitle}
                </span>
              </div>
              <div className="max-h-60 overflow-y-auto rounded-lg border border-border bg-surface-subtle p-3 whitespace-pre-wrap text-xs leading-5 text-ink-primary">
                {fallbackModal.checkpoint.content}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<Copy className="h-3.5 w-3.5" />}
                  onClick={() => void handleCopy(fallbackModal.checkpoint)}
                >
                  Copy Saved Message
                </Button>
                <a
                  href={fallbackModal.checkpoint.conversationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                >
                  Open Original URL <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
