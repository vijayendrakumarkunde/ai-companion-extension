import { COMPANION_UI_ATTR, extractCleanElementText } from '@/adapters/base';
import type { DetectedChatImage, ExtractedMessage } from '@/adapters/types';
import { blobToDataUrl, normalizeAllowedImageMime } from '@/core/storage/repositories/noteImageRepository';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import type { AllowedImageMimeType, PendingJumpState } from '@/types/models';
import type { ImageCaptureOutcome } from './imageCapture';

const BUTTON_HOST_ATTR = 'data-ai-companion-btn';
const IMAGE_HOST_ATTR = 'data-ai-companion-img-btn';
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

function createCrosshairSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '9');
  svg.appendChild(circle);

  const lines: Array<[string, string, string, string]> = [
    ['12', '2', '12', '6'],
    ['12', '18', '12', '22'],
    ['2', '12', '6', '12'],
    ['18', '12', '22', '12'],
  ];
  for (const [x1, y1, x2, y2] of lines) {
    const line = document.createElementNS(SVG_NS, 'line');
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    svg.appendChild(line);
  }
  return svg;
}

function createImageNoteSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', '18');
  rect.setAttribute('height', '18');
  rect.setAttribute('x', '3');
  rect.setAttribute('y', '3');
  rect.setAttribute('rx', '2');
  rect.setAttribute('ry', '2');
  svg.appendChild(rect);

  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '9');
  circle.setAttribute('cy', '9');
  circle.setAttribute('r', '2');
  svg.appendChild(circle);

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21');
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
.aic-selection-pill {
  position: fixed;
  z-index: 2147483647;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 9999px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #0f172a;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.16);
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease, transform 120ms ease;
}
.aic-selection-pill:hover {
  background: #eff6ff;
  border-color: #2563eb;
  color: #1d4ed8;
}
.aic-selection-pill svg {
  color: #2563eb;
}
.aic-dock {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 2147483645;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 9999px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.14);
}
.aic-dock-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: 9999px;
  border: 1px solid transparent;
  background: transparent;
  color: #0f172a;
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.aic-dock-btn:hover {
  background: #f1f5f9;
}
.aic-dock-btn[data-active="true"] {
  background: #2563eb;
  color: #ffffff;
}
.aic-dock-btn[data-active="true"]:hover {
  background: #1d4ed8;
}
.aic-dock-sep {
  width: 1px;
  height: 16px;
  background: #e2e8f0;
}
.aic-pick-highlight {
  position: fixed;
  pointer-events: none;
  z-index: 2147483644;
  border: 2px solid #2563eb;
  background: rgba(37, 99, 235, 0.08);
  border-radius: 8px;
  box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.75);
  transition: top 60ms ease, left 60ms ease, width 60ms ease, height 60ms ease;
}
.aic-pick-banner {
  position: fixed;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483647;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 8px 14px;
  border-radius: 9999px;
  border: 1px solid #93c5fd;
  background: #ffffff;
  color: #0f172a;
  font-size: 12px;
  font-weight: 500;
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
}
.aic-pick-banner strong {
  color: #1d4ed8;
  font-weight: 600;
}
.aic-pick-cancel {
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #334155;
  border-radius: 9999px;
  padding: 3px 9px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.aic-pick-cancel:hover {
  background: #e2e8f0;
  color: #0f172a;
}
.aic-excerpt-spot {
  position: fixed;
  pointer-events: none;
  z-index: 2147483643;
  border-radius: 4px;
  background: rgba(37, 99, 235, 0.22);
  border-bottom: 2px solid #2563eb;
  transition: opacity 220ms ease;
}
.aic-img-modal {
  position: fixed;
  top: 20px;
  right: 20px;
  z-index: 2147483647;
  width: min(410px, calc(100vw - 32px));
  max-height: calc(100vh - 40px);
  overflow-y: auto;
  border-radius: 12px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #0f172a;
  box-shadow: 0 18px 40px rgba(15, 23, 42, 0.22);
}
.aic-img-preview-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
}
.aic-img-thumb {
  max-width: 100%;
  max-height: 180px;
  border-radius: 6px;
  object-fit: contain;
}
.aic-mode-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.aic-mode-tab {
  border-radius: 7px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #475569;
  padding: 6px 10px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}
