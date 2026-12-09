import { useCallback, useEffect, useRef, useState } from 'react';
import { sendToBackground } from '@shared/messaging';
import type {
  ScreenshotMode,
  ScreenshotProgressEvent,
  ScreenshotResult,
} from '@shared/types/screenshot';
import type { TabContext } from '@shared/types/tab';
import {
  buildScreenshotFilename,
  deleteCaptureBlob,
  loadCaptureBlob,
} from '@shared/utils/captureStore';
import type { PushEventListener } from './useExtensionBridge';

interface UseScreenshotCaptureOptions {
  activeTab: TabContext | null;
  connected: boolean;
  subscribe: (listener: PushEventListener) => () => void;
}

interface TabScreenshotEntry {
  captureResult: ScreenshotResult | null;
  previewUrl: string | null;
  isCapturing: boolean;
  capturingMode: ScreenshotMode | null;
  progress: ScreenshotProgressEvent | null;
  error: string | null;
  statusNotice: string | null;
}

const EMPTY_ENTRY: TabScreenshotEntry = {
  captureResult: null,
  previewUrl: null,
  isCapturing: false,
  capturingMode: null,
  progress: null,
  error: null,
  statusNotice: null,
};

export function useScreenshotCapture({
  activeTab,
  connected,
  subscribe,
}: UseScreenshotCaptureOptions) {
  const [entriesByTab, setEntriesByTab] = useState<
    Record<number, TabScreenshotEntry>
  >({});
  const [hideFixedElements, setHideFixedElements] = useState(true);

  const activeTabId = activeTab?.tabId;
  const activeTabIdRef = useRef<number | undefined>(activeTabId);
  const previewUrlsByTabRef = useRef<Map<number, string>>(new Map());
  const captureIdsByTabRef = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);

  const updateTabEntry = useCallback(
    (
      tabId: number,
      updater: (prev: TabScreenshotEntry) => TabScreenshotEntry,
    ) => {
      setEntriesByTab((prev) => ({
        ...prev,
        [tabId]: updater(prev[tabId] ?? EMPTY_ENTRY),
      }));
    },
    [],
  );

  // Revoke all Object URLs on unmount
  useEffect(() => {
    const urlMap = previewUrlsByTabRef.current;
    return () => {
      for (const url of urlMap.values()) {
        URL.revokeObjectURL(url);
      }
      urlMap.clear();
    };
  }, []);

  // Subscribe to real-time capture progress events scoped strictly by tabId
  useEffect(() => {
    return subscribe((event) => {
      if (event.type !== 'SCREENSHOT:PROGRESS') return;
      const targetTabId = event.payload.tabId;
      updateTabEntry(targetTabId, (prev) => ({
        ...prev,
        progress: event.payload,
      }));
    });
  }, [subscribe, updateTabEntry]);

  const currentEntry =
    activeTabId !== undefined
      ? (entriesByTab[activeTabId] ?? EMPTY_ENTRY)
      : EMPTY_ENTRY;

  const runCapture = useCallback(
    async (mode: ScreenshotMode) => {
      const tabId = activeTab?.tabId;
      if (!connected || tabId === undefined || !activeTab?.isInspectable) {
        if (tabId !== undefined) {
          updateTabEntry(tabId, (prev) => ({
            ...prev,
            error: '캡처 가능한 활성 웹페이지 탭이 없습니다.',
          }));
        }
        return;
      }

      if (entriesByTab[tabId]?.isCapturing) return;

      updateTabEntry(tabId, (prev) => ({
        ...prev,
        isCapturing: true,
        capturingMode: mode,
        error: null,
        statusNotice: null,
        progress: {
          tabId,
          stage: mode === 'full-page' ? 'preparing' : 'capturing',
          current: 0,
          total: 1,
          message:
            mode === 'full-page'
              ? '전체 페이지 캡처를 준비하는 중...'
              : '현재 화면을 캡처하는 중...',
        },
      }));

      try {
        const res = await sendToBackground('SCREENSHOT:CAPTURE_FULL_PAGE', {
          tabId,
          mode,
          hideFixedElements,
        });

        if (!res.ok) {
          if (res.error.code === 'CAPTURE_CANCELLED') {
            updateTabEntry(tabId, (prev) => ({
              ...prev,
              statusNotice: '캡처가 취소되었습니다.',
            }));
          } else {
            updateTabEntry(tabId, (prev) => ({
              ...prev,
              error: res.error.message,
            }));
          }
          return;
        }

        const blob = await loadCaptureBlob(res.data.captureId);
        if (!blob) {
          updateTabEntry(tabId, (prev) => ({
            ...prev,
            error: '병합된 PNG 이미지를 저장소에서 불러오지 못했습니다.',
          }));
          return;
        }

        const previousUrl = previewUrlsByTabRef.current.get(tabId);
        if (previousUrl) {
          URL.revokeObjectURL(previousUrl);
        }
        const previousCaptureId = captureIdsByTabRef.current.get(tabId);

        const objectUrl = URL.createObjectURL(blob);
        previewUrlsByTabRef.current.set(tabId, objectUrl);
        captureIdsByTabRef.current.set(tabId, res.data.captureId);

        updateTabEntry(tabId, (prev) => ({
          ...prev,
          captureResult: res.data,
          previewUrl: objectUrl,
        }));

        if (previousCaptureId && previousCaptureId !== res.data.captureId) {
          void deleteCaptureBlob(previousCaptureId).catch(() => {});
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        updateTabEntry(tabId, (prev) => ({
          ...prev,
          error: `캡처 처리 중 오류가 발생했습니다: ${msg}`,
        }));
      } finally {
        updateTabEntry(tabId, (prev) => ({
          ...prev,
          isCapturing: false,
          capturingMode: null,
        }));
      }
    },
    [
      activeTab?.tabId,
      activeTab?.isInspectable,
      connected,
      entriesByTab,
      hideFixedElements,
      updateTabEntry,
    ],
  );

  const captureFullPage = useCallback(
    () => runCapture('full-page'),
    [runCapture],
  );

  const captureViewport = useCallback(
    () => runCapture('viewport'),
    [runCapture],
  );

  const cancelCapture = useCallback(async () => {
    const tabId = activeTabIdRef.current;
    if (tabId === undefined) return;
    await sendToBackground('SCREENSHOT:CANCEL', { tabId });
  }, []);

  const downloadPng = useCallback(() => {
    const tabId = activeTabIdRef.current;
    if (tabId === undefined) return;
    if (!currentEntry.previewUrl || !currentEntry.captureResult) return;

    const filename = buildScreenshotFilename(
      currentEntry.captureResult.url,
      currentEntry.captureResult.mode,
      currentEntry.captureResult.capturedAt,
    );

    const anchor = document.createElement('a');
    anchor.href = currentEntry.previewUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    updateTabEntry(tabId, (prev) => ({
      ...prev,
      statusNotice: `PNG 파일 다운로드를 시작했습니다: ${filename}`,
    }));
  }, [currentEntry.previewUrl, currentEntry.captureResult, updateTabEntry]);

  const openInNewTab = useCallback(() => {
    if (!currentEntry.previewUrl) return;
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url: currentEntry.previewUrl });
    } else {
      window.open(currentEntry.previewUrl, '_blank', 'noopener,noreferrer');
    }
  }, [currentEntry.previewUrl]);

  const clearCapture = useCallback(() => {
    const tabId = activeTabIdRef.current;
    if (tabId === undefined) return;
    const prevUrl = previewUrlsByTabRef.current.get(tabId);
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
      previewUrlsByTabRef.current.delete(tabId);
    }
    const prevId = captureIdsByTabRef.current.get(tabId);
    captureIdsByTabRef.current.delete(tabId);

    updateTabEntry(tabId, () => EMPTY_ENTRY);

    if (prevId) {
      void deleteCaptureBlob(prevId).catch(() => {});
    }
  }, [updateTabEntry]);

  const clearError = useCallback(() => {
    const tabId = activeTabIdRef.current;
    if (tabId === undefined) return;
    updateTabEntry(tabId, (prev) => ({ ...prev, error: null }));
  }, [updateTabEntry]);

  const clearNotice = useCallback(() => {
    const tabId = activeTabIdRef.current;
    if (tabId === undefined) return;
    updateTabEntry(tabId, (prev) => ({ ...prev, statusNotice: null }));
  }, [updateTabEntry]);

  return {
    captureResult: currentEntry.captureResult,
    previewUrl: currentEntry.previewUrl,
    isCapturing: currentEntry.isCapturing,
    capturingMode: currentEntry.capturingMode,
    progress: currentEntry.progress,
    hideFixedElements,
    setHideFixedElements,
    error: currentEntry.error,
    statusNotice: currentEntry.statusNotice,
    clearError,
    clearNotice,
    captureFullPage,
    captureViewport,
    cancelCapture,
    downloadPng,
    openInNewTab,
    clearCapture,
  };
}
