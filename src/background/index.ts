import {
  fail,
  isBackgroundRequest,
  isContentPushEvent,
} from '@shared/messaging';
import { detachedWindowManager } from './detachedWindowManager';
import { networkCapture } from './networkCapture';
import { portHub } from './portHub';
import { recorderManager } from './recorderManager';
import { replayManager } from './replayManager';
import { handleBackgroundRequest, handleContentPushEvent } from './router';
import { screenshotManager } from './screenshotManager';
import { storageManager } from './storageManager';
import { getActiveTabContext, getTabContext, toTabContext } from './tabBridge';

networkCapture.init();
storageManager.init();
recorderManager.init();
replayManager.init();
detachedWindowManager.init();

async function configureSidePanelBehavior(): Promise<void> {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('[DevLens] Failed to set sidePanel behavior:', err);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void configureSidePanelBehavior();
});

// Ensure behavior is also configured when the service worker wakes up
void configureSidePanelBehavior();

// 1. Long-lived Port channels for both Docked Side Panels (by windowId) & Detached Popups (by tabId)
chrome.runtime.onConnect.addListener((port) => {
  portHub.register(port, async (connectedPort, binding) => {
    const activeTab =
      binding.kind === 'detached'
        ? await getTabContext(binding.tabId)
        : await getActiveTabContext(binding.windowId ?? undefined);

    portHub.sendToPort(connectedPort, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'PORT:CONNECTED',
      payload: {
        activeTab,
        timestamp: Date.now(),
      },
    });
  });
});

// Clean up ONLY tabs in the closed window that do not have a detached DevLens popup open
portHub.onWindowDisconnected(async (windowId) => {
  screenshotManager.cancelWindow(windowId);
  await Promise.allSettled([
    networkCapture.detachWindow(windowId),
    recorderManager.stopForWindow(windowId),
    replayManager.stopForWindow(windowId),
  ]);
});

// Clean up ONLY the specific tab when its detached DevLens popup closes (unless still watched by Side Panel)
portHub.onTabDisconnected(async (tabId) => {
  screenshotManager.cancelTabIfUnobserved(tabId);
  await Promise.allSettled([
    networkCapture.detachTabIfUnobserved(tabId),
    recorderManager.stopTabIfUnobserved(tabId),
    replayManager.stopTabIfUnobserved(tabId),
  ]);
});

// Safety fallback when every DevLens instance across all windows & popups is closed
portHub.onAllDisconnected(async () => {
  screenshotManager.cancel();
  await Promise.allSettled([
    networkCapture.detachAll(),
    recorderManager.stopOnDisconnect(),
    replayManager.stopAll(),
  ]);
});

// 2. Request/Response & Content Event Message Bus
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (isContentPushEvent(message)) {
    handleContentPushEvent(message, sender);
    sendResponse({ ok: true, data: null });
    return false;
  }

  if (isBackgroundRequest(message)) {
    void handleBackgroundRequest(message)
      .then((res) => sendResponse(res))
      .catch((err: unknown) => {
        const errorMessage = err instanceof Error ? err.message : String(err);
        sendResponse(fail('INTERNAL_ERROR', errorMessage));
      });
    // Keep message channel open for async sendResponse
    return true;
  }

  return false;
});

// 3. Per-Window Active Tab & Per-Tab Detached Popup Updates
async function sendActiveTabForWindow(windowId: number): Promise<void> {
  if (!portHub.hasConnectionsForWindow(windowId)) return;
  const tab = await getActiveTabContext(windowId);
  portHub.sendToWindow(windowId, {
    kind: 'event',
    channel: 'background->sidepanel',
    type: 'TAB:ACTIVE_CHANGED',
    payload: { tab },
  });
}

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  if (!portHub.hasConnectionsForWindow(windowId)) return;
  void getTabContext(tabId).then((tab) => {
    if (!tab || tab.windowId !== windowId) {
      void sendActiveTabForWindow(windowId);
      return;
    }
    portHub.sendToWindow(windowId, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'TAB:ACTIVE_CHANGED',
      payload: { tab },
    });
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const meaningfulChange = Boolean(
    changeInfo.url ||
      changeInfo.title ||
      changeInfo.status ||
      changeInfo.discarded !== undefined,
  );
  if (!meaningfulChange) return;

  const ctx = toTabContext(tab);

  // Notify any detached popup pinned to this tab even if this tab is not currently active
  if (portHub.hasConnectionsForTab(tabId)) {
    portHub.sendToDetachedTab(tabId, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'TAB:ACTIVE_CHANGED',
      payload: { tab: ctx },
    });
  }

  // Notify docked Side Panel for this tab's Chrome window when this tab is active
  if (
    tab.active &&
    tab.windowId !== undefined &&
    portHub.hasConnectionsForWindow(tab.windowId)
  ) {
    portHub.sendToWindow(tab.windowId, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'TAB:ACTIVE_CHANGED',
      payload: { tab: ctx },
    });
  }
});

// Update both windows cleanly when a user drags a tab between Chrome windows
chrome.tabs.onAttached.addListener((tabId, attachInfo) => {
  void sendActiveTabForWindow(attachInfo.newWindowId);
  if (portHub.hasConnectionsForTab(tabId)) {
    void getTabContext(tabId).then((tab) => {
      portHub.sendToDetachedTab(tabId, {
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'TAB:ACTIVE_CHANGED',
        payload: { tab },
      });
    });
  }
});

chrome.tabs.onDetached.addListener((_tabId, detachInfo) => {
  void sendActiveTabForWindow(detachInfo.oldWindowId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (portHub.hasConnectionsForTab(tabId)) {
    portHub.sendToDetachedTab(tabId, {
      kind: 'event',
      channel: 'background->sidepanel',
      type: 'TAB:ACTIVE_CHANGED',
      payload: { tab: null },
    });
  }
});
