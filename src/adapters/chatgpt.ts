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
  DetectedChatImage,
  ExtractedMessage,
  HighlightMessageOptions,
  InsertComposerResult,
  LocateMessageResult,
  PlatformAdapter,
  PlatformCapabilities,
} from './types';

const CHATGPT_COMPOSER_SELECTORS = [
  '#prompt-textarea',
  'div[contenteditable="true"][id="prompt-textarea"]',
  'main div.ProseMirror[contenteditable="true"]',
  'form textarea[data-id]',
  'form div[contenteditable="true"][role="textbox"]',
  'form [contenteditable="true"]',
  'form textarea',
];

const CHATGPT_IGNORE_IN_TEXT = [
  '[data-testid*="copy"]',
  '[data-testid*="action"]',
  '[data-testid="conversation-turn-actions"]',
  '.agent-turn-actions',
];

function inferRoleFromTurn(turnEl: HTMLElement): MessageRole | null {
  const dataTurn = turnEl.getAttribute('data-turn');
  if (dataTurn === 'user') return 'user';
  if (dataTurn === 'assistant') return 'assistant';

  const explicitRoleNode = turnEl.querySelector<HTMLElement>('[data-message-author-role]');
  const attrRole =
    turnEl.getAttribute('data-message-author-role') ??
    explicitRoleNode?.getAttribute('data-message-author-role');
  if (attrRole === 'user') return 'user';
  if (attrRole === 'assistant') return 'assistant';

  const testId = turnEl.getAttribute('data-testid') ?? '';
  if (testId.includes('user')) return 'user';
  if (testId.includes('assistant')) return 'assistant';

  const heading =
    turnEl.querySelector('h4, h5, h6, .sr-only')?.textContent?.toLowerCase() ?? '';
  if (heading.includes('you said') || heading === 'you:') return 'user';
  if (heading.includes('chatgpt said') || heading === 'chatgpt:') return 'assistant';

  // Structural markers used by ChatGPT turns when explicit role attributes are absent
  if (
    turnEl.querySelector(
      '.markdown, .prose, [data-testid*="good-response"], [data-testid*="bad-response"], [aria-label*="Read aloud" i], [class*="agent-turn"]',
    )
  ) {
    return 'assistant';
  }
  if (
    turnEl.querySelector(
      '.whitespace-pre-wrap, [class*="user-message-bubble"], [data-multiline]',
    )
  ) {
    return 'user';
  }

  return null;
}

function findMessageContentNode(container: HTMLElement): HTMLElement {
  const candidates = [
    '.markdown',
    '[data-message-content]',
    '.whitespace-pre-wrap',
  ];
  for (const selector of candidates) {
    const found = container.querySelector<HTMLElement>(selector);
    if (found && !found.closest(`[${COMPANION_UI_ATTR}]`)) {
      return found;
    }
  }
  return container;
}

function isExcludedChatGptNode(el: HTMLElement): boolean {
  return Boolean(
    el.closest(`[${COMPANION_UI_ATTR}], form, nav, aside, [contenteditable="true"], [role="textbox"]`),
  );
}

export class ChatGPTAdapter implements PlatformAdapter {
  readonly platform = 'chatgpt' as const;
  readonly displayName = 'ChatGPT';

  matchesUrl(url: string): boolean {
    return detectPlatformFromUrl(url)?.id === 'chatgpt';
  }

  isSameConversation(currentUrl: string, targetUrl: string): boolean {
    return isSameConversationUrl(this.platform, currentUrl, targetUrl);
  }

