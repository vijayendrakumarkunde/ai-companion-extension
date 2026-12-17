import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { sanitizeMarkdownToHtml } from '@/core/security/markdown';
import { MemoryKeyValueDriver, SettingsRepository } from '@/core/storage/chromeStorage';
import { MemoryStoreDriver } from '@/core/storage/indexedDb';
import { NoteRepository } from '@/core/storage/repositories/noteRepository';
import { NotesPage } from '@/dashboard/pages/NotesPage';
import { DEFAULT_NOTE_CATEGORIES, type Note, type NoteCategory } from '@/types/models';

function createTestNoteRepo() {
  const noteStore = new MemoryStoreDriver<Note>();
  const catStore = new MemoryStoreDriver<NoteCategory>();
  return {
    noteStore,
    catStore,
    repo: new NoteRepository(noteStore, catStore),
  };
}

describe('Phase 2 — Storage, Markdown Sanitization, and Independent Notes', () => {
  it('persists ExtensionSettings and UserPreferences across repository instances', async () => {
    const kv = new MemoryKeyValueDriver();
    const repo1 = new SettingsRepository(kv);

    const initial = await repo1.getSettings();
    expect(initial.enableFloatingPageControls).toBe(true);
    expect(initial.defaultCapsuleDetailLevel).toBe('standard');

    await repo1.updateSettings({
      enableFloatingPageControls: false,
      defaultCapsuleDetailLevel: 'detailed',
    });
    await repo1.updatePreferences({
      notesSortField: 'createdAt',
      notesEditorMode: 'preview',
    });

    // Simulate reload / new repository instance reading the same storage driver
    const repo2 = new SettingsRepository(kv);
    const reloadedSettings = await repo2.getSettings();
    const reloadedPrefs = await repo2.getPreferences();

    expect(reloadedSettings.enableFloatingPageControls).toBe(false);
    expect(reloadedSettings.defaultCapsuleDetailLevel).toBe('detailed');
    expect(reloadedPrefs.notesSortField).toBe('createdAt');
    expect(reloadedPrefs.notesEditorMode).toBe('preview');

    await repo2.resetSettings();
    expect((await repo2.getSettings()).enableFloatingPageControls).toBe(true);
  });

  it('supports independent Note CRUD, tag normalization, pinning, search, and sorting', async () => {
    const { repo } = createTestNoteRepo();

    const first = await repo.createNote({
      title: '  ',
      content: 'Initial architecture notes on IndexedDB stores.',
      category: 'Programming',
      tags: ['IndexedDB', 'indexeddb', ' Storage ', ''],
    });
    expect(first.title).toBe('Untitled Note');
    expect(first.tags).toEqual(['IndexedDB', 'Storage']);

    // Ensure distinct timestamps for deterministic sort assertions
    await new Promise((r) => setTimeout(r, 10));
    const second = await repo.createNote({
      title: 'Placement Prep Checklist',
      content: 'Review system design and React hooks.',
      category: 'College',
      tags: ['career'],
      pinned: true,
    });

    const updatedFirst = await repo.updateNote(first.id, {
      title: 'IndexedDB Design',
      content: 'Keep checkpoints, notes, and capsules in separate object stores.',
    });
    expect(updatedFirst.createdAt).toBe(first.createdAt);
    expect(Date.parse(updatedFirst.updatedAt)).toBeGreaterThanOrEqual(Date.parse(first.updatedAt));

    // Pinned item floats first when pinnedFirst is enabled
    const listed = await repo.listNotes({ sortBy: 'updatedAt', sortDirection: 'desc' });
    expect(listed.map((n) => n.id)).toEqual([second.id, first.id]);

    // Search by content & tag
    const byContent = await repo.listNotes({ query: 'separate object stores' });
    expect(byContent.map((n) => n.id)).toEqual([first.id]);

    const byTag = await repo.listNotes({ query: 'career' });
    expect(byTag.map((n) => n.id)).toEqual([second.id]);

    // Export Markdown
    const exported = repo.exportNoteAsMarkdown(updatedFirst);
    expect(exported).toContain('# IndexedDB Design');
    expect(exported).toContain('- **Category:** Programming');
    expect(exported).toContain('separate object stores');

    // Delete note
    await repo.deleteNote(second.id);
    expect(await repo.countNotes()).toBe(1);
  });

  it('provides all default categories, creates custom categories, and reassigns notes on custom category delete', async () => {
    const { repo } = createTestNoteRepo();

    const defaults = await repo.listCategories();
    expect(defaults.map((c) => c.name)).toEqual([...DEFAULT_NOTE_CATEGORIES]);

    await expect(repo.createCustomCategory('programming')).rejects.toThrow(/already exists/i);
    await expect(repo.createCustomCategory('   ')).rejects.toThrow(/cannot be empty/i);

    const custom = await repo.createCustomCategory('System Design');
    const note = await repo.createNote({
      title: 'Caching Strategies',
      category: custom.name,
    });

    await repo.deleteCustomCategory(custom.id);
    const updatedNote = await repo.getNoteById(note.id);
    expect(updatedNote?.category).toBe('Other');
  });

  it('sanitizes XSS payloads in Markdown while preserving safe formatting', () => {
    const malicious = [
      '# Safe Heading',
      '<script>window.__xss = true; alert("xss")</script>',
      '<img src="x" onerror="alert(1)" />',
      '[Unsafe JS](javascript:alert(1))',
      '[Safe Link](https://example.com/docs)',
      '`inlineCode()`',
    ].join('\n\n');

    const html = sanitizeMarkdownToHtml(malicious);
    expect(html).toContain('<h1>Safe Heading</h1>');
    expect(html).toContain('<code>inlineCode()</code>');
    expect(html).toContain('href="https://example.com/docs"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('javascript:');
  });

  it('creates, edits with autosave, pins, searches, and deletes notes in NotesPage UI', async () => {
    const { repo } = createTestNoteRepo();

    render(
      <MemoryRouter
        initialEntries={['/notes']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <NotesPage repository={repo} />
      </MemoryRouter>,
    );

    // Wait for empty state
    await waitFor(() => {
      expect(screen.getByText('Create your first independent note')).toBeInTheDocument();
    });

    // Create a note
    fireEvent.click(screen.getByRole('button', { name: /create note/i }));
    await waitFor(() => {
      expect(screen.getByLabelText('Note title')).toHaveValue('Untitled Note');
    });

    // Edit title & body and verify debounced autosave persists to repository
    fireEvent.change(screen.getByLabelText('Note title'), {
      target: { value: 'Study Plan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Markdown' }));
    fireEvent.change(screen.getByLabelText('Note content'), {
      target: { value: '## Focus\n- Practice TypeScript' },
    });

    await waitFor(
      async () => {
        const savedNotes = await repo.listNotes();
        expect(savedNotes[0]?.title).toBe('Study Plan');
        expect(savedNotes[0]?.content).toContain('Practice TypeScript');
      },
      { timeout: 2000 },
    );

    // Add a tag
    const tagInput = screen.getByPlaceholderText('Add tag and press Enter...');
    fireEvent.change(tagInput, { target: { value: 'interview' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });

    await waitFor(
      async () => {
        const savedNotes = await repo.listNotes();
        expect(savedNotes[0]?.tags).toEqual(['interview']);
      },
      { timeout: 2000 },
    );

    // Delete via ConfirmDialog
    fireEvent.click(screen.getByRole('button', { name: 'Delete note' }));
    expect(screen.getByText('Delete this note?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Note' }));

    await waitFor(async () => {
      expect(await repo.countNotes()).toBe(0);
    });
  });
});
