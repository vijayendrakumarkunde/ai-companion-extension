import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileText,
  HardDrive,
  Lock,
  RotateCcw,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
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
  validateWorkspaceBackupJson,
  type WorkspaceBackupBundle,
} from '@/core/security/importValidation';
import {
  defaultWorkspaceBackupService,
  WorkspaceBackupService,
  type BackupImportMode,
  type ClearCollectionTarget,
  type WorkspaceStorageStats,
} from '@/core/services/workspaceBackup';
import {
  createDefaultSettings,
  defaultSettingsRepository,
  SettingsRepository,
  subscribeDataChanges,
} from '@/core/storage/chromeStorage';
import { downloadTextFile } from '@/core/utils/download';
import type { CapsuleDetailLevel, ExtensionSettings } from '@/types/models';

export interface SettingsPageProps {
  settingsRepo?: SettingsRepository;
  backupService?: WorkspaceBackupService;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const CLEAR_LABELS: Record<ClearCollectionTarget, { title: string; description: string; button: string }> = {
  checkpoints: {
    title: 'Delete all saved Message Checkpoints?',
    description:
      'All bookmarked conversation messages and tags will be permanently deleted from local IndexedDB storage. Notes and Capsules are unaffected.',
    button: 'Clear Checkpoints',
  },
  notes: {
    title: 'Delete all Independent Notes & custom categories?',
    description:
      'All notes and custom note categories will be permanently deleted from local storage. Checkpoints and Capsules are unaffected.',
    button: 'Clear Notes',
  },
  capsules: {
    title: 'Delete all Conversation Capsules, Versions & Projects?',
    description:
      'All capsules, version snapshots, and projects will be permanently deleted from local storage. Checkpoints and Notes are unaffected.',
    button: 'Clear Capsules',
  },
  all: {
    title: 'Wipe entire local AI Companion workspace?',
    description:
      'This permanently erases ALL Checkpoints, Independent Notes, Conversation Capsules, Projects, and resets preferences to defaults. Consider exporting a JSON backup first.',
    button: 'Wipe All Data',
  },
};

export function SettingsPage({
  settingsRepo = defaultSettingsRepository,
  backupService = defaultWorkspaceBackupService,
}: SettingsPageProps) {
  const [settings, setSettings] = useState<ExtensionSettings>(createDefaultSettings);
  const [stats, setStats] = useState<WorkspaceStorageStats>({
    checkpoints: 0,
    notes: 0,
    noteCategories: 0,
    noteImages: 0,
    capsules: 0,
    capsuleVersions: 0,
    projects: 0,
    totalItems: 0,
    estimatedBytes: 0,
  });

  const [savedNotice, setSavedNotice] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    tone: 'info' | 'success' | 'warning' | 'error';
    title?: string;
    message: string;
  } | null>(null);

