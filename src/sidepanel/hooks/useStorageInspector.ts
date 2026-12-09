import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sendToBackground } from '@shared/messaging';
import type {
  CookieIdentifier,
  CookieWriteInput,
  StorageAreaTab,
  StorageCookieItem,
  StorageSnapshot,
  WebStorageArea,
} from '@shared/types/storage';
import type { TabContext } from '@shared/types/tab';
import {
  cookieDomainMatchesHost,
  matchesCookieFilter,
  matchesWebStorageFilter,
  utf8ByteLength,
} from '@shared/utils/storageUtils';
import type { PushEventListener } from './useExtensionBridge';

export interface StorageSyncNotice {
  id: number;
  kind: 'verified' | 'info' | 'warn';
  message: string;
  timestamp: number;
}

export interface StorageMutationOutcome {
  ok: boolean;
  error?: string;
}

interface UseStorageInspectorOptions {
  activeTab: TabContext | null;
  connected: boolean;
  isActive: boolean;
  subscribe: (listener: PushEventListener) => () => void;
}

const LOCAL_MUTATION_ECHO_WINDOW_MS = 450;
const EXTERNAL_SYNC_DEBOUNCE_MS = 140;

function parseUrlParts(url?: string): { origin: string; hostname: string } {
  if (!url) return { origin: '', hostname: '' };
  try {
    const parsed = new URL(url);
    return { origin: parsed.origin, hostname: parsed.hostname };
  } catch {
    return { origin: '', hostname: '' };
  }
}

