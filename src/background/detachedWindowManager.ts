import { fail, ok, type MessageResponse } from '@shared/messaging';
import type { FeatureTab } from '@shared/types/tab';
import { formatChromeError, getTabContext } from './tabBridge';

const DEFAULT_POPUP_WIDTH = 480;
const DEFAULT_POPUP_HEIGHT = 820;

/**
 * Tracks detached DevLens popup windows keyed by their pinned tabId so each browser
 * tab can have its own dedicated standalone DevLens window without duplicates.
 */
class DetachedWindowManager {
  private initialized = false;
  private readonly windowByTabId = new Map<number, number>();
  private readonly tabByWindowId = new Map<number, number>();

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    chrome.windows.onRemoved.addListener((windowId) => {
      const tabId = this.tabByWindowId.get(windowId);
      if (tabId !== undefined) {
        this.tabByWindowId.delete(windowId);
        if (this.windowByTabId.get(tabId) === windowId) {
          this.windowByTabId.delete(tabId);
        }
      }
    });
  }

  async openForTab(params: {
    tabId: number;
    sourceWindowId?: number;
    featureTab?: FeatureTab;
  }): Promise<MessageResponse<{ windowId: number; reused: boolean }>> {
    const { tabId, sourceWindowId, featureTab = 'network' } = params;

    const tab = await getTabContext(tabId);
    if (!tab) {
      return fail('UNSUPPORTED_TAB', `탭(#${tabId})을 찾을 수 없습니다.`);
    }

    // Reuse & focus existing detached popup if one is already open for this tab
    const existingWinId = this.windowByTabId.get(tabId);
    if (existingWinId !== undefined) {
      try {
        const existing = await chrome.windows.get(existingWinId);
        if (existing?.id !== undefined) {
          await chrome.windows.update(existing.id, { focused: true });
          return ok({ windowId: existing.id, reused: true });
        }
      } catch {
        this.windowByTabId.delete(tabId);
        this.tabByWindowId.delete(existingWinId);
      }
    }

    const effectiveSourceWindowId = sourceWindowId ?? tab.windowId;
    const query = new URLSearchParams({
      mode: 'detached',
      tabId: String(tabId),
      sourceWindowId: String(effectiveSourceWindowId),
      tab: featureTab,
    });
    const url = chrome.runtime.getURL(`sidepanel.html?${query.toString()}`);

    // Compute clean default position/size relative to the source Chrome window
    let createData: chrome.windows.CreateData = {
      url,
      type: 'popup',
      width: DEFAULT_POPUP_WIDTH,
      height: DEFAULT_POPUP_HEIGHT,
      focused: true,
    };

    try {
      const sourceWin = await chrome.windows.get(effectiveSourceWindowId);
      if (
        sourceWin &&
        typeof sourceWin.width === 'number' &&
        typeof sourceWin.height === 'number' &&
        typeof sourceWin.left === 'number' &&
        typeof sourceWin.top === 'number'
      ) {
        const height = Math.max(
          560,
          Math.min(920, sourceWin.height - 40),
        );
        const offsetCount = this.windowByTabId.size % 5;
        const left = Math.max(
          0,
          sourceWin.left + sourceWin.width - DEFAULT_POPUP_WIDTH - 24 - offsetCount * 28,
        );
        const top = Math.max(0, sourceWin.top + 28 + offsetCount * 24);
        createData = {
          ...createData,
          height,
          left,
          top,
        };
      }
    } catch {
      // Keep default size & OS window placement
    }

    try {
      const created = await chrome.windows.create(createData);
      if (!created?.id) {
        return fail('INTERNAL_ERROR', '새 DevLens 창을 생성하지 못했습니다.');
      }

      this.windowByTabId.set(tabId, created.id);
      this.tabByWindowId.set(created.id, tabId);

      return ok({ windowId: created.id, reused: false });
    } catch (err) {
      return fail('INTERNAL_ERROR', `새 창 열기 실패: ${formatChromeError(err)}`);
    }
  }
}

export const detachedWindowManager = new DetachedWindowManager();
