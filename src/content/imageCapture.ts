import { normalizeAllowedImageMime } from '@/core/storage/repositories/noteImageRepository';
import type { AllowedImageMimeType } from '@/types/models';
import type { CaptureVisibleRegionResponse } from '@/types/messages';

export type ImageCaptureMethod =
  | 'direct-data'
  | 'rendered-canvas'
  | 'cors-canvas'
  | 'tab-screenshot-crop';

export type ImageCaptureOutcome =
  | {
      ok: true;
      dataUrl: string;
      mimeType: AllowedImageMimeType;
      fileName: string;
      width: number;
      height: number;
      method: ImageCaptureMethod;
    }
  | {
      ok: false;
      reason: string;
      error: string;
    };

function inferOutputMime(src: string): AllowedImageMimeType {
  const lower = src.toLowerCase();
  if (lower.includes('.webp') || lower.includes('image/webp')) return 'image/webp';
  if (
    lower.includes('.jpg') ||
    lower.includes('.jpeg') ||
    lower.includes('image/jpeg') ||
    lower.includes('image/jpg')
  ) {
    return 'image/jpeg';
  }
  return 'image/png';
}

function deriveFileName(alt: string, src: string, mimeType: AllowedImageMimeType): string {
  const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1] || 'png';
  const cleanAlt = alt
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  if (cleanAlt) return `${cleanAlt}.${ext}`;
  try {
    const pathname = new URL(src).pathname;
    const base = pathname.split('/').pop() ?? '';
    if (base && /\.(png|jpg|jpeg|webp)$/i.test(base)) {
      return base.slice(0, 64);
    }
  } catch {
    // Ignore non-URL src values such as blob/data variants
  }
  return `chatgpt-image.${ext}`;
}

function waitForImageReady(img: HTMLImageElement, timeoutMs = 4500): Promise<boolean> {
  if (img.complete && img.naturalWidth > 0) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(img.complete && img.naturalWidth > 0);
    }, timeoutMs);

    const onDone = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(img.complete && img.naturalWidth > 0);
    };

    const cleanup = () => {
      clearTimeout(timer);
      img.removeEventListener('load', onDone);
      img.removeEventListener('error', onDone);
    };

    img.addEventListener('load', onDone);
    img.addEventListener('error', onDone);
  });
}

function extractViaCanvas(
  img: HTMLImageElement,
  targetMime: AllowedImageMimeType,
): { dataUrl: string; width: number; height: number } | null {
  if (!img.naturalWidth || !img.naturalHeight) return null;
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  try {
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const quality = targetMime === 'image/png' ? undefined : 0.94;
    const dataUrl = canvas.toDataURL(targetMime, quality);
    if (!dataUrl || dataUrl === 'data:,') return null;
    return { dataUrl, width: canvas.width, height: canvas.height };
  } catch {
    // SecurityError indicates tainted cross-origin canvas
    return null;
  }
}

function loadCorsImageAndExtract(
  src: string,
  targetMime: AllowedImageMimeType,
  timeoutMs = 2500,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (!src || src.startsWith('blob:') || src.startsWith('data:')) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const probe = new Image();
    probe.crossOrigin = 'anonymous';
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      resolve(null);
    }, timeoutMs);

    probe.onload = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(extractViaCanvas(probe, targetMime));
    };

    probe.onerror = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(null);
    };

    probe.src = src;
  });
}

async function cropScreenshotToDataUrl(
  screenshotDataUrl: string,
  rect: DOMRect,
  dpr: number,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const screenImg = new Image();
    screenImg.onload = () => {
      const sx = Math.max(0, Math.round(rect.left * dpr));
      const sy = Math.max(0, Math.round(rect.top * dpr));
      const sw = Math.min(screenImg.naturalWidth - sx, Math.max(1, Math.round(rect.width * dpr)));
      const sh = Math.min(screenImg.naturalHeight - sy, Math.max(1, Math.round(rect.height * dpr)));

      if (sw <= 2 || sh <= 2) {
        resolve(null);
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = sw;
      canvas.height = sh;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }

      ctx.drawImage(screenImg, sx, sy, sw, sh, 0, 0, sw, sh);
      const dataUrl = canvas.toDataURL('image/png');
      resolve({ dataUrl, width: sw, height: sh });
    };
    screenImg.onerror = () => resolve(null);
    screenImg.src = screenshotDataUrl;
  });
}

