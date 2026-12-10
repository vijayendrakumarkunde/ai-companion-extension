import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '@/core/utils/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'xs' | 'sm' | 'md';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-white border border-accent hover:bg-accent-hover shadow-xs disabled:opacity-50',
  secondary:
    'bg-surface text-ink-primary border border-border hover:bg-surface-muted shadow-xs disabled:opacity-50',
  ghost:
    'bg-transparent text-ink-secondary border border-transparent hover:bg-surface-muted hover:text-ink-primary disabled:opacity-50',
  danger:
    'bg-red-600 text-white border border-red-600 hover:bg-red-700 shadow-xs disabled:opacity-50',
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1.5 rounded-md',
  sm: 'h-8 px-3 text-xs font-medium gap-1.5 rounded-lg',
  md: 'h-9 px-3.5 text-sm font-medium gap-2 rounded-lg',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'secondary',
      size = 'sm',
      loading = false,
      disabled,
      icon,
      children,
      type = 'button',
      ...props
    },
    ref,
  ) => {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center font-medium transition-colors duration-150 select-none cursor-pointer disabled:cursor-not-allowed whitespace-nowrap',
          variantClasses[variant],
          sizeClasses[size],
          className,
        )}
        {...props}
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
        ) : icon ? (
          <span className="shrink-0 inline-flex items-center">{icon}</span>
        ) : null}
        {children}
      </button>
    );
  },
);

Button.displayName = 'Button';
