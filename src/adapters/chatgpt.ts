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
  isSameConversationUrl,
  setComposerTextSafely,
} from './base';
import type {
  CheckpointLocationTarget,
  ConversationMeta,
  ExtractedMessage,
  InsertComposerResult,
  LocateMessageResult,
  PlatformAdapter,
  PlatformCapabilities,
} from './types';

const CHATGPT_COMPOSER_SELECTORS = [
  '#prompt-textarea',
  'div[contenteditable="true"][id="prompt-textarea"]',
  'form textarea[data-id]',
  'form div[contenteditable="true"][role="textbox"]',
  'form textarea',
];

const CHATGPT_IGNORE_IN_TEXT = [
  '[data-testid*="copy"]',
  '[data-testid*="action"]',
  '[data-testid="conversation-turn-actions"]',
  '.agent-turn-actions',
];

function inferRoleFromTurn(turnEl: HTMLElement): MessageRole | null {
  const explicitRoleNode = turnEl.querySelector<HTMLElement>('[data-message-author-role]');
  const attrRole =
    turnEl.getAttribute('data-message-author-role') ??
    explicitRoleNode?.getAttribute('data-message-author-role');
  if (attrRole === 'user') return 'user';
  if (attrRole === 'assistant') return 'assistant';

  const testId = turnEl.getAttribute('data-testid') ?? '';
  if (testId.includes('user')) return 'user';
  if (testId.includes('assistant')) return 'assistant';

  const heading = turnEl.querySelector('h5, h6, .sr-only')?.textContent?.toLowerCase() ?? '';
  if (heading.includes('you said')) return 'user';
  if (heading.includes('chatgpt said')) return 'assistant';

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

    // Primary strategy: nodes explicitly tagged with data-message-author-role
    const roleNodes = Array.from(
      document.querySelectorAll<HTMLElement>('[data-message-author-role]'),
    ).filter((el) => !el.closest(`[${COMPANION_UI_ATTR}]`));

    if (roleNodes.length > 0) {
      for (const node of roleNodes) {
        const rawRole = node.getAttribute('data-message-author-role');
        if (rawRole !== 'user' && rawRole !== 'assistant') continue;

        const turnContainer =
          node.closest<HTMLElement>('article, [data-testid^="conversation-turn-"]') ?? node;
        const contentNode = findMessageContentNode(node);
        const content = extractCleanElementText(contentNode, CHATGPT_IGNORE_IN_TEXT);
        if (!content) continue;

        collected.push({
          index: collected.length,
          role: rawRole,
          content,
          element: turnContainer,
          actionAnchor: turnContainer,
        });
      }
      return attachContextAndFingerprints(collected);
    }

    // Secondary resilient fallback: conversation turn articles
    const turnNodes = Array.from(
      document.querySelectorAll<HTMLElement>('article[data-testid^="conversation-turn-"]'),
    ).filter((el) => !el.closest(`[${COMPANION_UI_ATTR}]`));

    for (const turn of turnNodes) {
      const role = inferRoleFromTurn(turn);
      if (!role) continue;
      const contentNode = findMessageContentNode(turn);
      const content = extractCleanElementText(contentNode, CHATGPT_IGNORE_IN_TEXT);
      if (!content) continue;

      collected.push({
        index: collected.length,
        role,
        content,
        element: turn,
        actionAnchor: turn,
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

  highlightMessage(element: HTMLElement): () => void {
    return defaultHighlightMessage(element);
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

export const chatGptAdapter = new ChatGPTAdapter();
