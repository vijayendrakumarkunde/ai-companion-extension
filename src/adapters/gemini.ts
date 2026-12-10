import { extractConversationId } from '@/core/services/fingerprint';
import type { MessageRole } from '@/types/models';
import { detectPlatformFromUrl } from '@/types/platform';
import {
  attachContextAndFingerprints,
  COMPANION_UI_ATTR,
  defaultHighlightMessage,
  defaultLocateCheckpoint,
  defaultObserveConversation,
  extractCleanElementText,
  filterTopLevelElements,
  isSameConversationUrl,
  setComposerTextSafely,
} from './base';
import type {
  CheckpointLocationTarget,
  ConversationMeta,
  ExtractedMessage,
  HighlightMessageOptions,
  InsertComposerResult,
  LocateMessageResult,
  PlatformAdapter,
  PlatformCapabilities,
} from './types';

const GEMINI_COMPOSER_SELECTORS = [
  'rich-textarea .ql-editor[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"][role="textbox"]',
  '[data-test-id="input-area"] [contenteditable="true"]',
  'rich-textarea [contenteditable="true"]',
  'textarea[aria-label*="prompt" i]',
  '[aria-label*="Ask Gemini" i][contenteditable="true"]',
];

const GEMINI_IGNORE_IN_TEXT = [
  'message-actions',
  '.response-footer',
  '[data-test-id*="action"]',
  '[data-test-id*="copy"]',
  'model-thoughts',
  '.thoughts-header',
];

function extractGeminiContent(container: HTMLElement, role: MessageRole): string {
  const candidates =
    role === 'user'
      ? ['.query-text', '[data-test-id="query-text"]', '.user-query-container']
      : ['message-content', '.model-response-text', '.markdown'];

  for (const selector of candidates) {
    const inner = container.querySelector<HTMLElement>(selector);
    if (inner && !inner.closest(`[${COMPANION_UI_ATTR}]`)) {
      const text = extractCleanElementText(inner, GEMINI_IGNORE_IN_TEXT);
      if (text) return text;
    }
  }
  return extractCleanElementText(container, GEMINI_IGNORE_IN_TEXT);
}

export class GeminiAdapter implements PlatformAdapter {
  readonly platform = 'gemini' as const;
  readonly displayName = 'Google Gemini';

  matchesUrl(url: string): boolean {
    return detectPlatformFromUrl(url)?.id === 'gemini';
  }

  isSameConversation(currentUrl: string, targetUrl: string): boolean {
    return isSameConversationUrl(this.platform, currentUrl, targetUrl);
  }

  getConversationMeta(): ConversationMeta {
    const url = window.location.href;
    const conversationId = extractConversationId(url, this.platform);

    const activeTitleEl = document.querySelector<HTMLElement>(
      '[data-test-id="conversation-title"], .conversation.selected .conversation-title, a.selected, [aria-current="page"]',
    );
    const activeTitle = activeTitleEl?.textContent?.trim();

    const docTitle = document.title
      .replace(/\s*[-–|]\s*(?:Google\s+)?Gemini\s*$/i, '')
      .replace(/^(?:Google\s+)?Gemini\s*[-–|]\s*/i, '')
      .trim();

    const messages = this.getMessages();
    const firstUser = messages.find((m) => m.role === 'user');
    const firstPromptTitle = firstUser
      ? firstUser.content.split('\n')[0]?.trim().slice(0, 64)
      : undefined;

    let title = 'Gemini Conversation';
    if (activeTitle && activeTitle.toLowerCase() !== 'gemini') {
      title = activeTitle;
    } else if (
      docTitle &&
      docTitle.toLowerCase() !== 'gemini' &&
      docTitle.toLowerCase() !== 'google gemini'
    ) {
      title = docTitle;
    } else if (firstPromptTitle) {
      title = firstPromptTitle;
    }

    const scroller = document.querySelector<HTMLElement>('infinite-scroller, chat-history');
    const partialWarning =
      scroller && scroller.scrollTop > 120
        ? 'The Gemini thread appears scrolled past the top; earlier messages may not be rendered in the DOM.'
        : null;

    return {
      platform: this.platform,
      title,
      url,
      conversationId,
      partialWarning,
    };
  }

  getMessages(): ExtractedMessage[] {
    const collected: Array<{
      index: number;
      role: MessageRole;
      content: string;
      element: HTMLElement;
      actionAnchor: HTMLElement;
    }> = [];

    // Primary strategy: Gemini Angular Web Components <user-query> and <model-response>
    const primaryNodes = filterTopLevelElements(
      Array.from(
        document.querySelectorAll<HTMLElement>('user-query, model-response'),
      ).filter((el) => !el.closest(`[${COMPANION_UI_ATTR}]`)),
    );

    if (primaryNodes.length > 0) {
      for (const node of primaryNodes) {
        const tag = node.tagName.toLowerCase();
        const role: MessageRole = tag === 'user-query' ? 'user' : 'assistant';
        const content = extractGeminiContent(node, role);
        if (!content) continue;

        collected.push({
          index: collected.length,
          role,
          content,
          element: node,
          actionAnchor: node,
        });
      }
      return attachContextAndFingerprints(collected);
    }

    // Secondary fallback: data-test-id or class-based containers
    const fallbackNodes = filterTopLevelElements(
      Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-test-id="user-query"], [data-test-id="model-response"], .user-query-container, .model-response-container',
        ),
      ).filter((el) => !el.closest(`[${COMPANION_UI_ATTR}]`)),
    );

    for (const node of fallbackNodes) {
      const isUser =
        node.getAttribute('data-test-id') === 'user-query' ||
        node.classList.contains('user-query-container');
      const role: MessageRole = isUser ? 'user' : 'assistant';
      const content = extractGeminiContent(node, role);
      if (!content) continue;

      collected.push({
        index: collected.length,
        role,
        content,
        element: node,
        actionAnchor: node,
      });
    }

    return attachContextAndFingerprints(collected);
  }

  getComposer(): HTMLElement | null {
    for (const selector of GEMINI_COMPOSER_SELECTORS) {
      const el = document.querySelector<HTMLElement>(selector);
      if (el && !el.closest(`[${COMPANION_UI_ATTR}]`)) {
        return el;
      }
    }
    return null;
  }

  insertIntoComposer(text: string): InsertComposerResult {
    return setComposerTextSafely(this.getComposer(), text);
  }

  locateCheckpoint(target: CheckpointLocationTarget): LocateMessageResult {
    return defaultLocateCheckpoint(
      this.platform,
      window.location.href,
      this.getMessages(),
      target,
    );
  }

  highlightMessage(element: HTMLElement, options?: HighlightMessageOptions): () => void {
    return defaultHighlightMessage(element, 3200, options);
  }

  getCapabilities(): PlatformCapabilities {
    const messages = this.getMessages();
    const composer = this.getComposer();
    const missingSelectors: string[] = [];
    if (messages.length === 0) missingSelectors.push('conversation-messages');
    if (!composer) missingSelectors.push('message-composer');

    return {
      platform: this.platform,
      canDetectMessages: messages.length > 0,
      canDetectComposer: Boolean(composer),
      messageCount: messages.length,
      missingSelectors,
    };
  }

  observeConversation(onChange: () => void): () => void {
    return defaultObserveConversation(onChange, 250);
  }
}

export const geminiAdapter = new GeminiAdapter();
