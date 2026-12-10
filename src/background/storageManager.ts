import { fail, ok, type MessageResponse } from '@shared/messaging';
import type {
  CookieIdentifier,
  CookieMutationResult,
  CookiePartitionKeyInfo,
  CookieWriteInput,
  StorageAreaErrors,
  StorageCookieItem,
  StorageSnapshot,
  WebStorageArea,
  WebStorageItem,
  WebStorageMutationResult,
} from '@shared/types/storage';
import {
  buildCookieId,
  buildCookieUrl,
  cookieDomainMatchesHost,
  formatCookieExpires,
  utf8ByteLength,
} from '@shared/utils/storageUtils';
import { portHub } from './portHub';
import { formatChromeError, getTabContext } from './tabBridge';

interface RawWebStorageEntry {
  key: string;
  value: string;
}

interface PageReadResult {
  ok: true;
  origin: string;
  entries: RawWebStorageEntry[];
}

interface PageMutationResult {
  ok: true;
  entries: RawWebStorageEntry[];
  verified: boolean;
  dispatchedEvent: boolean;
  previousCount?: number;
}

interface PageErrorResult {
  ok: false;
  error: string;
}

/**
 * Self-contained page-context functions executed via chrome.scripting.executeScript (world: 'MAIN').
 * Must NOT reference any outer variables or imports.
 */
