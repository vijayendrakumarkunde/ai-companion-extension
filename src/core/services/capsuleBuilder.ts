import type { Capsule, CapsuleDetailLevel, MessageRole } from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

export interface TranscriptTurn {
  role: MessageRole;
  content: string;
  index: number;
}

export interface CapsuleSourceMeta {
  title?: string;
  platform?: AIPlatform | 'manual';
  url?: string | null;
  partialWarning?: string | null;
}

const REQUIRED_SECTIONS: ReadonlyArray<{ heading: string; quickInclude: boolean; description: string }> = [
  { heading: 'Project or Conversation Title', quickInclude: true, description: 'Clear descriptive title.' },
  { heading: 'Main Objective', quickInclude: true, description: 'Primary goal the user is working toward.' },
  { heading: 'Background', quickInclude: false, description: 'Essential context established in the conversation.' },
  { heading: 'Important Facts', quickInclude: false, description: 'Verified facts and environment details shared.' },
  { heading: 'User Requirements', quickInclude: true, description: 'Explicit requirements stated by the user.' },
  { heading: 'User Preferences Explicitly Expressed', quickInclude: false, description: 'Constraints on style, tools, or behavior explicitly requested.' },
  { heading: 'Confirmed Decisions (vs. Suggestions)', quickInclude: true, description: 'Clearly separate confirmed choices from unconfirmed suggestions/options.' },
  { heading: 'Technical Stack', quickInclude: true, description: 'Languages, frameworks, libraries, APIs, and tools chosen or mentioned.' },
  { heading: 'Code Snippets', quickInclude: false, description: 'Relevant code blocks or configurations needed to continue.' },
  { heading: 'Important Links', quickInclude: false, description: 'URLs and documentation references mentioned.' },
  { heading: 'Files and Filenames Mentioned', quickInclude: false, description: 'Exact file paths and filenames referenced.' },
  { heading: 'Completed Work', quickInclude: true, description: 'Steps or code already completed.' },
  { heading: 'Current Progress', quickInclude: true, description: 'Where the work currently stands.' },
  { heading: 'Pending Tasks', quickInclude: true, description: 'Remaining work items to finish.' },
  { heading: 'Unresolved Questions', quickInclude: false, description: 'Open questions awaiting user decision or verification.' },
  { heading: 'Constraints and Limitations', quickInclude: false, description: 'Technical, platform, or budget limits mentioned.' },
  { heading: 'Important Warnings', quickInclude: false, description: 'Pitfalls, security risks, or breaking issues identified.' },
  { heading: 'Recommended Next Action for the Receiving AI', quickInclude: true, description: 'Specific first step the next AI assistant should take.' },
];

export function formatTranscriptForPrompt(
  turns: TranscriptTurn[],
  maxChars = 28000,
): { transcript: string; truncated: boolean; includedCount: number } {
  if (turns.length === 0) {
    return { transcript: '', truncated: false, includedCount: 0 };
  }

  const formattedTurns = turns.map((turn, i) => {
    const label = turn.role === 'user' ? 'USER' : 'ASSISTANT';
    return `[${i + 1}] ${label}:\n${turn.content.trim()}`;
  });

  const full = formattedTurns.join('\n\n');
  if (full.length <= maxChars) {
    return { transcript: full, truncated: false, includedCount: turns.length };
  }

  // Keep earliest prompt(s) for original objective + most recent turns within budget
  const firstTurn = formattedTurns[0]!;
  const remainingBudget = Math.max(2000, maxChars - firstTurn.length - 180);
  const tailTurns: string[] = [];
  let used = 0;

  for (let i = formattedTurns.length - 1; i >= 1; i -= 1) {
    const chunk = formattedTurns[i]!;
    if (used + chunk.length + 2 > remainingBudget && tailTurns.length > 0) {
      break;
    }
    tailTurns.unshift(chunk);
    used += chunk.length + 2;
  }

  const omitted = formattedTurns.length - (1 + tailTurns.length);
  const combined = [
    firstTurn,
    omitted > 0
      ? `... [${omitted} intermediate message(s) omitted to fit prompt length; capsule is based only on accessible/included content] ...`
      : null,
    ...tailTurns,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    transcript: combined,
    truncated: omitted > 0,
    includedCount: 1 + tailTurns.length,
  };
}

