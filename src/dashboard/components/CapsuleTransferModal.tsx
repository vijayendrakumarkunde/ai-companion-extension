import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Send, X } from 'lucide-react';
import {
  Badge,
  Button,
  PlatformBadge,
  Select,
  StatusBanner,
} from '@/components/ui';
import { formatCapsuleForTransfer } from '@/core/services/capsuleBuilder';
import { copyTextToClipboard } from '@/core/utils/clipboard';
import { isExtensionContext } from '@/core/utils/extension';
import type {
  InsertIntoTabResponse,
  ListSupportedTabsResponse,
  SupportedTabInfo,
} from '@/types/messages';
import type { Capsule } from '@/types/models';

export interface CapsuleTransferModalProps {
  capsule: Capsule | null;
  onClose: () => void;
}

export function CapsuleTransferModal({ capsule, onClose }: CapsuleTransferModalProps) {
  const [tabs, setTabs] = useState<SupportedTabInfo[]>([]);
  const [selectedTabId, setSelectedTabId] = useState<number | ''>('');
  const [loading, setLoading] = useState(false);
  const [inserting, setInserting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [status, setStatus] = useState<{
    tone: 'info' | 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const transferText = useMemo(
    () => (capsule ? formatCapsuleForTransfer(capsule) : ''),
    [capsule],
  );

  useEffect(() => {
    if (!capsule) return;
    setStatus(null);
    setCopied(false);

    if (!isExtensionContext() || !chrome.runtime?.sendMessage) {
      setTabs([]);
      setSelectedTabId('');
      return;
    }

    setLoading(true);
    void chrome.runtime
      .sendMessage({ type: 'LIST_SUPPORTED_TABS' })
      .then((res) => {
        const typed = res as ListSupportedTabsResponse | undefined;
        const list = typed?.tabs ?? [];
        setTabs(list);
        const preferred = list.find((t) => t.adapterReady && t.active) ?? list.find((t) => t.adapterReady);
        setSelectedTabId(preferred ? preferred.tabId : '');
      })
      .catch(() => {
        setTabs([]);
        setSelectedTabId('');
      })
      .finally(() => setLoading(false));
  }, [capsule]);

  if (!capsule) return null;

  const selectedTab = tabs.find((t) => t.tabId === selectedTabId) ?? null;

  const handleInsert = async () => {
    if (selectedTabId === '' || !isExtensionContext()) return;
    setInserting(true);
    setStatus(null);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'INSERT_INTO_TAB',
        tabId: selectedTabId,
        text: transferText,
        focusTab: true,
      })) as InsertIntoTabResponse | undefined;

      if (res?.ok) {
        setStatus({
          tone: 'success',
          text: 'Capsule inserted into destination composer! Review the text in that tab and click Send manually.',
        });
      } else {
        setStatus({
          tone: 'warning',
          text:
            res?.message ??
            res?.error ??
            'Direct insertion failed on that tab. Click "Copy Capsule" below and paste manually into the AI composer.',
        });
      }
    } catch {
      setStatus({
        tone: 'error',
        text: 'Unable to reach destination tab. Use "Copy Capsule" below and paste manually.',
      });
    } finally {
      setInserting(false);
    }
  };

  const handleCopy = async () => {
    const res = await copyTextToClipboard(transferText);
    if (res.ok) {
      setCopied(true);
      setStatus({
        tone: 'info',
        text: 'Capsule copied to clipboard. Open ChatGPT, Gemini, Claude, or Perplexity, paste into the composer, review, and send manually.',
      });
      setTimeout(() => setCopied(false), 2000);
    } else {
      setStatus({
        tone: 'error',
        text: res.error ?? 'Clipboard copy failed.',
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Insert Conversation Capsule"
    >
      <div className="w-full max-w-xl rounded-xl border border-border bg-surface shadow-sm overflow-hidden">
        <div className="flex items-center justify-between border-b border-border bg-surface-subtle px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-ink-primary">Insert Capsule into AI Chat</h2>
            <p className="text-[11px] text-ink-muted">
              Transfers explicit text context without auto-submitting.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfer dialog"
            className="rounded-md p-1 text-ink-muted hover:bg-surface-muted hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5">
          {status ? <StatusBanner tone={status.tone} message={status.text} /> : null}

          <div className="space-y-2">
            <label className="block text-xs font-medium text-ink-primary">
              Destination Open AI Tab
            </label>
            {loading ? (
              <p className="text-xs text-ink-muted">Scanning open tabs...</p>
            ) : tabs.length === 0 ? (
              <StatusBanner
                tone="info"
                message="No open AI tabs detected (or extension runtime unavailable). Use Copy Capsule below and paste into ChatGPT, Gemini, Claude, or Perplexity."
              />
            ) : (
              <Select
                aria-label="Destination AI tab"
                value={selectedTabId}
                onChange={(e) => setSelectedTabId(e.target.value ? Number(e.target.value) : '')}
              >
                <option value="">Choose an open AI conversation tab...</option>
                {tabs.map((tab) => (
                  <option key={tab.tabId} value={tab.tabId} disabled={!tab.adapterReady}>
                    [{tab.platform.toUpperCase()}] {tab.title}
                    {!tab.adapterReady ? ' (Direct insert in Phase 5 — use Copy)' : ''}
                  </option>
                ))}
              </Select>
            )}
            {selectedTab ? (
              <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                <PlatformBadge platform={selectedTab.platform} />
                <span className="truncate">{selectedTab.url}</span>
              </div>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-ink-primary">Transfer Payload Preview</span>
              <Badge variant="neutral">v{capsule.version}</Badge>
            </div>
            <div className="max-h-52 overflow-y-auto rounded-lg border border-border bg-surface-subtle p-3 font-mono text-[11px] whitespace-pre-wrap text-ink-secondary">
              {transferText}
            </div>
          </div>

          <p className="text-[11px] text-ink-muted">
            Safety guarantee: AI Companion only populates the message composer. You must review and submit manually.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-subtle px-4 py-3">
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={
              copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )
            }
            onClick={() => void handleCopy()}
          >
            {copied ? 'Copied' : 'Copy Capsule'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={inserting}
            disabled={selectedTabId === ''}
            icon={<Send className="h-3.5 w-3.5" />}
            onClick={() => void handleInsert()}
          >
            Insert into Composer
          </Button>
        </div>
      </div>
    </div>
  );
}
