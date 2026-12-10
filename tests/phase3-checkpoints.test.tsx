import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
  defaultLocateCheckpoint,
  findTextRangeInElement,
  refineLocatedElement,
  scrollElementIntoExactView,
} from '@/adapters/base';
import { chatGptAdapter } from '@/adapters/chatgpt';
import {
  hideSelectionCheckpointPill,
  mountFloatingDock,
  reconcileCheckpointButtons,
  removeFloatingDock,
  showJumpFallbackCard,
  showSelectionCheckpointPill,
  startPickAnywhereMode,
  stopPickAnywhereMode,
} from '@/content/shadowUi';
import {
  computeMessageFingerprint,
  locateBestMatchingMessage,
} from '@/core/services/fingerprint';
import { MemoryStoreDriver } from '@/core/storage/indexedDb';
import { CheckpointRepository } from '@/core/storage/repositories/checkpointRepository';
import { CheckpointsPage } from '@/dashboard/pages/CheckpointsPage';
import type { Checkpoint } from '@/types/models';

function createTestCheckpointRepo() {
  const store = new MemoryStoreDriver<Checkpoint>();
  return {
    store,
    repo: new CheckpointRepository(store),
  };
}

function setLocationUrl(url: string) {
  Object.defineProperty(window, 'location', {
    writable: true,
    value: new URL(url),
  });
}

