import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import {
  ImportValidationError,
  validateWorkspaceBackupJson,
} from '@/core/security/importValidation';
import { GlobalSearchService } from '@/core/services/globalSearch';
import { WorkspaceBackupService } from '@/core/services/workspaceBackup';
import {
  MemoryKeyValueDriver,
  SettingsRepository,
} from '@/core/storage/chromeStorage';
import { MemoryStoreDriver } from '@/core/storage/indexedDb';
import { CapsuleRepository } from '@/core/storage/repositories/capsuleRepository';
import { CheckpointRepository } from '@/core/storage/repositories/checkpointRepository';
import { NoteRepository } from '@/core/storage/repositories/noteRepository';
import * as downloadUtils from '@/core/utils/download';
import { GlobalSearchPage } from '@/dashboard/pages/GlobalSearchPage';
import { SettingsPage } from '@/dashboard/pages/SettingsPage';
import type {
  Capsule,
  CapsuleVersion,
  Checkpoint,
  Note,
  NoteCategory,
  Project,
} from '@/types/models';

function createIsolatedWorkspace() {
  const checkpoints = new MemoryStoreDriver<Checkpoint>();
  const notes = new MemoryStoreDriver<Note>();
  const noteCategories = new MemoryStoreDriver<NoteCategory>();
  const capsules = new MemoryStoreDriver<Capsule>();
  const capsuleVersions = new MemoryStoreDriver<CapsuleVersion>();
  const projects = new MemoryStoreDriver<Project>();
  const settingsRepo = new SettingsRepository(new MemoryKeyValueDriver());

  const checkpointRepo = new CheckpointRepository(checkpoints);
  const noteRepo = new NoteRepository(notes, noteCategories);
  const capsuleRepo = new CapsuleRepository(capsules, capsuleVersions, projects);

  const searchService = new GlobalSearchService({
    checkpoints: checkpointRepo,
    notes: noteRepo,
    capsules: capsuleRepo,
  });

  const backupService = new WorkspaceBackupService({
    checkpoints,
    notes,
    noteCategories,
    capsules,
    capsuleVersions,
    projects,
    settingsRepo,
  });

  return {
    stores: {
      checkpoints,
      notes,
      noteCategories,
      capsules,
      capsuleVersions,
      projects,
    },
    settingsRepo,
    checkpointRepo,
    noteRepo,
    capsuleRepo,
    searchService,
    backupService,
  };
}