.aic-mode-tab[data-active="true"] {
  border-color: #2563eb;
  background: #eff6ff;
  color: #1d4ed8;
}
.aic-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.aic-label {
  font-size: 11px;
  font-weight: 600;
  color: #334155;
}
.aic-input, .aic-select {
  width: 100%;
  box-sizing: border-box;
  border-radius: 7px;
  border: 1px solid #cbd5e1;
  background: #ffffff;
  color: #0f172a;
  padding: 7px 9px;
  font-size: 12px;
  font-family: inherit;
}
.aic-input:focus, .aic-select:focus {
  outline: 2px solid #93c5fd;
  border-color: #2563eb;
}
.aic-warn-box {
  border-radius: 8px;
  border: 1px solid #fde68a;
  background: #fffbeb;
  color: #92400e;
  padding: 9px 10px;
  font-size: 11px;
  line-height: 1.45;
}
.aic-err-text {
  color: #b91c1c;
  font-size: 11px;
  font-weight: 500;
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

export function hideSelectionCheckpointPill(): void {
  const shadow = document.getElementById(OVERLAY_HOST_ID)?.shadowRoot;
  shadow?.querySelector('.aic-selection-pill')?.remove();
}

export function showSelectionCheckpointPill(
  rect: DOMRect,
  onClick: () => void | Promise<void>,
): void {
  const shadow = getOrCreateOverlayShadow();
  shadow.querySelector('.aic-selection-pill')?.remove();

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'aic-selection-pill';
  btn.setAttribute('aria-label', 'Save highlighted text as Checkpoint');

  const top =
    rect.top > 48
      ? Math.max(8, rect.top - 38)
      : Math.min(Math.max(8, window.innerHeight - 42), rect.bottom + 8);
  const left = Math.max(
    8,
    Math.min(Math.max(8, window.innerWidth - 158), rect.left),
  );
  btn.style.top = `${Math.round(top)}px`;
  btn.style.left = `${Math.round(left)}px`;

  btn.appendChild(createBookmarkSvg(true));
  const label = document.createElement('span');
  label.textContent = 'Save Checkpoint';
  btn.appendChild(label);

  // Preserve host page text selection across click.
  btn.addEventListener('mousedown', (event) => {
    event.preventDefault();
    event.stopPropagation();
  });

  btn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    btn.disabled = true;
    void Promise.resolve(onClick()).finally(() => {
      btn.remove();
    });
  });

  shadow.appendChild(btn);
}

export interface FloatingDockOptions {
  pickActive: boolean;
  onTogglePick: () => void;
  onOpenDashboard: () => void;
}

export function removeFloatingDock(): void {
  const shadow = document.getElementById(OVERLAY_HOST_ID)?.shadowRoot;
  shadow?.querySelector('.aic-dock')?.remove();
}

export function mountFloatingDock(options: FloatingDockOptions): void {
  const shadow = getOrCreateOverlayShadow();
  let dock = shadow.querySelector('.aic-dock') as HTMLDivElement | null;
  if (!dock) {
    dock = document.createElement('div');
    dock.className = 'aic-dock';
    shadow.appendChild(dock);
  }

  while (dock.firstChild) {
    dock.removeChild(dock.firstChild);
  }

  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.className = 'aic-dock-btn';
  pickBtn.setAttribute('data-active', options.pickActive ? 'true' : 'false');
  pickBtn.title = options.pickActive
    ? 'Click any message or block in chat to bookmark it (Esc to cancel)'
    : 'Pick any element or message anywhere in chat to save as a Checkpoint';
  pickBtn.appendChild(createCrosshairSvg());
  const pickLabel = document.createElement('span');
  pickLabel.textContent = options.pickActive ? 'Picking... (Esc)' : 'Pick Checkpoint';
  pickBtn.appendChild(pickLabel);
  pickBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    options.onTogglePick();
  });

  const sep = document.createElement('span');
  sep.className = 'aic-dock-sep';
  sep.setAttribute('aria-hidden', 'true');

  const dashBtn = document.createElement('button');
  dashBtn.type = 'button';
  dashBtn.className = 'aic-dock-btn';
  dashBtn.title = 'Open AI Companion Dashboard';
  dashBtn.appendChild(createBookmarkSvg(false));
  const dashLabel = document.createElement('span');
  dashLabel.textContent = 'Dashboard';
  dashBtn.appendChild(dashLabel);
  dashBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    options.onOpenDashboard();
  });

  dock.appendChild(pickBtn);
  dock.appendChild(sep);
  dock.appendChild(dashBtn);
}

