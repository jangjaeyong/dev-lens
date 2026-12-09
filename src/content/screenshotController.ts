import type {
  ScreenshotCleanupResult,
  ScreenshotPageMetrics,
  ScreenshotPreparePayload,
  ScreenshotScrollPayload,
  ScreenshotScrollResult,
} from '@shared/types/screenshot';

const CAPTURE_STYLE_ID = '__devlens-capture-style__';

const SKIPPED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'META',
  'LINK',
  'HEAD',
  'TITLE',
  'NOSCRIPT',
  'TEMPLATE',
  'BR',
  'WBR',
  'SOURCE',
  'TRACK',
  'PARAM',
  'COL',
  'COLGROUP',
]);

interface SavedStyleValue {
  value: string;
  priority: string;
}

type FixedPlacement = 'top-or-side' | 'bottom';

interface CaptureSessionState {
  scrollMode: 'window' | 'element';
  scrollElement: HTMLElement | null;
  originalScrollX: number;
  originalScrollY: number;
  originalElemScrollTop: number;
  clipTopCss: number;
  clipBottomCss: number;
  styleTag: HTMLStyleElement | null;
  savedStyles: Map<HTMLElement, Map<string, SavedStyleValue>>;
  fixedElements: Map<HTMLElement, FixedPlacement>;
  stickyElements: Set<HTMLElement>;
  hiddenFixedElements: Set<HTMLElement>;
  everHiddenFixedElements: Set<HTMLElement>;
  pageHideHandler: () => void;
}

let session: CaptureSessionState | null = null;

