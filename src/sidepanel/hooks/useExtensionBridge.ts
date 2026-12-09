import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildDetachedPortName,
  buildSidePanelPortName,
  sendToBackground,
  type BackgroundPushEvent,
} from '@shared/messaging';
import type { FeatureTab, TabContext } from '@shared/types/tab';

export type PushEventListener = (event: BackgroundPushEvent) => void;

export interface BridgeLogEntry {
  id: number;
  timestamp: number;
  direction: 'push' | 'rpc';
  summary: string;
}

export interface DevLensLaunchContext {
  isDetached: boolean;
  pinnedTabId?: number;
  sourceWindowId?: number;
  initialFeatureTab?: FeatureTab;
}

const VALID_FEATURE_TABS = new Set<FeatureTab>([
  'network',
  'storage',
  'performance',
  'screenshot',
  'recorder',
]);

const MAX_LOG_ENTRIES = 20;
const PORT_KEEPALIVE_INTERVAL_MS = 25000;
export const REDOCK_FEATURE_KEY_PREFIX = 'devlens:redock_feature:';

function parseLaunchContext(): DevLensLaunchContext {
  try {
    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const rawTabId = params.get('tabId');
    const rawSourceWin = params.get('sourceWindowId');
    const rawFeature = params.get('tab') as FeatureTab | null;

    const parsedTabId =
      rawTabId !== null && /^\d+$/.test(rawTabId) ? Number(rawTabId) : undefined;
    const parsedSourceWin =
      rawSourceWin !== null && /^\d+$/.test(rawSourceWin)
        ? Number(rawSourceWin)
        : undefined;
    const initialFeatureTab =
      rawFeature && VALID_FEATURE_TABS.has(rawFeature) ? rawFeature : undefined;

    if (mode === 'detached' && parsedTabId !== undefined) {
      return {
        isDetached: true,
        pinnedTabId: parsedTabId,
        sourceWindowId: parsedSourceWin,
        initialFeatureTab,
      };
    }

    return {
      isDetached: false,
      initialFeatureTab,
    };
  } catch {
    return { isDetached: false };
  }
}

async function resolveCurrentWindowId(): Promise<number | undefined> {
  try {
    if (typeof chrome !== 'undefined' && chrome.windows?.getCurrent) {
      const win = await chrome.windows.getCurrent();
      if (typeof win?.id === 'number' && win.id >= 0) {
        return win.id;
      }
    }
  } catch {
    // Fallback to untagged port if windows API is unavailable
  }
  return undefined;
}