const INLINE_PICK_TAGS = new Set([
  'SPAN',
  'STRONG',
  'EM',
  'B',
  'I',
  'U',
  'S',
  'SMALL',
  'MARK',
  'SUB',
  'SUP',
  'A',
  'SVG',
  'PATH',
  'CODE',
  'KBD',
  'SAMP',
]);

export function resolvePickCandidate(rawTarget: EventTarget | null): HTMLElement | null {
  if (!(rawTarget instanceof Element)) return null;
  if (rawTarget.closest(`[${COMPANION_UI_ATTR}]`)) return null;
  if (
    rawTarget.closest(
      'nav, aside, form, input, textarea, select, [contenteditable="true"], [role="textbox"]',
    )
  ) {
    return null;
  }

  let current: HTMLElement | null = rawTarget as HTMLElement;
  while (
    current &&
    current.parentElement &&
    INLINE_PICK_TAGS.has(current.tagName) &&
    current.parentElement !== document.body &&
    current.parentElement !== document.documentElement
  ) {
    current = current.parentElement;
  }

  while (
    current &&
    current !== document.body &&
    current !== document.documentElement &&
    current.tagName !== 'MAIN'
  ) {
    const text = extractCleanElementText(current);
    const wrappedTurns = current.querySelectorAll(
      'article, [data-message-author-role], [data-message-id]',
    ).length;
    if (text.length >= 4 && text.length <= 24000 && wrappedTurns <= 3) {
      return current;
    }
    if (wrappedTurns > 3 || text.length > 24000) {
      return null;
    }
    current = current.parentElement;
  }

  return null;
}

let activePickCleanup: (() => void) | null = null;

export function isPickAnywhereActive(): boolean {
  return activePickCleanup !== null;
}

export function stopPickAnywhereMode(): void {
  if (activePickCleanup) {
    const fn = activePickCleanup;
    activePickCleanup = null;
    fn();
  }
}

export interface PickAnywhereHandlers {
  onPick: (element: HTMLElement) => void | Promise<void>;
  onCancel?: () => void;
}

export function startPickAnywhereMode(handlers: PickAnywhereHandlers): () => void {
  stopPickAnywhereMode();

  const shadow = getOrCreateOverlayShadow();
  const highlight = document.createElement('div');
  highlight.className = 'aic-pick-highlight';
  highlight.style.display = 'none';
  shadow.appendChild(highlight);

  const banner = document.createElement('div');
  banner.className = 'aic-pick-banner';
  banner.setAttribute('role', 'status');

  const lead = document.createElement('strong');
  lead.textContent = 'Pick Mode:';
  const copy = document.createElement('span');
  copy.textContent = 'Click any message, paragraph, or block in chat to checkpoint';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'aic-pick-cancel';
  cancelBtn.textContent = 'Cancel (Esc)';

  banner.appendChild(lead);
  banner.appendChild(copy);
  banner.appendChild(cancelBtn);
  shadow.appendChild(banner);

  let cleaned = false;
  const previousCursor = document.body?.style.cursor ?? '';
  if (document.body) {
    document.body.style.cursor = 'crosshair';
  }

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.removeEventListener('mousemove', onMouseMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('contextmenu', onContextMenu, true);
    window.removeEventListener('keydown', onKeyDown, true);
    highlight.remove();
    banner.remove();
    if (document.body) {
      document.body.style.cursor = previousCursor;
    }
    if (activePickCleanup === cleanup) {
      activePickCleanup = null;
    }
  };

  const cancel = () => {
    cleanup();
    handlers.onCancel?.();
  };

  const onMouseMove = (event: MouseEvent) => {
    const candidate = resolvePickCandidate(event.target);
    if (!candidate) {
      highlight.style.display = 'none';
      return;
    }
    const rect = candidate.getBoundingClientRect();
    highlight.style.display = 'block';
    highlight.style.left = `${Math.round(rect.left)}px`;
    highlight.style.top = `${Math.round(rect.top)}px`;
    highlight.style.width = `${Math.round(Math.max(16, rect.width))}px`;
    highlight.style.height = `${Math.round(Math.max(16, rect.height))}px`;
  };

  const onClick = (event: MouseEvent) => {
    if (event.target instanceof Element && event.target.closest(`[${COMPANION_UI_ATTR}]`)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const candidate = resolvePickCandidate(event.target);
    cleanup();
    if (candidate) {
      void handlers.onPick(candidate);
    } else {
      handlers.onCancel?.();
    }
  };

  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    cancel();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };

  cancelBtn.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    cancel();
  });

  document.addEventListener('mousemove', onMouseMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('contextmenu', onContextMenu, true);
  window.addEventListener('keydown', onKeyDown, true);

  activePickCleanup = cleanup;
  return cleanup;
}

