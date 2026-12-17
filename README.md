# AI Companion — Universal AI Workspace

**AI Companion** (`v0.7.0`) is a local-first Chrome Extension (**Manifest V3**) built with **React**, **TypeScript**, **Vite**, and **Tailwind CSS** that unifies knowledge capture and cross-platform workflow handoffs across **ChatGPT**, **Google Gemini**, **Claude**, and **Perplexity** — without requiring paid AI APIs, subscriptions, or external servers.

---

## 1. Problem Statement

Developers, students, and researchers frequently work across multiple AI assistants for different tasks (e.g., brainstorming in ChatGPT, debugging in Claude, researching in Perplexity, or checking documentation in Gemini). This fragmented workflow creates three common problems:

1. **Lost Answers Inside Long Chats:** Valuable prompts, decisions, and code snippets get buried inside endless chat histories across platforms.
2. **Coupled Scratchpads:** Notes tied tightly to one conversation become unusable for standalone study, planning, or project tracking.
3. **Painful Context Switching:** Switching from one AI tool to another forces users to re-explain project requirements, architecture, constraints, and progress from scratch.

---

## 2. Proposed Solution

AI Companion solves these problems locally inside Chrome through **three decoupled workflows** united in one popup and dashboard:

1. **Message Checkpoints:** Bookmark individual messages, highlighted text excerpts, or clicked chat blocks with deterministic fingerprinting (`fp1_...`) and **Jump to Message** back to the exact block or range with scroll stabilization and graceful offline fallback.
2. **Independent Notes:** A standalone rich-text & Markdown workspace combining formatted text and multiple binary images (`PNG`/`JPG`/`JPEG`/`WEBP` persisted in IndexedDB), direct image saving from ChatGPT, debounced autosave + manual Save, custom categories, tags, pinning, and Markdown export — completely independent of AI conversations.
3. **Conversation Capsules:** A zero-API, provider-assisted workflow that extracts accessible conversation context, structures handoffs in **Quick / Standard / Detailed** modes, tracks version history with restore, and safely inserts capsules into any target AI composer without ever auto-submitting.

---

## 3. Features

### Message Checkpoints
- **Per-Message Shadow DOM Buttons:** Mounts isolated `Checkpoint` pills beside user and AI messages without inheriting or breaking host page CSS.
- **Highlight-to-Checkpoint:** Selecting text (`>= 8` characters) in a supported chat reveals a floating `Save Checkpoint` pill near the cursor.
- **Click-Anywhere Pick Mode (`Pick Checkpoint`):** Activate from the bottom-right page dock or extension popup to hover and checkpoint any paragraph, code block, or card (`Esc` cancels).
- **Duplicate Prevention & Jump Recovery:** Prevents duplicate bookmarks for identical messages in the same conversation and refuses wrong-message guesses (`AMBIGUOUS_MATCH` / `MESSAGE_NOT_FOUND` fallback dialog showing full saved text).

### Independent Notes
- Rich-text editor (`Rich`, `Split`, `Markdown`, and `Preview` modes) supporting paragraphs, headings (`H1`–`H3`), bold, italic, bullet/numbered lists, and multiple inline images inside a single note.
- Device image upload, clipboard paste, and drag-and-drop (`PNG`, `JPG`, `JPEG`, `WEBP`), captions, Move Up/Down or drag reordering, removal, and full-screen image lightbox preview.
- Direct `"Save to Notes"` button near ChatGPT-generated images capturing actual binary image data (choosing an existing note or creating a new note, with visible-tab crop and manual upload/paste fallbacks).
- Binary image `Blob` persistence inside IndexedDB (`note_images`), automatic orphan cleanup, debounced autosave (`450ms`) plus explicit manual `Save` (`Ctrl+S`) confirmation, custom categories, tags, pinning, and Markdown export.

### Conversation Capsules
- Three structured modes: **Quick**, **Standard**, and **Detailed** (capturing objective, background, confirmed decisions vs. suggestions, tech stack, files, progress, pending tasks, warnings, and next action).
- **No Paid API Required:** Uses a provider-assisted workflow (extract conversation -> copy/insert structured generation prompt -> review & edit summary -> save locally) plus manual transcript fallback.
- **Library & Versioning:** Pin, tag, organize by Project, duplicate, export/import validated JSON or Markdown, browse version snapshots, and restore any prior version.
- **Safe Cross-Platform Insertion:** Inserts capsules into the target platform's composer (never auto-submitting) with clear manual copy fallback if a composer selector changes.

