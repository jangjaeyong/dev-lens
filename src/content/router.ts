import {
  fail,
  ok,
  type ContentRequestEnvelope,
  type ContentRequestMap,
  type MessageResponse,
} from '@shared/messaging';
import type { WebStorageItem } from '@shared/types/storage';
import { utf8ByteLength } from '@shared/utils/storageUtils';
import { setRecorderState } from './actionRecorder';
import { cleanupReplayOverlay, replayActionStep } from './actionReplayer';
import {
  cleanupScreenshotSession,
  prepareScreenshotSession,
  scrollScreenshotStep,
} from './screenshotController';

function readAreaSafe(storage: Storage): {
  entries: WebStorageItem[];
  error?: string;
} {
  try {
    const entries: WebStorageItem[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = Storage.prototype.key.call(storage, i);
      if (key !== null) {
        const value = Storage.prototype.getItem.call(storage, key) ?? '';
        entries.push({
          key,
          value,
          sizeBytes: utf8ByteLength(key) + utf8ByteLength(value),
        });
      }
    }
    entries.sort((a, b) => a.key.localeCompare(b.key));
    return { entries };
  } catch (err) {
    return {
      entries: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Handles requests sent from Background Service Worker -> Content Script.
 */
export async function handleContentRequest(
  message: ContentRequestEnvelope,
): Promise<MessageResponse> {
  switch (message.type) {
    case 'CONTENT:PING': {
      return ok({
        pong: true,
        url: window.location.href,
        readyState: document.readyState,
        timestamp: Date.now(),
      });
    }

    case 'CONTENT:STORAGE_SNAPSHOT': {
      const localRes = readAreaSafe(window.localStorage);
      const sessionRes = readAreaSafe(window.sessionStorage);
      const errors: { localStorage?: string; sessionStorage?: string } = {};
      if (localRes.error) errors.localStorage = localRes.error;
      if (sessionRes.error) errors.sessionStorage = sessionRes.error;

      return ok({
        origin: window.location.origin,
        localStorage: localRes.entries,
        sessionStorage: sessionRes.entries,
        errors,
        timestamp: Date.now(),
      });
    }

    case 'CONTENT:PERFORMANCE_SNAPSHOT':
      return fail(
        'NOT_IMPLEMENTED',
        'Page performance & Web Vitals collection is not implemented yet.',
      );

    case 'CONTENT:SCREENSHOT_PREPARE': {
      const payload =
        (message.payload as
          | ContentRequestMap['CONTENT:SCREENSHOT_PREPARE']['request']
          | undefined) ?? { hideFixedElements: true };
      const metrics = await prepareScreenshotSession(payload);
      return ok(metrics);
    }

    case 'CONTENT:SCREENSHOT_SCROLL': {
      const payload = message.payload as
        | ContentRequestMap['CONTENT:SCREENSHOT_SCROLL']['request']
        | undefined;
      if (!payload || typeof payload.y !== 'number') {
        return fail(
          'INVALID_MESSAGE',
          'CONTENT:SCREENSHOT_SCROLL requires scroll step payload.',
        );
      }
      const stepResult = await scrollScreenshotStep(payload);
      return ok(stepResult);
    }

    case 'CONTENT:SCREENSHOT_CLEANUP': {
      return ok(cleanupScreenshotSession());
    }

    case 'CONTENT:RECORDER_TOGGLE': {
      const payload = message.payload as
        | ContentRequestMap['CONTENT:RECORDER_TOGGLE']['request']
        | undefined;
      if (!payload || typeof payload.active !== 'boolean') {
        return fail(
          'INVALID_MESSAGE',
          'CONTENT:RECORDER_TOGGLE requires active state payload.',
        );
      }
      const result = setRecorderState({
        active: payload.active,
        maskPasswords: payload.maskPasswords ?? true,
        recordScroll: payload.recordScroll ?? true,
      });
      return ok(result);
    }

    case 'CONTENT:RECORDER_REPLAY_STEP': {
      const payload = message.payload as
        | ContentRequestMap['CONTENT:RECORDER_REPLAY_STEP']['request']
        | undefined;
      if (!payload?.action || !Number.isFinite(payload.replayId)) {
        return fail(
          'INVALID_MESSAGE',
          'CONTENT:RECORDER_REPLAY_STEP requires action payload.',
        );
      }
      const result = await replayActionStep(payload);
      return ok(result);
    }

    case 'CONTENT:RECORDER_REPLAY_CLEANUP': {
      const payload = message.payload as
        | ContentRequestMap['CONTENT:RECORDER_REPLAY_CLEANUP']['request']
        | undefined;
      if (!payload || !Number.isFinite(payload.replayId)) {
        return fail('INVALID_MESSAGE', 'Replay cleanup requires a replayId.');
      }
      return ok(cleanupReplayOverlay(payload.replayId));
    }

    default: {
      const exhaustiveCheck: never = message.type;
      return fail(
        'INVALID_MESSAGE',
        `Unhandled content request type: ${String(exhaustiveCheck)}`,
      );
    }
  }
}
