import {
  buildContextSnippet,
  computeMessageFingerprint,
  extractConversationId,
  locateBestMatchingMessage,
  normalizeConversationUrl,
} from '@/core/services/fingerprint';
import type { AIPlatform } from '@/types/platform';
import type {
  CheckpointLocationTarget,
  ExtractedMessage,
  InsertComposerResult,
  LocateMessageResult,
} from './types';

export const COMPANION_UI_ATTR = 'data-ai-companion-ui';

const BLOCK_TAGS = new Set([
  'P',
  'DIV',
  'SECTION',
  'ARTICLE',
  'LI',
  'UL',
  'OL',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'TR',
]);

function serializeNodeText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? '';
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  if (el.hasAttribute(COMPANION_UI_ATTR)) {
    return '';
  }

  if (el.tagName === 'BR') {
    return '\n';
  }

  if (el.tagName === 'PRE') {
    const codeText = el.textContent ?? '';
    return `\n\`\`\`\n${codeText.trim()}\n\`\`\`\n`;
  }

  const parts: string[] = [];
  for (const child of Array.from(el.childNodes)) {
    parts.push(serializeNodeText(child));
  }
  const joined = parts.join('');

  if (BLOCK_TAGS.has(el.tagName)) {
    return `\n${joined}\n`;
  }
  return joined;
}

/**
 * Clones a message DOM element, strips extension UI and host button chrome,
 * and serializes readable text deterministically across Chrome and jsdom.
 */
export function extractCleanElementText(
  root: HTMLElement,
  extraIgnoreSelectors: string[] = [],
): string {
  const clone = root.cloneNode(true) as HTMLElement;
  const defaultIgnore = [
    `[${COMPANION_UI_ATTR}]`,
    'button',
    'svg',
    '.sr-only',
    '[aria-hidden="true"]',
    ...extraIgnoreSelectors,
  ];

  for (const selector of defaultIgnore) {
    try {
      const toRemove = clone.querySelectorAll(selector);
      for (const el of Array.from(toRemove)) {
        el.remove();
      }
    } catch {
      // Ignore invalid selector edge cases
    }
  }

  const raw = serializeNodeText(clone);
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function filterTopLevelElements(elements: HTMLElement[]): HTMLElement[] {
  const set = new Set(elements);
  return elements.filter((el) => {
    let parent = el.parentElement;
    while (parent) {
      if (set.has(parent)) return false;
      parent = parent.parentElement;
    }
    return true;
  });
}

/**
 * Privacy-safe DOM structure summary (tags, attribute names/testids, class prefixes ONLY;
 * never extracts user conversation text) to help diagnose selector shifts.
 */
export function collectDomStructureDiagnostics(platform: AIPlatform): string {
  const root = document.querySelector('main') ?? document.body;
  if (!root) return JSON.stringify({ platform, url: window.location.pathname, empty: true });

  const sampleNodes = Array.from(
    root.querySelectorAll<HTMLElement>(
      'article, section, user-query, model-response, [data-testid], [data-test-id], [data-turn], [data-message-author-role], [data-message-id], .markdown, .prose, .whitespace-pre-wrap',
    ),
  )
    .filter((el) => !el.closest(`[${COMPANION_UI_ATTR}], nav, aside`))
    .slice(0, 25)
    .map((el) => ({
      tag: el.tagName.toLowerCase(),
      testId: el.getAttribute('data-testid') ?? el.getAttribute('data-test-id') ?? undefined,
      roleAttr:
        el.getAttribute('data-message-author-role') ?? el.getAttribute('data-turn') ?? undefined,
      hasMessageId: el.hasAttribute('data-message-id') || undefined,
      classes:
        typeof el.className === 'string'
          ? el.className.trim().split(/\s+/).slice(0, 4).join(' ')
          : undefined,
    }));

  return JSON.stringify(
    {
      platform,
      path: window.location.pathname,
      rootTag: root.tagName.toLowerCase(),
      nodeCount: sampleNodes.length,
      nodes: sampleNodes,
    },
    null,
    2,
  );
}

export function attachContextAndFingerprints(
  items: Omit<ExtractedMessage, 'fingerprint' | 'contextBefore' | 'contextAfter'>[],
): ExtractedMessage[] {
  return items.map((item, idx) => {
    const prev = idx > 0 ? items[idx - 1] : undefined;
    const next = idx < items.length - 1 ? items[idx + 1] : undefined;
    return {
      ...item,
      index: idx,
      fingerprint: computeMessageFingerprint(item.role, item.content),
      contextBefore: buildContextSnippet(prev?.content),
      contextAfter: buildContextSnippet(next?.content),
    };
  });
}

export function isSameConversationUrl(
  platform: AIPlatform,
  currentUrl: string,
  targetUrl: string,
): boolean {
  const currentId = extractConversationId(currentUrl, platform);
  const targetId = extractConversationId(targetUrl, platform);
  if (targetId) {
    return currentId === targetId;
  }
  return normalizeConversationUrl(currentUrl) === normalizeConversationUrl(targetUrl);
}

export function defaultLocateCheckpoint(
  platform: AIPlatform,
  currentUrl: string,
  messages: ExtractedMessage[],
  target: CheckpointLocationTarget,
): LocateMessageResult {
  if (!isSameConversationUrl(platform, currentUrl, target.conversationUrl)) {
    return {
      found: false,
      reason: 'CONVERSATION_MISMATCH',
      message:
        'The current page does not match the original conversation URL. Showing saved checkpoint fallback instead.',
    };
  }

  const match = locateBestMatchingMessage(messages, {
    role: target.role,
    content: target.content,
    messageIndex: target.messageIndex,
    messageFingerprint: target.messageFingerprint,
    context: target.context,
  });

  if (!match.found) {
    return {
      found: false,
      reason: match.reason,
      message:
        match.reason === 'NO_MESSAGES'
          ? 'No conversation messages were detected on this page.'
          : match.reason === 'AMBIGUOUS_MATCH'
            ? 'Multiple identical messages matched without enough context to verify the exact one.'
            : 'The original message could not be reliably matched in this conversation. AI Companion avoided jumping to a different message.',
    };
  }

  const located = messages.find((m) => m.index === match.index);
  if (!located) {
    return {
      found: false,
      reason: 'MESSAGE_NOT_FOUND',
      message: 'Matched message element is no longer attached to the DOM.',
    };
  }

  return {
    found: true,
    message: located,
    strategy: match.strategy,
    confidence: match.confidence,
  };
}

export function setComposerTextSafely(
  element: HTMLElement | null,
  text: string,
): InsertComposerResult {
  if (!element) {
    return {
      ok: false,
      reason: 'COMPOSER_NOT_FOUND',
      message:
        'Could not locate the message composer on this page. Use Copy and paste manually instead.',
    };
  }

  const isDisabled =
    (element as HTMLTextAreaElement).disabled === true ||
    element.getAttribute('aria-disabled') === 'true';
  if (isDisabled) {
    return {
      ok: false,
      reason: 'COMPOSER_DISABLED',
      message: 'The message composer is currently disabled or busy.',
    };
  }

  element.focus();

  if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
    const prototype =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
    if (setter) {
      setter.call(element, text);
    } else {
      element.value = text;
    }

    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, method: 'textarea' };
  }

  // ContentEditable / ProseMirror / Lexical / Quill safe insertion (no form submission)
  if (text.trim().length > 0) {
    element.classList.remove('ql-blank', 'is-empty');
  }
  const doc = element.ownerDocument;
  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }

  const lines = text.split('\n');
  for (const line of lines) {
    const p = doc.createElement('p');
    if (line.length > 0) {
      p.textContent = line;
    } else {
      p.appendChild(doc.createElement('br'));
    }
    element.appendChild(p);
  }

  try {
    const inputEvt = new InputEvent('input', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertText',
      data: text,
    });
    element.dispatchEvent(inputEvt);
  } catch {
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }
  element.dispatchEvent(new Event('change', { bubbles: true }));

  return { ok: true, method: 'contenteditable' };
}

