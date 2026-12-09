import {
  DETACHED_PORT_NAME,
  PROTOCOL_VERSION,
  SIDEPANEL_PORT_NAME,
  type BackgroundRequestEnvelope,
  type BackgroundRequestMap,
  type BackgroundRequestType,
  type ContentPushEvent,
  type ContentRequestEnvelope,
  type ContentRequestType,
  type ErrorCode,
  type MessageResponse,
  type OffscreenRequestEnvelope,
  type OffscreenRequestMap,
  type OffscreenRequestType,
} from './protocol';

export function ok<T>(data: T): MessageResponse<T> {
  return { ok: true, data };
}

export function fail(code: ErrorCode, message: string): MessageResponse<never> {
  return { ok: false, error: { code, message } };
}

export type ParsedDevLensPort =
  | { kind: 'sidepanel'; windowId: number | null }
  | { kind: 'detached'; tabId: number };

export function buildSidePanelPortName(windowId?: number): string {
  return typeof windowId === 'number' && Number.isInteger(windowId) && windowId >= 0
    ? `${SIDEPANEL_PORT_NAME}:${windowId}`
    : SIDEPANEL_PORT_NAME;
}

export function buildDetachedPortName(tabId: number): string {
  return `${DETACHED_PORT_NAME}:${tabId}`;
}

export function parseDevLensPortName(portName: string): ParsedDevLensPort | null {
  if (portName === SIDEPANEL_PORT_NAME) {
    return { kind: 'sidepanel', windowId: null };
  }
  const sidePanelPrefix = `${SIDEPANEL_PORT_NAME}:`;
  if (portName.startsWith(sidePanelPrefix)) {
    const parsed = Number(portName.slice(sidePanelPrefix.length));
    if (Number.isInteger(parsed) && parsed >= 0) {
      return { kind: 'sidepanel', windowId: parsed };
    }
    return null;
  }

  const detachedPrefix = `${DETACHED_PORT_NAME}:`;
  if (portName.startsWith(detachedPrefix)) {
    const parsed = Number(portName.slice(detachedPrefix.length));
    if (Number.isInteger(parsed) && parsed >= 0) {
      return { kind: 'detached', tabId: parsed };
    }
  }

  return null;
}

/**
 * Checks whether a tab URL can be inspected by DevLens (http/https web pages,
 * excluding restricted browser pages and the Chrome Web Store).
 */
export function isInspectableUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (
      parsed.hostname === 'chromewebstore.google.com' ||
      (parsed.hostname === 'chrome.google.com' &&
        parsed.pathname.startsWith('/webstore'))
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isBackgroundRequest(
  value: unknown,
): value is BackgroundRequestEnvelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === 'request' &&
    candidate.target === 'background' &&
    typeof candidate.type === 'string'
  );
}

export function isContentRequest(
  value: unknown,
): value is ContentRequestEnvelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === 'request' &&
    candidate.target === 'content' &&
    typeof candidate.type === 'string'
  );
}

export function isOffscreenRequest(
  value: unknown,
): value is OffscreenRequestEnvelope {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === 'request' &&
    candidate.target === 'offscreen' &&
    typeof candidate.type === 'string'
  );
}

export function isContentPushEvent(value: unknown): value is ContentPushEvent {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.kind === 'event' &&
    candidate.channel === 'content->background' &&
    typeof candidate.type === 'string'
  );
}

/**
 * Sends a strongly-typed request from Side Panel (or Content Script) to the Background Service Worker.
 */
export async function sendToBackground<K extends BackgroundRequestType>(
  type: K,
  ...args: undefined extends BackgroundRequestMap[K]['request']
    ? [payload?: BackgroundRequestMap[K]['request']]
    : [payload: BackgroundRequestMap[K]['request']]
): Promise<MessageResponse<BackgroundRequestMap[K]['response']>> {
  const envelope: BackgroundRequestEnvelope<K> = {
    kind: 'request',
    target: 'background',
    version: PROTOCOL_VERSION,
    type,
    payload: args[0] as BackgroundRequestMap[K]['request'],
  };

  try {
    const response = (await chrome.runtime.sendMessage(envelope)) as
      | MessageResponse<BackgroundRequestMap[K]['response']>
      | undefined;

    if (!response || typeof response.ok !== 'boolean') {
      return fail(
        'INTERNAL_ERROR',
        `Background returned an empty or malformed response for ${type}.`,
      );
    }
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return fail('INTERNAL_ERROR', message);
  }
}

/**
 * Emits a one-way push event from Content Script to the Background Service Worker.
 */
export async function emitContentEvent(event: ContentPushEvent): Promise<void> {
  try {
    await chrome.runtime.sendMessage(event);
  } catch {
    // Background worker may be waking up or extension reloaded; ignore transient disconnects.
  }
}

export function createContentRequest<K extends ContentRequestType>(
  type: K,
  payload: ContentRequestEnvelope<K>['payload'],
): ContentRequestEnvelope<K> {
  return {
    kind: 'request',
    target: 'content',
    version: PROTOCOL_VERSION,
    type,
    payload,
  };
}

/**
 * Sends a strongly-typed request from Background Service Worker -> Offscreen Document.
 */
export async function sendToOffscreen<K extends OffscreenRequestType>(
  type: K,
  ...args: OffscreenRequestMap[K]['request'] extends undefined
    ? []
    : [payload: OffscreenRequestMap[K]['request']]
): Promise<MessageResponse<OffscreenRequestMap[K]['response']>> {
  const envelope: OffscreenRequestEnvelope<K> = {
    kind: 'request',
    target: 'offscreen',
    version: PROTOCOL_VERSION,
    type,
    payload: args[0] as OffscreenRequestMap[K]['request'],
  };

  try {
    const response = (await chrome.runtime.sendMessage(envelope)) as
      | MessageResponse<OffscreenRequestMap[K]['response']>
      | undefined;

    if (!response || typeof response.ok !== 'boolean') {
      return fail(
        'SCREENSHOT_ERROR',
        `Offscreen document returned an empty or malformed response for ${type}.`,
      );
    }
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return fail('SCREENSHOT_ERROR', message);
  }
}
