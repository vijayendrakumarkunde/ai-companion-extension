import { getAdapterByPlatform } from '@/adapters/registry';
import { extractConversationId, normalizeConversationUrl } from '@/core/services/fingerprint';
import { defaultSettingsRepository } from '@/core/storage/chromeStorage';
import { defaultCheckpointRepository } from '@/core/storage/repositories/checkpointRepository';
import { defaultNoteRepository } from '@/core/storage/repositories/noteRepository';
import { STORE_NAMES } from '@/core/storage/types';
import type {
  ActiveTabContextResponse,
  CaptureVisibleRegionResponse,
  ExecuteJumpResult,
  ExtensionMessage,
  GenericAckResponse,
  InsertIntoTabResponse,
  JumpToCheckpointResponse,
  ListSupportedTabsResponse,
  NotesSummaryResponse,
  PageMessagesResponse,
  PendingJumpResponse,
  SaveCheckpointResponse,
  SaveImageToNoteResponse,
  SettingsResponse,
  SupportedTabInfo,
  UrlCheckpointsResponse,
} from '@/types/messages';
import type { Checkpoint, PendingJumpState } from '@/types/models';
import { detectPlatformFromUrl } from '@/types/platform';

const PENDING_JUMP_TTL_MS = 60_000;

function openDashboardTab(route?: string): Promise<void> {
  const cleanRoute = route ? (route.startsWith('/') ? route : `/${route}`) : '/';
  const targetUrl = chrome.runtime.getURL(`dashboard.html#${cleanRoute}`);
  return new Promise((resolve) => {
    chrome.tabs.query({}, (tabs) => {
      const base = chrome.runtime.getURL('dashboard.html');
      const existing = tabs.find((t) => t.url && t.url.startsWith(base));
      if (existing && existing.id !== undefined) {
        chrome.tabs.update(existing.id, { active: true, url: targetUrl }, () => {
          if (existing.windowId !== undefined) {
            chrome.windows.update(existing.windowId, { focused: true }, () => resolve());
          } else {
            resolve();
          }
        });
      } else {
        chrome.tabs.create({ url: targetUrl }, () => resolve());
      }
    });
  });
}

function doesTabMatchCheckpoint(tabUrl: string | undefined, checkpoint: Checkpoint): boolean {
  if (!tabUrl) return false;
  const tabPlatform = detectPlatformFromUrl(tabUrl)?.id;
  if (tabPlatform !== checkpoint.platform) return false;

  const targetId = extractConversationId(checkpoint.conversationUrl, checkpoint.platform);
  const tabId = extractConversationId(tabUrl, checkpoint.platform);
  if (targetId) {
    return targetId === tabId;
  }

  return normalizeConversationUrl(tabUrl) === normalizeConversationUrl(checkpoint.conversationUrl);
}

function notifyPlatformTabsCheckpointsUpdated(): void {
  if (!chrome.tabs?.query) return;
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined && detectPlatformFromUrl(tab.url)) {
        chrome.tabs.sendMessage(tab.id, { type: 'CHECKPOINTS_UPDATED' }).catch(() => {});
      }
    }
  });
}

async function sendToTabWithAutoInject<T>(
  tabId: number,
  message: ExtensionMessage,
): Promise<T> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch {
    if (chrome.scripting?.executeScript) {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      await new Promise((resolve) => setTimeout(resolve, 140));
      return (await chrome.tabs.sendMessage(tabId, message)) as T;
    }
    throw new Error('Content script unavailable on tab.');
  }
}

