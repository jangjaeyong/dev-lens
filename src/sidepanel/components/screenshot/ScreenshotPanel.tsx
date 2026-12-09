import { useEffect, useState } from 'react';
import type { ScreenshotProgressEvent } from '@shared/types/screenshot';
import type { TabContext } from '@shared/types/tab';
import {
  formatDurationMs,
  formatTransferBytes,
} from '@shared/utils/performanceUtils';
import type { useScreenshotCapture } from '../../hooks/useScreenshotCapture';

type ScreenshotCaptureState = ReturnType<typeof useScreenshotCapture>;

interface ScreenshotPanelProps {
  activeTab: TabContext | null;
  connected: boolean;
  capture: ScreenshotCaptureState;
}

type PreviewZoomMode = 'fit' | 'actual' | 'custom';

function computeProgressPercent(progress: ScreenshotProgressEvent | null): number {
  if (!progress) return 0;
  switch (progress.stage) {
    case 'preparing':
      return 8;
    case 'capturing': {
      const total = Math.max(1, progress.total);
      const ratio = Math.min(1, progress.current / total);
      return Math.round(12 + ratio * 72);
    }
    case 'restoring':
      return 88;
    case 'stitching':
      return 94;
    case 'done':
      return 100;
    default:
      return 0;
  }
}

function getStageLabel(stage?: ScreenshotProgressEvent['stage']): string {
  switch (stage) {
    case 'preparing':
      return '준비 중';
    case 'capturing':
      return '분할 캡처 중';
    case 'restoring':
      return '페이지 복원 중';
    case 'stitching':
      return '고해상도 병합 중';
    case 'done':
      return '완료';
    case 'cancelled':
      return '취소됨';
    default:
      return '진행 중';
  }
}

