import { useCallback, useEffect, useRef, useState } from 'react';
import { sendToBackground } from '@shared/messaging';
import type { PerformanceSnapshot } from '@shared/types/performance';
import type { TabContext } from '@shared/types/tab';
import type { PushEventListener } from './useExtensionBridge';

interface UsePerformanceInspectorOptions {
  activeTab: TabContext | null;
  connected: boolean;
  isActive: boolean;
  subscribe: (listener: PushEventListener) => () => void;
}

export function usePerformanceInspector({
  activeTab,
  connected,
  isActive,
  subscribe,
}: UsePerformanceInspectorOptions) {
  const [snapshot, setSnapshot] = useState<PerformanceSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isRemeasuring, setIsRemeasuring] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [bypassCache, setBypassCache] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeTabId = activeTab?.tabId;
  const activeUrl = activeTab?.url ?? '';
  const isInspectable = Boolean(activeTab?.isInspectable);

  const reqSeqRef = useRef(0);
  const loadedKeyRef = useRef<string | null>(null);
  const snapshotCacheRef = useRef<Map<number, { url: string; snapshot: PerformanceSnapshot }>>(
    new Map(),
  );
  const activeTabIdRef = useRef(activeTabId);
  const activeUrlRef = useRef(activeUrl);
  const isActiveRef = useRef(isActive);
  const isInspectableRef = useRef(isInspectable);
  const connectedRef = useRef(connected);
  const isRemeasuringRef = useRef(isRemeasuring);
  const prevTabStatusRef = useRef<{ tabId?: number; status?: string }>({});

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
    activeUrlRef.current = activeUrl;
    isActiveRef.current = isActive;
    isInspectableRef.current = isInspectable;
    connectedRef.current = connected;
    isRemeasuringRef.current = isRemeasuring;
  }, [activeTabId, activeUrl, isActive, isInspectable, connected, isRemeasuring]);

  const collect = useCallback(async (options?: { silent?: boolean }) => {
    const tabId = activeTabIdRef.current;
    if (
      !connectedRef.current ||
      tabId === undefined ||
      !isInspectableRef.current
    ) {
      return;
    }

    const seq = ++reqSeqRef.current;
    if (!options?.silent) {
      setIsLoading(true);
      setStatusMessage('현재 탭의 성능 지표를 수집하는 중...');
    }

    try {
      const res = await sendToBackground('PERFORMANCE:COLLECT', { tabId });
      if (seq !== reqSeqRef.current) return;

      if (res.ok) {
        loadedKeyRef.current = `${tabId}|${activeUrlRef.current}`;
        snapshotCacheRef.current.set(tabId, {
          url: activeUrlRef.current,
          snapshot: res.data,
        });
        setSnapshot(res.data);
        setError(null);
      } else {
        setError(res.error.message);
      }
    } finally {
      if (seq === reqSeqRef.current) {
        setIsLoading(false);
        setStatusMessage(null);
      }
    }
  }, []);

  const remeasure = useCallback(async () => {
    const tabId = activeTabIdRef.current;
    if (
      !connectedRef.current ||
      tabId === undefined ||
      !isInspectableRef.current
    ) {
      return;
    }

    const seq = ++reqSeqRef.current;
    isRemeasuringRef.current = true;
    setIsRemeasuring(true);
    setIsLoading(true);
    setError(null);
    setStatusMessage(
      bypassCache
        ? '캐시를 무시하고 페이지를 새로고침하는 중...'
        : '페이지를 새로고침하고 재측정하는 중...',
    );

    try {
      const res = await sendToBackground('PERFORMANCE:REMEASURE', {
        tabId,
        bypassCache,
      });
      if (seq !== reqSeqRef.current) return;

      if (res.ok) {
        loadedKeyRef.current = `${tabId}|${activeUrlRef.current}`;
        snapshotCacheRef.current.set(tabId, {
          url: activeUrlRef.current,
          snapshot: res.data,
        });
        setSnapshot(res.data);
        setError(null);
      } else {
        setError(res.error.message);
      }
    } finally {
      if (seq === reqSeqRef.current) {
        isRemeasuringRef.current = false;
        setIsRemeasuring(false);
        setIsLoading(false);
        setStatusMessage(null);
      }
    }
  }, [bypassCache]);

  // Auto-collect when Perf tab becomes active or active tab/URL changes
  useEffect(() => {
    if (!connected || activeTabId === undefined || !isInspectable) {
      reqSeqRef.current += 1;
      loadedKeyRef.current = null;
      setSnapshot(null);
      setIsLoading(false);
      setIsRemeasuring(false);
      setStatusMessage(null);
      setError(null);
      return;
    }

    const cached = snapshotCacheRef.current.get(activeTabId);
    if (cached && cached.url === activeUrl) {
      setSnapshot(cached.snapshot);
      loadedKeyRef.current = `${activeTabId}|${activeUrl}`;
    } else {
      setSnapshot((prev) => (prev && prev.tabId !== activeTabId ? null : prev));
    }

    if (!isActive || isRemeasuringRef.current) return;

    const targetKey = `${activeTabId}|${activeUrl}`;
    if (loadedKeyRef.current === targetKey) {
      // Preserve measured snapshot & remeasured state across tab switches
      return;
    }

    setError(null);
    void collect();
  }, [connected, activeTabId, activeUrl, isInspectable, isActive, collect]);

  // Auto-refresh when the user manually reloads or navigates the active tab
  useEffect(() => {
    const prev = prevTabStatusRef.current;
    const currentStatus = activeTab?.status;
    prevTabStatusRef.current = { tabId: activeTabId, status: currentStatus };

    if (
      isActive &&
      connected &&
      isInspectable &&
      activeTabId !== undefined &&
      !isRemeasuringRef.current &&
      prev.tabId === activeTabId &&
      prev.status === 'loading' &&
      currentStatus === 'complete'
    ) {
      const timer = window.setTimeout(() => {
        if (!isRemeasuringRef.current && isActiveRef.current) {
          void collect({ silent: true });
        }
      }, 320);
      return () => window.clearTimeout(timer);
    }
  }, [
    activeTabId,
    activeTab?.status,
    isActive,
    connected,
    isInspectable,
    collect,
  ]);

  // Subscribe to reload status & live FCP/LCP paint updates
  useEffect(() => {
    return subscribe((event) => {
      if (event.type === 'PERFORMANCE:STATUS') {
        if (event.payload.tabId === activeTabIdRef.current) {
          setStatusMessage(event.payload.message);
        }
        return;
      }

      if (event.type === 'PERFORMANCE:VITAL') {
        if (event.payload.tabId !== activeTabIdRef.current) return;
        setSnapshot((prev) => {
          if (!prev || prev.tabId !== event.payload.tabId) return prev;
          if (event.payload.name === 'FCP') {
            return {
              ...prev,
              metrics: {
                ...prev.metrics,
                fcp: event.payload.value,
              },
            };
          }
          if (event.payload.name === 'LCP') {
            return {
              ...prev,
              metrics: {
                ...prev.metrics,
                lcp: event.payload.value,
                lcpElement: event.payload.element ?? prev.metrics.lcpElement,
                lcpUrl: event.payload.url ?? prev.metrics.lcpUrl,
                lcpSize: event.payload.size ?? prev.metrics.lcpSize,
              },
            };
          }
          return prev;
        });
      }
    });
  }, [subscribe]);

  useEffect(() => {
    if (snapshot) {
      snapshotCacheRef.current.set(snapshot.tabId, {
        url: activeUrlRef.current,
        snapshot,
      });
    }
  }, [snapshot]);

  return {
    snapshot,
    isLoading,
    isRemeasuring,
    statusMessage,
    bypassCache,
    setBypassCache,
    error,
    clearError: () => setError(null),
    collect,
    remeasure,
  };
}