### Dashboard, Global Search & Backup/Privacy
- **Extension Popup:** Active platform detection, `Quick Save Checkpoint`, `Pick Anywhere in Chat`, quick note/capsule launch, recent items tabs, and `Open Dashboard`.
- **7-Section Workspace Dashboard:** `Overview`, `Checkpoints`, `My Notes`, `Conversation Capsules`, `Global Search`, `Settings`, and `About`.
- **Global Search:** Unified relevance search across all three IndexedDB collections filtered by Content Type, AI Platform, Tag, Project, Pinned status, and Date Range.
- **Backup & Data Controls:** Full JSON backup export/restore (`Merge` skipping duplicates or confirmed `Replace`), combined Markdown workspace archive export, live storage size stats, and per-collection delete confirmations.

---

## 4. Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Extension Standard** | Chrome Extension Manifest V3 (`storage`, `tabs`, `scripting`, 6 scoped host origins) |
| **Frontend UI** | React 18 (`react`, `react-dom`), React Router v6 (`HashRouter`), Tailwind CSS v3.4, Lucide React |
| **Language** | TypeScript (`strict: true`) |
| **Build Tooling** | Vite v6 (multi-entry UI build + standalone ES module background worker + IIFE content script; WASM Rollup override for Windows compatibility) |
| **Local Persistence** | `chrome.storage.local` (settings, UI preferences, short-lived `PendingJumpState`) + IndexedDB (`ai_companion_db`, 7 object stores including `note_images` for binary `Blob`s) |
| **Security** | `DOMPurify` v3 + `marked` v15, strict JSON/Markdown import validators, Trusted-Types-safe `createElementNS` Shadow DOM UI |
| **Testing** | Vitest v3 + Testing Library (`@testing-library/react`, `@testing-library/jest-dom`) + JSDOM |

---

## 5. System Architecture

```mermaid
flowchart TB
    subgraph AIWebsites["Supported AI Websites (ChatGPT, Gemini, Claude, Perplexity)"]
        HostDOM["Host Page DOM + Composer"]
        ContentScript["content.js (IIFE Content Script)"]
        Adapters["Platform Adapters (ChatGPT, Gemini, Claude, Perplexity)"]
        ShadowDOM["Isolated Shadow DOM UI (Buttons, Selection Pill, Dock, Fallbacks)"]
        HostDOM <-->|"Read Messages / Insert Text"| Adapters
        Adapters --> ContentScript
        ContentScript --> ShadowDOM
    end

    subgraph ExtensionCore["Chrome Extension Runtime (MV3)"]
        BG["background.js (Service Worker Router)"]
        Popup["popup.html (Quick Actions)"]
        Dashboard["dashboard.html (7-Page React Workspace)"]
        Services["Core Services (Fingerprint, CapsuleBuilder, GlobalSearch, WorkspaceBackup)"]
        Repos["Decoupled Repositories (Checkpoints, Notes, Capsules)"]
    end

    subgraph LocalStorage["Local Browser Storage (Zero External Backend)"]
        IDB["IndexedDB: ai_companion_db (7 Separate Stores)"]
        ChromeLocal["chrome.storage.local (Settings, Preferences, PendingJump)"]
    end

    ContentScript <-->|"chrome.runtime Messaging"| BG
    Popup <-->|"chrome.runtime + Tabs"| BG
    Dashboard <-->|"chrome.runtime + Tabs"| BG
    Popup --> Repos
    Dashboard --> Services
    Services --> Repos
    BG --> Repos
    BG --> ChromeLocal
    Repos --> IDB
    Repos <-->|"BroadcastChannel + DATA_CHANGED Sync"| Popup
    Repos <-->|"BroadcastChannel + DATA_CHANGED Sync"| Dashboard
```

---

## 6. Folder Structure

