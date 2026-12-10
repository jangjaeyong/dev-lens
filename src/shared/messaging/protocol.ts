import type {
  AiRunRequest,
  AiSettings,
  AiStreamChunkPayload,
  AiStreamDonePayload,
  AiTestConnectionRequest,
  AiTestConnectionResult,
} from '../types/ai';
import type {
  NetworkRequestRecord,
  NetworkResponseBodyResult,
} from '../types/network';
import type { PerformanceSnapshot } from '../types/performance';
import type {
  ContentRecorderTogglePayload,
  ContentRecorderToggleResult,
  ContentReplayStepPayload,
  ContentReplayStepResult,
  RawRecorderActionPayload,
  RecorderAssertion,
  RecordedAction,
  RecorderOptions,
  RecorderStateSnapshot,
  ReplaySpeed,
  ReplayStateSnapshot,
} from '../types/recorder';
import type {
  ScreenshotCaptureOptions,
  ScreenshotCleanupResult,
  ScreenshotPageMetrics,
  ScreenshotPreparePayload,
  ScreenshotProgressEvent,
  ScreenshotResult,
  ScreenshotScrollPayload,
  ScreenshotScrollResult,
} from '../types/screenshot';
import type {
  CookieIdentifier,
  CookieMutationResult,
  CookieWriteInput,
  StorageAreaTab,
  StorageSnapshot,
  StorageTarget,
  WebStorageArea,
  WebStorageItem,
  WebStorageMutationResult,
} from '../types/storage';
import type { FeatureTab, TabContext } from '../types/tab';

export const PROTOCOL_VERSION = 1;
export const SIDEPANEL_PORT_NAME = 'devlens:sidepanel';
export const DETACHED_PORT_NAME = 'devlens:detached';

export type ErrorCode =
  | 'INVALID_MESSAGE'
  | 'UNSUPPORTED_TAB'
  | 'CONTENT_UNREACHABLE'
  | 'DEBUGGER_ERROR'
  | 'STORAGE_ERROR'
  | 'PERFORMANCE_ERROR'
  | 'SCREENSHOT_ERROR'
  | 'CAPTURE_CANCELLED'
  | 'RECORDER_ERROR'
  | 'AI_ERROR'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL_ERROR';

export interface MessageError {
  code: ErrorCode;
  message: string;
}

export type MessageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: MessageError };

/**
 * Request/Response contracts targeting the Background Service Worker
 * (typically initiated by the Side Panel UI).
 */
export interface BackgroundRequestMap {
  'SYSTEM:PING': {
    request: { source: 'sidepanel' | 'content' };
    response: { pong: true; source: 'background'; timestamp: number };
  };
  'SYSTEM:GET_ACTIVE_TAB': {
    request: { windowId?: number; tabId?: number } | undefined;
    response: { tab: TabContext | null };
  };
  'SYSTEM:OPEN_DETACHED_WINDOW': {
    request: {
      tabId: number;
      sourceWindowId?: number;
      featureTab?: FeatureTab;
    };
    response: {
      windowId: number;
      reused: boolean;
    };
  };
  'SYSTEM:PING_CONTENT': {
    request: { tabId?: number; windowId?: number };
    response: {
      tabId: number;
      pong: true;
      url: string;
      readyState: DocumentReadyState;
      timestamp: number;
    };
  };

