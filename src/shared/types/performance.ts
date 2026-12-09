export type MetricRating = 'good' | 'needs-improvement' | 'poor' | 'na';

export type CoreMetricKey = 'ttfb' | 'dcl' | 'load' | 'fcp' | 'lcp';

export type ResourceCategory =
  | 'script'
  | 'stylesheet'
  | 'image'
  | 'font'
  | 'fetch-xhr'
  | 'media'
  | 'document'
  | 'other';

export interface PerformanceCoreMetrics {
  ttfb: number | null;
  domContentLoaded: number | null;
  loadTime: number | null;
  fcp: number | null;
  lcp: number | null;
  lcpElement?: string;
  lcpUrl?: string;
  lcpSize?: number;
}

export interface NavigationPhaseBreakdown {
  redirect: number;
  dns: number;
  tcp: number;
  tls: number;
  requestWait: number;
  responseDownload: number;
  domProcessing: number;
  loadEvent: number;
  total: number;
  navigationType: string;
  protocol: string;
  transferSize: number;
  encodedBodySize: number;
  decodedBodySize: number;
}

export interface ResourceTimingEntry {
  id: string;
  name: string;
  displayName: string;
  host: string;
  initiatorType: string;
  category: ResourceCategory;
  startTime: number;
  duration: number;
  transferSize: number;
  encodedBodySize: number;
  decodedBodySize: number;
  cacheStatus: 'network' | 'cached' | 'cross-origin-restricted';
  responseStatus?: number;
  protocol: string;
}

export interface ResourceCategoryBreakdown {
  category: ResourceCategory;
  label: string;
  count: number;
  transferSize: number;
}

export interface ResourceSummary {
  /** Total HTTP requests (main document + sub-resources) */
  totalRequests: number;
  /** Sub-resource entries count from PerformanceResourceTiming */
  resourceCount: number;
  /** Total bytes transferred across document + sub-resources */
  totalTransferSize: number;
  totalEncodedSize: number;
  totalDecodedSize: number;
  cachedCount: number;
  crossOriginRestrictedCount: number;
  byCategory: ResourceCategoryBreakdown[];
  /** Top 10 slowest sub-resources sorted by duration descending */
  slowestResources: ResourceTimingEntry[];
}

export interface PerformanceSnapshot {
  tabId: number;
  url: string;
  title: string;
  readyState: DocumentReadyState;
  metrics: PerformanceCoreMetrics;
  navigation: NavigationPhaseBreakdown | null;
  resources: ResourceSummary;
  collectedAt: number;
  remeasured?: boolean;
}
