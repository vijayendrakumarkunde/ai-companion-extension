import type {
  ConversationMeta,
  PlatformCapabilities,
  SerializedPageMessage,
} from '@/adapters/types';
import type { StoreName } from '@/core/storage/types';
import type {
  Checkpoint,
  CheckpointContext,
  ExtensionSettings,
  MessageRole,
  PendingJumpState,
} from './models';
import type { AIPlatform } from './platform';

export interface SaveCheckpointPayload {
  title?: string;
  content: string;
  role: MessageRole;
  platform: AIPlatform;
  conversationTitle?: string;
  conversationUrl: string;
  messageIndex: number;
  context?: CheckpointContext;
  tags?: string[];
}

export type ExtensionMessage =
  | { type: 'PING' }
  | { type: 'GET_ACTIVE_TAB_CONTEXT' }
  | { type: 'GET_PAGE_STATUS' }
  | { type: 'GET_PAGE_MESSAGES' }
  | { type: 'OPEN_DASHBOARD'; route?: string }
  | { type: 'SAVE_CHECKPOINT'; payload: SaveCheckpointPayload }
  | { type: 'GET_CHECKPOINTS_FOR_URL'; url: string; platform: AIPlatform }
  | { type: 'GET_SETTINGS' }
  | { type: 'JUMP_TO_CHECKPOINT'; checkpointId: string }
  | { type: 'EXECUTE_CHECKPOINT_JUMP'; jump: PendingJumpState }
  | { type: 'GET_PENDING_JUMP' }
  | { type: 'CLEAR_PENDING_JUMP' }
  | { type: 'DATA_CHANGED'; collection: StoreName | 'settings' }
  | { type: 'CHECKPOINTS_UPDATED' }
  | { type: 'INSERT_INTO_COMPOSER'; text: string }
  | { type: 'LIST_SUPPORTED_TABS' }
  | { type: 'READ_TAB_CONVERSATION'; tabId: number }
  | { type: 'INSERT_INTO_TAB'; tabId: number; text: string; focusTab?: boolean }
  | { type: 'START_PICK_MODE'; tabId?: number };

export interface ActiveTabContextResponse {
  ok: true;
  tabId: number | null;
  url: string | null;
  title: string | null;
  platform: AIPlatform | null;
}

export interface PageStatusResponse {
  ok: true;
  platform: AIPlatform | null;
  url: string;
  title: string;
  ready: boolean;
  capabilities?: PlatformCapabilities;
}

export interface PageMessagesResponse {
  ok: boolean;
  meta?: ConversationMeta;
  messages?: SerializedPageMessage[];
  capabilities?: PlatformCapabilities;
  diagnostics?: string;
  error?: string;
}

export interface SaveCheckpointResponse {
  ok: boolean;
  checkpoint?: Checkpoint;
  status?: 'created' | 'duplicate';
  error?: string;
}

export interface UrlCheckpointsResponse {
  ok: boolean;
  fingerprints?: string[];
  error?: string;
}

export interface SettingsResponse {
  ok: boolean;
  settings?: ExtensionSettings;
  error?: string;
}

export interface JumpToCheckpointResponse {
  ok: boolean;
  openedNewTab?: boolean;
  located?: boolean;
  fallbackReason?: string;
  message?: string;
  error?: string;
}

export interface PendingJumpResponse {
  ok: boolean;
  jump: PendingJumpState | null;
}

export interface ExecuteJumpResult {
  ok: boolean;
  located: boolean;
  reason?: string;
  message?: string;
}

export interface SupportedTabInfo {
  tabId: number;
  title: string;
  url: string;
  platform: AIPlatform;
  active: boolean;
  adapterReady: boolean;
}

export interface ListSupportedTabsResponse {
  ok: boolean;
  tabs?: SupportedTabInfo[];
  error?: string;
}

export interface InsertIntoTabResponse {
  ok: boolean;
  method?: 'textarea' | 'contenteditable';
  reason?: string;
  message?: string;
  error?: string;
}

export interface GenericAckResponse {
  ok: boolean;
  error?: string;
}
