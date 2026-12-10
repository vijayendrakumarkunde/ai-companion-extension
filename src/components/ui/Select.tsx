import React from 'react';
import { cn } from '@/core/utils/cn';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, label, id, children, ...props }, ref) => {
    const generatedId = React.useId();
    const selectId = id ?? generatedId;

    return (
      <div className="space-y-1.5">
        {label ? (
          <label htmlFor={selectId} className="block text-xs font-medium text-ink-primary">
            {label}
          </label>
        ) : null}
        <select
          ref={ref}
          id={selectId}
          className={cn(
            'h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-ink-primary transition-colors',
            'focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/15',
            'disabled:bg-surface-muted disabled:text-ink-muted disabled:cursor-not-allowed',
            className,
          )}
          {...props}
        >
          {children}
        </select>
      </div>
    );
  },
);

Select.displayName = 'Select';
