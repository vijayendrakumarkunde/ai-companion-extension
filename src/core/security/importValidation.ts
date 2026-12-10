import type { CapsuleDetailLevel } from '@/types/models';
import { SUPPORTED_PLATFORMS, type AIPlatform } from '@/types/platform';

const MAX_IMPORT_BYTES = 2 * 1024 * 1024; // 2 MB

export interface ValidatedCapsuleImport {
  title: string;
  content: string;
  sourcePlatform: AIPlatform | 'manual';
  sourceConversationUrl: string | null;
  tags: string[];
  detailLevel: CapsuleDetailLevel;
  partialDisclosure: string | null;
}

export class ImportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImportValidationError';
  }
}

function isValidDetailLevel(val: unknown): val is CapsuleDetailLevel {
  return val === 'quick' || val === 'standard' || val === 'detailed';
}

function isValidPlatformOrManual(val: unknown): val is AIPlatform | 'manual' {
  if (val === 'manual') return true;
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(SUPPORTED_PLATFORMS, val);
}

function validateSafeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function validateCapsuleJsonImport(rawText: string): ValidatedCapsuleImport[] {
  if (!rawText || !rawText.trim()) {
    throw new ImportValidationError('Import file is empty.');
  }
  if (rawText.length > MAX_IMPORT_BYTES) {
    throw new ImportValidationError('Import file exceeds the 2 MB safety limit.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new ImportValidationError('Invalid JSON syntax. Please select a valid AI Companion JSON export.');
  }

  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (typeof parsed === 'object' && parsed !== null) {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.capsules)) {
      items = obj.capsules;
    } else if (typeof obj.capsule === 'object' && obj.capsule !== null) {
      items = [obj.capsule];
    } else {
      items = [obj];
    }
  } else {
    throw new ImportValidationError('JSON root must be a capsule object or array.');
  }

  if (items.length === 0) {
    throw new ImportValidationError('No capsules were found in the JSON file.');
  }

  const validated: ValidatedCapsuleImport[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const entry = items[i];
    if (typeof entry !== 'object' || entry === null) {
      throw new ImportValidationError(`Invalid capsule entry at index ${i}.`);
    }
    const record = entry as Record<string, unknown>;
    const title = typeof record.title === 'string' ? record.title.trim().slice(0, 200) : '';
    const content = typeof record.content === 'string' ? record.content.trim() : '';

    if (!title) {
      throw new ImportValidationError(`Capsule at index ${i} is missing a valid title.`);
    }
    if (!content) {
      throw new ImportValidationError(`Capsule "${title}" has empty content.`);
    }

    const tags = Array.isArray(record.tags)
      ? record.tags.filter((t): t is string => typeof t === 'string').slice(0, 30)
      : [];

    validated.push({
      title,
      content,
      sourcePlatform: isValidPlatformOrManual(record.sourcePlatform)
        ? record.sourcePlatform
        : 'manual',
      sourceConversationUrl: validateSafeUrl(record.sourceConversationUrl),
      tags,
      detailLevel: isValidDetailLevel(record.detailLevel) ? record.detailLevel : 'standard',
      partialDisclosure:
        typeof record.partialDisclosure === 'string'
          ? record.partialDisclosure.trim().slice(0, 500) || null
          : null,
    });
  }

  return validated;
}

export function validateCapsuleMarkdownImport(
  rawText: string,
  fallbackFilename?: string,
): ValidatedCapsuleImport {
  if (!rawText || !rawText.trim()) {
    throw new ImportValidationError('Markdown file is empty.');
  }
  if (rawText.length > MAX_IMPORT_BYTES) {
    throw new ImportValidationError('Markdown file exceeds the 2 MB safety limit.');
  }

  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  let title = '';
  let contentStart = 0;

  if (lines[0]?.startsWith('# ')) {
    title = lines[0].slice(2).trim().slice(0, 200);
    contentStart = 1;
  }

  if (!title && fallbackFilename) {
    title = fallbackFilename.replace(/\.md$/i, '').replace(/[-_]+/g, ' ').trim().slice(0, 200);
  }
  if (!title) {
    title = 'Imported Capsule';
  }

  const body = lines.slice(contentStart).join('\n').trim() || rawText.trim();

  return {
    title,
    content: body,
    sourcePlatform: 'manual',
    sourceConversationUrl: null,
    tags: ['imported'],
    detailLevel: 'standard',
    partialDisclosure: 'Imported from external Markdown file.',
  };
}
