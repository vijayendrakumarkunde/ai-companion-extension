# Project Explanation — AI Companion Chrome Extension (Placement Interview Guide)

This document explains how **AI Companion** works from end to end in simple, clear terms so you can confidently walk an interviewer through the architecture, engineering trade-offs, security model, and technical challenges.

---

## 1. Why This Project Was Built

People using multiple AI tools—such as **ChatGPT**, **Google Gemini**, **Claude**, and **Perplexity**—constantly face three issues:

1. **Important answers get lost:** A crucial explanation or code snippet from two days ago is buried inside a long chat thread.
2. **Notes are often locked to a chat:** Taking quick project or study notes shouldn't depend on having an AI conversation open.
3. **Switching platforms wastes time:** Moving a project from ChatGPT to Claude or Gemini forces you to re-type your requirements, tech stack, and progress.

**AI Companion** solves all three inside one local-first Chrome Extension with zero backend servers and zero paid API subscriptions.

---

## 2. How the Extension Works (High-Level Flow)

The extension splits responsibilities cleanly across four isolated parts:

1. **Popup (`popup.html` + `PopupApp.tsx`)**: Quick panel when you click the toolbar icon. Detects the active AI website, lets you bookmark messages (`Quick Save Checkpoint`), launch click-anywhere picking (`Pick Anywhere in Chat`), view recent items, or open the full dashboard.
2. **Dashboard (`dashboard.html` + `DashboardApp.tsx`)**: Full-tab React single-page workspace (`Overview`, `Checkpoints`, `My Notes`, `Conversation Capsules`, `Global Search`, `Settings`, `About`).
3. **Content Script (`src/content/index.ts` + `src/content/shadowUi.ts`)**: Runs on the 4 supported AI websites, reads page messages through platform adapters, injects Shadow DOM bookmark controls, handles text-selection highlighting & pick mode, executes **Jump to Message**, and inserts capsules into chat composers.
4. **Background Service Worker (`src/background/index.ts`)**: Routes messages between popup/dashboard tabs and AI tabs, finds or opens conversation tabs on Jump, auto-injects `content.js` into open tabs after updates via `chrome.scripting`, and coordinates data-change broadcasts.

---

## 3. How Manifest V3 Works

Chrome's **Manifest V3 (`public/manifest.json`)** enforces stricter security and lifecycle rules compared to Manifest V2:

- **No Persistent Background Page:** Instead of a page running permanently in memory, `background.js` runs as an event-driven **Service Worker** (`"type": "module"`). Chrome wakes it when messages or browser events arrive and shuts it down when idle, saving RAM. Because in-memory variables reset when the service worker sleeps, persistent state lives in **`chrome.storage.local`** and **IndexedDB**—never global JS variables.
- **No Remote Code Execution:** All JavaScript bundles (`popup`, `dashboard`, `background.js`, `content.js`) are compiled ahead of time via Vite (`scripts/build-extension.mjs`) and packaged inside `dist/`.
- **Minimum Scoped Permissions:** Only `"storage"`, `"tabs"`, and `"scripting"` are requested, restricted specifically to the 6 host patterns for ChatGPT, Gemini, Claude, and Perplexity (never `<all_urls>`).

---

## 4. How Content Scripts Communicate with the Background Service Worker

Because content scripts run inside the context of a web page (`chatgpt.com`, `gemini.google.com`, etc.) while UI pages (`popup.html`, `dashboard.html`) run in `chrome-extension://`, they talk via **typed message passing** (`src/types/messages.ts`):

- **Content Script -> Background (`chrome.runtime.sendMessage`)**:
  - `SAVE_CHECKPOINT`: Content script extracts message text, role, context, and URL and sends it to `background.js`, which persists it through `CheckpointRepository` and broadcasts updates.
  - `GET_SETTINGS` / `GET_CHECKPOINTS_FOR_URL`: Content script loads user settings and already-saved fingerprints so `Checkpoint` buttons reflect `Saved` state on load.
  - `GET_PENDING_JUMP` / `CLEAR_PENDING_JUMP`: When opening a new tab to jump to a checkpoint, `content.js` asks `background.js` for any pending jump matching that tab's URL.
- **Popup / Dashboard -> Background -> Active AI Tab (`chrome.tabs.sendMessage` + `chrome.scripting`)**:
  - When you trigger `READ_TAB_CONVERSATION`, `START_PICK_MODE`, `INSERT_INTO_TAB`, or `JUMP_TO_CHECKPOINT`, `background.js` sends the message to the target tab using `sendToTabWithAutoInject()`. If the tab was open before extension install/reload and lacks `content.js`, `background.js` injects `content.js` dynamically and retries cleanly.
- **Cross-View Live Updates**:
  - Repositories emit updates through `BroadcastChannel` (`ai_companion_sync`) + `DATA_CHANGED` runtime messages so editing a note or clearing data in one tab refreshes Overview, Popup, Global Search, and active AI tabs automatically.

---

## 5. How Chrome Storage and IndexedDB Work (and Why Data Is Separated)

Rather than dumping everything into one storage object, AI Companion separates data by size, lifecycle, and purpose:

