import { Layers } from 'lucide-react';
import { EmptyState, SectionHeader, StatusBanner } from '@/components/ui';

export function CapsulesPage() {
  return (
    <div className="space-y-5">
      <SectionHeader
        title="Conversation Capsules"
        description="Convert conversations into structured, portable context summaries with version history and cross-platform insertion."
      />

      <StatusBanner
        tone="info"
        title="Scheduled for Phase 4 & Phase 5"
        message="Capsules transfer explicit user-curated project context across AI platforms—never hidden model memory—without requiring paid APIs. Creation, editing, versioning, and insertion arrive in Phases 4–5."
      />

      <EmptyState
        icon={<Layers className="h-5 w-5" />}
        title="No conversation capsules yet"
        description="Create Quick, Standard, or Detailed capsules using provider-assisted generation or manual drafts, preserve version history, and insert context safely into another AI chat."
      />
    </div>
  );
}
