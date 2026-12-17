import {
  COMPANION_UI_ATTR,
  collectDomStructureDiagnostics,
  extractCleanElementText,
  findTextRangeInElement,
  scrollElementIntoExactView,
} from '@/adapters/base';
import { getAdapterForUrl } from '@/adapters/registry';
import type {
  DetectedChatImage,
  ExtractedMessage,
  PlatformAdapter,
  SerializedPageMessage,
} from '@/adapters/types';
import { buildContextSnippet } from '@/core/services/fingerprint';
import type {
  ExecuteJumpResult,
  ExtensionMessage,
  InsertIntoTabResponse,
  NotesSummaryResponse,
  PageMessagesResponse,
  PageStatusResponse,
  PendingJumpResponse,
  SaveCheckpointResponse,
  SaveImageToNoteResponse,
  SettingsResponse,
  UrlCheckpointsResponse,
} from '@/types/messages';
import type { PendingJumpState } from '@/types/models';
import { captureImageElementToDataUrl } from './imageCapture';
import {
  clearInjectedCheckpointButtons,
  clearInjectedImageButtons,
  clearJumpSpotOverlay,
  flashExactRangeOverlay,
  hideSelectionCheckpointPill,
  isPickAnywhereActive,
  mountFloatingDock,
  reconcileCheckpointButtons,
  reconcileImageSaveButtons,
  removeFloatingDock,
  setCompanionOverlaysVisibility,
  showContentToast,
  showJumpFallbackCard,
  showSaveImageToNoteModal,
  showSelectionCheckpointPill,
  startPickAnywhereMode,
  stopPickAnywhereMode,
} from './shadowUi';

const JUMP_HYDRATION_TIMEOUT_MS = 10_000;
const JUMP_POLL_INTERVAL_MS = 300;
const JUMP_STABILIZE_DELAYS_MS = [240, 620, 1250];
const NAV_SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
]);

let activeStabilizeCleanup: (() => void) | null = null;

function stopActiveJumpStabilization(): void {
  if (activeStabilizeCleanup) {
    const fn = activeStabilizeCleanup;
    activeStabilizeCleanup = null;
    fn();
  }
  clearJumpSpotOverlay();
}

function serializeMessages(messages: ExtractedMessage[]): SerializedPageMessage[] {
  return messages.map((m) => ({
    index: m.index,
    role: m.role,
    content: m.content,
    fingerprint: m.fingerprint,
    contextBefore: m.contextBefore,
    contextAfter: m.contextAfter,
  }));
}

function inferRoleFromElement(el: Element | null): 'user' | 'assistant' {
  if (!el) return 'assistant';
  const roleCarrier = el.closest('[data-message-author-role]');
  const attrRole = roleCarrier?.getAttribute('data-message-author-role')?.toLowerCase();
  if (attrRole === 'user') return 'user';
  if (attrRole === 'assistant' || attrRole === 'model') return 'assistant';

  if (el.closest('user-query, [data-testid*="user-message"], [class*="user-message"]')) {
    return 'user';
  }
  return 'assistant';
}

interface ResolvedNodeContext {
  role: 'user' | 'assistant';
  messageIndex: number;
  contextBefore?: string;
  contextAfter?: string;
}

function resolveNodeContext(adapter: PlatformAdapter, node: Node | null): ResolvedNodeContext {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  const messages = adapter.getMessages();

  if (el) {
    for (const msg of messages) {
      if (msg.element === el || msg.element.contains(el) || el.contains(msg.element)) {
        return {
          role: msg.role,
          messageIndex: msg.index,
          contextBefore: msg.contextBefore,
          contextAfter: msg.contextAfter,
        };
      }
    }
  }

  return {
    role: inferRoleFromElement(el),
    messageIndex: Math.max(0, messages.length),
    contextBefore: buildContextSnippet(el?.previousElementSibling?.textContent ?? undefined, 80),
    contextAfter: buildContextSnippet(el?.nextElementSibling?.textContent ?? undefined, 80),
  };
}

