import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { detectPlatformFromUrl } from '@/types/platform';
import { PopupApp } from '@/popup/PopupApp';
import { DashboardApp } from '@/dashboard/DashboardApp';
import { ConfirmDialog, Button } from '@/components/ui';

describe('Phase 1 — Environment, Manifest V3, Design System & Shells', () => {
  it('validates Manifest V3 configuration and scoped permissions', () => {
    const manifestPath = resolve(process.cwd(), 'public/manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));

    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toContain('AI Companion');
    expect(manifest.action.default_popup).toBe('popup.html');
    expect(manifest.background.service_worker).toBe('background.js');
    expect(manifest.permissions).toEqual(['storage', 'tabs', 'scripting']);
    expect(manifest.host_permissions).not.toContain('<all_urls>');
    expect(manifest.content_scripts[0].js).toEqual(['content.js']);
  });

  it('detects supported AI platforms accurately and rejects unsupported URLs', () => {
    expect(detectPlatformFromUrl('https://chatgpt.com/c/12345')?.id).toBe('chatgpt');
    expect(detectPlatformFromUrl('https://chat.openai.com/')?.id).toBe('chatgpt');
    expect(detectPlatformFromUrl('https://gemini.google.com/app/abc')?.id).toBe('gemini');
    expect(detectPlatformFromUrl('https://claude.ai/chat/xyz')?.id).toBe('claude');
    expect(detectPlatformFromUrl('https://www.perplexity.ai/search/test')?.id).toBe('perplexity');
    expect(detectPlatformFromUrl('https://example.com')).toBeNull();
    expect(detectPlatformFromUrl('chrome://extensions')).toBeNull();
    expect(detectPlatformFromUrl(undefined)).toBeNull();
  });

  it('renders PopupApp with branding, quick actions, recent tabs, and Open Dashboard CTA', async () => {
    render(<PopupApp />);
    await waitFor(() => {
      expect(screen.getByText('AI Companion')).toBeInTheDocument();
      expect(screen.getByText('No recent checkpoints')).toBeInTheDocument();
    });
    expect(screen.getByText('Quick Save Checkpoint')).toBeInTheDocument();
    expect(screen.getByText('Quick Create Note')).toBeInTheDocument();
    expect(screen.getByText('Create Conversation Capsule')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /open dashboard/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
    expect(screen.getByText('No recent notes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Capsules' }));
    expect(screen.getByText('No recent capsules')).toBeInTheDocument();
  });

  it('renders DashboardApp and navigates across all 7 workspace sections', async () => {
    window.location.hash = '#/';
    render(<DashboardApp />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Workspace Overview' })).toBeInTheDocument();
    });

    const sections: Array<[string, string]> = [
      ['Checkpoints', 'Message Checkpoints'],
      ['My Notes', 'My Notes'],
      ['Conversation Capsules', 'Conversation Capsules'],
      ['Global Search', 'Global Search'],
      ['Settings', 'Settings & Privacy'],
      ['About', 'About AI Companion'],
    ];

    for (const [navLabel, heading] of sections) {
      fireEvent.click(screen.getByRole('link', { name: navLabel }));
      expect(screen.getByRole('heading', { name: heading })).toBeInTheDocument();
    }
  });

  it('supports accessible ConfirmDialog interactions and Button states', () => {
    let confirmed = 0;
    let cancelled = 0;
    render(
      <div>
        <Button loading>Saving</Button>
        <ConfirmDialog
          open
          destructive
          title="Delete item?"
          description="This action cannot be undone."
          confirmLabel="Delete"
          onConfirm={() => {
            confirmed += 1;
          }}
          onCancel={() => {
            cancelled += 1;
          }}
        />
      </div>,
    );

    expect(screen.getByRole('button', { name: /saving/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(confirmed).toBe(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(cancelled).toBe(1);
  });
});
