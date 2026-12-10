import React from 'react';
import { cn } from '@/core/utils/cn';
import { AIPlatform, SUPPORTED_PLATFORMS } from '@/types/platform';

export type BadgeVariant = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const badgeVariants: Record<BadgeVariant, string> = {
  neutral: 'bg-surface-muted text-ink-secondary border-border',
  accent: 'bg-accent-soft text-accent-text border-accent-border',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-red-50 text-red-700 border-red-200',
};

export function Badge({ className, variant = 'neutral', children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap',
        badgeVariants[variant],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}

const platformDotColors: Record<AIPlatform, string> = {
  chatgpt: 'bg-emerald-500',
  gemini: 'bg-blue-500',
  claude: 'bg-amber-600',
  perplexity: 'bg-cyan-600',
};

export function PlatformBadge({
  platform,
  className,
}: {
  platform: AIPlatform;
  className?: string;
}) {
  const info = SUPPORTED_PLATFORMS[platform];
  return (
    <Badge variant="neutral" className={className}>
      <span
        className={cn('h-1.5 w-1.5 rounded-full shrink-0', platformDotColors[platform])}
        aria-hidden="true"
      />
      <span>{info.shortName}</span>
    </Badge>
  );
}