export function useExtensionBridge() {
  const launch = useMemo(() => parseLaunchContext(), []);

  const [connected, setConnected] = useState(false);
  const [activeTab, setActiveTab] = useState<TabContext | null>(null);
  const [currentWindowId, setCurrentWindowId] = useState<number | undefined>(
    undefined,
  );
  const [pinnedTabClosed, setPinnedTabClosed] = useState(false);
  const [logs, setLogs] = useState<BridgeLogEntry[]>([]);

  const listenersRef = useRef<Set<PushEventListener>>(new Set());
  const windowIdRef = useRef<number | undefined>(undefined);
  const logSeqRef = useRef(0);

  const appendLog = useCallback(
    (direction: 'push' | 'rpc', summary: string) => {
      logSeqRef.current += 1;
      const entry: BridgeLogEntry = {
        id: logSeqRef.current,
        timestamp: Date.now(),
        direction,
        summary,
      };
      setLogs((prev) => [entry, ...prev].slice(0, MAX_LOG_ENTRIES));
    },
    [],
  );

  const subscribe = useCallback((listener: PushEventListener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.connect) {
      appendLog('rpc', 'Running outside Chrome Extension runtime (preview mode)');
      return;
    }

    let port: chrome.runtime.Port | null = null;
    let reconnectTimer: number | null = null;
    let keepaliveTimer: number | null = null;
    let disposed = false;

    const clearKeepalive = () => {
      if (keepaliveTimer !== null) {
        window.clearInterval(keepaliveTimer);
        keepaliveTimer = null;
      }
    };

    const connect = () => {
      if (disposed) return;

      const portName =
        launch.isDetached && launch.pinnedTabId !== undefined
          ? buildDetachedPortName(launch.pinnedTabId)
          : buildSidePanelPortName(windowIdRef.current);

      port = chrome.runtime.connect({ name: portName });
      setConnected(true);

      // Keep MV3 Service Worker port active while DevLens remains open
      clearKeepalive();
      keepaliveTimer = window.setInterval(() => {
        try {
          port?.postMessage({ type: 'PORT:PING', timestamp: Date.now() });
        } catch {
          clearKeepalive();
        }
      }, PORT_KEEPALIVE_INTERVAL_MS);

      port.onMessage.addListener((rawEvent: BackgroundPushEvent) => {
        if (!rawEvent || rawEvent.channel !== 'background->sidepanel') return;

        if (rawEvent.type === 'PORT:CONNECTED') {
          const nextTab = rawEvent.payload.activeTab;
          if (launch.isDetached && launch.pinnedTabId !== undefined) {
            if (!nextTab) {
              setPinnedTabClosed(true);
              setActiveTab(null);
            } else if (nextTab.tabId === launch.pinnedTabId) {
              setPinnedTabClosed(false);
              setActiveTab(nextTab);
            }
          } else {
            if (
              nextTab &&
              windowIdRef.current !== undefined &&
              nextTab.windowId !== windowIdRef.current
            ) {
              return;
            }
            setActiveTab(nextTab);
          }
          appendLog('push', 'PORT:CONNECTED -> Background Port ready');
        } else if (rawEvent.type === 'TAB:ACTIVE_CHANGED') {
          const nextTab = rawEvent.payload.tab;
          if (launch.isDetached && launch.pinnedTabId !== undefined) {
            if (!nextTab) {
              setPinnedTabClosed(true);
              setActiveTab(null);
            } else if (nextTab.tabId === launch.pinnedTabId) {
              setPinnedTabClosed(false);
              setActiveTab(nextTab);
            } else {
              return;
            }
          } else {
            if (
              nextTab &&
              windowIdRef.current !== undefined &&
              nextTab.windowId !== windowIdRef.current
            ) {
              return;
            }
            setActiveTab(nextTab);
          }
          const urlLabel = nextTab?.url || '(closed/no url)';
          appendLog('push', `TAB:ACTIVE_CHANGED -> ${urlLabel}`);
        } else if (rawEvent.type === 'CONTENT:LIFECYCLE') {
          appendLog(
            'push',
            `CONTENT:LIFECYCLE (${rawEvent.payload.status}) on tab #${rawEvent.payload.tabId}`,
          );
        } else if (rawEvent.type === 'STORAGE:SYNCED') {
          appendLog(
            'push',
            `STORAGE:SYNCED [${rawEvent.payload.area}/${rawEvent.payload.action}] -> ${rawEvent.payload.detail}`,
          );
        }

        for (const listener of listenersRef.current) {
          listener(rawEvent);
        }
      });

      port.onDisconnect.addListener(() => {
        clearKeepalive();
        setConnected(false);
        port = null;
        if (!disposed) {
          appendLog('push', 'Port disconnected; reconnecting...');
          reconnectTimer = window.setTimeout(connect, 400);
        }
      });
    };

    if (launch.isDetached && launch.pinnedTabId !== undefined) {
      connect();
    } else {
      void resolveCurrentWindowId().then((winId) => {
        if (disposed) return;
        windowIdRef.current = winId;
        setCurrentWindowId(winId);
        connect();
      });
    }

    return () => {
      disposed = true;
      clearKeepalive();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      port?.disconnect();
    };
  }, [appendLog, launch.isDetached, launch.pinnedTabId]);

  const pingBackground = useCallback(async () => {
    const start = performance.now();
    const res = await sendToBackground('SYSTEM:PING', { source: 'sidepanel' });
    const ms = Math.round(performance.now() - start);
    if (res.ok) {
      appendLog('rpc', `SYSTEM:PING -> pong from background (${ms}ms)`);
    } else {
      appendLog('rpc', `SYSTEM:PING failed: ${res.error.message}`);
    }
    return res;
  }, [appendLog]);

  const pingContent = useCallback(async () => {
    const start = performance.now();
    const res = await sendToBackground('SYSTEM:PING_CONTENT', {
      tabId: launch.pinnedTabId ?? activeTab?.tabId,
      windowId: windowIdRef.current,
    });
    const ms = Math.round(performance.now() - start);
    if (res.ok) {
      appendLog(
        'rpc',
        `SYSTEM:PING_CONTENT -> tab #${res.data.tabId} (${res.data.readyState}, ${ms}ms)`,
      );
    } else {
      appendLog(
        'rpc',
        `SYSTEM:PING_CONTENT failed [${res.error.code}]: ${res.error.message}`,
      );
    }
    return res;
  }, [launch.pinnedTabId, activeTab?.tabId, appendLog]);

  const refreshActiveTab = useCallback(async () => {
    const res = await sendToBackground(
      'SYSTEM:GET_ACTIVE_TAB',
      launch.isDetached && launch.pinnedTabId !== undefined
        ? { tabId: launch.pinnedTabId }
        : { windowId: windowIdRef.current },
    );
    if (res.ok) {
      setActiveTab(res.data.tab);
      if (launch.isDetached) {
        setPinnedTabClosed(!res.data.tab);
      }
      appendLog('rpc', 'SYSTEM:GET_ACTIVE_TAB refreshed');
    }
    return res;
  }, [appendLog, launch.isDetached, launch.pinnedTabId]);

  return {
    connected,
    activeTab,
    isDetached: launch.isDetached,
    pinnedTabId: launch.pinnedTabId,
    sourceWindowId: launch.sourceWindowId,
    initialFeatureTab: launch.initialFeatureTab,
    currentWindowId,
    pinnedTabClosed,
    logs,
    subscribe,
    pingBackground,
    pingContent,
    refreshActiveTab,
  };
}
