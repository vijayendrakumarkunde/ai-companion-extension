import { useMemo } from 'react';
import { sanitizeMarkdownToHtml } from '@/core/security/markdown';
import {
  defaultNoteImageRepository,
  type NoteImageRepository,
} from '@/core/storage/repositories/noteImageRepository';
import { cn } from '@/core/utils/cn';
import { extractReferencedImageIds, parseMarkdownToRichBlocks } from '@/core/utils/richText';
import type { ImageLightboxState } from '@/dashboard/components/ImageLightboxModal';
import { NoteImageFigure } from '@/dashboard/components/NoteImageFigure';

export interface MarkdownPreviewProps {
  content: string;
  emptyFallback?: string;
  className?: string;
  imageRepository?: NoteImageRepository;
  onOpenLightbox?: (state: ImageLightboxState) => void;
}

export function MarkdownPreview({
  content,
  emptyFallback = 'Nothing to preview yet.',
  className,
  imageRepository = defaultNoteImageRepository,
  onOpenLightbox,
}: MarkdownPreviewProps) {
  const hasImages = useMemo(() => extractReferencedImageIds(content).length > 0, [content]);
  const sanitizedHtml = useMemo(
    () => (hasImages ? '' : sanitizeMarkdownToHtml(content)),
    [content, hasImages],
  );
  const blocks = useMemo(
    () => (hasImages ? parseMarkdownToRichBlocks(content) : []),
    [content, hasImages],
  );

  if (!content.trim() || (!hasImages && !sanitizedHtml)) {
    return <p className={cn('text-xs italic text-ink-muted', className)}>{emptyFallback}</p>;
  }

  if (hasImages) {
    return (
      <div className={cn('space-y-3 text-sm text-ink-primary', className)}>
        {blocks.map((block) => {
          if (block.type === 'image') {
            return (
              <NoteImageFigure
                key={block.id}
                imageId={block.imageId}
                caption={block.caption}
                variant="preview"
                imageRepository={imageRepository}
                onOpenLightbox={onOpenLightbox}
              />
            );
          }
          const html = sanitizeMarkdownToHtml(block.markdown);
          if (!html) return null;
          return (
            <div
              key={block.id}
              className="markdown-preview"
              dangerouslySetInnerHTML={{ __html: html }}
            />
          );
        })}
      </div>
    );
  }

  return (
    <div
      className={cn('markdown-preview text-sm text-ink-primary', className)}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
}
