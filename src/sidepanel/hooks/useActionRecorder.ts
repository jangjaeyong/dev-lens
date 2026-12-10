import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sendToBackground } from '@shared/messaging';
import type {
  ExportFramework,
  RecordedAction,
  RecordedVideoAsset,
  RecorderFilterType,
  RecorderAssertion,
  RecorderOptions,
  RecorderStateSnapshot,
  RecorderStatus,
  ReplaySpeed,
  ReplayStateSnapshot,
  VideoContainerFormat,
} from '@shared/types/recorder';
import type { TabContext } from '@shared/types/tab';
import { formatTransferBytes } from '@shared/utils/performanceUtils';
import {
  buildRecorderFilename,
  exportActionsAsJson,
  generateExportCode,
  matchesRecorderFilter,
} from '@shared/utils/recorderExporter';
import {
  isMp4RecordingSupported,
  startTabVideoCapture,
  type TabVideoSessionHandle,
} from '../utils/tabVideoRecorder';
import type { PushEventListener } from './useExtensionBridge';

interface UseActionRecorderOptions {
  activeTab: TabContext | null;
  connected: boolean;
  subscribe: (listener: PushEventListener) => () => void;
}

const DEFAULT_OPTIONS: RecorderOptions = {
  maskPasswords: true,
  recordScroll: true,
};

