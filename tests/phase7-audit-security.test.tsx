import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  getAdapterByPlatform,
  getAdapterForUrl,
  listRegisteredAdapters,
} from '@/adapters/registry';
import { MarkdownPreview } from '@/components/ui/MarkdownPreview';
import { sanitizeMarkdownToHtml } from '@/core/security/markdown';
import { WorkspaceBackupService } from '@/core/services/workspaceBackup';
import { MemoryKeyValueDriver, SettingsRepository } from '@/core/storage/chromeStorage';
import { MemoryStoreDriver } from '@/core/storage/indexedDb';
import { CapsuleRepository } from '@/core/storage/repositories/capsuleRepository';
import { CheckpointRepository } from '@/core/storage/repositories/checkpointRepository';
import { NoteRepository } from '@/core/storage/repositories/noteRepository';
import type {
  Capsule,
  CapsuleVersion,
  Checkpoint,
  Note,
  NoteCategory,
  Project,
} from '@/types/models';

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (full.endsWith('.ts') || full.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('Phase 7 — Security Audit, Privacy Boundaries & End-to-End Resilience', () => {
  it('enforces local-first privacy: no network calls, no eval, and Trusted-Types-safe content scripts', () => {
    const srcFiles = collectSourceFiles(resolve(process.cwd(), 'src'));
    expect(srcFiles.length).toBeGreaterThan(25);

    for (const file of srcFiles) {
      const text = readFileSync(file, 'utf-8');
      expect(text, `Found forbidden eval/new Function in ${file}`).not.toMatch(
        /\beval\s*\(|\bnew\s+Function\s*\(|document\.write\s*\(/,
      );
      expect(text, `Found network egress call in ${file}`).not.toMatch(
        /\bfetch\s*\(|new\s+XMLHttpRequest\s*\(|navigator\.sendBeacon\s*\(/,
      );

      if (file.endsWith('MarkdownPreview.tsx')) {
        expect(text).toContain('sanitizeMarkdownToHtml');
      } else {
        expect(text, `Found unexpected dangerouslySetInnerHTML in ${file}`).not.toContain(
          'dangerouslySetInnerHTML',
        );
      }
    }

    const contentScript = readFileSync(resolve(process.cwd(), 'src/content/index.ts'), 'utf-8');
    const shadowUi = readFileSync(resolve(process.cwd(), 'src/content/shadowUi.ts'), 'utf-8');
    expect(contentScript).not.toMatch(/\.innerHTML\s*=|\.outerHTML\s*=/);
    expect(shadowUi).not.toMatch(/\.innerHTML\s*=|\.outerHTML\s*=/);
    expect(contentScript).not.toMatch(/addEventListener\s*\(\s*['"]unload['"]/);

    const manifest = JSON.parse(
      readFileSync(resolve(process.cwd(), 'public/manifest.json'), 'utf-8'),
    );
    expect(manifest.permissions).toEqual(['storage', 'tabs', 'scripting']);
    expect(manifest.host_permissions).toHaveLength(6);
    expect(manifest.host_permissions).not.toContain('<all_urls>');
  });

  it('sanitizes malicious Markdown and XSS link payloads cleanly', () => {
    const dirty = [
      '# Safe Heading',
      '<script>window.__xss = true;</script>',
      '<img src="x" onerror="alert(1)" />',
      '<iframe src="https://evil.example"></iframe>',
      '[Unsafe Link](javascript:alert(document.cookie))',
      '[Safe Docs](https://developer.chrome.com/docs/extensions)',
    ].join('\n\n');

    const cleanHtml = sanitizeMarkdownToHtml(dirty);
    expect(cleanHtml).toContain('<h1>Safe Heading</h1>');
    expect(cleanHtml).not.toContain('<script');
    expect(cleanHtml).not.toContain('onerror');
    expect(cleanHtml).not.toContain('<iframe');
    expect(cleanHtml).not.toContain('javascript:');
    expect(cleanHtml).toContain('rel="noopener noreferrer"');
    expect(cleanHtml).toContain('target="_blank"');

    render(<MarkdownPreview content={dirty} />);
    expect(screen.getByRole('heading', { name: 'Safe Heading' })).toBeInTheDocument();
    const safeLink = screen.getByRole('link', { name: 'Safe Docs' });
    expect(safeLink).toHaveAttribute('href', 'https://developer.chrome.com/docs/extensions');
    const unsafeLink = screen.getByText('Unsafe Link');
    expect(unsafeLink.getAttribute('href')).toBeNull();
  });

  it('survives simulated restart: export -> wipe all local stores -> full restore preserves collections', async () => {
    const checkpoints = new MemoryStoreDriver<Checkpoint>();
    const notes = new MemoryStoreDriver<Note>();
    const noteCategories = new MemoryStoreDriver<NoteCategory>();
    const capsules = new MemoryStoreDriver<Capsule>();
    const capsuleVersions = new MemoryStoreDriver<CapsuleVersion>();
    const projects = new MemoryStoreDriver<Project>();
    const settingsRepo = new SettingsRepository(new MemoryKeyValueDriver());

    const cpRepo = new CheckpointRepository(checkpoints);
    const noteRepo = new NoteRepository(notes, noteCategories);
    const capRepo = new CapsuleRepository(capsules, capsuleVersions, projects);
    const backupService = new WorkspaceBackupService({
      checkpoints,
      notes,
      noteCategories,
      capsules,
      capsuleVersions,
      projects,
      settingsRepo,
    });

    await cpRepo.createCheckpoint({
      title: 'Auth Decision',
      content: 'Use local IndexedDB with schema version 1.',
      role: 'assistant',
      platform: 'claude',
      conversationTitle: 'Extension Storage',
      conversationUrl: 'https://claude.ai/chat/storage-1',
      messageIndex: 0,
      tags: ['architecture'],
      pinned: true,
    });
    await noteRepo.createCustomCategory('Placements');
    await noteRepo.createNote({
      title: 'Interview Talking Points',
      content: 'Explain MV3 service worker messaging and Shadow DOM isolation.',
      category: 'Placements',
      tags: ['interview'],
    });
    const proj = await capRepo.createProject('Capstone');
    const cap = await capRepo.createCapsule({
      title: 'Architecture Summary',
      content: 'Modular repository pattern separates checkpoints, notes, and capsules.',
      sourcePlatform: 'gemini',
      projectId: proj.id,
      detailLevel: 'detailed',
    });
    await capRepo.updateCapsule(cap.id, { content: 'Updated v2 summary.' }, 'Refined notes');

    const exportedJson = await backupService.exportBackupJson();

    // Clear all local collections completely
    await backupService.clearCollection('all');
    expect(await cpRepo.countCheckpoints()).toBe(0);
    expect(await noteRepo.countNotes()).toBe(0);
    expect(await capRepo.countCapsules()).toBe(0);

    // Restore from exported backup into a fresh runtime instance
    const restored = await backupService.importBackupJson(exportedJson, 'replace');
    expect(restored.importedCounts.checkpoints).toBe(1);
    expect(restored.importedCounts.notes).toBe(1);
    expect(restored.importedCounts.capsules).toBe(1);
    expect(restored.importedCounts.capsuleVersions).toBe(2);
    expect(restored.importedCounts.projects).toBe(1);

    const restoredVersions = await capRepo.listVersions(cap.id);
    expect(restoredVersions).toHaveLength(2);
    const categories = await noteRepo.listCategories();
    expect(categories.some((c) => c.name === 'Placements')).toBe(true);
  });

  it('registers all 4 platform adapters cleanly and fails gracefully on empty pages', () => {
    const all = listRegisteredAdapters();
    expect(all.map((a) => a.platform).sort()).toEqual([
      'chatgpt',
      'claude',
      'gemini',
      'perplexity',
    ]);

    expect(getAdapterForUrl('https://chatgpt.com/c/123')?.platform).toBe('chatgpt');
    expect(getAdapterForUrl('https://gemini.google.com/app/abc')?.platform).toBe('gemini');
    expect(getAdapterForUrl('https://claude.ai/chat/xyz')?.platform).toBe('claude');
    expect(getAdapterForUrl('https://www.perplexity.ai/search/foo')?.platform).toBe('perplexity');
    expect(getAdapterForUrl('https://github.com/user/repo')).toBeNull();

    document.body.innerHTML = '<main><p>Empty host page</p></main>';
    for (const platform of ['chatgpt', 'gemini', 'claude', 'perplexity'] as const) {
      const adapter = getAdapterByPlatform(platform);
      expect(adapter).not.toBeNull();
      const caps = adapter!.getCapabilities();
      expect(caps.canDetectMessages).toBe(false);
      expect(caps.canDetectComposer).toBe(false);
    }
  });
});