1. **`chrome.storage.local` (`src/core/storage/chromeStorage.ts`)**:
   - Used for lightweight key-value data: `ExtensionSettings` (`enableFloatingPageControls`, `autoHighlightOnJump`, etc.), `UserPreferences`, and temporary `PendingJumpState` (which survives tab creation cleanly even if the MV3 service worker suspends).
2. **IndexedDB (`ai_companion_db` `v2` in `src/core/storage/indexedDb.ts`)**:
   - Used for larger structured user collections and media across **seven distinct object stores**: `checkpoints`, `notes`, `note_categories`, `note_images` (actual `Blob` binaries for attached note images), `capsules`, `capsule_versions`, and `projects`.
   - Accessed through clean **Repositories** (`CheckpointRepository`, `NoteRepository`, `NoteImageRepository`, `CapsuleRepository`) backed by a `StoreDriver<T>` interface (`IndexedDbStoreDriver` in production, `MemoryStoreDriver` in unit tests).
   - Keeping Checkpoints, Notes (plus `note_images`), and Capsules in separate stores ensures an Independent Note never depends on a conversation, large image `Blob`s stay out of `chrome.storage.local` (which has small key-value quotas and JSON-only serialization), and selective backup/clearing (`clearCollection('notes')`) never risks corrupting other features.

---

## 6. How Platform Adapters Work

Each AI website renders messages differently (for example, ChatGPT `<article>` turns vs. Gemini `<user-query>` / `<model-response>` web components vs. Claude `[data-testid]` blocks vs. Perplexity `.prose` answers). Instead of hardcoding selector checks across the app, `src/adapters/` implements a shared **`PlatformAdapter` interface**:

- `matchesUrl` / `isSameConversation`: Platform and thread URL identification.
- `getMessages`: Extracts role, clean text (`extractCleanElementText` strips buttons/SVGs/companion UI), element anchor, surrounding context snippets, and fingerprint using **multi-tier fallback selectors** (explicit role attributes -> turn containers -> structural tags/classes).
- `getComposer` / `insertIntoComposer`: Finds either `<textarea>` or `contenteditable` editors cleanly.
- `locateCheckpoint` / `highlightMessage`: Verifies and focuses target DOM nodes.
- `observeConversation`: Uses **`MutationObserver`** (filtering out our own `[data-ai-companion-ui]` mutations to prevent infinite feedback loops) alongside SPA URL change detection (`popstate` + URL polling).

Adding a new AI website later only requires writing one new adapter file and registering it in `src/adapters/registry.ts`.

---

## 7. How Checkpoints Identify Messages (and Recover Safely)

Simply saving a CSS index like `"3rd message"` breaks as soon as a page re-renders, a turn fails, or a user highlights one paragraph inside a long response. `src/core/services/fingerprint.ts` and `src/adapters/base.ts` combine multiple layers:

1. **Deterministic Fingerprinting:** Text is normalized (collapsing whitespace and zero-width chars) and hashed with a dual-seed 32-bit **FNV-1a** algorithm plus length (`fp1_<h1><h2>_<len>`) paired with `role`.
2. **Multi-Pass Verified Matching (`locateBestMatchingMessage`):**
   - **Pass 1 (`exact-fingerprint`):** Exact fingerprint match; if multiple identical messages exist (e.g., `"continue"` twice), it disambiguates using neighbor context snippets (`contextBefore` / `contextAfter`) and index proximity—or refuses with `AMBIGUOUS_MATCH` if indistinguishable.
   - **Pass 2 (`high-similarity`):** Character-bigram Dice coefficient (`>= 0.9`) for minor formatting/whitespace drift.
   - **Pass 3 (`excerpt-containment`):** Unique normalized substring containment supporting highlighted text snippets and block-picked checkpoints.
   - **No Blind Index Fallback:** Never jumps to a different message by index alone. If unavailable or ambiguous, opens a **Checkpoint Fallback View** showing the full saved text with one-click copy.
3. **Sub-Block Refinement & Scroll Stabilization:**
   - `refineLocatedElement` narrows a coarse turn wrapper down to the exact matching `<p>`, `<pre>`, `<li>`, or `Range`.
   - `stabilizeJumpScroll` re-checks the target element briefly after load (`240ms`, `620ms`, `1250ms`)—stopping immediately if the user scrolls manually—so host SPAs auto-scrolling to the bottom on initial load cannot push you off your bookmark.

---

## 8. How Capsule Generation Works Without a Paid API

A core constraint was building **Conversation Capsules** without external API keys or backend charges. AI Companion uses a two-part **Provider-Assisted + Local Fallback** design (`src/core/services/capsuleBuilder.ts`):

1. **Structured Extraction:** The active platform adapter extracts visible turns into memory and notes whether earlier messages may be collapsed/offscreen.
2. **Zero-API Prompt Builder:** `buildCapsuleGenerationPrompt` generates a structured summarization prompt in **Quick**, **Standard**, or **Detailed** mode instructing the *user's currently open AI session* to produce an organized handoff without inventing facts and while distinguishing confirmed decisions from suggestions.
3. **User Review & Versioned Storage:** Users review/edit the generated summary (or use the deterministic local extractive draft / manual transcript paste), pick a project, and save it locally with immutable `CapsuleVersion` snapshots so earlier revisions can always be restored.