  // Feature 1: Network Inspector (CDP Network domain)
  'NETWORK:START_CAPTURE': {
    request: { tabId: number };
    response: {
      attached: boolean;
      tabId: number;
      requests: NetworkRequestRecord[];
    };
  };
  'NETWORK:STOP_CAPTURE': {
    request: { tabId: number };
    response: { detached: boolean; tabId: number };
  };
  'NETWORK:GET_STATE': {
    request: { tabId: number };
    response: {
      tabId: number;
      capturing: boolean;
      requests: NetworkRequestRecord[];
    };
  };
  'NETWORK:CLEAR': {
    request: { tabId: number };
    response: { cleared: boolean; tabId: number };
  };
  'NETWORK:GET_RESPONSE_BODY': {
    request: { tabId: number; requestId: string; recordId?: string };
    response: NetworkResponseBodyResult;
  };
  // Feature 2: Storage Inspector (Cookies, LocalStorage, SessionStorage)
  'STORAGE:GET_ALL': {
    request: StorageTarget;
    response: StorageSnapshot;
  };
  'STORAGE:SET_WEB_ITEM': {
    request: StorageTarget & {
      area: WebStorageArea;
      key: string;
      value: string;
      previousKey?: string;
    };
    response: WebStorageMutationResult;
  };
  'STORAGE:REMOVE_WEB_ITEM': {
    request: StorageTarget & {
      area: WebStorageArea;
      key: string;
    };
    response: WebStorageMutationResult;
  };
  'STORAGE:CLEAR_WEB_AREA': {
    request: StorageTarget & {
      area: WebStorageArea;
    };
    response: WebStorageMutationResult;
  };
  'STORAGE:SET_COOKIE': {
    request: StorageTarget & {
      cookie: CookieWriteInput;
      original?: CookieIdentifier;
    };
    response: CookieMutationResult;
  };
  'STORAGE:REMOVE_COOKIE': {
    request: StorageTarget & {
      cookie: CookieIdentifier;
    };
    response: CookieMutationResult;
  };
  'STORAGE:CLEAR_COOKIES': {
    request: StorageTarget;
    response: CookieMutationResult;
  };
  // Feature 3: Performance Inspector (Navigation Timing, Paint/LCP, Resource Timing)
  'PERFORMANCE:COLLECT': {
    request: { tabId: number };
    response: PerformanceSnapshot;
  };
  'PERFORMANCE:REMEASURE': {
    request: { tabId: number; bypassCache?: boolean };
    response: PerformanceSnapshot;
  };

  // Feature 4: Full-page Screenshot Capture (Scroll + Offscreen Canvas Stitch)
  'SCREENSHOT:CAPTURE_FULL_PAGE': {
    request: ScreenshotCaptureOptions;
    response: ScreenshotResult;
  };
  'SCREENSHOT:CANCEL': {
    request: { tabId?: number };
    response: { cancelled: boolean };
  };

  // Feature 5: Browser Action Recorder (strictly scoped per tabId)
  'RECORDER:GET_STATE': {
    request: { tabId: number };
    response: RecorderStateSnapshot;
  };
  'RECORDER:START': {
    request: { tabId: number; options?: Partial<RecorderOptions> };
    response: RecorderStateSnapshot;
  };
  'RECORDER:PAUSE': {
    request: { tabId: number };
    response: RecorderStateSnapshot;
  };
  'RECORDER:RESUME': {
    request: { tabId: number; options?: Partial<RecorderOptions> };
    response: RecorderStateSnapshot;
  };
  'RECORDER:STOP': {
    request: { tabId: number };
    response: RecorderStateSnapshot;
  };
  'RECORDER:UPDATE_OPTIONS': {
    request: { tabId: number; options: Partial<RecorderOptions> };
    response: RecorderStateSnapshot;
  };
  'RECORDER:CLEAR': {
    request: { tabId: number };
    response: RecorderStateSnapshot;
  };
  'RECORDER:INSERT_ASSERTION': {
    request: { tabId: number; afterActionId: string; assertion: RecorderAssertion };
    response: RecorderStateSnapshot;
  };
  'RECORDER:DELETE_ACTION': {
    request: { tabId: number; actionId: string };
    response: RecorderStateSnapshot;
  };
  'RECORDER:REPLAY_GET_STATE': {
    request: { tabId: number };
    response: ReplayStateSnapshot;
  };
  'RECORDER:REPLAY_START': {
    request: { tabId: number; speed?: ReplaySpeed };
    response: ReplayStateSnapshot;
  };
  'RECORDER:REPLAY_STOP': {
    request: { tabId: number };
    response: ReplayStateSnapshot;
  };

