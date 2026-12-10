import {
  fail,
  ok,
  sendToOffscreen,
  type MessageResponse,
} from '@shared/messaging';
import type {
  ScreenshotCaptureOptions,
  ScreenshotProgressEvent,
  ScreenshotResult,
} from '@shared/types/screenshot';
import { portHub } from './portHub';
import { formatChromeError, sendToContent, toTabContext } from './tabBridge';

const OFFSCREEN_DOCUMENT_PATH = 'offscreen.html';
/** Chrome enforces MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND = 2 (~500ms/call). */
const MIN_CAPTURE_INTERVAL_MS = 560;
const MAX_CAPTURE_SLICES = 40;
const MAX_TOTAL_CSS_HEIGHT = 30000;
/** Safe upper bound below Chrome's 32,767px HTMLCanvasElement height ceiling. */
const MAX_CANVAS_HEIGHT_PX = 30000;

interface ActiveCaptureJob {
  captureId: string;
  tabId: number;
  windowId: number;
  cancelled: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function createCaptureId(): string {
  return `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND') ||
    msg.toLowerCase().includes('quota')
  );
}

class ScreenshotManager {
  private readonly activeJobs = new Map<number, ActiveCaptureJob>();
  private offscreenTransition: Promise<void> = Promise.resolve();
  private lastCaptureAt = 0;

  private emitProgress(windowId: number, event: ScreenshotProgressEvent): void {
    portHub.sendToTarget(
      { tabId: event.tabId, windowId },
      {
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'SCREENSHOT:PROGRESS',
        payload: event,
      },
    );
  }

  private async hasOffscreenDocument(): Promise<boolean> {
    const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH);
    if (typeof chrome.runtime.getContexts === 'function') {
      const contexts = await chrome.runtime.getContexts({
        contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
        documentUrls: [offscreenUrl],
      });
      return contexts.length > 0;
    }
    return false;
  }

  // Opening and closing affect the single offscreen document shared by all windows.
  private queueOffscreenTransition(task: () => Promise<void>): Promise<void> {
    const next = this.offscreenTransition.then(task);
    this.offscreenTransition = next.catch(() => {});
    return next;
  }

  private ensureOffscreenDocument(): Promise<void> {
    return this.queueOffscreenTransition(async () => {
      if (!(await this.hasOffscreenDocument())) {
        try {
          await chrome.offscreen.createDocument({
            url: OFFSCREEN_DOCUMENT_PATH,
            reasons: [chrome.offscreen.Reason.BLOBS],
            justification:
              'Stitch full-page screenshot viewport slices on an HTML canvas and persist high-resolution PNG Blob.',
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // Ignore race if another window created the offscreen document concurrently
          if (!msg.includes('single offscreen document')) {
            throw err;
          }
        }
      }

      // Confirm offscreen module message listener is ready
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const pingRes = await sendToOffscreen('OFFSCREEN:PING');
        if (pingRes.ok) return;
        await sleep(60);
      }
      throw new Error('Offscreen Canvas 문서와 연결할 수 없습니다.');
    });
  }

  private async closeOffscreenDocumentIfIdle(): Promise<void> {
    if (this.activeJobs.size > 0) return;
    await this.queueOffscreenTransition(async () => {
      try {
        if (this.activeJobs.size === 0 && (await this.hasOffscreenDocument())) {
          await chrome.offscreen.closeDocument();
        }
      } catch {
        // The browser may already have closed the document.
      }
    });
  }

  private async ensureTabStillActive(
    tabId: number,
    windowId: number,
  ): Promise<void> {
    const currentTab = await chrome.tabs.get(tabId);
    if (!currentTab.active || currentTab.windowId !== windowId) {
      throw new Error(
        '캡처 도중 다른 탭으로 전환되어 캡처를 중단했습니다. 대상 탭을 유지한 상태에서 다시 시도하세요.',
      );
    }
  }

  private async captureVisibleTabWithRetry(
    windowId: number,
    job: ActiveCaptureJob,
  ): Promise<string> {
    const maxAttempts = 4;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (job.cancelled) {
        throw new Error('CAPTURE_CANCELLED');
      }

      const elapsed = Date.now() - this.lastCaptureAt;
      if (elapsed < MIN_CAPTURE_INTERVAL_MS) {
        await sleep(MIN_CAPTURE_INTERVAL_MS - elapsed);
      }

      if (job.cancelled) {
        throw new Error('CAPTURE_CANCELLED');
      }

      await this.ensureTabStillActive(job.tabId, windowId);
      if (job.cancelled) throw new Error('CAPTURE_CANCELLED');

      try {
        this.lastCaptureAt = Date.now();
        const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
          format: 'png',
        });
        this.lastCaptureAt = Date.now();
        if (!dataUrl) {
          throw new Error('captureVisibleTab이 빈 이미지를 반환했습니다.');
        }
        return dataUrl;
      } catch (err) {
        if (isQuotaError(err) && attempt < maxAttempts) {
          await sleep(650);
          continue;
        }
        throw err;
      }
    }

    throw new Error('화면 캡처 재시도 횟수를 초과했습니다.');
  }

  cancel(tabId?: number): { cancelled: boolean } {
    if (this.activeJobs.size === 0) {
      return { cancelled: false };
    }
    let cancelledAny = false;
    for (const job of this.activeJobs.values()) {
      if (tabId === undefined || job.tabId === tabId) {
        job.cancelled = true;
        cancelledAny = true;
      }
    }
    return { cancelled: cancelledAny };
  }

  cancelWindow(windowId: number): { cancelled: boolean } {
    const job = this.activeJobs.get(windowId);
    if (!job || portHub.hasConnectionsForTab(job.tabId)) {
      return { cancelled: false };
    }
    job.cancelled = true;
    return { cancelled: true };
  }

  cancelTabIfUnobserved(tabId: number): { cancelled: boolean } {
    for (const job of this.activeJobs.values()) {
      if (job.tabId === tabId && !portHub.isTabObserved(tabId, job.windowId)) {
        job.cancelled = true;
        return { cancelled: true };
      }
    }
    return { cancelled: false };
  }

  async capture(
    options: ScreenshotCaptureOptions,
  ): Promise<MessageResponse<ScreenshotResult>> {
    const {
      tabId,
      mode = 'full-page',
      hideFixedElements = true,
    } = options;

    const rawTab = await chrome.tabs.get(tabId).catch(() => undefined);
    const tab = toTabContext(rawTab);
    if (!rawTab || !tab) {
      return fail('UNSUPPORTED_TAB', `탭(#${tabId})을 찾을 수 없습니다.`);
    }
    if (!tab.isInspectable) {
      return fail(
        'UNSUPPORTED_TAB',
        `제한된 브라우저 페이지는 캡처할 수 없습니다: ${tab.url || '(empty)'}`,
      );
    }
    if (tab.discarded) {
      return fail(
        'SCREENSHOT_ERROR',
        '메모리 절약 모드로 일시 중단된 탭입니다. 탭을 활성화하거나 새로고침한 뒤 다시 시도하세요.',
      );
    }

    if (
      this.activeJobs.has(tab.windowId) ||
      Array.from(this.activeJobs.values()).some((active) => active.tabId === tabId)
    ) {
      return fail(
        'SCREENSHOT_ERROR',
        '현재 탭 또는 브라우저 창에서 이미 캡처 작업이 진행 중입니다. 완료되거나 취소한 뒤 다시 시도하세요.',
      );
    }

    const startedAt = Date.now();
    const captureId = createCaptureId();
    const job: ActiveCaptureJob = {
      captureId,
      tabId,
      windowId: tab.windowId,
      cancelled: false,
    };
    // The window must be reserved before any asynchronous activation or capture work.
    this.activeJobs.set(tab.windowId, job);

    let contentPrepared = false;
    let offscreenOpened = false;
    let canvasFinalized = false;

    try {
      if (!rawTab.active) {
        try {
          await chrome.tabs.update(tabId, { active: true });
        } catch {
          return fail('UNSUPPORTED_TAB', `탭(#${tabId})을 활성화할 수 없습니다.`);
        }
        await sleep(180);
        await this.ensureTabStillActive(tabId, tab.windowId);
      }
      if (job.cancelled) throw new Error('CAPTURE_CANCELLED');

      // Fast path: single viewport capture
      if (mode === 'viewport') {
        this.emitProgress(tab.windowId, {
          tabId,
          stage: 'capturing',
          current: 0,
          total: 1,
          message: '현재 보이는 영역을 캡처하는 중...',
        });

        await this.ensureOffscreenDocument();
        offscreenOpened = true;

        const dataUrl = await this.captureVisibleTabWithRetry(tab.windowId, job);
        if (job.cancelled) throw new Error('CAPTURE_CANCELLED');

        this.emitProgress(tab.windowId, {
          tabId,
          stage: 'stitching',
          current: 1,
          total: 1,
          message: '고해상도 PNG 이미지를 생성하는 중...',
        });

        const encoded = await sendToOffscreen('OFFSCREEN:ENCODE_VIEWPORT', {
          captureId,
          dataUrl,
        });
        if (!encoded.ok) {
          return fail('SCREENSHOT_ERROR', encoded.error.message);
        }
        canvasFinalized = true;

        let vpCssWidth = encoded.data.width;
        let vpCssHeight = encoded.data.height;
        let vpDpr = 1;
        try {
          const vpMeta = await chrome.scripting.executeScript({
            target: { tabId },
            func: () => ({
              width: window.innerWidth,
              height: window.innerHeight,
              dpr: window.devicePixelRatio || 1,
            }),
          });
          const firstMeta = vpMeta[0]?.result;
          if (firstMeta) {
            vpCssWidth = firstMeta.width;
            vpCssHeight = firstMeta.height;
            vpDpr = firstMeta.dpr;
          }
        } catch {
          // Fallback to physical dimensions
        }

        const result: ScreenshotResult = {
          captureId,
          tabId,
          mode: 'viewport',
          url: tab.url,
          title: tab.title,
          width: encoded.data.width,
          height: encoded.data.height,
          cssWidth: vpCssWidth,
          cssHeight: vpCssHeight,
          devicePixelRatio: vpDpr,
          outputScale: 1,
          byteSize: encoded.data.byteSize,
          sliceCount: 1,
          fixedHiddenCount: 0,
          stickyAdjustedCount: 0,
          durationMs: Date.now() - startedAt,
          capturedAt: Date.now(),
        };

        this.emitProgress(tab.windowId, {
          tabId,
          stage: 'done',
          current: 1,
          total: 1,
          message: '현재 화면 캡처가 완료되었습니다.',
        });

        return ok(result);
      }

      // Full-page scroll-and-stitch capture
      this.emitProgress(tab.windowId, {
        tabId,
        stage: 'preparing',
        current: 0,
        total: 1,
        message: '페이지 레이아웃과 고정 요소를 분석하는 중...',
      });

      const prepRes = await sendToContent(tabId, 'CONTENT:SCREENSHOT_PREPARE', {
        hideFixedElements,
      });
      if (!prepRes.ok) {
        return fail('SCREENSHOT_ERROR', prepRes.error.message);
      }
      contentPrepared = true;

      if (job.cancelled) {
        return fail('CAPTURE_CANCELLED', '사용자가 캡처를 취소했습니다.');
      }

      const metrics = prepRes.data;
      const isElementScroll = metrics.scrollContainerMode === 'element';
      const clipTopCss = metrics.clipTopCss;
      const clipBottomCss = metrics.clipBottomCss;
      const bottomChromeCss = Math.max(0, metrics.viewportHeight - clipBottomCss);
      const stepHeightCss = Math.max(80, metrics.clipHeightCss);

      let latestTotalHeight = Math.min(metrics.totalHeight, MAX_TOTAL_CSS_HEIGHT);
      let truncated = metrics.totalHeight > MAX_TOTAL_CSS_HEIGHT;

      const estimateSliceCount = (totalH: number): number => {
        const scrollableSpan = Math.max(
          stepHeightCss,
          isElementScroll ? totalH - clipTopCss - bottomChromeCss : totalH,
        );
        return Math.min(
          MAX_CAPTURE_SLICES,
          Math.max(1, Math.ceil(scrollableSpan / stepHeightCss)),
        );
      };

      let estimatedTotal = estimateSliceCount(latestTotalHeight);

      await this.ensureOffscreenDocument();
      offscreenOpened = true;

      const initRes = await sendToOffscreen('OFFSCREEN:INIT_CANVAS', {
        captureId,
        totalWidthCss: metrics.viewportWidth,
        totalHeightCss: latestTotalHeight,
        viewportWidthCss: metrics.viewportWidth,
        viewportHeightCss: metrics.viewportHeight,
        devicePixelRatio: metrics.devicePixelRatio,
        maxCanvasHeight: MAX_CANVAS_HEIGHT_PX,
      });
      if (!initRes.ok) {
        return fail('SCREENSHOT_ERROR', initRes.error.message);
      }

      let coveredContentCss = 0;
      let destCursorCss = 0;
      let sliceCount = 0;
      let fixedHiddenCount = 0;
      let stickyAdjustedCount = metrics.stickyAdjustedCount;
      let drewBottomChrome = !isElementScroll || bottomChromeCss <= 0;
      let lastCapturedDataUrl: string | null = null;
      let lastViewportWidth = metrics.viewportWidth;
      let lastViewportHeight = metrics.viewportHeight;

      this.emitProgress(tab.windowId, {
        tabId,
        stage: 'capturing',
        current: 0,
        total: estimatedTotal,
        message: `스크롤 분할 캡처 시작 (예상 ${estimatedTotal}개 영역)...`,
      });

      for (let stepIndex = 0; stepIndex < MAX_CAPTURE_SLICES; stepIndex += 1) {
        if (job.cancelled) {
          throw new Error('CAPTURE_CANCELLED');
        }

        const targetY = stepIndex === 0 ? 0 : coveredContentCss;
        const contentMaxBefore = isElementScroll
          ? latestTotalHeight - clipTopCss - bottomChromeCss
          : latestTotalHeight;
        const predictedLastStep =
          targetY + stepHeightCss >= contentMaxBefore - 1 ||
          stepIndex === MAX_CAPTURE_SLICES - 1;

        const scrollRes = await sendToContent(tabId, 'CONTENT:SCREENSHOT_SCROLL', {
          y: targetY,
          stepIndex,
          isLastStep: predictedLastStep,
          hideFixedElements,
        });
        if (!scrollRes.ok) {
          return fail('SCREENSHOT_ERROR', scrollRes.error.message);
        }

        if (job.cancelled) {
          throw new Error('CAPTURE_CANCELLED');
        }

        const stepData = scrollRes.data;
        fixedHiddenCount = Math.max(fixedHiddenCount, stepData.fixedHiddenCount);
        stickyAdjustedCount = Math.max(
          stickyAdjustedCount,
          stepData.stickyAdjustedCount,
        );
        lastViewportWidth = stepData.viewportWidth;
        lastViewportHeight = stepData.viewportHeight;

        if (stepData.totalHeight > MAX_TOTAL_CSS_HEIGHT) {
          truncated = true;
        }
        latestTotalHeight = Math.min(
          Math.max(latestTotalHeight, stepData.totalHeight),
          MAX_TOTAL_CSS_HEIGHT,
        );
        estimatedTotal = Math.max(
          sliceCount + 1,
          estimateSliceCount(latestTotalHeight),
        );

        const dataUrl = await this.captureVisibleTabWithRetry(tab.windowId, job);
        lastCapturedDataUrl = dataUrl;

        const actualY = stepData.actualY;
        const contentMaxNow = isElementScroll
          ? latestTotalHeight - clipTopCss - bottomChromeCss
          : latestTotalHeight;
        const isAtEnd =
          actualY + stepHeightCss >= contentMaxNow - 1 ||
          stepIndex === MAX_CAPTURE_SLICES - 1;

        let srcTopCss = 0;
        let srcBottomCss = stepData.viewportHeight;
        let destTopCss = 0;

        if (!isElementScroll) {
          if (stepIndex === 0) {
            srcTopCss = 0;
            srcBottomCss = stepData.viewportHeight;
            destTopCss = 0;
            coveredContentCss = actualY + stepData.viewportHeight;
          } else {
            if (actualY + stepData.viewportHeight <= coveredContentCss + 1) {
              break;
            }
            const overlapCss = Math.max(0, coveredContentCss - actualY);
            srcTopCss = overlapCss;
            srcBottomCss = stepData.viewportHeight;
            destTopCss = coveredContentCss;
            coveredContentCss = actualY + stepData.viewportHeight;
          }
        } else {
          const innerHeight = Math.max(
            1,
            stepData.clipBottomCss - stepData.clipTopCss,
          );
          if (stepIndex === 0) {
            srcTopCss = 0;
            srcBottomCss = isAtEnd
              ? stepData.viewportHeight
              : stepData.clipBottomCss;
            destTopCss = 0;
            destCursorCss = srcBottomCss;
            coveredContentCss = actualY + innerHeight;
            if (isAtEnd) drewBottomChrome = true;
          } else {
            if (actualY + innerHeight <= coveredContentCss + 1) {
              break;
            }
            const overlapCss = Math.max(0, coveredContentCss - actualY);
            srcTopCss = stepData.clipTopCss + overlapCss;
            srcBottomCss = isAtEnd
              ? stepData.viewportHeight
              : stepData.clipBottomCss;
            destTopCss = destCursorCss;
            destCursorCss += Math.max(0, srcBottomCss - srcTopCss);
            coveredContentCss = actualY + innerHeight;
            if (isAtEnd) drewBottomChrome = true;
          }
        }

        const drawRes = await sendToOffscreen('OFFSCREEN:DRAW_SLICE', {
          captureId,
          dataUrl,
          srcTopCss,
          srcBottomCss,
          destTopCss,
          viewportWidthCss: stepData.viewportWidth,
          viewportHeightCss: stepData.viewportHeight,
          isFirst: sliceCount === 0,
          totalHeightCss: latestTotalHeight,
        });
        if (!drawRes.ok) {
          return fail('SCREENSHOT_ERROR', drawRes.error.message);
        }

        sliceCount += 1;
        this.emitProgress(tab.windowId, {
          tabId,
          stage: 'capturing',
          current: sliceCount,
          total: Math.max(sliceCount, estimatedTotal),
          message: `영역 캡처 및 병합 중 (${sliceCount} / ${Math.max(sliceCount, estimatedTotal)})`,
        });

        if (coveredContentCss >= contentMaxNow - 1) {
          break;
        }
        if (stepIndex === MAX_CAPTURE_SLICES - 1) {
          truncated = true;
          break;
        }
      }

      // Append remaining bottom chrome strip if element-scroll loop exited early
      if (
        isElementScroll &&
        !drewBottomChrome &&
        lastCapturedDataUrl &&
        bottomChromeCss > 0
      ) {
        await sendToOffscreen('OFFSCREEN:DRAW_SLICE', {
          captureId,
          dataUrl: lastCapturedDataUrl,
          srcTopCss: clipBottomCss,
          srcBottomCss: lastViewportHeight,
          destTopCss: destCursorCss,
          viewportWidthCss: lastViewportWidth,
          viewportHeightCss: lastViewportHeight,
          isFirst: false,
          totalHeightCss: destCursorCss + bottomChromeCss,
        });
      }

      if (job.cancelled) {
        throw new Error('CAPTURE_CANCELLED');
      }

      // Restore page immediately before PNG encoding so user can interact with page right away
      this.emitProgress(tab.windowId, {
        tabId,
        stage: 'restoring',
        current: sliceCount,
        total: sliceCount,
        message: '페이지 스크롤 및 고정 요소를 원래대로 복원하는 중...',
      });
      const cleanupRes = await sendToContent(tabId, 'CONTENT:SCREENSHOT_CLEANUP');
      if (!cleanupRes.ok) return fail('SCREENSHOT_ERROR', cleanupRes.error.message);
      contentPrepared = false;

      this.emitProgress(tab.windowId, {
        tabId,
        stage: 'stitching',
        current: sliceCount,
        total: sliceCount,
        message: '고해상도 PNG 이미지를 최종 생성하는 중...',
      });

      const finalRes = await sendToOffscreen('OFFSCREEN:FINALIZE_CANVAS', {
        captureId,
      });
      if (!finalRes.ok) {
        return fail('SCREENSHOT_ERROR', finalRes.error.message);
      }
      canvasFinalized = true;

      const warnings: string[] = [];
      if (truncated) {
        warnings.push(
          `페이지가 매우 길어 안전 한계(${MAX_TOTAL_CSS_HEIGHT.toLocaleString()}px / 최대 ${MAX_CAPTURE_SLICES}개 영역)까지만 캡처했습니다.`,
        );
      }
      if (finalRes.data.outputScale < 0.999) {
        warnings.push(
          `브라우저 Canvas 최대 높이 제한에 맞춰 해상도를 ${Math.round(finalRes.data.outputScale * 100)}% 비율로 자동 조정해 병합했습니다.`,
        );
      }

      const finalCssHeight = isElementScroll
        ? Math.max(metrics.viewportHeight, Math.round(destCursorCss))
        : Math.max(metrics.viewportHeight, Math.round(coveredContentCss));

      const result: ScreenshotResult = {
        captureId,
        tabId,
        mode: 'full-page',
        url: tab.url,
        title: tab.title,
        width: finalRes.data.width,
        height: finalRes.data.height,
        cssWidth: Math.round(lastViewportWidth),
        cssHeight: finalCssHeight,
        devicePixelRatio: metrics.devicePixelRatio,
        outputScale: finalRes.data.outputScale,
        byteSize: finalRes.data.byteSize,
        sliceCount: Math.max(1, sliceCount),
        fixedHiddenCount,
        stickyAdjustedCount,
        truncated: truncated || undefined,
        warning: warnings.length > 0 ? warnings.join(' ') : undefined,
        durationMs: Date.now() - startedAt,
        capturedAt: Date.now(),
      };

      this.emitProgress(tab.windowId, {
        tabId,
        stage: 'done',
        current: result.sliceCount,
        total: result.sliceCount,
        message: '전체 화면 캡처 및 이미지 병합이 완료되었습니다.',
      });

      return ok(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'CAPTURE_CANCELLED' || job.cancelled) {
        this.emitProgress(tab.windowId, {
          tabId,
          stage: 'cancelled',
          current: 0,
          total: 0,
          message: '캡처가 취소되었으며 페이지를 복원했습니다.',
        });
        return fail('CAPTURE_CANCELLED', '사용자가 캡처를 취소했습니다.');
      }
      return fail(
        'SCREENSHOT_ERROR',
        `전체 화면 캡처 실패: ${formatChromeError(err)}`,
      );
    } finally {
      if (contentPrepared) {
        try {
          await sendToContent(tabId, 'CONTENT:SCREENSHOT_CLEANUP');
        } catch {
          // Ignore cleanup errors if tab closed or navigated away
        }
      }
      if (offscreenOpened && !canvasFinalized) {
        try {
          await sendToOffscreen('OFFSCREEN:ABORT_CANVAS', { captureId });
        } catch {
          // Ignore abort errors
        }
      }
      this.activeJobs.delete(tab.windowId);
      await this.closeOffscreenDocumentIfIdle();
    }
  }
}

export const screenshotManager = new ScreenshotManager();