export function ScreenshotPanel({
  activeTab,
  connected,
  capture,
}: ScreenshotPanelProps) {
  const [zoomMode, setZoomMode] = useState<PreviewZoomMode>('fit');
  const [customZoom, setCustomZoom] = useState(100);

  const {
    captureResult,
    previewUrl,
    isCapturing,
    capturingMode,
    progress,
    hideFixedElements,
    setHideFixedElements,
    error,
    statusNotice,
    clearError,
    clearNotice,
    captureFullPage,
    captureViewport,
    cancelCapture,
    downloadPng,
    openInNewTab,
    clearCapture,
  } = capture;

  const isInspectable = Boolean(activeTab?.isInspectable);
  const progressPct = computeProgressPercent(progress);

  // Reset zoom mode to Fit whenever a new capture arrives
  useEffect(() => {
    setZoomMode('fit');
    setCustomZoom(100);
  }, [captureResult?.captureId]);

  const handleZoomIn = () => {
    const base = zoomMode === 'fit' ? 100 : customZoom;
    const next = Math.min(200, base + 25);
    setCustomZoom(next);
    setZoomMode('custom');
  };

  const handleZoomOut = () => {
    const base = zoomMode === 'fit' ? 100 : customZoom;
    const next = Math.max(25, base - 25);
    setCustomZoom(next);
    setZoomMode('custom');
  };

  const imageWidthStyle =
    zoomMode === 'fit'
      ? { width: '100%', height: 'auto' }
      : zoomMode === 'actual'
        ? {
            width: captureResult ? `${captureResult.cssWidth}px` : 'auto',
            height: 'auto',
          }
        : {
            width: captureResult
              ? `${Math.round((captureResult.cssWidth * customZoom) / 100)}px`
              : `${customZoom}%`,
            height: 'auto',
          };

  const dprLabel = captureResult
    ? Number.isInteger(captureResult.devicePixelRatio)
      ? `${captureResult.devicePixelRatio}x`
      : `${captureResult.devicePixelRatio.toFixed(2)}x`
    : '';

  return (
    <div className="cap-panel">
      {/* Action Toolbar */}
      <div className="cap-toolbar">
        <div className="cap-toolbar-left">
          <button
            type="button"
            className="cap-primary-btn"
            disabled={!connected || !isInspectable || isCapturing}
            onClick={() => void captureFullPage()}
            title="웹페이지를 끝까지 자동 스크롤하며 분할 캡처 후 하나의 고해상도 PNG로 병합합니다"
          >
            <span>
              {isCapturing && capturingMode === 'full-page'
                ? '⟳ 전체 캡처 중...'
                : '전체 화면 캡처'}
            </span>
          </button>

          <button
            type="button"
            className="net-tool-btn"
            disabled={!connected || !isInspectable || isCapturing}
            onClick={() => void captureViewport()}
            title="스크롤 없이 현재 화면(Viewport)만 즉시 캡처합니다"
          >
            {isCapturing && capturingMode === 'viewport'
              ? '캡처 중...'
              : '현재 화면만'}
          </button>

          {isCapturing && (
            <button
              type="button"
              className="stg-btn stg-btn-danger stg-btn-xs"
              onClick={() => void cancelCapture()}
              title="진행 중인 캡처를 중지하고 페이지를 원래 상태로 복원합니다"
            >
              취소
            </button>
          )}
        </div>
      </div>

      {/* Fixed / Sticky Handling Option Bar */}
      <div className="cap-options-bar">
        <label
          className="cap-option-check"
          title="스크롤 캡처 중 position:fixed 헤더는 첫 화면에만 유지하고 이후 영역에서는 임시 숨김 처리하며, position:sticky 요소는 원래 위치에 한 번만 렌더링되도록 임시 조정합니다"
        >
          <input
            type="checkbox"
            checked={hideFixedElements}
            disabled={isCapturing}
            onChange={(e) => setHideFixedElements(e.target.checked)}
          />
          <span>고정 헤더(fixed / sticky) 중복 방지</span>
        </label>
        <span className="cap-option-hint">Offscreen Canvas 병합</span>
      </div>

      {/* Live Progress Strip */}
      {isCapturing && progress && (
        <div className="cap-progress-card" role="status" aria-live="polite">
          <div className="cap-progress-head">
            <span className="cap-progress-stage">
              <span className="perf-spinner" aria-hidden="true" />
              <strong>{getStageLabel(progress.stage)}</strong>
              {progress.stage === 'capturing' && progress.total > 0 && (
                <span className="cap-progress-count">
                  ({progress.current} / {progress.total})
                </span>
              )}
            </span>
            <span className="cap-progress-pct">{progressPct}%</span>
          </div>
          <div className="cap-progress-track" aria-hidden="true">
            <div
              className="cap-progress-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>
          {progress.message && (
            <div className="cap-progress-msg">{progress.message}</div>
          )}
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{error}</span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={clearError}
            aria-label="Dismiss error"
          >
            ✕
          </button>
        </div>
      )}

      {/* Warning Banner (e.g., infinite scroll cap or downscale) */}
      {!error && captureResult?.warning && (
        <div className="net-banner banner-warn" role="status">
          <span className="net-banner-text">{captureResult.warning}</span>
        </div>
      )}

      {/* Status Notice Banner */}
      {!error && statusNotice && (
        <div className="net-banner banner-verified" role="status" aria-live="polite">
          <span className="net-banner-text">{statusNotice}</span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={clearNotice}
            aria-label="Dismiss notice"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <div className="cap-body">
        {!connected ? (
          <div className="net-empty-state">
            <div className="net-empty-title">확장 프로그램 연결 대기 중</div>
            <p className="net-empty-desc">
              Background Service Worker와 연결되면 현재 탭을 전체 화면으로 캡처할
              수 있습니다.
            </p>
          </div>
        ) : !isInspectable && !captureResult ? (
          <div className="net-empty-state">
            <div className="net-empty-title">
              이 페이지는 캡처할 수 없습니다
            </div>
            <p className="net-empty-desc">
              <code>chrome://</code>, 새 탭, Chrome Web Store 등 브라우저 보호
              페이지에서는 스크롤 제어 및 화면 캡처 API를 실행할 수 없습니다. 일반{' '}
              <code>http://</code> 또는 <code>https://</code> 웹페이지로 이동하세요.
            </p>
          </div>
        ) : captureResult && previewUrl ? (
          <div className="cap-preview-workspace">
            {/* Capture Metadata Badges */}
            <div className="cap-meta-strip">
              <div className="cap-meta-chips">
                <span className="cap-meta-pill" title="최종 병합된 PNG 해상도 (물리 픽셀)">
                  {captureResult.width.toLocaleString()} ×{' '}
                  {captureResult.height.toLocaleString()} px
                </span>
                <span className="cap-meta-pill" title="PNG 파일 크기">
                  {formatTransferBytes(captureResult.byteSize)}
                </span>
                <span className="cap-meta-pill" title="디스플레이 픽셀 밀도 (DPR)">
                  DPR {dprLabel}
                </span>
                <span className="cap-meta-pill" title="분할 캡처 후 병합된 영역 수">
                  {captureResult.mode === 'full-page'
                    ? `${captureResult.sliceCount}영역 병합`
                    : '현재 화면'}
                </span>
                {(captureResult.fixedHiddenCount > 0 ||
                  captureResult.stickyAdjustedCount > 0) && (
                  <span
                    className="cap-meta-pill cap-pill-accent"
                    title="중복 캡처 방지를 위해 캡처 중 임시 조정 후 복원된 고정/스티키 요소 수"
                  >
                    fixed {captureResult.fixedHiddenCount} · sticky{' '}
                    {captureResult.stickyAdjustedCount} 처리
                  </span>
                )}
                <span className="cap-meta-pill" title="캡처 및 병합 총 소요 시간">
                  {formatDurationMs(captureResult.durationMs)}
                </span>
              </div>
            </div>

            {/* Preview Controls & Download Bar */}
            <div className="cap-preview-bar">
              <div className="cap-zoom-group" role="group" aria-label="Preview zoom">
                <button
                  type="button"
                  className={`cap-zoom-btn ${zoomMode === 'fit' ? 'active' : ''}`}
                  onClick={() => setZoomMode('fit')}
                >
                  폭 맞춤
                </button>
                <button
                  type="button"
                  className={`cap-zoom-btn ${zoomMode === 'actual' ? 'active' : ''}`}
                  onClick={() => {
                    setZoomMode('actual');
                    setCustomZoom(100);
                  }}
                >
                  100%
                </button>
                <button
                  type="button"
                  className="cap-zoom-btn"
                  onClick={handleZoomOut}
                  aria-label="Zoom out"
                  title="축소"
                >
                  −
                </button>
                <button
                  type="button"
                  className="cap-zoom-btn"
                  onClick={handleZoomIn}
                  aria-label="Zoom in"
                  title="확대"
                >
                  +
                </button>
              </div>

              <div className="cap-preview-actions">
                <button
                  type="button"
                  className="net-tool-btn"
                  onClick={openInNewTab}
                  title="병합된 원본 고해상도 이미지를 새 탭에서 열기"
                >
                  새 탭
                </button>
                <button
                  type="button"
                  className="net-tool-btn"
                  onClick={clearCapture}
                  disabled={isCapturing}
                  title="미리보기 초기화"
                >
                  지우기
                </button>
                <button
                  type="button"
                  className="cap-download-btn"
                  onClick={downloadPng}
                  title="병합된 고해상도 이미지를 PNG 파일로 저장합니다"
                >
                  ⬇ PNG 다운로드
                </button>
              </div>
            </div>

            {/* Scrollable High-Res Preview Frame */}
            <div className="cap-preview-viewport">
              <div className="cap-preview-canvas-wrap">
                <img
                  src={previewUrl}
                  alt={captureResult.title || 'Full-page screenshot preview'}
                  className="cap-preview-img"
                  style={imageWidthStyle}
                  onClick={() =>
                    setZoomMode((prev) => (prev === 'fit' ? 'actual' : 'fit'))
                  }
                  title="클릭하여 폭 맞춤 / 100% 크기 전환"
                />
              </div>
            </div>

            {/* Captured Page Footnote */}
            <div className="cap-source-foot" title={captureResult.url}>
              <span className="cap-source-title">
                {captureResult.title || captureResult.url}
              </span>
              <span className="cap-source-time">
                {new Date(captureResult.capturedAt).toLocaleTimeString()}
              </span>
            </div>
          </div>
        ) : (
          <div className="net-empty-state">
            <div className="cap-empty-icon" aria-hidden="true">
              ⛶
            </div>
            <div className="net-empty-title">전체 화면(Full-page) 캡처</div>
            <p className="net-empty-desc">
              스크롤이 긴 웹페이지도 맨 위부터 끝까지 자동으로 분할 캡처한 뒤
              Offscreen Canvas에서 하나의 고해상도 PNG로 병합합니다.
              <br />
              캡처 중 <code>position: fixed</code> · <code>sticky</code> 고정
              헤더가 중복 찍히지 않도록 자동 처리한 뒤 원래 상태로 복원합니다.
            </p>
            <button
              type="button"
              className="cap-primary-btn cap-empty-cta"
              disabled={!connected || !isInspectable || isCapturing}
              onClick={() => void captureFullPage()}
            >
              전체 화면 캡처 시작
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
