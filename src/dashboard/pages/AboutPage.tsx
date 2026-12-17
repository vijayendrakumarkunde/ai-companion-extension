import { Layers, Bookmark, FileText, Cpu } from 'lucide-react';
import { Badge, Card, CardBody, CardHeader, SectionHeader } from '@/components/ui';

export function AboutPage() {
  return (
    <div className="space-y-5">
      <SectionHeader
        title="About AI Companion"
        description="Architecture overview, privacy model, and honest platform boundaries."
      />

      <Card>
        <CardHeader>
          <h2 className="text-sm font-semibold text-ink-primary">What AI Companion Does</h2>
          <Badge variant="accent">v0.6.0 • Local-first MV3</Badge>
        </CardHeader>
        <CardBody className="space-y-4 text-xs leading-5 text-ink-secondary">
          <p>
            AI Companion is a local-first Chrome Extension (Manifest V3) built for people working across ChatGPT, Google Gemini, Claude, and Perplexity. It keeps three workflows cleanly separated:
          </p>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-border bg-surface-subtle p-3 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-ink-primary">
                <Bookmark className="h-3.5 w-3.5 text-accent" />
                Message Checkpoints
              </div>
              <p>
                Bookmark specific user prompts or AI answers with fingerprint verification and jump back accurately without guessing.
              </p>
            </div>
            <div className="rounded-lg border border-border bg-surface-subtle p-3 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-ink-primary">
                <FileText className="h-3.5 w-3.5 text-accent" />
                Independent Notes
              </div>
              <p>
                Write and organize standalone Markdown notes at any time—never tied to an active AI chat unless you choose to reference them.
              </p>
            </div>
            <div className="rounded-lg border border-border bg-surface-subtle p-3 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-ink-primary">
                <Layers className="h-3.5 w-3.5 text-accent" />
                Conversation Capsules
              </div>
              <p>
                Distill accessible conversation text into portable, versioned context handoffs using provider-assisted prompts—zero paid APIs needed.
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-surface-subtle p-3.5 flex items-start gap-2.5">
            <Cpu className="h-4 w-4 text-ink-primary mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold text-ink-primary">Important Architectural Disclosure</p>
              <p className="mt-0.5">
                Conversation Capsules transfer explicit, user-reviewed text context into another AI platform&apos;s message composer. They do not access hidden model memory, undocumented private APIs, or internal server state of any AI provider.
              </p>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
