import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  Input,
  MarkdownPreview,
  PlatformBadge,
  Select,
  StatusBanner,
  TagInput,
} from '@/components/ui';
import {
  buildCapsuleGenerationPrompt,
  generateLocalCapsuleDraft,
  parseTranscriptText,
  type CapsuleSourceMeta,
  type TranscriptTurn,
} from '@/core/services/capsuleBuilder';
import { defaultSettingsRepository } from '@/core/storage/chromeStorage';
import { CapsuleRepository } from '@/core/storage/repositories/capsuleRepository';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import { isExtensionContext } from '@/core/utils/extension';
import type {
  InsertIntoTabResponse,
  ListSupportedTabsResponse,
  PageMessagesResponse,
  SupportedTabInfo,
} from '@/types/messages';
import type { Capsule, CapsuleDetailLevel, Project } from '@/types/models';
import type { AIPlatform } from '@/types/platform';

export interface CapsuleCreatorModalProps {
  open: boolean;
  repository: CapsuleRepository;
  projects: Project[];
  updatingCapsule?: Capsule | null;
  onClose: () => void;
  onSaved: (capsule: Capsule) => void;
}

type SourceMode = 'tab' | 'manual';

export function CapsuleCreatorModal({
  open,
  repository,
  projects,
  updatingCapsule = null,
  onClose,
  onSaved,
}: CapsuleCreatorModalProps) {
  const [sourceMode, setSourceMode] = useState<SourceMode>('tab');
  const [openTabs, setOpenTabs] = useState<SupportedTabInfo[]>([]);
  const [selectedTabId, setSelectedTabId] = useState<number | ''>('');
  const [loadingTabs, setLoadingTabs] = useState(false);

  const [extractedTurns, setExtractedTurns] = useState<TranscriptTurn[]>([]);
  const [sourceMeta, setSourceMeta] = useState<CapsuleSourceMeta>({
    platform: 'manual',
    url: null,
    partialWarning: null,
  });
  const [manualTranscript, setManualTranscript] = useState('');

  const [detailLevel, setDetailLevel] = useState<CapsuleDetailLevel>('standard');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [projectId, setProjectId] = useState<string>('');
  const [tags, setTags] = useState<string[]>([]);
  const [changeNote, setChangeNote] = useState('');
  const [reviewView, setReviewView] = useState<'edit' | 'preview'>('edit');

  const [providerReplyInput, setProviderReplyInput] = useState('');
  const [promptVisible, setPromptVisible] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    tone: 'info' | 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setBanner(null);
    setPromptVisible(false);
    setProviderReplyInput('');
    setChangeNote('');

    if (updatingCapsule) {
      setTitle(updatingCapsule.title);
      setContent(updatingCapsule.content);
      setDetailLevel(updatingCapsule.detailLevel);
      setProjectId(updatingCapsule.projectId ?? '');
      setTags(updatingCapsule.tags);
    } else {
      setTitle('');
      setContent('');
      setProjectId('');
      setTags([]);
      void defaultSettingsRepository.getSettings().then((s) => {
        setDetailLevel(s.defaultCapsuleDetailLevel);
      });
    }

    if (isExtensionContext() && chrome.runtime?.sendMessage) {
      setLoadingTabs(true);
      void chrome.runtime
        .sendMessage({ type: 'LIST_SUPPORTED_TABS' })
        .then((res) => {
          const typed = res as ListSupportedTabsResponse | undefined;
          const list = typed?.tabs ?? [];
          setOpenTabs(list);
          const readyTab = list.find((t) => t.active && t.adapterReady) ?? list.find((t) => t.adapterReady);
          if (readyTab) {
            setSelectedTabId(readyTab.tabId);
            setSourceMode('tab');
          } else {
            setSelectedTabId('');
            if (list.length === 0) setSourceMode('manual');
          }
        })
        .catch(() => {
          setOpenTabs([]);
          setSourceMode('manual');
        })
        .finally(() => setLoadingTabs(false));
    } else {
      setOpenTabs([]);
      setSourceMode('manual');
    }
  }, [open, updatingCapsule]);

  const activeTurns = useMemo<TranscriptTurn[]>(() => {
    if (sourceMode === 'tab') return extractedTurns;
    return parseTranscriptText(manualTranscript);
  }, [sourceMode, extractedTurns, manualTranscript]);

  const activeMeta = useMemo<CapsuleSourceMeta>(() => {
    if (sourceMode === 'tab') return sourceMeta;
    return {
      platform: updatingCapsule?.sourcePlatform ?? 'manual',
      url: updatingCapsule?.sourceConversationUrl ?? null,
      title: title.trim() || undefined,
      partialWarning: null,
    };
  }, [sourceMode, sourceMeta, updatingCapsule, title]);

  const promptPackage = useMemo(() => {
    if (activeTurns.length === 0) return null;
    return buildCapsuleGenerationPrompt(activeTurns, detailLevel, activeMeta);
  }, [activeTurns, detailLevel, activeMeta]);

  const selectedTab = useMemo(
    () => openTabs.find((t) => t.tabId === selectedTabId) ?? null,
    [openTabs, selectedTabId],
  );

  if (!open) return null;

  const handleExtractFromTab = async () => {
    if (selectedTabId === '' || !isExtensionContext()) return;
    setBusyAction('extract');
    setBanner(null);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'READ_TAB_CONVERSATION',
        tabId: selectedTabId,
      })) as PageMessagesResponse | undefined;

      if (!res?.ok || !res.messages) {
        setBanner({
          tone: 'error',
          text: res?.error ?? 'Could not extract messages from the selected tab.',
        });
        return;
      }

      if (res.messages.length === 0) {
        setBanner({
          tone: 'warning',
          text: 'No messages found in that conversation tab yet. Try pasting the transcript manually.',
        });
        return;
      }

      const turns: TranscriptTurn[] = res.messages.map((m) => ({
        role: m.role,
        content: m.content,
        index: m.index,
      }));
      setExtractedTurns(turns);
      setSourceMeta({
        title: res.meta?.title,
        platform: res.meta?.platform ?? selectedTab?.platform ?? 'manual',
        url: res.meta?.url ?? selectedTab?.url ?? null,
        partialWarning: res.meta?.partialWarning ?? null,
      });
      if (!title.trim() && res.meta?.title) {
        setTitle(res.meta.title);
      }

      setBanner({
        tone: res.meta?.partialWarning ? 'warning' : 'success',
        text: `Captured ${turns.length} accessible message(s) from ${res.meta?.title ?? 'tab'}.${
          res.meta?.partialWarning ? ` ${res.meta.partialWarning}` : ''
        }`,
      });
    } catch (error) {
      setBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to read tab conversation.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateLocalDraft = () => {
    if (activeTurns.length === 0) {
      setBanner({
        tone: 'warning',
        text: 'Extract messages from an AI tab or paste conversation text first.',
      });
      return;
    }

    const draft = generateLocalCapsuleDraft(activeTurns, detailLevel, activeMeta);
    if (!title.trim() || !updatingCapsule) {
      setTitle(draft.title);
    }
    setContent(draft.content);
    setSourceMeta((prev) => ({ ...prev, partialWarning: draft.partialDisclosure }));
    setBanner({
      tone: 'info',
      text: 'Generated local structured draft. Review and edit the sections below before saving.',
    });
  };

  const handleInsertPromptIntoTab = async () => {
    if (!promptPackage || selectedTabId === '' || !isExtensionContext()) return;
    setBusyAction('insert-prompt');
    setBanner(null);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'INSERT_INTO_TAB',
        tabId: selectedTabId,
        text: promptPackage.prompt,
        focusTab: true,
      })) as InsertIntoTabResponse | undefined;

      if (!res?.ok) {
        setBanner({
          tone: 'error',
          text:
            res?.message ??
            res?.error ??
            'Could not insert prompt into composer. Copy the prompt below and paste it manually.',
        });
        setPromptVisible(true);
        return;
      }

      setBanner({
        tone: 'success',
        text: 'Capsule prompt inserted into the active AI composer (not auto-submitted). Review & send it in the AI tab, then click "Capture Latest AI Response".',
      });
    } catch {
      setBanner({
        tone: 'error',
        text: 'Tab communication failed. Use Copy Prompt below instead.',
      });
      setPromptVisible(true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyPrompt = async () => {
    if (!promptPackage) return;
    const res = await copyTextToClipboard(promptPackage.prompt);
    if (!res.ok) {
      setBanner({ tone: 'error', text: res.error ?? 'Failed to copy prompt.' });
      return;
    }
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 1800);
  };

  const handleCaptureLatestReply = async () => {
    if (selectedTabId === '' || !isExtensionContext()) return;
    setBusyAction('capture-reply');
    setBanner(null);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'READ_TAB_CONVERSATION',
        tabId: selectedTabId,
      })) as PageMessagesResponse | undefined;

      if (!res?.ok || !res.messages) {
        setBanner({
          tone: 'error',
          text: res?.error ?? 'Failed to read latest AI response from tab.',
        });
        return;
      }

      const assistantMsgs = res.messages.filter((m) => m.role === 'assistant');
      const latest = assistantMsgs[assistantMsgs.length - 1];
      if (!latest) {
        setBanner({
          tone: 'warning',
          text: 'No assistant response was found yet. Submit the prompt in the AI tab and try again once it finishes.',
        });
        return;
      }

      if (!title.trim() && res.meta?.title) {
        setTitle(res.meta.title);
      }
      setContent(latest.content);
      setBanner({
        tone: 'success',
        text: 'Captured the latest AI response into the capsule editor. Review, edit if needed, and save.',
      });
    } catch {
      setBanner({
        tone: 'error',
        text: 'Unable to capture latest response from tab.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyPastedReply = () => {
    const trimmed = providerReplyInput.trim();
    if (!trimmed) return;
    setContent(trimmed);
    if (!title.trim()) {
      setTitle(activeMeta.title?.trim() || 'Conversation Capsule');
    }
    setProviderReplyInput('');
    setBanner({
      tone: 'success',
      text: 'Loaded AI summary into the editor. Review and save when ready.',
    });
  };

  const handleSave = async () => {
    const cleanTitle = title.trim();
    const cleanContent = content.trim();
    if (!cleanTitle) {
      setBanner({ tone: 'error', text: 'Please enter a capsule title before saving.' });
      return;
    }
    if (!cleanContent) {
      setBanner({
        tone: 'error',
        text: 'Capsule content is empty. Generate a draft, capture an AI response, or type your capsule content.',
      });
      return;
    }

    setSaving(true);
    setBanner(null);
    try {
      if (updatingCapsule) {
        const updated = await repository.updateCapsule(
          updatingCapsule.id,
          {
            title: cleanTitle,
            content: cleanContent,
            detailLevel,
            projectId: projectId || null,
            tags,
            partialDisclosure:
              typeof activeMeta.partialWarning === 'string'
                ? activeMeta.partialWarning
                : updatingCapsule.partialDisclosure,
          },
          changeNote.trim() || `Updated (${detailLevel})`,
        );
        onSaved(updated);
      } else {
        const created = await repository.createCapsule({
          title: cleanTitle,
          content: cleanContent,
          sourcePlatform: (activeMeta.platform ?? 'manual') as AIPlatform | 'manual',
          sourceConversationUrl: activeMeta.url ?? null,
          projectId: projectId || null,
          tags,
          detailLevel,
          partialDisclosure: activeMeta.partialWarning ?? null,
        });
        onSaved(created);
      }
      onClose();
    } catch (error) {
      setBanner({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Failed to save capsule.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCopyDraft = async () => {
    if (!content.trim()) return;
    const res = await copyTextToClipboard(content);
    if (res.ok) {
      setCopiedDraft(true);
      setTimeout(() => setCopiedDraft(false), 1800);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={updatingCapsule ? 'Update Conversation Capsule' : 'Create Conversation Capsule'}
    >
      <div className="w-full max-w-4xl rounded-xl border border-border bg-surface shadow-sm flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5 bg-surface-subtle rounded-t-xl">
          <div>
            <h2 className="text-sm font-semibold text-ink-primary">
              {updatingCapsule
                ? `Update Capsule (v${updatingCapsule.version} → v${updatingCapsule.version + 1})`
                : 'Create Conversation Capsule'}
            </h2>
            <p className="text-[11px] text-ink-muted">
              Zero paid APIs: use provider-assisted generation on your active AI chat or build a local structured draft.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close capsule creator"
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {banner ? <StatusBanner tone={banner.tone} message={banner.text} /> : null}

          <StatusBanner
            tone="info"
            message="Capsules transfer explicit user-curated context as structured text—never hidden model memory or private server state."
          />

          {/* Step 1: Source Capture */}
          <div className="rounded-xl border border-border bg-surface-subtle/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-primary">
                1. Source Conversation Content
              </span>
              <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
                <button
                  type="button"
                  onClick={() => setSourceMode('tab')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    sourceMode === 'tab'
                      ? 'bg-accent-soft text-accent-text'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Open AI Tab
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('manual')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                    sourceMode === 'manual'
                      ? 'bg-accent-soft text-accent-text'
                      : 'text-ink-secondary hover:text-ink-primary'
                  }`}
                >
                  Paste Transcript
                </button>
              </div>
            </div>

            {sourceMode === 'tab' ? (
              <div className="space-y-2.5">
                {loadingTabs ? (
                  <p className="text-xs text-ink-muted">Scanning open AI tabs...</p>
                ) : openTabs.length === 0 ? (
                  <p className="text-xs text-ink-secondary">
                    No open AI platform tabs detected (or running outside Chrome extension). Switch to{' '}
                    <strong>Paste Transcript</strong> to create a capsule manually.
                  </p>
                ) : (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="flex-1">
                      <Select
                        aria-label="Select AI conversation tab"
                        value={selectedTabId}
                        onChange={(e) =>
                          setSelectedTabId(e.target.value ? Number(e.target.value) : '')
                        }
                        className="h-9 text-xs"
                      >
                        <option value="">Choose an open AI tab...</option>
                        {openTabs.map((t) => (
                          <option key={t.tabId} value={t.tabId} disabled={!t.adapterReady}>
                            [{t.platform.toUpperCase()}] {t.title}
                            {!t.adapterReady ? ' (Adapter in Phase 5)' : ''}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <Button
                      variant="secondary"
                      size="md"
                      loading={busyAction === 'extract'}
                      disabled={selectedTabId === ''}
                      icon={<Download className="h-3.5 w-3.5" />}
                      onClick={() => void handleExtractFromTab()}
                    >
                      Extract Conversation ({extractedTurns.length})
                    </Button>
                  </div>
                )}
                {selectedTab ? (
                  <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                    <PlatformBadge platform={selectedTab.platform} />
                    <span className="truncate">{selectedTab.url}</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <textarea
                value={manualTranscript}
                onChange={(e) => setManualTranscript(e.target.value)}
                rows={4}
                placeholder="Paste conversation text or User: / Assistant: turns here..."
                aria-label="Manual conversation transcript"
                className="w-full rounded-lg border border-border bg-surface p-2.5 text-xs text-ink-primary placeholder:text-ink-subtle focus:border-accent focus:outline-none"
              />
            )}
          </div>

          {/* Step 2: Detail Level & Generation Actions */}
          <div className="rounded-xl border border-border bg-surface-subtle/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-primary">
                2. Detail Level & Generation Mode
              </span>
              <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
                {(['quick', 'standard', 'detailed'] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => setDetailLevel(level)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize ${
                      detailLevel === level
                        ? 'bg-accent-soft text-accent-text'
                        : 'text-ink-secondary hover:text-ink-primary'
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {sourceMode === 'tab' && selectedTabId !== '' ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={busyAction === 'insert-prompt'}
                  disabled={!promptPackage}
                  icon={<Send className="h-3.5 w-3.5" />}
                  onClick={() => void handleInsertPromptIntoTab()}
                >
                  Insert Capsule Prompt into AI
                </Button>
              ) : null}

              <Button
                variant="secondary"
                size="sm"
                disabled={!promptPackage}
                icon={
                  copiedPrompt ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )
                }
                onClick={() => void handleCopyPrompt()}
              >
                {copiedPrompt ? 'Prompt Copied' : 'Copy AI Prompt'}
              </Button>

              {promptPackage ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setPromptVisible((v) => !v)}
                >
                  {promptVisible ? 'Hide Prompt' : 'Inspect Prompt'}
                </Button>
              ) : null}

              <Button
                variant="secondary"
                size="sm"
                icon={<Sparkles className="h-3.5 w-3.5 text-accent" />}
                onClick={handleGenerateLocalDraft}
              >
                Generate Local Structured Draft
              </Button>

              {sourceMode === 'tab' && selectedTabId !== '' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyAction === 'capture-reply'}
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  onClick={() => void handleCaptureLatestReply()}
                >
                  Capture Latest AI Response
                </Button>
              ) : null}
            </div>

            {promptVisible && promptPackage ? (
              <div className="rounded-lg border border-border bg-surface p-3 max-h-40 overflow-y-auto font-mono text-[11px] whitespace-pre-wrap text-ink-secondary">
                {promptPackage.prompt}
              </div>
            ) : null}

            {/* Paste AI response fallback */}
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <input
                type="text"
                value={providerReplyInput}
                onChange={(e) => setProviderReplyInput(e.target.value)}
                placeholder="Or paste an AI-generated capsule response directly here..."
                aria-label="Paste AI capsule response"
                className="h-8 flex-1 rounded-lg border border-border bg-surface px-3 text-xs text-ink-primary placeholder:text-ink-subtle focus:border-accent focus:outline-none"
              />
              <Button
                variant="secondary"
                size="xs"
                disabled={!providerReplyInput.trim()}
                onClick={handleApplyPastedReply}
              >
                Load into Editor
              </Button>
            </div>
          </div>

          {/* Step 3: Review, Edit & Save */}
          <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink-primary">
                3. Review & Edit Capsule Before Saving
              </span>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex rounded-lg border border-border bg-surface-subtle p-0.5">
                  <button
                    type="button"
                    onClick={() => setReviewView('edit')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                      reviewView === 'edit'
                        ? 'bg-surface text-ink-primary shadow-xs'
                        : 'text-ink-secondary'
                    }`}
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewView('preview')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                      reviewView === 'preview'
                        ? 'bg-surface text-ink-primary shadow-xs'
                        : 'text-ink-secondary'
                    }`}
                  >
                    <Eye className="h-3 w-3" /> Preview
                  </button>
                </div>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={!content.trim()}
                  icon={
                    copiedDraft ? (
                      <Check className="h-3 w-3 text-emerald-600" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )
                  }
                  onClick={() => void handleCopyDraft()}
                >
                  {copiedDraft ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Capsule Title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., AI Companion Chrome Extension"
              />
              <Select
                label="Project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                <option value="">Unassigned</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1">
              <span className="block text-xs font-medium text-ink-primary">Tags</span>
              <TagInput tags={tags} onChange={setTags} />
            </div>

            {updatingCapsule ? (
              <Input
                label="Version Change Note"
                value={changeNote}
                onChange={(e) => setChangeNote(e.target.value)}
                placeholder="e.g., Added API migration progress from Gemini session"
              />
            ) : null}

            {reviewView === 'edit' ? (
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={10}
                placeholder="Capsule Markdown summary..."
                aria-label="Capsule content editor"
                className="w-full rounded-lg border border-border bg-surface-subtle p-3 font-mono text-xs leading-5 text-ink-primary focus:bg-surface focus:border-accent focus:outline-none"
              />
            ) : (
              <div className="rounded-lg border border-border bg-surface-subtle p-4 max-h-72 overflow-y-auto">
                <MarkdownPreview content={content} />
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-border bg-surface-subtle px-5 py-3 rounded-b-xl">
          <div className="flex items-center gap-2 text-[11px] text-ink-muted">
            <Badge variant="neutral" className="capitalize">
              {detailLevel}
            </Badge>
            <span>Stored locally in IndexedDB</span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={saving}
              onClick={() => void handleSave()}
            >
              {updatingCapsule ? 'Save New Version' : 'Save Capsule'}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