  // Common AI Assistant Engine (BYOK: Gemini / OpenAI / Claude)
  'AI:GET_SETTINGS': {
    request: undefined;
    response: AiSettings;
  };
  'AI:SAVE_SETTINGS': {
    request: AiSettings;
    response: AiSettings;
  };
  'AI:TEST_CONNECTION': {
    request: AiTestConnectionRequest;
    response: AiTestConnectionResult;
  };
  'AI:RUN_STREAM': {
    request: AiRunRequest;
    response: { started: true; requestId: string; provider: AiSettings['provider']; model: string };
  };
  'AI:CANCEL': {
    request: { requestId: string };
    response: { cancelled: boolean };
  };
}

export type BackgroundRequestType = keyof BackgroundRequestMap;

export interface BackgroundRequestEnvelope<
  K extends BackgroundRequestType = BackgroundRequestType,
> {
  kind: 'request';
  target: 'background';
  version: number;
  type: K;
  payload: BackgroundRequestMap[K]['request'];
}

/**
 * Request/Response contracts targeting a tab's Content Script
 * (initiated by the Background Service Worker).
 */
export interface ContentRequestMap {
  'CONTENT:PING': {
    request: undefined;
    response: {
      pong: true;
      url: string;
      readyState: DocumentReadyState;
      timestamp: number;
    };
  };

  // Feature domain commands delegated to page context
  'CONTENT:STORAGE_SNAPSHOT': {
    request: undefined;
    response: {
      origin: string;
      localStorage: WebStorageItem[];
      sessionStorage: WebStorageItem[];
      errors: { localStorage?: string; sessionStorage?: string };
      timestamp: number;
    };
  };
  'CONTENT:PERFORMANCE_SNAPSHOT': {
    request: undefined;
    response: { ready: boolean };
  };
  'CONTENT:SCREENSHOT_PREPARE': {
    request: ScreenshotPreparePayload;
    response: ScreenshotPageMetrics;
  };
  'CONTENT:SCREENSHOT_SCROLL': {
    request: ScreenshotScrollPayload;
    response: ScreenshotScrollResult;
  };
  'CONTENT:SCREENSHOT_CLEANUP': {
    request: undefined;
    response: ScreenshotCleanupResult;
  };
  'CONTENT:RECORDER_TOGGLE': {
    request: ContentRecorderTogglePayload;
    response: ContentRecorderToggleResult;
  };
  'CONTENT:RECORDER_REPLAY_STEP': {
    request: ContentReplayStepPayload;
    response: ContentReplayStepResult;
  };
  'CONTENT:RECORDER_REPLAY_CLEANUP': {
    request: { replayId: number };
    response: { cleaned: true };
  };
}

export type ContentRequestType = keyof ContentRequestMap;

export interface ContentRequestEnvelope<
  K extends ContentRequestType = ContentRequestType,
> {
  kind: 'request';
  target: 'content';
  version: number;
  type: K;
  payload: ContentRequestMap[K]['request'];
}

/**
 * Request/Response contracts targeting the Offscreen Document
 * (initiated by the Background Service Worker for high-resolution canvas stitching).
 */
export interface OffscreenRequestMap {
  'OFFSCREEN:PING': {
    request: undefined;
    response: { pong: true };
  };
  'OFFSCREEN:INIT_CANVAS': {
    request: {
      captureId: string;
      totalWidthCss: number;
      totalHeightCss: number;
      viewportWidthCss: number;
      viewportHeightCss: number;
      devicePixelRatio: number;
      maxCanvasHeight: number;
    };
    response: { ready: true };
  };
  'OFFSCREEN:DRAW_SLICE': {
    request: {
      captureId: string;
      dataUrl: string;
      srcTopCss: number;
      srcBottomCss: number;
      destTopCss: number;
      viewportWidthCss: number;
      viewportHeightCss: number;
      isFirst: boolean;
      totalHeightCss: number;
    };
    response: {
      canvasWidth: number;
      canvasHeight: number;
      scaleX: number;
      scaleY: number;
      outputScale: number;
    };
  };
  'OFFSCREEN:FINALIZE_CANVAS': {
    request: {
      captureId: string;
    };
    response: {
      captureId: string;
      width: number;
      height: number;
      byteSize: number;
      outputScale: number;
    };
  };
  'OFFSCREEN:ABORT_CANVAS': {
    request: {
      captureId?: string;
    };
    response: { aborted: true };
  };
  'OFFSCREEN:ENCODE_VIEWPORT': {
    request: {
      captureId: string;
      dataUrl: string;
    };
    response: {
      captureId: string;
      width: number;
      height: number;
      byteSize: number;
    };
  };
}

