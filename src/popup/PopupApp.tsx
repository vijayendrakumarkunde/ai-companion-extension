import { useEffect, useState } from 'react';
import {
  Bookmark,
  FileText,
  Layers,
  ExternalLink,
  Globe,
  Clock,
  Pin,
  Navigation,
  Check,
  Crosshair,
} from 'lucide-react';
import type { SerializedPageMessage } from '@/adapters/types';
import { BrandMark } from '@/components/layout/BrandMark';
import { Badge, Button, PlatformBadge, StatusBanner } from '@/components/ui';
import { subscribeDataChanges } from '@/core/storage/chromeStorage';
import { defaultCapsuleRepository } from '@/core/storage/repositories/capsuleRepository';
import { defaultCheckpointRepository } from '@/core/storage/repositories/checkpointRepository';
import { defaultNoteRepository } from '@/core/storage/repositories/noteRepository';
import { STORE_NAMES } from '@/core/storage/types';
import { formatRelativeTime } from '@/core/utils/date';
import { isExtensionContext, openDashboardRoute } from '@/core/utils/extension';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import type {
  ActiveTabContextResponse,
  PageMessagesResponse,
  SaveCheckpointResponse,
} from '@/types/messages';
import type { Capsule, Checkpoint, Note } from '@/types/models';
import { AIPlatform, detectPlatformFromUrl } from '@/types/platform';

interface TabStatus {
  loading: boolean;
  tabId: number | null;
  platform: AIPlatform | null;
  tabTitle: string | null;
  url: string | null;
  inExtension: boolean;
}

type RecentSection = 'checkpoints' | 'notes' | 'capsules';

