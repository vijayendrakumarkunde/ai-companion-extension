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

const CLAUDE_COMPOSER_SELECTORS = [
  'div.ProseMirror[contenteditable="true"]',
  '[data-testid="chat-input"][contenteditable="true"]',
  'fieldset div[contenteditable="true"][role="textbox"]',
  'div[contenteditable="true"][aria-label*="Claude" i]',
  'fieldset textarea',
];

const CLAUDE_IGNORE_IN_TEXT = [
  '[data-testid="action-bar"]',
  '[data-testid="message-actions"]',
  '[data-testid*="copy"]',
  '[data-testid="retry-button"]',
];

export class ClaudeAdapter implements PlatformAdapter {
  readonly platform = 'claude' as const;
  readonly displayName = 'Claude';

  matchesUrl(url: string): boolean {
    return detectPlatformFromUrl(url)?.id === 'claude';
  }

  isSameConversation(currentUrl: string, targetUrl: string): boolean {
    return isSameConversationUrl(this.platform, currentUrl, targetUrl);
  }

  getConversationMeta(): ConversationMeta {
    const url = window.location.href;
    const conversationId = extractConversationId(url, this.platform);

    const headerTitleEl = document.querySelector<HTMLElement>(
      '[data-testid="chat-title-button"], nav a[aria-current="page"], header [data-testid="conversation-title"]',
    );
    const headerTitle = headerTitleEl?.textContent?.trim();

    const docTitle = document.title
      .replace(/\s*[-–|]\s*Claude\s*$/i, '')
      .replace(/^Claude\s*[-–|]\s*/i, '')
      .trim();

    const messages = this.getMessages();
    const firstUser = messages.find((m) => m.role === 'user');
    const firstPromptTitle = firstUser
      ? firstUser.content.split('\n')[0]?.trim().slice(0, 64)
      : undefined;

    let title = 'Claude Conversation';
    if (headerTitle && headerTitle.toLowerCase() !== 'claude') {
      title = headerTitle;
    } else if (docTitle && docTitle.toLowerCase() !== 'claude') {
      title = docTitle;
    } else if (firstPromptTitle) {
      title = firstPromptTitle;
    }

    const scroller = document.querySelector<HTMLElement>('main [class*="overflow-y-auto"]');
    const partialWarning =
      scroller && scroller.scrollTop > 120
        ? 'The Claude conversation view appears scrolled past the top; earlier messages may not be rendered in the DOM.'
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

    // Primary strategy: Claude user & response message selectors (deduplicating nested wrappers)
    const rawNodes = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="user-message"], [data-testid="assistant-message"], .font-claude-response, .font-claude-message',
      ),
    ).filter((el) => !el.closest(`[${COMPANION_UI_ATTR}]`));

    const topNodes = filterTopLevelElements(rawNodes);

    if (topNodes.length > 0) {
      for (const node of topNodes) {
        const role: MessageRole = node.matches('[data-testid="user-message"]')
          ? 'user'
          : 'assistant';
        const content = extractCleanElementText(node, CLAUDE_IGNORE_IN_TEXT);
        if (!content) continue;

        const turnContainer =
          node.closest<HTMLElement>('[data-test-render-count], [data-testid^="chat-message"]') ??
          node;

        collected.push({
          index: collected.length,
          role,
          content,
          element: turnContainer,
          actionAnchor: turnContainer,
        });
      }
      return attachContextAndFingerprints(collected);
    }

    // Secondary fallback: render-count blocks inside main
    const renderBlocks = filterTopLevelElements(
      Array.from(
        document.querySelectorAll<HTMLElement>('main [data-test-render-count]'),
      ).filter((el) => !el.closest(`[${COMPANION_UI_ATTR}]`)),
    );

    for (const block of renderBlocks) {
      const hasUserHint =
        Boolean(block.querySelector('[data-testid*="user"]')) ||
        block.getAttribute('data-author') === 'user';
      const hasAssistantHint =
        Boolean(block.querySelector('[data-is-streaming], .prose')) ||
        block.getAttribute('data-author') === 'assistant';
      if (!hasUserHint && !hasAssistantHint) continue;

      const role: MessageRole = hasUserHint ? 'user' : 'assistant';
      const content = extractCleanElementText(block, CLAUDE_IGNORE_IN_TEXT);
      if (!content) continue;

      collected.push({
        index: collected.length,
        role,
        content,
        element: block,
        actionAnchor: block,
      });
    }

    return attachContextAndFingerprints(collected);
  }

  getComposer(): HTMLElement | null {
    for (const selector of CLAUDE_COMPOSER_SELECTORS) {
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

export const claudeAdapter = new ClaudeAdapter();
