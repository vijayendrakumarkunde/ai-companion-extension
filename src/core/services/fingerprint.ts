import type { CheckpointContext, MessageRole } from '@/types/models';
import type { AIPlatform } from '@/types/platform';

export interface CandidateMessage {
  role: MessageRole;
  content: string;
  index: number;
  contextBefore?: string;
  contextAfter?: string;
}

export interface FingerprintTarget {
  role: MessageRole;
  content: string;
  messageIndex: number;
  messageFingerprint: string;
  context?: CheckpointContext;
}

export type MatchStrategy = 'exact-fingerprint' | 'high-similarity' | 'excerpt-containment';

export type LocateCandidateResult =
  | {
      found: true;
      index: number;
      strategy: MatchStrategy;
      confidence: number;
    }
  | {
      found: false;
      reason: 'NO_MESSAGES' | 'MESSAGE_NOT_FOUND' | 'AMBIGUOUS_MATCH';
    };

/**
 * Normalize message text for deterministic fingerprinting and cross-render matching.
 * Strips zero-width characters and collapses whitespace while preserving semantic tokens.
 */
export function normalizeMessageText(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Dual-seed deterministic 32-bit FNV-1a hash producing an invariant 16-hex + length signature.
 */
function fnv1aHex(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function computeMessageFingerprint(role: MessageRole, content: string): string {
  const normalized = normalizeMessageText(content);
  const payload = `${role}::${normalized}`;
  const h1 = fnv1aHex(payload, 0x811c9dc5);
  const h2 = fnv1aHex(payload.split('').reverse().join(''), 0x050c5d1f);
  return `fp1_${h1}${h2}_${normalized.length}`;
}

export function normalizeConversationUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.toLowerCase();
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    // Unify legacy chat.openai.com and chatgpt.com hostnames for conversation matching
    const normalizedHost =
      hostname === 'chat.openai.com' ? 'chatgpt.com' : hostname;
    return `${url.protocol}//${normalizedHost}${pathname}`;
  } catch {
    return rawUrl.trim();
  }
}

export function extractConversationId(rawUrl: string, platform: AIPlatform): string | null {
  try {
    const url = new URL(rawUrl);
    const path = url.pathname.replace(/\/+$/, '');
    if (platform === 'chatgpt') {
      const match = path.match(/\/c\/([a-zA-Z0-9_-]+)/);
      return match?.[1] ?? null;
    }
    if (platform === 'gemini') {
      const match = path.match(/\/app\/([a-zA-Z0-9_-]+)/);
      return match?.[1] ?? null;
    }
    if (platform === 'claude') {
      const match = path.match(/\/chat\/([a-zA-Z0-9_-]+)/);
      return match?.[1] ?? null;
    }
    if (platform === 'perplexity') {
      const match = path.match(/\/search\/([a-zA-Z0-9._-]+)/);
      return match?.[1] ?? null;
    }
    return null;
  } catch {
    return null;
  }
}

export function buildContextSnippet(raw: string | undefined, maxLen = 140): string | undefined {
  if (!raw) return undefined;
  const normalized = normalizeMessageText(raw);
  if (!normalized) return undefined;
  return normalized.length > maxLen ? `${normalized.slice(0, maxLen)}…` : normalized;
}

/**
 * Computes Dice coefficient over character bigrams (0..1) for minor DOM formatting drift.
 */
export function computeTextSimilarity(aRaw: string, bRaw: string): number {
  const a = normalizeMessageText(aRaw).toLowerCase();
  const b = normalizeMessageText(bRaw).toLowerCase();
  if (!a && !b) return 1;
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}

function scoreContextAndPosition(
  candidate: CandidateMessage,
  target: FingerprintTarget,
): number {
  let score = 0;
  const beforeTarget = target.context?.before ? normalizeMessageText(target.context.before).replace(/…$/, '') : '';
  const afterTarget = target.context?.after ? normalizeMessageText(target.context.after).replace(/…$/, '') : '';

  if (beforeTarget && candidate.contextBefore) {
    const beforeCandidate = normalizeMessageText(candidate.contextBefore);
    if (beforeCandidate.startsWith(beforeTarget) || computeTextSimilarity(beforeCandidate, beforeTarget) >= 0.8) {
      score += 50;
    }
  }

  if (afterTarget && candidate.contextAfter) {
    const afterCandidate = normalizeMessageText(candidate.contextAfter);
    if (afterCandidate.startsWith(afterTarget) || computeTextSimilarity(afterCandidate, afterTarget) >= 0.8) {
      score += 50;
    }
  }

  const indexDelta = Math.abs(candidate.index - target.messageIndex);
  score -= Math.min(indexDelta, 40) * 0.5;
  return score;
}

