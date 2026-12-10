import { useEffect, useState } from 'react';
import { Shield, Lock, Database, CheckCircle2, RotateCcw } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  SectionHeader,
  Select,
  StatusBanner,
} from '@/components/ui';
import {
  createDefaultSettings,
  defaultSettingsRepository,
} from '@/core/storage/chromeStorage';
import type { CapsuleDetailLevel, ExtensionSettings } from '@/types/models';

export function SettingsPage() {
  const [settings, setSettings] = useState<ExtensionSettings>(createDefaultSettings);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  useEffect(() => {
    void defaultSettingsRepository
      .getSettings()
      .then(setSettings)
      .catch((err) => {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load settings.');
      });
  }, []);

  const updateSetting = async (patch: Partial<Omit<ExtensionSettings, 'updatedAt'>>) => {
    try {
      const updated = await defaultSettingsRepository.updateSettings(patch);
      setSettings(updated);
      setErrorMsg(null);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1600);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save setting.');
    }
  };

  const handleResetSettings = async () => {
    try {
      const defaults = await defaultSettingsRepository.resetSettings();
      setSettings(defaults);
      setConfirmResetOpen(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1600);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset settings.');
    }
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Settings & Privacy"
        description="Configure extension behavior in local Chrome storage and review data isolation guarantees."
        actions={
          savedNotice ? <Badge variant="success">Preferences saved</Badge> : undefined
        }
      />

      {errorMsg ? (
        <StatusBanner tone="error" title="Settings Error" message={errorMsg} />
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink-primary">Extension Preferences</h2>
            </div>
            <Badge variant="neutral">chrome.storage.local</Badge>
          </CardHeader>
          <CardBody className="space-y-4 text-xs">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <p className="font-medium text-ink-primary">Show on-page checkpoint controls</p>
                <p className="text-[11px] text-ink-muted">
                  Mount Shadow DOM bookmark controls beside AI conversation messages (activates in Phase 3).
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.enableFloatingPageControls}
                onChange={(e) =>
                  void updateSetting({ enableFloatingPageControls: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 rounded border-border accent-accent"
              />
            </label>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <p className="font-medium text-ink-primary">Highlight message on Jump-to-Message</p>
                <p className="text-[11px] text-ink-muted">
                  Temporarily pulse the located checkpoint message after scrolling into view.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.autoHighlightOnJump}
                onChange={(e) => void updateSetting({ autoHighlightOnJump: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-border accent-accent"
              />
            </label>

            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <p className="font-medium text-ink-primary">Confirm before composer insertion</p>
                <p className="text-[11px] text-ink-muted">
                  AI Companion never auto-submits messages; you always review and submit manually.
                </p>
              </div>
              <input
                type="checkbox"
                checked={settings.confirmBeforeInsert}
                onChange={(e) => void updateSetting({ confirmBeforeInsert: e.target.checked })}
                className="mt-0.5 h-4 w-4 rounded border-border accent-accent"
              />
            </label>

            <Select
              label="Default Capsule Detail Level"
              value={settings.defaultCapsuleDetailLevel}
              onChange={(e) =>
                void updateSetting({
                  defaultCapsuleDetailLevel: e.target.value as CapsuleDetailLevel,
                })
              }
            >
              <option value="quick">Quick Capsule</option>
              <option value="standard">Standard Capsule</option>
              <option value="detailed">Detailed Capsule</option>
            </Select>

            <div className="pt-2 border-t border-border-subtle flex items-center justify-between gap-3">
              <span className="text-[11px] text-ink-muted">
                Restore default behavior preferences
              </span>
              <Button
                variant="secondary"
                size="xs"
                icon={<RotateCcw className="h-3.5 w-3.5" />}
                onClick={() => setConfirmResetOpen(true)}
              >
                Reset Preferences
              </Button>
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink-primary">
                Permissions & Storage Guarantees
              </h2>
            </div>
            <Badge variant="success">Minimum Scope</Badge>
          </CardHeader>
          <CardBody className="space-y-3 text-xs text-ink-secondary">
            <div className="rounded-lg border border-border bg-surface-subtle p-3">
              <p className="font-semibold text-ink-primary">`storage` + IndexedDB</p>
              <p className="mt-0.5 leading-5">
                Preferences persist in `chrome.storage.local`; Notes, Checkpoints, and Capsules persist in separate IndexedDB stores.
              </p>
            </div>
            <div className="rounded-lg border border-border bg-surface-subtle p-3">
              <p className="font-semibold text-ink-primary">`tabs` + `scripting` + 4 Scoped Hosts</p>
              <p className="mt-0.5 leading-5">
                Access is restricted strictly to ChatGPT, Gemini, Claude, and Perplexity—never `&lt;all_urls&gt;`. `scripting` activates controls on already-open AI tabs after install/reload.
              </p>
            </div>

            <div className="rounded-lg border border-border bg-surface-subtle p-3 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-ink-primary">
                <Database className="h-3.5 w-3.5" />
                Privacy Commitments
              </div>
              <ul className="space-y-1.5">
                {[
                  '100% local-first data storage across browser restarts.',
                  'Zero external uploads, telemetry, or credential access.',
                  'Full JSON/Markdown workspace backup & restore arrives in Phase 6.',
                ].map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </CardBody>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset extension preferences?"
        description="This restores UI and insertion preferences to defaults. Your saved Notes, Checkpoints, and Capsules will NOT be deleted."
        confirmLabel="Reset Preferences"
        onConfirm={() => void handleResetSettings()}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
}