  const [importMode, setImportMode] = useState<BackupImportMode>('merge');
  const [pendingReplaceJson, setPendingReplaceJson] = useState<{
    rawText: string;
    filename: string;
    preview: WorkspaceBackupBundle;
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [clearTarget, setClearTarget] = useState<ClearCollectionTarget | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadStats = useCallback(async () => {
    try {
      const nextStats = await backupService.getStorageStats();
      setStats(nextStats);
    } catch {
      // Keep UI functional even if storage stats calculation fails transiently
    }
  }, [backupService]);

  useEffect(() => {
    void settingsRepo
      .getSettings()
      .then(setSettings)
      .catch((err) => {
        setStatusBanner({
          tone: 'error',
          title: 'Settings Error',
          message: err instanceof Error ? err.message : 'Unable to load settings.',
        });
      });
    void loadStats();
  }, [settingsRepo, loadStats]);

  useEffect(() => {
    return subscribeDataChanges((evt) => {
      if (evt.collection === 'settings') {
        void settingsRepo.getSettings().then(setSettings);
      }
      void loadStats();
    });
  }, [settingsRepo, loadStats]);

  const updateSetting = async (patch: Partial<Omit<ExtensionSettings, 'updatedAt'>>) => {
    try {
      const updated = await settingsRepo.updateSettings(patch);
      setSettings(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1600);
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        title: 'Settings Error',
        message: err instanceof Error ? err.message : 'Failed to save setting.',
      });
    }
  };

  const handleResetSettings = async () => {
    try {
      const defaults = await settingsRepo.resetSettings();
      setSettings(defaults);
      setConfirmResetOpen(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1600);
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        title: 'Reset Failed',
        message: err instanceof Error ? err.message : 'Failed to reset settings.',
      });
    }
  };

  const handleExportJson = async () => {
    setBusyAction('export-json');
    try {
      const json = await backupService.exportBackupJson();
      const dateStamp = new Date().toISOString().slice(0, 10);
      downloadTextFile(
        `ai-companion-backup-${dateStamp}.json`,
        json,
        'application/json;charset=utf-8',
      );
      setStatusBanner({
        tone: 'success',
        message: 'Workspace JSON backup exported locally.',
      });
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        title: 'Export Failed',
        message: err instanceof Error ? err.message : 'Unable to generate JSON backup.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportMarkdown = async () => {
    setBusyAction('export-md');
    try {
      const md = await backupService.exportWorkspaceMarkdown();
      const dateStamp = new Date().toISOString().slice(0, 10);
      downloadTextFile(
        `ai-companion-workspace-${dateStamp}.md`,
        md,
        'text/markdown;charset=utf-8',
      );
      setStatusBanner({
        tone: 'success',
        message: 'Readable Markdown archive exported locally.',
      });
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        title: 'Export Failed',
        message: err instanceof Error ? err.message : 'Unable to generate Markdown export.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const runImport = async (rawText: string, mode: BackupImportMode) => {
    setBusyAction('import');
    try {
      const summary = await backupService.importBackupJson(rawText, mode);
      const { importedCounts, skippedDuplicates } = summary;
      await loadStats();
      if (mode === 'replace') {
        setSettings(await settingsRepo.getSettings());
      }
      setStatusBanner({
        tone: 'success',
        title: mode === 'replace' ? 'Workspace Restored' : 'Backup Merged',
        message:
          `Imported ${importedCounts.checkpoints} checkpoints, ${importedCounts.notes} notes, and ${importedCounts.capsules} capsules` +
          (skippedDuplicates > 0 ? ` (${skippedDuplicates} duplicate entries skipped).` : '.'),
      });
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        title: 'Import Rejected',
        message: err instanceof Error ? err.message : 'Invalid workspace backup file.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleFileSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const rawText = await file.text();
      if (importMode === 'replace') {
        const preview = validateWorkspaceBackupJson(rawText);
        setPendingReplaceJson({ rawText, filename: file.name, preview });
        return;
      }
      await runImport(rawText, 'merge');
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        title: 'Import Rejected',
        message: err instanceof Error ? err.message : 'Could not read selected backup file.',
      });
    }
  };

  const handleConfirmClear = async () => {
    if (!clearTarget) return;
    const target = clearTarget;
    setClearTarget(null);
    setBusyAction(`clear-${target}`);
    try {
      await backupService.clearCollection(target);
      await loadStats();
      if (target === 'all') {
        setSettings(await settingsRepo.getSettings());
      }
      setStatusBanner({
        tone: 'info',
        message:
          target === 'all'
            ? 'All local workspace data cleared and preferences reset.'
            : `Cleared all local ${target} data.`,
      });
    } catch (err) {
      setStatusBanner({
        tone: 'error',
        title: 'Clear Failed',
        message: err instanceof Error ? err.message : 'Unable to clear selected local data.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Settings & Privacy"
        description="Configure extension behavior, export/restore backups, and manage local storage cleanly."
        actions={
          savedNotice ? <Badge variant="success">Preferences saved</Badge> : undefined
        }
      />

      {statusBanner ? (
        <StatusBanner
          tone={statusBanner.tone}
          title={statusBanner.title}
          message={statusBanner.message}
        />
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Card 1: Extension Preferences */}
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
                  Mount Shadow DOM bookmark pills, text-selection save button, and Pick Checkpoint dock on supported AI websites.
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
                  Temporarily outline and highlight the located message or excerpt after scrolling into view.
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

        {/* Card 2: Permissions & Storage Guarantees */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink-primary">
                Permissions & Privacy Guarantees
              </h2>
            </div>
            <Badge variant="success">Minimum Scope</Badge>
          </CardHeader>
          <CardBody className="space-y-3 text-xs text-ink-secondary">
            <div className="rounded-lg border border-border bg-surface-subtle p-3">
              <p className="font-semibold text-ink-primary">`storage` + IndexedDB</p>
              <p className="mt-0.5 leading-5">
                Preferences persist in `chrome.storage.local`; Checkpoints, Notes, and Capsules persist in separate local IndexedDB stores.
              </p>
            </div>
            <div className="rounded-lg border border-border bg-surface-subtle p-3">
              <p className="font-semibold text-ink-primary">`tabs` + `scripting` + 4 Scoped Hosts</p>
              <p className="mt-0.5 leading-5">
                Host access is scoped strictly to ChatGPT, Gemini, Claude, and Perplexity—never `&lt;all_urls&gt;`. `scripting` restores page controls on already-open AI tabs after install or update.
              </p>
            </div>

            <div className="rounded-lg border border-border bg-surface-subtle p-3 space-y-2">
              <div className="flex items-center gap-1.5 font-semibold text-ink-primary">
                <Database className="h-3.5 w-3.5" />
                Privacy Commitments
              </div>
              <ul className="space-y-1.5">
                {[
                  '100% local-first persistence across browser restarts.',
                  'Zero external uploads, tracking telemetry, or credential access.',
                  'Strict schema validation and HTML sanitization on all imports.',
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

        {/* Card 3: Workspace Backup & Restore */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Download className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink-primary">
                Workspace Backup & Restore
              </h2>
            </div>
            <Badge variant="neutral">Portable Local Data</Badge>
          </CardHeader>
          <CardBody className="space-y-4 text-xs">
            <p className="text-ink-secondary leading-5">
              Export all Checkpoints, Notes, Custom Categories, Capsules, Version Histories, Projects, and Preferences as a single validated JSON backup, or export a readable Markdown archive.
            </p>

            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                loading={busyAction === 'export-json'}
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleExportJson()}
              >
                Export Full Backup (JSON)
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={busyAction === 'export-md'}
                icon={<FileText className="h-3.5 w-3.5" />}
                onClick={() => void handleExportMarkdown()}
              >
                Export Summary (Markdown)
              </Button>
            </div>

            <div className="rounded-lg border border-border bg-surface-subtle p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-ink-primary">Restore from Backup JSON</span>
                <span className="text-[11px] text-ink-muted">Validated before write</span>
              </div>

              <Select
                label="Import Behavior"
                value={importMode}
                onChange={(e) => setImportMode(e.target.value as BackupImportMode)}
                className="h-8 text-xs"
              >
                <option value="merge">Merge with existing data (skip duplicates)</option>
                <option value="replace">Replace entire workspace (asks confirmation)</option>
              </Select>

              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                aria-label="Select workspace backup JSON file"
                className="hidden"
                onChange={(e) => void handleFileSelected(e)}
              />

              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-ink-muted">
                  Only accepts validated `ai-companion-extension` v1 JSON bundles (max 10 MB).
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyAction === 'import'}
                  icon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Import Backup File
                </Button>
              </div>
            </div>
          </CardBody>
        </Card>

        {/* Card 4: Local Storage Overview & Granular Clear */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-ink-secondary" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink-primary">
                Local Storage & Data Management
              </h2>
            </div>
            <Badge variant="neutral">{formatBytes(stats.estimatedBytes)}</Badge>
          </CardHeader>
          <CardBody className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg border border-border bg-surface-subtle p-2.5">
                <p className="text-[11px] text-ink-muted">Checkpoints</p>
                <p className="mt-0.5 text-base font-semibold text-ink-primary">
                  {stats.checkpoints}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-surface-subtle p-2.5">
                <p className="text-[11px] text-ink-muted">Independent Notes</p>
                <p className="mt-0.5 text-base font-semibold text-ink-primary">{stats.notes}</p>
                <p className="text-[10px] text-ink-muted">
                  {stats.noteCategories} categories • {stats.noteImages} images
                </p>
              </div>
              <div className="rounded-lg border border-border bg-surface-subtle p-2.5">
                <p className="text-[11px] text-ink-muted">Capsules</p>
                <p className="mt-0.5 text-base font-semibold text-ink-primary">{stats.capsules}</p>
                <p className="text-[10px] text-ink-muted">
                  {stats.capsuleVersions} versions • {stats.projects} projects
                </p>
              </div>
            </div>

            <div className="space-y-2 border-t border-border-subtle pt-3">
              <p className="font-semibold text-ink-primary">Clear Specific Collections</p>
              <p className="text-[11px] text-ink-muted">
                Remove data from one collection while keeping the others intact, or wipe the entire workspace.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  variant="secondary"
                  size="xs"
                  loading={busyAction === 'clear-checkpoints'}
                  disabled={stats.checkpoints === 0}
                  onClick={() => setClearTarget('checkpoints')}
                >
                  Clear Checkpoints
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  loading={busyAction === 'clear-notes'}
                  disabled={stats.notes === 0 && stats.noteCategories === 0 && stats.noteImages === 0}
                  onClick={() => setClearTarget('notes')}
                >
                  Clear Notes
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  loading={busyAction === 'clear-capsules'}
                  disabled={
                    stats.capsules === 0 && stats.capsuleVersions === 0 && stats.projects === 0
                  }
                  onClick={() => setClearTarget('capsules')}
                >
                  Clear Capsules
                </Button>
                <Button
                  variant="danger"
                  size="xs"
                  loading={busyAction === 'clear-all'}
                  icon={<Trash2 className="h-3 w-3" />}
                  onClick={() => setClearTarget('all')}
                >
                  Wipe All Local Data
                </Button>
              </div>
            </div>
          </CardBody>
        </Card>
      </div>

      {/* Confirm Reset Preferences */}
      <ConfirmDialog
        open={confirmResetOpen}
        title="Reset extension preferences?"
        description="This restores UI and insertion preferences to defaults. Your saved Notes, Checkpoints, and Capsules will NOT be deleted."
        confirmLabel="Reset Preferences"
        onConfirm={() => void handleResetSettings()}
        onCancel={() => setConfirmResetOpen(false)}
      />

      {/* Confirm Replace Entire Workspace from Backup */}
      <ConfirmDialog
        open={Boolean(pendingReplaceJson)}
        destructive
        title="Replace entire local workspace from backup?"
        description={
          pendingReplaceJson
            ? `Restoring "${pendingReplaceJson.filename}" (${pendingReplaceJson.preview.checkpoints.length} checkpoints, ${pendingReplaceJson.preview.notes.length} notes, ${pendingReplaceJson.preview.capsules.length} capsules) will permanently replace your current workspace.`
            : ''
        }
        confirmLabel="Replace Workspace"
        onConfirm={() => {
          if (!pendingReplaceJson) return;
          const payload = pendingReplaceJson.rawText;
          setPendingReplaceJson(null);
          void runImport(payload, 'replace');
        }}
        onCancel={() => setPendingReplaceJson(null)}
      />

      {/* Confirm Clear Collection */}
      <ConfirmDialog
        open={Boolean(clearTarget)}
        destructive
        title={clearTarget ? CLEAR_LABELS[clearTarget].title : ''}
        description={clearTarget ? CLEAR_LABELS[clearTarget].description : ''}
        confirmLabel={clearTarget ? CLEAR_LABELS[clearTarget].button : 'Clear'}
        onConfirm={() => void handleConfirmClear()}
        onCancel={() => setClearTarget(null)}
      />
    </div>
  );
}
