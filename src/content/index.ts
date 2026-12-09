import {
  emitContentEvent,
  fail,
  isContentRequest,
} from '@shared/messaging';
import { purgeOrphanedRecordingBadges } from './actionRecorder';
import { initPerformanceMonitor } from './performanceMonitor';
import { handleContentRequest } from './router';

declare global {
  interface Window {
    __DEVLENS_CONTENT_INITIALIZED__?: boolean;
  }
}

function bootstrapContentScript(): void {
  // Prevent duplicate listeners when injected dynamically via chrome.scripting.executeScript
  if (window.__DEVLENS_CONTENT_INITIALIZED__) {
    return;
  }
  window.__DEVLENS_CONTENT_INITIALIZED__ = true;

  // Sweep any leftover 'DevLens REC' badge from a previous extension reload
  purgeOrphanedRecordingBadges();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isContentRequest(message)) {
      return false;
    }

    void handleContentRequest(message)
      .then((res) => sendResponse(res))
      .catch((err: unknown) => {
        const errorMessage = err instanceof Error ? err.message : String(err);
        sendResponse(fail('INTERNAL_ERROR', errorMessage));
      });

    // Keep message channel open for async sendResponse
    return true;
  });

  // Forward browser Web Storage change events to Background -> Side Panel
  window.addEventListener('storage', (event) => {
    const area =
      event.storageArea === window.sessionStorage
        ? 'sessionStorage'
        : 'localStorage';
    void emitContentEvent({
      kind: 'event',
      channel: 'content->background',
      type: 'STORAGE:WEB_CHANGED',
      payload: {
        area,
        key: event.key,
        origin: window.location.origin,
        timestamp: Date.now(),
      },
    });
  });

  // Passively observe FCP / LCP paint updates and stream to Background -> Side Panel
  initPerformanceMonitor();

  // Notify Background Service Worker that this page's content bridge is ready
  void emitContentEvent({
    kind: 'event',
    channel: 'content->background',
    type: 'CONTENT:READY',
    payload: {
      url: window.location.href,
      title: document.title,
      timestamp: Date.now(),
    },
  });
}

bootstrapContentScript();
