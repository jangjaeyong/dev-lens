import type {
  CoreMetricKey,
  PerformanceCoreMetrics,
} from '@shared/types/performance';
import {
  METRIC_THRESHOLDS,
  computeMetricBarPercent,
  formatDurationMs,
  getRatingLabel,
  ratePerformanceMetric,
} from '@shared/utils/performanceUtils';

interface CoreMetricsSectionProps {
  metrics: PerformanceCoreMetrics;
}

interface MetricCardSpec {
  key: CoreMetricKey;
  shortLabel: string;
  fullLabel: string;
  value: number | null;
  hint: string;
  extra?: string;
}

export function CoreMetricsSection({ metrics }: CoreMetricsSectionProps) {
  const cards: MetricCardSpec[] = [
    {
      key: 'ttfb',
      shortLabel: 'TTFB',
      fullLabel: 'Time to First Byte',
      value: metrics.ttfb,
      hint: `양호 ≤ ${METRIC_THRESHOLDS.ttfb.good}ms`,
    },
    {
      key: 'fcp',
      shortLabel: 'FCP',
      fullLabel: 'First Contentful Paint',
      value: metrics.fcp,
      hint: `양호 ≤ ${(METRIC_THRESHOLDS.fcp.good / 1000).toFixed(1)}s`,
    },
    {
      key: 'lcp',
      shortLabel: 'LCP',
      fullLabel: 'Largest Contentful Paint',
      value: metrics.lcp,
      hint: `양호 ≤ ${(METRIC_THRESHOLDS.lcp.good / 1000).toFixed(1)}s`,
      extra: metrics.lcpElement
        ? `요소: ${metrics.lcpElement}`
        : metrics.lcp === null
          ? '새로고침 재측정 권장'
          : undefined,
    },
    {
      key: 'dcl',
      shortLabel: 'DCL',
      fullLabel: 'DOMContentLoaded',
      value: metrics.domContentLoaded,
      hint: `양호 ≤ ${(METRIC_THRESHOLDS.dcl.good / 1000).toFixed(1)}s`,
    },
    {
      key: 'load',
      shortLabel: 'Load',
      fullLabel: 'Load Time',
      value: metrics.loadTime,
      hint: `양호 ≤ ${(METRIC_THRESHOLDS.load.good / 1000).toFixed(1)}s`,
    },
  ];

  return (
    <section className="perf-section" aria-label="Core Loading Metrics">
      <div className="perf-section-head">
        <h3>핵심 로딩 지표</h3>
        <span className="perf-section-sub">Navigation · Paint · Web Vitals</span>
      </div>

      <div className="perf-kpi-grid">
        {cards.map((card) => {
          const rating = ratePerformanceMetric(card.key, card.value);
          const percent = computeMetricBarPercent(card.key, card.value);
          const ratingText = getRatingLabel(rating);

          return (
            <article
              key={card.key}
              className={`perf-kpi-card rating-${rating}`}
              title={`${card.fullLabel} (${card.hint})`}
            >
              <div className="perf-kpi-top">
                <span className="perf-kpi-abbr">{card.shortLabel}</span>
                <span className={`perf-rating-pill pill-${rating}`}>
                  {ratingText}
                </span>
              </div>

              <div className="perf-kpi-value">{formatDurationMs(card.value)}</div>
              <div className="perf-kpi-name">{card.fullLabel}</div>

              <div className="perf-kpi-track" aria-hidden="true">
                <div
                  className={`perf-kpi-fill fill-${rating}`}
                  style={{ width: `${percent}%` }}
                />
              </div>

              <div
                className="perf-kpi-foot"
                title={card.extra ?? card.hint}
              >
                {card.extra ?? card.hint}
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
