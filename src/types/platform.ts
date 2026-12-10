export type AIPlatform = 'chatgpt' | 'gemini' | 'claude' | 'perplexity';

export interface PlatformInfo {
  id: AIPlatform;
  name: string;
  shortName: string;
  domains: string[];
  homeUrl: string;
}

export const SUPPORTED_PLATFORMS: Record<AIPlatform, PlatformInfo> = {
  chatgpt: {
    id: 'chatgpt',
    name: 'ChatGPT',
    shortName: 'ChatGPT',
    domains: ['chatgpt.com', 'chat.openai.com'],
    homeUrl: 'https://chatgpt.com',
  },
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    domains: ['gemini.google.com'],
    homeUrl: 'https://gemini.google.com',
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    shortName: 'Claude',
    domains: ['claude.ai'],
    homeUrl: 'https://claude.ai',
  },
  perplexity: {
    id: 'perplexity',
    name: 'Perplexity',
    shortName: 'Perplexity',
    domains: ['perplexity.ai', 'www.perplexity.ai'],
    homeUrl: 'https://www.perplexity.ai',
  },
};

export function detectPlatformFromUrl(rawUrl: string | undefined): PlatformInfo | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    for (const platform of Object.values(SUPPORTED_PLATFORMS)) {
      if (platform.domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))) {
        return platform;
      }
    }
    return null;
  } catch {
    return null;
  }
}