describe('Phase 6 — Global Search, Workspace Backup/Restore & Settings Controls', () => {
  it('searches across checkpoints, notes, and capsules with type, platform, tag, project, and date filters', async () => {
    const ws = createIsolatedWorkspace();

    await ws.checkpointRepo.createCheckpoint({
      title: 'React Compiler Memoization Note',
      content: 'Use React 19 compiler safely without breaking custom hooks.',
      role: 'assistant',
      platform: 'chatgpt',
      conversationTitle: 'React Architecture',
      conversationUrl: 'https://chatgpt.com/c/react-19',
      messageIndex: 1,
      tags: ['react', 'frontend'],
      pinned: true,
    });

    await ws.noteRepo.createNote({
      title: 'Placement Study Plan',
      content: 'Practice system design and IndexedDB caching patterns.',
      category: 'College',
      tags: ['career', 'db'],
      pinned: false,
    });

    const project = await ws.capsuleRepo.createProject('Portfolio Extension');
    await ws.capsuleRepo.createCapsule({
      title: 'Claude IndexedDB Sync Capsule',
      content: 'Project decision: store Notes and Capsules separately with BroadcastChannel.',
      sourcePlatform: 'claude',
      projectId: project.id,
      tags: ['architecture', 'db'],
      detailLevel: 'standard',
    });

    // Multi-collection keyword match across Note + Capsule for tag/text "IndexedDB"
    const dbRes = await ws.searchService.search({ query: 'IndexedDB' });
    expect(dbRes.countsByType).toEqual({
      all: 2,
      checkpoint: 0,
      note: 1,
      capsule: 1,
    });
    expect(dbRes.results.map((r) => r.type).sort()).toEqual(['capsule', 'note']);

    // Filter by tag "db" + platform "claude" -> narrows cleanly to Capsule
    const claudeDb = await ws.searchService.search({
      tag: 'db',
      platform: 'claude',
    });
    expect(claudeDb.results).toHaveLength(1);
    expect(claudeDb.results[0]?.title).toBe('Claude IndexedDB Sync Capsule');

    // Filter by Project -> only Capsules assigned to that project
    const projRes = await ws.searchService.search({ projectId: project.id });
    expect(projRes.results).toHaveLength(1);
    expect(projRes.results[0]?.projectName).toBe('Portfolio Extension');

    // Filter by pinnedOnly -> matches only pinned checkpoint
    const pinnedRes = await ws.searchService.search({ pinnedOnly: true });
    expect(pinnedRes.results).toHaveLength(1);
    expect(pinnedRes.results[0]?.type).toBe('checkpoint');

    // Filter by custom date range in the future -> 0 matches
    const futureRes = await ws.searchService.search({
      datePreset: 'custom',
      dateFrom: '2099-01-01',
    });
    expect(futureRes.results).toHaveLength(0);
  });

  it('renders GlobalSearchPage UI with interactive filters, counts, and direct item opening', async () => {
    const ws = createIsolatedWorkspace();

    const cpRes = await ws.checkpointRepo.createCheckpoint({
      title: 'Gemini CSS Shadow DOM Fix',
      content: 'Use document.createElementNS instead of innerHTML for Trusted Types.',
      role: 'assistant',
      platform: 'gemini',
      conversationTitle: 'Extension Security',
      conversationUrl: 'https://gemini.google.com/app/sec-1',
      messageIndex: 0,
      tags: ['security'],
    });

    await ws.noteRepo.createNote({
      title: 'DSA Revision Checklist',
      content: 'Graphs, Trees, Dynamic Programming.',
      category: 'Programming',
      tags: ['dsa'],
    });

    render(
      <MemoryRouter
        initialEntries={['/search']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <Routes>
          <Route path="/search" element={<GlobalSearchPage searchService={ws.searchService} />} />
          <Route path="/checkpoints" element={<div>Checkpoints Target Route</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Gemini CSS Shadow DOM Fix')).toBeInTheDocument();
      expect(screen.getByText('DSA Revision Checklist')).toBeInTheDocument();
    });

    // Search narrows down to checkpoint
    const searchInput = screen.getByLabelText('Global workspace search');
    fireEvent.change(searchInput, { target: { value: 'Trusted Types' } });

    await waitFor(() => {
      expect(screen.getByText('Gemini CSS Shadow DOM Fix')).toBeInTheDocument();
      expect(screen.queryByText('DSA Revision Checklist')).not.toBeInTheDocument();
    });

    // Click Open navigates straight to /checkpoints?id=...
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    await waitFor(() => {
      expect(screen.getByText('Checkpoints Target Route')).toBeInTheDocument();
    });
    expect(cpRes.checkpoint.id).toBeTruthy();
  });

  it('validates workspace JSON backups strictly and handles merge vs replace restore accurately', async () => {
    const source = createIsolatedWorkspace();
    const target = createIsolatedWorkspace();

    await source.checkpointRepo.createCheckpoint({
      title: 'Saved Prompt',
      content: 'How does IndexedDB persist across extension restarts?',
      role: 'user',
      platform: 'perplexity',
      conversationTitle: 'Storage Persistence',
      conversationUrl: 'https://www.perplexity.ai/search/idb-1',
      messageIndex: 0,
      tags: ['storage'],
    });
    await source.noteRepo.createNote({
      title: 'Standalone Architecture Note',
      content: 'Keep checkpoints, notes, and capsules cleanly decoupled.',
      category: 'Projects',
      tags: ['design'],
    });
    const proj = await source.capsuleRepo.createProject('Interview Prep');
    await source.capsuleRepo.createCapsule({
      title: 'Interview Handoff Capsule',
      content: 'Summary of system design tradeoffs.',
      sourcePlatform: 'chatgpt',
      projectId: proj.id,
      tags: ['handoff'],
    });
    await source.settingsRepo.updateSettings({ enableFloatingPageControls: false });

    const jsonBackup = await source.backupService.exportBackupJson();
    const mdExport = await source.backupService.exportWorkspaceMarkdown();
    expect(mdExport).toContain('# AI Companion Workspace Export');
    expect(mdExport).toContain('Saved Prompt');
    expect(mdExport).toContain('Standalone Architecture Note');
    expect(mdExport).toContain('Interview Handoff Capsule');

    // Validation rejects malformed JSON & dangerous URL payloads
    expect(() => validateWorkspaceBackupJson('{broken')).toThrow(ImportValidationError);
    expect(() =>
      validateWorkspaceBackupJson(JSON.stringify({ app: 'other-app', schemaVersion: 1 })),
    ).toThrow(ImportValidationError);

    const parsedTampered = JSON.parse(jsonBackup);
    parsedTampered.checkpoints[0].conversationUrl = 'javascript:alert(1)';
    expect(() => validateWorkspaceBackupJson(JSON.stringify(parsedTampered))).toThrow(
      ImportValidationError,
    );

    // Merge into target populates all stores cleanly, and second merge skips duplicates
    const firstMerge = await target.backupService.importBackupJson(jsonBackup, 'merge');
    expect(firstMerge.importedCounts.checkpoints).toBe(1);
    expect(firstMerge.importedCounts.notes).toBe(1);
    expect(firstMerge.importedCounts.capsules).toBe(1);
    expect(firstMerge.importedCounts.projects).toBe(1);

    const secondMerge = await target.backupService.importBackupJson(jsonBackup, 'merge');
    expect(secondMerge.importedCounts.checkpoints).toBe(0);
    expect(secondMerge.importedCounts.notes).toBe(0);
    expect(secondMerge.importedCounts.capsules).toBe(0);
    expect(secondMerge.skippedDuplicates).toBeGreaterThanOrEqual(3);

    // Replace restores settings as well and clears pre-existing extra records
    await target.noteRepo.createNote({ title: 'Temporary Extra Note', content: 'Should be wiped' });
    const replaced = await target.backupService.importBackupJson(jsonBackup, 'replace');
    expect(replaced.settingsRestored).toBe(true);
    expect(await target.noteRepo.countNotes()).toBe(1);
    expect((await target.settingsRepo.getSettings()).enableFloatingPageControls).toBe(false);
  });

  it('supports export, validated import, stats, and confirmed collection clear in SettingsPage UI', async () => {
    const ws = createIsolatedWorkspace();
    await ws.checkpointRepo.createCheckpoint({
      title: 'CP 1',
      content: 'Checkpoint body content.',
      role: 'assistant',
      platform: 'chatgpt',
      conversationTitle: 'Chat 1',
      conversationUrl: 'https://chatgpt.com/c/cp-1',
      messageIndex: 0,
    });
    await ws.noteRepo.createNote({ title: 'Note 1', content: 'Note body.' });

    const downloadSpy = vi.spyOn(downloadUtils, 'downloadTextFile').mockReturnValue(true);

    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <SettingsPage settingsRepo={ws.settingsRepo} backupService={ws.backupService} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Workspace Backup & Restore')).toBeInTheDocument();
      expect(screen.getByText('Local Storage & Data Management')).toBeInTheDocument();
    });

    // Toggle setting persists cleanly
    const controlsToggle = screen.getByLabelText(/Show on-page checkpoint controls/i);
    expect(controlsToggle).toBeChecked();
    fireEvent.click(controlsToggle);
    await waitFor(async () => {
      expect((await ws.settingsRepo.getSettings()).enableFloatingPageControls).toBe(false);
    });

    // Export JSON button triggers download utility cleanly
    fireEvent.click(screen.getByRole('button', { name: /Export Full Backup \(JSON\)/i }));
    await waitFor(() => {
      expect(downloadSpy).toHaveBeenCalledWith(
        expect.stringMatching(/^ai-companion-backup-\d{4}-\d{2}-\d{2}\.json$/),
        expect.stringContaining('"ai-companion-extension"'),
        'application/json;charset=utf-8',
      );
    });

    // Reject invalid uploaded JSON in UI cleanly
    const fileInput = screen.getByLabelText('Select workspace backup JSON file') as HTMLInputElement;
    const badFile = new File(['{"invalid": true}'], 'bad.json', { type: 'application/json' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(screen.getByText('Import Rejected')).toBeInTheDocument();
    });

    // Clear Checkpoints asks confirmation dialog and deletes only checkpoints
    fireEvent.click(screen.getByRole('button', { name: 'Clear Checkpoints' }));
    expect(screen.getByText('Delete all saved Message Checkpoints?')).toBeInTheDocument();
    const confirmClearBtns = screen.getAllByRole('button', { name: 'Clear Checkpoints' });
    fireEvent.click(confirmClearBtns[confirmClearBtns.length - 1]!);

    await waitFor(async () => {
      expect(await ws.checkpointRepo.countCheckpoints()).toBe(0);
      expect(await ws.noteRepo.countNotes()).toBe(1);
    });

    downloadSpy.mockRestore();
  });
});