export function buildCapsuleGenerationPrompt(
  turns: TranscriptTurn[],
  detailLevel: CapsuleDetailLevel,
  meta: CapsuleSourceMeta = {},
): { prompt: string; truncated: boolean } {
  const { transcript, truncated, includedCount } = formatTranscriptForPrompt(turns);
  const sections =
    detailLevel === 'quick'
      ? REQUIRED_SECTIONS.map((s) => `- **${s.heading}**: ${s.quickInclude ? s.description : 'Include concisely if explicitly mentioned, otherwise state "None specified."'}`)
      : REQUIRED_SECTIONS.map((s) => `- **${s.heading}**: ${s.description}`);

  const depthGuidance =
    detailLevel === 'quick'
      ? 'Keep this capsule concise and scannable (bullet points, 250–450 words) while retaining critical requirements and confirmed decisions.'
      : detailLevel === 'standard'
        ? 'Provide a clear, balanced, structured handoff summary (450–900 words) preserving key technical details, requirements, and progress.'
        : 'Provide a comprehensive, high-detail technical handoff preserving relevant code snippets, exact file paths, constraints, warnings, and unresolved questions.';

  const visibilityNotice =
    meta.partialWarning || truncated
      ? `IMPORTANT VISIBILITY DISCLOSURE: Only ${includedCount} of ${turns.length} message(s) are included below${
          meta.partialWarning ? ` (${meta.partialWarning})` : ''
        }. Explicitly include a brief disclosure at the top stating that this capsule is based only on available content.`
      : `Captured ${turns.length} accessible message(s) from ${
          meta.platform && meta.platform !== 'manual'
            ? SUPPORTED_PLATFORMS[meta.platform].name
            : 'provided transcript'
        }.`;

  const lines = [
    `Create a portable **Conversation Capsule** (${detailLevel.toUpperCase()} mode) in clean Markdown so I can transfer explicit context from this conversation into another AI assistant.`,
    '',
    '### Strict Rules',
    '1. Never invent, assume, or extrapolate missing facts.',
    '2. Clearly distinguish **Confirmed Decisions** from unconfirmed suggestions or brainstormed ideas.',
    '3. Do not silently drop explicit user requirements, constraints, or warnings.',
    '4. Avoid filler conversational chatter; keep only actionable technical and project context.',
    '5. If any section has no information in the accessible messages, write `None specified in available content.`',
    `6. ${depthGuidance}`,
    `7. ${visibilityNotice}`,
    '',
    '### Required Output Structure',
    ...sections,
    '',
    meta.title ? `Conversation Title Hint: ${meta.title}` : null,
    '### Accessible Conversation Content',
    '```text',
    transcript || '[No conversation content provided]',
    '```',
  ].filter((line): line is string => line !== null);

  return { prompt: lines.join('\n'), truncated };
}

export function parseTranscriptText(rawText: string): TranscriptTurn[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const roleHeaderRegex = /^(?:User|You|Human|Assistant|AI|ChatGPT|Gemini|Claude|Perplexity)\s*:\s*/i;
  const lines = trimmed.split(/\r?\n/);

  const turns: TranscriptTurn[] = [];
  let currentRole: MessageRole = 'user';
  let buffer: string[] = [];

  const flush = () => {
    const content = buffer.join('\n').trim();
    if (content) {
      turns.push({ role: currentRole, content, index: turns.length });
    }
    buffer = [];
  };

  let detectedMarkers = false;
  for (const line of lines) {
    const match = line.match(roleHeaderRegex);
    if (match) {
      detectedMarkers = true;
      flush();
      const label = match[0].toLowerCase();
      currentRole =
        label.startsWith('user') || label.startsWith('you') || label.startsWith('human')
          ? 'user'
          : 'assistant';
      const rest = line.slice(match[0].length);
      if (rest.trim()) buffer.push(rest);
    } else {
      buffer.push(line);
    }
  }
  flush();

  if (!detectedMarkers) {
    return [{ role: 'user', content: trimmed, index: 0 }];
  }
  return turns;
}

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)>\]]+/gi) ?? [];
  return Array.from(new Set(matches.map((u) => u.replace(/[.,;]+$/, '')))).slice(0, 12);
}

