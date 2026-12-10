import {
  fail,
  ok,
  type BackgroundRequestEnvelope,
  type BackgroundRequestMap,
  type ContentPushEvent,
  type MessageResponse,
} from '@shared/messaging';
import { aiManager } from './aiManager';
import { detachedWindowManager } from './detachedWindowManager';
import { networkCapture } from './networkCapture';
import { performanceManager } from './performanceManager';
import { portHub } from './portHub';
import { recorderManager } from './recorderManager';
import { replayManager } from './replayManager';
import { screenshotManager } from './screenshotManager';
import { storageManager } from './storageManager';
import { getActiveTabContext, getTabContext, sendToContent } from './tabBridge';

/**
 * Central request dispatcher for Side Panel / Content -> Background RPC messages.
 */
export async function handleBackgroundRequest(
  message: BackgroundRequestEnvelope,
): Promise<MessageResponse> {
  switch (message.type) {
    case 'SYSTEM:PING': {
      return ok({
        pong: true,
        source: 'background',
        timestamp: Date.now(),
      });
    }

    case 'SYSTEM:GET_ACTIVE_TAB': {
      const payload = message.payload as
        | BackgroundRequestMap['SYSTEM:GET_ACTIVE_TAB']['request']
        | undefined;
      const tab =
        typeof payload?.tabId === 'number'
          ? await getTabContext(payload.tabId)
          : await getActiveTabContext(payload?.windowId);
      return ok({ tab });
    }

    case 'SYSTEM:OPEN_DETACHED_WINDOW': {
      const payload = message.payload as
        | BackgroundRequestMap['SYSTEM:OPEN_DETACHED_WINDOW']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'SYSTEM:OPEN_DETACHED_WINDOW requires a valid tabId.',
        );
      }
      return detachedWindowManager.openForTab({
        tabId: payload.tabId,
        sourceWindowId: payload.sourceWindowId,
        featureTab: payload.featureTab,
      });
    }

    case 'SYSTEM:PING_CONTENT': {
      const payload = message.payload as
        | BackgroundRequestMap['SYSTEM:PING_CONTENT']['request']
        | undefined;
      let targetTabId = payload?.tabId;

      if (targetTabId === undefined) {
        const activeTab = await getActiveTabContext(payload?.windowId);
        if (!activeTab) {
          return fail('UNSUPPORTED_TAB', 'No active tab available.');
        }
        targetTabId = activeTab.tabId;
      }

      const contentRes = await sendToContent(targetTabId, 'CONTENT:PING');
      if (!contentRes.ok) {
        return contentRes;
      }

      return ok({
        tabId: targetTabId,
        ...contentRes.data,
      });
    }

    // Feature 1: Network Inspector (CDP Network capture)
    case 'NETWORK:START_CAPTURE': {
      const payload = message.payload as { tabId?: number } | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'NETWORK:START_CAPTURE requires a valid tabId.');
      }
      return networkCapture.startCapture(payload.tabId);
    }

    case 'NETWORK:STOP_CAPTURE': {
      const payload = message.payload as { tabId?: number } | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'NETWORK:STOP_CAPTURE requires a valid tabId.');
      }
      return networkCapture.stopCapture(payload.tabId);
    }

    case 'NETWORK:GET_STATE': {
      const payload = message.payload as { tabId?: number } | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'NETWORK:GET_STATE requires a valid tabId.');
      }
      return ok(networkCapture.getState(payload.tabId));
    }

    case 'NETWORK:CLEAR': {
      const payload = message.payload as { tabId?: number } | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'NETWORK:CLEAR requires a valid tabId.');
      }
      return ok(networkCapture.clearTab(payload.tabId));
    }

    case 'NETWORK:GET_RESPONSE_BODY': {
      const payload = message.payload as
        | { tabId?: number; requestId?: string; recordId?: string }
        | undefined;
      if (
        typeof payload?.tabId !== 'number' ||
        typeof payload?.requestId !== 'string'
      ) {
        return fail(
          'INVALID_MESSAGE',
          'NETWORK:GET_RESPONSE_BODY requires tabId and requestId.',
        );
      }
      return networkCapture.getResponseBody(
        payload.tabId,
        payload.requestId,
        payload.recordId,
      );
    }

    // Feature 2: Storage Inspector (Cookies, LocalStorage, SessionStorage)
    case 'STORAGE:GET_ALL': {
      const payload = message.payload as
        | BackgroundRequestMap['STORAGE:GET_ALL']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'STORAGE:GET_ALL requires a valid tabId.');
      }
      return storageManager.getAll(payload.tabId, payload.expectedOrigin);
    }

    case 'STORAGE:SET_WEB_ITEM': {
      const payload = message.payload as
        | BackgroundRequestMap['STORAGE:SET_WEB_ITEM']['request']
        | undefined;
      if (
        typeof payload?.tabId !== 'number' ||
        (payload.area !== 'localStorage' && payload.area !== 'sessionStorage') ||
        typeof payload.key !== 'string' ||
        typeof payload.value !== 'string'
      ) {
        return fail(
          'INVALID_MESSAGE',
          'STORAGE:SET_WEB_ITEM requires tabId, area, key, and value.',
        );
      }
      return storageManager.setWebStorageItem(
        payload.tabId,
        payload.expectedOrigin,
        payload.area,
        payload.key,
        payload.value,
        payload.previousKey,
      );
    }

    case 'STORAGE:REMOVE_WEB_ITEM': {
      const payload = message.payload as
        | BackgroundRequestMap['STORAGE:REMOVE_WEB_ITEM']['request']
        | undefined;
      if (
        typeof payload?.tabId !== 'number' ||
        (payload.area !== 'localStorage' && payload.area !== 'sessionStorage') ||
        typeof payload.key !== 'string'
      ) {
        return fail(
          'INVALID_MESSAGE',
          'STORAGE:REMOVE_WEB_ITEM requires tabId, area, and key.',
        );
      }
      return storageManager.removeWebStorageItem(
        payload.tabId,
        payload.expectedOrigin,
        payload.area,
        payload.key,
      );
    }

    case 'STORAGE:CLEAR_WEB_AREA': {
      const payload = message.payload as
        | BackgroundRequestMap['STORAGE:CLEAR_WEB_AREA']['request']
        | undefined;
      if (
        typeof payload?.tabId !== 'number' ||
        (payload.area !== 'localStorage' && payload.area !== 'sessionStorage')
      ) {
        return fail(
          'INVALID_MESSAGE',
          'STORAGE:CLEAR_WEB_AREA requires tabId and area.',
        );
      }
      return storageManager.clearWebStorageArea(payload.tabId, payload.expectedOrigin, payload.area);
    }

    case 'STORAGE:SET_COOKIE': {
      const payload = message.payload as
        | BackgroundRequestMap['STORAGE:SET_COOKIE']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number' || !payload.cookie) {
        return fail(
          'INVALID_MESSAGE',
          'STORAGE:SET_COOKIE requires tabId and cookie.',
        );
      }
      return storageManager.setCookie(
        payload.tabId,
        payload.expectedOrigin,
        payload.cookie,
        payload.original,
      );
    }

    case 'STORAGE:REMOVE_COOKIE': {
      const payload = message.payload as
        | BackgroundRequestMap['STORAGE:REMOVE_COOKIE']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number' || !payload.cookie) {
        return fail(
          'INVALID_MESSAGE',
          'STORAGE:REMOVE_COOKIE requires tabId and cookie.',
        );
      }
      return storageManager.removeCookie(payload.tabId, payload.expectedOrigin, payload.cookie);
    }

    case 'STORAGE:CLEAR_COOKIES': {
      const payload = message.payload as
        | BackgroundRequestMap['STORAGE:CLEAR_COOKIES']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'STORAGE:CLEAR_COOKIES requires a valid tabId.',
        );
      }
      return storageManager.clearCookies(payload.tabId, payload.expectedOrigin);
    }

    // Feature 3: Performance Inspector (Navigation Timing, Paint/LCP, Resource Timing)
    case 'PERFORMANCE:COLLECT': {
      const payload = message.payload as
        | BackgroundRequestMap['PERFORMANCE:COLLECT']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'PERFORMANCE:COLLECT requires a valid tabId.',
        );
      }
      return performanceManager.collect(payload.tabId);
    }

    case 'PERFORMANCE:REMEASURE': {
      const payload = message.payload as
        | BackgroundRequestMap['PERFORMANCE:REMEASURE']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'PERFORMANCE:REMEASURE requires a valid tabId.',
        );
      }
      return performanceManager.remeasure(
        payload.tabId,
        Boolean(payload.bypassCache),
      );
    }

    // Feature 4: Full-page Screenshot Capture
    case 'SCREENSHOT:CAPTURE_FULL_PAGE': {
      const payload = message.payload as
        | BackgroundRequestMap['SCREENSHOT:CAPTURE_FULL_PAGE']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'SCREENSHOT:CAPTURE_FULL_PAGE requires a valid tabId.',
        );
      }
      return screenshotManager.capture(payload);
    }

    case 'SCREENSHOT:CANCEL': {
      const payload = message.payload as
        | BackgroundRequestMap['SCREENSHOT:CANCEL']['request']
        | undefined;
      return ok(screenshotManager.cancel(payload?.tabId));
    }

    // Feature 5: Browser Action Recorder (strictly scoped per tabId)
    case 'RECORDER:GET_STATE': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:GET_STATE']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'RECORDER:GET_STATE requires a valid tabId.');
      }
      return ok(await recorderManager.getState(payload.tabId));
    }

    case 'RECORDER:START': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:START']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'RECORDER:START requires a valid tabId.');
      }
      return recorderManager.start(payload.tabId, payload.options);
    }

    case 'RECORDER:PAUSE': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:PAUSE']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'RECORDER:PAUSE requires a valid tabId.');
      }
      return recorderManager.pause(payload.tabId);
    }

    case 'RECORDER:RESUME': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:RESUME']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'RECORDER:RESUME requires a valid tabId.');
      }
      return recorderManager.resume(payload.tabId, payload.options);
    }

    case 'RECORDER:STOP': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:STOP']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'RECORDER:STOP requires a valid tabId.');
      }
      return recorderManager.stop(payload.tabId);
    }

    case 'RECORDER:UPDATE_OPTIONS': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:UPDATE_OPTIONS']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number' || !payload.options) {
        return fail(
          'INVALID_MESSAGE',
          'RECORDER:UPDATE_OPTIONS requires tabId and options payload.',
        );
      }
      return recorderManager.updateOptions(payload.tabId, payload.options);
    }

    case 'RECORDER:CLEAR': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:CLEAR']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail('INVALID_MESSAGE', 'RECORDER:CLEAR requires a valid tabId.');
      }
      return recorderManager.clear(payload.tabId);
    }

    case 'RECORDER:INSERT_ASSERTION': {
      const payload = message.payload as BackgroundRequestMap['RECORDER:INSERT_ASSERTION']['request'] | undefined;
      const assertion = payload?.assertion;
      if (typeof payload?.tabId !== 'number' || typeof payload.afterActionId !== 'string' ||
          typeof assertion?.selector !== 'string' || !assertion.selector.trim() ||
          !(assertion.condition === 'visible' || (assertion.condition === 'text' && typeof assertion.expectedText === 'string' && assertion.expectedText.trim()))) {
        return fail('INVALID_MESSAGE', '검증할 단계, CSS 선택자와 기대 조건을 확인하세요.');
      }
      if (replayManager.getState(payload.tabId).status === 'running') {
        return fail('RECORDER_ERROR', '재생을 중지한 뒤 검증 단계를 추가하세요.');
      }
      return recorderManager.insertAssertion(payload.tabId, payload.afterActionId, assertion);
    }

    case 'RECORDER:DELETE_ACTION': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:DELETE_ACTION']['request']
        | undefined;
      if (
        typeof payload?.tabId !== 'number' ||
        typeof payload.actionId !== 'string' ||
        !payload.actionId
      ) {
        return fail(
          'INVALID_MESSAGE',
          'RECORDER:DELETE_ACTION requires valid tabId and actionId.',
        );
      }
      return recorderManager.deleteAction(payload.tabId, payload.actionId);
    }

    case 'RECORDER:REPLAY_GET_STATE': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:REPLAY_GET_STATE']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'RECORDER:REPLAY_GET_STATE requires a valid tabId.',
        );
      }
      return ok(replayManager.getState(payload.tabId));
    }

    case 'RECORDER:REPLAY_START': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:REPLAY_START']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'RECORDER:REPLAY_START requires a valid tabId.',
        );
      }
      return replayManager.start(payload.tabId, payload.speed);
    }

    case 'RECORDER:REPLAY_STOP': {
      const payload = message.payload as
        | BackgroundRequestMap['RECORDER:REPLAY_STOP']['request']
        | undefined;
      if (typeof payload?.tabId !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'RECORDER:REPLAY_STOP requires a valid tabId.',
        );
      }
      return replayManager.stop(payload.tabId);
    }

    // Common AI Assistant Engine (BYOK: Gemini / OpenAI / Claude)
    case 'AI:GET_SETTINGS': {
      return ok(await aiManager.getSettings());
    }

    case 'AI:SAVE_SETTINGS': {
      const payload = message.payload as
        | BackgroundRequestMap['AI:SAVE_SETTINGS']['request']
        | undefined;
      if (!payload || typeof payload !== 'object') {
        return fail('INVALID_MESSAGE', 'AI:SAVE_SETTINGS requires settings payload.');
      }
      return ok(await aiManager.saveSettings(payload));
    }

    case 'AI:TEST_CONNECTION': {
      const payload = message.payload as
        | BackgroundRequestMap['AI:TEST_CONNECTION']['request']
        | undefined;
      if (!payload || !payload.provider) {
        return fail('INVALID_MESSAGE', 'AI:TEST_CONNECTION requires provider and apiKey.');
      }
      return aiManager.testConnection(payload);
    }

    case 'AI:RUN_STREAM': {
      const payload = message.payload as
        | BackgroundRequestMap['AI:RUN_STREAM']['request']
        | undefined;
      if (
        !payload ||
        typeof payload.tabId !== 'number' ||
        typeof payload.requestId !== 'string' ||
        !payload.userPrompt
      ) {
        return fail('INVALID_MESSAGE', 'AI:RUN_STREAM requires valid request payload.');
      }
      return aiManager.startStream(payload);
    }

    case 'AI:CANCEL': {
      const payload = message.payload as
        | BackgroundRequestMap['AI:CANCEL']['request']
        | undefined;
      if (!payload?.requestId) {
        return ok({ cancelled: false });
      }
      return ok(aiManager.cancel(payload.requestId));
    }

    default: {
      const exhaustiveCheck: never = message.type;
      return fail(
        'INVALID_MESSAGE',
        `Unhandled background request type: ${String(exhaustiveCheck)}`,
      );
    }
  }
}

