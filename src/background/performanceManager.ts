import { fail, ok, type MessageResponse } from '@shared/messaging';
import type {
  NavigationPhaseBreakdown,
  PerformanceCoreMetrics,
  PerformanceSnapshot,
  ResourceCategory,
  ResourceCategoryBreakdown,
  ResourceSummary,
  ResourceTimingEntry,
} from '@shared/types/performance';
import {
  RESOURCE_CATEGORY_LABELS,
  classifyResourceCategory,
  extractResourceDisplay,
} from '@shared/utils/performanceUtils';
import { portHub } from './portHub';
import { formatChromeError, getTabContext } from './tabBridge';

interface RawNavigationData {
  activationStart: number;
  redirectStart: number;
  redirectEnd: number;
  domainLookupStart: number;
  domainLookupEnd: number;
  connectStart: number;
  secureConnectionStart: number;
  connectEnd: number;
  requestStart: number;
  responseStart: number;
  responseEnd: number;
  domContentLoadedEventStart: number;
  domContentLoadedEventEnd: number;
  loadEventStart: number;
  loadEventEnd: number;
  type: string;
  nextHopProtocol: string;
  transferSize: number;
  encodedBodySize: number;
  decodedBodySize: number;
}

interface RawResourceData {
  name: string;
  initiatorType: string;
  startTime: number;
  duration: number;
  transferSize: number;
  encodedBodySize: number;
  decodedBodySize: number;
  nextHopProtocol: string;
  responseStatus?: number;
}

interface RawPagePerformanceData {
  ok: true;
  url: string;
  title: string;
  readyState: DocumentReadyState;
  navigation: RawNavigationData | null;
  fcp: number | null;
  lcp: number | null;
  lcpElement?: string;
  lcpUrl?: string;
  lcpSize?: number;
  resources: RawResourceData[];
}

interface RawPagePerformanceError {
  ok: false;
  error: string;
}

/**
 * Self-contained async function executed inside the page's MAIN world via chrome.scripting.executeScript.
 * Must NOT reference any outer imports or closures.
 */
