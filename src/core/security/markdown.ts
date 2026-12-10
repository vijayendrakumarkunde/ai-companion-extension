import DOMPurify from 'dompurify';
import { Marked } from 'marked';

const safeMarked = new Marked({
  gfm: true,
  breaks: true,
});

const ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'del',
  's',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'a',
  'hr',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'input',
];

const ALLOWED_ATTR = ['href', 'title', 'class', 'type', 'checked', 'disabled', 'target', 'rel'];

let hookRegistered = false;

function ensurePurifyHooks(): void {
  if (hookRegistered) return;
  hookRegistered = true;

  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      const href = node.getAttribute('href') ?? '';
      const trimmed = href.trim().toLowerCase();
      const isAllowed =
        trimmed.startsWith('https://') ||
        trimmed.startsWith('http://') ||
        trimmed.startsWith('mailto:') ||
        trimmed.startsWith('#');

      if (!isAllowed) {
        node.removeAttribute('href');
      } else {
        node.setAttribute('target', '_blank');
        node.setAttribute('rel', 'noopener noreferrer');
      }
    }

    if (node.tagName === 'INPUT') {
      const inputType = node.getAttribute('type');
      if (inputType !== 'checkbox') {
        node.parentNode?.removeChild(node);
      } else {
        node.setAttribute('disabled', 'true');
      }
    }
  });
}

export function sanitizeMarkdownToHtml(markdown: string): string {
  if (!markdown || !markdown.trim()) return '';
  ensurePurifyHooks();
  const rawHtml = safeMarked.parse(markdown, { async: false });
  return DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'math', 'link', 'meta'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'autofocus'],
    ALLOW_DATA_ATTR: false,
  });
}
