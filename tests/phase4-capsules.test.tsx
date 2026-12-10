import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  buildCapsuleGenerationPrompt,
  formatCapsuleForTransfer,
  generateLocalCapsuleDraft,
  parseTranscriptText,
} from '@/core/services/capsuleBuilder';
import {
  ImportValidationError,
  validateCapsuleJsonImport,
  validateCapsuleMarkdownImport,
} from '@/core/security/importValidation';
import { MemoryStoreDriver } from '@/core/storage/indexedDb';
import { CapsuleRepository } from '@/core/storage/repositories/capsuleRepository';
import { CapsulesPage } from '@/dashboard/pages/CapsulesPage';
import type { Capsule, CapsuleVersion, Project } from '@/types/models';

function createTestCapsuleRepo() {
  const capsuleStore = new MemoryStoreDriver<Capsule>();
  const versionStore = new MemoryStoreDriver<CapsuleVersion>();
  const projectStore = new MemoryStoreDriver<Project>();
  return {
    capsuleStore,
    versionStore,
    projectStore,
    repo: new CapsuleRepository(capsuleStore, versionStore, projectStore),
  };
}

describe('Phase 4 — Conversation Capsules, Versioning, Import Validation & UI', () => {
  it('builds structured provider-assisted prompts and honest local drafts without inventing details', () => {
    const transcript = [
      'User: Build a React + TypeScript Chrome extension using IndexedDB in src/core/db.ts. Check https://developer.chrome.com/docs/extensions/mv3/',
      'Assistant: Confirmed using Manifest V3.\n```ts\nexport const DB_VERSION = 1;\n```\nShould we also add Vitest tests?',
    ].join('\n');

    const turns = parseTranscriptText(transcript);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.role).toBe('user');
    expect(turns[1]?.role).toBe('assistant');

    const promptRes = buildCapsuleGenerationPrompt(turns, 'detailed', {
      platform: 'chatgpt',
      title: 'MV3 Extension',
      partialWarning: 'Earlier turns scrolled out of view.',
    });
    expect(promptRes.prompt).toContain('DETAILED mode');
    expect(promptRes.prompt).toContain('Confirmed Decisions (vs. Suggestions)');
    expect(promptRes.prompt).toContain('Recommended Next Action for the Receiving AI');
    expect(promptRes.prompt).toContain('Earlier turns scrolled out of view.');

    const draft = generateLocalCapsuleDraft(turns, 'standard', {
      platform: 'chatgpt',
      title: 'MV3 Extension',
    });
    expect(draft.content).toContain('Context Disclosure:');
    expect(draft.content).toContain('src/core/db.ts');
    expect(draft.content).toContain('https://developer.chrome.com/docs/extensions/mv3/');
    expect(draft.content).toContain('export const DB_VERSION = 1;');
    expect(draft.content).toContain('React');
    expect(draft.content).toContain('IndexedDB');
  });

  it('validates JSON and Markdown capsule imports strictly and rejects malformed payloads', () => {
    expect(() => validateCapsuleJsonImport('')).toThrow(ImportValidationError);
    expect(() => validateCapsuleJsonImport('{invalid json')).toThrow(ImportValidationError);
    expect(() => validateCapsuleJsonImport('[{"title":"Missing content"}]')).toThrow(
      ImportValidationError,
    );

    const validJson = JSON.stringify({
      schemaVersion: 1,
      capsule: {
        title: 'Backend Migration',
        content: '## Main Objective\nMigrate REST endpoints.',
        sourcePlatform: 'claude',
        sourceConversationUrl: 'javascript:alert(1)',
        detailLevel: 'quick',
        tags: ['api', 123],
      },
    });

    const parsed = validateCapsuleJsonImport(validJson);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.sourcePlatform).toBe('claude');
    expect(parsed[0]?.sourceConversationUrl).toBeNull();
    expect(parsed[0]?.tags).toEqual(['api']);

    const mdParsed = validateCapsuleMarkdownImport(
      '# Auth Notes\n\nUse PKCE flow for OAuth.',
      'auth-notes.md',
    );
    expect(mdParsed.title).toBe('Auth Notes');
    expect(mdParsed.content).toContain('Use PKCE flow');
  });

  it('supports Capsule CRUD, projects, immutable version history, restore, duplicate, and export/import', async () => {
    const { repo } = createTestCapsuleRepo();

    const project = await repo.createProject('Portfolio Project');
    const created = await repo.createCapsule({
      title: 'Extension Phase 4',
      content: 'Version 1 summary of project decisions.',
      sourcePlatform: 'chatgpt',
      projectId: project.id,
      tags: ['React', 'MV3'],
      detailLevel: 'standard',
    });
    expect(created.version).toBe(1);

    // Metadata-only update does not create noisy version snapshots
    await repo.updateCapsule(created.id, { pinned: true });
    expect((await repo.listVersions(created.id)).length).toBe(1);

    // Content update increments version and records snapshot
    const v2 = await repo.updateCapsule(
      created.id,
      { content: 'Version 2 with updated IndexedDB schema.' },
      'Added IndexedDB details',
    );
    expect(v2.version).toBe(2);

    const versions = await repo.listVersions(created.id);
    expect(versions.map((v) => v.versionNumber)).toEqual([2, 1]);

    // Restore v1 -> creates v3 cleanly while preserving v1 and v2
    const v1Snapshot = versions.find((v) => v.versionNumber === 1)!;
    const v3 = await repo.restoreVersion(created.id, v1Snapshot.id);
    expect(v3.version).toBe(3);
    expect(v3.content).toBe('Version 1 summary of project decisions.');
    expect((await repo.listVersions(created.id)).length).toBe(3);

    // Transfer formatting explicitly discloses text-only context transfer
    const transfer = formatCapsuleForTransfer(v3);
    expect(transfer).toContain('explicit user-curated text context');
    expect(transfer).toContain('Version 1 summary of project decisions.');

    // Duplicate & JSON round-trip export/import
    const copy = await repo.duplicateCapsule(created.id);
    expect(copy.title).toBe('Extension Phase 4 (Copy)');
    expect(copy.version).toBe(1);

    const jsonBundle = await repo.exportCapsuleAsJson(created.id);
    const reimported = await repo.importCapsulesFromJson(jsonBundle);
    expect(reimported).toHaveLength(1);

    // Deleting project unassigns rather than deleting capsules
    await repo.deleteProject(project.id);
    expect((await repo.getCapsuleById(created.id))?.projectId).toBeNull();

    // Deleting capsule cleans up its version snapshots
    await repo.deleteCapsule(created.id);
    expect(await repo.listVersions(created.id)).toHaveLength(0);
  });

  it('creates a capsule from transcript, edits a new version, and restores older version in CapsulesPage UI', async () => {
    const { repo } = createTestCapsuleRepo();

    render(
      <MemoryRouter
        initialEntries={['/capsules']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <CapsulesPage repository={repo} />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Create your first Conversation Capsule')).toBeInTheDocument();
    });

    // Open Capsule Creator Modal
    fireEvent.click(screen.getByRole('button', { name: /create capsule/i }));
    expect(screen.getByRole('dialog', { name: 'Create Conversation Capsule' })).toBeInTheDocument();

    // Paste transcript and generate local structured draft
    fireEvent.change(screen.getByLabelText('Manual conversation transcript'), {
      target: {
        value: 'User: Build a TypeScript Vitest suite for Capsules.\nAssistant: Confirmed using MemoryStoreDriver.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: /generate local structured draft/i }));

    await waitFor(() => {
      expect(screen.getByLabelText('Capsule content editor')).not.toHaveValue('');
    });

    fireEvent.change(screen.getByLabelText('Capsule Title'), {
      target: { value: 'Capsules Test Plan' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Capsule' }));

    await waitFor(async () => {
      expect(await repo.countCapsules()).toBe(1);
    });
    expect(screen.getByRole('heading', { name: 'Capsules Test Plan' })).toBeInTheDocument();

    // Edit and save v2
    fireEvent.click(screen.getByRole('button', { name: /edit \/ new version/i }));
    fireEvent.change(screen.getByLabelText('Edit capsule content'), {
      target: { value: '## Main Objective\nUpdated v2 context.' },
    });
    fireEvent.change(screen.getByLabelText('Version change note'), {
      target: { value: 'Updated objective' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save New Version' }));

    await waitFor(() => {
      expect(screen.getByText('History (2)')).toBeInTheDocument();
    });

    // Open History and restore v1
    fireEvent.click(screen.getByRole('button', { name: /history \(2\)/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    expect(screen.getByText('Restore version v1?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Version' }));

    await waitFor(() => {
      expect(screen.getByText('History (3)')).toBeInTheDocument();
    });
  });
});
