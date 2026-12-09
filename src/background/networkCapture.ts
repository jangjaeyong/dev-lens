import { fail, ok, type MessageResponse } from '@shared/messaging';
import type {
  NetworkRequestRecord,
  NetworkResponseBodyResult,
} from '@shared/types/network';
import {
  classifyResourceCategory,
  formatRemoteAddress,
  isHttpUrl,
  mergeHeaders,
  mergeRequestCookies,
  parseQueryParams,
  type CdpAssociatedCookie,
} from '@shared/utils/networkParser';
import { portHub } from './portHub';
import { formatChromeError, getTabContext } from './tabBridge';

const CDP_PROTOCOL_VERSION = '1.3';
const MAX_REQUESTS_PER_TAB = 500;
const MAX_REQUEST_BODY_CHARS = 256 * 1024;
const MAX_AUTO_CACHE_BODY_BYTES = 256 * 1024;
const MAX_STATIC_AUTO_CACHE_BYTES = 128 * 1024;
const MAX_URL_FALLBACK_BYTES = 3 * 1024 * 1024;
const MAX_ON_DEMAND_TEXT_CHARS = 1_500_000;
const MAX_ON_DEMAND_BASE64_CHARS = 4_000_000;
const MAX_TOTAL_CACHE_BYTES_PER_TAB = 15 * 1024 * 1024;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function isStaticPreviewableCategory(
  category: NetworkRequestRecord['category'],
): boolean {
  return (
    category === 'img' ||
    category === 'js' ||
    category === 'css' ||
    category === 'font' ||
    category === 'media' ||
    category === 'document'
  );
}

function isLikelyTextMimeOrCategory(
  mimeType: string,
  category: NetworkRequestRecord['category'],
): boolean {
  const lower = mimeType.toLowerCase();
  if (lower.includes('svg')) return true;
  if (
    lower.startsWith('image/') ||
    lower.startsWith('font/') ||
    lower.startsWith('audio/') ||
    lower.startsWith('video/') ||
    lower.includes('woff') ||
    lower.includes('opentype') ||
    lower.includes('truetype') ||
    lower.includes('octet-stream')
  ) {
    return false;
  }
  if (
    lower.startsWith('text/') ||
    lower.includes('javascript') ||
    lower.includes('ecmascript') ||
    lower.includes('json') ||
    lower.includes('xml') ||
    lower.includes('html') ||
    lower.includes('css')
  ) {
    return true;
  }
  return category === 'js' || category === 'css' || category === 'document';
}

interface CdpRequestPayload {
  url: string;
  method: string;
  headers?: Record<string, string>;
  postData?: string;
  hasPostData?: boolean;
  postDataEntries?: Array<{ bytes?: string }>;
}

interface CdpResponsePayload {
  url: string;
  status: number;
  statusText?: string;
  headers?: Record<string, string>;
  mimeType?: string;
  remoteIPAddress?: string;
  remotePort?: number;
  protocol?: string;
  fromDiskCache?: boolean;
  fromServiceWorker?: boolean;
  fromPrefetchCache?: boolean;
  encodedDataLength?: number;
}

interface CdpRequestWillBeSentParams {
  requestId: string;
  documentURL?: string;
  request: CdpRequestPayload;
  timestamp: number;
  wallTime?: number;
  initiator?: {
    type?: string;
    url?: string;
  };
  redirectResponse?: CdpResponsePayload;
  type?: string;
}

interface CdpRequestWillBeSentExtraInfoParams {
  requestId: string;
  associatedCookies?: CdpAssociatedCookie[];
  headers?: Record<string, string>;
}

interface CdpResponseReceivedParams {
  requestId: string;
  timestamp: number;
  type?: string;
  response: CdpResponsePayload;
}

interface CdpResponseReceivedExtraInfoParams {
  requestId: string;
  headers?: Record<string, string>;
  statusCode?: number;
}

interface CdpLoadingFinishedParams {
  requestId: string;
  timestamp: number;
  encodedDataLength?: number;
}

interface CdpLoadingFailedParams {
  requestId: string;
  timestamp: number;
  type?: string;
  errorText?: string;
  canceled?: boolean;
  blockedReason?: string;
}

interface CdpRequestServedFromCacheParams {
  requestId: string;
}

interface CdpGetResponseBodyResult {
  body: string;
  base64Encoded: boolean;
}

interface CdpGetRequestPostDataResult {
  postData: string;
}

interface TabNetworkStore {
  records: Map<string, NetworkRequestRecord>;
  activeByRequestId: Map<string, string>;
  associatedCookiesByRecordId: Map<string, CdpAssociatedCookie[]>;
  pendingRequestExtra: Map<string, CdpRequestWillBeSentExtraInfoParams>;
  pendingResponseExtra: Map<string, CdpResponseReceivedExtraInfoParams>;
  responseBodies: Map<string, NetworkResponseBodyResult>;
  cachedBodyBytes: number;
  seq: number;
}

