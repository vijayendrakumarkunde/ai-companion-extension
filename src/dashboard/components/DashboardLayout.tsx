import React, { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  LayoutDashboard,
  Bookmark,
  FileText,
  Layers,
  Search,
  Settings,
  Info,
  Menu,
  X,
  ShieldCheck,
} from 'lucide-react';
import { BrandMark } from '@/components/layout/BrandMark';
import { cn } from '@/core/utils/cn';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  end?: boolean;
}

const primaryNav: NavItem[] = [
  { to: '/', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" />, end: true },
  { to: '/checkpoints', label: 'Checkpoints', icon: <Bookmark className="h-4 w-4" /> },
  { to: '/notes', label: 'My Notes', icon: <FileText className="h-4 w-4" /> },
  { to: '/capsules', label: 'Conversation Capsules', icon: <Layers className="h-4 w-4" /> },
  { to: '/search', label: 'Global Search', icon: <Search className="h-4 w-4" /> },
];

const secondaryNav: NavItem[] = [
  { to: '/settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
  { to: '/about', label: 'About', icon: <Info className="h-4 w-4" /> },
];

function SidebarNavLink({
  item,
  onNavigate,
}: {
  item: NavItem;
  onNavigate?: () => void;
}) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
          isActive
            ? 'bg-accent-soft text-accent-text'
            : 'text-ink-secondary hover:bg-surface-muted hover:text-ink-primary',
        )
      }
    >
      <span className="shrink-0">{item.icon}</span>
      <span className="truncate">{item.label}</span>
    </NavLink>
  );
}

export function DashboardLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const sidebarContent = (onNavigate?: () => void) => (
    <div className="flex h-full flex-col justify-between bg-surface">
      <div>
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3.5">
          <BrandMark className="h-7 w-7" />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-ink-primary">AI Companion</p>
            <p className="truncate text-[11px] text-ink-muted">Universal Workspace</p>
          </div>
        </div>

        <nav aria-label="Primary navigation" className="space-y-1 p-3">
          {primaryNav.map((item) => (
            <SidebarNavLink key={item.to} item={item} onNavigate={onNavigate} />
          ))}
        </nav>

        <div className="mx-3 border-t border-border-subtle pt-3">
          <p className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
            System
          </p>
          <nav aria-label="System navigation" className="space-y-1">
            {secondaryNav.map((item) => (
              <SidebarNavLink key={item.to} item={item} onNavigate={onNavigate} />
            ))}
          </nav>
        </div>
      </div>

      <div className="border-t border-border p-3">
        <div className="rounded-lg border border-border bg-surface-subtle px-3 py-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-ink-primary">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Local-first Mode</span>
          </div>
          <p className="mt-1 text-[11px] leading-4 text-ink-muted">
            Data remains on your device. No external servers or paid APIs required.
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-surface-subtle text-ink-primary flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 border-r border-border bg-surface sticky top-0 h-screen">
        {sidebarContent()}
      </aside>

      {/* Mobile Header */}
      <header className="flex items-center justify-between border-b border-border bg-surface px-4 py-3 lg:hidden sticky top-0 z-30">
        <div className="flex items-center gap-2">
          <BrandMark className="h-6 w-6" />
          <span className="text-sm font-semibold text-ink-primary">AI Companion</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileMenuOpen}
          className="rounded-lg border border-border p-1.5 text-ink-secondary hover:bg-surface-muted"
        >
          {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>
      </header>

      {/* Mobile Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-50 w-64 max-w-[80vw] border-r border-border bg-surface h-full">
            {sidebarContent(() => setMobileMenuOpen(false))}
          </aside>
        </div>
      ) : null}

      {/* Main Content */}
      <main className="flex-1 min-w-0">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
