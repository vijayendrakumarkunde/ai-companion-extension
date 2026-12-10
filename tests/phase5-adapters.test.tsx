import { beforeEach, describe, expect, it } from 'vitest';
import { claudeAdapter } from '@/adapters/claude';
import { geminiAdapter } from '@/adapters/gemini';
import { perplexityAdapter } from '@/adapters/perplexity';
import { getAdapterForUrl, listRegisteredAdapters } from '@/adapters/registry';

function setLocationUrl(url: string) {
  Object.defineProperty(window, 'location', {
    writable: true,
    value: new URL(url),
  });
}

describe('Phase 5 — Multi-Platform Adapters (Gemini, Claude, Perplexity)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.title = '';
  });

  it('registers all 4 adapters and routes URLs cleanly', () => {
    const all = listRegisteredAdapters();
    expect(all.map((a) => a.platform).sort()).toEqual([
      'chatgpt',
      'claude',
      'gemini',
      'perplexity',
    ]);

    expect(getAdapterForUrl('https://chatgpt.com/c/123')?.platform).toBe('chatgpt');
    expect(getAdapterForUrl('https://gemini.google.com/app/g42')?.platform).toBe('gemini');
    expect(getAdapterForUrl('https://claude.ai/chat/c99')?.platform).toBe('claude');
    expect(getAdapterForUrl('https://www.perplexity.ai/search/ai-companion')?.platform).toBe(
      'perplexity',
    );
    expect(getAdapterForUrl('https://perplexity.ai/search/abc')?.platform).toBe('perplexity');
    expect(getAdapterForUrl('https://github.com')).toBeNull();
  });

  it('GeminiAdapter extracts messages, title, inserts into Quill composer safely, and handles checkpoints & missing selectors', () => {
    setLocationUrl('https://gemini.google.com/app/gem-42');
    document.title = 'Study Guide - Google Gemini';
    document.body.innerHTML = `
      <div data-test-id="conversation-title">Algorithms Study Guide</div>
      <main>
        <user-query>
          <div class="query-text">Summarize Dijkstra shortest path.</div>
        </user-query>
        <model-response>
          <model-thoughts>Internal chain thoughts</model-thoughts>
          <message-content>
            <p>Dijkstra finds shortest paths from a source vertex in non-negative graphs.</p>
          </message-content>
          <message-actions><button>Copy</button></message-actions>
        </model-response>
        <form id="gem-form">
          <rich-textarea>
            <div class="ql-editor ql-blank" contenteditable="true" role="textbox"></div>
          </rich-textarea>
        </form>
      </main>
    `;

    let submitted = false;
    document.getElementById('gem-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      submitted = true;
    });

    const meta = geminiAdapter.getConversationMeta();
    expect(meta.title).toBe('Algorithms Study Guide');
    expect(meta.conversationId).toBe('gem-42');

    const messages = geminiAdapter.getMessages();
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[0]?.content).toBe('Summarize Dijkstra shortest path.');
    expect(messages[1]?.role).toBe('assistant');
    expect(messages[1]?.content).toBe(
      'Dijkstra finds shortest paths from a source vertex in non-negative graphs.',
    );

    const insertRes = geminiAdapter.insertIntoComposer('Inserted Gemini capsule');
    expect(insertRes.ok).toBe(true);
    expect(submitted).toBe(false);
    const editor = document.querySelector('.ql-editor');
    expect(editor?.classList.contains('ql-blank')).toBe(false);
    expect(editor?.textContent).toContain('Inserted Gemini capsule');

    const located = geminiAdapter.locateCheckpoint({
      checkpointId: 'cp_g1',
      platform: 'gemini',
      conversationUrl: 'https://gemini.google.com/app/gem-42',
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: messages[1]!.fingerprint,
      content: messages[1]!.content,
    });
    expect(located.found).toBe(true);

    const wrongChat = geminiAdapter.locateCheckpoint({
      checkpointId: 'cp_g1',
      platform: 'gemini',
      conversationUrl: 'https://gemini.google.com/app/other-99',
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: messages[1]!.fingerprint,
      content: messages[1]!.content,
    });
    expect(wrongChat.found).toBe(false);

    // Missing selector fallback
    document.body.innerHTML = '<div>Empty</div>';
    expect(geminiAdapter.getCapabilities().canDetectMessages).toBe(false);
    expect(geminiAdapter.insertIntoComposer('Test').ok).toBe(false);
  });

  it('ClaudeAdapter extracts messages without nested duplicates, inserts into ProseMirror safely, and handles checkpoints & errors', () => {
    setLocationUrl('https://claude.ai/chat/c88f-1234');
    document.title = 'Extension Security Review - Claude';
    document.body.innerHTML = `
      <header><button data-testid="chat-title-button">Extension Security Review</button></header>
      <main>
        <div data-test-render-count="1">
          <div data-testid="user-message">How should we sanitize Markdown?</div>
        </div>
        <div data-test-render-count="2">
          <div class="font-claude-response">
            <div class="font-claude-message">Use DOMPurify with an explicit tag and URL scheme allowlist.</div>
            <div data-testid="action-bar"><button>Copy</button></div>
          </div>
        </div>
        <fieldset>
          <div class="ProseMirror" contenteditable="true" role="textbox"></div>
        </fieldset>
      </main>
    `;

    const meta = claudeAdapter.getConversationMeta();
    expect(meta.title).toBe('Extension Security Review');
    expect(meta.conversationId).toBe('c88f-1234');

    const messages = claudeAdapter.getMessages();
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[1]?.role).toBe('assistant');
    expect(messages[1]?.content).toBe(
      'Use DOMPurify with an explicit tag and URL scheme allowlist.',
    );

    const insertRes = claudeAdapter.insertIntoComposer('Claude handoff context');
    expect(insertRes.ok).toBe(true);
    expect(document.querySelector('.ProseMirror')?.textContent).toContain(
      'Claude handoff context',
    );

    const located = claudeAdapter.locateCheckpoint({
      checkpointId: 'cp_c1',
      platform: 'claude',
      conversationUrl: 'https://claude.ai/chat/c88f-1234',
      role: 'user',
      messageIndex: 0,
      messageFingerprint: messages[0]!.fingerprint,
      content: messages[0]!.content,
    });
    expect(located.found).toBe(true);

    // Disabled composer returns explicit error
    document.querySelector('.ProseMirror')?.setAttribute('aria-disabled', 'true');
    const disabledRes = claudeAdapter.insertIntoComposer('Should fail');
    expect(disabledRes.ok).toBe(false);
    if (!disabledRes.ok) {
      expect(disabledRes.reason).toBe('COMPOSER_DISABLED');
    }
  });

  it('PerplexityAdapter extracts threads excluding citation sidebars, inserts into textarea safely, and handles checkpoints & missing selectors', () => {
    setLocationUrl('https://www.perplexity.ai/search/chrome-mv3-storage-xyz');
    document.title = 'Chrome MV3 Storage - Perplexity';
    document.body.innerHTML = `
      <aside><div class="prose">Sidebar promo should be ignored</div></aside>
      <main>
        <div data-testid="sources"><div class="prose">Source snippet ignored</div></div>
        <h1 data-testid="user-query">What is chrome.storage.local quota in MV3?</h1>
        <div data-testid="answer">
          <div class="prose">In Chrome 114+, chrome.storage.local provides 10 MB without unlimitedStorage.</div>
        </div>
        <form>
          <textarea placeholder="Ask follow-up..."></textarea>
        </form>
      </main>
    `;

    const meta = perplexityAdapter.getConversationMeta();
    expect(meta.title).toBe('What is chrome.storage.local quota in MV3?');
    expect(meta.conversationId).toBe('chrome-mv3-storage-xyz');

    const messages = perplexityAdapter.getMessages();
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('user');
    expect(messages[1]?.role).toBe('assistant');
    expect(messages[1]?.content).toBe(
      'In Chrome 114+, chrome.storage.local provides 10 MB without unlimitedStorage.',
    );

    const insertRes = perplexityAdapter.insertIntoComposer('Follow-up with Capsule context');
    expect(insertRes.ok).toBe(true);
    const textarea = document.querySelector('textarea');
    expect(textarea?.value).toBe('Follow-up with Capsule context');

    const located = perplexityAdapter.locateCheckpoint({
      checkpointId: 'cp_p1',
      platform: 'perplexity',
      conversationUrl: 'https://www.perplexity.ai/search/chrome-mv3-storage-xyz',
      role: 'assistant',
      messageIndex: 1,
      messageFingerprint: messages[1]!.fingerprint,
      content: messages[1]!.content,
    });
    expect(located.found).toBe(true);

    // Missing selector fallback
    document.body.innerHTML = '<main></main>';
    expect(perplexityAdapter.getCapabilities().canDetectComposer).toBe(false);
    expect(perplexityAdapter.insertIntoComposer('Hello').ok).toBe(false);
  });
});