function applyJumpHighlightAndScroll(
  adapter: PlatformAdapter,
  element: HTMLElement,
  jump: PendingJumpState,
  autoHighlight: boolean,
): () => void {
  const matchRange = findTextRangeInElement(element, jump.fullContent);
  const rangeRect = matchRange ? matchRange.getBoundingClientRect() : null;

  if (autoHighlight) {
    const stopHighlight = adapter.highlightMessage(element, {
      targetContent: jump.fullContent,
      behavior: 'auto',
    });
    const stopSpot = matchRange ? flashExactRangeOverlay(matchRange) : () => {};
    return () => {
      stopHighlight();
      stopSpot();
    };
  }

  scrollElementIntoExactView(element, {
    behavior: 'auto',
    targetRect:
      rangeRect && (rangeRect.height > 0 || rangeRect.width > 0) ? rangeRect : null,
  });
  return () => {};
}

function stabilizeJumpScroll(
  adapter: PlatformAdapter,
  jump: PendingJumpState,
  initialEl: HTMLElement,
  autoHighlight: boolean,
  initialCleanup: () => void,
): void {
  stopActiveJumpStabilization();

  let currentEl = initialEl;
  let currentCleanup = initialCleanup;
  let stopped = false;
  let userScrolled = false;
  const timers: Array<ReturnType<typeof setTimeout>> = [];

  const markUserMoved = () => {
    userScrolled = true;
    teardown();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (NAV_SCROLL_KEYS.has(event.key)) {
      markUserMoved();
    }
  };

  const teardown = () => {
    if (stopped) return;
    stopped = true;
    for (const id of timers) clearTimeout(id);
    window.removeEventListener('wheel', markUserMoved, true);
    window.removeEventListener('touchstart', markUserMoved, true);
    window.removeEventListener('keydown', onKeyDown, true);
    if (activeStabilizeCleanup === teardown) {
      activeStabilizeCleanup = null;
    }
  };

  window.addEventListener('wheel', markUserMoved, { capture: true, passive: true });
  window.addEventListener('touchstart', markUserMoved, { capture: true, passive: true });
  window.addEventListener('keydown', onKeyDown, true);

  for (const delay of JUMP_STABILIZE_DELAYS_MS) {
    timers.push(
      setTimeout(() => {
        if (stopped || userScrolled) return;
        if (typeof chrome !== 'undefined' && !chrome.runtime?.id) {
          teardown();
          return;
        }
        if (!adapter.isSameConversation(window.location.href, jump.conversationUrl)) {
          teardown();
          return;
        }

        const res = adapter.locateCheckpoint({
          checkpointId: jump.checkpointId,
          platform: jump.platform,
          conversationUrl: jump.conversationUrl,
          role: jump.role,
          messageIndex: jump.messageIndex,
          messageFingerprint: jump.messageFingerprint,
          content: jump.fullContent,
          context: jump.context,
        });
        if (!res.found) return;

        const liveEl = res.message.element;
        const liveRange = findTextRangeInElement(liveEl, jump.fullContent);
        const liveRangeRect = liveRange ? liveRange.getBoundingClientRect() : null;
        const targetRect =
          liveRangeRect && (liveRangeRect.height > 0 || liveRangeRect.width > 0)
            ? liveRangeRect
            : liveEl.getBoundingClientRect();

        const vh = window.innerHeight || 800;
        const hasVisibleSize = targetRect.height > 0 || targetRect.width > 0;
        const driftedOffScreen =
          hasVisibleSize &&
          (targetRect.top < 20 || targetRect.top > vh * 0.78 || targetRect.bottom < 32);

        if (liveEl !== currentEl) {
          currentCleanup();
          currentEl = liveEl;
          currentCleanup = applyJumpHighlightAndScroll(adapter, liveEl, jump, autoHighlight);
        } else if (driftedOffScreen) {
          scrollElementIntoExactView(liveEl, {
            behavior: 'auto',
            targetRect:
              liveRangeRect && (liveRangeRect.height > 0 || liveRangeRect.width > 0)
                ? liveRangeRect
                : null,
          });
        }
      }, delay),
    );
  }

  timers.push(setTimeout(teardown, 1450));
  activeStabilizeCleanup = teardown;
}

