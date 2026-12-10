import React from 'react';
import { AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { cn } from '@/core/utils/cn';

export type BannerTone = 'info' | 'success' | 'warning' | 'error';

export interface StatusBannerProps {
  tone?: BannerTone;
  title?: string;
  message: string;
  action?: React.ReactNode;
  className?: string;
}

const toneStyles: Record<BannerTone, { container: string; icon: React.ReactNode }> = {
  info: {
    container: 'bg-accent-soft border-accent-border text-accent-text',
    icon: <Info className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />,
  },
  success: {
    container: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    icon: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />,
  },
  warning: {
    container: 'bg-amber-50 border-amber-200 text-amber-900',
    icon: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />,
  },
  error: {
    container: 'bg-red-50 border-red-200 text-red-900',
    icon: <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />,
  },
};

export function StatusBanner({
  tone = 'info',
  title,
  message,
  action,
  className,
}: StatusBannerProps) {
  const styles = toneStyles[tone];
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'flex items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs',
        styles.container,
        className,
      )}
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5">{styles.icon}</span>
        <div>
          {title ? <p className="font-semibold">{title}</p> : null}
          <p className={cn('leading-5', title && 'mt-0.5 opacity-90')}>{message}</p>
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
