import { emitContentEvent } from '@shared/messaging';

interface LargestContentfulPaintEntry extends PerformanceEntry {
  renderTime?: number;
  loadTime?: number;
  size?: number;
  url?: string;
  element?: Element | null;
}

function describeElement(el?: Element | null): string | undefined {
  if (!el) return undefined;
  const tag = el.tagName.toLowerCase();
  const idPart = el.id ? `#${el.id}` : '';
  const className =
    typeof el.className === 'string'
      ? el.className
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((c) => `.${c}`)
          .join('')
      : '';
  return `${tag}${idPart}${className}`.slice(0, 80);
}

function getActivationStart(): number {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as
      | (PerformanceNavigationTiming & { activationStart?: number })
      | undefined;
    return typeof nav?.activationStart === 'number' ? nav.activationStart : 0;
  } catch {
    return 0;
  }
}

/**
 * Passively observes Paint (FCP) and Largest Contentful Paint (LCP) entries
 * and forwards updates to Background -> Side Panel so late paint candidates
 * stay up to date in the Performance tab.
 */
export function initPerformanceMonitor(): void {
  if (typeof PerformanceObserver === 'undefined') return;
  const supported = PerformanceObserver.supportedEntryTypes ?? [];

  let lastFcp = -1;
  let lastLcp = -1;

  if (supported.includes('paint')) {
    try {
      const paintObserver = new PerformanceObserver((list) => {
        const activationStart = getActivationStart();
        for (const entry of list.getEntries()) {
          if (entry.name !== 'first-contentful-paint') continue;
          const value = Math.max(0, entry.startTime - activationStart);
          if (Math.abs(value - lastFcp) < 0.5) continue;
          lastFcp = value;

          void emitContentEvent({
            kind: 'event',
            channel: 'content->background',
            type: 'PERFORMANCE:VITAL',
            payload: {
              name: 'FCP',
              value,
              timestamp: Date.now(),
            },
          });
        }
      });
      paintObserver.observe({ type: 'paint', buffered: true });
    } catch {
      // Ignore unsupported paint observer configurations
    }
  }

  if (supported.includes('largest-contentful-paint')) {
    try {
      const lcpObserver = new PerformanceObserver((list) => {
        const entries = list.getEntries() as LargestContentfulPaintEntry[];
        if (entries.length === 0) return;
        const latest = entries[entries.length - 1];
        const activationStart = getActivationStart();
        const rawTime = latest.startTime || latest.renderTime || latest.loadTime || 0;
        const value = Math.max(0, rawTime - activationStart);
        if (value <= 0 || Math.abs(value - lastLcp) < 0.5) return;
        lastLcp = value;

        void emitContentEvent({
          kind: 'event',
          channel: 'content->background',
          type: 'PERFORMANCE:VITAL',
          payload: {
            name: 'LCP',
            value,
            element: describeElement(latest.element),
            url: latest.url || undefined,
            size: typeof latest.size === 'number' ? latest.size : undefined,
            timestamp: Date.now(),
          },
        });
      });
      lcpObserver.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {
      // Ignore unsupported LCP observer configurations
    }
  }
}
