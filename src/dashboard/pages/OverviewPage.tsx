import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bookmark,
  FileText,
  Layers,
  ArrowRight,
  Globe,
  Pin,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  PlatformBadge,
  SectionHeader,
  StatCard,
  StatusBanner,
} from '@/components/ui';
import { subscribeDataChanges } from '@/core/storage/chromeStorage';
import { defaultCapsuleRepository } from '@/core/storage/repositories/capsuleRepository';
import { defaultCheckpointRepository } from '@/core/storage/repositories/checkpointRepository';
import { defaultNoteRepository } from '@/core/storage/repositories/noteRepository';
import { STORE_NAMES } from '@/core/storage/types';
import { formatRelativeTime } from '@/core/utils/date';
import type { Capsule, Checkpoint, Note } from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

export function OverviewPage() {
  const navigate = useNavigate();
  const [recentNotes, setRecentNotes] = useState<Note[]>([]);
  const [notesCount, setNotesCount] = useState<number>(0);
  const [recentCheckpoints, setRecentCheckpoints] = useState<Checkpoint[]>([]);
  const [checkpointsCount, setCheckpointsCount] = useState<number>(0);
  const [recentCapsules, setRecentCapsules] = useState<Capsule[]>([]);
  const [capsulesCount, setCapsulesCount] = useState<number>(0);
  const [platformCounts, setPlatformCounts] = useState<Record<AIPlatform, number>>({
    chatgpt: 0,
    gemini: 0,
    claude: 0,
    perplexity: 0,
  });

  const loadStats = useCallback(async () => {
    try {
      const [
        notes,
        totalNotes,
        checkpoints,
        totalCheckpoints,
        capsules,
        totalCapsules,
        counts,
      ] = await Promise.all([
        defaultNoteRepository.listNotes({
          sortBy: 'updatedAt',
          sortDirection: 'desc',
          pinnedFirst: false,
        }),
        defaultNoteRepository.countNotes(),
        defaultCheckpointRepository.listCheckpoints({
          sortBy: 'createdAt',
          sortDirection: 'desc',
          pinnedFirst: false,
        }),
        defaultCheckpointRepository.countCheckpoints(),
        defaultCapsuleRepository.listCapsules({
          sortBy: 'updatedAt',
          sortDirection: 'desc',
          pinnedFirst: false,
        }),
        defaultCapsuleRepository.countCapsules(),
        defaultCheckpointRepository.getPlatformCounts(),
      ]);
      setRecentNotes(notes.slice(0, 4));
      setNotesCount(totalNotes);
      setRecentCheckpoints(checkpoints.slice(0, 4));
      setCheckpointsCount(totalCheckpoints);
      setRecentCapsules(capsules.slice(0, 4));
      setCapsulesCount(totalCapsules);
      setPlatformCounts(counts);
    } catch {
      // Keep UI clean if storage initialization fails on preview
    }
  }, []);

  useEffect(() => {
    void loadStats();
    return subscribeDataChanges((evt) => {
      if (
        evt.collection === STORE_NAMES.NOTES ||
        evt.collection === STORE_NAMES.CHECKPOINTS ||
        evt.collection === STORE_NAMES.CAPSULES
      ) {
        void loadStats();
      }
    });
  }, [loadStats]);

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Workspace Overview"
        description="Unified local-first dashboard for checkpoints, independent notes, and portable conversation capsules."
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              icon={<Bookmark className="h-3.5 w-3.5" />}
              onClick={() => navigate('/checkpoints')}
            >
              Save Checkpoint
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<FileText className="h-3.5 w-3.5" />}
              onClick={() => navigate('/notes?action=new')}
            >
              Create Note
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<Layers className="h-3.5 w-3.5" />}
              onClick={() => navigate('/capsules?action=create')}
            >
              Create Capsule
            </Button>
          </>
        }
      />

      <StatusBanner
        tone="info"
        title="Phase 4 Active: Checkpoints, Notes, and Conversation Capsules Live"
        message="All three core collections—Message Checkpoints, Independent Notes, and Conversation Capsules (with provider-assisted prompts, local draft fallback, version history, and ChatGPT transfer)—are ready. Gemini, Claude, and Perplexity adapters arrive in Phase 5."
      />

      {/* Top Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Total Checkpoints"
          value={checkpointsCount}
          hint="ChatGPT active • More platforms in Phase 5"
          icon={<Bookmark className="h-4 w-4" />}
        />
        <StatCard
          label="Total Notes"
          value={notesCount}
          hint="Stored locally in IndexedDB"
          icon={<FileText className="h-4 w-4" />}
        />
        <StatCard
          label="Total Capsules"
          value={capsulesCount}
          hint="Portable context with version history"
          icon={<Layers className="h-4 w-4" />}
        />
      </div>

      {/* Platform Coverage */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink-primary">Platform Usage Summary</h2>
          </div>
          <span className="text-xs text-ink-muted">4 AI platforms configured</span>
        </CardHeader>
        <CardBody>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Object.values(SUPPORTED_PLATFORMS).map((platform) => {
              const count = platformCounts[platform.id];
              return (
                <div
                  key={platform.id}
                  className="rounded-lg border border-border bg-surface-subtle p-3 flex flex-col justify-between gap-2"
                >
                  <div className="flex items-center justify-between">
                    <PlatformBadge platform={platform.id} />
                    <span className="text-[11px] font-medium text-ink-secondary">
                      {count} {count === 1 ? 'checkpoint' : 'checkpoints'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] text-ink-muted truncate">
                      {platform.domains.join(', ')}
                    </p>
                    <span className="text-[10px] text-ink-muted shrink-0">
                      {platform.id === 'chatgpt' ? 'Active' : 'Phase 5'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </CardBody>
      </Card>

      {/* Recent Collections */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-ink-primary">Recent Checkpoints</h2>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => navigate('/checkpoints')}
            >
              View all <ArrowRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardBody>
            {recentCheckpoints.length === 0 ? (
              <EmptyState
                icon={<Bookmark className="h-4 w-4" />}
                title="No checkpoints yet"
                description="Bookmark messages directly on ChatGPT to revisit them here."
                className="py-8"
              />
            ) : (
              <div className="space-y-2">
                {recentCheckpoints.map((cp) => (
                  <button
                    key={cp.id}
                    type="button"
                    onClick={() => navigate(`/checkpoints?id=${encodeURIComponent(cp.id)}`)}
                    className="w-full text-left rounded-lg border border-border bg-surface-subtle px-3 py-2.5 hover:border-border-strong hover:bg-surface transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-ink-primary">
                        {cp.title}
                      </span>
                      {cp.pinned ? (
                        <Pin className="h-3 w-3 text-accent shrink-0 fill-current" />
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <PlatformBadge platform={cp.platform} />
                      <span className="text-[10px] text-ink-muted">
                        {formatRelativeTime(cp.createdAt)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-ink-primary">Recently Edited Notes</h2>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => navigate('/notes')}
            >
              View all <ArrowRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardBody>
            {recentNotes.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-4 w-4" />}
                title="No notes yet"
                description="Create independent Markdown notes anytime in My Notes."
                actions={
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => navigate('/notes?action=new')}
                  >
                    Create first note
                  </Button>
                }
                className="py-8"
              />
            ) : (
              <div className="space-y-2">
                {recentNotes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => navigate(`/notes?id=${encodeURIComponent(note.id)}`)}
                    className="w-full text-left rounded-lg border border-border bg-surface-subtle px-3 py-2.5 hover:border-border-strong hover:bg-surface transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-ink-primary">
                        {note.title}
                      </span>
                      {note.pinned ? (
                        <Pin className="h-3 w-3 text-accent shrink-0 fill-current" />
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <Badge variant="neutral">{note.category}</Badge>
                      <span className="text-[10px] text-ink-muted">
                        {formatRelativeTime(note.updatedAt)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-sm font-semibold text-ink-primary">Recent Capsules</h2>
            <Button
              variant="ghost"
              size="xs"
              onClick={() => navigate('/capsules')}
            >
              View all <ArrowRight className="h-3 w-3" />
            </Button>
          </CardHeader>
          <CardBody>
            {recentCapsules.length === 0 ? (
              <EmptyState
                icon={<Layers className="h-4 w-4" />}
                title="No capsules yet"
                description="Portable conversation context summaries and version snapshots will appear here."
                actions={
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => navigate('/capsules?action=create')}
                  >
                    Create first capsule
                  </Button>
                }
                className="py-8"
              />
            ) : (
              <div className="space-y-2">
                {recentCapsules.map((cap) => (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => navigate(`/capsules?id=${encodeURIComponent(cap.id)}`)}
                    className="w-full text-left rounded-lg border border-border bg-surface-subtle px-3 py-2.5 hover:border-border-strong hover:bg-surface transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-ink-primary">
                        {cap.title}
                      </span>
                      <Badge variant="accent">v{cap.version}</Badge>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      {cap.sourcePlatform !== 'manual' ? (
                        <PlatformBadge platform={cap.sourcePlatform} />
                      ) : (
                        <Badge variant="neutral">Manual</Badge>
                      )}
                      <span className="text-[10px] text-ink-muted">
                        {formatRelativeTime(cap.updatedAt)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
