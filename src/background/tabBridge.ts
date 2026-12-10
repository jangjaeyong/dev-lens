import {
  createContentRequest,
  fail,
  isInspectableUrl,
  type ContentRequestMap,
  type ContentRequestType,
  type MessageResponse,
} from '@shared/messaging';
import type { TabContext } from '@shared/types/tab';

export function formatChromeError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const lower = message.toLowerCase();

  if (
    lower.includes("either the '<all_urls>' or 'activetab' permission is required") ||
    lower.includes('cannot access contents of url') ||
    lower.includes('cannot access contents of the page')
  ) {
    return '페이지 접근 권한이 부족합니다. 확장 프로그램을 새로고침했는지 확인하고, chrome://extensions에서 DevLens의 사이트 액세스가 "모든 사이트에서"로 설정되어 있는지 확인해 주세요.';
  }

  if (
    lower.includes('showing error page') ||
    lower.includes('chrome-error://')
  ) {
    return '네트워크 오류 페이지(chrome-error)에서는 스크립트를 실행할 수 없습니다. 정상 로드된 웹페이지에서 다시 시도해 주세요.';
  }

  if (
    lower.includes('extensions gallery cannot be scripted') ||
    lower.includes('cannot access a chrome:// url') ||
    lower.includes('cannot access a chrome-extension:// url')
  ) {
    return '브라우저 보호 페이지(chrome://, Chrome Web Store 등)에서는 보안 정책상 이 기능을 실행할 수 없습니다.';
  }

  if (lower.includes('no tab with id') || lower.includes('tab was closed')) {
    return '대상 탭이 이미 닫혔습니다.';
  }

  if (lower.includes('another debugger is already attached')) {
    return '다른 디버거(예: Chrome DevTools)가 이 탭에 연결되어 있습니다. DevTools를 닫은 뒤 다시 시도해 주세요.';
  }

  if (lower.includes('cannot attach to this target')) {
    return '브라우저 보안 정책으로 인해 이 탭에는 디버거를 연결할 수 없습니다.';
  }

  if (lower.includes('window is minimized') || lower.includes('no active webcontents')) {
    return '창이 최소화되어 있거나 활성 웹 콘텐츠가 없어 화면을 캡처할 수 없습니다.';
  }

  return message;
}

export function toTabContext(tab?: chrome.tabs.Tab): TabContext | null {
  if (!tab || tab.id === undefined || tab.windowId === undefined) {
    return null;
  }

  const url = tab.url ?? '';
  return {
    tabId: tab.id,
    windowId: tab.windowId,
    url,
    title: tab.title ?? url ?? 'Untitled Tab',
    favIconUrl: tab.favIconUrl,
    status: tab.status,
    discarded: Boolean(tab.discarded),
    isInspectable: isInspectableUrl(url),
  };
}

/**
 * Resolves the active tab strictly for the specified Chrome browser windowId
 * (falling back to lastFocusedWindow only when no windowId is provided).
 */
export async function getActiveTabContext(
  windowId?: number,
): Promise<TabContext | null> {
  try {
    const query: chrome.tabs.QueryInfo =
      typeof windowId === 'number'
        ? { active: true, windowId }
        : { active: true, lastFocusedWindow: true };
    const [tab] = await chrome.tabs.query(query);
    return toTabContext(tab);
  } catch {
    return null;
  }
}

export async function getTabContext(tabId: number): Promise<TabContext | null> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return toTabContext(tab);
  } catch {
    return null;
  }
}

export async function getTabIdsInWindow(windowId: number): Promise<number[]> {
  try {
    const tabs = await chrome.tabs.query({ windowId });
    return tabs
      .map((t) => t.id)
      .filter((id): id is number => typeof id === 'number');
  } catch {
    return [];
  }
}

export async function getWindowIdForTab(tabId: number): Promise<number | null> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return typeof tab.windowId === 'number' ? tab.windowId : null;
  } catch {
    return null;
  }
}

/**
 * Ensures the DevLens content script is injected in the target tab.
 * Handles tabs that were already open before the extension was installed/reloaded.
 */
export async function ensureContentScript(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  });
}

function isMissingReceiverError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes('Receiving end does not exist') ||
    message.includes('Could not establish connection')
  );
}

/**
 * Sends a strongly-typed request from Background -> Content Script on a specific tab,
 * with automatic programmatic injection fallback when the content script isn't present yet.
 */
export async function sendToContent<K extends ContentRequestType>(
  tabId: number,
  type: K,
  ...args: ContentRequestMap[K]['request'] extends undefined
    ? []
    : [payload: ContentRequestMap[K]['request'], signal?: AbortSignal]
): Promise<MessageResponse<ContentRequestMap[K]['response']>> {
  const tab = await getTabContext(tabId);
  if (!tab) {
    return fail('UNSUPPORTED_TAB', `탭 #${tabId}을(를) 찾을 수 없습니다.`);
  }
  if (!tab.isInspectable) {
    return fail(
      'UNSUPPORTED_TAB',
      `보안 제한 페이지에서는 이 기능을 실행할 수 없습니다: ${tab.url || '(empty)'}`,
    );
  }
  if (tab.discarded) {
    return fail(
      'CONTENT_UNREACHABLE',
      '메모리 절약 모드로 일시 중단된 탭입니다. 페이지를 활성화하거나 새로고침한 뒤 다시 시도하세요.',
    );
  }

  const envelope = createContentRequest(
    type,
    args[0] as ContentRequestMap[K]['request'],
  );

  const attemptSend = async () => {
    // Cancellation can arrive during the tab lookup or content-script injection.
    args[1]?.throwIfAborted();
    return (await chrome.tabs.sendMessage(tabId, envelope)) as
      | MessageResponse<ContentRequestMap[K]['response']>
      | undefined;
  };

  try {
    const response = await attemptSend();
    if (!response || typeof response.ok !== 'boolean') {
      return fail(
        'CONTENT_UNREACHABLE',
        `페이지 스크립트에서 올바른 응답을 받지 못했습니다 (${type}).`,
      );
    }
    return response;
  } catch (firstErr) {
    if (!isMissingReceiverError(firstErr)) {
      return fail('CONTENT_UNREACHABLE', formatChromeError(firstErr));
    }

    // Fallback: inject content.js dynamically and retry once
    try {
      args[1]?.throwIfAborted();
      await ensureContentScript(tabId);
      const retryResponse = await attemptSend();
      if (!retryResponse || typeof retryResponse.ok !== 'boolean') {
        return fail(
          'CONTENT_UNREACHABLE',
          `스크립트 주입 후 응답을 받지 못했습니다 (${type}).`,
        );
      }
      return retryResponse;
    } catch (retryErr) {
      return fail('CONTENT_UNREACHABLE', formatChromeError(retryErr));
    }
  }
}