/**
 * High-precision message matcher.
 * Never falls back to index-only matching if content does not verify.
 */
export function locateBestMatchingMessage(
  messages: CandidateMessage[],
  target: FingerprintTarget,
): LocateCandidateResult {
  if (messages.length === 0) {
    return { found: false, reason: 'NO_MESSAGES' };
  }

  const roleMatches = messages.filter((msg) => msg.role === target.role);
  if (roleMatches.length === 0) {
    return { found: false, reason: 'MESSAGE_NOT_FOUND' };
  }

  // Pass 1: Exact deterministic fingerprint match
  const exactMatches = roleMatches.filter(
    (msg) => computeMessageFingerprint(msg.role, msg.content) === target.messageFingerprint,
  );

  if (exactMatches.length === 1) {
    return {
      found: true,
      index: exactMatches[0]!.index,
      strategy: 'exact-fingerprint',
      confidence: 1,
    };
  }

  if (exactMatches.length > 1) {
    // Disambiguate identical messages (e.g. repeated "continue") using context & nearest position
    const ranked = [...exactMatches].sort(
      (a, b) => scoreContextAndPosition(b, target) - scoreContextAndPosition(a, target),
    );
    const best = ranked[0]!;
    const runnerUp = ranked[1]!;
    if (scoreContextAndPosition(best, target) === scoreContextAndPosition(runnerUp, target)) {
      return { found: false, reason: 'AMBIGUOUS_MATCH' };
    }
    return {
      found: true,
      index: best.index,
      strategy: 'exact-fingerprint',
      confidence: 0.96,
    };
  }

  // Pass 2: High-confidence similarity for long messages with minor DOM formatting changes
  const normalizedTarget = normalizeMessageText(target.content);
  if (normalizedTarget.length >= 24) {
    const scored = roleMatches
      .map((msg) => ({
        msg,
        similarity: computeTextSimilarity(msg.content, normalizedTarget),
      }))
      .filter((entry) => entry.similarity >= 0.9)
      .sort((a, b) => {
        if (Math.abs(b.similarity - a.similarity) > 0.02) {
          return b.similarity - a.similarity;
        }
        return scoreContextAndPosition(b.msg, target) - scoreContextAndPosition(a.msg, target);
      });

    if (scored.length === 1) {
      return {
        found: true,
        index: scored[0]!.msg.index,
        strategy: 'high-similarity',
        confidence: scored[0]!.similarity,
      };
    }

    if (scored.length > 1) {
      const top = scored[0]!;
      const second = scored[1]!;
      const topRank = top.similarity * 100 + scoreContextAndPosition(top.msg, target);
      const secondRank = second.similarity * 100 + scoreContextAndPosition(second.msg, target);
      if (topRank > secondRank + 1) {
        return {
          found: true,
          index: top.msg.index,
          strategy: 'high-similarity',
          confidence: top.similarity,
        };
      }
      return { found: false, reason: 'AMBIGUOUS_MATCH' };
    }
  }

  // Pass 3: Unique excerpt containment (supports text-selection & click-anywhere checkpoints)
  if (normalizedTarget.length >= 12) {
    const targetLower = normalizedTarget.toLowerCase();
    const roleContainment = roleMatches.filter((msg) =>
      normalizeMessageText(msg.content).toLowerCase().includes(targetLower),
    );
    const containmentPool =
      roleContainment.length > 0
        ? roleContainment
        : messages.filter((msg) =>
            normalizeMessageText(msg.content).toLowerCase().includes(targetLower),
          );

    if (containmentPool.length === 1) {
      return {
        found: true,
        index: containmentPool[0]!.index,
        strategy: 'excerpt-containment',
        confidence: 0.92,
      };
    }

    if (containmentPool.length > 1) {
      const ranked = [...containmentPool].sort(
        (a, b) => scoreContextAndPosition(b, target) - scoreContextAndPosition(a, target),
      );
      const best = ranked[0]!;
      const runnerUp = ranked[1]!;
      if (scoreContextAndPosition(best, target) > scoreContextAndPosition(runnerUp, target)) {
        return {
          found: true,
          index: best.index,
          strategy: 'excerpt-containment',
          confidence: 0.88,
        };
      }
      return { found: false, reason: 'AMBIGUOUS_MATCH' };
    }
  }

  // Strictly refuse index-only fallback
  return { found: false, reason: 'MESSAGE_NOT_FOUND' };
}