async function pageCollectPerformanceSnapshot(
  waitForLoadMs: number,
): Promise<RawPagePerformanceData | RawPagePerformanceError> {
  try {
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, ms);
      });

    // If freshly reloaded, wait briefly for loadEventEnd to finalize
    if (waitForLoadMs > 0) {
      const deadline = Date.now() + waitForLoadMs;
      while (Date.now() < deadline) {
        const navCheck = performance.getEntriesByType('navigation')[0] as
          | PerformanceNavigationTiming
          | undefined;
        if (
          document.readyState === 'complete' &&
          navCheck &&
          navCheck.loadEventEnd > 0
        ) {
          break;
        }
        await sleep(60);
      }
    }

    const navEntry = performance.getEntriesByType('navigation')[0] as
      | (PerformanceNavigationTiming & { activationStart?: number })
      | undefined;

    const activationStart =
      typeof navEntry?.activationStart === 'number' &&
      Number.isFinite(navEntry.activationStart)
        ? navEntry.activationStart
        : 0;

    const navigation: RawNavigationData | null = navEntry
      ? {
          activationStart,
          redirectStart: navEntry.redirectStart || 0,
          redirectEnd: navEntry.redirectEnd || 0,
          domainLookupStart: navEntry.domainLookupStart || 0,
          domainLookupEnd: navEntry.domainLookupEnd || 0,
          connectStart: navEntry.connectStart || 0,
          secureConnectionStart: navEntry.secureConnectionStart || 0,
          connectEnd: navEntry.connectEnd || 0,
          requestStart: navEntry.requestStart || 0,
          responseStart: navEntry.responseStart || 0,
          responseEnd: navEntry.responseEnd || 0,
          domContentLoadedEventStart: navEntry.domContentLoadedEventStart || 0,
          domContentLoadedEventEnd: navEntry.domContentLoadedEventEnd || 0,
          loadEventStart: navEntry.loadEventStart || 0,
          loadEventEnd: navEntry.loadEventEnd || 0,
          type: navEntry.type || 'navigate',
          nextHopProtocol: navEntry.nextHopProtocol || '',
          transferSize: navEntry.transferSize || 0,
          encodedBodySize: navEntry.encodedBodySize || 0,
          decodedBodySize: navEntry.decodedBodySize || 0,
        }
      : null;

    // 1. Collect FCP from Paint Timing API
    let fcp: number | null = null;
    const paintEntries = performance.getEntriesByType('paint');
    for (let i = 0; i < paintEntries.length; i += 1) {
      const entry = paintEntries[i];
      if (entry.name === 'first-contentful-paint') {
        fcp = Math.max(0, entry.startTime - activationStart);
        break;
      }
    }

    // 2. Collect LCP (and FCP fallback) using buffered PerformanceObserver
    const describeElement = (el?: Element | null): string | undefined => {
      if (!el) return undefined;
      const tag = el.tagName.toLowerCase();
      const idPart = el.id ? `#${el.id}` : '';
      const clsPart =
        typeof el.className === 'string'
          ? el.className
              .trim()
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((c) => `.${c}`)
              .join('')
          : '';
      return `${tag}${idPart}${clsPart}`.slice(0, 80);
    };

    const collectBufferedLcp = (): Promise<{
      value: number | null;
      element?: string;
      url?: string;
      size?: number;
    }> =>
      new Promise((resolve) => {
        if (typeof PerformanceObserver === 'undefined') {
          resolve({ value: null });
          return;
        }
        const supported = PerformanceObserver.supportedEntryTypes ?? [];
        if (!supported.includes('largest-contentful-paint')) {
          resolve({ value: null });
          return;
        }

        interface LcpCandidate extends PerformanceEntry {
          renderTime?: number;
          loadTime?: number;
          size?: number;
          url?: string;
          element?: Element | null;
        }

        let latest: LcpCandidate | null = null;
        let finished = false;

        const observer = new PerformanceObserver((list) => {
          const entries = list.getEntries() as LcpCandidate[];
          if (entries.length > 0) {
            latest = entries[entries.length - 1];
          }
        });

        const finish = () => {
          if (finished) return;
          finished = true;
          try {
            const trailing = observer.takeRecords() as LcpCandidate[];
            if (trailing.length > 0) {
              latest = trailing[trailing.length - 1];
            }
          } catch {
            // Ignore takeRecords error
          }
          try {
            observer.disconnect();
          } catch {
            // Ignore disconnect error
          }

          if (!latest) {
            resolve({ value: null });
            return;
          }
          const rawTime =
            latest.startTime || latest.renderTime || latest.loadTime || 0;
          resolve({
            value: rawTime > 0 ? Math.max(0, rawTime - activationStart) : null,
            element: describeElement(latest.element),
            url: latest.url || undefined,
            size: typeof latest.size === 'number' ? latest.size : undefined,
          });
        };

        try {
          observer.observe({ type: 'largest-contentful-paint', buffered: true });
          window.setTimeout(finish, 180);
        } catch {
          resolve({ value: null });
        }
      });

    const lcpData = await collectBufferedLcp();

    // Re-check paint entries in case FCP painted during the LCP settle window
    if (fcp === null) {
      const retryPaint = performance.getEntriesByType('paint');
      for (let i = 0; i < retryPaint.length; i += 1) {
        if (retryPaint[i].name === 'first-contentful-paint') {
          fcp = Math.max(0, retryPaint[i].startTime - activationStart);
          break;
        }
      }
    }

    // 3. Collect Resource Timing entries
    const rawResourceEntries = performance.getEntriesByType(
      'resource',
    ) as Array<PerformanceResourceTiming & { responseStatus?: number }>;

    const resources: RawResourceData[] = rawResourceEntries.map((r) => ({
      name: r.name || '',
      initiatorType: r.initiatorType || 'other',
      startTime: Number.isFinite(r.startTime) ? r.startTime : 0,
      duration: Number.isFinite(r.duration) ? Math.max(0, r.duration) : 0,
      transferSize: Number.isFinite(r.transferSize) ? Math.max(0, r.transferSize) : 0,
      encodedBodySize: Number.isFinite(r.encodedBodySize)
        ? Math.max(0, r.encodedBodySize)
        : 0,
      decodedBodySize: Number.isFinite(r.decodedBodySize)
        ? Math.max(0, r.decodedBodySize)
        : 0,
      nextHopProtocol: r.nextHopProtocol || '',
      responseStatus:
        typeof r.responseStatus === 'number' && r.responseStatus > 0
          ? r.responseStatus
          : undefined,
    }));

    return {
      ok: true,
      url: window.location.href,
      title: document.title,
      readyState: document.readyState,
      navigation,
      fcp,
      lcp: lcpData.value,
      lcpElement: lcpData.element,
      lcpUrl: lcpData.url,
      lcpSize: lcpData.size,
      resources,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function clampDelta(end: number, start: number): number {
  if (!Number.isFinite(end) || !Number.isFinite(start) || end <= 0 || start < 0) {
    return 0;
  }
  return Math.max(0, end - start);
}

function buildNavigationBreakdown(
  nav: RawNavigationData | null,
): NavigationPhaseBreakdown | null {
  if (!nav) return null;

  const redirect = clampDelta(nav.redirectEnd, nav.redirectStart);
  const dns = clampDelta(nav.domainLookupEnd, nav.domainLookupStart);
  const hasTls =
    nav.secureConnectionStart > 0 && nav.secureConnectionStart <= nav.connectEnd;
  const tcp = hasTls
    ? clampDelta(nav.secureConnectionStart, nav.connectStart)
    : clampDelta(nav.connectEnd, nav.connectStart);
  const tls = hasTls ? clampDelta(nav.connectEnd, nav.secureConnectionStart) : 0;
  const requestWait = clampDelta(nav.responseStart, nav.requestStart);
  const responseDownload = clampDelta(nav.responseEnd, nav.responseStart);
  const dclEnd = nav.domContentLoadedEventEnd || nav.domContentLoadedEventStart;
  const domProcessing = clampDelta(dclEnd, nav.responseEnd);
  const loadEnd = nav.loadEventEnd || nav.loadEventStart;
  const loadEvent = dclEnd > 0 ? clampDelta(loadEnd, dclEnd) : 0;

  const total = Math.max(
    loadEnd > 0 ? Math.max(0, loadEnd - nav.activationStart) : 0,
    dclEnd > 0 ? Math.max(0, dclEnd - nav.activationStart) : 0,
    redirect + dns + tcp + tls + requestWait + responseDownload + domProcessing + loadEvent,
  );

  return {
    redirect,
    dns,
    tcp,
    tls,
    requestWait,
    responseDownload,
    domProcessing,
    loadEvent,
    total,
    navigationType: nav.type,
    protocol: nav.nextHopProtocol,
    transferSize: nav.transferSize,
    encodedBodySize: nav.encodedBodySize,
    decodedBodySize: nav.decodedBodySize,
  };
}

function buildCoreMetrics(raw: RawPagePerformanceData): PerformanceCoreMetrics {
  const nav = raw.navigation;
  const activationStart = nav?.activationStart ?? 0;

  const ttfb =
    nav && nav.responseStart > 0
      ? Math.max(0, nav.responseStart - activationStart)
      : null;

  const dclRaw = nav
    ? nav.domContentLoadedEventEnd > 0
      ? nav.domContentLoadedEventEnd
      : nav.domContentLoadedEventStart
    : 0;
  const domContentLoaded =
    dclRaw > 0 ? Math.max(0, dclRaw - activationStart) : null;

  const loadRaw = nav
    ? nav.loadEventEnd > 0
      ? nav.loadEventEnd
      : nav.loadEventStart
    : 0;
  const loadTime = loadRaw > 0 ? Math.max(0, loadRaw - activationStart) : null;

  return {
    ttfb,
    domContentLoaded,
    loadTime,
    fcp: raw.fcp,
    lcp: raw.lcp,
    lcpElement: raw.lcpElement,
    lcpUrl: raw.lcpUrl,
    lcpSize: raw.lcpSize,
  };
}

function buildResourceSummary(raw: RawPagePerformanceData): ResourceSummary {
  const nav = raw.navigation;
  const categoryMap = new Map<ResourceCategory, { count: number; transferSize: number }>();

  let totalTransferSize = nav ? nav.transferSize : 0;
  let totalEncodedSize = nav ? nav.encodedBodySize : 0;
  let totalDecodedSize = nav ? nav.decodedBodySize : 0;
  let cachedCount = 0;
  let crossOriginRestrictedCount = 0;

  if (nav) {
    categoryMap.set('document', { count: 1, transferSize: nav.transferSize });
  }

  const parsedEntries: ResourceTimingEntry[] = raw.resources.map((item, idx) => {
    const { displayName, host } = extractResourceDisplay(item.name);
    const category = classifyResourceCategory(item.initiatorType, item.name);

    let cacheStatus: ResourceTimingEntry['cacheStatus'] = 'network';
    if (item.transferSize === 0) {
      if (item.decodedBodySize > 0 || item.encodedBodySize > 0) {
        cacheStatus = 'cached';
        cachedCount += 1;
      } else {
        cacheStatus = 'cross-origin-restricted';
        crossOriginRestrictedCount += 1;
      }
    }

    totalTransferSize += item.transferSize;
    totalEncodedSize += item.encodedBodySize;
    totalDecodedSize += item.decodedBodySize;

    const existing = categoryMap.get(category) ?? { count: 0, transferSize: 0 };
    existing.count += 1;
    existing.transferSize += item.transferSize;
    categoryMap.set(category, existing);

    return {
      id: `${idx}:${item.startTime.toFixed(1)}:${item.name}`,
      name: item.name,
      displayName,
      host,
      initiatorType: item.initiatorType,
      category,
      startTime: item.startTime,
      duration: item.duration,
      transferSize: item.transferSize,
      encodedBodySize: item.encodedBodySize,
      decodedBodySize: item.decodedBodySize,
      cacheStatus,
      responseStatus: item.responseStatus,
      protocol: item.nextHopProtocol,
    };
  });

  const byCategory: ResourceCategoryBreakdown[] = Array.from(categoryMap.entries())
    .map(([category, stats]) => ({
      category,
      label: RESOURCE_CATEGORY_LABELS[category],
      count: stats.count,
      transferSize: stats.transferSize,
    }))
    .sort((a, b) => b.transferSize - a.transferSize || b.count - a.count);

  const slowestResources = [...parsedEntries]
    .sort((a, b) => b.duration - a.duration)
    .slice(0, 10);

  return {
    totalRequests: parsedEntries.length + (nav ? 1 : 0),
    resourceCount: parsedEntries.length,
    totalTransferSize,
    totalEncodedSize,
    totalDecodedSize,
    cachedCount,
    crossOriginRestrictedCount,
    byCategory,
    slowestResources,
  };
}

function waitForTabReloadComplete(
  tabId: number,
  windowId: number,
  bypassCache: boolean,
  timeoutMs = 20000,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let settled = false;
    let sawLoading = false;

    const cleanup = () => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      clearTimeout(timer);
    };

    const done = (result: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onUpdated = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
    ) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === 'loading') {
        sawLoading = true;
        portHub.sendToTarget(
          { tabId, windowId },
          {
            kind: 'event',
            channel: 'background->sidepanel',
            type: 'PERFORMANCE:STATUS',
          payload: {
            tabId,
            phase: 'waiting-load',
            message: '페이지 로딩 완료를 기다리는 중...',
          },
        });
      } else if (changeInfo.status === 'complete' && sawLoading) {
        done({ ok: true });
      }
    };

    const onRemoved = (removedTabId: number) => {
      if (removedTabId !== tabId) return;
      done({ ok: false, error: '재측정 중 대상 탭이 닫혔습니다.' });
    };

    const timer = setTimeout(() => {
      // Timeout fallback: proceed to collect whatever performance entries exist
      done({ ok: true });
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);

    void chrome.tabs.reload(tabId, { bypassCache }).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      done({ ok: false, error: `탭 새로고침 실패: ${msg}` });
    });
  });
}