export function setCompanionOverlaysVisibility(hidden: boolean): void {
  const displayValue = hidden ? 'none' : '';
  const overlayHost = document.getElementById(OVERLAY_HOST_ID);
  if (overlayHost) {
    overlayHost.style.display = displayValue;
  }
  for (const el of Array.from(
    document.querySelectorAll<HTMLElement>(`[${BUTTON_HOST_ATTR}], [${IMAGE_HOST_ATTR}]`),
  )) {
    el.style.visibility = hidden ? 'hidden' : '';
  }
}

export function clearInjectedImageButtons(): void {
  const existing = document.querySelectorAll(`[${IMAGE_HOST_ATTR}]`);
  for (const el of Array.from(existing)) {
    el.remove();
  }
}

export function reconcileImageSaveButtons(
  images: DetectedChatImage[],
  onSaveToNotesClick: (img: DetectedChatImage) => Promise<void>,
): void {
  const activeAnchors = new Set(images.map((item) => item.actionAnchor));

  for (const row of Array.from(document.querySelectorAll<HTMLElement>(`[${IMAGE_HOST_ATTR}]`))) {
    const parent = row.parentElement;
    if (!parent || !activeAnchors.has(parent)) {
      row.remove();
    }
  }

  for (const item of images) {
    let row = item.actionAnchor.querySelector<HTMLElement>(`:scope > [${IMAGE_HOST_ATTR}]`);
    if (!row) {
      row = document.createElement('div');
      row.setAttribute(COMPANION_UI_ATTR, 'image-button-row');
      row.setAttribute(IMAGE_HOST_ATTR, 'true');
      row.style.display = 'flex';
      row.style.width = '100%';
      row.style.justifyContent = 'flex-end';
      row.style.marginTop = '4px';
      row.style.marginBottom = '4px';

      const shadowHost = document.createElement('span');
      shadowHost.setAttribute(COMPANION_UI_ATTR, 'shadow-image-button');
      const shadow = shadowHost.attachShadow({ mode: 'open' });

      const styleEl = document.createElement('style');
      styleEl.textContent = BUTTON_STYLES;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'aic-btn';
      btn.appendChild(createImageNoteSvg());
      const label = document.createElement('span');
      label.textContent = 'Save to Notes';
      btn.appendChild(label);

      shadow.appendChild(styleEl);
      shadow.appendChild(btn);
      row.appendChild(shadowHost);
      item.actionAnchor.appendChild(row);
    }

    const shadowHost = row.firstElementChild as HTMLElement | null;
    const btn = shadowHost?.shadowRoot?.querySelector<HTMLButtonElement>('button.aic-btn');
    if (!btn) continue;

    btn.setAttribute('aria-label', 'Save ChatGPT image to Notes');
    btn.title = 'Save this image directly to AI Companion Notes';
    btn.onclick = async (event) => {
      event.preventDefault();
      event.stopPropagation();
      btn.disabled = true;
      try {
        await onSaveToNotesClick(item);
      } finally {
        btn.disabled = false;
      }
    };
  }
}

export interface SaveImageModalOptions {
  initialCapture: ImageCaptureOutcome;
  imageAlt: string;
  imageSrc: string;
  conversationTitle: string;
  notes: Array<{ id: string; title: string; category: string }>;
  categories: string[];
  onSave: (submission: {
    dataUrl: string;
    fileName: string;
    mimeType: AllowedImageMimeType;
    width?: number;
    height?: number;
    sourceUrl: string;
    noteId?: string;
    newNoteTitle?: string;
    newNoteCategory?: string;
    caption?: string;
  }) => Promise<{ ok: boolean; noteId?: string; error?: string }>;
  onOpenNote: (noteId?: string) => void;
}

