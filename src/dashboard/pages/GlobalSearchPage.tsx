import { Search } from 'lucide-react';
import { EmptyState, SectionHeader, StatusBanner } from '@/components/ui';

export function GlobalSearchPage() {
  return (
    <div className="space-y-5">
      <SectionHeader
        title="Global Search"
        description="Search across checkpoints, independent notes, and conversation capsules from one interface."
      />

      <StatusBanner
        tone="info"
        title="Scheduled for Phase 6"
        message="Unified indexing and filtering by content type, AI platform, tags, date range, and project will be connected in Phase 6 once all three data collections are active."
      />

      <EmptyState
        icon={<Search className="h-5 w-5" />}
        title="Cross-collection search activates in Phase 6"
        description="Search queries will match checkpoints, notes, and capsules locally inside your browser without sending content to external servers."
      />
    </div>
  );
}
