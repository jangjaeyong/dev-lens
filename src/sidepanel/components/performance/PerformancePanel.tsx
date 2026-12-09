import type { TabContext } from '@shared/types/tab';
import { buildPerformanceAuditPrompt } from '@shared/utils/aiPrompts';
import type { useAiAssistant } from '../../hooks/useAiAssistant';
import type { usePerformanceInspector } from '../../hooks/usePerformanceInspector';
import { CoreMetricsSection } from './CoreMetricsSection';
import { NavigationTimeline } from './NavigationTimeline';
import { ResourceSummarySection } from './ResourceSummarySection';

type PerformanceInspectorState = ReturnType<typeof usePerformanceInspector>;
type AiAssistantState = ReturnType<typeof useAiAssistant>;

interface PerformancePanelProps {
  activeTab: TabContext | null;
  connected: boolean;
  inspector: PerformanceInspectorState;
  ai: AiAssistantState;
}

function formatClockTime(ts?: number): string {
  if (!ts) return '--:--:--';
  return new Date(ts).toLocaleTimeString();
}

export function PerformancePanel({
  activeTab,
  connected,
  inspector,
  ai,
}: PerformancePanelProps) {
  const {
    snapshot,
    isLoading,
    isRemeasuring,
    statusMessage,
    bypassCache,
    setBypassCache,
    error,
    clearError,
    collect,
    remeasure,
  } = inspector;

  const isInspectable = Boolean(activeTab?.isInspectable);
  const busy = isLoading || isRemeasuring;

  return (
    <div className="perf-panel">
      {/* Action Toolbar */}
      <div className="perf-toolbar">
        <div className="perf-toolbar-left">
          <button
            type="button"
            className="perf-remeasure-btn"
            disabled={!connected || !isInspectable || busy}
            onClick={() => void remeasure()}
            title="현재 탭을 새로고침한 뒤 Navigation·Paint·Resource 지표를 다시 측정합니다"
          >
            <span>
              {isRemeasuring ? '⟳ 재측정 중...' : '↻ 새로고침 후 재측정'}
            </span>
          </button>

          <button
            type="button"
            className="net-tool-btn"
            disabled={!connected || !isInspectable || busy}
            onClick={() => void collect()}
            title="새로고침 없이 현재 페이지의 최신 성능 데이터를 다시 읽어옵니다"
          >
            갱신
          </button>

          <label
            className="net-preserve-toggle"
            title="체크 시 재측정할 때 브라우저 캐시를 무시(Hard Reload)합니다"
          >
            <input
              type="checkbox"
              checked={bypassCache}
              disabled={busy}
              onChange={(e) => setBypassCache(e.target.checked)}
            />
            <span>캐시 무시</span>
          </label>

          {snapshot && (
            <button
              type="button"
              className="ai-trigger-btn"
              disabled={busy}
              onClick={() => {
                const built = buildPerformanceAuditPrompt(
                  snapshot,
                  ai.promptOptions,
                );
                void ai.runBuiltPrompt(built);
              }}
              title="현재 측정된 Core Web Vitals, Navigation Timing, 느린 리소스를 AI로 분석해 최적화 방안을 제안합니다"
            >
              <span aria-hidden="true">✦</span>
              <span>AI 최적화</span>
            </button>
          )}
        </div>

        <span className="perf-time-meta" title="마지막 성능 측정 시각">
          {snapshot ? formatClockTime(snapshot.collectedAt) : '--:--:--'}
        </span>
      </div>

      {/* Live Status Banner */}
      {statusMessage && (
        <div className="net-banner banner-info" role="status" aria-live="polite">
          <span className="perf-spinner" aria-hidden="true" />
          <span className="net-banner-text">{statusMessage}</span>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{error}</span>
          <div className="stg-banner-actions">
            <button
              type="button"
              className="net-banner-retry"
              onClick={() => void collect()}
              disabled={busy}
            >
              재시도
            </button>
            <button
              type="button"
              className="stg-banner-close"
              onClick={clearError}
              aria-label="Dismiss error"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="perf-body">
        {!connected ? (
          <div className="net-empty-state">
            <div className="net-empty-title">확장 프로그램 연결 대기 중</div>
            <p className="net-empty-desc">
              Background Service Worker와 연결되면 현재 탭의 성능 지표를 자동으로
              분석합니다.
            </p>
          </div>
        ) : !isInspectable ? (
          <div className="net-empty-state">
            <div className="net-empty-title">
              이 페이지의 성능 지표는 측정할 수 없습니다
            </div>
            <p className="net-empty-desc">
              <code>chrome://</code>, 새 탭, Chrome Web Store 등 브라우저 보호
              페이지에서는 성능 데이터를 수집할 수 없습니다. 일반{' '}
              <code>http://</code> 또는 <code>https://</code> 웹페이지로 이동하세요.
            </p>
          </div>
        ) : isLoading && !snapshot ? (
          <div className="net-empty-state">
            <div className="net-empty-title">성능 데이터 수집 중...</div>
            <p className="net-empty-desc">
              Navigation Timing, Paint Timing(FCP/LCP), Resource Timing 항목을
              불러오고 있습니다.
            </p>
          </div>
        ) : !snapshot ? (
          <div className="net-empty-state">
            <div className="net-empty-title">성능 측정 준비 완료</div>
            <p className="net-empty-desc">
              상단의 <strong>새로고침 후 재측정</strong> 버튼을 눌러 현재 페이지의
              로딩 성능을 분석하세요.
            </p>
          </div>
        ) : (
          <div className="perf-content-stack">
            {snapshot.remeasured && (
              <div className="perf-remeasured-strip">
                <span className="perf-verified-dot" />
                <span>
                  새로고침 후 재측정 완료 ({formatClockTime(snapshot.collectedAt)})
                </span>
              </div>
            )}

            <CoreMetricsSection metrics={snapshot.metrics} />
            <NavigationTimeline navigation={snapshot.navigation} />
            <ResourceSummarySection resources={snapshot.resources} />
          </div>
        )}
      </div>
    </div>
  );
}