export function showSaveImageToNoteModal(options: SaveImageModalOptions): void {
  const shadow = getOrCreateOverlayShadow();
  shadow.querySelector('.aic-img-modal')?.remove();

  let currentDataUrl = options.initialCapture.ok ? options.initialCapture.dataUrl : '';
  let currentFileName = options.initialCapture.ok
    ? options.initialCapture.fileName
    : 'chatgpt-image.png';
  let currentMime: AllowedImageMimeType = options.initialCapture.ok
    ? options.initialCapture.mimeType
    : 'image/png';
  let currentWidth = options.initialCapture.ok ? options.initialCapture.width : undefined;
  let currentHeight = options.initialCapture.ok ? options.initialCapture.height : undefined;
  let mode: 'existing' | 'new' = options.notes.length > 0 ? 'existing' : 'new';

  const modal = document.createElement('div');
  modal.className = 'aic-img-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', 'Save Image to Notes');

  const head = document.createElement('div');
  head.className = 'aic-fb-head';
  const titleEl = document.createElement('h3');
  titleEl.className = 'aic-fb-title';
  titleEl.textContent = 'Save Image to AI Companion Notes';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'aic-fb-close';
  closeBtn.textContent = 'Close';
  head.appendChild(titleEl);
  head.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'aic-fb-body';

  const previewWrap = document.createElement('div');
  previewWrap.className = 'aic-img-preview-wrap';

  const thumb = document.createElement('img');
  thumb.className = 'aic-img-thumb';
  thumb.alt = options.imageAlt || 'Captured image preview';

  const metaLine = document.createElement('div');
  metaLine.className = 'aic-fb-meta';

  const warnBox = document.createElement('div');
  warnBox.className = 'aic-warn-box';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';
  fileInput.style.display = 'none';

  const uploadBtn = document.createElement('button');
  uploadBtn.type = 'button';
  uploadBtn.className = 'aic-btn-secondary';

  const renderPreview = () => {
    while (metaLine.firstChild) metaLine.removeChild(metaLine.firstChild);
    if (currentDataUrl) {
      thumb.src = currentDataUrl;
      thumb.style.display = 'block';
      warnBox.style.display = 'none';

      const fmtPill = document.createElement('span');
      fmtPill.className = 'aic-pill';
      fmtPill.textContent = currentMime.replace('image/', '').toUpperCase();
      metaLine.appendChild(fmtPill);

      if (currentWidth && currentHeight) {
        const dimPill = document.createElement('span');
        dimPill.className = 'aic-pill';
        dimPill.textContent = `${currentWidth}×${currentHeight}`;
        metaLine.appendChild(dimPill);
      }

      if (options.initialCapture.ok && currentDataUrl === options.initialCapture.dataUrl) {
        const methodPill = document.createElement('span');
        methodPill.className = 'aic-pill';
        methodPill.textContent =
          options.initialCapture.method === 'tab-screenshot-crop'
            ? 'Captured Crop'
            : 'Original Quality';
        metaLine.appendChild(methodPill);
      }
      uploadBtn.textContent = 'Replace Image File';
    } else {
      thumb.style.display = 'none';
      warnBox.style.display = 'block';
      warnBox.textContent = options.initialCapture.ok
        ? 'Select an image file.'
        : `${options.initialCapture.error} You can upload PNG/JPG/JPEG/WEBP or press Ctrl+V to paste an image here.`;
      uploadBtn.textContent = 'Upload Image Fallback (PNG/JPG/WEBP)';
    }
  };

  const applyUploadedBlob = async (blob: Blob, rawName: string) => {
    const mime = normalizeAllowedImageMime(blob.type, rawName);
    if (!mime) {
      errorEl.textContent = 'Unsupported format. Please select a PNG, JPG, JPEG, or WEBP image.';
      return;
    }
    try {
      const encoded = await blobToDataUrl(blob);
      currentDataUrl = encoded;
      currentMime = mime;
      currentFileName = rawName || 'uploaded-image.png';
      currentWidth = undefined;
      currentHeight = undefined;
      errorEl.textContent = '';
      renderPreview();
      saveBtn.disabled = false;
    } catch {
      errorEl.textContent = 'Could not read image file.';
    }
  };

  uploadBtn.onclick = () => fileInput.click();
  fileInput.onchange = () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (f) void applyUploadedBlob(f, f.name);
  };

  previewWrap.appendChild(thumb);
  previewWrap.appendChild(metaLine);
  previewWrap.appendChild(warnBox);
  previewWrap.appendChild(uploadBtn);
  previewWrap.appendChild(fileInput);

  // Mode toggle: Existing Note vs New Note
  const modeTabs = document.createElement('div');
  modeTabs.className = 'aic-mode-tabs';
  const existingTab = document.createElement('button');
  existingTab.type = 'button';
  existingTab.className = 'aic-mode-tab';
  existingTab.textContent = `Existing Note (${options.notes.length})`;
  existingTab.disabled = options.notes.length === 0;

  const newTab = document.createElement('button');
  newTab.type = 'button';
  newTab.className = 'aic-mode-tab';
  newTab.textContent = 'Create New Note';

  modeTabs.appendChild(existingTab);
  modeTabs.appendChild(newTab);

  // Existing note select
  const existingWrap = document.createElement('div');
  existingWrap.className = 'aic-field';
  const existingLabel = document.createElement('label');
  existingLabel.className = 'aic-label';
  existingLabel.textContent = 'Choose Target Note';
  const noteSelect = document.createElement('select');
  noteSelect.className = 'aic-select';
  for (const n of options.notes) {
    const opt = document.createElement('option');
    opt.value = n.id;
    opt.textContent = `${n.title} (${n.category})`;
    noteSelect.appendChild(opt);
  }
  existingWrap.appendChild(existingLabel);
  existingWrap.appendChild(noteSelect);

  // New note title + category
  const newWrap = document.createElement('div');
  newWrap.className = 'aic-field';
  const titleLabel = document.createElement('label');
  titleLabel.className = 'aic-label';
  titleLabel.textContent = 'New Note Title';
  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.className = 'aic-input';
  titleInput.value = options.conversationTitle
    ? `Image — ${options.conversationTitle}`
    : 'ChatGPT Image Note';

  const catLabel = document.createElement('label');
  catLabel.className = 'aic-label';
  catLabel.textContent = 'Category';
  const catSelect = document.createElement('select');
  catSelect.className = 'aic-select';
  const cats = options.categories.length > 0 ? options.categories : ['Research', 'Personal', 'Projects'];
  for (const cat of cats) {
    const opt = document.createElement('option');
    opt.value = cat;
    opt.textContent = cat;
    if (cat === 'Research') opt.selected = true;
    catSelect.appendChild(opt);
  }
  newWrap.appendChild(titleLabel);
  newWrap.appendChild(titleInput);
  newWrap.appendChild(catLabel);
  newWrap.appendChild(catSelect);

  // Caption input
  const capField = document.createElement('div');
  capField.className = 'aic-field';
  const capLabel = document.createElement('label');
  capLabel.className = 'aic-label';
  capLabel.textContent = 'Caption (optional)';
  const capInput = document.createElement('input');
  capInput.type = 'text';
  capInput.className = 'aic-input';
  capInput.value = options.imageAlt || '';
  capInput.placeholder = 'Describe what this image shows...';
  capField.appendChild(capLabel);
  capField.appendChild(capInput);

  const errorEl = document.createElement('div');
  errorEl.className = 'aic-err-text';

  const actions = document.createElement('div');
  actions.className = 'aic-fb-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'aic-btn-secondary';
  cancelBtn.textContent = 'Cancel';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'aic-btn-primary';
  saveBtn.textContent = 'Save Image to Note';
  saveBtn.disabled = !currentDataUrl;

  const syncModeUI = () => {
    existingTab.setAttribute('data-active', mode === 'existing' ? 'true' : 'false');
    newTab.setAttribute('data-active', mode === 'new' ? 'true' : 'false');
    existingWrap.style.display = mode === 'existing' ? 'flex' : 'none';
    newWrap.style.display = mode === 'new' ? 'flex' : 'none';
  };

  existingTab.onclick = () => {
    if (options.notes.length === 0) return;
    mode = 'existing';
    syncModeUI();
  };
  newTab.onclick = () => {
    mode = 'new';
    syncModeUI();
  };

  const cleanupModal = () => {
    modal.removeEventListener('paste', onPaste);
    window.removeEventListener('keydown', onEsc);
    modal.remove();
  };

  const onPaste = (event: ClipboardEvent) => {
    const pastedFile = Array.from(event.clipboardData?.files ?? []).find((f) =>
      f.type.startsWith('image/'),
    );
    if (pastedFile) {
      event.preventDefault();
      void applyUploadedBlob(pastedFile, pastedFile.name || 'pasted-image.png');
    }
  };

  const onEsc = (event: KeyboardEvent) => {
    if (event.key === 'Escape') cleanupModal();
  };

  modal.addEventListener('paste', onPaste);
  window.addEventListener('keydown', onEsc);

  closeBtn.onclick = cleanupModal;
  cancelBtn.onclick = cleanupModal;

  saveBtn.onclick = async () => {
    if (!currentDataUrl) {
      errorEl.textContent = 'No captured image available yet. Upload an image file or paste one first.';
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    errorEl.textContent = '';

    try {
      const res = await options.onSave({
        dataUrl: currentDataUrl,
        fileName: currentFileName,
        mimeType: currentMime,
        width: currentWidth,
        height: currentHeight,
        sourceUrl: options.imageSrc,
        noteId: mode === 'existing' ? noteSelect.value : undefined,
        newNoteTitle: mode === 'new' ? titleInput.value.trim() || 'Visual Note' : undefined,
        newNoteCategory: mode === 'new' ? catSelect.value : undefined,
        caption: capInput.value.trim() || undefined,
      });

      if (!res.ok) {
        errorEl.textContent = res.error ?? 'Failed to save image to notes.';
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Image to Note';
        return;
      }

      cleanupModal();
      showContentToast('Image saved to My Notes.', 'success');
      options.onOpenNote(res.noteId);
    } catch {
      errorEl.textContent = 'Unable to save image. Try again.';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Image to Note';
    }
  };

  actions.appendChild(cancelBtn);
  actions.appendChild(saveBtn);

  body.appendChild(previewWrap);
  body.appendChild(modeTabs);
  body.appendChild(existingWrap);
  body.appendChild(newWrap);
  body.appendChild(capField);
  body.appendChild(errorEl);
  body.appendChild(actions);

  modal.appendChild(head);
  modal.appendChild(body);

  renderPreview();
  syncModeUI();
  shadow.appendChild(modal);
}

