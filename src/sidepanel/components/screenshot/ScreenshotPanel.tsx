import { getUiLanguage, t, uiMessage } from '@shared/uiLanguage';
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
      return t('준비 중', 'Preparing');
    case 'capturing':
      return t('분할 캡처 중', 'Capturing sections');
    case 'restoring':
      return t('페이지 복원 중', 'Restoring page');
    case 'stitching':
      return t('고해상도 병합 중', 'Stitching image');
    case 'done':
      return t('완료', 'Complete');
    case 'cancelled':
      return t('취소됨', 'Canceled');
    default:
      return t('진행 중', 'In progress');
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
            title={t('웹페이지를 끝까지 자동 스크롤하며 분할 캡처 후 하나의 고해상도 PNG로 병합합니다', 'Scroll through the page and stitch the captured sections into one high-resolution PNG')}
          >
            <span>
              {isCapturing && capturingMode === 'full-page'
                ? t('⟳ 전체 캡처 중...', '⟳ Capturing page…')
                : t('전체 화면 캡처', 'Capture full page')}
            </span>
          </button>

          <button
            type="button"
            className="net-tool-btn"
            disabled={!connected || !isInspectable || isCapturing}
            onClick={() => void captureViewport()}
            title={t('스크롤 없이 현재 화면(Viewport)만 즉시 캡처합니다', 'Capture the visible viewport')}
          >
            {isCapturing && capturingMode === 'viewport'
              ? t('캡처 중...', 'Capturing…')
              : t('현재 화면만', 'Capture viewport')}
          </button>

          {isCapturing && (
            <button
              type="button"
              className="stg-btn stg-btn-danger stg-btn-xs"
              onClick={() => void cancelCapture()}
              title={t('진행 중인 캡처를 중지하고 페이지를 원래 상태로 복원합니다', 'Stop the capture and restore the page')}
            >
              {t('취소', 'Cancel')}
            </button>
          )}
        </div>
      </div>

      {/* Fixed / Sticky Handling Option Bar */}
      <div className="cap-options-bar">
        <label
          className="cap-option-check"
          title={t('스크롤 캡처 중 position:fixed 헤더는 첫 화면에만 유지하고 이후 영역에서는 임시 숨김 처리하며, position:sticky 요소는 원래 위치에 한 번만 렌더링되도록 임시 조정합니다', 'Show fixed headers in the first section only and capture sticky elements once at their original position')}
        >
          <input
            type="checkbox"
            checked={hideFixedElements}
            disabled={isCapturing}
            onChange={(e) => setHideFixedElements(e.target.checked)}
          />
          <span>{t('고정 헤더(fixed / sticky) 중복 방지', 'Prevent duplicate fixed / sticky headers')}</span>
        </label>
        <span className="cap-option-hint">{t('Offscreen Canvas 병합', 'Offscreen Canvas stitching')}</span>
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
            <div className="cap-progress-msg">{uiMessage(progress.message)}</div>
          )}
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="net-banner banner-error" role="alert">
          <span className="net-banner-text">{uiMessage(error)}</span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={clearError}
            aria-label={t('오류 닫기', 'Dismiss error')}
          >
            ✕
          </button>
        </div>
      )}

      {/* Warning Banner (e.g., infinite scroll cap or downscale) */}
      {!error && captureResult?.warning && (
        <div className="net-banner banner-warn" role="status">
          <span className="net-banner-text">
            {captureResult.warning.split(/(?<=\.)\s+/).map((message) => uiMessage(message)).join(' ')}
          </span>
        </div>
      )}

      {/* Status Notice Banner */}
      {!error && statusNotice && (
        <div className="net-banner banner-verified" role="status" aria-live="polite">
          <span className="net-banner-text">{uiMessage(statusNotice)}</span>
          <button
            type="button"
            className="stg-banner-close"
            onClick={clearNotice}
            aria-label={t('알림 닫기', 'Dismiss notice')}
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Workspace */}
      <div className="cap-body">
        {!connected ? (
          <div className="net-empty-state">
            <div className="net-empty-title">{t('확장 프로그램 연결 대기 중', 'Waiting for the extension to connect')}</div>
            <p className="net-empty-desc">
              {t('Background Service Worker와 연결되면 현재 탭을 전체 화면으로 캡처할 수 있습니다.',
                'You can capture this tab when the background service worker connects.')}
            </p>
          </div>
        ) : !isInspectable && !captureResult ? (
          <div className="net-empty-state">
            <div className="net-empty-title">
              {t('이 페이지는 캡처할 수 없습니다', 'Capture is unavailable on this page')}
            </div>
            <p className="net-empty-desc">
              {t('chrome://, 새 탭, Chrome Web Store 등 브라우저 보호 페이지에서는 스크롤 제어 및 화면 캡처 API를 실행할 수 없습니다.',
                'Scrolling and screen capture are unavailable on protected pages such as chrome:// URLs, new tabs, and the Chrome Web Store.')} {' '}
              {t('일반 HTTP 또는 HTTPS 웹페이지로 이동하세요.', 'Open an HTTP or HTTPS page.')}
            </p>
          </div>
        ) : captureResult && previewUrl ? (
          <div className="cap-preview-workspace">
            {/* Capture Metadata Badges */}
            <div className="cap-meta-strip">
              <div className="cap-meta-chips">
                <span className="cap-meta-pill" title={t('최종 병합된 PNG 해상도 (물리 픽셀)', 'Final PNG dimensions in physical pixels')}>
                  {captureResult.width.toLocaleString(getUiLanguage())} ×{' '}
                  {captureResult.height.toLocaleString(getUiLanguage())} px
                </span>
                <span className="cap-meta-pill" title={t('PNG 파일 크기', 'PNG file size')}>
                  {formatTransferBytes(captureResult.byteSize)}
                </span>
                <span className="cap-meta-pill" title={t('디스플레이 픽셀 밀도 (DPR)', 'Device pixel ratio (DPR)')}>
                  DPR {dprLabel}
                </span>
                <span className="cap-meta-pill" title={t('분할 캡처 후 병합된 영역 수', 'Number of captured sections stitched together')}>
                  {captureResult.mode === 'full-page'
                    ? t(`${captureResult.sliceCount}영역 병합`, `Sections stitched: ${captureResult.sliceCount}`)
                    : t('현재 화면', 'Viewport')}
                </span>
                {(captureResult.fixedHiddenCount > 0 ||
                  captureResult.stickyAdjustedCount > 0) && (
                  <span
                    className="cap-meta-pill cap-pill-accent"
                    title={t('중복 캡처 방지를 위해 캡처 중 임시 조정 후 복원된 고정/스티키 요소 수', 'Number of fixed and sticky elements temporarily adjusted to prevent duplicates')}
                  >
                    fixed {captureResult.fixedHiddenCount} · sticky{' '}
                    {captureResult.stickyAdjustedCount}{t(' 처리', ' adjusted')}
                  </span>
                )}
                <span className="cap-meta-pill" title={t('캡처 및 병합 총 소요 시간', 'Total capture and stitching time')}>
                  {formatDurationMs(captureResult.durationMs)}
                </span>
              </div>
            </div>

            {/* Preview Controls & Download Bar */}
            <div className="cap-preview-bar">
              <div className="cap-zoom-group" role="group" aria-label={t('미리보기 배율', 'Preview zoom')}>
                <button
                  type="button"
                  className={`cap-zoom-btn ${zoomMode === 'fit' ? 'active' : ''}`}
                  onClick={() => setZoomMode('fit')}
                >
                  {t('폭 맞춤', 'Fit to width')}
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
                  aria-label={t('축소', 'Zoom out')}
                  title={t('축소', 'Zoom out')}
                >
                  −
                </button>
                <button
                  type="button"
                  className="cap-zoom-btn"
                  onClick={handleZoomIn}
                  aria-label={t('확대', 'Zoom in')}
                  title={t('확대', 'Zoom in')}
                >
                  +
                </button>
              </div>

              <div className="cap-preview-actions">
                <button
                  type="button"
                  className="net-tool-btn"
                  onClick={openInNewTab}
                  title={t('병합된 원본 고해상도 이미지를 새 탭에서 열기', 'Open the full-resolution image in a new tab')}
                >
                  {t('새 탭', 'New tab')}
                </button>
                <button
                  type="button"
                  className="net-tool-btn"
                  onClick={clearCapture}
                  disabled={isCapturing}
                  title={t('미리보기 초기화', 'Clear preview')}
                >
                  {t('지우기', 'Clear')}
                </button>
                <button
                  type="button"
                  className="cap-download-btn"
                  onClick={downloadPng}
                  title={t('병합된 고해상도 이미지를 PNG 파일로 저장합니다', 'Save the full-resolution image as a PNG')}
                >
                  {t('⬇ PNG 다운로드', '⬇ Download PNG')}
                </button>
              </div>
            </div>

            {/* Scrollable High-Res Preview Frame */}
            <div className="cap-preview-viewport">
              <div className="cap-preview-canvas-wrap">
                <img
                  src={previewUrl}
                  alt={captureResult.title || t('캡처 미리보기', 'Screenshot preview')}
                  className="cap-preview-img"
                  style={imageWidthStyle}
                  onClick={() =>
                    setZoomMode((prev) => (prev === 'fit' ? 'actual' : 'fit'))
                  }
                  title={t('클릭하여 폭 맞춤 / 100% 크기 전환', 'Click to switch between fit to width and actual size')}
                />
              </div>
            </div>

            {/* Captured Page Footnote */}
            <div className="cap-source-foot" title={captureResult.url}>
              <span className="cap-source-title">
                {captureResult.title || captureResult.url}
              </span>
              <span className="cap-source-time">
                {new Date(captureResult.capturedAt).toLocaleTimeString(getUiLanguage())}
              </span>
            </div>
          </div>
        ) : (
          <div className="net-empty-state">
            <div className="cap-empty-icon" aria-hidden="true">
              ⛶
            </div>
            <div className="net-empty-title">{t('전체 화면(Full-page) 캡처', 'Full-page screenshot')}</div>
            <p className="net-empty-desc">
              {t('스크롤이 긴 웹페이지도 맨 위부터 끝까지 자동으로 분할 캡처한 뒤 Offscreen Canvas에서 하나의 고해상도 PNG로 병합합니다.',
                'Capture a scrolling page from top to bottom and stitch the sections into a single high-resolution PNG using Offscreen Canvas.')}
              <br />
              {t('캡처 중 fixed · sticky 헤더가 중복 찍히지 않도록 자동 처리한 뒤 원래 상태로 복원합니다.',
                'With duplicate prevention enabled, fixed and sticky headers appear only once and return to their original state after capture.')}
            </p>
            <button
              type="button"
              className="cap-primary-btn cap-empty-cta"
              disabled={!connected || !isInspectable || isCapturing}
              onClick={() => void captureFullPage()}
            >
              {t('전체 화면 캡처 시작', 'Capture full page')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