  getConversationMeta(): ConversationMeta {
    const url = window.location.href;
    const conversationId = extractConversationId(url, this.platform);

    const activeSidebarLink = document.querySelector<HTMLElement>(
      'nav a[aria-current="page"], nav [data-active="true"], aside a[aria-current="page"]',
    );
    const sidebarTitle = activeSidebarLink?.textContent?.trim();

    const docTitle = document.title
      .replace(/\s*\|\s*ChatGPT\s*$/i, '')
      .replace(/^ChatGPT\s*[-–|]\s*/i, '')
      .trim();

    const messages = this.getMessages();
    const firstUser = messages.find((m) => m.role === 'user');
    const firstPromptTitle = firstUser
      ? firstUser.content.split('\n')[0]?.trim().slice(0, 64)
      : undefined;

    let title = 'ChatGPT Conversation';
    if (sidebarTitle && sidebarTitle.toLowerCase() !== 'new chat') {
      title = sidebarTitle;
    } else if (
      docTitle &&
      docTitle.toLowerCase() !== 'chatgpt' &&
      docTitle.toLowerCase() !== 'new chat'
    ) {
      title = docTitle;
    } else if (firstPromptTitle) {
      title = firstPromptTitle;
    }

    const scrollEl = document.querySelector<HTMLElement>('main [class*="overflow-y-auto"]');
    const partialWarning =
      scrollEl && scrollEl.scrollTop > 120
        ? 'The conversation view appears scrolled past the top; earlier messages might not be rendered in the DOM.'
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

    // Tier 1: nodes explicitly tagged with data-message-author-role
    const roleNodes = filterTopLevelElements(
      Array.from(document.querySelectorAll<HTMLElement>('[data-message-author-role]')).filter(
        (el) => !isExcludedChatGptNode(el),
      ),
    );

    if (roleNodes.length > 0) {
      for (const node of roleNodes) {
        const rawRole = node.getAttribute('data-message-author-role');
        if (rawRole !== 'user' && rawRole !== 'assistant') continue;

        const turnContainer =
          node.closest<HTMLElement>('article, [data-testid^="conversation-turn-"], [data-turn-id]') ??
          node;
        const contentNode = findMessageContentNode(node);
        const content =
          extractCleanElementText(contentNode, CHATGPT_IGNORE_IN_TEXT) ||
          extractCleanElementText(node, CHATGPT_IGNORE_IN_TEXT);
        if (!content) continue;

        collected.push({
          index: collected.length,
          role: rawRole,
          content,
          element: turnContainer,
          actionAnchor: turnContainer,
        });
      }
      if (collected.length > 0) {
        return attachContextAndFingerprints(collected);
      }
    }

    // Tier 2 & 3: conversation turn containers (data-turn, data-testid, data-turn-id, main article)
    const turnNodes = filterTopLevelElements(
      Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-turn="user"], [data-turn="assistant"], article[data-testid^="conversation-turn-"], [data-testid^="conversation-turn-"], [data-turn-id], main article',
        ),
      ).filter((el) => !isExcludedChatGptNode(el)),
    );

    for (const turn of turnNodes) {
      const role = inferRoleFromTurn(turn);
      if (!role) continue;
      const contentNode = findMessageContentNode(turn);
      const content =
        extractCleanElementText(contentNode, CHATGPT_IGNORE_IN_TEXT) ||
        extractCleanElementText(turn, CHATGPT_IGNORE_IN_TEXT);
      if (!content) continue;

      collected.push({
        index: collected.length,
        role,
        content,
        element: turn,
        actionAnchor: turn,
      });
    }

    if (collected.length > 0) {
      return attachContextAndFingerprints(collected);
    }

    // Tier 4: direct structural fallback inside main (assistant .markdown vs user bubbles)
    const mainEl = document.querySelector<HTMLElement>('main') ?? document.body;
    if (!mainEl) return [];

    const structuralNodes = filterTopLevelElements(
      Array.from(
        mainEl.querySelectorAll<HTMLElement>(
          '.markdown, [class*="markdown"], [data-message-id], [class*="user-message-bubble"], .whitespace-pre-wrap',
        ),
      ).filter((el) => !isExcludedChatGptNode(el)),
    );

    for (const node of structuralNodes) {
      const isAssistant =
        node.matches('.markdown, [class*="markdown"]') ||
        Boolean(node.closest('.markdown, [class*="markdown"]'));
      const role: MessageRole = isAssistant ? 'assistant' : 'user';
      const content = extractCleanElementText(node, CHATGPT_IGNORE_IN_TEXT);
      if (!content) continue;
      const anchor =
        node.closest<HTMLElement>('article, [data-testid^="conversation-turn-"], [data-message-id]') ??
        node;
      collected.push({
        index: collected.length,
        role,
        content,
        element: anchor,
        actionAnchor: anchor,
      });
    }

    return attachContextAndFingerprints(collected);
  }

  getComposer(): HTMLElement | null {
    for (const selector of CHATGPT_COMPOSER_SELECTORS) {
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

  getGeneratedImages(): DetectedChatImage[] {
    const scope = document.querySelector<HTMLElement>('main') ?? document.body;
    if (!scope) return [];

    const imgs = Array.from(scope.querySelectorAll<HTMLImageElement>('img'));
    const detected: DetectedChatImage[] = [];

    for (const img of imgs) {
      if (
        img.closest(
          `[${COMPANION_UI_ATTR}], nav, aside, header, footer, form, button, [role="button"], [contenteditable="true"]`,
        )
      ) {
        continue;
      }

      const src = (img.currentSrc || img.src || '').trim();
      if (!src) continue;

      const alt = (img.alt || '').trim();
      const lowerSig = `${alt} ${src}`.toLowerCase();
      if (
        /(^|\b)(avatar|profile|favicon|emoji|spinner)(\b|_|-)/i.test(lowerSig) ||
        lowerSig.includes('gravatar.com')
      ) {
        continue;
      }

      // Must sit inside a conversation turn or markdown/image block
      const inConversationBlock = Boolean(
        img.closest(
          '[data-message-author-role], article, [data-testid^="conversation-turn-"], .markdown, [class*="markdown"], [data-testid*="image"]',
        ),
      );
      if (!inConversationBlock) continue;

      const rect = img.getBoundingClientRect();
      if (img.naturalWidth > 0 && img.naturalWidth < 80 && img.naturalHeight < 80) {
        continue;
      }
      if (rect.width > 0 && rect.width < 64 && rect.height > 0 && rect.height < 64) {
        continue;
      }

      const anchor =
        img.closest<HTMLElement>('figure, [data-testid*="image"]') ?? img.parentElement;
      if (!anchor || anchor === document.body || anchor.tagName === 'IMG') {
        continue;
      }

      detected.push({
        src,
        alt,
        element: img,
        actionAnchor: anchor,
      });
    }

    return detected;
  }
}

export const chatGptAdapter = new ChatGPTAdapter();
