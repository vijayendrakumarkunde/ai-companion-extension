import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Plus,
  Search,
  Pin,
  Trash2,
  Copy,
  Check,
  Download,
  FileText,
  FolderPlus,
  Columns,
  Edit3,
  Eye,
  Clock,
  Tag,
  X,
  Save,
  Image as ImageIcon,
  ImagePlus,
  Sparkles,
} from 'lucide-react';
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  MarkdownPreview,
  SectionHeader,
  Select,
  StatusBanner,
  TagInput,
} from '@/components/ui';
import {
  defaultSettingsRepository,
  subscribeDataChanges,
} from '@/core/storage/chromeStorage';
import { defaultNoteRepository, NoteRepository } from '@/core/storage/repositories/noteRepository';
import { STORE_NAMES } from '@/core/storage/types';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import { formatRelativeTime, formatTimestamp } from '@/core/utils/date';
import { downloadTextFile, sanitizeFilename } from '@/core/utils/download';
import {
  buildNoteImageMarkdown,
  extractReferencedImageIds,
  stripImageTokensForSnippet,
} from '@/core/utils/richText';
import {
  ImageLightboxModal,
  type ImageLightboxState,
} from '@/dashboard/components/ImageLightboxModal';
import { RichNoteEditor } from '@/dashboard/components/RichNoteEditor';
import type {
  Note,
  NoteCategory,
  NotesEditorMode,
  NotesSortField,
  SortDirection,
} from '@/types/models';

type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error';

export interface NotesPageProps {
  repository?: NoteRepository;
}

