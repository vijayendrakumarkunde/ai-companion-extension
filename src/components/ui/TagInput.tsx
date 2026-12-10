import React, { useState } from 'react';
import { X, Plus } from 'lucide-react';
import { cn } from '@/core/utils/cn';

export interface TagInputProps {
  tags: string[];
  onChange: (nextTags: string[]) => void;
  placeholder?: string;
  className?: string;
}

export function TagInput({
  tags,
  onChange,
  placeholder = 'Add tag and press Enter...',
  className,
}: TagInputProps) {
  const [draft, setDraft] = useState('');

  const commitTag = (raw: string) => {
    const clean = raw.trim().slice(0, 40);
    if (!clean) return;
    if (tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setDraft('');
      return;
    }
    onChange([...tags, clean]);
    setDraft('');
  };

  const removeTag = (target: string) => {
    onChange(tags.filter((t) => t !== target));
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      commitTag(draft);
    } else if (event.key === 'Backspace' && !draft && tags.length > 0) {
      removeTag(tags[tags.length - 1]!);
    }
  };

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15',
        className,
      )}
    >
      {tags.map((tag) => (
        <span
          key={tag}
          className="inline-flex items-center gap-1 rounded-md bg-surface-muted border border-border px-2 py-0.5 text-[11px] font-medium text-ink-primary"
        >
          <span>#{tag}</span>
          <button
            type="button"
            onClick={() => removeTag(tag)}
            aria-label={`Remove tag ${tag}`}
            className="text-ink-muted hover:text-ink-primary"
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <div className="flex flex-1 items-center gap-1 min-w-[140px]">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (draft.trim()) commitTag(draft);
          }}
          placeholder={tags.length === 0 ? placeholder : 'Add another tag...'}
          aria-label="Add tag"
          className="w-full bg-transparent text-xs text-ink-primary placeholder:text-ink-subtle focus:outline-none py-0.5"
        />
        {draft.trim() ? (
          <button
            type="button"
            onClick={() => commitTag(draft)}
            aria-label="Add tag"
            className="inline-flex items-center rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-text hover:bg-accent-border/50"
          >
            <Plus className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