function pageReadWebStorage(
  expectedOrigin: string,
  area: 'localStorage' | 'sessionStorage',
): PageReadResult | PageErrorResult {
  try {
    if (window.location.origin !== expectedOrigin) {
      return { ok: false, error: '대상 사이트가 변경되어 조회를 중단했습니다.' };
    }
    const storage =
      area === 'localStorage' ? window.localStorage : window.sessionStorage;
    const entries: RawWebStorageEntry[] = [];
    const len = storage.length;
    for (let i = 0; i < len; i += 1) {
      const key = Storage.prototype.key.call(storage, i);
      if (key !== null) {
        const value = Storage.prototype.getItem.call(storage, key) ?? '';
        entries.push({ key, value });
      }
    }
    return {
      ok: true,
      origin: window.location.origin,
      entries,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function pageSetWebStorageItem(
  expectedOrigin: string,
  area: 'localStorage' | 'sessionStorage',
  key: string,
  value: string,
  previousKey: string | null,
): PageMutationResult | PageErrorResult {
  try {
    if (window.location.origin !== expectedOrigin) {
      return { ok: false, error: '대상 사이트가 변경되어 저장을 중단했습니다.' };
    }
    const storage =
      area === 'localStorage' ? window.localStorage : window.sessionStorage;
    const oldValue = Storage.prototype.getItem.call(storage, key);

    if (typeof storage.setItem === 'function') {
      storage.setItem(key, value);
    } else {
      Storage.prototype.setItem.call(storage, key, value);
    }

    let dispatchedEvent = false;

    if (previousKey !== null && previousKey !== key) {
      const prevOldValue = Storage.prototype.getItem.call(storage, previousKey);
      if (typeof storage.removeItem === 'function') {
        storage.removeItem(previousKey);
      } else {
        Storage.prototype.removeItem.call(storage, previousKey);
      }
      try {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: previousKey,
            oldValue: prevOldValue,
            newValue: null,
            url: window.location.href,
            storageArea: storage,
          }),
        );
        dispatchedEvent = true;
      } catch {
        // Ignore synthetic event errors
      }
    }

    try {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key,
          oldValue,
          newValue: value,
          url: window.location.href,
          storageArea: storage,
        }),
      );
      dispatchedEvent = true;
    } catch {
      // Ignore synthetic event errors
    }

    const readBack = Storage.prototype.getItem.call(storage, key);
    const verified =
      readBack === value &&
      (previousKey === null ||
        previousKey === key ||
        Storage.prototype.getItem.call(storage, previousKey) === null);

    const entries: RawWebStorageEntry[] = [];
    const len = storage.length;
    for (let i = 0; i < len; i += 1) {
      const k = Storage.prototype.key.call(storage, i);
      if (k !== null) {
        entries.push({
          key: k,
          value: Storage.prototype.getItem.call(storage, k) ?? '',
        });
      }
    }

    return {
      ok: true,
      entries,
      verified,
      dispatchedEvent,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function pageRemoveWebStorageItem(
  expectedOrigin: string,
  area: 'localStorage' | 'sessionStorage',
  key: string,
): PageMutationResult | PageErrorResult {
  try {
    if (window.location.origin !== expectedOrigin) {
      return { ok: false, error: '대상 사이트가 변경되어 삭제를 중단했습니다.' };
    }
    const storage =
      area === 'localStorage' ? window.localStorage : window.sessionStorage;
    const oldValue = Storage.prototype.getItem.call(storage, key);

    if (typeof storage.removeItem === 'function') {
      storage.removeItem(key);
    } else {
      Storage.prototype.removeItem.call(storage, key);
    }

    let dispatchedEvent = false;
    try {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key,
          oldValue,
          newValue: null,
          url: window.location.href,
          storageArea: storage,
        }),
      );
      dispatchedEvent = true;
    } catch {
      // Ignore synthetic event errors
    }

    const verified = Storage.prototype.getItem.call(storage, key) === null;

    const entries: RawWebStorageEntry[] = [];
    const len = storage.length;
    for (let i = 0; i < len; i += 1) {
      const k = Storage.prototype.key.call(storage, i);
      if (k !== null) {
        entries.push({
          key: k,
          value: Storage.prototype.getItem.call(storage, k) ?? '',
        });
      }
    }

    return {
      ok: true,
      entries,
      verified,
      dispatchedEvent,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function pageClearWebStorageArea(
  expectedOrigin: string,
  area: 'localStorage' | 'sessionStorage',
): PageMutationResult | PageErrorResult {
  try {
    if (window.location.origin !== expectedOrigin) {
      return { ok: false, error: '대상 사이트가 변경되어 전체 비우기를 중단했습니다.' };
    }
    const storage =
      area === 'localStorage' ? window.localStorage : window.sessionStorage;
    const previousCount = storage.length;

    if (typeof storage.clear === 'function') {
      storage.clear();
    } else {
      Storage.prototype.clear.call(storage);
    }

    let dispatchedEvent = false;
    try {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: null,
          oldValue: null,
          newValue: null,
          url: window.location.href,
          storageArea: storage,
        }),
      );
      dispatchedEvent = true;
    } catch {
      // Ignore synthetic event errors
    }

    const verified = storage.length === 0;
    const entries: RawWebStorageEntry[] = [];
    const len = storage.length;
    for (let i = 0; i < len; i += 1) {
      const k = Storage.prototype.key.call(storage, i);
      if (k !== null) {
        entries.push({
          key: k,
          value: Storage.prototype.getItem.call(storage, k) ?? '',
        });
      }
    }

    return {
      ok: true,
      entries,
      verified,
      dispatchedEvent,
      previousCount,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function toWebStorageItems(rawEntries: RawWebStorageEntry[]): WebStorageItem[] {
  return rawEntries
    .map((entry) => ({
      key: entry.key,
      value: entry.value,
      sizeBytes: utf8ByteLength(entry.key) + utf8ByteLength(entry.value),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
}

function normalizePartitionKey(
  key?: chrome.cookies.CookiePartitionKey,
): CookiePartitionKeyInfo | undefined {
  if (!key || (!key.topLevelSite && key.hasCrossSiteAncestor === undefined)) {
    return undefined;
  }
  const normalized: CookiePartitionKeyInfo = {};
  if (key.topLevelSite) {
    normalized.topLevelSite = key.topLevelSite;
  }
  if (key.hasCrossSiteAncestor !== undefined) {
    normalized.hasCrossSiteAncestor = key.hasCrossSiteAncestor;
  }
  return normalized;
}

function partitionMatchesPage(
  partitionKey: CookiePartitionKeyInfo | undefined,
  pageUrl: URL,
): boolean {
  if (!partitionKey?.topLevelSite) return true;
  try {
    const topUrl = new URL(partitionKey.topLevelSite);
    const pageHost = pageUrl.hostname.toLowerCase();
    const topHost = topUrl.hostname.toLowerCase();
    return (
      pageHost === topHost ||
      pageHost.endsWith(`.${topHost}`) ||
      topHost.endsWith(`.${pageHost}`)
    );
  } catch {
    return false;
  }
}

function toStorageCookieItem(cookie: chrome.cookies.Cookie): StorageCookieItem {
  const partitionKey = normalizePartitionKey(cookie.partitionKey);
  return {
    id: buildCookieId({
      storeId: cookie.storeId,
      domain: cookie.domain,
      path: cookie.path,
      name: cookie.name,
      hostOnly: cookie.hostOnly,
      partitionKey,
    }),
    name: cookie.name,
    value: cookie.value,
    domain: cookie.domain,
    path: cookie.path,
    expirationDate: cookie.session ? undefined : cookie.expirationDate,
    session: cookie.session,
    httpOnly: cookie.httpOnly,
    secure: cookie.secure,
    hostOnly: cookie.hostOnly,
    sameSite: cookie.sameSite,
    storeId: cookie.storeId,
    partitionKey,
  };
}

function sortCookies(items: StorageCookieItem[]): StorageCookieItem[] {
  return [...items].sort((a, b) => {
    const nameDiff = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    if (nameDiff !== 0) return nameDiff;
    const domainDiff = a.domain.localeCompare(b.domain);
    if (domainDiff !== 0) return domainDiff;
    return a.path.localeCompare(b.path);
  });
}

function formatErrorMessage(err: unknown): string {
  return formatChromeError(err);
}

async function findExactCookie(
  identity: CookieIdentifier,
): Promise<chrome.cookies.Cookie | undefined> {
  const candidates = await chrome.cookies.getAll({
    name: identity.name,
    domain: identity.domain.replace(/^\./, ''),
    path: identity.path,
    storeId: identity.storeId,
    partitionKey: identity.partitionKey,
  });
  return candidates.find((cookie) => {
    const storeId = identity.storeId ?? cookie.storeId;
    return buildCookieId(cookie) === buildCookieId({ ...identity, storeId });
  });
}

function cookieWriteDetails(
  cookie: chrome.cookies.Cookie,
  protocol: 'http:' | 'https:',
): chrome.cookies.SetDetails {
  return {
    url: buildCookieUrl(cookie.domain, cookie.path, cookie.secure, protocol),
    name: cookie.name,
    value: cookie.value,
    domain: cookie.hostOnly ? undefined : cookie.domain,
    path: cookie.path,
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    sameSite: cookie.sameSite,
    storeId: cookie.storeId,
    partitionKey: cookie.partitionKey,
    expirationDate: cookie.expirationDate,
  };
}

function sameCookieSettings(a: chrome.cookies.Cookie, b: chrome.cookies.Cookie): boolean {
  return (
    a.value === b.value &&
    a.secure === b.secure &&
    a.httpOnly === b.httpOnly &&
    a.sameSite === b.sameSite &&
    a.expirationDate === b.expirationDate
  );
}

async function restoreCanonicalizedCookie(
  before: chrome.cookies.Cookie,
  written: chrome.cookies.Cookie,
  protocol: 'http:' | 'https:',
): Promise<void> {
  // Chrome can apply a Domain write for an IP, localhost or public suffix to the host-only source.
  if (buildCookieId(before) !== buildCookieId(written) || sameCookieSettings(before, written)) return;
  const observed = await findExactCookie(before);
  if (!observed || !sameCookieSettings(observed, written)) return;

  await chrome.cookies.set(cookieWriteDetails(before, protocol));
  const restored = await findExactCookie(before);
  if (!restored || !sameCookieSettings(restored, before)) {
    throw new Error('원래 쿠키 값과 속성을 확인할 수 없습니다.');
  }
}

class StorageManager {
  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    chrome.cookies.onChanged.addListener((changeInfo) => {
      if (!portHub.hasConnections()) return;

      portHub.broadcast({
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'STORAGE:COOKIE_CHANGED',
        payload: {
          domain: changeInfo.cookie.domain,
          hostOnly: changeInfo.cookie.hostOnly,
          name: changeInfo.cookie.name,
          path: changeInfo.cookie.path,
          removed: changeInfo.removed,
          cause: changeInfo.cause,
          storeId: changeInfo.cookie.storeId,
          timestamp: Date.now(),
        },
      });
    });
  }

  private async resolveInspectableTab(
    tabId: number,
    expectedOrigin: string,
  ): Promise<
    | { ok: true; tabId: number; windowId: number; url: URL }
    | { ok: false; response: MessageResponse<never> }
  > {
    const tab = await getTabContext(tabId);
    if (!tab) {
      return {
        ok: false,
        response: fail('UNSUPPORTED_TAB', `탭(#${tabId})을 찾을 수 없습니다.`),
      };
    }
    if (!tab.isInspectable) {
      return {
        ok: false,
        response: fail(
          'UNSUPPORTED_TAB',
          `제한된 페이지에서는 Storage를 조회하거나 수정할 수 없습니다: ${tab.url || '(empty)'}`,
        ),
      };
    }
    if (tab.discarded) {
      return {
        ok: false,
        response: fail(
          'STORAGE_ERROR',
          '메모리 절약 모드로 일시 중단된 탭입니다. 페이지를 활성화하거나 새로고침한 뒤 다시 시도하세요.',
        ),
      };
    }

    try {
      const parsedUrl = new URL(tab.url);
      if (parsedUrl.origin !== expectedOrigin) {
        return {
          ok: false,
          response: fail('STORAGE_ERROR', '대상 사이트가 변경되었습니다. 현재 사이트의 저장소를 다시 확인하세요.'),
        };
      }
      return { ok: true, tabId: tab.tabId, windowId: tab.windowId, url: parsedUrl };
    } catch {
      return {
        ok: false,
        response: fail('UNSUPPORTED_TAB', `올바른 URL이 아닙니다: ${tab.url}`),
      };
    }
  }

  private async resolveCookieStoreId(tabId: number): Promise<string | undefined> {
    try {
      const stores = await chrome.cookies.getAllCookieStores();
      const matched = stores.find((store) => store.tabIds.includes(tabId));
      return matched?.id;
    } catch {
      return undefined;
    }
  }

  private async listCookiesForTab(
    tabId: number,
    pageUrl: URL,
  ): Promise<StorageCookieItem[]> {
    const storeId = await this.resolveCookieStoreId(tabId);

    const byId = new Map<string, StorageCookieItem>();

    // Query all cookies in the tab's cookie store (including partitioned cookies when supported)
    let storeCookies: chrome.cookies.Cookie[] = [];
    try {
      storeCookies = await chrome.cookies.getAll({
        storeId,
        partitionKey: {},
      });
    } catch {
      storeCookies = await chrome.cookies.getAll({ storeId });
    }

    for (const cookie of storeCookies) {
      if (
        !cookieDomainMatchesHost(
          cookie.domain,
          cookie.hostOnly,
          pageUrl.hostname,
        )
      ) {
        continue;
      }
      const normalizedPartition = normalizePartitionKey(cookie.partitionKey);
      if (!partitionMatchesPage(normalizedPartition, pageUrl)) {
        continue;
      }
      const item = toStorageCookieItem(cookie);
      byId.set(item.id, item);
    }

    // Also include URL-scoped cookies directly to guarantee parity with browser request cookies
    try {
      const urlCookies = await chrome.cookies.getAll({
        url: pageUrl.href,
        storeId,
      });
      for (const cookie of urlCookies) {
        const item = toStorageCookieItem(cookie);
        byId.set(item.id, item);
      }
    } catch {
      // Ignore if URL query fails; store-wide domain filter already populated cookies
    }

    return sortCookies(Array.from(byId.values()));
  }

  private async readWebStorageArea(
    tabId: number,
    expectedOrigin: string,
    area: WebStorageArea,
  ): Promise<{ entries: WebStorageItem[]; error?: string }> {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: pageReadWebStorage,
        args: [expectedOrigin, area],
      });

      const first = results[0]?.result as
        | PageReadResult
        | PageErrorResult
        | undefined;

      if (!first) {
        return {
          entries: [],
          error: `${area} 조회 결과가 비어 있습니다.`,
        };
      }
      if (!first.ok) {
        return {
          entries: [],
          error: first.error,
        };
      }
      return {
        entries: toWebStorageItems(first.entries),
      };
    } catch (err) {
      return {
        entries: [],
        error: formatErrorMessage(err),
      };
    }
  }

  async getAll(tabId: number, expectedOrigin: string): Promise<MessageResponse<StorageSnapshot>> {
    const resolved = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!resolved.ok) return resolved.response;

    const errors: StorageAreaErrors = {};

    const [cookieStoreId, cookiesRes, localRes, sessionRes] = await Promise.all([
      this.resolveCookieStoreId(tabId),
      this.listCookiesForTab(tabId, resolved.url)
        .then((items) => ({ items, error: undefined as string | undefined }))
        .catch((err: unknown) => ({
          items: [] as StorageCookieItem[],
          error: formatErrorMessage(err),
        })),
      this.readWebStorageArea(tabId, expectedOrigin, 'localStorage'),
      this.readWebStorageArea(tabId, expectedOrigin, 'sessionStorage'),
    ]);

    const current = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!current.ok) return current.response;

    if (cookiesRes.error) errors.cookies = cookiesRes.error;
    if (localRes.error) errors.localStorage = localRes.error;
    if (sessionRes.error) errors.sessionStorage = sessionRes.error;

    return ok({
      tabId,
      url: resolved.url.href,
      origin: resolved.url.origin,
      hostname: resolved.url.hostname,
      cookieStoreId,
      cookies: cookiesRes.items,
      localStorage: localRes.entries,
      sessionStorage: sessionRes.entries,
      errors,
      timestamp: Date.now(),
    });
  }

  async setWebStorageItem(
    tabId: number,
    expectedOrigin: string,
    area: WebStorageArea,
    key: string,
    value: string,
    previousKey?: string,
  ): Promise<MessageResponse<WebStorageMutationResult>> {
    const resolved = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!resolved.ok) return resolved.response;

    if (!key) {
      return fail('STORAGE_ERROR', 'Key는 비워둘 수 없습니다.');
    }

    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: pageSetWebStorageItem,
        args: [expectedOrigin, area, key, value, previousKey ?? null],
      });

      const outcome = results[0]?.result as
        | PageMutationResult
        | PageErrorResult
        | undefined;

      if (!outcome) {
        return fail(
          'STORAGE_ERROR',
          `페이지 컨텍스트에서 ${area} 저장 결과를 받지 못했습니다.`,
        );
      }
      if (!outcome.ok) {
        return fail('STORAGE_ERROR', `${area} 저장 실패: ${outcome.error}`);
      }

      const timestamp = Date.now();
      const areaLabel = area === 'localStorage' ? 'Local Storage' : 'Session Storage';
      const renamedText =
        previousKey && previousKey !== key ? ` (${previousKey} → ${key})` : '';
      const detail = outcome.verified
        ? `${areaLabel} "${key}"${renamedText} 저장 및 페이지 반영 확인 완료`
        : `${areaLabel} "${key}" 저장 완료 (페이지 값 재확인 필요)`;

      const payload: WebStorageMutationResult = {
        tabId,
        area,
        entries: toWebStorageItems(outcome.entries),
        verified: outcome.verified,
        dispatchedEvent: outcome.dispatchedEvent,
        timestamp,
        detail,
      };

      portHub.sendToTarget(
        { tabId, windowId: resolved.windowId },
        {
          kind: 'event',
          channel: 'background->sidepanel',
          type: 'STORAGE:SYNCED',
        payload: {
          tabId,
          origin: expectedOrigin,
          area,
          action: 'set',
          detail,
          timestamp,
        },
      });

      return ok(payload);
    } catch (err) {
      return fail('STORAGE_ERROR', `${area} 저장 오류: ${formatErrorMessage(err)}`);
    }
  }

  async removeWebStorageItem(
    tabId: number,
    expectedOrigin: string,
    area: WebStorageArea,
    key: string,
  ): Promise<MessageResponse<WebStorageMutationResult>> {
    const resolved = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!resolved.ok) return resolved.response;

    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: pageRemoveWebStorageItem,
        args: [expectedOrigin, area, key],
      });

      const outcome = results[0]?.result as
        | PageMutationResult
        | PageErrorResult
        | undefined;

      if (!outcome) {
        return fail(
          'STORAGE_ERROR',
          `페이지 컨텍스트에서 ${area} 삭제 결과를 받지 못했습니다.`,
        );
      }
      if (!outcome.ok) {
        return fail('STORAGE_ERROR', `${area} 삭제 실패: ${outcome.error}`);
      }

      const timestamp = Date.now();
      const areaLabel = area === 'localStorage' ? 'Local Storage' : 'Session Storage';
      const detail = outcome.verified
        ? `${areaLabel} "${key}" 삭제 및 페이지 반영 확인 완료`
        : `${areaLabel} "${key}" 삭제 요청 완료`;

      const payload: WebStorageMutationResult = {
        tabId,
        area,
        entries: toWebStorageItems(outcome.entries),
        verified: outcome.verified,
        dispatchedEvent: outcome.dispatchedEvent,
        timestamp,
        detail,
      };

      portHub.sendToTarget(
        { tabId, windowId: resolved.windowId },
        {
          kind: 'event',
          channel: 'background->sidepanel',
          type: 'STORAGE:SYNCED',
        payload: {
          tabId,
          origin: expectedOrigin,
          area,
          action: 'remove',
          detail,
          timestamp,
        },
      });

      return ok(payload);
    } catch (err) {
      return fail('STORAGE_ERROR', `${area} 삭제 오류: ${formatErrorMessage(err)}`);
    }
  }

  async clearWebStorageArea(
    tabId: number,
    expectedOrigin: string,
    area: WebStorageArea,
  ): Promise<MessageResponse<WebStorageMutationResult>> {
    const resolved = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!resolved.ok) return resolved.response;

    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: pageClearWebStorageArea,
        args: [expectedOrigin, area],
      });

      const outcome = results[0]?.result as
        | PageMutationResult
        | PageErrorResult
        | undefined;

      if (!outcome) {
        return fail(
          'STORAGE_ERROR',
          `페이지 컨텍스트에서 ${area} 초기화 결과를 받지 못했습니다.`,
        );
      }
      if (!outcome.ok) {
        return fail('STORAGE_ERROR', `${area} 초기화 실패: ${outcome.error}`);
      }

      const timestamp = Date.now();
      const areaLabel = area === 'localStorage' ? 'Local Storage' : 'Session Storage';
      const count = outcome.previousCount ?? 0;
      const detail = `${areaLabel} 전체 비우기 완료 (${count}개 항목 제거 및 페이지 반영 확인)`;

      const payload: WebStorageMutationResult = {
        tabId,
        area,
        entries: toWebStorageItems(outcome.entries),
        verified: outcome.verified,
        dispatchedEvent: outcome.dispatchedEvent,
        timestamp,
        detail,
      };

      portHub.sendToTarget(
        { tabId, windowId: resolved.windowId },
        {
          kind: 'event',
          channel: 'background->sidepanel',
          type: 'STORAGE:SYNCED',
        payload: {
          tabId,
          origin: expectedOrigin,
          area,
          action: 'clear',
          detail,
          timestamp,
        },
      });

      return ok(payload);
    } catch (err) {
      return fail(
        'STORAGE_ERROR',
        `${area} 전체 비우기 오류: ${formatErrorMessage(err)}`,
      );
    }
  }

  async setCookie(
    tabId: number,
    expectedOrigin: string,
    input: CookieWriteInput,
    original?: CookieIdentifier,
  ): Promise<MessageResponse<CookieMutationResult>> {
    const resolved = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!resolved.ok) return resolved.response;

    const name = input.name.trim();
    if (!name) {
      return fail('STORAGE_ERROR', '쿠키 Name은 비워둘 수 없습니다.');
    }
    if (/[;=\r\n]/.test(name)) {
      return fail(
        'STORAGE_ERROR',
        '쿠키 Name에 세미콜론(;), 등호(=), 줄바꿈은 포함할 수 없습니다.',
      );
    }

    const rawDomain = input.domain.trim() || resolved.url.hostname;
    if (/[\s/]/.test(rawDomain)) {
      return fail('STORAGE_ERROR', `올바른 Domain 형식이 아닙니다: ${rawDomain}`);
    }

    const rawPath = input.path.trim() || '/';
    const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const isDomainCookie = rawDomain.startsWith('.');
    const cleanHost = rawDomain.replace(/^\./, '');

    if (input.sameSite === 'no_restriction' && !input.secure) {
      return fail(
        'STORAGE_ERROR',
        'SameSite=None 쿠키는 반드시 Secure 속성이 활성화되어야 합니다.',
      );
    }
    if (name.startsWith('__Host-')) {
      if (!input.secure || path !== '/' || isDomainCookie) {
        return fail(
          'STORAGE_ERROR',
          '__Host- 접두사 쿠키는 Secure=true, Path=/, HostOnly(선행 점 없음) 조건이 필요합니다.',
        );
      }
    }
    if (name.startsWith('__Secure-') && !input.secure) {
      return fail(
        'STORAGE_ERROR',
        '__Secure- 접두사 쿠키는 Secure 속성이 활성화되어야 합니다.',
      );
    }

    const storeId =
      input.storeId ?? original?.storeId ?? (await this.resolveCookieStoreId(tabId));

    // Choose URL host that matches the target cookie domain
    const urlHost =
      isDomainCookie &&
      cookieDomainMatchesHost(rawDomain, false, resolved.url.hostname)
        ? resolved.url.hostname
        : cleanHost;
    const fallbackProtocol =
      resolved.url.protocol === 'https:' ? 'https:' : 'http:';
    const cookieUrl = buildCookieUrl(urlHost, path, input.secure, fallbackProtocol);

    const setDetails: chrome.cookies.SetDetails = {
      url: cookieUrl,
      name,
      value: input.value,
      path,
      httpOnly: input.httpOnly,
      secure: input.secure,
      sameSite: input.sameSite,
      storeId,
    };

    // Omitting domain creates a host-only cookie; setting domain creates a domain cookie
    if (isDomainCookie) {
      setDetails.domain = rawDomain;
    }

    const isPastExpiration =
      !input.session &&
      input.expirationDate !== undefined &&
      input.expirationDate <= Date.now() / 1000;

    if (!input.session && input.expirationDate !== undefined) {
      setDetails.expirationDate = input.expirationDate;
    }

    const partitionKey = input.partitionKey ?? original?.partitionKey;
    if (partitionKey) {
      setDetails.partitionKey = partitionKey;
    }

    try {
      const destination: CookieIdentifier = {
        name,
        domain: rawDomain,
        path,
        hostOnly: !isDomainCookie,
        secure: input.secure,
        storeId,
        partitionKey,
      };
      const source = original && { ...original, storeId: original.storeId ?? storeId };
      const moving = source && buildCookieId(source) !== buildCookieId(destination);
      const oldCookie = moving ? await findExactCookie(source) : undefined;
      const currentTab = await this.resolveInspectableTab(tabId, expectedOrigin);
      if (!currentTab.ok) return currentTab.response;
      const created = await chrome.cookies.set(setDetails);

      if (!created && !isPastExpiration) {
        return fail(
          'STORAGE_ERROR',
          '브라우저가 쿠키 저장을 거부했습니다. Domain, Path, Secure/SameSite 조건을 확인하세요.',
        );
      }

      if (moving) {
        // Chromium may return the older same-name cookie from set(), even after a successful write.
        const saved = await findExactCookie(destination);
        if (isPastExpiration ? Boolean(saved) : saved?.value !== input.value) {
          if (oldCookie && created?.value === input.value) {
            try {
              await restoreCanonicalizedCookie(oldCookie, created, fallbackProtocol);
            } catch (err) {
              return fail(
                'STORAGE_ERROR',
                `요청한 쿠키 범위가 적용되지 않았고 원본 복원에 실패했습니다: ${formatErrorMessage(err)}`,
              );
            }
          }
          return fail('STORAGE_ERROR', '요청한 범위에서 쿠키 변경을 확인할 수 없습니다. 도메인과 경로를 확인하세요.');
        }

        if (oldCookie) {
          const tabBeforeExpiry = await this.resolveInspectableTab(tabId, expectedOrigin);
          if (!tabBeforeExpiry.ok) return tabBeforeExpiry.response;

          // remove({url, name}) can select the newly created cookie. Expire the exact old scope.
          const expiryError = await chrome.cookies.set({
            ...cookieWriteDetails(oldCookie, fallbackProtocol),
            value: '',
            expirationDate: 1,
          }).then(() => '', formatErrorMessage);
          if (await findExactCookie(source)) {
            return fail(
              'STORAGE_ERROR',
              '새 쿠키 설정을 반영했지만 원본 쿠키를 제거하지 못했습니다.' +
              (expiryError ? ` ${expiryError}` : ' 목록을 새로고침해 주세요.'),
            );
          }
        }
      }

      let cookies: StorageCookieItem[];
      try {
        cookies = await this.listCookiesForTab(tabId, resolved.url);
      } catch (err) {
        // The write has already completed. Only the inspector snapshot needs a retry.
        return ok({
          tabId,
          verified: Boolean(moving),
          refreshRequired: true,
          timestamp: Date.now(),
          detail: `쿠키 "${name}" 변경은 적용되었습니다. 목록 갱신 오류: ${formatErrorMessage(err)}`,
        });
      }
      const timestamp = Date.now();

      if (isPastExpiration) {
        const detail = `쿠키 "${name}"의 만료 시간이 과거여서 즉시 만료(제거)되었습니다.`;
        portHub.sendToTarget(
          { tabId, windowId: resolved.windowId },
          {
            kind: 'event',
            channel: 'background->sidepanel',
            type: 'STORAGE:SYNCED',
          payload: {
            tabId,
            origin: expectedOrigin,
            area: 'cookies',
            action: 'set',
            detail,
            timestamp,
          },
        });
        return ok({
          tabId,
          cookies,
          verified: true,
          expiredImmediately: true,
          timestamp,
          detail,
        });
      }

      const verifiedCookie = cookies.find(
        (c) => c.id === buildCookieId({ ...destination, storeId: storeId ?? c.storeId }) &&
          c.value === input.value,
      );

      const expiresText = formatCookieExpires(
        verifiedCookie?.expirationDate ?? created?.expirationDate,
        verifiedCookie?.session ?? created?.session ?? input.session,
      );

      const detail = verifiedCookie
        ? `쿠키 "${name}" 저장 및 즉시 반영 확인 완료 (Path: ${path}, Expires: ${expiresText})`
        : `쿠키 "${name}" 저장 완료 (현재 호스트 범위 밖 도메인일 수 있음: ${rawDomain})`;

      portHub.sendToTarget(
        { tabId, windowId: resolved.windowId },
        {
          kind: 'event',
          channel: 'background->sidepanel',
          type: 'STORAGE:SYNCED',
        payload: {
          tabId,
          origin: expectedOrigin,
          area: 'cookies',
          action: 'set',
          detail,
          timestamp,
        },
      });

      return ok({
        tabId,
        cookies,
        verified: Boolean(verifiedCookie),
        timestamp,
        detail,
      });
    } catch (err) {
      return fail('STORAGE_ERROR', `쿠키 저장 오류: ${formatErrorMessage(err)}`);
    }
  }

  async removeCookie(
    tabId: number,
    expectedOrigin: string,
    identifier: CookieIdentifier,
  ): Promise<MessageResponse<CookieMutationResult>> {
    const resolved = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!resolved.ok) return resolved.response;

    try {
      const storeId =
        identifier.storeId ?? (await this.resolveCookieStoreId(tabId));
      const current = await this.resolveInspectableTab(tabId, expectedOrigin);
      if (!current.ok) return current.response;
      const removeUrl = buildCookieUrl(
        identifier.domain,
        identifier.path,
        identifier.secure,
      );

      const removed = await chrome.cookies.remove({
        url: removeUrl,
        name: identifier.name,
        storeId,
        partitionKey: identifier.partitionKey,
      });

      const cookies = await this.listCookiesForTab(tabId, resolved.url);
      const stillPresent = cookies.some(
        (c) =>
          c.name === identifier.name &&
          c.domain.toLowerCase() === identifier.domain.toLowerCase() &&
          c.path === identifier.path &&
          c.hostOnly === identifier.hostOnly,
      );

      const timestamp = Date.now();
      const verified = !stillPresent;
      const detail = verified
        ? `쿠키 "${identifier.name}" 삭제 및 반영 확인 완료`
        : removed
          ? `쿠키 "${identifier.name}" 삭제 요청 완료`
          : `쿠키 "${identifier.name}"를 찾을 수 없거나 삭제할 수 없습니다.`;

      portHub.sendToTarget(
        { tabId, windowId: resolved.windowId },
        {
          kind: 'event',
          channel: 'background->sidepanel',
          type: 'STORAGE:SYNCED',
        payload: {
          tabId,
          origin: expectedOrigin,
          area: 'cookies',
          action: 'remove',
          detail,
          timestamp,
        },
      });

      return ok({
        tabId,
        cookies,
        verified,
        removedCount: verified ? 1 : 0,
        timestamp,
        detail,
      });
    } catch (err) {
      return fail('STORAGE_ERROR', `쿠키 삭제 오류: ${formatErrorMessage(err)}`);
    }
  }

  async clearCookies(tabId: number, expectedOrigin: string): Promise<MessageResponse<CookieMutationResult>> {
    const resolved = await this.resolveInspectableTab(tabId, expectedOrigin);
    if (!resolved.ok) return resolved.response;

    try {
      const currentCookies = await this.listCookiesForTab(tabId, resolved.url);
      const current = await this.resolveInspectableTab(tabId, expectedOrigin);
      if (!current.ok) return current.response;
      let removedCount = 0;

      const results = await Promise.allSettled(
        currentCookies.map(async (cookie) => {
          const removeUrl = buildCookieUrl(
            cookie.domain,
            cookie.path,
            cookie.secure,
          );
          const res = await chrome.cookies.remove({
            url: removeUrl,
            name: cookie.name,
            storeId: cookie.storeId,
            partitionKey: cookie.partitionKey,
          });
          return Boolean(res);
        }),
      );

      for (const r of results) {
        if (r.status === 'fulfilled' && r.value) {
          removedCount += 1;
        }
      }

      const remaining = await this.listCookiesForTab(tabId, resolved.url);
      const timestamp = Date.now();
      const verified = remaining.length === 0;
      const detail = verified
        ? `현재 도메인 쿠키 전체 비우기 완료 (${removedCount}개 제거 확인)`
        : `쿠키 ${removedCount}개 삭제됨 (남은 쿠키: ${remaining.length}개)`;

      portHub.sendToTarget(
        { tabId, windowId: resolved.windowId },
        {
          kind: 'event',
          channel: 'background->sidepanel',
          type: 'STORAGE:SYNCED',
        payload: {
          tabId,
          origin: expectedOrigin,
          area: 'cookies',
          action: 'clear',
          detail,
          timestamp,
        },
      });

      return ok({
        tabId,
        cookies: remaining,
        verified,
        removedCount,
        timestamp,
        detail,
      });
    } catch (err) {
      return fail(
        'STORAGE_ERROR',
        `쿠키 전체 비우기 오류: ${formatErrorMessage(err)}`,
      );
    }
  }
}

export const storageManager = new StorageManager();
