import type {
  CoreMetricKey,
  MetricRating,
  ResourceCategory,
} from '../types/performance';

/**
 * Standard Google Web Vitals & Navigation Timing thresholds (in milliseconds).
 */
export const METRIC_THRESHOLDS: Record<
  CoreMetricKey,
  { good: number; poor: number; scaleMax: number }
> = {
  ttfb: { good: 800, poor: 1800, scaleMax: 2400 },
  fcp: { good: 1800, poor: 3000, scaleMax: 4000 },
  lcp: { good: 2500, poor: 4000, scaleMax: 5200 },
  dcl: { good: 1500, poor: 3000, scaleMax: 4500 },
  load: { good: 3000, poor: 6000, scaleMax: 8000 },
};

export function ratePerformanceMetric(
  metric: CoreMetricKey,
  value: number | null | undefined,
): MetricRating {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return 'na';
  }
  const threshold = METRIC_THRESHOLDS[metric];
  if (value <= threshold.good) return 'good';
  if (value <= threshold.poor) return 'needs-improvement';
  return 'poor';
}

export function getRatingLabel(rating: MetricRating, language: 'ko' | 'en' = 'ko'): string {
  switch (rating) {
    case 'good':
      return language === 'ko' ? '양호' : 'Good';
    case 'needs-improvement':
      return language === 'ko' ? '개선 필요' : 'Needs improvement';
    case 'poor':
      return language === 'ko' ? '느림' : 'Poor';
    case 'na':
    default:
      return language === 'ko' ? '미측정' : 'Not measured';
  }
}

export function computeMetricBarPercent(
  metric: CoreMetricKey,
  value: number | null | undefined,
): number {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  const max = METRIC_THRESHOLDS[metric].scaleMax;
  return Math.min(100, Math.max(4, Math.round((value / max) * 100)));
}

export function formatDurationMs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) {
    return '—';
  }
  if (value < 10) {
    return `${value.toFixed(1)} ms`;
  }
  if (value < 1000) {
    return `${Math.round(value)} ms`;
  }
  return `${(value / 1000).toFixed(2)} s`;
}

export function formatTransferBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const RESOURCE_CATEGORY_LABELS: Record<ResourceCategory, string> = {
  script: 'JS',
  stylesheet: 'CSS',
  image: 'Img',
  font: 'Font',
  'fetch-xhr': 'XHR/Fetch',
  media: 'Media',
  document: 'Doc',
  other: 'Other',
};

export function classifyResourceCategory(
  initiatorType: string,
  url: string,
): ResourceCategory {
  const type = initiatorType.toLowerCase();
  const cleanUrl = url.split('?')[0].split('#')[0].toLowerCase();

  if (type === 'script') return 'script';
  if (type === 'fetch' || type === 'xmlhttprequest' || type === 'beacon') {
    return 'fetch-xhr';
  }
  if (type === 'img' || type === 'image' || type === 'input') return 'image';
  if (type === 'video' || type === 'audio') return 'media';
  if (type === 'iframe' || type === 'frame' || type === 'navigation') {
    return 'document';
  }

  // Disambiguate link / css / other by file extension
  if (/\.(woff2?|ttf|otf|eot)$/.test(cleanUrl)) return 'font';
  if (/\.css$/.test(cleanUrl)) return 'stylesheet';
  if (/\.(m?js|cjs)$/.test(cleanUrl)) return 'script';
  if (/\.(png|jpe?g|gif|webp|avif|svg|ico|bmp)$/.test(cleanUrl)) return 'image';
  if (/\.(mp4|webm|ogg|mp3|wav|m4a|m3u8)$/.test(cleanUrl)) return 'media';

  if (type === 'css' || type === 'link') return 'stylesheet';
  return 'other';
}

export function extractResourceDisplay(rawUrl: string): {
  displayName: string;
  host: string;
} {
  if (!rawUrl) {
    return { displayName: '(empty)', host: '' };
  }
  if (rawUrl.startsWith('data:')) {
    const mimeMatch = /^data:([^;,]+)/.exec(rawUrl);
    return {
      displayName: mimeMatch ? `data:${mimeMatch[1]}` : 'data:URI',
      host: 'inline',
    };
  }
  try {
    const parsed = new URL(rawUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const tail = segments[segments.length - 1] ?? '/';
    const querySuffix = parsed.search
      ? parsed.search.length > 36
        ? `${parsed.search.slice(0, 36)}…`
        : parsed.search
      : '';
    return {
      displayName: `${tail}${querySuffix}`,
      host: parsed.host,
    };
  } catch {
    return {
      displayName: rawUrl.slice(0, 60),
      host: '',
    };
  }
}