export function NotesPage({ repository = defaultNoteRepository }: NotesPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();

  const [notes, setNotes] = useState<Note[]>([]);
  const [categories, setCategories] = useState<NoteCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [sortBy, setSortBy] = useState<NotesSortField>('updatedAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [editorMode, setEditorMode] = useState<NotesEditorMode>('rich');

  // Active note & editor draft state
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftCategory, setDraftCategory] = useState('Personal');
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveConfirmation, setSaveConfirmation] = useState<string | null>(null);
  const [externalSyncCounter, setExternalSyncCounter] = useState(0);

  // Category creation, media attachments & UI feedback
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Note | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<ImageLightboxState | null>(null);

  const editorTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const markdownImageInputRef = useRef<HTMLInputElement | null>(null);
  const isDirtyRef = useRef(false);
  const handlingQueryActionRef = useRef(false);
  const latestDraftRef = useRef({
    id: null as string | null,
    title: '',
    content: '',
    category: 'Personal',
    tags: [] as string[],
  });

  latestDraftRef.current = {
    id: activeNoteId,
    title: draftTitle,
    content: draftContent,
    category: draftCategory,
    tags: draftTags,
  };

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) ?? null,
    [notes, activeNoteId],
  );

  const customCategories = useMemo(
    () => categories.filter((c) => !c.isDefault),
    [categories],
  );

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [loadedNotes, loadedCategories] = await Promise.all([
        repository.listNotes({
          query: searchQuery,
          category: selectedCategoryFilter,
          pinnedOnly,
          sortBy,
          sortDirection,
          pinnedFirst: true,
        }),
        repository.listCategories(),
      ]);

      setNotes(loadedNotes);
      setCategories(loadedCategories);
      setErrorBanner(null);
      return loadedNotes;
    } catch (error) {
      setErrorBanner(
        error instanceof Error ? error.message : 'Failed to load notes from local storage.',
      );
      return null;
    } finally {
      setLoading(false);
    }
  }, [repository, searchQuery, selectedCategoryFilter, pinnedOnly, sortBy, sortDirection]);

  useEffect(() => {
    let mounted = true;
    async function initPrefs() {
      const prefs = await defaultSettingsRepository.getPreferences();
      if (!mounted) return;
      setSortBy(prefs.notesSortField);
      setSortDirection(prefs.notesSortDirection);
      setEditorMode(prefs.notesEditorMode);
      setSelectedCategoryFilter(prefs.lastNoteCategoryFilter || 'all');
    }
    void initPrefs();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  const populateEditor = useCallback((note: Note | null) => {
    isDirtyRef.current = false;
    if (!note) {
      setActiveNoteId(null);
      setDraftTitle('');
      setDraftContent('');
      setDraftCategory('Personal');
      setDraftTags([]);
      setSaveStatus('idle');
      setSaveError(null);
      return;
    }

    setActiveNoteId(note.id);
    setDraftTitle(note.title);
    setDraftContent(note.content);
    setDraftCategory(note.category);
    setDraftTags(note.tags);
    setSaveStatus('saved');
    setSaveError(null);
  }, []);

  useEffect(() => {
    return subscribeDataChanges((evt) => {
      if (
        evt.collection === STORE_NAMES.NOTES ||
        evt.collection === STORE_NAMES.NOTE_CATEGORIES ||
        evt.collection === STORE_NAMES.NOTE_IMAGES
      ) {
        if (!isDirtyRef.current) {
          void loadWorkspaceData().then((loaded) => {
            if (loaded && latestDraftRef.current.id) {
              const refreshed = loaded.find((n) => n.id === latestDraftRef.current.id);
              if (refreshed && refreshed.content !== latestDraftRef.current.content) {
                populateEditor(refreshed);
                setExternalSyncCounter((c) => c + 1);
              }
            }
          });
        }
      }
    });
  }, [loadWorkspaceData, populateEditor]);

  const flushAutosave = useCallback(
    async (forceConfirm = false): Promise<Note | null> => {
      const snap = latestDraftRef.current;
      if (!snap.id) return null;
      if (!isDirtyRef.current && !forceConfirm) return null;

      setSaveStatus('saving');
      setSaveError(null);
      try {
        const updated = await repository.updateNote(snap.id, {
          title: snap.title,
          content: snap.content,
          category: snap.category,
          tags: snap.tags,
        });
        isDirtyRef.current = false;
        setSaveStatus('saved');
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        if (forceConfirm) {
          setSaveConfirmation('Note saved to local workspace.');
          setTimeout(() => setSaveConfirmation(null), 2400);
        }
        return updated;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Autosave failed.';
        setSaveStatus('error');
        setSaveError(message);
        return null;
      }
    },
    [repository],
  );

  useEffect(() => {
    if (!isDirtyRef.current || !activeNoteId) return;
    const timer = setTimeout(() => {
      void flushAutosave();
    }, 450);
    return () => clearTimeout(timer);
  }, [activeNoteId, draftTitle, draftContent, draftCategory, draftTags, flushAutosave]);

  useEffect(() => {
    return () => {
      if (isDirtyRef.current) {
        void flushAutosave();
      }
    };
  }, [flushAutosave]);

  const handleSelectNote = useCallback(
    async (note: Note) => {
      if (note.id === activeNoteId) return;
      if (isDirtyRef.current) {
        await flushAutosave();
      }
      populateEditor(note);
    },
    [activeNoteId, flushAutosave, populateEditor],
  );

  const handleCreateNote = useCallback(async () => {
    if (isDirtyRef.current) {
      await flushAutosave();
    }
    try {
      const targetCategory =
        selectedCategoryFilter !== 'all' ? selectedCategoryFilter : 'Personal';
      const created = await repository.createNote({
        title: 'Untitled Note',
        content: '',
        category: targetCategory,
        tags: [],
      });
      await loadWorkspaceData();
      populateEditor(created);
      setTimeout(() => {
        editorTextareaRef.current?.focus();
      }, 20);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Failed to create note.');
    }
  }, [flushAutosave, loadWorkspaceData, populateEditor, repository, selectedCategoryFilter]);

  useEffect(() => {
    const action = searchParams.get('action');
    const targetId = searchParams.get('id');

    if (action === 'new' && !handlingQueryActionRef.current) {
      handlingQueryActionRef.current = true;
      setSearchParams({}, { replace: true });
      void handleCreateNote().finally(() => {
        handlingQueryActionRef.current = false;
      });
      return;
    }

    if (targetId && !loading) {
      const target = notes.find((n) => n.id === targetId);
      if (target) {
        populateEditor(target);
        setSearchParams({}, { replace: true });
      }
    }
  }, [searchParams, setSearchParams, handleCreateNote, loading, notes, populateEditor]);

  useEffect(() => {
    if (
      !loading &&
      !activeNoteId &&
      notes.length > 0 &&
      !searchParams.get('action') &&
      !handlingQueryActionRef.current
    ) {
      populateEditor(notes[0]!);
    }
  }, [loading, activeNoteId, notes, populateEditor, searchParams]);

  const markDirtyAndUpdate = (
    patch: Partial<{
      title: string;
      content: string;
      category: string;
      tags: string[];
    }>,
  ) => {
    isDirtyRef.current = true;
    setSaveStatus('unsaved');
    if (patch.title !== undefined) setDraftTitle(patch.title);
    if (patch.content !== undefined) setDraftContent(patch.content);
    if (patch.category !== undefined) setDraftCategory(patch.category);
    if (patch.tags !== undefined) setDraftTags(patch.tags);
  };

  const handleTogglePin = async () => {
    if (!activeNote) return;
    if (isDirtyRef.current) {
      await flushAutosave();
    }
    try {
      const updated = await repository.togglePinNote(activeNote.id);
      await loadWorkspaceData();
      populateEditor(updated);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Failed to update pin status.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      isDirtyRef.current = false;
      await repository.deleteNote(deleteTarget.id);
      const remaining = await repository.listNotes({
        query: searchQuery,
        category: selectedCategoryFilter,
        pinnedOnly,
        sortBy,
        sortDirection,
      });
      setNotes(remaining);
      if (activeNoteId === deleteTarget.id) {
        populateEditor(remaining[0] ?? null);
      }
      setDeleteTarget(null);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Failed to delete note.');
    } finally {
      setDeleting(false);
    }
  };

  const handleCopyActiveNote = async () => {
    if (!activeNote) return;
    const textToCopy = `# ${draftTitle || 'Untitled Note'}\n\n${draftContent}`.trim();
    const res = await copyTextToClipboard(textToCopy);
    if (!res.ok) {
      setErrorBanner(res.error ?? 'Failed to copy note content.');
      return;
    }
    setCopiedId(activeNote.id);
    setTimeout(() => {
      setCopiedId((current) => (current === activeNote.id ? null : current));
    }, 1800);
  };

  const handleExportActiveNote = async () => {
    if (!activeNote) return;
    const latest = (await flushAutosave()) ?? {
      ...activeNote,
      title: draftTitle.trim() || 'Untitled Note',
      content: draftContent,
      category: draftCategory,
      tags: draftTags,
    };
    const markdown = repository.exportNoteAsMarkdown(latest);
    const filename = `${sanitizeFilename(latest.title, 'note')}.md`;
    downloadTextFile(filename, markdown);
  };

  const handleExportFilteredNotes = async () => {
    if (notes.length === 0) return;
    if (isDirtyRef.current) {
      await flushAutosave();
    }
    const markdown = repository.exportNotesCollectionAsMarkdown(notes);
    downloadTextFile('ai-companion-notes.md', markdown);
  };

  const handleCreateCustomCategory = async () => {
    const trimmed = newCategoryName.trim();
    if (!trimmed) return;
    try {
      const created = await repository.createCustomCategory(trimmed);
      const updatedCategories = await repository.listCategories();
      setCategories(updatedCategories);
      setNewCategoryName('');
      setAddingCategory(false);
      if (activeNoteId) {
        markDirtyAndUpdate({ category: created.name });
      }
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Unable to create category.');
    }
  };

  const handleDeleteCustomCategory = async (category: NoteCategory) => {
    try {
      await repository.deleteCustomCategory(category.id);
      if (selectedCategoryFilter === category.name) {
        setSelectedCategoryFilter('all');
      }
      if (draftCategory === category.name) {
        setDraftCategory('Other');
      }
      await loadWorkspaceData();
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Failed to delete category.');
    }
  };

  const handleSortChange = async (value: string) => {
    const [field, dir] = value.split(':') as [NotesSortField, SortDirection];
    setSortBy(field);
    setSortDirection(dir);
    await defaultSettingsRepository.updatePreferences({
      notesSortField: field,
      notesSortDirection: dir,
    });
  };

  const handleEditorModeChange = async (mode: NotesEditorMode) => {
    setEditorMode(mode);
    await defaultSettingsRepository.updatePreferences({ notesEditorMode: mode });
  };

  const handleCategoryFilterChange = async (category: string) => {
    setSelectedCategoryFilter(category);
    await defaultSettingsRepository.updatePreferences({ lastNoteCategoryFilter: category });
  };

  const insertMarkdownSnippet = (snippet: string) => {
    const textarea = editorTextareaRef.current;
    if (!textarea) {
      markDirtyAndUpdate({ content: `${draftContent}${draftContent ? '\n' : ''}${snippet}` });
      return;
    }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const next = draftContent.slice(0, start) + snippet + draftContent.slice(end);
    markDirtyAndUpdate({ content: next });
    setTimeout(() => {
      textarea.focus();
      const cursorPos = start + snippet.length;
      textarea.setSelectionRange(cursorPos, cursorPos);
    }, 0);
  };

  const handleMarkdownImageUpload = async (files: File[]) => {
    if (!activeNoteId || files.length === 0) return;
    try {
      const snippets: string[] = [];
      for (const file of files) {
        const saved = await repository.imageRepository.saveImageBlob({
          blob: file,
          fileName: file.name,
          noteId: activeNoteId,
          sourcePlatform: 'upload',
        });
        snippets.push(buildNoteImageMarkdown(saved.id, file.name));
      }
      insertMarkdownSnippet(`\n${snippets.join('\n\n')}\n`);
    } catch (error) {
      setErrorBanner(error instanceof Error ? error.message : 'Failed to upload image.');
    }
  };

  return (
    <div
      className="space-y-4"
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && activeNoteId) {
          e.preventDefault();
          void flushAutosave(true);
        }
      }}
    >
      <SectionHeader
        title="My Notes"
        description="Rich-media standalone notes saved locally in IndexedDB—text formatting and embedded images completely independent of AI chats."
        actions={
          <>
            {notes.length > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleExportFilteredNotes()}
              >
                Export All (.md)
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => void handleCreateNote()}
            >
              New Note
            </Button>
          </>
        }
      />

      {errorBanner ? (
        <StatusBanner
          tone="error"
          title="Notes Workspace Error"
          message={errorBanner}
          action={
            <Button variant="ghost" size="xs" onClick={() => setErrorBanner(null)}>
              Dismiss
            </Button>
          }
        />
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* Left Pane: Search, Filters, and Notes List */}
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
                placeholder="Search notes by title, text, or tag..."
                aria-label="Search notes"
                className="h-8 w-full rounded-lg border border-border bg-surface-subtle pl-8 pr-2.5 text-xs text-ink-primary placeholder:text-ink-subtle focus:bg-surface focus:border-accent focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Select
                aria-label="Filter by category"
                value={selectedCategoryFilter}
                onChange={(e) => void handleCategoryFilterChange(e.target.value)}
                className="h-8 text-xs px-2"
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.name}>
                    {cat.name}
                  </option>
                ))}
              </Select>

              <Select
                aria-label="Sort notes"
                value={`${sortBy}:${sortDirection}`}
                onChange={(e) => void handleSortChange(e.target.value)}
                className="h-8 text-xs px-2"
              >
                <option value="updatedAt:desc">Updated (newest)</option>
                <option value="updatedAt:asc">Updated (oldest)</option>
                <option value="createdAt:desc">Created (newest)</option>
                <option value="createdAt:asc">Created (oldest)</option>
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
                {notes.length} {notes.length === 1 ? 'note' : 'notes'}
              </span>
            </div>
          </div>

          <div className="max-h-[540px] overflow-y-auto divide-y divide-border-subtle">
            {loading ? (
              <div className="p-6 text-center text-xs text-ink-muted">Loading notes...</div>
            ) : notes.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <FileText className="mx-auto h-5 w-5 text-ink-muted" aria-hidden="true" />
                <p className="text-xs font-medium text-ink-primary">No matching notes</p>
                <p className="text-[11px] text-ink-muted">
                  Create a new note or adjust your search and category filter.
                </p>
              </div>
            ) : (
              notes.map((note) => {
                const isSelected = note.id === activeNoteId;
                const imgCount =
                  note.imageIds?.length ?? extractReferencedImageIds(note.content).length;
                const previewLine = stripImageTokensForSnippet(note.content) || 'Empty note';
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => void handleSelectNote(note)}
                    className={`w-full text-left px-3.5 py-3 transition-colors ${
                      isSelected
                        ? 'bg-accent-soft/60 border-l-2 border-l-accent'
                        : 'hover:bg-surface-subtle'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-ink-primary">
                        {note.title}
                      </p>
                      {note.pinned ? (
                        <Pin
                          className="h-3 w-3 text-accent shrink-0 mt-0.5 fill-current"
                          aria-label="Pinned note"
                        />
                      ) : null}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] leading-4 text-ink-secondary">
                      {previewLine}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="neutral">{note.category}</Badge>
                        {imgCount > 0 ? (
                          <Badge variant="accent">
                            <ImageIcon className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>{imgCount}</span>
                          </Badge>
                        ) : null}
                      </div>
                      <span className="text-[10px] text-ink-muted">
                        {formatRelativeTime(note.updatedAt)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right Pane: Clean Markdown Note Editor */}
        <div className="lg:col-span-8">
          {!activeNote ? (
            <EmptyState
              icon={<FileText className="h-5 w-5" />}
              title="Create your first independent note"
              description="Capture ideas, study notes, snippets, or project specs anytime. Changes autosave locally with Markdown formatting."
              actions={
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() => void handleCreateNote()}
                >
                  Create Note
                </Button>
              }
            />
          ) : (
            <div className="rounded-xl border border-border bg-surface shadow-xs overflow-hidden">
              {/* Editor Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-subtle px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      saveStatus === 'error'
                        ? 'danger'
                        : saveStatus === 'unsaved' || saveStatus === 'saving'
                          ? 'warning'
                          : 'success'
                    }
                  >
                    {saveStatus === 'saving' && 'Saving...'}
                    {saveStatus === 'unsaved' && 'Unsaved changes'}
                    {saveStatus === 'saved' && 'Saved'}
                    {saveStatus === 'error' && (saveError ?? 'Save failed')}
                    {saveStatus === 'idle' && 'Ready'}
                  </Badge>
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-ink-muted">
                    <Clock className="h-3 w-3" aria-hidden="true" />
                    Updated {formatTimestamp(activeNote.updatedAt)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant={saveStatus === 'unsaved' ? 'primary' : 'secondary'}
                    size="xs"
                    loading={saveStatus === 'saving'}
                    icon={<Save className="h-3 w-3" />}
                    onClick={() => void flushAutosave(true)}
                    aria-label="Save note"
                  >
                    Save
                  </Button>

                  <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
                    {(
                      [
                        { id: 'rich', label: 'Rich', icon: <Sparkles className="h-3 w-3" /> },
                        { id: 'split', label: 'Split', icon: <Columns className="h-3 w-3" /> },
                        { id: 'edit', label: 'Markdown', icon: <Edit3 className="h-3 w-3" /> },
                        { id: 'preview', label: 'Preview', icon: <Eye className="h-3 w-3" /> },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => void handleEditorModeChange(mode.id)}
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                          editorMode === mode.id
                            ? 'bg-accent-soft text-accent-text'
                            : 'text-ink-secondary hover:text-ink-primary'
                        }`}
                      >
                        {mode.icon}
                        <span>{mode.label}</span>
                      </button>
                    ))}
                  </div>

                  <Button
                    variant={activeNote.pinned ? 'primary' : 'secondary'}
                    size="xs"
                    icon={<Pin className="h-3 w-3" />}
                    onClick={() => void handleTogglePin()}
                    aria-label={activeNote.pinned ? 'Unpin note' : 'Pin note'}
                  >
                    {activeNote.pinned ? 'Pinned' : 'Pin'}
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    icon={
                      copiedId === activeNote.id ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )
                    }
                    onClick={() => void handleCopyActiveNote()}
                  >
                    {copiedId === activeNote.id ? 'Copied' : 'Copy'}
                  </Button>

                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<Download className="h-3 w-3" />}
                    onClick={() => void handleExportActiveNote()}
                  >
                    Export .md
                  </Button>

                  <Button
                    variant="ghost"
                    size="xs"
                    className="text-red-600 hover:bg-red-50 hover:text-red-700"
                    icon={<Trash2 className="h-3 w-3" />}
                    onClick={() => setDeleteTarget(activeNote)}
                    aria-label="Delete note"
                  >
                    Delete
                  </Button>
                </div>
              </div>

              {/* Note Metadata Form */}
              <div className="p-4 space-y-3 border-b border-border-subtle">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => markDirtyAndUpdate({ title: e.target.value })}
                  placeholder="Note title"
                  aria-label="Note title"
                  className="w-full text-base font-semibold text-ink-primary placeholder:text-ink-subtle bg-transparent focus:outline-none"
                />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-start">
                  <div className="sm:col-span-5 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <Select
                        aria-label="Note category"
                        value={draftCategory}
                        onChange={(e) => markDirtyAndUpdate({ category: e.target.value })}
                        className="h-8 text-xs"
                      >
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.name}>
                            {cat.name}
                          </option>
                        ))}
                      </Select>
                      <Button
                        variant="secondary"
                        size="xs"
                        icon={<FolderPlus className="h-3.5 w-3.5" />}
                        onClick={() => setAddingCategory((prev) => !prev)}
                        title="Create or manage custom categories"
                        aria-label="Create custom category"
                        className="h-8 px-2"
                      />
                    </div>

                    {addingCategory ? (
                      <div className="space-y-2 rounded-lg border border-border bg-surface-subtle p-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={newCategoryName}
                            onChange={(e) => setNewCategoryName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleCreateCustomCategory();
                              }
                            }}
                            placeholder="Custom category name"
                            aria-label="New category name"
                            className="h-7 flex-1 rounded-md border border-border bg-surface px-2 text-xs focus:border-accent focus:outline-none"
                          />
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => void handleCreateCustomCategory()}
                          >
                            Add
                          </Button>
                        </div>
                        {customCategories.length > 0 ? (
                          <div className="flex flex-wrap gap-1 pt-1 border-t border-border-subtle">
                            {customCategories.map((cat) => (
                              <span
                                key={cat.id}
                                className="inline-flex items-center gap-1 rounded bg-surface border border-border px-1.5 py-0.5 text-[10px] text-ink-secondary"
                              >
                                {cat.name}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteCustomCategory(cat)}
                                  aria-label={`Delete category ${cat.name}`}
                                  className="text-ink-muted hover:text-red-600"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <div className="sm:col-span-7">
                    <div className="flex items-center gap-1.5">
                      <Tag className="h-3.5 w-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                      <div className="flex-1">
                        <TagInput
                          tags={draftTags}
                          onChange={(nextTags) => markDirtyAndUpdate({ tags: nextTags })}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {saveConfirmation ? (
                <div className="border-b border-emerald-200 bg-emerald-50 px-4 py-1.5 text-[11px] font-medium text-emerald-800 flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span>{saveConfirmation}</span>
                </div>
              ) : null}

              {/* Rich Editor OR Markdown/Split/Preview Area */}
              {editorMode === 'rich' ? (
                <RichNoteEditor
                  noteId={activeNote.id}
                  externalVersionKey={`${activeNote.id}:${externalSyncCounter}`}
                  content={draftContent}
                  imageRepository={repository.imageRepository}
                  onChangeContent={(nextMd) => markDirtyAndUpdate({ content: nextMd })}
                  onBlurSave={() => void flushAutosave()}
                  onError={(msg) => setErrorBanner(msg)}
                  onOpenLightbox={(state) => setLightboxImage(state)}
                />
              ) : (
                <>
                  {/* Markdown Formatting Bar */}
                  {editorMode !== 'preview' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-subtle/60 px-4 py-1.5 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-ink-muted mr-1">Markdown:</span>
                        {[
                          { label: 'H2', snippet: '## Heading\n' },
                          { label: 'Bold', snippet: '**bold text**' },
                          { label: 'Italic', snippet: '*italic text*' },
                          { label: 'Bullets', snippet: '- Item 1\n- Item 2\n' },
                          { label: 'Numbered', snippet: '1. First step\n2. Second step\n' },
                          { label: 'Code', snippet: '`code`' },
                        ].map((item) => (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() => insertMarkdownSnippet(item.snippet)}
                            className="rounded px-2 py-0.5 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
                          >
                            {item.label}
                          </button>
                        ))}
                      </div>

                      <div>
                        <input
                          ref={markdownImageInputRef}
                          type="file"
                          multiple
                          accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                          aria-label="Upload image in Markdown mode"
                          className="hidden"
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []);
                            e.target.value = '';
                            void handleMarkdownImageUpload(files);
                          }}
                        />
                        <Button
                          variant="secondary"
                          size="xs"
                          icon={<ImagePlus className="h-3 w-3 text-accent" />}
                          onClick={() => markdownImageInputRef.current?.click()}
                        >
                          Attach Image
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {/* Editor / Preview Area */}
                  <div
                    className={
                      editorMode === 'split'
                        ? 'grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border-subtle min-h-[380px]'
                        : 'min-h-[380px]'
                    }
                  >
                    {editorMode !== 'preview' ? (
                      <div className="p-4 flex flex-col">
                        <textarea
                          ref={editorTextareaRef}
                          value={draftContent}
                          onChange={(e) => markDirtyAndUpdate({ content: e.target.value })}
                          onBlur={() => void flushAutosave()}
                          placeholder="Write your Markdown note here..."
                          aria-label="Note content"
                          className="w-full flex-1 min-h-[340px] resize-y bg-transparent font-mono text-xs leading-6 text-ink-primary placeholder:text-ink-subtle focus:outline-none"
                        />
                      </div>
                    ) : null}

                    {editorMode !== 'edit' ? (
                      <div className="p-4 bg-surface-subtle/35 overflow-y-auto max-h-[520px]">
                        <MarkdownPreview
                          content={draftContent}
                          imageRepository={repository.imageRepository}
                          onOpenLightbox={(state) => setLightboxImage(state)}
                          emptyFallback="Start writing formatted text or attach images to preview them here."
                        />
                      </div>
                    ) : null}
                  </div>
                </>
              )}

              {/* Footer Metadata */}
              <div className="border-t border-border-subtle bg-surface-subtle px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                <span>Created {formatTimestamp(activeNote.createdAt)}</span>
                <span>Last updated {formatTimestamp(activeNote.updatedAt)}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        destructive
        title="Delete this note?"
        description={`"${deleteTarget?.title ?? 'Untitled Note'}" will be permanently deleted from local storage. This cannot be undone.`}
        confirmLabel="Delete Note"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <ImageLightboxModal
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
      />
    </div>
  );
}