/**
 * Central event router for one-way push notifications from Content Script -> Background.
 */
export function handleContentPushEvent(
  event: ContentPushEvent,
  sender: chrome.runtime.MessageSender,
): void {
  const tabId = sender.tab?.id;
  if (tabId === undefined) return;
  const windowId = sender.tab?.windowId;

  const emitScoped = (pushEvent: Parameters<typeof portHub.broadcast>[0]) => {
    portHub.sendToTarget({ tabId, windowId }, pushEvent);
  };

  switch (event.type) {
    case 'CONTENT:READY': {
      void recorderManager.handleContentReady(
        tabId,
        event.payload.url,
        event.payload.title,
      );
      emitScoped({
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'CONTENT:LIFECYCLE',
        payload: {
          tabId,
          status: 'ready',
          url: event.payload.url,
          timestamp: event.payload.timestamp,
        },
      });
      break;
    }

    case 'STORAGE:WEB_CHANGED': {
      emitScoped({
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'STORAGE:WEB_CHANGED',
        payload: {
          tabId,
          ...event.payload,
        },
      });
      break;
    }

    case 'PERFORMANCE:VITAL': {
      emitScoped({
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'PERFORMANCE:VITAL',
        payload: {
          tabId,
          ...event.payload,
        },
      });
      break;
    }

    case 'RECORDER:ACTION': {
      void recorderManager.handleContentAction(tabId, event.payload);
      break;
    }
  }
}
