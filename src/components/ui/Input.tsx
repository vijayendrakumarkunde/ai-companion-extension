import React from 'react';
import { cn } from '@/core/utils/cn';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
  leftIcon?: React.ReactNode;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, hint, leftIcon, id, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;

    return (
      <div className="space-y-1.5">
        {label ? (
          <label htmlFor={inputId} className="block text-xs font-medium text-ink-primary">
            {label}
          </label>
        ) : null}
        <div className="relative">
          {leftIcon ? (
            <span
              className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-muted"
              aria-hidden="true"
            >
              {leftIcon}
            </span>
          ) : null}
          <input
            ref={ref}
            id={inputId}
            className={cn(
              'w-full h-9 rounded-lg border bg-surface px-3 text-sm text-ink-primary placeholder:text-ink-subtle transition-colors',
              'focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15',
              'disabled:bg-surface-muted disabled:text-ink-muted disabled:cursor-not-allowed',
              error ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : 'border-border',
              Boolean(leftIcon) && 'pl-9',
              className,
            )}
            {...props}
          />
        </div>
        {error ? (
          <p className="text-xs text-red-600">{error}</p>
        ) : hint ? (
          <p className="text-xs text-ink-muted">{hint}</p>
        ) : null}
      </div>
    );
  },
);

Input.displayName = 'Input';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, label, error, hint, id, ...props }, ref) => {
    const generatedId = React.useId();
    const areaId = id ?? generatedId;

    return (
      <div className="space-y-1.5">
        {label ? (
          <label htmlFor={areaId} className="block text-xs font-medium text-ink-primary">
            {label}
          </label>
        ) : null}
        <textarea
          ref={ref}
          id={areaId}
          className={cn(
            'w-full rounded-lg border bg-surface px-3 py-2 text-sm text-ink-primary placeholder:text-ink-subtle transition-colors',
            'focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15',
            'disabled:bg-surface-muted disabled:text-ink-muted disabled:cursor-not-allowed',
            error ? 'border-red-400 focus:border-red-500 focus:ring-red-100' : 'border-border',
            className,
          )}
          {...props}
        />
        {error ? (
          <p className="text-xs text-red-600">{error}</p>
        ) : hint ? (
          <p className="text-xs text-ink-muted">{hint}</p>
        ) : null}
      </div>
    );
  },
);

Textarea.displayName = 'Textarea';