function decodeBase64Utf8(base64: string): string {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return '';
  }
}

function extractPostData(request: CdpRequestPayload): {
  body?: string;
  truncated?: boolean;
} {
  let raw = request.postData;
  if (!raw && request.postDataEntries && request.postDataEntries.length > 0) {
    const parts: string[] = [];
    for (const entry of request.postDataEntries) {
      if (entry.bytes) {
        parts.push(decodeBase64Utf8(entry.bytes));
      }
    }
    raw = parts.join('');
  }

  if (!raw) {
    return {};
  }

  if (raw.length > MAX_REQUEST_BODY_CHARS) {
    return {
      body: raw.slice(0, MAX_REQUEST_BODY_CHARS),
      truncated: true,
    };
  }

  return { body: raw, truncated: false };
}

function createTabStore(): TabNetworkStore {
  return {
    records: new Map(),
    activeByRequestId: new Map(),
    associatedCookiesByRecordId: new Map(),
    pendingRequestExtra: new Map(),
    pendingResponseExtra: new Map(),
    responseBodies: new Map(),
    cachedBodyBytes: 0,
    seq: 0,
  };
}

class NetworkCaptureManager {
  private readonly attachedTabs = new Set<number>();
  private readonly tabWindowMap = new Map<number, number>();
  private readonly stores = new Map<number, TabNetworkStore>();
  private initialized = false;
  private opQueue: Promise<void> = Promise.resolve();

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (source.tabId === undefined) return;
      this.handleDebuggerEvent(source.tabId, method, params);
    });

    chrome.debugger.onDetach.addListener((source, reason) => {
      if (source.tabId === undefined) return;
      const tabId = source.tabId;
      const wasAttached = this.attachedTabs.delete(tabId);
      if (wasAttached) {
        this.broadcastCaptureState(tabId, false, reason);
      }
    });

    chrome.tabs.onAttached.addListener((tabId, attachInfo) => {
      if (this.attachedTabs.has(tabId) || this.stores.has(tabId)) {
        this.tabWindowMap.set(tabId, attachInfo.newWindowId);
      }
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      this.attachedTabs.delete(tabId);
      this.tabWindowMap.delete(tabId);
      this.stores.delete(tabId);
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.opQueue.then(task, task);
    this.opQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private getOrCreateStore(tabId: number): TabNetworkStore {
    let store = this.stores.get(tabId);
    if (!store) {
      store = createTabStore();
      this.stores.set(tabId, store);
    }
    return store;
  }

  private getRecordsArray(tabId: number): NetworkRequestRecord[] {
    const store = this.stores.get(tabId);
    if (!store) return [];
    return Array.from(store.records.values());
  }

  private emitToTabWindow(
    tabId: number,
    event: Parameters<typeof portHub.broadcast>[0],
  ): void {
    const windowId = this.tabWindowMap.get(tabId);
    portHub.sendToTarget({ tabId, windowId }, event);
  }

  private broadcastCaptureState(
    tabId: number,
    capturing: boolean,
    reason?: string,
  ): void {
    this.emitToTabWindow(tabId, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'NETWORK:CAPTURE_STATE',
      payload: { tabId, capturing, reason },
    });
  }

  private broadcastRequestUpdate(
    tabId: number,
    record: NetworkRequestRecord,
  ): void {
    this.emitToTabWindow(tabId, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'NETWORK:REQUEST_UPDATE',
      payload: { tabId, request: record },
    });
  }

  private enforceRecordLimit(store: TabNetworkStore): void {
    while (store.records.size > MAX_REQUESTS_PER_TAB) {
      const oldestKey = store.records.keys().next().value;
      if (!oldestKey) break;

      const oldest = store.records.get(oldestKey);
      store.records.delete(oldestKey);
      store.associatedCookiesByRecordId.delete(oldestKey);

      const cachedBody = store.responseBodies.get(oldestKey);
      if (cachedBody) {
        store.cachedBodyBytes = Math.max(
          0,
          store.cachedBodyBytes - cachedBody.body.length,
        );
        store.responseBodies.delete(oldestKey);
      }

      if (
        oldest &&
        store.activeByRequestId.get(oldest.requestId) === oldestKey
      ) {
        store.activeByRequestId.delete(oldest.requestId);
      }
    }
  }

  private cacheResponseBody(
    store: TabNetworkStore,
    recordId: string,
    result: NetworkResponseBodyResult,
  ): void {
    const existing = store.responseBodies.get(recordId);
    if (existing) {
      store.cachedBodyBytes = Math.max(
        0,
        store.cachedBodyBytes - existing.body.length,
      );
      store.responseBodies.delete(recordId);
    }

    // Evict oldest cached bodies if total cache size exceeds limit
    while (
      store.cachedBodyBytes + result.body.length >
        MAX_TOTAL_CACHE_BYTES_PER_TAB &&
      store.responseBodies.size > 0
    ) {
      const oldestBodyKey = store.responseBodies.keys().next().value;
      if (!oldestBodyKey) break;
      const oldestBody = store.responseBodies.get(oldestBodyKey);
      if (oldestBody) {
        store.cachedBodyBytes = Math.max(
          0,
          store.cachedBodyBytes - oldestBody.body.length,
        );
      }
      store.responseBodies.delete(oldestBodyKey);
    }

    store.responseBodies.set(recordId, result);
    store.cachedBodyBytes += result.body.length;
  }

  async startCapture(tabId: number): Promise<
    MessageResponse<{
      attached: boolean;
      tabId: number;
      requests: NetworkRequestRecord[];
    }>
  > {
    return this.enqueue(async () => {
      const tab = await getTabContext(tabId);
      if (!tab) {
        return fail('UNSUPPORTED_TAB', `탭 #${tabId}을(를) 찾을 수 없습니다.`);
      }
      if (!tab.isInspectable) {
        return fail(
          'UNSUPPORTED_TAB',
          `제한된 페이지에서는 네트워크 캡처를 실행할 수 없습니다: ${tab.url || '(empty)'}`,
        );
      }
      if (tab.discarded) {
        return fail(
          'DEBUGGER_ERROR',
          '메모리 절약 모드로 일시 중단된 탭입니다. 페이지를 활성화하거나 새로고침한 뒤 다시 시도해 주세요.',
        );
      }

      this.tabWindowMap.set(tabId, tab.windowId);

      // Only detach other attached tabs inside the SAME browser window that do NOT
      // have their own dedicated detached DevLens popup window.
      const sameWindowOtherTabs = Array.from(this.attachedTabs).filter(
        (id) =>
          id !== tabId &&
          this.tabWindowMap.get(id) === tab.windowId &&
          !portHub.hasConnectionsForTab(id),
      );
      for (const otherTabId of sameWindowOtherTabs) {
        await this.detachTabInternal(otherTabId, 'tab_switched');
      }

      this.getOrCreateStore(tabId);

      if (!this.attachedTabs.has(tabId)) {
        try {
          await chrome.debugger.attach({ tabId }, CDP_PROTOCOL_VERSION);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (!message.includes('Already attached')) {
            return fail('DEBUGGER_ERROR', formatChromeError(err));
          }
        }
      }

      try {
        await chrome.debugger.sendCommand({ tabId }, 'Network.enable', {
          maxTotalBufferSize: 50 * 1024 * 1024,
          maxResourceBufferSize: 10 * 1024 * 1024,
          maxPostDataSize: MAX_REQUEST_BODY_CHARS,
        });
      } catch {
        // Fallback without optional size params for maximum compatibility
        try {
          await chrome.debugger.sendCommand({ tabId }, 'Network.enable', {});
        } catch (enableErr) {
          const msg =
            enableErr instanceof Error ? enableErr.message : String(enableErr);
          await this.detachTabInternal(tabId);
          return fail(
            'DEBUGGER_ERROR',
            `CDP Network.enable 실패: ${msg}`,
          );
        }
      }

      this.attachedTabs.add(tabId);
      this.broadcastCaptureState(tabId, true);

      return ok({
        attached: true,
        tabId,
        requests: this.getRecordsArray(tabId),
      });
    });
  }

  async stopCapture(
    tabId: number,
  ): Promise<MessageResponse<{ detached: boolean; tabId: number }>> {
    return this.enqueue(async () => {
      const detached = await this.detachTabInternal(tabId, 'user_stopped');
      return ok({ detached, tabId });
    });
  }

  async detachWindow(windowId: number): Promise<void> {
    await this.enqueue(async () => {
      const targetTabs: number[] = [];
      for (const tabId of this.attachedTabs) {
        if (portHub.hasConnectionsForTab(tabId)) continue;
        const mappedWin = this.tabWindowMap.get(tabId);
        if (mappedWin === windowId) {
          targetTabs.push(tabId);
        } else if (mappedWin === undefined) {
          const tab = await getTabContext(tabId);
          if (tab?.windowId === windowId) {
            targetTabs.push(tabId);
          }
        }
      }
      for (const tabId of targetTabs) {
        await this.detachTabInternal(tabId, 'sidepanel_closed');
      }
    });
  }

  async detachTabIfUnobserved(tabId: number): Promise<void> {
    await this.enqueue(async () => {
      if (!this.attachedTabs.has(tabId)) return;
      const mappedWin =
        this.tabWindowMap.get(tabId) ?? (await getTabContext(tabId))?.windowId;
      if (portHub.isTabObserved(tabId, mappedWin)) return;
      await this.detachTabInternal(tabId, 'detached_window_closed');
    });
  }

  async detachAll(): Promise<void> {
    await this.enqueue(async () => {
      const tabs = Array.from(this.attachedTabs);
      for (const tabId of tabs) {
        await this.detachTabInternal(tabId, 'sidepanel_closed');
      }
    });
  }

  private async detachTabInternal(
    tabId: number,
    reason?: string,
  ): Promise<boolean> {
    const wasAttached = this.attachedTabs.delete(tabId);
    try {
      await chrome.debugger.detach({ tabId });
    } catch {
      // Ignore if already detached or tab closed
    }
    if (wasAttached) {
      this.broadcastCaptureState(tabId, false, reason);
    }
    return wasAttached;
  }

  getState(tabId: number): {
    tabId: number;
    capturing: boolean;
    requests: NetworkRequestRecord[];
  } {
    return {
      tabId,
      capturing: this.attachedTabs.has(tabId),
      requests: this.getRecordsArray(tabId),
    };
  }

  clearTab(tabId: number): { cleared: boolean; tabId: number } {
    const store = this.stores.get(tabId);
    if (store) {
      store.records.clear();
      store.activeByRequestId.clear();
      store.associatedCookiesByRecordId.clear();
      store.pendingRequestExtra.clear();
      store.pendingResponseExtra.clear();
      store.responseBodies.clear();
      store.cachedBodyBytes = 0;
    }

    this.emitToTabWindow(tabId, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'NETWORK:CLEARED',
      payload: { tabId },
    });

    return { cleared: true, tabId };
  }

  async getResponseBody(
    tabId: number,
    requestId: string,
    recordId?: string,
  ): Promise<MessageResponse<NetworkResponseBodyResult>> {
    const store = this.stores.get(tabId);
    const resolvedRecordId =
      recordId ?? store?.activeByRequestId.get(requestId);
    const record =
      resolvedRecordId && store
        ? store.records.get(resolvedRecordId)
        : undefined;

    if (store && resolvedRecordId) {
      const cached = store.responseBodies.get(resolvedRecordId);
      if (cached) {
        return ok(cached);
      }
    }

    const mimeType = record?.mimeType ?? '';

    if (record?.state === 'pending') {
      return ok({
        body: '',
        base64Encoded: false,
        mimeType,
        size: 0,
        unavailableReason: '요청이 아직 완료되지 않았습니다.',
      });
    }

    if (record?.state === 'failed') {
      return ok({
        body: '',
        base64Encoded: false,
        mimeType,
        size: 0,
        unavailableReason: record.errorText
          ? `요청 실패 (${record.errorText})로 응답 본문이 없습니다.`
          : '요청이 실패하여 응답 본문이 없습니다.',
      });
    }

    if (
      record &&
      (record.isRedirect ||
        record.status === 204 ||
        record.method === 'HEAD')
    ) {
      return ok({
        body: '',
        base64Encoded: false,
        mimeType,
        size: 0,
        unavailableReason: `HTTP ${record.status ?? record.method} 응답은 본문이 없습니다.`,
      });
    }

    const canTryStaticUrlFallback = Boolean(
      record &&
        record.method === 'GET' &&
        isHttpUrl(record.url) &&
        isStaticPreviewableCategory(record.category),
    );

    if (!this.attachedTabs.has(tabId)) {
      if (canTryStaticUrlFallback && record) {
        const direct = await this.fetchStaticAssetFromUrl(
          tabId,
          resolvedRecordId ?? requestId,
          record,
          mimeType,
        );
        if (direct) return ok(direct);
      }

      return ok({
        body: '',
        base64Encoded: false,
        mimeType,
        size: 0,
        unavailableReason:
          '디버거 캡처가 중지되어 응답 본문을 새로 가져올 수 없습니다. 캡처를 켠 상태에서 요청을 다시 확인해 주세요.',
      });
    }

    const fetched = await this.fetchAndCacheResponseBody(
      tabId,
      resolvedRecordId ?? requestId,
      requestId,
      mimeType,
      false,
    );

    // Fallback to direct cached fetch when CDP evicted a static asset (e.g. 304 Not Modified or cache hit)
    if (fetched.unavailableReason && canTryStaticUrlFallback && record) {
      const direct = await this.fetchStaticAssetFromUrl(
        tabId,
        resolvedRecordId ?? requestId,
        record,
        mimeType,
      );
      if (direct) return ok(direct);
    }

    return ok(fetched);
  }

  private async fetchStaticAssetFromUrl(
    tabId: number,
    recordId: string,
    record: NetworkRequestRecord,
    fallbackMimeType: string,
  ): Promise<NetworkResponseBodyResult | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);

    try {
      const res = await fetch(record.url, {
        method: 'GET',
        credentials: 'include',
        cache: 'force-cache',
        signal: controller.signal,
      });
      if (!res.ok) return null;

      const contentTypeHeader = res.headers.get('content-type') ?? '';
      const resolvedMime =
        contentTypeHeader.split(';')[0].trim() || fallbackMimeType || '';
      const asText = isLikelyTextMimeOrCategory(resolvedMime, record.category);

      const buffer = await res.arrayBuffer();
      if (buffer.byteLength === 0) return null;

      if (buffer.byteLength > MAX_URL_FALLBACK_BYTES) {
        return {
          body: '',
          base64Encoded: !asText,
          mimeType: resolvedMime,
          size: buffer.byteLength,
          truncated: true,
          fetchedFromUrl: true,
          unavailableReason: `파일 크기가 너무 커서 미리보기를 생략했습니다 (${Math.round(buffer.byteLength / 1024)} KB). 새 탭에서 직접 확인하세요.`,
        };
      }

      let result: NetworkResponseBodyResult;
      if (asText) {
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(
          buffer,
        );
        const truncated = decoded.length > MAX_ON_DEMAND_TEXT_CHARS;
        result = {
          body: truncated ? decoded.slice(0, MAX_ON_DEMAND_TEXT_CHARS) : decoded,
          base64Encoded: false,
          mimeType: resolvedMime,
          size: buffer.byteLength,
          truncated,
          fetchedFromUrl: true,
        };
      } else {
        const base64 = arrayBufferToBase64(buffer);
        if (base64.length > MAX_ON_DEMAND_BASE64_CHARS) {
          return {
            body: '',
            base64Encoded: true,
            mimeType: resolvedMime,
            size: buffer.byteLength,
            truncated: true,
            fetchedFromUrl: true,
            unavailableReason: `바이너리 파일 크기가 너무 커서 미리보기를 생략했습니다 (${Math.round(buffer.byteLength / 1024)} KB).`,
          };
        }
        result = {
          body: base64,
          base64Encoded: true,
          mimeType: resolvedMime,
          size: buffer.byteLength,
          fetchedFromUrl: true,
        };
      }

      const store = this.stores.get(tabId);
      if (store && store.records.has(recordId)) {
        this.cacheResponseBody(store, recordId, result);
      }

      return result;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchAndCacheResponseBody(
    tabId: number,
    recordId: string,
    requestId: string,
    mimeType: string,
    isAutoCache: boolean,
  ): Promise<NetworkResponseBodyResult> {
    try {
      const res = (await chrome.debugger.sendCommand(
        { tabId },
        'Network.getResponseBody',
        { requestId },
      )) as CdpGetResponseBodyResult | undefined;

      if (!res || typeof res.body !== 'string') {
        return {
          body: '',
          base64Encoded: false,
          mimeType,
          size: 0,
          unavailableReason: '응답 본문이 비어 있습니다.',
        };
      }

      const rawSize = res.body.length;
      const limit = isAutoCache
        ? MAX_AUTO_CACHE_BODY_BYTES
        : res.base64Encoded
          ? MAX_ON_DEMAND_BASE64_CHARS
          : MAX_ON_DEMAND_TEXT_CHARS;

      if (isAutoCache && rawSize > limit) {
        // Skip auto-caching oversized bodies; user can still fetch on demand
        return {
          body: '',
          base64Encoded: res.base64Encoded,
          mimeType,
          size: rawSize,
        };
      }

      const truncated = !res.base64Encoded && rawSize > limit;
      const body = truncated ? res.body.slice(0, limit) : res.body;

      // For oversized base64 binary payloads, avoid locking up UI memory
      if (res.base64Encoded && rawSize > limit) {
        return {
          body: '',
          base64Encoded: true,
          mimeType,
          size: Math.floor((rawSize * 3) / 4),
          truncated: true,
          unavailableReason: `바이너리 응답 크기가 너무 커서 미리보기를 생략했습니다 (${Math.round(rawSize / 1024)} KB).`,
        };
      }

      const result: NetworkResponseBodyResult = {
        body,
        base64Encoded: Boolean(res.base64Encoded),
        mimeType,
        size: res.base64Encoded ? Math.floor((rawSize * 3) / 4) : rawSize,
        truncated,
      };

      const store = this.stores.get(tabId);
      if (store && store.records.has(recordId)) {
        this.cacheResponseBody(store, recordId, result);
      }

      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      let reason = '응답 본문을 가져올 수 없습니다.';
      if (msg.includes('No resource with given identifier')) {
        reason =
          '브라우저 리소스 버퍼에서 본문이 해제되었거나(페이지 이동 등) 본문이 없는 응답입니다.';
      } else if (msg.includes('No data found')) {
        reason = '응답 본문 데이터가 비어 있습니다.';
      } else if (msg) {
        reason = `응답 본문 조회 실패: ${msg}`;
      }

      return {
        body: '',
        base64Encoded: false,
        mimeType,
        size: 0,
        unavailableReason: reason,
      };
    }
  }

  private handleDebuggerEvent(
    tabId: number,
    method: string,
    params: unknown,
  ): void {
    if (!this.attachedTabs.has(tabId)) return;
    if (!method.startsWith('Network.')) return;

    const store = this.getOrCreateStore(tabId);

    switch (method) {
      case 'Network.requestWillBeSent':
        this.onRequestWillBeSent(
          tabId,
          store,
          params as CdpRequestWillBeSentParams,
        );
        break;
      case 'Network.requestWillBeSentExtraInfo':
        this.onRequestWillBeSentExtraInfo(
          tabId,
          store,
          params as CdpRequestWillBeSentExtraInfoParams,
        );
        break;
      case 'Network.responseReceived':
        this.onResponseReceived(
          tabId,
          store,
          params as CdpResponseReceivedParams,
        );
        break;
      case 'Network.responseReceivedExtraInfo':
        this.onResponseReceivedExtraInfo(
          tabId,
          store,
          params as CdpResponseReceivedExtraInfoParams,
        );
        break;
      case 'Network.requestServedFromCache':
        this.onRequestServedFromCache(
          tabId,
          store,
          params as CdpRequestServedFromCacheParams,
        );
        break;
      case 'Network.loadingFinished':
        this.onLoadingFinished(
          tabId,
          store,
          params as CdpLoadingFinishedParams,
        );
        break;
      case 'Network.loadingFailed':
        this.onLoadingFailed(tabId, store, params as CdpLoadingFailedParams);
        break;
      default:
        break;
    }
  }

  private onRequestWillBeSent(
    tabId: number,
    store: TabNetworkStore,
    params: CdpRequestWillBeSentParams,
  ): void {
    if (!params?.request) return;

    // Finalize previous leg when Chrome follows a redirect using the same requestId
    if (params.redirectResponse) {
      const prevRecordId = store.activeByRequestId.get(params.requestId);
      const prevRecord = prevRecordId
        ? store.records.get(prevRecordId)
        : undefined;

      if (prevRecord) {
        const redirect = params.redirectResponse;
        const remoteAddress =
          formatRemoteAddress(redirect.remoteIPAddress, redirect.remotePort) ||
          prevRecord.remoteAddress;
        const finalized: NetworkRequestRecord = {
          ...prevRecord,
          status: redirect.status,
          statusText: redirect.statusText ?? prevRecord.statusText,
          protocol: redirect.protocol ?? prevRecord.protocol,
          mimeType: redirect.mimeType || prevRecord.mimeType,
          remoteAddress,
          responseHeaders: mergeHeaders(
            prevRecord.responseHeaders,
            redirect.headers,
          ),
          endTime: params.timestamp,
          durationMs: Math.max(
            0,
            (params.timestamp - prevRecord.startTime) * 1000,
          ),
          transferSize: redirect.encodedDataLength ?? prevRecord.transferSize,
          fromCache:
            Boolean(redirect.fromDiskCache || redirect.fromPrefetchCache) ||
            prevRecord.fromCache,
          fromServiceWorker:
            Boolean(redirect.fromServiceWorker) || prevRecord.fromServiceWorker,
          state: 'finished',
          isRedirect: true,
          hasResponseBody: false,
        };
        store.records.set(prevRecord.id, finalized);
        this.broadcastRequestUpdate(tabId, finalized);
      }
    }

    const url = params.request.url;
    if (!isHttpUrl(url)) {
      return;
    }

    store.seq += 1;
    const recordId = `${tabId}:${store.seq}`;
    const { queryString, queryParams } = parseQueryParams(url);
    const { body: requestBody, truncated: requestBodyTruncated } =
      extractPostData(params.request);
    const resourceType = params.type ?? 'Other';

    let requestHeaders = mergeHeaders([], params.request.headers);
    let associatedCookies: CdpAssociatedCookie[] | undefined;

    // Apply out-of-order request extra info if it arrived before requestWillBeSent
    const pendingReqExtra = store.pendingRequestExtra.get(params.requestId);
    if (pendingReqExtra) {
      store.pendingRequestExtra.delete(params.requestId);
      requestHeaders = mergeHeaders(requestHeaders, pendingReqExtra.headers);
      associatedCookies = pendingReqExtra.associatedCookies;
      if (associatedCookies) {
        store.associatedCookiesByRecordId.set(recordId, associatedCookies);
      }
    }

    let responseHeaders = mergeHeaders([], undefined);
    let status: number | undefined;
    const pendingResExtra = store.pendingResponseExtra.get(params.requestId);
    if (pendingResExtra) {
      store.pendingResponseExtra.delete(params.requestId);
      responseHeaders = mergeHeaders(responseHeaders, pendingResExtra.headers);
      if (pendingResExtra.statusCode !== undefined) {
        status = pendingResExtra.statusCode;
      }
    }

    const record: NetworkRequestRecord = {
      id: recordId,
      requestId: params.requestId,
      tabId,
      url,
      method: (params.request.method || 'GET').toUpperCase(),
      status,
      state: 'pending',
      resourceType,
      category: classifyResourceCategory(resourceType),
      startTime: params.timestamp,
      wallTime: params.wallTime ? Math.round(params.wallTime * 1000) : Date.now(),
      initiatorType: params.initiator?.type,
      initiatorUrl: params.initiator?.url,
      requestHeaders,
      responseHeaders,
      queryString,
      queryParams,
      requestBody,
      requestBodyTruncated,
      requestCookies: mergeRequestCookies(associatedCookies, requestHeaders),
      hasResponseBody: false,
    };

    store.records.set(recordId, record);
    store.activeByRequestId.set(params.requestId, recordId);
    this.enforceRecordLimit(store);
    this.broadcastRequestUpdate(tabId, record);

    // Fetch postData via CDP when Chrome indicates postData exists but omitted it inline
    if (params.request.hasPostData && !requestBody) {
      void this.fetchRequestPostData(tabId, recordId, params.requestId);
    }
  }

  private async fetchRequestPostData(
    tabId: number,
    recordId: string,
    requestId: string,
  ): Promise<void> {
    if (!this.attachedTabs.has(tabId)) return;
    try {
      const res = (await chrome.debugger.sendCommand(
        { tabId },
        'Network.getRequestPostData',
        { requestId },
      )) as CdpGetRequestPostDataResult | undefined;

      if (!res?.postData) return;
      const store = this.stores.get(tabId);
      const record = store?.records.get(recordId);
      if (!store || !record) return;

      const truncated = res.postData.length > MAX_REQUEST_BODY_CHARS;
      const updated: NetworkRequestRecord = {
        ...record,
        requestBody: truncated
          ? res.postData.slice(0, MAX_REQUEST_BODY_CHARS)
          : res.postData,
        requestBodyTruncated: truncated,
      };
      store.records.set(recordId, updated);
      this.broadcastRequestUpdate(tabId, updated);
    } catch {
      // Request post data may no longer be available; ignore safely
    }
  }

  private onRequestWillBeSentExtraInfo(
    tabId: number,
    store: TabNetworkStore,
    params: CdpRequestWillBeSentExtraInfoParams,
  ): void {
    if (!params?.requestId) return;

    const recordId = store.activeByRequestId.get(params.requestId);
    const record = recordId ? store.records.get(recordId) : undefined;

    if (!record || !recordId) {
      // Stash in case extraInfo arrived slightly before requestWillBeSent
      if (store.pendingRequestExtra.size > 200) {
        const firstKey = store.pendingRequestExtra.keys().next().value;
        if (firstKey) store.pendingRequestExtra.delete(firstKey);
      }
      store.pendingRequestExtra.set(params.requestId, params);
      return;
    }

    const mergedHeaders = mergeHeaders(record.requestHeaders, params.headers);
    if (params.associatedCookies) {
      store.associatedCookiesByRecordId.set(recordId, params.associatedCookies);
    }
    const associatedCookies =
      params.associatedCookies ??
      store.associatedCookiesByRecordId.get(recordId);

    const updated: NetworkRequestRecord = {
      ...record,
      requestHeaders: mergedHeaders,
      requestCookies: mergeRequestCookies(associatedCookies, mergedHeaders),
    };

    store.records.set(recordId, updated);
    this.broadcastRequestUpdate(tabId, updated);
  }

  private onResponseReceived(
    tabId: number,
    store: TabNetworkStore,
    params: CdpResponseReceivedParams,
  ): void {
    if (!params?.requestId || !params.response) return;

    const recordId = store.activeByRequestId.get(params.requestId);
    const record = recordId ? store.records.get(recordId) : undefined;
    if (!record || !recordId) return;

    const res = params.response;
    const resourceType = params.type ?? record.resourceType;
    const mimeType = res.mimeType || record.mimeType;
    const remoteAddress =
      formatRemoteAddress(res.remoteIPAddress, res.remotePort) ||
      record.remoteAddress;

    const updated: NetworkRequestRecord = {
      ...record,
      status: res.status,
      statusText: res.statusText ?? record.statusText,
      protocol: res.protocol ?? record.protocol,
      resourceType,
      category: classifyResourceCategory(resourceType, mimeType),
      mimeType,
      remoteAddress,
      responseHeaders: mergeHeaders(record.responseHeaders, res.headers),
      fromCache:
        Boolean(res.fromDiskCache || res.fromPrefetchCache) || record.fromCache,
      fromServiceWorker:
        Boolean(res.fromServiceWorker) || record.fromServiceWorker,
      transferSize:
        res.encodedDataLength !== undefined && res.encodedDataLength >= 0
          ? res.encodedDataLength
          : record.transferSize,
    };

    store.records.set(recordId, updated);
    this.broadcastRequestUpdate(tabId, updated);
  }

  private onResponseReceivedExtraInfo(
    tabId: number,
    store: TabNetworkStore,
    params: CdpResponseReceivedExtraInfoParams,
  ): void {
    if (!params?.requestId) return;

    const recordId = store.activeByRequestId.get(params.requestId);
    const record = recordId ? store.records.get(recordId) : undefined;

    if (!record || !recordId) {
      if (store.pendingResponseExtra.size > 200) {
        const firstKey = store.pendingResponseExtra.keys().next().value;
        if (firstKey) store.pendingResponseExtra.delete(firstKey);
      }
      store.pendingResponseExtra.set(params.requestId, params);
      return;
    }

    const updated: NetworkRequestRecord = {
      ...record,
      status: record.status ?? params.statusCode,
      responseHeaders: mergeHeaders(record.responseHeaders, params.headers),
    };

    store.records.set(recordId, updated);
    this.broadcastRequestUpdate(tabId, updated);
  }

  private onRequestServedFromCache(
    tabId: number,
    store: TabNetworkStore,
    params: CdpRequestServedFromCacheParams,
  ): void {
    if (!params?.requestId) return;
    const recordId = store.activeByRequestId.get(params.requestId);
    const record = recordId ? store.records.get(recordId) : undefined;
    if (!record || !recordId) return;

    const updated: NetworkRequestRecord = {
      ...record,
      fromCache: true,
    };
    store.records.set(recordId, updated);
    this.broadcastRequestUpdate(tabId, updated);
  }

  private onLoadingFinished(
    tabId: number,
    store: TabNetworkStore,
    params: CdpLoadingFinishedParams,
  ): void {
    if (!params?.requestId) return;
    const recordId = store.activeByRequestId.get(params.requestId);
    const record = recordId ? store.records.get(recordId) : undefined;
    if (!record || !recordId) return;

    const durationMs = Math.max(0, (params.timestamp - record.startTime) * 1000);
    const transferSize =
      params.encodedDataLength !== undefined && params.encodedDataLength >= 0
        ? params.encodedDataLength
        : record.transferSize;

    const hasResponseBody =
      record.status !== 204 &&
      record.status !== 304 &&
      !record.isRedirect &&
      record.method !== 'HEAD';

    const updated: NetworkRequestRecord = {
      ...record,
      state: 'finished',
      endTime: params.timestamp,
      durationMs,
      transferSize,
      hasResponseBody,
    };

    store.records.set(recordId, updated);
    this.broadcastRequestUpdate(tabId, updated);

    // Eagerly cache small XHR/Fetch/JSON & static asset (Image/JS/CSS/Font) response bodies
    // so previews stay instant and survive subsequent navigations or capture stop.
    const mime = (updated.mimeType ?? '').toLowerCase();
    const byteSize = transferSize ?? 0;
    const isApiOrJson = updated.category === 'fetch-xhr' || mime.includes('json');
    const isSmallStatic =
      (updated.category === 'img' ||
        updated.category === 'js' ||
        updated.category === 'css' ||
        updated.category === 'font') &&
      byteSize <= MAX_STATIC_AUTO_CACHE_BYTES;

    const shouldAutoCache =
      hasResponseBody &&
      ((isApiOrJson && byteSize <= MAX_AUTO_CACHE_BODY_BYTES) || isSmallStatic);

    if (shouldAutoCache) {
      void this.fetchAndCacheResponseBody(
        tabId,
        recordId,
        updated.requestId,
        updated.mimeType ?? '',
        true,
      );
    }
  }

  private onLoadingFailed(
    tabId: number,
    store: TabNetworkStore,
    params: CdpLoadingFailedParams,
  ): void {
    if (!params?.requestId) return;
    const recordId = store.activeByRequestId.get(params.requestId);
    const record = recordId ? store.records.get(recordId) : undefined;
    if (!record || !recordId) return;

    const durationMs = Math.max(0, (params.timestamp - record.startTime) * 1000);
    const errorText =
      params.errorText ||
      (params.blockedReason ? `blocked:${params.blockedReason}` : undefined) ||
      (params.canceled ? 'Canceled' : 'Failed');

    const updated: NetworkRequestRecord = {
      ...record,
      state: 'failed',
      endTime: params.timestamp,
      durationMs,
      errorText,
      canceled: Boolean(params.canceled),
      hasResponseBody: false,
    };

    store.records.set(recordId, updated);
    this.broadcastRequestUpdate(tabId, updated);
  }
}

export const networkCapture = new NetworkCaptureManager();