describe('Phase 3 — Message Checkpoints, Fingerprinting, and ChatGPT Adapter', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.title = 'ChatGPT';
    setLocationUrl('https://chatgpt.com/c/conv-101');
  });

  it('computes deterministic fingerprints and disambiguates identical messages using context without guessing wrong messages', () => {
    const fp1 = computeMessageFingerprint('user', 'continue\r\n  please');
    const fp2 = computeMessageFingerprint('user', 'continue please');
    const fpAssistant = computeMessageFingerprint('assistant', 'continue please');

    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fpAssistant);

    const messages = [
      { role: 'user' as const, content: 'Design database schema', index: 0, contextAfter: 'Sure, here is SQL.' },
      { role: 'assistant' as const, content: 'Sure, here is SQL.', index: 1, contextBefore: 'Design database schema', contextAfter: 'continue' },
      { role: 'user' as const, content: 'continue', index: 2, contextBefore: 'Sure, here is SQL.', contextAfter: 'Here are indexes.' },
      { role: 'assistant' as const, content: 'Here are indexes.', index: 3, contextBefore: 'continue', contextAfter: 'continue' },
      { role: 'user' as const, content: 'continue', index: 4, contextBefore: 'Here are indexes.', contextAfter: 'Here are migrations.' },
    ];

    // Disambiguates second "continue" via surrounding context
    const located = locateBestMatchingMessage(messages, {
      role: 'user',
      content: 'continue',
      messageIndex: 4,
      messageFingerprint: computeMessageFingerprint('user', 'continue'),
      context: { before: 'Here are indexes.', after: 'Here are migrations.' },
    });
    expect(located.found).toBe(true);
    if (located.found) {
      expect(located.index).toBe(4);
    }

    // Never falls back to index 1 when message at index 1 changed completely
    const missing = locateBestMatchingMessage(messages, {
      role: 'assistant',
      content: 'Completely deleted message that no longer exists in thread',
      messageIndex: 1,
      messageFingerprint: computeMessageFingerprint(
        'assistant',
        'Completely deleted message that no longer exists in thread',
      ),
    });
    expect(missing.found).toBe(false);
    if (!missing.found) {
      expect(missing.reason).toBe('MESSAGE_NOT_FOUND');
    }
  });

  it('handles Checkpoint CRUD, prevents duplicates across chatgpt.com/chat.openai.com, and tracks platform counts', async () => {
    const { repo } = createTestCheckpointRepo();

    const saved = await repo.createCheckpoint({
      content: 'Use IndexedDB for large collections and chrome.storage.local for settings.',
      role: 'assistant',
      platform: 'chatgpt',
      conversationTitle: 'Extension Architecture',
      conversationUrl: 'https://chatgpt.com/c/arch-99?model=gpt-4o',
      messageIndex: 3,
      context: { before: 'How should I store notes?', after: 'Makes sense!' },
      tags: ['Architecture', 'indexeddb', 'architecture'],
    });
    expect(saved.status).toBe('created');
    expect(saved.checkpoint.tags).toEqual(['Architecture', 'indexeddb']);
    expect(saved.checkpoint.conversationUrl).toBe('https://chatgpt.com/c/arch-99');

    // Same message on legacy chat.openai.com alias with whitespace difference -> duplicate blocked
    const dup = await repo.createCheckpoint({
      content: 'Use IndexedDB for large collections and   chrome.storage.local for settings.',
      role: 'assistant',
      platform: 'chatgpt',
      conversationUrl: 'https://chat.openai.com/c/arch-99',
      messageIndex: 3,
    });
    expect(dup.status).toBe('duplicate');
    expect(dup.checkpoint.id).toBe(saved.checkpoint.id);
    expect(await repo.countCheckpoints()).toBe(1);

    // Update title & pin
    const updated = await repo.updateCheckpoint(saved.checkpoint.id, {
      title: 'Storage Architecture Decision',
      pinned: true,
    });
    expect(updated.title).toBe('Storage Architecture Decision');
    expect(updated.pinned).toBe(true);

    const counts = await repo.getPlatformCounts();
    expect(counts.chatgpt).toBe(1);
    expect(counts.gemini).toBe(0);

    await repo.deleteCheckpoint(saved.checkpoint.id);
    expect(await repo.countCheckpoints()).toBe(0);
  });

  it('extracts ChatGPT messages, title, composer insertion (no auto-submit), and locates/rejects checkpoints on DOM fixtures', () => {
    document.title = 'TypeScript Architecture | ChatGPT';
    document.body.innerHTML = `
      <nav><a aria-current="page" href="/c/conv-101">TypeScript Architecture</a></nav>
      <main>
        <article data-testid="conversation-turn-1">
          <div data-message-author-role="user">
            <div class="whitespace-pre-wrap">Explain Manifest V3 service workers.</div>
          </div>
        </article>
        <article data-testid="conversation-turn-2">
          <div data-message-author-role="assistant">
            <div class="markdown">
              <p>MV3 service workers are event-driven and replace persistent background pages.</p>
              <button data-testid="copy-turn-action-button">Copy</button>
            </div>
          </div>
        </article>
        <form id="chat-form">
          <div id="prompt-textarea" contenteditable="true" role="textbox"></div>
          <button type="submit" id="send-btn">Send</button>
        </form>
      </main>
    `;

    let formSubmitted = false;
    document.getElementById('chat-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      formSubmitted = true;
    });

    const meta = chatGptAdapter.getConversationMeta();
    expect(meta.title).toBe('TypeScript Architecture');
    expect(meta.conversationId).toBe('conv-101');

    const messages = chatGptAdapter.getMessages();
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[0]?.content).toBe('Explain Manifest V3 service workers.');
    expect(messages[1]?.role).toBe('assistant');
    // Copy button chrome is excluded from extracted text
    expect(messages[1]?.content).toBe(
      'MV3 service workers are event-driven and replace persistent background pages.',
    );

    // Safe composer insertion without submitting
    const insertRes = chatGptAdapter.insertIntoComposer('Line 1\nLine 2');
    expect(insertRes.ok).toBe(true);
    expect(formSubmitted).toBe(false);
    expect(document.getElementById('prompt-textarea')?.textContent).toContain('Line 1');

    // Locate matching checkpoint
    const targetMsg = messages[1]!;
    const locateOk = chatGptAdapter.locateCheckpoint({
      checkpointId: 'cp_1',
      platform: 'chatgpt',
      conversationUrl: 'https://chatgpt.com/c/conv-101',
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: targetMsg.fingerprint,
      content: targetMsg.content,
    });
    expect(locateOk.found).toBe(true);

    // Reject jump when conversation URL differs
    const locateWrongConv = chatGptAdapter.locateCheckpoint({
      checkpointId: 'cp_1',
      platform: 'chatgpt',
      conversationUrl: 'https://chatgpt.com/c/other-chat-999',
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: targetMsg.fingerprint,
      content: targetMsg.content,
    });
    expect(locateWrongConv.found).toBe(false);
    if (!locateWrongConv.found) {
      expect(locateWrongConv.reason).toBe('CONVERSATION_MISMATCH');
    }

    // Reconcile Shadow DOM buttons cleanly
    const savedSet = new Set<string>([targetMsg.fingerprint]);
    reconcileCheckpointButtons(messages, savedSet, async () => {});
    const injectedRows = document.querySelectorAll('[data-ai-companion-btn]');
    expect(injectedRows).toHaveLength(2);
    // Ensure re-running text extraction ignores our injected Shadow DOM button label
    expect(chatGptAdapter.getMessages()[1]?.content).toBe(targetMsg.content);

    // Fallback card renders cleanly in Shadow DOM
    showJumpFallbackCard(
      {
        checkpointId: 'cp_1',
        conversationUrl: 'https://chatgpt.com/c/other-chat-999',
        platform: 'chatgpt',
        role: 'assistant',
        messageIndex: 1,
        messageFingerprint: targetMsg.fingerprint,
        contentPreview: targetMsg.content,
        fullContent: targetMsg.content,
        context: {},
        requestedAt: Date.now(),
      },
      'Original conversation unavailable.',
      () => {},
    );
    const overlay = document.getElementById('ai-companion-overlay-root');
    expect(overlay?.shadowRoot?.textContent).toContain('Checkpoint Fallback View');
    expect(overlay?.shadowRoot?.textContent).toContain('MV3 service workers are event-driven');
  });

  it('detects ChatGPT turns even when data-message-author-role is absent using structural fallbacks', () => {
    document.body.innerHTML = `
      <main>
        <article data-testid="conversation-turn-1">
          <div class="whitespace-pre-wrap">Best places near Hyderabad?</div>
        </article>
        <article data-testid="conversation-turn-2">
          <div class="markdown"><p>Mahavir Harina Vanasthali National Park is a top spot.</p></div>
        </article>
      </main>
    `;
    const messages = chatGptAdapter.getMessages();
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[0]?.content).toBe('Best places near Hyderabad?');
    expect(messages[1]?.role).toBe('assistant');
    expect(messages[1]?.content).toContain('Mahavir Harina Vanasthali National Park');
  });

  it('handles missing ChatGPT selectors gracefully without throwing', () => {
    document.body.innerHTML = '<main><p>Changed layout</p></main>';
    const caps = chatGptAdapter.getCapabilities();
    expect(caps.canDetectMessages).toBe(false);
    expect(caps.canDetectComposer).toBe(false);
    expect(caps.missingSelectors).toContain('conversation-messages');
    expect(caps.missingSelectors).toContain('message-composer');

    const insertRes = chatGptAdapter.insertIntoComposer('Hello');
    expect(insertRes.ok).toBe(false);
    if (!insertRes.ok) {
      expect(insertRes.reason).toBe('COMPOSER_NOT_FOUND');
    }
  });

  it('edits, tags, filters, falls back on Jump, and deletes checkpoints in CheckpointsPage UI', async () => {
    const { repo } = createTestCheckpointRepo();
    const saved = await repo.createCheckpoint({
      title: 'Original Title',
      content: 'Important answer about React StrictMode.',
      role: 'assistant',
      platform: 'chatgpt',
      conversationTitle: 'React Debugging',
      conversationUrl: 'https://chatgpt.com/c/react-123',
      messageIndex: 2,
      context: { before: 'Why did effect run twice?' },
    });

    render(
      <MemoryRouter
        initialEntries={['/checkpoints']}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <CheckpointsPage
          repository={repo}
          onJumpOverride={async () => ({
            ok: false,
            located: false,
            fallbackReason: 'MESSAGE_NOT_FOUND',
            message: 'Simulated unavailable conversation.',
          })}
        />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Original Title')).toBeInTheDocument();
    });

    // Edit title
    const titleInput = screen.getByLabelText('Checkpoint title');
    fireEvent.change(titleInput, { target: { value: 'React Effect Behaviour' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Title' }));

    await waitFor(async () => {
      const reloaded = await repo.getCheckpointById(saved.checkpoint.id);
      expect(reloaded?.title).toBe('React Effect Behaviour');
    });

    // Jump to Message triggers graceful fallback dialog
    fireEvent.click(screen.getByRole('button', { name: /jump to message/i }));
    await waitFor(() => {
      expect(screen.getByText('Saved Checkpoint Fallback')).toBeInTheDocument();
      expect(screen.getByText('Simulated unavailable conversation.')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByLabelText('Close fallback dialog'));

    // Delete checkpoint via confirmation dialog
    fireEvent.click(screen.getByRole('button', { name: 'Delete checkpoint' }));
    expect(screen.getByText('Delete this checkpoint?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Checkpoint' }));

    await waitFor(async () => {
      expect(await repo.countCheckpoints()).toBe(0);
    });
  });

  it('locates saved selection excerpts via unique substring containment and rejects ambiguous matches', () => {
    const candidates = [
      {
        index: 0,
        role: 'user' as const,
        content: 'How should we filter the ABAP CDS view for active bookings?',
      },
      {
        index: 1,
        role: 'assistant' as const,
        content:
          'To optimize your CDS view, add a WHERE status = "A" clause inside the projection.',
      },
    ];

    // Unique excerpt selected inside a longer AI response
    const excerptMatch = locateBestMatchingMessage(candidates, {
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: computeMessageFingerprint(
        'assistant',
        'add a WHERE status = "A" clause',
      ),
      content: 'add a WHERE status = "A" clause',
    });

    expect(excerptMatch.found).toBe(true);
    if (excerptMatch.found) {
      expect(excerptMatch.strategy).toBe('excerpt-containment');
      expect(excerptMatch.index).toBe(1);
    }

    // Ambiguous excerpt present in two identical messages equidistant from saved index without context cues must be refused
    const duplicateCandidates = [
      {
        index: 0,
        role: 'assistant' as const,
        content: 'Always verify WHERE status = "A" before activation.',
      },
      {
        index: 2,
        role: 'assistant' as const,
        content: 'Always verify WHERE status = "A" before activation.',
      },
    ];

    const ambiguous = locateBestMatchingMessage(duplicateCandidates, {
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: computeMessageFingerprint('assistant', 'verify WHERE status = "A"'),
      content: 'verify WHERE status = "A"',
    });

    expect(ambiguous.found).toBe(false);
    if (!ambiguous.found) {
      expect(ambiguous.reason).toBe('AMBIGUOUS_MATCH');
    }
  });

  it('detects ChatGPT markdown blocks in Tier 4 fallback even without article turn wrappers', () => {
    document.body.innerHTML = `
      <main>
        <div class="user-message-bubble">Explain ABAP flight summary</div>
        <div class="prose markdown-body"><p>For efficiency, you can restrict the CDS view by airline ID.</p></div>
      </main>
    `;

    const messages = chatGptAdapter.getMessages();
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[0]?.content).toContain('Explain ABAP flight summary');
    expect(messages[1]?.role).toBe('assistant');
    expect(messages[1]?.content).toContain('restrict the CDS view by airline ID');
  });

  it('renders selection pill, floating dock, and interactive click-anywhere picker cleanly', () => {
    document.body.innerHTML = `
      <div id="chat-container">
        <div class="response-card">
          <p id="target-p">Important deployment checklist step for Cloud Run.</p>
        </div>
        <textarea id="composer">Should not be picked</textarea>
      </div>
    `;

    let selectionSaved = false;
    showSelectionCheckpointPill(
      {
        top: 120,
        left: 80,
        right: 260,
        bottom: 140,
        width: 180,
        height: 20,
        x: 80,
        y: 120,
        toJSON: () => ({}),
      } as DOMRect,
      () => {
        selectionSaved = true;
      },
    );

    const shadow = document.getElementById('ai-companion-overlay-root')?.shadowRoot;
    expect(shadow).not.toBeNull();
    const selBtn = shadow?.querySelector('.aic-selection-pill') as HTMLButtonElement | null;
    expect(selBtn).not.toBeNull();
    expect(selBtn?.textContent).toContain('Save Checkpoint');
    selBtn?.click();
    expect(selectionSaved).toBe(true);
    hideSelectionCheckpointPill();

    let dockPickClicked = false;
    mountFloatingDock({
      pickActive: false,
      onTogglePick: () => {
        dockPickClicked = true;
      },
      onOpenDashboard: () => {},
    });
    const dockBtn = shadow?.querySelector('.aic-dock-btn') as HTMLButtonElement | null;
    expect(dockBtn?.textContent).toContain('Pick Checkpoint');
    dockBtn?.click();
    expect(dockPickClicked).toBe(true);

    let pickedEl: HTMLElement | null = null;
    let canceled = false;
    startPickAnywhereMode({
      onPick: (el) => {
        pickedEl = el;
      },
      onCancel: () => {
        canceled = true;
      },
    });

    expect(shadow?.querySelector('.aic-pick-banner')).not.toBeNull();

    // Clicking inside textarea should cancel rather than checkpoint the composer
    const composer = document.getElementById('composer') as HTMLTextAreaElement;
    fireEvent.click(composer);
    expect(pickedEl).toBeNull();
    expect(canceled).toBe(true);

    // Re-enter pick mode and click a real paragraph block
    pickedEl = null;
    canceled = false;
    startPickAnywhereMode({
      onPick: (el) => {
        pickedEl = el;
      },
      onCancel: () => {
        canceled = true;
      },
    });

    const targetParagraph = document.getElementById('target-p') as HTMLParagraphElement;
    fireEvent.click(targetParagraph);
    expect(pickedEl).toBe(targetParagraph);
    expect(shadow?.querySelector('.aic-pick-banner')).toBeNull();

    // Escape cancels pick mode cleanly
    startPickAnywhereMode({
      onPick: () => {},
      onCancel: () => {
        canceled = true;
      },
    });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(canceled).toBe(true);
    expect(shadow?.querySelector('.aic-pick-banner')).toBeNull();

    stopPickAnywhereMode();
    removeFloatingDock();
    document.getElementById('ai-companion-overlay-root')?.remove();
  });

  it('refines turn-level matches down to the exact nested paragraph or code block for Jump to Message', () => {
    setLocationUrl('https://chatgpt.com/c/abap-jump-precision');
    document.body.innerHTML = `
      <main>
        <article data-testid="conversation-turn-1" data-message-author-role="user">
          <div class="whitespace-pre-wrap">How do I optimize the ABAP flight report?</div>
        </article>
        <article data-testid="conversation-turn-2" data-message-author-role="assistant">
          <div class="markdown">
            <p id="intro-p">You can improve database throughput in three key ways.</p>
            <p id="target-p">For efficiency, restrict the CDS view by airline carrier CARRID and active flight status.</p>
            <pre id="target-pre"><code>SELECT carrid, connid FROM sflight INTO TABLE @lt_flights WHERE carrid = @lv_carrid.</code></pre>
            <p id="outro-p">Finally, avoid SELECT inside nested loops.</p>
          </div>
        </article>
      </main>
    `;

    const excerpt = 'restrict the CDS view by airline carrier CARRID and active flight status';
    const result = chatGptAdapter.locateCheckpoint({
      checkpointId: 'cp-precise-p',
      platform: 'chatgpt',
      conversationUrl: 'https://chatgpt.com/c/abap-jump-precision',
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: computeMessageFingerprint('assistant', excerpt),
      content: excerpt,
    });

    expect(result.found).toBe(true);
    if (result.found) {
      expect(result.strategy).toBe('excerpt-containment');
      expect(result.message.element.id).toBe('target-p');
    }

    const codeResult = chatGptAdapter.locateCheckpoint({
      checkpointId: 'cp-precise-pre',
      platform: 'chatgpt',
      conversationUrl: 'https://chatgpt.com/c/abap-jump-precision',
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: computeMessageFingerprint(
        'assistant',
        'SELECT carrid, connid FROM sflight INTO TABLE @lt_flights',
      ),
      content: 'SELECT carrid, connid FROM sflight INTO TABLE @lt_flights',
    });

    expect(codeResult.found).toBe(true);
    if (codeResult.found) {
      expect(['PRE', 'CODE']).toContain(codeResult.message.element.tagName);
    }

    // Direct findTextRangeInElement ignores code fences and locates exact text range
    const targetP = document.getElementById('target-p') as HTMLElement;
    const range = findTextRangeInElement(targetP, 'CDS view by airline carrier CARRID');
    expect(range).not.toBeNull();
    expect(range?.toString()).toContain('CDS view by airline carrier CARRID');

    // Full-message target does not over-refine away from outer turn
    const turn2 = document.querySelector('[data-testid="conversation-turn-2"]') as HTMLElement;
    expect(refineLocatedElement(turn2, turn2.textContent ?? '')).toBe(turn2);
  });

  it('locates block-picked checkpoints outside standard message turns via DOM fallback and scrolls tall blocks to start', () => {
    const url = 'https://chatgpt.com/c/canvas-block-1';
    setLocationUrl(url);
    document.body.innerHTML = `
      <main>
        <section id="canvas-card">
          <h3>Deployment Verification Checklist</h3>
          <p id="unique-picked-block">Ensure IndexedDB schema version increments atomically during upgrade.</p>
        </section>
      </main>
    `;

    // No standard turn messages extracted -> DOM fallback finds exact unique picked paragraph
    const located = defaultLocateCheckpoint('chatgpt', url, [], {
      checkpointId: 'cp-dom-fallback',
      platform: 'chatgpt',
      conversationUrl: url,
      role: 'assistant',
      messageIndex: 0,
      messageFingerprint: computeMessageFingerprint(
        'assistant',
        'Ensure IndexedDB schema version increments atomically during upgrade.',
      ),
      content: 'Ensure IndexedDB schema version increments atomically during upgrade.',
    });

    expect(located.found).toBe(true);
    if (located.found) {
      expect(located.message.element.id).toBe('unique-picked-block');
    }

    // Tall element > 65% viewport scrolls to 'start' instead of centering middle of long message
    const tallEl = document.createElement('div');
    const tallSpy = vi.fn();
    tallEl.scrollIntoView = tallSpy;
    tallEl.getBoundingClientRect = () =>
      ({
        top: 0,
        left: 0,
        right: 500,
        bottom: 1800,
        width: 500,
        height: 1800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    scrollElementIntoExactView(tallEl, { behavior: 'auto' });
    expect(tallSpy).toHaveBeenCalledWith(
      expect.objectContaining({ block: 'start' }),
    );
  });
});
