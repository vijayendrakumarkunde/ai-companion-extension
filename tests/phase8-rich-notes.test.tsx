import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatGptAdapter } from '../src/adapters/chatgpt';
import { captureImageElementToDataUrl } from '../src/content/imageCapture';
import {
  clearInjectedImageButtons,
  reconcileImageSaveButtons,
  showSaveImageToNoteModal,
} from '../src/content/shadowUi';
import { MemoryStoreDriver } from '../src/core/storage/indexedDb';
import {
  blobToDataUrl,
  dataUrlToImageBlob,
  NoteImageRepository,
} from '../src/core/storage/repositories/noteImageRepository';
import { NoteRepository } from '../src/core/storage/repositories/noteRepository';
import { WorkspaceBackupService } from '../src/core/services/workspaceBackup';
import {
  buildNoteImageMarkdown,
  editorElementToMarkdown,
  extractReferencedImageIds,
  parseMarkdownToRichBlocks,
  serializeRichBlocksToMarkdown,
  stripImageTokensForSnippet,
  textMarkdownToSafeEditorHtml,
} from '../src/core/utils/richText';
import { NotesPage } from '../src/dashboard/pages/NotesPage';
import type {
  Capsule,
  CapsuleVersion,
  Checkpoint,
  Note,
  NoteCategory,
  NoteImageRecord,
  Project,
} from '../src/types/models';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_WEBP_DATA_URL =
  'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';

function createIsolatedNoteRepo() {
  const noteStore = new MemoryStoreDriver<Note>();
  const categoryStore = new MemoryStoreDriver<NoteCategory>();
  const imageStore = new MemoryStoreDriver<NoteImageRecord>();
  const repo = new NoteRepository(noteStore, categoryStore, imageStore);
  return { repo, noteStore, categoryStore, imageStore };
}