function extractFilenames(text: string): string[] {
  const matches =
    text.match(
      /\b(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:ts|tsx|js|jsx|mjs|json|md|py|html|css|sql|yml|yaml|env|sh)\b/g,
    ) ?? [];
  return Array.from(new Set(matches)).slice(0, 20);
}

function extractCodeBlocks(turns: TranscriptTurn[], limit: number): string[] {
  const blocks: string[] = [];
  const regex = /```[\w-]*\n([\s\S]*?)```/g;
  for (const turn of turns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(turn.content)) !== null) {
      const full = match[0].trim();
      if (full) blocks.push(full);
      if (blocks.length >= limit) return blocks;
    }
  }
  return blocks;
}

const KNOWN_TECH_TERMS = [
  'React',
  'TypeScript',
  'JavaScript',
  'Vite',
  'Tailwind CSS',
  'Tailwind',
  'Chrome Extension',
  'Manifest V3',
  'IndexedDB',
  'Node.js',
  'Vitest',
  'Next.js',
  'Python',
  'FastAPI',
  'PostgreSQL',
  'Supabase',
  'Docker',
  'SQLite',
  'GraphQL',
  'REST API',
];

function extractTechStack(text: string): string[] {
  const found: string[] = [];
  const lower = text.toLowerCase();
  for (const term of KNOWN_TECH_TERMS) {
    if (lower.includes(term.toLowerCase())) {
      found.push(term);
    }
  }
  return found;
}

function summarizeLines(text: string, maxLines: number, maxChars = 180): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('```'))
    .slice(0, maxLines)
    .map((l) => (l.length > maxChars ? `${l.slice(0, maxChars)}…` : l));
}

/**
 * Deterministic, offline-safe rule-based capsule draft generator.
 * Never fabricates information and explicitly labels partial/heuristic extraction.
 */
