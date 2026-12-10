import { cn } from '@/core/utils/cn';

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={cn('h-7 w-7 shrink-0', className)}
    >
      <rect width="32" height="32" rx="8" fill="#0F172A" />
      <rect x="1.5" y="1.5" width="29" height="29" rx="6.5" stroke="#2563EB" strokeOpacity="0.65" />
      <rect x="8" y="9" width="16" height="3" rx="1.5" fill="#F8FAFC" />
      <rect x="8" y="14.5" width="11" height="3" rx="1.5" fill="#F8FAFC" />
      <circle cx="22.5" cy="16" r="2.25" fill="#3B82F6" />
      <rect x="8" y="20" width="16" height="3" rx="1.5" fill="#F8FAFC" />
    </svg>
  );
}
