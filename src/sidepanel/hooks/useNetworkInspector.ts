import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sendToBackground } from '@shared/messaging';
import type {
  NetworkRequestRecord,
  NetworkResourceCategory,
  NetworkResponseBodyResult,
} from '@shared/types/network';
import type { TabContext } from '@shared/types/tab';
import { matchesNetworkFilter } from '@shared/utils/networkParser';
import type { PushEventListener } from './useExtensionBridge';

import type { PinnedResponse } from '@shared/utils/responseComparison';

const MAX_UI_REQUESTS = 500;

interface UseNetworkInspectorOptions {
  activeTab: TabContext | null;
  connected: boolean;
  subscribe: (listener: PushEventListener) => () => void;
}

export function useNetworkInspector({
  activeTab,
  connected,
  subscribe,
}: UseNetworkInspectorOptions) {
  const [storedRequests, setRequests] = useState<NetworkRequestRecord[]>([]);
  const [capturing, setCapturing] = useState(false);
  const [isToggling, setIsToggling] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);
  const [preserveLog, setPreserveLog] = useState(true);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [resourceFilter, setResourceFilter] =
    useState<NetworkResourceCategory>('all');
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(
    null,
  );
  const [responseBodies, setResponseBodies] = useState<
    Record<string, NetworkResponseBodyResult>
  >({});
  const [loadingBodyId, setLoadingBodyId] = useState<string | null>(null);
  const [pinnedResponse, setPinnedResponse] = useState<PinnedResponse | null>(null);
  const logGeneration = useRef(0);

  const activeTabId = activeTab?.tabId;
  const requests = useMemo(() => storedRequests.filter(request => request.tabId === activeTabId), [storedRequests, activeTabId]);
  const isInspectable = Boolean(activeTab?.isInspectable);
  const activeTabIdRef = useRef<number | undefined>(activeTabId);
  const prevTabIdRef = useRef<number | undefined>(undefined);
  const prevTabStatusRef = useRef<{ tabId?: number; status?: string }>({});

  // Batch high-frequency CDP request updates per animation frame
  const pendingUpdatesRef = useRef<Map<string, NetworkRequestRecord>>(new Map());
  const rafIdRef = useRef<number | null>(null);

  const cancelPendingUpdates = useCallback(() => {
    pendingUpdatesRef.current.clear();
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const flushPendingUpdates = useCallback(() => {
    rafIdRef.current = null;
    if (pendingUpdatesRef.current.size === 0) return;

    const batch = Array.from(pendingUpdatesRef.current.values());
    pendingUpdatesRef.current.clear();

    setRequests((prev) => {
      const next = [...prev];
      const indexById = new Map<string, number>();
      for (let i = 0; i < next.length; i += 1) {
        indexById.set(next[i].id, i);
      }

      for (const item of batch) {
        if (item.tabId !== activeTabIdRef.current) continue;
        const existingIndex = indexById.get(item.id);
        if (existingIndex !== undefined) {
          next[existingIndex] = item;
        } else {
          indexById.set(item.id, next.length);
          next.push(item);
        }
      }

      if (next.length > MAX_UI_REQUESTS) {
        return next.slice(next.length - MAX_UI_REQUESTS);
      }
      return next;
    });
  }, []);

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);

  useEffect(() => {
    return () => {
      cancelPendingUpdates();
    };
  }, [cancelPendingUpdates]);

  // Subscribe to real-time Background -> Side Panel network push events
  useEffect(() => {
    return subscribe((event) => {
      if (event.type === 'NETWORK:REQUEST_UPDATE') {
        if (event.payload.tabId !== activeTabIdRef.current) return;
        pendingUpdatesRef.current.set(
          event.payload.request.id,
          event.payload.request,
        );
        if (rafIdRef.current === null) {
          rafIdRef.current = window.requestAnimationFrame(flushPendingUpdates);
        }
        return;
      }

      if (event.type === 'NETWORK:CAPTURE_STATE') {
        if (event.payload.tabId !== activeTabIdRef.current) return;
        setCapturing(event.payload.capturing);
        if (event.payload.capturing) {
          setCaptureError(null);
          setStatusNotice(null);
        } else if (event.payload.reason === 'canceled_by_user') {
          setAutoFollow(false);
          setStatusNotice(
            '브라우저 디버거 배너에서 취소되어 캡처가 중지되었습니다. 다시 시작하려면 "캡처 시작"을 누르세요.',
          );
        }
        return;
      }

      if (event.type === 'NETWORK:CLEARED') {
        if (event.payload.tabId !== activeTabIdRef.current) return;
        cancelPendingUpdates();
        logGeneration.current++;
        setPinnedResponse(null);
        setRequests([]);
        setSelectedRequestId(null);
        setResponseBodies({});
        setLoadingBodyId(null);
      }
    });
  }, [subscribe, flushPendingUpdates, cancelPendingUpdates]);

  // Synchronize capture state when connection, active tab, or autoFollow changes
  useEffect(() => {
    let cancelled = false;
    const prevTabId = prevTabIdRef.current;
    const tabChanged = prevTabId !== activeTabId;
    prevTabIdRef.current = activeTabId;

    if (tabChanged) {
      logGeneration.current++;
      setPinnedResponse(null);
      cancelPendingUpdates();
      setRequests([]);
      setIsToggling(false);
      setSelectedRequestId(null);
      setResponseBodies({});
      setLoadingBodyId(null);
      setCaptureError(null);
      setStatusNotice(null);
    }

    if (!connected || activeTabId === undefined) {
      setCapturing(false);
      if (tabChanged) {
        setRequests([]);
      }
      return;
    }

    if (!isInspectable) {
      setCapturing(false);
      setRequests([]);
      setCaptureError(null);
      if (prevTabId !== undefined && prevTabId !== activeTabId) {
        void sendToBackground('NETWORK:STOP_CAPTURE', { tabId: prevTabId });
      }
      return;
    }

    const syncTab = async () => {
      const stateGeneration = logGeneration.current;
      const stateRes = await sendToBackground('NETWORK:GET_STATE', {
        tabId: activeTabId,
      });
      if (cancelled) return;

      if (stateRes.ok) {
        if (stateGeneration === logGeneration.current) setRequests(stateRes.data.requests);
        setCapturing(stateRes.data.capturing);

        if (autoFollow && !stateRes.data.capturing) {
          setIsToggling(true);
          const startGeneration = logGeneration.current;
          const startRes = await sendToBackground('NETWORK:START_CAPTURE', {
            tabId: activeTabId,
          });
          if (cancelled) return;
          setIsToggling(false);

          if (startRes.ok) {
            setCapturing(startRes.data.attached);
            if (startGeneration === logGeneration.current) setRequests(startRes.data.requests);
            setCaptureError(null);
          } else {
            setCapturing(false);
            setCaptureError(startRes.error.message);
          }
        }
      }
    };

    void syncTab();

    return () => {
      cancelled = true;
    };
  }, [connected, activeTabId, isInspectable, autoFollow, cancelPendingUpdates]);

  // Optional auto-clear on top-level reload when Preserve Log is OFF
  useEffect(() => {
    const prev = prevTabStatusRef.current;
    const currentStatus = activeTab?.status;
    prevTabStatusRef.current = { tabId: activeTabId, status: currentStatus };

    if (
      !preserveLog &&
      capturing &&
      activeTabId !== undefined &&
      prev.tabId === activeTabId &&
      prev.status !== 'loading' &&
      currentStatus === 'loading'
    ) {
      void sendToBackground('NETWORK:CLEAR', { tabId: activeTabId });
    }
  }, [activeTabId, activeTab?.status, preserveLog, capturing]);

  const startCapture = useCallback(async () => {
    if (activeTabId === undefined || !isInspectable) return;
    const generation = logGeneration.current;
    setAutoFollow(true);
    setCaptureError(null);
    setStatusNotice(null);
    setIsToggling(true);
    try {
      const res = await sendToBackground('NETWORK:START_CAPTURE', {
        tabId: activeTabId,
      });
      if (activeTabId !== activeTabIdRef.current) return;
      if (res.ok) {
        setCapturing(res.data.attached);
        if (generation === logGeneration.current) setRequests(res.data.requests);
      } else {
        setCapturing(false);
        setCaptureError(res.error.message);
      }
    } finally {
      setIsToggling(false);
    }
  }, [activeTabId, isInspectable]);

  const stopCapture = useCallback(async () => {
    if (activeTabId === undefined) return;
    setAutoFollow(false);
    setStatusNotice(null);
    setIsToggling(true);
    try {
      const res = await sendToBackground('NETWORK:STOP_CAPTURE', {
        tabId: activeTabId,
      });
      if (res.ok) {
        setCapturing(false);
      }
    } finally {
      setIsToggling(false);
    }
  }, [activeTabId]);

  const clearRequests = useCallback(async () => {
    logGeneration.current++;
    setPinnedResponse(null);
    cancelPendingUpdates();
    setRequests([]);
    setSelectedRequestId(null);
    setResponseBodies({});
    setLoadingBodyId(null);
    if (activeTabId !== undefined) {
      await sendToBackground('NETWORK:CLEAR', { tabId: activeTabId });
    }
  }, [activeTabId, cancelPendingUpdates]);

  const loadResponseBody = useCallback(
    async (record: NetworkRequestRecord, force = false) => {
      if (!force && responseBodies[record.id]) {
        return;
      }
      const generation = logGeneration.current;
      setLoadingBodyId(record.id);
      try {
        const res = await sendToBackground('NETWORK:GET_RESPONSE_BODY', {
          tabId: record.tabId,
          requestId: record.requestId,
          recordId: record.id,
        });
        if (logGeneration.current !== generation) return;
        if (res.ok) {
          setResponseBodies((prev) => ({
            ...prev,
            [record.id]: res.data,
          }));
        } else {
          setResponseBodies((prev) => ({
            ...prev,
            [record.id]: {
              body: '',
              base64Encoded: false,
              mimeType: record.mimeType ?? '',
              size: 0,
              unavailableReason: res.error.message,
            },
          }));
        }
      } finally {
        if (logGeneration.current === generation) setLoadingBodyId((curr) => (curr === record.id ? null : curr));
      }
    },
    [responseBodies],
  );

  const selectedRequest = useMemo(
    () => requests.find((r) => r.id === selectedRequestId) ?? null,
    [requests, selectedRequestId],
  );

  // Auto-load response body when a finished/failed request is selected
  useEffect(() => {
    if (!selectedRequest) return;
    if (selectedRequest.state === 'pending') return;
    if (responseBodies[selectedRequest.id]) return;
    if (loadingBodyId === selectedRequest.id) return;
    void loadResponseBody(selectedRequest);
  }, [selectedRequest, responseBodies, loadingBodyId, loadResponseBody]);

  const categoryCounts = useMemo(() => {
    const counts: Record<NetworkResourceCategory, number> = {
      all: requests.length,
      'fetch-xhr': 0,
      document: 0,
      js: 0,
      css: 0,
      img: 0,
      media: 0,
      font: 0,
      other: 0,
    };
    for (const req of requests) {
      counts[req.category] += 1;
    }
    return counts;
  }, [requests]);

  const filteredRequests = useMemo(
    () =>
      requests.filter((req) =>
        matchesNetworkFilter(req, searchQuery, resourceFilter),
      ),
    [requests, searchQuery, resourceFilter],
  );

  const selectedResponseBody = selectedRequest
    ? responseBodies[selectedRequest.id]
    : undefined;

  return {
    requests,
    filteredRequests,
    categoryCounts,
    capturing,
    isToggling,
    preserveLog,
    setPreserveLog,
    captureError,
    statusNotice,
    searchQuery,
    setSearchQuery,
    resourceFilter,
    setResourceFilter,
    selectedRequest,
    selectedRequestId,
    setSelectedRequestId,
    selectedResponseBody,
    baseline: pinnedResponse?.request.tabId === activeTabId ? pinnedResponse : null,
    unpinResponse: () => setPinnedResponse(null),
    pinResponse: () => {
      if (!selectedRequest || selectedRequest.tabId !== activeTabId || !selectedResponseBody || selectedRequest.state === 'pending') return;
      const { id, tabId, wallTime, url, method, status } = selectedRequest;
      setPinnedResponse({ request: { id, tabId, wallTime, url, method, status }, body: selectedResponseBody });
    },
    isLoadingBody:
      selectedRequest !== null && loadingBodyId === selectedRequest.id,
    startCapture,
    stopCapture,
    clearRequests,
    reloadResponseBody: () => {
      if (selectedRequest) {
        void loadResponseBody(selectedRequest, true);
      }
    },
  };
}
