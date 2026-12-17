import { useEffect, useRef, useState } from 'react';
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  List,
  ListOrdered,
  Pilcrow,
  Plus,
} from 'lucide-react';
import { Button } from '@/components/ui';
import {
  NoteImageRepository,
  defaultNoteImageRepository,
} from '@/core/storage/repositories/noteImageRepository';
import { generateId } from '@/core/utils/id';
import {
  editorElementToMarkdown,
  parseMarkdownToRichBlocks,
  serializeRichBlocksToMarkdown,
  textMarkdownToSafeEditorHtml,
  type RichNoteBlock,
} from '@/core/utils/richText';
import type { ImageLightboxState } from './ImageLightboxModal';
import { NoteImageFigure } from './NoteImageFigure';

interface RichTextBlockProps {
  blockId: string;
  markdown: string;
  syncKey: string;
  isFocused: boolean;
  onFocus: (el: HTMLElement) => void;
  onChangeMarkdown: (markdown: string) => void;
  onBlur: () => void;
  onPasteImages: (files: File[]) => void;
}

function RichTextBlock({
  blockId,
  markdown,
  syncKey,
  onFocus,
  onChangeMarkdown,
  onBlur,
  onPasteImages,
}: RichTextBlockProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const lastSyncRef = useRef<string>('');
  const [isEmpty, setIsEmpty] = useState(!markdown.trim());

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;

    const currentSig = `${syncKey}::${blockId}`;
    if (lastSyncRef.current !== currentSig) {
      lastSyncRef.current = currentSig;
      const safeHtml = textMarkdownToSafeEditorHtml(markdown);
      const parsed = new DOMParser().parseFromString(safeHtml, 'text/html');
      el.replaceChildren(...Array.from(parsed.body.childNodes));
      setIsEmpty(!markdown.trim());
    }
  }, [blockId, markdown, syncKey]);

  const emitChange = () => {
    const el = editorRef.current;
    if (!el) return;
    const md = editorElementToMarkdown(el);
    setIsEmpty(!md.trim());
    onChangeMarkdown(md);
  };

  return (
    <div className="relative rounded-lg border border-transparent focus-within:border-border-subtle focus-within:bg-surface-subtle/25 px-2 py-1.5 transition-colors">
      {isEmpty ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-2 top-2 text-xs text-ink-subtle"
        >
          Write paragraphs, headings, bold/italic text, or lists...
        </span>
      ) : null}
      <div
        ref={editorRef}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-multiline="true"
        aria-label="Rich note text block"
        onFocus={(e) => onFocus(e.currentTarget)}
        onInput={emitChange}
        onBlur={() => {
          emitChange();
          onBlur();
        }}
        onPaste={(e) => {
          const files = Array.from(e.clipboardData?.files ?? []).filter((f) =>
            f.type.startsWith('image/'),
          );
          if (files.length > 0) {
            e.preventDefault();
            onPasteImages(files);
          }
        }}
        className="markdown-preview min-h-[76px] text-xs leading-6 text-ink-primary focus:outline-none"
      />
    </div>
  );
}

export interface RichNoteEditorProps {
  noteId: string;
  externalVersionKey: string;
  content: string;
  imageRepository?: NoteImageRepository;
  onChangeContent: (nextMarkdown: string) => void;
  onBlurSave: () => void;
  onError: (msg: string) => void;
  onOpenLightbox: (state: ImageLightboxState) => void;
}