export function PopupApp() {
  const [tabStatus, setTabStatus] = useState<TabStatus>({
    loading: true,
    tabId: null,
    platform: null,
    tabTitle: null,
    url: null,
    inExtension: false,
  });
  const [recentTab, setRecentTab] = useState<RecentSection>('checkpoints');
  const [recentNotes, setRecentNotes] = useState<Note[]>([]);
  const [recentCheckpoints, setRecentCheckpoints] = useState<Checkpoint[]>([]);
  const [recentCapsules, setRecentCapsules] = useState<Capsule[]>([]);

  // Quick Save Checkpoint Picker State
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pageMessages, setPageMessages] = useState<SerializedPageMessage[]>([]);
  const [pageTitle, setPageTitle] = useState<string>('');
  const [savedFingerprints, setSavedFingerprints] = useState<Set<string>>(new Set());
  const [pageDiagnostics, setPageDiagnostics] = useState<string | null>(null);
  const [copiedDiagnostics, setCopiedDiagnostics] = useState(false);
  const [popupNotice, setPopupNotice] = useState<{
    tone: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    let active = true;

    async function inspectActiveTab() {
      if (!isExtensionContext() || !chrome.tabs?.query) {
        if (active) {
          setTabStatus({
            loading: false,
            tabId: null,
            platform: detectPlatformFromUrl(window.location.href)?.id ?? null,
            tabTitle: 'Standalone Browser Preview',
            url: window.location.href,
            inExtension: false,
          });
        }
        return;
      }

      try {
        const response = (await chrome.runtime.sendMessage({
          type: 'GET_ACTIVE_TAB_CONTEXT',
        })) as ActiveTabContextResponse | undefined;

        if (!active) return;
        setTabStatus({
          loading: false,
          tabId: response?.tabId ?? null,
          platform: response?.platform ?? null,
          tabTitle: response?.title ?? null,
          url: response?.url ?? null,
          inExtension: true,
        });
      } catch {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          if (!active) return;
          const first = tabs[0];
          setTabStatus({
            loading: false,
            tabId: first?.id ?? null,
            platform: detectPlatformFromUrl(first?.url)?.id ?? null,
            tabTitle: first?.title ?? null,
            url: first?.url ?? null,
            inExtension: true,
          });
        });
      }
    }

    async function loadRecentItems() {
      try {
        const [notes, checkpoints, capsules] = await Promise.all([
          defaultNoteRepository.listNotes({
            sortBy: 'updatedAt',
            sortDirection: 'desc',
            pinnedFirst: true,
          }),
          defaultCheckpointRepository.listCheckpoints({
            sortBy: 'createdAt',
            sortDirection: 'desc',
            pinnedFirst: true,
          }),
          defaultCapsuleRepository.listCapsules({
            sortBy: 'updatedAt',
            sortDirection: 'desc',
            pinnedFirst: true,
          }),
        ]);
        if (active) {
          setRecentNotes(notes.slice(0, 4));
          setRecentCheckpoints(checkpoints.slice(0, 4));
          setRecentCapsules(capsules.slice(0, 4));
        }
      } catch {
        // Keep empty list safely
      }
    }

    void inspectActiveTab();
    void loadRecentItems();

    const unsubscribe = subscribeDataChanges((evt) => {
      if (
        evt.collection === STORE_NAMES.NOTES ||
        evt.collection === STORE_NAMES.CHECKPOINTS ||
        evt.collection === STORE_NAMES.CAPSULES
      ) {
        void loadRecentItems();
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const handleQuickSaveCheckpoint = async () => {
    setPopupNotice(null);
    setPageDiagnostics(null);
    setCopiedDiagnostics(false);

    if (!tabStatus.inExtension || tabStatus.tabId === null) {
      await openDashboardRoute('/checkpoints');
      return;
    }

    if (!tabStatus.platform) {
      setPopupNotice({
        tone: 'info',
        text: 'Open a supported AI tab (ChatGPT, Gemini, Claude, or Perplexity) to bookmark a message, or view saved checkpoints in the Dashboard.',
      });
      return;
    }

    setPickerLoading(true);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'READ_TAB_CONVERSATION',
        tabId: tabStatus.tabId,
      })) as PageMessagesResponse | undefined;

      if (!res?.ok || !res.messages) {
        setPopupNotice({
          tone: 'error',
          text:
            res?.error ??
            'Could not read messages from this tab. Reload the AI conversation page and try again.',
        });
        setPickerOpen(false);
        return;
      }

      if (res.messages.length === 0) {
        setPageDiagnostics(res.diagnostics ?? null);
        setPopupNotice({
          tone: 'info',
          text: 'No conversation messages were detected on this page yet.',
        });
        setPickerOpen(false);
        return;
      }

      const existing = await defaultCheckpointRepository.findForConversation(
        res.meta?.url ?? tabStatus.url ?? '',
        tabStatus.platform,
      );
      setSavedFingerprints(new Set(existing.map((c) => c.messageFingerprint)));
      setPageTitle(res.meta?.title ?? tabStatus.tabTitle ?? '');
      setPageMessages(res.messages.slice(-5).reverse());
      setPickerOpen(true);
    } catch {
      setPopupNotice({
        tone: 'error',
        text: 'Content script unavailable on this tab. Refresh the AI chat tab and try again.',
      });
    } finally {
      setPickerLoading(false);
    }
  };

  const handleSavePickedMessage = async (msg: SerializedPageMessage) => {
    if (!tabStatus.platform || !tabStatus.url) return;
    const response = (await chrome.runtime.sendMessage({
      type: 'SAVE_CHECKPOINT',
      payload: {
        content: msg.content,
        role: msg.role,
        platform: tabStatus.platform,
        conversationTitle: pageTitle || tabStatus.tabTitle || undefined,
        conversationUrl: tabStatus.url,
        messageIndex: msg.index,
        context: {
          before: msg.contextBefore,
          after: msg.contextAfter,
        },
      },
    })) as SaveCheckpointResponse | undefined;

    if (response?.ok && response.checkpoint) {
      setSavedFingerprints((prev) => new Set([...prev, response.checkpoint!.messageFingerprint]));
      setPopupNotice({
        tone: response.status === 'duplicate' ? 'info' : 'success',
        text:
          response.status === 'duplicate'
            ? 'This message is already bookmarked.'
            : 'Checkpoint saved locally.',
      });
      const updated = await defaultCheckpointRepository.listCheckpoints({
        sortBy: 'createdAt',
        sortDirection: 'desc',
        pinnedFirst: true,
      });
      setRecentCheckpoints(updated.slice(0, 4));
    } else {
      setPopupNotice({
        tone: 'error',
        text: response?.error ?? 'Failed to save checkpoint.',
      });
    }
  };

  const handlePopupJump = async (checkpoint: Checkpoint) => {
    if (!tabStatus.inExtension) {
      await openDashboardRoute(`/checkpoints?id=${encodeURIComponent(checkpoint.id)}`);
      return;
    }
    try {
      await chrome.runtime.sendMessage({
        type: 'JUMP_TO_CHECKPOINT',
        checkpointId: checkpoint.id,
      });
      window.close();
    } catch {
      await openDashboardRoute(`/checkpoints?id=${encodeURIComponent(checkpoint.id)}`);
    }
  };

  const handleStartPickMode = async () => {
    setPopupNotice(null);
    if (!tabStatus.inExtension || tabStatus.tabId === null || !tabStatus.platform) {
      setPopupNotice({
        tone: 'info',
        text: 'Open a supported AI chat tab (ChatGPT, Gemini, Claude, or Perplexity) to pick anywhere in chat.',
      });
      return;
    }

    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'START_PICK_MODE',
        tabId: tabStatus.tabId,
      })) as { ok?: boolean; error?: string } | undefined;

      if (!res?.ok) {
        setPopupNotice({
          tone: 'error',
          text: res?.error ?? 'Could not start Pick Mode. Refresh the AI tab and try again.',
        });
        return;
      }
      window.close();
    } catch {
      setPopupNotice({
        tone: 'error',
        text: 'Could not reach the active tab. Refresh the AI conversation page and try again.',
      });
    }
  };

  return (
    <div className="w-[380px] bg-surface text-ink-primary flex flex-col">
      {/* Header */}
      <header className="flex items-center justify-between border-b border-border px-4 py-3 bg-surface">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-7 w-7" />
          <div>
            <h1 className="text-sm font-semibold leading-tight text-ink-primary">AI Companion</h1>
            <p className="text-[11px] text-ink-muted">Universal AI Workspace</p>
          </div>
        </div>
        <Badge variant="neutral">Local-first</Badge>
      </header>

      {/* Active Platform Status */}
      <section className="border-b border-border-subtle bg-surface-subtle px-4 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink-secondary">
            <Globe className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            Active Platform
          </span>
          {tabStatus.loading ? (
            <Badge variant="neutral">Checking tab...</Badge>
          ) : tabStatus.platform ? (
            <PlatformBadge platform={tabStatus.platform} />
          ) : (
            <Badge variant="neutral">
              {tabStatus.inExtension ? 'Unsupported site' : 'Preview mode'}
            </Badge>
          )}
        </div>
        {tabStatus.tabTitle ? (
          <p className="mt-1 truncate text-[11px] text-ink-muted" title={tabStatus.tabTitle}>
            {tabStatus.tabTitle}
          </p>
        ) : null}
      </section>

      {popupNotice ? (
        <div className="px-4 pt-3 space-y-2">
          <StatusBanner
            tone={popupNotice.tone}
            message={popupNotice.text}
            action={
              pageDiagnostics ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="primary"
                    size="xs"
                    onClick={() => void handleStartPickMode()}
                  >
                    Pick Anywhere
                  </Button>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={async () => {
                      const res = await copyTextToClipboard(pageDiagnostics);
                      if (res.ok) setCopiedDiagnostics(true);
                    }}
                  >
                    {copiedDiagnostics ? 'Copied' : 'Copy Diagnostics'}
                  </Button>
                </div>
              ) : undefined
            }
          />
        </div>
      ) : null}

      {/* Quick Actions */}
      <section className="p-3 space-y-1.5 border-b border-border-subtle">
        <p className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
          Quick Actions
        </p>
        <div className="grid grid-cols-1 gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            loading={pickerLoading}
            className="justify-between w-full h-9"
            icon={<Bookmark className="h-4 w-4 text-accent" />}
            onClick={() => void handleQuickSaveCheckpoint()}
          >
            <span className="flex-1 text-left">Quick Save Checkpoint</span>
            <span className="text-[11px] text-accent font-medium">
              {tabStatus.platform ? 'Capture' : 'Open'}
            </span>
          </Button>
          {tabStatus.platform ? (
            <Button
              variant="secondary"
              size="sm"
              className="justify-between w-full h-9"
              icon={<Crosshair className="h-4 w-4 text-accent" />}
              onClick={() => void handleStartPickMode()}
            >
              <span className="flex-1 text-left">Pick Anywhere in Chat</span>
              <span className="text-[11px] text-accent font-medium">Click block</span>
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            className="justify-between w-full h-9"
            icon={<FileText className="h-4 w-4 text-ink-secondary" />}
            onClick={() => openDashboardRoute('/notes?action=new')}
          >
            <span className="flex-1 text-left">Quick Create Note</span>
            <span className="text-[11px] text-accent font-medium">Ready</span>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="justify-between w-full h-9"
            icon={<Layers className="h-4 w-4 text-ink-secondary" />}
            onClick={() => openDashboardRoute('/capsules?action=create')}
          >
            <span className="flex-1 text-left">Create Conversation Capsule</span>
            <span className="text-[11px] text-accent font-medium">Ready</span>
          </Button>
        </div>

        {/* Inline Message Picker when capturing from active tab */}
        {pickerOpen ? (
          <div className="mt-2 rounded-lg border border-border bg-surface-subtle p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-ink-primary">
                Select message to bookmark
              </span>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="text-[11px] text-ink-muted hover:text-ink-primary"
              >
                Close
              </button>
            </div>
            <div className="max-h-44 overflow-y-auto space-y-1.5">
              {pageMessages.map((msg) => {
                const alreadySaved = savedFingerprints.has(msg.fingerprint);
                return (
                  <div
                    key={`${msg.index}-${msg.fingerprint}`}
                    className="rounded-md border border-border bg-surface p-2 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <Badge variant={msg.role === 'user' ? 'neutral' : 'accent'}>
                        {msg.role === 'user' ? 'User' : 'AI'} #{msg.index + 1}
                      </Badge>
                      <p className="mt-1 line-clamp-2 text-[11px] text-ink-secondary">
                        {msg.content}
                      </p>
                    </div>
                    <Button
                      variant={alreadySaved ? 'ghost' : 'primary'}
                      size="xs"
                      disabled={alreadySaved}
                      onClick={() => void handleSavePickedMessage(msg)}
                    >
                      {alreadySaved ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        'Save'
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      {/* Recent Sections Switcher */}
      <section className="px-4 pt-3 pb-4">
        <div className="flex items-center gap-1 rounded-lg bg-surface-muted p-1">
          {(
            [
              { id: 'checkpoints', label: 'Checkpoints' },
              { id: 'notes', label: 'Notes' },
              { id: 'capsules', label: 'Capsules' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setRecentTab(item.id)}
              className={`flex-1 rounded-md py-1 text-[11px] font-medium transition-colors ${
                recentTab === item.id
                  ? 'bg-surface text-ink-primary shadow-xs'
                  : 'text-ink-secondary hover:text-ink-primary'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {recentTab === 'checkpoints' && recentCheckpoints.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            {recentCheckpoints.map((cp) => (
              <div
                key={cp.id}
                className="rounded-lg border border-border bg-surface-subtle px-3 py-2 flex items-center justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() =>
                    openDashboardRoute(`/checkpoints?id=${encodeURIComponent(cp.id)}`)
                  }
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-ink-primary">{cp.title}</span>
                    {cp.pinned ? (
                      <Pin className="h-3 w-3 text-accent shrink-0 fill-current" />
                    ) : null}
                  </div>
                  <div className="mt-1 flex items-center gap-2">
                    <PlatformBadge platform={cp.platform} />
                    <span className="text-[10px] text-ink-muted">
                      {formatRelativeTime(cp.createdAt)}
                    </span>
                  </div>
                </button>
                <Button
                  variant="secondary"
                  size="xs"
                  title="Jump to message"
                  icon={<Navigation className="h-3 w-3" />}
                  onClick={() => void handlePopupJump(cp)}
                >
                  Jump
                </Button>
              </div>
            ))}
          </div>
        ) : recentTab === 'notes' && recentNotes.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            {recentNotes.map((note) => (
              <button
                key={note.id}
                type="button"
                onClick={() => openDashboardRoute(`/notes?id=${encodeURIComponent(note.id)}`)}
                className="w-full text-left rounded-lg border border-border bg-surface-subtle px-3 py-2 hover:border-border-strong hover:bg-surface transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-ink-primary">
                    {note.title}
                  </span>
                  {note.pinned ? (
                    <Pin className="h-3 w-3 text-accent shrink-0 fill-current" />
                  ) : null}
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <Badge variant="neutral">{note.category}</Badge>
                  <span className="text-[10px] text-ink-muted">
                    {formatRelativeTime(note.updatedAt)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : recentTab === 'capsules' && recentCapsules.length > 0 ? (
          <div className="mt-3 space-y-1.5">
            {recentCapsules.map((cap) => (
              <button
                key={cap.id}
                type="button"
                onClick={() => openDashboardRoute(`/capsules?id=${encodeURIComponent(cap.id)}`)}
                className="w-full text-left rounded-lg border border-border bg-surface-subtle px-3 py-2 hover:border-border-strong hover:bg-surface transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-ink-primary">
                    {cap.title}
                  </span>
                  <Badge variant="accent">v{cap.version}</Badge>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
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
        ) : (
          <div className="mt-3 rounded-lg border border-dashed border-border bg-surface-subtle px-3 py-5 text-center">
            <Clock className="mx-auto h-4 w-4 text-ink-muted" aria-hidden="true" />
            <p className="mt-1.5 text-xs font-medium text-ink-primary">
              {recentTab === 'checkpoints' && 'No recent checkpoints'}
              {recentTab === 'notes' && 'No recent notes'}
              {recentTab === 'capsules' && 'No recent capsules'}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              {recentTab === 'checkpoints' &&
                'Click the Checkpoint button on any supported AI chat or use Quick Save above.'}
              {recentTab === 'notes' && 'Click "Quick Create Note" above to start writing.'}
              {recentTab === 'capsules' &&
                'Click "Create Conversation Capsule" above to capture context.'}
            </p>
          </div>
        )}
      </section>

      {/* Footer CTA */}
      <footer className="border-t border-border bg-surface-subtle px-4 py-3">
        <Button
          variant="primary"
          size="md"
          className="w-full"
          icon={<ExternalLink className="h-3.5 w-3.5" />}
          onClick={() => openDashboardRoute('/')}
        >
          Open Dashboard
        </Button>
      </footer>
    </div>
  );
}
