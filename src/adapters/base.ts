import {
  buildContextSnippet,
  computeMessageFingerprint,
  extractConversationId,
  locateBestMatchingMessage,
  normalizeConversationUrl,
  normalizeMessageText,
} from '@/core/services/fingerprint';
import type { AIPlatform } from '@/types/platform';
import type {
  CheckpointLocationTarget,
  ExtractedMessage,
  HighlightMessageOptions,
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

const REFINE_BLOCK_SELECTOR =
  'p, li, pre, blockquote, h1, h2, h3, h4, h5, h6, tr, td, code, div, section';
const FALLBACK_DOM_SELECTOR =
  'article, section, p, li, pre, blockquote, h1, h2, h3, h4, h5, h6, [data-message-id], [data-testid], div';

function stripCodeFencesForMatch(text: string): string {
  return text.replace(/```+/g, ' ');
}

function getDepthRelativeTo(ancestor: Element, node: Element): number {
  let depth = 0;
  let current: Element | null = node;
  while (current && current !== ancestor) {
    depth += 1;
    current = current.parentElement;
  }
  return depth;
}

function findContainingBlock(node: Node, root: HTMLElement): Element {
  let current: Element | null = node.parentElement;
  while (current && current !== root) {
    if (BLOCK_TAGS.has(current.tagName)) {
      return current;
    }
    current = current.parentElement;
  }
  return root;
}

/**
 * Resolves a tight DOM Range matching `rawTarget` inside `root` by walking visible text nodes
 * while collapsing whitespace and ignoring extension UI / button chrome.
 */
export function findTextRangeInElement(root: HTMLElement, rawTarget: string): Range | null {
  if (typeof document.createTreeWalker !== 'function') return null;

  const cleaned = normalizeMessageText(stripCodeFencesForMatch(rawTarget)).toLowerCase();
  if (cleaned.length < 4) return null;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const chars: string[] = [];
  const positions: Array<{ node: Text; offset: number }> = [];
  let prevBlock: Element | null = null;
  const maxNormChars = 45_000;

  let current = walker.nextNode();
  while (current && chars.length < maxNormChars) {
    const textNode = current as Text;
    const parent = textNode.parentElement;
    if (
      parent &&
      !parent.closest(
        `[${COMPANION_UI_ATTR}], button, svg, .sr-only, [aria-hidden="true"]`,
      )
    ) {
      const block = findContainingBlock(textNode, root);
      const data = textNode.data;
      if (
        prevBlock &&
        block !== prevBlock &&
        chars.length > 0 &&
        chars[chars.length - 1] !== ' ' &&
        data.trim().length > 0
      ) {
        chars.push(' ');
        positions.push({ node: textNode, offset: 0 });
      }
      prevBlock = block;

      for (let i = 0; i < data.length && chars.length < maxNormChars; i += 1) {
        const ch = data[i]!;
        if (/[\u200B-\u200D\uFEFF]/.test(ch)) continue;
        if (/\s/.test(ch)) {
          if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
            chars.push(' ');
            positions.push({ node: textNode, offset: i });
          }
        } else {
          chars.push(ch.toLowerCase());
          positions.push({ node: textNode, offset: i });
        }
      }
    }
    current = walker.nextNode();
  }

  if (chars.length === 0) return null;
  const haystack = chars.join('');

  let matchLen = cleaned.length;
  let matchIdx = haystack.indexOf(cleaned);
  if (matchIdx === -1 && cleaned.length > 100) {
    const prefix = cleaned.slice(0, 96).trim();
    if (prefix.length >= 24) {
      matchIdx = haystack.indexOf(prefix);
      matchLen = prefix.length;
    }
  }

  if (matchIdx === -1) return null;
  const startPos = positions[matchIdx];
  const endPos = positions[Math.min(positions.length - 1, matchIdx + matchLen - 1)];
  if (!startPos || !endPos) return null;

  try {
    const range = document.createRange();
    range.setStart(startPos.node, startPos.offset);
    range.setEnd(endPos.node, Math.min(endPos.node.length, endPos.offset + 1));
    return range;
  } catch {
    return null;
  }
}

/**
 * Narrows a coarse conversation-turn wrapper down to the smallest nested block element
 * containing the saved checkpoint excerpt.
 */
export function refineLocatedElement(
  container: HTMLElement,
  targetContent: string,
): HTMLElement {
  const normTarget = normalizeMessageText(stripCodeFencesForMatch(targetContent));
  if (normTarget.length < 4) return container;

  const normContainer = normalizeMessageText(
    stripCodeFencesForMatch(extractCleanElementText(container)),
  );
  if (normContainer && normTarget.length >= normContainer.length * 0.85) {
    return container;
  }

  const targetLower = normTarget.toLowerCase();
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(REFINE_BLOCK_SELECTOR),
  ).filter((el) => !el.closest(`[${COMPANION_UI_ATTR}]`));

  let best: { el: HTMLElement; excess: number; depth: number } | null = null;
  for (const el of candidates) {
    const normEl = normalizeMessageText(stripCodeFencesForMatch(extractCleanElementText(el)));
    if (normEl.length < normTarget.length) continue;
    if (!normEl.toLowerCase().includes(targetLower)) continue;

    const excess = normEl.length - normTarget.length;
    const depth = getDepthRelativeTo(container, el);
    if (
      !best ||
      excess < best.excess ||
      (excess === best.excess && depth > best.depth)
    ) {
      best = { el, excess, depth };
    }
  }

  return best?.el ?? container;
}

function scoreElementNeighbors(
  el: HTMLElement,
  target: CheckpointLocationTarget,
): number {
  let score = 0;
  const before = target.context?.before
    ? normalizeMessageText(target.context.before).replace(/…$/, '').toLowerCase()
    : '';
  const after = target.context?.after
    ? normalizeMessageText(target.context.after).replace(/…$/, '').toLowerCase()
    : '';

  if (before && el.previousElementSibling) {
    const prevNorm = normalizeMessageText(el.previousElementSibling.textContent ?? '').toLowerCase();
    if (prevNorm && (prevNorm.includes(before) || before.includes(prevNorm.slice(0, 40)))) {
      score += 50;
    }
  }
  if (after && el.nextElementSibling) {
    const nextNorm = normalizeMessageText(el.nextElementSibling.textContent ?? '').toLowerCase();
    if (nextNorm && (nextNorm.includes(after) || after.includes(nextNorm.slice(0, 40)))) {
      score += 50;
    }
  }
  return score;
}

/**
 * Fallback locator for block-picked or highlighted checkpoints residing outside
 * standard message-turn selectors. Refuses to guess if multiple disjoint blocks match.
 */
export function locateDomElementFallback(
  target: CheckpointLocationTarget,
): ExtractedMessage | null {
  const root = document.querySelector<HTMLElement>('main') ?? document.body;
  if (!root) return null;

  const normTarget = normalizeMessageText(stripCodeFencesForMatch(target.content));
  if (normTarget.length < 6) return null;
  const targetLower = normTarget.toLowerCase();

  const pool = Array.from(root.querySelectorAll<HTMLElement>(FALLBACK_DOM_SELECTOR)).filter(
    (el) =>
      !el.closest(
        `[${COMPANION_UI_ATTR}], nav, aside, header, footer, form, input, textarea, select, [contenteditable="true"], [role="textbox"]`,
      ),
  );

  const exactMatches: HTMLElement[] = [];
  const containmentMatches: HTMLElement[] = [];

  for (const el of pool) {
    const normEl = normalizeMessageText(
      stripCodeFencesForMatch(extractCleanElementText(el)),
    );
    if (!normEl || normEl.length > 24_000) continue;
    const elLower = normEl.toLowerCase();
    if (elLower === targetLower) {
      exactMatches.push(el);
    } else if (normTarget.length >= 16 && elLower.includes(targetLower)) {
      containmentMatches.push(el);
    }
  }

  const pickInnermost = (items: HTMLElement[]): HTMLElement[] =>
    items.filter((el) => !items.some((other) => other !== el && el.contains(other)));

  const winners =
    exactMatches.length > 0
      ? pickInnermost(exactMatches)
      : pickInnermost(containmentMatches);

  if (winners.length === 0) return null;

  let chosen: HTMLElement | null = winners[0]!;
  if (winners.length > 1) {
    const scored = winners
      .map((el) => ({ el, score: scoreElementNeighbors(el, target) }))
      .sort((a, b) => b.score - a.score);
    if (scored[0]!.score > 0 && scored[0]!.score > scored[1]!.score) {
      chosen = scored[0]!.el;
    } else {
      chosen = null;
    }
  }

  if (!chosen) return null;
  const content = extractCleanElementText(chosen);
  return {
    index: target.messageIndex,
    role: target.role,
    content,
    fingerprint: computeMessageFingerprint(target.role, content),
    element: chosen,
    actionAnchor: chosen,
    contextBefore: target.context?.before,
    contextAfter: target.context?.after,
  };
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
    if (match.reason !== 'AMBIGUOUS_MATCH') {
      const domFallback = locateDomElementFallback(target);
      if (domFallback) {
        return {
          found: true,
          message: domFallback,
          strategy: 'excerpt-containment',
          confidence: 0.9,
        };
      }
    }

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

  const refinedElement = refineLocatedElement(located.element, target.content);

  return {
    found: true,
    message: {
      ...located,
      element: refinedElement,
    },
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

export function findScrollableAncestor(element: HTMLElement): HTMLElement | null {
  let current: HTMLElement | null = element.parentElement;
  while (current && current !== document.body && current !== document.documentElement) {
    const style =
      typeof window.getComputedStyle === 'function' ? window.getComputedStyle(current) : null;
    const overflowY = style?.overflowY ?? '';
    if (
      (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
      current.scrollHeight > current.clientHeight + 8
    ) {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

export function scrollElementIntoExactView(
  element: HTMLElement,
  options?: { behavior?: ScrollBehavior; targetRect?: DOMRect | null },
): void {
  const behavior = options?.behavior ?? 'auto';
  const scroller = findScrollableAncestor(element);
  const scrollerRect = scroller?.getBoundingClientRect();
  const viewportHeight =
    scrollerRect && scrollerRect.height > 0 ? scrollerRect.height : window.innerHeight || 800;

  const hasRangeRect = Boolean(
    options?.targetRect && (options.targetRect.height > 0 || options.targetRect.width > 0),
  );
  const elRect = element.getBoundingClientRect();
  const initialRect = hasRangeRect ? options!.targetRect! : elRect;
  const isTall = initialRect.height > viewportHeight * 0.65;

  if (scroller && hasRangeRect) {
    const sRect = scrollerRect!;
    const targetY = initialRect.top + (isTall ? 0 : initialRect.height / 2);
    const anchorY = isTall ? sRect.top + 84 : sRect.top + sRect.height / 2;
    const delta = targetY - anchorY;
    const nextTop = Math.max(0, scroller.scrollTop + delta);
    if (typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top: nextTop, behavior });
    } else {
      scroller.scrollTop = nextTop;
    }
    return;
  }

  if (typeof element.scrollIntoView === 'function') {
    element.scrollIntoView({
      behavior,
      block: isTall ? 'start' : 'center',
      inline: 'nearest',
    });
  }

  // Compensate sticky headers (~84px) on tall start-aligned blocks or refine exact range on window
  if (hasRangeRect && !scroller) {
    const r = options!.targetRect!;
    const desiredCenter = isTall ? 84 + r.height / 2 : viewportHeight / 2;
    const delta = r.top + r.height / 2 - desiredCenter;
    if (typeof window.scrollBy === 'function' && Math.abs(delta) > 6) {
      window.scrollBy({ top: delta, behavior });
    }
  } else if (isTall && scroller) {
    const afterRect = element.getBoundingClientRect();
    const sRect = scroller.getBoundingClientRect();
    if (afterRect.top < sRect.top + 72) {
      const adjust = sRect.top + 84 - afterRect.top;
      const nextTop = Math.max(0, scroller.scrollTop - adjust);
      if (typeof scroller.scrollTo === 'function') {
        scroller.scrollTo({ top: nextTop, behavior: 'auto' });
      } else {
        scroller.scrollTop = nextTop;
      }
    }
  }
}

export function defaultHighlightMessage(
  element: HTMLElement,
  durationMs = 3200,
  options?: HighlightMessageOptions,
): () => void {
  const prevOutline = element.style.outline;
  const prevOutlineOffset = element.style.outlineOffset;
  const prevBg = element.style.backgroundColor;
  const prevRadius = element.style.borderRadius;
  const prevTransition = element.style.transition;

  const matchRange = options?.targetContent
    ? findTextRangeInElement(element, options.targetContent)
    : null;
  const rangeRect = matchRange ? matchRange.getBoundingClientRect() : null;

  scrollElementIntoExactView(element, {
    behavior: options?.behavior ?? 'auto',
    targetRect:
      rangeRect && (rangeRect.height > 0 || rangeRect.width > 0) ? rangeRect : null,
  });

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