async function captureViaTabScreenshot(
  img: HTMLImageElement,
  setOverlayHidden?: (hidden: boolean) => void,
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return null;
  }

  try {
    setOverlayHidden?.(true);
    if (typeof img.scrollIntoView === 'function') {
      img.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    }
    await new Promise<void>((r) =>
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => requestAnimationFrame(() => r()))
        : setTimeout(r, 40),
    );

    const rect = img.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) {
      setOverlayHidden?.(false);
      return null;
    }

    const res = (await chrome.runtime.sendMessage({
      type: 'CAPTURE_VISIBLE_IMAGE_REGION',
    })) as CaptureVisibleRegionResponse | undefined;

    setOverlayHidden?.(false);
    if (!res?.ok || !res.dataUrl) {
      return null;
    }

    const dpr = window.devicePixelRatio || 1;
    return await cropScreenshotToDataUrl(res.dataUrl, rect, dpr);
  } catch {
    setOverlayHidden?.(false);
    return null;
  }
}

/**
 * Multi-tier image extractor prioritizing exact original pixels/Bytes and falling
 * back cleanly to authenticated CORS canvas and Chrome tab element screenshot crop.
 */
export async function captureImageElementToDataUrl(
  img: HTMLImageElement,
  options?: { setOverlayHidden?: (hidden: boolean) => void },
): Promise<ImageCaptureOutcome> {
  const src = (img.currentSrc || img.src || '').trim();
  if (!src) {
    return {
      ok: false,
      reason: 'MISSING_SRC',
      error: 'The selected image has no valid source URL.',
    };
  }

  // Tier 1: Direct base64 data URI of allowed formats preserves original bytes
  const dataUriMatch = src.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,/i);
  if (dataUriMatch) {
    const mimeType = normalizeAllowedImageMime(dataUriMatch[1]) ?? 'image/png';
    return {
      ok: true,
      dataUrl: src,
      mimeType,
      fileName: deriveFileName(img.alt || '', src, mimeType),
      width: img.naturalWidth || 0,
      height: img.naturalHeight || 0,
      method: 'direct-data',
    };
  }

  const loaded = await waitForImageReady(img, 3500);
  if (!loaded || img.naturalWidth <= 0) {
    return {
      ok: false,
      reason: 'IMAGE_NOT_LOADED',
      error:
        'Image has not finished loading or its temporary URL expired. Upload the file manually or paste a screenshot below.',
    };
  }

  const targetMime = inferOutputMime(src);
  const fileName = deriveFileName(img.alt || '', src, targetMime);

  // Tier 2: Rendered canvas extraction (works natively for blob: & same-origin authenticated images)
  const rendered = extractViaCanvas(img, targetMime);
  if (rendered) {
    return {
      ok: true,
      dataUrl: rendered.dataUrl,
      mimeType: targetMime,
      fileName,
      width: rendered.width,
      height: rendered.height,
      method: 'rendered-canvas',
    };
  }

  // Tier 3: Cross-origin CORS retry preserves full natural resolution when CDN permits CORS
  const corsAttempt = await loadCorsImageAndExtract(src, targetMime);
  if (corsAttempt) {
    return {
      ok: true,
      dataUrl: corsAttempt.dataUrl,
      mimeType: targetMime,
      fileName,
      width: corsAttempt.width,
      height: corsAttempt.height,
      method: 'cors-canvas',
    };
  }

  // Tier 4: Authenticated/tainted CDN image -> Chrome visible tab capture & exact element crop
  const cropped = await captureViaTabScreenshot(img, options?.setOverlayHidden);
  if (cropped) {
    return {
      ok: true,
      dataUrl: cropped.dataUrl,
      mimeType: 'image/png',
      fileName: deriveFileName(img.alt || '', src, 'image/png'),
      width: cropped.width,
      height: cropped.height,
      method: 'tab-screenshot-crop',
    };
  }

  return {
    ok: false,
    reason: 'CAPTURE_UNAVAILABLE',
    error:
      'Direct capture was blocked by image security policies. Upload or paste the image directly below.',
  };
}
