import { getUiLanguage, t } from '@shared/uiLanguage';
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
  const good = t('양호', 'Good');
  const cards: MetricCardSpec[] = [
    {
      key: 'ttfb',
      shortLabel: 'TTFB',
      fullLabel: 'Time to First Byte',
      value: metrics.ttfb,
      hint: `${good} ≤ ${METRIC_THRESHOLDS.ttfb.good}ms`,
    },
    {
      key: 'fcp',
      shortLabel: 'FCP',
      fullLabel: 'First Contentful Paint',
      value: metrics.fcp,
      hint: `${good} ≤ ${(METRIC_THRESHOLDS.fcp.good / 1000).toFixed(1)}s`,
    },
    {
      key: 'lcp',
      shortLabel: 'LCP',
      fullLabel: 'Largest Contentful Paint',
      value: metrics.lcp,
      hint: `${good} ≤ ${(METRIC_THRESHOLDS.lcp.good / 1000).toFixed(1)}s`,
      extra: metrics.lcpElement
        ? `${t('요소', 'Element')}: ${metrics.lcpElement}`
        : metrics.lcp === null
          ? t('새로고침 재측정 권장', 'Reload to measure')
          : undefined,
    },
    {
      key: 'dcl',
      shortLabel: 'DCL',
      fullLabel: 'DOMContentLoaded',
      value: metrics.domContentLoaded,
      hint: `${good} ≤ ${(METRIC_THRESHOLDS.dcl.good / 1000).toFixed(1)}s`,
    },
    {
      key: 'load',
      shortLabel: 'Load',
      fullLabel: 'Load Time',
      value: metrics.loadTime,
      hint: `${good} ≤ ${(METRIC_THRESHOLDS.load.good / 1000).toFixed(1)}s`,
    },
  ];

  return (
    <section className="perf-section" aria-label={t('핵심 로딩 지표', 'Core loading metrics')}>
      <div className="perf-section-head">
        <h3>{t('핵심 로딩 지표', 'Core loading metrics')}</h3>
        <span className="perf-section-sub">Navigation · Paint · Web Vitals</span>
      </div>

      <div className="perf-kpi-grid">
        {cards.map((card) => {
          const rating = ratePerformanceMetric(card.key, card.value);
          const percent = computeMetricBarPercent(card.key, card.value);
          const ratingText = getRatingLabel(rating, getUiLanguage());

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
