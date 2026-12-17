import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import { generateId } from '@/core/utils/id';

export const NOTE_IMAGE_SCHEME = 'aic-image://';

export type RichNoteBlock =
  | {
      id: string;
      type: 'text';
      markdown: string;
    }
  | {
      id: string;
      type: 'image';
      imageId: string;
      caption: string;
    };

const STANDALONE_IMAGE_LINE_RE = /^!\[([^\]]*)\]\(aic-image:\/\/([a-zA-Z0-9_-]+)\)$/;
const ANY_IMAGE_REF_RE = /!\[([^\]]*)\]\(aic-image:\/\/([a-zA-Z0-9_-]+)\)/g;

const richMarked = new Marked({
  gfm: true,
  breaks: false,
});

const RICH_BLOCK_ALLOWED_TAGS = [
  'h1',
  'h2',
  'h3',
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'del',
  's',
  'code',
  'blockquote',
  'ul',
  'ol',
  'li',
];

export function buildNoteImageMarkdown(imageId: string, caption = 'Attached image'): string {
  const safeCaption = caption.replace(/[\r\n[\]()]+/g, ' ').trim() || 'Attached image';
  return `![${safeCaption}](${NOTE_IMAGE_SCHEME}${imageId})`;
}

export function extractReferencedImageIds(markdown: string): string[] {
  if (!markdown) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  let match: RegExpExecArray | null = null;
  const regex = new RegExp(ANY_IMAGE_REF_RE.source, 'g');
  while ((match = regex.exec(markdown)) !== null) {
    const id = match[2];
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function stripImageTokensForSnippet(markdown: string): string {
  if (!markdown) return '';
  return markdown
    .replace(ANY_IMAGE_REF_RE, (_full, alt: string) =>
      alt?.trim() ? `[Image: ${alt.trim()}]` : '[Image]',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseMarkdownToRichBlocks(markdown: string): RichNoteBlock[] {
  const normalized = (markdown ?? '').replace(/\r\n?/g, '\n');
  if (!normalized.trim()) {
    return [{ id: generateId('blk'), type: 'text', markdown: '' }];
  }

  // Normalize inline image tokens onto their own lines before splitting into blocks
  const expanded = normalized.replace(
    /!\[([^\]]*)\]\(aic-image:\/\/([a-zA-Z0-9_-]+)\)/g,
    '\n![$1](aic-image://$2)\n',
  );

  const lines = expanded.split('\n');
  const blocks: RichNoteBlock[] = [];
  let textBuffer: string[] = [];

  const flushText = () => {
    const joined = textBuffer.join('\n').trim();
    textBuffer = [];
    if (joined) {
      blocks.push({ id: generateId('blk'), type: 'text', markdown: joined });
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const imgMatch = trimmed.match(STANDALONE_IMAGE_LINE_RE);
    if (imgMatch) {
      flushText();
      blocks.push({
        id: generateId('blk'),
        type: 'image',
        imageId: imgMatch[2]!,
        caption: (imgMatch[1] ?? '').trim(),
      });
    } else {
      textBuffer.push(line);
    }
  }

  flushText();

  if (blocks.length === 0) {
    blocks.push({ id: generateId('blk'), type: 'text', markdown: '' });
  }

  return blocks;
}

export function serializeRichBlocksToMarkdown(blocks: RichNoteBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (block.type === 'image') {
      parts.push(buildNoteImageMarkdown(block.imageId, block.caption));
    } else {
      const cleaned = block.markdown.trim();
      if (cleaned) {
        parts.push(cleaned);
      }
    }
  }
  return parts.join('\n\n').trim();
}

export function textMarkdownToSafeEditorHtml(markdown: string): string {
  if (!markdown || !markdown.trim()) {
    return '<p><br></p>';
  }
  const rawHtml = richMarked.parse(markdown, { async: false });
  const clean = DOMPurify.sanitize(rawHtml, {
    ALLOWED_TAGS: RICH_BLOCK_ALLOWED_TAGS,
    ALLOWED_ATTR: [],
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'svg', 'img', 'a'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick', 'onmouseover'],
    ALLOW_DATA_ATTR: false,
  });
  return clean.trim() || '<p><br></p>';
}

function serializeInlineNodes(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').replace(/\u00A0/g, ' ');
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return '';
  }

  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();

  if (tag === 'BR') return '\n';

  let inner = '';
  for (const child of Array.from(el.childNodes)) {
    inner += serializeInlineNodes(child);
  }

  if (tag === 'STRONG' || tag === 'B') {
    const trimmed = inner.trim();
    if (!trimmed) return inner;
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    return `${lead}**${trimmed}**${trail}`;
  }

  if (tag === 'EM' || tag === 'I') {
    const trimmed = inner.trim();
    if (!trimmed) return inner;
    const lead = inner.match(/^\s*/)?.[0] ?? '';
    const trail = inner.match(/\s*$/)?.[0] ?? '';
    return `${lead}*${trimmed}*${trail}`;
  }

  if (tag === 'DEL' || tag === 'S') {
    const trimmed = inner.trim();
    return trimmed ? `~~${trimmed}~~` : inner;
  }

  if (tag === 'CODE') {
    const trimmed = inner.trim();
    return trimmed ? `\`${trimmed}\`` : inner;
  }

  return inner;
}

function serializeBlockNodes(nodes: Node[]): string {
  const chunks: string[] = [];
  let inlineAcc = '';

  const flushInline = () => {
    const cleaned = inlineAcc.replace(/\n+$/g, '').trim();
    inlineAcc = '';
    if (cleaned) chunks.push(cleaned);
  };

  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      inlineAcc += serializeInlineNodes(node);
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;

    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (tag === 'H1' || tag === 'H2' || tag === 'H3') {
      flushInline();
      const level = tag === 'H1' ? '#' : tag === 'H2' ? '##' : '###';
      const content = serializeInlineNodes(el).replace(/\n+/g, ' ').trim();
      if (content) chunks.push(`${level} ${content}`);
      continue;
    }

    if (tag === 'UL') {
      flushInline();
      const lines: string[] = [];
      for (const child of Array.from(el.children)) {
        if (child.tagName.toUpperCase() === 'LI') {
          const itemText = serializeInlineNodes(child).replace(/\n+/g, ' ').trim();
          if (itemText) lines.push(`- ${itemText}`);
        }
      }
      if (lines.length > 0) chunks.push(lines.join('\n'));
      continue;
    }

    if (tag === 'OL') {
      flushInline();
      const lines: string[] = [];
      let num = 1;
      for (const child of Array.from(el.children)) {
        if (child.tagName.toUpperCase() === 'LI') {
          const itemText = serializeInlineNodes(child).replace(/\n+/g, ' ').trim();
          if (itemText) {
            lines.push(`${num}. ${itemText}`);
            num += 1;
          }
        }
      }
      if (lines.length > 0) chunks.push(lines.join('\n'));
      continue;
    }

    if (tag === 'BLOCKQUOTE') {
      flushInline();
      const quote = serializeInlineNodes(el)
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `> ${l}`)
        .join('\n');
      if (quote) chunks.push(quote);
      continue;
    }

    if (tag === 'P' || tag === 'DIV') {
      flushInline();
      const nestedBlocks = Array.from(el.children).some((c) =>
        ['P', 'DIV', 'H1', 'H2', 'H3', 'UL', 'OL', 'BLOCKQUOTE'].includes(
          c.tagName.toUpperCase(),
        ),
      );
      if (nestedBlocks) {
        const inner = serializeBlockNodes(Array.from(el.childNodes));
        if (inner) chunks.push(inner);
      } else {
        const content = serializeInlineNodes(el).replace(/\n+$/g, '').trim();
        if (content) chunks.push(content);
      }
      continue;
    }

    inlineAcc += serializeInlineNodes(el);
  }

  flushInline();
  return chunks.join('\n\n').trim();
}

export function editorElementToMarkdown(root: HTMLElement): string {
  return serializeBlockNodes(Array.from(root.childNodes));
}