function waitAnimationFrames(count = 2): Promise<void> {
  return new Promise((resolve) => {
    let remaining = Math.max(1, count);
    const tick = () => {
      remaining -= 1;
      if (remaining <= 0) {
        resolve();
      } else {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function getDocumentScrollHeight(): number {
  const scrollingEl = document.scrollingElement;
  return Math.max(
    scrollingEl?.scrollHeight ?? 0,
    document.documentElement?.scrollHeight ?? 0,
    document.body?.scrollHeight ?? 0,
    window.innerHeight,
  );
}

function getDocumentScrollWidth(): number {
  const scrollingEl = document.scrollingElement;
  return Math.max(
    scrollingEl?.scrollWidth ?? 0,
    document.documentElement?.scrollWidth ?? 0,
    document.body?.scrollWidth ?? 0,
    window.innerWidth,
  );
}

/**
 * Detects an inner full-viewport scroll container for SPA shells where
 * html/body have overflow:hidden and a main container scrolls internally.
 */
function findInnerScrollContainer(): HTMLElement | null {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let best: HTMLElement | null = null;
  let bestScore = 0;

  const candidates = document.querySelectorAll<HTMLElement>('*');
  for (let i = 0; i < candidates.length; i += 1) {
    const el = candidates[i];
    if (
      el === document.documentElement ||
      el === document.body ||
      SKIPPED_TAGS.has(el.tagName)
    ) {
      continue;
    }

    const overflowDiff = el.scrollHeight - el.clientHeight;
    if (overflowDiff <= 32 || el.clientHeight < vh * 0.5 || el.clientWidth < vw * 0.55) {
      continue;
    }

    const style = window.getComputedStyle(el);
    if (
      style.overflowY !== 'auto' &&
      style.overflowY !== 'scroll' &&
      style.overflowY !== 'overlay'
    ) {
      continue;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width < vw * 0.55 || rect.height < vh * 0.5) continue;

    const score = rect.width * rect.height + overflowDiff * 20;
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }

  return best;
}

function saveAndSetStyle(
  state: CaptureSessionState,
  el: HTMLElement,
  prop: string,
  value: string,
  priority: '' | 'important' = 'important',
): void {
  let propMap = state.savedStyles.get(el);
  if (!propMap) {
    propMap = new Map<string, SavedStyleValue>();
    state.savedStyles.set(el, propMap);
  }
  if (!propMap.has(prop)) {
    propMap.set(prop, {
      value: el.style.getPropertyValue(prop),
      priority: el.style.getPropertyPriority(prop),
    });
  }
  el.style.setProperty(prop, value, priority);
}

function restoreSingleProp(
  state: CaptureSessionState,
  el: HTMLElement,
  prop: string,
): void {
  const propMap = state.savedStyles.get(el);
  const saved = propMap?.get(prop);
  if (!saved) return;
  if (saved.value) {
    el.style.setProperty(prop, saved.value, saved.priority);
  } else {
    el.style.removeProperty(prop);
  }
}

function isProtectedContainer(
  el: HTMLElement,
  state: CaptureSessionState,
  rect: DOMRect,
  viewportW: number,
  viewportH: number,
): boolean {
  if (el === document.documentElement || el === document.body) return true;
  if (state.scrollElement && (el === state.scrollElement || el.contains(state.scrollElement))) {
    return true;
  }
  // Do not hide full-viewport SPA app wrappers or modal/page backdrops wrapping all content
  if (rect.width >= viewportW * 0.88 && rect.height >= viewportH * 0.88) {
    return true;
  }
  return false;
}

/**
 * Scans the DOM for position:sticky and position:fixed elements.
 * - Sticky elements are immediately converted to position:relative!important so they render
 *   once at their natural document position without sticking across scroll slices.
 * - Fixed elements are classified (top/side vs bottom) so we can show top headers once on
 *   slice 0 and suppress duplicate stamps on subsequent slices (and catch JS-toggled fixed
 *   headers that activate dynamically when scrollY > 0).
 */
function scanAndTrackFloatingElements(state: CaptureSessionState): boolean {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let mutated = false;

  const nodes = document.querySelectorAll<HTMLElement>('*');
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i];
    if (SKIPPED_TAGS.has(el.tagName)) continue;
    if (el === document.documentElement || el === document.body) continue;

    // Skip elements we already tracked
    if (state.stickyElements.has(el) || state.fixedElements.has(el)) {
      continue;
    }

    const style = window.getComputedStyle(el);
    const pos = style.position;
    if (pos !== 'fixed' && pos !== 'sticky') {
      continue;
    }

    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      continue;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      continue;
    }

    if (isProtectedContainer(el, state, rect, vw, vh)) {
      continue;
    }

    if (pos === 'sticky') {
      state.stickyElements.add(el);
      saveAndSetStyle(state, el, 'position', 'relative', 'important');
      mutated = true;
    } else if (pos === 'fixed') {
      const isBottomAnchored =
        rect.top >= vh * 0.55 &&
        rect.height < vh * 0.45 &&
        rect.bottom >= vh * 0.78;
      state.fixedElements.set(el, isBottomAnchored ? 'bottom' : 'top-or-side');
    }
  }

  return mutated;
}

/**
 * Applies visibility overrides to tracked fixed elements for the current slice:
 * - Single-slice pages: keep everything visible.
 * - Multi-slice pages:
 *   - Top/side fixed elements: visible on slice 0, hidden on slices 1..N (prevents repeated headers).
 *   - Bottom fixed elements: hidden on non-last slices (prevents mid-page floating bars), visible on last slice.
 */
function applyFixedVisibilityForStep(
  state: CaptureSessionState,
  stepIndex: number,
  isLastStep: boolean,
  isMultiSlice: boolean,
): boolean {
  let changed = false;

  for (const [el, placement] of state.fixedElements.entries()) {
    if (!el.isConnected) continue;

    let shouldHide = false;
    if (isMultiSlice) {
      if (placement === 'top-or-side') {
        shouldHide = stepIndex > 0;
      } else {
        shouldHide = !isLastStep;
      }
    }

    const currentlyHidden = state.hiddenFixedElements.has(el);
    if (shouldHide && !currentlyHidden) {
      saveAndSetStyle(state, el, 'visibility', 'hidden', 'important');
      saveAndSetStyle(state, el, 'pointer-events', 'none', 'important');
      state.hiddenFixedElements.add(el);
      state.everHiddenFixedElements.add(el);
      changed = true;
    } else if (!shouldHide && currentlyHidden) {
      restoreSingleProp(state, el, 'visibility');
      restoreSingleProp(state, el, 'pointer-events');
      state.hiddenFixedElements.delete(el);
      changed = true;
    }
  }

  return changed;
}

function getCurrentTotalHeight(state: CaptureSessionState): number {
  if (state.scrollMode === 'element' && state.scrollElement) {
    const extraChrome =
      state.clipTopCss + Math.max(0, window.innerHeight - state.clipBottomCss);
    return Math.max(window.innerHeight, state.scrollElement.scrollHeight + extraChrome);
  }
  return getDocumentScrollHeight();
}

function getCurrentScrollY(state: CaptureSessionState): number {
  if (state.scrollMode === 'element' && state.scrollElement) {
    return state.scrollElement.scrollTop;
  }
  return window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
}

function setScrollY(state: CaptureSessionState, y: number): void {
  const targetY = Math.max(0, Math.round(y));
  if (state.scrollMode === 'element' && state.scrollElement) {
    state.scrollElement.scrollTop = targetY;
  } else {
    window.scrollTo({ top: targetY, left: state.originalScrollX, behavior: 'instant' as ScrollBehavior });
  }
}

export function cleanupScreenshotSession(): ScreenshotCleanupResult {
  if (!session) {
    return { restored: true, restoredCount: 0 };
  }

  const current = session;
  session = null;

  window.removeEventListener('pagehide', current.pageHideHandler);

  let restoredCount = 0;
  for (const [el, propMap] of current.savedStyles.entries()) {
    if (!el.isConnected) continue;
    for (const [prop, saved] of propMap.entries()) {
      if (saved.value) {
        el.style.setProperty(prop, saved.value, saved.priority);
      } else {
        el.style.removeProperty(prop);
      }
      restoredCount += 1;
    }
  }

  if (current.styleTag && current.styleTag.isConnected) {
    current.styleTag.remove();
  }

  try {
    if (current.scrollMode === 'element' && current.scrollElement?.isConnected) {
      current.scrollElement.scrollTop = current.originalElemScrollTop;
    } else {
      window.scrollTo({
        top: current.originalScrollY,
        left: current.originalScrollX,
        behavior: 'instant' as ScrollBehavior,
      });
    }
  } catch {
    // Ignore scroll restoration errors on unloading frames
  }

  document.documentElement?.removeAttribute('data-devlens-capturing');

  return { restored: true, restoredCount };
}

export async function prepareScreenshotSession(
  payload: ScreenshotPreparePayload,
): Promise<ScreenshotPageMetrics> {
  // Clean up any dangling session first
  if (session) {
    cleanupScreenshotSession();
  }

  document.documentElement?.setAttribute('data-devlens-capturing', '1');

  const originalScrollX =
    window.scrollX || window.pageXOffset || document.documentElement.scrollLeft || 0;
  const originalScrollY =
    window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;

  // Inject temporary stylesheet to suppress scrollbars & smooth scrolling during capture
  const existingTag = document.getElementById(CAPTURE_STYLE_ID);
  if (existingTag) existingTag.remove();

  const styleTag = document.createElement('style');
  styleTag.id = CAPTURE_STYLE_ID;
  styleTag.textContent = `
    html, body {
      scroll-behavior: auto !important;
      scrollbar-width: none !important;
    }
    html::-webkit-scrollbar,
    body::-webkit-scrollbar,
    *::-webkit-scrollbar {
      display: none !important;
      width: 0 !important;
      height: 0 !important;
    }
  `;
  (document.head || document.documentElement).appendChild(styleTag);

  // Allow scrollbar removal layout reflow to settle
  await waitAnimationFrames(2);

  const docHeight = getDocumentScrollHeight();
  const viewportHeight = window.innerHeight;
  const viewportWidth = window.innerWidth;

  let scrollMode: 'window' | 'element' = 'window';
  let scrollElement: HTMLElement | null = null;
  let clipTopCss = 0;
  let clipBottomCss = viewportHeight;

  if (docHeight <= viewportHeight + 8) {
    const inner = findInnerScrollContainer();
    if (inner) {
      const rect = inner.getBoundingClientRect();
      scrollMode = 'element';
      scrollElement = inner;
      clipTopCss = Math.max(0, Math.round(rect.top));
      clipBottomCss = Math.min(viewportHeight, Math.round(rect.bottom));
    }
  }

  const pageHideHandler = () => {
    cleanupScreenshotSession();
  };

  session = {
    scrollMode,
    scrollElement,
    originalScrollX,
    originalScrollY,
    originalElemScrollTop: scrollElement?.scrollTop ?? 0,
    clipTopCss,
    clipBottomCss,
    styleTag,
    savedStyles: new Map(),
    fixedElements: new Map(),
    stickyElements: new Set(),
    hiddenFixedElements: new Set(),
    everHiddenFixedElements: new Set(),
    pageHideHandler,
  };

  // Temporarily hide DevLens's own recorder overlay pill so it never appears in captures
  const recorderBadge = document.querySelector<HTMLElement>(
    '[data-devlens-recorder-host]',
  );
  if (recorderBadge) {
    saveAndSetStyle(session, recorderBadge, 'display', 'none', 'important');
  }

  window.addEventListener('pagehide', pageHideHandler, { once: true });

  // Scroll to top before scanning fixed/sticky layout
  setScrollY(session, 0);
  await waitAnimationFrames(2);

  if (payload.hideFixedElements) {
    scanAndTrackFloatingElements(session);
    await waitAnimationFrames(1);
  }

  const totalHeight = getCurrentTotalHeight(session);
  const totalWidth = Math.max(viewportWidth, getDocumentScrollWidth());
  const clipHeightCss = Math.max(1, clipBottomCss - clipTopCss);

  return {
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    totalWidth,
    totalHeight,
    devicePixelRatio: window.devicePixelRatio || 1,
    scrollContainerMode: scrollMode,
    clipTopCss,
    clipBottomCss,
    clipHeightCss,
    initialScrollY: originalScrollY,
    stickyAdjustedCount: session.stickyElements.size,
    fixedDetectedCount: session.fixedElements.size,
  };
}

export async function scrollScreenshotStep(
  payload: ScreenshotScrollPayload,
): Promise<ScreenshotScrollResult> {
  if (!session) {
    throw new Error('스크린샷 캡처 세션이 초기화되지 않았습니다.');
  }

  setScrollY(session, payload.y);
  // Wait for scroll event listeners (e.g. JS sticky headers) and paint frames to settle
  await waitAnimationFrames(2);
  await sleep(75);

  const totalHeight = getCurrentTotalHeight(session);
  const viewportHeight = window.innerHeight;
  const viewportWidth = window.innerWidth;
  const isMultiSlice =
    session.scrollMode === 'element' && session.scrollElement
      ? session.scrollElement.scrollHeight > session.scrollElement.clientHeight + 2
      : totalHeight > viewportHeight + 2;

  if (payload.hideFixedElements) {
    const foundNew = scanAndTrackFloatingElements(session);
    const visChanged = applyFixedVisibilityForStep(
      session,
      payload.stepIndex,
      payload.isLastStep,
      isMultiSlice,
    );
    if (foundNew || visChanged) {
      await waitAnimationFrames(2);
    }
  }

  return {
    actualY: getCurrentScrollY(session),
    totalHeight: getCurrentTotalHeight(session),
    viewportWidth,
    viewportHeight,
    clipTopCss: session.clipTopCss,
    clipBottomCss: session.clipBottomCss,
    fixedHiddenCount: session.everHiddenFixedElements.size,
    stickyAdjustedCount: session.stickyElements.size,
  };
}