describe('Phase 8: Rich Media Notes, Blob Storage & ChatGPT Image Capture', () => {
  const originalCreateObjectUrl = URL.createObjectURL;
  const originalRevokeObjectUrl = URL.revokeObjectURL;

  beforeEach(() => {
    let urlCounter = 0;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn((blob: Blob) => `blob:mock/${++urlCounter}-${blob.size}`),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    clearInjectedImageButtons();
    document.body.innerHTML = '';
    const overlay = document.getElementById('ai-companion-overlay-root');
    if (overlay) overlay.remove();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: originalCreateObjectUrl,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: originalRevokeObjectUrl,
    });
  });

  it('parses and serializes rich text blocks with headings, formatting, lists, and multiple images', () => {
    const sourceMd = [
      '# Architecture Notes',
      '',
      'Summary with **bold** and *italic* details.',
      '',
      '![Diagram one](aic-image://img-1)',
      '',
      '- Bullet item A',
      '- Bullet item B',
      '',
      '1. Step one',
      '2. Step two',
      '',
      '![Diagram two](aic-image://img-2)',
    ].join('\n');

    const blocks = parseMarkdownToRichBlocks(sourceMd);
    expect(blocks.filter((b) => b.type === 'image').map((b) => b.imageId)).toEqual([
      'img-1',
      'img-2',
    ]);

    const rebuilt = serializeRichBlocksToMarkdown(blocks);
    expect(extractReferencedImageIds(rebuilt)).toEqual(['img-1', 'img-2']);
    expect(rebuilt).toContain('# Architecture Notes');
    expect(rebuilt).toContain('**bold**');
    expect(rebuilt).toContain('*italic*');
    expect(stripImageTokensForSnippet(rebuilt)).not.toContain('aic-image://');

    const safeHtml = textMarkdownToSafeEditorHtml('## Section\n\nText **strong** and *em*\n\n- One\n- Two');
    const holder = document.createElement('div');
    const parsed = new DOMParser().parseFromString(safeHtml, 'text/html');
    holder.replaceChildren(...Array.from(parsed.body.childNodes));
    const roundTripped = editorElementToMarkdown(holder);
    expect(roundTripped).toContain('## Section');
    expect(roundTripped).toContain('**strong**');
    expect(roundTripped).toContain('*em*');
    expect(roundTripped).toContain('- One');
  });

  it('persists actual PNG/WEBP image Blobs in IndexedDB store across simulated restarts and prunes orphans', async () => {
    const { repo, noteStore, categoryStore, imageStore } = createIsolatedNoteRepo();

    const { blob: pngBlob, mimeType } = dataUrlToImageBlob(TINY_PNG_DATA_URL);
    expect(mimeType).toBe('image/png');
    expect(pngBlob.type).toBe('image/png');
    expect(pngBlob.size).toBeGreaterThan(0);

    const savedPng = await repo.imageRepository.saveImageFromDataUrl({
      dataUrl: TINY_PNG_DATA_URL,
      fileName: 'diagram.png',
      width: 512,
      height: 512,
      sourcePlatform: 'chatgpt',
      sourceUrl: 'https://chatgpt.com/c/test-chat',
    });

    const webpRecord = await repo.imageRepository.saveImageFromDataUrl({
      dataUrl: TINY_WEBP_DATA_URL,
      fileName: 'chart.webp',
    });

    await expect(
      repo.imageRepository.saveImageBlob({
        blob: new Blob(['<svg></svg>'], { type: 'image/svg+xml' }),
        fileName: 'unsafe.svg',
      })
    ).rejects.toThrow();

    const note = await repo.appendImageToNote({
      newNoteTitle: 'Visual Architecture Note',
      newNoteCategory: 'Projects',
      imageId: savedPng.id,
      caption: 'Generated flow diagram',
    });

    expect(note.imageIds).toEqual([savedPng.id]);
    expect(note.content).toContain(buildNoteImageMarkdown(savedPng.id, 'Generated flow diagram'));

    const noteWithTwo = await repo.appendImageToNote({
      noteId: note.id,
      imageId: webpRecord.id,
      caption: 'Secondary chart',
    });
    expect(noteWithTwo.imageIds).toEqual([savedPng.id, webpRecord.id]);

    // Simulate extension popup/dashboard reopen against the same backing store
    const reopenedRepo = new NoteRepository(noteStore, categoryStore, imageStore);
    const reloadedNote = await reopenedRepo.getNoteById(note.id);
    expect(reloadedNote?.imageIds).toEqual([savedPng.id, webpRecord.id]);

    const reloadedImg = await reopenedRepo.imageRepository.getImageById(savedPng.id);
    expect(reloadedImg).not.toBeNull();
    expect(reloadedImg?.blob).toBeInstanceOf(Blob);
    expect(await blobToDataUrl(reloadedImg!.blob)).toContain('data:image/png;base64,');

    // Removing one image from note content prunes only that orphan blob
    await reopenedRepo.updateNote(note.id, {
      content: buildNoteImageMarkdown(webpRecord.id, 'Secondary chart'),
    });
    expect(await reopenedRepo.imageRepository.getImageById(savedPng.id)).toBeNull();
    expect(await reopenedRepo.imageRepository.getImageById(webpRecord.id)).not.toBeNull();

    // Deleting note prunes remaining owned blobs
    await reopenedRepo.deleteNote(note.id);
    expect(await reopenedRepo.imageRepository.countImages()).toBe(0);
  });

  it('supports rich editing, image upload, reordering, fullscreen preview, and manual Save confirmation in NotesPage', async () => {
    const { repo } = createIsolatedNoteRepo();

    render(
      <MemoryRouter>
        <NotesPage repository={repo} />
      </MemoryRouter>
    );

    await screen.findByRole('button', { name: /New Note/i });
    fireEvent.click(screen.getByRole('button', { name: /New Note/i }));

    const titleInput = await screen.findByPlaceholderText(/Note title/i);
    fireEvent.change(titleInput, { target: { value: 'Placement Study Note' } });

    const uploadInput = screen.getByLabelText('Upload image attachment') as HTMLInputElement;
    const pngFile = new File([dataUrlToImageBlob(TINY_PNG_DATA_URL).blob], 'first.png', {
      type: 'image/png',
    });
    const jpgFile = new File([dataUrlToImageBlob(TINY_PNG_DATA_URL).blob], 'second.jpg', {
      type: 'image/jpeg',
    });

    await act(async () => {
      fireEvent.change(uploadInput, { target: { files: [pngFile, jpgFile] } });
    });

    await waitFor(
      () => {
        expect(screen.getAllByLabelText('Preview image in full screen')).toHaveLength(2);
      },
      { timeout: 4000 }
    );

    const getOrderedImageNames = () =>
      Array.from(document.querySelectorAll('[data-note-image-id]')).map((el) => el.textContent ?? '');

    expect(getOrderedImageNames()[0]).toContain('first.png');
    expect(getOrderedImageNames()[1]).toContain('second.jpg');

    // Reposition second image up
    const moveUpButtons = screen.getAllByLabelText('Move image up');
    fireEvent.click(moveUpButtons[1]!);

    await waitFor(() => {
      expect(getOrderedImageNames()[0]).toContain('second.jpg');
      expect(getOrderedImageNames()[1]).toContain('first.png');
    });

    // Open and close full-screen image preview lightbox
    const previewButtons = screen.getAllByLabelText('Preview image in full screen');
    fireEvent.click(previewButtons[0]!);
    const closeLightbox = await screen.findByLabelText('Close full-screen preview');
    expect(closeLightbox).toBeInTheDocument();
    fireEvent.click(closeLightbox);
    await waitFor(() => {
      expect(screen.queryByLabelText('Close full-screen preview')).not.toBeInTheDocument();
    });

    // Remove one image
    const removeButtons = screen.getAllByLabelText('Remove image');
    fireEvent.click(removeButtons[0]!);
    await waitFor(() => {
      expect(screen.getAllByLabelText('Preview image in full screen')).toHaveLength(1);
    });

    // Click explicit manual Save button and verify confirmation notice
    const saveButton = screen.getByLabelText('Save note');
    await act(async () => {
      fireEvent.click(saveButton);
    });

    await waitFor(() => {
      expect(screen.getByText(/Note saved to local workspace/i)).toBeInTheDocument();
    });
  });

  it('detects ChatGPT generated images, captures binary data, injects Save to Notes button, and saves via modal', async () => {
    window.history.replaceState({}, '', '/c/67b890abcdef');

    document.body.innerHTML = `
      <main>
        <article data-testid="conversation-turn-2">
          <div data-message-author-role="assistant">
            <img id="avatar-icon" src="${TINY_PNG_DATA_URL}" alt="ChatGPT avatar" />
            <div class="generated-image-frame">
              <img id="gen-img" src="${TINY_PNG_DATA_URL}" alt="Generated system diagram" />
            </div>
          </div>
        </article>
      </main>
    `;

    const avatar = document.getElementById('avatar-icon') as HTMLImageElement;
    Object.defineProperty(avatar, 'complete', { value: true, configurable: true });
    Object.defineProperty(avatar, 'naturalWidth', { value: 32, configurable: true });
    Object.defineProperty(avatar, 'naturalHeight', { value: 32, configurable: true });
    avatar.getBoundingClientRect = () =>
      ({ width: 32, height: 32, top: 0, left: 0, right: 32, bottom: 32 } as DOMRect);

    const genImg = document.getElementById('gen-img') as HTMLImageElement;
    Object.defineProperty(genImg, 'complete', { value: true, configurable: true });
    Object.defineProperty(genImg, 'naturalWidth', { value: 1024, configurable: true });
    Object.defineProperty(genImg, 'naturalHeight', { value: 1024, configurable: true });
    genImg.getBoundingClientRect = () =>
      ({ width: 512, height: 512, top: 20, left: 20, right: 532, bottom: 532 } as DOMRect);

    const detected = chatGptAdapter.getGeneratedImages();
    expect(detected).toHaveLength(1);
    expect(detected[0]?.element).toBe(genImg);
    expect(detected[0]?.alt).toBe('Generated system diagram');

    const captured = await captureImageElementToDataUrl(genImg);
    expect(captured.ok).toBe(true);
    if (captured.ok) {
      expect(captured.dataUrl).toContain('data:image/png;base64,');
      expect(captured.width).toBe(1024);
    }

    const onToolbarClick = vi.fn();
    reconcileImageSaveButtons(detected, onToolbarClick);

    const hostWrap = document.querySelector('[data-ai-companion-img-btn="true"]');
    expect(hostWrap).not.toBeNull();
    const shadowHost = hostWrap?.firstElementChild as HTMLElement;
    const btn = shadowHost?.shadowRoot?.querySelector('button.aic-btn') as HTMLButtonElement;
    expect(btn?.textContent).toContain('Save to Notes');
    btn.click();
    expect(onToolbarClick).toHaveBeenCalledTimes(1);

    const onSave = vi.fn(async () => ({
      ok: true as const,
      noteId: 'note-1',
      noteTitle: 'Existing Note',
    }));
    showSaveImageToNoteModal({
      initialCapture: captured,
      imageAlt: 'Generated system diagram',
      imageSrc: genImg.src,
      conversationTitle: 'System Architecture Session',
      notes: [{ id: 'note-1', title: 'Existing Note', category: 'Projects' }],
      categories: ['Projects', 'Research'],
      onSave,
      onOpenNote: vi.fn(),
    });

    const overlay = document.getElementById('ai-companion-overlay-root');
    const sr = overlay?.shadowRoot;
    expect(sr).not.toBeNull();

    const saveModalBtn = sr?.querySelector('button.aic-btn-primary') as HTMLButtonElement;
    expect(saveModalBtn).not.toBeNull();
    expect(saveModalBtn.textContent).toContain('Save Image to Note');
    await act(async () => {
      saveModalBtn.click();
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        dataUrl: TINY_PNG_DATA_URL,
        caption: 'Generated system diagram',
        noteId: 'note-1',
      })
    );
  });

  it('preserves binary noteImages Blobs across WorkspaceBackupService export and restore', async () => {
    const noteStore = new MemoryStoreDriver<Note>();
    const categoryStore = new MemoryStoreDriver<NoteCategory>();
    const imageStore = new MemoryStoreDriver<NoteImageRecord>();

    const backupService = new WorkspaceBackupService({
      checkpoints: new MemoryStoreDriver<Checkpoint>(),
      notes: noteStore,
      noteCategories: categoryStore,
      noteImages: imageStore,
      capsules: new MemoryStoreDriver<Capsule>(),
      capsuleVersions: new MemoryStoreDriver<CapsuleVersion>(),
      projects: new MemoryStoreDriver<Project>(),
    });

    const noteRepo = new NoteRepository(noteStore, categoryStore, imageStore);
    const imgRepo = new NoteImageRepository(imageStore);

    const imgRecord = await imgRepo.saveImageFromDataUrl({
      dataUrl: TINY_PNG_DATA_URL,
      fileName: 'backup-check.png',
    });
    const note = await noteRepo.appendImageToNote({
      newNoteTitle: 'Backed Up Rich Note',
      imageId: imgRecord.id,
      caption: 'Persisted image',
    });

    const exported = await backupService.exportBackupBundle();
    expect(exported.noteImages).toHaveLength(1);
    expect(exported.noteImages?.[0]?.id).toBe(imgRecord.id);
    expect(exported.noteImages?.[0]?.dataUrl).toContain('data:image/png;base64,');

    const stats = await backupService.getStorageStats();
    expect(stats.noteImages).toBe(1);
    expect(stats.estimatedBytes).toBeGreaterThan(0);

    await noteRepo.deleteNote(note.id);
    expect(await imgRepo.countImages()).toBe(0);

    const restoreResult = await backupService.importBackupJson(
      JSON.stringify(exported),
      'replace'
    );
    expect(restoreResult.importedCounts.noteImages).toBe(1);

    const restoredImage = await imgRepo.getImageById(imgRecord.id);
    expect(restoredImage).not.toBeNull();
    expect(restoredImage?.blob).toBeInstanceOf(Blob);
    expect(await blobToDataUrl(restoredImage!.blob)).toContain('data:image/png;base64,');
  });
});
