import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bookmark,
  Calendar,
  Clock,
  FileText,
  Folder,
  Layers,
  Navigation,
  Pin,
  RotateCcw,
  Search,
  Tag,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  EmptyState,
  PlatformBadge,
  SectionHeader,
  Select,
  StatusBanner,
} from '@/components/ui';
import {
  defaultGlobalSearchService,
  GlobalSearchService,
  type GlobalSearchItem,
  type GlobalSearchResponse,
  type SearchContentType,
  type SearchDatePreset,
  type SearchSortBy,
} from '@/core/services/globalSearch';
import { subscribeDataChanges } from '@/core/storage/chromeStorage';
import { STORE_NAMES } from '@/core/storage/types';
import { formatRelativeTime, formatTimestamp } from '@/core/utils/date';
import { isExtensionContext } from '@/core/utils/extension';
import type { JumpToCheckpointResponse } from '@/types/messages';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

export interface GlobalSearchPageProps {
  searchService?: GlobalSearchService;
}

const TYPE_META: Record<
  Exclude<SearchContentType, 'all'>,
  { label: string; badgeVariant: 'accent' | 'success' | 'neutral'; icon: typeof Bookmark }
> = {
  checkpoint: { label: 'Checkpoint', badgeVariant: 'accent', icon: Bookmark },
  note: { label: 'Note', badgeVariant: 'success', icon: FileText },
  capsule: { label: 'Capsule', badgeVariant: 'neutral', icon: Layers },
};