export function RichNoteEditor({
  noteId,
  externalVersionKey,
  content,
  imageRepository = defaultNoteImageRepository,
  onChangeContent,
  onBlurSave,
  onError,
  onOpenLightbox,
}: RichNoteEditorProps) {
  const [blocks, setBlocks] = useState<RichNoteBlock[]>(() => parseMarkdownToRichBlocks(content));
  const [syncKey, setSyncKey] = useState(`${noteId}:${externalVersionKey}`);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(blocks[0]?.id ?? null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const activeEditableRef = useRef<HTMLElement | null>(null);
  const lastEmittedRef = useRef<string>(content);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Re-parse only when switching note or when external content changes (not our own edits)
  useEffect(() => {
    const nextSig = `${noteId}:${externalVersionKey}`;
    if (content !== lastEmittedRef.current || !syncKey.startsWith(`${noteId}:`)) {
      const parsed = parseMarkdownToRichBlocks(content);
      lastEmittedRef.current = content;
      setBlocks(parsed);
      setFocusedBlockId(parsed[0]?.id ?? null);
      setSyncKey(nextSig);
    }
  }, [noteId, externalVersionKey, content, syncKey]);

  const commitBlocks = (nextBlocks: RichNoteBlock[], forceResync = false) => {
    const ensured =
      nextBlocks.length > 0
        ? nextBlocks
        : [{ id: generateId('blk'), type: 'text' as const, markdown: '' }];
    const serialized = serializeRichBlocksToMarkdown(ensured);
    lastEmittedRef.current = serialized;
    setBlocks(ensured);
    if (forceResync) {
      setSyncKey(`${noteId}:${Date.now()}`);
    }
    onChangeContent(serialized);
  };

  const applyFormatCommand = (command: 'bold' | 'italic' | 'insertUnorderedList' | 'insertOrderedList' | 'formatBlock', value?: string) => {
    const targetEl = activeEditableRef.current;
    if (targetEl && document.activeElement !== targetEl) {
      targetEl.focus();
    }
    if (typeof document.execCommand === 'function') {
      document.execCommand(command, false, value);
    }
    if (targetEl) {
      const md = editorElementToMarkdown(targetEl);
      const targetBlockId = focusedBlockId;
      const next = blocks.map((b) =>
        b.type === 'text' && b.id === targetBlockId ? { ...b, markdown: md } : b,
      );
      commitBlocks(next);
    }
  };

  const readImageDimensions = (blob: Blob): Promise<{ width?: number; height?: number }> =>
    new Promise((resolve) => {
      if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') {
        resolve({});
        return;
      }
      const url = URL.createObjectURL(blob);
      const img = new Image();
      let settled = false;
      const finish = (dims: { width?: number; height?: number }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
        resolve(dims);
      };
      const timer = setTimeout(() => finish({}), 150);
      img.onload = () => finish({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => finish({});
      img.src = url;
    });

  const handleUploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploadingImage(true);
    try {
      const appendedBlocks: RichNoteBlock[] = [];
      for (const file of files) {
        const dims = await readImageDimensions(file);
        const saved = await imageRepository.saveImageBlob({
          blob: file,
          fileName: file.name,
          noteId,
          width: dims.width,
          height: dims.height,
          sourcePlatform: 'upload',
        });
        appendedBlocks.push({
          id: generateId('blk'),
          type: 'image',
          imageId: saved.id,
          caption: '',
        });
      }

      const focusIdx = focusedBlockId
        ? blocks.findIndex((b) => b.id === focusedBlockId)
        : blocks.length - 1;
      const insertAt = focusIdx >= 0 ? focusIdx + 1 : blocks.length;

      const next = [
        ...blocks.slice(0, insertAt),
        ...appendedBlocks,
        ...blocks.slice(insertAt),
      ];
      // Ensure a trailing text block after the last image so user can keep typing
      if (next[next.length - 1]?.type === 'image') {
        next.push({ id: generateId('blk'), type: 'text', markdown: '' });
      }
      commitBlocks(next, true);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to attach image.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleMoveBlock = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= blocks.length || fromIdx === toIdx) return;
    const copy = [...blocks];
    const [moved] = copy.splice(fromIdx, 1);
    if (!moved) return;
    copy.splice(toIdx, 0, moved);
    commitBlocks(copy, true);
  };

  const handleInsertTextBlockAt = (insertAt: number) => {
    const newBlock: RichNoteBlock = { id: generateId('blk'), type: 'text', markdown: '' };
    const next = [...blocks.slice(0, insertAt), newBlock, ...blocks.slice(insertAt)];
    setFocusedBlockId(newBlock.id);
    commitBlocks(next, true);
  };

  return (
    <div className="flex flex-col">
      {/* Rich Text & Media Formatting Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface-subtle/60 px-4 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5 text-[11px]">
          <button
            type="button"
            title="Paragraph"
            aria-label="Paragraph"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('formatBlock', 'P')}
            className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <Pilcrow className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Text</span>
          </button>
          <button
            type="button"
            title="Heading 1"
            aria-label="Heading 1"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('formatBlock', 'H1')}
            className="inline-flex items-center rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <Heading1 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Heading 2"
            aria-label="Heading 2"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('formatBlock', 'H2')}
            className="inline-flex items-center rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <Heading2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Heading 3"
            aria-label="Heading 3"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('formatBlock', 'H3')}
            className="inline-flex items-center rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <Heading3 className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

          <button
            type="button"
            title="Bold"
            aria-label="Bold"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('bold')}
            className="inline-flex items-center rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Italic"
            aria-label="Italic"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('italic')}
            className="inline-flex items-center rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <Italic className="h-3.5 w-3.5" />
          </button>

          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />

          <button
            type="button"
            title="Bullet List"
            aria-label="Bullet List"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('insertUnorderedList')}
            className="inline-flex items-center rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Numbered List"
            aria-label="Numbered List"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyFormatCommand('insertOrderedList')}
            className="inline-flex items-center rounded px-2 py-1 font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink-primary"
          >
            <ListOrdered className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
            aria-label="Upload image attachment"
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void handleUploadFiles(files);
            }}
          />
          <Button
            variant="secondary"
            size="xs"
            loading={uploadingImage}
            icon={<ImagePlus className="h-3.5 w-3.5 text-accent" />}
            onClick={() => fileInputRef.current?.click()}
          >
            Attach Image
          </Button>
        </div>
      </div>

      {/* Rich Text & Inline Media Canvas */}
      <div
        className="min-h-[360px] space-y-3 p-4"
        onDragOver={(e) => {
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
          }
        }}
        onDrop={(e) => {
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            e.preventDefault();
            void handleUploadFiles(Array.from(e.dataTransfer.files));
          }
        }}
      >
        {blocks.map((block, index) => {
          if (block.type === 'text') {
            return (
              <RichTextBlock
                key={`${syncKey}:${block.id}`}
                blockId={block.id}
                markdown={block.markdown}
                syncKey={syncKey}
                isFocused={focusedBlockId === block.id}
                onFocus={(el) => {
                  activeEditableRef.current = el;
                  setFocusedBlockId(block.id);
                }}
                onChangeMarkdown={(md) => {
                  const next = blocks.map((b) =>
                    b.id === block.id && b.type === 'text' ? { ...b, markdown: md } : b,
                  );
                  commitBlocks(next);
                }}
                onBlur={onBlurSave}
                onPasteImages={(files) => void handleUploadFiles(files)}
              />
            );
          }

          return (
            <NoteImageFigure
              key={block.id}
              imageId={block.imageId}
              caption={block.caption}
              variant="editor"
              imageRepository={imageRepository}
              draggable
              onDragStart={() => setDragIndex(index)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null && dragIndex !== index) {
                  handleMoveBlock(dragIndex, index);
                }
                setDragIndex(null);
              }}
              canMoveUp={index > 0}
              canMoveDown={index < blocks.length - 1}
              onMoveUp={() => handleMoveBlock(index, index - 1)}
              onMoveDown={() => handleMoveBlock(index, index + 1)}
              onInsertTextBelow={() => handleInsertTextBlockAt(index + 1)}
              onCaptionChange={(nextCaption) => {
                const next = blocks.map((b) =>
                  b.id === block.id && b.type === 'image' ? { ...b, caption: nextCaption } : b,
                );
                commitBlocks(next);
              }}
              onRemove={() => {
                const remaining = blocks.filter((b) => b.id !== block.id);
                commitBlocks(remaining, true);
              }}
              onOpenLightbox={onOpenLightbox}
            />
          );
        })}

        <div className="pt-1 flex items-center justify-between border-t border-border-subtle/70">
          <button
            type="button"
            onClick={() => handleInsertTextBlockAt(blocks.length)}
            className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-surface-subtle hover:text-ink-primary"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            Add paragraph section
          </button>
          <span className="text-[11px] text-ink-muted">
            Supports PNG, JPG, JPEG, WEBP • Drag or click images to preview
          </span>
        </div>
      </div>
    </div>
  );
}
