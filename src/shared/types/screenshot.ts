export type ScreenshotMode = 'full-page' | 'viewport';

export type ScreenshotStage =
  | 'preparing'
  | 'capturing'
  | 'stitching'
  | 'restoring'
  | 'done'
  | 'cancelled';

export interface ScreenshotCaptureOptions {
  tabId: number;
  mode?: ScreenshotMode;
  hideFixedElements?: boolean;
}

export interface ScreenshotProgressEvent {
  tabId: number;
  stage: ScreenshotStage;
  current: number;
  total: number;
  message?: string;
}

export interface ScreenshotResult {
  captureId: string;
  tabId: number;
  mode: ScreenshotMode;
  url: string;
  title: string;
  width: number;
  height: number;
  cssWidth: number;
  cssHeight: number;
  devicePixelRatio: number;
  outputScale: number;
  byteSize: number;
  sliceCount: number;
  fixedHiddenCount: number;
  stickyAdjustedCount: number;
  truncated?: boolean;
  warning?: string;
  durationMs: number;
  capturedAt: number;
}

/**
 * Content-script scroll-and-capture orchestration contracts.
 */
export interface ScreenshotPreparePayload {
  hideFixedElements: boolean;
}

export interface ScreenshotPageMetrics {
  viewportWidth: number;
  viewportHeight: number;
  totalWidth: number;
  totalHeight: number;
  devicePixelRatio: number;
  scrollContainerMode: 'window' | 'element';
  clipTopCss: number;
  clipBottomCss: number;
  clipHeightCss: number;
  initialScrollY: number;
  stickyAdjustedCount: number;
  fixedDetectedCount: number;
}

export interface ScreenshotScrollPayload {
  y: number;
  stepIndex: number;
  isLastStep: boolean;
  hideFixedElements: boolean;
}

export interface ScreenshotScrollResult {
  actualY: number;
  totalHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  clipTopCss: number;
  clipBottomCss: number;
  fixedHiddenCount: number;
  stickyAdjustedCount: number;
}

export interface ScreenshotCleanupResult {
  restored: boolean;
  restoredCount: number;
}
