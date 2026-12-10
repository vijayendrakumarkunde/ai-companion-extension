import { COMPANION_UI_ATTR } from '@/adapters/base';
import type { ExtractedMessage } from '@/adapters/types';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import type { PendingJumpState } from '@/types/models';

const BUTTON_HOST_ATTR = 'data-ai-companion-btn';
const OVERLAY_HOST_ID = 'ai-companion-overlay-root';
const SVG_NS = 'http://www.w3.org/2000/svg';

function createBookmarkSvg(filled: boolean): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', filled ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z');
  svg.appendChild(path);
  return svg;
}

const BUTTON_STYLES = `
:host {
  all: initial;
  display: inline-flex;
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
.aic-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #475569;
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.aic-btn:hover {
  background: #f8fafc;
  border-color: #cbd5e1;
  color: #0f172a;
}
.aic-btn[data-saved="true"] {
  background: #eff6ff;
  border-color: #bfdbfe;
  color: #1e40af;
}
.aic-btn[data-saved="true"]:hover {
  background: #dbeafe;
}
.aic-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}
`;

const OVERLAY_STYLES = `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483646;
  pointer-events: none;
  inset: 0;
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
.aic-toast {
  position: fixed;
  right: 20px;
  bottom: 20px;
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: 340px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #0f172a;
  font-size: 12px;
  font-weight: 500;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.12);
}
.aic-toast[data-tone="error"] {
  border-color: #fecaca;
  background: #fef2f2;
  color: #991b1b;
}
.aic-toast[data-tone="success"] {
  border-color: #bbf7d0;
  background: #f0fdf4;
  color: #166534;
}
.aic-fallback {
  position: fixed;
  top: 20px;
  right: 20px;
  pointer-events: auto;
  width: min(400px, calc(100vw - 32px));
  border-radius: 12px;
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #0f172a;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
  overflow: hidden;
}
.aic-fb-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 12px 14px;
  border-bottom: 1px solid #eef2f6;
  background: #f8fafc;
}
.aic-fb-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: #0f172a;
}
.aic-fb-close {
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #475569;
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 11px;
  cursor: pointer;
}
.aic-fb-body {
  padding: 12px 14px;
  font-size: 12px;
  line-height: 1.5;
  color: #475569;
}
.aic-fb-meta {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}
.aic-pill {
  display: inline-block;
  border-radius: 5px;
  border: 1px solid #e2e8f0;
  background: #f1f5f9;
  color: #334155;
  padding: 2px 7px;
  font-size: 11px;
  font-weight: 500;
}
.aic-fb-content {
  margin-top: 8px;
  max-height: 220px;
  overflow-y: auto;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  padding: 10px;
  color: #0f172a;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 12px;
}
.aic-fb-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 12px;
}
.aic-btn-secondary, .aic-btn-primary {
  border-radius: 7px;
  padding: 6px 11px;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
.aic-btn-secondary {
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #0f172a;
}
.aic-btn-primary {
  border: 1px solid #2563eb;
  background: #2563eb;
  color: #ffffff;
}
`;

export function clearInjectedCheckpointButtons(): void {
  const existing = document.querySelectorAll(`[${BUTTON_HOST_ATTR}]`);
  for (const el of Array.from(existing)) {
    el.remove();
  }
}

export function reconcileCheckpointButtons(
  messages: ExtractedMessage[],
  savedFingerprints: Set<string>,
  onSaveClick: (msg: ExtractedMessage) => Promise<void>,
): void {
  const activeAnchors = new Set(messages.map((m) => m.actionAnchor));

  // Remove orphaned buttons whose anchor was removed by host SPA
  for (const row of Array.from(document.querySelectorAll<HTMLElement>(`[${BUTTON_HOST_ATTR}]`))) {
    const parent = row.parentElement;
    if (!parent || !activeAnchors.has(parent)) {
      row.remove();
    }
  }

  for (const msg of messages) {
    const isSaved = savedFingerprints.has(msg.fingerprint);
    let row = msg.actionAnchor.querySelector<HTMLElement>(`:scope > [${BUTTON_HOST_ATTR}]`);

    if (!row) {
      row = document.createElement('div');
      row.setAttribute(COMPANION_UI_ATTR, 'button-row');
      row.setAttribute(BUTTON_HOST_ATTR, 'true');
      row.style.display = 'flex';
      row.style.width = '100%';
      row.style.clear = 'both';
      row.style.justifyContent = 'flex-end';
      row.style.marginTop = '4px';
      row.style.marginBottom = '4px';

      const shadowHost = document.createElement('span');
      shadowHost.setAttribute(COMPANION_UI_ATTR, 'shadow-button');
      const shadow = shadowHost.attachShadow({ mode: 'open' });

      const styleEl = document.createElement('style');
      styleEl.textContent = BUTTON_STYLES;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aic-btn';

      shadow.appendChild(styleEl);
      shadow.appendChild(btn);
      row.appendChild(shadowHost);
      msg.actionAnchor.appendChild(row);
    }

    const shadowHost = row.firstElementChild as HTMLElement | null;
    const btn = shadowHost?.shadowRoot?.querySelector<HTMLButtonElement>('button.aic-btn');
    if (!btn) continue;

    btn.setAttribute('data-saved', isSaved ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      isSaved ? 'Message saved as checkpoint' : 'Save message as checkpoint',
    );
    btn.title = isSaved
      ? 'Saved in AI Companion Checkpoints'
      : 'Save this message as an AI Companion Checkpoint';

    // Trusted-Types-safe DOM construction (avoids innerHTML errors on strict sites like Gemini)
    while (btn.firstChild) {
      btn.removeChild(btn.firstChild);
    }
    btn.appendChild(createBookmarkSvg(isSaved));
    const labelSpan = document.createElement('span');
    labelSpan.textContent = isSaved ? 'Saved' : 'Checkpoint';
    btn.appendChild(labelSpan);

    btn.onclick = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      btn.disabled = true;
      try {
        await onSaveClick(msg);
      } finally {
        btn.disabled = false;
      }
    };
  }
}