export function defaultHighlightMessage(element: HTMLElement, durationMs = 3200): () => void {
  const prevOutline = element.style.outline;
  const prevOutlineOffset = element.style.outlineOffset;
  const prevBg = element.style.backgroundColor;
  const prevRadius = element.style.borderRadius;
  const prevTransition = element.style.transition;

  if (typeof element.scrollIntoView === 'function') {
    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  element.style.transition = 'outline 0.2s ease, background-color 0.35s ease';
  element.style.outline = '2px solid #2563eb';
  element.style.outlineOffset = '4px';
  element.style.borderRadius = element.style.borderRadius || '10px';
  element.style.backgroundColor = 'rgba(37, 99, 235, 0.08)';

  const timer = setTimeout(() => {
    element.style.outline = prevOutline;
    element.style.outlineOffset = prevOutlineOffset;
    element.style.backgroundColor = prevBg;
    element.style.borderRadius = prevRadius;
    element.style.transition = prevTransition;
  }, durationMs);

  return () => {
    clearTimeout(timer);
    element.style.outline = prevOutline;
    element.style.outlineOffset = prevOutlineOffset;
    element.style.backgroundColor = prevBg;
    element.style.borderRadius = prevRadius;
    element.style.transition = prevTransition;
  };
}

function isCompanionMutation(mutation: MutationRecord): boolean {
  const target = mutation.target as HTMLElement | null;
  if (target?.nodeType === Node.ELEMENT_NODE && target.closest?.(`[${COMPANION_UI_ATTR}]`)) {
    return true;
  }
  const allNodes = [...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)];
  if (
    allNodes.length > 0 &&
    allNodes.every(
      (n) =>
        n.nodeType === Node.ELEMENT_NODE && (n as HTMLElement).hasAttribute(COMPANION_UI_ATTR),
    )
  ) {
    return true;
  }
  return false;
}

export function defaultObserveConversation(
  onChange: () => void,
  debounceMs = 250,
): () => void {
  if (typeof MutationObserver === 'undefined' || !document.body) {
    return () => {};
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const observer = new MutationObserver((mutations) => {
    const hasRelevantChange = mutations.some((m) => !isCompanionMutation(m));
    if (!hasRelevantChange) return;

    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onChange();
    }, debounceMs);
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true,
  });

  return () => {
    if (timer) clearTimeout(timer);
    observer.disconnect();
  };
}