```text
cromeExtenctionproject/
├── dashboard.html                          # Dashboard entry HTML
├── popup.html                              # Extension popup entry HTML
├── package.json                            # Scripts, dependencies, Rollup WASM override
├── tsconfig.json                           # Strict TypeScript config
├── tailwind.config.ts                      # Design tokens & minimal theme
├── vite.config.ts                          # Popup + Dashboard Vite config
├── vitest.config.ts                        # Vitest + JSDOM test configuration
├── public/
│   ├── manifest.json                       # Manifest V3 configuration (v0.7.0)
│   └── icons/                              # Extension icons (16, 32, 48, 128 px)
├── scripts/
│   └── build-extension.mjs                 # Builds UI, ES background.js, and IIFE content.js into dist/
├── src/
│   ├── adapters/                           # Multi-platform DOM integration modules
│   │   ├── base.ts                         # Clean text extraction, sub-block refinement, scroll & DOM fallback
│   │   ├── chatgpt.ts                      # ChatGPT 4-tier adapter
│   │   ├── gemini.ts                       # Google Gemini adapter (custom web components)
│   │   ├── claude.ts                       # Claude adapter
│   │   ├── perplexity.ts                   # Perplexity adapter
│   │   ├── registry.ts                     # URL & platform adapter registry
│   │   └── types.ts                        # PlatformAdapter interface & types
│   ├── background/
│   │   └── index.ts                        # MV3 Service Worker (tab discovery, auto-inject, jump routing)
│   ├── components/
│   │   ├── layout/BrandMark.tsx            # Workspace logo component
│   │   └── ui/                             # Design system primitives (Button, Card, ConfirmDialog, MarkdownPreview, etc.)
│   ├── content/
│   │   ├── imageCapture.ts                 # Multi-tier ChatGPT image capture (data/blob/canvas + tab crop)
│   │   ├── index.ts                        # Lifecycle manager, selection listener, jump stabilization, message bus
│   │   └── shadowUi.ts                     # Trusted-Types-safe Shadow DOM buttons, save-image modal, dock, pick mode
│   ├── core/
│   │   ├── security/
│   │   │   ├── importValidation.ts         # Schema, size & protocol validation for capsule and backup imports
│   │   │   └── markdown.ts                 # DOMPurify + Marked sanitizer with URL allowlisting
│   │   ├── services/
│   │   │   ├── capsuleBuilder.ts           # Prompt templates & local extractive capsule draft generator
│   │   │   ├── fingerprint.ts              # Deterministic dual-seed FNV-1a hash, bigram similarity & excerpt matching
│   │   │   ├── globalSearch.ts             # Cross-collection search, faceted filtering & relevance ranking
│   │   │   └── workspaceBackup.ts          # Full JSON/Markdown export, Merge/Replace import & storage stats
│   │   ├── storage/
│   │   │   ├── chromeStorage.ts            # SettingsRepository + BroadcastChannel / runtime change sync
│   │   │   ├── indexedDb.ts                # Typed IndexedDB & in-memory StoreDriver implementations
│   │   │   ├── types.ts                    # Separate store constants & StorageError
│   │   │   └── repositories/               # Decoupled CRUD repositories (checkpoint, note, noteImage, capsule)
│   │   └── utils/                          # Clipboard, date formatting, download helper, rich-text blocks, IDs
│   ├── dashboard/
│   │   ├── components/                     # DashboardLayout, RichNoteEditor, NoteImageFigure, ImageLightboxModal, Capsule modals
│   │   ├── pages/                          # Overview, Checkpoints, Notes, Capsules, GlobalSearch, Settings, About
│   │   ├── DashboardApp.tsx                # HashRouter routes across all 7 workspace pages
│   │   └── main.tsx
│   ├── popup/
│   │   ├── PopupApp.tsx                    # Compact extension popup with quick capture & recent views
│   │   └── main.tsx
│   ├── styles/globals.css
│   └── types/                              # Strict interfaces for models, messages, and platforms
└── tests/                                  # 8 phased Vitest unit & UI integration suites
```

---

## 7. Installation & Chrome Extension Setup

### Prerequisites
- **Node.js** 18+ and **npm**
- **Google Chrome** (or Chromium-based browser supporting Manifest V3)

### Build & Load Unpacked
1. Clone the repository:
   ```bash
   git clone https://github.com/vijayendrakumarkunde/ai-companion-extension.git
   cd ai-companion-extension
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Type-check and build the production extension bundle into `dist/`:
   ```bash
   npm run build
   ```
4. Load into Chrome:
   - Open `chrome://extensions`
   - Enable **Developer mode** (top right)
   - Click **Load unpacked** and select the **`dist/`** folder inside the project directory
   - Pin **AI Companion** from the Chrome Extensions toolbar menu

---

## 8. Local Development Instructions

- **Run TypeScript check only:**
  ```bash
  npm run typecheck
  ```
- **Run full MV3 production build (`dist/`):**
  ```bash
  npm run build
  ```
  *Note: Extension background scripts and content scripts require separate Vite targets (`es` for `background.js`, `iife` for `content.js`), so rebuild with `npm run build` and click **Reload** (`↻`) on `chrome://extensions` after editing extension code.*
- **Run automated unit & integration tests:**
  ```bash
  npm test
  ```
- **Run Vite preview for UI components:**
  ```bash
  npm run dev
  ```
  *(Chrome-only APIs such as `chrome.tabs` and `chrome.scripting` show clear preview fallbacks outside an installed extension context.)*

---

## 9. Screenshots

Add captured screenshots from your Chrome testing session under `docs/screenshots/` and link them here:

- **Extension Popup:** Open popup over an active ChatGPT/Gemini/Claude/Perplexity conversation showing platform detection and quick actions.
- **Dashboard Overview & Checkpoints:** Unified metrics, recent items, and Jump-to-Message fallback card.
- **Independent Notes:** Rich-text & image editor with categories, tags, full-screen lightbox, and manual Save + autosave indicator.
- **Conversation Capsules:** Structured context generator, version history diff/restore, and cross-platform composer insertion modal.
- **Global Search & Settings:** Unified faceted search and JSON/Markdown workspace backup controls.

