import { useState } from 'react';
import type {
  ResourceCategory,
  ResourceSummary,
  ResourceTimingEntry,
} from '@shared/types/performance';
import {
  RESOURCE_CATEGORY_LABELS,
  formatDurationMs,
  formatTransferBytes,
} from '@shared/utils/performanceUtils';

interface ResourceSummarySectionProps {
  resources: ResourceSummary;
}

const CATEGORY_COLORS: Record<ResourceCategory, string> = {
  script: '#fbbf24',
  stylesheet: '#38bdf8',
  image: '#34d399',
  font: '#c084fc',
  'fetch-xhr': '#818cf8',
  media: '#f472b6',
  document: '#60a5fa',
  other: '#94a3b8',
};

function getSlowDurationClass(durationMs: number): string {
  if (durationMs >= 1000) return 'dur-poor';
  if (durationMs >= 300) return 'dur-warn';
  return 'dur-ok';
}

function formatResourceSizeLabel(item: ResourceTimingEntry): {
  text: string;
  muted: boolean;
  title: string;
} {
  if (item.transferSize > 0) {
    return {
      text: formatTransferBytes(item.transferSize),
      muted: false,
      title: `전송 크기 ${formatTransferBytes(item.transferSize)} (디코딩 ${formatTransferBytes(item.decodedBodySize)})`,
    };
  }
  if (item.cacheStatus === 'cached') {
    return {
      text: 'Cache',
      muted: true,
      title: `브라우저 캐시 사용 (디코딩 크기 ${formatTransferBytes(item.decodedBodySize)})`,
    };
  }
  return {
    text: 'TAO 제한',
    muted: true,
    title: 'Cross-Origin 리소스 (Timing-Allow-Origin 헤더 미제공으로 전송 크기 비공개)',
  };
}

