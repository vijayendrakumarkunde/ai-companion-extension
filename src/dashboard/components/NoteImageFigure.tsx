import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  GripVertical,
  ImageOff,
  Maximize2,
  MessageSquarePlus,
  Trash2,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import {
  defaultNoteImageRepository,
  NoteImageRepository,
} from '@/core/storage/repositories/noteImageRepository';
import type { NoteImageRecord } from '@/types/models';
import type { ImageLightboxState } from './ImageLightboxModal';

export interface NoteImageFigureProps {
  imageId: string;
  caption: string;
  variant?: 'editor' | 'preview';
  imageRepository?: NoteImageRepository;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onInsertTextBelow?: () => void;
  onCaptionChange?: (nextCaption: string) => void;
  onRemove?: () => void;
  onOpenLightbox?: (state: ImageLightboxState) => void;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragOver?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDrop?: (e: React.DragEvent<HTMLDivElement>) => void;
}

function formatImageSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function NoteImageFigure({
  imageId,
  caption,
  variant = 'preview',
  imageRepository = defaultNoteImageRepository,
  canMoveUp = false,
  canMoveDown = false,
  onMoveUp,
  onMoveDown,
  onInsertTextBelow,
  onCaptionChange,
  onRemove,
  onOpenLightbox,
  draggable = false,
  onDragStart,
  onDragOver,
  onDrop,
}: NoteImageFigureProps) {
  const [record, setRecord] = useState<NoteImageRecord | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    setLoading(true);
    setMissing(false);
    setObjectUrl(null);
    setRecord(null);

    void imageRepository
      .getImageById(imageId)
      .then((found) => {
        if (!active) return;
        if (!found || !(found.blob instanceof Blob)) {
          setMissing(true);
          return;
        }
        setRecord(found);
        if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          createdUrl = URL.createObjectURL(found.blob);
          setObjectUrl(createdUrl);
        }
      })
      .catch(() => {
        if (active) setMissing(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [imageId, imageRepository]);

  const openFullScreen = () => {
    if (!objectUrl || !onOpenLightbox) return;
    onOpenLightbox({
      url: objectUrl,
      caption,
      record: record ?? undefined,
    });
  };

  if (variant === 'preview') {
    if (loading) {
      return (
        <div className="my-3 rounded-lg border border-border bg-surface-subtle p-4 text-xs text-ink-muted">
          Loading saved image from IndexedDB...
        </div>
      );
    }

    if (missing || !objectUrl) {
      return (
        <div className="my-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          <ImageOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Saved image ({imageId}) is unavailable in local IndexedDB storage.</span>
        </div>
      );
    }

    return (
      <figure className="my-3 overflow-hidden rounded-xl border border-border bg-surface shadow-xs">
        <div className="group relative bg-surface-subtle">
          <img
            src={objectUrl}
            alt={caption || record?.fileName || 'Note image'}
            onClick={openFullScreen}
            className={`max-h-[380px] w-full object-contain ${onOpenLightbox ? 'cursor-zoom-in' : ''}`}
          />
          {onOpenLightbox ? (
            <button
              type="button"
              onClick={openFullScreen}
              aria-label="Preview image in full screen"
              className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg border border-border bg-surface/95 px-2 py-1 text-[11px] font-medium text-ink-primary shadow-sm opacity-90 hover:bg-surface"
            >
              <Maximize2 className="h-3 w-3 text-accent" aria-hidden="true" />
              <span>Full screen</span>
            </button>
          ) : null}
        </div>
        {caption ? (
          <figcaption className="border-t border-border-subtle px-3 py-1.5 text-[11px] text-ink-secondary">
            {caption}
          </figcaption>
        ) : null}
      </figure>
    );
  }

  return (
    <div
      draggable={draggable}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      data-note-image-id={imageId}
      className="group rounded-xl border border-border bg-surface-subtle overflow-hidden transition-colors hover:border-border-strong"
    >
      {/* Image Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-surface px-3 py-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          {draggable ? (
            <GripVertical
              className="h-3.5 w-3.5 text-ink-muted cursor-grab shrink-0"
              aria-hidden="true"
            />
          ) : null}
          <span className="truncate text-[11px] font-medium text-ink-primary">
            {record?.fileName || 'Image Attachment'}
          </span>
          {record ? (
            <>
              <Badge variant="neutral">
                {record.mimeType.replace('image/', '').toUpperCase()}
              </Badge>
              <Badge variant="neutral">{formatImageSize(record.sizeBytes)}</Badge>
              {record.sourcePlatform && record.sourcePlatform !== 'upload' ? (
                <Badge variant="accent">
                  {record.sourcePlatform === 'capture'
                    ? 'Screen Capture'
                    : `From ${record.sourcePlatform.toUpperCase()}`}
                </Badge>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-1">
          {onMoveUp ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={!canMoveUp}
              aria-label="Move image up"
              title="Move image up"
              icon={<ArrowUp className="h-3 w-3" />}
              onClick={onMoveUp}
            />
          ) : null}
          {onMoveDown ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={!canMoveDown}
              aria-label="Move image down"
              title="Move image down"
              icon={<ArrowDown className="h-3 w-3" />}
              onClick={onMoveDown}
            />
          ) : null}
          {onInsertTextBelow ? (
            <Button
              variant="ghost"
              size="xs"
              aria-label="Insert text block below image"
              title="Add text below"
              icon={<MessageSquarePlus className="h-3 w-3" />}
              onClick={onInsertTextBelow}
            />
          ) : null}
          {onOpenLightbox && objectUrl ? (
            <Button
              variant="ghost"
              size="xs"
              aria-label="Preview image in full screen"
              title="Full screen"
              icon={<Maximize2 className="h-3 w-3" />}
              onClick={openFullScreen}
            />
          ) : null}
          {onRemove ? (
            <Button
              variant="ghost"
              size="xs"
              aria-label="Remove image"
              title="Remove image"
              className="text-red-600 hover:bg-red-50 hover:text-red-700"
              icon={<Trash2 className="h-3 w-3" />}
              onClick={onRemove}
            />
          ) : null}
        </div>
      </div>

      {/* Image Body */}
      <div className="p-2.5 flex justify-center bg-surface-subtle">
        {loading ? (
          <p className="py-6 text-xs text-ink-muted">Loading image...</p>
        ) : missing || !objectUrl ? (
          <div className="flex items-center gap-2 py-4 text-xs text-amber-800">
            <ImageOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Image Blob missing from IndexedDB ({imageId}). You can remove this reference.</span>
          </div>
        ) : (
          <img
            src={objectUrl}
            alt={caption || record?.fileName || 'Uploaded note image'}
            onClick={openFullScreen}
            className={`max-h-72 max-w-full rounded-lg border border-border-subtle bg-surface object-contain ${
              onOpenLightbox ? 'cursor-zoom-in' : ''
            }`}
          />
        )}
      </div>

      {/* Caption Footer */}
      {onCaptionChange ? (
        <div className="border-t border-border-subtle bg-surface px-3 py-1.5">
          <input
            type="text"
            value={caption}
            onChange={(e) => onCaptionChange(e.target.value)}
            placeholder="Optional image caption..."
            aria-label="Image caption"
            className="w-full bg-transparent text-[11px] text-ink-secondary placeholder:text-ink-subtle focus:outline-none"
          />
        </div>
      ) : null}
    </div>
  );
}