async function executeJumpWithRetry(
  adapter: PlatformAdapter,
  jump: PendingJumpState,
  autoHighlight: boolean,
): Promise<ExecuteJumpResult> {
  if (!adapter.isSameConversation(window.location.href, jump.conversationUrl)) {
    const message =
      'This tab is not displaying the original conversation URL. Showing saved checkpoint content instead.';
    showJumpFallbackCard(jump, message, () => {
      chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD', route: '/checkpoints' }).catch(() => {});
    });
    return {
      ok: false,
      located: false,
      reason: 'CONVERSATION_MISMATCH',
      message,
    };
  }

  const deadline = Date.now() + JUMP_HYDRATION_TIMEOUT_MS;
  let lastResult = adapter.locateCheckpoint({
    checkpointId: jump.checkpointId,
    platform: jump.platform,
    conversationUrl: jump.conversationUrl,
    role: jump.role,
    messageIndex: jump.messageIndex,
    messageFingerprint: jump.messageFingerprint,
    content: jump.fullContent,
    context: jump.context,
  });

  while (!lastResult.found && Date.now() < deadline) {
    // Abort early if SPA navigated elsewhere
    if (!adapter.isSameConversation(window.location.href, jump.conversationUrl)) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, JUMP_POLL_INTERVAL_MS));
    lastResult = adapter.locateCheckpoint({
      checkpointId: jump.checkpointId,
      platform: jump.platform,
      conversationUrl: jump.conversationUrl,
      role: jump.role,
      messageIndex: jump.messageIndex,
      messageFingerprint: jump.messageFingerprint,
      content: jump.fullContent,
      context: jump.context,
    });
  }

  if (lastResult.found) {
    const cleanup = applyJumpHighlightAndScroll(
      adapter,
      lastResult.message.element,
      jump,
      autoHighlight,
    );
    stabilizeJumpScroll(adapter, jump, lastResult.message.element, autoHighlight, cleanup);
    showContentToast('Checkpoint located in conversation.', 'success');
    return { ok: true, located: true };
  }

  const reasonMsg = lastResult.message;
  showJumpFallbackCard(jump, reasonMsg, () => {
    chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD', route: '/checkpoints' }).catch(() => {});
  });
  return {
    ok: false,
    located: false,
    reason: lastResult.reason,
    message: reasonMsg,
  };
}