async function handleJumpToCheckpoint(checkpointId: string): Promise<JumpToCheckpointResponse> {
  const checkpoint = await defaultCheckpointRepository.getCheckpointById(checkpointId);
  if (!checkpoint) {
    return {
      ok: false,
      error: 'Saved checkpoint could not be found in local storage.',
    };
  }

  const jump: PendingJumpState = {
    checkpointId: checkpoint.id,
    conversationUrl: checkpoint.conversationUrl,
    platform: checkpoint.platform,
    role: checkpoint.role,
    messageIndex: checkpoint.messageIndex,
    messageFingerprint: checkpoint.messageFingerprint,
    contentPreview: checkpoint.content.slice(0, 200),
    fullContent: checkpoint.content,
    context: checkpoint.context,
    requestedAt: Date.now(),
  };

  await defaultSettingsRepository.setPendingJump(jump);

  const tabs = await new Promise<chrome.tabs.Tab[]>((resolve) => {
    chrome.tabs.query({}, resolve);
  });

  const matchingTab = tabs.find((tab) => doesTabMatchCheckpoint(tab.url, checkpoint));

  if (matchingTab && matchingTab.id !== undefined) {
    await new Promise<void>((resolve) => {
      chrome.tabs.update(matchingTab.id!, { active: true }, () => {
        if (matchingTab.windowId !== undefined) {
          chrome.windows.update(matchingTab.windowId, { focused: true }, () => resolve());
        } else {
          resolve();
        }
      });
    });

    // Allow Chrome a brief frame to restore layout/visibility before scrolling
    await new Promise<void>((resolve) => setTimeout(resolve, 90));

    try {
      const execResult = await sendToTabWithAutoInject<ExecuteJumpResult | undefined>(
        matchingTab.id,
        {
          type: 'EXECUTE_CHECKPOINT_JUMP',
          jump,
        },
      );

      await defaultSettingsRepository.setPendingJump(null);

      if (execResult?.located) {
        return { ok: true, openedNewTab: false, located: true };
      }

      return {
        ok: false,
        openedNewTab: false,
        located: false,
        fallbackReason: execResult?.reason ?? 'MESSAGE_NOT_FOUND',
        message:
          execResult?.message ??
          'Could not verify the target message on the open conversation tab.',
      };
    } catch {
      // Content script might not be loaded yet if tab pre-dated extension install; reload to original URL
      await new Promise<void>((resolve) => {
        chrome.tabs.update(matchingTab.id!, { url: checkpoint.conversationUrl }, () => resolve());
      });
      return {
        ok: true,
        openedNewTab: false,
        located: false,
        message: 'Reloading conversation tab and locating checkpoint...',
      };
    }
  }

  await new Promise<void>((resolve) => {
    chrome.tabs.create({ url: checkpoint.conversationUrl, active: true }, () => resolve());
  });

  return {
    ok: true,
    openedNewTab: true,
    located: false,
    message: 'Opening original conversation tab and locating checkpoint...',
  };
}

chrome.runtime.onInstalled.addListener((details) => {
  console.info('[AI Companion] Extension installed/updated:', details.reason);
  if (!chrome.tabs?.query || !chrome.scripting?.executeScript) return;
  chrome.tabs.query({}, (tabs) => {
    for (const tab of tabs) {
      if (tab.id !== undefined && !tab.discarded && detectPlatformFromUrl(tab.url)) {
        chrome.scripting
          .executeScript({
            target: { tabId: tab.id },
            files: ['content.js'],
          })
          .catch(() => {});
      }
    }
  });
});

chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    sender,
    sendResponse: (
      response:
        | ActiveTabContextResponse
        | SaveCheckpointResponse
        | UrlCheckpointsResponse
        | SettingsResponse
        | JumpToCheckpointResponse
        | PendingJumpResponse
        | ListSupportedTabsResponse
        | PageMessagesResponse
        | InsertIntoTabResponse
        | NotesSummaryResponse
        | SaveImageToNoteResponse
        | CaptureVisibleRegionResponse
        | GenericAckResponse,
    ) => void,
  ) => {
    if (!message || typeof message.type !== 'string') {
      sendResponse({ ok: false, error: 'Invalid message payload.' });
      return false;
    }

    if (message.type === 'PING') {
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'GET_ACTIVE_TAB_CONTEXT') {
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const activeTab = tabs[0];
        const url = activeTab?.url ?? null;
        const platform = detectPlatformFromUrl(url ?? undefined)?.id ?? null;
        sendResponse({
          ok: true,
          tabId: activeTab?.id ?? null,
          url,
          title: activeTab?.title ?? null,
          platform,
        });
      });
      return true;
    }

    if (message.type === 'OPEN_DASHBOARD') {
      openDashboardTab(message.route)
        .then(() => sendResponse({ ok: true }))
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to open dashboard.',
          });
        });
      return true;
    }

    if (message.type === 'SAVE_CHECKPOINT') {
      defaultCheckpointRepository
        .createCheckpoint(message.payload)
        .then((result) => {
          notifyPlatformTabsCheckpointsUpdated();
          sendResponse({
            ok: true,
            checkpoint: result.checkpoint,
            status: result.status,
          });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to save checkpoint.',
          });
        });
      return true;
    }

    if (message.type === 'GET_CHECKPOINTS_FOR_URL') {
      defaultCheckpointRepository
        .findForConversation(message.url, message.platform)
        .then((checkpoints) => {
          sendResponse({
            ok: true,
            fingerprints: checkpoints.map((c) => c.messageFingerprint),
          });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to query checkpoints.',
          });
        });
      return true;
    }

    if (message.type === 'GET_SETTINGS') {
      defaultSettingsRepository
        .getSettings()
        .then((settings) => sendResponse({ ok: true, settings }))
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to read extension settings.',
          });
        });
      return true;
    }

    if (message.type === 'JUMP_TO_CHECKPOINT') {
      handleJumpToCheckpoint(message.checkpointId)
        .then(sendResponse)
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Jump to checkpoint failed.',
          });
        });
      return true;
    }

    if (message.type === 'GET_PENDING_JUMP') {
      defaultSettingsRepository
        .getPendingJump()
        .then(async (jump) => {
          if (!jump || Date.now() - jump.requestedAt > PENDING_JUMP_TTL_MS) {
            if (jump) await defaultSettingsRepository.setPendingJump(null);
            sendResponse({ ok: true, jump: null });
            return;
          }
          sendResponse({ ok: true, jump });
        })
        .catch(() => sendResponse({ ok: true, jump: null }));
      return true;
    }

    if (message.type === 'CLEAR_PENDING_JUMP') {
      defaultSettingsRepository
        .setPendingJump(null)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (message.type === 'DATA_CHANGED') {
      if (message.collection === STORE_NAMES.CHECKPOINTS || message.collection === 'settings') {
        notifyPlatformTabsCheckpointsUpdated();
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'LIST_SUPPORTED_TABS') {
      chrome.tabs.query({}, (tabs) => {
        const supported: SupportedTabInfo[] = [];
        for (const tab of tabs) {
          if (tab.id === undefined || !tab.url) continue;
          const info = detectPlatformFromUrl(tab.url);
          if (!info) continue;
          supported.push({
            tabId: tab.id,
            title: tab.title ?? info.name,
            url: tab.url,
            platform: info.id,
            active: Boolean(tab.active),
            adapterReady: Boolean(getAdapterByPlatform(info.id)),
          });
        }
        sendResponse({ ok: true, tabs: supported });
      });
      return true;
    }

    if (message.type === 'READ_TAB_CONVERSATION') {
      sendToTabWithAutoInject<PageMessagesResponse>(message.tabId, {
        type: 'GET_PAGE_MESSAGES',
      })
        .then((res) => sendResponse(res))
        .catch(() =>
          sendResponse({
            ok: false,
            error:
              'Unable to communicate with the selected tab. Reload the AI conversation tab and try again.',
          }),
        );
      return true;
    }

    if (message.type === 'START_PICK_MODE') {
      const targetPromise =
        message.tabId !== undefined
          ? Promise.resolve(message.tabId)
          : new Promise<number | null>((resolve) => {
              chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
                resolve(tabs[0]?.id ?? null);
              });
            });

      targetPromise
        .then(async (tabId) => {
          if (tabId === null) {
            sendResponse({ ok: false, error: 'No active tab found.' });
            return;
          }
          const res = await sendToTabWithAutoInject<GenericAckResponse>(tabId, {
            type: 'START_PICK_MODE',
          });
          sendResponse(res ?? { ok: true });
        })
        .catch(() =>
          sendResponse({
            ok: false,
            error: 'Unable to activate Pick Mode on this tab. Refresh the page and try again.',
          }),
        );
      return true;
    }

    if (message.type === 'INSERT_INTO_TAB') {
      sendToTabWithAutoInject<InsertIntoTabResponse | undefined>(message.tabId, {
        type: 'INSERT_INTO_COMPOSER',
        text: message.text,
      })
        .then(async (res) => {
          const typed = res as InsertIntoTabResponse | undefined;
          if (typed?.ok && message.focusTab) {
            await new Promise<void>((resolve) => {
              chrome.tabs.update(message.tabId, { active: true }, (tab) => {
                if (tab?.windowId !== undefined) {
                  chrome.windows.update(tab.windowId, { focused: true }, () => resolve());
                } else {
                  resolve();
                }
              });
            });
          }
          sendResponse(
            typed ?? {
              ok: false,
              error: 'No response from target tab composer.',
            },
          );
        })
        .catch(() =>
          sendResponse({
            ok: false,
            error:
              'Unable to insert into the selected tab. Reload the AI conversation tab or use Copy Capsule manually.',
          }),
        );
      return true;
    }

    if (message.type === 'LIST_NOTES_SUMMARY') {
      Promise.all([
        defaultNoteRepository.listNotes({ sortBy: 'updatedAt', sortDirection: 'desc' }),
        defaultNoteRepository.listCategories(),
      ])
        .then(([notes, categories]) => {
          sendResponse({
            ok: true,
            notes: notes.map((n) => ({
              id: n.id,
              title: n.title,
              category: n.category,
              updatedAt: n.updatedAt,
            })),
            categories: categories.map((c) => c.name),
          });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Unable to load saved notes.',
          });
        });
      return true;
    }

    if (message.type === 'SAVE_IMAGE_TO_NOTE') {
      const p = message.payload;
      defaultNoteRepository.imageRepository
        .saveImageFromDataUrl({
          dataUrl: p.dataUrl,
          fileName: p.fileName,
          width: p.width,
          height: p.height,
          sourceUrl: p.sourceUrl,
          sourcePlatform: p.sourcePlatform ?? 'chatgpt',
        })
        .then(async (savedImage) => {
          const updatedNote = await defaultNoteRepository.appendImageToNote({
            noteId: p.noteId,
            newNoteTitle: p.newNoteTitle,
            newNoteCategory: p.newNoteCategory,
            imageId: savedImage.id,
            caption: p.caption,
          });
          const { blob: _ignoredBlob, ...imageMeta } = savedImage;
          sendResponse({ ok: true, note: updatedNote, image: imageMeta });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : 'Failed to save image to notes.',
          });
        });
      return true;
    }

    if (message.type === 'CAPTURE_VISIBLE_IMAGE_REGION') {
      if (!chrome.tabs?.captureVisibleTab) {
        sendResponse({ ok: false, error: 'Screen capture API unavailable.' });
        return false;
      }
      const windowId = sender.tab?.windowId ?? chrome.windows?.WINDOW_ID_CURRENT;
      chrome.tabs.captureVisibleTab(windowId, { format: 'png' }, (dataUrl) => {
        const lastError = chrome.runtime?.lastError;
        if (lastError || !dataUrl) {
          sendResponse({
            ok: false,
            error: lastError?.message ?? 'Unable to capture tab screenshot.',
          });
          return;
        }
        sendResponse({ ok: true, dataUrl });
      });
      return true;
    }

    sendResponse({ ok: false, error: `Unsupported message type: ${message.type}` });
    return false;
  },
);