class PerformanceManager {
  async collect(
    tabId: number,
    options?: { remeasured?: boolean; waitForLoadMs?: number },
  ): Promise<MessageResponse<PerformanceSnapshot>> {
    const tab = await getTabContext(tabId);
    if (!tab) {
      return fail('UNSUPPORTED_TAB', `탭(#${tabId})을 찾을 수 없습니다.`);
    }
    if (!tab.isInspectable) {
      return fail(
        'UNSUPPORTED_TAB',
        `제한된 페이지에서는 성능 데이터를 수집할 수 없습니다: ${tab.url || '(empty)'}`,
      );
    }
    if (tab.discarded) {
      return fail(
        'PERFORMANCE_ERROR',
        '메모리 절약 모드로 일시 중단된 탭입니다. 페이지를 활성화하거나 새로고침한 뒤 다시 시도하세요.',
      );
    }

    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: pageCollectPerformanceSnapshot,
        args: [options?.waitForLoadMs ?? 0],
      });

      const outcome = results[0]?.result as
        | RawPagePerformanceData
        | RawPagePerformanceError
        | undefined;

      if (!outcome) {
        return fail(
          'PERFORMANCE_ERROR',
          '페이지 컨텍스트에서 성능 데이터를 받지 못했습니다.',
        );
      }
      if (!outcome.ok) {
        return fail('PERFORMANCE_ERROR', outcome.error);
      }

      const snapshot: PerformanceSnapshot = {
        tabId,
        url: outcome.url || tab.url,
        title: outcome.title || tab.title,
        readyState: outcome.readyState,
        metrics: buildCoreMetrics(outcome),
        navigation: buildNavigationBreakdown(outcome.navigation),
        resources: buildResourceSummary(outcome),
        collectedAt: Date.now(),
        remeasured: options?.remeasured,
      };

      return ok(snapshot);
    } catch (err) {
      return fail(
        'PERFORMANCE_ERROR',
        `성능 지표 수집 실패: ${formatChromeError(err)}`,
      );
    }
  }

  async remeasure(
    tabId: number,
    bypassCache = false,
  ): Promise<MessageResponse<PerformanceSnapshot>> {
    const tab = await getTabContext(tabId);
    if (!tab) {
      return fail('UNSUPPORTED_TAB', `탭(#${tabId})을 찾을 수 없습니다.`);
    }
    if (!tab.isInspectable) {
      return fail(
        'UNSUPPORTED_TAB',
        `제한된 페이지에서는 새로고침 재측정을 실행할 수 없습니다: ${tab.url || '(empty)'}`,
      );
    }

    portHub.sendToTarget(
      { tabId, windowId: tab.windowId },
      {
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'PERFORMANCE:STATUS',
      payload: {
        tabId,
        phase: 'reloading',
        message: bypassCache
          ? '캐시를 무시하고 페이지를 새로고침하는 중...'
          : '페이지를 새로고침하는 중...',
      },
    });

    const reloadResult = await waitForTabReloadComplete(
      tabId,
      tab.windowId,
      bypassCache,
    );
    if (!reloadResult.ok) {
      return fail('PERFORMANCE_ERROR', reloadResult.error);
    }

    portHub.sendToTarget(
      { tabId, windowId: tab.windowId },
      {
        kind: 'event',
        channel: 'background->sidepanel',
        type: 'PERFORMANCE:STATUS',
      payload: {
        tabId,
        phase: 'collecting',
        message: 'Navigation · Paint(FCP/LCP) · Resource 지표를 수집하는 중...',
      },
    });

    // Brief settle window so loadEventEnd & initial FCP/LCP entries commit cleanly
    await new Promise((resolve) => setTimeout(resolve, 350));

    return this.collect(tabId, { remeasured: true, waitForLoadMs: 1200 });
  }
}

export const performanceManager = new PerformanceManager();