let activeSpotCleanup: (() => void) | null = null;

export function clearJumpSpotOverlay(): void {
  if (activeSpotCleanup) {
    const fn = activeSpotCleanup;
    activeSpotCleanup = null;
    fn();
  }
}

export function flashExactRangeOverlay(range: Range, durationMs = 3400): () => void {
  clearJumpSpotOverlay();

  const shadow = getOrCreateOverlayShadow();
  const container = document.createElement('div');
  container.setAttribute('aria-hidden', 'true');
  shadow.appendChild(container);

  const renderRects = () => {
    while (container.firstChild) {
      container.removeChild(container.firstChild);
    }
    try {
      const clientRects =
        typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
      const fallbackRect = range.getBoundingClientRect();
      const rects = clientRects.length > 0 ? clientRects : [fallbackRect];

      for (const rect of rects) {
        if (rect.width <= 1 || rect.height <= 1) continue;
        if (rect.bottom < 0 || rect.top > (window.innerHeight || 1200)) continue;
        const spot = document.createElement('div');
        spot.className = 'aic-excerpt-spot';
        spot.style.left = `${Math.round(rect.left)}px`;
        spot.style.top = `${Math.round(rect.top)}px`;
        spot.style.width = `${Math.round(rect.width)}px`;
        spot.style.height = `${Math.round(rect.height)}px`;
        container.appendChild(spot);
      }
    } catch {
      // Range may detach if host page mutates
    }
  };

  renderRects();

  const onViewportMove = () => renderRects();
  document.addEventListener('scroll', onViewportMove, { capture: true, passive: true });
  window.addEventListener('resize', onViewportMove, { passive: true });

  const timer = setTimeout(() => {
    cleanup();
  }, durationMs);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timer);
    document.removeEventListener('scroll', onViewportMove, true);
    window.removeEventListener('resize', onViewportMove);
    container.remove();
    if (activeSpotCleanup === cleanup) {
      activeSpotCleanup = null;
    }
  };

  activeSpotCleanup = cleanup;
  return cleanup;
}
