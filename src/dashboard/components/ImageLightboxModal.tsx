import { useEffect } from 'react';
import { Download, X } from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import type { NoteImageRecord } from '@/types/models';

export interface ImageLightboxState {
  url: string;
  caption: string;
  record?: NoteImageRecord;
}

export interface ImageLightboxModalProps {
  image: ImageLightboxState | null;
  onClose: () => void;
}

function formatImageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ImageLightboxModal({ image, onClose }: ImageLightboxModalProps) {
  useEffect(() => {
    if (!image) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [image, onClose]);

  if (!image) return null;

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = image.url;
    link.download = image.record?.fileName || 'note-image.png';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={image.caption || 'Full-screen image preview'}
      onClick={onClose}
    >
      <div
        className="relative flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 text-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
          <div className="min-w-0 flex items-center gap-2">
            <span className="truncate text-sm font-semibold">
              {image.caption || image.record?.fileName || 'Image Preview'}
            </span>
            {image.record ? (
              <>
                <Badge className="border-slate-700 bg-slate-800 text-slate-200">
                  {image.record.mimeType.replace('image/', '').toUpperCase()}
                </Badge>
                <Badge className="border-slate-700 bg-slate-800 text-slate-200">
                  {formatImageBytes(image.record.sizeBytes)}
                </Badge>
                {image.record.width && image.record.height ? (
                  <Badge className="border-slate-700 bg-slate-800 text-slate-200">
                    {image.record.width}×{image.record.height}
                  </Badge>
                ) : null}
              </>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="xs"
              className="border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={handleDownload}
            >
              Download
            </Button>
            <Button
              variant="secondary"
              size="xs"
              aria-label="Close full-screen preview"
              className="border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700"
              icon={<X className="h-3.5 w-3.5" />}
              onClick={onClose}
            >
              Close
            </Button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-950/60 p-4">
          <img
            src={image.url}
            alt={image.caption || image.record?.fileName || 'Note image attachment'}
            className="max-h-[76vh] max-w-full rounded-lg object-contain shadow-lg"
          />
        </div>
      </div>
    </div>
  );
}
