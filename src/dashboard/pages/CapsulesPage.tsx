import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Check,
  Clock,
  Copy,
  CopyPlus,
  Download,
  Edit3,
  Eye,
  FolderPlus,
  History,
  Layers,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Send,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  MarkdownPreview,
  PlatformBadge,
  SectionHeader,
  Select,
  StatusBanner,
  TagInput,
} from '@/components/ui';
import { subscribeDataChanges } from '@/core/storage/chromeStorage';
import {
  CapsuleRepository,
  defaultCapsuleRepository,
} from '@/core/storage/repositories/capsuleRepository';
import { STORE_NAMES } from '@/core/storage/types';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import { formatRelativeTime, formatTimestamp } from '@/core/utils/date';
import { downloadTextFile, sanitizeFilename } from '@/core/utils/download';
import { CapsuleCreatorModal } from '@/dashboard/components/CapsuleCreatorModal';
import { CapsuleTransferModal } from '@/dashboard/components/CapsuleTransferModal';
import type {
  Capsule,
  CapsuleDetailLevel,
  CapsuleVersion,
  Project,
  SortDirection,
} from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

export interface CapsulesPageProps {
  repository?: CapsuleRepository;
}

export function CapsulesPage({ repository = defaultCapsuleRepository }: CapsulesPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();

  const [capsules, setCapsules] = useState<Capsule[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [versions, setVersions] = useState<CapsuleVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'info' | 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<AIPlatform | 'manual' | 'all'>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'updatedAt' | 'createdAt'>('updatedAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Selected capsule & editing
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<'preview' | 'edit' | 'history'>('preview');
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editDetailLevel, setEditDetailLevel] = useState<CapsuleDetailLevel>('standard');
  const [editChangeNote, setEditChangeNote] = useState('');
  const [savingVersion, setSavingVersion] = useState(false);

  // Modals & Popovers
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [updatingTarget, setUpdatingTarget] = useState<Capsule | null>(null);
  const [transferTarget, setTransferTarget] = useState<Capsule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Capsule | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<CapsuleVersion | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Projects inline manager
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const selectedCapsule = useMemo(
    () => capsules.find((c) => c.id === selectedId) ?? null,
    [capsules, selectedId],
  );

  const projectMap = useMemo(() => {
    const map = new Map<string, Project>();
    for (const p of projects) map.set(p.id, p);
    return map;
  }, [projects]);

  const loadData = useCallback(async () => {
    try {
      const [loadedCapsules, loadedProjects] = await Promise.all([
        repository.listCapsules({
          query: searchQuery,
          projectId: projectFilter,
          sourcePlatform: platformFilter,
          pinnedOnly,
          sortBy,
          sortDirection,
          pinnedFirst: true,
        }),
        repository.listProjects(),
      ]);
      setCapsules(loadedCapsules);
      setProjects(loadedProjects);
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to load capsules.',
      });
    } finally {
      setLoading(false);
    }
  }, [repository, searchQuery, projectFilter, platformFilter, pinnedOnly, sortBy, sortDirection]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    return subscribeDataChanges((evt) => {
      if (
        evt.collection === STORE_NAMES.CAPSULES ||
        evt.collection === STORE_NAMES.PROJECTS ||
        evt.collection === STORE_NAMES.CAPSULE_VERSIONS
      ) {
        void loadData();
      }
    });
  }, [loadData]);

  useEffect(() => {
    const action = searchParams.get('action');
    const targetId = searchParams.get('id');

    if (action === 'create') {
      setUpdatingTarget(null);
      setCreatorOpen(true);
      setSearchParams({}, { replace: true });
      return;
    }

    if (targetId && !loading) {
      const match = capsules.find((c) => c.id === targetId);
      if (match) {
        setSelectedId(match.id);
        setSearchParams({}, { replace: true });
      }
    }
  }, [searchParams, setSearchParams, loading, capsules]);

  useEffect(() => {
    if (!loading && !selectedId && capsules.length > 0) {
      setSelectedId(capsules[0]!.id);
    }
  }, [loading, selectedId, capsules]);

  useEffect(() => {
    if (!selectedCapsule) {
      setVersions([]);
      return;
    }
    setEditTitle(selectedCapsule.title);
    setEditContent(selectedCapsule.content);
    setEditDetailLevel(selectedCapsule.detailLevel);
    setEditChangeNote('');
    void repository.listVersions(selectedCapsule.id).then(setVersions);
  }, [selectedCapsule, repository]);

  const handleSaveEditedVersion = async () => {
    if (!selectedCapsule) return;
    setSavingVersion(true);
    try {
      const updated = await repository.updateCapsule(
        selectedCapsule.id,
        {
          title: editTitle,
          content: editContent,
          detailLevel: editDetailLevel,
        },
        editChangeNote.trim() || undefined,
      );
      await loadData();
      setSelectedId(updated.id);
      setVersions(await repository.listVersions(updated.id));
      setViewTab('preview');
      setStatusBanner({
        tone: 'success',
        text: `Saved as version v${updated.version}. Previous version preserved in history.`,
      });
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to update capsule.',
      });
    } finally {
      setSavingVersion(false);
    }
  };

  const handleMetadataPatch = async (
    capsule: Capsule,
    patch: { tags?: string[]; projectId?: string | null; pinned?: boolean },
  ) => {
    try {
      await repository.updateCapsule(capsule.id, patch);
      await loadData();
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to update capsule metadata.',
      });
    }
  };

  const handleDuplicate = async (capsule: Capsule) => {
    try {
      const copy = await repository.duplicateCapsule(capsule.id);
      await loadData();
      setSelectedId(copy.id);
      setStatusBanner({
        tone: 'success',
        text: `Duplicated capsule as "${copy.title}".`,
      });
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to duplicate capsule.',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await repository.deleteCapsule(deleteTarget.id);
      const remaining = await repository.listCapsules({
        query: searchQuery,
        projectId: projectFilter,
        sourcePlatform: platformFilter,
        pinnedOnly,
        sortBy,
        sortDirection,
      });
      setCapsules(remaining);
      if (selectedId === deleteTarget.id) {
        setSelectedId(remaining[0]?.id ?? null);
      }
      setDeleteTarget(null);
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to delete capsule.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!selectedCapsule || !restoreTarget) return;
    try {
      const restored = await repository.restoreVersion(selectedCapsule.id, restoreTarget.id);
      await loadData();
      setVersions(await repository.listVersions(restored.id));
      setRestoreTarget(null);
      setViewTab('preview');
      setStatusBanner({
        tone: 'success',
        text: `Restored v${restoreTarget.versionNumber} as new version v${restored.version}.`,
      });
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to restore version.',
      });
    }
  };

  const handleCopy = async (capsule: Capsule) => {
    const res = await copyTextToClipboard(capsule.content);
    if (!res.ok) {
      setStatusBanner({ tone: 'error', text: res.error ?? 'Failed to copy capsule.' });
      return;
    }
    setCopiedId(capsule.id);
    setTimeout(() => {
      setCopiedId((curr) => (curr === capsule.id ? null : curr));
    }, 1800);
  };

  const handleExportMd = (capsule: Capsule) => {
    const md = repository.exportCapsuleAsMarkdown(capsule);
    downloadTextFile(`${sanitizeFilename(capsule.title, 'capsule')}.md`, md);
  };

  const handleExportJson = async (capsule: Capsule) => {
    try {
      const json = await repository.exportCapsuleAsJson(capsule.id);
      downloadTextFile(
        `${sanitizeFilename(capsule.title, 'capsule')}.json`,
        json,
        'application/json;charset=utf-8',
      );
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to export JSON.',
      });
    }
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json')) {
        const imported = await repository.importCapsulesFromJson(text);
        await loadData();
        if (imported[0]) setSelectedId(imported[0].id);
        setStatusBanner({
          tone: 'success',
          text: `Imported ${imported.length} capsule(s) from JSON.`,
        });
      } else {
        const imported = await repository.importCapsuleFromMarkdown(text, file.name);
        await loadData();
        setSelectedId(imported.id);
        setStatusBanner({
          tone: 'success',
          text: `Imported "${imported.title}" from Markdown.`,
        });
      }
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to import file.',
      });
    }
  };

  const handleCreateProject = async () => {
    if (!newProjectName.trim()) return;
    try {
      await repository.createProject(newProjectName);
      setNewProjectName('');
      await loadData();
    } catch (error) {
      setStatusBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to create project.',
      });
    }
  };

  const handleDeleteProject = async (proj: Project) => {
    await repository.deleteProject(proj.id);
    if (projectFilter === proj.id) setProjectFilter('all');
    await loadData();
  };

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Conversation Capsules"
        description="Portable, versioned project context summaries ready to transfer across ChatGPT, Gemini, Claude, and Perplexity."
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.md,.markdown,.txt"
              onChange={(e) => void handleImportFile(e)}
              className="hidden"
              aria-label="Import capsule file"
            />
            <Button
              variant="secondary"
              size="sm"
              icon={<FolderPlus className="h-3.5 w-3.5" />}
              onClick={() => setProjectsOpen((p) => !p)}
            >
              Projects ({projects.length})
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<Upload className="h-3.5 w-3.5" />}
              onClick={() => fileInputRef.current?.click()}
            >
              Import .md / .json
            </Button>
            <Button
              variant="primary"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => {
                setUpdatingTarget(null);
                setCreatorOpen(true);
              }}
            >
              New Capsule
            </Button>
          </>
        }
      />

      {statusBanner ? (
        <StatusBanner
          tone={statusBanner.tone}
          message={statusBanner.text}
          action={
            <Button variant="ghost" size="xs" onClick={() => setStatusBanner(null)}>
              Dismiss
            </Button>
          }
        />
      ) : null}

      {/* Inline Project Manager */}
      {projectsOpen ? (
        <div className="rounded-xl border border-border bg-surface p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-ink-primary">Manage Capsule Projects</h2>
            <button
              type="button"
              onClick={() => setProjectsOpen(false)}
              className="text-ink-muted hover:text-ink-primary"
              aria-label="Close projects panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateProject();
                }
              }}
              placeholder="New project name (e.g., Placement Portfolio)"
              aria-label="New project name"
              className="h-8 flex-1 rounded-lg border border-border px-3 text-xs focus:border-accent focus:outline-none"
            />
            <Button variant="primary" size="xs" onClick={() => void handleCreateProject()}>
              Add Project
            </Button>
          </div>
          {projects.length > 0 ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {projects.map((p) => (
                <span
                  key={p.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface-subtle px-2.5 py-1 text-xs text-ink-primary"
                >
                  {p.name}
                  <button
                    type="button"
                    onClick={() => void handleDeleteProject(p)}
                    aria-label={`Delete project ${p.name}`}
                    className="text-ink-muted hover:text-red-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-ink-muted">No projects yet. Create one to group related capsules.</p>
          )}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* Left List */}
        <div className="lg:col-span-4 rounded-xl border border-border bg-surface shadow-xs overflow-hidden">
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
                placeholder="Search capsules, tags..."
                aria-label="Search capsules"
                className="h-8 w-full rounded-lg border border-border bg-surface-subtle pl-8 pr-2.5 text-xs text-ink-primary placeholder:text-ink-subtle focus:bg-surface focus:border-accent focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Select
                aria-label="Filter by project"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="h-8 text-xs px-2"
              >
                <option value="all">All Projects</option>
                <option value="unassigned">Unassigned</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Filter by source platform"
                value={platformFilter}
                onChange={(e) =>
                  setPlatformFilter(e.target.value as AIPlatform | 'manual' | 'all')
                }
                className="h-8 text-xs px-2"
              >
                <option value="all">All Sources</option>
                {Object.values(SUPPORTED_PLATFORMS).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
                <option value="manual">Manual / Imported</option>
              </Select>
            </div>

            <div className="flex items-center justify-between gap-2">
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
                Pinned
              </button>

              <Select
                aria-label="Sort capsules"
                value={`${sortBy}:${sortDirection}`}
                onChange={(e) => {
                  const [field, dir] = e.target.value.split(':') as [
                    'updatedAt' | 'createdAt',
                    SortDirection,
                  ];
                  setSortBy(field);
                  setSortDirection(dir);
                }}
                className="h-7 text-[11px] px-2 w-auto"
              >
                <option value="updatedAt:desc">Updated (newest)</option>
                <option value="updatedAt:asc">Updated (oldest)</option>
                <option value="createdAt:desc">Created (newest)</option>
                <option value="createdAt:asc">Created (oldest)</option>
              </Select>
            </div>
          </div>

          <div className="max-h-[560px] overflow-y-auto divide-y divide-border-subtle">
            {loading ? (
              <div className="p-6 text-center text-xs text-ink-muted">Loading capsules...</div>
            ) : capsules.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <Layers className="mx-auto h-5 w-5 text-ink-muted" aria-hidden="true" />
                <p className="text-xs font-medium text-ink-primary">No capsules found</p>
                <p className="text-[11px] text-ink-muted">
                  Create a new capsule or import an existing `.md` / `.json` capsule file.
                </p>
              </div>
            ) : (
              capsules.map((cap) => {
                const isSelected = cap.id === selectedId;
                const proj = cap.projectId ? projectMap.get(cap.projectId) : null;
                return (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => setSelectedId(cap.id)}
                    className={`w-full text-left px-3.5 py-3 transition-colors ${
                      isSelected
                        ? 'bg-accent-soft/60 border-l-2 border-l-accent'
                        : 'hover:bg-surface-subtle'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-ink-primary">{cap.title}</p>
                      {cap.pinned ? (
                        <Pin className="h-3 w-3 text-accent shrink-0 mt-0.5 fill-current" />
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {cap.sourcePlatform !== 'manual' ? (
                        <PlatformBadge platform={cap.sourcePlatform} />
                      ) : (
                        <Badge variant="neutral">Manual</Badge>
                      )}
                      <Badge variant="accent">v{cap.version}</Badge>
                      <Badge variant="neutral" className="capitalize">
                        {cap.detailLevel}
                      </Badge>
                      {proj ? <Badge variant="neutral">{proj.name}</Badge> : null}
                    </div>
                    <p className="mt-1.5 text-[10px] text-ink-muted">
                      Updated {formatRelativeTime(cap.updatedAt)}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Detail Panel */}
        <div className="lg:col-span-8">
          {!selectedCapsule ? (
            <EmptyState
              icon={<Layers className="h-5 w-5" />}
              title="Create your first Conversation Capsule"
              description="Capture explicit project context from an AI conversation (or paste a transcript), review & edit the structured summary, keep version history, and insert it into any supported AI platform."
              actions={
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setUpdatingTarget(null);
                    setCreatorOpen(true);
                  }}
                >
                  Create Capsule
                </Button>
              }
            />
          ) : (
            <div className="rounded-xl border border-border bg-surface shadow-xs overflow-hidden">
              {/* Top Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-subtle px-4 py-2.5">
                <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewTab('preview')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                      viewTab === 'preview'
                        ? 'bg-accent-soft text-accent-text'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    <Eye className="h-3 w-3" /> Read
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewTab('edit')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                      viewTab === 'edit'
                        ? 'bg-accent-soft text-accent-text'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    <Edit3 className="h-3 w-3" /> Edit / New Version
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewTab('history')}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium ${
                      viewTab === 'history'
                        ? 'bg-accent-soft text-accent-text'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    <History className="h-3 w-3" /> History ({versions.length})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="xs"
                    icon={<Send className="h-3 w-3" />}
                    onClick={() => setTransferTarget(selectedCapsule)}
                  >
                    Insert Capsule
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => {
                      setUpdatingTarget(selectedCapsule);
                      setCreatorOpen(true);
                    }}
                  >
                    Update from AI
                  </Button>

                  <Button
                    variant={selectedCapsule.pinned ? 'primary' : 'secondary'}
                    size="xs"
                    icon={<Pin className="h-3 w-3" />}
                    onClick={() =>
                      void handleMetadataPatch(selectedCapsule, {
                        pinned: !selectedCapsule.pinned,
                      })
                    }
                  >
                    {selectedCapsule.pinned ? 'Pinned' : 'Pin'}
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<CopyPlus className="h-3 w-3" />}
                    onClick={() => void handleDuplicate(selectedCapsule)}
                    title="Duplicate capsule"
                  >
                    Duplicate
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    icon={
                      copiedId === selectedCapsule.id ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )
                    }
                    onClick={() => void handleCopy(selectedCapsule)}
                  >
                    {copiedId === selectedCapsule.id ? 'Copied' : 'Copy'}
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<Download className="h-3 w-3" />}
                    onClick={() => handleExportMd(selectedCapsule)}
                  >
                    .md
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<Download className="h-3 w-3" />}
                    onClick={() => void handleExportJson(selectedCapsule)}
                  >
                    .json
                  </Button>

                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    icon={<Trash2 className="h-3 w-3" />}
                    onClick={() => setDeleteTarget(selectedCapsule)}
                    aria-label="Delete capsule"
                  >
                    Delete
                  </Button>
                </div>
              </div>

              {/* Metadata Header */}
              <div className="p-4 space-y-3 border-b border-border-subtle">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-ink-primary">
                    {selectedCapsule.title}
                  </h2>
                  <div className="flex items-center gap-1.5">
                    {selectedCapsule.sourcePlatform !== 'manual' ? (
                      <PlatformBadge platform={selectedCapsule.sourcePlatform} />
                    ) : (
                      <Badge variant="neutral">Manual</Badge>
                    )}
                    <Badge variant="accent">v{selectedCapsule.version}</Badge>
                    <Badge variant="neutral" className="capitalize">
                      {selectedCapsule.detailLevel}
                    </Badge>
                  </div>
                </div>

                {selectedCapsule.partialDisclosure ? (
                  <StatusBanner tone="warning" message={selectedCapsule.partialDisclosure} />
                ) : null}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-center">
                  <div className="sm:col-span-4">
                    <Select
                      aria-label="Capsule project"
                      value={selectedCapsule.projectId ?? ''}
                      onChange={(e) =>
                        void handleMetadataPatch(selectedCapsule, {
                          projectId: e.target.value || null,
                        })
                      }
                      className="h-8 text-xs"
                    >
                      <option value="">No project assigned</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="sm:col-span-8 flex items-center gap-1.5">
                    <Tag className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                    <div className="flex-1">
                      <TagInput
                        tags={selectedCapsule.tags}
                        onChange={(nextTags) =>
                          void handleMetadataPatch(selectedCapsule, { tags: nextTags })
                        }
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* View Body */}
              {viewTab === 'preview' ? (
                <div className="p-5 max-h-[500px] overflow-y-auto">
                  <MarkdownPreview content={selectedCapsule.content} />
                </div>
              ) : viewTab === 'edit' ? (
                <div className="p-4 space-y-3">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-ink-primary mb-1">
                        Capsule Title
                      </label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        aria-label="Edit capsule title"
                        className="h-9 w-full rounded-lg border border-border px-3 text-sm text-ink-primary focus:border-accent focus:outline-none"
                      />
                    </div>
                    <Select
                      label="Detail Level"
                      value={editDetailLevel}
                      onChange={(e) =>
                        setEditDetailLevel(e.target.value as CapsuleDetailLevel)
                      }
                    >
                      <option value="quick">Quick</option>
                      <option value="standard">Standard</option>
                      <option value="detailed">Detailed</option>
                    </Select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink-primary mb-1">
                      Capsule Content (Markdown)
                    </label>
                    <textarea
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      rows={12}
                      aria-label="Edit capsule content"
                      className="w-full rounded-lg border border-border bg-surface-subtle p-3 font-mono text-xs leading-5 text-ink-primary focus:bg-surface focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                    <input
                      type="text"
                      value={editChangeNote}
                      onChange={(e) => setEditChangeNote(e.target.value)}
                      placeholder="Optional version change note (e.g., Clarified auth decisions)"
                      aria-label="Version change note"
                      className="h-9 flex-1 rounded-lg border border-border px-3 text-xs focus:border-accent focus:outline-none"
                    />
                    <Button
                      variant="primary"
                      size="md"
                      loading={savingVersion}
                      onClick={() => void handleSaveEditedVersion()}
                    >
                      Save New Version
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="p-4 space-y-3 max-h-[500px] overflow-y-auto">
                  {versions.length === 0 ? (
                    <p className="text-xs text-ink-muted">No version snapshots recorded.</p>
                  ) : (
                    versions.map((ver) => {
                      const isCurrent = ver.versionNumber === selectedCapsule.version;
                      return (
                        <div
                          key={ver.id}
                          className="rounded-lg border border-border bg-surface-subtle p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Badge variant={isCurrent ? 'accent' : 'neutral'}>
                                v{ver.versionNumber}
                              </Badge>
                              <span className="text-xs font-medium text-ink-primary">
                                {ver.changeNote}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-ink-muted">
                                {formatTimestamp(ver.createdAt)}
                              </span>
                              {!isCurrent ? (
                                <Button
                                  variant="secondary"
                                  size="xs"
                                  icon={<RotateCcw className="h-3 w-3" />}
                                  onClick={() => setRestoreTarget(ver)}
                                >
                                  Restore
                                </Button>
                              ) : (
                                <Badge variant="success">Current</Badge>
                              )}
                            </div>
                          </div>
                          <p className="line-clamp-3 text-[11px] text-ink-secondary font-mono whitespace-pre-wrap">
                            {ver.content}
                          </p>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* Footer */}
              <div className="border-t border-border-subtle bg-surface-subtle px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                <span>Created {formatTimestamp(selectedCapsule.createdAt)}</span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" aria-hidden="true" />
                  Updated {formatTimestamp(selectedCapsule.updatedAt)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Create / Update Capsule Modal */}
      <CapsuleCreatorModal
        open={creatorOpen}
        repository={repository}
        projects={projects}
        updatingCapsule={updatingTarget}
        onClose={() => setCreatorOpen(false)}
        onSaved={(saved) => {
          void loadData();
          setSelectedId(saved.id);
          setViewTab('preview');
          setStatusBanner({
            tone: 'success',
            text: updatingTarget
              ? `Updated "${saved.title}" to v${saved.version}.`
              : `Saved new capsule "${saved.title}".`,
          });
        }}
      />

      {/* Insert / Transfer Capsule Modal */}
      <CapsuleTransferModal
        capsule={transferTarget}
        onClose={() => setTransferTarget(null)}
      />

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        title="Delete this capsule?"
        description={`"${deleteTarget?.title ?? 'Capsule'}" and its ${versions.length} version snapshot(s) will be permanently deleted from local storage.`}
        confirmLabel="Delete Capsule"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Restore Version Confirmation */}
      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title={`Restore version v${restoreTarget?.versionNumber ?? ''}?`}
        description="This creates a new forward version with the restored content so your current version remains safely preserved in version history."
        confirmLabel="Restore Version"
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => setRestoreTarget(null)}
      />
    </div>
  );
}