export function useStorageInspector({
  activeTab,
  connected,
  isActive,
  subscribe,
}: UseStorageInspectorOptions) {
  const [activeSubTab, setActiveSubTab] = useState<StorageAreaTab>('cookies');
  const [snapshot, setSnapshot] = useState<StorageSnapshot | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isMutating, setIsMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<StorageSyncNotice | null>(null);

  const activeTabId = activeTab?.tabId;
  const isInspectable = Boolean(activeTab?.isInspectable);
  const { origin: activeOrigin, hostname: activeHostname } = useMemo(
    () => parseUrlParts(activeTab?.url),
    [activeTab?.url],
  );

  const loadSeqRef = useRef(0);
  const loadedKeyRef = useRef<string | null>(null);
  const snapshotCacheRef = useRef<Map<number, StorageSnapshot>>(new Map());
  const activeCookieStoreIdRef = useRef<string | undefined>(undefined);
  const noticeSeqRef = useRef(0);
  const lastLocalMutationAtRef = useRef(0);
  const externalRefreshTimerRef = useRef<number | null>(null);
  const prevTabStatusRef = useRef<{ tabId?: number; status?: string }>({});

  const activeTabIdRef = useRef(activeTabId);
  const activeHostnameRef = useRef(activeHostname);
  const isActiveRef = useRef(isActive);
  const isInspectableRef = useRef(isInspectable);
  const connectedRef = useRef(connected);

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
    activeHostnameRef.current = activeHostname;
    isActiveRef.current = isActive;
    isInspectableRef.current = isInspectable;
    connectedRef.current = connected;
  }, [activeTabId, activeHostname, isActive, isInspectable, connected]);

  const showNotice = useCallback(
    (
      kind: StorageSyncNotice['kind'],
      message: string,
      timestamp = Date.now(),
    ) => {
      noticeSeqRef.current += 1;
      setSyncNotice({
        id: noticeSeqRef.current,
        kind,
        message,
        timestamp,
      });
    },
    [],
  );

  const fetchSnapshot = useCallback(
    async (options?: { silent?: boolean; reasonNotice?: string }) => {
      const tabId = activeTabIdRef.current;
      if (
        !connectedRef.current ||
        tabId === undefined ||
        !isInspectableRef.current
      ) {
        return;
      }

      const seq = ++loadSeqRef.current;
      if (!options?.silent) {
        setIsLoading(true);
      }

      try {
        const res = await sendToBackground('STORAGE:GET_ALL', { tabId });
        if (seq !== loadSeqRef.current) return;

        if (res.ok) {
          loadedKeyRef.current = `${res.data.tabId}|${res.data.origin}`;
          snapshotCacheRef.current.set(res.data.tabId, res.data);
          activeCookieStoreIdRef.current = res.data.cookieStoreId;
          setSnapshot(res.data);
          setError(null);
          if (options?.reasonNotice) {
            showNotice('info', options.reasonNotice, res.data.timestamp);
          }
        } else {
          setError(res.error.message);
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [showNotice],
  );

  const scheduleExternalRefresh = useCallback(
    (reasonNotice?: string) => {
      if (externalRefreshTimerRef.current !== null) {
        window.clearTimeout(externalRefreshTimerRef.current);
      }
      externalRefreshTimerRef.current = window.setTimeout(() => {
        externalRefreshTimerRef.current = null;
        if (!isActiveRef.current) return;
        void fetchSnapshot({ silent: true, reasonNotice });
      }, EXTERNAL_SYNC_DEBOUNCE_MS);
    },
    [fetchSnapshot],
  );

  useEffect(() => {
    return () => {
      if (externalRefreshTimerRef.current !== null) {
        window.clearTimeout(externalRefreshTimerRef.current);
      }
    };
  }, []);

  // Load storage whenever Storage tab is active and tab/origin/connection changes
  useEffect(() => {
    if (!connected || activeTabId === undefined || !isInspectable) {
      loadSeqRef.current += 1;
      loadedKeyRef.current = null;
      activeCookieStoreIdRef.current = undefined;
      setSnapshot(null);
      setIsLoading(false);
      setError(null);
      setSyncNotice(null);
      return;
    }

    const cached = snapshotCacheRef.current.get(activeTabId);
    if (cached && cached.origin === activeOrigin) {
      activeCookieStoreIdRef.current = cached.cookieStoreId;
      setSnapshot(cached);
    } else {
      activeCookieStoreIdRef.current = undefined;
      setSnapshot((prev) => (prev && prev.tabId !== activeTabId ? null : prev));
    }

    if (!isActive) return;

    const targetKey = `${activeTabId}|${activeOrigin}`;
    if (
      loadedKeyRef.current === targetKey ||
      (cached && cached.origin === activeOrigin)
    ) {
      // Preserve existing UI state without loading flash when switching back to Storage tab or cached tab
      void fetchSnapshot({ silent: true });
      return;
    }

    setError(null);
    void fetchSnapshot();
  }, [connected, activeTabId, activeOrigin, isInspectable, isActive, fetchSnapshot]);

  // Refresh automatically when the active page finishes loading/reloading
  useEffect(() => {
    const prev = prevTabStatusRef.current;
    const currentStatus = activeTab?.status;
    prevTabStatusRef.current = { tabId: activeTabId, status: currentStatus };

    if (
      isActive &&
      connected &&
      isInspectable &&
      activeTabId !== undefined &&
      prev.tabId === activeTabId &&
      prev.status === 'loading' &&
      currentStatus === 'complete'
    ) {
      void fetchSnapshot({ silent: true });
    }
  }, [activeTabId, activeTab?.status, isActive, connected, isInspectable, fetchSnapshot]);

  // Subscribe to real-time cookie & web storage push events from Background/Content
  useEffect(() => {
    return subscribe((event) => {
      if (!isActiveRef.current || !isInspectableRef.current) return;

      const isWithinLocalEcho =
        Date.now() - lastLocalMutationAtRef.current <
        LOCAL_MUTATION_ECHO_WINDOW_MS;

      if (event.type === 'STORAGE:COOKIE_CHANGED') {
        if (isWithinLocalEcho) return;
        const expectedStoreId = activeCookieStoreIdRef.current;
        if (expectedStoreId && event.payload.storeId !== expectedStoreId) {
          return;
        }
        const host = activeHostnameRef.current;
        if (
          host &&
          cookieDomainMatchesHost(
            event.payload.domain,
            event.payload.hostOnly,
            host,
          )
        ) {
          const verb = event.payload.removed ? '삭제' : '변경';
          scheduleExternalRefresh(
            `외부 쿠키 ${verb} 감지되어 자동 동기화됨 ("${event.payload.name}")`,
          );
        }
        return;
      }

      if (event.type === 'STORAGE:WEB_CHANGED') {
        if (isWithinLocalEcho) return;
        if (event.payload.tabId !== activeTabIdRef.current) return;
        const areaLabel =
          event.payload.area === 'localStorage'
            ? 'Local Storage'
            : 'Session Storage';
        const keyText = event.payload.key ? ` ("${event.payload.key}")` : '';
        scheduleExternalRefresh(
          `페이지 ${areaLabel} 변경 감지되어 자동 동기화됨${keyText}`,
        );
        return;
      }

      if (event.type === 'STORAGE:SYNCED') {
        if (isWithinLocalEcho) return;
        if (event.payload.tabId !== activeTabIdRef.current) return;
        scheduleExternalRefresh(event.payload.detail);
        return;
      }

      if (event.type === 'CONTENT:LIFECYCLE') {
        if (event.payload.tabId !== activeTabIdRef.current) return;
        scheduleExternalRefresh();
      }
    });
  }, [subscribe, scheduleExternalRefresh]);

  const refresh = useCallback(async () => {
    await fetchSnapshot({ reasonNotice: '저장소 데이터를 새로고침했습니다.' });
  }, [fetchSnapshot]);

  const saveWebItem = useCallback(
    async (
      area: WebStorageArea,
      key: string,
      value: string,
      previousKey?: string,
    ): Promise<StorageMutationOutcome> => {
      if (activeTabId === undefined || !isInspectable) {
        return { ok: false, error: '검사 가능한 활성 탭이 없습니다.' };
      }

      lastLocalMutationAtRef.current = Date.now();
      setIsMutating(true);
      setError(null);
      try {
        const res = await sendToBackground('STORAGE:SET_WEB_ITEM', {
          tabId: activeTabId,
          area,
          key,
          value,
          previousKey,
        });
        lastLocalMutationAtRef.current = Date.now();

        if (!res.ok) {
          setError(res.error.message);
          return { ok: false, error: res.error.message };
        }

        setSnapshot((prev) =>
          prev && prev.tabId === activeTabId
            ? {
                ...prev,
                [area]: res.data.entries,
                errors: { ...prev.errors, [area]: undefined },
                timestamp: res.data.timestamp,
              }
            : prev,
        );
        showNotice(
          res.data.verified ? 'verified' : 'warn',
          res.data.detail,
          res.data.timestamp,
        );
        return { ok: true };
      } finally {
        setIsMutating(false);
      }
    },
    [activeTabId, isInspectable, showNotice],
  );

  const deleteWebItem = useCallback(
    async (
      area: WebStorageArea,
      key: string,
    ): Promise<StorageMutationOutcome> => {
      if (activeTabId === undefined || !isInspectable) {
        return { ok: false, error: '검사 가능한 활성 탭이 없습니다.' };
      }

      lastLocalMutationAtRef.current = Date.now();
      setIsMutating(true);
      setError(null);
      try {
        const res = await sendToBackground('STORAGE:REMOVE_WEB_ITEM', {
          tabId: activeTabId,
          area,
          key,
        });
        lastLocalMutationAtRef.current = Date.now();

        if (!res.ok) {
          setError(res.error.message);
          return { ok: false, error: res.error.message };
        }

        setSnapshot((prev) =>
          prev && prev.tabId === activeTabId
            ? {
                ...prev,
                [area]: res.data.entries,
                timestamp: res.data.timestamp,
              }
            : prev,
        );
        showNotice(
          res.data.verified ? 'verified' : 'warn',
          res.data.detail,
          res.data.timestamp,
        );
        return { ok: true };
      } finally {
        setIsMutating(false);
      }
    },
    [activeTabId, isInspectable, showNotice],
  );

  const clearWebArea = useCallback(
    async (area: WebStorageArea): Promise<StorageMutationOutcome> => {
      if (activeTabId === undefined || !isInspectable) {
        return { ok: false, error: '검사 가능한 활성 탭이 없습니다.' };
      }

      lastLocalMutationAtRef.current = Date.now();
      setIsMutating(true);
      setError(null);
      try {
        const res = await sendToBackground('STORAGE:CLEAR_WEB_AREA', {
          tabId: activeTabId,
          area,
        });
        lastLocalMutationAtRef.current = Date.now();

        if (!res.ok) {
          setError(res.error.message);
          return { ok: false, error: res.error.message };
        }

        setSnapshot((prev) =>
          prev && prev.tabId === activeTabId
            ? {
                ...prev,
                [area]: res.data.entries,
                timestamp: res.data.timestamp,
              }
            : prev,
        );
        showNotice(
          res.data.verified ? 'verified' : 'warn',
          res.data.detail,
          res.data.timestamp,
        );
        return { ok: true };
      } finally {
        setIsMutating(false);
      }
    },
    [activeTabId, isInspectable, showNotice],
  );

  const saveCookie = useCallback(
    async (
      cookie: CookieWriteInput,
      original?: CookieIdentifier,
    ): Promise<StorageMutationOutcome> => {
      if (activeTabId === undefined || !isInspectable) {
        return { ok: false, error: '검사 가능한 활성 탭이 없습니다.' };
      }

      lastLocalMutationAtRef.current = Date.now();
      setIsMutating(true);
      setError(null);
      try {
        const res = await sendToBackground('STORAGE:SET_COOKIE', {
          tabId: activeTabId,
          cookie,
          original,
        });
        lastLocalMutationAtRef.current = Date.now();

        if (!res.ok) {
          setError(res.error.message);
          return { ok: false, error: res.error.message };
        }

        setSnapshot((prev) =>
          prev && prev.tabId === activeTabId
            ? {
                ...prev,
                cookies: res.data.cookies,
                errors: { ...prev.errors, cookies: undefined },
                timestamp: res.data.timestamp,
              }
            : prev,
        );
        showNotice(
          res.data.expiredImmediately
            ? 'warn'
            : res.data.verified
              ? 'verified'
              : 'info',
          res.data.detail,
          res.data.timestamp,
        );
        return { ok: true };
      } finally {
        setIsMutating(false);
      }
    },
    [activeTabId, isInspectable, showNotice],
  );

  const deleteCookie = useCallback(
    async (cookie: StorageCookieItem): Promise<StorageMutationOutcome> => {
      if (activeTabId === undefined || !isInspectable) {
        return { ok: false, error: '검사 가능한 활성 탭이 없습니다.' };
      }

      lastLocalMutationAtRef.current = Date.now();
      setIsMutating(true);
      setError(null);
      try {
        const res = await sendToBackground('STORAGE:REMOVE_COOKIE', {
          tabId: activeTabId,
          cookie: {
            name: cookie.name,
            domain: cookie.domain,
            path: cookie.path,
            secure: cookie.secure,
            hostOnly: cookie.hostOnly,
            storeId: cookie.storeId,
            partitionKey: cookie.partitionKey,
          },
        });
        lastLocalMutationAtRef.current = Date.now();

        if (!res.ok) {
          setError(res.error.message);
          return { ok: false, error: res.error.message };
        }

        setSnapshot((prev) =>
          prev && prev.tabId === activeTabId
            ? {
                ...prev,
                cookies: res.data.cookies,
                timestamp: res.data.timestamp,
              }
            : prev,
        );
        showNotice(
          res.data.verified ? 'verified' : 'warn',
          res.data.detail,
          res.data.timestamp,
        );
        return { ok: true };
      } finally {
        setIsMutating(false);
      }
    },
    [activeTabId, isInspectable, showNotice],
  );

  const clearCookies = useCallback(async (): Promise<StorageMutationOutcome> => {
    if (activeTabId === undefined || !isInspectable) {
      return { ok: false, error: '검사 가능한 활성 탭이 없습니다.' };
    }

    lastLocalMutationAtRef.current = Date.now();
    setIsMutating(true);
    setError(null);
    try {
      const res = await sendToBackground('STORAGE:CLEAR_COOKIES', {
        tabId: activeTabId,
      });
      lastLocalMutationAtRef.current = Date.now();

      if (!res.ok) {
        setError(res.error.message);
        return { ok: false, error: res.error.message };
      }

      setSnapshot((prev) =>
        prev && prev.tabId === activeTabId
          ? {
              ...prev,
              cookies: res.data.cookies,
              timestamp: res.data.timestamp,
            }
          : prev,
      );
      showNotice(
        res.data.verified ? 'verified' : 'warn',
        res.data.detail,
        res.data.timestamp,
      );
      return { ok: true };
    } finally {
      setIsMutating(false);
    }
  }, [activeTabId, isInspectable, showNotice]);

  useEffect(() => {
    if (snapshot) {
      snapshotCacheRef.current.set(snapshot.tabId, snapshot);
    }
  }, [snapshot]);

  const cookies = snapshot?.cookies ?? [];
  const localStorageItems = snapshot?.localStorage ?? [];
  const sessionStorageItems = snapshot?.sessionStorage ?? [];

  const filteredCookies = useMemo(
    () => cookies.filter((item) => matchesCookieFilter(item, searchQuery)),
    [cookies, searchQuery],
  );

  const filteredLocalStorage = useMemo(
    () =>
      localStorageItems.filter((item) =>
        matchesWebStorageFilter(item, searchQuery),
      ),
    [localStorageItems, searchQuery],
  );

  const filteredSessionStorage = useMemo(
    () =>
      sessionStorageItems.filter((item) =>
        matchesWebStorageFilter(item, searchQuery),
      ),
    [sessionStorageItems, searchQuery],
  );

  const counts = useMemo(
    () => ({
      cookies: cookies.length,
      localStorage: localStorageItems.length,
      sessionStorage: sessionStorageItems.length,
    }),
    [cookies.length, localStorageItems.length, sessionStorageItems.length],
  );

  const areaBytes = useMemo(
    () => ({
      cookies: cookies.reduce(
        (sum, c) => sum + utf8ByteLength(c.name) + utf8ByteLength(c.value),
        0,
      ),
      localStorage: localStorageItems.reduce(
        (sum, item) => sum + item.sizeBytes,
        0,
      ),
      sessionStorage: sessionStorageItems.reduce(
        (sum, item) => sum + item.sizeBytes,
        0,
      ),
    }),
    [cookies, localStorageItems, sessionStorageItems],
  );

  const activeAreaError = snapshot?.errors[activeSubTab] ?? null;

  return {
    activeSubTab,
    setActiveSubTab,
    snapshot,
    origin: snapshot?.origin || activeOrigin,
    hostname: snapshot?.hostname || activeHostname,
    cookies,
    localStorageItems,
    sessionStorageItems,
    filteredCookies,
    filteredLocalStorage,
    filteredSessionStorage,
    counts,
    areaBytes,
    searchQuery,
    setSearchQuery,
    isLoading,
    isMutating,
    error,
    activeAreaError,
    syncNotice,
    clearError: () => setError(null),
    clearNotice: () => setSyncNotice(null),
    refresh,
    saveWebItem,
    deleteWebItem,
    clearWebArea,
    saveCookie,
    deleteCookie,
    clearCookies,
  };
}