export type OffscreenRequestType = keyof OffscreenRequestMap;

export interface OffscreenRequestEnvelope<
  K extends OffscreenRequestType = OffscreenRequestType,
> {
  kind: 'request';
  target: 'offscreen';
  version: number;
  type: K;
  payload: OffscreenRequestMap[K]['request'];
}

/**
 * Push events sent from Content Script -> Background Service Worker.
 */
export type ContentPushEvent =
  | {
      kind: 'event';
      channel: 'content->background';
      type: 'CONTENT:READY';
      payload: { url: string; title: string; timestamp: number };
    }
  | {
      kind: 'event';
      channel: 'content->background';
      type: 'STORAGE:WEB_CHANGED';
      payload: {
        area: WebStorageArea;
        key: string | null;
        origin: string;
        timestamp: number;
      };
    }
  | {
      kind: 'event';
      channel: 'content->background';
      type: 'PERFORMANCE:VITAL';
      payload: {
        name: 'FCP' | 'LCP';
        value: number;
        element?: string;
        url?: string;
        size?: number;
        timestamp: number;
      };
    }
  | {
      kind: 'event';
      channel: 'content->background';
      type: 'RECORDER:ACTION';
      payload: RawRecorderActionPayload;
    };

/**
 * Real-time push events streamed from Background Service Worker -> Side Panel
 * via long-lived chrome.runtime.Port.
 */
export type BackgroundPushEvent =
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'PORT:CONNECTED';
      payload: { activeTab: TabContext | null; timestamp: number };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'TAB:ACTIVE_CHANGED';
      payload: { tab: TabContext | null };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'CONTENT:LIFECYCLE';
      payload: { tabId: number; status: 'ready'; url: string; timestamp: number };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'NETWORK:EVENT';
      payload: {
        tabId: number;
        method: string;
        params: unknown;
        timestamp: number;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'NETWORK:REQUEST_UPDATE';
      payload: {
        tabId: number;
        request: NetworkRequestRecord;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'NETWORK:CAPTURE_STATE';
      payload: {
        tabId: number;
        capturing: boolean;
        reason?: string;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'NETWORK:CLEARED';
      payload: {
        tabId: number;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'STORAGE:COOKIE_CHANGED';
      payload: {
        domain: string;
        hostOnly: boolean;
        name: string;
        path: string;
        removed: boolean;
        cause: string;
        storeId: string;
        timestamp: number;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'STORAGE:WEB_CHANGED';
      payload: {
        tabId: number;
        area: WebStorageArea;
        key: string | null;
        origin: string;
        timestamp: number;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'STORAGE:SYNCED';
      payload: {
        tabId: number;
        origin: string;
        area: StorageAreaTab;
        action: 'set' | 'remove' | 'clear';
        detail: string;
        timestamp: number;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'PERFORMANCE:STATUS';
      payload: {
        tabId: number;
        phase: 'reloading' | 'waiting-load' | 'collecting';
        message: string;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'PERFORMANCE:VITAL';
      payload: {
        tabId: number;
        name: 'FCP' | 'LCP';
        value: number;
        element?: string;
        url?: string;
        size?: number;
        timestamp: number;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'SCREENSHOT:PROGRESS';
      payload: ScreenshotProgressEvent;
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'RECORDER:ACTION';
      payload: {
        tabId: number;
        action: RecordedAction;
      };
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'RECORDER:STATE_CHANGED';
      payload: RecorderStateSnapshot;
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'RECORDER:REPLAY_STATE';
      payload: ReplayStateSnapshot;
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'AI:STREAM_CHUNK';
      payload: AiStreamChunkPayload;
    }
  | {
      kind: 'event';
      channel: 'background->sidepanel';
      type: 'AI:STREAM_DONE';
      payload: AiStreamDonePayload;
    };