---

## 10. Testing Documentation

Automated tests use **Vitest** and **Testing Library** in **JSDOM** with isolated `MemoryStoreDriver` / `MemoryKeyValueDriver` drivers (so tests verify real business logic, state persistence, DOM adapters, and React flows without touching user data):

| Test Suite | Coverage Scope |
| :--- | :--- |
| `tests/phase1.test.tsx` | Manifest V3 validation, URL platform detection, Popup UI, 7-section Dashboard navigation, ConfirmDialog/Button accessibility |
| `tests/phase2-notes.test.tsx` | Note CRUD, duplicate custom category protection, debounced autosave, sorting, Markdown sanitization & NotesPage UI |
| `tests/phase3-checkpoints.test.tsx` | Deterministic fingerprinting, duplicate prevention, ambiguity refusal, `excerpt-containment`, sub-block refinement, ChatGPT adapters, selection pill & pick mode, CheckpointsPage UI |
| `tests/phase4-capsules.test.tsx` | Provider-assisted prompts, local draft generation, capsule versioning & restore, JSON/Markdown import validation, CapsulesPage UI |
| `tests/phase5-adapters.test.tsx` | Gemini, Claude, and Perplexity message extraction, composer insertion (`textarea` & `contenteditable`), missing-selector diagnostics & error handling |
| `tests/phase6-search-backup-settings.test.tsx` | Multi-collection `GlobalSearchService` filters, `GlobalSearchPage` navigation, workspace JSON/Markdown export, Merge/Replace validation, `SettingsPage` controls & clear confirmations |
| `tests/phase7-audit-security.test.tsx` | Static audit (no `fetch`, `eval`, or `innerHTML` in content scripts), XSS payload stripping, restart/restore simulation, adapter registry checks |
| `tests/phase8-rich-notes.test.tsx` | Rich-text block serialization, IndexedDB `Blob` persistence & orphan pruning, `NotesPage` image upload/reorder/lightbox/save, ChatGPT image detection & save-to-notes modal, backup roundtrip |

### Automated vs. Manual Chrome Verification
- **Automated (`npm test`):** All 8 Vitest suites (`42` tests total) verify core logic, DOM adapter heuristics against representative markup, rich-media storage/UI flows, security sanitization, and storage behavior in JSDOM.
- **Manual Browser Testing:** Live AI websites (ChatGPT, Gemini, Claude, Perplexity) frequently update their DOM markup and enforce site-specific CSP / Trusted Types rules; live extension behavior on each site should be verified directly in Chrome after reloading `dist/`.

---

## 11. Known Limitations

- **Host DOM Volatility:** AI web applications regularly change class names, element tags, and virtualized scroll containers. Platform adapters mitigate this with tiered selector fallbacks plus manual **Highlight-to-Checkpoint**, **Pick Anywhere**, and **Manual Transcript** capsule modes.
- **Virtualized Chat Histories:** Very long AI conversations may lazy-load or unload off-screen turns from the DOM. AI Companion explicitly discloses when captured context may be partial (`partialDisclosure`) rather than pretending access to collapsed turns.
- **No Hidden Memory Access:** Conversation Capsules transfer **explicit user-curated text context** into a receiving AI platform's message input. Extensions cannot access internal server-side memory or private undocumented APIs.
- **Manual Message Submission:** By design, capsule insertion never presses Send automatically — users always review and submit messages themselves.

---

## 12. Privacy & Security

- **Local-First Architecture:** All user data stays locally inside `chrome.storage.local` and `IndexedDB`. There is no remote server, analytics tracker, or telemetry upload.
- **Least-Privilege Permissions:** Manifest V3 requests only `storage`, `tabs`, and `scripting`, scoped strictly to ChatGPT, Gemini, Claude, and Perplexity origins — never `<all_urls>`.
- **XSS & CSP Hardening:**
  - Markdown previews render exclusively through `DOMPurify` with restricted tags/attributes and `http:`/`https:`/`mailto:` link validation (`rel="noopener noreferrer"`).
  - Content scripts avoid `.innerHTML` completely (using `document.createElementNS` inside isolated Shadow DOM roots) to comply with strict **Trusted Types** policies (such as Google Gemini).
  - Workspace & capsule JSON/Markdown imports validate schemas, size limits, and URL protocols prior to persistence.

---

## 13. Future Enhancements

- Optional end-to-end encrypted cloud sync adapter (e.g., user-configured storage)
- Explicit user-created cross-links between Checkpoints, Notes, and Capsules
- Plugin SDK for registering community platform adapters
- Multi-capsule merge & project timeline view