export function ResourceSummarySection({
  resources,
}: ResourceSummarySectionProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const maxSlowDuration = Math.max(
    1,
    resources.slowestResources[0]?.duration ?? 1,
  );

  const totalCategorySize = resources.byCategory.reduce(
    (sum, item) => sum + item.transferSize,
    0,
  );
  const useCountBasis = totalCategorySize <= 0;
  const totalCategoryBasis = Math.max(
    1,
    useCountBasis ? resources.totalRequests : totalCategorySize,
  );

  const handleCopyUrl = async (item: ResourceTimingEntry) => {
    try {
      await navigator.clipboard.writeText(item.name);
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === item.id ? null : curr));
      }, 1400);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <>
      {/* Resource Overview Summary */}
      <section className="perf-section" aria-label="Page Resource Summary">
        <div className="perf-section-head">
          <h3>페이지 리소스 요약</h3>
          <span className="perf-section-sub">Resource Timing API</span>
        </div>

        <div className="perf-summary-grid">
          <div className="perf-stat-card">
            <span className="perf-stat-label">총 요청 수</span>
            <span className="perf-stat-value">
              {resources.totalRequests.toLocaleString()}
              <span className="perf-stat-unit">건</span>
            </span>
            <span className="perf-stat-sub">
              문서 {resources.totalRequests - resources.resourceCount} + 리소스{' '}
              {resources.resourceCount}
              {resources.cachedCount > 0 ? ` · 캐시 ${resources.cachedCount}` : ''}
            </span>
          </div>

          <div className="perf-stat-card">
            <span className="perf-stat-label">총 전송 크기</span>
            <span className="perf-stat-value">
              {formatTransferBytes(resources.totalTransferSize)}
            </span>
            <span className="perf-stat-sub">
              디코딩 {formatTransferBytes(resources.totalDecodedSize)}
              {resources.crossOriginRestrictedCount > 0
                ? ` · TAO 비공개 ${resources.crossOriginRestrictedCount}건`
                : ''}
            </span>
          </div>
        </div>

        {resources.byCategory.length > 0 && (
          <div className="perf-cat-card">
            <div className="perf-cat-bar" aria-label="Resource distribution by type">
              {resources.byCategory.map((cat) => {
                const basis = useCountBasis ? cat.count : cat.transferSize;
                if (basis <= 0) return null;
                const pct = Math.max(3, (basis / totalCategoryBasis) * 100);
                return (
                  <div
                    key={cat.category}
                    className="perf-cat-seg"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: CATEGORY_COLORS[cat.category],
                    }}
                    title={`${cat.label}: ${cat.count}건 · ${formatTransferBytes(cat.transferSize)}`}
                  />
                );
              })}
            </div>

            <div className="perf-cat-chips">
              {resources.byCategory.map((cat) => (
                <span key={cat.category} className="perf-cat-chip">
                  <span
                    className="perf-phase-dot"
                    style={{ backgroundColor: CATEGORY_COLORS[cat.category] }}
                  />
                  <span className="perf-cat-name">{cat.label}</span>
                  <span className="perf-cat-meta">
                    {cat.count}건
                    {cat.transferSize > 0
                      ? ` · ${formatTransferBytes(cat.transferSize)}`
                      : ''}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Top 10 Slowest Resources */}
      <section className="perf-section" aria-label="Top 10 Slowest Resources">
        <div className="perf-section-head">
          <h3>느린 리소스 TOP 10</h3>
          <span className="perf-section-sub">로딩 시간(Duration) 기준 상위</span>
        </div>

        {resources.slowestResources.length === 0 ? (
          <div className="perf-empty-box">
            수집된 하위 리소스 타이밍 항목이 없습니다.
          </div>
        ) : (
          <div className="perf-slow-list">
            {resources.slowestResources.map((item, idx) => {
              const isExpanded = expandedId === item.id;
              const barPct = Math.max(
                4,
                Math.min(100, (item.duration / maxSlowDuration) * 100),
              );
              const durClass = getSlowDurationClass(item.duration);
              const sizeInfo = formatResourceSizeLabel(item);

              return (
                <div
                  key={item.id}
                  className={`perf-slow-item ${isExpanded ? 'is-expanded' : ''}`}
                >
                  <button
                    type="button"
                    className="perf-slow-row"
                    onClick={() =>
                      setExpandedId((prev) => (prev === item.id ? null : item.id))
                    }
                    title={item.name}
                  >
                    <span className="perf-rank-badge">#{idx + 1}</span>

                    <span
                      className="perf-res-type"
                      style={{
                        borderColor: `${CATEGORY_COLORS[item.category]}55`,
                        color: CATEGORY_COLORS[item.category],
                      }}
                    >
                      {RESOURCE_CATEGORY_LABELS[item.category]}
                    </span>

                    <div className="perf-res-main">
                      <span className="perf-res-name">{item.displayName}</span>
                      <span className="perf-res-host">
                        {item.host || item.initiatorType}
                        {item.responseStatus ? ` · ${item.responseStatus}` : ''}
                      </span>
                    </div>

                    <div className="perf-res-metrics">
                      <span className={`perf-res-dur ${durClass}`}>
                        {formatDurationMs(item.duration)}
                      </span>
                      <span
                        className={`perf-res-size ${sizeInfo.muted ? 'is-muted' : ''}`}
                        title={sizeInfo.title}
                      >
                        {sizeInfo.text}
                      </span>
                    </div>
                  </button>

                  <div className="perf-slow-bar-track" aria-hidden="true">
                    <div
                      className={`perf-slow-bar-fill ${durClass}`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>

                  {isExpanded && (
                    <div className="perf-slow-detail">
                      <div className="perf-detail-url-row">
                        <code className="perf-detail-url">{item.name}</code>
                        <button
                          type="button"
                          className="stg-btn stg-btn-secondary stg-btn-xs"
                          onClick={() => void handleCopyUrl(item)}
                        >
                          {copiedId === item.id ? '복사됨 ✓' : 'URL 복사'}
                        </button>
                      </div>
                      <div className="perf-detail-meta">
                        <span>시작: {formatDurationMs(item.startTime)}</span>
                        <span>Initiator: {item.initiatorType}</span>
                        {item.protocol && <span>프로토콜: {item.protocol}</span>}
                        {item.decodedBodySize > 0 && (
                          <span>
                            디코딩: {formatTransferBytes(item.decodedBodySize)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
}
