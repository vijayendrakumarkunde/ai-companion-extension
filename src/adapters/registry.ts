import { detectPlatformFromUrl, type AIPlatform } from '@/types/platform';
import { chatGptAdapter } from './chatgpt';
import type { PlatformAdapter } from './types';

const adapters: Partial<Record<AIPlatform, PlatformAdapter>> = {
  chatgpt: chatGptAdapter,
};

export function getAdapterByPlatform(platform: AIPlatform): PlatformAdapter | null {
  return adapters[platform] ?? null;
}

export function getAdapterForUrl(url: string): PlatformAdapter | null {
  const detected = detectPlatformFromUrl(url);
  if (!detected) return null;
  return adapters[detected.id] ?? null;
}

export function listRegisteredAdapters(): PlatformAdapter[] {
  return Object.values(adapters).filter((a): a is PlatformAdapter => Boolean(a));
}