export function generateLocalCapsuleDraft(
  turns: TranscriptTurn[],
  detailLevel: CapsuleDetailLevel,
  meta: CapsuleSourceMeta = {},
): { title: string; content: string; partialDisclosure: string } {
  const combined = turns.map((t) => t.content).join('\n\n');
  const userTurns = turns.filter((t) => t.role === 'user');
  const assistantTurns = turns.filter((t) => t.role === 'assistant');

  const derivedTitle =
    meta.title?.trim() ||
    summarizeLines(userTurns[0]?.content ?? combined, 1, 70)[0] ||
    'Conversation Capsule';

  const partialDisclosure = meta.partialWarning
    ? `Local rule-based draft generated from ${turns.length} accessible message(s). ${meta.partialWarning} Review and edit before saving.`
    : `Local rule-based draft generated from ${turns.length} accessible message(s) (no external AI API used). Review and verify decisions before saving.`;

  const urls = extractUrls(combined);
  const files = extractFilenames(combined);
  const stack = extractTechStack(combined);
  const codeLimit = detailLevel === 'quick' ? 1 : detailLevel === 'standard' ? 2 : 5;
  const codeBlocks = extractCodeBlocks(turns, codeLimit);

  const firstUserLines = summarizeLines(userTurns[0]?.content ?? '', detailLevel === 'quick' ? 2 : 5);
  const requirementCandidates = userTurns
    .flatMap((t) => summarizeLines(t.content, detailLevel === 'detailed' ? 6 : 3))
    .slice(0, detailLevel === 'quick' ? 3 : detailLevel === 'standard' ? 6 : 10);

  const questionCandidates = userTurns
    .flatMap((t) => t.content.split(/\r?\n/))
    .map((l) => l.trim())
    .filter((l) => l.endsWith('?'))
    .slice(0, 5);

  const lastAssistantSummary = assistantTurns.length
    ? summarizeLines(
        assistantTurns[assistantTurns.length - 1]!.content,
        detailLevel === 'quick' ? 2 : detailLevel === 'standard' ? 4 : 7,
      )
    : [];

  const md: string[] = [
    `> **Context Disclosure:** ${partialDisclosure}`,
    '',
    `## Project or Conversation Title`,
    derivedTitle,
    '',
    `## Main Objective`,
    firstUserLines.length > 0
      ? firstUserLines.map((l) => `- ${l}`).join('\n')
      : '- Not explicitly extracted; add main objective.',
    '',
    `## Background`,
    meta.url
      ? `- Source: ${meta.platform && meta.platform !== 'manual' ? SUPPORTED_PLATFORMS[meta.platform].name : 'Transcript'} (${meta.url})`
      : '- Source: Manual transcript',
    `- Messages captured: ${turns.length} (${userTurns.length} user, ${assistantTurns.length} assistant)`,
    '',
    `## Important Facts`,
    '- Extracted locally without AI summarization; verify key facts before sharing.',
    '',
    `## User Requirements`,
    requirementCandidates.length > 0
      ? requirementCandidates.map((r) => `- ${r}`).join('\n')
      : '- None specified in available content.',
    '',
    `## User Preferences Explicitly Expressed`,
    '- Review transcript and add any explicit tone/tooling constraints.',
    '',
    `## Confirmed Decisions (vs. Suggestions)`,
    '- Confirmed decisions: *(verify and move confirmed items here)*',
    '- Suggestions / unconfirmed options: *(review assistant recommendations below)*',
    '',
    `## Technical Stack`,
    stack.length > 0 ? stack.map((s) => `- ${s}`).join('\n') : '- None explicitly detected.',
    '',
    `## Code Snippets`,
    codeBlocks.length > 0 ? codeBlocks.join('\n\n') : '- None detected in accessible messages.',
    '',
    `## Important Links`,
    urls.length > 0 ? urls.map((u) => `- ${u}`).join('\n') : '- None detected.',
    '',
    `## Files and Filenames Mentioned`,
    files.length > 0 ? files.map((f) => `- \`${f}\``).join('\n') : '- None detected.',
    '',
    `## Completed Work`,
    '- Review the latest assistant progress below and list finished steps.',
    '',
    `## Current Progress`,
    lastAssistantSummary.length > 0
      ? lastAssistantSummary.map((l) => `- ${l}`).join('\n')
      : '- No assistant response captured yet.',
    '',
    `## Pending Tasks`,
    '- Add remaining tasks before inserting into another AI platform.',
    '',
    `## Unresolved Questions`,
    questionCandidates.length > 0
      ? questionCandidates.map((q) => `- ${q}`).join('\n')
      : '- None detected.',
    '',
    `## Constraints and Limitations`,
    '- Context transferred explicitly via text; receiving AI has no access to previous platform memory.',
    '',
    `## Important Warnings`,
    '- Do not rely on unverified suggestions as confirmed decisions.',
    '',
    `## Recommended Next Action for the Receiving AI`,
    'Review the objective, requirements, confirmed decisions, and current progress above, then confirm understanding and propose the immediate next step.',
  ];

  return {
    title: derivedTitle,
    content: md.join('\n'),
    partialDisclosure,
  };
}

export function formatCapsuleForTransfer(capsule: Capsule): string {
  const sourceName =
    capsule.sourcePlatform === 'manual'
      ? 'Manual / Multi-source'
      : SUPPORTED_PLATFORMS[capsule.sourcePlatform].name;

  return [
    `[AI Companion — Conversation Capsule Context Transfer]`,
    `Title: ${capsule.title}`,
    `Source Platform: ${sourceName} | Version: v${capsule.version} | Mode: ${capsule.detailLevel}`,
    `Note: This is explicit user-curated text context (not hidden model memory). Please continue helping based on the details below without inventing missing requirements.`,
    '',
    capsule.content.trim(),
    '',
    `---`,
    `Please acknowledge this project context and tell me how you'd like to proceed with the Recommended Next Action.`,
  ].join('\n');
}