function getOrCreateOverlayShadow(): ShadowRoot {
  let host = document.getElementById(OVERLAY_HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = OVERLAY_HOST_ID;
    host.setAttribute(COMPANION_UI_ATTR, 'overlay');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_STYLES;
    shadow.appendChild(style);
    document.documentElement.appendChild(host);
    return shadow;
  }
  return host.shadowRoot ?? host.attachShadow({ mode: 'open' });
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showContentToast(
  text: string,
  tone: 'info' | 'success' | 'error' = 'info',
): void {
  const shadow = getOrCreateOverlayShadow();
  const prev = shadow.querySelector('.aic-toast');
  if (prev) prev.remove();
  if (toastTimer) clearTimeout(toastTimer);

  const toast = document.createElement('div');
  toast.className = 'aic-toast';
  toast.setAttribute('data-tone', tone);
  toast.setAttribute('role', 'status');
  toast.textContent = text;
  shadow.appendChild(toast);

  toastTimer = setTimeout(() => {
    toast.remove();
    toastTimer = null;
  }, 3200);
}

export function showJumpFallbackCard(
  jump: PendingJumpState,
  reasonMessage: string,
  onOpenDashboard: () => void,
): void {
  const shadow = getOrCreateOverlayShadow();
  const prev = shadow.querySelector('.aic-fallback');
  if (prev) prev.remove();

  const card = document.createElement('div');
  card.className = 'aic-fallback';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Checkpoint Fallback');

  const head = document.createElement('div');
  head.className = 'aic-fb-head';
  const title = document.createElement('h3');
  title.className = 'aic-fb-title';
  title.textContent = 'Checkpoint Fallback View';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'aic-fb-close';
  closeBtn.textContent = 'Close';
  closeBtn.onclick = () => card.remove();
  head.appendChild(title);
  head.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'aic-fb-body';

  const meta = document.createElement('div');
  meta.className = 'aic-fb-meta';
  const rolePill = document.createElement('span');
  rolePill.className = 'aic-pill';
  rolePill.textContent = jump.role === 'user' ? 'User message' : 'AI response';
  const platformPill = document.createElement('span');
  platformPill.className = 'aic-pill';
  platformPill.textContent = jump.platform.toUpperCase();
  meta.appendChild(rolePill);
  meta.appendChild(platformPill);

  const reasonEl = document.createElement('div');
  reasonEl.textContent = reasonMessage;

  const contentBox = document.createElement('div');
  contentBox.className = 'aic-fb-content';
  contentBox.textContent = jump.fullContent || jump.contentPreview;

  const actions = document.createElement('div');
  actions.className = 'aic-fb-actions';

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'aic-btn-secondary';
  copyBtn.textContent = 'Copy Saved Text';
  copyBtn.onclick = async () => {
    const res = await copyTextToClipboard(jump.fullContent || jump.contentPreview);
    copyBtn.textContent = res.ok ? 'Copied' : 'Copy Failed';
  };

  const openBtn = document.createElement('button');
  openBtn.type = 'button';
  openBtn.className = 'aic-btn-primary';
  openBtn.textContent = 'Open Checkpoints';
  openBtn.onclick = () => {
    card.remove();
    onOpenDashboard();
  };

  actions.appendChild(copyBtn);
  actions.appendChild(openBtn);

  body.appendChild(meta);
  body.appendChild(reasonEl);
  body.appendChild(contentBox);
  body.appendChild(actions);

  card.appendChild(head);
  card.appendChild(body);
  shadow.appendChild(card);
}