---

## 9. How Cross-Platform Insertion Works

To move context from one platform (e.g., ChatGPT) to another (e.g., Gemini):

1. Open **Transfer / Insert Capsule** (or copy Markdown directly).
2. Background lists open supported AI tabs (`LIST_SUPPORTED_TABS`).
3. Selecting a target tab sends `INSERT_INTO_TAB` -> `INSERT_INTO_COMPOSER` to that tab's adapter.
4. `setComposerTextSafely` handles both standard React `<textarea>` controls (using `HTMLTextAreaElement.prototype.value` setter so React state updates properly) and rich editors like ProseMirror/Quill (`contenteditable="true"` via `textContent` + `InputEvent` / `change` events).
5. **Human Confirmation Rule:** AI Companion inserts text and focuses the box, then notifies the user to **review and submit manually**. It never clicks Send automatically.

---

## 10. Security Considerations

Because an extension reads personal AI conversations, security is enforced at every boundary:

- **No Network Egress:** Zero `fetch`, `XMLHttpRequest`, or analytics calls in `src/`.
- **Strict XSS Prevention (`src/core/security/markdown.ts`):** All rendered Markdown passes through `DOMPurify` with an explicit tag/attribute allowlist (`<script>`, `<iframe>`, inline `style`, and `on*` handlers stripped) and URL protocol checking (`https:`, `http:`, `mailto:`, `#` only).
- **Trusted-Types-Safe Content Scripts (`src/content/shadowUi.ts`):** Zero `.innerHTML` usage; icons and overlays are constructed via `document.createElement` and `document.createElementNS`.
- **Backup & Import Validation (`src/core/security/importValidation.ts`):** JSON/Markdown imports verify payload sizes (2 MB capsules, 10 MB workspace backups), schema headers, and URL protocols (`javascript:` URLs are rejected) before touching IndexedDB.
- **Shadow DOM Isolation:** Extension buttons, selection pills, and fallback modals render inside isolated `#ai-companion-overlay-root` / shadow hosts so host scripts cannot accidentally style or tamper with UI controls.

---

## 11. Technical Challenges & Solutions Implemented

| Challenge | Why It Happened | Solution Implemented |
| :--- | :--- | :--- |
| **Native Rollup Binary Blocked on Windows** | Windows App Control / environment restrictions blocked `.node` native bindings during `npm run build` | Configured npm override `"rollup": "npm:@rollup/wasm-node@^4.70.0"` in `package.json` for deterministic JS/WASM builds |
| **Google Gemini Trusted Types CSP Blocking `innerHTML`** | Setting SVG icons via `.innerHTML` threw `TrustedHTML assignment` errors on `gemini.google.com` | Replaced all string HTML in `shadowUi.ts` with pure `document.createElementNS` SVG & DOM nodes |
| **`Permissions-Policy: unload=()` Errors** | Registering `window.addEventListener('unload', ...)` triggered policy violations on ChatGPT/Gemini | Migrated lifecycle teardown cleanly to `'pagehide'` |
| **Content Script Compatibility with Vite ES Chunks** | Chrome MV3 `content_scripts` cannot directly load arbitrary shared dynamic ES chunk imports cleanly | Configured `scripts/build-extension.mjs` to bundle `background.js` as a standalone ES module and `content.js` as a single self-contained IIFE |
| **Cross-Chat Jumps Landing Mid-Message or Resetting to Bottom** | Centering a multi-screen `<article>` landed mid-response, and host SPAs auto-scrolled to bottom ~300–900ms after mount | Added `refineLocatedElement` (exact `<p>`/`<pre>`/`Range` targeting), tall-block `'start'` alignment with sticky header margin, and `stabilizeJumpScroll` canceling on user input |
| **Host Chat DOM Selector Variance** | Frequent platform UI updates omit expected attributes like `data-message-author-role` | Built multi-tier selector fallbacks plus text-selection (`Save Checkpoint`) and interactive click-anywhere (`Pick Checkpoint`) modes |
| **ChatGPT Generated Images Use Temporary URLs or CORS Restrictions** | Relying on remote ChatGPT image URLs breaks offline/expired access, and cross-origin CDN images taint `<canvas>` | Implemented `imageCapture.ts` (`data:` decode, `<canvas>` export, and `chrome.tabs.captureVisibleTab` crop fallback + manual upload/paste), storing actual `Blob` records in IndexedDB `note_images` referenced safely via `aic-image://<id>` |

---

## 12. Future Improvements

- Optional user-controlled, client-side encrypted cloud sync across machines.
- Explicit user-linked references connecting Checkpoints, Independent Notes, and Capsules inside project workspaces.
- Support for additional AI platforms (e.g., Copilot, DeepSeek, local WebUI tools) via modular adapters.
- Automated Playwright end-to-end tests against mocked SPA fixtures in CI alongside existing Vitest tests.
