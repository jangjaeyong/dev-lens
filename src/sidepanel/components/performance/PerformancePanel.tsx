import { getUiLanguage, t, uiMessage } from '@shared/uiLanguage';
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
  return new Date(ts).toLocaleTimeString(getUiLanguage());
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
            title={t('현재 탭을 새로고침한 뒤 Navigation·Paint·Resource 지표를 다시 측정합니다', 'Reload the tab and measure navigation, paint, and resource timings again')}
          >
            <span>
              {isRemeasuring ? t('⟳ 재측정 중...', '⟳ Measuring…') : t('↻ 새로고침 후 재측정', '↻ Reload and measure')}
            </span>
          </button>

          <button
            type="button"
            className="net-tool-btn"
            disabled={!connected || !isInspectable || busy}
            onClick={() => void collect()}
            title={t('새로고침 없이 현재 페이지의 최신 성능 데이터를 다시 읽어옵니다', 'Read the latest performance data from the current page')}
          >
            {t('갱신', 'Refresh')}
          </button>

          <label
            className="net-preserve-toggle"
            title={t('체크 시 재측정할 때 브라우저 캐시를 무시(Hard Reload)합니다', 'Bypass the browser cache when reloading to measure')}
          >
            <input
              type="checkbox"
              checked={bypassCache}
              disabled={busy}
              onChange={(e) => setBypassCache(e.target.checked)}
            />
            <span>{t('캐시 무시', 'Bypass cache')}</span>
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
              title={t('현재 측정된 Core Web Vitals, Navigation Timing, 느린 리소스를 AI로 분석해 최적화 방안을 제안합니다', 'Ask AI to suggest improvements based on Core Web Vitals, Navigation Timing, and slow resources')}
            >
              <span aria-hidden="true">✦</span>
              <span>{t('AI 최적화', 'AI audit')}</span>
            </button>
          )}
        </div>

        <span className="perf-time-meta" title={t('마지막 성능 측정 시각', 'Last measurement time')}>
          {snapshot ? formatClockTime(snapshot.collectedAt) : '--:--:--'}
        </span>
      </div>

      {/* Live Status Banner */}
      {statusMessage && (
        <div className="net-banner banner-info" role="status" aria-live="polite">
          <span className="perf-spinner" aria-hidden="true" />
          <span className="net-banner-text">{uiMessage(statusMessage)}</span>
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{uiMessage(error)}</span>
          <div className="stg-banner-actions">
            <button
              type="button"
              className="net-banner-retry"
              onClick={() => void collect()}
              disabled={busy}
            >
              {t('재시도', 'Retry')}
            </button>
            <button
              type="button"
              className="stg-banner-close"
              onClick={clearError}
              aria-label={t('오류 닫기', 'Dismiss error')}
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
            <div className="net-empty-title">{t('확장 프로그램 연결 대기 중', 'Waiting for the extension to connect')}</div>
            <p className="net-empty-desc">
              {t('Background Service Worker와 연결되면 현재 탭의 성능 지표를 자동으로 분석합니다.',
                'Metrics for this tab will appear when the background service worker connects.')}
            </p>
          </div>
        ) : !isInspectable ? (
          <div className="net-empty-state">
            <div className="net-empty-title">
              {t('이 페이지의 성능 지표는 측정할 수 없습니다', 'Performance metrics are unavailable for this page')}
            </div>
            <p className="net-empty-desc">
              {t('chrome://, 새 탭, Chrome Web Store 등 브라우저 보호 페이지에서는 성능 데이터를 수집할 수 없습니다.',
                'Performance data is unavailable on protected pages such as chrome:// URLs, new tabs, and the Chrome Web Store.')} {' '}
              {t('일반 HTTP 또는 HTTPS 웹페이지로 이동하세요.', 'Open an HTTP or HTTPS page.')}
            </p>
          </div>
        ) : isLoading && !snapshot ? (
          <div className="net-empty-state">
            <div className="net-empty-title">{t('성능 데이터 수집 중...', 'Collecting performance data…')}</div>
            <p className="net-empty-desc">
              {t('Navigation Timing, Paint Timing(FCP/LCP), Resource Timing 항목을 불러오고 있습니다.',
                'Reading Navigation Timing, Paint Timing (FCP/LCP), and Resource Timing entries.')}
            </p>
          </div>
        ) : !snapshot ? (
          <div className="net-empty-state">
            <div className="net-empty-title">{t('성능 측정 준비 완료', 'Ready to measure performance')}</div>
            <p className="net-empty-desc">
              {t('상단의 ', 'Select ')}<strong>{t('새로고침 후 재측정', 'Reload and measure')}</strong>
              {t(' 버튼을 눌러 현재 페이지의 로딩 성능을 분석하세요.', ' to analyze loading performance for this page.')}
            </p>
          </div>
        ) : (
          <div className="perf-content-stack">
            {snapshot.remeasured && (
              <div className="perf-remeasured-strip">
                <span className="perf-verified-dot" />
                <span>
                  {t('새로고침 후 재측정 완료', 'Measurement complete after reload')} ({formatClockTime(snapshot.collectedAt)})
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
