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

const PERPLEXITY_COMPOSER_SELECTORS = [
  '#ask-input',
  '[data-testid="ask-input"]',
  'textarea[placeholder*="Ask anything" i]',
  'textarea[placeholder*="Ask follow-up" i]',
  '[aria-placeholder*="Ask" i][contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"]',
  'main textarea',
  'form textarea',
];

const PERPLEXITY_IGNORE_IN_TEXT = [
  '[data-testid="sources"]',
  '[data-testid="citation"]',
  '[data-testid="related-questions"]',
  '[data-testid*="action"]',
  'aside',
];

function isExcludedPerplexityContainer(el: HTMLElement): boolean {
  return Boolean(
    el.closest(
      `[${COMPANION_UI_ATTR}], aside, [data-testid="sources"], [data-testid="related-questions"]`,
    ),
  );
}

export class PerplexityAdapter implements PlatformAdapter {
  readonly platform = 'perplexity' as const;
  readonly displayName = 'Perplexity';

  matchesUrl(url: string): boolean {
    return detectPlatformFromUrl(url)?.id === 'perplexity';
  }

  isSameConversation(currentUrl: string, targetUrl: string): boolean {
    return isSameConversationUrl(this.platform, currentUrl, targetUrl);
  }

  getConversationMeta(): ConversationMeta {
    const url = window.location.href;
    const conversationId = extractConversationId(url, this.platform);

    const headingEl = document.querySelector<HTMLElement>(
      '[data-testid="thread-title"], main h1',
    );
    const headingTitle = headingEl?.textContent?.trim();

    const docTitle = document.title
      .replace(/\s*[-–|]\s*Perplexity\s*$/i, '')
      .replace(/^Perplexity\s*[-–|]\s*/i, '')
      .trim();

    const messages = this.getMessages();
    const firstUser = messages.find((m) => m.role === 'user');
    const firstPromptTitle = firstUser
      ? firstUser.content.split('\n')[0]?.trim().slice(0, 64)
      : undefined;

    let title = 'Perplexity Thread';
    if (headingTitle && headingTitle.toLowerCase() !== 'perplexity') {
      title = headingTitle;
    } else if (docTitle && docTitle.toLowerCase() !== 'perplexity') {
      title = docTitle;
    } else if (firstPromptTitle) {
      title = firstPromptTitle;
    }

    return {
      platform: this.platform,
      title,
      url,
      conversationId,
      partialWarning: null,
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

    const scopeRoot = document.querySelector<HTMLElement>('main') ?? document.body;
    if (!scopeRoot) return [];

    const candidateNodes = filterTopLevelElements(
      Array.from(
        scopeRoot.querySelectorAll<HTMLElement>(
          '[data-testid="user-query"], [data-testid="user-message"], [data-testid="answer"], [data-testid="assistant-message"], .prose',
        ),
      ).filter((el) => !isExcludedPerplexityContainer(el)),
    );

    if (candidateNodes.length > 0) {
      for (const node of candidateNodes) {
        const isUser =
          node.matches('[data-testid="user-query"], [data-testid="user-message"]');
        const role: MessageRole = isUser ? 'user' : 'assistant';
        const content = extractCleanElementText(node, PERPLEXITY_IGNORE_IN_TEXT);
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

    // Secondary fallback: explicit query headings + markdown response blocks inside main
    const fallbackNodes = filterTopLevelElements(
      Array.from(
        scopeRoot.querySelectorAll<HTMLElement>(
          'h1[class*="query"], [class*="query-text"], [class*="markdown-body"]',
        ),
      ).filter((el) => !isExcludedPerplexityContainer(el)),
    );

    for (const node of fallbackNodes) {
      const isUser =
        node.tagName === 'H1' || node.className.toString().toLowerCase().includes('query');
      const role: MessageRole = isUser ? 'user' : 'assistant';
      const content = extractCleanElementText(node, PERPLEXITY_IGNORE_IN_TEXT);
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
    for (const selector of PERPLEXITY_COMPOSER_SELECTORS) {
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

export const perplexityAdapter = new PerplexityAdapter();
