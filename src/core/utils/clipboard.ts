export interface ClipboardResult {
  ok: boolean;
  error?: string;
}

export async function copyTextToClipboard(text: string): Promise<ClipboardResult> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: true };
    } catch (error) {
      // Fall through to legacy selection copy inside user gesture if available
      if (typeof document === 'undefined') {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Clipboard write failed.',
        };
      }
    }
  }

  if (typeof document !== 'undefined') {
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.left = '-9999px';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand('copy');
      document.body.removeChild(textarea);
      if (copied) return { ok: true };
    } catch {
      // Handled below
    }
  }

  return {
    ok: false,
    error: 'Unable to access clipboard. Please copy the text manually.',
  };
}