function bootstrapContentScript(): void {
  const globalFlag = window as unknown as { __aiCompanionBooted?: boolean };
  if (globalFlag.__aiCompanionBooted) {
    return;
  }
  globalFlag.__aiCompanionBooted = true;

  let activeUrl = window.location.href;
  let savedFingerprints = new Set<string>();
  let controlsEnabled = true;
  let autoHighlightOnJump = true;

  const isContextAlive = (): boolean =>
    typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);

  let stopObserving = () => {};
  let urlWatcher: ReturnType<typeof setInterval> | null = null;
  let selectionTimer: ReturnType<typeof setTimeout> | null = null;
  let teardownSelectionListeners = () => {};
  let pendingJumpRunning = false;
  let handledJumpAt: number | null = null;

  const cleanupLifecycle = () => {
    if (urlWatcher) {
      clearInterval(urlWatcher);
      urlWatcher = null;
    }
    if (selectionTimer) {
      clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    stopObserving();
    teardownSelectionListeners();
    stopActiveJumpStabilization();
    stopPickAnywhereMode();
    hideSelectionCheckpointPill();
    clearInjectedImageButtons();
    removeFloatingDock();
  };

  const getCurrentAdapter = (): PlatformAdapter | null => getAdapterForUrl(window.location.href);

  const loadSettingsAndBookmarks = async () => {
    if (!isContextAlive()) {
      cleanupLifecycle();
      return;
    }
    const adapter = getCurrentAdapter();
    if (!adapter) return;

    try {
      const [settingsRes, cpRes] = await Promise.all([
        chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }) as Promise<SettingsResponse>,
        chrome.runtime.sendMessage({
          type: 'GET_CHECKPOINTS_FOR_URL',
          url: window.location.href,
          platform: adapter.platform,
        }) as Promise<UrlCheckpointsResponse>,
      ]);

      if (settingsRes?.ok && settingsRes.settings) {
        controlsEnabled = settingsRes.settings.enableFloatingPageControls;
        autoHighlightOnJump = settingsRes.settings.autoHighlightOnJump;
      }

      if (cpRes?.ok && Array.isArray(cpRes.fingerprints)) {
        savedFingerprints = new Set(cpRes.fingerprints);
      }
    } catch {
      // Extension context may be invalidated after an extension reload
    }
  };

  const saveCustomCheckpoint = async (params: {
    content: string;
    role: 'user' | 'assistant';
    messageIndex: number;
    contextBefore?: string;
    contextAfter?: string;
  }) => {
    const adapter = getCurrentAdapter();
    if (!adapter) return;

    const trimmed = params.content.trim();
    if (!trimmed) {
      showContentToast('Selected area has no text to bookmark.', 'error');
      return;
    }

    const meta = adapter.getConversationMeta();
    try {
      const response = (await chrome.runtime.sendMessage({
        type: 'SAVE_CHECKPOINT',
        payload: {
          content: trimmed,
          role: params.role,
          platform: adapter.platform,
          conversationTitle: meta.title,
          conversationUrl: meta.url,
          messageIndex: params.messageIndex,
          context: {
            before: params.contextBefore,
            after: params.contextAfter,
          },
        },
      })) as SaveCheckpointResponse | undefined;

      if (!response?.ok || !response.checkpoint) {
        showContentToast(response?.error ?? 'Failed to save checkpoint.', 'error');
        return;
      }

      savedFingerprints.add(response.checkpoint.messageFingerprint);
      hideSelectionCheckpointPill();
      syncPageControls();

      if (response.status === 'duplicate') {
        showContentToast('This checkpoint is already bookmarked.', 'info');
      } else {
        showContentToast('Checkpoint saved.', 'success');
      }
    } catch {
      showContentToast('Unable to save checkpoint. Try reloading the tab.', 'error');
    }
  };

  const handleSaveMessageClick = async (msg: ExtractedMessage) => {
    await saveCustomCheckpoint({
      content: msg.content,
      role: msg.role,
      messageIndex: msg.index,
      contextBefore: msg.contextBefore,
      contextAfter: msg.contextAfter,
    });
  };

  const renderDock = () => {
    const adapter = getCurrentAdapter();
    if (!isContextAlive() || !adapter || !controlsEnabled) {
      stopPickAnywhereMode();
      hideSelectionCheckpointPill();
      removeFloatingDock();
      return;
    }
    mountFloatingDock({
      pickActive: isPickAnywhereActive(),
      onTogglePick: () => {
        if (isPickAnywhereActive()) {
          stopPickAnywhereMode();
          renderDock();
        } else {
          activatePickMode();
        }
      },
      onOpenDashboard: () => {
        chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD', route: '/checkpoints' }).catch(() => {});
      },
    });
  };

  const activatePickMode = () => {
    const adapter = getCurrentAdapter();
    if (!adapter || !isContextAlive()) return;
    hideSelectionCheckpointPill();

    startPickAnywhereMode({
      onPick: async (element) => {
        renderDock();
        const text = extractCleanElementText(element);
        if (!text || text.length < 4) {
          showContentToast('Clicked block has too little text to checkpoint.', 'error');
          return;
        }
        const ctx = resolveNodeContext(adapter, element);
        await saveCustomCheckpoint({
          content: text,
          role: ctx.role,
          messageIndex: ctx.messageIndex,
          contextBefore: ctx.contextBefore,
          contextAfter: ctx.contextAfter,
        });
      },
      onCancel: () => {
        renderDock();
      },
    });
    renderDock();
  };

  const handleSaveImageToNotesClick = async (imgItem: DetectedChatImage) => {
    const adapter = getCurrentAdapter();
    if (!adapter || !isContextAlive()) return;

    const meta = adapter.getConversationMeta();
    const captureRes = await captureImageElementToDataUrl(imgItem.element, {
      setOverlayHidden: setCompanionOverlaysVisibility,
    });

    let notesList: Array<{ id: string; title: string; category: string }> = [];
    let categoryNames: string[] = [];
    try {
      const summary = (await chrome.runtime.sendMessage({
        type: 'LIST_NOTES_SUMMARY',
      })) as NotesSummaryResponse | undefined;
      if (summary?.ok) {
        notesList = summary.notes ?? [];
        categoryNames = summary.categories ?? [];
      }
    } catch {
      // Allow creating a new note or showing clear save error if background fails
    }

    showSaveImageToNoteModal({
      initialCapture: captureRes,
      imageAlt: imgItem.alt,
      imageSrc: imgItem.src,
      conversationTitle: meta.title,
      notes: notesList,
      categories: categoryNames,
      onSave: async (submission) => {
        try {
          const saveRes = (await chrome.runtime.sendMessage({
            type: 'SAVE_IMAGE_TO_NOTE',
            payload: {
              dataUrl: submission.dataUrl,
              fileName: submission.fileName,
              width: submission.width,
              height: submission.height,
              sourceUrl: submission.sourceUrl,
              sourcePlatform: adapter.platform,
              noteId: submission.noteId,
              newNoteTitle: submission.newNoteTitle,
              newNoteCategory: submission.newNoteCategory,
              caption: submission.caption,
            },
          })) as SaveImageToNoteResponse | undefined;

          if (!saveRes?.ok || !saveRes.note) {
            return {
              ok: false,
              error: saveRes?.error ?? 'Failed to persist image in IndexedDB.',
            };
          }
          return { ok: true, noteId: saveRes.note.id };
        } catch {
          return {
            ok: false,
            error: 'Extension connection interrupted. Reload the tab and try again.',
          };
        }
      },
      onOpenNote: (noteId) => {
        const route = noteId ? `/notes?id=${encodeURIComponent(noteId)}` : '/notes';
        chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD', route }).catch(() => {});
      },
    });
  };

  const syncPageControls = () => {
    if (!isContextAlive()) {
      cleanupLifecycle();
      return;
    }
    try {
      const adapter = getCurrentAdapter();
      if (!adapter || !controlsEnabled) {
        clearInjectedCheckpointButtons();
        clearInjectedImageButtons();
        renderDock();
        return;
      }

      const messages = adapter.getMessages();
      reconcileCheckpointButtons(messages, savedFingerprints, handleSaveMessageClick);

      const images = adapter.getGeneratedImages?.() ?? [];
      for (const imgItem of images) {
        if (!imgItem.element.complete) {
          imgItem.element.addEventListener('load', () => syncPageControls(), { once: true });
        }
      }
      reconcileImageSaveButtons(images, handleSaveImageToNotesClick);

      renderDock();
    } catch (error) {
      console.warn('[AI Companion] Failed to reconcile page controls:', error);
    }
  };

  const checkAndRunPendingJump = async () => {
    if (!isContextAlive() || pendingJumpRunning) return;
    const adapter = getCurrentAdapter();
    if (!adapter) return;

    try {
      const pendingRes = (await chrome.runtime.sendMessage({
        type: 'GET_PENDING_JUMP',
      })) as PendingJumpResponse | undefined;

      const jump = pendingRes?.ok ? pendingRes.jump : null;
      if (
        jump &&
        jump.platform === adapter.platform &&
        jump.requestedAt !== handledJumpAt &&
        adapter.isSameConversation(window.location.href, jump.conversationUrl)
      ) {
        handledJumpAt = jump.requestedAt;
        pendingJumpRunning = true;
        try {
          await chrome.runtime.sendMessage({ type: 'CLEAR_PENDING_JUMP' });
          await executeJumpWithRetry(adapter, jump, autoHighlightOnJump);
        } finally {
          pendingJumpRunning = false;
        }
      }
    } catch {
      pendingJumpRunning = false;
    }
  };

  const refreshAll = async () => {
    if (!isContextAlive()) {
      cleanupLifecycle();
      return;
    }
    await loadSettingsAndBookmarks();
    syncPageControls();
    await checkAndRunPendingJump();
  };

  // Initial load + check for any pending Jump-to-Message opened in a new tab
  void refreshAll();

  // Observe host SPA DOM changes and URL switches cleanly
  const initialAdapter = getCurrentAdapter();
  stopObserving = initialAdapter
    ? initialAdapter.observeConversation(() => {
        if (!isContextAlive()) {
          cleanupLifecycle();
          return;
        }
        if (window.location.href !== activeUrl) {
          activeUrl = window.location.href;
          void refreshAll();
        } else {
          syncPageControls();
        }
      })
    : () => {};

  const handlePopState = () => {
    if (!isContextAlive()) {
      cleanupLifecycle();
      return;
    }
    if (window.location.href !== activeUrl) {
      activeUrl = window.location.href;
      void refreshAll();
    }
  };
  window.addEventListener('popstate', handlePopState);

  urlWatcher = setInterval(() => {
    if (!isContextAlive()) {
      cleanupLifecycle();
      return;
    }
    if (window.location.href !== activeUrl) {
      activeUrl = window.location.href;
      void refreshAll();
    }
  }, 900);

  const scheduleSelectionCheck = () => {
    if (selectionTimer) clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      selectionTimer = null;
      if (!isContextAlive()) {
        cleanupLifecycle();
        return;
      }
      const adapter = getCurrentAdapter();
      if (!adapter || !controlsEnabled || isPickAnywhereActive()) {
        hideSelectionCheckpointPill();
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideSelectionCheckpointPill();
        return;
      }
      const trimmed = sel.toString().trim();
      if (trimmed.length < 8) {
        hideSelectionCheckpointPill();
        return;
      }
      const range = sel.getRangeAt(0);
      const anchorEl =
        range.commonAncestorContainer instanceof Element
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      if (
        !anchorEl ||
        anchorEl.closest(`[${COMPANION_UI_ATTR}]`) ||
        anchorEl.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]')
      ) {
        hideSelectionCheckpointPill();
        return;
      }
      const rect = range.getBoundingClientRect();
      showSelectionCheckpointPill(rect, async () => {
        const ctx = resolveNodeContext(adapter, range.commonAncestorContainer);
        await saveCustomCheckpoint({
          content: trimmed,
          role: ctx.role,
          messageIndex: ctx.messageIndex,
          contextBefore: ctx.contextBefore,
          contextAfter: ctx.contextAfter,
        });
        window.getSelection()?.removeAllRanges();
      });
    }, 20);
  };

  const handleSelectionChange = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.toString().trim().length < 8) {
      hideSelectionCheckpointPill();
    }
  };

  document.addEventListener('mouseup', scheduleSelectionCheck);
  document.addEventListener('keyup', scheduleSelectionCheck);
  document.addEventListener('selectionchange', handleSelectionChange);
  teardownSelectionListeners = () => {
    document.removeEventListener('mouseup', scheduleSelectionCheck);
    document.removeEventListener('keyup', scheduleSelectionCheck);
    document.removeEventListener('selectionchange', handleSelectionChange);
  };

  chrome.runtime.onMessage.addListener(
    (
      message: ExtensionMessage,
      _sender,
      sendResponse: (
        response:
          | PageStatusResponse
          | PageMessagesResponse
          | ExecuteJumpResult
          | InsertIntoTabResponse
          | { ok: boolean; error?: string },
      ) => void,
    ) => {
      const adapter = getCurrentAdapter();

      if (message?.type === 'GET_PAGE_STATUS') {
        sendResponse({
          ok: true,
          platform: adapter?.platform ?? null,
          url: window.location.href,
          title: document.title,
          ready: true,
          capabilities: adapter?.getCapabilities(),
        });
        return false;
      }

      if (message?.type === 'GET_PAGE_MESSAGES') {
        if (!adapter) {
          sendResponse({
            ok: false,
            error: 'Current website does not have an active platform adapter.',
          });
          return false;
        }
        const meta = adapter.getConversationMeta();
        const messages = adapter.getMessages();
        sendResponse({
          ok: true,
          meta,
          messages: serializeMessages(messages),
          capabilities: adapter.getCapabilities(),
          diagnostics:
            messages.length === 0
              ? collectDomStructureDiagnostics(adapter.platform)
              : undefined,
        });
        return false;
      }

      if (message?.type === 'CHECKPOINTS_UPDATED') {
        void refreshAll();
        sendResponse({ ok: true });
        return false;
      }

      if (message?.type === 'START_PICK_MODE') {
        if (!adapter) {
          sendResponse({
            ok: false,
            error: 'Current website does not have an active AI platform adapter.',
          });
          return false;
        }
        activatePickMode();
        sendResponse({ ok: true });
        return false;
      }

      if (message?.type === 'EXECUTE_CHECKPOINT_JUMP') {
        if (!adapter) {
          sendResponse({
            ok: false,
            located: false,
            reason: 'UNSUPPORTED_PLATFORM',
            message: 'No platform adapter matches the current page.',
          });
          return false;
        }
        handledJumpAt = message.jump.requestedAt;
        pendingJumpRunning = true;
        void executeJumpWithRetry(adapter, message.jump, autoHighlightOnJump)
          .finally(() => {
            pendingJumpRunning = false;
          })
          .then(sendResponse);
        return true;
      }

      if (message?.type === 'INSERT_INTO_COMPOSER') {
        if (!adapter) {
          sendResponse({
            ok: false,
            reason: 'UNSUPPORTED_PLATFORM',
            message: 'No platform adapter matches the current page.',
          });
          return false;
        }
        const result = adapter.insertIntoComposer(message.text);
        if (result.ok) {
          showContentToast('Inserted into composer — review and submit manually.', 'success');
        } else {
          showContentToast(result.message, 'error');
        }
        sendResponse(result);
        return false;
      }

      sendResponse({ ok: false, error: 'Unsupported content script action.' });
      return false;
    },
  );

  window.addEventListener('pagehide', () => {
    cleanupLifecycle();
    window.removeEventListener('popstate', handlePopState);
  });
}

bootstrapContentScript();
