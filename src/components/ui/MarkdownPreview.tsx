import { useMemo } from 'react';
import { sanitizeMarkdownToHtml } from '@/core/security/markdown';
import { cn } from '@/core/utils/cn';

export interface MarkdownPreviewProps {
  content: string;
  emptyFallback?: string;
  className?: string;
}

export function MarkdownPreview({
  content,
  emptyFallback = 'Nothing to preview yet.',
  className,
}: MarkdownPreviewProps) {
  const sanitizedHtml = useMemo(() => sanitizeMarkdownToHtml(content), [content]);

  if (!sanitizedHtml) {
    return <p className={cn('text-xs italic text-ink-muted', className)}>{emptyFallback}</p>;
  }

  return (
    <div
      className={cn('markdown-preview text-sm text-ink-primary', className)}
      dangerouslySetInnerHTML={{ __html: sanitizedHtml }}
    />
  );
}