export function GlobalSearchPage({
  searchService = defaultGlobalSearchService,
}: GlobalSearchPageProps) {
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const [contentType, setContentType] = useState<SearchContentType>('all');
  const [platform, setPlatform] = useState<AIPlatform | 'manual' | 'all'>('all');
  const [tag, setTag] = useState<string>('all');
  const [projectId, setProjectId] = useState<string>('all');
  const [datePreset, setDatePreset] = useState<SearchDatePreset>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SearchSortBy>('relevance');

  const [data, setData] = useState<GlobalSearchResponse>({
    results: [],
    countsByType: { all: 0, checkpoint: 0, note: 0, capsule: 0 },
    availableTags: [],
    projects: [],
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [jumpStatus, setJumpStatus] = useState<{
    tone: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const [jumpingId, setJumpingId] = useState<string | null>(null);

  const runSearch = useCallback(async () => {
    try {
      const response = await searchService.search({
        query,
        contentType,
        platform,
        tag,
        projectId,
        datePreset,
        dateFrom: datePreset === 'custom' ? dateFrom : undefined,
        dateTo: datePreset === 'custom' ? dateTo : undefined,
        pinnedOnly,
        sortBy,
      });
      setData(response);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to execute local search.');
    } finally {
      setLoading(false);
    }
  }, [
    searchService,
    query,
    contentType,
    platform,
    tag,
    projectId,
    datePreset,
    dateFrom,
    dateTo,
    pinnedOnly,
    sortBy,
  ]);

  useEffect(() => {
    void runSearch();
  }, [runSearch]);

  useEffect(() => {
    return subscribeDataChanges((evt) => {
      if (
        evt.collection === STORE_NAMES.CHECKPOINTS ||
        evt.collection === STORE_NAMES.NOTES ||
        evt.collection === STORE_NAMES.CAPSULES ||
        evt.collection === STORE_NAMES.PROJECTS
      ) {
        void runSearch();
      }
    });
  }, [runSearch]);

  const hasActiveFilters =
    Boolean(query.trim()) ||
    contentType !== 'all' ||
    platform !== 'all' ||
    tag !== 'all' ||
    projectId !== 'all' ||
    datePreset !== 'all' ||
    pinnedOnly;

  const handleResetFilters = () => {
    setQuery('');
    setContentType('all');
    setPlatform('all');
    setTag('all');
    setProjectId('all');
    setDatePreset('all');
    setDateFrom('');
    setDateTo('');
    setPinnedOnly(false);
    setSortBy('relevance');
  };

  const handleJumpToCheckpoint = async (item: GlobalSearchItem) => {
    if (item.type !== 'checkpoint') return;
    if (!isExtensionContext()) {
      navigate(item.route);
      return;
    }

    setJumpingId(item.id);
    setJumpStatus(null);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'JUMP_TO_CHECKPOINT',
        checkpointId: item.id,
      })) as JumpToCheckpointResponse | undefined;

      if (res?.located) {
        setJumpStatus({ tone: 'success', text: `Jumped to "${item.title}" in its chat tab.` });
      } else if (res?.openedNewTab) {
        setJumpStatus({ tone: 'info', text: res.message ?? 'Opening conversation tab...' });
      } else {
        setJumpStatus({
          tone: 'error',
          text: res?.message ?? res?.error ?? 'Could not locate message automatically. Open the checkpoint to view saved content.',
        });
      }
    } catch {
      setJumpStatus({
        tone: 'error',
        text: 'Unable to contact background worker. Open the checkpoint directly instead.',
      });
    } finally {
      setJumpingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Global Search"
        description="Search locally across Message Checkpoints, Independent Notes, and Conversation Capsules."
        actions={
          hasActiveFilters ? (
            <Button
              variant="secondary"
              size="sm"
              icon={<RotateCcw className="h-3.5 w-3.5" />}
              onClick={handleResetFilters}
            >
              Reset Filters
            </Button>
          ) : undefined
        }
      />

      {errorMsg ? (
        <StatusBanner tone="error" title="Search Error" message={errorMsg} />
      ) : null}

      {jumpStatus ? (
        <StatusBanner tone={jumpStatus.tone} message={jumpStatus.text} />
      ) : null}

      {/* Unified Search Input + Type Tabs + Faceted Filters */}
      <Card>
        <CardBody className="space-y-3.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Global workspace search"
              placeholder="Search titles, message excerpts, Markdown notes, capsule summaries, tags, or conversations..."
              className="h-10 w-full rounded-lg border border-border bg-surface pl-9 pr-9 text-sm text-ink-primary placeholder:text-ink-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/15"
            />
            {query ? (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-ink-muted hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          {/* Content Type Tabs + Pinned Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle pb-3">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Content type filter">
              {(
                [
                  { key: 'all', label: 'All Items', count: data.countsByType.all },
                  { key: 'checkpoint', label: 'Checkpoints', count: data.countsByType.checkpoint },
                  { key: 'note', label: 'Notes', count: data.countsByType.note },
                  { key: 'capsule', label: 'Capsules', count: data.countsByType.capsule },
                ] as const
              ).map((tab) => {
                const active = contentType === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setContentType(tab.key)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft text-accent-text'
                        : 'border-border bg-surface text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`rounded px-1.5 py-0.2 text-[10px] font-semibold ${
                        active ? 'bg-surface text-accent-text' : 'bg-surface-muted text-ink-muted'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setPinnedOnly((v) => !v)}
              aria-pressed={pinnedOnly}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                pinnedOnly
                  ? 'border-accent bg-accent-soft text-accent-text'
                  : 'border-border bg-surface text-ink-secondary hover:bg-surface-subtle'
              }`}
            >
              <Pin className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Pinned only</span>
            </button>
          </div>

          {/* Facet Dropdowns */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            <Select
              aria-label="Filter by AI platform"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as AIPlatform | 'manual' | 'all')}
              className="h-8 text-xs"
            >
              <option value="all">All Platforms</option>
              {Object.values(SUPPORTED_PLATFORMS).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
              <option value="manual">Manual / Transcript</option>
            </Select>

            <Select
              aria-label="Filter by tag"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
              className="h-8 text-xs"
            >
              <option value="all">All Tags ({data.availableTags.length})</option>
              {data.availableTags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter by project"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="h-8 text-xs"
            >
              <option value="all">All Projects</option>
              <option value="unassigned">Unassigned Capsules</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>

            <Select
              aria-label="Filter by date range"
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as SearchDatePreset)}
              className="h-8 text-xs"
            >
              <option value="all">Any Date</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="custom">Custom Range</option>
            </Select>

            <Select
              aria-label="Sort search results"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SearchSortBy)}
              className="h-8 text-xs"
            >
              <option value="relevance">Sort: Relevance</option>
              <option value="updatedAt">Sort: Last Updated</option>
              <option value="createdAt">Sort: Date Created</option>
            </Select>
          </div>

          {datePreset === 'custom' ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-ink-secondary">
                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                Custom date range:
              </span>
              <label className="inline-flex items-center gap-1.5 text-ink-secondary">
                <span>From</span>
                <input
                  type="date"
                  aria-label="Filter start date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="h-7 rounded border border-border bg-surface px-2 text-xs text-ink-primary"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-ink-secondary">
                <span>To</span>
                <input
                  type="date"
                  aria-label="Filter end date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="h-7 rounded border border-border bg-surface px-2 text-xs text-ink-primary"
                />
              </label>
            </div>
          ) : null}
        </CardBody>
      </Card>

      {/* Results List */}
      {loading ? (
        <Card>
          <CardBody className="py-10 text-center text-xs text-ink-muted">
            Searching local workspace collections...
          </CardBody>
        </Card>
      ) : data.results.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title={hasActiveFilters ? 'No matching items found' : 'Nothing saved in your workspace yet'}
          description={
            hasActiveFilters
              ? 'Try broadening your search keywords or clearing one of the active filters.'
              : 'Save a Message Checkpoint from an AI chat, create an Independent Note, or build a Conversation Capsule to index them here.'
          }
          actions={
            hasActiveFilters ? (
              <Button variant="secondary" size="sm" onClick={handleResetFilters}>
                Reset All Filters
              </Button>
            ) : (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => navigate('/notes?action=new')}>
                  Create Note
                </Button>
                <Button variant="primary" size="sm" onClick={() => navigate('/capsules?action=create')}>
                  Create Capsule
                </Button>
              </div>
            )
          }
        />
      ) : (
        <div className="space-y-2.5">
          <p className="text-xs text-ink-muted px-0.5">
            Showing <span className="font-semibold text-ink-primary">{data.results.length}</span>{' '}
            {data.results.length === 1 ? 'result' : 'results'} across local IndexedDB stores
          </p>

          {data.results.map((item) => {
            const meta = TYPE_META[item.type];
            const TypeIcon = meta.icon;

            return (
              <Card key={`${item.type}-${item.id}`} className="transition-colors hover:border-border-strong">
                <CardBody className="p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      {/* Header Badges */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={meta.badgeVariant}>
                          <TypeIcon className="h-3 w-3" aria-hidden="true" />
                          <span>{meta.label}</span>
                        </Badge>

                        {item.platform && item.platform !== 'manual' ? (
                          <PlatformBadge platform={item.platform} />
                        ) : item.platform === 'manual' ? (
                          <Badge variant="neutral">Manual</Badge>
                        ) : null}

                        {item.type === 'checkpoint' && item.role ? (
                          <Badge variant="neutral">
                            {item.role === 'user' ? 'Prompt' : 'AI Answer'}
                          </Badge>
                        ) : null}

                        {item.category ? <Badge variant="neutral">{item.category}</Badge> : null}

                        {item.projectName ? (
                          <Badge variant="neutral">
                            <Folder className="h-3 w-3" aria-hidden="true" />
                            <span>{item.projectName}</span>
                          </Badge>
                        ) : null}

                        {item.type === 'capsule' && item.version ? (
                          <Badge variant="neutral">v{item.version}</Badge>
                        ) : null}

                        {item.pinned ? (
                          <Badge variant="accent">
                            <Pin className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Pinned</span>
                          </Badge>
                        ) : null}
                      </div>

                      {/* Title & Snippet */}
                      <div>
                        <button
                          type="button"
                          onClick={() => navigate(item.route)}
                          className="text-left text-sm font-semibold text-ink-primary hover:text-accent transition-colors line-clamp-1"
                        >
                          {item.title}
                        </button>
                        {item.conversationTitle ? (
                          <p className="text-[11px] text-ink-muted truncate mt-0.5">
                            Conversation: {item.conversationTitle}
                          </p>
                        ) : null}
                        <p className="mt-1 text-xs leading-5 text-ink-secondary line-clamp-2">
                          {item.snippet}
                        </p>
                      </div>

                      {/* Tags + Timestamp */}
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-muted">
                        <span
                          className="inline-flex items-center gap-1"
                          title={`Updated ${formatTimestamp(item.updatedAt)} • Created ${formatTimestamp(item.createdAt)}`}
                        >
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          Updated {formatRelativeTime(item.updatedAt)}
                        </span>

                        {item.tags.length > 0 ? (
                          <span className="inline-flex flex-wrap items-center gap-1">
                            <Tag className="h-3 w-3" aria-hidden="true" />
                            {item.tags.map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => setTag(t)}
                                className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] text-ink-secondary hover:bg-accent-soft hover:text-accent-text"
                              >
                                #{t}
                              </button>
                            ))}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex shrink-0 items-center gap-2 sm:pt-0.5">
                      {item.type === 'checkpoint' && isExtensionContext() ? (
                        <Button
                          variant="secondary"
                          size="xs"
                          loading={jumpingId === item.id}
                          icon={<Navigation className="h-3 w-3" />}
                          onClick={() => void handleJumpToCheckpoint(item)}
                        >
                          Jump
                        </Button>
                      ) : null}
                      <Button
                        variant="primary"
                        size="xs"
                        icon={<ArrowRight className="h-3 w-3" />}
                        onClick={() => navigate(item.route)}
                      >
                        Open
                      </Button>
                    </div>
                  </div>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
