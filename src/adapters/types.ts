import type { MatchStrategy } from '@/core/services/fingerprint';
import type { CheckpointContext, MessageRole } from '@/types/models';
import type { AIPlatform } from '@/types/platform';

export interface ExtractedMessage {
  index: number;
  role: MessageRole;
  content: string;
  fingerprint: string;
  element: HTMLElement;
  actionAnchor: HTMLElement;
  contextBefore?: string;
  contextAfter?: string;
}

export interface SerializedPageMessage {
  index: number;
  role: MessageRole;
  content: string;
  fingerprint: string;
  contextBefore?: string;
  contextAfter?: string;
}

export interface ConversationMeta {
  platform: AIPlatform;
  title: string;
  url: string;
  conversationId: string | null;
  partialWarning: string | null;
}

export interface PlatformCapabilities {
  platform: AIPlatform;
  canDetectMessages: boolean;
  canDetectComposer: boolean;
  messageCount: number;
  missingSelectors: string[];
}

export type InsertComposerResult =
  | {
      ok: true;
      method: 'textarea' | 'contenteditable';
    }
  | {
      ok: false;
      reason: 'COMPOSER_NOT_FOUND' | 'COMPOSER_DISABLED';
      message: string;
    };

export interface CheckpointLocationTarget {
  checkpointId: string;
  platform: AIPlatform;
  conversationUrl: string;
  role: MessageRole;
  messageIndex: number;
  messageFingerprint: string;
  content: string;
  context?: CheckpointContext;
}

export interface HighlightMessageOptions {
  targetContent?: string;
  behavior?: ScrollBehavior;
}

export type LocateMessageResult =
  | {
      found: true;
      message: ExtractedMessage;
      strategy: MatchStrategy;
      confidence: number;
    }
  | {
      found: false;
      reason: 'CONVERSATION_MISMATCH' | 'NO_MESSAGES' | 'MESSAGE_NOT_FOUND' | 'AMBIGUOUS_MATCH';
      message: string;
    };

export interface DetectedChatImage {
  src: string;
  alt: string;
  element: HTMLImageElement;
  actionAnchor: HTMLElement;
}

export interface PlatformAdapter {
  readonly platform: AIPlatform;
  readonly displayName: string;
  matchesUrl(url: string): boolean;
  isSameConversation(currentUrl: string, targetUrl: string): boolean;
  getConversationMeta(): ConversationMeta;
  getMessages(): ExtractedMessage[];
  getGeneratedImages?(): DetectedChatImage[];
  getComposer(): HTMLElement | null;
  insertIntoComposer(text: string): InsertComposerResult;
  locateCheckpoint(target: CheckpointLocationTarget): LocateMessageResult;
  highlightMessage(element: HTMLElement, options?: HighlightMessageOptions): () => void;
  getCapabilities(): PlatformCapabilities;
  observeConversation(onChange: () => void): () => void;
}