function triggerTextDownload(
  content: string,
  filename: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function useActionRecorder({
  activeTab,
  connected,
  subscribe,
}: UseActionRecorderOptions) {
  const [status, setStatus] = useState<RecorderStatus>('idle');
  const [recordedTabId, setRecordedTabId] = useState<number | null>(null);
  const [recordedTabUrl, setRecordedTabUrl] = useState<string | undefined>(
    undefined,
  );
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [accumulatedPausedMs, setAccumulatedPausedMs] = useState(0);
  const [options, setOptions] = useState<RecorderOptions>(DEFAULT_OPTIONS);
  const [actions, setActions] = useState<RecordedAction[]>([]);

  // Video recording state (per-tab isolated inside this Side Panel window)
  const mp4Supported = useMemo(() => isMp4RecordingSupported(), []);
  const [recordVideo, setRecordVideo] = useState(true);
  const [preferredVideoFormat, setPreferredVideoFormat] =
    useState<VideoContainerFormat>(() => (mp4Supported ? 'mp4' : 'webm'));
  const [videosByTab, setVideosByTab] = useState<
    Record<number, RecordedVideoAsset>
  >({});
  const [activeVideoTabs, setActiveVideoTabs] = useState<
    Record<number, 'recording' | 'paused'>
  >({});

  // In-browser replay state (scoped per active tab)
  const [replayState, setReplayState] = useState<ReplayStateSnapshot | null>(
    null,
  );
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(1);

  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<RecorderFilterType>('all');
  const [exportFramework, setExportFramework] =
    useState<ExportFramework>('playwright');
  const [copiedTarget, setCopiedTarget] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const activeTabId = activeTab?.tabId;
  const activeTabIdRef = useRef<number | undefined>(activeTabId);
  const copyResetTimerRef = useRef<number | null>(null);
  const videoSessionsRef = useRef<Map<number, TabVideoSessionHandle>>(
    new Map(),
  );
  const videoUrlsRef = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);

  const saveVideoAssetForTab = useCallback(
    (tabId: number, asset: RecordedVideoAsset) => {
      const prevUrl = videoUrlsRef.current.get(tabId);
      if (prevUrl && prevUrl !== asset.objectUrl) {
        URL.revokeObjectURL(prevUrl);
      }
      videoUrlsRef.current.set(tabId, asset.objectUrl);
      setVideosByTab((prev) => ({
        ...prev,
        [tabId]: asset,
      }));
    },
    [],
  );

  const markVideoTabStatus = useCallback(
    (tabId: number, state: 'recording' | 'paused' | null) => {
      setActiveVideoTabs((prev) => {
        if (state === null) {
          if (!(tabId in prev)) return prev;
          const next = { ...prev };
          delete next[tabId];
          return next;
        }
        return { ...prev, [tabId]: state };
      });
    },
    [],
  );

  const finalizeVideoSessionIfAny = useCallback(
    async (tabId: number): Promise<RecordedVideoAsset | null> => {
      const handle = videoSessionsRef.current.get(tabId);
      if (!handle) return null;
      videoSessionsRef.current.delete(tabId);
      markVideoTabStatus(tabId, null);
      const asset = await handle.stop();
      if (asset) {
        saveVideoAssetForTab(tabId, asset);
      }
      return asset;
    },
    [markVideoTabStatus, saveVideoAssetForTab],
  );

  const applySnapshot = useCallback((snapshot: RecorderStateSnapshot) => {
    if (
      activeTabIdRef.current !== undefined &&
      snapshot.tabId !== activeTabIdRef.current
    ) {
      return;
    }
    setStatus(snapshot.status);
    setRecordedTabId(snapshot.tabId);
    setRecordedTabUrl(snapshot.tabUrl);
    setStartedAt(snapshot.startedAt);
    setPausedAt(snapshot.pausedAt);
    setAccumulatedPausedMs(snapshot.accumulatedPausedMs);
    setOptions(snapshot.options);
    setActions(snapshot.actions);
    if (snapshot.notice) {
      setStatusNotice(snapshot.notice);
    }
  }, []);

  // Load this specific tab's independent Recorder & Replay state whenever connection or active tab changes
  useEffect(() => {
    setError(null);
    setStatusNotice(null);

    if (!connected || activeTabId === undefined) {
      setStatus('idle');
      setRecordedTabId(null);
      setRecordedTabUrl(undefined);
      setStartedAt(null);
      setPausedAt(null);
      setAccumulatedPausedMs(0);
      setActions([]);
      setReplayState(null);
      return;
    }

    let cancelled = false;
    void Promise.all([
      sendToBackground('RECORDER:GET_STATE', { tabId: activeTabId }),
      sendToBackground('RECORDER:REPLAY_GET_STATE', { tabId: activeTabId }),
    ]).then(([recRes, replayRes]) => {
      if (cancelled) return;
      if (recRes.ok) {
        applySnapshot(recRes.data);
      } else {
        setStatus('idle');
        setActions([]);
      }
      if (replayRes.ok) {
        setReplayState(replayRes.data);
      } else {
        setReplayState(null);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [connected, activeTabId, applySnapshot]);

  // Subscribe strictly to events matching the currently active tab in this window
  useEffect(() => {
    return subscribe((event) => {
      if (event.type === 'RECORDER:ACTION') {
        if (event.payload.tabId !== activeTabIdRef.current) return;
        const incoming = event.payload.action;
        setActions((prev) => {
          if (prev.some((item) => item.id === incoming.id)) {
            return prev;
          }
          const next = [...prev, incoming];
          return next.length > 1000 ? next.slice(next.length - 1000) : next;
        });
        return;
      }

      if (event.type === 'RECORDER:STATE_CHANGED') {
        const snap = event.payload;
        // If background auto-paused or auto-stopped (e.g. navigated to chrome://), sync video recorder too
        const videoSession = videoSessionsRef.current.get(snap.tabId);
        if (videoSession) {
          if (snap.status === 'paused') {
            videoSession.pause();
            markVideoTabStatus(snap.tabId, 'paused');
          } else if (snap.status === 'idle') {
            void finalizeVideoSessionIfAny(snap.tabId);
          }
        }

        if (snap.tabId !== activeTabIdRef.current) return;
        applySnapshot(snap);
        return;
      }

      if (event.type === 'RECORDER:REPLAY_STATE') {
        if (event.payload.tabId !== activeTabIdRef.current) return;
        setReplayState(event.payload);
      }
    });
  }, [subscribe, applySnapshot, markVideoTabStatus, finalizeVideoSessionIfAny]);

  // Live elapsed timer tick while actively recording
  useEffect(() => {
    if (status !== 'recording') return;
    setNowTick(Date.now());
    const id = window.setInterval(() => {
      setNowTick(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [status]);

  // Cleanup all video sessions & Object URLs on unmount
  useEffect(() => {
    const sessions = videoSessionsRef.current;
    const urls = videoUrlsRef.current;
    return () => {
      if (copyResetTimerRef.current !== null) {
        window.clearTimeout(copyResetTimerRef.current);
      }
      for (const session of sessions.values()) {
        session.abort();
      }
      sessions.clear();
      for (const url of urls.values()) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  const elapsedMs = useMemo(() => {
    if (status === 'recording' && startedAt !== null) {
      return Math.max(0, nowTick - startedAt - accumulatedPausedMs);
    }
    if (status === 'paused' && startedAt !== null && pausedAt !== null) {
      return Math.max(0, pausedAt - startedAt - accumulatedPausedMs);
    }
    if (actions.length > 0) {
      return actions[actions.length - 1].elapsedMs;
    }
    return 0;
  }, [status, startedAt, pausedAt, accumulatedPausedMs, nowTick, actions]);

  const isReplaying = replayState?.status === 'running';
  const currentVideo =
    activeTabId !== undefined ? (videosByTab[activeTabId] ?? null) : null;
  const currentVideoRecordingState =
    activeTabId !== undefined ? (activeVideoTabs[activeTabId] ?? null) : null;

  const startRecording = useCallback(async () => {
    if (!connected || activeTabId === undefined || !activeTab?.isInspectable) {
      setError('녹화 가능한 활성 웹페이지 탭이 없습니다.');
      return;
    }
    if (isReplaying) return;

    setIsBusy(true);
    setError(null);
    setStatusNotice(null);
    setReplayState(null);

    let videoNotice: string | null = null;
    let startedVideoHandle: TabVideoSessionHandle | null = null;

    try {
      // Acquire screen video stream first while the click user gesture is fresh
      if (recordVideo) {
        // Finalize any lingering video session on this tab first
        await finalizeVideoSessionIfAny(activeTabId);

        const videoRes = await startTabVideoCapture({
          tabId: activeTabId,
          url: activeTab.url,
          title: activeTab.title,
          preferredFormat: preferredVideoFormat,
          onEndedExternally: (asset) => {
            videoSessionsRef.current.delete(activeTabId);
            markVideoTabStatus(activeTabId, null);
            if (asset) {
              saveVideoAssetForTab(activeTabId, asset);
            }
            // Also stop DOM action recording & clear the 'DevLens REC' badge when user clicks Chrome's "Stop sharing" bar
            void sendToBackground('RECORDER:STOP', { tabId: activeTabId }).then(
              (stopRes) => {
                if (activeTabIdRef.current !== activeTabId) return;
                if (stopRes.ok) {
                  applySnapshot(stopRes.data);
                }
                if (asset) {
                  setStatusNotice(
                    `화면 공유가 종료되어 녹화가 완료되었습니다. 영상(.${asset.fileExtension}, ${formatTransferBytes(asset.byteSize)})이 저장되었습니다.`,
                  );
                }
              },
            );
          },
        });

        if (videoRes.ok) {
          startedVideoHandle = videoRes.session;
          videoSessionsRef.current.set(activeTabId, videoRes.session);
          markVideoTabStatus(activeTabId, 'recording');
        } else if (videoRes.cancelled) {
          videoNotice =
            '화면 공유가 취소되어 DOM 액션만 녹화합니다. (영상 탭에서 다시 녹화 가능)';
        } else {
          videoNotice = `${videoRes.error} (DOM 액션 녹화는 계속 진행됩니다.)`;
        }
      }

      const res = await sendToBackground('RECORDER:START', {
        tabId: activeTabId,
        options,
      });

      if (res.ok) {
        applySnapshot(res.data);
        if (videoNotice) {
          setStatusNotice(videoNotice);
        } else if (startedVideoHandle) {
          const ext = `.${startedVideoHandle.format}`;
          setStatusNotice(
            startedVideoHandle.source === 'tabCapture'
              ? `액션 + 탭 화면 영상(${ext}) 녹화가 시작되었습니다.`
              : `액션 + 화면 영상(${ext}) 녹화가 시작되었습니다.`,
          );
        }
      } else {
        if (startedVideoHandle) {
          startedVideoHandle.abort();
          videoSessionsRef.current.delete(activeTabId);
          markVideoTabStatus(activeTabId, null);
        }
        setError(res.error.message);
      }
    } finally {
      setIsBusy(false);
    }
  }, [
    activeTabId,
    activeTab?.isInspectable,
    activeTab?.url,
    activeTab?.title,
    connected,
    isReplaying,
    recordVideo,
    preferredVideoFormat,
    options,
    applySnapshot,
    finalizeVideoSessionIfAny,
    markVideoTabStatus,
    saveVideoAssetForTab,
  ]);

  const pauseRecording = useCallback(async () => {
    if (!connected || activeTabId === undefined || status !== 'recording') return;
    setIsBusy(true);
    setError(null);
    try {
      const videoSession = videoSessionsRef.current.get(activeTabId);
      if (videoSession) {
        videoSession.pause();
        markVideoTabStatus(activeTabId, 'paused');
      }
      const res = await sendToBackground('RECORDER:PAUSE', {
        tabId: activeTabId,
      });
      if (res.ok) {
        applySnapshot(res.data);
      } else {
        setError(res.error.message);
      }
    } finally {
      setIsBusy(false);
    }
  }, [connected, activeTabId, status, applySnapshot, markVideoTabStatus]);

  const resumeRecording = useCallback(async () => {
    if (!connected || activeTabId === undefined || status !== 'paused') return;
    setIsBusy(true);
    setError(null);
    try {
      const videoSession = videoSessionsRef.current.get(activeTabId);
      if (videoSession) {
        videoSession.resume();
        markVideoTabStatus(activeTabId, 'recording');
      }
      const res = await sendToBackground('RECORDER:RESUME', {
        tabId: activeTabId,
        options,
      });
      if (res.ok) {
        applySnapshot(res.data);
      } else {
        setError(res.error.message);
      }
    } finally {
      setIsBusy(false);
    }
  }, [
    connected,
    activeTabId,
    status,
    options,
    applySnapshot,
    markVideoTabStatus,
  ]);

  const stopRecording = useCallback(async () => {
    if (!connected || activeTabId === undefined || status === 'idle') return;
    setIsBusy(true);
    setError(null);
    try {
      const hadVideoSession = videoSessionsRef.current.has(activeTabId);
      const [res, savedVideo] = await Promise.all([
        sendToBackground('RECORDER:STOP', { tabId: activeTabId }),
        finalizeVideoSessionIfAny(activeTabId),
      ]);

      if (res.ok) {
        applySnapshot(res.data);
        if (savedVideo) {
          setStatusNotice(
            `녹화 완료! 액션 ${res.data.actions.length}개 + 영상(.${savedVideo.fileExtension}, ${formatTransferBytes(savedVideo.byteSize)})이 준비되었습니다.`,
          );
        } else if (hadVideoSession) {
          setError(
            '화면 영상 인코딩 저장에 실패했습니다. 영상 탭에서 WebM 포맷으로 전환하거나 다시 녹화해 주세요.',
          );
        }
      } else {
        setError(res.error.message);
      }
    } finally {
      setIsBusy(false);
    }
  }, [
    connected,
    activeTabId,
    status,
    applySnapshot,
    finalizeVideoSessionIfAny,
  ]);

  const startReplay = useCallback(async () => {
    if (
      !connected ||
      activeTabId === undefined ||
      !activeTab?.isInspectable ||
      status !== 'idle' ||
      actions.length === 0
    ) {
      return;
    }
    setIsBusy(true);
    setError(null);
    setStatusNotice(null);
    try {
      const res = await sendToBackground('RECORDER:REPLAY_START', {
        tabId: activeTabId,
        speed: replaySpeed,
      });
      if (res.ok) {
        setReplayState(res.data);
      } else {
        setError(res.error.message);
      }
    } finally {
      setIsBusy(false);
    }
  }, [
    connected,
    activeTabId,
    activeTab?.isInspectable,
    status,
    actions.length,
    replaySpeed,
  ]);

  const stopReplay = useCallback(async () => {
    if (!connected || activeTabId === undefined) return;
    const res = await sendToBackground('RECORDER:REPLAY_STOP', {
      tabId: activeTabId,
    });
    if (res.ok) {
      setReplayState(res.data);
    }
  }, [connected, activeTabId]);

  const updateRecorderOptions = useCallback(
    async (partial: Partial<RecorderOptions>) => {
      setOptions((prev) => ({ ...prev, ...partial }));
      if (!connected || activeTabId === undefined) return;
      const res = await sendToBackground('RECORDER:UPDATE_OPTIONS', {
        tabId: activeTabId,
        options: partial,
      });
      if (res.ok) {
        applySnapshot(res.data);
      }
    },
    [connected, activeTabId, applySnapshot],
  );

  const setMaskPasswords = useCallback(
    (maskPasswords: boolean) => {
      void updateRecorderOptions({ maskPasswords });
    },
    [updateRecorderOptions],
  );

  const setRecordScroll = useCallback(
    (recordScroll: boolean) => {
      void updateRecorderOptions({ recordScroll });
    },
    [updateRecorderOptions],
  );

  const clearActions = useCallback(async () => {
    setReplayState(null);
    if (!connected || activeTabId === undefined) {
      setActions([]);
      return;
    }
    setError(null);
    const res = await sendToBackground('RECORDER:CLEAR', {
      tabId: activeTabId,
    });
    if (res.ok) {
      applySnapshot(res.data);
    } else {
      setError(res.error.message);
    }
  }, [connected, activeTabId, applySnapshot]);

  const insertAssertion = async (afterActionId: string, assertion: RecorderAssertion) => {
    if (!connected || activeTabId === undefined) return '대상 탭에 연결할 수 없습니다.';
    const res = await sendToBackground('RECORDER:INSERT_ASSERTION', { tabId: activeTabId, afterActionId, assertion });
    if (!res.ok) return res.error.message;
    applySnapshot(res.data);
    return null;
  };

  const deleteAction = useCallback(
    async (actionId: string) => {
      if (!connected || activeTabId === undefined) {
        setActions((prev) => prev.filter((item) => item.id !== actionId));
        return;
      }
      const res = await sendToBackground('RECORDER:DELETE_ACTION', {
        tabId: activeTabId,
        actionId,
      });
      if (res.ok) {
        applySnapshot(res.data);
      }
    },
    [connected, activeTabId, applySnapshot],
  );

  const downloadVideo = useCallback(() => {
    if (!currentVideo) return;
    const filename = buildRecorderFilename(
      actions,
      currentVideo.fileExtension,
      currentVideo.createdAt,
      currentVideo.url,
    );
    const anchor = document.createElement('a');
    anchor.href = currentVideo.objectUrl;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setStatusNotice(`영상 파일 다운로드를 시작했습니다: ${filename}`);
  }, [currentVideo, actions]);

  const openVideoInNewTab = useCallback(() => {
    if (!currentVideo) return;
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      void chrome.tabs.create({ url: currentVideo.objectUrl });
    } else {
      window.open(currentVideo.objectUrl, '_blank', 'noopener,noreferrer');
    }
  }, [currentVideo]);

  const clearVideo = useCallback(() => {
    if (activeTabId === undefined) return;
    const prevUrl = videoUrlsRef.current.get(activeTabId);
    if (prevUrl) {
      URL.revokeObjectURL(prevUrl);
      videoUrlsRef.current.delete(activeTabId);
    }
    setVideosByTab((prev) => {
      if (!(activeTabId in prev)) return prev;
      const next = { ...prev };
      delete next[activeTabId];
      return next;
    });
    setStatusNotice('녹화된 영상 미리보기를 삭제했습니다.');
  }, [activeTabId]);

  const typeCounts = useMemo(() => {
    const counts: Record<RecorderFilterType, number> = {
      all: actions.length,
      click: 0,
      input: 0,
      navigation: 0,
      scroll: 0,
      assertion: 0,
    };
    for (const action of actions) {
      if (action.type === 'click') counts.click += 1;
      else if (action.type === 'input' || action.type === 'change') {
        counts.input += 1;
      } else if (action.type === 'navigation') counts.navigation += 1;
      else if (action.type === 'scroll') counts.scroll += 1;
      else if (action.type === 'assertion') counts.assertion += 1;
    }
    return counts;
  }, [actions]);

  const filteredActions = useMemo(
    () =>
      actions.filter((action) =>
        matchesRecorderFilter(
          action,
          searchQuery,
          typeFilter,
          options.maskPasswords,
        ),
      ),
    [actions, searchQuery, typeFilter, options.maskPasswords],
  );

  const generatedJson = useMemo(
    () =>
      exportActionsAsJson(actions, {
        maskPasswords: options.maskPasswords,
      }),
    [actions, options.maskPasswords],
  );

  const generatedCode = useMemo(
    () =>
      generateExportCode(actions, exportFramework, {
        maskPasswords: options.maskPasswords,
      }),
    [actions, exportFramework, options.maskPasswords],
  );

  const markCopied = useCallback((targetKey: string, noticeMsg: string) => {
    setCopiedTarget(targetKey);
    setStatusNotice(noticeMsg);
    if (copyResetTimerRef.current !== null) {
      window.clearTimeout(copyResetTimerRef.current);
    }
    copyResetTimerRef.current = window.setTimeout(() => {
      setCopiedTarget(null);
      copyResetTimerRef.current = null;
    }, 1800);
  }, []);

  const copyGeneratedCode = useCallback(
    async (mode: ExportFramework | 'json' = exportFramework) => {
      if (actions.length === 0) return;
      const content =
        mode === 'json'
          ? generatedJson
          : generateExportCode(actions, mode, {
              maskPasswords: options.maskPasswords,
            });
      const copied = await copyTextToClipboard(content);
      if (copied) {
        const label =
          mode === 'json'
            ? 'JSON 액션 시퀀스'
            : mode === 'playwright'
              ? 'Playwright 테스트 코드'
              : 'Puppeteer 테스트 코드';
        markCopied(mode, `${label}를 클립보드에 복사했습니다.`);
      } else {
        setError('클립보드 복사에 실패했습니다. 브라우저 권한을 확인하세요.');
      }
    },
    [actions, exportFramework, generatedJson, options.maskPasswords, markCopied],
  );

  const downloadJson = useCallback(() => {
    if (actions.length === 0) return;
    const filename = buildRecorderFilename(actions, 'json');
    triggerTextDownload(
      generatedJson,
      filename,
      'application/json;charset=utf-8',
    );
    setStatusNotice(`JSON 파일을 다운로드했습니다: ${filename}`);
  }, [actions, generatedJson]);

  const downloadSpecFile = useCallback(
    (framework: ExportFramework = exportFramework) => {
      if (actions.length === 0) return;
      const code = generateExportCode(actions, framework, {
        maskPasswords: options.maskPasswords,
      });
      const filename = buildRecorderFilename(actions, framework);
      triggerTextDownload(code, filename, 'text/javascript;charset=utf-8');
      const label = framework === 'playwright' ? 'Playwright' : 'Puppeteer';
      setStatusNotice(`${label} 테스트 파일을 다운로드했습니다: ${filename}`);
    },
    [actions, exportFramework, options.maskPasswords],
  );

  const hasPasswordActions = useMemo(
    () =>
      actions.some(
        (a) => (a.type === 'input' || a.type === 'change') && a.isPassword,
      ),
    [actions],
  );

  return {
    status,
    recordedTabId,
    recordedTabUrl,
    elapsedMs,
    options,
    actions,
    filteredActions,
    typeCounts,
    searchQuery,
    setSearchQuery,
    typeFilter,
    setTypeFilter,
    exportFramework,
    setExportFramework,
    generatedJson,
    generatedCode,
    copiedTarget,
    hasPasswordActions,
    recordVideo,
    setRecordVideo,
    mp4Supported,
    preferredVideoFormat,
    setPreferredVideoFormat,
    currentVideo,
    currentVideoRecordingState,
    replayState,
    replaySpeed,
    setReplaySpeed,
    isReplaying,
    isBusy,
    error,
    statusNotice,
    clearError: () => setError(null),
    clearNotice: () => setStatusNotice(null),
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
    startReplay,
    stopReplay,
    setMaskPasswords,
    setRecordScroll,
    clearActions,
    deleteAction,
    insertAssertion,
    copyGeneratedCode,
    downloadJson,
    downloadSpecFile,
    downloadVideo,
    openVideoInNewTab,
    clearVideo,
  };
}
